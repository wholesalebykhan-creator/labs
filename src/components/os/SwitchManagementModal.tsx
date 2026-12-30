import { useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Layers,
  Network,
  Pencil,
  Shield,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type { Device } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { buildMacAddressTable } from '../../engine/layer2Engine';
import { evaluateCableStatus, getCableForInterface } from '../../engine/topologyEngine';
import { isValidIPv4 } from '../../engine/ipUtils';

type SwitchTab = 'ports' | 'vlans' | 'mac' | 'lldp' | 'features' | 'mgmt';

export function SwitchManagementModal({ device, embedded }: { device: Device; embedded?: boolean }) {
  const {
    project,
    updateDevice,
    updateInterface,
    addVlan,
    patchDeviceOsProfile,
    openCli,
    openOsDesktop,
    pushToast,
  } = useNetworkStore();

  const [tab, setTab] = useState<SwitchTab>('ports');
  const [newVlanId, setNewVlanId] = useState('');
  const [newVlanName, setNewVlanName] = useState('');
  const [newVlanSubnet, setNewVlanSubnet] = useState('');
  const [mgmtIp, setMgmtIp] = useState(device.interfaces.find((i) => i.ip)?.ip || '');
  const [mgmtGw, setMgmtGw] = useState(device.defaultGateway || '');
  const [lagName, setLagName] = useState('Po1');
  const [lagMembers, setLagMembers] = useState('');

  // Inline edit state for VLANs and LAGs
  const [editingVlanId, setEditingVlanId] = useState<number | null>(null);
  const [editVlanName, setEditVlanName] = useState('');
  const [editVlanSubnet, setEditVlanSubnet] = useState('');
  const [editVlanGw, setEditVlanGw] = useState('');

  const [editingLagId, setEditingLagId] = useState<string | null>(null);
  const [editLagMembers, setEditLagMembers] = useState('');
  const [editLagMode, setEditLagMode] = useState('LACP Active');

  const dataPorts = useMemo(
    () => device.interfaces.filter((i) => i.type !== 'power'),
    [device.interfaces]
  );

  const macTable = useMemo(
    () => buildMacAddressTable(device, project.devices, project.cables),
    [device, project.devices, project.cables]
  );

  const lldpNeighbors = useMemo(() => {
    const rows: Array<{ localPort: string; neighbor: string; remotePort: string; model: string }> = [];
    for (const port of dataPorts) {
      const cable = getCableForInterface(project.cables, device.id, port.id);
      if (!cable) continue;
      const peerId = cable.sourceDeviceId === device.id ? cable.targetDeviceId : cable.sourceDeviceId;
      const peerIfId = cable.sourceDeviceId === device.id ? cable.targetInterfaceId : cable.sourceInterfaceId;
      const peer = project.devices.find((d) => d.id === peerId);
      const peerIf = peer?.interfaces.find((i) => i.id === peerIfId);
      if (peer && peerIf) {
        rows.push({ localPort: port.name, neighbor: peer.hostname, remotePort: peerIf.name, model: peer.model });
      }
    }
    return rows;
  }, [dataPorts, project.cables, project.devices, device.id]);

  const os = device.osProfile || {};
  const poeDisabled = os.poeDisabledPorts || [];
  const portSec = os.portSecurityPorts || {};
  const lags = os.lagGroups || [];

  const tabs: Array<{ id: SwitchTab; label: string; icon: typeof Network }> = [
    { id: 'ports', label: 'Ports & Interfaces', icon: Network },
    { id: 'vlans', label: 'VLANs', icon: Layers },
    { id: 'mac', label: 'MAC Table', icon: Cpu },
    { id: 'lldp', label: 'LLDP / CDP', icon: Activity },
    { id: 'features', label: 'STP / PoE / LAG', icon: Shield },
    { id: 'mgmt', label: 'Management', icon: Zap },
  ];

  return (
    <div className={`${embedded ? 'h-full w-full relative' : 'fixed inset-0 z-50'} bg-black/65 backdrop-blur-sm flex items-center justify-center p-4`}>
      <div className="w-full max-w-6xl h-[86vh] bg-[#0F172A] text-[#E5E7EB] rounded-lg border border-[#29374A] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-12 px-4 bg-[#111827] border-b border-[#29374A] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <Network className="w-4 h-4 text-[#2585F5]" />
            <div>
              <div className="text-[13.5px] font-semibold">{device.hostname} — Switch Management GUI</div>
              <div className="text-[11px] text-[#94A3B8]">
                {device.vendor} {device.model} · Firmware {device.firmwareVersion}
                {device.osProfile?.customOs ? ` · Custom OS: ${device.osProfile.customOs.name}` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                openCli(device.id);
                openOsDesktop(null);
              }}
              className="px-2.5 py-1 rounded bg-[#1B2638] hover:bg-[#2585F5]/25 border border-[#29374A] text-[11.5px] flex items-center gap-1.5 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5 text-[#22C55E]" /> Open CLI
            </button>
            <button
              type="button"
              onClick={() => openOsDesktop(null)}
              className="p-1.5 rounded hover:bg-[#1B2638] text-[#94A3B8] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Nav + Body */}
        <div className="flex-1 flex overflow-hidden">
          <div className="w-48 bg-[#111827] border-r border-[#29374A] p-2 space-y-1 shrink-0">
            {tabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`w-full text-left px-3 py-2 rounded text-[12px] flex items-center gap-2 cursor-pointer ${
                    tab === t.id ? 'bg-[#2585F5] text-white font-medium' : 'text-[#CBD5E1] hover:bg-[#1B2638]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex-1 p-4 overflow-y-auto text-[12px] space-y-4">
            {tab === 'ports' && (
              <>
                <div className="flex flex-wrap gap-1.5 p-3 bg-[#111827] rounded border border-[#29374A]">
                  {dataPorts.map((p) => {
                    const c = getCableForInterface(project.cables, device.id, p.id);
                    const up = Boolean(p.enabled && c && evaluateCableStatus(c, project.devices).up);
                    return (
                      <div
                        key={p.id}
                        title={`${p.name} · ${up ? 'UP' : p.enabled ? 'NO LINK' : 'SHUTDOWN'} · VLAN ${p.vlanId}`}
                        className={`w-10 h-10 rounded border flex flex-col items-center justify-center text-[9.5px] font-mono ${
                          !p.enabled
                            ? 'bg-[#1F2937] border-[#374151] text-[#6B7280]'
                            : up
                            ? 'bg-[#22C55E]/20 border-[#22C55E] text-[#4ADE80]'
                            : 'bg-[#0B1120] border-[#29374A] text-[#94A3B8]'
                        }`}
                      >
                        {p.name.replace(/[^0-9/]/g, '').slice(-3) || p.name.slice(0, 3)}
                      </div>
                    );
                  })}
                </div>

                <div className="border border-[#29374A] rounded overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-[#111827] border-b border-[#29374A] text-[#94A3B8]">
                      <tr>
                        <th className="p-2">Port</th>
                        <th>Status</th>
                        <th>Mode</th>
                        <th>VLAN / Allowed</th>
                        <th>Speed / Duplex</th>
                        <th>PoE</th>
                        <th>Port Sec</th>
                        <th className="p-2 text-right">State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dataPorts.map((p) => {
                        const c = getCableForInterface(project.cables, device.id, p.id);
                        const up = Boolean(p.enabled && c && evaluateCableStatus(c, project.devices).up);
                        const poeOn = !poeDisabled.includes(p.id);
                        const secOn = Boolean(portSec[p.id]?.enabled);
                        return (
                          <tr key={p.id} className="border-b border-[#29374A]/60 hover:bg-[#1B2638]/40">
                            <td className="p-2 font-mono font-medium">{p.name}</td>
                            <td>
                              <span className={!p.enabled ? 'text-[#94A3B8]' : up ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                                {!p.enabled ? 'admin-down' : up ? 'connected' : 'notconnect'}
                              </span>
                            </td>
                            <td>
                              <select
                                value={p.portMode}
                                onChange={(e) =>
                                  updateInterface(device.id, p.id, {
                                    portMode: e.target.value as 'access' | 'trunk' | 'routed',
                                  })
                                }
                                className="bg-[#0B1120] border border-[#29374A] rounded px-1.5 py-0.5 text-[11px]"
                              >
                                <option value="access">access</option>
                                <option value="trunk">trunk</option>
                                <option value="routed">routed</option>
                              </select>
                            </td>
                            <td>
                              <input
                                type="number"
                                value={p.vlanId}
                                onChange={(e) =>
                                  updateInterface(device.id, p.id, { vlanId: Math.max(1, Number(e.target.value) || 1) })
                                }
                                className="w-16 bg-[#0B1120] border border-[#29374A] rounded px-1.5 py-0.5 font-mono text-[11px]"
                              />
                            </td>
                            <td>
                              <div className="flex gap-1">
                                <select
                                  value={p.speedMbps}
                                  onChange={(e) => updateInterface(device.id, p.id, { speedMbps: Number(e.target.value) })}
                                  className="bg-[#0B1120] border border-[#29374A] rounded px-1 py-0.5 text-[10.5px]"
                                >
                                  <option value={100}>100M</option>
                                  <option value={1000}>1G</option>
                                  <option value={10000}>10G</option>
                                </select>
                                <select
                                  value={p.duplex}
                                  onChange={(e) => updateInterface(device.id, p.id, { duplex: e.target.value as 'auto' | 'full' | 'half' })}
                                  className="bg-[#0B1120] border border-[#29374A] rounded px-1 py-0.5 text-[10.5px]"
                                >
                                  <option value="auto">auto</option>
                                  <option value="full">full</option>
                                  <option value="half">half</option>
                                </select>
                              </div>
                            </td>
                            <td>
                              <button
                                type="button"
                                onClick={() =>
                                  patchDeviceOsProfile(device.id, {
                                    poeDisabledPorts: poeOn
                                      ? [...poeDisabled, p.id]
                                      : poeDisabled.filter((x) => x !== p.id),
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded text-[10.5px] cursor-pointer ${poeOn ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#374151] text-[#9CA3AF]'}`}
                              >
                                {poeOn ? 'ON' : 'OFF'}
                              </button>
                            </td>
                            <td>
                              <button
                                type="button"
                                onClick={() =>
                                  patchDeviceOsProfile(device.id, {
                                    portSecurityPorts: {
                                      ...portSec,
                                      [p.id]: { enabled: !secOn, maxMac: portSec[p.id]?.maxMac ?? 2 },
                                    },
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded text-[10.5px] cursor-pointer ${secOn ? 'bg-[#2585F5]/25 text-[#93C5FD]' : 'bg-[#1F2937] text-[#94A3B8]'}`}
                              >
                                {secOn ? 'ON' : 'OFF'}
                              </button>
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() => updateInterface(device.id, p.id, { enabled: !p.enabled })}
                                className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${p.enabled ? 'bg-emerald-600/30 text-emerald-300' : 'bg-rose-600/30 text-rose-300'}`}
                              >
                                {p.enabled ? 'Enabled' : 'Shutdown'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'vlans' && (
              <div className="space-y-4">
                <div className="p-3 bg-[#111827] border border-[#29374A] rounded flex gap-2 flex-wrap">
                  <input value={newVlanId} onChange={(e) => setNewVlanId(e.target.value)} placeholder="VLAN ID (e.g. 80)" className="w-28 px-2 py-1 bg-[#0B1120] border border-[#29374A] rounded font-mono" />
                  <input value={newVlanName} onChange={(e) => setNewVlanName(e.target.value)} placeholder="Name (e.g. CCTV)" className="flex-1 px-2 py-1 bg-[#0B1120] border border-[#29374A] rounded" />
                  <input value={newVlanSubnet} onChange={(e) => setNewVlanSubnet(e.target.value)} placeholder="Subnet (192.168.80.0/24)" className="w-48 px-2 py-1 bg-[#0B1120] border border-[#29374A] rounded font-mono" />
                  <button
                    type="button"
                    onClick={() => {
                      const vid = Number(newVlanId);
                      if (!Number.isInteger(vid) || vid < 1 || vid > 4094) return pushToast('Invalid VLAN ID (1–4094).', 'error');
                      addVlan({
                        id: vid,
                        name: (newVlanName.trim() || `VLAN${vid}`).toUpperCase(),
                        subnet: newVlanSubnet.trim() || `192.168.${vid % 250}.0/24`,
                        gateway: `192.168.${vid % 250}.1`,
                        color: '#38BDF8',
                      });
                      setNewVlanId('');
                      setNewVlanName('');
                      setNewVlanSubnet('');
                      pushToast(`Created VLAN ${vid}`, 'success');
                    }}
                    className="px-3 py-1 bg-[#2585F5] text-white rounded cursor-pointer"
                  >
                    Create VLAN
                  </button>
                </div>
                <table className="w-full text-left border border-[#29374A] rounded overflow-hidden">
                  <thead className="bg-[#111827] border-b border-[#29374A] text-[#94A3B8]">
                    <tr><th className="p-2">VID</th><th>Name</th><th>Subnet</th><th>Gateway</th><th>Assigned Ports</th><th className="p-2 text-right">Actions</th></tr>
                  </thead>
                  <tbody>
                    {project.vlans.map((v) => {
                      const isEditing = editingVlanId === v.id;
                      return (
                        <tr key={v.id} className="border-b border-[#29374A]/60">
                          <td className="p-2 font-mono">{v.id}</td>
                          <td>
                            {isEditing ? (
                              <input value={editVlanName} onChange={(e) => setEditVlanName(e.target.value)} className="px-2 py-0.5 bg-[#0B1120] border border-[#2585F5] rounded text-[11.5px] w-32" />
                            ) : (
                              v.name
                            )}
                          </td>
                          <td className="font-mono text-[#94A3B8]">
                            {isEditing ? (
                              <input value={editVlanSubnet} onChange={(e) => setEditVlanSubnet(e.target.value)} className="px-2 py-0.5 bg-[#0B1120] border border-[#2585F5] rounded font-mono text-[11.5px] w-36 text-white" />
                            ) : (
                              v.subnet
                            )}
                          </td>
                          <td className="font-mono text-[#94A3B8]">
                            {isEditing ? (
                              <input value={editVlanGw} onChange={(e) => setEditVlanGw(e.target.value)} className="px-2 py-0.5 bg-[#0B1120] border border-[#2585F5] rounded font-mono text-[11.5px] w-32 text-white" />
                            ) : (
                              v.gateway || '—'
                            )}
                          </td>
                          <td className="font-mono text-[11px]">{dataPorts.filter((p) => p.vlanId === v.id).map((p) => p.name).join(', ') || '—'}</td>
                          <td className="p-2 text-right whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editVlanGw.trim() && !isValidIPv4(editVlanGw.trim())) {
                                      return pushToast('Invalid gateway IPv4 address.', 'error');
                                    }
                                    addVlan({
                                      ...v,
                                      name: (editVlanName.trim() || v.name).toUpperCase(),
                                      subnet: editVlanSubnet.trim() || v.subnet,
                                      gateway: editVlanGw.trim() || v.gateway,
                                    });
                                    setEditingVlanId(null);
                                    pushToast(`Updated VLAN ${v.id}`, 'success');
                                  }}
                                  className="px-2 py-0.5 bg-[#2585F5] text-white rounded text-[11px] cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingVlanId(null)}
                                  className="px-2 py-0.5 bg-[#1F2937] text-[#CBD5E1] rounded text-[11px] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingVlanId(v.id);
                                  setEditVlanName(v.name);
                                  setEditVlanSubnet(v.subnet);
                                  setEditVlanGw(v.gateway || '');
                                }}
                                className="inline-flex items-center gap-1 text-[#93C5FD] hover:text-white text-[11px] cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'mac' && (
              <table className="w-full text-left border border-[#29374A]">
                <thead className="bg-[#111827] border-b border-[#29374A] text-[#94A3B8]">
                  <tr><th className="p-2">VLAN</th><th>MAC Address</th><th>Type</th><th>Port</th><th>Device</th></tr>
                </thead>
                <tbody>
                  {macTable.map((m, i) => (
                    <tr key={i} className="border-b border-[#29374A]/60 font-mono">
                      <td className="p-2">{m.vlanId}</td>
                      <td>{m.mac}</td>
                      <td>{m.type}</td>
                      <td>{m.port}</td>
                      <td className="font-sans">{m.deviceHostname}</td>
                    </tr>
                  ))}
                  {macTable.length === 0 && <tr><td colSpan={5} className="p-3 text-[#94A3B8]">No dynamic MAC entries learned yet.</td></tr>}
                </tbody>
              </table>
            )}

            {tab === 'lldp' && (
              <table className="w-full text-left border border-[#29374A]">
                <thead className="bg-[#111827] border-b border-[#29374A] text-[#94A3B8]">
                  <tr><th className="p-2">Local Port</th><th>Neighbor Hostname</th><th>Remote Port</th><th>Platform</th></tr>
                </thead>
                <tbody>
                  {lldpNeighbors.map((n, i) => (
                    <tr key={i} className="border-b border-[#29374A]/60">
                      <td className="p-2 font-mono">{n.localPort}</td>
                      <td className="font-medium">{n.neighbor}</td>
                      <td className="font-mono">{n.remotePort}</td>
                      <td className="text-[#94A3B8]">{n.model}</td>
                    </tr>
                  ))}
                  {lldpNeighbors.length === 0 && <tr><td colSpan={4} className="p-3 text-[#94A3B8]">No connected LLDP/CDP neighbors detected.</td></tr>}
                </tbody>
              </table>
            )}

            {tab === 'features' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 bg-[#111827] border border-[#29374A] rounded flex items-center justify-between">
                    <div>
                      <div className="font-semibold">Spanning Tree (RSTP)</div>
                      <div className="text-[11px] text-[#94A3B8]">Loop prevention across trunk links</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patchDeviceOsProfile(device.id, { stpEnabled: os.stpEnabled === false })}
                      className={`px-3 py-1 rounded cursor-pointer ${os.stpEnabled !== false ? 'bg-emerald-600/30 text-emerald-300' : 'bg-slate-700 text-slate-300'}`}
                    >
                      {os.stpEnabled !== false ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                  <div className="p-4 bg-[#111827] border border-[#29374A] rounded flex items-center justify-between">
                    <div>
                      <div className="font-semibold">LLDP Discovery</div>
                      <div className="text-[11px] text-[#94A3B8]">Advertise switch chassis & ports</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patchDeviceOsProfile(device.id, { lldpEnabled: os.lldpEnabled === false })}
                      className={`px-3 py-1 rounded cursor-pointer ${os.lldpEnabled !== false ? 'bg-emerald-600/30 text-emerald-300' : 'bg-slate-700 text-slate-300'}`}
                    >
                      {os.lldpEnabled !== false ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                </div>

                <div className="p-4 bg-[#111827] border border-[#29374A] rounded space-y-2">
                  <div className="font-semibold">Link Aggregation (LAG / EtherChannel)</div>
                  <div className="flex gap-2">
                    <input value={lagName} onChange={(e) => setLagName(e.target.value)} placeholder="Po1" className="w-24 px-2 py-1 bg-[#0B1120] border border-[#29374A] rounded font-mono" />
                    <input value={lagMembers} onChange={(e) => setLagMembers(e.target.value)} placeholder="Members (e.g. Gi0/23, Gi0/24)" className="flex-1 px-2 py-1 bg-[#0B1120] border border-[#29374A] rounded font-mono" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!lagName.trim() || !lagMembers.trim()) return;
                        patchDeviceOsProfile(device.id, {
                          lagGroups: [...lags, { id: lagName.trim(), members: lagMembers.split(',').map((s) => s.trim()).filter(Boolean), mode: 'LACP Active' }],
                        });
                        setLagMembers('');
                        pushToast(`Created LAG ${lagName.trim()}`, 'success');
                      }}
                      className="px-3 py-1 bg-[#2585F5] text-white rounded cursor-pointer"
                    >
                      Add LAG
                    </button>
                  </div>
                  {lags.map((l) => {
                    const isEditing = editingLagId === l.id;
                    return (
                      <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] py-1.5 border-t border-[#29374A]/60">
                        {isEditing ? (
                          <div className="flex flex-1 flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-[#93C5FD]">{l.id}</span>
                            <input
                              value={editLagMembers}
                              onChange={(e) => setEditLagMembers(e.target.value)}
                              placeholder="Gi0/23, Gi0/24"
                              className="flex-1 min-w-[160px] px-2 py-0.5 bg-[#0B1120] border border-[#2585F5] rounded font-mono"
                            />
                            <select
                              value={editLagMode}
                              onChange={(e) => setEditLagMode(e.target.value)}
                              className="px-2 py-0.5 bg-[#0B1120] border border-[#2585F5] rounded"
                            >
                              <option value="LACP Active">LACP Active</option>
                              <option value="LACP Passive">LACP Passive</option>
                              <option value="PAgP Desirable">PAgP Desirable</option>
                              <option value="Static On">Static On</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                patchDeviceOsProfile(device.id, {
                                  lagGroups: lags.map((x) =>
                                    x.id === l.id
                                      ? { ...x, members: editLagMembers.split(',').map((s) => s.trim()).filter(Boolean), mode: editLagMode }
                                      : x
                                  ),
                                });
                                setEditingLagId(null);
                                pushToast(`Updated LAG ${l.id}`, 'success');
                              }}
                              className="px-2 py-0.5 bg-[#2585F5] text-white rounded cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingLagId(null)}
                              className="px-2 py-0.5 bg-[#1F2937] text-[#CBD5E1] rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="font-mono">{l.id}: {l.members.join(', ')} <span className="text-[#94A3B8]">({l.mode})</span></span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLagId(l.id);
                                  setEditLagMembers(l.members.join(', '));
                                  setEditLagMode(l.mode || 'LACP Active');
                                }}
                                className="inline-flex items-center gap-1 text-[#93C5FD] hover:text-white cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => patchDeviceOsProfile(device.id, { lagGroups: lags.filter((x) => x.id !== l.id) })}
                                className="text-rose-400 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'mgmt' && (
              <div className="max-w-md p-4 bg-[#111827] border border-[#29374A] rounded space-y-3">
                <h3 className="text-[14px] font-semibold">Management IP & Default Gateway</h3>
                <label className="block space-y-1">
                  <span className="text-[#94A3B8]">Management IPv4</span>
                  <input value={mgmtIp} onChange={(e) => setMgmtIp(e.target.value)} className="w-full px-2.5 py-1.5 bg-[#0B1120] border border-[#29374A] rounded font-mono" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#94A3B8]">Default Gateway</span>
                  <input value={mgmtGw} onChange={(e) => setMgmtGw(e.target.value)} className="w-full px-2.5 py-1.5 bg-[#0B1120] border border-[#29374A] rounded font-mono" />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (mgmtIp && !isValidIPv4(mgmtIp)) return pushToast('Invalid management IP.', 'error');
                    if (mgmtGw && !isValidIPv4(mgmtGw)) return pushToast('Invalid gateway IP.', 'error');
                    const first = dataPorts[0];
                    if (first && mgmtIp) updateInterface(device.id, first.id, { ip: mgmtIp, cidr: first.cidr ?? 24 });
                    updateDevice(device.id, { defaultGateway: mgmtGw });
                    pushToast('Management settings saved', 'success');
                  }}
                  className="px-4 py-1.5 bg-[#2585F5] text-white rounded cursor-pointer"
                >
                  Save Management IP
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
