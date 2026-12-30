import type { Device, Route } from '../types/network';
import { getNetworkAddress, isIpInSubnet, isValidIPv4, parseCidr } from './ipUtils';

export interface EffectiveRoute extends Route {
  sourceType: 'connected' | 'static' | 'default';
  prefixLength: number;
}

/**
 * Generates a device's complete effective routing table combining connected interfaces,
 * static routes, and default gateway.
 */
export function getEffectiveRoutes(device: Device): EffectiveRoute[] {
  const result: EffectiveRoute[] = [];

  // Connected routes from enabled IP-configured interfaces
  for (const iface of device.interfaces) {
    if (!iface.enabled || !iface.ip || iface.type === 'power') continue;
    const cidr = iface.cidr ?? 24;
    const network = getNetworkAddress(iface.ip, cidr);
    result.push({
      id: `conn-${iface.id}`,
      destination: `${network}/${cidr}`,
      nextHop: '0.0.0.0',
      interfaceName: iface.name,
      administrativeDistance: 0,
      metric: 0,
      status: 'active',
      type: 'connected',
      sourceType: 'connected',
      prefixLength: cidr,
      comment: `Connected (${iface.name})`,
    });
  }

  // Configured static routes
  for (const route of device.routes) {
    const parsed = parseCidr(route.destination);
    if (!parsed) continue;
    const isDefault = route.destination === '0.0.0.0/0';
    result.push({
      ...route,
      sourceType: isDefault ? 'default' : 'static',
      prefixLength: parsed.cidr,
      status: route.status || 'active',
    });
  }

  // Default gateway if not already represented by a 0.0.0.0/0 route
  const hasDefault = result.some((r) => r.destination === '0.0.0.0/0' && r.status === 'active');
  if (!hasDefault && device.defaultGateway && isValidIPv4(device.defaultGateway)) {
    const matchIf = device.interfaces.find(
      (i) => i.enabled && i.ip && isIpInSubnet(device.defaultGateway!, `${i.ip}/${i.cidr ?? 24}`)
    );
    result.push({
      id: `dgw-${device.id}`,
      destination: '0.0.0.0/0',
      nextHop: device.defaultGateway,
      interfaceName: matchIf?.name || 'auto',
      administrativeDistance: 1,
      metric: 0,
      status: matchIf ? 'active' : 'inactive',
      type: 'default',
      sourceType: 'default',
      prefixLength: 0,
      comment: 'Default Gateway',
    });
  }

  return result.sort((a, b) => b.prefixLength - a.prefixLength || a.administrativeDistance - b.administrativeDistance);
}

/**
 * Longest-prefix-match lookup against the device's effective routing table.
 */
export function lookupBestRoute(device: Device, destinationIp: string): EffectiveRoute | null {
  if (!isValidIPv4(destinationIp)) return null;
  const routes = getEffectiveRoutes(device).filter((r) => r.status === 'active');

  let best: EffectiveRoute | null = null;
  for (const route of routes) {
    if (route.destination === '0.0.0.0/0' || isIpInSubnet(destinationIp, route.destination)) {
      if (
        !best ||
        route.prefixLength > best.prefixLength ||
        (route.prefixLength === best.prefixLength &&
          route.administrativeDistance < best.administrativeDistance)
      ) {
        best = route;
      }
    }
  }
  return best;
}

export function isRouterLike(device: Device): boolean {
  return (
    device.category === 'Firewall' ||
    device.category === 'Router' ||
    device.category === 'Load Balancer' ||
    device.category === 'ISP ONT' ||
    (device.category === 'Switch' &&
      device.interfaces.filter((i) => i.enabled && i.ip && i.type !== 'management').length >= 2)
  );
}
