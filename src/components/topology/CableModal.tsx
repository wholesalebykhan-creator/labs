import { useEffect, useMemo, useState } from 'react';
import { Cable as CableIcon, X } from 'lucide-react';
import type { CableType } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  getCableColor,
  getCableForInterface,
  getCableLabel,
  validateNewCable,
} from '../../engine/topologyEngine';

const CABLE_TYPES: CableType[] = ['lan', 'wan', 'fiber', 'power', 'vpn'];

export function CableModal() {
  const {
    project,
    cablingSourceId,
    cablingTargetId,
    cancelCablingPair,
    addCable,
  } = useNetworkStore();

  const sourceDevice = project.devices.find((d) => d.id === cablingSourceId);
  const targetDevice = project.devices.find((d) => d.id === cablingTargetId);

  const [cableType, setCableType] = useState<CableType>('lan');
  const [sourceIfId, setSourceIfId] = useState('');
  const [targetIfId, setTargetIfId] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sourceDevice || !targetDevice) return;
    // Smart default cable type
    const hasPower = sourceDevice.category === 'UPS' || targetDevice.category === 'UPS';
    const hasWan = sourceDevice.category === 'ISP ONT' || targetDevice.category === 'ISP ONT';
    const inferred: CableType = hasWan ? 'wan' : hasPower ? 'lan' : 'lan';
    setCableType(inferred);

    const firstFreeSrc = sourceDevice.interfaces.find(
      (i) => i.type !== 'power' && !getCableForInterface(project.cables, sourceDevice.id, i.id)
    );
    const firstFreeDst = targetDevice.interfaces.find(
      (i) => i.type !== 'power' && !getCableForInterface(project.cables, targetDevice.id, i.id)
    );
    setSourceIfId(firstFreeSrc?.id || sourceDevice.interfaces[0]?.id || '');
    setTargetIfId(firstFreeDst?.id || targetDevice.interfaces[0]?.id || '');
    setLabel('');
    setError('');
  }, [sourceDevice, targetDevice, project.cables]);

  const validation = useMemo(() => {
    if (!sourceDevice || !targetDevice || !sourceIfId || !targetIfId) {
      return { valid: false, error: 'Select both interfaces.' };
    }
    return validateNewCable(
      project.cables,
      project.devices,
      sourceDevice.id,
      sourceIfId,
      targetDevice.id,
      targetIfId,
      cableType
    );
  }, [project.cables, project.devices, sourceDevice, targetDevice, sourceIfId, targetIfId, cableType]);

  if (!sourceDevice || !targetDevice) return null;

  const handleConfirm = () => {
    const res = addCable(sourceDevice.id, sourceIfId, targetDevice.id, targetIfId, cableType, label.trim() || undefined);
    if (!res.ok) {
      setError(res.error || 'Invalid cable connection.');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div className="w-full max-w-md bg-[#1B2638] border border-[#29374A] rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#29374A] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#E5E7EB]">
            <CableIcon className="w-4 h-4 text-[#2585F5]" />
            Connect Physical Cable
          </div>
          <button
            type="button"
            onClick={cancelCablingPair}
            className="text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Cable Type */}
          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-1.5">
              Cable Type
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {CABLE_TYPES.map((t) => {
                const active = cableType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setCableType(t);
                      setError('');
                    }}
                    className={`px-2.5 py-1.5 rounded text-[11.5px] font-medium border flex items-center gap-1.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0B1120] border-[#2585F5] text-[#E5E7EB]'
                        : 'bg-[#111827] border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: getCableColor(t) }}
                    />
                    <span className="truncate">{getCableLabel(t).split(' ')[0]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Source Device Port */}
          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-1">
              Source: <span className="text-[#E5E7EB]">{sourceDevice.hostname}</span>
            </label>
            <select
              value={sourceIfId}
              onChange={(e) => {
                setSourceIfId(e.target.value);
                setError('');
              }}
              className="w-full h-9 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] font-mono text-[#E5E7EB] outline-none"
            >
              {sourceDevice.interfaces.map((iface) => {
                const occupied = getCableForInterface(project.cables, sourceDevice.id, iface.id);
                return (
                  <option key={iface.id} value={iface.id}>
                    {iface.name} ({iface.type}
                    {sourceDevice.category !== 'Laptop' && sourceDevice.category !== 'PC' ? ` · VLAN ${iface.vlanId}` : ''}){occupied ? ' [IN USE]' : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Target Device Port */}
          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-1">
              Destination: <span className="text-[#E5E7EB]">{targetDevice.hostname}</span>
            </label>
            <select
              value={targetIfId}
              onChange={(e) => {
                setTargetIfId(e.target.value);
                setError('');
              }}
              className="w-full h-9 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] font-mono text-[#E5E7EB] outline-none"
            >
              {targetDevice.interfaces.map((iface) => {
                const occupied = getCableForInterface(project.cables, targetDevice.id, iface.id);
                return (
                  <option key={iface.id} value={iface.id}>
                    {iface.name} ({iface.type}
                    {targetDevice.category !== 'Laptop' && targetDevice.category !== 'PC' ? ` · VLAN ${iface.vlanId}` : ''}){occupied ? ' [IN USE]' : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Optional label */}
          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-1">
              Label (optional)
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. 10G Trunk, VLAN 40, Backup Feed"
              className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
            />
          </div>

          {(error || !validation.valid) && (
            <div className="px-3 py-2 rounded bg-[#EF4444]/10 border border-[#EF4444]/30 text-[11.5px] text-[#FCA5A5]">
              {error || validation.error}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[#29374A] flex items-center justify-end gap-2 bg-[#111827]/60">
          <button
            type="button"
            onClick={cancelCablingPair}
            className="h-8 px-3 rounded border border-[#29374A] text-[12px] text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!validation.valid}
            className="h-8 px-3.5 rounded bg-[#2585F5] hover:bg-[#1D72D6] disabled:opacity-40 disabled:cursor-not-allowed text-[12px] font-medium text-white cursor-pointer"
          >
            Confirm Connection
          </button>
        </div>
      </div>
    </div>
  );
}
