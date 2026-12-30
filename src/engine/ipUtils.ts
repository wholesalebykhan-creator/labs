export function isValidIPv4(ip: string): boolean {
  if (!ip) return false;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d+$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255 && String(n) === p;
  });
}

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return 0;
  }
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + (parts[3] >>> 0)) >>> 0;
}

export function intToIp(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

export function cidrToMaskInt(cidr: number): number {
  const clamped = Math.max(0, Math.min(32, Math.floor(cidr)));
  if (clamped === 0) return 0;
  return (0xffffffff << (32 - clamped)) >>> 0;
}

export function cidrToMask(cidr: number): string {
  return intToIp(cidrToMaskInt(cidr));
}

export function maskToCidr(mask: string): number {
  if (!isValidIPv4(mask)) return 24;
  const intVal = ipToInt(mask);
  let bits = 0;
  for (let i = 31; i >= 0; i--) {
    if ((intVal & (1 << i)) !== 0) bits++;
    else break;
  }
  return bits;
}

export function parseCidr(cidrStr: string): { ip: string; cidr: number; network: string; broadcast: string; mask: string } | null {
  if (!cidrStr) return null;
  const parts = cidrStr.trim().split('/');
  if (parts.length !== 2) return null;
  const [ip, prefixStr] = parts;
  if (!isValidIPv4(ip) || !/^\d+$/.test(prefixStr)) return null;
  const cidr = Number(prefixStr);
  if (cidr < 0 || cidr > 32) return null;
  const maskInt = cidrToMaskInt(cidr);
  const netInt = (ipToInt(ip) & maskInt) >>> 0;
  const bcastInt = (netInt | (~maskInt >>> 0)) >>> 0;
  return {
    ip,
    cidr,
    network: intToIp(netInt),
    broadcast: intToIp(bcastInt),
    mask: intToIp(maskInt),
  };
}

export function getNetworkAddress(ip: string, cidr: number): string {
  if (!isValidIPv4(ip)) return '0.0.0.0';
  const maskInt = cidrToMaskInt(cidr);
  return intToIp((ipToInt(ip) & maskInt) >>> 0);
}

export function getBroadcastAddress(ip: string, cidr: number): string {
  if (!isValidIPv4(ip)) return '255.255.255.255';
  const maskInt = cidrToMaskInt(cidr);
  const netInt = (ipToInt(ip) & maskInt) >>> 0;
  return intToIp((netInt | (~maskInt >>> 0)) >>> 0);
}

export function isIpInSubnet(ip: string, subnetCidr: string): boolean {
  if (!isValidIPv4(ip)) return false;
  const parsed = parseCidr(subnetCidr);
  if (!parsed) return false;
  const maskInt = cidrToMaskInt(parsed.cidr);
  return ((ipToInt(ip) & maskInt) >>> 0) === ((ipToInt(parsed.ip) & maskInt) >>> 0);
}

export function isSameSubnet(ipA: string, cidrA: number, ipB: string, cidrB?: number): boolean {
  if (!isValidIPv4(ipA) || !isValidIPv4(ipB)) return false;
  const maskA = cidrToMaskInt(cidrA);
  const inA = ((ipToInt(ipA) & maskA) >>> 0) === ((ipToInt(ipB) & maskA) >>> 0);
  if (cidrB === undefined) return inA;
  const maskB = cidrToMaskInt(cidrB);
  const inB = ((ipToInt(ipA) & maskB) >>> 0) === ((ipToInt(ipB) & maskB) >>> 0);
  return inA && inB;
}

export function formatIpCidr(ip?: string, cidr?: number): string {
  if (!ip) return 'Unassigned';
  return `${ip}/${cidr ?? 24}`;
}

export function getUsableHostRange(cidrStr: string): { first: string; last: string; count: number } | null {
  const parsed = parseCidr(cidrStr);
  if (!parsed) return null;
  if (parsed.cidr >= 31) {
    return { first: parsed.network, last: parsed.broadcast, count: parsed.cidr === 32 ? 1 : 2 };
  }
  const netInt = ipToInt(parsed.network);
  const bcastInt = ipToInt(parsed.broadcast);
  return {
    first: intToIp((netInt + 1) >>> 0),
    last: intToIp((bcastInt - 1) >>> 0),
    count: Math.max(0, bcastInt - netInt - 1),
  };
}

export function generateMac(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const b1 = 0x02; // locally administered unicast
  const b2 = (hash >>> 24) & 0xff;
  const b3 = (hash >>> 16) & 0xff;
  const b4 = (hash >>> 8) & 0xff;
  const b5 = hash & 0xff;
  const b6 = ((hash * 17) >>> 4) & 0xff;
  return [b1, b2, b3, b4, b5, b6].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}
