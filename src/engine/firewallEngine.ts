import type {
  Device,
  FirewallObjectsStore,
  FirewallPolicy,
  LocalUser,
  PolicyRoute,
  SecurityProfileConfig,
  UserGroup,
  VpnTunnelConfig,
  ZoneConfig,
} from '../types/network';
import { isIpInSubnet, isValidIPv4 } from './ipUtils';

export interface FirewallTrafficRequest {
  sourceIp: string;
  destinationIp: string;
  protocol: 'ICMP' | 'TCP' | 'UDP' | 'ANY';
  service?: string;
  destinationPort?: number;
  sourcePort?: number;
}

export interface FirewallEvalResult {
  allowed: boolean;
  action: 'allow' | 'deny' | 'reject';
  matchedPolicy: FirewallPolicy | null;
  firewallId: string;
  firewallHostname: string;
  natApplied: boolean;
  logged: boolean;
  reason: string;
}

/**
 * Checks whether an IP matches a policy CIDR/address selector.
 */
function matchesAddress(ip: string, selector: string): boolean {
  const s = (selector || '').trim().toUpperCase();
  if (!s || s === 'ALL' || s === 'ANY' || s === '0.0.0.0/0') return true;
  if (!isValidIPv4(ip)) return false;

  if (s === 'INTERNAL' || s === 'RFC1918' || s === 'LAN') {
    return (
      isIpInSubnet(ip, '10.0.0.0/8') ||
      isIpInSubnet(ip, '172.16.0.0/12') ||
      isIpInSubnet(ip, '192.168.0.0/16')
    );
  }
  if (selector.includes('/')) {
    return isIpInSubnet(ip, selector.trim());
  }
  if (isValidIPv4(selector.trim())) {
    return ip === selector.trim();
  }
  return true;
}

function matchesService(
  req: FirewallTrafficRequest,
  policy: FirewallPolicy
): boolean {
  const pSvc = (policy.service || 'ALL').trim().toUpperCase();
  const pProto = (policy.protocol || 'ANY').toUpperCase();

  if (pProto !== 'ANY' && req.protocol !== 'ANY' && pProto !== req.protocol) {
    return false;
  }

  if (pSvc === 'ALL' || pSvc === 'ANY') return true;

  const tokens = pSvc.split(/[\/,\s]+/).filter(Boolean);
  const reqSvc = (req.service || '').toUpperCase();

  for (const tok of tokens) {
    if (tok === 'ALL' || tok === 'ANY') return true;
    if (req.protocol === 'ICMP' && (tok === 'ICMP' || tok === 'PING' || tok === 'ALL_ICMP')) {
      return true;
    }
    if (reqSvc && tok === reqSvc) return true;
    if (req.destinationPort === 443 && (tok === 'HTTPS' || tok === 'WEB' || tok === '443')) return true;
    if (req.destinationPort === 4444 && (tok === 'HTTPS' || tok === 'WEB' || tok === '4444' || tok === 'SOPHOS')) return true;
    if (req.destinationPort === 80 && (tok === 'HTTP' || tok === 'WEB' || tok === '80')) return true;
    if (req.destinationPort === 53 && (tok === 'DNS' || tok === '53')) return true;
    if (req.destinationPort === 22 && (tok === 'SSH' || tok === '22')) return true;
    if (req.destinationPort === 445 && (tok === 'SMB' || tok === '445')) return true;
    if (req.destinationPort === 67 && (tok === 'DHCP' || tok === '67')) return true;
    if (policy.destinationPort && req.destinationPort && String(req.destinationPort) === policy.destinationPort.trim()) {
      return true;
    }
  }

  // If protocol matches explicitly and service didn't mention a specific port
  if (pProto !== 'ANY' && pProto === req.protocol && pSvc === pProto) return true;

  return false;
}

/**
 * Shared ordered firewall policy evaluator used identically by FortiGate, Sophos,
 * Ping, Traceroute, DNS, Browser, and Packet Capture.
 */
export function evaluateFirewallPolicy(
  firewall: Device,
  req: FirewallTrafficRequest
): FirewallEvalResult {
  // If firewall inspection service itself is disabled, permit traffic transparently
  const fwServiceEnabled = firewall.services.some((s) => s.name === 'Firewall' && s.enabled);
  const natEnabled = firewall.services.some((s) => s.name === 'NAT' && s.enabled);

  if (!fwServiceEnabled) {
    return {
      allowed: true,
      action: 'allow',
      matchedPolicy: null,
      firewallId: firewall.id,
      firewallHostname: firewall.hostname,
      natApplied: natEnabled,
      logged: false,
      reason: `Firewall inspection disabled on ${firewall.hostname}; traffic permitted.`,
    };
  }

  const ordered = firewall.firewallPolicies.filter((p) => p.enabled);

  for (const policy of ordered) {
    const srcMatch = matchesAddress(req.sourceIp, policy.sourceCidr);
    const dstMatch = matchesAddress(req.destinationIp, policy.destinationCidr);
    const svcMatch = matchesService(req, policy);

    if (srcMatch && dstMatch && svcMatch) {
      const allowed = policy.action === 'allow';
      return {
        allowed,
        action: policy.action,
        matchedPolicy: policy,
        firewallId: firewall.id,
        firewallHostname: firewall.hostname,
        natApplied: Boolean(policy.nat && natEnabled && allowed),
        logged: Boolean(policy.log),
        reason: allowed
          ? `Permitted by policy #${policy.policyId ?? policy.id} "${policy.name}" on ${firewall.hostname}.`
          : `${policy.action === 'reject' ? 'Rejected' : 'Denied'} by policy #${policy.policyId ?? policy.id} "${policy.name}" on ${firewall.hostname}.`,
      };
    }
  }

  // If no explicit policy matched, default permit for management/same-RFC1918 lab flows unless a user adds a catch-all deny
  const hasAnyDenyAll = ordered.some(
    (p) =>
      p.action !== 'allow' &&
      (p.sourceCidr === '0.0.0.0/0' || p.sourceCidr.toUpperCase() === 'ALL') &&
      (p.destinationCidr === '0.0.0.0/0' || p.destinationCidr.toUpperCase() === 'ALL')
  );

  if (hasAnyDenyAll) {
    return {
      allowed: false,
      action: 'deny',
      matchedPolicy: null,
      firewallId: firewall.id,
      firewallHostname: firewall.hostname,
      natApplied: false,
      logged: true,
      reason: `Implicit deny on ${firewall.hostname}.`,
    };
  }

  // Standard corporate lab default when no rule explicitly matched (keeps Part 1 lab connectivity consistent)
  return {
    allowed: true,
    action: 'allow',
    matchedPolicy: null,
    firewallId: firewall.id,
    firewallHostname: firewall.hostname,
    natApplied: natEnabled && !isIpInSubnet(req.destinationIp, '192.168.0.0/16') && !isIpInSubnet(req.destinationIp, '10.0.0.0/8'),
    logged: false,
    reason: `No blocking policy matched on ${firewall.hostname}.`,
  };
}

export function createDefaultFirewallObjects(): FirewallObjectsStore {
  return {
    addresses: [
      { id: 'addr-all', name: 'all', type: 'subnet', value: '0.0.0.0/0', interface: 'any', comment: 'All IPv4 addresses' },
      { id: 'addr-mgmt', name: 'VLAN10_MGMT', type: 'subnet', value: '192.168.10.0/24', interface: 'x1', comment: 'Management network' },
      { id: 'addr-admin', name: 'VLAN20_ADMIN', type: 'subnet', value: '192.168.20.0/24', interface: 'vlan20', comment: 'Admin & HR staff' },
      { id: 'addr-fin', name: 'VLAN30_FINANCE', type: 'subnet', value: '192.168.30.0/24', interface: 'vlan30', comment: 'Finance workstations' },
      { id: 'addr-srv', name: 'VLAN40_SERVERS', type: 'subnet', value: '192.168.40.0/24', interface: 'vlan40', comment: 'Corporate servers' },
      { id: 'addr-guest', name: 'VLAN50_GUEST', type: 'subnet', value: '192.168.50.0/24', interface: 'vlan50', comment: 'Guest wireless' },
      { id: 'addr-voice', name: 'VLAN60_VOICE', type: 'subnet', value: '192.168.60.0/24', interface: 'vlan60', comment: 'VoIP handsets' },
      { id: 'addr-cctv', name: 'VLAN70_CCTV', type: 'subnet', value: '192.168.70.0/24', interface: 'vlan70', comment: 'Security cameras & NVR' },
    ],
    addressGroups: [
      { id: 'ag-corp', name: 'GRP_INTERNAL_LAN', members: ['VLAN10_MGMT', 'VLAN20_ADMIN', 'VLAN30_FINANCE', 'VLAN40_SERVERS'], comment: 'Trusted internal networks' },
      { id: 'ag-iot', name: 'GRP_ISOLATED', members: ['VLAN50_GUEST', 'VLAN70_CCTV'], comment: 'Untrusted / isolated segments' },
    ],
    serviceObjects: [
      { id: 'svc-all', name: 'ALL', protocol: 'IP', ports: '0-65535', category: 'General' },
      { id: 'svc-http', name: 'HTTP', protocol: 'TCP', ports: '80', category: 'Web Access' },
      { id: 'svc-https', name: 'HTTPS', protocol: 'TCP', ports: '443', category: 'Web Access' },
      { id: 'svc-dns', name: 'DNS', protocol: 'TCP/UDP', ports: '53', category: 'Network Services' },
      { id: 'svc-icmp', name: 'PING', protocol: 'ICMP', ports: '-', category: 'Network Services' },
      { id: 'svc-ssh', name: 'SSH', protocol: 'TCP', ports: '22', category: 'Remote Access' },
      { id: 'svc-smb', name: 'SMB', protocol: 'TCP', ports: '445', category: 'File Access' },
      { id: 'svc-sip', name: 'SIP', protocol: 'UDP', ports: '5060', category: 'VoIP' },
    ],
    serviceGroups: [
      { id: 'sg-web', name: 'Web Access', members: ['HTTP', 'HTTPS', 'DNS'] },
      { id: 'sg-admin', name: 'Remote Management', members: ['HTTPS', 'SSH', 'PING'] },
    ],
    virtualIps: [
      { id: 'vip-1', name: 'VIP_WEB_PORTAL', externalInterface: 'wan1', externalIp: '203.0.113.2', mappedIp: '192.168.40.10', externalPort: '8443', mappedPort: '443', enabled: true },
    ],
    ipPools: [
      { id: 'pool-1', name: 'POOL_WAN_PAT', type: 'overload', startIp: '203.0.113.2', endIp: '203.0.113.2' },
    ],
    schedules: [
      { id: 'sch-always', name: 'always', type: 'recurring', days: 'Sun–Sat', hours: '00:00–23:59' },
      { id: 'sch-office', name: 'Office_Hours', type: 'recurring', days: 'Mon–Fri', hours: '08:00–18:00' },
    ],
  };
}

export function createDefaultSecurityProfiles(): SecurityProfileConfig[] {
  return [
    { id: 'sp-av', type: 'antivirus', name: 'default-av', enabled: true, mode: 'Block', details: 'Scan HTTP, SMTP, FTP, and SMB payloads using real-time signatures.', blockedCategories: ['Malware', 'Ransomware', 'Trojan'], hitCount: 14 },
    { id: 'sp-wf', type: 'webfilter', name: 'corporate-web-filter', enabled: true, mode: 'Block', details: 'Block malicious URLs, phishing sites, and high-risk downloads.', blockedCategories: ['Phishing', 'Malicious Websites', 'Cryptomining'], hitCount: 128 },
    { id: 'sp-dns', type: 'dnsfilter', name: 'default-dns-filter', enabled: true, mode: 'Block', details: 'Inspect DNS queries for botnet C&C and newly observed domains.', blockedCategories: ['Botnet C&C', 'Spam URLs', 'Proxy Avoidance'], hitCount: 42 },
    { id: 'sp-app', type: 'appcontrol', name: 'corp-app-control', enabled: true, mode: 'Monitor', details: 'Monitor SaaS, P2P, remote desktop, and social media traffic.', blockedCategories: ['P2P Torrents', 'Anonymous Proxy'], hitCount: 312 },
    { id: 'sp-ips', type: 'ips', name: 'high-security-ips', enabled: true, mode: 'Block', details: 'Block critical server/client exploit signatures and port scans.', blockedCategories: ['Critical CVEs', 'Brute Force', 'SQL Injection'], hitCount: 27 },
    { id: 'sp-ff', type: 'filefilter', name: 'executable-filter', enabled: false, mode: 'Monitor', details: 'Block risky executable attachments (.exe, .bat, .ps1) on guest networks.', blockedCategories: ['Windows Executables', 'Macro Scripts'], hitCount: 0 },
    { id: 'sp-ssl', type: 'sslinspection', name: 'certificate-inspection', enabled: true, mode: 'Inspect', details: 'Verify TLS SNI/CN headers without breaking pinned corporate traffic.', blockedCategories: ['Untrusted CA', 'Expired Certs'], hitCount: 840 },
  ];
}

export function createDefaultVpnTunnels(device: Device): VpnTunnelConfig[] {
  const vpnEnabled = device.services.some((s) => s.name === 'VPN' && s.enabled) && device.powerState === 'on';
  return [
    {
      id: 'vpn-ipsec-1',
      name: 'HQ-to-Branch-IPsec',
      type: 'ipsec',
      enabled: vpnEnabled,
      peerAddress: '198.51.100.2',
      localInterface: device.interfaces.find((i) => i.type === 'wan')?.name || 'wan1',
      localNetworks: ['192.168.20.0/24', '192.168.40.0/24'],
      remoteNetworks: ['10.20.0.0/24'],
      authentication: 'Pre-shared Key',
      phase1: 'AES256-SHA256 / DH14 / IKEv2',
      phase2: 'AES256-SHA256 / PFS DH14 / 3600s',
      status: vpnEnabled ? 'up' : 'down',
      rxBytes: 184220910,
      txBytes: 94112840,
      comment: 'Primary branch office site-to-site tunnel',
    },
    {
      id: 'vpn-ssl-1',
      name: 'Remote-Staff-SSLVPN',
      type: 'ssl',
      enabled: vpnEnabled,
      peerAddress: '0.0.0.0',
      localInterface: device.interfaces.find((i) => i.type === 'wan')?.name || 'wan1',
      localNetworks: ['192.168.20.0/24', '192.168.40.0/24'],
      remoteNetworks: ['10.212.134.0/24'],
      authentication: 'Local User',
      phase1: 'TLS 1.3 (Port 10443)',
      phase2: 'AES256-GCM Tunnel Mode',
      status: vpnEnabled ? 'up' : 'down',
      rxBytes: 42180200,
      txBytes: 63912040,
      comment: 'Remote employee SSL VPN pool',
    },
  ];
}

export function createDefaultUsers(): { users: LocalUser[]; groups: UserGroup[] } {
  return {
    users: [
      { id: 'u-1', username: 'netadmin', email: 'netadmin@corp.local', group: 'IT_Admins', status: 'enabled', twoFactor: true, authMethod: 'Local' },
      { id: 'u-2', username: 'finance_mgr', email: 'finance@corp.local', group: 'Finance_Team', status: 'enabled', twoFactor: true, authMethod: 'LDAP' },
      { id: 'u-3', username: 'hr_lead', email: 'hr@corp.local', group: 'Corporate_Staff', status: 'enabled', twoFactor: false, authMethod: 'LDAP' },
      { id: 'u-4', username: 'remote_eng', email: 'eng@corp.local', group: 'VPN_Users', status: 'enabled', twoFactor: true, authMethod: 'RADIUS' },
    ],
    groups: [
      { id: 'ug-1', name: 'IT_Admins', members: ['netadmin'], accessPolicy: 'Full LAN + Mgmt' },
      { id: 'ug-2', name: 'Finance_Team', members: ['finance_mgr'], accessPolicy: 'VLAN 30 + ERP' },
      { id: 'ug-3', name: 'Corporate_Staff', members: ['hr_lead'], accessPolicy: 'VLAN 20 + File Shares' },
      { id: 'ug-4', name: 'VPN_Users', members: ['remote_eng'], accessPolicy: 'SSL VPN to VLAN 40' },
    ],
  };
}

export function createDefaultZones(device: Device): ZoneConfig[] {
  const wanIfs = device.interfaces.filter((i) => i.type === 'wan').map((i) => i.name);
  const lanIfs = device.interfaces.filter((i) => i.type === 'ethernet' || i.type === 'fiber' || i.type === 'virtual').map((i) => i.name);
  return [
    { id: 'z-lan', name: 'LAN', type: 'LAN', interfaces: lanIfs.length ? lanIfs : ['internal1'], description: 'Corporate internal networks' },
    { id: 'z-wan', name: 'WAN', type: 'WAN', interfaces: wanIfs.length ? wanIfs : ['wan1'], description: 'External ISP uplinks' },
    { id: 'z-dmz', name: 'DMZ', type: 'DMZ', interfaces: device.interfaces.filter((i) => i.name.toLowerCase().includes('dmz')).map((i) => i.name), description: 'Public-facing services zone' },
    { id: 'z-vpn', name: 'VPN', type: 'VPN', interfaces: ['ssl.root', 'ipsec0'], description: 'Remote access and site-to-site tunnels' },
    { id: 'z-wifi', name: 'WiFi', type: 'WiFi', interfaces: ['vlan50'], description: 'Guest & wireless SSID zone' },
  ];
}

export function createDefaultPolicyRoutes(): PolicyRoute[] {
  return [
    { id: 'pr-1', seq: 1, incomingInterface: 'vlan30', sourceCidr: '192.168.30.0/24', destinationCidr: '0.0.0.0/0', protocol: 'ANY', gateway: '203.0.113.1', outgoingInterface: 'wan1', enabled: true },
  ];
}
