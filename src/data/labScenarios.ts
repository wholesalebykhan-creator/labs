import type { Cable, Device, LabObjective, LabScenario, NetworkInterface, Subnet, VLAN } from '../types/network';
import { generateMac } from '../engine/ipUtils';
import { traceL3Path } from '../engine/layer3Engine';
import { evaluateCableStatus } from '../engine/topologyEngine';
import { buildDefaultServices } from './deviceTemplates';
import { createDefaultCorporateTopology, DEFAULT_SUBNETS, DEFAULT_VLANS } from './defaultTopology';

function mkIf(
  id: string,
  name: string,
  type: NetworkInterface['type'],
  vlanId: number,
  portMode: NetworkInterface['portMode'],
  speedMbps: number,
  description: string,
  ip?: string,
  cidr?: number,
  enabled = true,
  allowedVlans?: number[]
): NetworkInterface {
  return {
    id,
    name,
    type,
    mac: generateMac(id),
    enabled,
    ip,
    cidr,
    vlanId,
    allowedVlans,
    portMode,
    speedMbps,
    duplex: speedMbps >= 1000 ? 'full' : 'auto',
    description,
  };
}

function cloneDefault() {
  const t = createDefaultCorporateTopology();
  return JSON.parse(JSON.stringify(t)) as {
    devices: Device[];
    cables: Cable[];
    vlans: VLAN[];
    subnets: Subnet[];
  };
}

function buildBranchVpnTopology() {
  const allVlans = [10, 20, 40];
  const hqFw: Device = {
    id: 'hq-fg100',
    templateId: 'fortinet-fg100f',
    hostname: 'HQ-FGT-100F',
    displayName: 'HQ FortiGate',
    vendor: 'Fortinet',
    model: 'FortiGate 100F',
    category: 'Firewall',
    position: { x: 240, y: 200 },
    powerState: 'on',
    location: 'HQ Data Closet',
    rackPosition: { rackId: 'A1', startU: 38, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 39,
    notes: 'HQ hub firewall. Enable VPN service and verify site-to-site tunnel to Branch.',
    cliPromptStyle: 'fortigate',
    firmwareVersion: 'FortiOS 7.4.4',
    defaultGateway: '203.0.113.1',
    interfaces: [
      mkIf('hq-wan', 'wan1', 'wan', 1, 'routed', 1000, 'HQ WAN', '203.0.113.2', 30),
      mkIf('hq-lan', 'x1', 'fiber', 10, 'trunk', 10000, 'HQ LAN', '192.168.10.1', 24, true, allVlans),
      mkIf('hq-srv', 'vlan40', 'virtual', 40, 'routed', 10000, 'HQ Servers', '192.168.40.1', 24),
    ],
    services: buildDefaultServices(['Firewall', 'NAT', 'DHCP', 'DNS', 'Web GUI', 'SSH']),
    routes: [
      { id: 'r-hq-br', destination: '10.20.0.0/24', nextHop: '198.51.100.2', interfaceName: 'wan1', administrativeDistance: 10, status: 'active', type: 'static' },
    ],
    firewallPolicies: [],
    serialNumber: 'FG100FHQ01',
    uptimeSeconds: 86400 * 12,
  };

  const brFw: Device = {
    id: 'br-fg60',
    templateId: 'fortinet-fg60f',
    hostname: 'BR-FGT-60F',
    displayName: 'Branch FortiGate',
    vendor: 'Fortinet',
    model: 'FortiGate 60F',
    category: 'Firewall',
    position: { x: 640, y: 200 },
    powerState: 'on',
    location: 'Branch Office',
    rackPosition: { rackId: 'A1', startU: 35, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 19,
    notes: 'Remote branch firewall. Needs VPN service enabled.',
    cliPromptStyle: 'fortigate',
    firmwareVersion: 'FortiOS 7.4.3',
    defaultGateway: '198.51.100.1',
    interfaces: [
      mkIf('br-wan', 'wan1', 'wan', 1, 'routed', 1000, 'Branch WAN', '198.51.100.2', 30),
      mkIf('br-lan', 'internal1', 'ethernet', 20, 'routed', 1000, 'Branch LAN', '10.20.0.1', 24),
    ],
    services: buildDefaultServices(['Firewall', 'NAT', 'DHCP', 'Web GUI', 'SSH']),
    routes: [
      { id: 'r-br-hq', destination: '192.168.40.0/24', nextHop: '203.0.113.2', interfaceName: 'wan1', administrativeDistance: 10, status: 'active', type: 'static' },
    ],
    firewallPolicies: [],
    serialNumber: 'FG60FBR01',
    uptimeSeconds: 86400 * 7,
  };

  const hqSrv: Device = {
    id: 'hq-srv',
    templateId: 'gen-file-srv',
    hostname: 'HQ-ERP-01',
    displayName: 'HQ ERP Server',
    vendor: 'Generic',
    model: 'Storage File Server',
    category: 'Server',
    position: { x: 80, y: 360 },
    powerState: 'on',
    location: 'HQ Server Room',
    rackPosition: { rackId: 'A1', startU: 24, heightU: 2 },
    rackHeightU: 2,
    powerDrawWatts: 260,
    notes: 'Central ERP server accessed from Branch.',
    cliPromptStyle: 'linux',
    firmwareVersion: 'Ubuntu 24.04 LTS',
    defaultGateway: '192.168.40.1',
    interfaces: [mkIf('hq-srv-e0', 'eth0', 'ethernet', 40, 'access', 10000, 'Server LAN', '192.168.40.10', 24)],
    services: buildDefaultServices(['SSH', 'Web GUI']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-ERP-01',
    uptimeSeconds: 86400 * 30,
  };

  const brPc: Device = {
    id: 'br-pc',
    templateId: 'gen-desktop-pc',
    hostname: 'BR-PC-01',
    displayName: 'Branch PC',
    vendor: 'Generic',
    model: 'Workstation Pro',
    category: 'PC',
    position: { x: 800, y: 360 },
    powerState: 'on',
    location: 'Branch Office',
    rackPosition: null,
    rackHeightU: 0,
    powerDrawWatts: 95,
    notes: 'Test ping to HQ-ERP-01 (192.168.40.10) once VPN is up.',
    cliPromptStyle: 'windows',
    firmwareVersion: 'Windows 11 Pro',
    defaultGateway: '10.20.0.1',
    interfaces: [mkIf('br-pc-e0', 'eth0', 'ethernet', 20, 'access', 1000, 'LAN', '10.20.0.15', 24)],
    services: [],
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-BRPC-01',
    uptimeSeconds: 3600 * 5,
  };

  const cables: Cable[] = [
    { id: 'cbl-vpn-1', sourceDeviceId: hqFw.id, sourceInterfaceId: 'hq-srv', targetDeviceId: hqSrv.id, targetInterfaceId: 'hq-srv-e0', type: 'lan', label: 'HQ Servers' },
    { id: 'cbl-vpn-2', sourceDeviceId: brFw.id, sourceInterfaceId: 'br-lan', targetDeviceId: brPc.id, targetInterfaceId: 'br-pc-e0', type: 'lan', label: 'Branch LAN' },
    { id: 'cbl-vpn-tunnel', sourceDeviceId: hqFw.id, sourceInterfaceId: 'hq-wan', targetDeviceId: brFw.id, targetInterfaceId: 'br-wan', type: 'vpn', label: 'IPsec S2S' },
  ];

  return {
    devices: [hqFw, brFw, hqSrv, brPc],
    cables,
    vlans: DEFAULT_VLANS.slice(0, 4),
    subnets: DEFAULT_SUBNETS.slice(0, 4),
  };
}

function buildSmallOfficeTopology() {
  const t = cloneDefault();
  // Disconnect PC-FIN-01's switch port initially so user repairs it
  const acc = t.devices.find((d) => d.id === 'dev-acc-sw');
  if (acc) {
    const finIf = acc.interfaces.find((i) => i.id === 'acc-gi2');
    if (finIf) finIf.enabled = false;
  }
  const fileSrv = t.devices.find((d) => d.id === 'dev-file-srv');
  if (fileSrv) fileSrv.powerState = 'off';
  return t;
}

function buildBrokenDhcpTopology() {
  const t = cloneDefault();
  const fg = t.devices.find((d) => d.id === 'dev-fg-100f');
  if (fg) {
    const d = fg.services.find((s) => s.name === 'DHCP');
    if (d) d.enabled = false;
  }
  const win = t.devices.find((d) => d.id === 'dev-win-srv');
  if (win) {
    const d = win.services.find((s) => s.name === 'DHCP');
    if (d) d.enabled = false;
    const dns = win.services.find((s) => s.name === 'DNS');
    if (dns) dns.enabled = false;
  }
  return t;
}

function buildRansomwareTopology() {
  const t = cloneDefault();
  // User must isolate infected HR PC (power off or disable interface) and ensure firewall & syslog are active
  const fg = t.devices.find((d) => d.id === 'dev-fg-100f');
  if (fg) {
    const sys = fg.services.find((s) => s.name === 'Syslog');
    if (sys) sys.enabled = false;
  }
  const hrPc = t.devices.find((d) => d.id === 'dev-hr-pc');
  if (hrPc) {
    hrPc.notes = 'ALERT: Suspicious SMB lateral scan detected originating from this host. Isolate immediately!';
  }
  return t;
}

function buildFirewallHardeningTopology() {
  const t = cloneDefault();
  const fg = t.devices.find((d) => d.id === 'dev-fg-100f');
  if (fg) {
    const fw = fg.services.find((s) => s.name === 'Firewall');
    if (fw) fw.enabled = false;
    const ntp = fg.services.find((s) => s.name === 'NTP');
    if (ntp) ntp.enabled = false;
    const snmp = fg.services.find((s) => s.name === 'SNMP');
    if (snmp) snmp.enabled = false;
  }
  return t;
}

function buildCctvTopology() {
  const t = cloneDefault();
  const nvr = t.devices.find((d) => d.id === 'dev-nvr');
  if (nvr) nvr.powerState = 'off';
  const cam = t.devices.find((d) => d.id === 'dev-cctv');
  if (cam) {
    const e0 = cam.interfaces.find((i) => i.id === 'cam-eth0');
    if (e0) e0.vlanId = 20; // misconfigured VLAN — should be 70!
  }
  return t;
}

function buildVoipQosTopology() {
  const t = cloneDefault();
  const acc = t.devices.find((d) => d.id === 'dev-acc-sw');
  if (acc) {
    const p = acc.interfaces.find((i) => i.id === 'acc-gi4');
    if (p) p.vlanId = 20; // wrong VLAN — must be Voice VLAN 60!
  }
  return t;
}

function buildWifiDeadZonesTopology() {
  const t = cloneDefault();
  const ap = t.devices.find((d) => d.id === 'dev-ap');
  if (ap) {
    const w = ap.interfaces.find((i) => i.id === 'ap-wlan0');
    if (w) w.enabled = false;
  }
  return t;
}

function buildWinAdTopology() {
  const t = cloneDefault();
  const dc = t.devices.find((d) => d.id === 'dev-win-srv');
  if (dc) {
    dc.services = dc.services.map((s) =>
      s.name === 'DNS' || s.name === 'DHCP' ? { ...s, enabled: false } : s
    );
    dc.osProfile = {
      ...(dc.osProfile || {}),
      osFamily: 'windows_server',
      domain: 'corp.local',
      domainJoined: true,
      isDomainController: true,
      adOUs: ['Management', 'IT', 'Finance', 'HR', 'Sales', 'Computers', 'Servers'],
      adUsers: [
        { username: 'administrator', displayName: 'Domain Administrator', ou: 'IT', groups: ['Domain Admins'], enabled: true },
        { username: 'j.smith', displayName: 'John Smith', ou: 'Finance', groups: ['Finance-Users'], enabled: true },
        { username: 's.khan', displayName: 'Sara Khan', ou: 'IT', groups: ['IT-Admins'], enabled: true },
      ],
      adGroups: [
        { name: 'Domain Admins', scope: 'Global', members: ['administrator'] },
        { name: 'IT-Admins', scope: 'Global', members: ['s.khan'] },
        { name: 'Finance-Users', scope: 'Domain Local', members: ['j.smith'] },
      ],
      dnsZones: [
        {
          name: 'corp.local',
          type: 'Forward',
          records: [
            { type: 'A', host: '@', value: '192.168.40.11', ttl: 3600 },
            { type: 'A', host: 'dc01', value: '192.168.40.11', ttl: 3600 },
            { type: 'A', host: 'file', value: '192.168.40.10', ttl: 3600 },
          ],
        },
      ],
      dnsForwarders: ['8.8.8.8'],
    };
  }
  const win10: Device = {
    id: 'ad-win10-lap',
    templateId: 'end-win10-laptop',
    hostname: 'WIN10-LAP-01',
    displayName: 'Windows 10 Laptop',
    vendor: 'Generic',
    model: 'Windows 10 Pro',
    category: 'Laptop',
    position: { x: 820, y: 520 },
    powerState: 'on',
    location: 'HQ Floor 2',
    rackPosition: null,
    rackHeightU: 0,
    powerDrawWatts: 45,
    notes: 'Open desktop → Settings → Join Domain corp.local',
    cliPromptStyle: 'windows',
    firmwareVersion: 'Windows 10 Pro 22H2',
    defaultGateway: '192.168.20.1',
    dnsServer: '192.168.40.11',
    interfaces: [
      mkIf('ad-lap-eth', 'Ethernet', 'ethernet', 20, 'access', 1000, 'Ethernet Adapter', '192.168.20.45', 24),
      mkIf('ad-lap-wifi', 'Wi-Fi', 'wireless', 50, 'access', 867, 'Wi-Fi Adapter'),
    ],
    services: [],
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-WIN10-AD01',
    uptimeSeconds: 3600 * 4,
    osProfile: {
      osFamily: 'windows',
      domain: 'corp.local',
      domainJoined: false,
      workgroup: 'WORKGROUP',
      dhcpEnabled: true,
      networkProfile: 'Private',
      ipv6Enabled: true,
      winFirewallEnabled: true,
    },
  };
  const acc = t.devices.find((d) => d.id === 'dev-acc-sw');
  if (acc) {
    acc.interfaces.push(mkIf('acc-gi6', 'Gi1/0/6', 'ethernet', 20, 'access', 1000, 'WIN10-LAP-01'));
    t.devices.push(win10);
    t.cables.push({
      id: 'cbl-ad-win10',
      sourceDeviceId: acc.id,
      sourceInterfaceId: 'acc-gi6',
      targetDeviceId: win10.id,
      targetInterfaceId: 'ad-lap-eth',
      type: 'lan',
      label: 'Win10 Laptop',
    });
  }
  return t;
}

function buildVlanLabTopology() {
  const t = cloneDefault();
  const acc = t.devices.find((d) => d.id === 'dev-acc-sw');
  if (acc) {
    const g1 = acc.interfaces.find((i) => i.id === 'acc-gi1');
    if (g1) {
      g1.vlanId = 1; // Misconfigured — student moves to VLAN 20
      g1.portMode = 'access';
    }
    const te1 = acc.interfaces.find((i) => i.id === 'acc-te1');
    if (te1) {
      te1.portMode = 'access'; // Misconfigured — student sets trunk
    }
  }
  return t;
}

function buildFortiGateLabTopology() {
  const t = cloneDefault();
  const fg = t.devices.find((d) => d.id === 'dev-fg-100f');
  if (fg) {
    fg.services = fg.services.map((s) =>
      s.name === 'DHCP' || s.name === 'NAT' ? { ...s, enabled: false } : s
    );
    fg.firewallPolicies = [];
  }
  return t;
}

function buildSophosLabTopology(): {
  devices: Device[];
  cables: Cable[];
  vlans: VLAN[];
  subnets: Subnet[];
} {
  const sx: Device = {
    id: 'spx-fw',
    templateId: 'sophos-xgs-fw',
    hostname: 'XGS-116',
    displayName: 'Sophos XGS 116',
    vendor: 'Sophos',
    model: 'XGS 116',
    category: 'Firewall',
    position: { x: 420, y: 180 },
    powerState: 'on',
    location: 'HQ Perimeter',
    rackPosition: { rackId: 'A1', startU: 38, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 34,
    notes: 'Configure Firewall, NAT, DHCP and add an Allow rule.',
    cliPromptStyle: 'sophos',
    firmwareVersion: 'SFOS 20.0.1',
    defaultGateway: '203.0.113.1',
    interfaces: [
      mkIf('spx-wan', 'Port2', 'wan', 1, 'routed', 1000, 'WAN Zone', '203.0.113.2', 30),
      mkIf('spx-lan', 'Port1', 'ethernet', 20, 'routed', 1000, 'LAN Zone', '192.168.20.1', 24),
      mkIf('spx-dmz', 'Port3', 'ethernet', 40, 'routed', 1000, 'DMZ Zone', '192.168.40.1', 24),
    ],
    services: buildDefaultServices(['Web GUI', 'SSH', 'SNMP', 'NTP', 'Syslog']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'XGS116LAB01',
    uptimeSeconds: 86400 * 5,
  };
  const dmzSrv: Device = {
    id: 'spx-dmz-srv',
    templateId: 'gen-linux-srv',
    hostname: 'DMZ-WEB-01',
    displayName: 'DMZ Web Server',
    vendor: 'Generic',
    model: 'Ubuntu Server 24.04',
    category: 'Server',
    position: { x: 640, y: 340 },
    powerState: 'on',
    location: 'DMZ',
    rackPosition: { rackId: 'A1', startU: 20, heightU: 2 },
    rackHeightU: 2,
    powerDrawWatts: 180,
    notes: 'Internal web server in DMZ zone.',
    cliPromptStyle: 'linux',
    firmwareVersion: 'Ubuntu 24.04 LTS',
    defaultGateway: '192.168.40.1',
    interfaces: [mkIf('spx-srv-e0', 'eth0', 'ethernet', 40, 'access', 1000, 'DMZ NIC', '192.168.40.10', 24)],
    services: buildDefaultServices(['SSH', 'Web GUI']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-DMZWEB-01',
    uptimeSeconds: 86400 * 10,
  };
  const pc: Device = {
    id: 'spx-pc',
    templateId: 'end-win10-pc',
    hostname: 'SPX-PC-01',
    displayName: 'Windows 10 PC',
    vendor: 'Generic',
    model: 'Windows 10 Desktop',
    category: 'PC',
    position: { x: 200, y: 340 },
    powerState: 'on',
    location: 'Office LAN',
    rackPosition: null,
    rackHeightU: 0,
    powerDrawWatts: 110,
    notes: 'Test ping to 192.168.40.10 after configuring Sophos XGS.',
    cliPromptStyle: 'windows',
    firmwareVersion: 'Windows 10 Pro 22H2',
    defaultGateway: '192.168.20.1',
    dnsServer: '8.8.8.8',
    interfaces: [mkIf('spx-pc-e0', 'Ethernet', 'ethernet', 20, 'access', 1000, 'LAN NIC', '192.168.20.20', 24)],
    services: [],
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-SPXPC-01',
    uptimeSeconds: 3600 * 3,
    osProfile: { osFamily: 'windows', workgroup: 'WORKGROUP', dhcpEnabled: false, networkProfile: 'Private', ipv6Enabled: true, winFirewallEnabled: true },
  };
  return {
    devices: [sx, dmzSrv, pc],
    cables: [
      { id: 'cbl-spx-1', sourceDeviceId: sx.id, sourceInterfaceId: 'spx-lan', targetDeviceId: pc.id, targetInterfaceId: 'spx-pc-e0', type: 'lan', label: 'LAN' },
      { id: 'cbl-spx-2', sourceDeviceId: sx.id, sourceInterfaceId: 'spx-dmz', targetDeviceId: dmzSrv.id, targetInterfaceId: 'spx-srv-e0', type: 'lan', label: 'DMZ' },
    ],
    vlans: DEFAULT_VLANS.filter((v) => v.id === 10 || v.id === 20 || v.id === 40),
    subnets: DEFAULT_SUBNETS.filter((s) => s.vlanId === 10 || s.vlanId === 20 || s.vlanId === 40),
  };
}

function buildLinuxServerLabTopology(): {
  devices: Device[];
  cables: Cable[];
  vlans: VLAN[];
  subnets: Subnet[];
} {
  const sw: Device = {
    id: 'lnx-sw',
    templateId: 'cisco-cat-2960',
    hostname: 'SW-LAB-01',
    displayName: 'Catalyst 2960',
    vendor: 'Cisco',
    model: 'Catalyst 2960-X',
    category: 'Switch',
    position: { x: 420, y: 260 },
    powerState: 'on',
    location: 'Lab Rack',
    rackPosition: { rackId: 'A1', startU: 30, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 48,
    notes: 'Access switch connecting Ubuntu Server and Windows 10 Laptop on VLAN 40.',
    cliPromptStyle: 'cisco',
    firmwareVersion: 'IOS 15.2(7)E',
    interfaces: [
      mkIf('lnx-sw-1', 'Gi1/0/1', 'ethernet', 40, 'access', 1000, 'Ubuntu Server'),
      mkIf('lnx-sw-2', 'Gi1/0/2', 'ethernet', 40, 'access', 1000, 'Win10 Laptop'),
    ],
    services: buildDefaultServices(['SSH', 'SNMP']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-LNXSW-01',
    uptimeSeconds: 86400 * 14,
  };
  const srv: Device = {
    id: 'lnx-srv',
    templateId: 'srv-ubuntu',
    hostname: 'UBU-SRV-01',
    displayName: 'Ubuntu Server',
    vendor: 'Generic',
    model: 'Ubuntu Server 24.04',
    category: 'Server',
    position: { x: 220, y: 380 },
    powerState: 'on',
    location: 'Lab Rack',
    rackPosition: { rackId: 'A1', startU: 20, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 180,
    notes: 'Start SSH and Apache/Web GUI, then create a user with useradd.',
    cliPromptStyle: 'linux',
    firmwareVersion: 'Ubuntu 24.04 LTS',
    defaultGateway: '192.168.40.1',
    dnsServer: '8.8.8.8',
    interfaces: [mkIf('lnx-srv-e0', 'eth0', 'ethernet', 40, 'access', 1000, 'Primary NIC', '192.168.40.30', 24)],
    services: buildDefaultServices(['DNS', 'NTP']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-UBUSRV-01',
    uptimeSeconds: 86400 * 2,
    osProfile: {
      osFamily: 'linux',
      linuxFs: {
        '/var/www/html/index.html': '<h1>UBU-SRV-01 Apache2</h1><p>Online!</p>',
        '/home/admin/readme.txt': 'Lab task: sudo systemctl start ssh && sudo systemctl start apache2 && sudo useradd devops',
      },
      linuxUsers: [
        { username: 'root', uid: 0, groups: ['root'], home: '/root' },
        { username: 'admin', uid: 1000, groups: ['admin', 'sudo'], home: '/home/admin' },
      ],
      linuxPackages: ['openssh-server', 'apache2', 'curl', 'net-tools'],
    },
  };
  const win10: Device = {
    id: 'lnx-win10',
    templateId: 'end-win10-laptop',
    hostname: 'WIN10-LAP-01',
    displayName: 'Windows 10 Laptop',
    vendor: 'Generic',
    model: 'Windows 10 Pro',
    category: 'Laptop',
    position: { x: 620, y: 380 },
    powerState: 'on',
    location: 'Lab Desk',
    rackPosition: null,
    rackHeightU: 0,
    powerDrawWatts: 45,
    notes: 'Ping 192.168.40.30 to verify connectivity to Ubuntu Server.',
    cliPromptStyle: 'windows',
    firmwareVersion: 'Windows 10 Pro 22H2',
    defaultGateway: '192.168.40.1',
    dnsServer: '8.8.8.8',
    interfaces: [mkIf('lnx-w10-e0', 'Ethernet', 'ethernet', 40, 'access', 1000, 'Ethernet', '192.168.40.50', 24)],
    services: [],
    routes: [],
    firewallPolicies: [],
    serialNumber: 'SN-LNXW10-01',
    uptimeSeconds: 3600,
    osProfile: { osFamily: 'windows', workgroup: 'WORKGROUP', dhcpEnabled: false, networkProfile: 'Private', ipv6Enabled: true, winFirewallEnabled: true },
  };
  return {
    devices: [sw, srv, win10],
    cables: [
      { id: 'cbl-lnx-1', sourceDeviceId: sw.id, sourceInterfaceId: 'lnx-sw-1', targetDeviceId: srv.id, targetInterfaceId: 'lnx-srv-e0', type: 'lan', label: 'Ubuntu' },
      { id: 'cbl-lnx-2', sourceDeviceId: sw.id, sourceInterfaceId: 'lnx-sw-2', targetDeviceId: win10.id, targetInterfaceId: 'lnx-w10-e0', type: 'lan', label: 'Win10' },
    ],
    vlans: DEFAULT_VLANS.filter((v) => v.id === 40),
    subnets: DEFAULT_SUBNETS.filter((s) => s.vlanId === 40),
  };
}

function buildNetTroubleshootTopology() {
  const t = cloneDefault();
  const acc = t.devices.find((d) => d.id === 'dev-acc-sw');
  if (acc) {
    const g1 = acc.interfaces.find((i) => i.id === 'acc-gi1');
    if (g1) g1.enabled = false;
  }
  const dc = t.devices.find((d) => d.id === 'dev-win-srv');
  if (dc) {
    const dns = dc.services.find((s) => s.name === 'DNS');
    if (dns) dns.enabled = false;
  }
  return t;
}

function buildDataCentreTopology(): {
  devices: Device[];
  cables: Cable[];
  vlans: VLAN[];
  subnets: Subnet[];
} {
  const spineA: Device = {
    id: 'dc-spine-1',
    templateId: 'cisco-nexus-9000',
    hostname: 'SPINE-01',
    displayName: 'Spine Switch 01',
    vendor: 'Cisco',
    model: 'Nexus 93180YC',
    category: 'Switch',
    position: { x: 260, y: 120 },
    powerState: 'on',
    location: 'DC Row A',
    rackPosition: { rackId: 'A1', startU: 40, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 320,
    notes: '100G spine switch.',
    cliPromptStyle: 'cisco',
    firmwareVersion: 'NX-OS 10.3(2)',
    interfaces: [
      mkIf('sp1-e1', 'Eth1/49', 'fiber', 40, 'trunk', 100000, 'Leaf 1 Uplink', undefined, undefined, true, [10, 40]),
      mkIf('sp1-e2', 'Eth1/50', 'fiber', 40, 'trunk', 100000, 'Leaf 2 Uplink', undefined, undefined, true, [10, 40]),
      mkIf('sp1-m', 'mgmt0', 'management', 10, 'routed', 1000, 'Mgmt', '192.168.10.101', 24),
    ],
    services: buildDefaultServices(['SSH', 'SNMP', 'NTP', 'Syslog']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'NX-SP1',
    uptimeSeconds: 86400 * 90,
  };
  const spineB: Device = {
    id: 'dc-spine-2',
    templateId: 'huawei-ce6881',
    hostname: 'SPINE-02',
    displayName: 'Spine Switch 02',
    vendor: 'Huawei',
    model: 'CloudEngine 6881',
    category: 'Switch',
    position: { x: 600, y: 120 },
    powerState: 'off',
    location: 'DC Row A',
    rackPosition: { rackId: 'A1', startU: 38, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 290,
    notes: 'Redundant spine — power on to complete fabric.',
    cliPromptStyle: 'huawei',
    firmwareVersion: 'VRP8 V200R022',
    interfaces: [
      mkIf('sp2-e1', '100GE1/0/1', 'fiber', 40, 'trunk', 100000, 'Leaf 1 Redundant', undefined, undefined, true, [10, 40]),
      mkIf('sp2-e2', '100GE1/0/2', 'fiber', 40, 'trunk', 100000, 'Leaf 2 Redundant', undefined, undefined, true, [10, 40]),
    ],
    services: buildDefaultServices(['SSH', 'SNMP', 'NTP', 'Syslog']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'CE-SP2',
    uptimeSeconds: 0,
  };
  const leaf1: Device = {
    id: 'dc-leaf-1',
    templateId: 'cisco-nexus-9000',
    hostname: 'LEAF-01',
    displayName: 'Leaf Switch 01',
    vendor: 'Cisco',
    model: 'Nexus 93180YC',
    category: 'Switch',
    position: { x: 260, y: 310 },
    powerState: 'on',
    location: 'DC Row A',
    rackPosition: { rackId: 'A1', startU: 34, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 320,
    notes: 'Rack top-of-rack switch 1.',
    cliPromptStyle: 'cisco',
    firmwareVersion: 'NX-OS 10.3(2)',
    interfaces: [
      mkIf('lf1-u1', 'Eth1/49', 'fiber', 40, 'trunk', 100000, 'To Spine 1', undefined, undefined, true, [10, 40]),
      mkIf('lf1-u2', 'Eth1/50', 'fiber', 40, 'trunk', 100000, 'To Spine 2', undefined, undefined, true, [10, 40]),
      mkIf('lf1-d1', 'Eth1/1', 'fiber', 40, 'access', 25000, 'App Server 1'),
    ],
    services: buildDefaultServices(['SSH', 'SNMP', 'NTP']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'NX-LF1',
    uptimeSeconds: 86400 * 90,
  };
  const leaf2: Device = {
    id: 'dc-leaf-2',
    templateId: 'cisco-nexus-9000',
    hostname: 'LEAF-02',
    displayName: 'Leaf Switch 02',
    vendor: 'Cisco',
    model: 'Nexus 93180YC',
    category: 'Switch',
    position: { x: 600, y: 310 },
    powerState: 'on',
    location: 'DC Row B',
    rackPosition: { rackId: 'A1', startU: 32, heightU: 1 },
    rackHeightU: 1,
    powerDrawWatts: 320,
    notes: 'Rack top-of-rack switch 2.',
    cliPromptStyle: 'cisco',
    firmwareVersion: 'NX-OS 10.3(2)',
    interfaces: [
      mkIf('lf2-u1', 'Eth1/49', 'fiber', 40, 'trunk', 100000, 'To Spine 1', undefined, undefined, true, [10, 40]),
      mkIf('lf2-u2', 'Eth1/50', 'fiber', 40, 'trunk', 100000, 'To Spine 2', undefined, undefined, true, [10, 40]),
      mkIf('lf2-d1', 'Eth1/1', 'fiber', 40, 'access', 25000, 'DB Server 1'),
    ],
    services: buildDefaultServices(['SSH', 'SNMP', 'NTP']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'NX-LF2',
    uptimeSeconds: 86400 * 90,
  };
  const appSrv: Device = {
    id: 'dc-srv-1',
    templateId: 'gen-linux-srv',
    hostname: 'APP-NODE-01',
    displayName: 'App Server',
    vendor: 'Generic',
    model: 'Ubuntu 24.04 LTS',
    category: 'Server',
    position: { x: 260, y: 470 },
    powerState: 'on',
    location: 'DC Row A',
    rackPosition: { rackId: 'A1', startU: 22, heightU: 2 },
    rackHeightU: 2,
    powerDrawWatts: 240,
    notes: 'Cluster app node.',
    cliPromptStyle: 'linux',
    firmwareVersion: 'Linux 6.8',
    defaultGateway: '192.168.40.1',
    interfaces: [mkIf('app-e0', 'eth0', 'fiber', 40, 'access', 25000, 'Data', '192.168.40.21', 24)],
    services: buildDefaultServices(['SSH', 'Web GUI', 'SNMP']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'DC-APP-1',
    uptimeSeconds: 86400 * 40,
  };
  const dbSrv: Device = {
    id: 'dc-srv-2',
    templateId: 'gen-linux-srv',
    hostname: 'DB-NODE-01',
    displayName: 'Database Server',
    vendor: 'Generic',
    model: 'Ubuntu 24.04 LTS',
    category: 'Server',
    position: { x: 600, y: 470 },
    powerState: 'on',
    location: 'DC Row B',
    rackPosition: { rackId: 'A1', startU: 19, heightU: 2 },
    rackHeightU: 2,
    powerDrawWatts: 280,
    notes: 'Cluster DB node.',
    cliPromptStyle: 'linux',
    firmwareVersion: 'Linux 6.8',
    defaultGateway: '192.168.40.1',
    interfaces: [mkIf('db-e0', 'eth0', 'fiber', 40, 'access', 25000, 'Data', '192.168.40.22', 24)],
    services: buildDefaultServices(['SSH', 'SNMP']),
    routes: [],
    firewallPolicies: [],
    serialNumber: 'DC-DB-1',
    uptimeSeconds: 86400 * 40,
  };

  return {
    devices: [spineA, spineB, leaf1, leaf2, appSrv, dbSrv],
    cables: [
      { id: 'dc-c1', sourceDeviceId: spineA.id, sourceInterfaceId: 'sp1-e1', targetDeviceId: leaf1.id, targetInterfaceId: 'lf1-u1', type: 'fiber', label: '100G' },
      { id: 'dc-c2', sourceDeviceId: spineA.id, sourceInterfaceId: 'sp1-e2', targetDeviceId: leaf2.id, targetInterfaceId: 'lf2-u1', type: 'fiber', label: '100G' },
      { id: 'dc-c3', sourceDeviceId: spineB.id, sourceInterfaceId: 'sp2-e1', targetDeviceId: leaf1.id, targetInterfaceId: 'lf1-u2', type: 'fiber', label: '100G' },
      { id: 'dc-c4', sourceDeviceId: spineB.id, sourceInterfaceId: 'sp2-e2', targetDeviceId: leaf2.id, targetInterfaceId: 'lf2-u2', type: 'fiber', label: '100G' },
      { id: 'dc-c5', sourceDeviceId: leaf1.id, sourceInterfaceId: 'lf1-d1', targetDeviceId: appSrv.id, targetInterfaceId: 'app-e0', type: 'fiber', label: '25G' },
      { id: 'dc-c6', sourceDeviceId: leaf2.id, sourceInterfaceId: 'lf2-d1', targetDeviceId: dbSrv.id, targetInterfaceId: 'db-e0', type: 'fiber', label: '25G' },
    ],
    vlans: DEFAULT_VLANS.filter((v) => v.id === 10 || v.id === 40),
    subnets: DEFAULT_SUBNETS.filter((s) => s.vlanId === 10 || s.vlanId === 40),
  };
}

export const LAB_SCENARIOS: LabScenario[] = [
  {
    id: 'lab-small-office',
    title: 'Small Office Network',
    category: 'Corporate',
    difficulty: 'Beginner',
    durationMinutes: 20,
    points: 100,
    description: 'Bring a newly installed corporate office online by restoring the file server and enabling the Finance access port.',
    summary: 'Verify L1/L2 links and end-to-end reachability between workstations and servers.',
    objectives: [
      { id: 'so-1', title: 'Power on FILE-SRV-01', description: 'Restore power to the corporate file server.', points: 35, hint: 'Select FILE-SRV-01 on the canvas and click Power On in the General tab.', checkKey: 'file_srv_on' },
      { id: 'so-2', title: 'Enable SW-ACC-01 port Gi1/0/2', description: 'Bring the Finance PC switch uplink back online.', points: 35, hint: 'Select SW-ACC-01, open Interfaces, and enable Gi1/0/2.', checkKey: 'acc_gi2_up' },
      { id: 'so-3', title: 'Verify Finance PC to File Server connectivity', description: 'Ensure PC-FIN-01 can reach 192.168.40.10 over L3.', points: 30, hint: 'Once both FILE-SRV-01 and Gi1/0/2 are up, test Ping from PC-FIN-01 > Tools.', checkKey: 'fin_to_file_ok' },
    ],
    buildTopology: buildSmallOfficeTopology,
  },
  {
    id: 'lab-branch-vpn',
    title: 'Branch Office VPN',
    category: 'Branch Office',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    points: 100,
    description: 'Activate IPsec VPN services on both headquarters and branch FortiGate firewalls to establish site-to-site routing.',
    summary: 'Connect HQ-FGT-100F and BR-FGT-60F across a simulated WAN tunnel.',
    objectives: [
      { id: 'bv-1', title: 'Enable VPN service on HQ-FGT-100F', description: 'Start the IPsec/SSL VPN daemon on HQ firewall.', points: 35, hint: 'Select HQ-FGT-100F > Services > toggle VPN on.', checkKey: 'hq_vpn_on' },
      { id: 'bv-2', title: 'Enable VPN service on BR-FGT-60F', description: 'Start the IPsec/SSL VPN daemon on Branch firewall.', points: 35, hint: 'Select BR-FGT-60F > Services > toggle VPN on.', checkKey: 'br_vpn_on' },
      { id: 'bv-3', title: 'Verify Branch PC reaches HQ ERP Server', description: 'Confirm live L3 path from BR-PC-01 to 192.168.40.10.', points: 30, hint: 'Check routes on both firewalls and test Ping from BR-PC-01.', checkKey: 'br_to_hq_ok' },
    ],
    buildTopology: buildBranchVpnTopology,
  },
  {
    id: 'lab-hotel-wifi',
    title: 'Hotel Guest Wi-Fi',
    category: 'Hospitality',
    difficulty: 'Beginner',
    durationMinutes: 25,
    points: 100,
    description: 'Validate isolated guest Wi-Fi VLAN 50 delivery from the Ruckus AP to guest devices while keeping DHCP running.',
    summary: 'Ensure hospitality wireless guests can reach the gateway without touching LAN servers.',
    objectives: [
      { id: 'hw-1', title: 'Keep AP-HQ-01 powered and online', description: 'Ensure the wireless access point is operational.', points: 35, hint: 'Confirm AP-HQ-01 power state is ON and eth0 is enabled.', checkKey: 'ap_online' },
      { id: 'hw-2', title: 'Assign guest laptop to VLAN 50', description: 'Keep LAPTOP-01 wireless NIC in Guest VLAN 50.', points: 35, hint: 'Open LAPTOP-01 > Interfaces and check wlan0 VLAN is 50.', checkKey: 'laptop_vlan50' },
      { id: 'hw-3', title: 'Verify Guest DHCP & Gateway reachability', description: 'Ensure DHCP is active on FortiGate and laptop reaches 192.168.50.1.', points: 30, hint: 'Check FGT-100F > Services > DHCP is ON.', checkKey: 'guest_gw_ok' },
    ],
    buildTopology: cloneDefault,
  },
  {
    id: 'lab-school-campus',
    title: 'School Campus',
    category: 'Education',
    difficulty: 'Intermediate',
    durationMinutes: 35,
    points: 100,
    description: 'Audit multi-tier campus switching between Core and Access layers with VLAN segmentation for staff and servers.',
    summary: 'Validate fiber trunks, switch management SVIs, and DNS services.',
    objectives: [
      { id: 'sc-1', title: 'Confirm 10G Core-to-Access fiber trunk is UP', description: 'Check Te1/1/2 on Core and Te1/1/1 on Access.', points: 35, hint: 'Ensure both switches are powered on and trunk ports enabled.', checkKey: 'core_acc_up' },
      { id: 'sc-2', title: 'Verify DNS service active on DC-WIN-01', description: 'Students and staff rely on internal DNS resolution.', points: 35, hint: 'Select DC-WIN-01 > Services > verify DNS is running.', checkKey: 'dc_dns_on' },
      { id: 'sc-3', title: 'Confirm Admin PC reaches Windows Server', description: 'Validate inter-VLAN path from 192.168.20.10 to 192.168.40.11.', points: 30, hint: 'Use Ping tool on PC-ADMIN-01 targeting 192.168.40.11.', checkKey: 'admin_to_dc_ok' },
    ],
    buildTopology: cloneDefault,
  },
  {
    id: 'lab-clinic-network',
    title: 'Clinic Network',
    category: 'Healthcare',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    points: 100,
    description: 'Ensure uninterrupted healthcare operations with UPS backup power, SNMP monitoring, and isolated finance records.',
    summary: 'Validate power redundancy and encrypted perimeter services.',
    objectives: [
      { id: 'cl-1', title: 'Keep UPS-01 online for power protection', description: 'Smart-UPS must remain powered on.', points: 35, hint: 'Check UPS-01 in General inspector or Rack View.', checkKey: 'ups_on' },
      { id: 'cl-2', title: 'Enable SNMP on FGT-100F for monitoring', description: 'Clinic monitoring tracks firewall health via SNMP.', points: 35, hint: 'Select FGT-100F > Services > verify SNMP is enabled.', checkKey: 'fg_snmp_on' },
      { id: 'cl-3', title: 'Verify Finance PC reaches server gateway', description: 'Confirm billing terminal routes through 192.168.30.1.', points: 30, hint: 'Ping 192.168.40.10 from PC-FIN-01.', checkKey: 'fin_to_file_ok' },
    ],
    buildTopology: cloneDefault,
  },
  {
    id: 'lab-retail-store',
    title: 'Retail Store',
    category: 'Retail',
    difficulty: 'Beginner',
    durationMinutes: 20,
    points: 100,
    description: 'Verify retail point-of-sale connectivity, WAN handoff to ISP ONT, and NAT outbound translation.',
    summary: 'Confirm store checkout and external payment gateway path.',
    objectives: [
      { id: 'rt-1', title: 'Verify ISP-ONT-01 WAN link is UP', description: 'Carrier handoff to FortiGate wan1 must be online.', points: 35, hint: 'Inspect ISP-ONT-01 and confirm power and eth0 are up.', checkKey: 'wan_link_up' },
      { id: 'rt-2', title: 'Enable NAT on FGT-100F', description: 'Outbound payment traffic requires SNAT.', points: 35, hint: 'Select FGT-100F > Services > verify NAT is enabled.', checkKey: 'fg_nat_on' },
      { id: 'rt-3', title: 'Reach external IP 8.8.8.8 from Admin PC', description: 'Verify internet routing through ISP ONT.', points: 30, hint: 'Use Ping tool on PC-ADMIN-01 to 8.8.8.8.', checkKey: 'admin_to_inet_ok' },
    ],
    buildTopology: cloneDefault,
  },
  {
    id: 'lab-dc-leaf-spine',
    title: 'Data Centre Leaf-Spine',
    category: 'Data Centre',
    difficulty: 'Advanced',
    durationMinutes: 40,
    points: 100,
    description: 'Bring the redundant Spine switch online in a high-density Nexus/CloudEngine leaf-spine fabric and validate app-to-DB connectivity.',
    summary: 'Restore full dual-spine redundancy across 100G fiber uplinks.',
    objectives: [
      { id: 'dc-1', title: 'Power on SPINE-02', description: 'Bring the secondary CloudEngine spine switch online.', points: 40, hint: 'Select SPINE-02 and click Power On.', checkKey: 'spine2_on' },
      { id: 'dc-2', title: 'Verify both spine switches operational', description: 'SPINE-01 and SPINE-02 must both be powered on.', points: 30, hint: 'Ensure SPINE-01 remains powered on.', checkKey: 'both_spines_on' },
      { id: 'dc-3', title: 'Confirm APP-NODE-01 reaches DB-NODE-01', description: 'Validate 25G/100G L2 path across fabric.', points: 30, hint: 'Ping 192.168.40.22 from APP-NODE-01.', checkKey: 'dc_app_to_db' },
    ],
    buildTopology: buildDataCentreTopology,
  },
  {
    id: 'lab-ransomware-response',
    title: 'Ransomware Response',
    category: 'Security',
    difficulty: 'Advanced',
    durationMinutes: 35,
    points: 100,
    description: 'Contain an active lateral-movement incident originating from PC-HR-01 while enabling firewall Syslog forwarding.',
    summary: 'Isolate the compromised workstation and restore central security logging.',
    objectives: [
      { id: 'rr-1', title: 'Isolate compromised PC-HR-01', description: 'Power off PC-HR-01 or disable its eth0 interface.', points: 40, hint: 'Select PC-HR-01 and click Power Off or disable eth0.', checkKey: 'hr_isolated' },
      { id: 'rr-2', title: 'Enable Syslog on FGT-100F', description: 'Ensure perimeter security events are logged centrally.', points: 35, hint: 'Select FGT-100F > Services > enable Syslog.', checkKey: 'fg_syslog_on' },
      { id: 'rr-3', title: 'Keep File Server online and reachable by Admin', description: 'Verify FILE-SRV-01 remains accessible to PC-ADMIN-01.', points: 25, hint: 'Confirm PC-ADMIN-01 can still reach 192.168.40.10.', checkKey: 'admin_to_file_ok' },
    ],
    buildTopology: buildRansomwareTopology,
  },
  {
    id: 'lab-broken-dhcp',
    title: 'Broken DHCP',
    category: 'Troubleshooting',
    difficulty: 'Intermediate',
    durationMinutes: 25,
    points: 100,
    description: 'Users report failing IP renewals and hostname resolution. Diagnose and restore both DHCP and DNS services.',
    summary: 'Recover core infrastructure services on FortiGate and Windows Server.',
    objectives: [
      { id: 'bd-1', title: 'Restore DHCP on FGT-100F or DC-WIN-01', description: 'Enable the stopped DHCP service.', points: 40, hint: 'Check Services tab on FGT-100F and DC-WIN-01.', checkKey: 'dhcp_restored' },
      { id: 'bd-2', title: 'Restore DNS on DC-WIN-01', description: 'Start the Windows Server DNS resolver service.', points: 35, hint: 'Select DC-WIN-01 > Services > toggle DNS ON.', checkKey: 'dc_dns_on' },
      { id: 'bd-3', title: 'Confirm Admin PC reaches DC-WIN-01', description: 'Verify full path to 192.168.40.11.', points: 25, hint: 'Run Ping or DNS Lookup from PC-ADMIN-01.', checkKey: 'admin_to_dc_ok' },
    ],
    buildTopology: buildBrokenDhcpTopology,
  },
  {
    id: 'lab-wifi-dead-zones',
    title: 'Wi-Fi Dead Zones',
    category: 'Wireless',
    difficulty: 'Beginner',
    durationMinutes: 20,
    points: 100,
    description: 'Restore wireless coverage in the open office by re-enabling the disabled AP radio interface and verifying client connectivity.',
    summary: 'Bring Ruckus AP wireless interface back into service.',
    objectives: [
      { id: 'wd-1', title: 'Enable wlan0 radio on AP-HQ-01', description: 'Activate the wireless radio interface.', points: 50, hint: 'Select AP-HQ-01 > Interfaces > enable wlan0.', checkKey: 'ap_radio_on' },
      { id: 'wd-2', title: 'Verify LAPTOP-01 reaches Gateway 192.168.50.1', description: 'Confirm live wireless client connectivity.', points: 50, hint: 'Ping 192.168.50.1 from LAPTOP-01 > Tools.', checkKey: 'guest_gw_ok' },
    ],
    buildTopology: buildWifiDeadZonesTopology,
  },
  {
    id: 'lab-voip-qos',
    title: 'VoIP QoS',
    category: 'VoIP',
    difficulty: 'Intermediate',
    durationMinutes: 25,
    points: 100,
    description: 'An IP phone cannot register because its access switch port was assigned to the data VLAN instead of Voice VLAN 60.',
    summary: 'Correct access port VLAN tagging to restore telephony signaling.',
    objectives: [
      { id: 'vq-1', title: 'Assign SW-ACC-01 Gi1/0/4 to VLAN 60', description: 'Move the IP phone uplink back to the Voice VLAN.', points: 50, hint: 'Select SW-ACC-01 > Interfaces > edit Gi1/0/4 > set VLAN to 60.', checkKey: 'acc_phone_vlan60' },
      { id: 'vq-2', title: 'Verify IP-PHONE-01 reaches Voice Gateway', description: 'Confirm connectivity to 192.168.60.1.', points: 50, hint: 'Use Ping tool on IP-PHONE-01 to 192.168.60.1.', checkKey: 'phone_gw_ok' },
    ],
    buildTopology: buildVoipQosTopology,
  },
  {
    id: 'lab-firewall-hardening',
    title: 'Firewall Hardening',
    category: 'Security',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    points: 100,
    description: 'Re-enable critical perimeter security, time synchronization, and monitoring services on the corporate FortiGate 100F.',
    summary: 'Bring firewall inspection, NTP, and SNMP back into compliance.',
    objectives: [
      { id: 'fh-1', title: 'Enable Firewall service on FGT-100F', description: 'Turn stateful packet inspection back on.', points: 40, hint: 'Select FGT-100F > Services > toggle Firewall ON.', checkKey: 'fg_fw_on' },
      { id: 'fh-2', title: 'Enable NTP time synchronization', description: 'Required for accurate audit logs and certificates.', points: 30, hint: 'Select FGT-100F > Services > toggle NTP ON.', checkKey: 'fg_ntp_on' },
      { id: 'fh-3', title: 'Enable SNMP monitoring agent', description: 'Restore visibility to the NOC.', points: 30, hint: 'Select FGT-100F > Services > toggle SNMP ON.', checkKey: 'fg_snmp_on' },
    ],
    buildTopology: buildFirewallHardeningTopology,
  },
  {
    id: 'lab-redundant-core',
    title: 'Redundant Core',
    category: 'Corporate',
    difficulty: 'Advanced',
    durationMinutes: 40,
    points: 100,
    description: 'Add a second Core switch to the topology or verify core-to-firewall power and fiber redundancy inside the 42U rack.',
    summary: 'Practice scaling core switching infrastructure and verifying rack elevation.',
    objectives: [
      { id: 'rc-1', title: 'Add a second switch to the topology', description: 'Deploy an extra Switch from the Device Library.', points: 40, hint: 'Open Device Library on the left and add any Cisco/Huawei/Fortinet switch.', checkKey: 'extra_switch_added' },
      { id: 'rc-2', title: 'Assign the Core switch to a Rack U slot', description: 'Confirm SW-CORE-01 is racked in Rack A1.', points: 30, hint: 'Check Rack View or SW-CORE-01 > General > Rack U Position.', checkKey: 'core_racked' },
      { id: 'rc-3', title: 'Confirm UPS-01 is powered on', description: 'Ensure redundant power feed stays active.', points: 30, hint: 'Verify UPS-01 is powered ON.', checkKey: 'ups_on' },
    ],
    buildTopology: cloneDefault,
  },
  {
    id: 'lab-cctv-surveillance',
    title: 'CCTV Surveillance',
    category: 'Troubleshooting',
    difficulty: 'Intermediate',
    durationMinutes: 25,
    points: 100,
    description: 'Security reports the lobby camera is offline in the NVR. Power on the NVR and move the camera back into VLAN 70.',
    summary: 'Restore end-to-end video surveillance path over VLAN 70.',
    objectives: [
      { id: 'cc-1', title: 'Power on NVR-01', description: 'Bring the 32-channel recorder online.', points: 35, hint: 'Select NVR-01 and click Power On.', checkKey: 'nvr_on' },
      { id: 'cc-2', title: 'Assign CAM-LOBBY-01 eth0 to VLAN 70', description: 'Fix the misconfigured camera VLAN.', points: 35, hint: 'Select CAM-LOBBY-01 > Interfaces > set eth0 VLAN to 70.', checkKey: 'cam_vlan70' },
      { id: 'cc-3', title: 'Verify Camera reaches NVR-01 (192.168.70.10)', description: 'Confirm live L3 path between camera and recorder.', points: 30, hint: 'Ping 192.168.70.10 from CAM-LOBBY-01.', checkKey: 'cam_to_nvr_ok' },
    ],
    buildTopology: buildCctvTopology,
  },
  // === PART 3: 6 NEW ENTERPRISE IT TRAINING LABS ===
  {
    id: 'lab-win-ad-server',
    title: 'Windows Server & Active Directory',
    category: 'Corporate',
    difficulty: 'Intermediate',
    durationMinutes: 35,
    points: 100,
    description: 'Configure Windows Server 2022 as the corp.local Domain Controller with DNS, DHCP, and Active Directory, then join a Windows 10 Laptop to the domain.',
    summary: 'Practice Windows Server Manager, AD DS, DNS, DHCP, and client domain join.',
    objectives: [
      {
        id: 'ad-1',
        title: 'Enable DNS & DHCP on DC-WIN-01',
        description: 'Ensure both DNS and DHCP services are running on the Domain Controller.',
        points: 30,
        hint: 'Double-click DC-WIN-01 to open Windows Server desktop, open Services (or run Start-Service DNS; Start-Service DHCP in PowerShell).',
        checkKey: 'dc_dns_dhcp_on',
        targetDeviceId: 'dev-win-srv',
        recommendedCommands: ['Get-Service', 'Start-Service DNS', 'Start-Service DHCP'],
        guiSteps: 'Double-click DC-WIN-01 → Services → Start DNS and DHCP.',
      },
      {
        id: 'ad-2',
        title: 'Add a new AD user in corp.local',
        description: 'Create at least one additional Active Directory user account beyond the default 3 users.',
        points: 35,
        hint: 'Open Server Manager → Active Directory on DC-WIN-01 and add a new user in any OU (e.g. IT or Finance).',
        checkKey: 'dc_ad_user_added',
        targetDeviceId: 'dev-win-srv',
        recommendedCommands: ['Get-LocalUser', 'Get-LocalGroup', 'Get-ComputerInfo'],
        guiSteps: 'Double-click DC-WIN-01 → Server Manager → Active Directory → Add User.',
      },
      {
        id: 'ad-3',
        title: 'Join WIN10-LAP-01 to corp.local',
        description: 'Join the Windows 10 Laptop to the corp.local domain and confirm it can reach DC-WIN-01.',
        points: 35,
        hint: 'Double-click WIN10-LAP-01 → Settings → Network & Domain Join → click Join corp.local (and verify with ping 192.168.40.11).',
        checkKey: 'win10_domain_joined',
        targetDeviceId: 'ad-win10-lap',
        recommendedCommands: ['ipconfig /all', 'nslookup dc01.corp.local', 'ping 192.168.40.11'],
        guiSteps: 'Double-click WIN10-LAP-01 → Settings → Join Domain corp.local.',
      },
    ],
    buildTopology: buildWinAdTopology,
  },
  {
    id: 'lab-vlan-config',
    title: 'VLAN Configuration',
    category: 'Corporate',
    difficulty: 'Beginner',
    durationMinutes: 25,
    points: 100,
    description: 'Configure VLAN 10 and VLAN 20 on a Cisco Catalyst switch, verify trunk uplink, and test connectivity from Windows 10 clients.',
    summary: 'Master Cisco IOS switchport access, trunk mode, and VLAN verification.',
    objectives: [
      {
        id: 'vl-1',
        title: 'Assign SW-ACC-01 Gi1/0/1 to VLAN 20 (enabled)',
        description: 'Ensure access port Gi1/0/1 is UP and assigned to VLAN 20 for the Admin workstation.',
        points: 35,
        hint: 'Open SW-ACC-01 CLI: en → conf t → int gi1/0/1 → switchport mode access → switchport access vlan 20 → no shut.',
        checkKey: 'sw_gi1_vlan20',
        targetDeviceId: 'dev-acc-sw',
        recommendedCommands: ['en', 'sh vlan brief', 'conf t', 'int gi1/0/1', 'sw mo acc', 'sw acc vl 20', 'no shut'],
        guiSteps: 'Double-click SW-ACC-01 → Port Status → set Gi1/0/1 Mode=access, VLAN=20, Enabled.',
      },
      {
        id: 'vl-2',
        title: 'Configure Te1/1/1 as a Trunk port',
        description: 'Ensure switch uplink Te1/1/1 is enabled in trunk mode carrying VLANs 10 and 20.',
        points: 35,
        hint: 'On SW-ACC-01 CLI: int te1/1/1 → switchport mode trunk → no shut.',
        checkKey: 'sw_te1_trunk',
        targetDeviceId: 'dev-acc-sw',
        recommendedCommands: ['sh int status', 'conf t', 'int te1/1/1', 'sw mo tr', 'no shut'],
        guiSteps: 'Double-click SW-ACC-01 → Port Status → set Te1/1/1 Mode=trunk.',
      },
      {
        id: 'vl-3',
        title: 'Verify Admin PC reaches VLAN 20 gateway',
        description: 'Confirm PC-ADMIN-01 can ping 192.168.20.1 across the configured VLAN.',
        points: 30,
        hint: 'Double-click PC-ADMIN-01 → Command Prompt → run ping 192.168.20.1.',
        checkKey: 'admin_gw_ok',
        targetDeviceId: 'dev-admin-pc',
        recommendedCommands: ['ipconfig /all', 'ping 192.168.20.1', 'arp -a'],
        guiSteps: 'Open PC-ADMIN-01 → CMD → ping 192.168.20.1.',
      },
    ],
    buildTopology: buildVlanLabTopology,
  },
  {
    id: 'lab-fortigate-ngfw',
    title: 'FortiGate Firewall',
    category: 'Security',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    points: 100,
    description: 'Configure FortiGate 100F with DHCP, NAT, Firewall inspection, and an explicit LAN-to-WAN allow policy, then verify outbound connectivity.',
    summary: 'Hands-on FortiGate CLI and WebAdmin GUI configuration.',
    objectives: [
      {
        id: 'fg-1',
        title: 'Enable DHCP, NAT & Firewall on FGT-100F',
        description: 'Start DHCP, NAT, and stateful Firewall services on FGT-100F.',
        points: 35,
        hint: 'Select FGT-100F → Services (or FortiGate WebAdmin GUI) → turn ON DHCP, NAT, and Firewall.',
        checkKey: 'fg_core_services_on',
        targetDeviceId: 'dev-fg-100f',
        recommendedCommands: ['get system status', 'sh sys int', 'sh firewall policy'],
        guiSteps: 'Open FGT-100F in Browser → Network/System → verify DHCP, NAT, Firewall enabled.',
      },
      {
        id: 'fg-2',
        title: 'Create an enabled Allow Firewall Policy',
        description: 'Add at least one enabled policy allowing traffic on FGT-100F.',
        points: 35,
        hint: 'Open FGT-100F WebAdmin → Policy & Objects → Firewall Policy → Create New (Action: Allow, NAT: On).',
        checkKey: 'fg_has_allow_policy',
        targetDeviceId: 'dev-fg-100f',
        recommendedCommands: ['sh firewall policy', 'get router info routing-table all'],
        guiSteps: 'Open Browser → FGT-100F → Policy & Objects → Firewall Policy → Create Allow rule.',
      },
      {
        id: 'fg-3',
        title: 'Verify Admin PC reaches 8.8.8.8',
        description: 'Confirm traffic routes out of FortiGate WAN to 8.8.8.8.',
        points: 30,
        hint: 'Open PC-ADMIN-01 → Command Prompt → ping 8.8.8.8 and tracert 8.8.8.8.',
        checkKey: 'admin_to_inet_ok',
        targetDeviceId: 'dev-admin-pc',
        recommendedCommands: ['ping 8.8.8.8', 'tracert 8.8.8.8'],
        guiSteps: 'Open PC-ADMIN-01 → CMD → ping 8.8.8.8.',
      },
    ],
    buildTopology: buildFortiGateLabTopology,
  },
  {
    id: 'lab-sophos-xgs',
    title: 'Sophos XGS Firewall',
    category: 'Security',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    points: 100,
    description: 'Bring a Sophos XGS 116 firewall online with LAN/WAN/DMZ zones, enable DHCP & Firewall services, and verify client reachability to the server.',
    summary: 'Practice Sophos XGS WebAdmin GUI and restricted diagnostic console.',
    objectives: [
      {
        id: 'sx-1',
        title: 'Enable Firewall, NAT & DHCP on XGS-116',
        description: 'Turn on core protection and DHCP services on the Sophos XGS appliance.',
        points: 35,
        hint: 'Select XGS-116 → Services (or open Sophos WebAdmin GUI) and enable Firewall, NAT, and DHCP.',
        checkKey: 'sophos_services_on',
        targetDeviceId: 'spx-fw',
        recommendedCommands: ['system status', 'interface status', 'service status'],
        guiSteps: 'Open Browser → XGS-116 WebAdmin → toggle Firewall, NAT, DHCP ON.',
      },
      {
        id: 'sx-2',
        title: 'Add an Allow Firewall Rule on XGS-116',
        description: 'Create an active LAN-to-WAN or LAN-to-DMZ allow rule in Sophos WebAdmin.',
        points: 35,
        hint: 'Open XGS-116 in Browser → Rules & Policies → Add Firewall Rule (Allow).',
        checkKey: 'sophos_allow_rule',
        targetDeviceId: 'spx-fw',
        recommendedCommands: ['routing information', 'vpn status'],
        guiSteps: 'Open Browser → XGS-116 → Rules & Policies → Create Allow Rule.',
      },
      {
        id: 'sx-3',
        title: 'Verify Windows 10 PC reaches DMZ Web Server',
        description: 'Confirm SPX-PC-01 can reach 192.168.40.10 through XGS-116.',
        points: 30,
        hint: 'Double-click SPX-PC-01 → Command Prompt → ping 192.168.40.10.',
        checkKey: 'sophos_pc_to_dmz',
        targetDeviceId: 'spx-pc',
        recommendedCommands: ['ipconfig /all', 'ping 192.168.40.10', 'tracert 192.168.40.10'],
        guiSteps: 'Double-click SPX-PC-01 → CMD → ping 192.168.40.10.',
      },
    ],
    buildTopology: buildSophosLabTopology,
  },
  {
    id: 'lab-linux-server',
    title: 'Linux Server Administration',
    category: 'Data Centre',
    difficulty: 'Beginner',
    durationMinutes: 25,
    points: 100,
    description: 'Administer an Ubuntu 24.04 Server: inspect interfaces, start SSH and Apache/Nginx web server, create a local user, and verify connectivity from a Windows 10 Laptop.',
    summary: 'Hands-on Linux bash, systemctl services, useradd, and network testing.',
    objectives: [
      {
        id: 'lx-1',
        title: 'Start SSH service on UBU-SRV-01',
        description: 'Re-enable the stopped SSH daemon so remote administration works on port 22.',
        points: 35,
        hint: 'Double-click UBU-SRV-01 → Terminal → run: sudo systemctl start ssh',
        checkKey: 'ubu_ssh_on',
        targetDeviceId: 'lnx-srv',
        recommendedCommands: ['sudo systemctl status ssh', 'sudo systemctl start ssh', 'ss -tuln'],
        guiSteps: 'Double-click UBU-SRV-01 → Services → start SSH.',
      },
      {
        id: 'lx-2',
        title: 'Start Apache/Web service & add a Linux user',
        description: 'Start the Web GUI (apache2/nginx) service and create at least one new user via useradd.',
        points: 35,
        hint: 'In UBU-SRV-01 Terminal: sudo systemctl start apache2 && sudo useradd devops',
        checkKey: 'ubu_web_and_user',
        targetDeviceId: 'lnx-srv',
        recommendedCommands: ['sudo systemctl start apache2', 'sudo useradd devops', 'ip a'],
        guiSteps: 'Double-click UBU-SRV-01 → Users → add user; Services → enable Web GUI.',
      },
      {
        id: 'lx-3',
        title: 'Verify Windows 10 Laptop reaches UBU-SRV-01',
        description: 'Confirm WIN10-LAP-01 can ping 192.168.40.30.',
        points: 30,
        hint: 'Double-click WIN10-LAP-01 → Command Prompt → ping 192.168.40.30.',
        checkKey: 'win10_to_ubu_ok',
        targetDeviceId: 'lnx-win10',
        recommendedCommands: ['ipconfig /all', 'ping 192.168.40.30'],
        guiSteps: 'Double-click WIN10-LAP-01 → CMD → ping 192.168.40.30.',
      },
    ],
    buildTopology: buildLinuxServerLabTopology,
  },
  {
    id: 'lab-net-troubleshooting',
    title: 'Network Troubleshooting',
    category: 'Troubleshooting',
    difficulty: 'Intermediate',
    durationMinutes: 30,
    points: 100,
    description: 'Users cannot reach internal servers or resolve hostnames. Use ipconfig, ping, tracert, nslookup, and switch CLI to diagnose and fix all three injected faults.',
    summary: 'Multi-layer L1/L2/L3/DNS fault isolation and recovery.',
    objectives: [
      {
        id: 'nt-1',
        title: 'Restore SW-ACC-01 port Gi1/0/1',
        description: 'PC-ADMIN-01 has no link because its switch port is administratively down.',
        points: 30,
        hint: 'Check SW-ACC-01 with "sh int status" → enable Gi1/0/1 with "no shut".',
        checkKey: 'acc_gi1_up',
        targetDeviceId: 'dev-acc-sw',
        recommendedCommands: ['en', 'sh int status', 'conf t', 'int gi1/0/1', 'no shut'],
        guiSteps: 'Select SW-ACC-01 → Interfaces → turn Gi1/0/1 ON.',
      },
      {
        id: 'nt-2',
        title: 'Restore DNS service on DC-WIN-01',
        description: 'nslookup fails because the DNS Server service is stopped.',
        points: 35,
        hint: 'Open DC-WIN-01 → Services → start DNS (or PowerShell: Start-Service DNS).',
        checkKey: 'dc_dns_on',
        targetDeviceId: 'dev-win-srv',
        recommendedCommands: ['Get-Service', 'Start-Service DNS'],
        guiSteps: 'Double-click DC-WIN-01 → Services → Start DNS.',
      },
      {
        id: 'nt-3',
        title: 'Verify Admin PC reaches File Server & DNS',
        description: 'Confirm PC-ADMIN-01 can ping 192.168.40.10 after repairing link and DNS.',
        points: 35,
        hint: 'Open PC-ADMIN-01 → CMD → ipconfig /all → ping 192.168.40.10 → nslookup file.corp.local.',
        checkKey: 'admin_to_file_ok',
        targetDeviceId: 'dev-admin-pc',
        recommendedCommands: ['ipconfig /all', 'ping 192.168.40.10', 'nslookup file.corp.local', 'tracert 192.168.40.10'],
        guiSteps: 'Double-click PC-ADMIN-01 → CMD → ping 192.168.40.10.',
      },
    ],
    buildTopology: buildNetTroubleshootTopology,
  },
];

function hasService(devices: Device[], id: string, name: string): boolean {
  const d = devices.find((x) => x.id === id);
  return Boolean(d && d.powerState === 'on' && d.services.some((s) => s.name === name && s.enabled));
}

function canPing(devices: Device[], cables: Cable[], srcId: string, dstIp: string): boolean {
  const src = devices.find((x) => x.id === srcId);
  if (!src || src.powerState !== 'on') return false;
  return traceL3Path(src, dstIp, devices, cables).reachable;
}

export function checkLabObjective(
  objective: LabObjective,
  devices: Device[],
  cables: Cable[]
): boolean {
  switch (objective.checkKey) {
    case 'file_srv_on':
      return devices.find((d) => d.id === 'dev-file-srv')?.powerState === 'on';
    case 'acc_gi2_up':
      return Boolean(
        devices
          .find((d) => d.id === 'dev-acc-sw')
          ?.interfaces.find((i) => i.id === 'acc-gi2')?.enabled
      );
    case 'fin_to_file_ok':
      return canPing(devices, cables, 'dev-finance-pc', '192.168.40.10');
    case 'hq_vpn_on':
      return hasService(devices, 'hq-fg100', 'VPN');
    case 'br_vpn_on':
      return hasService(devices, 'br-fg60', 'VPN');
    case 'br_to_hq_ok':
      return (
        hasService(devices, 'hq-fg100', 'VPN') &&
        hasService(devices, 'br-fg60', 'VPN') &&
        canPing(devices, cables, 'br-pc', '192.168.40.10')
      );
    case 'ap_online': {
      const ap = devices.find((d) => d.id === 'dev-ap');
      return Boolean(ap && ap.powerState === 'on' && ap.interfaces.find((i) => i.id === 'ap-eth0')?.enabled);
    }
    case 'laptop_vlan50':
      return (
        devices
          .find((d) => d.id === 'dev-laptop')
          ?.interfaces.find((i) => i.id === 'lap-wlan0')?.vlanId === 50
      );
    case 'guest_gw_ok':
      return (
        hasService(devices, 'dev-fg-100f', 'DHCP') &&
        canPing(devices, cables, 'dev-laptop', '192.168.50.1')
      );
    case 'core_acc_up': {
      const c = cables.find((x) => x.id === 'cbl-core-acc');
      return Boolean(c && evaluateCableStatus(c, devices).up);
    }
    case 'dc_dns_on':
      return hasService(devices, 'dev-win-srv', 'DNS');
    case 'admin_to_dc_ok':
      return canPing(devices, cables, 'dev-admin-pc', '192.168.40.11');
    case 'ups_on':
      return devices.find((d) => d.id === 'dev-ups')?.powerState === 'on';
    case 'fg_snmp_on':
      return hasService(devices, 'dev-fg-100f', 'SNMP');
    case 'fg_nat_on':
      return hasService(devices, 'dev-fg-100f', 'NAT');
    case 'fg_fw_on':
      return hasService(devices, 'dev-fg-100f', 'Firewall');
    case 'fg_ntp_on':
      return hasService(devices, 'dev-fg-100f', 'NTP');
    case 'fg_syslog_on':
      return hasService(devices, 'dev-fg-100f', 'Syslog');
    case 'wan_link_up': {
      const c = cables.find((x) => x.id === 'cbl-wan');
      return Boolean(c && evaluateCableStatus(c, devices).up);
    }
    case 'admin_to_inet_ok':
      return canPing(devices, cables, 'dev-admin-pc', '8.8.8.8');
    case 'spine2_on':
      return devices.find((d) => d.id === 'dc-spine-2')?.powerState === 'on';
    case 'both_spines_on':
      return (
        devices.find((d) => d.id === 'dc-spine-1')?.powerState === 'on' &&
        devices.find((d) => d.id === 'dc-spine-2')?.powerState === 'on'
      );
    case 'dc_app_to_db':
      return canPing(devices, cables, 'dc-srv-1', '192.168.40.22');
    case 'hr_isolated': {
      const hr = devices.find((d) => d.id === 'dev-hr-pc');
      if (!hr) return true;
      return hr.powerState === 'off' || hr.interfaces.every((i) => !i.enabled);
    }
    case 'admin_to_file_ok':
      return canPing(devices, cables, 'dev-admin-pc', '192.168.40.10');
    case 'dhcp_restored':
      return hasService(devices, 'dev-fg-100f', 'DHCP') || hasService(devices, 'dev-win-srv', 'DHCP');
    case 'ap_radio_on':
      return Boolean(
        devices.find((d) => d.id === 'dev-ap')?.interfaces.find((i) => i.id === 'ap-wlan0')?.enabled
      );
    case 'acc_phone_vlan60':
      return (
        devices.find((d) => d.id === 'dev-acc-sw')?.interfaces.find((i) => i.id === 'acc-gi4')?.vlanId === 60
      );
    case 'phone_gw_ok':
      return canPing(devices, cables, 'dev-phone', '192.168.60.1');
    case 'extra_switch_added':
      return devices.filter((d) => d.category === 'Switch').length >= 3;
    case 'core_racked':
      return Boolean(devices.find((d) => d.id === 'dev-core-sw')?.rackPosition);
    case 'nvr_on':
      return devices.find((d) => d.id === 'dev-nvr')?.powerState === 'on';
    case 'cam_vlan70':
      return (
        devices.find((d) => d.id === 'dev-cctv')?.interfaces.find((i) => i.id === 'cam-eth0')?.vlanId === 70
      );
    case 'cam_to_nvr_ok':
      return canPing(devices, cables, 'dev-cctv', '192.168.70.10');
    // Part 3 new lab validation keys
    case 'dc_dns_dhcp_on':
      return hasService(devices, 'dev-win-srv', 'DNS') && hasService(devices, 'dev-win-srv', 'DHCP');
    case 'dc_ad_user_added': {
      const dc = devices.find((d) => d.id === 'dev-win-srv');
      return Boolean(dc && (dc.osProfile?.adUsers?.length || 0) >= 4);
    }
    case 'win10_domain_joined': {
      const lap = devices.find((d) => d.id === 'ad-win10-lap');
      return Boolean(lap?.osProfile?.domainJoined && canPing(devices, cables, 'ad-win10-lap', '192.168.40.11'));
    }
    case 'sw_gi1_vlan20': {
      const p = devices.find((d) => d.id === 'dev-acc-sw')?.interfaces.find((i) => i.id === 'acc-gi1');
      return Boolean(p && p.enabled && p.portMode === 'access' && p.vlanId === 20);
    }
    case 'sw_te1_trunk': {
      const p = devices.find((d) => d.id === 'dev-acc-sw')?.interfaces.find((i) => i.id === 'acc-te1');
      return Boolean(p && p.enabled && p.portMode === 'trunk');
    }
    case 'admin_gw_ok':
      return canPing(devices, cables, 'dev-admin-pc', '192.168.20.1');
    case 'fg_core_services_on':
      return (
        hasService(devices, 'dev-fg-100f', 'DHCP') &&
        hasService(devices, 'dev-fg-100f', 'NAT') &&
        hasService(devices, 'dev-fg-100f', 'Firewall')
      );
    case 'fg_has_allow_policy': {
      const fg = devices.find((d) => d.id === 'dev-fg-100f');
      return Boolean(fg && fg.firewallPolicies.some((p) => p.enabled && p.action === 'allow'));
    }
    case 'sophos_services_on':
      return (
        hasService(devices, 'spx-fw', 'Firewall') &&
        hasService(devices, 'spx-fw', 'NAT') &&
        hasService(devices, 'spx-fw', 'DHCP')
      );
    case 'sophos_allow_rule': {
      const sx = devices.find((d) => d.id === 'spx-fw');
      return Boolean(sx && sx.firewallPolicies.some((p) => p.enabled && p.action === 'allow'));
    }
    case 'sophos_pc_to_dmz':
      return canPing(devices, cables, 'spx-pc', '192.168.40.10');
    case 'ubu_ssh_on':
      return hasService(devices, 'lnx-srv', 'SSH');
    case 'ubu_web_and_user': {
      const srv = devices.find((d) => d.id === 'lnx-srv');
      return Boolean(srv && hasService(devices, 'lnx-srv', 'Web GUI') && (srv.osProfile?.linuxUsers?.length || 0) >= 3);
    }
    case 'win10_to_ubu_ok':
      return canPing(devices, cables, 'lnx-win10', '192.168.40.30');
    case 'acc_gi1_up':
      return Boolean(devices.find((d) => d.id === 'dev-acc-sw')?.interfaces.find((i) => i.id === 'acc-gi1')?.enabled);
    default:
      return false;
  }
}

export function evaluateLabProgress(
  lab: LabScenario,
  devices: Device[],
  cables: Cable[]
): { completedIds: string[]; score: number } {
  const completedIds: string[] = [];
  let score = 0;
  for (const obj of lab.objectives) {
    if (checkLabObjective(obj, devices, cables)) {
      completedIds.push(obj.id);
      score += obj.points;
    }
  }
  return { completedIds, score: Math.min(100, score) };
}
