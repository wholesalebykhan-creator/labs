import type { Cable, Device, NetworkInterface } from '../types/network';
import { evaluateCableStatus, getConnectedEndpoint, getDeviceById, getInterfaceById } from './topologyEngine';

export interface MacTableEntry {
  vlanId: number;
  mac: string;
  type: 'DYNAMIC' | 'STATIC';
  port: string;
  deviceHostname: string;
}

export interface L2ReachabilityResult {
  reachable: boolean;
  vlanId: number;
  pathDeviceIds: string[];
  reason: string;
}

export function isL2TransitDevice(device: Device): boolean {
  return (
    device.category === 'Switch' ||
    device.category === 'Wireless AP' ||
    device.category === 'ISP ONT' ||
    device.category === 'Controller'
  );
}

export function interfaceCarriesVlan(iface: NetworkInterface, vlanId: number): boolean {
  if (!iface.enabled) return false;
  if (iface.portMode === 'routed') return true;
  if (iface.portMode === 'trunk') {
    if (!iface.allowedVlans || iface.allowedVlans.length === 0) return true;
    return iface.allowedVlans.includes(vlanId) || iface.vlanId === vlanId;
  }
  return iface.vlanId === vlanId;
}

/**
 * Finds a pure Layer 2 switching path on a specific VLAN between two devices.
 */
export function findL2Path(
  sourceDeviceId: string,
  targetDeviceId: string,
  vlanId: number,
  devices: Device[],
  cables: Cable[]
): L2ReachabilityResult {
  if (sourceDeviceId === targetDeviceId) {
    return { reachable: true, vlanId, pathDeviceIds: [sourceDeviceId], reason: 'Local interface' };
  }

  const visited = new Set<string>();
  const queue: Array<{ deviceId: string; path: string[] }> = [
    { deviceId: sourceDeviceId, path: [sourceDeviceId] },
  ];
  visited.add(sourceDeviceId);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentDev = getDeviceById(devices, current.deviceId);
    if (!currentDev || currentDev.powerState !== 'on') continue;

    // Only transit through L2 devices (never bridge silently across a powered end host)
    if (current.deviceId !== sourceDeviceId && !isL2TransitDevice(currentDev)) {
      continue;
    }

    const connectedCables = cables.filter(
      (c) =>
        c.type !== 'power' &&
        (c.sourceDeviceId === current.deviceId || c.targetDeviceId === current.deviceId)
    );

    for (const cable of connectedCables) {
      const link = evaluateCableStatus(cable, devices);
      if (!link.up) continue;

      const endpoint = getConnectedEndpoint(cable, current.deviceId);
      const localIf = getInterfaceById(currentDev, endpoint.localInterfaceId);
      const remoteDev = getDeviceById(devices, endpoint.deviceId);
      const remoteIf = getInterfaceById(remoteDev, endpoint.interfaceId);

      if (!localIf || !remoteDev || !remoteIf || remoteDev.powerState !== 'on') continue;
      if (!interfaceCarriesVlan(localIf, vlanId) || !interfaceCarriesVlan(remoteIf, vlanId)) continue;

      if (endpoint.deviceId === targetDeviceId) {
        return {
          reachable: true,
          vlanId,
          pathDeviceIds: [...current.path, endpoint.deviceId],
          reason: `L2 switching path active on VLAN ${vlanId}`,
        };
      }

      if (!visited.has(endpoint.deviceId) && isL2TransitDevice(remoteDev)) {
        visited.add(endpoint.deviceId);
        queue.push({
          deviceId: endpoint.deviceId,
          path: [...current.path, endpoint.deviceId],
        });
      }
    }
  }

  return {
    reachable: false,
    vlanId,
    pathDeviceIds: [],
    reason: `No active Layer 2 path on VLAN ${vlanId}`,
  };
}

/**
 * Returns all devices reachable in the same L2 broadcast domain from a given device interface.
 */
export function getBroadcastDomain(
  deviceId: string,
  vlanId: number,
  devices: Device[],
  cables: Cable[]
): Array<{ device: Device; ingressInterface: NetworkInterface }> {
  const results: Array<{ device: Device; ingressInterface: NetworkInterface }> = [];
  const visited = new Set<string>([deviceId]);
  const queue: string[] = [deviceId];

  while (queue.length > 0) {
    const curId = queue.shift()!;
    const curDev = getDeviceById(devices, curId);
    if (!curDev || curDev.powerState !== 'on') continue;
    if (curId !== deviceId && !isL2TransitDevice(curDev)) continue;

    const adjCables = cables.filter(
      (c) => c.type !== 'power' && (c.sourceDeviceId === curId || c.targetDeviceId === curId)
    );

    for (const cable of adjCables) {
      const link = evaluateCableStatus(cable, devices);
      if (!link.up) continue;

      const ep = getConnectedEndpoint(cable, curId);
      const localIf = getInterfaceById(curDev, ep.localInterfaceId);
      const remoteDev = getDeviceById(devices, ep.deviceId);
      const remoteIf = getInterfaceById(remoteDev, ep.interfaceId);

      if (!localIf || !remoteDev || !remoteIf || remoteDev.powerState !== 'on') continue;
      if (!interfaceCarriesVlan(localIf, vlanId) || !interfaceCarriesVlan(remoteIf, vlanId)) continue;

      if (!visited.has(ep.deviceId)) {
        visited.add(ep.deviceId);
        results.push({ device: remoteDev, ingressInterface: remoteIf });
        if (isL2TransitDevice(remoteDev)) {
          queue.push(ep.deviceId);
        }
      }
    }
  }

  return results;
}

/**
 * Dynamically builds a switch's learned MAC address table from live connected L2 topology.
 */
export function buildMacAddressTable(
  switchDevice: Device,
  devices: Device[],
  cables: Cable[]
): MacTableEntry[] {
  if (switchDevice.powerState !== 'on') return [];
  const entries: MacTableEntry[] = [];
  const seen = new Set<string>();

  const adjCables = cables.filter(
    (c) =>
      c.type !== 'power' &&
      (c.sourceDeviceId === switchDevice.id || c.targetDeviceId === switchDevice.id)
  );

  for (const cable of adjCables) {
    const link = evaluateCableStatus(cable, devices);
    if (!link.up) continue;
    const ep = getConnectedEndpoint(cable, switchDevice.id);
    const localIf = getInterfaceById(switchDevice, ep.localInterfaceId);
    const neighbor = getDeviceById(devices, ep.deviceId);
    const neighborIf = getInterfaceById(neighbor, ep.interfaceId);
    if (!localIf || !neighbor || !neighborIf || neighbor.powerState !== 'on') continue;

    const addEntry = (vlanId: number, mac: string, hostname: string) => {
      const key = `${vlanId}-${mac}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({
        vlanId,
        mac,
        type: 'DYNAMIC',
        port: localIf.name,
        deviceHostname: hostname,
      });
    };

    const neighborVlan = localIf.portMode === 'trunk' ? neighborIf.vlanId : localIf.vlanId;
    addEntry(neighborVlan, neighborIf.mac, neighbor.hostname);

    // If neighbor is another switch or AP, learn MACs behind it via BFS
    if (isL2TransitDevice(neighbor)) {
      const visited = new Set<string>([switchDevice.id, neighbor.id]);
      const queue = [neighbor.id];
      while (queue.length > 0) {
        const curId = queue.shift()!;
        const curDev = getDeviceById(devices, curId);
        if (!curDev || curDev.powerState !== 'on') continue;
        const subCables = cables.filter(
          (c) => c.type !== 'power' && (c.sourceDeviceId === curId || c.targetDeviceId === curId)
        );
        for (const sc of subCables) {
          const sLink = evaluateCableStatus(sc, devices);
          if (!sLink.up) continue;
          const sep = getConnectedEndpoint(sc, curId);
          if (visited.has(sep.deviceId)) continue;
          const remDev = getDeviceById(devices, sep.deviceId);
          const remIf = getInterfaceById(remDev, sep.interfaceId);
          const locSubIf = getInterfaceById(curDev, sep.localInterfaceId);
          if (!remDev || !remIf || !locSubIf || remDev.powerState !== 'on') continue;
          const v = remIf.vlanId || locSubIf.vlanId;
          if (interfaceCarriesVlan(localIf, v)) {
            addEntry(v, remIf.mac, remDev.hostname);
          }
          visited.add(sep.deviceId);
          if (isL2TransitDevice(remDev)) queue.push(sep.deviceId);
        }
      }
    }
  }

  return entries.sort((a, b) => a.vlanId - b.vlanId || a.port.localeCompare(b.port));
}
