import type { Fault, PacketEvent } from '../types/network';

let eventSeq = 1;

export function createPacketEvent(
  input: Omit<PacketEvent, 'id' | 'timestamp'>
): PacketEvent {
  return {
    ...input,
    id: `evt-${Date.now()}-${eventSeq++}`,
    timestamp: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  };
}

export function createFault(
  input: Omit<Fault, 'id' | 'timestamp' | 'resolved'>
): Fault {
  return {
    ...input,
    id: `flt-${Date.now()}-${eventSeq++}`,
    resolved: false,
    timestamp: new Date().toISOString(),
  };
}

export function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
