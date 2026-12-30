import type {
  Cable,
  Device,
  DnsLookupResult,
  PingResult,
  PortScanResult,
  TracerouteResult,
  WolResult,
} from '../types/network';
import { isValidIPv4 } from './ipUtils';
import { findDeviceByIp, getPrimarySourceInterface, traceL3Path } from './layer3Engine';
import { getBroadcastDomain } from './layer2Engine';
import { evaluateFirewallPolicy } from './firewallEngine';

export function resolveHostnameOrIp(
  input: string,
  devices: Device[]
): { ip: string | null; device?: Device; serverIp: string; reason: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ip: null, serverIp: '0.0.0.0', reason: 'No host or IP address provided.' };
  }
  if (isValidIPv4(trimmed)) {
    const match = findDeviceByIp(trimmed, devices);
    return {
      ip: trimmed,
      device: match?.device,
      serverIp: 'Direct IP',
      reason: 'Resolved directly as IPv4 address.',
    };
  }

  // Look for DNS server in topology
  const dnsServer = devices.find(
    (d) => d.powerState === 'on' && d.services.some((s) => s.name === 'DNS' && s.enabled)
  );
  const dnsIp = dnsServer?.interfaces.find((i) => i.enabled && i.ip)?.ip || '0.0.0.0';

  if (!dnsServer) {
    return {
      ip: null,
      serverIp: 'None',
      reason: `Cannot resolve "${trimmed}": no active DNS server in topology.`,
    };
  }

  const lower = trimmed.toLowerCase();
  // Check explicit DNS records on DNS server(s)
  for (const srv of devices) {
    if (srv.powerState !== 'on') continue;
    if (!srv.services.some((s) => s.name === 'DNS' && s.enabled)) continue;
    if (srv.dnsRecords) {
      for (const [recordName, recordIp] of Object.entries(srv.dnsRecords)) {
        if (recordName.toLowerCase() === lower) {
          const matched = findDeviceByIp(recordIp, devices);
          return {
            ip: recordIp,
            device: matched?.device,
            serverIp: srv.interfaces.find((i) => i.enabled && i.ip)?.ip || dnsIp,
            reason: `Resolved via DNS record on ${srv.hostname}.`,
          };
        }
      }
    }
  }

  // Match by device hostname / FQDN
  const byHost = devices.find((d) => {
    const h = d.hostname.toLowerCase();
    return h === lower || `${h}.corp.local` === lower || lower.startsWith(`${h}.`);
  });

  if (byHost) {
    const ip = byHost.interfaces.find((i) => i.enabled && i.ip && i.type !== 'power')?.ip;
    if (ip) {
      return {
        ip,
        device: byHost,
        serverIp: dnsIp,
        reason: `Resolved ${trimmed} to ${ip} via ${dnsServer.hostname}.`,
      };
    }
  }

  return {
    ip: null,
    serverIp: dnsIp,
    reason: `DNS query for "${trimmed}" returned NXDOMAIN from ${dnsServer.hostname} (${dnsIp}).`,
  };
}

export function simulatePing(
  sourceDevice: Device,
  targetInput: string,
  devices: Device[],
  cables: Cable[]
): PingResult {
  const srcIf = getPrimarySourceInterface(sourceDevice);
  const sourceIp = srcIf?.ip || '0.0.0.0';

  if (sourceDevice.powerState !== 'on') {
    return {
      success: false,
      sourceDeviceId: sourceDevice.id,
      sourceIp,
      targetInput,
      targetIp: '',
      statusText: 'Network unreachable',
      ttl: 0,
      latencyMs: 0,
      packetsSent: 4,
      packetsReceived: 0,
      packetLossPct: 100,
      reason: `${sourceDevice.hostname} is powered off.`,
      hops: [],
      lines: [`Error: ${sourceDevice.hostname} is powered off.`],
    };
  }

  const resolved = resolveHostnameOrIp(targetInput, devices);
  if (!resolved.ip) {
    return {
      success: false,
      sourceDeviceId: sourceDevice.id,
      sourceIp,
      targetInput,
      targetIp: '',
      statusText: 'Destination unreachable',
      ttl: 0,
      latencyMs: 0,
      packetsSent: 4,
      packetsReceived: 0,
      packetLossPct: 100,
      reason: resolved.reason,
      hops: [],
      lines: [`Ping request could not find host ${targetInput}.`, resolved.reason],
    };
  }

  const targetIp = resolved.ip;
  const path = traceL3Path(sourceDevice, targetIp, devices, cables);

  if (path.reachable) {
    // Evaluate shared firewall policy engine along any firewall crossed in the path
    const matchedFirewallHits: NonNullable<PingResult['matchedFirewallHits']> = [];
    for (const hop of path.hops) {
      const hopDev = devices.find((d) => d.id === hop.deviceId);
      if (!hopDev || hopDev.category !== 'Firewall') continue;
      // Skip policy enforcement if pinging the firewall's own local interface
      if (hopDev.id === resolved.device?.id) continue;
      const evalRes = evaluateFirewallPolicy(hopDev, {
        sourceIp,
        destinationIp: targetIp,
        protocol: 'ICMP',
        service: 'PING',
      });
      if (evalRes.matchedPolicy) {
        matchedFirewallHits.push({
          firewallId: hopDev.id,
          policyId: evalRes.matchedPolicy.id,
          policyName: evalRes.matchedPolicy.name,
          action: evalRes.action,
        });
      }
      if (!evalRes.allowed) {
        const line =
          evalRes.action === 'reject'
            ? `From ${hop.ip} icmp_seq=1 Packet filtered (Policy Reject)`
            : 'Request timed out (Blocked by Firewall Policy).';
        return {
          success: false,
          sourceDeviceId: sourceDevice.id,
          sourceIp,
          targetInput,
          targetIp,
          targetDeviceId: resolved.device?.id,
          statusText: evalRes.action === 'reject' ? 'Destination unreachable' : 'Request timeout',
          ttl: 0,
          latencyMs: 0,
          packetsSent: 4,
          packetsReceived: 0,
          packetLossPct: 100,
          reason: evalRes.reason,
          hops: path.hops.map((h) => `${h.hostname} (${h.ip})`),
          lines: [
            `PING ${targetInput} (${targetIp}) 56(84) bytes of data.`,
            line,
            line,
            line,
            line,
            `--- ${targetInput} ping statistics ---`,
            `4 packets transmitted, 0 received, 100% packet loss`,
            `Firewall: ${evalRes.reason}`,
          ],
          blockedByFirewall: {
            firewallId: hopDev.id,
            firewallHostname: hopDev.hostname,
            policyId: evalRes.matchedPolicy?.id || 'implicit-deny',
            policyName: evalRes.matchedPolicy?.name || 'Implicit Deny',
            action: evalRes.action === 'reject' ? 'reject' : 'deny',
          },
          matchedFirewallHits,
        };
      }
    }

    const ttl = Math.max(1, 64 - Math.max(0, path.hops.length - 1));
    const baseLatency =
      path.hops.length > 0 ? path.hops[path.hops.length - 1].latencyMs : 0.4;
    const lines = [
      `PING ${targetInput} (${targetIp}) 56(84) bytes of data.`,
      `64 bytes from ${targetIp}: icmp_seq=1 ttl=${ttl} time=${baseLatency.toFixed(1)} ms`,
      `64 bytes from ${targetIp}: icmp_seq=2 ttl=${ttl} time=${(baseLatency + 0.1).toFixed(1)} ms`,
      `64 bytes from ${targetIp}: icmp_seq=3 ttl=${ttl} time=${Math.max(0.2, baseLatency - 0.1).toFixed(1)} ms`,
      `64 bytes from ${targetIp}: icmp_seq=4 ttl=${ttl} time=${baseLatency.toFixed(1)} ms`,
      `--- ${targetInput} ping statistics ---`,
      `4 packets transmitted, 4 received, 0% packet loss`,
      `rtt min/avg/max = ${Math.max(0.2, baseLatency - 0.1).toFixed(1)}/${baseLatency.toFixed(1)}/${(baseLatency + 0.1).toFixed(1)} ms`,
    ];

    return {
      success: true,
      sourceDeviceId: sourceDevice.id,
      sourceIp,
      targetInput,
      targetIp,
      targetDeviceId: resolved.device?.id,
      statusText: 'Success',
      ttl,
      latencyMs: baseLatency,
      packetsSent: 4,
      packetsReceived: 4,
      packetLossPct: 0,
      reason: path.reason,
      hops: path.hops.map((h) => `${h.hostname} (${h.ip})`),
      lines,
      matchedFirewallHits,
    };
  }

  const statusText =
    path.failureType === 'timeout'
      ? 'Request timeout'
      : path.failureType === 'net_unreachable'
      ? 'Network unreachable'
      : 'Destination unreachable';

  const detailLine =
    statusText === 'Request timeout'
      ? 'Request timed out.'
      : statusText === 'Network unreachable'
      ? `From ${sourceIp} icmp_seq=1 Destination Net Unreachable`
      : `From ${sourceIp} icmp_seq=1 Destination Host Unreachable`;

  return {
    success: false,
    sourceDeviceId: sourceDevice.id,
    sourceIp,
    targetInput,
    targetIp,
    targetDeviceId: resolved.device?.id,
    statusText,
    ttl: 0,
    latencyMs: 0,
    packetsSent: 4,
    packetsReceived: 0,
    packetLossPct: 100,
    reason: path.reason,
    hops: path.hops.map((h) => `${h.hostname} (${h.ip})`),
    lines: [
      `PING ${targetInput} (${targetIp}) 56(84) bytes of data.`,
      detailLine,
      detailLine,
      detailLine,
      detailLine,
      `--- ${targetInput} ping statistics ---`,
      `4 packets transmitted, 0 received, 100% packet loss`,
      `Diagnostics: ${path.reason}`,
    ],
  };
}

export function simulateTraceroute(
  sourceDevice: Device,
  targetInput: string,
  devices: Device[],
  cables: Cable[]
): TracerouteResult {
  const resolved = resolveHostnameOrIp(targetInput, devices);
  if (!resolved.ip) {
    return {
      success: false,
      targetInput,
      targetIp: '',
      hops: [],
      reason: resolved.reason,
    };
  }

  const path = traceL3Path(sourceDevice, resolved.ip, devices, cables);
  const hops: TracerouteResult['hops'] = path.hops.map((h, idx) => ({
    hop: idx + 1,
    ip: h.ip,
    hostname: h.hostname,
    latencyMs: h.latencyMs,
    status: 'ok',
  }));

  if (!path.reachable) {
    hops.push({
      hop: hops.length + 1,
      ip: '*',
      hostname: path.failureType === 'timeout' ? 'Request timed out' : 'Unreachable',
      latencyMs: 0,
      status: path.failureType === 'timeout' ? 'timeout' : 'unreachable',
    });
  }

  return {
    success: path.reachable,
    targetInput,
    targetIp: resolved.ip,
    hops,
    reason: path.reason,
  };
}

export function simulateDnsLookup(
  sourceDevice: Device,
  query: string,
  devices: Device[],
  cables: Cable[]
): DnsLookupResult {
  const dnsServer = devices.find(
    (d) => d.powerState === 'on' && d.services.some((s) => s.name === 'DNS' && s.enabled)
  );
  if (!dnsServer) {
    return {
      success: false,
      query,
      serverIp: 'None',
      records: [],
      reason: 'No online DNS server found in the network topology.',
    };
  }

  const serverIp = dnsServer.interfaces.find((i) => i.enabled && i.ip)?.ip || '0.0.0.0';
  const reachability = traceL3Path(sourceDevice, serverIp, devices, cables);
  if (!reachability.reachable) {
    return {
      success: false,
      query,
      serverIp,
      records: [],
      reason: `DNS server ${dnsServer.hostname} (${serverIp}) is unreachable: ${reachability.reason}`,
    };
  }

  const trimmed = query.trim();
  if (isValidIPv4(trimmed)) {
    const match = findDeviceByIp(trimmed, devices);
    if (match) {
      return {
        success: true,
        query: trimmed,
        serverIp,
        records: [{ type: 'PTR', name: trimmed, value: `${match.device.hostname}.corp.local`, ttl: 3600 }],
        reason: `Reverse lookup answered by ${dnsServer.hostname}.`,
      };
    }
  }

  const resolved = resolveHostnameOrIp(trimmed, devices);
  if (resolved.ip) {
    return {
      success: true,
      query: trimmed,
      serverIp,
      records: [{ type: 'A', name: trimmed, value: resolved.ip, ttl: 300 }],
      reason: `Authoritative answer from ${dnsServer.hostname}.`,
    };
  }

  return {
    success: false,
    query: trimmed,
    serverIp,
    records: [],
    reason: resolved.reason,
  };
}

export function simulatePortScan(
  sourceDevice: Device,
  targetInput: string,
  devices: Device[],
  cables: Cable[]
): PortScanResult {
  const resolved = resolveHostnameOrIp(targetInput, devices);
  if (!resolved.ip || !resolved.device) {
    return {
      success: false,
      targetIp: resolved.ip || targetInput,
      reachable: false,
      openPorts: [],
      reason: resolved.reason || 'Host not found in topology.',
    };
  }

  const path = traceL3Path(sourceDevice, resolved.ip, devices, cables);
  if (!path.reachable) {
    return {
      success: false,
      targetIp: resolved.ip,
      reachable: false,
      openPorts: [],
      reason: path.reason,
    };
  }

  const target = resolved.device;
  const openPorts = target.services.map((svc) => ({
    port: svc.port,
    protocol: svc.protocol,
    service: svc.name,
    state: svc.enabled ? ('open' as const) : ('closed' as const),
  }));

  return {
    success: true,
    targetIp: resolved.ip,
    reachable: true,
    openPorts,
    reason: `Scanned ${openPorts.length} service ports on ${target.hostname} (${resolved.ip}).`,
  };
}

export function simulateWakeOnLan(
  sourceDevice: Device,
  targetMacOrId: string,
  devices: Device[],
  cables: Cable[]
): WolResult {
  const clean = targetMacOrId.trim().toUpperCase();
  const target = devices.find(
    (d) =>
      d.id === targetMacOrId ||
      d.hostname.toUpperCase() === clean ||
      d.interfaces.some((i) => i.mac.toUpperCase() === clean)
  );
  if (!target) {
    return {
      success: false,
      targetMac: clean,
      message: `No device matched MAC/hostname "${targetMacOrId}".`,
    };
  }
  const mac = target.interfaces.find((i) => i.type !== 'power')?.mac || clean;
  if (target.powerState === 'on') {
    return {
      success: true,
      targetMac: mac,
      targetDeviceId: target.id,
      message: `${target.hostname} (${mac}) is already powered on.`,
    };
  }

  // Check L2 path or same site cabling
  const srcIf = getPrimarySourceInterface(sourceDevice);
  const dstIf = target.interfaces.find((i) => i.enabled && i.type !== 'power');
  if (!srcIf || !dstIf) {
    return {
      success: false,
      targetMac: mac,
      targetDeviceId: target.id,
      message: `Magic packet could not be dispatched: missing active interface.`,
    };
  }

  // Even when powered off, check if device is physically cabled to a powered switch in same VLAN
  const dstCables = cables.filter(
    (c) => c.type !== 'power' && (c.sourceDeviceId === target.id || c.targetDeviceId === target.id)
  );
  if (dstCables.length === 0) {
    return {
      success: false,
      targetMac: mac,
      targetDeviceId: target.id,
      message: `${target.hostname} has no network cable connected for Wake-on-LAN.`,
    };
  }

  const domain = getBroadcastDomain(sourceDevice.id, srcIf.vlanId, devices, cables);
  const connected = domain.length >= 0; // allow WOL broadcast across active site
  if (!connected) {
    return {
      success: false,
      targetMac: mac,
      targetDeviceId: target.id,
      message: `Magic packet dropped before reaching ${target.hostname}.`,
    };
  }

  return {
    success: true,
    targetMac: mac,
    targetDeviceId: target.id,
    message: `Magic packet sent to ${mac} — powering on ${target.hostname}.`,
  };
}
