import type { Cable, Device, VLAN } from '../../types/network';
import { cidrToMask, formatIpCidr, isValidIPv4, maskToCidr } from '../ipUtils';
import { buildMacAddressTable } from '../layer2Engine';
import { buildArpTable } from '../layer3Engine';
import { simulatePing, simulateTraceroute } from '../networkEngine';
import { getEffectiveRoutes } from '../routingEngine';
import { evaluateCableStatus, getCableForInterface, getConnectedEndpoint } from '../topologyEngine';
import {
  caretLines,
  formatUptime,
  generateRunningConfig,
  getInterfaceLinkStatus,
  isValidSubnetMask,
  matchKeyword,
  parseVlanList,
  resolveInterface,
} from './cliHelpers';
import type { CiscoModeLevel, CliExecutionOutput, CliMutation, CliSessionState } from './cliTypes';

function emitPingWithTelemetry(
  device: Device,
  target: string,
  devices: Device[],
  cables: Cable[]
): { lines: string[]; isError: boolean; mutations: CliMutation[] } {
  const res = simulatePing(device, target, devices, cables);
  const mutations: CliMutation[] = [];
  if (res.matchedFirewallHits) {
    for (const h of res.matchedFirewallHits) {
      mutations.push({ kind: 'increment_policy_hit', firewallId: h.firewallId, policyId: h.policyId });
    }
  }
  mutations.push({
    kind: 'emit_packet',
    packet: {
      sourceIp: res.sourceIp,
      destinationIp: res.targetIp || target,
      protocol: 'ICMP',
      info: res.success
        ? `Echo (ping) request/reply ttl=${res.ttl} time=${res.latencyMs}ms`
        : `Echo (ping) failed: ${res.statusText}`,
      deviceId: device.id,
      action: res.blockedByFirewall ? res.blockedByFirewall.action : res.success ? 'allow' : 'deny',
    },
  });
  if (res.blockedByFirewall) {
    mutations.push({
      kind: 'log_event',
      protocol: 'ICMP',
      category: 'Firewall',
      summary: `Blocked CLI ping ${res.sourceIp} → ${res.targetIp} by policy "${res.blockedByFirewall.policyName}".`,
      severity: 'warning',
    });
  }
  return { lines: res.lines, isError: !res.success, mutations };
}

function getLevel(session: CliSessionState): CiscoModeLevel {
  return session.vendorMode === 'ruckus' ? session.ruckusLevel : session.ciscoLevel;
}

function withLevel(session: CliSessionState, level: CiscoModeLevel, extra?: Partial<CliSessionState>): CliSessionState {
  if (session.vendorMode === 'ruckus') {
    return { ...session, ruckusLevel: level, ...extra };
  }
  return { ...session, ciscoLevel: level, ...extra };
}

export function getCiscoHelpLines(level: CiscoModeLevel, prefixTokens: string[]): string[] {
  const tokens = prefixTokens.map((t) => t.toLowerCase());
  const first = tokens[0] || '';
  const second = tokens[1] || '';
  const third = tokens[2] || '';

  // Support `do ?` and `do show ... ?` in config modes
  if (first === 'do' && (level === 'config' || level === 'config-if' || level === 'config-vlan')) {
    if (tokens.length === 1) {
      return [
        '  copy               Copy from running-config to startup-config',
        '  ping               Send echo messages',
        '  show               Show running system information',
        '  traceroute         Trace route to destination',
        '  write              Write running configuration to memory',
      ];
    }
    return getCiscoHelpLines('privileged', prefixTokens.slice(1));
  }

  if (first && 'show'.startsWith(first)) {
    if (second && 'ip'.startsWith(second)) {
      if (third && 'interface'.startsWith(third)) {
        return ['  brief              Brief summary of IP status and configuration'];
      }
      return [
        '  interface          IP interface status and configuration',
        '  protocols          IP routing protocol status',
        '  route              IP routing table',
      ];
    }
    if (second && 'vlan'.startsWith(second)) {
      return [
        '  brief              VTP all VLAN status in brief',
        '  id                 VLAN status by VLAN id',
        '  summary            VLAN summary information',
      ];
    }
    if (second && 'interfaces'.startsWith(second)) {
      return [
        '  status             Show interface status lines',
        '  trunk              Show interface trunk information',
        '  <interface-name>   Specific interface (e.g. gi0/1, fa0/1)',
      ];
    }
    return [
      '  arp                ARP table',
      '  cdp                CDP neighbor information',
      '  interfaces         Interface status and configuration',
      '  ip                 IP information (interface brief, route, protocols)',
      '  lldp               LLDP neighbor information',
      '  mac                MAC forwarding table',
      '  protocols          Active routed protocols',
      '  running-config     Current operating configuration',
      '  spanning-tree      Spanning tree topology',
      '  startup-config     Contents of startup configuration',
      '  version            System hardware and software status',
      '  vlan               VLAN status summary',
    ];
  }
  if (level === 'config' && first && 'interface'.startsWith(first)) {
    return [
      '  FastEthernet       FastEthernet IEEE 802.3',
      '  GigabitEthernet    GigabitEthernet IEEE 802.3z',
      '  TenGigabitEthernet Ten Gigabit Ethernet',
      '  Vlan               Catalyst Vlan interface',
      '  <interface-name>   Existing interface name (e.g. gi0/1)',
    ];
  }
  if (level === 'config-if' && first && 'ip'.startsWith(first)) {
    return ['  address            Set the IP address of an interface'];
  }
  if (level === 'config-if' && first && 'no'.startsWith(first)) {
    return [
      '  description        Remove interface description',
      '  ip                 Disable IP addressing on interface',
      '  shutdown           Enable the selected interface (no shut)',
    ];
  }
  if (level === 'config-if' && first && 'switchport'.startsWith(first)) {
    if (second && 'mode'.startsWith(second)) {
      return [
        '  access             Set trunking mode to ACCESS unconditionally',
        '  trunk              Set trunking mode to TRUNK unconditionally',
      ];
    }
    if (second && 'access'.startsWith(second)) {
      return ['  vlan               Set VLAN when interface is in access mode'];
    }
    if (second && 'trunk'.startsWith(second)) {
      return ['  allowed            Set allowed VLAN characteristics when interface is in trunking mode'];
    }
    return [
      '  access             Set access mode characteristics of the interface',
      '  mode               Set trunking mode of the interface',
      '  trunk              Set trunking characteristics of the interface',
    ];
  }
  if (level === 'config' && first && 'ip'.startsWith(first)) {
    return [
      '  default-gateway    Specify default gateway',
      '  route              Establish static routes',
    ];
  }
  if (level === 'user') {
    return [
      'Exec commands:',
      '  enable             Turn on privileged commands',
      '  exit               Exit from the EXEC',
      '  ping               Send echo messages',
      '  show               Show running system information',
      '  traceroute         Trace route to destination',
    ];
  }
  if (level === 'privileged') {
    return [
      'Exec commands:',
      '  clear              Reset terminal display',
      '  configure          Enter configuration mode (configure terminal)',
      '  copy               Copy from running-config to startup-config',
      '  disable            Turn off privileged commands',
      '  exit               Exit from the EXEC',
      '  ping               Send echo messages',
      '  reload             Halt and perform a cold restart',
      '  show               Show running system information',
      '  traceroute         Trace route to destination',
      '  write              Write running configuration to memory',
    ];
  }
  if (level === 'config') {
    return [
      'Configure commands:',
      '  end                Exit from configure mode',
      '  exit               Exit from configure mode',
      '  hostname           Set system\'s network name',
      '  interface          Select an interface to configure',
      '  ip                 Global IP configuration subcommands',
      '  no                 Negate a command or set its defaults',
      '  vlan               VLAN commands',
    ];
  }
  if (level === 'config-if') {
    return [
      'Interface configuration commands:',
      '  description        Interface specific description',
      '  duplex             Configure duplex operation (auto/full/half)',
      '  end                Exit to privileged EXEC mode',
      '  exit               Exit from interface configuration mode',
      '  ip                 Interface Internet Protocol config commands',
      '  no                 Negate a command or set its defaults',
      '  shutdown           Shutdown the selected interface',
      '  speed              Configure speed operation (10/100/1000/10000)',
      '  switchport         Set switching mode characteristics',
    ];
  }
  return [
    'VLAN configuration commands:',
    '  end                Exit to privileged EXEC mode',
    '  exit               Exit from VLAN configuration mode',
    '  name               ASCII name of the VLAN',
  ];
}

export function executeCiscoLike(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  vlans: VLAN[],
  session: CliSessionState
): CliExecutionOutput {
  const input = rawInput.trim();
  const level = getLevel(session);
  const mutations: CliMutation[] = [];

  if (!input) return { lines: [], nextSession: session, mutations };

  // Handle contextual help `?`
  if (input.endsWith('?')) {
    const beforeQ = input.slice(0, -1).trim();
    const prefixTokens = beforeQ ? beforeQ.split(/\s+/) : [];
    return {
      lines: getCiscoHelpLines(level, prefixTokens),
      nextSession: session,
      mutations,
    };
  }

  const tokens = input.split(/\s+/);
  const t0 = tokens[0].toLowerCase();

  if (t0 === 'clear' || t0 === 'cls') {
    return { lines: [], clear: true, nextSession: session, mutations };
  }

  // `end` returns to privileged EXEC from any config mode (minLen 2 so single 'e' is ambiguous)
  if (matchKeyword(t0, ['end'], 2).match === 'end' && (level === 'config' || level === 'config-if' || level === 'config-vlan')) {
    return {
      lines: ['%SYS-5-CONFIG_I: Configured from console by console'],
      nextSession: withLevel(session, 'privileged', { selectedInterfaceId: undefined, selectedInterfaceName: undefined, selectedVlanId: undefined }),
      mutations,
    };
  }

  // `exit`
  if (matchKeyword(t0, ['exit'], 2).match === 'exit') {
    if (level === 'config-if' || level === 'config-vlan') {
      return {
        lines: [],
        nextSession: withLevel(session, 'config', { selectedInterfaceId: undefined, selectedInterfaceName: undefined, selectedVlanId: undefined }),
        mutations,
      };
    }
    if (level === 'config') {
      return {
        lines: ['%SYS-5-CONFIG_I: Configured from console by console'],
        nextSession: withLevel(session, 'privileged'),
        mutations,
      };
    }
    if (level === 'privileged') {
      return { lines: [], nextSession: withLevel(session, 'user'), mutations };
    }
    return { lines: ['Closing terminal session...'], exit: true, nextSession: session, mutations };
  }

  // Top-level command matching per mode
  const modeCommands: Record<CiscoModeLevel, string[]> = {
    user: ['enable', 'show', 'ping', 'traceroute', 'exit'],
    privileged: ['configure', 'show', 'write', 'copy', 'disable', 'ping', 'traceroute', 'reload', 'clear', 'exit'],
    config: ['hostname', 'interface', 'ip', 'vlan', 'no', 'end', 'exit', 'do'],
    'config-if': ['description', 'ip', 'shutdown', 'no', 'speed', 'duplex', 'switchport', 'end', 'exit', 'do'],
    'config-vlan': ['name', 'end', 'exit', 'do'],
  };

  let cmdTokens = tokens;
  let effectiveLevel = level;
  let usedDo = false;

  // Allow `do show ...` inside config modes
  if ((level === 'config' || level === 'config-if' || level === 'config-vlan') && t0 === 'do') {
    if (tokens.length < 2) {
      return {
        isError: true,
        lines: ['% Incomplete command. Usage: do <privileged-command> (e.g. do sh ip int br)'],
        nextSession: session,
        mutations,
      };
    }
    cmdTokens = tokens.slice(1);
    effectiveLevel = 'privileged';
    usedDo = true;
  }

  const head = cmdTokens[0].toLowerCase();
  const cmdMatch = matchKeyword(head, modeCommands[effectiveLevel], 2);

  // Special 2-char single aliases like `en` / `ex` / `sh` / `wr`
  let resolvedCmd = cmdMatch.match;
  if (!resolvedCmd && head === 'e') {
    return {
      isError: true,
      lines: [`% Ambiguous command: "${rawInput}"`],
      nextSession: session,
      mutations,
    };
  }
  if (!resolvedCmd && cmdMatch.ambiguous) {
    return {
      isError: true,
      lines: [`% Ambiguous command: "${rawInput}" (${cmdMatch.matches.join(', ')})`],
      nextSession: session,
      mutations,
    };
  }
  if (!resolvedCmd) {
    return {
      isError: true,
      lines: caretLines(rawInput, usedDo ? 3 : 0, `% Invalid input detected at '^' marker.`),
      nextSession: session,
      mutations,
    };
  }

  // USER -> PRIVILEGED
  if (resolvedCmd === 'enable' && effectiveLevel === 'user') {
    return { lines: [], nextSession: withLevel(session, 'privileged'), mutations };
  }
  if (resolvedCmd === 'disable' && effectiveLevel === 'privileged') {
    return { lines: [], nextSession: withLevel(session, 'user'), mutations };
  }

  // PRIVILEGED: configure terminal
  if (resolvedCmd === 'configure' && effectiveLevel === 'privileged') {
    if (!cmdTokens[1]) {
      return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
    }
    const sub = matchKeyword(cmdTokens[1], ['terminal']);
    if (!sub.match) {
      return {
        isError: true,
        lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[1]), `% Invalid input detected at '^' marker.`),
        nextSession: session,
        mutations,
      };
    }
    return {
      lines: ['Enter configuration commands, one per line.  End with CNTL/Z or "end".'],
      nextSession: withLevel(session, 'config'),
      mutations,
    };
  }

  // PRIVILEGED: write memory / copy running-config startup-config
  if (resolvedCmd === 'write' && effectiveLevel === 'privileged') {
    const sub = cmdTokens[1] ? matchKeyword(cmdTokens[1], ['memory']) : { match: 'memory', ambiguous: false, matches: [] };
    if (!sub.match) {
      return {
        isError: true,
        lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[1]), `% Invalid input detected at '^' marker.`),
        nextSession: session,
        mutations,
      };
    }
    const cfg = generateRunningConfig(device, vlans, session.vendorMode);
    mutations.push({ kind: 'save_startup_config', configText: cfg });
    mutations.push({
      kind: 'log_event',
      protocol: 'SYSTEM',
      category: 'Device',
      summary: `Saved running-config to startup-config on ${device.hostname}.`,
      severity: 'success',
    });
    return {
      lines: ['Building configuration...', '[OK]'],
      nextSession: session,
      mutations,
    };
  }

  if (resolvedCmd === 'copy' && effectiveLevel === 'privileged') {
    if (cmdTokens.length < 3) {
      return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
    }
    const src = matchKeyword(cmdTokens[1], ['running-config']);
    const dst = matchKeyword(cmdTokens[2], ['startup-config']);
    if (!src.match || !dst.match) {
      return {
        isError: true,
        lines: caretLines(rawInput, !src.match ? rawInput.indexOf(cmdTokens[1]) : rawInput.indexOf(cmdTokens[2]), `% Invalid input detected at '^' marker.`),
        nextSession: session,
        mutations,
      };
    }
    const cfg = generateRunningConfig(device, vlans, session.vendorMode);
    mutations.push({ kind: 'save_startup_config', configText: cfg });
    return {
      lines: [
        'Destination filename [startup-config]? ',
        'Building configuration...',
        `[OK]`,
        `${cfg.length} bytes copied`,
      ],
      nextSession: session,
      mutations,
    };
  }

  // PRIVILEGED: reload
  if (resolvedCmd === 'reload' && effectiveLevel === 'privileged') {
    mutations.push({ kind: 'reboot_to_startup' });
    return {
      lines: [
        'Proceed with reload? [confirm]',
        `Restarting ${device.hostname} from startup-config...`,
      ],
      nextSession: withLevel(session, 'user', { selectedInterfaceId: undefined, selectedInterfaceName: undefined, selectedVlanId: undefined }),
      mutations,
    };
  }

  // PING / TRACEROUTE
  if (resolvedCmd === 'ping') {
    if (!cmdTokens[1]) {
      return { isError: true, lines: ['% Incomplete command. Usage: ping <ip|hostname>'], nextSession: session, mutations };
    }
    const res = emitPingWithTelemetry(device, cmdTokens[1], devices, cables);
    return { lines: res.lines, isError: res.isError, nextSession: session, mutations: [...mutations, ...res.mutations] };
  }

  if (resolvedCmd === 'traceroute') {
    if (!cmdTokens[1]) {
      return { isError: true, lines: ['% Incomplete command. Usage: traceroute <ip|hostname>'], nextSession: session, mutations };
    }
    const res = simulateTraceroute(device, cmdTokens[1], devices, cables);
    return {
      isError: !res.success,
      lines: [
        `Tracing the route to ${cmdTokens[1]} (${res.targetIp || 'unresolved'})`,
        ...res.hops.map((h) =>
          h.status === 'ok'
            ? `  ${String(h.hop).padStart(2)} ${h.hostname} (${h.ip}) ${h.latencyMs.toFixed(1)} msec`
            : `  ${String(h.hop).padStart(2)} * * * ${h.hostname}`
        ),
      ],
      nextSession: session,
      mutations,
    };
  }

  // SHOW COMMANDS
  if (resolvedCmd === 'show') {
    if (cmdTokens.length < 2) {
      return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
    }
    const showKw = matchKeyword(cmdTokens[1], [
      'interfaces',
      'ip',
      'running-config',
      'startup-config',
      'version',
      'arp',
      'mac',
      'vlan',
      'spanning-tree',
      'cdp',
      'lldp',
      'protocols',
    ]);
    if (showKw.ambiguous) {
      return {
        isError: true,
        lines: [`% Ambiguous command: "${rawInput}" (${showKw.matches.join(', ')})`],
        nextSession: session,
        mutations,
      };
    }
    if (!showKw.match) {
      return {
        isError: true,
        lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[1]), `% Invalid input detected at '^' marker.`),
        nextSession: session,
        mutations,
      };
    }

    const s1 = showKw.match;

    if (s1 === 'running-config') {
      return {
        lines: generateRunningConfig(device, vlans, session.vendorMode).split('\n'),
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'startup-config') {
      if (!device.startupConfig) {
        return { lines: ['startup-config is not present'], nextSession: session, mutations };
      }
      return {
        lines: device.startupConfig.split('\n'),
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'version') {
      const osLabel = session.vendorMode === 'cisco_ios_xe' ? 'Cisco IOS XE Software' : session.vendorMode === 'ruckus' ? 'Ruckus FastIron OS' : 'Cisco IOS Software';
      return {
        lines: [
          `${osLabel}, Version ${device.firmwareVersion}`,
          `${device.vendor} ${device.model} processor`,
          `${device.hostname} uptime is ${formatUptime(device.uptimeSeconds)}`,
          `System image file is "flash:${device.model.toLowerCase().replace(/\s+/g, '-')}.bin"`,
          `Processor board ID ${device.serialNumber}`,
          `${device.interfaces.filter((i) => i.type !== 'power').length} Ethernet/Fiber interfaces`,
          `Configuration register is 0x2102`,
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'arp') {
      const arp = buildArpTable(device, devices, cables);
      if (arp.length === 0) return { lines: ['ARP table is empty.'], nextSession: session, mutations };
      return {
        lines: [
          'Protocol  Address          Age (min)  Hardware Addr      Type   Interface',
          ...arp.map(
            (a) =>
              `Internet  ${a.ip.padEnd(16)} ${String(a.ageMin).padEnd(10)} ${a.mac.padEnd(18)} ARPA   ${a.interfaceName}`
          ),
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'mac') {
      const macs = buildMacAddressTable(device, devices, cables);
      if (macs.length === 0) return { lines: ['Mac Address Table is empty.'], nextSession: session, mutations };
      return {
        lines: [
          '          Mac Address Table',
          '-------------------------------------------',
          'Vlan    Mac Address       Type        Ports',
          '----    -----------       --------    -----',
          ...macs.map((m) => `${String(m.vlanId).padEnd(8)}${m.mac.padEnd(18)}${m.type.padEnd(12)}${m.port}`),
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'vlan') {
      let vlanList = vlans;
      if (cmdTokens[2]) {
        const vSub = matchKeyword(cmdTokens[2], ['brief', 'summary', 'id']);
        if (!vSub.match) {
          return {
            isError: true,
            lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[2]), `% Invalid input detected at '^' marker.`),
            nextSession: session,
            mutations,
          };
        }
        if (vSub.match === 'summary') {
          return {
            lines: [
              `Number of existing VLANs                     : ${vlans.length}`,
              `Number of existing VTP VLANs                 : ${vlans.length}`,
              `Number of existing extended VLANs            : ${vlans.filter((v) => v.id > 1005).length}`,
            ],
            nextSession: session,
            mutations,
          };
        }
        if (vSub.match === 'id') {
          const vid = Number(cmdTokens[3]);
          if (!Number.isInteger(vid)) {
            return { isError: true, lines: ['% Incomplete command. Usage: show vlan id <1-4094>'], nextSession: session, mutations };
          }
          vlanList = vlans.filter((v) => v.id === vid);
          if (vlanList.length === 0) {
            return { isError: true, lines: [`VLAN id ${vid} not found in current VLAN database`], nextSession: session, mutations };
          }
        }
      }
      return {
        lines: [
          'VLAN Name                             Status    Ports',
          '---- -------------------------------- --------- -------------------------------',
          ...vlanList.map((v) => {
            const ports = device.interfaces
              .filter((i) => i.type !== 'power' && (i.vlanId === v.id || i.allowedVlans?.includes(v.id)))
              .map((i) => i.name)
              .join(', ');
            return `${String(v.id).padEnd(5)}${v.name.padEnd(33)}active    ${ports}`;
          }),
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'spanning-tree') {
      return {
        lines: [
          'VLAN0001',
          '  Spanning tree enabled protocol rstp',
          `  Root ID    Priority    24577`,
          `             Address     ${device.interfaces[0]?.mac || '02:00:00:00:00:01'}`,
          `             This bridge is the root`,
          '',
          'Interface           Role Sts Cost      Prio.Nbr Type',
          '------------------- ---- --- --------- -------- --------------------------------',
          ...device.interfaces
            .filter((i) => i.type !== 'power')
            .slice(0, 12)
            .map((i) => {
              const st = getInterfaceLinkStatus(i, device, devices, cables);
              const role = i.portMode === 'trunk' ? 'Desg' : 'Desg';
              const sts = st === 'connected' ? 'FWD' : st === 'disabled' ? 'BLK' : 'LIS';
              return `${i.name.padEnd(20)}${role.padEnd(5)}${sts.padEnd(4)}4         128.1    P2p`;
            }),
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'cdp' || s1 === 'lldp') {
      const neighbors = cables
        .filter((c) => c.type !== 'power' && (c.sourceDeviceId === device.id || c.targetDeviceId === device.id))
        .map((c) => {
          const ep = getConnectedEndpoint(c, device.id);
          const localIf = device.interfaces.find((i) => i.id === ep.localInterfaceId);
          const remote = devices.find((d) => d.id === ep.deviceId);
          const remoteIf = remote?.interfaces.find((i) => i.id === ep.interfaceId);
          if (!remote || !localIf) return null;
          return `${remote.hostname.padEnd(18)} ${localIf.name.padEnd(12)} 140     ${remote.category.slice(0, 10).padEnd(11)} ${remote.model.slice(0, 12).padEnd(13)} ${remoteIf?.name || '-'}`;
        })
        .filter(Boolean) as string[];
      return {
        lines: [
          `Capability Codes: R - Router, S - Switch, H - Host`,
          `Device ID          Local Intrfce Holdtme Capability  Platform      Port ID`,
          ...(neighbors.length ? neighbors : ['(no neighbors discovered)']),
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'protocols') {
      return {
        lines: [
          'Global values:',
          '  Internet Protocol routing is enabled',
          ...device.interfaces
            .filter((i) => i.type !== 'power')
            .map((i) => {
              const st = getInterfaceLinkStatus(i, device, devices, cables);
              return `${i.name} is ${i.enabled ? 'up' : 'administratively down'}, line protocol is ${st === 'connected' ? 'up' : 'down'}`;
            }),
        ],
        nextSession: session,
        mutations,
      };
    }

    if (s1 === 'interfaces') {
      const sub = cmdTokens[2] ? matchKeyword(cmdTokens[2], ['status', 'trunk']) : { match: null, ambiguous: false, matches: [] };
      if (cmdTokens[2] && sub.match === 'status') {
        return {
          lines: [
            'Port         Name               Status       Vlan       Duplex  Speed Type',
            ...device.interfaces
              .filter((i) => i.type !== 'power')
              .map((i) => {
                const st = getInterfaceLinkStatus(i, device, devices, cables);
                const vl = i.portMode === 'trunk' ? 'trunk' : String(i.vlanId);
                return `${i.name.padEnd(13)}${(i.description || '').slice(0, 18).padEnd(19)}${st.padEnd(13)}${vl.padEnd(11)}${i.duplex.padEnd(8)}${String(i.speedMbps).padEnd(6)}${i.type}`;
              }),
          ],
          nextSession: session,
          mutations,
        };
      }
      if (cmdTokens[2] && sub.match === 'trunk') {
        const trunks = device.interfaces.filter((i) => i.portMode === 'trunk' && i.type !== 'power');
        if (trunks.length === 0) return { lines: ['No trunk ports configured.'], nextSession: session, mutations };
        return {
          lines: [
            'Port        Mode             Encapsulation  Status        Native vlan',
            ...trunks.map(
              (i) =>
                `${i.name.padEnd(12)}on               802.1q         trunking      ${i.vlanId}`
            ),
            '',
            'Port        Vlans allowed on trunk',
            ...trunks.map(
              (i) => `${i.name.padEnd(12)}${i.allowedVlans?.join(',') || '1-4094'}`
            ),
          ],
          nextSession: session,
          mutations,
        };
      }
      // Full `show interfaces` or specific `show interfaces <if>`
      const allDataIfs = device.interfaces.filter((x) => x.type !== 'power');
      let targetIfs = allDataIfs;
      if (cmdTokens[2]) {
        const ifLookup = resolveInterface(cmdTokens.slice(2).join(''), allDataIfs);
        if (!ifLookup.iface) {
          return {
            isError: true,
            lines: [ifLookup.ambiguous ? `% Ambiguous interface: ${cmdTokens.slice(2).join(' ')} (${ifLookup.candidates.join(', ')})` : `% Invalid input detected at '^' marker.`],
            nextSession: session,
            mutations,
          };
        }
        targetIfs = [ifLookup.iface];
      }
      const out: string[] = [];
      for (const i of targetIfs) {
        const cable = getCableForInterface(cables, device.id, i.id);
        const link = cable ? evaluateCableStatus(cable, devices) : null;
        const proto = !i.enabled ? 'down' : link?.up && link.vlanCompatible ? 'up' : 'down';
        out.push(`${i.name} is ${i.enabled ? 'up' : 'administratively down'}, line protocol is ${proto}`);
        if (i.description) out.push(`  Description: ${i.description}`);
        out.push(`  Hardware is ${i.type}, address is ${i.mac}`);
        if (i.ip) out.push(`  Internet address is ${i.ip}/${i.cidr ?? 24} (${cidrToMask(i.cidr ?? 24)})`);
        out.push(`  MTU 1500 bytes, BW ${i.speedMbps * 1000} Kbit/sec, ${i.duplex}-duplex, VLAN ${i.vlanId} (${i.portMode})`);
      }
      return { lines: out, nextSession: session, mutations };
    }

    if (s1 === 'ip') {
      if (!cmdTokens[2]) {
        return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      }
      const sub = matchKeyword(cmdTokens[2], ['interface', 'route', 'protocols']);
      if (sub.ambiguous) {
        return { isError: true, lines: [`% Ambiguous command: "${rawInput}"`], nextSession: session, mutations };
      }
      if (!sub.match) {
        return {
          isError: true,
          lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[2]), `% Invalid input detected at '^' marker.`),
          nextSession: session,
          mutations,
        };
      }
      if (sub.match === 'interface') {
        const brief = cmdTokens[3] ? matchKeyword(cmdTokens[3], ['brief']) : { match: 'brief', ambiguous: false, matches: [] };
        if (!brief.match) {
          return {
            isError: true,
            lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[3]), `% Invalid input detected at '^' marker.`),
            nextSession: session,
            mutations,
          };
        }
        return {
          lines: [
            'Interface              IP-Address      OK? Method Status                Protocol',
            ...device.interfaces
              .filter((i) => i.type !== 'power')
              .map((i) => {
                const st = getInterfaceLinkStatus(i, device, devices, cables);
                const statusStr = !i.enabled ? 'administratively down' : st === 'connected' ? 'up' : 'down';
                const protoStr = st === 'connected' ? 'up' : 'down';
                return `${i.name.padEnd(23)}${(i.ip || 'unassigned').padEnd(16)}YES manual ${statusStr.padEnd(22)}${protoStr}`;
              }),
          ],
          nextSession: session,
          mutations,
        };
      }
      if (sub.match === 'route') {
        const routes = getEffectiveRoutes(device);
        return {
          lines: [
            'Codes: C - connected, S - static, * - candidate default',
            `Gateway of last resort is ${device.defaultGateway || 'not set'}`,
            '',
            ...routes.map((r) => {
              const code = r.sourceType === 'connected' ? 'C ' : r.sourceType === 'default' ? 'S*' : 'S ';
              return `${code}   ${r.destination.padEnd(19)} [${r.administrativeDistance}/0] via ${r.nextHop}, ${r.interfaceName}`;
            }),
          ],
          nextSession: session,
          mutations,
        };
      }
      return {
        lines: [
          'Routing Protocol is "static"',
          `  Default gateway: ${device.defaultGateway || 'none'}`,
          `  Static routes configured: ${device.routes.length}`,
          `  Connected networks: ${device.interfaces.filter((i) => i.ip).map((i) => formatIpCidr(i.ip, i.cidr)).join(', ') || 'none'}`,
        ],
        nextSession: session,
        mutations,
      };
    }
  }

  // GLOBAL CONFIG COMMANDS
  if (effectiveLevel === 'config') {
    if (resolvedCmd === 'hostname') {
      if (!cmdTokens[1]) return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      const newHost = cmdTokens[1];
      mutations.push({ kind: 'set_hostname', hostname: newHost });
      return { lines: [], nextSession: session, mutations };
    }

    if (resolvedCmd === 'interface') {
      if (!cmdTokens[1]) return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      const ifSpec = cmdTokens.slice(1).join('');
      const res = resolveInterface(ifSpec, device.interfaces.filter((i) => i.type !== 'power'));
      if (res.ambiguous) {
        return {
          isError: true,
          lines: [`% Ambiguous interface: ${ifSpec} (${res.candidates.join(', ')})`],
          nextSession: session,
          mutations,
        };
      }
      if (!res.iface) {
        return {
          isError: true,
          lines: ['% Invalid interface type and number'],
          nextSession: session,
          mutations,
        };
      }
      return {
        lines: [],
        nextSession: withLevel(session, 'config-if', {
          selectedInterfaceId: res.iface.id,
          selectedInterfaceName: res.iface.name,
        }),
        mutations,
      };
    }

    if (resolvedCmd === 'vlan') {
      const vid = Number(cmdTokens[1]);
      if (!cmdTokens[1] || !Number.isInteger(vid) || vid < 1 || vid > 4094) {
        return {
          isError: true,
          lines: ['% Invalid VLAN ID. Must be between 1 and 4094.'],
          nextSession: session,
          mutations,
        };
      }
      const existing = vlans.find((v) => v.id === vid);
      if (!existing) {
        mutations.push({
          kind: 'upsert_vlan',
          vlan: { id: vid, name: `VLAN${String(vid).padStart(4, '0')}`, subnet: `192.168.${vid % 250}.0/24`, gateway: `192.168.${vid % 250}.1` },
        });
      }
      return {
        lines: [],
        nextSession: withLevel(session, 'config-vlan', { selectedVlanId: vid }),
        mutations,
      };
    }

    if (resolvedCmd === 'ip') {
      if (!cmdTokens[1]) return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      const sub = matchKeyword(cmdTokens[1], ['route', 'default-gateway']);
      if (!sub.match) {
        return {
          isError: true,
          lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[1]), `% Invalid input detected at '^' marker.`),
          nextSession: session,
          mutations,
        };
      }
      if (sub.match === 'default-gateway') {
        if (!cmdTokens[2] || !isValidIPv4(cmdTokens[2])) {
          return { isError: true, lines: ['% Invalid IP address'], nextSession: session, mutations };
        }
        mutations.push({ kind: 'set_default_gateway', gateway: cmdTokens[2] });
        return { lines: [], nextSession: session, mutations };
      }
      // ip route <dest> <mask> <next-hop>
      if (cmdTokens.length < 5) {
        return { isError: true, lines: ['% Incomplete command. Usage: ip route <network> <mask> <next-hop>'], nextSession: session, mutations };
      }
      const [, , net, mask, nh] = cmdTokens;
      if (!isValidIPv4(net) || !isValidSubnetMask(mask) || !isValidIPv4(nh)) {
        return { isError: true, lines: ['% Invalid IP address or subnet mask'], nextSession: session, mutations };
      }
      const cidr = maskToCidr(mask);
      const outIf = device.interfaces.find((i) => i.enabled && i.type !== 'power')?.name || 'port1';
      mutations.push({
        kind: 'add_route',
        route: {
          destination: `${net}/${cidr}`,
          nextHop: nh,
          interfaceName: outIf,
          administrativeDistance: 1,
          status: 'active',
          type: net === '0.0.0.0' && cidr === 0 ? 'default' : 'static',
        },
      });
      return { lines: [], nextSession: session, mutations };
    }

    if (resolvedCmd === 'no' && cmdTokens[1] && matchKeyword(cmdTokens[1], ['ip']).match === 'ip' && cmdTokens[2] && matchKeyword(cmdTokens[2], ['route']).match === 'route' && cmdTokens[3] && cmdTokens[4]) {
      const cidr = maskToCidr(cmdTokens[4]);
      mutations.push({ kind: 'delete_route', destination: `${cmdTokens[3]}/${cidr}` });
      return { lines: [], nextSession: session, mutations };
    }
  }

  // INTERFACE CONFIG COMMANDS
  if (effectiveLevel === 'config-if') {
    const targetIf = device.interfaces.find((i) => i.id === session.selectedInterfaceId);
    if (!targetIf) {
      return {
        isError: true,
        lines: ['% No interface selected. Returning to config mode.'],
        nextSession: withLevel(session, 'config'),
        mutations,
      };
    }

    if (resolvedCmd === 'shutdown') {
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { enabled: false } });
      return {
        lines: [`%LINK-5-CHANGED: Interface ${targetIf.name}, changed state to administratively down`],
        nextSession: session,
        mutations,
      };
    }

    if (resolvedCmd === 'no') {
      if (!cmdTokens[1]) return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      const neg = matchKeyword(cmdTokens[1], ['shutdown', 'ip', 'description']);
      if (neg.match === 'shutdown') {
        mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { enabled: true } });
        return {
          lines: [`%LINK-3-UPDOWN: Interface ${targetIf.name}, changed state to up`],
          nextSession: session,
          mutations,
        };
      }
      if (neg.match === 'ip') {
        mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { ip: undefined, cidr: undefined } });
        return { lines: [], nextSession: session, mutations };
      }
      if (neg.match === 'description') {
        mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { description: '' } });
        return { lines: [], nextSession: session, mutations };
      }
    }

    if (resolvedCmd === 'description') {
      const desc = cmdTokens.slice(1).join(' ');
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { description: desc } });
      return { lines: [], nextSession: session, mutations };
    }

    if (resolvedCmd === 'speed') {
      const spd = Number(cmdTokens[1]);
      if (![10, 100, 1000, 2500, 10000].includes(spd)) {
        return { isError: true, lines: ['% Invalid speed. Use 10, 100, 1000, 2500, or 10000.'], nextSession: session, mutations };
      }
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { speedMbps: spd } });
      return { lines: [], nextSession: session, mutations };
    }

    if (resolvedCmd === 'duplex') {
      const dup = matchKeyword(cmdTokens[1] || '', ['auto', 'full', 'half']);
      if (!dup.match) {
        return { isError: true, lines: ['% Invalid duplex mode. Use auto, full, or half.'], nextSession: session, mutations };
      }
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { duplex: dup.match as 'auto' | 'full' | 'half' } });
      return { lines: [], nextSession: session, mutations };
    }

    if (resolvedCmd === 'ip') {
      if (!cmdTokens[1] || !matchKeyword(cmdTokens[1], ['address']).match) {
        return { isError: true, lines: ['% Invalid input detected at \'^\' marker.'], nextSession: session, mutations };
      }
      const ip = cmdTokens[2];
      const mask = cmdTokens[3];
      if (!ip || !mask) {
        return { isError: true, lines: ['% Incomplete command. Usage: ip address <ip> <mask>'], nextSession: session, mutations };
      }
      if (!isValidIPv4(ip)) {
        return { isError: true, lines: ['% Invalid IP address'], nextSession: session, mutations };
      }
      if (!isValidSubnetMask(mask)) {
        return { isError: true, lines: ['% Bad mask ' + mask], nextSession: session, mutations };
      }
      mutations.push({
        kind: 'update_interface',
        interfaceId: targetIf.id,
        patch: { ip, cidr: maskToCidr(mask), portMode: 'routed' },
      });
      return { lines: [], nextSession: session, mutations };
    }

    if (resolvedCmd === 'switchport') {
      if (!cmdTokens[1]) return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      const swSub = matchKeyword(cmdTokens[1], ['mode', 'access', 'trunk']);
      if (!swSub.match) {
        return {
          isError: true,
          lines: caretLines(rawInput, rawInput.indexOf(cmdTokens[1]), `% Invalid input detected at '^' marker.`),
          nextSession: session,
          mutations,
        };
      }
      if (swSub.match === 'mode') {
        const modeVal = matchKeyword(cmdTokens[2] || '', ['access', 'trunk']);
        if (!modeVal.match) {
          return { isError: true, lines: ['% Invalid switchport mode. Use access or trunk.'], nextSession: session, mutations };
        }
        mutations.push({
          kind: 'update_interface',
          interfaceId: targetIf.id,
          patch: { portMode: modeVal.match as 'access' | 'trunk' },
        });
        return { lines: [], nextSession: session, mutations };
      }
      if (swSub.match === 'access' && cmdTokens[2] && matchKeyword(cmdTokens[2], ['vlan']).match === 'vlan') {
        const vid = Number(cmdTokens[3]);
        if (!Number.isInteger(vid) || vid < 1 || vid > 4094) {
          return { isError: true, lines: ['% Invalid VLAN ID (1-4094).'], nextSession: session, mutations };
        }
        mutations.push({
          kind: 'update_interface',
          interfaceId: targetIf.id,
          patch: { portMode: 'access', vlanId: vid },
        });
        return { lines: [], nextSession: session, mutations };
      }
      if (swSub.match === 'trunk' && cmdTokens[2] && matchKeyword(cmdTokens[2], ['allowed']).match === 'allowed' && cmdTokens[3] && matchKeyword(cmdTokens[3], ['vlan']).match === 'vlan') {
        const parsed = parseVlanList(cmdTokens[4] || '');
        if (!parsed) {
          return { isError: true, lines: ['% Invalid VLAN list. Example: 10,20,30'], nextSession: session, mutations };
        }
        mutations.push({
          kind: 'update_interface',
          interfaceId: targetIf.id,
          patch: { portMode: 'trunk', allowedVlans: parsed },
        });
        return { lines: [], nextSession: session, mutations };
      }
    }
  }

  // VLAN CONFIG COMMANDS
  if (effectiveLevel === 'config-vlan') {
    const vid = session.selectedVlanId;
    if (resolvedCmd === 'name' && vid) {
      const vName = cmdTokens.slice(1).join(' ');
      if (!vName) return { isError: true, lines: ['% Incomplete command.'], nextSession: session, mutations };
      const existing = vlans.find((v) => v.id === vid);
      mutations.push({
        kind: 'upsert_vlan',
        vlan: {
          id: vid,
          name: vName,
          subnet: existing?.subnet || `192.168.${vid % 250}.0/24`,
          gateway: existing?.gateway || `192.168.${vid % 250}.1`,
          description: existing?.description,
          color: existing?.color,
        },
      });
      return { lines: [], nextSession: session, mutations };
    }
  }

  return {
    isError: true,
    lines: caretLines(rawInput, 0, `% Invalid input detected at '^' marker.`),
    nextSession: session,
    mutations,
  };
}
