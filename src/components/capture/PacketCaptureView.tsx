import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Filter,
  Pause,
  Play,
  Radio,
  Search,
  Trash2,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  getProtocolColor,
  matchesDisplayFilter,
} from '../../engine/packetCaptureEngine';
import { simulateDnsLookup, simulatePing } from '../../engine/networkEngine';

const QUICK_FILTERS = ['icmp', 'dns', 'arp', 'dhcp', 'https', 'tcp', 'udp', 'deny'];

export function PacketCaptureView() {
  const {
    project,
    packets,
    captureRunning,
    captureDeviceId,
    captureInterfaceId,
    setCaptureConfig,
    clearPackets,
    recordPacket,
    incrementPolicyHit,
    logEvent,
  } = useNetworkStore();

  const { devices, cables } = project;

  const [filterInput, setFilterInput] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [selectedPacketId, setSelectedPacketId] = useState<string | null>(
    packets[0]?.id || null
  );
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    frame: true,
    eth: true,
    ip: true,
    l4: true,
    app: true,
  });

  const tableBottomRef = useRef<HTMLDivElement>(null);

  const selectedDevice = useMemo(
    () =>
      captureDeviceId === 'all'
        ? undefined
        : devices.find((d) => d.id === captureDeviceId),
    [captureDeviceId, devices]
  );

  const availableInterfaces = useMemo(
    () =>
      selectedDevice
        ? selectedDevice.interfaces.filter((i) => i.type !== 'power')
        : [],
    [selectedDevice]
  );

  const filteredPackets = useMemo(() => {
    return packets.filter((pkt) => {
      if (captureDeviceId !== 'all' && pkt.deviceId !== captureDeviceId) {
        return false;
      }
      if (
        captureInterfaceId !== 'all' &&
        pkt.interfaceName &&
        pkt.interfaceName !== captureInterfaceId
      ) {
        return false;
      }
      return matchesDisplayFilter(pkt, activeFilter);
    });
  }, [packets, captureDeviceId, captureInterfaceId, activeFilter]);

  useEffect(() => {
    if (autoScroll) {
      tableBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [filteredPackets.length, autoScroll]);

  const selectedPacket = useMemo(
    () =>
      filteredPackets.find((p) => p.id === selectedPacketId) ||
      filteredPackets[filteredPackets.length - 1] ||
      null,
    [filteredPackets, selectedPacketId]
  );

  const toggleSection = (key: string) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const runLiveProbe = (kind: 'ping' | 'dns' | 'arp') => {
    const src =
      devices.find((d) => d.category === 'PC' && d.powerState === 'on') ||
      devices.find((d) => d.powerState === 'on') ||
      devices[0];
    if (!src) return;
    const srcIp = src.interfaces.find((i) => i.ip && i.type !== 'power')?.ip || '0.0.0.0';
    const srcIf = src.interfaces.find((i) => i.ip && i.type !== 'power')?.name;

    if (kind === 'arp') {
      const gwIp = src.defaultGateway || '192.168.10.1';
      recordPacket({
        sourceIp: srcIp,
        destinationIp: gwIp,
        protocol: 'ARP',
        info: `Who has ${gwIp}? Tell ${srcIp}`,
        deviceId: src.id,
        interfaceName: srcIf,
        action: 'info',
      });
      const gwDev = devices.find((d) => d.interfaces.some((i) => i.ip === gwIp));
      if (gwDev && gwDev.powerState === 'on') {
        const gwIf = gwDev.interfaces.find((i) => i.ip === gwIp);
        recordPacket({
          sourceIp: gwIp,
          destinationIp: srcIp,
          sourceMac: gwIf?.mac,
          protocol: 'ARP',
          info: `${gwIp} is at ${gwIf?.mac || '02:F8:10:00:00:01'}`,
          deviceId: gwDev.id,
          interfaceName: gwIf?.name,
          action: 'allow',
        });
      }
      return;
    }

    if (kind === 'dns') {
      const dnsRes = simulateDnsLookup(src, 'file.corp.local', devices, cables);
      recordPacket({
        sourceIp: srcIp,
        destinationIp: dnsRes.serverIp,
        destinationPort: 53,
        protocol: 'DNS',
        info: 'Standard query A file.corp.local',
        deviceId: src.id,
        interfaceName: srcIf,
        action: 'info',
      });
      recordPacket({
        sourceIp: dnsRes.serverIp,
        destinationIp: srcIp,
        sourcePort: 53,
        protocol: 'DNS',
        info: dnsRes.success
          ? `Standard query response A ${dnsRes.records[0]?.value || '192.168.40.10'}`
          : `Server failure: ${dnsRes.reason}`,
        deviceId: src.id,
        interfaceName: srcIf,
        action: dnsRes.success ? 'allow' : 'deny',
      });
      return;
    }

    const pingRes = simulatePing(src, '8.8.8.8', devices, cables);
    if (pingRes.matchedFirewallHits) {
      pingRes.matchedFirewallHits.forEach((h) => incrementPolicyHit(h.firewallId, h.policyId));
    }
    recordPacket({
      sourceIp: pingRes.sourceIp,
      destinationIp: '8.8.8.8',
      protocol: 'ICMP',
      info: `Echo (ping) request id=0x${Math.floor(Math.random() * 9000 + 1000).toString(16)}`,
      deviceId: src.id,
      interfaceName: srcIf,
      action: pingRes.blockedByFirewall ? pingRes.blockedByFirewall.action : 'info',
    });
    if (pingRes.success) {
      recordPacket({
        sourceIp: '8.8.8.8',
        destinationIp: pingRes.sourceIp,
        protocol: 'ICMP',
        info: `Echo (ping) reply ttl=${pingRes.ttl} time=${pingRes.latencyMs}ms`,
        deviceId: src.id,
        interfaceName: srcIf,
        action: 'allow',
      });
    } else if (pingRes.blockedByFirewall) {
      logEvent({
        protocol: 'ICMP',
        category: 'Firewall',
        sourceDeviceId: pingRes.blockedByFirewall.firewallId,
        summary: `Blocked ping ${pingRes.sourceIp} → 8.8.8.8 by policy "${pingRes.blockedByFirewall.policyName}".`,
        severity: 'warning',
      });
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-[#0B1120] overflow-hidden">
      {/* Wireshark-inspired Toolbar */}
      <div className="px-4 py-2.5 bg-[#111827] border-b border-[#29374A] flex flex-wrap items-center gap-2.5 shrink-0">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#E5E7EB] pr-2 border-r border-[#29374A]">
          <Radio
            className={`w-4 h-4 ${captureRunning ? 'text-[#22C55E]' : 'text-[#94A3B8]'}`}
          />
          Packet Capture
        </div>

        <select
          value={captureDeviceId}
          onChange={(e) =>
            setCaptureConfig({ captureDeviceId: e.target.value, captureInterfaceId: 'all' })
          }
          className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] text-[#E5E7EB] outline-none focus:border-[#2585F5]"
        >
          <option value="all">All Devices</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.hostname}
            </option>
          ))}
        </select>

        <select
          value={captureInterfaceId}
          onChange={(e) => setCaptureConfig({ captureInterfaceId: e.target.value })}
          disabled={captureDeviceId === 'all'}
          className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] text-[#E5E7EB] outline-none focus:border-[#2585F5] disabled:opacity-50"
        >
          <option value="all">All Interfaces</option>
          {availableInterfaces.map((i) => (
            <option key={i.id} value={i.name}>
              {i.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setCaptureConfig({ captureRunning: !captureRunning })}
          className={`h-8 px-3 rounded text-[12px] font-medium flex items-center gap-1.5 cursor-pointer ${
            captureRunning
              ? 'bg-[#EF4444]/15 hover:bg-[#EF4444] text-[#FCA5A5] hover:text-white border border-[#EF4444]/40'
              : 'bg-[#22C55E]/15 hover:bg-[#22C55E] text-[#86EFAC] hover:text-white border border-[#22C55E]/40'
          }`}
        >
          {captureRunning ? (
            <>
              <Pause className="w-3.5 h-3.5" />
              Stop
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" />
              Start
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            clearPackets();
            setSelectedPacketId(null);
          }}
          className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB] text-[12px] flex items-center gap-1.5 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear
        </button>

        <label className="flex items-center gap-1.5 text-[11.5px] text-[#94A3B8] ml-1 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="accent-[#2585F5]"
          />
          Auto Scroll
        </label>

        <div className="flex items-center gap-1.5 ml-auto">
          <span className="text-[11px] text-[#64748B] mr-1">Live Probe:</span>
          <button
            type="button"
            onClick={() => runLiveProbe('arp')}
            className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] text-[#FBBF24] cursor-pointer"
          >
            ARP
          </button>
          <button
            type="button"
            onClick={() => runLiveProbe('dns')}
            className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] text-[#38BDF8] cursor-pointer"
          >
            DNS
          </button>
          <button
            type="button"
            onClick={() => runLiveProbe('ping')}
            className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] text-[#A78BFA] cursor-pointer"
          >
            ICMP Ping
          </button>
          <span className="pl-2 ml-1 border-l border-[#29374A] text-[11.5px] text-[#94A3B8] tabular-nums whitespace-nowrap">
            {filteredPackets.length} / {packets.length} packets
          </span>
        </div>
      </div>

      {/* Display Filter Bar */}
      <div className="px-4 py-2 bg-[#0B1120] border-b border-[#29374A] flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[260px]">
          <Filter className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={filterInput}
            onChange={(e) => setFilterInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setActiveFilter(filterInput);
            }}
            placeholder="Display filter (e.g. icmp, dns, ip.addr == 192.168.20.10, port == 53, tcp && deny)"
            className="w-full h-8 pl-8 pr-20 rounded bg-[#111827] border border-[#29374A] focus:border-[#2585F5] text-[12px] font-mono text-[#E5E7EB] outline-none"
          />
          <button
            type="button"
            onClick={() => setActiveFilter(filterInput)}
            className="absolute right-1 top-1 h-6 px-2.5 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[11px] font-medium cursor-pointer"
          >
            Apply
          </button>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {QUICK_FILTERS.map((qf) => {
            const selected = activeFilter.trim().toLowerCase() === qf;
            return (
              <button
                key={qf}
                type="button"
                onClick={() => {
                  const next = selected ? '' : qf;
                  setFilterInput(next);
                  setActiveFilter(next);
                }}
                className={`h-6 px-2 rounded text-[11px] font-mono border cursor-pointer ${
                  selected
                    ? 'bg-[#2585F5] border-[#2585F5] text-white'
                    : 'bg-[#1B2638] border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB]'
                }`}
              >
                {qf}
              </button>
            );
          })}
        </div>
      </div>

      {/* Packet Table */}
      <div className="flex-1 min-h-[180px] overflow-auto bg-[#0B1120]">
        <table className="w-full text-left border-collapse font-mono text-[11.5px]">
          <thead className="sticky top-0 bg-[#111827] border-b border-[#29374A] z-10">
            <tr className="text-[10.5px] uppercase tracking-wider text-[#94A3B8] font-sans">
              <th className="px-3 py-2 w-14">No.</th>
              <th className="px-3 py-2 w-28">Time</th>
              <th className="px-3 py-2 w-36">Source</th>
              <th className="px-3 py-2 w-36">Destination</th>
              <th className="px-3 py-2 w-20">Protocol</th>
              <th className="px-3 py-2 w-16 text-right">Length</th>
              <th className="px-3 py-2">Info</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E293B]">
            {filteredPackets.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center font-sans text-[12.5px] text-[#94A3B8]">
                  <Search className="w-6 h-6 mx-auto mb-2 text-[#475569]" />
                  No packets captured matching this filter. Run Ping, DNS, Browser requests, or click Live Probe above.
                </td>
              </tr>
            ) : (
              filteredPackets.map((pkt) => {
                const isSelected = selectedPacket?.id === pkt.id;
                const pColor = getProtocolColor(pkt.protocol);
                const isDenied = pkt.action === 'deny' || pkt.action === 'reject';
                return (
                  <tr
                    key={pkt.id}
                    onClick={() => setSelectedPacketId(pkt.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#2585F5]/25'
                        : isDenied
                        ? 'bg-[#EF4444]/10 hover:bg-[#EF4444]/20'
                        : 'hover:bg-[#1B2638]/70'
                    }`}
                  >
                    <td className="px-3 py-1.5 text-[#94A3B8] tabular-nums">{pkt.no}</td>
                    <td className="px-3 py-1.5 text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {pkt.timestamp}
                    </td>
                    <td className="px-3 py-1.5 text-[#E5E7EB] whitespace-nowrap">
                      {pkt.sourceIp}
                    </td>
                    <td className="px-3 py-1.5 text-[#E5E7EB] whitespace-nowrap">
                      {pkt.destinationIp}
                    </td>
                    <td className="px-3 py-1.5 font-semibold whitespace-nowrap" style={{ color: pColor }}>
                      {pkt.protocol}
                    </td>
                    <td className="px-3 py-1.5 text-right text-[#94A3B8] tabular-nums">
                      {pkt.length}
                    </td>
                    <td
                      className={`px-3 py-1.5 truncate max-w-[460px] ${
                        isDenied ? 'text-[#FCA5A5]' : 'text-[#CBD5E1]'
                      }`}
                    >
                      {isDenied ? `[${pkt.action?.toUpperCase()}] ` : ''}
                      {pkt.info}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <div ref={tableBottomRef} />
      </div>

      {/* Split Packet Decoder + Hex Dump Pane */}
      <div className="h-[250px] shrink-0 border-t border-[#29374A] bg-[#111827] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {!selectedPacket ? (
          <div className="col-span-12 flex items-center justify-center text-[12px] text-[#64748B]">
            Select a captured packet above to inspect its decoded headers and raw hexadecimal payload.
          </div>
        ) : (
          <>
            {/* Protocol Layer Decoder */}
            <div className="lg:col-span-7 border-r border-[#29374A] overflow-y-auto p-3 space-y-1.5 font-mono text-[11.5px]">
              {[
                {
                  key: 'frame',
                  title: `Frame ${selectedPacket.no}: ${selectedPacket.length} bytes captured on ${selectedPacket.interfaceName || 'any'}`,
                  lines: [
                    `Arrival Time: ${selectedPacket.timestamp}`,
                    `Protocol: ${selectedPacket.protocol} · Action: ${(selectedPacket.action || 'info').toUpperCase()}`,
                    `Captured Device: ${devices.find((d) => d.id === selectedPacket.deviceId)?.hostname || 'Global Sensor'}`,
                  ],
                },
                {
                  key: 'eth',
                  title: 'Ethernet II Header',
                  lines: selectedPacket.ethHeader,
                },
                {
                  key: 'ip',
                  title: 'Internet Protocol (IPv4)',
                  lines: selectedPacket.ipHeader,
                },
                {
                  key: 'l4',
                  title: 'Transport / Control Header',
                  lines: selectedPacket.l4Header,
                },
                {
                  key: 'app',
                  title: 'Application Summary',
                  lines: [selectedPacket.appSummary],
                },
              ].map((sec) => {
                const open = openSections[sec.key];
                return (
                  <div key={sec.key} className="bg-[#0B1120] border border-[#29374A] rounded">
                    <button
                      type="button"
                      onClick={() => toggleSection(sec.key)}
                      className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-left text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
                    >
                      {open ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#2585F5] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      )}
                      <span className="font-semibold truncate">{sec.title}</span>
                    </button>
                    {open && (
                      <div className="px-6 pb-2 pt-0.5 space-y-0.5 text-[#94A3B8]">
                        {sec.lines.map((l, idx) => (
                          <div key={idx} className="break-all">
                            {l}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Hex + ASCII Dump */}
            <div className="lg:col-span-5 overflow-auto p-3 bg-[#0B1120]">
              <div className="text-[10.5px] uppercase tracking-wider text-[#94A3B8] font-semibold mb-2">
                Raw Hex &amp; ASCII Dump
              </div>
              <pre className="font-mono text-[11px] leading-relaxed text-[#CBD5E1] whitespace-pre">
                {selectedPacket.hexDump.join('\n')}
              </pre>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
