import type { Cable, Device } from '../../types/network';
import { cidrToMask, isValidIPv4, ipToInt, intToIp, maskToCidr } from '../ipUtils';
import { buildArpTable } from '../layer3Engine';
import {
  resolveHostnameOrIp,
  simulateDnsLookup,
  simulatePing,
  simulatePortScan,
  simulateTraceroute,
} from '../networkEngine';
import { getEffectiveRoutes } from '../routingEngine';
import { evaluateCableStatus, getCableForInterface } from '../topologyEngine';
import { isValidSubnetMask } from './cliHelpers';
import type { CliExecutionOutput, CliMutation, CliSessionState } from './cliTypes';

function getDefaultWinFiles(device: Device): Record<string, string> {
  return {
    'C:\\Users\\Admin\\Desktop\\notes.txt': `Lab workstation: ${device.hostname}\nUse ipconfig /all, ping, tracert, nslookup, arp -a, route print.`,
    'C:\\Users\\Admin\\Documents\\lab-checklist.txt': '1. ipconfig /all\n2. ping gateway\n3. nslookup dc01.corp.local',
    ...(device.osProfile?.winFiles || {}),
  };
}

function normWinPath(cwd: string, target: string): string {
  if (/^[a-zA-Z]:\\/.test(target)) return target.replace(/\//g, '\\').replace(/\\+$/, '') || 'C:\\';
  if (target === '\\' || target === '/') return 'C:\\';
  if (target === '..') {
    const parts = cwd.split('\\').filter(Boolean);
    if (parts.length <= 1) return 'C:\\';
    parts.pop();
    return parts.join('\\') + (parts.length === 1 ? '\\' : '');
  }
  const clean = target.replace(/\//g, '\\').replace(/^\\+/, '');
  return (cwd.endsWith('\\') ? cwd : `${cwd}\\`) + clean;
}

export function findActiveDhcpServer(
  device: Device,
  devices: Device[],
  cables: Cable[],
  preferredInterfaceId?: string
): { server: Device; assignedIp: string; cidr: number; gateway: string; dns: string } | null {
  const clientIf =
    (preferredInterfaceId ? device.interfaces.find((i) => i.id === preferredInterfaceId && i.enabled && i.type !== 'power') : undefined) ||
    device.interfaces.find((i) => i.enabled && i.type !== 'power');
  if (!clientIf) return null;
  const cable = getCableForInterface(cables, device.id, clientIf.id);
  const link = cable ? evaluateCableStatus(cable, devices) : null;
  if (!link || !link.up || !link.vlanCompatible) return null;

  // Search enabled DHCP servers with matching VLAN scope or same VLAN interface
  for (const d of devices) {
    if (d.powerState !== 'on') continue;
    const dhcpOn = d.services.some((s) => s.name === 'DHCP' && s.enabled);
    if (!dhcpOn) continue;

    const scope = (d.dhcpScopes || []).find(
      (sc) => sc.enabled && sc.vlanId === clientIf.vlanId
    );
    if (scope) {
      const cidr = scope.netmask ? maskToCidr(scope.netmask) : 24;
      // Check MAC-based DHCP reservation first
      const reservation = (d.osProfile?.dhcpReservations || []).find(
        (r) => r.mac.toLowerCase().replace(/-/g, ':') === clientIf.mac.toLowerCase().replace(/-/g, ':')
      );
      if (reservation && isValidIPv4(reservation.ip)) {
        return {
          server: d,
          assignedIp: reservation.ip,
          cidr,
          gateway: scope.gateway,
          dns: scope.dnsServer || d.dnsServer || '8.8.8.8',
        };
      }
      const startInt = ipToInt(scope.rangeStart);
      const endInt = ipToInt(scope.rangeEnd);
      const exclusions = (d.osProfile?.dhcpExclusions || [])
        .filter((ex) => isValidIPv4(ex.startIp) && isValidIPv4(ex.endIp))
        .map((ex) => [ipToInt(ex.startIp), ipToInt(ex.endIp)] as const);
      const isExcluded = (n: number) => exclusions.some(([lo, hi]) => n >= lo && n <= hi);
      const hash = device.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
      const span = Math.max(1, endInt - startInt + 1);
      let candidateInt = (startInt + (hash % span)) >>> 0;
      for (let step = 0; step < Math.min(span, 64); step++) {
        const tryInt = (startInt + ((hash + step) % span)) >>> 0;
        if (!isExcluded(tryInt)) {
          candidateInt = tryInt;
          break;
        }
      }
      const ip = intToIp(candidateInt);
      return {
        server: d,
        assignedIp: ip,
        cidr,
        gateway: scope.gateway,
        dns: scope.dnsServer || d.dnsServer || '8.8.8.8',
      };
    }

    const matchIf = d.interfaces.find(
      (i) => i.enabled && i.ip && i.vlanId === clientIf.vlanId && (d.category === 'Firewall' || d.category === 'Router' || d.category === 'Server')
    );
    if (matchIf && matchIf.ip) {
      const parts = matchIf.ip.split('.');
      const host = 50 + (device.id.charCodeAt(device.id.length - 1) % 100);
      return {
        server: d,
        assignedIp: `${parts[0]}.${parts[1]}.${parts[2]}.${host}`,
        cidr: matchIf.cidr ?? 24,
        gateway: matchIf.ip,
        dns: d.dnsServer || '8.8.8.8',
      };
    }
  }
  return null;
}

export function executeWindowsCmd(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  session: CliSessionState
): CliExecutionOutput {
  const input = rawInput.trim();
  const mutations: CliMutation[] = [];
  if (!input) return { lines: [], nextSession: session, mutations };

  const cwd = session.cwd || (device.category === 'Server' ? 'C:\\Users\\Administrator' : 'C:\\Users\\Admin');
  const tokens = input.match(/(?:[^\s"]+|"[^"]*")+/g) || input.split(/\s+/);
  const cmd = tokens[0].toLowerCase();
  const argStr = input.slice(tokens[0].length).trim();
  const lower = input.toLowerCase();
  const winFiles = getDefaultWinFiles(device);

  if (cmd === 'cls' || cmd === 'clear') {
    return { lines: [], clear: true, nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'exit' || cmd === 'quit') {
    return { lines: ['Closing Command Prompt...'], exit: true, nextSession: session, mutations };
  }

  if (cmd === 'help' || cmd === '?') {
    return {
      lines: [
        'Microsoft Windows [Simulated Command Prompt]',
        '  IPCONFIG [/all | /release | /renew | /flushdns | /displaydns]',
        '  NETSH interface ip show config | set address <if> static <ip> <mask> [gw] | dhcp | set dns <if> static <dns> | dhcp',
        '  PING [-t] [-a] [-n count] [-l size] [-w timeout] [-4 | -6] <ip|host>',
        '  TRACERT [-d] [-h max_hops] [-w timeout] <ip|host>',
        '  PATHPING [-n] <ip|host>  Compute route hops & simulated loss',
        '  NSLOOKUP <host|ip> [dns]  Query simulated DNS server',
        '  ARP [-a [ip] | -d [ip]]    Display or clear simulated ARP cache',
        '  ROUTE <print | add <dest> mask <mask> <gw> | delete <dest>>',
        '  NETSTAT [-an | -ano | -r] Show active ports, PIDs, or routing table',
        '  NBTSTAT [-n | -a <host> | -A <ip> | -c | -r]',
        '  TELNET <host> [port] | FTP <host> | SSH [user@]<host> | CURL [-I|-v] <url>',
        '  HOSTNAME | GETMAC | WHOAMI | SYSTEMINFO',
        '  DIR | CD | MKDIR | RMDIR | COPY | MOVE | DEL | TYPE | ECHO | SET | PATH',
        '  TASKLIST | TASKKILL | SC <query|start|stop> <service> | SHUTDOWN | CLS | EXIT',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // IPCONFIG
  if (cmd === 'ipconfig') {
    const flag = (tokens[1] || '').toLowerCase();
    const nics = device.interfaces.filter((i) => i.type !== 'power');

    if (flag && !['/all', '/release', '/renew', '/flushdns', '/displaydns', '/?'].includes(flag)) {
      return {
        isError: true,
        lines: [
          '',
          `Error: unrecognized or incomplete command line: "${tokens[1]}"`,
          '',
          'USAGE:',
          '    ipconfig [/all | /release | /renew | /flushdns | /displaydns]',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    if (flag === '/?') {
      return {
        lines: [
          'USAGE:',
          '    ipconfig [/all] [/release] [/renew] [/flushdns] [/displaydns]',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    if (flag === '/flushdns') {
      return {
        lines: ['Windows IP Configuration', '', 'Successfully flushed the DNS Resolver Cache.'],
        nextSession: { ...session, cwd, dnsCacheCleared: true, dnsCache: [] },
        mutations,
      };
    }

    if (flag === '/displaydns') {
      const lines = ['Windows IP Configuration', ''];
      const cached = session.dnsCache || [];
      const entries: Array<{ name: string; type: string; value: string; ttl: number }> = [...cached];
      if (!session.dnsCacheCleared && entries.length === 0) {
        // Populate realistic resolver entries from active DNS server zones & device records
        for (const srv of devices) {
          if (srv.powerState !== 'on' || !srv.services.some((s) => s.name === 'DNS' && s.enabled)) continue;
          for (const z of srv.osProfile?.dnsZones || []) {
            if (z.type !== 'Forward') continue;
            for (const rec of z.records) {
              const fqdn = rec.host === '@' ? z.name : `${rec.host}.${z.name}`;
              entries.push({ name: fqdn, type: rec.type, value: rec.value, ttl: rec.ttl || 3600 });
            }
          }
        }
        // Include resolved local host record
        const myIp = nics.find((i) => i.enabled && i.ip)?.ip;
        if (myIp) {
          entries.unshift({
            name: `${device.hostname.toLowerCase()}.${device.osProfile?.domainJoined ? device.osProfile.domain || 'corp.local' : 'local'}`,
            type: 'A',
            value: myIp,
            ttl: 1200,
          });
        }
      }
      if (entries.length === 0) {
        lines.push('    Could not display the DNS Resolver Cache. (Cache is empty)');
      } else {
        for (const e of entries) {
          lines.push(`    ${e.name}`);
          lines.push('    ----------------------------------------');
          lines.push(`    Record Name . . . . . : ${e.name}`);
          lines.push(`    Record Type . . . . . : ${e.type === 'A' ? '1 (A)' : e.type === 'PTR' ? '12 (PTR)' : e.type === 'CNAME' ? '5 (CNAME)' : e.type === 'AAAA' ? '28 (AAAA)' : e.type}`);
          lines.push(`    Time To Live  . . . . : ${e.ttl}`);
          lines.push(`    Section . . . . . . . : Answer`);
          lines.push(`    ${e.type} Record . . . . . . : ${e.value}`);
          lines.push('');
        }
      }
      return { lines, nextSession: { ...session, cwd }, mutations };
    }

    if (flag === '/release') {
      const target = nics.find((i) => i.enabled && i.ip);
      if (target) {
        mutations.push({
          kind: 'update_interface',
          interfaceId: target.id,
          patch: { ip: undefined, cidr: undefined },
        });
      }
      mutations.push({ kind: 'log_event', protocol: 'DHCP', category: 'DHCP', summary: `${device.hostname} released DHCP lease via ipconfig /release.`, severity: 'info' });
      return {
        lines: [
          'Windows IP Configuration',
          '',
          'IP address successfully released for all adapters.',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    if (flag === '/renew') {
      const target = nics.find((i) => i.enabled);
      if (!target) {
        return {
          isError: true,
          lines: ['An error occurred while renewing interface: no enabled network adapter found.'],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      const cable = getCableForInterface(cables, device.id, target.id);
      const link = cable ? evaluateCableStatus(cable, devices) : null;
      if (!link || !link.up) {
        return {
          isError: true,
          lines: [`Media disconnected on adapter "${target.name}". Check cable or Wi-Fi connection.`],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      const lease = findActiveDhcpServer(device, devices, cables);
      if (!lease) {
        mutations.push({
          kind: 'log_event',
          protocol: 'DHCP',
          category: 'DHCP',
          summary: `DHCP renew failed on ${device.hostname}: unable to contact DHCP server for VLAN ${target.vlanId}.`,
          severity: 'error',
        });
        return {
          isError: true,
          lines: [
            'Windows IP Configuration',
            '',
            `An error occurred while renewing interface ${target.name} : unable to contact your DHCP server. Request has timed out.`,
          ],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      mutations.push({
        kind: 'update_interface',
        interfaceId: target.id,
        patch: { ip: lease.assignedIp, cidr: lease.cidr, dhcpMode: 'DHCP' },
      });
      mutations.push({ kind: 'set_default_gateway', gateway: lease.gateway });
      mutations.push({ kind: 'set_dns_server', dnsServer: lease.dns });
      mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: true } });
      mutations.push({
        kind: 'log_event',
        protocol: 'DHCP',
        category: 'DHCP',
        summary: `${device.hostname} renewed lease ${lease.assignedIp}/${lease.cidr} from ${lease.server.hostname}.`,
        severity: 'success',
      });
      return {
        lines: [
          'Windows IP Configuration',
          '',
          `Ethernet adapter ${target.name}:`,
          `   DHCP Server . . . . . . . . . . . : ${lease.gateway} (${lease.server.hostname})`,
          `   IPv4 Address. . . . . . . . . . . : ${lease.assignedIp}`,
          `   Subnet Mask . . . . . . . . . . . : ${cidrToMask(lease.cidr)}`,
          `   Default Gateway . . . . . . . . . : ${lease.gateway}`,
          `   DNS Servers . . . . . . . . . . . : ${lease.dns}`,
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    const lines = ['Windows IP Configuration', ''];
    if (flag === '/all') {
      lines.push(`   Host Name . . . . . . . . . . . . : ${device.hostname}`);
      lines.push(`   Primary Dns Suffix  . . . . . . . : ${device.osProfile?.domainJoined ? (device.osProfile.domain || 'corp.local') : ''}`);
      lines.push(`   Node Type . . . . . . . . . . . . : Hybrid`);
      lines.push(`   IP Routing Enabled. . . . . . . . : ${device.category === 'Router' || device.category === 'Firewall' ? 'Yes' : 'No'}`);
      lines.push('');
    }
    for (const nic of nics) {
      const cable = getCableForInterface(cables, device.id, nic.id);
      const link = cable ? evaluateCableStatus(cable, devices) : null;
      const adapterLabel = nic.type === 'wireless' ? `Wireless LAN adapter ${nic.name}:` : `Ethernet adapter ${nic.name}:`;
      lines.push(adapterLabel);
      if (!nic.enabled) {
        lines.push('   Media State . . . . . . . . . . . : Adapter disabled');
        lines.push('');
        continue;
      }
      if (!link?.up && !nic.ip) {
        lines.push('   Media State . . . . . . . . . . . : Media disconnected');
        lines.push('');
        continue;
      }
      if (flag === '/all') {
        lines.push(`   Description . . . . . . . . . . . : ${nic.description}`);
        lines.push(`   Physical Address. . . . . . . . . : ${nic.mac.replace(/:/g, '-')}`);
        lines.push(`   DHCP Enabled. . . . . . . . . . . : ${device.osProfile?.dhcpEnabled !== false && nic.dhcpMode !== 'Static' ? 'Yes' : 'No'}`);
      }
      if (device.osProfile?.ipv6Enabled) {
        lines.push(`   Link-local IPv6 Address . . . . . : fe80::${nic.mac.slice(-5).replace(/:/g, '').toLowerCase()}%${nic.vlanId}`);
      }
      if (nic.ip) {
        lines.push(`   IPv4 Address. . . . . . . . . . . : ${nic.ip}`);
        lines.push(`   Subnet Mask . . . . . . . . . . . : ${cidrToMask(nic.cidr ?? 24)}`);
      } else {
        lines.push(`   Autoconfiguration IPv4 Address. . : 169.254.10.22 (APIPA - no DHCP)`);
        lines.push(`   Subnet Mask . . . . . . . . . . . : 255.255.0.0`);
      }
      lines.push(`   Default Gateway . . . . . . . . . : ${device.defaultGateway || ''}`);
      if (flag === '/all') {
        lines.push(`   DNS Servers . . . . . . . . . . . : ${device.dnsServer || 'None'}`);
      }
      lines.push('');
    }
    return { lines, nextSession: { ...session, cwd }, mutations };
  }

  // NETSH (Static / DHCP IP & DNS configuration)
  if (cmd === 'netsh') {
    const clean = (s?: string) => (s || '').replace(/^name=/i, '').replace(/^["']|["']$/g, '').trim();
    const s1 = (tokens[1] || '').toLowerCase();
    const s2 = (tokens[2] || '').toLowerCase();
    const s3 = (tokens[3] || '').toLowerCase();
    const s4 = (tokens[4] || '').toLowerCase();

    if (s1 === 'interface' && (s2 === 'ip' || s2 === 'ipv4') && s3 === 'show' && (s4 === 'config' || s4 === 'addresses' || !s4)) {
      const nics = device.interfaces.filter((i) => i.type !== 'power');
      const lines: string[] = [];
      for (const nic of nics) {
        const isDhcp = device.osProfile?.dhcpEnabled !== false && nic.dhcpMode !== 'Static';
        lines.push(`Configuration for interface "${nic.name}"`);
        lines.push(`    DHCP enabled:                         ${isDhcp ? 'Yes' : 'No'}`);
        if (nic.ip) {
          lines.push(`    IP Address:                           ${nic.ip}`);
          lines.push(`    Subnet Prefix:                        ${nic.ip}/${nic.cidr ?? 24} (mask ${cidrToMask(nic.cidr ?? 24)})`);
        } else {
          lines.push(`    IP Address:                           Unassigned`);
        }
        lines.push(`    Default Gateway:                      ${device.defaultGateway || 'None'}`);
        lines.push(`    DNS servers configured through ${isDhcp ? 'DHCP' : 'Static'}:  ${device.dnsServer || 'None'}`);
        lines.push('');
      }
      return { lines, nextSession: { ...session, cwd }, mutations };
    }

    if (s1 === 'interface' && (s2 === 'ip' || s2 === 'ipv4') && s3 === 'set' && s4 === 'address') {
      const ifName = clean(tokens[5]);
      const mode = (tokens[6] || '').toLowerCase();
      const target = device.interfaces.find((i) => i.type !== 'power' && i.name.toLowerCase() === ifName.toLowerCase());
      if (!target) {
        return {
          isError: true,
          lines: [`The filename, directory name, or volume label syntax is incorrect. Interface "${ifName || '(missing)'}" not found.`],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      if (mode === 'static') {
        const ip = clean(tokens[7]);
        const mask = clean(tokens[8]);
        const gw = clean(tokens[9]);
        if (!isValidIPv4(ip) || !isValidSubnetMask(mask)) {
          return {
            isError: true,
            lines: [
              'Usage: netsh interface ip set address "<interface>" static <ip> <subnet-mask> [gateway]',
              'Example: netsh interface ip set address "Ethernet0" static 192.168.10.25 255.255.255.0 192.168.10.1',
            ],
            nextSession: { ...session, cwd },
            mutations,
          };
        }
        const cidr = maskToCidr(mask);
        mutations.push({
          kind: 'update_interface',
          interfaceId: target.id,
          patch: { ip, cidr, dhcpMode: 'Static' },
        });
        if (gw) {
          if (!isValidIPv4(gw)) {
            return {
              isError: true,
              lines: [`Invalid gateway address: "${gw}".`],
              nextSession: { ...session, cwd },
              mutations: [],
            };
          }
          mutations.push({ kind: 'set_default_gateway', gateway: gw });
        }
        mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: false } });
        mutations.push({
          kind: 'log_event',
          protocol: 'ICMP',
          category: 'Interface',
          summary: `${device.hostname} ${target.name} set to static IP ${ip}/${cidr}${gw ? ` (gw ${gw})` : ''} via netsh.`,
          severity: 'info',
        });
        return {
          lines: [
            'Ok.',
            `Configured ${target.name} -> Static ${ip}/${cidr} (${mask})${gw ? `, Default Gateway ${gw}` : ''}.`,
          ],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      if (mode === 'dhcp') {
        mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: true } });
        const lease = findActiveDhcpServer(device, devices, cables, target.id);
        if (lease) {
          mutations.push({
            kind: 'update_interface',
            interfaceId: target.id,
            patch: { ip: lease.assignedIp, cidr: lease.cidr, dhcpMode: 'DHCP' },
          });
          mutations.push({ kind: 'set_default_gateway', gateway: lease.gateway });
          mutations.push({ kind: 'set_dns_server', dnsServer: lease.dns });
          mutations.push({
            kind: 'log_event',
            protocol: 'DHCP',
            category: 'DHCP',
            summary: `${device.hostname} ${target.name} switched to DHCP and leased ${lease.assignedIp}/${lease.cidr} from ${lease.server.hostname}.`,
            severity: 'success',
          });
          return {
            lines: [
              'Ok.',
              `DHCP enabled on ${target.name}. Lease obtained from ${lease.server.hostname}: ${lease.assignedIp}/${lease.cidr}, GW ${lease.gateway}, DNS ${lease.dns}.`,
            ],
            nextSession: { ...session, cwd },
            mutations,
          };
        }
        mutations.push({
          kind: 'update_interface',
          interfaceId: target.id,
          patch: { ip: undefined, cidr: undefined, dhcpMode: 'DHCP' },
        });
        return {
          lines: [
            'Ok.',
            `DHCP enabled on ${target.name}, but no active DHCP server responded on VLAN ${target.vlanId}. Check DHCP server or run "ipconfig /renew" later.`,
          ],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
    }

    if (s1 === 'interface' && (s2 === 'ip' || s2 === 'ipv4') && s3 === 'set' && (s4 === 'dns' || s4 === 'dnsservers')) {
      const ifName = clean(tokens[5]);
      const mode = (tokens[6] || '').toLowerCase();
      const target = device.interfaces.find((i) => i.type !== 'power' && i.name.toLowerCase() === ifName.toLowerCase());
      if (!target) {
        return {
          isError: true,
          lines: [`Interface "${ifName || '(missing)'}" not found.`],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      if (mode === 'static') {
        const dns = clean(tokens[7]);
        if (!isValidIPv4(dns)) {
          return {
            isError: true,
            lines: ['Usage: netsh interface ip set dns "<interface>" static <dns-ip>'],
            nextSession: { ...session, cwd },
            mutations,
          };
        }
        mutations.push({ kind: 'set_dns_server', dnsServer: dns });
        return {
          lines: ['Ok.', `Static DNS server set to ${dns} on ${target.name}.`],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      if (mode === 'dhcp') {
        const lease = findActiveDhcpServer(device, devices, cables, target.id);
        const dns = lease?.dns || '';
        mutations.push({ kind: 'set_dns_server', dnsServer: dns });
        return {
          lines: ['Ok.', dns ? `DNS obtained from DHCP: ${dns}.` : 'DNS set to obtain automatically via DHCP.'],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
    }

    return {
      isError: true,
      lines: [
        'Supported netsh commands:',
        '  netsh interface ip show config',
        '  netsh interface ip set address "<if>" static <ip> <mask> [gateway]',
        '  netsh interface ip set address "<if>" dhcp',
        '  netsh interface ip set dns "<if>" static <dns-ip>',
        '  netsh interface ip set dns "<if>" dhcp',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // PING (-t, -a, -n <count>, -l <size>, -w <timeout>, -4, -6)
  if (cmd === 'ping') {
    let continuous = false;
    let resolveReverse = false;
    let count = 4;
    let packetSize = 32;
    let timeoutMs = 4000;
    let forceIpv4 = false;
    let forceIpv6 = false;
    let target = '';

    for (let i = 1; i < tokens.length; i++) {
      const tk = tokens[i];
      const tl = tk.toLowerCase();
      if (tl === '-t' || tl === '/t') continuous = true;
      else if (tl === '-a' || tl === '/a') resolveReverse = true;
      else if (tl === '-4' || tl === '/4') forceIpv4 = true;
      else if (tl === '-6' || tl === '/6') forceIpv6 = true;
      else if (tl === '-n' || tl === '/n') {
        const val = Number(tokens[++i]);
        if (!Number.isInteger(val) || val < 1 || val > 100) {
          return {
            isError: true,
            lines: [`Bad value for option -n, valid range is from 1 to 100.`],
            nextSession: { ...session, cwd },
            mutations,
          };
        }
        count = val;
      } else if (tl === '-l' || tl === '/l') {
        const val = Number(tokens[++i]);
        if (!Number.isInteger(val) || val < 0 || val > 65500) {
          return {
            isError: true,
            lines: [`Bad value for option -l, valid range is from 0 to 65500.`],
            nextSession: { ...session, cwd },
            mutations,
          };
        }
        packetSize = val;
      } else if (tl === '-w' || tl === '/w') {
        const val = Number(tokens[++i]);
        if (!Number.isInteger(val) || val < 100 || val > 60000) {
          return {
            isError: true,
            lines: [`Bad value for option -w, valid range is from 100 to 60000 ms.`],
            nextSession: { ...session, cwd },
            mutations,
          };
        }
        timeoutMs = val;
      } else if (tl === '/?' || tl === '-h') {
        return {
          lines: [
            'Usage: ping [-t] [-a] [-n count] [-l size] [-w timeout] [-4] [-6] target_name',
            '',
            'Options:',
            '    -t             Ping the specified host until stopped (Ctrl+C).',
            '    -a             Resolve addresses to hostnames.',
            '    -n count       Number of echo requests to send (1-100).',
            '    -l size        Send buffer size in bytes (0-65500).',
            '    -w timeout     Timeout in milliseconds to wait for each reply.',
            '    -4             Force using IPv4.',
            '    -6             Force using IPv6.',
          ],
          nextSession: { ...session, cwd },
          mutations,
        };
      } else if (tk.startsWith('-')) {
        return {
          isError: true,
          lines: [`Bad option ${tk}.`, 'Usage: ping [-t] [-a] [-n count] [-l size] [-w timeout] [-4] [-6] target_name'],
          nextSession: { ...session, cwd },
          mutations,
        };
      } else {
        target = tk;
      }
    }

    if (!target) {
      return {
        isError: true,
        lines: [
          'Usage: ping [-t] [-a] [-n count] [-l size] [-w timeout] [-4] [-6] target_name',
          'IP address must be specified.',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    if (forceIpv4 && forceIpv6) {
      return {
        isError: true,
        lines: ['Cannot specify both -4 and -6 options.'],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    // IPv6 mode check
    if (forceIpv6) {
      if (!device.osProfile?.ipv6Enabled) {
        return {
          isError: true,
          lines: [
            `Ping request could not find host ${target}. Please check the name and try again.`,
            '(IPv6 is disabled on this adapter. Enable IPv6 in Network Settings first.)',
          ],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      const resolved = resolveHostnameOrIp(target, devices);
      const isExternal = target.includes('google') || target.includes('8.8.') || target.includes('::');
      if (!resolved.ip && !isExternal) {
        return {
          isError: true,
          lines: [`Ping request could not find host ${target}. Please check the name and try again.`],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      const v6Dest =
        target.includes(':')
          ? target
          : resolved.device?.osProfile?.ipv6Address ||
            (resolved.device?.interfaces[0]?.mac
              ? `fe80::${resolved.device.interfaces[0].mac.slice(-5).replace(/:/g, '').toLowerCase()}`
              : '2001:4860:4860::8888');
      const v4Reach = resolved.ip ? simulatePing(device, resolved.ip, devices, cables) : { success: false, latencyMs: 0, ttl: 0, reason: 'No IPv6 default gateway route configured in topology.' };
      if (continuous) {
        return {
          lines: [
            '',
            `Pinging ${target} [${v6Dest}] with ${packetSize} bytes of data:`,
            'Press Ctrl+C to stop continuous ping...',
          ],
          nextSession: { ...session, cwd },
          mutations,
          streamPing: {
            target,
            bytes: packetSize,
            timeoutMs,
            resolveHostname: resolveReverse,
            ipv6: true,
            resolvedLabel: target,
            targetIp: v6Dest,
          },
        };
      }
      const okCount = v4Reach.success ? count : 0;
      return {
        isError: !v4Reach.success,
        lines: [
          '',
          `Pinging ${target} [${v6Dest}] with ${packetSize} bytes of data:`,
          ...Array.from({ length: count }, (_, idx) =>
            v4Reach.success
              ? `Reply from ${v6Dest}: time=${Math.max(1, Math.round(v4Reach.latencyMs + (idx % 2)))}ms`
              : `Request timed out.`
          ),
          '',
          `Ping statistics for ${v6Dest}:`,
          `    Packets: Sent = ${count}, Received = ${okCount}, Lost = ${count - okCount} (${okCount ? 0 : 100}% loss),`,
          ...(v4Reach.success ? [] : [`Reason: ${v4Reach.reason}`]),
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }

    // Reverse lookup label for ping -a
    let displayTarget = target;
    let nextDnsCache = session.dnsCache || [];
    if (resolveReverse && isValidIPv4(target)) {
      const ptr = simulateDnsLookup(device, target, devices, cables);
      if (ptr.success && ptr.records[0]?.value) {
        displayTarget = ptr.records[0].value;
      }
    }

    const res = simulatePing(device, target, devices, cables);
    if (res.matchedFirewallHits) {
      res.matchedFirewallHits.forEach((h) =>
        mutations.push({ kind: 'increment_policy_hit', firewallId: h.firewallId, policyId: h.policyId })
      );
    }
    if (res.targetIp && !isValidIPv4(target)) {
      nextDnsCache = [
        { name: target, type: 'A' as const, value: res.targetIp, ttl: 300 },
        ...nextDnsCache.filter((c) => c.name.toLowerCase() !== target.toLowerCase()),
      ].slice(0, 20);
    }

    // Handle MTU / oversized packet warning realistically for -l
    const oversized = packetSize > 1500;
    const effectiveRtt = Math.max(1, Math.round(res.latencyMs + packetSize / 1500));
    const timedOutByW = res.success && effectiveRtt > timeoutMs;

    if (continuous) {
      return {
        lines: [
          '',
          `Pinging ${displayTarget}${res.targetIp && isValidIPv4(res.targetIp) && res.targetIp !== displayTarget ? ` [${res.targetIp}]` : ''} with ${packetSize} bytes of data:`,
          '(Press Ctrl+C to stop continuous ping)',
        ],
        nextSession: { ...session, cwd, dnsCache: nextDnsCache, dnsCacheCleared: false, arpCleared: res.success ? false : session.arpCleared },
        mutations,
        streamPing: {
          target,
          bytes: packetSize,
          timeoutMs,
          resolveHostname: resolveReverse,
          ipv6: false,
          resolvedLabel: displayTarget,
          targetIp: res.targetIp || target,
        },
      };
    }

    const packetOk = res.success && !timedOutByW && !oversized;
    const received = packetOk ? count : 0;
    const lost = count - received;
    const lossPct = Math.round((lost / count) * 100);

    mutations.push({
      kind: 'emit_packet',
      packet: {
        sourceIp: res.sourceIp,
        destinationIp: res.targetIp || target,
        protocol: 'ICMP',
        info: packetOk
          ? `Windows ICMP Echo (${count}x, ${packetSize}B, ${effectiveRtt}ms)`
          : `Ping failed (${count}x, ${packetSize}B): ${oversized ? 'Packet too large' : timedOutByW ? 'Timeout -w' : res.statusText}`,
        deviceId: device.id,
        action: res.blockedByFirewall ? res.blockedByFirewall.action : packetOk ? 'allow' : 'deny',
      },
    });

    const out = [
      '',
      `Pinging ${displayTarget}${res.targetIp && isValidIPv4(res.targetIp) && res.targetIp !== displayTarget ? ` [${res.targetIp}]` : ''} with ${packetSize} bytes of data:`,
      ...Array.from({ length: count }, (_, idx) => {
        if (oversized) return 'Packet needs to be fragmented but DF set.';
        if (timedOutByW) return 'Request timed out.';
        if (res.success) {
          const rtt = Math.max(1, effectiveRtt + (idx % 3 === 0 ? 0 : idx % 2 === 0 ? 1 : -1));
          return `Reply from ${res.targetIp}: bytes=${packetSize} time=${rtt}ms TTL=${res.ttl}`;
        }
        return res.statusText === 'Destination unreachable'
          ? `Reply from ${res.sourceIp}: Destination host unreachable.`
          : 'Request timed out.';
      }),
      '',
      `Ping statistics for ${res.targetIp || target}:`,
      `    Packets: Sent = ${count}, Received = ${received}, Lost = ${lost} (${lossPct}% loss),`,
      ...(packetOk
        ? [
            'Approximate round trip times in milli-seconds:',
            `    Minimum = ${Math.max(1, effectiveRtt - 1)}ms, Maximum = ${effectiveRtt + 1}ms, Average = ${effectiveRtt}ms`,
          ]
        : [
            `Reason: ${oversized ? `Payload ${packetSize} bytes exceeds 1500-byte Ethernet MTU.` : timedOutByW ? `RTT ${effectiveRtt}ms exceeded -w ${timeoutMs}ms timeout.` : res.reason}`,
          ]),
    ];
    return {
      lines: out,
      isError: !packetOk,
      nextSession: {
        ...session,
        cwd,
        dnsCache: nextDnsCache,
        dnsCacheCleared: false,
        arpCleared: packetOk ? false : session.arpCleared,
      },
      mutations,
    };
  }

  // TRACERT (-d, -h <max_hops>, -w <timeout>)
  if (cmd === 'tracert' || cmd === 'traceroute') {
    let noResolve = false;
    let maxHops = 30;
    let target = '';
    for (let i = 1; i < tokens.length; i++) {
      const tk = tokens[i];
      const tl = tk.toLowerCase();
      if (tl === '-d' || tl === '/d') noResolve = true;
      else if (tl === '-h' || tl === '/h') {
        const v = Number(tokens[++i]);
        if (!Number.isInteger(v) || v < 1 || v > 64) {
          return { isError: true, lines: ['Bad value for option -h, valid range is 1 to 64.'], nextSession: { ...session, cwd }, mutations };
        }
        maxHops = v;
      } else if (tl === '-w' || tl === '/w') {
        const v = Number(tokens[++i]);
        if (!Number.isInteger(v) || v < 100) {
          return { isError: true, lines: ['Bad value for option -w.'], nextSession: { ...session, cwd }, mutations };
        }
      } else if (tk.startsWith('-')) {
        return { isError: true, lines: [`Bad option ${tk}. Usage: tracert [-d] [-h maximum_hops] [-w timeout] target_name`], nextSession: { ...session, cwd }, mutations };
      } else {
        target = tk;
      }
    }
    if (!target) {
      return { isError: true, lines: ['Usage: tracert [-d] [-h maximum_hops] [-w timeout] target_name'], nextSession: { ...session, cwd }, mutations };
    }
    const res = simulateTraceroute(device, target, devices, cables);
    const hops = res.hops.slice(0, maxHops);
    return {
      isError: !res.success,
      lines: [
        `Tracing route to ${target}${!noResolve && res.targetIp && res.targetIp !== target ? ` [${res.targetIp}]` : ''}`,
        `over a maximum of ${maxHops} hops:`,
        '',
        ...hops.map((h) =>
          h.status === 'ok'
            ? noResolve
              ? `  ${String(h.hop).padStart(2)}    ${String(Math.round(h.latencyMs)).padStart(3)} ms    ${String(Math.round(h.latencyMs)).padStart(3)} ms    ${String(Math.round(h.latencyMs)).padStart(3)} ms  ${h.ip}`
              : `  ${String(h.hop).padStart(2)}    ${String(Math.round(h.latencyMs)).padStart(3)} ms    ${String(Math.round(h.latencyMs)).padStart(3)} ms    ${String(Math.round(h.latencyMs)).padStart(3)} ms  ${h.hostname} [${h.ip}]`
            : `  ${String(h.hop).padStart(2)}     *        *        *     Request timed out.`
        ),
        '',
        'Trace complete.',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // PATHPING
  if (cmd === 'pathping') {
    const noResolve = tokens.some((t) => t.toLowerCase() === '-n');
    const target = tokens.find((t, i) => i > 0 && !t.startsWith('-')) || '';
    if (!target) {
      return { isError: true, lines: ['Usage: pathping [-n] target_name'], nextSession: { ...session, cwd }, mutations };
    }
    const tr = simulateTraceroute(device, target, devices, cables);
    return {
      isError: !tr.success,
      lines: [
        `Tracing route to ${target} [${tr.targetIp || 'unresolved'}] over a maximum of 30 hops:`,
        `  0  ${device.hostname} [${device.interfaces.find((i) => i.ip)?.ip || '0.0.0.0'}]`,
        ...tr.hops.map((h) =>
          h.status === 'ok'
            ? `  ${h.hop}  ${noResolve ? h.ip : `${h.hostname} [${h.ip}]`}`
            : `  ${h.hop}  * * *`
        ),
        '',
        'Computing statistics based on simulated topology paths...',
        '            Source to Here   This Node/Link',
        'Hop  RTT    Lost/Sent = Pct  Lost/Sent = Pct  Address',
        ...tr.hops.map((h) => {
          const loss = h.status === 'ok' ? '0/100 =   0%' : '100/100 = 100%';
          const rtt = h.status === 'ok' ? `${Math.round(h.latencyMs)}ms` : '---';
          return `  ${h.hop}  ${rtt.padEnd(6)} ${loss}    ${loss}    ${noResolve ? h.ip : `${h.hostname} [${h.ip}]`}`;
        }),
        '',
        'Trace complete.',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // NSLOOKUP [host|ip] [server]
  if (cmd === 'nslookup') {
    const queryTarget = tokens[1];
    const customSrv = tokens[2];
    if (!queryTarget) {
      const dnsIp = device.dnsServer || 'None';
      const dnsDev = devices.find((d) => d.interfaces.some((i) => i.ip === dnsIp));
      return {
        lines: [
          `Default Server:  ${dnsDev ? `${dnsDev.hostname.toLowerCase()}.corp.local` : 'UnKnown'}`,
          `Address:  ${dnsIp}`,
          'Usage: nslookup <hostname|ip> [dns-server-ip]',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    const queryDevice: Device = customSrv && isValidIPv4(customSrv) ? { ...device, dnsServer: customSrv } : device;
    const res = simulateDnsLookup(queryDevice, queryTarget, devices, cables);
    if (!res.success) {
      return {
        isError: true,
        lines: [
          `Server:  ${res.serverIp !== 'None' ? res.serverIp : 'UnKnown'}`,
          `Address:  ${res.serverIp}`,
          '',
          `*** ${res.serverIp} can't find ${queryTarget}: ${res.reason}`,
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    const dnsDev = devices.find((d) => d.interfaces.some((i) => i.ip === res.serverIp));
    const nextDnsCache = [
      ...res.records.map((r) => ({ name: r.name, type: r.type, value: r.value, ttl: r.ttl })),
      ...(session.dnsCache || []).filter((c) => !res.records.some((r) => r.name.toLowerCase() === c.name.toLowerCase())),
    ].slice(0, 20);
    return {
      lines: [
        `Server:  ${dnsDev ? `${dnsDev.hostname.toLowerCase()}.corp.local` : 'dns.corp.local'}`,
        `Address:  ${res.serverIp}`,
        '',
        ...res.records.flatMap((r) =>
          r.type === 'PTR'
            ? [`Name:    ${r.value}`, `Address: ${r.name}`]
            : [`Name:    ${r.name}`, `Address: ${r.value}`, `TTL:     ${r.ttl}`]
        ),
      ],
      nextSession: { ...session, cwd, dnsCache: nextDnsCache, dnsCacheCleared: false },
      mutations,
    };
  }

  // ARP (-a [ip], -d [ip])
  if (cmd === 'arp') {
    const flag = (tokens[1] || '').toLowerCase();
    if (!flag || (flag !== '-a' && flag !== '-g' && flag !== '-d')) {
      return {
        isError: true,
        lines: [
          'Displays and modifies the IP-to-Physical address translation tables used by ARP.',
          '  ARP -a [inet_addr]     Display current ARP entries.',
          '  ARP -d [inet_addr]     Delete the host specified or clear simulated ARP cache.',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    if (flag === '-d') {
      const target = tokens[2];
      return {
        lines: [
          target
            ? `Deleted simulated ARP entry for ${target}.`
            : 'ARP cache cleared. Ping a local host to rebuild dynamic entries.',
        ],
        nextSession: { ...session, cwd, arpCleared: true },
        mutations,
      };
    }
    if (session.arpCleared) {
      return {
        lines: ['No ARP Entries Found. (Cache was cleared with "arp -d" — ping a local IP to repopulate.)'],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    const filterIp = tokens[2];
    const arp = buildArpTable(device, devices, cables).filter((a) => !filterIp || a.ip === filterIp);
    const localIp = device.interfaces.find((i) => i.ip)?.ip || '0.0.0.0';
    return {
      lines: [
        `Interface: ${localIp} --- 0x2`,
        '  Internet Address      Physical Address      Type',
        ...arp.map((a) => `  ${a.ip.padEnd(22)}${a.mac.replace(/:/g, '-').toLowerCase().padEnd(22)}dynamic`),
        ...(arp.length === 0 ? ['  No ARP Entries Found.'] : []),
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // ROUTE (print | add | delete)
  if (cmd === 'route') {
    const sub = (tokens[1] || '').toLowerCase();
    if (sub === 'print' || !sub) {
      const routes = getEffectiveRoutes(device);
      return {
        lines: [
          '===========================================================================',
          'Active Routes:',
          'Network Destination        Netmask          Gateway       Interface  Metric',
          ...routes.map((r) => {
            const [net, cStr] = r.destination.split('/');
            const mask = cidrToMask(Number(cStr ?? 24));
            return `${net.padEnd(27)}${mask.padEnd(17)}${r.nextHop.padEnd(14)}${r.interfaceName.padEnd(11)}${r.administrativeDistance}`;
          }),
          '===========================================================================',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    if (sub === 'add') {
      // route add <dest> mask <mask> <gateway> [metric <n>]
      const dest = tokens[2];
      const maskKw = (tokens[3] || '').toLowerCase();
      const mask = maskKw === 'mask' ? tokens[4] : '255.255.255.0';
      const gw = maskKw === 'mask' ? tokens[5] : tokens[3];
      const metricIdx = tokens.findIndex((t) => t.toLowerCase() === 'metric');
      const metric = metricIdx !== -1 && tokens[metricIdx + 1] ? Number(tokens[metricIdx + 1]) : 1;
      if (!dest || !isValidIPv4(dest) || !mask || !isValidSubnetMask(mask) || !gw || !isValidIPv4(gw)) {
        return {
          isError: true,
          lines: [
            'The route addition failed: invalid syntax.',
            'Usage: route add <destination> mask <netmask> <gateway> [metric <n>]',
            'Example: route add 10.50.0.0 mask 255.255.255.0 192.168.10.1',
          ],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      const cidr = maskToCidr(mask);
      const outIf = device.interfaces.find((i) => i.enabled && i.type !== 'power')?.name || 'Ethernet';
      mutations.push({
        kind: 'add_route',
        route: {
          destination: `${dest}/${cidr}`,
          nextHop: gw,
          interfaceName: outIf,
          administrativeDistance: Number.isFinite(metric) ? metric : 1,
          status: 'active',
          type: dest === '0.0.0.0' && cidr === 0 ? 'default' : 'static',
        },
      });
      mutations.push({
        kind: 'log_event',
        protocol: 'L3',
        category: 'Network',
        summary: `Added static route ${dest}/${cidr} via ${gw} on ${device.hostname}.`,
        severity: 'info',
      });
      return { lines: [' OK!'], nextSession: { ...session, cwd }, mutations };
    }
    if (sub === 'delete' || sub === 'del') {
      const dest = tokens[2];
      if (!dest) {
        return {
          isError: true,
          lines: ['Usage: route delete <destination> (e.g. route delete 10.50.0.0 or 10.50.0.0/24)'],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      const match = device.routes.find((r) => r.destination === dest || r.destination.startsWith(`${dest}/`));
      if (!match) {
        return {
          isError: true,
          lines: ['The route deletion failed: Element not found.'],
          nextSession: { ...session, cwd },
          mutations,
        };
      }
      mutations.push({ kind: 'delete_route', destination: match.destination });
      return { lines: [' OK!'], nextSession: { ...session, cwd }, mutations };
    }
    return {
      isError: true,
      lines: [
        'Manipulates network routing tables.',
        '  ROUTE PRINT',
        '  ROUTE ADD <destination> MASK <netmask> <gateway> [METRIC <n>]',
        '  ROUTE DELETE <destination>',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // NETSTAT (-an, -ano, -r, -rn, -n)
  if (cmd === 'netstat') {
    const flag = (tokens[1] || '').toLowerCase();
    if (flag === '-r' || flag === '-rn') {
      const routes = getEffectiveRoutes(device);
      return {
        lines: [
          '===========================================================================',
          'Active Routes:',
          'Network Destination        Netmask          Gateway       Interface  Metric',
          ...routes.map((r) => {
            const [net, cStr] = r.destination.split('/');
            const mask = cidrToMask(Number(cStr ?? 24));
            return `${net.padEnd(27)}${mask.padEnd(17)}${r.nextHop.padEnd(14)}${r.interfaceName.padEnd(11)}${r.administrativeDistance}`;
          }),
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    const showPid = flag.includes('o');
    const localIp = device.interfaces.find((i) => i.enabled && i.ip)?.ip || '127.0.0.1';
    const open = device.services.filter((s) => s.enabled);
    const estTarget = device.defaultGateway || device.dnsServer;
    return {
      lines: [
        'Active Connections',
        '',
        showPid
          ? '  Proto  Local Address          Foreign Address        State           PID'
          : '  Proto  Local Address          Foreign Address        State',
        ...open.map((s, i) => {
          const base = `  ${s.protocol.padEnd(7)}0.0.0.0:${String(s.port).padEnd(15)}0.0.0.0:0              LISTENING`;
          return showPid ? `${base}       ${3100 + i * 37}` : base;
        }),
        ...(device.dnsServer
          ? [
              showPid
                ? `  UDP    ${localIp}:53412     ${device.dnsServer}:53      ESTABLISHED     1420`
                : `  UDP    ${localIp}:53412     ${device.dnsServer}:53      ESTABLISHED`,
            ]
          : []),
        ...(estTarget && estTarget !== localIp
          ? [
              showPid
                ? `  TCP    ${localIp}:49812     ${estTarget}:443     ESTABLISHED     844`
                : `  TCP    ${localIp}:49812     ${estTarget}:443     ESTABLISHED`,
            ]
          : []),
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // NBTSTAT (-n, -a <host>, -A <ip>, -c, -r)
  if (cmd === 'nbtstat') {
    const flag = tokens[1] || '';
    const arg = tokens[2];
    const dom = device.osProfile?.domainJoined ? (device.osProfile.domain || 'CORP').split('.')[0].toUpperCase() : (device.osProfile?.workgroup || 'WORKGROUP').toUpperCase();
    const myIp = device.interfaces.find((i) => i.enabled && i.ip)?.ip || '0.0.0.0';
    if (flag === '-n' || !flag) {
      return {
        lines: [
          `Ethernet:\nNode IpAddress: [${myIp}] Scope Id: []`,
          '',
          '           NetBIOS Local Name Table',
          '       Name               Type         Status',
          '    ---------------------------------------------',
          `    ${device.hostname.toUpperCase().padEnd(15)}<00>  UNIQUE      Registered`,
          `    ${dom.padEnd(15)}<00>  GROUP       Registered`,
          `    ${device.hostname.toUpperCase().padEnd(15)}<20>  UNIQUE      Registered`,
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    if ((flag === '-a' || flag === '-A') && arg) {
      const resolved = resolveHostnameOrIp(arg, devices);
      if (!resolved.device || !resolved.ip) {
        return { isError: true, lines: [`    Host not found: ${arg}`], nextSession: { ...session, cwd }, mutations };
      }
      const r = resolved.device;
      const rDom = r.osProfile?.domainJoined ? (r.osProfile.domain || 'CORP').split('.')[0].toUpperCase() : 'WORKGROUP';
      return {
        lines: [
          `Node IpAddress: [${myIp}] Scope Id: []`,
          '',
          '           NetBIOS Remote Machine Name Table',
          '       Name               Type         Status',
          '    ---------------------------------------------',
          `    ${r.hostname.toUpperCase().padEnd(15)}<00>  UNIQUE      Registered`,
          `    ${rDom.padEnd(15)}<00>  GROUP       Registered`,
          `    ${r.hostname.toUpperCase().padEnd(15)}<20>  UNIQUE      Registered`,
          `    MAC Address = ${(r.interfaces[0]?.mac || '00-00-00-00-00-00').replace(/:/g, '-')}`,
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    if (flag === '-c' || flag === '-r') {
      return {
        lines: [
          `Ethernet:\nNode IpAddress: [${myIp}] Scope Id: []`,
          flag === '-c' ? '    No names in cache.' : '    NetBIOS Names Resolution and Registration Statistics\n    Resolved By Name Server = 1\n    Registered By Broadcast = 1',
        ],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    return {
      isError: true,
      lines: ['Usage: nbtstat [-a RemoteName] [-A IPAddress] [-c] [-n] [-r]'],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // TELNET <host> [port]
  if (cmd === 'telnet') {
    const host = tokens[1];
    const port = tokens[2] ? Number(tokens[2]) : 23;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      return { isError: true, lines: ['Usage: telnet <hostname|ip> [port]'], nextSession: { ...session, cwd }, mutations };
    }
    const scan = simulatePortScan(device, host, devices, cables);
    if (!scan.reachable) {
      return {
        isError: true,
        lines: [`Connecting To ${host}...Could not open connection to the host, on port ${port}: Connect failed`, `Reason: ${scan.reason}`],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    const pMatch = scan.openPorts.find((p) => p.port === port && p.state === 'open');
    if (!pMatch) {
      return {
        isError: true,
        lines: [`Connecting To ${scan.targetIp}...Could not open connection to the host, on port ${port}: Connect failed`],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    return {
      lines: [
        `Connecting To ${scan.targetIp}:${port}...Connected!`,
        `Escape character is '^]'.`,
        `Service banner: ${pMatch.service} (${pMatch.protocol}/${pMatch.port})`,
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // FTP <host>
  if (cmd === 'ftp') {
    const host = tokens[1];
    if (!host) {
      return { isError: true, lines: ['Usage: ftp <hostname|ip>'], nextSession: { ...session, cwd }, mutations };
    }
    const scan = simulatePortScan(device, host, devices, cables);
    const ftpOpen = scan.reachable && scan.openPorts.some((p) => (p.port === 21 || p.service === 'FTP') && p.state === 'open');
    if (!ftpOpen) {
      return {
        isError: true,
        lines: [`ftp: connect :${scan.reachable ? 'Connection refused (FTP port 21 closed)' : `Host unreachable (${scan.reason})`}`],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    return {
      lines: [
        `Connected to ${scan.targetIp}.`,
        '220 Simulated Corporate FTP Server Ready.',
        'Use "ls", "get", "put" or "quit" inside dedicated server shell.',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // SSH [user@]<host>
  if (cmd === 'ssh') {
    const rawHost = tokens[1];
    if (!rawHost) {
      return { isError: true, lines: ['usage: ssh [user@]hostname'], nextSession: { ...session, cwd }, mutations };
    }
    const [sshUser, host] = rawHost.includes('@') ? rawHost.split('@') : ['admin', rawHost];
    const scan = simulatePortScan(device, host, devices, cables);
    const sshOpen = scan.reachable && scan.openPorts.some((p) => (p.port === 22 || p.service === 'SSH') && p.state === 'open');
    if (!sshOpen) {
      return {
        isError: true,
        lines: [`ssh: connect to host ${host} port 22: ${scan.reachable ? 'Connection refused (SSH disabled)' : scan.reason}`],
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    return {
      lines: [
        `OpenSSH_9.6p1 simulated client -> ${scan.targetIp}:22`,
        `Authenticated session preview available for ${sshUser}@${host} (${scan.targetIp}).`,
        'Double-click the target device on the topology to open its interactive shell.',
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // CURL [-I | -v] <url>
  if (cmd === 'curl') {
    const headOnly = tokens.some((t) => t === '-I' || t === '--head');
    const verbose = tokens.some((t) => t === '-v' || t === '--verbose');
    const rawUrl = tokens.find((t, i) => i > 0 && !t.startsWith('-')) || '';
    if (!rawUrl) {
      return { isError: true, lines: ['curl: try \'curl --help\' — Usage: curl [-I|-v] <url>'], nextSession: { ...session, cwd }, mutations };
    }
    const isHttps = /^https:\/\//i.test(rawUrl);
    const port = isHttps ? 443 : 80;
    const host = rawUrl.replace(/^https?:\/\//i, '').split(/[/:]/)[0];
    const dns = simulateDnsLookup(device, host, devices, cables);
    if (!dns.success && !isValidIPv4(host)) {
      return { isError: true, lines: [`curl: (6) Could not resolve host: ${host}`], nextSession: { ...session, cwd }, mutations };
    }
    const targetIp = dns.records[0]?.value || host;
    const scan = simulatePortScan(device, targetIp, devices, cables);
    if (!scan.reachable) {
      return { isError: true, lines: [`curl: (7) Failed to connect to ${host} (${targetIp}) port ${port}: ${scan.reason}`], nextSession: { ...session, cwd }, mutations };
    }
    const webOpen = scan.openPorts.some((p) => (p.port === port || p.service === 'Web GUI' || p.port === 80 || p.port === 443) && p.state === 'open');
    if (!webOpen) {
      return { isError: true, lines: [`curl: (7) Failed to connect to ${host} port ${port}: Connection refused`], nextSession: { ...session, cwd }, mutations };
    }
    const targetDev = devices.find((d) => d.interfaces.some((i) => i.ip === targetIp));
    const body = targetDev?.osProfile?.linuxFs?.['/var/www/html/index.html'] || `<html><body><h1>${targetDev?.hostname || host}</h1><p>HTTP ${port} OK</p></body></html>`;
    const headers = [
      `HTTP/1.1 200 OK`,
      `Server: ${targetDev?.category === 'Server' ? (targetDev.cliPromptStyle === 'linux' ? 'Apache/2.4 (Simulated)' : 'Microsoft-IIS/10.0 (Simulated)') : 'Embedded-WebGUI'}`,
      `Content-Type: text/html; charset=utf-8`,
      `Content-Length: ${body.length}`,
      `Connection: close`,
    ];
    return {
      lines: [
        ...(verbose ? [`* Connected to ${host} (${targetIp}) port ${port}`, `> GET / HTTP/1.1`, `> Host: ${host}`, ''] : []),
        ...(headOnly || verbose ? headers : []),
        ...(!headOnly ? ['', body] : []),
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  if (cmd === 'hostname') return { lines: [device.hostname], nextSession: { ...session, cwd }, mutations };
  if (cmd === 'whoami') {
    const dom = device.osProfile?.domainJoined ? (device.osProfile.domain || 'corp').split('.')[0] : device.hostname.toLowerCase();
    const user = device.category === 'Server' ? 'administrator' : 'admin';
    return { lines: [`${dom}\\${user}`], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'getmac') {
    return {
      lines: [
        'Physical Address    Transport Name',
        '=================== ==========================================================',
        ...device.interfaces
          .filter((i) => i.type !== 'power')
          .map((i) => `${i.mac.replace(/:/g, '-').padEnd(20)}\\Device\\Tcpip_{${i.id}} (${i.name})`),
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }
  if (cmd === 'systeminfo') {
    return {
      lines: [
        `Host Name:                 ${device.hostname}`,
        `OS Name:                   Microsoft ${device.model}`,
        `OS Version:                ${device.firmwareVersion}`,
        `System Type:               x64-based PC`,
        `Domain:                    ${device.osProfile?.domainJoined ? device.osProfile.domain : (device.osProfile?.workgroup || 'WORKGROUP')}`,
        `System Serial Number:      ${device.serialNumber}`,
        `Network Card(s):           ${device.interfaces.filter((i) => i.type !== 'power').length} NIC(s) Installed.`,
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }

  // Filesystem basics
  if (cmd === 'cd') {
    if (!tokens[1]) return { lines: [cwd], nextSession: { ...session, cwd }, mutations };
    const nextCwd = normWinPath(cwd, tokens[1].replace(/^"|"$/g, ''));
    return { lines: [], nextSession: { ...session, cwd: nextCwd }, mutations };
  }
  if (cmd === 'dir') {
    const prefix = cwd.endsWith('\\') ? cwd : `${cwd}\\`;
    const entries = new Set<string>();
    Object.keys(winFiles).forEach((p) => {
      if (p.toLowerCase().startsWith(prefix.toLowerCase())) {
        const rest = p.slice(prefix.length).split('\\')[0];
        if (rest) entries.add(rest);
      }
    });
    return {
      lines: [
        ` Volume in drive C is Windows`,
        ` Directory of ${cwd}`,
        '',
        ...(entries.size > 0 ? [...entries].map((e) => `12/29/2026  10:00 AM    ${e.includes('.') ? '           128' : '<DIR>         '} ${e}`) : [' File Not Found']),
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }
  if (cmd === 'echo') {
    const redir = argStr.match(/^(.*?)>\s*(.+)$/);
    if (redir) {
      const content = redir[1].trim().replace(/^"|"$/g, '');
      const filePath = normWinPath(cwd, redir[2].trim().replace(/^"|"$/g, ''));
      mutations.push({ kind: 'patch_os_profile', patch: { winFiles: { ...winFiles, [filePath]: content } } });
      return { lines: [], nextSession: { ...session, cwd }, mutations };
    }
    return { lines: [argStr], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'type' && tokens[1]) {
    const target = normWinPath(cwd, tokens[1].replace(/^"|"$/g, ''));
    const matchKey = Object.keys(winFiles).find((k) => k.toLowerCase() === target.toLowerCase());
    if (!matchKey) return { isError: true, lines: ['The system cannot find the file specified.'], nextSession: { ...session, cwd }, mutations };
    return { lines: winFiles[matchKey].split('\n'), nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'mkdir' || cmd === 'md') {
    if (!tokens[1]) return { isError: true, lines: ['The syntax of the command is incorrect.'], nextSession: { ...session, cwd }, mutations };
    const dirPath = normWinPath(cwd, tokens[1].replace(/^"|"$/g, '')) + '\\.keep';
    mutations.push({ kind: 'patch_os_profile', patch: { winFiles: { ...winFiles, [dirPath]: '' } } });
    return { lines: [], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'rmdir' || cmd === 'rd') {
    if (!tokens[1]) return { isError: true, lines: ['The syntax of the command is incorrect.'], nextSession: { ...session, cwd }, mutations };
    const dirTarget = normWinPath(cwd, tokens[1].replace(/^"|"$/g, '')).toLowerCase();
    const next = { ...winFiles };
    let removed = 0;
    for (const key of Object.keys(next)) {
      if (key.toLowerCase() === dirTarget || key.toLowerCase().startsWith(`${dirTarget}\\`)) {
        delete next[key];
        removed++;
      }
    }
    if (removed === 0) {
      return { isError: true, lines: ['The system cannot find the file specified.'], nextSession: { ...session, cwd }, mutations };
    }
    mutations.push({ kind: 'patch_os_profile', patch: { winFiles: next } });
    return { lines: [`Removed directory ${tokens[1]}.`], nextSession: { ...session, cwd }, mutations };
  }
  if ((cmd === 'del' || cmd === 'erase') && tokens[1]) {
    const target = normWinPath(cwd, tokens[1].replace(/^"|"$/g, ''));
    const next = { ...winFiles };
    const matchKey = Object.keys(next).find((k) => k.toLowerCase() === target.toLowerCase());
    if (!matchKey) return { isError: true, lines: [`Could Not Find ${target}`], nextSession: { ...session, cwd }, mutations };
    delete next[matchKey];
    mutations.push({ kind: 'patch_os_profile', patch: { winFiles: next } });
    return { lines: [], nextSession: { ...session, cwd }, mutations };
  }
  if ((cmd === 'copy' || cmd === 'move') && tokens[1] && tokens[2]) {
    const src = normWinPath(cwd, tokens[1].replace(/^"|"$/g, ''));
    const dst = normWinPath(cwd, tokens[2].replace(/^"|"$/g, ''));
    const matchKey = Object.keys(winFiles).find((k) => k.toLowerCase() === src.toLowerCase());
    if (!matchKey) return { isError: true, lines: ['The system cannot find the file specified.'], nextSession: { ...session, cwd }, mutations };
    const next = { ...winFiles, [dst]: winFiles[matchKey] };
    if (cmd === 'move') delete next[matchKey];
    mutations.push({ kind: 'patch_os_profile', patch: { winFiles: next } });
    return { lines: [`        1 file(s) ${cmd === 'copy' ? 'copied' : 'moved'}.`], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'set') {
    return {
      lines: [
        `COMPUTERNAME=${device.hostname}`,
        `USERNAME=${device.category === 'Server' ? 'Administrator' : 'Admin'}`,
        `USERDOMAIN=${device.osProfile?.domainJoined ? device.osProfile.domain : 'WORKGROUP'}`,
        `OS=Windows_NT`,
        `PATH=C:\\Windows\\system32;C:\\Windows;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\`,
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }
  if (cmd === 'path') {
    return { lines: ['PATH=C:\\Windows\\system32;C:\\Windows;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\'], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'tasklist') {
    return {
      lines: [
        'Image Name                     PID Session Name        Mem Usage',
        '========================= ======== ================ ============',
        'System Idle Process              0 Services                   8 K',
        'svchost.exe                    844 Services              48,212 K',
        'explorer.exe                  2140 Console               92,410 K',
        ...device.services.filter((s) => s.enabled).map((s, i) => `${(s.name.toLowerCase() + 'svc.exe').padEnd(26)}${String(3100 + i * 37).padStart(8)} Services              22,140 K`),
      ],
      nextSession: { ...session, cwd },
      mutations,
    };
  }
  if (cmd === 'taskkill') {
    return { lines: [`SUCCESS: Sent termination signal to process "${tokens.slice(1).join(' ')}".`], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'sc' && tokens[1]) {
    const sub = tokens[1].toLowerCase();
    const targetName = (tokens[2] || '').toLowerCase();
    const svc = device.services.find((s) => s.name.toLowerCase() === targetName);
    if (sub === 'query') {
      const list = svc ? [svc] : device.services;
      return {
        lines: list.map((s) => `SERVICE_NAME: ${s.name.padEnd(12)} STATE: ${s.enabled ? '4  RUNNING' : '1  STOPPED'}`),
        nextSession: { ...session, cwd },
        mutations,
      };
    }
    if ((sub === 'start' || sub === 'stop') && svc) {
      mutations.push({ kind: 'toggle_service', serviceName: svc.name, enabled: sub === 'start' });
      return { lines: [`SERVICE_NAME: ${svc.name}`, `        STATE              : ${sub === 'start' ? '4  RUNNING' : '1  STOPPED'}`], nextSession: { ...session, cwd }, mutations };
    }
    return { isError: true, lines: ['[SC] OpenService FAILED 1060: The specified service does not exist.'], nextSession: { ...session, cwd }, mutations };
  }
  if (cmd === 'shutdown') {
    if (lower.includes('/r')) {
      mutations.push({ kind: 'reboot_to_startup' });
      return { lines: ['System is restarting...'], nextSession: session, mutations };
    }
    mutations.push({ kind: 'set_device_power', powerState: 'off' });
    return { lines: ['System is shutting down...'], nextSession: session, mutations };
  }

  return {
    isError: true,
    lines: [`'${tokens[0]}' is not recognized as an internal or external command, operable program or batch file.`],
    nextSession: { ...session, cwd },
    mutations,
  };
}
