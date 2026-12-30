import type { CapturedPacket, PacketProtocol } from '../types/network';

let packetSeq = 1;

export function resetPacketSeq() {
  packetSeq = 1;
}

function toHexByte(n: number): string {
  return (n & 0xff).toString(16).padStart(2, '0');
}

function buildHexDump(text: string): string[] {
  const bytes: number[] = [];
  for (let i = 0; i < Math.min(text.length, 64); i++) {
    bytes.push(text.charCodeAt(i));
  }
  while (bytes.length < 32) {
    bytes.push((bytes.length * 13 + 7) & 0x7f);
  }
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const chunk = bytes.slice(offset, offset + 16);
    const hex = chunk.map(toHexByte).join(' ').padEnd(47, ' ');
    const ascii = chunk
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${offset.toString(16).padStart(4, '0')}  ${hex}  ${ascii}`);
  }
  return lines;
}

export function createCapturedPacket(input: {
  sourceIp: string;
  destinationIp: string;
  sourceMac?: string;
  destinationMac?: string;
  sourcePort?: number;
  destinationPort?: number;
  protocol: PacketProtocol;
  length?: number;
  info: string;
  deviceId?: string;
  interfaceName?: string;
  action?: 'allow' | 'deny' | 'reject' | 'info';
  appSummary?: string;
}): CapturedPacket {
  const no = packetSeq++;
  const now = new Date();
  const timestamp = `${now.toTimeString().slice(0, 8)}.${String(now.getMilliseconds()).padStart(3, '0')}`;
  const srcMac = input.sourceMac || '02:4A:91:C3:10:01';
  const dstMac = input.destinationMac || '02:F8:10:00:00:01';
  const length =
    input.length ??
    (input.protocol === 'ICMP'
      ? 74
      : input.protocol === 'ARP'
      ? 42
      : input.protocol === 'DNS'
      ? 86
      : input.protocol === 'DHCP'
      ? 342
      : input.protocol === 'HTTPS'
      ? 148
      : 98);

  const l4Header: string[] = [];
  if (input.protocol === 'ICMP') {
    l4Header.push('Internet Control Message Protocol');
    l4Header.push(`Type: ${input.info.toLowerCase().includes('reply') ? '0 (Echo reply)' : input.info.toLowerCase().includes('unreachable') ? '3 (Destination unreachable)' : '8 (Echo request)'}`);
    l4Header.push(`Code: 0 · Checksum: 0x${((no * 4391) & 0xffff).toString(16).padStart(4, '0')}`);
  } else if (input.protocol === 'ARP') {
    l4Header.push('Address Resolution Protocol');
    l4Header.push(`Opcode: ${input.info.toLowerCase().includes('is at') ? 'reply (2)' : 'request (1)'}`);
    l4Header.push(`Sender IP: ${input.sourceIp} · Target IP: ${input.destinationIp}`);
  } else if (['UDP', 'DNS', 'DHCP', 'SNMP', 'NTP', 'SIP', 'RTP'].includes(input.protocol)) {
    l4Header.push('User Datagram Protocol');
    l4Header.push(`Source Port: ${input.sourcePort ?? 51200 + (no % 900)}`);
    l4Header.push(`Destination Port: ${input.destinationPort ?? (input.protocol === 'DNS' ? 53 : input.protocol === 'DHCP' ? 67 : input.protocol === 'SNMP' ? 161 : input.protocol === 'NTP' ? 123 : 5060)}`);
    l4Header.push(`Length: ${Math.max(8, length - 34)} bytes`);
  } else {
    l4Header.push('Transmission Control Protocol');
    l4Header.push(`Source Port: ${input.sourcePort ?? 49152 + (no % 1200)}`);
    l4Header.push(`Destination Port: ${input.destinationPort ?? (input.protocol === 'HTTPS' ? 443 : input.protocol === 'HTTP' ? 80 : 443)}`);
    l4Header.push(`Flags: ${input.action === 'reject' ? '[RST, ACK]' : input.action === 'deny' ? '[SYN] (DROPPED)' : '[PSH, ACK]'}`);
    l4Header.push(`Window: 65535 · Seq: ${no * 64}`);
  }

  const appSummary =
    input.appSummary ||
    `${input.protocol} ${input.sourceIp}${input.sourcePort ? `:${input.sourcePort}` : ''} → ${input.destinationIp}${input.destinationPort ? `:${input.destinationPort}` : ''} · ${input.info}`;

  return {
    id: `pkt-${Date.now()}-${no}`,
    no,
    timestamp,
    sourceIp: input.sourceIp,
    destinationIp: input.destinationIp,
    sourceMac: srcMac,
    destinationMac: dstMac,
    sourcePort: input.sourcePort,
    destinationPort: input.destinationPort,
    protocol: input.protocol,
    length,
    info: input.info,
    deviceId: input.deviceId,
    interfaceName: input.interfaceName,
    action: input.action || 'info',
    ethHeader: [
      `Ethernet II, Src: ${srcMac}, Dst: ${dstMac}`,
      `Type: ${input.protocol === 'ARP' ? 'ARP (0x0806)' : 'IPv4 (0x0800)'}`,
    ],
    ipHeader:
      input.protocol === 'ARP'
        ? ['Not applicable (Layer 2 ARP frame)']
        : [
            `Internet Protocol Version 4, Src: ${input.sourceIp}, Dst: ${input.destinationIp}`,
            `Header Length: 20 bytes · Total Length: ${Math.max(20, length - 14)} bytes`,
            `TTL: 64 · Protocol: ${input.protocol === 'ICMP' ? 'ICMP (1)' : ['UDP', 'DNS', 'DHCP', 'SNMP', 'NTP', 'SIP', 'RTP'].includes(input.protocol) ? 'UDP (17)' : 'TCP (6)'}`,
          ],
    l4Header,
    appSummary,
    hexDump: buildHexDump(`${input.protocol}:${input.sourceIp}>${input.destinationIp}:${input.info}`),
  };
}

export function getProtocolColor(protocol: PacketProtocol): string {
  switch (protocol) {
    case 'ICMP':
      return '#A78BFA';
    case 'DNS':
      return '#38BDF8';
    case 'ARP':
      return '#FBBF24';
    case 'DHCP':
      return '#FB923C';
    case 'HTTPS':
    case 'HTTP':
      return '#34D399';
    case 'TCP':
      return '#60A5FA';
    case 'UDP':
      return '#818CF8';
    case 'SIP':
    case 'RTP':
      return '#2DD4BF';
    case 'SNMP':
    case 'NTP':
      return '#94A3B8';
    default:
      return '#CBD5E1';
  }
}

/**
 * Evaluates Wireshark-style display filter expressions against captured packets.
 */
export function matchesDisplayFilter(packet: CapturedPacket, rawFilter: string): boolean {
  const f = rawFilter.trim().toLowerCase();
  if (!f) return true;

  // Support simple AND clauses
  const parts = f.split(/\s+and\s+|\s*&&\s*/);
  return parts.every((expr) => {
    const e = expr.trim();
    if (!e) return true;

    const eqMatch = e.match(/^(ip\.addr|ip\.src|ip\.dst|port|proto|protocol)\s*==\s*(.+)$/);
    if (eqMatch) {
      const key = eqMatch[1];
      const val = eqMatch[2].trim();
      if (key === 'ip.addr') {
        return packet.sourceIp.toLowerCase() === val || packet.destinationIp.toLowerCase() === val;
      }
      if (key === 'ip.src') return packet.sourceIp.toLowerCase() === val;
      if (key === 'ip.dst') return packet.destinationIp.toLowerCase() === val;
      if (key === 'port') {
        return String(packet.sourcePort || '') === val || String(packet.destinationPort || '') === val;
      }
      if (key === 'proto' || key === 'protocol') {
        return packet.protocol.toLowerCase() === val;
      }
    }

    // Protocol keyword match
    if (['tcp', 'udp', 'dns', 'icmp', 'arp', 'dhcp', 'http', 'https', 'sip', 'rtp', 'snmp', 'ntp'].includes(e)) {
      return packet.protocol.toLowerCase() === e;
    }

    if (e === 'deny' || e === 'blocked' || e === 'drop') {
      return packet.action === 'deny' || packet.action === 'reject';
    }

    // Fallback free-text search across packet fields
    return (
      packet.protocol.toLowerCase().includes(e) ||
      packet.sourceIp.toLowerCase().includes(e) ||
      packet.destinationIp.toLowerCase().includes(e) ||
      packet.info.toLowerCase().includes(e) ||
      String(packet.sourcePort || '').includes(e) ||
      String(packet.destinationPort || '').includes(e)
    );
  });
}
