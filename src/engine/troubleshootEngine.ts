import type { Cable, Device, Fault } from '../types/network';
import { isValidIPv4, parseCidr } from './ipUtils';
import { evaluateCableStatus, getConnectedEndpoint } from './topologyEngine';
import { simulateDnsLookup, simulatePing } from './networkEngine';

export interface NetworkHealthSummary {
  score: number;
  devicesOnline: number;
  devicesOffline: number;
  totalDevices: number;
  linksUp: number;
  linksDown: number;
  totalLinks: number;
  servicesRunning: number;
  activeFaults: number;
  ipIssues: number;
  routingIssues: number;
  firewallIssues: number;
}

export interface AnalysisFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category:
    | 'Single Point of Failure'
    | 'Unconnected Device'
    | 'Duplicate IP'
    | 'Wrong Subnet'
    | 'Missing Gateway'
    | 'Wrong VLAN'
    | 'Disabled Interface'
    | 'Broken Cable'
    | 'DHCP Failure'
    | 'DNS Failure'
    | 'Missing Route'
    | 'Firewall Blocking'
    | 'Missing Redundancy';
  deviceHostname: string;
  deviceId?: string;
  interfaceName?: string;
  finding: string;
  recommendedFix: string;
}

export interface DiagnosticCheckResult {
  id: string;
  name: string;
  passed: boolean;
  summary: string;
  details: string[];
}

export function runTopologyAnalysis(
  devices: Device[],
  cables: Cable[],
  faults: Fault[]
): AnalysisFinding[] {
  const findings: AnalysisFinding[] = [];
  let seq = 1;
  const push = (f: Omit<AnalysisFinding, 'id'>) => {
    findings.push({ ...f, id: `an-${seq++}` });
  };

  // 1. Duplicate IP check
  const ipOwners = new Map<string, Array<{ device: Device; iface: string }>>();
  for (const d of devices) {
    for (const i of d.interfaces) {
      if (i.ip && i.type !== 'power' && isValidIPv4(i.ip)) {
        const list = ipOwners.get(i.ip) || [];
        list.push({ device: d, iface: i.name });
        ipOwners.set(i.ip, list);
      }
    }
  }
  for (const [ip, owners] of ipOwners.entries()) {
    if (owners.length > 1) {
      push({
        severity: 'critical',
        category: 'Duplicate IP',
        deviceHostname: owners.map((o) => o.device.hostname).join(', '),
        deviceId: owners[0].device.id,
        interfaceName: owners[0].iface,
        finding: `Duplicate IP address ${ip} configured on ${owners.length} interfaces (${owners.map((o) => `${o.device.hostname}:${o.iface}`).join(', ')}).`,
        recommendedFix: 'Assign a unique IPv4 address to each interface or clear the active IP Conflict fault.',
      });
    }
  }

  // 2. Unconnected devices
  for (const d of devices) {
    const devCables = cables.filter((c) => c.sourceDeviceId === d.id || c.targetDeviceId === d.id);
    if (devCables.length === 0) {
      push({
        severity: 'warning',
        category: 'Unconnected Device',
        deviceHostname: d.hostname,
        deviceId: d.id,
        finding: `${d.hostname} has no physical cables connected to the network.`,
        recommendedFix: 'Use Draw Cable mode on Topology to connect this device to a switch or router.',
      });
    }
  }

  // 3. Disabled interfaces that have cables attached, Broken cables, and Wrong VLAN
  for (const c of cables) {
    const link = evaluateCableStatus(c, devices);
    const src = devices.find((d) => d.id === c.sourceDeviceId);
    const dst = devices.find((d) => d.id === c.targetDeviceId);
    const srcIf = src?.interfaces.find((i) => i.id === c.sourceInterfaceId);
    const dstIf = dst?.interfaces.find((i) => i.id === c.targetInterfaceId);

    if (!link.up) {
      if ((srcIf && !srcIf.enabled) || (dstIf && !dstIf.enabled)) {
        const downDev = srcIf && !srcIf.enabled ? src : dst;
        const downIf = srcIf && !srcIf.enabled ? srcIf : dstIf;
        push({
          severity: 'critical',
          category: 'Disabled Interface',
          deviceHostname: downDev?.hostname || 'Unknown',
          deviceId: downDev?.id,
          interfaceName: downIf?.name,
          finding: `Connected interface ${downDev?.hostname}:${downIf?.name} is administratively disabled.`,
          recommendedFix: 'Enable the interface in Device Inspector, FortiGate/Sophos GUI, or CLI.',
        });
      } else {
        push({
          severity: 'critical',
          category: 'Broken Cable',
          deviceHostname: `${src?.hostname || '?'} ↔ ${dst?.hostname || '?'}`,
          deviceId: src?.id,
          finding: link.reason,
          recommendedFix: 'Power on both endpoints or reconnect the damaged link.',
        });
      }
    } else if (!link.vlanCompatible && c.type !== 'power') {
      push({
        severity: 'critical',
        category: 'Wrong VLAN',
        deviceHostname: `${src?.hostname || '?'} ↔ ${dst?.hostname || '?'}`,
        deviceId: src?.id,
        interfaceName: srcIf?.name,
        finding: `VLAN mismatch across link: ${src?.hostname}:${srcIf?.name} (VLAN ${srcIf?.vlanId}) ↔ ${dst?.hostname}:${dstIf?.name} (VLAN ${dstIf?.vlanId}).`,
        recommendedFix: 'Match access port VLAN IDs or configure both uplinks as trunks allowing the required VLAN.',
      });
    }
  }

  // 4. Missing Gateway & Wrong Subnet checks on end hosts
  for (const d of devices) {
    if (!['PC', 'Laptop', 'Server', 'Printer', 'IP Phone', 'Camera', 'NVR'].includes(d.category)) continue;
    const dataIf = d.interfaces.find((i) => i.enabled && i.ip && i.type !== 'power');
    if (dataIf && !d.defaultGateway) {
      push({
        severity: 'warning',
        category: 'Missing Gateway',
        deviceHostname: d.hostname,
        deviceId: d.id,
        interfaceName: dataIf.name,
        finding: `${d.hostname} (${dataIf.ip}) has no default gateway configured.`,
        recommendedFix: 'Set Default Gateway in Device Inspector > General to the VLAN SVI/firewall IP.',
      });
    } else if (dataIf?.ip && d.defaultGateway) {
      const parsed = parseCidr(`${dataIf.ip}/${dataIf.cidr ?? 24}`);
      const gwParsed = parseCidr(`${d.defaultGateway}/${dataIf.cidr ?? 24}`);
      if (parsed && gwParsed && parsed.network !== gwParsed.network) {
        push({
          severity: 'warning',
          category: 'Wrong Subnet',
          deviceHostname: d.hostname,
          deviceId: d.id,
          interfaceName: dataIf.name,
          finding: `Gateway ${d.defaultGateway} is outside ${d.hostname}'s local subnet ${parsed.network}/${parsed.cidr}.`,
          recommendedFix: 'Update either the interface IP/CIDR or the default gateway so they reside in the same subnet.',
        });
      }
    }
  }

  // 5. DHCP Failure check
  const hasDhcp = devices.some(
    (d) => d.powerState === 'on' && d.services.some((s) => s.name === 'DHCP' && s.enabled)
  );
  if (!hasDhcp) {
    push({
      severity: 'critical',
      category: 'DHCP Failure',
      deviceHostname: 'Network-Wide',
      finding: 'No powered-on device is currently providing DHCP services.',
      recommendedFix: 'Enable DHCP on FortiGate, Sophos, or Windows Server (DC-WIN-01).',
    });
  }

  // 6. DNS Failure check
  const hasDns = devices.some(
    (d) => d.powerState === 'on' && d.services.some((s) => s.name === 'DNS' && s.enabled)
  );
  if (!hasDns) {
    push({
      severity: 'warning',
      category: 'DNS Failure',
      deviceHostname: 'Network-Wide',
      finding: 'No active DNS server is running; hostname resolution will fail.',
      recommendedFix: 'Enable DNS on Windows Server (DC-WIN-01) or the perimeter firewall.',
    });
  }

  // 7. Missing Route (firewall/router without default route)
  for (const d of devices) {
    if (d.category === 'Firewall' || d.category === 'Router') {
      const hasDefault =
        Boolean(d.defaultGateway) || d.routes.some((r) => r.destination === '0.0.0.0/0' && r.status === 'active');
      if (!hasDefault) {
        push({
          severity: 'warning',
          category: 'Missing Route',
          deviceHostname: d.hostname,
          deviceId: d.id,
          finding: `${d.hostname} has no default route (0.0.0.0/0) for outbound WAN traffic.`,
          recommendedFix: 'Add a default static route pointing to the ISP ONT handoff IP.',
        });
      }
    }
  }

  // 8. Firewall Blocking policies
  for (const d of devices) {
    if (d.category !== 'Firewall') continue;
    for (const pol of d.firewallPolicies) {
      if (
        pol.enabled &&
        pol.action !== 'allow' &&
        (pol.sourceCidr === '0.0.0.0/0' || pol.sourceCidr.toUpperCase() === 'ALL')
      ) {
        push({
          severity: 'warning',
          category: 'Firewall Blocking',
          deviceHostname: d.hostname,
          deviceId: d.id,
          finding: `Policy "${pol.name}" is actively set to ${pol.action.toUpperCase()} broad traffic (${pol.sourceCidr} → ${pol.destinationCidr}).`,
          recommendedFix: 'Review rule ordering in FortiGate/Sophos GUI to verify legitimate corporate traffic is permitted.',
        });
      }
    }
  }

  // 9. Single Point of Failure & Missing Redundancy
  const firewalls = devices.filter((d) => d.category === 'Firewall');
  if (firewalls.length === 1) {
    push({
      severity: 'info',
      category: 'Single Point of Failure',
      deviceHostname: firewalls[0].hostname,
      deviceId: firewalls[0].id,
      finding: `Single perimeter firewall (${firewalls[0].hostname}) detected without an HA standby unit.`,
      recommendedFix: 'Deploy a secondary firewall for High Availability failover in production designs.',
    });
  }

  const coreSwitches = devices.filter((d) => d.category === 'Switch');
  if (coreSwitches.length <= 1) {
    push({
      severity: 'info',
      category: 'Missing Redundancy',
      deviceHostname: coreSwitches[0]?.hostname || 'Core Layer',
      finding: 'Core/Access switching lacks redundant switch pairs.',
      recommendedFix: 'Add a redundant core or aggregation switch from the Device Library.',
    });
  }

  // 10. Active injected faults check
  for (const f of faults.filter((x) => !x.resolved)) {
    const dev = devices.find((d) => d.id === f.deviceId);
    if (f.faultType === 'network_loop') {
      push({
        severity: 'critical',
        category: 'Missing Redundancy',
        deviceHostname: dev?.hostname || 'Switch Fabric',
        deviceId: f.deviceId,
        finding: `Active Network Loop fault injected: ${f.description}`,
        recommendedFix: 'Clear the Network Loop fault in Fault Injector or remove redundant switching loop cable.',
      });
    }
  }

  return findings;
}

export function calculateNetworkHealth(
  devices: Device[],
  cables: Cable[],
  faults: Fault[]
): NetworkHealthSummary {
  const totalDevices = devices.length;
  const devicesOnline = devices.filter((d) => d.powerState === 'on').length;
  const devicesOffline = totalDevices - devicesOnline;

  const totalLinks = cables.length;
  const linksUp = cables.filter((c) => {
    const st = evaluateCableStatus(c, devices);
    return st.up && st.vlanCompatible;
  }).length;
  const linksDown = totalLinks - linksUp;

  const servicesRunning = devices.reduce(
    (sum, d) =>
      sum + (d.powerState === 'on' ? d.services.filter((s) => s.enabled).length : 0),
    0
  );

  const activeFaults = faults.filter((f) => !f.resolved).length;
  const findings = runTopologyAnalysis(devices, cables, faults);

  const ipIssues = findings.filter(
    (f) => f.category === 'Duplicate IP' || f.category === 'Wrong Subnet'
  ).length;
  const routingIssues = findings.filter(
    (f) => f.category === 'Missing Route' || f.category === 'Missing Gateway'
  ).length;
  const firewallIssues = findings.filter((f) => f.category === 'Firewall Blocking').length;

  let score = 100;
  score -= devicesOffline * 8;
  score -= linksDown * 7;
  score -= activeFaults * 9;
  score -= ipIssues * 10;
  score -= routingIssues * 5;
  score -= findings.filter((f) => f.category === 'DHCP Failure' || f.category === 'DNS Failure').length * 10;
  score -= findings.filter((f) => f.category === 'Wrong VLAN').length * 8;
  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    score,
    devicesOnline,
    devicesOffline,
    totalDevices,
    linksUp,
    linksDown,
    totalLinks,
    servicesRunning,
    activeFaults,
    ipIssues,
    routingIssues,
    firewallIssues,
  };
}

export function runDiagnosticsSuite(
  devices: Device[],
  cables: Cable[]
): DiagnosticCheckResult[] {
  const admin =
    devices.find((d) => d.category === 'PC' && d.powerState === 'on') ||
    devices.find((d) => d.category === 'PC') ||
    devices[0];
  const fw = devices.find((d) => d.category === 'Firewall');
  const results: DiagnosticCheckResult[] = [];

  if (!admin) {
    return [
      {
        id: 'diag-empty',
        name: 'Topology Readiness',
        passed: false,
        summary: 'No devices exist in the topology.',
        details: ['Add devices from the Device Library to run diagnostics.'],
      },
    ];
  }

  // 1. Ping Gateway
  const gwIp = admin.defaultGateway || '192.168.20.1';
  const gwPing = simulatePing(admin, gwIp, devices, cables);
  results.push({
    id: 'diag-gw',
    name: 'Ping Gateway',
    passed: gwPing.success,
    summary: `${admin.hostname} → ${gwIp}: ${gwPing.statusText}`,
    details: gwPing.lines,
  });

  // 2. DNS Resolution
  const dnsRes = simulateDnsLookup(admin, 'file.corp.local', devices, cables);
  results.push({
    id: 'diag-dns',
    name: 'DNS Resolution',
    passed: dnsRes.success,
    summary: dnsRes.success
      ? `Resolved file.corp.local via ${dnsRes.serverIp}`
      : dnsRes.reason,
    details: [
      `Source: ${admin.hostname}`,
      `DNS Server: ${dnsRes.serverIp}`,
      ...dnsRes.records.map((r) => `${r.type} ${r.name} -> ${r.value}`),
      dnsRes.reason,
    ],
  });

  // 3. DHCP Check
  const dhcpProviders = devices.filter(
    (d) => d.powerState === 'on' && d.services.some((s) => s.name === 'DHCP' && s.enabled)
  );
  results.push({
    id: 'diag-dhcp',
    name: 'DHCP Check',
    passed: dhcpProviders.length > 0,
    summary:
      dhcpProviders.length > 0
        ? `${dhcpProviders.length} active DHCP server(s): ${dhcpProviders.map((d) => d.hostname).join(', ')}`
        : 'No online DHCP server responding.',
    details:
      dhcpProviders.length > 0
        ? dhcpProviders.map((d) => `${d.hostname}: DHCP running (UDP/67)`)
        : ['Enable DHCP on FortiGate, Sophos, or Windows Server to lease addresses.'],
  });

  // 4. Internet Reachability
  const inetPing = simulatePing(admin, '8.8.8.8', devices, cables);
  results.push({
    id: 'diag-inet',
    name: 'Internet Reachability',
    passed: inetPing.success,
    summary: `Outbound reachability to 8.8.8.8: ${inetPing.statusText}`,
    details: inetPing.lines,
  });

  // 5. Duplicate IP Scan
  const seen = new Map<string, string[]>();
  for (const d of devices) {
    for (const i of d.interfaces) {
      if (i.ip && i.type !== 'power') {
        seen.set(i.ip, [...(seen.get(i.ip) || []), `${d.hostname}:${i.name}`]);
      }
    }
  }
  const dupes = [...seen.entries()].filter(([, list]) => list.length > 1);
  results.push({
    id: 'diag-dupe',
    name: 'Duplicate IP Scan',
    passed: dupes.length === 0,
    summary:
      dupes.length === 0
        ? `Scanned ${seen.size} unique IPv4 addresses — zero conflicts.`
        : `${dupes.length} IP conflict(s) detected.`,
    details:
      dupes.length === 0
        ? ['All assigned interface IPv4 addresses are unique.']
        : dupes.map(([ip, list]) => `CONFLICT ${ip}: ${list.join(', ')}`),
  });

  // 6. Firewall Connectivity
  if (fw) {
    const fwIp = fw.interfaces.find((i) => i.enabled && i.ip && i.vlanId === 10)?.ip || fw.interfaces.find((i) => i.ip)?.ip || '192.168.10.1';
    const fwPing = simulatePing(admin, fwIp, devices, cables);
    results.push({
      id: 'diag-fw',
      name: 'Firewall Connectivity',
      passed: fwPing.success,
      summary: `${admin.hostname} → ${fw.hostname} (${fwIp}): ${fwPing.statusText}`,
      details: fwPing.lines,
    });
  } else {
    results.push({
      id: 'diag-fw',
      name: 'Firewall Connectivity',
      passed: false,
      summary: 'No firewall appliance found in topology.',
      details: ['Add a FortiGate or Sophos firewall from the Device Library.'],
    });
  }

  // 7. VPN Connectivity
  const vpnUp = devices.some(
    (d) =>
      d.powerState === 'on' &&
      d.services.some((s) => s.name === 'VPN' && s.enabled) &&
      (!d.vpnTunnels || d.vpnTunnels.some((t) => t.enabled))
  );
  results.push({
    id: 'diag-vpn',
    name: 'VPN Connectivity',
    passed: vpnUp,
    summary: vpnUp
      ? 'VPN service and tunnel endpoint active.'
      : 'No active VPN tunnel available.',
    details: vpnUp
      ? ['Check FortiGate/Sophos VPN Monitor for tunnel Phase 1/Phase 2 state.']
      : ['Enable VPN service and IPsec/SSL tunnel on a firewall appliance.'],
  });

  return results;
}

export function getSwitchPeers(switchDev: Device, devices: Device[], cables: Cable[]) {
  return cables
    .filter((c) => c.type !== 'power' && (c.sourceDeviceId === switchDev.id || c.targetDeviceId === switchDev.id))
    .map((c) => {
      const ep = getConnectedEndpoint(c, switchDev.id);
      const localIf = switchDev.interfaces.find((i) => i.id === ep.localInterfaceId);
      const remote = devices.find((d) => d.id === ep.deviceId);
      return { cable: c, localIf, remote, status: evaluateCableStatus(c, devices) };
    });
}
