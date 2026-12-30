export type Vendor = 'Cisco' | 'Huawei' | 'Ruckus' | 'Fortinet' | 'Sophos' | 'Generic';

export type DeviceCategory =
  | 'Router'
  | 'Switch'
  | 'Firewall'
  | 'Wireless AP'
  | 'Controller'
  | 'Server'
  | 'PC'
  | 'Laptop'
  | 'IP Phone'
  | 'Printer'
  | 'Camera'
  | 'NVR'
  | 'NAS'
  | 'UPS'
  | 'ISP ONT'
  | 'Load Balancer'
  | 'IP PBX'
  | 'Smartphone'
  | 'Tablet'
  | 'Smart TV'
  | 'IoT'
  | 'Cloud'
  | 'SAN'
  | 'Hypervisor';

export type PowerState = 'on' | 'off' | 'rebooting';

export type DeviceStatus = 'online' | 'offline' | 'warning' | 'unconfigured';

export type CableType = 'lan' | 'wan' | 'power' | 'fiber' | 'vpn';

export type DuplexMode = 'full' | 'half' | 'auto';

export type PortMode = 'access' | 'trunk' | 'routed';

export type ServiceName =
  | 'DHCP'
  | 'DNS'
  | 'NAT'
  | 'Firewall'
  | 'VPN'
  | 'Web GUI'
  | 'SSH'
  | 'SNMP'
  | 'NTP'
  | 'Syslog';

export type LogCategory =
  | 'System'
  | 'Network'
  | 'Firewall'
  | 'Security'
  | 'VPN'
  | 'DHCP'
  | 'DNS'
  | 'Interface'
  | 'Device';

export type FaultType =
  | 'cable_unplugged'
  | 'wrong_vlan'
  | 'dhcp_failure'
  | 'ip_conflict'
  | 'dns_failure'
  | 'gateway_down'
  | 'poe_failure'
  | 'network_loop';

export interface ServiceConfig {
  name: ServiceName;
  enabled: boolean;
  port: number;
  protocol: 'TCP' | 'UDP' | 'TCP/UDP' | 'IP';
  description: string;
}

export interface IPAddressConfig {
  ip: string;
  cidr: number;
  subnetMask?: string;
  gateway?: string;
}

export interface Subnet {
  id: string;
  name: string;
  cidr: string;
  network: string;
  mask: string;
  gateway: string;
  vlanId?: number;
  dhcpPoolStart?: string;
  dhcpPoolEnd?: string;
}

export interface VLAN {
  id: number;
  name: string;
  subnet: string;
  gateway: string;
  description?: string;
  color?: string;
}

export interface NetworkInterface {
  id: string;
  name: string;
  alias?: string;
  role?: 'WAN' | 'LAN' | 'DMZ' | 'MGMT' | 'Undefined';
  allowAccess?: string[];
  dhcpMode?: 'Static' | 'DHCP' | 'Manual';
  type: 'ethernet' | 'fiber' | 'wan' | 'wireless' | 'power' | 'virtual' | 'management';
  mac: string;
  enabled: boolean;
  ip?: string;
  cidr?: number;
  vlanId: number;
  allowedVlans?: number[];
  portMode: PortMode;
  speedMbps: number;
  duplex: DuplexMode;
  description: string;
  isVirtual?: boolean;
}

export interface Route {
  id: string;
  destination: string; // e.g. '0.0.0.0/0' or '192.168.50.0/24'
  nextHop: string;
  interfaceName: string;
  administrativeDistance: number;
  metric?: number;
  status: 'active' | 'inactive';
  type?: 'static' | 'connected' | 'default';
  comment?: string;
}

export interface PolicyRoute {
  id: string;
  seq: number;
  incomingInterface: string;
  sourceCidr: string;
  destinationCidr: string;
  protocol: string;
  gateway: string;
  outgoingInterface: string;
  enabled: boolean;
}

export interface FirewallPolicy {
  id: string;
  policyId?: number;
  name: string;
  sourceZone: string;
  destinationZone: string;
  incomingInterface?: string;
  outgoingInterface?: string;
  sourceCidr: string;
  destinationCidr: string;
  protocol?: 'ANY' | 'ICMP' | 'TCP' | 'UDP';
  service: string;
  sourcePort?: string;
  destinationPort?: string;
  schedule?: string;
  action: 'allow' | 'deny' | 'reject';
  enabled: boolean;
  nat?: boolean;
  log?: boolean;
  hitCount?: number;
  comments?: string;
}

export interface AddressObject {
  id: string;
  name: string;
  type: 'subnet' | 'iprange' | 'fqdn' | 'host';
  value: string;
  interface?: string;
  comment?: string;
}

export interface AddressGroup {
  id: string;
  name: string;
  members: string[];
  comment?: string;
}

export interface ServiceObject {
  id: string;
  name: string;
  protocol: 'TCP' | 'UDP' | 'ICMP' | 'TCP/UDP' | 'IP';
  ports: string;
  category: string;
}

export interface ServiceGroup {
  id: string;
  name: string;
  members: string[];
}

export interface VirtualIP {
  id: string;
  name: string;
  externalInterface: string;
  externalIp: string;
  mappedIp: string;
  externalPort: string;
  mappedPort: string;
  enabled: boolean;
}

export interface IpPool {
  id: string;
  name: string;
  type: 'overload' | 'one-to-one';
  startIp: string;
  endIp: string;
}

export interface ScheduleObject {
  id: string;
  name: string;
  type: 'recurring' | 'onetime';
  days: string;
  hours: string;
}

export interface SecurityProfileConfig {
  id: string;
  type: 'antivirus' | 'webfilter' | 'dnsfilter' | 'appcontrol' | 'ips' | 'filefilter' | 'sslinspection';
  name: string;
  enabled: boolean;
  mode: 'Monitor' | 'Block' | 'Inspect' | 'Proxy';
  details: string;
  blockedCategories: string[];
  hitCount: number;
}

export interface VpnTunnelConfig {
  id: string;
  name: string;
  type: 'ipsec' | 'ssl';
  enabled: boolean;
  peerAddress: string;
  localInterface: string;
  localNetworks: string[];
  remoteNetworks: string[];
  authentication: 'Pre-shared Key' | 'Certificate' | 'RADIUS' | 'Local User';
  phase1: string;
  phase2: string;
  status: 'up' | 'down';
  rxBytes: number;
  txBytes: number;
  comment?: string;
}

export interface LocalUser {
  id: string;
  username: string;
  email: string;
  group: string;
  status: 'enabled' | 'disabled';
  twoFactor: boolean;
  authMethod: 'Local' | 'LDAP' | 'RADIUS';
}

export interface UserGroup {
  id: string;
  name: string;
  members: string[];
  accessPolicy: string;
}

export interface DhcpServerConfig {
  id: string;
  interfaceName: string;
  vlanId: number;
  gateway: string;
  netmask: string;
  rangeStart: string;
  rangeEnd: string;
  dnsServer: string;
  leaseTimeHours: number;
  enabled: boolean;
}

export interface ZoneConfig {
  id: string;
  name: string;
  type: 'LAN' | 'WAN' | 'DMZ' | 'VPN' | 'WiFi';
  interfaces: string[];
  description: string;
}

export interface AdminAccount {
  id: string;
  username: string;
  profile: string;
  trustedHosts: string;
  twoFactor: boolean;
  lastLogin: string;
}

export interface FirewallObjectsStore {
  addresses: AddressObject[];
  addressGroups: AddressGroup[];
  serviceObjects: ServiceObject[];
  serviceGroups: ServiceGroup[];
  virtualIps: VirtualIP[];
  ipPools: IpPool[];
  schedules: ScheduleObject[];
}

export interface RackPosition {
  rackId: string;
  startU: number; // 1 to 42 (bottom is 1, top is 42)
  heightU: number; // e.g. 1, 2, 4
}

export interface DeviceTemplate {
  templateId: string;
  vendor: Vendor;
  model: string;
  displayName: string;
  category: DeviceCategory;
  defaultHostnamePrefix: string;
  rackHeightU: number;
  powerDrawWatts: number;
  cliPromptStyle: 'fortigate' | 'cisco' | 'huawei' | 'ruckus' | 'sophos' | 'linux' | 'windows' | 'generic';
  firmwareVersion: string;
  defaultInterfaces: Array<{
    name: string;
    type: NetworkInterface['type'];
    speedMbps: number;
    portMode: PortMode;
    vlanId?: number;
    description: string;
  }>;
  defaultServices: ServiceName[];
  description: string;
}

export interface AdUser {
  username: string;
  displayName: string;
  ou: string;
  groups: string[];
  enabled: boolean;
  passwordPolicy?: string;
}

export interface AdGroup {
  name: string;
  scope: 'Global' | 'Domain Local' | 'Universal';
  members: string[];
}

export interface FileShare {
  name: string;
  path: string;
  permissions: Array<{ principal: string; access: 'Read' | 'Write' | 'Deny' }>;
}

export interface DnsZoneRecord {
  type: 'A' | 'AAAA' | 'CNAME' | 'MX' | 'PTR';
  host: string;
  value: string;
  ttl: number;
}

export interface DnsZone {
  name: string;
  type: 'Forward' | 'Reverse';
  records: DnsZoneRecord[];
}

export interface DhcpReservation {
  name: string;
  mac: string;
  ip: string;
}

export interface DhcpExclusion {
  startIp: string;
  endIp: string;
}

export interface IisSite {
  name: string;
  port: number;
  path: string;
  status: 'Started' | 'Stopped';
}

export interface GpoItem {
  name: string;
  scope: string;
  enabled: boolean;
  summary: string;
}

export type CustomOsKind = 'image' | 'bundle' | 'config' | 'html';

export type CustomOsLaunchTarget = 'windows' | 'linux' | 'switch' | 'browser' | 'cli' | 'html';

export type DeviceLibrarySection = 'endpoints' | 'servers' | 'network' | 'security' | 'infra';

export interface CustomHtmlDesign {
  fileName: string;
  title: string;
  fileSize: number;
  checksum: string;
  content: string;
  uploadedAt: string;
  imageId?: string;
}

export interface CustomOsImageRecord {
  id: string;
  name: string;
  version: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  extension: string;
  checksum: string;
  checksumPartial?: boolean;
  blobStored: boolean;
  kind: CustomOsKind;
  osFamily: NonNullable<DeviceOsProfile['osFamily']>;
  cliPromptStyle: DeviceTemplate['cliPromptStyle'];
  launchMode: CustomOsLaunchTarget;
  deviceCategory?: DeviceCategory;
  librarySection?: DeviceLibrarySection;
  htmlContent?: string;
  banner?: string;
  notes?: string;
  files?: Record<string, string>;
  packages?: string[];
  customCommands?: Record<string, string[]>;
  configText?: string;
  uploadedAt: string;
}

export interface CustomOsMountInfo {
  imageId: string;
  name: string;
  version: string;
  fileName: string;
  fileSize: number;
  checksum: string;
  checksumPartial?: boolean;
  kind: CustomOsKind;
  osFamily: NonNullable<DeviceOsProfile['osFamily']>;
  cliPromptStyle: DeviceTemplate['cliPromptStyle'];
  launchMode: CustomOsLaunchTarget;
  banner?: string;
  customCommands?: Record<string, string[]>;
  bootedAt: string;
}

export interface DefaultOsBackup {
  firmwareVersion: string;
  cliPromptStyle: DeviceTemplate['cliPromptStyle'];
  osFamily?: DeviceOsProfile['osFamily'];
}

export interface DeviceOsProfile {
  osFamily?: 'windows' | 'windows_server' | 'linux' | 'macos' | 'chromeos' | 'ios' | 'android' | 'embedded';
  domain?: string;
  domainJoined?: boolean;
  isDomainController?: boolean;
  workgroup?: string;
  dhcpEnabled?: boolean;
  networkProfile?: 'Private' | 'Public' | 'Domain';
  ipv6Enabled?: boolean;
  ipv6Address?: string;
  winFirewallEnabled?: boolean;
  adOUs?: string[];
  adUsers?: AdUser[];
  adGroups?: AdGroup[];
  adPasswordMinLength?: number;
  gpoList?: GpoItem[];
  fileShares?: FileShare[];
  dnsZones?: DnsZone[];
  dnsForwarders?: string[];
  dhcpReservations?: DhcpReservation[];
  dhcpExclusions?: DhcpExclusion[];
  iisSites?: IisSite[];
  winFiles?: Record<string, string>;
  linuxFs?: Record<string, string>;
  linuxUsers?: Array<{ username: string; uid: number; groups: string[]; home: string }>;
  linuxPackages?: string[];
  poeDisabledPorts?: string[];
  portSecurityPorts?: Record<string, { enabled: boolean; maxMac: number }>;
  stpEnabled?: boolean;
  lldpEnabled?: boolean;
  lagGroups?: Array<{ id: string; members: string[]; mode: string }>;
  customOs?: CustomOsMountInfo;
  customHtml?: CustomHtmlDesign;
  defaultOsBackup?: DefaultOsBackup;
}

export interface Device {
  id: string;
  templateId: string;
  hostname: string;
  displayName: string;
  vendor: Vendor;
  model: string;
  category: DeviceCategory;
  position: { x: number; y: number };
  powerState: PowerState;
  location: string;
  rackPosition: RackPosition | null;
  rackHeightU: number;
  powerDrawWatts: number;
  notes: string;
  cliPromptStyle: DeviceTemplate['cliPromptStyle'];
  firmwareVersion: string;
  defaultGateway?: string;
  dnsServer?: string;
  interfaces: NetworkInterface[];
  services: ServiceConfig[];
  routes: Route[];
  firewallPolicies: FirewallPolicy[];
  firewallObjects?: FirewallObjectsStore;
  securityProfiles?: SecurityProfileConfig[];
  vpnTunnels?: VpnTunnelConfig[];
  users?: LocalUser[];
  userGroups?: UserGroup[];
  policyRoutes?: PolicyRoute[];
  dhcpScopes?: DhcpServerConfig[];
  zones?: ZoneConfig[];
  admins?: AdminAccount[];
  dnsRecords?: Record<string, string>;
  dhcpLeases?: Array<{ ip: string; mac: string; hostname: string; vlanId: number; expiresIn: string }>;
  serialNumber: string;
  uptimeSeconds: number;
  licenseExpiry?: string;
  role?: string;
  startupConfig?: string;
  startupConfigSavedAt?: string;
  startupState?: {
    hostname: string;
    defaultGateway?: string;
    dnsServer?: string;
    interfaces: NetworkInterface[];
    routes: Route[];
    firewallPolicies: FirewallPolicy[];
  };
  osProfile?: DeviceOsProfile;
}

export interface Cable {
  id: string;
  sourceDeviceId: string;
  sourceInterfaceId: string;
  targetDeviceId: string;
  targetInterfaceId: string;
  type: CableType;
  label?: string;
  bandwidthMbps?: number;
}

export interface Fault {
  id: string;
  title: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  faultType?: FaultType;
  deviceId?: string;
  interfaceId?: string;
  cableId?: string;
  resolved: boolean;
  timestamp: string;
  restoreData?: {
    kind: FaultType;
    prevPowerState?: PowerState;
    prevEnabled?: boolean;
    prevVlanId?: number;
    prevIp?: string;
    prevCidr?: number;
    prevServiceEnabled?: boolean;
    prevServiceName?: ServiceName;
    removedCable?: Cable;
    createdCableId?: string;
    targetDeviceId?: string;
    targetInterfaceId?: string;
  };
}

export interface PacketEvent {
  id: string;
  timestamp: string;
  protocol: 'ICMP' | 'ARP' | 'DNS' | 'TCP' | 'UDP' | 'DHCP' | 'SYSTEM' | 'L2' | 'L3' | 'HTTP' | 'HTTPS' | 'VPN';
  category?: LogCategory;
  sourceIp?: string;
  destinationIp?: string;
  sourceDeviceId?: string;
  destinationDeviceId?: string;
  relatedDeviceId?: string;
  summary: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  details?: string;
}

export type PacketProtocol =
  | 'ARP'
  | 'DHCP'
  | 'DNS'
  | 'ICMP'
  | 'HTTP'
  | 'HTTPS'
  | 'TCP'
  | 'UDP'
  | 'SIP'
  | 'RTP'
  | 'SNMP'
  | 'NTP';

export interface CapturedPacket {
  id: string;
  no: number;
  timestamp: string;
  sourceIp: string;
  destinationIp: string;
  sourceMac: string;
  destinationMac: string;
  sourcePort?: number;
  destinationPort?: number;
  protocol: PacketProtocol;
  length: number;
  info: string;
  deviceId?: string;
  interfaceName?: string;
  action?: 'allow' | 'deny' | 'reject' | 'info';
  ethHeader: string[];
  ipHeader: string[];
  l4Header: string[];
  appSummary: string;
  hexDump: string[];
}

export type LabCategory =
  | 'Corporate'
  | 'Branch Office'
  | 'Hospitality'
  | 'Education'
  | 'Healthcare'
  | 'Retail'
  | 'Data Centre'
  | 'Security'
  | 'Troubleshooting'
  | 'Wireless'
  | 'VoIP';

export interface LabObjective {
  id: string;
  title: string;
  description: string;
  points: number;
  hint: string;
  checkKey: string;
  targetDeviceId?: string;
  recommendedCommands?: string[];
  guiSteps?: string;
}

export interface LabScenario {
  id: string;
  title: string;
  category: LabCategory;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  durationMinutes: number;
  points: number;
  description: string;
  summary: string;
  objectives: LabObjective[];
  buildTopology: () => {
    devices: Device[];
    cables: Cable[];
    vlans: VLAN[];
    subnets: Subnet[];
  };
}

export interface ActiveLabState {
  labId: string;
  startedAt: string;
  completedObjectiveIds: string[];
  score: number;
  revealedHints: string[];
  executedCommands?: Array<{
    deviceId: string;
    command: string;
    ok: boolean;
    timestamp: string;
  }>;
}

export interface ProjectSnapshot {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  deviceCount: number;
  cableCount: number;
  data: Project;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  devices: Device[];
  cables: Cable[];
  vlans: VLAN[];
  subnets: Subnet[];
  faults: Fault[];
  activeLab: ActiveLabState | null;
}

export type AppTab =
  | 'topology'
  | 'rack'
  | 'labs'
  | 'browser'
  | 'troubleshoot'
  | 'capture'
  | 'docs';

export type LearningMode = 'beginner' | 'intermediate' | 'expert';

export interface UIPreferences {
  showGrid: boolean;
  snapToGrid: boolean;
  showTrafficAnimation: boolean;
  showMinimap: boolean;
  libraryOpen: boolean;
  learningMode?: LearningMode;
}

export interface PingResult {
  success: boolean;
  sourceDeviceId: string;
  sourceIp: string;
  targetInput: string;
  targetIp: string;
  targetDeviceId?: string;
  statusText: 'Success' | 'Request timeout' | 'Destination unreachable' | 'Network unreachable';
  ttl: number;
  latencyMs: number;
  packetsSent: number;
  packetsReceived: number;
  packetLossPct: number;
  reason: string;
  hops: string[];
  lines: string[];
  blockedByFirewall?: {
    firewallId: string;
    firewallHostname: string;
    policyId: string;
    policyName: string;
    action: 'deny' | 'reject';
  };
  matchedFirewallHits?: Array<{ firewallId: string; policyId: string; action: 'allow' | 'deny' | 'reject'; policyName: string }>;
}

export interface TracerouteHop {
  hop: number;
  ip: string;
  hostname: string;
  latencyMs: number;
  status: 'ok' | 'timeout' | 'unreachable';
}

export interface TracerouteResult {
  success: boolean;
  targetInput: string;
  targetIp: string;
  hops: TracerouteHop[];
  reason: string;
}

export interface DnsLookupResult {
  success: boolean;
  query: string;
  serverIp: string;
  records: Array<{ type: 'A' | 'PTR'; name: string; value: string; ttl: number }>;
  reason: string;
}

export interface PortScanResult {
  success: boolean;
  targetIp: string;
  reachable: boolean;
  openPorts: Array<{ port: number; protocol: string; service: string; state: 'open' | 'closed' | 'filtered' }>;
  reason: string;
}

export interface WolResult {
  success: boolean;
  targetMac: string;
  targetDeviceId?: string;
  message: string;
}

export interface CliCommandResult {
  lines: string[];
  clear?: boolean;
  exit?: boolean;
  isError?: boolean;
  echoPrompt?: string;
  nextSession?: Record<string, unknown>;
  mutations?: Array<Record<string, unknown>>;
  streamPing?: {
    target: string;
    bytes: number;
    timeoutMs: number;
    resolveHostname?: boolean;
    ipv6?: boolean;
    resolvedLabel?: string;
    targetIp?: string;
  };
  mutation?: {
    kind: 'toggle_interface' | 'set_device_power' | 'toggle_service';
    interfaceId?: string;
    enabled?: boolean;
    powerState?: PowerState;
    serviceName?: ServiceName;
  };
}
