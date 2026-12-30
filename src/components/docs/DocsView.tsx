import { useMemo, useState } from 'react';
import { BookOpen, Search } from 'lucide-react';

interface DocSection {
  id: string;
  title: string;
  group: string;
  summary: string;
  paragraphs: string[];
  bullets?: string[];
  codeBlock?: { label: string; content: string };
}

const DOC_SECTIONS: DocSection[] = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    group: 'Foundations',
    summary: 'Quick overview of the Corporate Network Lab Simulator workspace and shared state.',
    paragraphs: [
      'The simulator runs entirely inside your browser using a single centralized simulation engine. Every view—Topology, Rack View, Labs, Simulated Browser, Troubleshooting, Packet Capture, and Docs—reads and mutates the exact same live device, link, routing, firewall, and service state.',
      'Changes made in the FortiGate GUI, Sophos XGS WebAdmin, Device Inspector, or CLI take effect immediately across Ping, DNS Lookup, the simulated Browser, Network Health scoring, and Packet Capture.',
    ],
    bullets: [
      'Default topology loads automatically with ISP ONT → FortiGate 100F → Core Switch → Access Switch and corporate endpoints.',
      'All projects and snapshots persist locally in IndexedDB via the Save Lab button or Projects modal.',
      'Simulated hardware identifiers (serial numbers, FortiGuard expiry, Sophos port 4444) are strictly lab simulations.',
    ],
  },
  {
    id: 'building-topologies',
    title: 'Building Topologies',
    group: 'Foundations',
    summary: 'Place, drag, align, zoom, and export enterprise network diagrams.',
    paragraphs: [
      'Drag templates from the left Device Library onto the grid canvas. Nodes automatically receive unique hostnames, MAC addresses, default interfaces, and rack unit heights.',
      'Use Undo/Redo, Snap to Grid, Grid Toggle, Traffic Animation, Minimap, Zoom controls, Fit to Screen, Device Search, and PNG/JSON export directly from the topology toolbar.',
    ],
  },
  {
    id: 'device-library',
    title: 'Device Library',
    group: 'Foundations',
    summary: '43 vendor-grouped enterprise networking and endpoint templates.',
    paragraphs: [
      'Expand collapsible vendor categories in the Device Library to browse Cisco, Huawei, Ruckus, Fortinet, Sophos, and Generic hardware models.',
      'Use the search box to filter by model name, vendor, or device category such as Firewall, Switch, Wireless AP, Server, Camera, or UPS.',
    ],
  },
  {
    id: 'physical-cabling',
    title: 'Physical Cabling',
    group: 'Foundations',
    summary: 'Supported cable media types and link-state evaluation.',
    paragraphs: [
      'Activate Draw Physical Cable mode in the toolbar, click the source device, then click the target device. Pick free interfaces and cable media in the connection modal.',
    ],
    bullets: [
      'Blue solid: Ethernet LAN (copper UTP).',
      'Yellow solid: WAN uplink.',
      'Purple solid: Fiber optic trunk.',
      'Orange dashed: Power feed (PDU/UPS).',
      'Green overlay: VPN tunnel visualization.',
    ],
  },
  {
    id: 'ip-addressing',
    title: 'IP Addressing',
    group: 'Networking',
    summary: 'Corporate subnet layout and interface IPv4 configuration.',
    paragraphs: [
      'Each interface supports static IPv4 address/CIDR configuration inside the Device Inspector, FortiGate GUI, or Sophos WebAdmin. Duplicate IP addresses are automatically flagged by the Topology Analyser and Duplicate IP Scan.',
    ],
    codeBlock: {
      label: 'Default Corporate VLAN Subnets',
      content: `VLAN 10 (MGMT)     192.168.10.0/24  GW 192.168.10.1
VLAN 20 (STAFF)    192.168.20.0/24  GW 192.168.20.1
VLAN 30 (FINANCE)  192.168.30.0/24  GW 192.168.30.1
VLAN 40 (SERVERS)  192.168.40.0/24  GW 192.168.40.1
VLAN 50 (WIFI)     192.168.50.0/24  GW 192.168.50.1
VLAN 60 (VOIP)     192.168.60.0/24  GW 192.168.60.1
VLAN 70 (CCTV)     192.168.70.0/24  GW 192.168.70.1`,
    },
  },
  {
    id: 'vlan-configuration',
    title: 'VLAN Configuration',
    group: 'Networking',
    summary: 'Access ports, trunks, and VLAN compatibility checks.',
    paragraphs: [
      'Interfaces operate in Access, Trunk, or Routed mode. Access ports must share the same VLAN ID across a link to pass traffic; trunk links pass allowed VLANs between switches and firewalls.',
      'Injecting a Wrong VLAN fault moves a port onto an isolated VLAN (88/99), immediately breaking link compatibility and reducing the Network Health score.',
    ],
  },
  {
    id: 'routing',
    title: 'Routing',
    group: 'Networking',
    summary: 'Static routes, default routes, and policy-based routing.',
    paragraphs: [
      'Layer 3 forwarding checks connected subnets first, then longest-prefix matching static routes, and finally the default route (0.0.0.0/0). Manage routes in Device Inspector, FortiGate → Network → Static Routes, or Sophos → Routing.',
    ],
  },
  {
    id: 'dhcp',
    title: 'DHCP',
    group: 'Networking',
    summary: 'Dynamic address allocation and scope simulation.',
    paragraphs: [
      'DHCP services run on Windows Server (DC-WIN-01) and perimeter firewalls. Disabling DHCP triggers a critical warning in Topology Analyser, fails the DHCP diagnostic check, and emits a DHCP event and capture packet.',
    ],
  },
  {
    id: 'dns',
    title: 'DNS',
    group: 'Networking',
    summary: 'Internal hostname resolution for corporate resources and web consoles.',
    paragraphs: [
      'Internal DNS maps hostnames such as file.corp.local, dc.corp.local, and firewall interfaces to IPv4 addresses. Run nslookup from Device Inspector or browse by hostname in the simulated Browser.',
    ],
  },
  {
    id: 'fortigate-guide',
    title: 'FortiGate Guide',
    group: 'Security & Firewalls',
    summary: 'FortiOS-inspired web administration console inside the Browser tab.',
    paragraphs: [
      'Open the Browser tab and select FGT-100F (192.168.10.1) to access the full FortiGate administration GUI. All 10 sidebar sections are wired to the live simulation store.',
    ],
    bullets: [
      'Dashboard: System info, resource meters, interface status, policy hit counters, VPN status, simulated FortiGuard license, and reboot/shutdown controls.',
      'Network: Interfaces, VLANs, Static Routes, Policy Routes, DHCP Server, DNS Settings, SD-WAN Monitor.',
      'Policy & Objects: Ordered firewall policies with Create, Edit, Duplicate, Enable/Disable, Delete, and Reorder plus address/service objects.',
      'Security Profiles, VPN (IPsec & SSL), User & Device, WiFi & Switch Controller, Log & Report, Monitor, and System.',
    ],
  },
  {
    id: 'sophos-guide',
    title: 'Sophos Guide',
    group: 'Security & Firewalls',
    summary: 'Sophos XGS WebAdmin simulated on HTTPS port 4444.',
    paragraphs: [
      'Use the Browser Directory button "Add Sophos XGS 136 (Port 4444)"—or drag an XGS appliance from the Device Library—to deploy a Sophos firewall. Open it in the Browser at https://<ip>:4444.',
      'Includes Control Centre, Protect (Firewall Rules, IPS, Web/App/Zero-Day), Configure (Network, Routing, VPN, Authentication, System Services), Monitoring & Logs, and System administration.',
    ],
  },
  {
    id: 'firewall-policies',
    title: 'Firewall Policies',
    group: 'Security & Firewalls',
    summary: 'Shared ordered policy evaluation engine across all tools.',
    paragraphs: [
      'Both FortiGate and Sophos use the exact same ordered firewall evaluation engine. Rules are checked top-to-bottom for source/destination CIDR, interface/zone, protocol, and port match.',
      'When Ping or a Browser request crosses a firewall, the matching rule increments its live Hit Counter, logs a Firewall event, and records the packet action (allow/deny/reject) in Packet Capture.',
    ],
  },
  {
    id: 'vpn',
    title: 'VPN',
    group: 'Security & Firewalls',
    summary: 'IPsec site-to-site and SSL VPN tunnel management.',
    paragraphs: [
      'Configure Phase 1/Phase 2 parameters, peer addresses, and local/remote networks in FortiGate or Sophos. Enabling a valid IPsec tunnel automatically installs a static route to the remote network and brings the VPN diagnostic check to PASS.',
    ],
  },
  {
    id: 'cli-commands',
    title: 'CLI Commands',
    group: 'Operations',
    summary: 'Vendor-styled command line drawer with live state mutations.',
    paragraphs: [
      'Open the CLI console from any device in the Topology Inspector. Supported commands vary by vendor prompt style (FortiGate, Cisco, Huawei, Ruckus, Sophos, Linux, Windows).',
    ],
    codeBlock: {
      label: 'Common Live Commands',
      content: `show ip interface brief    # List interfaces, IPs, VLANs, and status
show ip route              # Display active routing table
ping <ip | hostname>       # Run live ICMP check through firewall engine
nslookup <hostname>        # Query DNS server
disable <interface>        # Administratively shut down interface
enable <interface>         # Bring interface back UP
set service <name> up|down # Toggle DHCP, DNS, NAT, VPN, Web GUI`,
    },
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    group: 'Operations',
    summary: 'Fault Injector, Network Health, Topology Analyser, and Diagnostics.',
    paragraphs: [
      'Use the Troubleshoot tab to inject any of 8 reversible faults (Cable Unplugged, Wrong VLAN, DHCP Failure, IP Conflict, DNS Failure, Gateway Down, PoE Failure, Network Loop) and observe how the network degrades in real time.',
      'Click Clear Fault or Clear All to restore exact pre-fault device, cable, VLAN, IP, and service configurations.',
    ],
  },
  {
    id: 'packet-capture',
    title: 'Packet Capture',
    group: 'Operations',
    summary: 'Wireshark-inspired live frame inspection and display filtering.',
    paragraphs: [
      'Monitor real ARP, ICMP, DNS, DHCP, TCP, UDP, HTTP, and HTTPS traffic emitted by Ping, DNS lookups, Browser sessions, Fault Injection, and interface state changes.',
    ],
    codeBlock: {
      label: 'Supported Display Filters',
      content: `icmp                              # Only ICMP echo traffic
dns                               # Only DNS queries and responses
ip.addr == 192.168.20.10          # Match source or destination IP
ip.src == 192.168.20.10           # Match source IP only
port == 53                        # Match source or destination port
tcp && deny                       # Blocked TCP packets only`,
    },
  },
  {
    id: 'labs',
    title: 'Labs',
    group: 'Operations',
    summary: '14 guided hands-on scenarios with automatic objective grading.',
    paragraphs: [
      'Launch scenarios across Corporate, Branch, Hospitality, Education, Healthcare, Retail, Data Centre, Security, Troubleshooting, Wireless, and VoIP categories. Objectives evaluate live simulation state automatically and update your score as you configure devices.',
    ],
  },
  {
    id: 'rack-management',
    title: 'Rack Management',
    group: 'Operations',
    summary: '42U equipment rack elevation with overlap protection.',
    paragraphs: [
      'Open the Rack View tab to mount unallocated devices into specific rack units (U1–U42). Height collisions are prevented automatically and total power draw is summed in watts.',
    ],
  },
  {
    id: 'keyboard-shortcuts',
    title: 'Keyboard Shortcuts',
    group: 'Reference',
    summary: 'Speed up topology editing and troubleshooting workflows.',
    bullets: [
      'Delete / Backspace: Remove the currently selected device or cable.',
      'Escape: Cancel cabling mode or deselect active items.',
      'Enter: Submit CLI commands, Browser URL, or Packet Capture display filters.',
      'Mouse wheel / Pinch: Zoom topology canvas in and out.',
    ],
    paragraphs: ['Shortcuts operate whenever focus is not inside a text input field (except Enter inside input bars).'],
  },
  {
    id: 'faqs',
    title: 'FAQs',
    group: 'Reference',
    summary: 'Common questions about persistence, simulation accuracy, and firewalls.',
    paragraphs: [
      'Does this simulator require real hardware or internet access to manage firewalls? No—every FortiGate, Sophos, switch, server, and endpoint GUI is simulated locally in your browser.',
      'Why does the Browser return "Blocked by Firewall Policy"? A deny or reject rule above any matching allow rule on an inline firewall matched your source IP, destination IP, or port. Open the firewall GUI to reorder, edit, or disable the rule.',
      'How do I save separate lab experiments? Use Projects & Snapshots to Save, Rename, Duplicate, Export JSON, or capture IndexedDB Snapshots.',
    ],
  },
];

export function DocsView() {
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState<string>(DOC_SECTIONS[0].id);

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return DOC_SECTIONS;
    return DOC_SECTIONS.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.paragraphs.some((p) => p.toLowerCase().includes(q)) ||
        (s.bullets || []).some((b) => b.toLowerCase().includes(q))
    );
  }, [search]);

  const activeSection =
    filteredSections.find((s) => s.id === activeId) || filteredSections[0] || null;

  const groups = useMemo(() => {
    const map = new Map<string, DocSection[]>();
    for (const s of filteredSections) {
      const list = map.get(s.group) || [];
      list.push(s);
      map.set(s.group, list);
    }
    return [...map.entries()];
  }, [filteredSections]);

  return (
    <div className="flex-1 min-w-0 flex bg-[#0B1120] overflow-hidden">
      {/* Left Sidebar Navigation */}
      <aside className="w-72 shrink-0 bg-[#111827] border-r border-[#29374A] flex flex-col overflow-hidden">
        <div className="p-4 border-b border-[#29374A]">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#E5E7EB] mb-3">
            <BookOpen className="w-4 h-4 text-[#2585F5]" />
            Documentation
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search 20 topics..."
              className="w-full h-8 pl-8 pr-3 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-4">
          {groups.length === 0 ? (
            <div className="text-[12px] text-[#64748B] text-center py-6">
              No matching documentation topics.
            </div>
          ) : (
            groups.map(([groupName, items]) => (
              <div key={groupName}>
                <div className="px-2 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                  {groupName}
                </div>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const isActive = activeSection?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveId(item.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded text-[12.5px] cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[#2585F5]/15 text-[#60A5FA] font-medium'
                            : 'text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638]'
                        }`}
                      >
                        {item.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </nav>
      </aside>

      {/* Main Content */}
      <article className="flex-1 overflow-y-auto px-8 py-7">
        {!activeSection ? (
          <div className="text-[13px] text-[#94A3B8]">
            Select a topic from the sidebar to read its documentation.
          </div>
        ) : (
          <div className="max-w-3xl space-y-5">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#2585F5] font-semibold mb-1">
                {activeSection.group}
              </div>
              <h1 className="text-[24px] font-bold text-[#E5E7EB]">
                {activeSection.title}
              </h1>
              <p className="text-[14px] text-[#94A3B8] mt-1.5">
                {activeSection.summary}
              </p>
            </div>

            <div className="h-px bg-[#29374A]" />

            <div className="space-y-3.5 text-[13.5px] leading-relaxed text-[#CBD5E1]">
              {activeSection.paragraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>

            {activeSection.bullets && (
              <div className="bg-[#1B2638] border border-[#29374A] rounded-lg p-4">
                <ul className="space-y-2 text-[13px] text-[#CBD5E1] list-disc pl-5">
                  {activeSection.bullets.map((b, idx) => (
                    <li key={idx}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            {activeSection.codeBlock && (
              <div className="bg-[#111827] border border-[#29374A] rounded-lg overflow-hidden">
                <div className="px-4 py-2 border-b border-[#29374A] text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  {activeSection.codeBlock.label}
                </div>
                <pre className="p-4 font-mono text-[12px] leading-relaxed text-[#86EFAC] overflow-x-auto">
                  {activeSection.codeBlock.content}
                </pre>
              </div>
            )}
          </div>
        )}
      </article>
    </div>
  );
}
