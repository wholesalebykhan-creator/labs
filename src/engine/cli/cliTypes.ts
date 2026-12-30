import type {
  Device,
  DeviceOsProfile,
  DhcpServerConfig,
  FirewallPolicy,
  NetworkInterface,
  PacketProtocol,
  PowerState,
  Route,
  ServiceName,
  VLAN,
} from '../../types/network';

export type CliVendorMode =
  | 'cisco_ios'
  | 'cisco_ios_xe'
  | 'fortigate'
  | 'fortiswitch'
  | 'huawei'
  | 'sophos'
  | 'ruckus'
  | 'linux'
  | 'windows_cmd'
  | 'windows_ps'
  | 'generic';

export type CiscoModeLevel = 'user' | 'privileged' | 'config' | 'config-if' | 'config-vlan';
export type HuaweiModeLevel = 'user' | 'system' | 'interface' | 'vlan';

export interface CliSessionState {
  vendorMode: CliVendorMode;
  ciscoLevel: CiscoModeLevel;
  huaweiLevel: HuaweiModeLevel;
  ruckusLevel: CiscoModeLevel;
  /** Stack for FortiGate hierarchical config (e.g. ['system interface'] or ['system interface', 'port1']) */
  fortiStack: string[];
  /** Draft entry values while inside FortiGate edit <key> before `next` commits */
  fortiDraft: Record<string, string | number | boolean | string[]> | null;
  selectedInterfaceId?: string;
  selectedInterfaceName?: string;
  selectedVlanId?: number;
  cwd?: string;
  cmdHistory?: string[];
  dnsCacheCleared?: boolean;
  dnsCache?: Array<{ name: string; type: 'A' | 'AAAA' | 'PTR' | 'CNAME'; value: string; ttl: number }>;
  arpCleared?: boolean;
}

export type CliMutation =
  | { kind: 'set_hostname'; hostname: string }
  | { kind: 'update_interface'; interfaceId: string; patch: Partial<NetworkInterface> }
  | { kind: 'add_virtual_interface'; iface: Omit<NetworkInterface, 'id' | 'mac'> }
  | { kind: 'upsert_vlan'; vlan: VLAN }
  | { kind: 'add_route'; route: Omit<Route, 'id'> }
  | { kind: 'delete_route'; destination: string }
  | { kind: 'set_default_gateway'; gateway: string }
  | { kind: 'set_dns_server'; dnsServer: string }
  | { kind: 'toggle_service'; serviceName: ServiceName; enabled: boolean }
  | { kind: 'upsert_firewall_policy'; policy: FirewallPolicy }
  | { kind: 'delete_firewall_policy'; policyId: string }
  | { kind: 'upsert_firewall_address'; name: string; value: string; addrType: 'subnet' | 'host' | 'fqdn' }
  | { kind: 'upsert_dhcp_scope'; scope: DhcpServerConfig }
  | { kind: 'delete_dhcp_scope'; scopeId: string }
  | { kind: 'patch_os_profile'; patch: Partial<DeviceOsProfile> }
  | { kind: 'save_startup_config'; configText: string }
  | { kind: 'reboot_to_startup' }
  | { kind: 'set_device_power'; powerState: PowerState }
  | {
      kind: 'emit_packet';
      packet: {
        sourceIp: string;
        destinationIp: string;
        sourcePort?: number;
        destinationPort?: number;
        protocol: PacketProtocol;
        info: string;
        deviceId?: string;
        interfaceName?: string;
        action?: 'allow' | 'deny' | 'reject' | 'info';
      };
    }
  | { kind: 'increment_policy_hit'; firewallId: string; policyId: string }
  | {
      kind: 'log_event';
      protocol: 'ICMP' | 'ARP' | 'DNS' | 'TCP' | 'UDP' | 'DHCP' | 'SYSTEM' | 'L2' | 'L3' | 'HTTP' | 'HTTPS' | 'VPN';
      category: 'System' | 'Network' | 'Firewall' | 'Security' | 'VPN' | 'DHCP' | 'DNS' | 'Interface' | 'Device';
      summary: string;
      severity: 'info' | 'success' | 'warning' | 'error';
    };

export interface CliExecutionOutput {
  lines: string[];
  clear?: boolean;
  exit?: boolean;
  isError?: boolean;
  nextSession: CliSessionState;
  mutations: CliMutation[];
  streamPing?: {
    target: string;
    bytes: number;
    timeoutMs: number;
    resolveHostname?: boolean;
    ipv6?: boolean;
    resolvedLabel?: string;
    targetIp?: string;
  };
}

export interface CliCompletionResult {
  completedInput: string;
  candidates: string[];
  isAmbiguous: boolean;
}

export function detectVendorMode(device: Device): CliVendorMode {
  const customStyle = device.osProfile?.customOs?.cliPromptStyle;
  if (customStyle) {
    if (customStyle === 'cisco') return 'cisco_ios';
    if (customStyle === 'fortigate') return 'fortigate';
    if (customStyle === 'huawei') return 'huawei';
    if (customStyle === 'sophos') return 'sophos';
    if (customStyle === 'ruckus') return 'ruckus';
    if (customStyle === 'linux') return 'linux';
    if (customStyle === 'windows') return 'windows_cmd';
    return 'generic';
  }
  const v = device.vendor.toLowerCase();
  const m = device.model.toLowerCase();
  if (v === 'cisco') {
    if (m.includes('9300') || m.includes('nexus') || m.includes('isr') || m.includes('4331') || m.includes('4431')) {
      return 'cisco_ios_xe';
    }
    return 'cisco_ios';
  }
  if (v === 'fortinet') {
    if (device.category === 'Switch' || m.includes('fortiswitch') || m.includes('fsw')) {
      return 'fortiswitch';
    }
    return 'fortigate';
  }
  if (v === 'huawei') return 'huawei';
  if (v === 'sophos') return 'sophos';
  if (v === 'ruckus') return 'ruckus';
  if (device.cliPromptStyle === 'linux' || (device.category === 'Server' && !m.includes('windows'))) {
    return 'linux';
  }
  if (device.cliPromptStyle === 'cisco') return 'cisco_ios';
  if (device.cliPromptStyle === 'fortigate') return 'fortigate';
  if (device.cliPromptStyle === 'huawei') return 'huawei';
  if (device.cliPromptStyle === 'sophos') return 'sophos';
  if (device.cliPromptStyle === 'ruckus') return 'ruckus';
  if (device.cliPromptStyle === 'windows') return 'windows_cmd';
  return 'generic';
}

export function getVendorModeLabel(mode: CliVendorMode): string {
  switch (mode) {
    case 'cisco_ios':
      return 'Cisco IOS';
    case 'cisco_ios_xe':
      return 'Cisco IOS XE';
    case 'fortigate':
      return 'FortiOS CLI';
    case 'fortiswitch':
      return 'FortiSwitch CLI';
    case 'huawei':
      return 'Huawei VRP';
    case 'sophos':
      return 'Sophos XGS CLI';
    case 'ruckus':
      return 'Ruckus ICX';
    case 'linux':
      return 'Linux Shell';
    case 'windows_cmd':
      return 'Windows CMD';
    case 'windows_ps':
      return 'Windows PowerShell';
    default:
      return 'Generic CLI';
  }
}

export function createInitialCliSession(device: Device): CliSessionState {
  return {
    vendorMode: detectVendorMode(device),
    ciscoLevel: 'user',
    huaweiLevel: 'user',
    ruckusLevel: 'user',
    fortiStack: [],
    fortiDraft: null,
  };
}
