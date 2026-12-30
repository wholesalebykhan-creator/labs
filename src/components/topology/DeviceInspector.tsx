import { useState } from 'react';
import {
  Activity,
  Cable,
  Check,
  Edit3,
  HardDrive,
  Monitor,
  Play,
  Plus,
  Power,
  RotateCcw,
  RotateCw,
  Terminal,
  Trash2,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  deriveDeviceStatus,
  evaluateCableStatus,
  getCableColor,
  getCableForInterface,
  getCableLabel,
  getConnectedEndpoint,
} from '../../engine/topologyEngine';
import { isValidIPv4 } from '../../engine/ipUtils';
import {
  simulateDnsLookup,
  simulatePing,
  simulatePortScan,
  simulateTraceroute,
  simulateWakeOnLan,
} from '../../engine/networkEngine';
import { getEffectiveRoutes } from '../../engine/routingEngine';
import type { DuplexMode, NetworkInterface, PortMode, Route } from '../../types/network';
import { DeviceIcon, getCategoryAccent } from '../icons/DeviceIcon';
import { detectVendorMode, getVendorModeLabel } from '../../engine/cli/cliTypes';
import { getDeviceLaunchLabel, getDeviceOsLaunchMode } from '../../engine/osLaunch';
import {
  downloadSampleOsBundle,
  formatBytes,
  OS_FILE_ACCEPT,
  OS_RUNTIME_PRESETS,
} from '../../engine/customOsEngine';
import { SelectDeviceSectionModal } from '../os/SelectDeviceSectionModal';

type InspectorTab = 'general' | 'interfaces' | 'services' | 'routing' | 'tools' | 'connections' | 'os';

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'interfaces', label: 'Interfaces' },
  { id: 'services', label: 'Services' },
  { id: 'routing', label: 'Routing' },
  { id: 'tools', label: 'Tools' },
  { id: 'connections', label: 'Links' },
  { id: 'os', label: 'OS' },
];

export function DeviceInspector() {
  const {
    project,
    selectedDeviceId,
    setSelectedDevice,
    updateDevice,
    setDevicePower,
    rebootDevice,
    deleteDevice,
    assignDeviceRackPosition,
    removeDeviceFromRack,
    updateInterface,
    addVirtualInterface,
    deleteVirtualInterface,
    toggleService,
    addRoute,
    updateRoute,
    deleteRoute,
    deleteCable,
    openCli,
    openOsDesktop,
    openDeviceInBrowser,
    pushToast,
    logEvent,
    incrementPolicyHit,
    recordPacket,
    osImages,
    setOsManagerOpen,
    uploadOsImage,
    mountCustomOsOnDevice,
    unmountCustomOsFromDevice,
    createDeviceFromOsImage,
  } = useNetworkStore();

  const [tab, setTab] = useState<InspectorTab>('general');
  const [rackDraftU, setRackDraftU] = useState('15');
  const [pendingHtmlFile, setPendingHtmlFile] = useState<File | null>(null);

  // Interface editing state
  const [editingIfId, setEditingIfId] = useState<string | null>(null);
  const [ifIp, setIfIp] = useState('');
  const [ifCidr, setIfCidr] = useState('24');
  const [ifVlan, setIfVlan] = useState('10');
  const [ifMode, setIfMode] = useState<PortMode>('access');
  const [ifSpeed, setIfSpeed] = useState('1000');
  const [ifDuplex, setIfDuplex] = useState<DuplexMode>('full');
  const [ifDesc, setIfDesc] = useState('');
  const [showAddVif, setShowAddVif] = useState(false);
  const [vifName, setVifName] = useState('vlan100');
  const [vifVlan, setVifVlan] = useState('100');
  const [vifIp, setVifIp] = useState('');

  // Routing form
  const [showRouteForm, setShowRouteForm] = useState(false);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [rtDest, setRtDest] = useState('10.100.0.0/24');
  const [rtNextHop, setRtNextHop] = useState('192.168.10.1');
  const [rtIface, setRtIface] = useState('');
  const [rtAd, setRtAd] = useState('10');

  // Tools state
  const [toolTarget, setToolTarget] = useState('192.168.40.10');
  const [toolOutput, setToolOutput] = useState<{ title: string; ok: boolean; lines: string[] } | null>(null);

  const device = project.devices.find((d) => d.id === selectedDeviceId);
  if (!device) {
    return (
      <aside className="w-80 xl:w-[360px] bg-[#111827] border-l border-[#29374A] shrink-0 hidden lg:flex flex-col items-center justify-center p-6 text-center">
        <Activity className="w-8 h-8 text-[#475569] mb-2.5" />
        <p className="text-[13px] font-medium text-[#E5E7EB]">No Device Selected</p>
        <p className="text-[12px] text-[#94A3B8] mt-1 max-w-[220px]">
          Select any node on the topology canvas to inspect interfaces, services, routing, diagnostics, or open its CLI.
        </p>
      </aside>
    );
  }

  const isLaptopOrPc = device.category === 'Laptop' || device.category === 'PC';
  const status = deriveDeviceStatus(device, project.devices, project.cables);
  const statusColor =
    status === 'online'
      ? 'text-[#22C55E]'
      : status === 'offline'
      ? 'text-[#EF4444]'
      : status === 'warning'
      ? 'text-[#F59E0B]'
      : 'text-[#94A3B8]';

  const startEditInterface = (iface: NetworkInterface) => {
    setEditingIfId(iface.id);
    setIfIp(iface.ip || '');
    setIfCidr(String(iface.cidr ?? 24));
    setIfVlan(String(iface.vlanId));
    setIfMode(iface.portMode);
    setIfSpeed(String(iface.speedMbps));
    setIfDuplex(iface.duplex);
    setIfDesc(iface.description);
  };

  const saveEditInterface = (iface: NetworkInterface) => {
    const cleanIp = ifIp.trim();
    if (cleanIp && !isValidIPv4(cleanIp)) {
      pushToast('Invalid IPv4 address format.', 'error');
      return;
    }
    updateInterface(device.id, iface.id, {
      ip: cleanIp || undefined,
      cidr: cleanIp ? Math.max(0, Math.min(32, Number(ifCidr) || 24)) : undefined,
      ...(isLaptopOrPc ? {} : { vlanId: Math.max(1, Math.min(4094, Number(ifVlan) || 1)) }),
      portMode: ifMode,
      speedMbps: Math.max(0, Number(ifSpeed) || 1000),
      duplex: ifDuplex,
      description: ifDesc.trim(),
    });
    setEditingIfId(null);
    pushToast(`Saved ${iface.name}`, 'success');
  };

  const handleAddVif = () => {
    if (!vifName.trim()) return;
    if (vifIp.trim() && !isValidIPv4(vifIp.trim())) {
      pushToast('Invalid IPv4 address for virtual interface.', 'error');
      return;
    }
    addVirtualInterface(device.id, {
      name: vifName.trim(),
      type: 'virtual',
      enabled: true,
      ip: vifIp.trim() || undefined,
      cidr: vifIp.trim() ? 24 : undefined,
      vlanId: Math.max(1, Math.min(4094, Number(vifVlan) || 1)),
      portMode: 'routed',
      speedMbps: 10000,
      duplex: 'full',
      description: `Virtual SVI VLAN ${vifVlan}`,
    });
    setShowAddVif(false);
    setVifName(`vlan${Number(vifVlan) + 10}`);
    setVifIp('');
  };

  const handleSaveRoute = () => {
    if (!rtDest.trim().includes('/') || !isValidIPv4(rtNextHop.trim())) {
      pushToast('Enter valid CIDR destination and IPv4 next-hop.', 'error');
      return;
    }
    const payload: Omit<Route, 'id'> = {
      destination: rtDest.trim(),
      nextHop: rtNextHop.trim(),
      interfaceName: rtIface || device.interfaces[0]?.name || 'eth0',
      administrativeDistance: Math.max(1, Math.min(255, Number(rtAd) || 10)),
      status: 'active',
      type: 'static',
    };
    if (editingRouteId) {
      updateRoute(device.id, editingRouteId, payload);
      pushToast('Route updated', 'success');
    } else {
      addRoute(device.id, payload);
    }
    setShowRouteForm(false);
    setEditingRouteId(null);
  };

  const runPing = () => {
    const res = simulatePing(device, toolTarget, project.devices, project.cables);
    setToolOutput({ title: `Ping · ${res.statusText}`, ok: res.success, lines: res.lines });
    if (res.matchedFirewallHits) {
      for (const h of res.matchedFirewallHits) {
        incrementPolicyHit(h.firewallId, h.policyId);
      }
    }
    recordPacket({
      sourceIp: res.sourceIp,
      destinationIp: res.targetIp || toolTarget,
      protocol: 'ICMP',
      info: `Echo (ping) request id=0x0041 seq=1`,
      deviceId: device.id,
      action: res.blockedByFirewall ? res.blockedByFirewall.action : res.success ? 'allow' : 'deny',
    });
    if (res.success) {
      recordPacket({
        sourceIp: res.targetIp || toolTarget,
        destinationIp: res.sourceIp,
        protocol: 'ICMP',
        info: `Echo (ping) reply id=0x0041 seq=1 ttl=${res.ttl}`,
        deviceId: res.targetDeviceId,
        action: 'allow',
      });
    } else if (res.blockedByFirewall) {
      logEvent({
        protocol: 'ICMP',
        category: 'Firewall',
        sourceDeviceId: res.blockedByFirewall.firewallId,
        sourceIp: res.sourceIp,
        destinationIp: res.targetIp || toolTarget,
        summary: `Policy "${res.blockedByFirewall.policyName}" ${res.blockedByFirewall.action.toUpperCase()} ICMP ${res.sourceIp} → ${res.targetIp || toolTarget}`,
        severity: 'error',
      });
    }
    logEvent({
      protocol: 'ICMP',
      category: 'Network',
      sourceDeviceId: device.id,
      sourceIp: res.sourceIp,
      destinationIp: res.targetIp || toolTarget,
      summary: `Ping ${device.hostname} → ${toolTarget}: ${res.statusText} (${res.packetsReceived}/4)`,
      severity: res.success ? 'success' : 'warning',
    });
  };

  const runTraceroute = () => {
    const res = simulateTraceroute(device, toolTarget, project.devices, project.cables);
    const lines = [
      `traceroute to ${toolTarget} (${res.targetIp || 'unresolved'}), 12 hops max`,
      ...res.hops.map((h) =>
        h.status === 'ok'
          ? `${String(h.hop).padStart(2)}  ${h.hostname} (${h.ip})  ${h.latencyMs.toFixed(1)} ms`
          : `${String(h.hop).padStart(2)}  * * *  ${h.hostname}`
      ),
      `Result: ${res.reason}`,
    ];
    setToolOutput({ title: `Traceroute · ${res.success ? 'Completed' : 'Incomplete'}`, ok: res.success, lines });
  };

  const runDns = () => {
    const res = simulateDnsLookup(device, toolTarget, project.devices, project.cables);
    const srcIp = device.interfaces.find((i) => i.enabled && i.ip)?.ip || '0.0.0.0';
    recordPacket({
      sourceIp: srcIp,
      destinationIp: res.serverIp !== 'None' ? res.serverIp : '0.0.0.0',
      destinationPort: 53,
      protocol: 'DNS',
      info: `Standard query A ${toolTarget}`,
      deviceId: device.id,
      action: res.success ? 'allow' : 'deny',
    });
    if (res.success && res.records[0]) {
      recordPacket({
        sourceIp: res.serverIp,
        destinationIp: srcIp,
        sourcePort: 53,
        protocol: 'DNS',
        info: `Standard query response ${res.records[0].type} ${res.records[0].value}`,
        action: 'allow',
      });
    } else {
      logEvent({
        protocol: 'DNS',
        category: 'DNS',
        sourceDeviceId: device.id,
        sourceIp: srcIp,
        destinationIp: res.serverIp,
        summary: `DNS lookup failed for "${toolTarget}": ${res.reason}`,
        severity: 'warning',
      });
    }
    const lines = [
      `Server: ${res.serverIp}`,
      ...res.records.map((r) => `${r.type}  ${r.name}  →  ${r.value}  (TTL ${r.ttl}s)`),
      res.reason,
    ];
    setToolOutput({ title: `DNS Lookup · ${res.success ? 'Resolved' : 'Failed'}`, ok: res.success, lines });
  };

  const runPortScan = () => {
    const res = simulatePortScan(device, toolTarget, project.devices, project.cables);
    const srcIp = device.interfaces.find((i) => i.enabled && i.ip)?.ip || '0.0.0.0';
    recordPacket({
      sourceIp: srcIp,
      destinationIp: res.targetIp,
      destinationPort: res.openPorts[0]?.port || 443,
      protocol: 'TCP',
      info: res.reachable
        ? `Port scan complete (${res.openPorts.filter((p) => p.state === 'open').length} open)`
        : `Port scan unreachable: ${res.reason}`,
      deviceId: device.id,
      action: res.reachable ? 'allow' : 'deny',
    });
    const lines = res.reachable
      ? [
          `Host: ${res.targetIp}`,
          ...res.openPorts.map(
            (p) => `${String(p.port || 'IP').padEnd(5)} ${p.protocol.padEnd(8)} ${p.service.padEnd(10)} ${p.state.toUpperCase()}`
          ),
          res.reason,
        ]
      : [`Target unreachable: ${res.reason}`];
    setToolOutput({ title: `Port Scan · ${res.reachable ? 'Complete' : 'Unreachable'}`, ok: res.success, lines });
  };

  const runWol = () => {
    const res = simulateWakeOnLan(device, toolTarget, project.devices, project.cables);
    if (res.success && res.targetDeviceId) {
      const targetDev = project.devices.find((d) => d.id === res.targetDeviceId);
      if (targetDev && targetDev.powerState === 'off') {
        setDevicePower(targetDev.id, 'on');
      }
    }
    setToolOutput({ title: `Wake-on-LAN`, ok: res.success, lines: [res.message] });
  };

  const effectiveRoutes = getEffectiveRoutes(device);
  const deviceCables = project.cables.filter(
    (c) => c.sourceDeviceId === device.id || c.targetDeviceId === device.id
  );

  return (
    <aside className="w-[340px] xl:w-[376px] bg-[#111827] border-l border-[#29374A] flex flex-col shrink-0 h-full overflow-hidden z-10">
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-[#29374A] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${getCategoryAccent(device.category)}`}>
            <DeviceIcon category={device.category} className="w-4 h-4" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[13.5px] font-semibold text-[#E5E7EB] truncate">{device.hostname}</div>
            <div className="text-[11px] text-[#94A3B8] truncate">
              {device.vendor} {device.model} · <span className={`capitalize font-medium ${statusColor}`}>{status}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              const mode = getDeviceOsLaunchMode(device);
              if (mode === 'windows' || mode === 'linux' || mode === 'switch' || mode === 'html') {
                openOsDesktop(device.id);
              } else {
                openDeviceInBrowser(device.id);
              }
            }}
            title={`Open ${device.hostname} ${getDeviceLaunchLabel(device)}`}
            className="h-7 px-2 rounded bg-[#2585F5]/15 hover:bg-[#2585F5] border border-[#2585F5]/40 hover:border-[#2585F5] text-[#60A5FA] hover:text-white text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Monitor className="w-3.5 h-3.5" />
            {getDeviceLaunchLabel(device)}
          </button>
          <button
            type="button"
            onClick={() => openCli(device.id)}
            title={`Open ${getVendorModeLabel(detectVendorMode(device))} Terminal${device.startupConfigSavedAt ? ' (startup-config saved)' : ''}`}
            className="h-7 px-2 rounded bg-[#1B2638] hover:bg-[#2585F5] border border-[#29374A] hover:border-[#2585F5] text-[#E5E7EB] text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
            CLI
          </button>
          <button
            type="button"
            onClick={() => setSelectedDevice(null)}
            aria-label="Close inspector"
            className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inspector Tabs */}
      <div className="flex border-b border-[#29374A] overflow-x-auto no-scrollbar bg-[#0B1120]/40 shrink-0">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-2.5 py-2 text-[11.5px] font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              tab === t.id
                ? 'border-[#2585F5] text-[#E5E7EB]'
                : 'border-transparent text-[#94A3B8] hover:text-[#E5E7EB]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* GENERAL TAB */}
        {tab === 'general' && (
          <div className="space-y-4">
            {/* Power controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDevicePower(device.id, 'on')}
                disabled={device.powerState === 'on'}
                className="flex-1 h-8 rounded bg-[#22C55E]/15 hover:bg-[#22C55E]/25 disabled:opacity-40 text-[#4ADE80] border border-[#22C55E]/30 text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                Power On
              </button>
              <button
                type="button"
                onClick={() => setDevicePower(device.id, 'off')}
                disabled={device.powerState === 'off'}
                className="flex-1 h-8 rounded bg-[#EF4444]/15 hover:bg-[#EF4444]/25 disabled:opacity-40 text-[#F87171] border border-[#EF4444]/30 text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                Power Off
              </button>
              <button
                type="button"
                onClick={() => rebootDevice(device.id)}
                className="flex-1 h-8 rounded bg-[#1B2638] hover:bg-[#212E44] text-[#E5E7EB] border border-[#29374A] text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                Reboot
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Hostname">
                <input
                  value={device.hostname}
                  onChange={(e) => updateDevice(device.id, { hostname: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Display Name">
                <input
                  value={device.displayName}
                  onChange={(e) => updateDevice(device.id, { displayName: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Vendor">
                <div className={readOnlyCls}>{device.vendor}</div>
              </Field>
              <Field label="Model">
                <div className={readOnlyCls}>{device.model}</div>
              </Field>
              <Field label="Location">
                <input
                  value={device.location}
                  onChange={(e) => updateDevice(device.id, { location: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Power Draw (W)">
                <input
                  type="number"
                  min={0}
                  value={device.powerDrawWatts}
                  onChange={(e) =>
                    updateDevice(device.id, { powerDrawWatts: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className={`${inputCls} tabular-nums`}
                />
              </Field>
            </div>

            {/* Rack Position */}
            <div className="pt-2 border-t border-[#29374A]">
              <div className="text-[11.5px] font-medium text-[#94A3B8] mb-2">
                Rack U Position
              </div>
              {device.rackPosition ? (
                <div className="flex items-center justify-between bg-[#1B2638] border border-[#29374A] rounded px-3 py-2 text-[12px]">
                  <span className="font-mono text-[#E5E7EB] tabular-nums">
                    Rack {device.rackPosition.rackId} · U{device.rackPosition.startU}
                    {device.rackPosition.heightU > 1
                      ? `–U${device.rackPosition.startU + device.rackPosition.heightU - 1}`
                      : ''}{' '}
                    ({device.rackPosition.heightU}U)
                  </span>
                  <button
                    type="button"
                    onClick={() => removeDeviceFromRack(device.id)}
                    className="text-[11px] text-[#F87171] hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={42}
                    value={rackDraftU}
                    onChange={(e) => setRackDraftU(e.target.value)}
                    placeholder="U"
                    className={`${inputCls} w-20 tabular-nums`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const res = assignDeviceRackPosition(
                        device.id,
                        Number(rackDraftU) || 1,
                        device.rackHeightU || 1
                      );
                      if (!res.ok) pushToast(res.error || 'Could not assign rack slot.', 'error');
                    }}
                    className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[11.5px] font-medium cursor-pointer"
                  >
                    Mount ({device.rackHeightU || 1}U)
                  </button>
                </div>
              )}
            </div>

            <Field label="Default Gateway">
              <input
                value={device.defaultGateway || ''}
                onChange={(e) => updateDevice(device.id, { defaultGateway: e.target.value })}
                placeholder="e.g. 192.168.20.1"
                className={`${inputCls} font-mono`}
              />
            </Field>

            <Field label="Device Notes">
              <textarea
                rows={3}
                value={device.notes}
                onChange={(e) => updateDevice(device.id, { notes: e.target.value })}
                placeholder="Notes, credentials policy, maintenance instructions..."
                className="w-full px-2.5 py-2 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none resize-none"
              />
            </Field>

            <div className="pt-2 border-t border-[#29374A] flex justify-end">
              <button
                type="button"
                onClick={() => deleteDevice(device.id)}
                className="h-8 px-3 rounded bg-[#EF4444]/10 hover:bg-[#EF4444]/20 border border-[#EF4444]/30 text-[#F87171] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Device
              </button>
            </div>
          </div>
        )}

        {/* INTERFACES TAB */}
        {tab === 'interfaces' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-medium text-[#94A3B8] tabular-nums">
                {device.interfaces.length} interfaces
              </span>
              {!isLaptopOrPc && (
                <button
                  type="button"
                  onClick={() => setShowAddVif((v) => !v)}
                  className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] font-medium text-[#E5E7EB] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Virtual Interface
                </button>
              )}
            </div>

            {!isLaptopOrPc && showAddVif && (
              <div className="p-2.5 rounded bg-[#1B2638] border border-[#29374A] space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={vifName}
                    onChange={(e) => setVifName(e.target.value)}
                    placeholder="vlan100"
                    className={`${inputCls} font-mono`}
                  />
                  <input
                    type="number"
                    value={vifVlan}
                    onChange={(e) => setVifVlan(e.target.value)}
                    placeholder="VLAN ID"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
                <input
                  value={vifIp}
                  onChange={(e) => setVifIp(e.target.value)}
                  placeholder="IP address (optional, e.g. 192.168.100.1)"
                  className={`${inputCls} font-mono`}
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAddVif(false)}
                    className="h-7 px-2 text-[11px] text-[#94A3B8] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddVif}
                    className="h-7 px-2.5 rounded bg-[#2585F5] text-white text-[11px] font-medium cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {device.interfaces.map((iface) => {
                const isEditing = editingIfId === iface.id;
                const cable = getCableForInterface(project.cables, device.id, iface.id);
                const link = cable ? evaluateCableStatus(cable, project.devices) : null;
                return (
                  <div
                    key={iface.id}
                    className="p-2.5 rounded-md bg-[#1B2638] border border-[#29374A] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[12px] font-semibold text-[#E5E7EB]">
                            {iface.name}
                          </span>
                          <span
                            className={`text-[10.5px] font-medium ${
                              !iface.enabled
                                ? 'text-[#EF4444]'
                                : link?.up && !link.vlanCompatible
                                ? 'text-[#F59E0B]'
                                : link?.up
                                ? 'text-[#22C55E]'
                                : 'text-[#94A3B8]'
                            }`}
                          >
                            {!iface.enabled
                              ? 'Disabled'
                              : link?.up
                              ? link.vlanCompatible
                                ? 'Up'
                                : 'VLAN Mismatch'
                              : 'No Link'}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-[#94A3B8] font-mono tabular-nums mt-0.5">
                          {iface.ip ? `${iface.ip}/${iface.cidr ?? 24}` : 'No IP'}
                          {!isLaptopOrPc ? ` · VLAN ${iface.vlanId}` : ''} · {iface.portMode} · {iface.speedMbps >= 1000 ? `${iface.speedMbps / 1000}G` : `${iface.speedMbps}M`} {iface.duplex}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateInterface(device.id, iface.id, { enabled: !iface.enabled })}
                          title={iface.enabled ? 'Disable interface' : 'Enable interface'}
                          className={`h-6 px-2 rounded text-[10.5px] font-medium cursor-pointer border ${
                            iface.enabled
                              ? 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30'
                              : 'bg-[#EF4444]/15 text-[#F87171] border-[#EF4444]/30'
                          }`}
                        >
                          {iface.enabled ? 'On' : 'Off'}
                        </button>
                        <button
                          type="button"
                          onClick={() => (isEditing ? setEditingIfId(null) : startEditInterface(iface))}
                          title="Edit interface"
                          className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#111827] cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        {iface.isVirtual && (
                          <button
                            type="button"
                            onClick={() => deleteVirtualInterface(device.id, iface.id)}
                            title="Delete virtual interface"
                            className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-2 border-t border-[#29374A] space-y-2">
                        <div className="grid grid-cols-3 gap-1.5">
                          <div className="col-span-2">
                            <label className="text-[10px] text-[#94A3B8]">IP Address</label>
                            <input
                              value={ifIp}
                              onChange={(e) => setIfIp(e.target.value)}
                              placeholder="192.168.x.x"
                              className={`${inputCls} font-mono h-7`}
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-[#94A3B8]">CIDR</label>
                            <input
                              type="number"
                              min={0}
                              max={32}
                              value={ifCidr}
                              onChange={(e) => setIfCidr(e.target.value)}
                              className={`${inputCls} tabular-nums h-7`}
                            />
                          </div>
                        </div>
                        <div className={`grid ${isLaptopOrPc ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5`}>
                          {!isLaptopOrPc && (
                            <div>
                              <label className="text-[10px] text-[#94A3B8]">VLAN</label>
                              <input
                                type="number"
                                min={1}
                                max={4094}
                                value={ifVlan}
                                onChange={(e) => setIfVlan(e.target.value)}
                                className={`${inputCls} tabular-nums h-7`}
                              />
                            </div>
                          )}
                          <div>
                            <label className="text-[10px] text-[#94A3B8]">Speed</label>
                            <select
                              value={ifSpeed}
                              onChange={(e) => setIfSpeed(e.target.value)}
                              className={`${inputCls} h-7`}
                            >
                              <option value="100">100M</option>
                              <option value="1000">1G</option>
                              <option value="2500">2.5G</option>
                              <option value="10000">10G</option>
                              <option value="25000">25G</option>
                              <option value="100000">100G</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-[#94A3B8]">Duplex</label>
                            <select
                              value={ifDuplex}
                              onChange={(e) => setIfDuplex(e.target.value as DuplexMode)}
                              className={`${inputCls} h-7`}
                            >
                              <option value="full">full</option>
                              <option value="half">half</option>
                              <option value="auto">auto</option>
                            </select>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div>
                            <label className="text-[10px] text-[#94A3B8]">Port Mode</label>
                            <select
                              value={ifMode}
                              onChange={(e) => setIfMode(e.target.value as PortMode)}
                              className={`${inputCls} h-7`}
                            >
                              <option value="access">access</option>
                              <option value="trunk">trunk</option>
                              <option value="routed">routed</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-[#94A3B8]">Description</label>
                            <input
                              value={ifDesc}
                              onChange={(e) => setIfDesc(e.target.value)}
                              className={`${inputCls} h-7`}
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingIfId(null)}
                            className="h-7 px-2.5 text-[11px] text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEditInterface(iface)}
                            className="h-7 px-2.5 rounded bg-[#2585F5] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            Save
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* SERVICES TAB */}
        {tab === 'services' && (
          <div className="space-y-1.5">
            {device.services.map((svc) => (
              <div
                key={svc.name}
                className="flex items-center justify-between px-3 py-2 rounded-md bg-[#1B2638] border border-[#29374A]"
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-medium text-[#E5E7EB]">{svc.name}</span>
                    <span className="text-[10.5px] font-mono text-[#94A3B8] tabular-nums">
                      {svc.port > 0 ? `${svc.protocol}/${svc.port}` : svc.protocol}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#94A3B8] truncate">{svc.description}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-[10.5px] font-medium ${
                      svc.enabled && device.powerState === 'on'
                        ? 'text-[#22C55E]'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {svc.enabled ? (device.powerState === 'on' ? 'Running' : 'Offline') : 'Stopped'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={svc.enabled}
                    onClick={() => toggleService(device.id, svc.name, !svc.enabled)}
                    className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                      svc.enabled ? 'bg-[#2585F5]' : 'bg-[#29374A]'
                    }`}
                  >
                    <span
                      className={`block w-3.5 h-3.5 rounded-full bg-white absolute top-[3px] transition-transform ${
                        svc.enabled ? 'translate-x-[19px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ROUTING TAB */}
        {tab === 'routing' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-medium text-[#94A3B8] tabular-nums">
                {effectiveRoutes.length} routes
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditingRouteId(null);
                  setRtDest('10.100.0.0/24');
                  setRtNextHop(device.defaultGateway || '192.168.10.1');
                  setRtIface(device.interfaces[0]?.name || '');
                  setRtAd('10');
                  setShowRouteForm((v) => !v);
                }}
                className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] font-medium text-[#E5E7EB] flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                Static Route
              </button>
            </div>

            {showRouteForm && (
              <div className="p-2.5 rounded bg-[#1B2638] border border-[#29374A] space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-[#94A3B8]">Destination CIDR</label>
                    <input value={rtDest} onChange={(e) => setRtDest(e.target.value)} className={`${inputCls} font-mono h-7`} />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#94A3B8]">Next Hop</label>
                    <input value={rtNextHop} onChange={(e) => setRtNextHop(e.target.value)} className={`${inputCls} font-mono h-7`} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-[#94A3B8]">Interface</label>
                    <select value={rtIface} onChange={(e) => setRtIface(e.target.value)} className={`${inputCls} h-7`}>
                      {device.interfaces.map((i) => (
                        <option key={i.id} value={i.name}>
                          {i.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-[#94A3B8]">Admin Distance</label>
                    <input type="number" value={rtAd} onChange={(e) => setRtAd(e.target.value)} className={`${inputCls} tabular-nums h-7`} />
                  </div>
                </div>
                <div className="flex justify-end gap-1.5">
                  <button type="button" onClick={() => setShowRouteForm(false)} className="h-7 px-2 text-[11px] text-[#94A3B8] cursor-pointer">
                    Cancel
                  </button>
                  <button type="button" onClick={handleSaveRoute} className="h-7 px-2.5 rounded bg-[#2585F5] text-white text-[11px] font-medium cursor-pointer">
                    {editingRouteId ? 'Update' : 'Add Route'}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {effectiveRoutes.map((rt) => {
                const isStaticEditable = device.routes.some((r) => r.id === rt.id);
                return (
                  <div
                    key={rt.id}
                    className="p-2.5 rounded-md bg-[#1B2638] border border-[#29374A] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 font-mono text-[11px]">
                      <div className="text-[#E5E7EB] font-semibold">
                        {rt.destination}{' '}
                        <span className="text-[10px] font-sans font-normal text-[#94A3B8]">
                          · {rt.sourceType}
                        </span>
                      </div>
                      <div className="text-[#94A3B8] tabular-nums mt-0.5">
                        via {rt.nextHop} · {rt.interfaceName} · AD {rt.administrativeDistance}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`text-[10px] font-medium ${
                          rt.status === 'active' ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                        }`}
                      >
                        {rt.status}
                      </span>
                      {isStaticEditable && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRouteId(rt.id);
                              setRtDest(rt.destination);
                              setRtNextHop(rt.nextHop);
                              setRtIface(rt.interfaceName);
                              setRtAd(String(rt.administrativeDistance));
                              setShowRouteForm(true);
                            }}
                            className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteRoute(device.id, rt.id)}
                            className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TOOLS TAB */}
        {tab === 'tools' && (
          <div className="space-y-3">
            <Field label="Target IP, Hostname, or MAC (for WoL)">
              <input
                value={toolTarget}
                onChange={(e) => setToolTarget(e.target.value)}
                placeholder="192.168.40.10 or file.corp.local"
                className={`${inputCls} font-mono`}
              />
            </Field>

            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" onClick={runPing} className={toolBtnCls}>
                Ping
              </button>
              <button type="button" onClick={runTraceroute} className={toolBtnCls}>
                Traceroute
              </button>
              <button type="button" onClick={runDns} className={toolBtnCls}>
                DNS Lookup
              </button>
              <button type="button" onClick={runPortScan} className={toolBtnCls}>
                Port Scan
              </button>
              <button type="button" onClick={runWol} className={`${toolBtnCls} col-span-2`}>
                Wake-on-LAN
              </button>
            </div>

            <div className="pt-1 flex flex-wrap gap-1">
              {[
                '192.168.40.10',
                '192.168.40.11',
                '192.168.10.1',
                '8.8.8.8',
                'file.corp.local',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setToolTarget(preset)}
                  className="px-2 py-0.5 rounded bg-[#0B1120] border border-[#29374A] text-[10.5px] font-mono text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>

            {toolOutput && (
              <div className="rounded-md bg-[#0B1120] border border-[#29374A] overflow-hidden">
                <div
                  className={`px-3 py-1.5 border-b border-[#29374A] text-[11px] font-semibold flex items-center justify-between ${
                    toolOutput.ok ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                  }`}
                >
                  <span>{toolOutput.title}</span>
                  <button
                    type="button"
                    onClick={() => setToolOutput(null)}
                    className="text-[#64748B] hover:text-[#E5E7EB] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <pre className="p-2.5 text-[11px] font-mono text-[#CBD5E1] whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                  {toolOutput.lines.join('\n')}
                </pre>
              </div>
            )}
          </div>
        )}

        {/* CONNECTIONS TAB */}
        {tab === 'connections' && (
          <div className="space-y-2">
            {deviceCables.length === 0 ? (
              <div className="py-8 text-center text-[12px] text-[#94A3B8]">
                <Cable className="w-6 h-6 mx-auto mb-2 text-[#475569]" />
                No cables connected to {device.hostname}.
              </div>
            ) : (
              deviceCables.map((c) => {
                const ep = getConnectedEndpoint(c, device.id);
                const localIf = device.interfaces.find((i) => i.id === ep.localInterfaceId);
                const remoteDev = project.devices.find((d) => d.id === ep.deviceId);
                const remoteIf = remoteDev?.interfaces.find((i) => i.id === ep.interfaceId);
                const link = evaluateCableStatus(c, project.devices);
                return (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-md bg-[#1B2638] border border-[#29374A] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#E5E7EB]">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: getCableColor(c.type) }}
                        />
                        {getCableLabel(c.type)}
                      </span>
                      <span
                        className={`text-[10.5px] font-medium ${
                          link.up
                            ? link.vlanCompatible
                              ? 'text-[#22C55E]'
                              : 'text-[#F59E0B]'
                            : 'text-[#EF4444]'
                        }`}
                      >
                        {link.up ? (link.vlanCompatible ? 'Up' : 'VLAN err') : 'Down'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[#94A3B8]">
                      {localIf?.name} ↔ {remoteDev?.hostname}:{remoteIf?.name}
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[10.5px] text-[#64748B] truncate pr-2">{link.reason}</span>
                      <button
                        type="button"
                        onClick={() => deleteCable(c.id)}
                        className="text-[11px] text-[#F87171] hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Unplug className="w-3 h-3" />
                        Disconnect
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* OS & BOOT TAB */}
        {tab === 'os' && (
          <div className="space-y-3.5">
            {/* Current Active OS Card */}
            <div className="p-3 rounded-md bg-[#1B2638] border border-[#29374A] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <HardDrive className="w-4 h-4 text-[#60A5FA] shrink-0" />
                  <span className="text-[12px] font-semibold text-[#E5E7EB] truncate">
                    {device.osProfile?.customOs ? device.osProfile.customOs.name : 'Default Device OS'}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                    device.osProfile?.customOs
                      ? 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30'
                      : 'bg-[#0B1120] text-[#94A3B8] border-[#29374A]'
                  }`}
                >
                  {device.osProfile?.customOs ? 'Custom' : 'Default'}
                </span>
              </div>

              <div className="text-[11px] font-mono text-[#94A3B8] space-y-0.5">
                <div>Firmware/Ver: <span className="text-[#E5E7EB]">{device.firmwareVersion}</span></div>
                <div>CLI Style: <span className="text-[#E5E7EB]">{device.cliPromptStyle}</span></div>
                {device.osProfile?.customOs && (
                  <>
                    <div className="truncate">Image: <span className="text-[#60A5FA]">{device.osProfile.customOs.fileName}</span></div>
                    <div>Size: {formatBytes(device.osProfile.customOs.fileSize)} · SHA-256: {device.osProfile.customOs.checksum.slice(0, 12)}…</div>
                    <div className="text-[#4ADE80] pt-0.5">Tip: run <code className="font-mono">osinfo</code> in CLI</div>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = device.osProfile?.customOs?.launchMode;
                    if (target === 'cli') {
                      openCli(device.id);
                      return;
                    }
                    const mode = getDeviceOsLaunchMode(device);
                    if (mode === 'windows' || mode === 'linux' || mode === 'switch' || mode === 'html') {
                      openOsDesktop(device.id);
                    } else {
                      openDeviceInBrowser(device.id);
                    }
                  }}
                  className="flex-1 h-7 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  Launch OS
                </button>
                {device.osProfile?.customOs && (
                  <button
                    type="button"
                    onClick={() => unmountCustomOsFromDevice(device.id)}
                    className="h-7 px-2.5 rounded bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/30 text-[#FCD34D] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restore
                  </button>
                )}
              </div>
            </div>

            {/* Quick Upload */}
            <div className="p-3 rounded-md bg-[#0B1120] border border-dashed border-[#29374A] space-y-2">
              <div className="text-[11.5px] font-medium text-[#E5E7EB]">Upload Custom OS / HTML for {device.hostname}</div>
              <p className="text-[10.5px] text-[#94A3B8] leading-snug">
                Upload `.html` design, `.iso`/`.img`/`.bin` image, `.json` bundle, or `.cfg`/`.sh`/`.ps1` config.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <label className="flex-1 h-8 rounded bg-[#2585F5]/15 hover:bg-[#2585F5] border border-[#2585F5]/40 text-[#60A5FA] hover:text-white text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors">
                  <Upload className="w-3.5 h-3.5" />
                  Upload &amp; Open
                  <input
                    type="file"
                    accept={OS_FILE_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      void uploadOsImage(file, undefined, device).then((rec) => {
                        if (rec) {
                          mountCustomOsOnDevice(device.id, rec);
                          if (rec.kind === 'html') openOsDesktop(device.id);
                        }
                      });
                    }}
                  />
                </label>
                <label className="h-8 px-2.5 rounded bg-[#22C55E]/15 hover:bg-[#22C55E] border border-[#22C55E]/40 text-[#4ADE80] hover:text-[#052E16] text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors">
                  <Plus className="w-3.5 h-3.5" />
                  HTML Device
                  <input
                    type="file"
                    accept=".html,.htm"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (!/\.html?$/i.test(file.name)) {
                        pushToast('Please select an .html or .htm file.', 'error');
                        return;
                      }
                      setPendingHtmlFile(file);
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setOsManagerOpen(true)}
                  className="h-8 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#CBD5E1] text-[11px] font-medium cursor-pointer"
                >
                  Library ({osImages.length})
                </button>
              </div>
              <button
                type="button"
                onClick={downloadSampleOsBundle}
                className="text-[10.5px] text-[#60A5FA] hover:underline cursor-pointer"
              >
                Download sample custom OS bundle (.json)
              </button>
            </div>

            {/* Uploaded OS images list */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#94A3B8]">
                Saved OS Images ({osImages.length})
              </div>
              {osImages.length === 0 ? (
                <div className="text-[11px] text-[#64748B] py-3 text-center bg-[#0B1120]/40 rounded border border-[#29374A]/60">
                  No uploaded OS images yet.
                </div>
              ) : (
                osImages.map((img) => {
                  const active = device.osProfile?.customOs?.imageId === img.id;
                  const runtimeLabel =
                    OS_RUNTIME_PRESETS.find(
                      (p) => p.osFamily === img.osFamily && p.cliPromptStyle === img.cliPromptStyle
                    )?.label || img.cliPromptStyle;
                  return (
                    <div
                      key={img.id}
                      className={`p-2 rounded-md border flex items-center justify-between gap-2 ${
                        active
                          ? 'bg-[#22C55E]/10 border-[#22C55E]/40'
                          : 'bg-[#1B2638] border-[#29374A]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-[#E5E7EB] truncate">
                          {img.name} <span className="font-mono text-[10px] text-[#60A5FA]">v{img.version}</span>
                        </div>
                        <div className="text-[10px] text-[#94A3B8] truncate">
                          {img.kind.toUpperCase()} · {formatBytes(img.fileSize)} · {runtimeLabel}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => mountCustomOsOnDevice(device.id, img)}
                        className="h-7 px-2.5 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[10.5px] font-medium shrink-0 cursor-pointer"
                      >
                        {active ? 'Re-boot' : 'Boot'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      <SelectDeviceSectionModal
        file={pendingHtmlFile}
        onCancel={() => setPendingHtmlFile(null)}
        onConfirm={(choice) => {
          const fileToUpload = pendingHtmlFile;
          setPendingHtmlFile(null);
          if (!fileToUpload) return;
          void uploadOsImage(fileToUpload, {
            name: choice.name,
            presetId: choice.presetId,
            librarySection: choice.section,
            deviceCategory: choice.category,
          }).then((rec) => {
            if (rec && choice.placeOnCanvasNow) {
              createDeviceFromOsImage(rec, {
                category: choice.category,
                openImmediately: true,
              });
            }
          });
        }}
      />
    </aside>
  );
}

const inputCls =
  'w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none transition-colors';

const readOnlyCls =
  'w-full h-8 px-2.5 rounded bg-[#1B2638]/70 border border-[#29374A]/60 text-[12px] text-[#94A3B8] flex items-center truncate';

const toolBtnCls =
  'h-8 px-2.5 rounded bg-[#1B2638] hover:bg-[#2585F5] border border-[#29374A] hover:border-[#2585F5] text-[12px] font-medium text-[#E5E7EB] transition-colors cursor-pointer';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[11px] font-medium text-[#94A3B8]">{label}</span>
      {children}
    </label>
  );
}
