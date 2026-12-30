import { useMemo, useState } from 'react';
import { ArrowDownToLine, Power, Terminal, Trash2 } from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import { deriveDeviceStatus, getPrimaryIp } from '../../engine/topologyEngine';
import { DeviceIcon, getCategoryAccent } from '../icons/DeviceIcon';
import type { Device } from '../../types/network';

const TOTAL_U = 42;

export function RackView() {
  const {
    project,
    assignDeviceRackPosition,
    removeDeviceFromRack,
    setDevicePower,
    setSelectedDevice,
    setActiveTab,
    openCli,
    pushToast,
  } = useNetworkStore();

  const [selectedSlotU, setSelectedSlotU] = useState<number>(30);
  const [assignDeviceId, setAssignDeviceId] = useState<string>('');
  const [assignError, setAssignError] = useState<string>('');

  const rackedDevices = useMemo(
    () =>
      project.devices
        .filter((d) => d.rackPosition !== null)
        .sort((a, b) => (b.rackPosition?.startU || 0) - (a.rackPosition?.startU || 0)),
    [project.devices]
  );

  const unrackedDevices = useMemo(
    () => project.devices.filter((d) => d.rackPosition === null),
    [project.devices]
  );

  // Map occupied U slots -> { device, isTop }
  const slotMap = useMemo(() => {
    const map = new Map<number, { device: Device; isTop: boolean; span: number }>();
    for (const d of rackedDevices) {
      if (!d.rackPosition) continue;
      const start = d.rackPosition.startU;
      const height = d.rackPosition.heightU;
      const top = start + height - 1;
      for (let u = start; u <= top; u++) {
        map.set(u, { device: d, isTop: u === top, span: height });
      }
    }
    return map;
  }, [rackedDevices]);

  const usedUnits = slotMap.size;
  const availableUnits = TOTAL_U - usedUnits;
  const totalPowerWatts = rackedDevices.reduce(
    (sum, d) => sum + (d.powerState === 'on' ? d.powerDrawWatts : 0),
    0
  );
  const ratedPowerWatts = rackedDevices.reduce((sum, d) => sum + d.powerDrawWatts, 0);

  const handleAssign = () => {
    const targetId = assignDeviceId || unrackedDevices[0]?.id;
    if (!targetId) {
      setAssignError('No unracked device selected.');
      return;
    }
    const dev = project.devices.find((d) => d.id === targetId);
    const heightU = Math.max(1, dev?.rackHeightU || 1);
    const res = assignDeviceRackPosition(targetId, selectedSlotU, heightU);
    if (!res.ok) {
      setAssignError(res.error || 'Could not assign position.');
      pushToast(res.error || 'Rack overlap detected', 'error');
    } else {
      setAssignError('');
      setAssignDeviceId('');
    }
  };

  // Build rows from 42 down to 1 skipping interior U rows spanned by multi-U devices
  const uRows: number[] = [];
  for (let u = TOTAL_U; u >= 1; u--) uRows.push(u);

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0B1120]">
      {/* Main 42U Rack Elevation */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto">
          <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#29374A]">
            <div>
              <h1 className="text-[20px] font-semibold text-[#E5E7EB] tracking-tight">
                Rack A1 · 42U Elevation
              </h1>
              <p className="text-[12.5px] text-[#94A3B8] mt-0.5">
                Live equipment mounting, power load, and overlap-safe slot allocation.
              </p>
            </div>
            <div className="flex items-center gap-6 text-[12px] tabular-nums">
              <div>
                <div className="text-[#94A3B8] text-[11px]">Used / Free</div>
                <div className="text-[#E5E7EB] font-semibold font-mono text-[14px]">
                  {usedUnits}U / {availableUnits}U
                </div>
              </div>
              <div>
                <div className="text-[#94A3B8] text-[11px]">Active Power</div>
                <div className="text-[#22C55E] font-semibold font-mono text-[14px]">
                  {totalPowerWatts} W
                </div>
              </div>
              <div>
                <div className="text-[#94A3B8] text-[11px]">Rated Capacity</div>
                <div className="text-[#E5E7EB] font-semibold font-mono text-[14px]">
                  {ratedPowerWatts} W / 3000 W
                </div>
              </div>
            </div>
          </div>

          {/* 42U Cabinet Frame */}
          <div className="mt-6 rounded-lg border-2 border-[#29374A] bg-[#0D1424] overflow-hidden shadow-2xl">
            <div className="px-4 py-2 bg-[#111827] border-b border-[#29374A] flex items-center justify-between text-[11px] text-[#94A3B8] font-mono">
              <span>FRONT ELEVATION · RACK A1</span>
              <span>EIA-310-D · 19 INCH · 42U</span>
            </div>

            <div className="divide-y divide-[#1E2A3C]">
              {uRows.map((u) => {
                const entry = slotMap.get(u);
                if (entry && !entry.isTop) return null;

                if (!entry) {
                  const isTarget = selectedSlotU === u;
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        setSelectedSlotU(u);
                        setAssignError('');
                      }}
                      className={`w-full h-7 flex items-center transition-colors cursor-pointer group text-left ${
                        isTarget ? 'bg-[#2585F5]/12' : 'hover:bg-[#1B2638]/50'
                      }`}
                    >
                      <span className="w-11 shrink-0 text-center font-mono text-[10.5px] text-[#64748B] border-r border-[#29374A]/60 h-full flex items-center justify-center tabular-nums">
                        U{String(u).padStart(2, '0')}
                      </span>
                      <span className="flex-1 px-3 text-[10.5px] text-[#475569] group-hover:text-[#94A3B8] flex items-center justify-between">
                        <span>{isTarget ? 'Selected slot — assign a device from the right panel' : 'Empty'}</span>
                      </span>
                      <span className="w-11 shrink-0 text-center font-mono text-[10.5px] text-[#475569] border-l border-[#29374A]/60 h-full flex items-center justify-center tabular-nums">
                        {u}
                      </span>
                    </button>
                  );
                }

                const { device, span } = entry;
                const status = deriveDeviceStatus(device, project.devices, project.cables);
                const statusColor =
                  status === 'online'
                    ? '#22C55E'
                    : status === 'offline'
                    ? '#EF4444'
                    : '#F59E0B';
                const startU = device.rackPosition!.startU;
                const endU = startU + span - 1;

                return (
                  <div
                    key={u}
                    style={{ height: `${span * 30}px` }}
                    className="flex items-stretch bg-[#1B2638] border-y border-[#29374A] hover:bg-[#212E44] transition-colors"
                  >
                    <div className="w-11 shrink-0 font-mono text-[10.5px] text-[#94A3B8] bg-[#111827] border-r border-[#29374A] flex flex-col items-center justify-center tabular-nums">
                      <span>U{String(endU).padStart(2, '0')}</span>
                      {span > 1 && <span className="text-[9px] text-[#64748B]">–U{startU}</span>}
                    </div>

                    <div className="flex-1 px-3.5 flex items-center justify-between gap-3 min-w-0">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${getCategoryAccent(
                            device.category
                          )}`}
                        >
                          <DeviceIcon category={device.category} className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDevice(device.id);
                                setActiveTab('topology');
                              }}
                              className="text-[12.5px] font-semibold text-[#E5E7EB] hover:text-[#60A5FA] truncate cursor-pointer"
                            >
                              {device.hostname}
                            </button>
                            <span className="text-[11px] text-[#94A3B8] truncate hidden sm:inline">
                              {device.vendor} {device.model}
                            </span>
                          </div>
                          <div className="text-[10.5px] font-mono text-[#64748B] tabular-nums">
                            {getPrimaryIp(device)} · {span}U · {device.powerState === 'on' ? device.powerDrawWatts : 0} W
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="flex items-center gap-1.5 text-[11px] font-medium capitalize"
                          style={{ color: statusColor }}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: statusColor }}
                          />
                          {device.powerState === 'on' ? 'On' : 'Off'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDevicePower(device.id, device.powerState === 'on' ? 'off' : 'on')
                          }
                          title="Toggle power"
                          className="w-7 h-7 rounded bg-[#0B1120] border border-[#29374A] hover:border-[#2585F5] flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openCli(device.id)}
                          title="Open CLI"
                          className="w-7 h-7 rounded bg-[#0B1120] border border-[#29374A] hover:border-[#2585F5] flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
                        >
                          <Terminal className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeDeviceFromRack(device.id)}
                          title="Remove from rack"
                          className="w-7 h-7 rounded bg-[#0B1120] border border-[#29374A] hover:border-[#EF4444] flex items-center justify-center text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="w-11 shrink-0 font-mono text-[10px] text-[#64748B] bg-[#111827] border-l border-[#29374A] flex items-center justify-center tabular-nums">
                      {span}U
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Right panel: Assign slot & unracked devices */}
      <aside className="w-80 bg-[#111827] border-l border-[#29374A] flex flex-col shrink-0 overflow-hidden">
        <div className="p-4 border-b border-[#29374A] space-y-3">
          <h2 className="text-[13px] font-semibold text-[#E5E7EB]">Mount Equipment</h2>
          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-[#94A3B8]">Device</span>
              <select
                value={assignDeviceId}
                onChange={(e) => {
                  setAssignDeviceId(e.target.value);
                  setAssignError('');
                }}
                className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] text-[#E5E7EB] outline-none"
              >
                <option value="">Select unracked device...</option>
                {unrackedDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.hostname} ({d.rackHeightU || 1}U · {d.powerDrawWatts}W)
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-[#94A3B8]">Starting U Position (1–42)</span>
              <input
                type="number"
                min={1}
                max={42}
                value={selectedSlotU}
                onChange={(e) => {
                  setSelectedSlotU(Math.max(1, Math.min(42, Number(e.target.value) || 1)));
                  setAssignError('');
                }}
                className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono text-[#E5E7EB] tabular-nums outline-none"
              />
            </label>
            {assignError && (
              <div className="px-2.5 py-1.5 rounded bg-[#EF4444]/10 border border-[#EF4444]/30 text-[11px] text-[#FCA5A5]">
                {assignError}
              </div>
            )}
            <button
              type="button"
              onClick={handleAssign}
              disabled={unrackedDevices.length === 0}
              className="w-full h-8 rounded bg-[#2585F5] hover:bg-[#1D72D6] disabled:opacity-40 text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Assign to Rack U{selectedSlotU}
            </button>
          </div>
        </div>

        {/* Unracked list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <div className="text-[11.5px] font-semibold text-[#94A3B8] tabular-nums">
            Unracked Devices ({unrackedDevices.length})
          </div>
          {unrackedDevices.length === 0 ? (
            <p className="text-[12px] text-[#64748B] py-4">
              Every device in this project is currently mounted in Rack A1.
            </p>
          ) : (
            unrackedDevices.map((d) => (
              <div
                key={d.id}
                onClick={() => {
                  setAssignDeviceId(d.id);
                  setAssignError('');
                }}
                className={`p-2.5 rounded-md border transition-colors cursor-pointer flex items-center gap-2.5 ${
                  assignDeviceId === d.id
                    ? 'bg-[#2585F5]/12 border-[#2585F5]'
                    : 'bg-[#1B2638] border-[#29374A] hover:border-[#3B4E68]'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${getCategoryAccent(
                    d.category
                  )}`}
                >
                  <DeviceIcon category={d.category} className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-[#E5E7EB] truncate">
                    {d.hostname}
                  </div>
                  <div className="text-[10.5px] text-[#94A3B8] truncate tabular-nums">
                    {d.model} · {d.rackHeightU || 1}U · {d.powerDrawWatts}W
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
