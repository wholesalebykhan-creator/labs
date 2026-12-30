import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FileText,
  LayoutDashboard,
  Lock,
  Network,
  Pencil,
  Plus,
  Power,
  RotateCw,
  Settings,
  Shield,
  Trash2,
  Users,
  Wifi,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  createDefaultFirewallObjects,
  createDefaultPolicyRoutes,
  createDefaultSecurityProfiles,
  createDefaultUsers,
  createDefaultVpnTunnels,
} from '../../engine/firewallEngine';
import { evaluateCableStatus, getCableForInterface } from '../../engine/topologyEngine';
import { getEffectiveRoutes } from '../../engine/routingEngine';
import { exportProjectJson } from '../../engine/persistenceEngine';
import { cidrToMask, getNetworkAddress, isValidIPv4 } from '../../engine/ipUtils';
import type { Device, DhcpServerConfig, FirewallPolicy, NetworkInterface, VpnTunnelConfig } from '../../types/network';

type FgSection =
  | 'dashboard'
  | 'network'
  | 'policy'
  | 'profiles'
  | 'vpn'
  | 'users'
  | 'wifi'
  | 'logs'
  | 'monitor'
  | 'system';

const FG_NAV: Array<{ id: FgSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'network', label: 'Network', icon: Network },
  { id: 'policy', label: 'Policy & Objects', icon: Shield },
  { id: 'profiles', label: 'Security Profiles', icon: Lock },
  { id: 'vpn', label: 'VPN', icon: Lock },
  { id: 'users', label: 'User & Device', icon: Users },
  { id: 'wifi', label: 'WiFi & Switch Controller', icon: Wifi },
  { id: 'logs', label: 'Log & Report', icon: FileText },
  { id: 'monitor', label: 'Monitor', icon: Activity },
  { id: 'system', label: 'System', icon: Settings },
];

export function FortiGateGui({ device }: { device: Device }) {
  const {
    project,
    events,
    updateInterface,
    addVirtualInterface,
    deleteVirtualInterface,
    addVlan,
    toggleService,
    addRoute,
    deleteRoute,
    addFirewallPolicy,
    updateFirewallPolicy,
    deleteFirewallPolicy,
    duplicateFirewallPolicy,
    reorderFirewallPolicy,
    upsertFirewallAddress,
    updateSecurityProfile,
    saveVpnTunnel,
    deleteVpnTunnel,
    rebootDevice,
    setDevicePower,
    updateDevice,
    pushToast,
  } = useNetworkStore();

  const [section, setSection] = useState<FgSection>('dashboard');
  const [netTab, setNetTab] = useState<'interfaces' | 'vlans' | 'routes' | 'policyRoutes' | 'dhcp' | 'dns' | 'sdwan'>('interfaces');
  const [polTab, setPolTab] = useState<'policies' | 'addresses' | 'addrGroups' | 'services' | 'svcGroups' | 'vips' | 'pools' | 'schedules'>('policies');
  const [logTab, setLogTab] = useState<'all' | 'Firewall' | 'VPN' | 'Security' | 'System'>('all');
  const [monTab, setMonTab] = useState<'routing' | 'sessions' | 'interfaces' | 'vpn' | 'dhcp'>('routing');
  const [showWidgets, setShowWidgets] = useState({ network: true, security: true, vpn: true, license: true });

  // Policy form
  const [polFormOpen, setPolFormOpen] = useState(false);
  const [polName, setPolName] = useState('Block-Test-ICMP');
  const [polSrcIn, setPolSrcIn] = useState(device.interfaces[0]?.name || 'x1');
  const [polDstOut, setPolDstOut] = useState('wan1');
  const [polSrcCidr, setPolSrcCidr] = useState('192.168.20.0/24');
  const [polDstCidr, setPolDstCidr] = useState('192.168.40.10/32');
  const [polService, setPolService] = useState('ALL');
  const [polAction, setPolAction] = useState<FirewallPolicy['action']>('deny');
  const [polNat, setPolNat] = useState(false);

  // Route form
  const [rtDest, setRtDest] = useState('10.50.0.0/24');
  const [rtNext, setRtNext] = useState('203.0.113.1');
  const [rtIface, setRtIface] = useState('wan1');

  // VLAN interface form
  const [vlanFormOpen, setVlanFormOpen] = useState(false);
  const [newVlanName, setNewVlanName] = useState('vlan80');
  const [newVlanId, setNewVlanId] = useState('80');
  const [newVlanIp, setNewVlanIp] = useState('192.168.80.1');
  const [newVlanCidr, setNewVlanCidr] = useState('24');
  const [newVlanParent, setNewVlanParent] = useState(
    device.interfaces.find((i) => i.type !== 'power' && i.type !== 'virtual' && i.type !== 'wan')?.name || 'x1'
  );
  const [newVlanDesc, setNewVlanDesc] = useState('Guest / New VLAN');

  // DHCP server scope form
  const [dhcpFormOpen, setDhcpFormOpen] = useState(false);
  const [dhcpIface, setDhcpIface] = useState(
    device.interfaces.find((i) => i.type === 'virtual')?.name || device.interfaces.find((i) => i.type !== 'power')?.name || 'vlan20'
  );
  const [dhcpVlanId, setDhcpVlanId] = useState('80');
  const [dhcpGateway, setDhcpGateway] = useState('192.168.80.1');
  const [dhcpNetmask, setDhcpNetmask] = useState('255.255.255.0');
  const [dhcpStart, setDhcpStart] = useState('192.168.80.10');
  const [dhcpEnd, setDhcpEnd] = useState('192.168.80.100');
  const [dhcpDns, setDhcpDns] = useState(device.dnsServer || '8.8.8.8');
  const [dhcpLease, setDhcpLease] = useState('24');

  // Edit interface IP form
  const [editingIfaceId, setEditingIfaceId] = useState<string | null>(null);
  const [editIp, setEditIp] = useState('');
  const [editCidr, setEditCidr] = useState('24');
  const [editRole, setEditRole] = useState<'WAN' | 'LAN' | 'DMZ' | 'MGMT' | 'Undefined'>('LAN');
  const [editVlanId, setEditVlanId] = useState('1');
  const [editAlias, setEditAlias] = useState('');
  const [editAllowAccess, setEditAllowAccess] = useState<string[]>(['ping', 'https', 'ssh']);

  // Address object form
  const [addrFormOpen, setAddrFormOpen] = useState(false);
  const [addrName, setAddrName] = useState('VLAN80-Subnet');
  const [addrType, setAddrType] = useState<'subnet' | 'host' | 'fqdn'>('subnet');
  const [addrValue, setAddrValue] = useState('192.168.80.0/24');

  // VPN form
  const [vpnName, setVpnName] = useState('Branch-IPsec-02');
  const [vpnPeer, setVpnPeer] = useState('198.51.100.2');
  const [vpnLocal, setVpnLocal] = useState('192.168.40.0/24');
  const [vpnRemote, setVpnRemote] = useState('10.20.0.0/24');

  const objects = useMemo(() => device.firewallObjects || createDefaultFirewallObjects(), [device.firewallObjects]);
  const profiles = useMemo(() => device.securityProfiles || createDefaultSecurityProfiles(), [device.securityProfiles]);
  const vpnTunnels = useMemo(() => device.vpnTunnels || createDefaultVpnTunnels(device), [device]);
  const userStore = useMemo(() => ({
    users: device.users || createDefaultUsers().users,
    groups: device.userGroups || createDefaultUsers().groups,
  }), [device.users, device.userGroups]);
  const policyRoutes = useMemo(() => device.policyRoutes || createDefaultPolicyRoutes(), [device.policyRoutes]);

  const effectiveRoutes = getEffectiveRoutes(device);
  const upInterfaces = device.interfaces.filter((i) => i.enabled).length;
  const activeVpnCount = vpnTunnels.filter((t) => t.status === 'up').length;
  const totalHits = device.firewallPolicies.reduce((s, p) => s + (p.hitCount || 0), 0);
  const blockedHits = device.firewallPolicies
    .filter((p) => p.action !== 'allow')
    .reduce((s, p) => s + (p.hitCount || 0), 0);
  const cpuPct = Math.min(92, 12 + device.firewallPolicies.filter((p) => p.enabled).length * 4 + activeVpnCount * 6);
  const memPct = Math.min(88, 34 + device.interfaces.length * 2 + profiles.filter((p) => p.enabled).length * 3);
  const uptimeHours = Math.floor(device.uptimeSeconds / 3600);
  const uptimeStr = `${Math.floor(uptimeHours / 24)}d ${uptimeHours % 24}h`;

  const managedSwitches = project.devices.filter((d) => d.category === 'Switch');
  const managedAps = project.devices.filter((d) => d.category === 'Wireless AP');
  const wirelessClients = project.devices.filter((d) => d.category === 'Laptop');

  const handleCreatePolicy = () => {
    addFirewallPolicy(device.id, {
      name: polName.trim() || 'New-Policy',
      sourceZone: polSrcIn,
      destinationZone: polDstOut,
      incomingInterface: polSrcIn,
      outgoingInterface: polDstOut,
      sourceCidr: polSrcCidr.trim() || '0.0.0.0/0',
      destinationCidr: polDstCidr.trim() || '0.0.0.0/0',
      protocol: polService.toUpperCase() === 'PING' || polService.toUpperCase() === 'ICMP' ? 'ICMP' : 'ANY',
      service: polService.trim() || 'ALL',
      schedule: 'always',
      action: polAction,
      nat: polNat,
      log: true,
      enabled: true,
    });
    setPolFormOpen(false);
  };

  const handleAddVpn = () => {
    const t: VpnTunnelConfig = {
      id: `vpn-${Date.now().toString(36)}`,
      name: vpnName.trim() || 'New-IPsec',
      type: 'ipsec',
      enabled: true,
      peerAddress: vpnPeer.trim(),
      localInterface: device.interfaces.find((i) => i.type === 'wan')?.name || 'wan1',
      localNetworks: vpnLocal.split(',').map((s) => s.trim()).filter(Boolean),
      remoteNetworks: vpnRemote.split(',').map((s) => s.trim()).filter(Boolean),
      authentication: 'Pre-shared Key',
      phase1: 'AES256-SHA256 / DH14 / IKEv2',
      phase2: 'AES256-SHA256 / PFS DH14 / 3600s',
      status: 'down',
      rxBytes: 0,
      txBytes: 0,
    };
    saveVpnTunnel(device.id, t);
  };

  const handleCreateVlan = () => {
    const vid = Number(newVlanId);
    const cidr = Math.min(30, Math.max(8, Number(newVlanCidr) || 24));
    const name = newVlanName.trim() || `vlan${vid}`;
    const ip = newVlanIp.trim();
    if (!Number.isInteger(vid) || vid < 1 || vid > 4094) {
      pushToast('VLAN ID must be between 1 and 4094', 'error');
      return;
    }
    if (ip && !isValidIPv4(ip)) {
      pushToast('Enter a valid IPv4 address for the VLAN gateway', 'error');
      return;
    }
    if (device.interfaces.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
      pushToast(`Interface "${name}" already exists`, 'warning');
      return;
    }
    const desc = newVlanDesc.trim() || `VLAN ${vid} (${newVlanParent})`;
    addVirtualInterface(device.id, {
      name,
      alias: desc,
      role: 'LAN',
      allowAccess: ['ping', 'https', 'ssh'],
      dhcpMode: 'Static',
      type: 'virtual',
      enabled: true,
      ip: ip || undefined,
      cidr: ip ? cidr : undefined,
      vlanId: vid,
      portMode: 'trunk',
      speedMbps: 10000,
      duplex: 'full',
      description: desc,
      isVirtual: true,
    });
    if (ip) {
      addVlan({
        id: vid,
        name: desc,
        subnet: `${getNetworkAddress(ip, cidr)}/${cidr}`,
        gateway: ip,
        description: desc,
      });
    }
    // Pre-fill DHCP form for convenience
    setDhcpIface(name);
    setDhcpVlanId(String(vid));
    if (ip) {
      const octets = ip.split('.');
      setDhcpGateway(ip);
      setDhcpNetmask(cidrToMask(cidr));
      setDhcpStart(`${octets[0]}.${octets[1]}.${octets[2]}.10`);
      setDhcpEnd(`${octets[0]}.${octets[1]}.${octets[2]}.100`);
    }
    setVlanFormOpen(false);
    const nextVid = vid + 10 <= 4094 ? vid + 10 : vid + 1;
    setNewVlanName(`vlan${nextVid}`);
    setNewVlanId(String(nextVid));
    if (ip) {
      const octets = ip.split('.');
      setNewVlanIp(`${octets[0]}.${octets[1]}.${Math.min(254, Number(octets[2]) + 10)}.1`);
    }
  };

  const handleSelectDhcpIface = (ifaceName: string) => {
    setDhcpIface(ifaceName);
    const matched = device.interfaces.find((i) => i.name === ifaceName);
    if (matched) {
      setDhcpVlanId(String(matched.vlanId));
      if (matched.ip && isValidIPv4(matched.ip)) {
        const octets = matched.ip.split('.');
        setDhcpGateway(matched.ip);
        setDhcpNetmask(cidrToMask(matched.cidr ?? 24));
        setDhcpStart(`${octets[0]}.${octets[1]}.${octets[2]}.10`);
        setDhcpEnd(`${octets[0]}.${octets[1]}.${octets[2]}.100`);
      }
    }
  };

  const handleCreateDhcpScope = () => {
    if (!isValidIPv4(dhcpGateway) || !isValidIPv4(dhcpStart) || !isValidIPv4(dhcpEnd) || !isValidIPv4(dhcpNetmask)) {
      pushToast('Please enter valid IPv4 addresses for Gateway, Netmask, Start IP, and End IP', 'error');
      return;
    }
    const existing = device.dhcpScopes || [];
    const numericIds = existing.map((s) => Number(s.id)).filter((n) => Number.isFinite(n));
    const nextId = String(numericIds.length > 0 ? Math.max(...numericIds) + 1 : 1);
    const newScope: DhcpServerConfig = {
      id: nextId,
      interfaceName: dhcpIface,
      vlanId: Number(dhcpVlanId) || 1,
      gateway: dhcpGateway.trim(),
      netmask: dhcpNetmask.trim(),
      rangeStart: dhcpStart.trim(),
      rangeEnd: dhcpEnd.trim(),
      dnsServer: dhcpDns.trim() || '8.8.8.8',
      leaseTimeHours: Math.max(1, Number(dhcpLease) || 24),
      enabled: true,
    };
    updateDevice(device.id, { dhcpScopes: [...existing, newScope] });
    if (!device.services.some((s) => s.name === 'DHCP' && s.enabled)) {
      toggleService(device.id, 'DHCP', true);
    }
    pushToast(`Added DHCP scope #${nextId} on ${dhcpIface}`, 'success');
    setDhcpFormOpen(false);
  };

  const openEditInterface = (iface: NetworkInterface) => {
    setEditingIfaceId(iface.id);
    setEditIp(iface.ip || '');
    setEditCidr(String(iface.cidr ?? 24));
    setEditRole(iface.role || (iface.type === 'wan' ? 'WAN' : 'LAN'));
    setEditVlanId(String(iface.vlanId));
    setEditAlias(iface.alias || iface.description || '');
    setEditAllowAccess(iface.allowAccess ? [...iface.allowAccess] : ['ping', 'https', 'ssh']);
  };

  const handleSaveInterface = () => {
    if (!editingIfaceId) return;
    const ip = editIp.trim();
    const cidr = Math.min(32, Math.max(1, Number(editCidr) || 24));
    const vid = Number(editVlanId);
    if (ip && !isValidIPv4(ip)) {
      pushToast('Enter a valid IPv4 address (e.g. 192.168.10.1)', 'error');
      return;
    }
    if (!Number.isInteger(vid) || vid < 1 || vid > 4094) {
      pushToast('VLAN ID must be between 1 and 4094', 'error');
      return;
    }
    updateInterface(device.id, editingIfaceId, {
      ip: ip || undefined,
      cidr: ip ? cidr : undefined,
      role: editRole,
      vlanId: vid,
      alias: editAlias.trim(),
      description: editAlias.trim() || `VLAN ${vid}`,
      allowAccess: editAllowAccess,
    });
    const target = device.interfaces.find((i) => i.id === editingIfaceId);
    pushToast(`Updated ${target?.name || 'interface'} IP settings`, 'success');
    setEditingIfaceId(null);
  };

  const handleAddAddress = () => {
    const name = addrName.trim();
    const value = addrValue.trim();
    if (!name || !value) {
      pushToast('Address name and value are required', 'error');
      return;
    }
    upsertFirewallAddress(device.id, name, value, addrType);
    setAddrFormOpen(false);
    setAddrName('');
    setAddrValue('');
  };

  const filteredLogs = events.filter((e) => {
    if (logTab === 'all') return true;
    return e.category === logTab || e.protocol === logTab.toUpperCase();
  });

  return (
    <div className="flex flex-1 min-h-0 bg-[#0B1120] text-[#E5E7EB] overflow-hidden">
      {/* FortiOS Dark Sidebar */}
      <aside className="w-52 bg-[#161B22] border-r border-[#29374A] flex flex-col shrink-0 overflow-y-auto">
        <div className="px-3.5 py-3 border-b border-[#29374A] bg-[#1C2128]">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-[#EE3124] text-white font-bold text-[11px] flex items-center justify-center shrink-0">
              F
            </div>
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-white truncate">FortiGate</div>
              <div className="text-[10px] text-[#94A3B8] truncate font-mono">{device.hostname}</div>
            </div>
          </div>
        </div>

        <nav className="py-2 flex-1 space-y-0.5 px-1.5">
          {FG_NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full px-2.5 py-2 rounded text-[12px] flex items-center gap-2 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2C7B59]/25 text-[#4ADE80] font-medium'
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
          {device.firmwareVersion} · Simulator
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* DASHBOARD */}
        {section === 'dashboard' && (
          <div className="space-y-4 max-w-6xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold text-[#E5E7EB]">FortiOS Dashboard — {device.hostname}</h2>
                <p className="text-[11.5px] text-[#94A3B8]">
                  Live telemetry derived from simulated device state · {device.model}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(['network', 'security', 'vpn', 'license'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setShowWidgets((w) => ({ ...w, [k]: !w[k] }))}
                    className={`h-7 px-2.5 rounded text-[11px] capitalize border cursor-pointer ${
                      showWidgets[k]
                        ? 'bg-[#1B2638] border-[#2585F5]/60 text-[#E5E7EB]'
                        : 'bg-transparent border-[#29374A] text-[#64748B]'
                    }`}
                  >
                    {k}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => rebootDevice(device.id)}
                  className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" /> Reboot
                </button>
                <button
                  type="button"
                  onClick={() => setDevicePower(device.id, 'off')}
                  className="h-7 px-2.5 rounded bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/30 text-[#FCA5A5] text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <Power className="w-3 h-3" /> Shutdown
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* System Info */}
              <FgCard title="System Information">
                <Kv k="Hostname" v={device.hostname} />
                <Kv k="Model" v={device.model} />
                <Kv k="Firmware" v={device.firmwareVersion} />
                <Kv k="Serial (Simulated)" v={device.serialNumber} mono />
                <Kv k="Uptime" v={uptimeStr} mono />
                <Kv k="Status" v={device.powerState.toUpperCase()} accent={device.powerState === 'on' ? '#22C55E' : '#EF4444'} />
              </FgCard>

              {/* Resource Monitor */}
              <FgCard title="Resource Monitor">
                <BarMeter label="CPU Usage" value={cpuPct} color="#2585F5" />
                <BarMeter label="Memory Usage" value={memPct} color="#22C55E" />
                <Kv k="Active Sessions" v={String(148 + totalHits)} mono />
                <Kv k="Session Rate" v={`${14 + upInterfaces * 2} /sec`} mono />
              </FgCard>

              {/* Network Traffic Graph */}
              {showWidgets.network && (
                <FgCard title="Network Status & Traffic">
                  <Kv k="Interfaces Up" v={`${upInterfaces} / ${device.interfaces.length}`} mono />
                  <Kv k="WAN Status" v={device.interfaces.find((i) => i.type === 'wan')?.enabled ? 'Connected' : 'Down'} accent={device.interfaces.find((i) => i.type === 'wan')?.enabled ? '#22C55E' : '#EF4444'} />
                  <svg viewBox="0 0 240 54" className="w-full h-14 mt-2 rounded bg-[#0B1120] border border-[#29374A]/60">
                    <polyline fill="none" stroke="#2585F5" strokeWidth="1.8" points="0,42 30,36 60,39 90,22 120,28 150,18 180,25 210,14 240,19" />
                    <polyline fill="none" stroke="#22C55E" strokeWidth="1.5" points="0,48 30,45 60,41 90,34 120,38 150,30 180,35 210,27 240,31" />
                  </svg>
                  <div className="flex justify-between text-[10px] text-[#94A3B8] font-mono">
                    <span>In: 48.2 Mbps</span>
                    <span>Out: 29.4 Mbps</span>
                  </div>
                </FgCard>
              )}

              {/* Security */}
              {showWidgets.security && (
                <FgCard title="Security Summary">
                  <Kv k="Policy Hits" v={String(totalHits)} mono />
                  <Kv k="Blocked Traffic" v={String(blockedHits)} mono accent={blockedHits > 0 ? '#F59E0B' : '#22C55E'} />
                  <Kv k="Security Events" v={String(events.filter((e) => e.category === 'Firewall' || e.category === 'Security').length)} mono />
                  <Kv k="Threat Profiles" v={`${profiles.filter((p) => p.enabled).length} / ${profiles.length} active`} />
                </FgCard>
              )}

              {/* VPN */}
              {showWidgets.vpn && (
                <FgCard title="VPN Tunnels">
                  <Kv k="Active Tunnels" v={`${activeVpnCount} / ${vpnTunnels.length}`} mono accent={activeVpnCount > 0 ? '#22C55E' : '#F59E0B'} />
                  <Kv k="IPsec Service" v={device.services.some((s) => s.name === 'VPN' && s.enabled) ? 'Running' : 'Stopped'} />
                  <Kv k="Connected Networks" v={vpnTunnels.filter((t) => t.status === 'up').flatMap((t) => t.remoteNetworks).join(', ') || 'None'} mono />
                </FgCard>
              )}

              {/* Licence */}
              {showWidgets.license && (
                <FgCard title="FortiGuard & Licence">
                  <Kv k="FortiGuard Status" v="Valid (Simulated)" accent="#22C55E" />
                  <Kv k="Licence Expiry" v={device.licenseExpiry || '2028-06-30'} mono />
                  <Kv k="IPS / AV Signatures" v="v24.092 (Up to date)" />
                  <Kv k="Web Filtering" v="Licensed" accent="#22C55E" />
                </FgCard>
              )}
            </div>
          </div>
        )}

        {/* NETWORK */}
        {section === 'network' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Network Configuration</h2>
            <div className="flex flex-wrap gap-1 border-b border-[#29374A] pb-2">
              {([
                ['interfaces', 'Interfaces'],
                ['vlans', 'VLAN Interfaces'],
                ['routes', 'Static Routes'],
                ['policyRoutes', 'Policy Routes'],
                ['dhcp', 'DHCP Server'],
                ['dns', 'DNS Settings'],
                ['sdwan', 'SD-WAN Monitor'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setNetTab(id)}
                  className={`px-3 py-1.5 rounded text-[12px] cursor-pointer ${
                    netTab === id ? 'bg-[#2585F5] text-white font-medium' : 'bg-[#1B2638] text-[#94A3B8] hover:text-[#E5E7EB]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {(netTab === 'interfaces' || netTab === 'vlans') && (
              <div className="space-y-3">
                {netTab === 'vlans' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[12px] text-[#94A3B8]">
                        Create 802.1Q VLAN sub-interfaces directly on {device.hostname}. Synced with Topology &amp; CLI.
                      </div>
                      <button
                        type="button"
                        onClick={() => setVlanFormOpen((v) => !v)}
                        className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" /> Create VLAN Interface
                      </button>
                    </div>
                    {vlanFormOpen && (
                      <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#2585F5]/50 grid grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">Name</span>
                          <input value={newVlanName} onChange={(e) => setNewVlanName(e.target.value)} placeholder="vlan80" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">VLAN ID</span>
                          <input type="number" min={1} max={4094} value={newVlanId} onChange={(e) => setNewVlanId(e.target.value)} className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">Parent Interface</span>
                          <select value={newVlanParent} onChange={(e) => setNewVlanParent(e.target.value)} className="w-full h-8 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono">
                            {device.interfaces.filter((i) => i.type !== 'power' && i.type !== 'virtual').map((i) => (
                              <option key={i.id} value={i.name}>{i.name}</option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">Gateway IP</span>
                          <input value={newVlanIp} onChange={(e) => setNewVlanIp(e.target.value)} placeholder="192.168.80.1" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">CIDR</span>
                          <input type="number" min={8} max={30} value={newVlanCidr} onChange={(e) => setNewVlanCidr(e.target.value)} className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                        </label>
                        <div className="flex items-end gap-2">
                          <label className="space-y-1 flex-1 min-w-0 hidden xl:block">
                            <span className="text-[10.5px] text-[#94A3B8]">Alias</span>
                            <input value={newVlanDesc} onChange={(e) => setNewVlanDesc(e.target.value)} className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]" />
                          </label>
                          <button type="button" onClick={handleCreateVlan} className="h-8 px-3 rounded bg-[#22C55E] hover:bg-[#16A34A] text-[#0B1120] text-[12px] font-semibold cursor-pointer whitespace-nowrap">
                            Save VLAN
                          </button>
                        </div>
                        <label className="space-y-1 col-span-2 md:col-span-6 xl:hidden">
                          <span className="text-[10.5px] text-[#94A3B8]">Description / Alias</span>
                          <input value={newVlanDesc} onChange={(e) => setNewVlanDesc(e.target.value)} className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]" />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {editingIfaceId && (() => {
                  const target = device.interfaces.find((i) => i.id === editingIfaceId);
                  if (!target) return null;
                  return (
                    <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#22C55E]/50 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[12.5px] font-semibold text-[#E5E7EB]">
                          Edit Interface <span className="font-mono text-[#4ADE80]">{target.name}</span>
                        </div>
                        <span className="text-[11px] font-mono text-[#94A3B8]">
                          Netmask: {cidrToMask(Math.min(32, Math.max(1, Number(editCidr) || 24)))}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
                        <label className="space-y-1 col-span-2 md:col-span-2">
                          <span className="text-[10.5px] text-[#94A3B8]">IPv4 Address (blank = unassigned)</span>
                          <input
                            value={editIp}
                            onChange={(e) => setEditIp(e.target.value)}
                            placeholder="192.168.10.1"
                            className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono text-[#60A5FA]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">CIDR (/)</span>
                          <input
                            type="number"
                            min={1}
                            max={32}
                            value={editCidr}
                            onChange={(e) => setEditCidr(e.target.value)}
                            className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">VLAN ID</span>
                          <input
                            type="number"
                            min={1}
                            max={4094}
                            value={editVlanId}
                            onChange={(e) => setEditVlanId(e.target.value)}
                            className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">Role</span>
                          <select
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value as typeof editRole)}
                            className="w-full h-8 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[12px]"
                          >
                            <option value="LAN">LAN</option>
                            <option value="WAN">WAN</option>
                            <option value="DMZ">DMZ</option>
                            <option value="MGMT">MGMT</option>
                            <option value="Undefined">Undefined</option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10.5px] text-[#94A3B8]">Alias / Description</span>
                          <input
                            value={editAlias}
                            onChange={(e) => setEditAlias(e.target.value)}
                            className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]"
                          />
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#CBD5E1]">
                          <span className="text-[#94A3B8]">Administrative Access:</span>
                          {(['ping', 'https', 'ssh', 'http'] as const).map((acc) => (
                            <label key={acc} className="flex items-center gap-1 cursor-pointer uppercase font-mono text-[11px]">
                              <input
                                type="checkbox"
                                checked={editAllowAccess.includes(acc)}
                                onChange={(e) => {
                                  setEditAllowAccess((prev) =>
                                    e.target.checked ? [...new Set([...prev, acc])] : prev.filter((x) => x !== acc)
                                  );
                                }}
                              />
                              {acc}
                            </label>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingIfaceId(null)}
                            className="h-7 px-3 rounded bg-[#111827] border border-[#29374A] text-[11.5px] text-[#CBD5E1] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveInterface}
                            className="h-7 px-3 rounded bg-[#22C55E] hover:bg-[#16A34A] text-[#0B1120] text-[11.5px] font-semibold cursor-pointer"
                          >
                            Save IP
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-x-auto">
                  <table className="w-full text-left text-[12px] border-collapse">
                    <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px]">
                      <tr>
                        <th className="py-2 px-3">Interface</th>
                        <th className="py-2 px-3">IP / Netmask</th>
                        <th className="py-2 px-3">Role</th>
                        <th className="py-2 px-3">VLAN</th>
                        <th className="py-2 px-3">Link</th>
                        <th className="py-2 px-3">Admin Status</th>
                        <th className="py-2 px-3">Description</th>
                        <th className="py-2 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#29374A]/60">
                      {device.interfaces
                        .filter((i) => (netTab === 'vlans' ? i.type === 'virtual' : i.type !== 'power'))
                        .map((iface) => {
                          const cable = getCableForInterface(project.cables, device.id, iface.id);
                          const link = cable ? evaluateCableStatus(cable, project.devices) : null;
                          return (
                            <tr key={iface.id} className={`hover:bg-[#1B2638]/50 ${editingIfaceId === iface.id ? 'bg-[#2585F5]/10' : ''}`}>
                              <td className="py-2 px-3 font-mono font-semibold text-[#E5E7EB]">{iface.name}</td>
                              <td className="py-2 px-3 font-mono text-[#60A5FA]">{iface.ip ? `${iface.ip}/${iface.cidr ?? 24}` : 'Unassigned'}</td>
                              <td className="py-2 px-3 text-[#CBD5E1]">{iface.role || (iface.type === 'wan' ? 'WAN' : 'LAN')}</td>
                              <td className="py-2 px-3 font-mono tabular-nums">{iface.vlanId}</td>
                              <td className="py-2 px-3">
                                <span className={link?.up ? 'text-[#22C55E]' : iface.enabled ? 'text-[#94A3B8]' : 'text-[#EF4444]'}>
                                  {!iface.enabled ? 'Down' : link?.up ? 'Up' : iface.type === 'virtual' ? 'Virtual' : 'Unplugged'}
                                </span>
                              </td>
                              <td className="py-2 px-3">
                                <button
                                  type="button"
                                  onClick={() => updateInterface(device.id, iface.id, { enabled: !iface.enabled })}
                                  className={`h-6 px-2.5 rounded text-[11px] font-medium cursor-pointer border ${
                                    iface.enabled
                                      ? 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30'
                                      : 'bg-[#EF4444]/15 text-[#F87171] border-[#EF4444]/30'
                                  }`}
                                >
                                  {iface.enabled ? 'Enabled' : 'Disabled'}
                                </button>
                              </td>
                              <td className="py-2 px-3 text-[#94A3B8]">{iface.description}</td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openEditInterface(iface)}
                                  title="Edit IP / VLAN / Access"
                                  className="h-6 px-2 rounded text-[11px] text-[#93C5FD] hover:bg-[#2585F5]/20 inline-flex items-center gap-1 cursor-pointer mr-1"
                                >
                                  <Pencil className="w-3 h-3" /> Edit IP
                                </button>
                                {netTab === 'vlans' && (
                                  <button
                                    type="button"
                                    onClick={() => deleteVirtualInterface(device.id, iface.id)}
                                    title="Delete VLAN interface"
                                    className="p-1 text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 inline" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {netTab === 'routes' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-end gap-2 p-3 rounded-lg bg-[#1B2638] border border-[#29374A]">
                  <input value={rtDest} onChange={(e) => setRtDest(e.target.value)} placeholder="Destination CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-44" />
                  <input value={rtNext} onChange={(e) => setRtNext(e.target.value)} placeholder="Gateway IP" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-40" />
                  <select value={rtIface} onChange={(e) => setRtIface(e.target.value)} className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]">
                    {device.interfaces.map((i) => <option key={i.id} value={i.name}>{i.name}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => addRoute(device.id, { destination: rtDest, nextHop: rtNext, interfaceName: rtIface, administrativeDistance: 10, status: 'active', type: 'static' })}
                    className="h-8 px-3 rounded bg-[#2585F5] text-white text-[12px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Route
                  </button>
                </div>
                <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px]">
                      <tr><th className="py-2 px-3">Destination</th><th className="py-2 px-3">Gateway</th><th className="py-2 px-3">Interface</th><th className="py-2 px-3">AD</th><th className="py-2 px-3">Type</th><th className="py-2 px-3" /></tr>
                    </thead>
                    <tbody className="divide-y divide-[#29374A]/60 font-mono text-[11.5px]">
                      {effectiveRoutes.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-3 text-[#E5E7EB]">{r.destination}</td>
                          <td className="py-2 px-3 text-[#60A5FA]">{r.nextHop}</td>
                          <td className="py-2 px-3">{r.interfaceName}</td>
                          <td className="py-2 px-3 tabular-nums">{r.administrativeDistance}</td>
                          <td className="py-2 px-3 font-sans text-[#94A3B8]">{r.sourceType}</td>
                          <td className="py-2 px-3 text-right">
                            {device.routes.some((x) => x.id === r.id) && (
                              <button type="button" onClick={() => deleteRoute(device.id, r.id)} className="text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {netTab === 'policyRoutes' && (
              <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px]">
                    <tr><th className="py-2 px-3">Seq</th><th className="py-2 px-3">In Interface</th><th className="py-2 px-3">Source</th><th className="py-2 px-3">Destination</th><th className="py-2 px-3">Gateway</th><th className="py-2 px-3">Out</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A]/60 font-mono text-[11.5px]">
                    {policyRoutes.map((pr) => (
                      <tr key={pr.id}>
                        <td className="py-2 px-3">{pr.seq}</td>
                        <td className="py-2 px-3">{pr.incomingInterface}</td>
                        <td className="py-2 px-3">{pr.sourceCidr}</td>
                        <td className="py-2 px-3">{pr.destinationCidr}</td>
                        <td className="py-2 px-3 text-[#60A5FA]">{pr.gateway}</td>
                        <td className="py-2 px-3">{pr.outgoingInterface}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {netTab === 'dhcp' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#1B2638] border border-[#29374A]">
                  <div>
                    <div className="text-[13px] font-semibold">Global DHCP Server Service</div>
                    <div className="text-[11.5px] text-[#94A3B8]">Toggling or adding scopes immediately updates Diagnostics, CLI, and Event Logs.</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDhcpFormOpen((v) => !v)}
                      className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add DHCP Scope
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = device.services.some((s) => s.name === 'DHCP' && s.enabled);
                        toggleService(device.id, 'DHCP', !cur);
                      }}
                      className={`h-8 px-3.5 rounded text-[12px] font-medium cursor-pointer ${
                        device.services.some((s) => s.name === 'DHCP' && s.enabled)
                          ? 'bg-[#22C55E]/20 text-[#4ADE80] border border-[#22C55E]/40'
                          : 'bg-[#EF4444]/20 text-[#FCA5A5] border border-[#EF4444]/40'
                      }`}
                    >
                      {device.services.some((s) => s.name === 'DHCP' && s.enabled) ? 'DHCP Running' : 'DHCP Stopped'}
                    </button>
                  </div>
                </div>

                {dhcpFormOpen && (
                  <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#2585F5]/50 grid grid-cols-2 md:grid-cols-4 gap-2.5 items-end">
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">Interface</span>
                      <select value={dhcpIface} onChange={(e) => handleSelectDhcpIface(e.target.value)} className="w-full h-8 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono">
                        {device.interfaces.filter((i) => i.type !== 'power').map((i) => (
                          <option key={i.id} value={i.name}>{i.name} (VLAN {i.vlanId})</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">VLAN ID</span>
                      <input type="number" min={1} max={4094} value={dhcpVlanId} onChange={(e) => setDhcpVlanId(e.target.value)} className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">Default Gateway</span>
                      <input value={dhcpGateway} onChange={(e) => setDhcpGateway(e.target.value)} placeholder="192.168.80.1" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">Netmask</span>
                      <input value={dhcpNetmask} onChange={(e) => setDhcpNetmask(e.target.value)} placeholder="255.255.255.0" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">Start IP</span>
                      <input value={dhcpStart} onChange={(e) => setDhcpStart(e.target.value)} placeholder="192.168.80.10" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">End IP</span>
                      <input value={dhcpEnd} onChange={(e) => setDhcpEnd(e.target.value)} placeholder="192.168.80.100" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">DNS Server</span>
                      <input value={dhcpDns} onChange={(e) => setDhcpDns(e.target.value)} placeholder="8.8.8.8" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <div className="flex items-end gap-2">
                      <label className="space-y-1 w-20">
                        <span className="text-[10.5px] text-[#94A3B8]">Lease (h)</span>
                        <input type="number" min={1} value={dhcpLease} onChange={(e) => setDhcpLease(e.target.value)} className="w-full h-8 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                      </label>
                      <button type="button" onClick={handleCreateDhcpScope} className="flex-1 h-8 px-3 rounded bg-[#22C55E] hover:bg-[#16A34A] text-[#0B1120] text-[12px] font-semibold cursor-pointer whitespace-nowrap">
                        Save Scope
                      </button>
                    </div>
                  </div>
                )}

                <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px]">
                      <tr>
                        <th className="py-2 px-3">ID</th>
                        <th className="py-2 px-3">Interface</th>
                        <th className="py-2 px-3">VLAN</th>
                        <th className="py-2 px-3">Pool Range</th>
                        <th className="py-2 px-3">Gateway</th>
                        <th className="py-2 px-3">DNS</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#29374A]/60 font-mono text-[11.5px]">
                      {(device.dhcpScopes || []).length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-5 px-3 text-center text-[#64748B] font-sans">
                            No DHCP scopes configured yet. Click &ldquo;Add DHCP Scope&rdquo; or use CLI <code className="text-[#93C5FD]">config system dhcp server</code>.
                          </td>
                        </tr>
                      ) : (
                        (device.dhcpScopes || []).map((sc) => (
                          <tr key={sc.id} className="hover:bg-[#1B2638]/50">
                            <td className="py-2 px-3 text-[#94A3B8]">{sc.id}</td>
                            <td className="py-2 px-3 text-[#E5E7EB] font-semibold">{sc.interfaceName}</td>
                            <td className="py-2 px-3">{sc.vlanId}</td>
                            <td className="py-2 px-3">{sc.rangeStart} – {sc.rangeEnd}</td>
                            <td className="py-2 px-3 text-[#60A5FA]">{sc.gateway}</td>
                            <td className="py-2 px-3">{sc.dnsServer}</td>
                            <td className="py-2 px-3 font-sans">
                              <button
                                type="button"
                                onClick={() => {
                                  const next = (device.dhcpScopes || []).map((x) =>
                                    x.id === sc.id ? { ...x, enabled: !x.enabled } : x
                                  );
                                  updateDevice(device.id, { dhcpScopes: next });
                                }}
                                className={`h-6 px-2.5 rounded text-[11px] font-medium cursor-pointer border ${
                                  sc.enabled
                                    ? 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30'
                                    : 'bg-[#64748B]/20 text-[#94A3B8] border-[#475569]/40'
                                }`}
                              >
                                {sc.enabled ? 'Enabled' : 'Disabled'}
                              </button>
                            </td>
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  const next = (device.dhcpScopes || []).filter((x) => x.id !== sc.id);
                                  updateDevice(device.id, { dhcpScopes: next });
                                  pushToast(`Removed DHCP scope #${sc.id}`, 'info');
                                }}
                                title="Delete DHCP scope"
                                className="p-1 text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {netTab === 'dns' && (
              <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-3 max-w-lg">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold">DNS Service</span>
                  <button
                    type="button"
                    onClick={() => toggleService(device.id, 'DNS', !device.services.some((s) => s.name === 'DNS' && s.enabled))}
                    className={`h-7 px-3 rounded text-[11.5px] font-medium cursor-pointer ${
                      device.services.some((s) => s.name === 'DNS' && s.enabled) ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#EF4444]/20 text-[#FCA5A5]'
                    }`}
                  >
                    {device.services.some((s) => s.name === 'DNS' && s.enabled) ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#94A3B8]">Primary DNS Server</span>
                  <input
                    value={device.dnsServer || '192.168.40.11'}
                    onChange={(e) => updateDevice(device.id, { dnsServer: e.target.value })}
                    className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[12px]"
                  />
                </label>
              </div>
            )}

            {netTab === 'sdwan' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {device.interfaces.filter((i) => i.type === 'wan' || i.name.includes('wan')).map((w) => (
                  <div key={w.id} className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#E5E7EB]">{w.name}</span>
                      <span className={w.enabled ? 'text-[#22C55E] text-[11.5px]' : 'text-[#EF4444] text-[11.5px]'}>
                        {w.enabled ? 'Healthy · SLA Met' : 'Offline'}
                      </span>
                    </div>
                    <Kv k="IP Address" v={w.ip || 'Unassigned'} mono />
                    <Kv k="Latency" v={w.enabled ? '12.4 ms' : 'Timeout'} mono />
                    <Kv k="Jitter" v={w.enabled ? '1.2 ms' : '-'} mono />
                    <Kv k="Packet Loss" v={w.enabled ? '0.0%' : '100%'} mono />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* POLICY & OBJECTS */}
        {section === 'policy' && (
          <div className="space-y-4 max-w-6xl">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-semibold">Policy &amp; Objects (Shared Firewall Engine)</h2>
              <button
                type="button"
                onClick={() => setPolFormOpen((v) => !v)}
                className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Create Policy
              </button>
            </div>

            <div className="flex flex-wrap gap-1 border-b border-[#29374A] pb-2">
              {([
                ['policies', 'Firewall Policies'],
                ['addresses', 'Addresses'],
                ['addrGroups', 'Address Groups'],
                ['services', 'Services'],
                ['svcGroups', 'Service Groups'],
                ['vips', 'Virtual IPs'],
                ['pools', 'IP Pools'],
                ['schedules', 'Schedules'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPolTab(id)}
                  className={`px-2.5 py-1.5 rounded text-[12px] cursor-pointer ${
                    polTab === id ? 'bg-[#2585F5] text-white font-medium' : 'bg-[#1B2638] text-[#94A3B8] hover:text-[#E5E7EB]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {polFormOpen && (
              <div className="p-4 rounded-lg bg-[#1B2638] border border-[#2585F5]/50 grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <input value={polName} onChange={(e) => setPolName(e.target.value)} placeholder="Policy Name" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]" />
                <input value={polSrcIn} onChange={(e) => setPolSrcIn(e.target.value)} placeholder="In Interface" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                <input value={polDstOut} onChange={(e) => setPolDstOut(e.target.value)} placeholder="Out Interface" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                <input value={polService} onChange={(e) => setPolService(e.target.value)} placeholder="Service (ALL/PING/HTTPS)" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                <input value={polSrcCidr} onChange={(e) => setPolSrcCidr(e.target.value)} placeholder="Source CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                <input value={polDstCidr} onChange={(e) => setPolDstCidr(e.target.value)} placeholder="Dest CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                <select value={polAction} onChange={(e) => setPolAction(e.target.value as FirewallPolicy['action'])} className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]">
                  <option value="allow">Accept (Allow)</option>
                  <option value="deny">Deny (Drop)</option>
                  <option value="reject">Reject (RST)</option>
                </select>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-[12px]">
                    <input type="checkbox" checked={polNat} onChange={(e) => setPolNat(e.target.checked)} /> NAT
                  </label>
                  <button type="button" onClick={handleCreatePolicy} className="h-8 px-3 rounded bg-[#22C55E] text-[#0B1120] text-[12px] font-semibold cursor-pointer">Save</button>
                </div>
              </div>
            )}

            {polTab === 'policies' && (
              <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-x-auto">
                <table className="w-full text-left text-[11.5px] border-collapse">
                  <thead className="bg-[#1B2638] text-[#94A3B8] text-[10.5px]">
                    <tr>
                      <th className="py-2 px-2.5">ID</th>
                      <th className="py-2 px-2.5">Name</th>
                      <th className="py-2 px-2.5">In → Out</th>
                      <th className="py-2 px-2.5">Source</th>
                      <th className="py-2 px-2.5">Destination</th>
                      <th className="py-2 px-2.5">Service</th>
                      <th className="py-2 px-2.5">Action</th>
                      <th className="py-2 px-2.5">NAT</th>
                      <th className="py-2 px-2.5">Hits</th>
                      <th className="py-2 px-2.5">Status</th>
                      <th className="py-2 px-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A]/60">
                    {device.firewallPolicies.map((p, idx) => (
                      <tr key={p.id} className={`hover:bg-[#1B2638]/50 ${!p.enabled ? 'opacity-50' : ''}`}>
                        <td className="py-2 px-2.5 font-mono tabular-nums">{p.policyId ?? idx + 1}</td>
                        <td className="py-2 px-2.5 font-semibold text-[#E5E7EB]">{p.name}</td>
                        <td className="py-2 px-2.5 font-mono text-[#94A3B8]">{p.incomingInterface || p.sourceZone} → {p.outgoingInterface || p.destinationZone}</td>
                        <td className="py-2 px-2.5 font-mono">{p.sourceCidr}</td>
                        <td className="py-2 px-2.5 font-mono">{p.destinationCidr}</td>
                        <td className="py-2 px-2.5 font-mono">{p.service}</td>
                        <td className="py-2 px-2.5 font-semibold uppercase">
                          <span className={p.action === 'allow' ? 'text-[#22C55E]' : p.action === 'reject' ? 'text-[#F59E0B]' : 'text-[#EF4444]'}>{p.action}</span>
                        </td>
                        <td className="py-2 px-2.5">{p.nat ? 'ON' : 'OFF'}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums text-[#60A5FA]">{p.hitCount ?? 0}</td>
                        <td className="py-2 px-2.5">
                          <button
                            type="button"
                            onClick={() => updateFirewallPolicy(device.id, p.id, { enabled: !p.enabled })}
                            className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer ${
                              p.enabled ? 'bg-[#22C55E]/15 text-[#4ADE80]' : 'bg-[#64748B]/20 text-[#94A3B8]'
                            }`}
                          >
                            {p.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          <button type="button" onClick={() => reorderFirewallPolicy(device.id, p.id, 'up')} title="Move up" className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"><ArrowUp className="w-3.5 h-3.5 inline" /></button>
                          <button type="button" onClick={() => reorderFirewallPolicy(device.id, p.id, 'down')} title="Move down" className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"><ArrowDown className="w-3.5 h-3.5 inline" /></button>
                          <button type="button" onClick={() => duplicateFirewallPolicy(device.id, p.id)} title="Duplicate" className="p-1 text-[#94A3B8] hover:text-[#60A5FA] cursor-pointer"><Copy className="w-3.5 h-3.5 inline" /></button>
                          <button type="button" onClick={() => deleteFirewallPolicy(device.id, p.id)} title="Delete" className="p-1 text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"><Trash2 className="w-3.5 h-3.5 inline" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {polTab === 'addresses' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] text-[#94A3B8]">
                    Create reusable IP subnet, host, or FQDN address objects for firewall policies.
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddrFormOpen((v) => !v)}
                    className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Address
                  </button>
                </div>
                {addrFormOpen && (
                  <div className="p-3 rounded-lg bg-[#1B2638] border border-[#2585F5]/50 flex flex-wrap items-end gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">Name</span>
                      <input value={addrName} onChange={(e) => setAddrName(e.target.value)} placeholder="VLAN80-Subnet" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] w-44" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#94A3B8]">Type</span>
                      <select value={addrType} onChange={(e) => setAddrType(e.target.value as 'subnet' | 'host' | 'fqdn')} className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px]">
                        <option value="subnet">Subnet (CIDR)</option>
                        <option value="host">Single Host IP</option>
                        <option value="fqdn">FQDN</option>
                      </select>
                    </label>
                    <label className="space-y-1 flex-1 min-w-[180px]">
                      <span className="text-[10.5px] text-[#94A3B8]">IP / Subnet / Domain</span>
                      <input value={addrValue} onChange={(e) => setAddrValue(e.target.value)} placeholder="192.168.80.0/24" className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono" />
                    </label>
                    <button type="button" onClick={handleAddAddress} className="h-8 px-3.5 rounded bg-[#22C55E] hover:bg-[#16A34A] text-[#0B1120] text-[12px] font-semibold cursor-pointer">
                      Save Address
                    </button>
                  </div>
                )}
                <SimpleTable headers={['Name', 'Type', 'Value', 'Interface', 'Comment']} rows={objects.addresses.map((a) => [a.name, a.type, a.value, a.interface || 'any', a.comment || ''])} />
              </div>
            )}
            {polTab === 'addrGroups' && <SimpleTable headers={['Group', 'Members', 'Comment']} rows={objects.addressGroups.map((g) => [g.name, g.members.join(', '), g.comment || ''])} />}
            {polTab === 'services' && <SimpleTable headers={['Service', 'Protocol', 'Ports', 'Category']} rows={objects.serviceObjects.map((s) => [s.name, s.protocol, s.ports, s.category])} />}
            {polTab === 'svcGroups' && <SimpleTable headers={['Group', 'Members']} rows={objects.serviceGroups.map((s) => [s.name, s.members.join(', ')])} />}
            {polTab === 'vips' && <SimpleTable headers={['Name', 'Ext Interface', 'External IP:Port', 'Mapped IP:Port']} rows={objects.virtualIps.map((v) => [v.name, v.externalInterface, `${v.externalIp}:${v.externalPort}`, `${v.mappedIp}:${v.mappedPort}`])} />}
            {polTab === 'pools' && <SimpleTable headers={['Name', 'Type', 'Start IP', 'End IP']} rows={objects.ipPools.map((p) => [p.name, p.type, p.startIp, p.endIp])} />}
            {polTab === 'schedules' && <SimpleTable headers={['Name', 'Type', 'Days', 'Hours']} rows={objects.schedules.map((s) => [s.name, s.type, s.days, s.hours])} />}
          </div>
        )}

        {/* SECURITY PROFILES */}
        {section === 'profiles' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Security Profiles</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {profiles.map((sp) => (
                <div key={sp.id} className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-semibold text-[#E5E7EB] capitalize">{sp.name}</div>
                      <div className="text-[11px] text-[#94A3B8] uppercase">{sp.type} · Mode: {sp.mode}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateSecurityProfile(device.id, sp.id, { enabled: !sp.enabled })}
                      className={`h-7 px-3 rounded text-[11px] font-medium cursor-pointer ${
                        sp.enabled ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#29374A] text-[#94A3B8]'
                      }`}
                    >
                      {sp.enabled ? 'Active' : 'Disabled'}
                    </button>
                  </div>
                  <p className="text-[12px] text-[#CBD5E1]">{sp.details}</p>
                  <div className="text-[11px] text-[#94A3B8]">
                    Categories: {sp.blockedCategories.join(' · ')} · Hits: <span className="font-mono text-[#60A5FA] tabular-nums">{sp.hitCount}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* VPN */}
        {section === 'vpn' && (
          <div className="space-y-4 max-w-6xl">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-semibold">VPN (IPsec &amp; SSL VPN)</h2>
              <button
                type="button"
                onClick={() => toggleService(device.id, 'VPN', !device.services.some((s) => s.name === 'VPN' && s.enabled))}
                className={`h-8 px-3 rounded text-[12px] font-medium cursor-pointer ${
                  device.services.some((s) => s.name === 'VPN' && s.enabled) ? 'bg-[#22C55E]/20 text-[#4ADE80]' : 'bg-[#EF4444]/20 text-[#FCA5A5]'
                }`}
              >
                VPN Service: {device.services.some((s) => s.name === 'VPN' && s.enabled) ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="p-3 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-wrap items-end gap-2">
              <input value={vpnName} onChange={(e) => setVpnName(e.target.value)} placeholder="Tunnel Name" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] w-40" />
              <input value={vpnPeer} onChange={(e) => setVpnPeer(e.target.value)} placeholder="Remote Peer IP" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-36" />
              <input value={vpnLocal} onChange={(e) => setVpnLocal(e.target.value)} placeholder="Local CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-40" />
              <input value={vpnRemote} onChange={(e) => setVpnRemote(e.target.value)} placeholder="Remote CIDR" className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] font-mono w-40" />
              <button type="button" onClick={handleAddVpn} className="h-8 px-3 rounded bg-[#2585F5] text-white text-[12px] font-medium cursor-pointer">Add Tunnel</button>
            </div>

            <div className="space-y-3">
              {vpnTunnels.map((t) => (
                <div key={t.id} className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-[#E5E7EB]">{t.name}</span>
                      <span className="text-[11px] uppercase text-[#94A3B8]">{t.type}</span>
                      <span className={`text-[11px] font-semibold ${t.status === 'up' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                        {t.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[11.5px] font-mono text-[#94A3B8]">
                      Peer {t.peerAddress} · Local [{t.localNetworks.join(', ')}] ↔ Remote [{t.remoteNetworks.join(', ')}]
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {t.authentication} · Phase 1: {t.phase1} · Phase 2: {t.phase2}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => saveVpnTunnel(device.id, { ...t, enabled: !t.enabled })}
                      className="h-7 px-3 rounded bg-[#111827] border border-[#29374A] text-[11.5px] cursor-pointer"
                    >
                      {t.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button type="button" onClick={() => deleteVpnTunnel(device.id, t.id)} className="p-1.5 text-[#94A3B8] hover:text-[#EF4444] cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* USER & DEVICE */}
        {section === 'users' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">User &amp; Device Inventory</h2>
            <SimpleTable
              headers={['Username', 'Email', 'Group', 'Auth Method', '2FA', 'Status']}
              rows={userStore.users.map((u) => [u.username, u.email, u.group, u.authMethod, u.twoFactor ? 'Enabled' : 'Off', u.status])}
            />
            <h3 className="text-[14px] font-semibold pt-2">User Groups</h3>
            <SimpleTable
              headers={['Group', 'Members', 'Access Policy']}
              rows={userStore.groups.map((g) => [g.name, g.members.join(', '), g.accessPolicy])}
            />
            <h3 className="text-[14px] font-semibold pt-2">Connected Network Devices ({project.devices.length})</h3>
            <SimpleTable
              headers={['Hostname', 'Vendor', 'Model', 'Category', 'IP', 'Power']}
              rows={project.devices.map((d) => [d.hostname, d.vendor, d.model, d.category, d.interfaces.find((i) => i.ip)?.ip || '—', d.powerState.toUpperCase()])}
            />
          </div>
        )}

        {/* WIFI & SWITCH CONTROLLER */}
        {section === 'wifi' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">WiFi &amp; Switch Controller</h2>
            <SimpleTable
              headers={['Managed Switch', 'Model', 'Ports', 'Status']}
              rows={managedSwitches.map((s) => [s.hostname, s.model, String(s.interfaces.length), s.powerState.toUpperCase()])}
            />
            <SimpleTable
              headers={['Managed AP', 'Model', 'Management IP', 'Wireless Status']}
              rows={managedAps.map((a) => [a.hostname, a.model, a.interfaces.find((i) => i.ip)?.ip || '—', a.powerState.toUpperCase()])}
            />
            <SimpleTable
              headers={['SSID', 'VLAN Mapping', 'Security', 'Clients']}
              rows={[
                ['Corp-Office', 'VLAN 20 (192.168.20.0/24)', 'WPA3-Enterprise', '0'],
                ['Guest-WiFi', 'VLAN 50 (192.168.50.0/24)', 'Captive Portal / Isolated', String(wirelessClients.length)],
              ]}
            />
          </div>
        )}

        {/* LOG & REPORT */}
        {section === 'logs' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Log &amp; Report</h2>
            <div className="flex gap-1">
              {(['all', 'Firewall', 'VPN', 'Security', 'System'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setLogTab(t)}
                  className={`px-3 py-1 rounded text-[12px] cursor-pointer ${
                    logTab === t ? 'bg-[#2585F5] text-white' : 'bg-[#1B2638] text-[#94A3B8]'
                  }`}
                >
                  {t === 'all' ? 'Forward & Local Traffic' : `${t} Logs`}
                </button>
              ))}
            </div>
            <SimpleTable
              headers={['Time', 'Category', 'Protocol', 'Source', 'Destination', 'Message']}
              rows={filteredLogs.slice(0, 40).map((e) => [e.timestamp, e.category || 'System', e.protocol, e.sourceIp || '-', e.destinationIp || '-', e.summary])}
            />
          </div>
        )}

        {/* MONITOR */}
        {section === 'monitor' && (
          <div className="space-y-4 max-w-6xl">
            <h2 className="text-[17px] font-semibold">Monitor</h2>
            <div className="flex gap-1">
              {(['routing', 'sessions', 'interfaces', 'vpn', 'dhcp'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMonTab(m)}
                  className={`px-3 py-1 rounded text-[12px] capitalize cursor-pointer ${
                    monTab === m ? 'bg-[#2585F5] text-white' : 'bg-[#1B2638] text-[#94A3B8]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            {monTab === 'routing' && (
              <SimpleTable headers={['Destination', 'Next Hop', 'Interface', 'AD', 'Type']} rows={effectiveRoutes.map((r) => [r.destination, r.nextHop, r.interfaceName, String(r.administrativeDistance), r.sourceType])} />
            )}
            {monTab === 'sessions' && (
              <SimpleTable headers={['Policy', 'Source', 'Destination', 'Action', 'Hits']} rows={device.firewallPolicies.map((p) => [p.name, p.sourceCidr, p.destinationCidr, p.action.toUpperCase(), String(p.hitCount ?? 0)])} />
            )}
            {monTab === 'interfaces' && (
              <SimpleTable headers={['Interface', 'IP/CIDR', 'Speed', 'VLAN', 'Status']} rows={device.interfaces.map((i) => [i.name, i.ip ? `${i.ip}/${i.cidr ?? 24}` : '-', `${i.speedMbps}M`, String(i.vlanId), i.enabled ? 'UP' : 'DOWN'])} />
            )}
            {monTab === 'vpn' && (
              <SimpleTable headers={['Tunnel', 'Type', 'Peer', 'Status', 'RX Bytes']} rows={vpnTunnels.map((t) => [t.name, t.type.toUpperCase(), t.peerAddress, t.status.toUpperCase(), String(t.rxBytes)])} />
            )}
            {monTab === 'dhcp' && (
              <SimpleTable headers={['IP', 'MAC', 'Hostname', 'VLAN', 'Expires']} rows={(device.dhcpLeases || []).map((l) => [l.ip, l.mac, l.hostname, String(l.vlanId), l.expiresIn])} />
            )}
          </div>
        )}

        {/* SYSTEM */}
        {section === 'system' && (
          <div className="space-y-4 max-w-4xl">
            <h2 className="text-[17px] font-semibold">System Settings</h2>
            <SimpleTable
              headers={['Administrator', 'Profile', 'Trusted Hosts', '2FA']}
              rows={[
                ['admin', 'super_admin', '192.168.10.0/24', 'Enabled'],
                ['noc_operator', 'prof_readonly', '192.168.20.0/24', 'Enabled'],
              ]}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FgCard title="Firmware & Certificates">
                <Kv k="Current Firmware" v={device.firmwareVersion} />
                <Kv k="HTTPS Certificate" v="Fortinet_Factory (Valid)" />
                <Kv k="SNMP Agent" v={device.services.some((s) => s.name === 'SNMP' && s.enabled) ? 'Enabled' : 'Disabled'} />
                <Kv k="NTP Time Sync" v={device.services.some((s) => s.name === 'NTP' && s.enabled) ? 'pool.ntp.org (Synced)' : 'Disabled'} />
              </FgCard>
              <FgCard title="Backup & Maintenance">
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      exportProjectJson(project);
                      pushToast('Exported configuration backup JSON', 'success');
                    }}
                    className="h-8 px-3 rounded bg-[#2585F5] text-white text-[12px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Backup Config
                  </button>
                  <button type="button" onClick={() => rebootDevice(device.id)} className="h-8 px-3 rounded bg-[#111827] border border-[#29374A] text-[12px] cursor-pointer">
                    Reboot Appliance
                  </button>
                  <button type="button" onClick={() => setDevicePower(device.id, 'off')} className="h-8 px-3 rounded bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#FCA5A5] text-[12px] cursor-pointer">
                    Shutdown
                  </button>
                </div>
              </FgCard>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function FgCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-2">
      <div className="text-[12.5px] font-semibold text-[#E5E7EB] border-b border-[#29374A] pb-1.5">
        {title}
      </div>
      {children}
    </div>
  );
}

function Kv({ k, v, mono, accent }: { k: string; v: string; mono?: boolean; accent?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11.5px]">
      <span className="text-[#94A3B8]">{k}</span>
      <span className={`${mono ? 'font-mono tabular-nums' : ''} text-right truncate`} style={{ color: accent || '#E5E7EB' }}>
        {v}
      </span>
    </div>
  );
}

function BarMeter({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px]">
        <span className="text-[#94A3B8]">{label}</span>
        <span className="font-mono text-[#E5E7EB] tabular-nums">{value}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-[#0B1120] overflow-hidden">
        <div className="h-full rounded-full transition-all" style={{ width: `${value}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

function SimpleTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-x-auto">
      <table className="w-full text-left text-[11.5px] border-collapse">
        <thead className="bg-[#1B2638] text-[#94A3B8] text-[10.5px]">
          <tr>
            {headers.map((h) => (
              <th key={h} className="py-2 px-3 font-medium whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#29374A]/60">
          {rows.length === 0 ? (
            <tr><td colSpan={headers.length} className="py-6 text-center text-[#64748B]">No entries found.</td></tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i} className="hover:bg-[#1B2638]/50">
                {r.map((cell, ci) => (
                  <td key={ci} className="py-2 px-3 text-[#CBD5E1]">{cell}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
