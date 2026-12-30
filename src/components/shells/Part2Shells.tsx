import { Activity, BookOpen, Globe, Radio, ShieldCheck, Wrench } from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import { deriveDeviceStatus, evaluateCableStatus, getPrimaryIp } from '../../engine/topologyEngine';

export function BrowserShell() {
  const { project, setSelectedDevice, setActiveTab } = useNetworkStore();
  const webDevices = project.devices.filter((d) =>
    d.services.some((s) => s.name === 'Web GUI' && s.enabled)
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0B1120] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-[#29374A] pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#2585F5] text-[12px] font-medium">
              <Globe className="w-4 h-4" />
              Simulated Management Browser
            </div>
            <h1 className="text-[22px] font-semibold text-[#E5E7EB]">
              Device Web Consoles
            </h1>
            <p className="text-[13px] text-[#94A3B8] max-w-2xl">
              Devices running HTTPS management (port 443) are detected automatically from the live simulation state. Full FortiGate and Sophos web GUIs attach here in Part 2.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('topology')}
            className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[12px] text-[#E5E7EB] whitespace-nowrap cursor-pointer"
          >
            Back to Topology
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {webDevices.map((d) => {
            const ip = getPrimaryIp(d);
            const status = deriveDeviceStatus(d, project.devices, project.cables);
            return (
              <div
                key={d.id}
                className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                    <span>{d.vendor}</span>
                    <span className={status === 'online' ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                      {status}
                    </span>
                  </div>
                  <div className="text-[14px] font-semibold text-[#E5E7EB] mt-1">{d.hostname}</div>
                  <div className="text-[11.5px] font-mono text-[#60A5FA] mt-0.5">
                    https://{ip}:443
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDevice(d.id);
                    setActiveTab('topology');
                  }}
                  className="h-7 px-3 rounded bg-[#111827] hover:bg-[#2585F5] border border-[#29374A] hover:border-[#2585F5] text-[11.5px] text-[#E5E7EB] transition-colors cursor-pointer"
                >
                  Inspect Device
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function TroubleshootShell() {
  const { project, setSelectedDevice, setActiveTab } = useNetworkStore();

  const offlineDevices = project.devices.filter((d) => d.powerState !== 'on');
  const degradedLinks = project.cables
    .map((c) => ({ cable: c, status: evaluateCableStatus(c, project.devices) }))
    .filter((x) => !x.status.up || !x.status.vlanCompatible);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0B1120] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-[#29374A] pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#F59E0B] text-[12px] font-medium">
              <Wrench className="w-4 h-4" />
              Network Diagnostics
            </div>
            <h1 className="text-[22px] font-semibold text-[#E5E7EB]">
              Live Health &amp; Fault Overview
            </h1>
            <p className="text-[13px] text-[#94A3B8] max-w-2xl">
              Live Layer 1 and Layer 2 issues detected across your current topology. Guided troubleshooting workflows and fault injection extend this module in Part 2.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('topology')}
            className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[12px] text-[#E5E7EB] whitespace-nowrap cursor-pointer"
          >
            Open Topology
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg bg-[#1B2638] border border-[#29374A] p-4 space-y-3">
            <h2 className="text-[13.5px] font-semibold text-[#E5E7EB] flex items-center justify-between">
              <span>Powered-Off Devices</span>
              <span className="font-mono text-[12px] text-[#94A3B8] tabular-nums">
                {offlineDevices.length}
              </span>
            </h2>
            {offlineDevices.length === 0 ? (
              <div className="flex items-center gap-2 text-[12px] text-[#22C55E] py-3">
                <ShieldCheck className="w-4 h-4" />
                All {project.devices.length} devices are powered on.
              </div>
            ) : (
              <div className="space-y-2">
                {offlineDevices.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelectedDevice(d.id);
                      setActiveTab('topology');
                    }}
                    className="w-full text-left p-2.5 rounded bg-[#111827] border border-[#29374A] hover:border-[#F59E0B] flex items-center justify-between cursor-pointer"
                  >
                    <span className="text-[12.5px] font-medium text-[#E5E7EB]">{d.hostname}</span>
                    <span className="text-[11px] text-[#EF4444]">Offline</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg bg-[#1B2638] border border-[#29374A] p-4 space-y-3">
            <h2 className="text-[13.5px] font-semibold text-[#E5E7EB] flex items-center justify-between">
              <span>Degraded / Down Links</span>
              <span className="font-mono text-[12px] text-[#94A3B8] tabular-nums">
                {degradedLinks.length}
              </span>
            </h2>
            {degradedLinks.length === 0 ? (
              <div className="flex items-center gap-2 text-[12px] text-[#22C55E] py-3">
                <Activity className="w-4 h-4" />
                All {project.cables.length} physical cables report operational status.
              </div>
            ) : (
              <div className="space-y-2">
                {degradedLinks.map(({ cable, status }) => {
                  const src = project.devices.find((d) => d.id === cable.sourceDeviceId);
                  const dst = project.devices.find((d) => d.id === cable.targetDeviceId);
                  return (
                    <div
                      key={cable.id}
                      className="p-2.5 rounded bg-[#111827] border border-[#29374A] text-[12px]"
                    >
                      <div className="font-medium text-[#E5E7EB]">
                        {src?.hostname} ↔ {dst?.hostname}
                      </div>
                      <div className="text-[11px] text-[#F59E0B] mt-0.5">{status.reason}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CaptureShell() {
  const { events, clearEvents } = useNetworkStore();

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0B1120] p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-end justify-between gap-4 border-b border-[#29374A] pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#22C55E] text-[12px] font-medium">
              <Radio className="w-4 h-4" />
              Packet &amp; Event Log
            </div>
            <h1 className="text-[22px] font-semibold text-[#E5E7EB]">
              Live Simulation Capture
            </h1>
            <p className="text-[13px] text-[#94A3B8]">
              Events emitted by the centralized Event Engine (ICMP, L2, L3, and system changes). Deep packet inspection filters arrive in Part 2.
            </p>
          </div>
          <button
            type="button"
            onClick={clearEvents}
            className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[12px] text-[#E5E7EB] cursor-pointer"
          >
            Clear Log
          </button>
        </div>

        <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="bg-[#1B2638] border-b border-[#29374A] text-[#94A3B8] text-[11px]">
                <th className="py-2 px-3 font-medium w-24">Time</th>
                <th className="py-2 px-3 font-medium w-20">Proto</th>
                <th className="py-2 px-3 font-medium w-32">Source</th>
                <th className="py-2 px-3 font-medium w-32">Destination</th>
                <th className="py-2 px-3 font-medium">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#29374A]/60 font-mono text-[11.5px]">
              {events.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center font-sans text-[#94A3B8]">
                    No events captured yet. Run a Ping or edit an interface in Topology.
                  </td>
                </tr>
              ) : (
                events.map((e) => (
                  <tr key={e.id} className="hover:bg-[#1B2638]/50">
                    <td className="py-2 px-3 text-[#94A3B8] tabular-nums">{e.timestamp}</td>
                    <td className="py-2 px-3 text-[#60A5FA]">{e.protocol}</td>
                    <td className="py-2 px-3 text-[#CBD5E1]">{e.sourceIp || '-'}</td>
                    <td className="py-2 px-3 text-[#CBD5E1]">{e.destinationIp || '-'}</td>
                    <td className="py-2 px-3 font-sans text-[#E5E7EB]">{e.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function DocsShell() {
  const { project } = useNetworkStore();

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0B1120] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="border-b border-[#29374A] pb-5 space-y-1">
          <div className="flex items-center gap-2 text-[#60A5FA] text-[12px] font-medium">
            <BookOpen className="w-4 h-4" />
            Architecture &amp; Addressing Reference
          </div>
          <h1 className="text-[22px] font-semibold text-[#E5E7EB]">
            Corporate IP Plan &amp; VLAN Documentation
          </h1>
          <p className="text-[13px] text-[#94A3B8]">
            Generated live from the active project ({project.name} · {project.devices.length} devices · {project.cables.length} links).
          </p>
        </div>

        <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="bg-[#1B2638] border-b border-[#29374A] text-[#94A3B8] text-[11px]">
                <th className="py-2.5 px-3 font-medium">VLAN ID</th>
                <th className="py-2.5 px-3 font-medium">Name</th>
                <th className="py-2.5 px-3 font-medium">Subnet CIDR</th>
                <th className="py-2.5 px-3 font-medium">Gateway</th>
                <th className="py-2.5 px-3 font-medium">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#29374A]/60">
              {project.vlans.map((v) => (
                <tr key={v.id} className="hover:bg-[#1B2638]/50">
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#60A5FA] tabular-nums">
                    {v.id}
                  </td>
                  <td className="py-2.5 px-3 text-[#E5E7EB] font-medium">{v.name}</td>
                  <td className="py-2.5 px-3 font-mono text-[#CBD5E1] tabular-nums">{v.subnet}</td>
                  <td className="py-2.5 px-3 font-mono text-[#22C55E] tabular-nums">{v.gateway}</td>
                  <td className="py-2.5 px-3 text-[#94A3B8]">{v.description || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
          <div className="px-3 py-2.5 bg-[#1B2638] border-b border-[#29374A] text-[12px] font-semibold text-[#E5E7EB]">
            Device Inventory ({project.devices.length})
          </div>
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-[#29374A] text-[#94A3B8] text-[11px]">
                <th className="py-2 px-3 font-medium">Hostname</th>
                <th className="py-2 px-3 font-medium">Vendor / Model</th>
                <th className="py-2 px-3 font-medium">Primary IP</th>
                <th className="py-2 px-3 font-medium">Location</th>
                <th className="py-2 px-3 font-medium">Rack U</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#29374A]/60">
              {project.devices.map((d) => (
                <tr key={d.id} className="hover:bg-[#1B2638]/50">
                  <td className="py-2 px-3 font-semibold text-[#E5E7EB]">{d.hostname}</td>
                  <td className="py-2 px-3 text-[#94A3B8]">
                    {d.vendor} {d.model}
                  </td>
                  <td className="py-2 px-3 font-mono text-[#60A5FA] tabular-nums">
                    {getPrimaryIp(d)}
                  </td>
                  <td className="py-2 px-3 text-[#94A3B8]">{d.location}</td>
                  <td className="py-2 px-3 font-mono text-[#CBD5E1] tabular-nums">
                    {d.rackPosition ? `U${d.rackPosition.startU}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
