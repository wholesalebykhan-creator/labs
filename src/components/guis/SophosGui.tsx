import { useMemo, useState } from 'react';
import {
  Activity,
  Download,
  FileText,
  Gauge,
  Plus,
  Power,
  RotateCw,
  Settings,
  Shield,
  Sliders,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  createDefaultSecurityProfiles,
  createDefaultVpnTunnels,
  createDefaultZones,
} from '../../engine/firewallEngine';
import { getEffectiveRoutes } from '../../engine/routingEngine';
import { exportProjectJson } from '../../engine/persistenceEngine';
import { isValidIPv4 } from '../../engine/ipUtils';
import type { Device, FirewallPolicy } from '../../types/network';

type SophosSection =
  | 'control'
  | 'monitor'
  | 'protect'
  | 'configure'
  | 'system'
  | 'admin'
  | 'backup'
  | 'logs';

const SOPHOS_NAV: Array<{ id: SophosSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'control', label: 'Control Center', icon: Gauge },
  { id: 'monitor', label: 'Monitor & Analyze', icon: Activity },
  { id: 'protect', label: 'Protect', icon: Shield },
  { id: 'configure', label: 'Configure', icon: Sliders },
  { id: 'system', label: 'System', icon: Settings },
  { id: 'admin', label: 'Administration', icon: UserCheck },
  { id: 'backup', label: 'Backup & Firmware', icon: Download },
  { id: 'logs', label: 'Log Viewer', icon: FileText },
];

export function SophosGui({ device }: { device: Device }) {
  const {
    project,
    events,
    updateInterface,
    toggleService,
    addFirewallPolicy,
    updateFirewallPolicy,
    deleteFirewallPolicy,
    updateSecurityProfile,
    saveVpnTunnel,
    rebootDevice,
    setDevicePower,
    pushToast,
  } = useNetworkStore();

  const [section, setSection] = useState<SophosSection>('control');
  const [protectTab, setProtectTab] = useState<'rules' | 'nat' | 'web' | 'app' | 'ips' | 'webserver' | 'email' | 'wireless'>('rules');
  const [cfgTab, setCfgTab] = useState<'interfaces' | 'zones' | 'dhcp' | 'dns' | 'routing' | 'vpn' | 'wireless'>('interfaces');
  const [ruleName, setRuleName] = useState('Block-Guest-to-ERP');
  const [ruleSrc, setRuleSrc] = useState('192.168.50.0/24');
  const [ruleDst, setRuleDst] = useState('192.168.40.0/24');
  const [ruleAction, setRuleAction] = useState<FirewallPolicy['action']>('deny');

  const zones = useMemo(() => device.zones || createDefaultZones(device), [device]);
  const profiles = useMemo(() => device.securityProfiles || createDefaultSecurityProfiles(), [device.securityProfiles]);
  const vpnTunnels = useMemo(() => device.vpnTunnels || createDefaultVpnTunnels(device), [device]);
  const routes = getEffectiveRoutes(device);
  const upIfs = device.interfaces.filter((i) => i.enabled).length;
  const activeRules = device.firewallPolicies.filter((p) => p.enabled).length;
  const vpnUp = vpnTunnels.filter((t) => t.status === 'up').length;
  const blockedCount = device.firewallPolicies.filter((p) => p.action !== 'allow').reduce((s, p) => s + (p.hitCount || 0), 0);

  const handleAddRule = () => {
    addFirewallPolicy(device.id, {
      name: ruleName.trim() || 'Sophos-Rule',
      sourceZone: 'LAN',
      destinationZone: 'WAN',
      sourceCidr: ruleSrc.trim() || '0.0.0.0/0',
      destinationCidr: ruleDst.trim() || '0.0.0.0/0',
      protocol: 'ANY',
      service: 'ALL',
      action: ruleAction,
      nat: ruleAction === 'allow',
      log: true,
      enabled: true,
    });
  };

  return (
    <div className="flex flex-1 min-h-0 bg-[#0B1120] text-[#E5E7EB] overflow-hidden">
      {/* Sophos Blue/Slate Sidebar */}
      <aside className="w-52 bg-[#0F1B2D] border-r border-[#29374A] flex flex-col shrink-0 overflow-y-auto">
        <div className="px-3.5 py-3 border-b border-[#29374A] bg-[#0B3D6B]/40">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-[#00AEEF] text-[#0B1120] font-bold text-[12px] flex items-center justify-center shrink-0">
              S
            </div>
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-white truncate">Sophos Firewall</div>
              <div className="text-[10px] text-[#93C5FD] truncate font-mono">{device.model} · :4444</div>
            </div>
          </div>
        </div>

        <nav className="py-2 flex-1 space-y-0.5 px-1.5">
          {SOPHOS_NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full px-2.5 py-2 rounded text-[12px] flex items-center gap-2 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00AEEF]/20 text-[#38BDF8] font-medium'
                    : 'text-[#CBD5E1] hover:bg-[#1B2638]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-[#29374A] text-[10px] text-[#64748B] font-mono">
          {device.firmwareVersion} · HTTPS:4444
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {section === 'control' && (
          <div className="space-y-4 max-w-6xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold">Control Center — {device.hostname}</h2>
                <p className="text-[11.5px] text-[#94A3B8]">
                  Sophos XGS WebAdmin (Simulated Port 4444) · {device.serialNumber}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => rebootDevice(device.id)} className="h-7 px-2.5 rounded bg-[#1B2638] border border-[#29374A] text-[11px] flex items-center gap-1 cursor-pointer">
                  <RotateCw className="w-3 h-3" /> Reboot
                </button>
                <button type="button" onClick={() => setDevicePower(device.id, 'off')} className="h-7 px-2.5 rounded bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#FCA5A5] text-[11px] flex items-center gap-1 cursor-pointer">
                  <Power className="w-3 h-3" /> Shutdown
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <Metric title="System Health" value={device.powerState === 'on' ? 'Healthy' : 'Offline'} accent={device.powerState === 'on' ? '#22C55E' : '#EF4444'} />
              <Metric title="Interfaces Up" value={`${upIfs} / ${device.interfaces.length}`} accent="#38BDF8" />
              <Metric title="Active Rules" value={String(activeRules)} accent="#E5E7EB" />
              <Metric title="VPN Tunnels Up" value={`${vpnUp} / ${vpnTunnels.length}`} accent={vpnUp > 0 ? '#22C55E' : '#F59E0B'} />
              <Metric title="CPU Load" value={`${14 + activeRules * 3}%`} accent="#2585F5" />
              <Metric title="Memory Load" value={`${38 + device.interfaces.length * 2}%`} accent="#A78BFA" />
              <Metric title="Blocked Hits" value={String(blockedCount)} accent={blockedCount > 0 ? '#F59E0B' : '#22C55E'} />
              <Metric title="Alerts" value={String(events.filter((e) => e.severity === 'error' || e.severity === 'warning').length)} accent="#F59E0B" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-2">
                <div className="text-[12.5px] font-semibold">Traffic Insight</div>
                <svg viewBox="0 0 260 64" className="w-full h-16 rounded bg-[#0B1120] border border-[#29374A]/60">
                  <polyline fill="none" stroke="#00AEEF" strokeWidth="2" points="0,48 40,38 80,44 120,24 160,29 200,18 240,22 260,16" />
                  <polyline fill="none" stroke="#22C55E" strokeWidth="1.6" points="0,56 40,51 80,49 120,42 160,44 200,34 240,36 260,30" />
                </svg>
                <div className="flex justify-between text-[11px] text-[#94A3B8] font-mono">
                  <span>Allowed: 62.4 Mbps</span>
                  <span>ATP/IPS: Active</span>
                </div>
              </div>
              <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-2">
                <div className="text-[12.5px] font-semibold">User &amp; Device Insights</div>
                <div className="text-[12px] text-[#CBD5E1] space-y-1">
                  <div>Discovered Topology Hosts: <span className="font-mono text-[#38BDF8] tabular-nums">{project.devices.length}</span></div>
                  <div>Active Security Profiles: <span className="font-mono text-[#22C55E] tabular-nums">{profiles.filter((p) => p.enabled).length}</span></div>
                  <div>Threat Response: <span className="text-[#22C55E]">Synchronized Security Green</span></div>
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'monitor' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Monitor &amp; Analyze</h2>
            <TableCard
              title="Live Firewall Connections &amp; Hit Counters"
              headers={['Rule', 'Source', 'Destination', 'Service', 'Action', 'Hits']}
              rows={device.firewallPolicies.map((p) => [p.name, p.sourceCidr, p.destinationCidr, p.service, p.action.toUpperCase(), String(p.hitCount ?? 0)])}
            />
            <TableCard
              title="Application &amp; Web Activity"
              headers={['Profile', 'Mode', 'Categories', 'Hits', 'Status']}
              rows={profiles.map((sp) => [sp.name, sp.mode, sp.blockedCategories.join(', '), String(sp.hitCount), sp.enabled ? 'Enabled' : 'Disabled'])}
            />
          </div>
        )}

        {section === 'protect' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Protect (Shared Firewall Policy Engine)</h2>
            <div className="flex flex-wrap gap-1">
              {([
                ['rules', 'Firewall Rules'],
                ['nat', 'NAT Rules'],
                ['web', 'Web Protection'],
                ['app', 'App Control'],
                ['ips', 'IPS'],
                ['webserver', 'Web Server'],
                ['email', 'Email'],
                ['wireless', 'Wireless'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setProtectTab(id)}
                  className={`px-3 py-1 rounded text-[12px] cursor-pointer ${
                    protectTab === id ? 'bg-[#00AEEF] text-[#0B1120] font-semibold' : 'bg-[#1B2638] text-[#94A3B8]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {protectTab === 'rules' && (
              <div className="space-y-3">
                <div className="p-3 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-wrap gap-2 items-center">
                  <input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Rule Name" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] w-44" />
                  <input value={ruleSrc} onChange={(e) => setRuleSrc(e.target.value)} placeholder="Source CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-36" />
                  <input value={ruleDst} onChange={(e) => setRuleDst(e.target.value)} placeholder="Dest CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-36" />
                  <select value={ruleAction} onChange={(e) => setRuleAction(e.target.value as FirewallPolicy['action'])} className="h-8 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[12px]">
                    <option value="allow">Accept</option>
                    <option value="deny">Drop (Deny)</option>
                    <option value="reject">Reject</option>
                  </select>
                  <button type="button" onClick={handleAddRule} className="h-8 px-3 rounded bg-[#00AEEF] text-[#0B1120] text-[12px] font-semibold flex items-center gap-1 cursor-pointer">
                    <Plus className="w-3.5 h-3.5" /> Add Rule
                  </button>
                </div>

                <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px]">
                      <tr><th className="py-2 px-3">Name</th><th className="py-2 px-3">Source</th><th className="py-2 px-3">Dest</th><th className="py-2 px-3">Action</th><th className="py-2 px-3">Hits</th><th className="py-2 px-3">Status</th><th className="py-2 px-3" /></tr>
                    </thead>
                    <tbody className="divide-y divide-[#29374A]/60">
                      {device.firewallPolicies.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 px-3 font-semibold">{p.name}</td>
                          <td className="py-2 px-3 font-mono">{p.sourceCidr}</td>
                          <td className="py-2 px-3 font-mono">{p.destinationCidr}</td>
                          <td className="py-2 px-3 uppercase font-semibold">
                            <span className={p.action === 'allow' ? 'text-[#22C55E]' : 'text-[#EF4444]'}>{p.action}</span>
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-[#38BDF8]">{p.hitCount ?? 0}</td>
                          <td className="py-2 px-3">
                            <button type="button" onClick={() => updateFirewallPolicy(device.id, p.id, { enabled: !p.enabled })} className="text-[11px] underline cursor-pointer">
                              {p.enabled ? 'ON' : 'OFF'}
                            </button>
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button type="button" onClick={() => deleteFirewallPolicy(device.id, p.id)} className="text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {protectTab === 'nat' && (
              <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-semibold">Outbound Masquerade (SNAT)</div>
                  <div className="text-[12px] text-[#94A3B8]">Controls NAT translation for outbound WAN traffic.</div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleService(device.id, 'NAT', !device.services.some((s) => s.name === 'NAT' && s.enabled))}
                  className={`h-8 px-3 rounded text-[12px] font-semibold cursor-pointer ${
                    device.services.some((s) => s.name === 'NAT' && s.enabled) ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#EF4444]/20 text-[#FCA5A5]'
                  }`}
                >
                  {device.services.some((s) => s.name === 'NAT' && s.enabled) ? 'NAT Active' : 'NAT Disabled'}
                </button>
              </div>
            )}

            {protectTab !== 'rules' && protectTab !== 'nat' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {profiles.map((sp) => (
                  <div key={sp.id} className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-semibold">{sp.name}</div>
                      <div className="text-[11.5px] text-[#94A3B8]">{sp.details}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateSecurityProfile(device.id, sp.id, { enabled: !sp.enabled })}
                      className={`h-7 px-3 rounded text-[11px] font-medium shrink-0 cursor-pointer ${
                        sp.enabled ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#29374A] text-[#94A3B8]'
                      }`}
                    >
                      {sp.enabled ? 'On' : 'Off'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'configure' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Configure</h2>
            <div className="flex flex-wrap gap-1">
              {(['interfaces', 'zones', 'dhcp', 'dns', 'routing', 'vpn', 'wireless'] as const).map((t) => (
                <button key={t} type="button" onClick={() => setCfgTab(t)} className={`px-3 py-1 rounded text-[12px] capitalize cursor-pointer ${cfgTab === t ? 'bg-[#00AEEF] text-[#0B1120] font-semibold' : 'bg-[#1B2638] text-[#94A3B8]'}`}>
                  {t}
                </button>
              ))}
            </div>
            {cfgTab === 'interfaces' && (
              <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px]">
                    <tr><th className="py-2 px-3">Port</th><th className="py-2 px-3">IPv4 Address</th><th className="py-2 px-3">CIDR</th><th className="py-2 px-3">VLAN</th><th className="py-2 px-3">State</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A]/60">
                    {device.interfaces.filter((i) => i.type !== 'power').map((i) => (
                      <tr key={i.id}>
                        <td className="py-2 px-3 font-mono font-semibold">{i.name}</td>
                        <td className="py-2 px-3">
                          <input
                            key={`${i.id}-${i.ip || ''}`}
                            defaultValue={i.ip || ''}
                            placeholder="Unassigned"
                            onBlur={(e) => {
                              const val = e.target.value.trim();
                              if (val && !isValidIPv4(val)) {
                                pushToast(`Invalid IPv4 address for ${i.name}`, 'error');
                                e.target.value = i.ip || '';
                                return;
                              }
                              updateInterface(device.id, i.id, { ip: val || undefined });
                            }}
                            className="h-7 w-36 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#38BDF8] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            key={`${i.id}-cidr-${i.cidr ?? 24}`}
                            type="number"
                            min={1}
                            max={32}
                            defaultValue={i.cidr ?? 24}
                            onBlur={(e) => {
                              const c = Number(e.target.value);
                              if (c >= 1 && c <= 32) updateInterface(device.id, i.id, { cidr: c });
                            }}
                            className="h-7 w-16 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#E5E7EB] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            key={`${i.id}-vlan-${i.vlanId}`}
                            type="number"
                            min={1}
                            max={4094}
                            defaultValue={i.vlanId}
                            onBlur={(e) => {
                              const v = Number(e.target.value);
                              if (v >= 1 && v <= 4094) updateInterface(device.id, i.id, { vlanId: v });
                            }}
                            className="h-7 w-16 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#E5E7EB] outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <button type="button" onClick={() => updateInterface(device.id, i.id, { enabled: !i.enabled })} className="text-[11px] underline cursor-pointer">
                            {i.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {cfgTab === 'zones' && (
              <TableCard title="Security Zones" headers={['Zone', 'Type', 'Interfaces', 'Description']} rows={zones.map((z) => [z.name, z.type, z.interfaces.join(', ') || '—', z.description])} />
            )}
            {cfgTab === 'dhcp' && (
              <ServiceToggleCard title="DHCP Server" desc="Assign IPv4 leases across LAN interfaces." enabled={device.services.some((s) => s.name === 'DHCP' && s.enabled)} onToggle={() => toggleService(device.id, 'DHCP', !device.services.some((s) => s.name === 'DHCP' && s.enabled))} />
            )}
            {cfgTab === 'dns' && (
              <ServiceToggleCard title="DNS Forwarder" desc="Resolve internal and external hostnames." enabled={device.services.some((s) => s.name === 'DNS' && s.enabled)} onToggle={() => toggleService(device.id, 'DNS', !device.services.some((s) => s.name === 'DNS' && s.enabled))} />
            )}
            {cfgTab === 'routing' && (
              <TableCard title="Routing Table" headers={['Destination', 'Next Hop', 'Interface', 'Type']} rows={routes.map((r) => [r.destination, r.nextHop, r.interfaceName, r.sourceType])} />
            )}
            {cfgTab === 'vpn' && (
              <div className="space-y-3">
                <ServiceToggleCard title="Site-to-Site &amp; SSL VPN" desc="Controls active IPsec/SSL tunnels." enabled={device.services.some((s) => s.name === 'VPN' && s.enabled)} onToggle={() => toggleService(device.id, 'VPN', !device.services.some((s) => s.name === 'VPN' && s.enabled))} />
                {vpnTunnels.map((t) => (
                  <div key={t.id} className="p-3 rounded-lg bg-[#1B2638] border border-[#29374A] flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-semibold">{t.name} <span className={`ml-2 text-[11px] ${t.status === 'up' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>{t.status.toUpperCase()}</span></div>
                      <div className="text-[11px] font-mono text-[#94A3B8]">Peer {t.peerAddress} · {t.remoteNetworks.join(', ')}</div>
                    </div>
                    <button type="button" onClick={() => saveVpnTunnel(device.id, { ...t, enabled: !t.enabled })} className="h-7 px-3 rounded bg-[#111827] border border-[#29374A] text-[11px] cursor-pointer">
                      {t.enabled ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {cfgTab === 'wireless' && (
              <TableCard title="Managed Access Points" headers={['Hostname', 'Model', 'Power']} rows={project.devices.filter((d) => d.category === 'Wireless AP').map((a) => [a.hostname, a.model, a.powerState.toUpperCase()])} />
            )}
          </div>
        )}

        {(section === 'system' || section === 'admin' || section === 'backup') && (
          <div className="space-y-4 max-w-4xl">
            <h2 className="text-[17px] font-semibold capitalize">{section === 'backup' ? 'Backup & Firmware' : section === 'admin' ? 'Administration' : 'System'}</h2>
            <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-2 text-[12.5px]">
              <div>Hostname: <span className="font-mono text-[#E5E7EB]">{device.hostname}</span></div>
              <div>Model: <span className="font-mono text-[#E5E7EB]">{device.model}</span></div>
              <div>Firmware: <span className="font-mono text-[#38BDF8]">{device.firmwareVersion}</span></div>
              <div>WebAdmin Port: <span className="font-mono text-[#22C55E]">HTTPS 4444 (Simulated)</span></div>
              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    exportProjectJson(project);
                    pushToast('Exported Sophos backup JSON', 'success');
                  }}
                  className="h-8 px-3 rounded bg-[#00AEEF] text-[#0B1120] font-semibold text-[12px] cursor-pointer"
                >
                  Download Backup
                </button>
                <button type="button" onClick={() => rebootDevice(device.id)} className="h-8 px-3 rounded bg-[#111827] border border-[#29374A] text-[12px] cursor-pointer">
                  Reboot Appliance
                </button>
              </div>
            </div>
          </div>
        )}

        {section === 'logs' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Log Viewer</h2>
            <TableCard
              title="Centralized Appliance Events"
              headers={['Time', 'Category', 'Protocol', 'Source', 'Dest', 'Description']}
              rows={events.slice(0, 35).map((e) => [e.timestamp, e.category || 'System', e.protocol, e.sourceIp || '-', e.destinationIp || '-', e.summary])}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function Metric({ title, value, accent }: { title: string; value: string; accent: string }) {
  return (
    <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#29374A]">
      <div className="text-[11px] text-[#94A3B8]">{title}</div>
      <div className="text-[18px] font-semibold font-mono tabular-nums mt-0.5" style={{ color: accent }}>
        {value}
      </div>
    </div>
  );
}

function ServiceToggleCard({ title, desc, enabled, onToggle }: { title: string; desc: string; enabled: boolean; onToggle: () => void }) {
  return (
    <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex items-center justify-between gap-3">
      <div>
        <div className="text-[13px] font-semibold">{title}</div>
        <div className="text-[12px] text-[#94A3B8]">{desc}</div>
      </div>
      <button type="button" onClick={onToggle} className={`h-8 px-3.5 rounded text-[12px] font-semibold cursor-pointer ${enabled ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#EF4444]/20 text-[#FCA5A5]'}`}>
        {enabled ? 'Enabled' : 'Disabled'}
      </button>
    </div>
  );
}

function TableCard({ title, headers, rows }: { title: string; headers: string[]; rows: string[][] }) {
  return (
    <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
      <div className="px-3.5 py-2 bg-[#1B2638] border-b border-[#29374A] text-[12px] font-semibold">{title}</div>
      <table className="w-full text-left text-[11.5px] border-collapse">
        <thead className="bg-[#1B2638]/50 text-[#94A3B8] text-[10.5px]">
          <tr>{headers.map((h) => <th key={h} className="py-2 px-3">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-[#29374A]/60">
          {rows.length === 0 ? (
            <tr><td colSpan={headers.length} className="py-5 text-center text-[#64748B]">No data.</td></tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i}>{r.map((c, ci) => <td key={ci} className="py-2 px-3 text-[#CBD5E1]">{c}</td>)}</tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
