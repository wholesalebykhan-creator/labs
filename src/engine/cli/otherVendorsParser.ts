import type { Cable, Device, VLAN } from '../../types/network';
import { cidrToMask, isValidIPv4, maskToCidr } from '../ipUtils';
import { buildMacAddressTable } from '../layer2Engine';
import { buildArpTable } from '../layer3Engine';
import { simulateDnsLookup, simulatePing, simulateTraceroute } from '../networkEngine';
import { getEffectiveRoutes } from '../routingEngine';
import {
  formatUptime,
  generateRunningConfig,
  getInterfaceLinkStatus,
  isValidSubnetMask,
  matchKeyword,
  parseVlanList,
  resolveInterface,
} from './cliHelpers';
import type { CliExecutionOutput, CliMutation, CliSessionState } from './cliTypes';

export function executeHuaweiVrp(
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
    return {
      lines: [
        '  system-view             Enter system view (sys)',
        '  display                 Display current system info (dis cu / dis ip int br / dis ip rout / dis arp / dis vl / dis mac)',
        '  interface               Enter interface view',
        '  vlan                    Create/enter VLAN view',
        '  sysname                 Change system hostname',
        '  ip route-static         Configure static IPv4 route',
        '  ping / tracert          Diagnostic tools',
        '  save                    Save current configuration',
        '  quit / return           Exit current or return to user view',
      ],
      nextSession: session,
      mutations,
    };
  }

  const tokens = input.split(/\s+/);
  const t0 = tokens[0].toLowerCase();

  if (t0 === 'clear' || t0 === 'cls') return { lines: [], clear: true, nextSession: session, mutations };

  if (t0 === 'return') {
    return {
      lines: [],
      nextSession: { ...session, huaweiLevel: 'user', selectedInterfaceId: undefined, selectedInterfaceName: undefined, selectedVlanId: undefined },
      mutations,
    };
  }

  if (t0 === 'quit' || t0 === 'q') {
    if (session.huaweiLevel === 'interface' || session.huaweiLevel === 'vlan') {
      return { lines: [], nextSession: { ...session, huaweiLevel: 'system', selectedInterfaceId: undefined, selectedInterfaceName: undefined, selectedVlanId: undefined }, mutations };
    }
    if (session.huaweiLevel === 'system') {
      return { lines: [], nextSession: { ...session, huaweiLevel: 'user' }, mutations };
    }
    return { lines: ['Closing VRP session...'], exit: true, nextSession: session, mutations };
  }

  if (matchKeyword(t0, ['system-view'], 3).match === 'system-view') {
    return {
      lines: ['Enter system view, return user view with Ctrl+Z or "return".'],
      nextSession: { ...session, huaweiLevel: 'system' },
      mutations,
    };
  }

  if (t0 === 'save') {
    const cfg = generateRunningConfig(device, vlans, 'huawei');
    mutations.push({ kind: 'save_startup_config', configText: cfg });
    return {
      lines: [
        'The current configuration will be written to the device.',
        'Save the configuration? [Y/N]: y',
        'Configuration is saved to device successfully.',
      ],
      nextSession: session,
      mutations,
    };
  }

  if (matchKeyword(t0, ['display'], 3).match === 'display') {
    const d1 = tokens[1] ? tokens[1].toLowerCase() : '';
    const d2 = tokens[2] ? tokens[2].toLowerCase() : '';
    if (d1.startsWith('cu')) {
      return { lines: generateRunningConfig(device, vlans, 'huawei').split('\n'), nextSession: session, mutations };
    }
    if (d1 === 'ip' && d2.startsWith('int')) {
      return {
        lines: [
          'Interface                         IP Address/Mask      Physical   Protocol',
          ...device.interfaces
            .filter((i) => i.type !== 'power')
            .map((i) => {
              const st = getInterfaceLinkStatus(i, device, devices, cables);
              const phys = !i.enabled ? '*down' : st === 'connected' ? 'up' : 'down';
              const proto = st === 'connected' ? 'up' : 'down';
              return `${i.name.padEnd(34)}${(i.ip ? `${i.ip}/${i.cidr ?? 24}` : 'unassigned').padEnd(21)}${phys.padEnd(11)}${proto}`;
            }),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (d1.startsWith('int')) {
      return {
        lines: [
          'PHY: Physical  *down: administratively down',
          'Interface                     PHY   Protocol  InUti OutUti',
          ...device.interfaces
            .filter((i) => i.type !== 'power')
            .map((i) => {
              const st = getInterfaceLinkStatus(i, device, devices, cables);
              const phys = !i.enabled ? '*down' : st === 'connected' ? 'up' : 'down';
              return `${i.name.padEnd(30)}${phys.padEnd(6)}${(st === 'connected' ? 'up' : 'down').padEnd(10)}0%    0%`;
            }),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (d1 === 'ip' && d2.startsWith('rout')) {
      const routes = getEffectiveRoutes(device);
      return {
        lines: [
          'Route Flags: R - relay, D - download to fib',
          'Destination/Mask    Proto   Pre  Cost  Flags NextHop         Interface',
          ...routes.map((r) => `${r.destination.padEnd(20)}${(r.sourceType === 'connected' ? 'Direct' : 'Static').padEnd(8)}${String(r.administrativeDistance).padEnd(5)}0     D     ${r.nextHop.padEnd(16)}${r.interfaceName}`),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (d1.startsWith('arp')) {
      const arp = buildArpTable(device, devices, cables);
      return {
        lines: [
          'IP ADDRESS      MAC ADDRESS     EXPIRE(M) TYPE        INTERFACE',
          ...arp.map((a) => `${a.ip.padEnd(16)}${a.mac.padEnd(16)}${String(a.ageMin).padEnd(10)}D-0         ${a.interfaceName}`),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (d1.startsWith('vl')) {
      return {
        lines: [
          'VID  Type    Ports',
          ...vlans.map((v) => `${String(v.id).padEnd(5)}common  ${device.interfaces.filter((i) => i.vlanId === v.id).map((i) => i.name).join(' ') || '-'}`),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (d1.startsWith('mac')) {
      const macs = buildMacAddressTable(device, devices, cables);
      return {
        lines: [
          'MAC Address     VLAN/VSI   Learned-From   Type',
          ...macs.map((m) => `${m.mac.padEnd(16)}${String(m.vlanId).padEnd(11)}${m.port.padEnd(15)}${m.type}`),
        ],
        nextSession: session,
        mutations,
      };
    }
    if (d1.startsWith('ver') || d1.startsWith('dev')) {
      return {
        lines: [
          `Huawei Versatile Routing Platform Software`,
          `VRP (R) software, Version ${device.firmwareVersion}`,
          `${device.model} uptime is ${formatUptime(device.uptimeSeconds)}`,
          `Serial Number: ${device.serialNumber}`,
        ],
        nextSession: session,
        mutations,
      };
    }
  }

  if (t0 === 'ping' && tokens[1]) {
    const res = simulatePing(device, tokens[1], devices, cables);
    return { lines: res.lines, isError: !res.success, nextSession: session, mutations };
  }
  if ((t0 === 'tracert' || t0 === 'traceroute') && tokens[1]) {
    const res = simulateTraceroute(device, tokens[1], devices, cables);
    return {
      isError: !res.success,
      lines: res.hops.map((h) => (h.status === 'ok' ? ` ${h.hop} ${h.ip} (${h.hostname}) ${h.latencyMs.toFixed(1)} ms` : ` ${h.hop} * * *`)),
      nextSession: session,
      mutations,
    };
  }

  // System view commands
  if (session.huaweiLevel === 'system') {
    if (t0 === 'sysname' && tokens[1]) {
      mutations.push({ kind: 'set_hostname', hostname: tokens[1] });
      return { lines: [], nextSession: session, mutations };
    }
    if (matchKeyword(t0, ['interface'], 3).match === 'interface' && tokens[1]) {
      const res = resolveInterface(tokens.slice(1).join(''), device.interfaces.filter((i) => i.type !== 'power'));
      if (!res.iface) return { isError: true, lines: ['Error: Wrong interface name.'], nextSession: session, mutations };
      return {
        lines: [],
        nextSession: { ...session, huaweiLevel: 'interface', selectedInterfaceId: res.iface.id, selectedInterfaceName: res.iface.name },
        mutations,
      };
    }
    if (t0 === 'vlan' && tokens[1]) {
      const vid = Number(tokens[1]);
      if (!Number.isInteger(vid) || vid < 1 || vid > 4094) return { isError: true, lines: ['Error: Invalid VLAN ID.'], nextSession: session, mutations };
      return { lines: [], nextSession: { ...session, huaweiLevel: 'vlan', selectedVlanId: vid }, mutations };
    }
    if (t0 === 'ip' && tokens[1] === 'route-static' && tokens.length >= 5) {
      const [, , net, mask, nh] = tokens;
      if (!isValidIPv4(net) || !isValidSubnetMask(mask) || !isValidIPv4(nh)) {
        return { isError: true, lines: ['Error: Invalid IP address or mask.'], nextSession: session, mutations };
      }
      mutations.push({
        kind: 'add_route',
        route: {
          destination: `${net}/${maskToCidr(mask)}`,
          nextHop: nh,
          interfaceName: device.interfaces.find((i) => i.type !== 'power')?.name || 'GE0/0/1',
          administrativeDistance: 60,
          status: 'active',
          type: 'static',
        },
      });
      return { lines: [], nextSession: session, mutations };
    }
  }

  // Interface view
  if (session.huaweiLevel === 'interface') {
    const targetIf = device.interfaces.find((i) => i.id === session.selectedInterfaceId);
    if (!targetIf) return { isError: true, lines: ['Error: No interface selected.'], nextSession: { ...session, huaweiLevel: 'system' }, mutations };

    if (t0 === 'shutdown') {
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { enabled: false } });
      return { lines: [], nextSession: session, mutations };
    }
    if (t0 === 'undo' && tokens[1] === 'shutdown') {
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { enabled: true } });
      return { lines: [], nextSession: session, mutations };
    }
    if (t0 === 'description') {
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { description: tokens.slice(1).join(' ') } });
      return { lines: [], nextSession: session, mutations };
    }
    if (t0 === 'ip' && tokens[1] === 'address' && tokens[2] && tokens[3]) {
      if (!isValidIPv4(tokens[2]) || !isValidSubnetMask(tokens[3])) {
        return { isError: true, lines: ['Error: Invalid IP address or mask.'], nextSession: session, mutations };
      }
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { ip: tokens[2], cidr: maskToCidr(tokens[3]), portMode: 'routed' } });
      return { lines: [], nextSession: session, mutations };
    }
    if (t0 === 'port' && tokens[1] === 'link-type' && (tokens[2] === 'access' || tokens[2] === 'trunk')) {
      mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { portMode: tokens[2] } });
      return { lines: [], nextSession: session, mutations };
    }
    if (t0 === 'port' && tokens[1] === 'default' && tokens[2] === 'vlan' && tokens[3]) {
      const vid = Number(tokens[3]);
      if (Number.isInteger(vid) && vid >= 1 && vid <= 4094) {
        mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { vlanId: vid, portMode: 'access' } });
        return { lines: [], nextSession: session, mutations };
      }
    }
    if (t0 === 'port' && tokens[1] === 'trunk' && tokens[2] === 'allow-pass' && tokens[3] === 'vlan' && tokens[4]) {
      const list = parseVlanList(tokens.slice(4).join(','));
      if (list) {
        mutations.push({ kind: 'update_interface', interfaceId: targetIf.id, patch: { allowedVlans: list, portMode: 'trunk' } });
        return { lines: [], nextSession: session, mutations };
      }
    }
  }

  return { isError: true, lines: [`Error: Unrecognized command found at '^' position.`], nextSession: session, mutations };
}

export function executeSophosCli(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  session: CliSessionState
): CliExecutionOutput {
  const input = rawInput.trim();
  const lower = input.toLowerCase();
  const tokens = input.split(/\s+/);
  const mutations: CliMutation[] = [];

  if (!input) return { lines: [], nextSession: session, mutations };
  if (lower === 'clear' || lower === 'cls') return { lines: [], clear: true, nextSession: session, mutations };
  if (lower === 'exit' || lower === 'quit') return { lines: ['Exiting Sophos XGS CLI...'], exit: true, nextSession: session, mutations };

  if (lower === 'help' || lower === '?') {
    return {
      lines: [
        'Sophos XGS Restricted Device Console (Simulated):',
        '  system status         Show appliance model, firmware, serial, uptime',
        '  interface status      Show port IP, link status, speed, and zone',
        '  routing information   Display active routing table',
        '  arp information       Display neighbor ARP table',
        '  ping <ip|host>        Send ICMP echo probe',
        '  traceroute <ip|host>  Trace Layer 3 path',
        '  dns diagnostics       Verify DNS resolution',
        '  vpn status            Display IPsec/SSL VPN tunnel status',
        '  service status        Show running firewall services',
        '  exit                  Close console',
        'Note: Configuration changes are performed via Sophos WebAdmin (HTTPS :4444).',
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'system status') {
    return {
      lines: [
        `Appliance:  ${device.vendor} ${device.model}`,
        `Hostname:   ${device.hostname}`,
        `Firmware:   SFOS ${device.firmwareVersion} (simulated)`,
        `Serial:     ${device.serialNumber}`,
        `Uptime:     ${formatUptime(device.uptimeSeconds)}`,
        `WebAdmin:   https://${device.interfaces.find((i) => i.ip)?.ip || '192.168.10.254'}:4444`,
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'interface status') {
    return {
      lines: [
        'Port        IP/CIDR             VLAN  Status',
        ...device.interfaces
          .filter((i) => i.type !== 'power')
          .map((i) => {
            const st = getInterfaceLinkStatus(i, device, devices, cables);
            return `${i.name.padEnd(12)}${(i.ip ? `${i.ip}/${i.cidr ?? 24}` : 'unassigned').padEnd(20)}${String(i.vlanId).padEnd(6)}${st}`;
          }),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'routing information') {
    const routes = getEffectiveRoutes(device);
    return {
      lines: routes.map((r) => `${r.destination.padEnd(20)} via ${r.nextHop.padEnd(16)} dev ${r.interfaceName}`),
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'arp information') {
    const arp = buildArpTable(device, devices, cables);
    return {
      lines: arp.length ? arp.map((a) => `${a.ip.padEnd(16)} ${a.mac.padEnd(18)} ${a.interfaceName}`) : ['ARP cache empty.'],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'dns diagnostics') {
    const res = simulateDnsLookup(device, 'file.corp.local', devices, cables);
    return {
      isError: !res.success,
      lines: [`DNS Server: ${res.serverIp}`, `Query: file.corp.local`, `Result: ${res.reason}`, ...res.records.map((r) => `${r.type} ${r.name} -> ${r.value}`)],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'vpn status') {
    const tunnels = device.vpnTunnels || [];
    const vpnOn = device.services.some((s) => s.name === 'VPN' && s.enabled);
    return {
      lines: [
        `VPN Subsystem: ${vpnOn ? 'RUNNING' : 'STOPPED'}`,
        ...(tunnels.length
          ? tunnels.map((t) => `${t.name.padEnd(20)} ${t.type.toUpperCase().padEnd(6)} Peer ${t.peerAddress.padEnd(16)} ${t.status.toUpperCase()}`)
          : ['No tunnels configured.']),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'service status') {
    return {
      lines: device.services.map((s) => `${s.name.padEnd(14)} ${s.enabled ? 'RUNNING' : 'STOPPED'}  (${s.protocol}/${s.port})`),
      nextSession: session,
      mutations,
    };
  }

  if (tokens[0].toLowerCase() === 'ping' && tokens[1]) {
    const res = simulatePing(device, tokens[1], devices, cables);
    return { lines: res.lines, isError: !res.success, nextSession: session, mutations };
  }

  if (tokens[0].toLowerCase() === 'traceroute' && tokens[1]) {
    const res = simulateTraceroute(device, tokens[1], devices, cables);
    return {
      isError: !res.success,
      lines: res.hops.map((h) => (h.status === 'ok' ? `${h.hop}  ${h.hostname} (${h.ip})  ${h.latencyMs.toFixed(1)} ms` : `${h.hop}  * * *`)),
      nextSession: session,
      mutations,
    };
  }

  return {
    isError: true,
    lines: [
      `% Unsupported command in Sophos XGS restricted CLI: "${input}"`,
      `Type "help" to view supported diagnostic commands.`,
    ],
    nextSession: session,
    mutations,
  };
}

export function executeLinuxShell(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  session: CliSessionState
): CliExecutionOutput {
  const input = rawInput.trim();
  const lower = input.toLowerCase();
  const tokens = input.split(/\s+/);
  const mutations: CliMutation[] = [];

  if (!input) return { lines: [], nextSession: session, mutations };
  if (lower === 'clear') return { lines: [], clear: true, nextSession: session, mutations };
  if (lower === 'exit') return { lines: ['logout'], exit: true, nextSession: session, mutations };

  if (lower === 'help' || lower === '?') {
    return {
      lines: [
        'Simulated Linux shell commands:',
        '  ip a | ip addr         Show network interfaces & IPv4 addresses',
        '  ip r | ip route        Show kernel IP routing table',
        '  ifconfig [iface]       Display interface configuration',
        '  ping <ip|host>         Send ICMP echo requests',
        '  traceroute <ip|host>   Print route packets take',
        '  nslookup | dig <host>  Query internal DNS server',
        '  arp -a                 Display ARP neighbor cache',
        '  ss -tuln | netstat     List listening TCP/UDP services',
        '  hostname | uptime | free -h',
        '  systemctl status|start|stop <service>',
        '  clear | exit',
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'ip a' || lower === 'ip addr' || lower === 'ifconfig') {
    return {
      lines: device.interfaces
        .filter((i) => i.type !== 'power')
        .flatMap((i, idx) => [
          `${idx + 1}: ${i.name}: <${i.enabled ? 'UP,LOWER_UP' : 'DOWN'}> mtu 1500 state ${i.enabled ? 'UP' : 'DOWN'}`,
          `    link/ether ${i.mac.toLowerCase()}`,
          ...(i.ip ? [`    inet ${i.ip}/${i.cidr ?? 24} brd ${cidrToMask(i.cidr ?? 24)} scope global ${i.name}`] : []),
        ]),
      nextSession: session,
      mutations,
    };
  }

  if (lower.startsWith('ifconfig ')) {
    const iface = resolveInterface(tokens[1], device.interfaces).iface;
    if (!iface) return { isError: true, lines: [`${tokens[1]}: error fetching interface information: Device not found`], nextSession: session, mutations };
    return {
      lines: [
        `${iface.name}: flags=${iface.enabled ? 'UP,RUNNING' : 'DOWN'}  mtu 1500`,
        `        inet ${iface.ip || 'unassigned'}  netmask ${iface.ip ? cidrToMask(iface.cidr ?? 24) : '0.0.0.0'}  ether ${iface.mac.toLowerCase()}`,
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'ip r' || lower === 'ip route') {
    const routes = getEffectiveRoutes(device);
    return {
      lines: routes.map((r) =>
        r.destination === '0.0.0.0/0'
          ? `default via ${r.nextHop} dev ${r.interfaceName}`
          : `${r.destination} via ${r.nextHop} dev ${r.interfaceName}`
      ),
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'hostname') return { lines: [device.hostname], nextSession: session, mutations };
  if (lower === 'uptime') return { lines: [`up ${formatUptime(device.uptimeSeconds)},  1 user,  load average: 0.14, 0.18, 0.12`], nextSession: session, mutations };
  if (lower === 'free -h') {
    return {
      lines: [
        '              total        used        free      shared  buff/cache   available',
        'Mem:           16Gi       4.2Gi       8.9Gi       120Mi       2.9Gi        11Gi',
        'Swap:         2.0Gi          0B       2.0Gi',
      ],
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'arp -a') {
    const arp = buildArpTable(device, devices, cables);
    return {
      lines: arp.map((a) => `${a.hostname} (${a.ip}) at ${a.mac.toLowerCase()} [ether] on ${a.interfaceName}`),
      nextSession: session,
      mutations,
    };
  }

  if (lower === 'ss -tuln' || lower === 'netstat' || lower === 'netstat -tuln') {
    return {
      lines: [
        'Netid  State   Local Address:Port   Process',
        ...device.services
          .filter((s) => s.enabled)
          .map((s) => `${s.protocol.toLowerCase().padEnd(7)}LISTEN  0.0.0.0:${String(s.port).padEnd(13)}${s.name}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (tokens[0].toLowerCase() === 'ping' && tokens[1]) {
    const res = simulatePing(device, tokens[1], devices, cables);
    return { lines: res.lines, isError: !res.success, nextSession: session, mutations };
  }
  if (tokens[0].toLowerCase() === 'traceroute' && tokens[1]) {
    const res = simulateTraceroute(device, tokens[1], devices, cables);
    return {
      isError: !res.success,
      lines: res.hops.map((h) => (h.status === 'ok' ? ` ${h.hop}  ${h.hostname} (${h.ip})  ${h.latencyMs.toFixed(1)} ms` : ` ${h.hop}  * * *`)),
      nextSession: session,
      mutations,
    };
  }
  if ((tokens[0].toLowerCase() === 'nslookup' || tokens[0].toLowerCase() === 'dig') && tokens[1]) {
    const res = simulateDnsLookup(device, tokens[1], devices, cables);
    return {
      isError: !res.success,
      lines: [
        `Server:\t\t${res.serverIp}`,
        `Query:\t\t${tokens[1]}`,
        ...res.records.map((r) => `${r.name}\t${r.ttl}\tIN\t${r.type}\t${r.value}`),
        ...(res.records.length === 0 ? [res.reason] : []),
      ],
      nextSession: session,
      mutations,
    };
  }
  if (tokens[0].toLowerCase() === 'systemctl' && tokens[1] && tokens[2]) {
    const svc = device.services.find((s) => s.name.toLowerCase() === tokens[2].toLowerCase());
    if (!svc) return { isError: true, lines: [`Unit ${tokens[2]}.service could not be found.`], nextSession: session, mutations };
    if (tokens[1] === 'status') {
      return { lines: [`● ${svc.name}.service - ${svc.description}`, `   Active: ${svc.enabled ? 'active (running)' : 'inactive (dead)'}`], nextSession: session, mutations };
    }
    if (tokens[1] === 'start' || tokens[1] === 'stop') {
      mutations.push({ kind: 'toggle_service', serviceName: svc.name, enabled: tokens[1] === 'start' });
      return { lines: [`${svc.name}.service ${tokens[1] === 'start' ? 'started' : 'stopped'}.`], nextSession: session, mutations };
    }
  }

  return { isError: true, lines: [`bash: ${tokens[0]}: command not found`], nextSession: session, mutations };
}
