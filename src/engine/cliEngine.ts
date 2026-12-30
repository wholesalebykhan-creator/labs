import type { Cable, CliCommandResult, Device, VLAN } from '../types/network';
import { cidrToMask, formatIpCidr } from './ipUtils';
import { buildMacAddressTable } from './layer2Engine';
import { buildArpTable } from './layer3Engine';
import { simulatePing, simulateTraceroute } from './networkEngine';
import { getEffectiveRoutes } from './routingEngine';
import { evaluateCableStatus, getCableForInterface } from './topologyEngine';
import { executeCiscoLike } from './cli/ciscoParser';
import { executeFortiGate } from './cli/fortigateParser';
import {
  executeHuaweiVrp,
  executeLinuxShell,
  executeSophosCli,
} from './cli/otherVendorsParser';
import {
  createInitialCliSession,
  getVendorModeLabel,
  type CliCompletionResult,
  type CliSessionState,
} from './cli/cliTypes';
import { formatPrompt } from './cli/cliHelpers';

export { createInitialCliSession, getVendorModeLabel, type CliSessionState, type CliCompletionResult };

export function getCliPrompt(device: Device, session?: CliSessionState): string {
  return formatPrompt(device, session || createInitialCliSession(device));
}

export function getQuickCommands(device: Device, session?: CliSessionState): string[] {
  const s = session || createInitialCliSession(device);
  switch (s.vendorMode) {
    case 'cisco_ios':
    case 'cisco_ios_xe':
    case 'ruckus': {
      const level = s.vendorMode === 'ruckus' ? s.ruckusLevel : s.ciscoLevel;
      if (level === 'user') return ['en', 'sh ip int br', 'sh ver', 'sh arp', 'ping 192.168.40.10'];
      if (level === 'privileged') {
        return ['conf t', 'sh ip int br', 'sh int status', 'sh run', 'sh ip route', 'sh vlan brief', 'sh mac add', 'wr'];
      }
      if (level === 'config') return ['int gi0/1', 'vlan 10', 'hostname ' + device.hostname, 'end', 'ex'];
      if (level === 'config-if') return ['no shut', 'shut', 'sw mo acc', 'sw acc vl 20', 'sw mo tr', 'ex', 'end'];
      return ['name MANAGEMENT', 'ex', 'end'];
    }
    case 'fortigate':
    case 'fortiswitch': {
      if (s.fortiStack.length === 0) {
        return [
          'get system status',
          'sh sys int',
          'sh firewall policy',
          'get router info routing-table all',
          'config sys int',
          'diagnose sys session list',
          'exe ping 8.8.8.8',
        ];
      }
      if (s.fortiStack.length === 1) {
        const firstIf = device.interfaces.find((i) => i.type !== 'power')?.name || 'port1';
        return [`edit ${firstIf}`, 'show', 'end', 'abort'];
      }
      return ['set status up', 'set status down', 'set allowaccess ping https ssh', 'next', 'end', 'abort'];
    }
    case 'huawei': {
      if (s.huaweiLevel === 'user') return ['sys', 'dis ip int br', 'dis ip rout', 'dis arp', 'dis vl', 'dis ver', 'save'];
      if (s.huaweiLevel === 'system') return ['int gi0/0/1', 'dis cu', 'vlan 10', 'return', 'quit'];
      if (s.huaweiLevel === 'interface') return ['undo shutdown', 'shutdown', 'port link-type access', 'quit', 'return'];
      return ['quit', 'return'];
    }
    case 'sophos':
      return ['system status', 'interface status', 'routing information', 'arp information', 'vpn status', 'service status', 'dns diagnostics'];
    case 'linux':
      return ['ip a', 'ip r', 'arp -a', 'ss -tuln', 'nslookup file.corp.local', 'uptime', 'free -h', 'ping 192.168.10.1'];
    default:
      return ['help', 'show interfaces', 'show ip route', 'show arp', 'show version', 'show system status', 'ping 192.168.40.10'];
  }
}

export function getCliCompletions(
  rawInput: string,
  device: Device,
  session: CliSessionState,
  vlans: VLAN[]
): CliCompletionResult {
  const hasTrailingSpace = /\s$/.test(rawInput);
  const parts = rawInput.trim().split(/\s+/).filter(Boolean);
  const current = hasTrailingSpace ? '' : (parts[parts.length - 1] || '').toLowerCase();
  const prev = hasTrailingSpace ? (parts[parts.length - 1] || '').toLowerCase() : (parts[parts.length - 2] || '').toLowerCase();

  let pool: string[] = [];

  if (session.vendorMode === 'cisco_ios' || session.vendorMode === 'cisco_ios_xe' || session.vendorMode === 'ruckus') {
    const level = session.vendorMode === 'ruckus' ? session.ruckusLevel : session.ciscoLevel;
    if (prev === 'show' || prev === 'sh') {
      pool = ['interfaces', 'ip', 'running-config', 'startup-config', 'version', 'arp', 'mac', 'vlan', 'spanning-tree', 'cdp', 'lldp', 'protocols'];
    } else if (prev === 'ip' && level !== 'config-if') {
      pool = level === 'config' ? ['route', 'default-gateway'] : ['interface', 'route', 'protocols'];
    } else if (prev === 'ip' && level === 'config-if') {
      pool = ['address'];
    } else if (prev === 'interface' || prev === 'int') {
      pool = device.interfaces.filter((i) => i.type !== 'power').map((i) => i.name);
    } else if (prev === 'switchport' || prev === 'sw') {
      pool = ['mode', 'access', 'trunk'];
    } else if (prev === 'mode' || prev === 'mo') {
      pool = ['access', 'trunk'];
    } else if (prev === 'vlan' || prev === 'vl') {
      pool = vlans.map((v) => String(v.id));
    } else if (prev === 'configure' || prev === 'conf') {
      pool = ['terminal'];
    } else if (prev === 'copy') {
      pool = ['running-config'];
    } else if (prev === 'write' || prev === 'wr') {
      pool = ['memory'];
    } else if (level === 'user') {
      pool = ['enable', 'show', 'ping', 'traceroute', 'exit'];
    } else if (level === 'privileged') {
      pool = ['configure', 'show', 'write', 'copy', 'disable', 'ping', 'traceroute', 'reload', 'clear', 'exit'];
    } else if (level === 'config') {
      pool = ['hostname', 'interface', 'ip', 'vlan', 'no', 'end', 'exit', 'do'];
    } else if (level === 'config-if') {
      pool = ['description', 'ip', 'shutdown', 'no', 'speed', 'duplex', 'switchport', 'end', 'exit', 'do'];
    } else {
      pool = ['name', 'end', 'exit'];
    }
  } else if (session.vendorMode === 'fortigate' || session.vendorMode === 'fortiswitch') {
    if (session.fortiStack.length === 0) {
      if (prev === 'config' || prev === 'conf') {
        pool = ['system interface', 'system global', 'system dns', 'system dhcp server', 'router static', 'firewall policy', 'firewall address'];
      } else if (prev === 'execute' || prev === 'exe') {
        pool = ['ping', 'traceroute', 'reboot', 'shutdown'];
      } else if (prev === 'get') {
        pool = ['system status', 'system performance status', 'system interface', 'system arp', 'router info routing-table all'];
      } else if (prev === 'show' || prev === 'sh') {
        pool = ['system interface', 'system dns', 'system dhcp server', 'firewall policy', 'router static'];
      } else {
        pool = ['config', 'get', 'show', 'diagnose', 'execute', 'exit'];
      }
    } else if (session.fortiStack.length === 1) {
      pool = prev === 'edit'
        ? device.interfaces.filter((i) => i.type !== 'power').map((i) => i.name)
        : ['edit', 'show', 'get', 'end', 'abort'];
    } else {
      pool = ['set', 'unset', 'append', 'unselect', 'show', 'next', 'end', 'abort'];
    }
  } else if (session.vendorMode === 'huawei') {
    if (prev === 'display' || prev === 'dis') {
      pool = ['current-configuration', 'interface brief', 'ip interface brief', 'ip routing-table', 'arp', 'vlan', 'mac-address', 'version', 'device'];
    } else if (prev === 'interface' || prev === 'int') {
      pool = device.interfaces.filter((i) => i.type !== 'power').map((i) => i.name);
    } else if (session.huaweiLevel === 'user') {
      pool = ['system-view', 'display', 'ping', 'tracert', 'save', 'quit'];
    } else if (session.huaweiLevel === 'system') {
      pool = ['sysname', 'interface', 'vlan', 'ip route-static', 'display', 'save', 'return', 'quit'];
    } else {
      pool = ['ip address', 'shutdown', 'undo shutdown', 'description', 'port link-type', 'port default vlan', 'quit', 'return'];
    }
  } else if (session.vendorMode === 'sophos') {
    pool = ['system status', 'interface status', 'routing information', 'arp information', 'ping', 'traceroute', 'dns diagnostics', 'vpn status', 'service status', 'help', 'exit'];
  } else if (session.vendorMode === 'linux') {
    pool = ['ip addr', 'ip route', 'ifconfig', 'ping', 'traceroute', 'nslookup', 'dig', 'arp -a', 'ss -tuln', 'netstat', 'hostname', 'uptime', 'free -h', 'systemctl', 'clear', 'exit'];
  } else {
    pool = ['help', 'show interfaces', 'show ip route', 'show version', 'show arp', 'show system status', 'ping', 'traceroute', 'disable', 'enable', 'clear', 'exit'];
  }

  const candidates = current
    ? pool.filter((p) => p.toLowerCase().startsWith(current))
    : pool;

  if (candidates.length === 1) {
    const prefix = hasTrailingSpace
      ? rawInput
      : rawInput.slice(0, rawInput.length - current.length);
    return {
      completedInput: `${prefix}${candidates[0]} `,
      candidates,
      isAmbiguous: false,
    };
  }

  return {
    completedInput: rawInput,
    candidates,
    isAmbiguous: candidates.length > 1,
  };
}

function executeGeneric(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  vlans: VLAN[],
  session: CliSessionState
): CliCommandResult {
  const input = rawInput.trim();
  const parts = input.split(/\s+/);
  const lower = input.toLowerCase();

  if (lower === 'clear' || lower === 'cls') return { lines: [], clear: true, nextSession: session as unknown as Record<string, unknown> };
  if (lower === 'exit' || lower === 'quit') return { lines: ['Closing terminal session...'], exit: true, nextSession: session as unknown as Record<string, unknown> };

  if (lower === 'help' || lower === '?') {
    return {
      lines: [
        `Available commands for ${device.hostname} (${device.vendor} ${device.model}):`,
        '  show interfaces          Display interface table, IP/CIDR, VLAN, link state',
        '  show ip route            Display effective routing table',
        '  show version             Display hardware model, firmware, serial, uptime',
        '  show arp                 Display dynamic ARP cache',
        '  show mac table           Display Layer 2 MAC forwarding table',
        '  show vlan                Display configured VLANs',
        '  show system status       Display power, services, gateway, DNS',
        '  ping <ip|hostname>       Send ICMP echo requests',
        '  traceroute <ip|host>     Trace Layer 3 path',
        '  disable <interface>      Administratively shut down interface',
        '  enable <interface>       Enable interface',
        '  set service <name> up|down',
        '  clear | exit',
      ],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show interfaces' || lower === 'show interface' || lower === 'ip a') {
    return {
      lines: [
        'Interface        IP/CIDR             VLAN  Mode     Speed      Duplex  Status',
        '-------------------------------------------------------------------------------',
        ...device.interfaces.map((iface) => {
          const cable = getCableForInterface(cables, device.id, iface.id);
          const link = cable ? evaluateCableStatus(cable, devices) : null;
          const status = !iface.enabled ? 'admin-down' : link?.up ? (link.vlanCompatible ? 'up/up' : 'vlan-err') : 'up/down';
          return `${iface.name.padEnd(16)} ${formatIpCidr(iface.ip, iface.cidr).padEnd(19)} ${String(iface.vlanId).padEnd(5)} ${iface.portMode.padEnd(8)} ${(iface.speedMbps >= 1000 ? `${iface.speedMbps / 1000}G` : `${iface.speedMbps}M`).padEnd(10)} ${iface.duplex.padEnd(7)} ${status}`;
        }),
      ],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show ip route') {
    const routes = getEffectiveRoutes(device);
    return {
      lines: routes.map((r) => `${(r.sourceType === 'connected' ? 'C' : r.sourceType === 'default' ? 'S*' : 'S').padEnd(3)} ${r.destination.padEnd(19)} via ${r.nextHop.padEnd(16)} ${r.interfaceName}`),
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show version') {
    return {
      lines: [
        `Vendor: ${device.vendor}`,
        `Model: ${device.model}`,
        `Hostname: ${device.hostname}`,
        `Firmware: ${device.firmwareVersion}`,
        `Serial Number: ${device.serialNumber}`,
      ],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show system status') {
    const enabledServices = device.services.filter((s) => s.enabled);
    return {
      lines: [
        `Power State: ${device.powerState.toUpperCase()}`,
        `Default Gateway: ${device.defaultGateway || 'None'}`,
        `DNS Server: ${device.dnsServer || 'None'}`,
        `Active Services: ${enabledServices.map((s) => s.name).join(', ') || 'None'}`,
      ],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show arp') {
    const arp = buildArpTable(device, devices, cables);
    return {
      lines: arp.length ? arp.map((a) => `${a.ip.padEnd(16)} ${a.mac.padEnd(18)} ${a.interfaceName} (${a.hostname})`) : ['ARP table empty.'],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show mac table') {
    const macs = buildMacAddressTable(device, devices, cables);
    return {
      lines: macs.length ? macs.map((m) => `${String(m.vlanId).padEnd(5)} ${m.mac.padEnd(18)} ${m.port.padEnd(15)} ${m.deviceHostname}`) : ['MAC table empty.'],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower === 'show vlan') {
    return {
      lines: vlans.map((v) => `${String(v.id).padEnd(5)} ${v.name.padEnd(18)} ${v.subnet}`),
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (parts[0].toLowerCase() === 'ping' && parts[1]) {
    const res = simulatePing(device, parts[1], devices, cables);
    return { lines: res.lines, isError: !res.success, nextSession: session as unknown as Record<string, unknown> };
  }

  if (parts[0].toLowerCase() === 'traceroute' && parts[1]) {
    const res = simulateTraceroute(device, parts[1], devices, cables);
    return {
      isError: !res.success,
      lines: res.hops.map((h) => (h.status === 'ok' ? `  ${h.hop}  ${h.hostname} (${h.ip})  ${h.latencyMs.toFixed(1)} ms` : `  ${h.hop}  * * *`)),
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if ((parts[0].toLowerCase() === 'disable' || parts[0].toLowerCase() === 'shutdown') && parts[1]) {
    const targetIf = device.interfaces.find((i) => i.name.toLowerCase() === parts[1].toLowerCase());
    if (!targetIf) return { isError: true, lines: [`Interface "${parts[1]}" not found.`], nextSession: session as unknown as Record<string, unknown> };
    return {
      lines: [`Interface ${targetIf.name} set to ADMINISTRATIVELY DOWN.`],
      mutation: { kind: 'toggle_interface', interfaceId: targetIf.id, enabled: false },
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (parts[0].toLowerCase() === 'enable' && parts[1]) {
    const targetIf = device.interfaces.find((i) => i.name.toLowerCase() === parts[1].toLowerCase());
    if (!targetIf) return { isError: true, lines: [`Interface "${parts[1]}" not found.`], nextSession: session as unknown as Record<string, unknown> };
    return {
      lines: [`Interface ${targetIf.name} set to UP.`],
      mutation: { kind: 'toggle_interface', interfaceId: targetIf.id, enabled: true },
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (parts[0].toLowerCase() === 'set' && parts[1]?.toLowerCase() === 'service' && parts[2] && parts[3]) {
    const svc = device.services.find((s) => s.name.toUpperCase() === parts[2].toUpperCase());
    if (!svc) return { isError: true, lines: [`Service "${parts[2]}" not supported.`], nextSession: session as unknown as Record<string, unknown> };
    const enable = ['up', 'on', 'enable'].includes(parts[3].toLowerCase());
    return {
      lines: [`Service ${svc.name} ${enable ? 'ENABLED' : 'DISABLED'}.`],
      mutation: { kind: 'toggle_service', serviceName: svc.name, enabled: enable },
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  if (lower.startsWith('ifconfig ') && parts[1]) {
    const m = device.interfaces.find((i) => i.name.toLowerCase() === parts[1].toLowerCase());
    if (!m) return { isError: true, lines: [`Interface "${parts[1]}" not found.`], nextSession: session as unknown as Record<string, unknown> };
    return {
      lines: [`${m.name}: ${m.enabled ? 'UP' : 'DOWN'} inet ${m.ip || 'unassigned'} netmask ${m.ip ? cidrToMask(m.cidr ?? 24) : '0.0.0.0'}`],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  return {
    isError: true,
    lines: [`Unknown command: "${input}". Type "help" for available commands.`],
    nextSession: session as unknown as Record<string, unknown>,
  };
}

export function executeCliCommand(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  vlans: VLAN[],
  existingSession?: CliSessionState
): CliCommandResult {
  const session = existingSession || createInitialCliSession(device);
  const input = rawInput.trim();
  if (!input) return { lines: [], nextSession: session as unknown as Record<string, unknown> };

  if (device.powerState !== 'on' && input.toLowerCase() !== 'help' && input.toLowerCase() !== 'exit') {
    return {
      isError: true,
      lines: [
        `% Connection unavailable: ${device.hostname} is currently ${device.powerState.toUpperCase()}.`,
        'Power on the device from the Device Inspector to resume CLI session.',
      ],
      nextSession: session as unknown as Record<string, unknown>,
    };
  }

  let out;
  switch (session.vendorMode) {
    case 'cisco_ios':
    case 'cisco_ios_xe':
    case 'ruckus':
      out = executeCiscoLike(rawInput, device, devices, cables, vlans, session);
      break;
    case 'fortigate':
    case 'fortiswitch':
      out = executeFortiGate(rawInput, device, devices, cables, vlans, session);
      break;
    case 'huawei':
      out = executeHuaweiVrp(rawInput, device, devices, cables, vlans, session);
      break;
    case 'sophos':
      out = executeSophosCli(rawInput, device, devices, cables, session);
      break;
    case 'linux':
      out = executeLinuxShell(rawInput, device, devices, cables, session);
      break;
    default:
      return executeGeneric(rawInput, device, devices, cables, vlans, session);
  }

  return {
    lines: out.lines,
    clear: out.clear,
    exit: out.exit,
    isError: out.isError,
    nextSession: out.nextSession as unknown as Record<string, unknown>,
    mutations: out.mutations as unknown as Array<Record<string, unknown>>,
  };
}
