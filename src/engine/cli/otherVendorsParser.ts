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
import { findActiveDhcpServer } from './windowsCmdParser';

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

function normLinuxPath(cwd: string, target: string, home: string): string {
  if (!target || target === '~') return home;
  let raw = target.startsWith('~/') ? `${home}/${target.slice(2)}` : target;
  const combined = raw.startsWith('/') ? raw : `${cwd === '/' ? '' : cwd}/${raw}`;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return '/' + parts.join('/');
}

function getDefaultLinuxFs(device: Device): Record<string, string> {
  const home = device.category === 'Server' ? '/root' : '/home/admin';
  return {
    [`${home}/README.txt`]: `Host: ${device.hostname} (${device.model})\nTry: ip a, ip r, ls, cat /etc/hosts, sudo systemctl status ssh`,
    '/etc/hostname': `${device.hostname}\n`,
    '/etc/hosts': `127.0.0.1 localhost\n${device.interfaces.find((i) => i.ip)?.ip || '127.0.1.1'} ${device.hostname}\n`,
    '/etc/resolv.conf': `nameserver ${device.dnsServer || '8.8.8.8'}\nsearch corp.local\n`,
    '/var/log/syslog': `Dec 29 10:00:01 ${device.hostname} systemd[1]: Started simulated network services.\n`,
    ...(device.osProfile?.linuxFs || {}),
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
  const mutations: CliMutation[] = [];
  if (!input) return { lines: [], nextSession: session, mutations };

  const user = device.category === 'Server' ? 'root' : 'admin';
  const home = user === 'root' ? '/root' : '/home/admin';
  const cwd = session.cwd || home;
  const fs = getDefaultLinuxFs(device);
  const cmdHistory = [...(session.cmdHistory || []), input].slice(-40);
  const nextBase: CliSessionState = { ...session, cwd, cmdHistory };

  // Strip leading sudo while keeping track
  const isSudo = /^sudo\s+/i.test(input);
  const effInput = isSudo ? input.replace(/^sudo\s+/i, '').trim() : input;
  const lower = effInput.toLowerCase();
  const tokens = effInput.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || effInput.split(/\s+/);
  const cmd = (tokens[0] || '').toLowerCase();
  const unquote = (s: string) => s.replace(/^["']|["']$/g, '');

  if (cmd === 'clear') return { lines: [], clear: true, nextSession: nextBase, mutations };
  if (cmd === 'exit' || cmd === 'logout') return { lines: ['logout'], exit: true, nextSession: nextBase, mutations };

  if (lower === 'help' || lower === '?') {
    return {
      lines: [
        'Simulated Linux Shell (Bash):',
        '  Files:   ls [-la] | cd | pwd | mkdir | rmdir | cp | mv | rm | cat | touch | nano | echo | grep | find | chmod | chown',
        '  System:  whoami | id | hostname | hostnamectl | uname -a | uptime | free -h | df -h | history | useradd',
        '  Network: ip a | ip link | ip r | ip neigh | ifconfig | ping | traceroute | tracepath | nslookup | dig | host | arp -a | ss -tuln | netstat',
        '  IP Cfg:  sudo ip addr add <ip>/<cidr> dev <if> | sudo ip addr flush dev <if> | sudo ip route add default via <gw> | sudo dhclient [if]',
        '  Svc/Pkg: [sudo] systemctl status|start|stop|restart <svc> | service <svc> <act> | sudo apt update|install <pkg>',
        '  Shell:   clear | exit',
      ],
      nextSession: nextBase,
      mutations,
    };
  }

  if (cmd === 'history') {
    return {
      lines: cmdHistory.map((h, i) => `  ${String(i + 1).padStart(3)}  ${h}`),
      nextSession: nextBase,
      mutations,
    };
  }

  if (cmd === 'whoami') return { lines: [isSudo ? 'root' : user], nextSession: nextBase, mutations };
  if (cmd === 'id') {
    return {
      lines: [
        user === 'root' || isSudo
          ? 'uid=0(root) gid=0(root) groups=0(root)'
          : 'uid=1000(admin) gid=1000(admin) groups=1000(admin),27(sudo)',
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if (cmd === 'pwd') return { lines: [cwd], nextSession: nextBase, mutations };
  if (cmd === 'hostname') return { lines: [device.hostname], nextSession: nextBase, mutations };
  if (cmd === 'hostnamectl') {
    return {
      lines: [
        `   Static hostname: ${device.hostname.toLowerCase()}`,
        `         Icon name: computer-${device.category === 'Server' ? 'server' : 'laptop'}`,
        `  Operating System: ${device.model}`,
        `            Kernel: Linux 6.8.0-generic x86_64`,
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if (cmd === 'uname') {
    return {
      lines: [
        tokens.includes('-a')
          ? `Linux ${device.hostname.toLowerCase()} 6.8.0-45-generic #45-Ubuntu SMP x86_64 GNU/Linux`
          : 'Linux',
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if (cmd === 'uptime') return { lines: [`up ${formatUptime(device.uptimeSeconds)},  1 user,  load average: 0.14, 0.18, 0.12`], nextSession: nextBase, mutations };
  if (lower === 'free -h' || cmd === 'free') {
    return {
      lines: [
        '              total        used        free      shared  buff/cache   available',
        'Mem:           16Gi       4.2Gi       8.9Gi       120Mi       2.9Gi        11Gi',
        'Swap:         2.0Gi          0B       2.0Gi',
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if (cmd === 'df') {
    return {
      lines: [
        'Filesystem      Size  Used Avail Use% Mounted on',
        '/dev/sda1        80G   14G   62G  19% /',
        'tmpfs           7.9G  1.2M  7.9G   1% /run',
      ],
      nextSession: nextBase,
      mutations,
    };
  }

  // Filesystem commands
  if (cmd === 'cd') {
    const dest = normLinuxPath(cwd, unquote(tokens[1] || '~'), home);
    return { lines: [], nextSession: { ...nextBase, cwd: dest }, mutations };
  }
  if (cmd === 'ls') {
    const showAll = tokens.some((t) => t.startsWith('-') && t.includes('a'));
    const longFmt = tokens.some((t) => t.startsWith('-') && t.includes('l'));
    const pathArg = tokens.slice(1).find((t) => !t.startsWith('-'));
    const targetDir = pathArg ? normLinuxPath(cwd, unquote(pathArg), home) : cwd;
    const prefix = targetDir === '/' ? '/' : `${targetDir}/`;
    const entries = new Set<string>();
    Object.keys(fs).forEach((p) => {
      if (p.startsWith(prefix)) {
        const rest = p.slice(prefix.length).split('/')[0];
        if (rest && (showAll || !rest.startsWith('.'))) entries.add(rest);
      }
    });
    const list = [...entries].sort();
    if (!longFmt) {
      return { lines: list.length ? [list.join('  ')] : [], nextSession: nextBase, mutations };
    }
    return {
      lines: [
        `total ${list.length * 4}`,
        ...list.map((name) => {
          const isDir = !name.includes('.') || Object.keys(fs).some((k) => k.startsWith(`${prefix}${name}/`));
          const full = `${prefix}${name}`;
          const size = fs[full]?.length ?? 4096;
          return `${isDir ? 'drwxr-xr-x' : '-rw-r--r--'} 1 ${user} ${user} ${String(size).padStart(5)} Dec 29 10:00 ${name}`;
        }),
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if (cmd === 'mkdir' && tokens[1]) {
    const dir = normLinuxPath(cwd, unquote(tokens[tokens.length - 1]), home);
    mutations.push({ kind: 'patch_os_profile', patch: { linuxFs: { ...fs, [`${dir}/.keep`]: '' } } });
    return { lines: [], nextSession: nextBase, mutations };
  }
  if (cmd === 'rmdir' && tokens[1]) {
    const dir = normLinuxPath(cwd, unquote(tokens[1]), home);
    const nextFs = { ...fs };
    Object.keys(nextFs).forEach((k) => { if (k.startsWith(`${dir}/`)) delete nextFs[k]; });
    mutations.push({ kind: 'patch_os_profile', patch: { linuxFs: nextFs } });
    return { lines: [], nextSession: nextBase, mutations };
  }
  if (cmd === 'touch' && tokens[1]) {
    const file = normLinuxPath(cwd, unquote(tokens[1]), home);
    if (!(file in fs)) {
      mutations.push({ kind: 'patch_os_profile', patch: { linuxFs: { ...fs, [file]: '' } } });
    }
    return { lines: [], nextSession: nextBase, mutations };
  }
  if (cmd === 'nano' && tokens[1]) {
    const file = normLinuxPath(cwd, unquote(tokens[1]), home);
    return {
      lines: [
        `Simulated GNU nano — use File Manager inside Linux Desktop to edit ${file},`,
        `or run: echo "content" > ${file}`,
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if (cmd === 'echo') {
    const rawArgs = effInput.slice(tokens[0].length).trim();
    const redir = rawArgs.match(/^(.*?)>\s*(.+)$/);
    if (redir) {
      const content = unquote(redir[1].trim()) + '\n';
      const file = normLinuxPath(cwd, unquote(redir[2].trim()), home);
      mutations.push({ kind: 'patch_os_profile', patch: { linuxFs: { ...fs, [file]: content } } });
      return { lines: [], nextSession: nextBase, mutations };
    }
    return { lines: [unquote(rawArgs)], nextSession: nextBase, mutations };
  }
  if (cmd === 'cat' && tokens[1]) {
    const file = normLinuxPath(cwd, unquote(tokens[1]), home);
    if (!(file in fs)) return { isError: true, lines: [`cat: ${tokens[1]}: No such file or directory`], nextSession: nextBase, mutations };
    return { lines: fs[file].replace(/\n$/, '').split('\n'), nextSession: nextBase, mutations };
  }
  if ((cmd === 'cp' || cmd === 'mv') && tokens[1] && tokens[2]) {
    const src = normLinuxPath(cwd, unquote(tokens[1]), home);
    const dst = normLinuxPath(cwd, unquote(tokens[2]), home);
    if (!(src in fs)) return { isError: true, lines: [`${cmd}: cannot stat '${tokens[1]}': No such file or directory`], nextSession: nextBase, mutations };
    const nextFs = { ...fs, [dst]: fs[src] };
    if (cmd === 'mv') delete nextFs[src];
    mutations.push({ kind: 'patch_os_profile', patch: { linuxFs: nextFs } });
    return { lines: [], nextSession: nextBase, mutations };
  }
  if (cmd === 'rm' && tokens[1]) {
    const targetArg = tokens.slice(1).find((t) => !t.startsWith('-'));
    if (!targetArg) return { isError: true, lines: ['rm: missing operand'], nextSession: nextBase, mutations };
    const file = normLinuxPath(cwd, unquote(targetArg), home);
    const nextFs = { ...fs };
    if (file in nextFs) {
      delete nextFs[file];
    } else if (tokens.some((t) => t.startsWith('-') && t.includes('r'))) {
      Object.keys(nextFs).forEach((k) => { if (k.startsWith(`${file}/`)) delete nextFs[k]; });
    } else {
      return { isError: true, lines: [`rm: cannot remove '${targetArg}': No such file or directory`], nextSession: nextBase, mutations };
    }
    mutations.push({ kind: 'patch_os_profile', patch: { linuxFs: nextFs } });
    return { lines: [], nextSession: nextBase, mutations };
  }
  if (cmd === 'grep' && tokens[1] && tokens[2]) {
    const needle = unquote(tokens[1]);
    const file = normLinuxPath(cwd, unquote(tokens[2]), home);
    if (!(file in fs)) return { isError: true, lines: [`grep: ${tokens[2]}: No such file or directory`], nextSession: nextBase, mutations };
    const hits = fs[file].split('\n').filter((l) => l.includes(needle));
    return { lines: hits, isError: hits.length === 0, nextSession: nextBase, mutations };
  }
  if (cmd === 'find') {
    const base = tokens[1] && !tokens[1].startsWith('-') ? normLinuxPath(cwd, unquote(tokens[1]), home) : cwd;
    const prefix = base === '/' ? '/' : `${base}/`;
    const hits = Object.keys(fs).filter((k) => k === base || k.startsWith(prefix)).sort();
    return { lines: hits, nextSession: nextBase, mutations };
  }
  if ((cmd === 'chmod' || cmd === 'chown') && tokens.length >= 3) {
    return { lines: [`Updated ${cmd === 'chmod' ? 'permissions' : 'ownership'} on ${tokens[2]} (${tokens[1]}).`], nextSession: nextBase, mutations };
  }
  if (cmd === 'useradd' && tokens[1]) {
    if (!isSudo && user !== 'root') return { isError: true, lines: ['useradd: Permission denied. Try sudo useradd <user>.'], nextSession: nextBase, mutations };
    const username = tokens[tokens.length - 1];
    const existing = device.osProfile?.linuxUsers || [
      { username: 'root', uid: 0, groups: ['root'], home: '/root' },
      { username: 'admin', uid: 1000, groups: ['admin', 'sudo'], home: '/home/admin' },
    ];
    const nextUsers = existing.some((u) => u.username === username)
      ? existing
      : [...existing, { username, uid: 1000 + existing.length, groups: [username], home: `/home/${username}` }];
    mutations.push({ kind: 'patch_os_profile', patch: { linuxUsers: nextUsers } });
    return { lines: [`Created local user '${username}'.`], nextSession: nextBase, mutations };
  }
  if (cmd === 'apt' || cmd === 'apt-get') {
    if (!isSudo && user !== 'root') return { isError: true, lines: ['E: Could not open lock file - open (13: Permission denied). Try sudo apt ...'], nextSession: nextBase, mutations };
    const sub = (tokens[1] || '').toLowerCase();
    if (sub === 'update') {
      return {
        lines: [
          'Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease',
          'Reading package lists... Done',
          'All packages are up to date.',
        ],
        nextSession: nextBase,
        mutations,
      };
    }
    if (sub === 'install' && tokens[2]) {
      const pkg = tokens.slice(2).find((t) => !t.startsWith('-')) || 'package';
      const pkgs = device.osProfile?.linuxPackages || ['openssh-server', 'curl', 'net-tools', 'dnsutils'];
      const nextPkgs = pkgs.includes(pkg) ? pkgs : [...pkgs, pkg];
      mutations.push({ kind: 'patch_os_profile', patch: { linuxPackages: nextPkgs } });
      return {
        lines: [`Reading package lists... Done`, `Setting up ${pkg} ... Done.`],
        nextSession: nextBase,
        mutations,
      };
    }
  }

  // Network commands
  // Linux IP configuration (static & DHCP)
  if (cmd === 'ip' && (tokens[1] === 'addr' || tokens[1] === 'address' || tokens[1] === 'a') && tokens[2] === 'add') {
    if (!isSudo && user !== 'root') {
      return { isError: true, lines: ['RTNETLINK answers: Operation not permitted (use sudo).'], nextSession: nextBase, mutations };
    }
    const addrCidr = tokens[3] || '';
    const devIdx = tokens.indexOf('dev');
    const devName = devIdx >= 0 ? tokens[devIdx + 1] : '';
    const [ip, cidrStr] = addrCidr.split('/');
    const cidr = cidrStr ? Number(cidrStr) : 24;
    const iface = resolveInterface(devName, device.interfaces.filter((i) => i.type !== 'power')).iface;
    if (!isValidIPv4(ip) || !Number.isInteger(cidr) || cidr < 1 || cidr > 32 || !iface) {
      return {
        isError: true,
        lines: ['Usage: sudo ip addr add <ip>/<cidr> dev <interface>', 'Example: sudo ip addr add 192.168.40.25/24 dev eth0'],
        nextSession: nextBase,
        mutations,
      };
    }
    mutations.push({ kind: 'update_interface', interfaceId: iface.id, patch: { ip, cidr, dhcpMode: 'Static' } });
    mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: false } });
    mutations.push({
      kind: 'log_event',
      protocol: 'ICMP',
      category: 'Interface',
      summary: `${device.hostname} ${iface.name} set to static ${ip}/${cidr} via ip addr add.`,
      severity: 'info',
    });
    return { lines: [`Assigned ${ip}/${cidr} to ${iface.name} (static).`], nextSession: nextBase, mutations };
  }

  if (cmd === 'ip' && (tokens[1] === 'addr' || tokens[1] === 'address' || tokens[1] === 'a') && tokens[2] === 'flush') {
    if (!isSudo && user !== 'root') {
      return { isError: true, lines: ['RTNETLINK answers: Operation not permitted (use sudo).'], nextSession: nextBase, mutations };
    }
    const devIdx = tokens.indexOf('dev');
    const devName = devIdx >= 0 ? tokens[devIdx + 1] : '';
    const iface = resolveInterface(devName, device.interfaces.filter((i) => i.type !== 'power')).iface;
    if (!iface) {
      return { isError: true, lines: ['Usage: sudo ip addr flush dev <interface>'], nextSession: nextBase, mutations };
    }
    mutations.push({ kind: 'update_interface', interfaceId: iface.id, patch: { ip: undefined, cidr: undefined } });
    return { lines: [`Flushed IPv4 addresses on ${iface.name}.`], nextSession: nextBase, mutations };
  }

  if (cmd === 'ip' && (tokens[1] === 'route' || tokens[1] === 'r') && tokens[2] === 'add' && tokens[3] === 'default' && tokens[4] === 'via' && tokens[5]) {
    if (!isSudo && user !== 'root') {
      return { isError: true, lines: ['RTNETLINK answers: Operation not permitted (use sudo).'], nextSession: nextBase, mutations };
    }
    const gw = tokens[5];
    if (!isValidIPv4(gw)) {
      return { isError: true, lines: [`Error: Invalid gateway IPv4 address "${gw}".`], nextSession: nextBase, mutations };
    }
    mutations.push({ kind: 'set_default_gateway', gateway: gw });
    return { lines: [`Default route added via ${gw}.`], nextSession: nextBase, mutations };
  }

  if (cmd === 'dhclient') {
    if (!isSudo && user !== 'root') {
      return { isError: true, lines: ['dhclient: Permission denied (use sudo dhclient [interface]).'], nextSession: nextBase, mutations };
    }
    const devArg = tokens.slice(1).find((t) => !t.startsWith('-'));
    const target = devArg
      ? resolveInterface(devArg, device.interfaces.filter((i) => i.type !== 'power')).iface
      : device.interfaces.find((i) => i.enabled && i.type !== 'power');
    if (!target) {
      return { isError: true, lines: [`Cannot find device "${devArg || '(none)'}"`], nextSession: nextBase, mutations };
    }
    if (tokens.includes('-r')) {
      mutations.push({ kind: 'update_interface', interfaceId: target.id, patch: { ip: undefined, cidr: undefined, dhcpMode: 'DHCP' } });
      return { lines: [`Released DHCP lease on ${target.name}.`], nextSession: nextBase, mutations };
    }
    const lease = findActiveDhcpServer(device, devices, cables, target.id);
    if (!lease) {
      return {
        isError: true,
        lines: [
          `DHCPDISCOVER on ${target.name} to 255.255.255.255 port 67`,
          'No DHCPOFFERS received.',
          `No working leases in persistent database on VLAN ${target.vlanId}.`,
        ],
        nextSession: nextBase,
        mutations,
      };
    }
    mutations.push({ kind: 'update_interface', interfaceId: target.id, patch: { ip: lease.assignedIp, cidr: lease.cidr, dhcpMode: 'DHCP' } });
    mutations.push({ kind: 'set_default_gateway', gateway: lease.gateway });
    mutations.push({ kind: 'set_dns_server', dnsServer: lease.dns });
    mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: true } });
    return {
      lines: [
        `DHCPDISCOVER on ${target.name} to 255.255.255.255 port 67`,
        `DHCPOFFER of ${lease.assignedIp} from ${lease.gateway} (${lease.server.hostname})`,
        `bound to ${lease.assignedIp}/${lease.cidr} -- gateway ${lease.gateway}, dns ${lease.dns}.`,
      ],
      nextSession: nextBase,
      mutations,
    };
  }

  if (lower === 'ip a' || lower === 'ip addr' || lower === 'ip link' || lower === 'ifconfig') {
    return {
      lines: device.interfaces
        .filter((i) => i.type !== 'power')
        .flatMap((i, idx) => [
          `${idx + 1}: ${i.name}: <${i.enabled ? 'UP,LOWER_UP' : 'DOWN'}> mtu 1500 state ${i.enabled ? 'UP' : 'DOWN'}`,
          `    link/ether ${i.mac.toLowerCase()}`,
          ...(lower !== 'ip link' && i.ip ? [`    inet ${i.ip}/${i.cidr ?? 24} brd ${cidrToMask(i.cidr ?? 24)} scope global ${i.name}`] : []),
        ]),
      nextSession: nextBase,
      mutations,
    };
  }

  if (lower.startsWith('ifconfig ')) {
    const iface = resolveInterface(tokens[1], device.interfaces).iface;
    if (!iface) return { isError: true, lines: [`${tokens[1]}: error fetching interface information: Device not found`], nextSession: nextBase, mutations };
    return {
      lines: [
        `${iface.name}: flags=${iface.enabled ? 'UP,RUNNING' : 'DOWN'}  mtu 1500`,
        `        inet ${iface.ip || 'unassigned'}  netmask ${iface.ip ? cidrToMask(iface.cidr ?? 24) : '0.0.0.0'}  ether ${iface.mac.toLowerCase()}`,
      ],
      nextSession: nextBase,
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
      nextSession: nextBase,
      mutations,
    };
  }

  if (lower === 'ip neigh' || lower === 'arp -a') {
    const arp = buildArpTable(device, devices, cables);
    return {
      lines: lower === 'ip neigh'
        ? arp.map((a) => `${a.ip} dev ${a.interfaceName} lladdr ${a.mac.toLowerCase()} REACHABLE`)
        : arp.map((a) => `${a.hostname} (${a.ip}) at ${a.mac.toLowerCase()} [ether] on ${a.interfaceName}`),
      nextSession: nextBase,
      mutations,
    };
  }

  if (lower === 'ss -tuln' || lower === 'ss -tulpn' || lower === 'netstat' || lower === 'netstat -tuln') {
    return {
      lines: [
        'Netid  State   Local Address:Port   Process',
        ...device.services
          .filter((s) => s.enabled)
          .map((s) => `${s.protocol.toLowerCase().padEnd(7)}LISTEN  0.0.0.0:${String(s.port).padEnd(13)}${s.name}`),
      ],
      nextSession: nextBase,
      mutations,
    };
  }

  if (cmd === 'ping' && tokens[1]) {
    const target = tokens.slice(1).find((t) => !t.startsWith('-')) || tokens[1];
    const res = simulatePing(device, target, devices, cables);
    return { lines: res.lines, isError: !res.success, nextSession: nextBase, mutations };
  }
  if ((cmd === 'traceroute' || cmd === 'tracepath') && tokens[1]) {
    const res = simulateTraceroute(device, tokens[1], devices, cables);
    return {
      isError: !res.success,
      lines: res.hops.map((h) => (h.status === 'ok' ? ` ${h.hop}  ${h.hostname} (${h.ip})  ${h.latencyMs.toFixed(1)} ms` : ` ${h.hop}  * * *`)),
      nextSession: nextBase,
      mutations,
    };
  }
  if ((cmd === 'nslookup' || cmd === 'dig' || cmd === 'host') && tokens[1]) {
    const query = tokens.slice(1).find((t) => !t.startsWith('+') && !t.startsWith('@')) || tokens[1];
    const res = simulateDnsLookup(device, query, devices, cables);
    return {
      isError: !res.success,
      lines: [
        `Server:\t\t${res.serverIp}`,
        `Query:\t\t${query}`,
        ...res.records.map((r) => `${r.name}\t${r.ttl}\tIN\t${r.type}\t${r.value}`),
        ...(res.records.length === 0 ? [res.reason] : []),
      ],
      nextSession: nextBase,
      mutations,
    };
  }
  if ((cmd === 'systemctl' || cmd === 'service') && tokens[1] && tokens[2]) {
    const action = cmd === 'systemctl' ? tokens[1].toLowerCase() : tokens[2].toLowerCase();
    const svcToken = (cmd === 'systemctl' ? tokens[2] : tokens[1]).replace(/\.service$/i, '').toLowerCase();
    const aliasMap: Record<string, string> = {
      sshd: 'ssh',
      apache2: 'web gui',
      apache: 'web gui',
      httpd: 'web gui',
      nginx: 'web gui',
      bind9: 'dns',
      named: 'dns',
      'isc-dhcp-server': 'dhcp',
      ufw: 'firewall',
      firewalld: 'firewall',
      chrony: 'ntp',
      rsyslog: 'syslog',
      snmpd: 'snmp',
    };
    const lookup = aliasMap[svcToken] || svcToken;
    const svc = device.services.find((s) => s.name.toLowerCase() === lookup);
    if (!svc) return { isError: true, lines: [`Unit ${svcToken}.service could not be found.`], nextSession: nextBase, mutations };
    if (action === 'status') {
      return { lines: [`● ${svc.name}.service - ${svc.description}`, `   Active: ${svc.enabled ? 'active (running)' : 'inactive (dead)'}`], nextSession: nextBase, mutations };
    }
    if (action === 'start' || action === 'stop' || action === 'restart') {
      if (!isSudo && user !== 'root') {
        return { isError: true, lines: [`Failed to ${action} ${svc.name}.service: Access denied (use sudo).`], nextSession: nextBase, mutations };
      }
      const nextEnabled = action === 'stop' ? false : true;
      mutations.push({ kind: 'toggle_service', serviceName: svc.name, enabled: nextEnabled });
      return { lines: [`${svc.name}.service ${action === 'restart' ? 'restarted' : nextEnabled ? 'started' : 'stopped'}.`], nextSession: nextBase, mutations };
    }
  }

  return { isError: true, lines: [`bash: ${tokens[0]}: command not found`], nextSession: nextBase, mutations };
}
