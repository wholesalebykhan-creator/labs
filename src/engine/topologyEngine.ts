import type { Cable, CableType, Device, DeviceStatus, NetworkInterface } from '../types/network';

export interface CableLinkStatus {
  up: boolean;
  reason: string;
  sourceUp: boolean;
  targetUp: boolean;
  vlanCompatible: boolean;
}

export function getDeviceById(devices: Device[], id: string): Device | undefined {
  return devices.find((d) => d.id === id);
}

export function getInterfaceById(device: Device | undefined, interfaceId: string): NetworkInterface | undefined {
  return device?.interfaces.find((i) => i.id === interfaceId);
}

export function getCableForInterface(cables: Cable[], deviceId: string, interfaceId: string): Cable | undefined {
  return cables.find(
    (c) =>
      (c.sourceDeviceId === deviceId && c.sourceInterfaceId === interfaceId) ||
      (c.targetDeviceId === deviceId && c.targetInterfaceId === interfaceId)
  );
}

export function getConnectedEndpoint(
  cable: Cable,
  fromDeviceId: string
): { deviceId: string; interfaceId: string; localInterfaceId: string } {
  if (cable.sourceDeviceId === fromDeviceId) {
    return {
      deviceId: cable.targetDeviceId,
      interfaceId: cable.targetInterfaceId,
      localInterfaceId: cable.sourceInterfaceId,
    };
  }
  return {
    deviceId: cable.sourceDeviceId,
    interfaceId: cable.sourceInterfaceId,
    localInterfaceId: cable.targetInterfaceId,
  };
}

export function isVlanCompatible(ifaceA: NetworkInterface, ifaceB: NetworkInterface, cableType: CableType): boolean {
  if (cableType === 'power') return true;
  if (cableType === 'vpn') return true;
  if (ifaceA.portMode === 'routed' || ifaceB.portMode === 'routed') return true;
  if (ifaceA.portMode === 'trunk' && ifaceB.portMode === 'trunk') {
    const allowedA = ifaceA.allowedVlans && ifaceA.allowedVlans.length > 0 ? ifaceA.allowedVlans : [ifaceA.vlanId];
    const allowedB = ifaceB.allowedVlans && ifaceB.allowedVlans.length > 0 ? ifaceB.allowedVlans : [ifaceB.vlanId];
    return allowedA.some((v) => allowedB.includes(v));
  }
  if (ifaceA.portMode === 'trunk' && ifaceB.portMode === 'access') {
    const allowedA = ifaceA.allowedVlans && ifaceA.allowedVlans.length > 0 ? ifaceA.allowedVlans : [ifaceA.vlanId];
    return allowedA.includes(ifaceB.vlanId) || ifaceA.vlanId === ifaceB.vlanId;
  }
  if (ifaceB.portMode === 'trunk' && ifaceA.portMode === 'access') {
    const allowedB = ifaceB.allowedVlans && ifaceB.allowedVlans.length > 0 ? ifaceB.allowedVlans : [ifaceB.vlanId];
    return allowedB.includes(ifaceA.vlanId) || ifaceB.vlanId === ifaceA.vlanId;
  }
  // Both access
  return ifaceA.vlanId === ifaceB.vlanId;
}

export function evaluateCableStatus(cable: Cable, devices: Device[]): CableLinkStatus {
  const srcDev = getDeviceById(devices, cable.sourceDeviceId);
  const dstDev = getDeviceById(devices, cable.targetDeviceId);
  if (!srcDev || !dstDev) {
    return { up: false, reason: 'Endpoint device missing', sourceUp: false, targetUp: false, vlanCompatible: false };
  }
  const srcIf = getInterfaceById(srcDev, cable.sourceInterfaceId);
  const dstIf = getInterfaceById(dstDev, cable.targetInterfaceId);
  if (!srcIf || !dstIf) {
    return { up: false, reason: 'Endpoint interface missing', sourceUp: false, targetUp: false, vlanCompatible: false };
  }
  const srcPower = srcDev.powerState === 'on';
  const dstPower = dstDev.powerState === 'on';
  const sourceUp = srcPower && srcIf.enabled;
  const targetUp = dstPower && dstIf.enabled;

  if (!srcPower && !dstPower) {
    return { up: false, reason: 'Both devices powered off', sourceUp: false, targetUp: false, vlanCompatible: true };
  }
  if (!srcPower) {
    return { up: false, reason: `${srcDev.hostname} is powered off`, sourceUp: false, targetUp, vlanCompatible: true };
  }
  if (!dstPower) {
    return { up: false, reason: `${dstDev.hostname} is powered off`, sourceUp, targetUp: false, vlanCompatible: true };
  }
  if (!srcIf.enabled) {
    return { up: false, reason: `${srcDev.hostname}:${srcIf.name} is administratively down`, sourceUp: false, targetUp, vlanCompatible: true };
  }
  if (!dstIf.enabled) {
    return { up: false, reason: `${dstDev.hostname}:${dstIf.name} is administratively down`, sourceUp, targetUp: false, vlanCompatible: true };
  }

  const vlanOk = isVlanCompatible(srcIf, dstIf, cable.type);
  if (!vlanOk) {
    return {
      up: true,
      reason: `Physical link up, VLAN mismatch (${srcIf.vlanId} vs ${dstIf.vlanId})`,
      sourceUp: true,
      targetUp: true,
      vlanCompatible: false,
    };
  }

  return {
    up: true,
    reason: 'Link operational',
    sourceUp: true,
    targetUp: true,
    vlanCompatible: true,
  };
}

export function validateNewCable(
  cables: Cable[],
  devices: Device[],
  sourceDeviceId: string,
  sourceInterfaceId: string,
  targetDeviceId: string,
  targetInterfaceId: string,
  type: CableType
): { valid: boolean; error?: string } {
  if (sourceDeviceId === targetDeviceId) {
    return { valid: false, error: 'Cannot connect a device to itself.' };
  }
  const srcDev = getDeviceById(devices, sourceDeviceId);
  const dstDev = getDeviceById(devices, targetDeviceId);
  if (!srcDev || !dstDev) {
    return { valid: false, error: 'One or both selected devices do not exist.' };
  }
  const srcIf = getInterfaceById(srcDev, sourceInterfaceId);
  const dstIf = getInterfaceById(dstDev, targetInterfaceId);
  if (!srcIf || !dstIf) {
    return { valid: false, error: 'Invalid source or destination interface.' };
  }

  const duplicateExact = cables.some(
    (c) =>
      (c.sourceDeviceId === sourceDeviceId &&
        c.sourceInterfaceId === sourceInterfaceId &&
        c.targetDeviceId === targetDeviceId &&
        c.targetInterfaceId === targetInterfaceId) ||
      (c.sourceDeviceId === targetDeviceId &&
        c.sourceInterfaceId === targetInterfaceId &&
        c.targetDeviceId === sourceDeviceId &&
        c.targetInterfaceId === sourceInterfaceId)
  );
  if (duplicateExact) {
    return { valid: false, error: 'This exact connection already exists.' };
  }

  const srcOccupied = getCableForInterface(cables, sourceDeviceId, sourceInterfaceId);
  if (srcOccupied && type !== 'vpn') {
    return { valid: false, error: `${srcDev.hostname} interface ${srcIf.name} is already connected.` };
  }
  const dstOccupied = getCableForInterface(cables, targetDeviceId, targetInterfaceId);
  if (dstOccupied && type !== 'vpn') {
    return { valid: false, error: `${dstDev.hostname} interface ${dstIf.name} is already connected.` };
  }

  if (type === 'power' && srcIf.type !== 'power' && dstIf.type !== 'power') {
    return { valid: false, error: 'Power cables require at least one power/PDU port (e.g. UPS).' };
  }

  if (type !== 'power' && (srcIf.type === 'power' || dstIf.type === 'power')) {
    return { valid: false, error: 'Cannot connect a data cable to a power interface.' };
  }

  return { valid: true };
}

export function deriveDeviceStatus(device: Device, devices: Device[], cables: Cable[]): DeviceStatus {
  if (device.powerState === 'off') return 'offline';
  if (device.powerState === 'rebooting') return 'warning';

  const deviceCables = cables.filter(
    (c) => c.sourceDeviceId === device.id || c.targetDeviceId === device.id
  );
  const dataInterfaces = device.interfaces.filter((i) => i.type !== 'power');
  const hasAnyIp = dataInterfaces.some((i) => Boolean(i.ip));
  const isSwitchLike = device.category === 'Switch' || device.category === 'Wireless AP';

  if (deviceCables.length === 0) {
    return hasAnyIp || isSwitchLike ? 'warning' : 'unconfigured';
  }

  const statuses = deviceCables.map((c) => evaluateCableStatus(c, devices));
  const dataStatuses = deviceCables
    .filter((c) => c.type !== 'power')
    .map((c) => evaluateCableStatus(c, devices));

  const anyLinkUp = statuses.some((s) => s.up);
  const hasVlanMismatch = dataStatuses.some((s) => s.up && !s.vlanCompatible);
  const allDataDown = dataStatuses.length > 0 && dataStatuses.every((s) => !s.up);

  if (!anyLinkUp || allDataDown) return 'warning';
  if (hasVlanMismatch) return 'warning';

  const hasDisabledEnabledCheck = dataInterfaces.some((i) => i.enabled);
  if (!hasDisabledEnabledCheck) return 'warning';

  if (!hasAnyIp && !isSwitchLike && device.category !== 'UPS' && device.category !== 'ISP ONT') {
    return 'unconfigured';
  }

  return 'online';
}

export function getPrimaryIp(device: Device): string {
  const mgmt = device.interfaces.find((i) => i.type === 'management' && i.ip);
  if (mgmt?.ip) return mgmt.ip;
  const routed = device.interfaces.find((i) => i.ip && i.type !== 'power');
  if (routed?.ip) return routed.ip;
  return 'Unassigned';
}

export function getTopologyBounds(devices: Device[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  if (devices.length === 0) {
    return { minX: 0, minY: 0, maxX: 800, maxY: 500, width: 800, height: 500 };
  }
  const nodeW = 176;
  const nodeH = 92;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of devices) {
    if (d.position.x < minX) minX = d.position.x;
    if (d.position.y < minY) minY = d.position.y;
    if (d.position.x + nodeW > maxX) maxX = d.position.x + nodeW;
    if (d.position.y + nodeH > maxY) maxY = d.position.y + nodeH;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(200, maxX - minX),
    height: Math.max(200, maxY - minY),
  };
}

export function getCableColor(type: CableType): string {
  switch (type) {
    case 'lan':
      return '#2585F5';
    case 'wan':
      return '#F59E0B';
    case 'power':
      return '#F97316';
    case 'fiber':
      return '#A855F7';
    case 'vpn':
      return '#22C55E';
  }
}

export function getCableLabel(type: CableType): string {
  switch (type) {
    case 'lan':
      return 'Ethernet LAN';
    case 'wan':
      return 'WAN Uplink';
    case 'power':
      return 'Power Feed';
    case 'fiber':
      return 'Fibre Optic';
    case 'vpn':
      return 'VPN Tunnel';
  }
}
