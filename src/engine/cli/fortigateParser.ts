import type { Cable, Device, DhcpServerConfig, FirewallPolicy, VLAN } from '../../types/network';
import { cidrToMask, getNetworkAddress, isValidIPv4, maskToCidr } from '../ipUtils';
import { buildArpTable } from '../layer3Engine';
import { simulatePing, simulateTraceroute } from '../networkEngine';
import { getEffectiveRoutes } from '../routingEngine';
import {
  formatUptime,
  generateRunningConfig,
  isValidSubnetMask,
  matchKeyword,
  resolveInterface,
} from './cliHelpers';
import type { CliExecutionOutput, CliMutation, CliSessionState } from './cliTypes';

const CONFIG_HIERARCHIES = [
  'system global',
  'system interface',
  'system dns',
  'system dhcp server',
  'router static',
  'firewall address',
  'firewall service custom',
  'firewall policy',
  'vpn ipsec phase1-interface',
  'vpn ipsec phase2-interface',
];

function stripQuotes(s: string): string {
  return s.replace(/^["']|["']$/g, '');
}

export function getFortiHelpLines(session: CliSessionState): string[] {
  if (session.fortiStack.length === 0) {
    return [
      'config      Configure object (system interface, system global, firewall policy, ...)',
      'get         Get dynamic and system information',
      'show        Show configuration (show system interface, show firewall policy, ...)',
      'diagnose    Diagnose facility (sys session list, hardware deviceinfo nic)',
      'execute     Execute static commands (ping, traceroute, reboot, shutdown)',
      'exit        Log out of CLI session',
    ];
  }
  if (session.fortiStack.length === 1) {
    return [
      'edit <name|id>   Add/Edit a table value',
      'show             Show current configuration table',
      'get              Get current table entries',
      'end              End and save last config',
      'abort            End and discard current session',
    ];
  }
  return [
    'set <field> <value>    Modify value',
    'unset <field>          Reset value to default',
    'append <field> <val>   Append item to list',
    'unselect <field> <val> Remove item from list',
    'show                   Show current entry',
    'next                   Commit entry and return to table',
    'end                    Commit entry and exit config mode',
    'abort                  Discard entry edits',
  ];
}

export function executeFortiGate(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  vlans: VLAN[],
  session: CliSessionState
): CliExecutionOutput {
  const input = rawInput.trim();
  const mutations: CliMutation[] = [];
  if (!input) return { lines: [], nextSession: session, mutations };

  if (input.endsWith('?')) {
    return { lines: getFortiHelpLines(session), nextSession: session, mutations };
  }

  const tokens = input.match(/(?:[^\s"]+|"[^"]*")+/g) || input.split(/\s+/);
  const t0 = tokens[0].toLowerCase();

  if (t0 === 'clear' || t0 === 'cls') {
    return { lines: [], clear: true, nextSession: session, mutations };
  }

  const commitDraft = (stack: string[], draft: CliSessionState['fortiDraft']) => {
    if (!draft || stack.length < 2) return;
    const section = stack[0];
    const key = stack[1];

    if (section === 'system interface') {
      const target = resolveInterface(key, device.interfaces).iface;
      const isNew = Boolean(draft.isNew) || !target;
      if (isNew) {
        const ip = typeof draft.ip === 'string' ? draft.ip : '';
        const cidr = typeof draft.cidr === 'number' ? draft.cidr : 24;
        const vlanId = typeof draft.vlanid === 'number' && draft.vlanid >= 1 && draft.vlanid <= 4094 ? draft.vlanid : 10;
        const roleRaw = typeof draft.role === 'string' ? draft.role.toUpperCase() : 'LAN';
        const role = (['WAN', 'LAN', 'DMZ', 'MGMT', 'UNDEFINED'].includes(roleRaw)
          ? (roleRaw === 'UNDEFINED' ? 'Undefined' : roleRaw)
          : 'LAN') as 'WAN' | 'LAN' | 'DMZ' | 'MGMT' | 'Undefined';
        const parentIf = typeof draft.interface === 'string' ? draft.interface : 'x1';
        const description =
          typeof draft.description === 'string' && draft.description
            ? draft.description
            : typeof draft.alias === 'string' && draft.alias
            ? draft.alias
            : `VLAN ${vlanId} (${parentIf})`;
        mutations.push({
          kind: 'add_virtual_interface',
          iface: {
            name: key,
            alias: typeof draft.alias === 'string' ? draft.alias : '',
            role,
            allowAccess: Array.isArray(draft.allowaccess) ? draft.allowaccess : ['ping', 'https', 'ssh'],
            dhcpMode: 'Static',
            type: 'virtual',
            enabled: typeof draft.status === 'string' ? draft.status === 'up' : true,
            ip: ip || undefined,
            cidr: ip ? cidr : undefined,
            vlanId,
            portMode: 'trunk',
            speedMbps: 10000,
            duplex: 'full',
            description,
            isVirtual: true,
          },
        });
        if (ip && isValidIPv4(ip)) {
          const subnet = `${getNetworkAddress(ip, cidr)}/${cidr}`;
          mutations.push({
            kind: 'upsert_vlan',
            vlan: {
              id: vlanId,
              name: (typeof draft.alias === 'string' && draft.alias) || key.toUpperCase(),
              subnet,
              gateway: ip,
              description,
            },
          });
        }
        mutations.push({
          kind: 'log_event',
          protocol: 'SYSTEM',
          category: 'Interface',
          summary: `Created VLAN interface ${key} (VLAN ${vlanId}${ip ? `, ${ip}/${cidr}` : ''}) via CLI.`,
          severity: 'success',
        });
        return;
      }
      const patch: Record<string, unknown> = {};
      if (typeof draft.ip === 'string') patch.ip = draft.ip;
      if (typeof draft.cidr === 'number') patch.cidr = draft.cidr;
      if (typeof draft.status === 'string') patch.enabled = draft.status === 'up';
      if (typeof draft.alias === 'string') patch.alias = draft.alias;
      if (typeof draft.vlanid === 'number') patch.vlanId = draft.vlanid;
      if (typeof draft.description === 'string') patch.description = draft.description;
      if (Array.isArray(draft.allowaccess)) patch.allowAccess = draft.allowaccess;
      if (Object.keys(patch).length > 0) {
        mutations.push({ kind: 'update_interface', interfaceId: target.id, patch });
      }
    } else if (section === 'system dhcp server') {
      const ifaceName = typeof draft.interface === 'string' ? draft.interface : '';
      const matchedIf = ifaceName ? resolveInterface(ifaceName, device.interfaces).iface : undefined;
      const gateway =
        typeof draft['default-gateway'] === 'string' && draft['default-gateway']
          ? draft['default-gateway']
          : matchedIf?.ip || '';
      const netmask =
        typeof draft.netmask === 'string' && draft.netmask
          ? draft.netmask
          : matchedIf?.cidr
          ? cidrToMask(matchedIf.cidr)
          : '255.255.255.0';
      const rangeStart = typeof draft['start-ip'] === 'string' ? draft['start-ip'] : '';
      const rangeEnd = typeof draft['end-ip'] === 'string' ? draft['end-ip'] : '';
      if (!ifaceName || !rangeStart || !rangeEnd) return;
      const vlanId =
        typeof draft.vlanid === 'number' && draft.vlanid > 0
          ? draft.vlanid
          : matchedIf?.vlanId || 1;
      const leaseRaw = Number(draft['lease-time'] ?? 24);
      const leaseTimeHours = Number.isFinite(leaseRaw) && leaseRaw > 0
        ? leaseRaw > 1000
          ? Math.max(1, Math.round(leaseRaw / 3600))
          : leaseRaw
        : 24;
      const enabled = draft.status !== 'disable';
      const scope: DhcpServerConfig = {
        id: String(key),
        interfaceName: matchedIf?.name || ifaceName,
        vlanId,
        gateway: gateway || rangeStart,
        netmask,
        rangeStart,
        rangeEnd,
        dnsServer:
          typeof draft['dns-server1'] === 'string' && draft['dns-server1']
            ? draft['dns-server1']
            : typeof draft['dns-server'] === 'string' && draft['dns-server']
            ? draft['dns-server']
            : device.dnsServer || '8.8.8.8',
        leaseTimeHours,
        enabled,
      };
      mutations.push({ kind: 'upsert_dhcp_scope', scope });
      if (enabled) {
        mutations.push({ kind: 'toggle_service', serviceName: 'DHCP', enabled: true });
      }
      mutations.push({
        kind: 'log_event',
        protocol: 'DHCP',
        category: 'DHCP',
        summary: `Configured DHCP server #${scope.id} on ${scope.interfaceName} (${scope.rangeStart} - ${scope.rangeEnd}) via CLI.`,
        severity: 'success',
      });
    } else if (section === 'firewall policy') {
      const polNum = Number(key);
      const existing = device.firewallPolicies.find(
        (p) => p.policyId === polNum || p.id === key
      );
      const policy: FirewallPolicy = existing
        ? { ...existing }
        : {
            id: `pol-${Date.now().toString(36)}`,
            policyId: Number.isInteger(polNum) ? polNum : device.firewallPolicies.length + 1,
            name: `Policy-${key}`,
            sourceZone: 'LAN',
            destinationZone: 'WAN',
            incomingInterface: 'port2',
            outgoingInterface: 'port1',
            sourceCidr: '0.0.0.0/0',
            destinationCidr: '0.0.0.0/0',
            service: 'ALL',
            protocol: 'ANY',
            action: 'allow',
            enabled: true,
            nat: true,
            log: true,
            hitCount: 0,
          };
      if (typeof draft.name === 'string') policy.name = draft.name;
      if (typeof draft.srcintf === 'string') policy.incomingInterface = draft.srcintf;
      if (typeof draft.dstintf === 'string') policy.outgoingInterface = draft.dstintf;
      if (typeof draft.srcaddr === 'string') policy.sourceCidr = draft.srcaddr;
      if (typeof draft.dstaddr === 'string') policy.destinationCidr = draft.dstaddr;
      if (typeof draft.action === 'string') {
        policy.action = draft.action === 'accept' ? 'allow' : draft.action === 'reject' ? 'reject' : 'deny';
      }
      if (typeof draft.status === 'string') policy.enabled = draft.status === 'enable';
      if (typeof draft.nat === 'string') policy.nat = draft.nat === 'enable';
      mutations.push({ kind: 'upsert_firewall_policy', policy });
    } else if (section === 'router static') {
      if (typeof draft.dst === 'string' && typeof draft.gateway === 'string') {
        mutations.push({
          kind: 'add_route',
          route: {
            destination: draft.dst,
            nextHop: draft.gateway,
            interfaceName: typeof draft.device === 'string' ? draft.device : 'port1',
            administrativeDistance: 10,
            status: 'active',
            type: 'static',
          },
        });
      }
    } else if (section === 'firewall address') {
      if (typeof draft.subnet === 'string') {
        mutations.push({
          kind: 'upsert_firewall_address',
          name: stripQuotes(key),
          value: draft.subnet,
          addrType: 'subnet',
        });
      }
    }
  };

  // INSIDE CONFIG MODE
  if (session.fortiStack.length > 0) {
    const section = session.fortiStack[0];
    const editingKey = session.fortiStack[1];

    if (t0 === 'abort') {
      return {
        lines: ['Configuration session aborted.'],
        nextSession: { ...session, fortiStack: [], fortiDraft: null },
        mutations,
      };
    }

    if (t0 === 'end') {
      if (editingKey && session.fortiDraft?._inIpRange) {
        const nextDraft = { ...session.fortiDraft };
        delete nextDraft._inIpRange;
        return {
          lines: [],
          nextSession: { ...session, fortiDraft: nextDraft },
          mutations,
        };
      }
      if (editingKey) commitDraft(session.fortiStack, session.fortiDraft);
      return {
        lines: [],
        nextSession: { ...session, fortiStack: [], fortiDraft: null },
        mutations,
      };
    }

    if (t0 === 'next' && editingKey) {
      if (session.fortiDraft?._inIpRange) {
        return { lines: [], nextSession: session, mutations };
      }
      commitDraft(session.fortiStack, session.fortiDraft);
      return {
        lines: [],
        nextSession: { ...session, fortiStack: [section], fortiDraft: null },
        mutations,
      };
    }

    // Nested `config ip-range` inside `config system dhcp server` -> `edit <id>`
    if (t0 === 'config' && section === 'system dhcp server' && editingKey) {
      const sub = tokens.slice(1).join(' ').toLowerCase();
      if (sub.startsWith('ip-range')) {
        return {
          lines: [],
          nextSession: {
            ...session,
            fortiDraft: { ...(session.fortiDraft || {}), _inIpRange: true },
          },
          mutations,
        };
      }
    }

    if (t0 === 'edit' && editingKey && session.fortiDraft?._inIpRange) {
      return { lines: [], nextSession: session, mutations };
    }

    if (t0 === 'delete' && session.fortiStack.length === 1 && section === 'system dhcp server') {
      const delId = tokens[1] ? stripQuotes(tokens[1]) : '';
      if (!delId) {
        return { isError: true, lines: ['Command fail. Missing DHCP server id.'], nextSession: session, mutations };
      }
      mutations.push({ kind: 'delete_dhcp_scope', scopeId: delId });
      return { lines: [`Deleted DHCP server entry '${delId}'.`], nextSession: session, mutations };
    }

    if (t0 === 'edit' && session.fortiStack.length === 1) {
      const entryName = tokens[1] ? stripQuotes(tokens[1]) : '';
      if (!entryName) {
        return { isError: true, lines: ['Command fail. Missing entry name.'], nextSession: session, mutations };
      }
      if (section === 'system interface') {
        const iface = resolveInterface(entryName, device.interfaces).iface;
        if (!iface) {
          const digits = entryName.match(/(\d+)/);
          const inferredVlan = digits ? Math.min(4094, Math.max(1, Number(digits[1]))) : 10;
          return {
            lines: [`new entry '${entryName}' added`],
            nextSession: {
              ...session,
              fortiStack: [section, entryName],
              fortiDraft: {
                isNew: true,
                ip: '',
                cidr: 24,
                status: 'up',
                alias: '',
                interface: 'x1',
                role: 'LAN',
                vlanid: inferredVlan,
                allowaccess: ['ping', 'https', 'ssh'],
              },
            },
            mutations,
          };
        }
        return {
          lines: [],
          nextSession: {
            ...session,
            fortiStack: [section, iface.name],
            fortiDraft: {
              isNew: false,
              ip: iface.ip || '',
              cidr: iface.cidr ?? 24,
              status: iface.enabled ? 'up' : 'down',
              alias: iface.alias || '',
              vlanid: iface.vlanId,
              allowaccess: iface.allowAccess ? [...iface.allowAccess] : ['ping', 'https', 'ssh'],
            },
          },
          mutations,
        };
      }
      if (section === 'system dhcp server') {
        const existingScope = (device.dhcpScopes || []).find((sc) => sc.id === entryName);
        if (existingScope) {
          return {
            lines: [`editing '${entryName}'`],
            nextSession: {
              ...session,
              fortiStack: [section, entryName],
              fortiDraft: {
                interface: existingScope.interfaceName,
                vlanid: existingScope.vlanId,
                'default-gateway': existingScope.gateway,
                netmask: existingScope.netmask,
                'start-ip': existingScope.rangeStart,
                'end-ip': existingScope.rangeEnd,
                'dns-server1': existingScope.dnsServer,
                'lease-time': existingScope.leaseTimeHours,
                status: existingScope.enabled ? 'enable' : 'disable',
              },
            },
            mutations,
          };
        }
        return {
          lines: [`new entry '${entryName}' added`],
          nextSession: {
            ...session,
            fortiStack: [section, entryName],
            fortiDraft: {
              netmask: '255.255.255.0',
              'dns-server1': device.dnsServer || '8.8.8.8',
              'lease-time': 24,
              status: 'enable',
            },
          },
          mutations,
        };
      }
      return {
        lines: [
          section === 'firewall policy'
            ? `new entry '${entryName}' added`
            : `editing '${entryName}'`,
        ],
        nextSession: { ...session, fortiStack: [section, entryName], fortiDraft: {} },
        mutations,
      };
    }

    if (t0 === 'set') {
      const key = (tokens[1] || '').toLowerCase();
      if (!key || tokens.length < 3) {
        return { isError: true, lines: ['Command fail. Return code -61 (incomplete).'], nextSession: session, mutations };
      }
      // system global or system dns accept set directly at depth 1
      if (section === 'system global' && key === 'hostname') {
        const host = stripQuotes(tokens.slice(2).join(' '));
        mutations.push({ kind: 'set_hostname', hostname: host });
        return { lines: [], nextSession: session, mutations };
      }
      if (section === 'system dns' && key === 'primary') {
        const dns = stripQuotes(tokens[2]);
        if (!isValidIPv4(dns)) {
          return { isError: true, lines: ['node_check_object fail! for primary — invalid IP address'], nextSession: session, mutations };
        }
        mutations.push({ kind: 'set_dns_server', dnsServer: dns });
        return { lines: [], nextSession: session, mutations };
      }
      if (!editingKey) {
        return { isError: true, lines: ['Command fail. Use "edit <entry>" first.'], nextSession: session, mutations };
      }
      const draft = { ...(session.fortiDraft || {}) };
      if (key === 'ip') {
        const ip = stripQuotes(tokens[2]);
        const mask = tokens[3] ? stripQuotes(tokens[3]) : '255.255.255.0';
        if (!isValidIPv4(ip) || !isValidSubnetMask(mask)) {
          return { isError: true, lines: ['node_check_object fail! for ip — invalid IP or mask'], nextSession: session, mutations };
        }
        draft.ip = ip;
        draft.cidr = maskToCidr(mask);
      } else if (key === 'allowaccess') {
        draft.allowaccess = tokens.slice(2).map(stripQuotes);
      } else if (key === 'vlanid') {
        const vid = Number(tokens[2]);
        if (!Number.isInteger(vid) || vid < 1 || vid > 4094) {
          return { isError: true, lines: ['node_check_object fail! for vlanid — use 1 to 4094'], nextSession: session, mutations };
        }
        draft.vlanid = vid;
      } else if (key === 'start-ip' && tokens[3]?.toLowerCase() === 'end-ip' && tokens[4]) {
        const sIp = stripQuotes(tokens[2]);
        const eIp = stripQuotes(tokens[4]);
        if (!isValidIPv4(sIp) || !isValidIPv4(eIp)) {
          return { isError: true, lines: ['node_check_object fail! for start-ip/end-ip — invalid IP address'], nextSession: session, mutations };
        }
        draft['start-ip'] = sIp;
        draft['end-ip'] = eIp;
      } else if (key === 'default-gateway' || key === 'start-ip' || key === 'end-ip' || key === 'dns-server1' || key === 'dns-server') {
        const addr = stripQuotes(tokens[2]);
        if (!isValidIPv4(addr)) {
          return { isError: true, lines: [`node_check_object fail! for ${key} — invalid IP address`], nextSession: session, mutations };
        }
        draft[key] = addr;
      } else if (key === 'netmask') {
        const mask = stripQuotes(tokens[2]);
        if (!isValidSubnetMask(mask)) {
          return { isError: true, lines: ['node_check_object fail! for netmask — invalid subnet mask'], nextSession: session, mutations };
        }
        draft.netmask = mask;
      } else {
        draft[key] = stripQuotes(tokens.slice(2).join(' '));
      }
      return { lines: [], nextSession: { ...session, fortiDraft: draft }, mutations };
    }

    if (t0 === 'append' && editingKey && tokens.length >= 3) {
      const key = tokens[1].toLowerCase();
      const draft = { ...(session.fortiDraft || {}) };
      const existing = Array.isArray(draft[key]) ? (draft[key] as string[]) : [];
      draft[key] = [...new Set([...existing, ...tokens.slice(2).map(stripQuotes)])];
      return { lines: [], nextSession: { ...session, fortiDraft: draft }, mutations };
    }

    if ((t0 === 'unset' || t0 === 'unselect') && editingKey && tokens[1]) {
      const key = tokens[1].toLowerCase();
      const draft = { ...(session.fortiDraft || {}) };
      if (t0 === 'unselect' && Array.isArray(draft[key]) && tokens[2]) {
        const removeSet = new Set(tokens.slice(2).map(stripQuotes));
        draft[key] = (draft[key] as string[]).filter((x) => !removeSet.has(x));
      } else {
        delete draft[key];
      }
      return { lines: [], nextSession: { ...session, fortiDraft: draft }, mutations };
    }

    if (t0 === 'show' || t0 === 'get') {
      const lines = generateRunningConfig(device, vlans, session.vendorMode).split('\n');
      return { lines, nextSession: session, mutations };
    }
  }

  // ROOT MODE COMMANDS (with FortiOS abbreviations: sh, exe, conf)
  const rootMatch = matchKeyword(t0, ['config', 'show', 'get', 'execute', 'diagnose', 'exit'], 2);
  const cmd = rootMatch.match;
  if (rootMatch.ambiguous) {
    return {
      isError: true,
      lines: [`Ambiguous command "${rawInput}": ${rootMatch.matches.join(', ')}`],
      nextSession: session,
      mutations,
    };
  }
  if (!cmd) {
    return {
      isError: true,
      lines: [`Unknown action 0\nCommand fail. Return code -1`],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'exit') {
    return { lines: ['Closing FortiOS session...'], exit: true, nextSession: session, mutations };
  }

  if (cmd === 'config') {
    const rest = tokens.slice(1).join(' ').toLowerCase();
    // Match abbreviations like "sys int" -> "system interface"
    const restParts = rest.split(/\s+/).filter(Boolean);
    const matched = CONFIG_HIERARCHIES.find((h) => {
      const hp = h.split(' ');
      if (hp.length !== restParts.length) return false;
      return hp.every((part, idx) => part.startsWith(restParts[idx]));
    });
    if (!matched) {
      return {
        isError: true,
        lines: [`Command parse error before '${rest || '(empty)'}'\nSupported: ${CONFIG_HIERARCHIES.join(' | ')}`],
        nextSession: session,
        mutations,
      };
    }
    return {
      lines: [],
      nextSession: { ...session, fortiStack: [matched], fortiDraft: null },
      mutations,
    };
  }

  if (cmd === 'show' || cmd === 'get') {
    const rest = tokens.slice(1).map((x) => x.toLowerCase());
    if (rest.length === 0) {
      return {
        lines: generateRunningConfig(device, vlans, session.vendorMode).split('\n'),
        nextSession: session,
        mutations,
      };
    }
    // sh sys int / get sys int
    if (rest[0].startsWith('sys') && rest[1]?.startsWith('int')) {
      return {
        lines: [
          'config system interface',
          ...device.interfaces
            .filter((i) => i.type !== 'power')
            .flatMap((i) => [
              `    edit "${i.name}"`,
              `        set ip ${i.ip || '0.0.0.0'} ${i.ip ? cidrToMask(i.cidr ?? 24) : '0.0.0.0'}`,
              `        set status ${i.enabled ? 'up' : 'down'}`,
              `        set allowaccess ${(i.allowAccess || ['ping', 'https', 'ssh']).join(' ')}`,
              `        set vlanid ${i.vlanId}`,
              `    next`,
            ]),
          'end',
        ],
        nextSession: session,
        mutations,
      };
    }
    // get sys status / sh sys status
    if (rest[0].startsWith('sys') && rest[1]?.startsWith('stat')) {
      return {
        lines: [
          `Version: ${device.model} v${device.firmwareVersion} (simulated)`,
          `Serial-Number: ${device.serialNumber}`,
          `Hostname: ${device.hostname}`,
          `Uptime: ${formatUptime(device.uptimeSeconds)}`,
          `System time: ${new Date().toUTCString()}`,
          `FortiGuard License: ${device.licenseExpiry || 'Active (Simulated)'}`,
        ],
        nextSession: session,
        mutations,
      };
    }
    // get system performance status
    if (rest[0].startsWith('sys') && rest[1]?.startsWith('perf')) {
      return {
        lines: [
          `CPU states: 4% user 2% system 0% nice 94% idle`,
          `Memory: 42% used`,
          `Average network usage: 184 kbps`,
          `Active sessions: ${Math.max(12, device.firewallPolicies.reduce((s, p) => s + (p.hitCount || 0), 0))}`,
          `Uptime: ${formatUptime(device.uptimeSeconds)}`,
        ],
        nextSession: session,
        mutations,
      };
    }
    // get system arp
    if (rest[0].startsWith('sys') && rest[1]?.startsWith('arp')) {
      const arp = buildArpTable(device, devices, cables);
      return {
        lines: [
          'Address           Age(min)   Hardware Addr      Interface',
          ...arp.map(
            (a) => `${a.ip.padEnd(18)}${String(a.ageMin).padEnd(11)}${a.mac.padEnd(19)}${a.interfaceName}`
          ),
        ],
        nextSession: session,
        mutations,
      };
    }
    // sh sys dns
    if (rest[0].startsWith('sys') && rest[1] === 'dns') {
      return {
        lines: [
          'config system dns',
          `    set primary ${device.dnsServer || '8.8.8.8'}`,
          `    set secondary 1.1.1.1`,
          'end',
        ],
        nextSession: session,
        mutations,
      };
    }
    // sh sys dhcp server
    if (rest[0].startsWith('sys') && rest[1]?.startsWith('dhcp')) {
      const dhcpSvc = device.services.find((s) => s.name === 'DHCP');
      return {
        lines: [
          `DHCP Server Service: ${dhcpSvc?.enabled ? 'ENABLE' : 'DISABLE'}`,
          ...(device.dhcpScopes || []).flatMap((sc) => [
            `config system dhcp server`,
            `    edit ${sc.id}`,
            `        set interface "${sc.interfaceName}"`,
            `        set vlanid ${sc.vlanId}`,
            `        set default-gateway ${sc.gateway}`,
            `        set netmask ${sc.netmask}`,
            `        set start-ip ${sc.rangeStart}`,
            `        set end-ip ${sc.rangeEnd}`,
            `        set dns-server1 ${sc.dnsServer}`,
            `        set status ${sc.enabled ? 'enable' : 'disable'}`,
            `    next`,
            `end`,
          ]),
        ],
        nextSession: session,
        mutations,
      };
    }
    // sh firewall policy
    if (rest[0].startsWith('fire') && rest[1]?.startsWith('pol')) {
      return {
        lines: [
          'config firewall policy',
          ...device.firewallPolicies.flatMap((p) => [
            `    edit ${p.policyId ?? p.id}`,
            `        set name "${p.name}"`,
            `        set srcintf "${p.incomingInterface || p.sourceZone}"`,
            `        set dstintf "${p.outgoingInterface || p.destinationZone}"`,
            `        set srcaddr "${p.sourceCidr}"`,
            `        set dstaddr "${p.destinationCidr}"`,
            `        set action ${p.action === 'allow' ? 'accept' : p.action}`,
            `        set status ${p.enabled ? 'enable' : 'disable'}`,
            `        set nat ${p.nat ? 'enable' : 'disable'}`,
            `        # hits: ${p.hitCount ?? 0}`,
            `    next`,
          ]),
          'end',
        ],
        nextSession: session,
        mutations,
      };
    }
    // get router info routing-table all|database
    if (rest[0].startsWith('rout')) {
      const routes = getEffectiveRoutes(device);
      return {
        lines: [
          'Codes: K - kernel, C - connected, S - static, * - candidate default',
          ...routes.map((r) => {
            const code = r.sourceType === 'connected' ? 'C' : r.sourceType === 'default' ? 'S*' : 'S';
            return `${code.padEnd(3)} ${r.destination.padEnd(20)} [${r.administrativeDistance}/0] via ${r.nextHop}, ${r.interfaceName}`;
          }),
        ],
        nextSession: session,
        mutations,
      };
    }
  }

  if (cmd === 'diagnose') {
    const rest = tokens.slice(1).join(' ').toLowerCase();
    if (rest.includes('session')) {
      return {
        lines: [
          `total session: ${Math.max(4, device.firewallPolicies.length * 3)}`,
          ...device.firewallPolicies.map(
            (p) => `policy_id=${p.policyId ?? 1} name="${p.name}" proto=${p.protocol || 'ANY'} src=${p.sourceCidr} dst=${p.destinationCidr} action=${p.action} hits=${p.hitCount ?? 0}`
          ),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (rest.includes('nic') || rest.includes('deviceinfo')) {
      return {
        lines: device.interfaces
          .filter((i) => i.type !== 'power')
          .map((i) => `${i.name.padEnd(10)} link=${i.enabled ? 'up' : 'down'} speed=${i.speedMbps}Mbps duplex=${i.duplex} mac=${i.mac}`),
        nextSession: session,
        mutations,
      };
    }
    return {
      isError: true,
      lines: ['Unknown diagnose command. Try: diagnose sys session list | diagnose hardware deviceinfo nic'],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'execute') {
    const sub = (tokens[1] || '').toLowerCase();
    if (sub === 'ping') {
      const target = tokens[2];
      if (!target) return { isError: true, lines: ['Usage: execute ping <ip|hostname>'], nextSession: session, mutations };
      const res = simulatePing(device, target, devices, cables);
      if (res.matchedFirewallHits) {
        res.matchedFirewallHits.forEach((h) =>
          mutations.push({ kind: 'increment_policy_hit', firewallId: h.firewallId, policyId: h.policyId })
        );
      }
      mutations.push({
        kind: 'emit_packet',
        packet: {
          sourceIp: res.sourceIp,
          destinationIp: res.targetIp || target,
          protocol: 'ICMP',
          info: res.success ? `FortiGate ping reply (${res.latencyMs}ms)` : `Ping failed: ${res.statusText}`,
          deviceId: device.id,
          action: res.blockedByFirewall ? res.blockedByFirewall.action : res.success ? 'allow' : 'deny',
        },
      });
      return { lines: res.lines, isError: !res.success, nextSession: session, mutations };
    }
    if (sub === 'traceroute') {
      const target = tokens[2];
      if (!target) return { isError: true, lines: ['Usage: execute traceroute <ip|hostname>'], nextSession: session, mutations };
      const res = simulateTraceroute(device, target, devices, cables);
      return {
        isError: !res.success,
        lines: res.hops.map((h) =>
          h.status === 'ok'
            ? `  ${h.hop}  ${h.hostname} (${h.ip})  ${h.latencyMs.toFixed(1)} ms`
            : `  ${h.hop}  * * *`
        ),
        nextSession: session,
        mutations,
      };
    }
    if (sub === 'reboot') {
      mutations.push({ kind: 'reboot_to_startup' });
      return { lines: ['The system is going down for reboot NOW!'], nextSession: session, mutations };
    }
    if (sub === 'shutdown') {
      mutations.push({ kind: 'set_device_power', powerState: 'off' });
      return { lines: ['The system is halted.'], nextSession: session, mutations };
    }
  }

  return {
    isError: true,
    lines: [`Command parse error before '${rawInput}'`],
    nextSession: session,
    mutations,
  };
}
