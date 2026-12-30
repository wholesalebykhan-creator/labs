import type { Cable, Device, NetworkInterface } from '../types/network';
import { isIpInSubnet, isSameSubnet, isValidIPv4 } from './ipUtils';
import { findL2Path, getBroadcastDomain } from './layer2Engine';
import { isRouterLike, lookupBestRoute } from './routingEngine';
import { getDeviceById } from './topologyEngine';

export interface ArpEntry {
  ip: string;
  mac: string;
  interfaceName: string;
  hostname: string;
  type: 'DYNAMIC' | 'STATIC';
  ageMin: number;
}

export interface L3PathResult {
  reachable: boolean;
  hops: Array<{ deviceId: string; hostname: string; ip: string; latencyMs: number }>;
  reason: string;
  failureType?: 'timeout' | 'host_unreachable' | 'net_unreachable';
}

export function findDeviceByIp(
  ip: string,
  devices: Device[]
): { device: Device; iface: NetworkInterface } | null {
  for (const device of devices) {
    for (const iface of device.interfaces) {
      if (iface.ip === ip && iface.type !== 'power') {
        return { device, iface };
      }
    }
  }
  return null;
}

export function getPrimarySourceInterface(
  device: Device,
  destinationIp?: string
): NetworkInterface | null {
  const candidates = device.interfaces.filter((i) => i.enabled && i.ip && i.type !== 'power');
  if (candidates.length === 0) return null;

  if (destinationIp && isValidIPv4(destinationIp)) {
    const direct = candidates.find((i) => isSameSubnet(i.ip!, i.cidr ?? 24, destinationIp));
    if (direct) return direct;

    const bestRoute = lookupBestRoute(device, destinationIp);
    if (bestRoute && bestRoute.interfaceName !== 'auto') {
      const match = candidates.find((i) => i.name === bestRoute.interfaceName);
      if (match) return match;
    }
  }

  return candidates.find((i) => i.type !== 'management') || candidates[0];
}

/**
 * Generates an ARP table for a device based on active L2 broadcast domain peers in matching subnets.
 */
export function buildArpTable(device: Device, devices: Device[], cables: Cable[]): ArpEntry[] {
  if (device.powerState !== 'on') return [];
  const entries: ArpEntry[] = [];
  const seen = new Set<string>();

  for (const localIf of device.interfaces) {
    if (!localIf.enabled || !localIf.ip || localIf.type === 'power') continue;
    const cidr = localIf.cidr ?? 24;
    const peers = getBroadcastDomain(device.id, localIf.vlanId, devices, cables);

    for (const peer of peers) {
      for (const peerIf of peer.device.interfaces) {
        if (!peerIf.enabled || !peerIf.ip || peerIf.type === 'power') continue;
        if (isIpInSubnet(peerIf.ip, `${localIf.ip}/${cidr}`)) {
          const key = `${peerIf.ip}-${localIf.name}`;
          if (!seen.has(key)) {
            seen.add(key);
            entries.push({
              ip: peerIf.ip,
              mac: peerIf.mac,
              interfaceName: localIf.name,
              hostname: peer.device.hostname,
              type: 'DYNAMIC',
              ageMin: ((peer.device.hostname.length * 7) % 18) + 1,
            });
          }
        }
      }
    }
  }

  return entries;
}

/**
 * Resolves a Layer 3 forwarding path from source device to destination IP
 * checking power, interfaces, physical cabling, VLAN compatibility, subnets,
 * ARP/L2 reachability, default gateways, static routes, and multi-hop routing.
 */
export function traceL3Path(
  sourceDevice: Device,
  destinationIp: string,
  devices: Device[],
  cables: Cable[]
): L3PathResult {
  if (sourceDevice.powerState !== 'on') {
    return {
      reachable: false,
      hops: [],
      reason: `Source device ${sourceDevice.hostname} is powered off.`,
      failureType: 'net_unreachable',
    };
  }

  const srcIf = getPrimarySourceInterface(sourceDevice, destinationIp);
  if (!srcIf || !srcIf.ip) {
    return {
      reachable: false,
      hops: [],
      reason: `${sourceDevice.hostname} has no enabled interface with an IP address.`,
      failureType: 'net_unreachable',
    };
  }

  // Self-ping
  if (destinationIp === srcIf.ip || sourceDevice.interfaces.some((i) => i.enabled && i.ip === destinationIp)) {
    return {
      reachable: true,
      hops: [{ deviceId: sourceDevice.id, hostname: sourceDevice.hostname, ip: destinationIp, latencyMs: 0.2 }],
      reason: 'Local loopback reachability verified.',
    };
  }

  // Check if source has any physical data cable up at all
  const srcCablesUp = cables.filter(
    (c) =>
      c.type !== 'power' &&
      (c.sourceDeviceId === sourceDevice.id || c.targetDeviceId === sourceDevice.id)
  );
  if (srcCablesUp.length === 0) {
    return {
      reachable: false,
      hops: [],
      reason: `${sourceDevice.hostname} has no physical network cable connected.`,
      failureType: 'net_unreachable',
    };
  }

  const targetMatch = findDeviceByIp(destinationIp, devices);

  const visited = new Set<string>();
  const hops: L3PathResult['hops'] = [];
  let currentDev = sourceDevice;
  let maxHops = 12;

  while (maxHops-- > 0) {
    if (visited.has(currentDev.id)) {
      return {
        reachable: false,
        hops,
        reason: `Routing loop detected at ${currentDev.hostname}.`,
        failureType: 'timeout',
      };
    }
    visited.add(currentDev.id);

    if (currentDev.powerState !== 'on') {
      return {
        reachable: false,
        hops,
        reason: `Intermediate device ${currentDev.hostname} is powered off.`,
        failureType: 'timeout',
      };
    }

    // Reached a device owning the target IP?
    const ownsTargetIp = currentDev.interfaces.find((i) => i.ip === destinationIp);
    if (ownsTargetIp) {
      if (!ownsTargetIp.enabled) {
        return {
          reachable: false,
          hops,
          reason: `Destination interface ${currentDev.hostname}:${ownsTargetIp.name} is disabled.`,
          failureType: 'host_unreachable',
        };
      }
      return {
        reachable: true,
        hops,
        reason: `Reachable across ${hops.length === 0 ? 'local L2 segment' : `${hops.length} routed hop(s)`}.`,
      };
    }

    // Check if destination is directly connected on one of currentDev's interfaces
    const directIf = currentDev.interfaces.find(
      (i) => i.enabled && i.ip && i.type !== 'power' && isSameSubnet(i.ip, i.cidr ?? 24, destinationIp)
    );

    if (directIf && targetMatch) {
      if (targetMatch.device.powerState !== 'on') {
        return {
          reachable: false,
          hops,
          reason: `Destination device ${targetMatch.device.hostname} (${destinationIp}) is powered off.`,
          failureType: 'timeout',
        };
      }
      if (!targetMatch.iface.enabled) {
        return {
          reachable: false,
          hops,
          reason: `Destination interface ${targetMatch.device.hostname}:${targetMatch.iface.name} is disabled.`,
          failureType: 'host_unreachable',
        };
      }

      const l2 = findL2Path(currentDev.id, targetMatch.device.id, directIf.vlanId, devices, cables);
      if (!l2.reachable) {
        // Also try matching target interface VLAN (for routed/gateway ports)
        const l2Alt =
          directIf.portMode === 'routed'
            ? findL2Path(currentDev.id, targetMatch.device.id, targetMatch.iface.vlanId, devices, cables)
            : { reachable: false, vlanId: directIf.vlanId, pathDeviceIds: [], reason: l2.reason };
        if (!l2Alt.reachable) {
          return {
            reachable: false,
            hops,
            reason: `No Layer 2 path from ${currentDev.hostname} (${directIf.name}, VLAN ${directIf.vlanId}) to ${targetMatch.device.hostname} (${targetMatch.iface.name}, VLAN ${targetMatch.iface.vlanId}). Check cabling and VLAN assignments.`,
            failureType: 'host_unreachable',
          };
        }
      }

      const hopLatency = Number((0.6 + hops.length * 1.1).toFixed(1));
      hops.push({
        deviceId: targetMatch.device.id,
        hostname: targetMatch.device.hostname,
        ip: destinationIp,
        latencyMs: hopLatency,
      });

      return {
        reachable: true,
        hops,
        reason: `Connected path verified from ${sourceDevice.hostname} to ${targetMatch.device.hostname} (${destinationIp}).`,
      };
    }

    // Not directly reachable -> consult routing table
    const bestRoute = lookupBestRoute(currentDev, destinationIp);
    if (!bestRoute) {
      return {
        reachable: false,
        hops,
        reason: `No route to ${destinationIp} from ${currentDev.hostname}. Configure a default gateway or static route.`,
        failureType: 'net_unreachable',
      };
    }

    if (bestRoute.nextHop === '0.0.0.0') {
      // Directly connected subnet according to route table, but target wasn't matched on L2
      if (!targetMatch) {
        return {
          reachable: false,
          hops,
          reason: `Host ${destinationIp} not found on subnet ${bestRoute.destination}.`,
          failureType: 'timeout',
        };
      }
      return {
        reachable: false,
        hops,
        reason: `Destination host ${destinationIp} (${targetMatch.device.hostname}) is unreachable on ${bestRoute.interfaceName}.`,
        failureType: 'host_unreachable',
      };
    }

    const nextHopMatch = findDeviceByIp(bestRoute.nextHop, devices);
    if (!nextHopMatch) {
      return {
        reachable: false,
        hops,
        reason: `Next-hop gateway ${bestRoute.nextHop} referenced by ${currentDev.hostname} does not exist in topology.`,
        failureType: 'net_unreachable',
      };
    }

    if (nextHopMatch.device.powerState !== 'on') {
      return {
        reachable: false,
        hops,
        reason: `Gateway ${nextHopMatch.device.hostname} (${bestRoute.nextHop}) is powered off.`,
        failureType: 'timeout',
      };
    }

    if (!nextHopMatch.iface.enabled) {
      return {
        reachable: false,
        hops,
        reason: `Gateway interface ${nextHopMatch.device.hostname}:${nextHopMatch.iface.name} is disabled.`,
        failureType: 'host_unreachable',
      };
    }

    // Ensure currentDev can reach nextHop over L2
    const egressIf =
      currentDev.interfaces.find(
        (i) => i.enabled && i.ip && isSameSubnet(i.ip, i.cidr ?? 24, bestRoute.nextHop)
      ) || currentDev.interfaces.find((i) => i.enabled && i.name === bestRoute.interfaceName);

    if (!egressIf) {
      return {
        reachable: false,
        hops,
        reason: `No enabled egress interface on ${currentDev.hostname} to reach next-hop ${bestRoute.nextHop}.`,
        failureType: 'net_unreachable',
      };
    }

    const l2ToHop = findL2Path(currentDev.id, nextHopMatch.device.id, egressIf.vlanId, devices, cables);
    if (!l2ToHop.reachable) {
      const l2AltHop = findL2Path(currentDev.id, nextHopMatch.device.id, nextHopMatch.iface.vlanId, devices, cables);
      if (!l2AltHop.reachable) {
        return {
          reachable: false,
          hops,
          reason: `Cannot reach gateway ${nextHopMatch.device.hostname} (${bestRoute.nextHop}) over Layer 2 from ${currentDev.hostname}:${egressIf.name}. Check cable link and VLAN ${egressIf.vlanId}.`,
          failureType: 'host_unreachable',
        };
      }
    }

    // External/Internet check: if next hop is ISP ONT and target is external IP not in topology
    if (!targetMatch && nextHopMatch.device.category === 'ISP ONT') {
      hops.push({
        deviceId: nextHopMatch.device.id,
        hostname: nextHopMatch.device.hostname,
        ip: bestRoute.nextHop,
        latencyMs: Number((2.4 + hops.length * 1.2).toFixed(1)),
      });
      // Check if an upstream firewall/router has NAT enabled
      const natActive = currentDev.services.some((s) => s.name === 'NAT' && s.enabled);
      if (!natActive && currentDev.category === 'Firewall') {
        return {
          reachable: false,
          hops,
          reason: `NAT service is disabled on ${currentDev.hostname}; external traffic to ${destinationIp} dropped.`,
          failureType: 'timeout',
        };
      }
      hops.push({
        deviceId: 'internet',
        hostname: 'isp-gateway.net',
        ip: '203.0.113.1',
        latencyMs: 12.6,
      });
      hops.push({
        deviceId: 'external-target',
        hostname: destinationIp,
        ip: destinationIp,
        latencyMs: 18.4,
      });
      return {
        reachable: true,
        hops,
        reason: `External route reached ${destinationIp} via ${nextHopMatch.device.hostname} with NAT active.`,
      };
    }

    const hopLatency = Number((0.8 + hops.length * 1.2).toFixed(1));
    hops.push({
      deviceId: nextHopMatch.device.id,
      hostname: nextHopMatch.device.hostname,
      ip: bestRoute.nextHop,
      latencyMs: hopLatency,
    });

    if (nextHopMatch.device.id !== targetMatch?.device.id && !isRouterLike(nextHopMatch.device)) {
      return {
        reachable: false,
        hops,
        reason: `Next-hop device ${nextHopMatch.device.hostname} is not configured for IP routing.`,
        failureType: 'net_unreachable',
      };
    }

    // Move to next hop
    currentDev = getDeviceById(devices, nextHopMatch.device.id) || nextHopMatch.device;
  }

  return {
    reachable: false,
    hops,
    reason: 'TTL exceeded in transit.',
    failureType: 'timeout',
  };
}
