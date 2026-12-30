import type { Cable, Device, NetworkInterface, VLAN } from '../../types/network';
import { cidrToMask, isValidIPv4, ipToInt } from '../ipUtils';
import { evaluateCableStatus, getCableForInterface } from '../topologyEngine';
import type { CliSessionState } from './cliTypes';

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
}

export function isValidSubnetMask(mask: string): boolean {
  if (!isValidIPv4(mask)) return false;
  const n = ipToInt(mask);
  if (n === 0) return true;
  // Valid contiguous mask: inverted mask + 1 must be a power of 2
  const inv = (~n) >>> 0;
  return ((inv + 1) & inv) === 0;
}

export function matchKeyword(
  input: string,
  candidates: string[],
  minLen = 1
): { match: string | null; ambiguous: boolean; matches: string[] } {
  const lower = input.toLowerCase();
  if (!lower) return { match: null, ambiguous: false, matches: [] };
  const exact = candidates.find((c) => c.toLowerCase() === lower);
  if (exact) return { match: exact, ambiguous: false, matches: [exact] };
  if (lower.length < minLen) return { match: null, ambiguous: false, matches: [] };
  const prefix = candidates.filter((c) => c.toLowerCase().startsWith(lower));
  if (prefix.length === 1) return { match: prefix[0], ambiguous: false, matches: prefix };
  if (prefix.length > 1) return { match: null, ambiguous: true, matches: prefix };
  return { match: null, ambiguous: false, matches: [] };
}

export function caretLines(input: string, column: number, message: string): string[] {
  const pad = ' '.repeat(Math.max(0, Math.min(column, input.length)));
  return [input, `${pad}^`, message];
}

export function normalizeInterfaceToken(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, '').replace(/-/g, '');
}

/**
 * Matches user-typed interface abbreviations like gi0/1, fa0/1, gi0/0/1,
 * gigabitEthernet0/1, port1, vlan10, eth0 against the device's real interfaces.
 */
export function resolveInterface(
  rawSpec: string,
  interfaces: NetworkInterface[]
): { iface: NetworkInterface | null; ambiguous: boolean; candidates: string[] } {
  const cleaned = rawSpec.trim();
  if (!cleaned) return { iface: null, ambiguous: false, candidates: [] };
  const norm = normalizeInterfaceToken(cleaned);

  // Exact normalized match
  const exact = interfaces.find((i) => normalizeInterfaceToken(i.name) === norm);
  if (exact) return { iface: exact, ambiguous: false, candidates: [exact.name] };

  // Expand common vendor prefixes
  const expandedAliases = (s: string) =>
    s
      .replace(/^gigabitethernet/, 'gi')
      .replace(/^fastethernet/, 'fa')
      .replace(/^tengigabitethernet/, 'te')
      .replace(/^ethernet/, 'eth')
      .replace(/^portchannel/, 'po')
      .replace(/^vlan/, 'vl')
      .replace(/^ge(\d)/, 'gi$1');

  const normExp = expandedAliases(norm);

  const aliasMatches = interfaces.filter((i) => {
    const iNorm = normalizeInterfaceToken(i.name);
    const iExp = expandedAliases(iNorm);
    return (
      iExp === normExp ||
      iNorm.startsWith(norm) ||
      iExp.startsWith(normExp) ||
      (iNorm.replace(/^g/, 'gi') === normExp) ||
      (iNorm.replace(/^f/, 'fa') === normExp)
    );
  });

  if (aliasMatches.length === 1) {
    return { iface: aliasMatches[0], ambiguous: false, candidates: [aliasMatches[0].name] };
  }
  if (aliasMatches.length > 1) {
    // Prefer exact suffix number match (e.g. gi0/1 over gi0/10)
    const numMatch = norm.match(/(\d+(?:\/\d+)*)$/);
    if (numMatch) {
      const exactSuffix = aliasMatches.filter((i) => i.name.endsWith(numMatch[1]));
      if (exactSuffix.length === 1) {
        return { iface: exactSuffix[0], ambiguous: false, candidates: [exactSuffix[0].name] };
      }
    }
    return {
      iface: null,
      ambiguous: true,
      candidates: aliasMatches.map((i) => i.name),
    };
  }

  return { iface: null, ambiguous: false, candidates: [] };
}

export function parseVlanList(expr: string): number[] | null {
  const result = new Set<number>();
  const parts = expr.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (n < 1 || n > 4094) return null;
      result.add(n);
    } else if (/^\d+-\d+$/.test(part)) {
      const [a, b] = part.split('-').map(Number);
      if (a < 1 || b > 4094 || a > b) return null;
      for (let i = a; i <= b; i++) result.add(i);
    } else {
      return null;
    }
  }
  return [...result].sort((a, b) => a - b);
}

export function getInterfaceLinkStatus(
  iface: NetworkInterface,
  device: Device,
  devices: Device[],
  cables: Cable[]
): 'connected' | 'notconnect' | 'disabled' | 'vlan-err' {
  if (!iface.enabled) return 'disabled';
  const cable = getCableForInterface(cables, device.id, iface.id);
  if (!cable) return 'notconnect';
  const link = evaluateCableStatus(cable, devices);
  if (!link.up) return 'notconnect';
  if (!link.vlanCompatible && cable.type !== 'power') return 'vlan-err';
  return 'connected';
}

export function formatPrompt(device: Device, session: CliSessionState): string {
  const host = device.hostname;
  switch (session.vendorMode) {
    case 'cisco_ios':
    case 'cisco_ios_xe': {
      if (session.ciscoLevel === 'user') return `${host}> `;
      if (session.ciscoLevel === 'privileged') return `${host}# `;
      if (session.ciscoLevel === 'config') return `${host}(config)# `;
      if (session.ciscoLevel === 'config-if') return `${host}(config-if)# `;
      return `${host}(config-vlan)# `;
    }
    case 'fortigate':
    case 'fortiswitch': {
      if (session.fortiStack.length === 0) return `${host} # `;
      const top = session.fortiStack[session.fortiStack.length - 1];
      const label = top.includes(' ') ? top.split(' ').pop() : top;
      return `${host} (${label}) # `;
    }
    case 'huawei': {
      if (session.huaweiLevel === 'user') return `<${host}> `;
      if (session.huaweiLevel === 'system') return `[${host}] `;
      if (session.huaweiLevel === 'interface') {
        return `[${host}-${session.selectedInterfaceName || 'GigabitEthernet0/0/1'}] `;
      }
      return `[${host}-vlan${session.selectedVlanId ?? 1}] `;
    }
    case 'sophos':
      return `${host || 'XGS'}> `;
    case 'ruckus': {
      if (session.ruckusLevel === 'user') return `${host}> `;
      if (session.ruckusLevel === 'privileged') return `${host}# `;
      if (session.ruckusLevel === 'config') return `${host}(config)# `;
      if (session.ruckusLevel === 'config-if') {
        return `${host}(config-if-${session.selectedInterfaceName || 'e1/1'})# `;
      }
      return `${host}(config-vlan-${session.selectedVlanId ?? 1})# `;
    }
    case 'windows_cmd': {
      const cwd = session.cwd || (device.category === 'Server' ? 'C:\\Users\\Administrator' : 'C:\\Users\\Admin');
      return `${cwd}> `;
    }
    case 'windows_ps': {
      const cwd = session.cwd || (device.category === 'Server' ? 'C:\\Users\\Administrator' : 'C:\\Users\\Admin');
      return `PS ${cwd}> `;
    }
    case 'linux': {
      const user = device.category === 'Server' ? 'root' : 'admin';
      const sym = user === 'root' ? '#' : '$';
      const cwd = session.cwd || (user === 'root' ? '/root' : '/home/admin');
      const shortCwd = cwd === '/root' || cwd === '/home/admin' ? '~' : cwd;
      return `${user}@${host.toLowerCase()}:${shortCwd}${sym} `;
    }
    default:
      return `${host}> `;
  }
}

export function generateRunningConfig(device: Device, vlans: VLAN[], mode: CliSessionState['vendorMode']): string {
  const lines: string[] = [];

  if (mode === 'huawei') {
    lines.push(`#`);
    lines.push(`sysname ${device.hostname}`);
    lines.push(`#`);
    for (const v of vlans) {
      lines.push(`vlan ${v.id}`);
      lines.push(` description ${v.name}`);
    }
    lines.push(`#`);
    for (const i of device.interfaces) {
      if (i.type === 'power') continue;
      lines.push(`interface ${i.name}`);
      if (i.description) lines.push(` description ${i.description}`);
      if (i.portMode === 'access') {
        lines.push(` port link-type access`);
        lines.push(` port default vlan ${i.vlanId}`);
      } else if (i.portMode === 'trunk') {
        lines.push(` port link-type trunk`);
        if (i.allowedVlans?.length) {
          lines.push(` port trunk allow-pass vlan ${i.allowedVlans.join(' ')}`);
        }
      } else if (i.ip) {
        lines.push(` ip address ${i.ip} ${cidrToMask(i.cidr ?? 24)}`);
      }
      if (!i.enabled) lines.push(` shutdown`);
      lines.push(`#`);
    }
    for (const r of device.routes) {
      const [net, prefix] = r.destination.split('/');
      const mask = cidrToMask(Number(prefix || 24));
      lines.push(`ip route-static ${net} ${mask} ${r.nextHop}`);
    }
    lines.push(`return`);
    return lines.join('\n');
  }

  if (mode === 'fortigate' || mode === 'fortiswitch') {
    lines.push(`#config-version=${device.model}-${device.firmwareVersion}`);
    lines.push(`config system global`);
    lines.push(`    set hostname "${device.hostname}"`);
    lines.push(`end`);
    lines.push(`config system interface`);
    for (const i of device.interfaces) {
      if (i.type === 'power') continue;
      lines.push(`    edit "${i.name}"`);
      if (i.ip) lines.push(`        set ip ${i.ip} ${cidrToMask(i.cidr ?? 24)}`);
      if (i.allowAccess?.length) lines.push(`        set allowaccess ${i.allowAccess.join(' ')}`);
      if (i.alias) lines.push(`        set alias "${i.alias}"`);
      lines.push(`        set status ${i.enabled ? 'up' : 'down'}`);
      if (i.vlanId) lines.push(`        set vlanid ${i.vlanId}`);
      lines.push(`    next`);
    }
    lines.push(`end`);
    if (device.routes.length > 0) {
      lines.push(`config router static`);
      device.routes.forEach((r, idx) => {
        lines.push(`    edit ${idx + 1}`);
        lines.push(`        set dst ${r.destination}`);
        lines.push(`        set gateway ${r.nextHop}`);
        lines.push(`        set device "${r.interfaceName}"`);
        lines.push(`    next`);
      });
      lines.push(`end`);
    }
    lines.push(`config system dns`);
    lines.push(`    set primary ${device.dnsServer || '8.8.8.8'}`);
    lines.push(`end`);
    if (device.firewallPolicies.length > 0) {
      lines.push(`config firewall policy`);
      for (const p of device.firewallPolicies) {
        lines.push(`    edit ${p.policyId ?? 1}`);
        lines.push(`        set name "${p.name}"`);
        lines.push(`        set srcintf "${p.incomingInterface || p.sourceZone}"`);
        lines.push(`        set dstintf "${p.outgoingInterface || p.destinationZone}"`);
        lines.push(`        set srcaddr "${p.sourceCidr}"`);
        lines.push(`        set dstaddr "${p.destinationCidr}"`);
        lines.push(`        set action ${p.action === 'allow' ? 'accept' : p.action}`);
        lines.push(`        set status ${p.enabled ? 'enable' : 'disable'}`);
        lines.push(`        set nat ${p.nat ? 'enable' : 'disable'}`);
        lines.push(`    next`);
      }
      lines.push(`end`);
    }
    return lines.join('\n');
  }

  // Cisco IOS / IOS XE / Ruckus ICX style
  lines.push(`!`);
  lines.push(`! Last configuration change synced with simulation state`);
  lines.push(`version ${device.firmwareVersion}`);
  lines.push(`hostname ${device.hostname}`);
  lines.push(`!`);
  for (const v of vlans) {
    lines.push(`vlan ${v.id}`);
    lines.push(` name ${v.name}`);
  }
  lines.push(`!`);
  for (const i of device.interfaces) {
    if (i.type === 'power') continue;
    lines.push(`interface ${i.name}`);
    if (i.description) lines.push(` description ${i.description}`);
    if (i.ip) {
      lines.push(` ip address ${i.ip} ${cidrToMask(i.cidr ?? 24)}`);
    } else if (i.portMode === 'access') {
      lines.push(` switchport mode access`);
      lines.push(` switchport access vlan ${i.vlanId}`);
    } else if (i.portMode === 'trunk') {
      lines.push(` switchport mode trunk`);
      if (i.allowedVlans?.length) {
        lines.push(` switchport trunk allowed vlan ${i.allowedVlans.join(',')}`);
      }
    }
    if (i.duplex !== 'auto') lines.push(` duplex ${i.duplex}`);
    if (i.speedMbps) lines.push(` speed ${i.speedMbps}`);
    lines.push(i.enabled ? ` no shutdown` : ` shutdown`);
    lines.push(`!`);
  }
  if (device.defaultGateway) {
    lines.push(`ip default-gateway ${device.defaultGateway}`);
  }
  for (const r of device.routes) {
    const [net, prefix] = r.destination.split('/');
    const mask = cidrToMask(Number(prefix || 24));
    lines.push(`ip route ${net} ${mask} ${r.nextHop}`);
  }
  lines.push(`!`);
  lines.push(`end`);
  return lines.join('\n');
}
