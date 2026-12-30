import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Flame,
  Info,
  Play,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
  Stethoscope,
  Trash2,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import type { FaultType, LogCategory } from '../../types/network';
import {
  calculateNetworkHealth,
  runDiagnosticsSuite,
  runTopologyAnalysis,
  type AnalysisFinding,
  type DiagnosticCheckResult,
} from '../../engine/troubleshootEngine';
import { simulateDnsLookup, simulatePing } from '../../engine/networkEngine';

type SubTab = 'faults' | 'analyser' | 'diagnostics' | 'logs';

const FAULT_DEFINITIONS: Array<{
  type: FaultType;
  label: string;
  description: string;
  needsInterface: boolean;
}> = [
  {
    type: 'cable_unplugged',
    label: 'Cable Unplugged',
    description: 'Physically removes the active data cable connected to the selected interface.',
    needsInterface: true,
  },
  {
    type: 'wrong_vlan',
    label: 'Wrong VLAN',
    description: 'Moves the interface onto an isolated VLAN (88/99) to trigger a Layer 2 mismatch.',
    needsInterface: true,
  },
  {
    type: 'dhcp_failure',
    label: 'DHCP Failure',
    description: 'Stops the DHCP service on the selected server or firewall appliance.',
    needsInterface: false,
  },
  {
    type: 'ip_conflict',
    label: 'IP Conflict',
    description: 'Assigns a duplicate IPv4 address already owned by another online host.',
    needsInterface: true,
  },
  {
    type: 'dns_failure',
    label: 'DNS Failure',
    description: 'Stops the DNS resolver service so hostname lookups fail across the lab.',
    needsInterface: false,
  },
  {
    type: 'gateway_down',
    label: 'Gateway Down',
    description: 'Powers off the selected gateway, firewall, or router device.',
    needsInterface: false,
  },
  {
    type: 'poe_failure',
    label: 'PoE Failure',
    description: 'Administratively shuts down the selected access/uplink interface.',
    needsInterface: true,
  },
  {
    type: 'network_loop',
    label: 'Network Loop',
    description: 'Simulates a Layer 2 broadcast storm loop affecting the target switch fabric.',
    needsInterface: false,
  },
];

const LOG_CATEGORIES: Array<'All' | LogCategory> = [
  'All',
  'System',
  'Network',
  'Firewall',
  'Security',
  'VPN',
  'DHCP',
  'DNS',
  'Interface',
  'Device',
];

export function TroubleshootView() {
  const {
    project,
    events,
    injectFault,
    clearFault,
    clearAllFaults,
    clearEvents,
    setActiveTab,
    setSelectedDevice,
    setHighlightedDevice,
    recordPacket,
    incrementPolicyHit,
    logEvent,
  } = useNetworkStore();

  const { devices, cables, faults } = project;
  const [subTab, setSubTab] = useState<SubTab>('faults');

  // Fault injector state
  const [targetDeviceId, setTargetDeviceId] = useState<string>(
    devices.find((d) => d.id === 'dev-fg-100f')?.id || devices[0]?.id || ''
  );
  const selectedDevice = devices.find((d) => d.id === targetDeviceId) || devices[0];
  const dataInterfaces = useMemo(
    () => (selectedDevice?.interfaces || []).filter((i) => i.type !== 'power'),
    [selectedDevice]
  );
  const [targetInterfaceId, setTargetInterfaceId] = useState<string>('');
  const effectiveInterfaceId =
    dataInterfaces.some((i) => i.id === targetInterfaceId)
      ? targetInterfaceId
      : dataInterfaces[0]?.id || '';
  const [faultType, setFaultType] = useState<FaultType>('wrong_vlan');
  const [faultFeedback, setFaultFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Topology analyser state
  const [analysisFilter, setAnalysisFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');
  const [analysisTick, setAnalysisTick] = useState(0);

  // Diagnostics state
  const [diagResults, setDiagResults] = useState<DiagnosticCheckResult[] | null>(null);
  const [expandedDiag, setExpandedDiag] = useState<Record<string, boolean>>({});

  // Event log state
  const [logSearch, setLogSearch] = useState('');
  const [logCategory, setLogCategory] = useState<'All' | LogCategory>('All');

  const health = useMemo(
    () => calculateNetworkHealth(devices, cables, faults),
    [devices, cables, faults]
  );

  const findings = useMemo<AnalysisFinding[]>(() => {
    void analysisTick;
    return runTopologyAnalysis(devices, cables, faults);
  }, [devices, cables, faults, analysisTick]);

  const filteredFindings = useMemo(
    () =>
      analysisFilter === 'all'
        ? findings
        : findings.filter((f) => f.severity === analysisFilter),
    [findings, analysisFilter]
  );

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return events.filter((e) => {
      if (logCategory !== 'All' && (e.category || 'System') !== logCategory) {
        return false;
      }
      if (!q) return true;
      const dev = devices.find((d) => d.id === e.sourceDeviceId || d.id === e.relatedDeviceId);
      return (
        e.summary.toLowerCase().includes(q) ||
        e.protocol.toLowerCase().includes(q) ||
        (e.category || '').toLowerCase().includes(q) ||
        (dev?.hostname || '').toLowerCase().includes(q)
      );
    });
  }, [events, logCategory, logSearch, devices]);

  const handleInject = () => {
    if (!selectedDevice) return;
    const def = FAULT_DEFINITIONS.find((f) => f.type === faultType);
    const res = injectFault(
      faultType,
      selectedDevice.id,
      def?.needsInterface ? effectiveInterfaceId || undefined : undefined
    );
    setFaultFeedback({ ok: res.ok, text: res.message });
  };

  const handleRunDiagnostics = () => {
    const results = runDiagnosticsSuite(devices, cables);
    setDiagResults(results);

    // Emit real simulation traffic into Packet Capture & Firewall hit counters
    const admin =
      devices.find((d) => d.category === 'PC' && d.powerState === 'on') ||
      devices.find((d) => d.category === 'PC') ||
      devices[0];
    if (admin) {
      const gwIp = admin.defaultGateway || '192.168.20.1';
      const gwPing = simulatePing(admin, gwIp, devices, cables);
      if (gwPing.matchedFirewallHits) {
        gwPing.matchedFirewallHits.forEach((h) => incrementPolicyHit(h.firewallId, h.policyId));
      }
      recordPacket({
        sourceIp: gwPing.sourceIp,
        destinationIp: gwIp,
        protocol: 'ICMP',
        info: gwPing.success ? 'Echo (ping) request / reply (gateway)' : `Echo (ping) failed: ${gwPing.statusText}`,
        deviceId: admin.id,
        action: gwPing.blockedByFirewall ? gwPing.blockedByFirewall.action : gwPing.success ? 'allow' : 'deny',
      });

      const dnsRes = simulateDnsLookup(admin, 'file.corp.local', devices, cables);
      recordPacket({
        sourceIp: admin.interfaces.find((i) => i.ip)?.ip || '0.0.0.0',
        destinationIp: dnsRes.serverIp,
        destinationPort: 53,
        protocol: 'DNS',
        info: dnsRes.success
          ? 'Standard query A file.corp.local → 192.168.40.10'
          : `Standard query A file.corp.local (${dnsRes.reason})`,
        deviceId: admin.id,
        action: dnsRes.success ? 'allow' : 'deny',
      });

      const inetPing = simulatePing(admin, '8.8.8.8', devices, cables);
      if (inetPing.matchedFirewallHits) {
        inetPing.matchedFirewallHits.forEach((h) => incrementPolicyHit(h.firewallId, h.policyId));
      }
      recordPacket({
        sourceIp: inetPing.sourceIp,
        destinationIp: '8.8.8.8',
        protocol: 'ICMP',
        info: inetPing.success ? 'Echo (ping) 8.8.8.8 reply (WAN OK)' : `Echo (ping) 8.8.8.8 failed: ${inetPing.statusText}`,
        deviceId: admin.id,
        action: inetPing.blockedByFirewall ? inetPing.blockedByFirewall.action : inetPing.success ? 'allow' : 'deny',
      });
    }

    const failed = results.filter((r) => !r.passed).length;
    logEvent({
      protocol: 'SYSTEM',
      category: 'Network',
      summary: `Executed 7-point diagnostics suite: ${results.length - failed} passed, ${failed} failed.`,
      severity: failed === 0 ? 'success' : 'warning',
    });
  };

  const jumpToDevice = (deviceId?: string) => {
    if (!deviceId) return;
    setSelectedDevice(deviceId);
    setHighlightedDevice(deviceId);
    setActiveTab('topology');
  };

  const scoreColor =
    health.score >= 85
      ? '#22C55E'
      : health.score >= 60
      ? '#F59E0B'
      : '#EF4444';

  const activeFaultDef = FAULT_DEFINITIONS.find((f) => f.type === faultType)!;

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-[#0B1120] overflow-hidden">
      {/* Network Health KPI Header */}
      <div className="px-6 py-4 bg-[#111827] border-b border-[#29374A] shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h1 className="text-[16px] font-semibold text-[#E5E7EB] flex items-center gap-2">
              <Stethoscope className="w-4 h-4 text-[#2585F5]" />
              Troubleshooting &amp; Diagnostics
            </h1>
            <p className="text-[12px] text-[#94A3B8] mt-0.5">
              Inject reversible network faults, analyse topology integrity, run live connectivity checks, and review categorized event logs.
            </p>
          </div>
          <div className="flex items-center gap-3 bg-[#1B2638] border border-[#29374A] rounded-lg px-4 py-2">
            <div>
              <div className="text-[10.5px] uppercase tracking-wider text-[#94A3B8]">
                Network Health
              </div>
              <div className="text-[22px] font-bold tabular-nums leading-tight" style={{ color: scoreColor }}>
                {health.score}
                <span className="text-[12px] font-normal text-[#94A3B8]"> / 100</span>
              </div>
            </div>
            <div className="w-24 h-2 rounded-full bg-[#0B1120] overflow-hidden border border-[#29374A]">
              <div
                className="h-full transition-all duration-300"
                style={{ width: `${health.score}%`, backgroundColor: scoreColor }}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {[
            { label: 'Devices Online', value: `${health.devicesOnline}/${health.totalDevices}`, color: health.devicesOffline > 0 ? '#F59E0B' : '#22C55E' },
            { label: 'Devices Offline', value: String(health.devicesOffline), color: health.devicesOffline > 0 ? '#EF4444' : '#94A3B8' },
            { label: 'Links Up', value: `${health.linksUp}/${health.totalLinks}`, color: health.linksDown > 0 ? '#F59E0B' : '#22C55E' },
            { label: 'Links Down', value: String(health.linksDown), color: health.linksDown > 0 ? '#EF4444' : '#94A3B8' },
            { label: 'Services Running', value: String(health.servicesRunning), color: '#2585F5' },
            { label: 'Active Faults', value: String(health.activeFaults), color: health.activeFaults > 0 ? '#EF4444' : '#22C55E' },
            { label: 'IP / Route / FW', value: `${health.ipIssues} / ${health.routingIssues} / ${health.firewallIssues}`, color: health.ipIssues + health.routingIssues + health.firewallIssues > 0 ? '#F59E0B' : '#22C55E' },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="px-3 py-2 rounded-md bg-[#1B2638] border border-[#29374A]"
            >
              <div className="text-[10.5px] text-[#94A3B8] truncate">{kpi.label}</div>
              <div className="text-[15px] font-semibold tabular-nums mt-0.5" style={{ color: kpi.color }}>
                {kpi.value}
              </div>
            </div>
          ))}
        </div>

        {/* Sub-tab bar */}
        <div className="flex items-center gap-1 mt-4 border-b border-[#29374A] -mb-4">
          {[
            { id: 'faults' as const, label: 'Fault Injector', icon: Flame, count: faults.length },
            { id: 'analyser' as const, label: 'Topology Analyser', icon: ShieldAlert, count: findings.filter((f) => f.severity === 'critical').length },
            { id: 'diagnostics' as const, label: 'One-Click Diagnostics', icon: Activity },
            { id: 'logs' as const, label: 'Event Log', icon: ScrollText, count: events.length },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3.5 py-2.5 text-[12px] font-medium border-b-2 flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'border-[#2585F5] text-[#E5E7EB]'
                    : 'border-transparent text-[#94A3B8] hover:text-[#E5E7EB]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
                {typeof t.count === 'number' && (
                  <span className="text-[10.5px] tabular-nums text-[#94A3B8] ml-0.5">
                    ({t.count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {/* FAULT INJECTOR */}
        {subTab === 'faults' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 max-w-7xl">
            <div className="lg:col-span-5 bg-[#1B2638] border border-[#29374A] rounded-lg p-5 space-y-4">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#E5E7EB]">
                <Zap className="w-4 h-4 text-[#F59E0B]" />
                Inject Network Fault
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#94A3B8] mb-1.5">
                  Target Device
                </label>
                <select
                  value={targetDeviceId}
                  onChange={(e) => {
                    setTargetDeviceId(e.target.value);
                    setTargetInterfaceId('');
                    setFaultFeedback(null);
                  }}
                  className="w-full h-9 px-3 rounded bg-[#0B1120] border border-[#29374A] text-[12.5px] text-[#E5E7EB] outline-none focus:border-[#2585F5]"
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.hostname} ({d.vendor} {d.model}) — {d.powerState.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#94A3B8] mb-1.5">
                  Fault Type
                </label>
                <select
                  value={faultType}
                  onChange={(e) => {
                    setFaultType(e.target.value as FaultType);
                    setFaultFeedback(null);
                  }}
                  className="w-full h-9 px-3 rounded bg-[#0B1120] border border-[#29374A] text-[12.5px] text-[#E5E7EB] outline-none focus:border-[#2585F5]"
                >
                  {FAULT_DEFINITIONS.map((f) => (
                    <option key={f.type} value={f.type}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11.5px] text-[#94A3B8] mt-1.5 leading-relaxed">
                  {activeFaultDef.description}
                </p>
              </div>

              {activeFaultDef.needsInterface && (
                <div>
                  <label className="block text-[11px] font-medium text-[#94A3B8] mb-1.5">
                    Target Interface
                  </label>
                  <select
                    value={effectiveInterfaceId}
                    onChange={(e) => setTargetInterfaceId(e.target.value)}
                    className="w-full h-9 px-3 rounded bg-[#0B1120] border border-[#29374A] text-[12.5px] text-[#E5E7EB] outline-none focus:border-[#2585F5]"
                  >
                    {dataInterfaces.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} — VLAN {i.vlanId} {i.ip ? `(${i.ip})` : ''} [{i.enabled ? 'UP' : 'DOWN'}]
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleInject}
                  className="h-9 px-4 rounded bg-[#EF4444] hover:bg-[#DC2626] text-white text-[12.5px] font-medium flex items-center gap-2 cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5" />
                  Inject Fault
                </button>
                {faults.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAllFaults();
                      setFaultFeedback({ ok: true, text: 'All injected faults cleared and state restored.' });
                    }}
                    className="h-9 px-3.5 rounded bg-[#111827] hover:bg-[#212E44] border border-[#29374A] text-[#E5E7EB] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Clear All
                  </button>
                )}
              </div>

              {faultFeedback && (
                <div
                  className={`p-3 rounded border text-[12px] ${
                    faultFeedback.ok
                      ? 'bg-[#22C55E]/10 border-[#22C55E]/40 text-[#86EFAC]'
                      : 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#FCA5A5]'
                  }`}
                >
                  {faultFeedback.text}
                </div>
              )}
            </div>

            {/* Active Faults List */}
            <div className="lg:col-span-7 bg-[#1B2638] border border-[#29374A] rounded-lg flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#29374A] flex items-center justify-between bg-[#111827]/60">
                <div className="text-[13.5px] font-semibold text-[#E5E7EB]">
                  Active Injected Faults ({faults.length})
                </div>
                {faults.length > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFaults}
                    className="text-[11.5px] text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                  >
                    Restore All Devices
                  </button>
                )}
              </div>
              <div className="p-4 space-y-2.5 flex-1">
                {faults.length === 0 ? (
                  <div className="py-12 text-center">
                    <CheckCircle2 className="w-8 h-8 text-[#22C55E] mx-auto mb-2 opacity-80" />
                    <div className="text-[13px] font-medium text-[#E5E7EB]">
                      No active faults injected
                    </div>
                    <p className="text-[12px] text-[#94A3B8] mt-1">
                      Select a device and fault type on the left to simulate outages, VLAN mismatches, IP conflicts, or service failures.
                    </p>
                  </div>
                ) : (
                  faults.map((f) => (
                    <div
                      key={f.id}
                      className="p-3.5 rounded-md bg-[#111827] border border-[#29374A] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              f.severity === 'critical'
                                ? 'bg-[#EF4444]'
                                : f.severity === 'warning'
                                ? 'bg-[#F59E0B]'
                                : 'bg-[#2585F5]'
                            }`}
                          />
                          <span className="text-[13px] font-semibold text-[#E5E7EB]">
                            {f.title}
                          </span>
                          <span className="text-[10.5px] uppercase text-[#94A3B8]">
                            {f.severity}
                          </span>
                        </div>
                        <p className="text-[12px] text-[#94A3B8] mt-1">{f.description}</p>
                        <div className="text-[10.5px] text-[#64748B] tabular-nums mt-1">
                          Injected {new Date(f.timestamp).toLocaleTimeString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {f.deviceId && (
                          <button
                            type="button"
                            onClick={() => jumpToDevice(f.deviceId)}
                            className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB] text-[11px] flex items-center gap-1 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Locate
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => clearFault(f.id)}
                          className="h-7 px-2.5 rounded bg-[#22C55E]/15 hover:bg-[#22C55E] text-[#86EFAC] hover:text-white text-[11px] font-medium cursor-pointer transition-colors"
                        >
                          Clear Fault
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TOPOLOGY ANALYSER */}
        {subTab === 'analyser' && (
          <div className="space-y-4 max-w-7xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {(['all', 'critical', 'warning', 'info'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setAnalysisFilter(sev)}
                    className={`h-8 px-3 rounded text-[12px] font-medium border cursor-pointer capitalize ${
                      analysisFilter === sev
                        ? 'bg-[#2585F5] border-[#2585F5] text-white'
                        : 'bg-[#1B2638] border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB]'
                    }`}
                  >
                    {sev} (
                    {sev === 'all'
                      ? findings.length
                      : findings.filter((f) => f.severity === sev).length}
                    )
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setAnalysisTick((t) => t + 1)}
                className="h-8 px-3.5 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                Run Analysis
              </button>
            </div>

            <div className="bg-[#1B2638] border border-[#29374A] rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#111827] border-b border-[#29374A] text-[11px] uppercase tracking-wider text-[#94A3B8]">
                      <th className="px-4 py-2.5 w-24">Severity</th>
                      <th className="px-4 py-2.5 w-44">Category</th>
                      <th className="px-4 py-2.5 w-40">Device</th>
                      <th className="px-4 py-2.5 w-28">Interface</th>
                      <th className="px-4 py-2.5">Finding</th>
                      <th className="px-4 py-2.5">Recommended Fix</th>
                      <th className="px-4 py-2.5 w-20 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A] text-[12px]">
                    {filteredFindings.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-[#94A3B8]">
                          No issues found matching this severity filter.
                        </td>
                      </tr>
                    ) : (
                      filteredFindings.map((f) => (
                        <tr key={f.id} className="hover:bg-[#111827]/40">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 font-medium capitalize ${
                                f.severity === 'critical'
                                  ? 'text-[#EF4444]'
                                  : f.severity === 'warning'
                                  ? 'text-[#F59E0B]'
                                  : 'text-[#60A5FA]'
                              }`}
                            >
                              {f.severity === 'critical' ? (
                                <XCircle className="w-3.5 h-3.5" />
                              ) : f.severity === 'warning' ? (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              ) : (
                                <Info className="w-3.5 h-3.5" />
                              )}
                              {f.severity}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-[#E5E7EB] font-medium whitespace-nowrap">
                            {f.category}
                          </td>
                          <td className="px-4 py-3 text-[#E5E7EB] font-mono text-[11.5px]">
                            {f.deviceHostname}
                          </td>
                          <td className="px-4 py-3 text-[#94A3B8] font-mono text-[11.5px]">
                            {f.interfaceName || '—'}
                          </td>
                          <td className="px-4 py-3 text-[#E5E7EB]">{f.finding}</td>
                          <td className="px-4 py-3 text-[#94A3B8]">{f.recommendedFix}</td>
                          <td className="px-4 py-3 text-right">
                            {f.deviceId ? (
                              <button
                                type="button"
                                onClick={() => jumpToDevice(f.deviceId)}
                                className="text-[11.5px] text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                              >
                                Inspect
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ONE-CLICK DIAGNOSTICS */}
        {subTab === 'diagnostics' && (
          <div className="space-y-4 max-w-4xl">
            <div className="flex items-center justify-between bg-[#1B2638] border border-[#29374A] rounded-lg px-5 py-4">
              <div>
                <div className="text-[14px] font-semibold text-[#E5E7EB]">
                  7-Point Connectivity Diagnostics Suite
                </div>
                <p className="text-[12px] text-[#94A3B8] mt-0.5">
                  Executes real simulated Ping, DNS, DHCP, Internet, Duplicate IP, Firewall, and VPN checks against live topology state.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunDiagnostics}
                className="h-9 px-4 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12.5px] font-medium flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Run All Checks
              </button>
            </div>

            {!diagResults ? (
              <div className="py-12 text-center bg-[#1B2638] border border-[#29374A] rounded-lg">
                <Activity className="w-8 h-8 text-[#2585F5] mx-auto mb-2 opacity-80" />
                <div className="text-[13px] font-medium text-[#E5E7EB]">
                  Ready to run diagnostics
                </div>
                <p className="text-[12px] text-[#94A3B8] mt-1">
                  Click Run All Checks to evaluate live reachability and generate real capture packets.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {diagResults.map((res) => {
                  const isOpen = !!expandedDiag[res.id];
                  return (
                    <div
                      key={res.id}
                      className="bg-[#1B2638] border border-[#29374A] rounded-lg overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDiag((prev) => ({ ...prev, [res.id]: !prev[res.id] }))
                        }
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#111827]/40 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {res.passed ? (
                            <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 text-[#EF4444] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-[#E5E7EB]">
                              {res.name}
                            </div>
                            <div className="text-[12px] text-[#94A3B8] truncate">
                              {res.summary}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[11px] font-semibold uppercase ${
                              res.passed ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {res.passed ? 'PASS' : 'FAIL'}
                          </span>
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[#94A3B8]" />
                          )}
                        </div>
                      </button>
                      {isOpen && (
                        <div className="px-4 py-3 bg-[#0B1120] border-t border-[#29374A] font-mono text-[11.5px] text-[#CBD5E1] space-y-1">
                          {res.details.map((line, i) => (
                            <div key={i}>{line}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* EVENT LOG */}
        {subTab === 'logs' && (
          <div className="space-y-4 max-w-7xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {LOG_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setLogCategory(cat)}
                    className={`h-7 px-2.5 rounded text-[11.5px] font-medium border cursor-pointer ${
                      logCategory === cat
                        ? 'bg-[#2585F5] border-[#2585F5] text-white'
                        : 'bg-[#1B2638] border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Search logs..."
                    className="h-8 pl-8 pr-3 w-52 rounded bg-[#1B2638] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={clearEvents}
                  className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#94A3B8] hover:text-[#EF4444] text-[12px] flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>
            </div>

            <div className="bg-[#1B2638] border border-[#29374A] rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#111827] border-b border-[#29374A] text-[11px] uppercase tracking-wider text-[#94A3B8]">
                      <th className="px-4 py-2.5 w-28">Time</th>
                      <th className="px-4 py-2.5 w-24">Severity</th>
                      <th className="px-4 py-2.5 w-28">Category</th>
                      <th className="px-4 py-2.5 w-24">Protocol</th>
                      <th className="px-4 py-2.5 w-36">Device</th>
                      <th className="px-4 py-2.5">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A] text-[12px]">
                    {filteredLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">
                          No events match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredLogs.map((evt) => {
                        const dev = devices.find(
                          (d) => d.id === evt.sourceDeviceId || d.id === evt.relatedDeviceId
                        );
                        return (
                          <tr key={evt.id} className="hover:bg-[#111827]/40">
                            <td className="px-4 py-2.5 font-mono text-[11px] text-[#94A3B8] tabular-nums whitespace-nowrap">
                              {new Date(evt.timestamp).toLocaleTimeString()}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`text-[11px] font-semibold uppercase ${
                                  evt.severity === 'error'
                                    ? 'text-[#EF4444]'
                                    : evt.severity === 'warning'
                                    ? 'text-[#F59E0B]'
                                    : evt.severity === 'success'
                                    ? 'text-[#22C55E]'
                                    : 'text-[#60A5FA]'
                                }`}
                              >
                                {evt.severity}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-[#E5E7EB] whitespace-nowrap">
                              {evt.category || 'System'}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-[#94A3B8] whitespace-nowrap">
                              {evt.protocol}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#CBD5E1] whitespace-nowrap">
                              {dev?.hostname || 'System'}
                            </td>
                            <td className="px-4 py-2.5 text-[#E5E7EB]">{evt.summary}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
