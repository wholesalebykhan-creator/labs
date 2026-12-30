import type { Cable, Device } from '../../types/network';
import { cidrToMask, isValidIPv4, maskToCidr } from '../ipUtils';
import { buildArpTable } from '../layer3Engine';
import { simulateDnsLookup, simulatePing, simulatePortScan } from '../networkEngine';
import { getEffectiveRoutes } from '../routingEngine';
import { evaluateCableStatus, getCableForInterface } from '../topologyEngine';
import type { CliExecutionOutput, CliMutation, CliSessionState } from './cliTypes';

function getFlagVal(tokens: string[], flag: string): string | undefined {
  const idx = tokens.findIndex((t) => t.toLowerCase() === flag.toLowerCase());
  if (idx >= 0 && tokens[idx + 1]) return tokens[idx + 1].replace(/^["']|["']$/g, '');
  return undefined;
}

export function executePowerShell(
  rawInput: string,
  device: Device,
  devices: Device[],
  cables: Cable[],
  session: CliSessionState
): CliExecutionOutput {
  const input = rawInput.trim();
  const mutations: CliMutation[] = [];
  if (!input) return { lines: [], nextSession: session, mutations };

  const tokens = input.match(/(?:[^\s"]+|"[^"]*")+/g) || input.split(/\s+/);
  const cmd = tokens[0].toLowerCase();

  if (cmd === 'clear-host' || cmd === 'cls' || cmd === 'clear') {
    return { lines: [], clear: true, nextSession: session, mutations };
  }
  if (cmd === 'exit' || cmd === 'quit') {
    return { lines: ['Exiting PowerShell...'], exit: true, nextSession: session, mutations };
  }
  if (cmd === 'get-help' || cmd === 'help' || cmd === '?') {
    return {
      lines: [
        'Simulated Windows PowerShell Cmdlets:',
        '  Get-NetAdapter | Enable-NetAdapter -Name <if> | Disable-NetAdapter -Name <if>',
        '  Get-NetIPAddress | Get-NetIPConfiguration | Get-DnsClientServerAddress',
        '  Get-NetRoute | Get-NetNeighbor | Clear-DnsClientCache',
        '  New-NetIPAddress -InterfaceAlias <if> -IPAddress <ip> -PrefixLength <cidr> [-DefaultGateway <gw>]',
        '  Set-DnsClientServerAddress -InterfaceAlias <if> -ServerAddresses <dns>',
        '  Set-NetIPInterface -InterfaceAlias <if> -Dhcp <Enabled|Disabled>',
        '  Test-Connection <target> | Test-NetConnection <target> [-Port <n>]',
        '  Resolve-DnsName <name> | Get-ComputerInfo | Get-LocalUser | Get-LocalGroup',
        '  Get-Service | Start-Service <name> | Stop-Service <name> | Restart-Service <name>',
        '  Get-Process | Get-EventLog | Get-WinEvent | Clear-Host | Exit',
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-netadapter') {
    const nics = device.interfaces.filter((i) => i.type !== 'power');
    return {
      lines: [
        'Name       InterfaceDescription       Status     MacAddress          LinkSpeed',
        '----       --------------------       ------     ----------          ---------',
        ...nics.map((i) => {
          const cable = getCableForInterface(cables, device.id, i.id);
          const link = cable ? evaluateCableStatus(cable, devices) : null;
          const st = !i.enabled ? 'Disabled' : link?.up ? 'Up' : 'Disconnected';
          return `${i.name.padEnd(11)}${i.description.slice(0, 25).padEnd(27)}${st.padEnd(11)}${i.mac.replace(/:/g, '-').padEnd(20)}${i.speedMbps >= 1000 ? `${i.speedMbps / 1000} Gbps` : `${i.speedMbps} Mbps`}`;
        }),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'enable-netadapter' || cmd === 'disable-netadapter') {
    const name = getFlagVal(tokens, '-Name') || tokens[1]?.replace(/^["']|["']$/g, '');
    const nic = device.interfaces.find((i) => i.name.toLowerCase() === (name || '').toLowerCase());
    if (!nic) {
      return { isError: true, lines: [`${tokens[0]} : No MSFT_NetAdapter objects found with property 'Name' equal to '${name || ''}'.`], nextSession: session, mutations };
    }
    const enabled = cmd === 'enable-netadapter';
    mutations.push({ kind: 'update_interface', interfaceId: nic.id, patch: { enabled } });
    return { lines: [`Adapter '${nic.name}' ${enabled ? 'enabled' : 'disabled'}.`], nextSession: session, mutations };
  }

  if (cmd === 'get-netipaddress') {
    const nics = device.interfaces.filter((i) => i.type !== 'power' && i.ip);
    return {
      lines: [
        'InterfaceAlias   IPAddress         PrefixLength   AddressFamily',
        '--------------   ---------         ------------   -------------',
        ...nics.map((i) => `${i.name.padEnd(17)}${(i.ip || '').padEnd(18)}${String(i.cidr ?? 24).padEnd(15)}IPv4`),
        ...(nics.length === 0 ? ['No IPv4 addresses assigned.'] : []),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-netipconfiguration') {
    return {
      lines: device.interfaces
        .filter((i) => i.type !== 'power')
        .flatMap((i) => [
          `InterfaceAlias       : ${i.name}`,
          `InterfaceDescription : ${i.description}`,
          `IPv4Address          : ${i.ip || 'Unassigned'}`,
          `IPv4SubnetMask       : ${i.ip ? cidrToMask(i.cidr ?? 24) : '—'}`,
          `IPv4DefaultGateway   : ${device.defaultGateway || '—'}`,
          `DNSServer            : ${device.dnsServer || '—'}`,
          '',
        ]),
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-dnsclientserveraddress') {
    return {
      lines: [
        'InterfaceAlias   AddressFamily   ServerAddresses',
        '--------------   -------------   ---------------',
        ...device.interfaces
          .filter((i) => i.type !== 'power')
          .map((i) => `${i.name.padEnd(17)}IPv4            {${device.dnsServer || ''}}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'clear-dnsclientcache') {
    return { lines: ['DNS client cache cleared.'], nextSession: session, mutations };
  }

  if (cmd === 'new-netipaddress') {
    const alias = getFlagVal(tokens, '-InterfaceAlias') || device.interfaces.find((i) => i.type !== 'power')?.name;
    const ip = getFlagVal(tokens, '-IPAddress');
    const prefix = Number(getFlagVal(tokens, '-PrefixLength') || 24);
    const gw = getFlagVal(tokens, '-DefaultGateway');
    if (!ip || !isValidIPv4(ip)) {
      return { isError: true, lines: ['New-NetIPAddress : Valid -IPAddress parameter is required.'], nextSession: session, mutations };
    }
    const nic = device.interfaces.find((i) => i.name.toLowerCase() === (alias || '').toLowerCase());
    if (!nic) {
      return { isError: true, lines: [`New-NetIPAddress : Interface '${alias}' not found.`], nextSession: session, mutations };
    }
    const cidr = Number.isFinite(prefix) && prefix >= 1 && prefix <= 32 ? prefix : maskToCidr('255.255.255.0');
    mutations.push({ kind: 'update_interface', interfaceId: nic.id, patch: { ip, cidr, dhcpMode: 'Static' } });
    if (gw && isValidIPv4(gw)) mutations.push({ kind: 'set_default_gateway', gateway: gw });
    mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: false } });
    return {
      lines: [
        `IPAddress      : ${ip}`,
        `InterfaceAlias : ${nic.name}`,
        `PrefixLength   : ${cidr}`,
        `DefaultGateway : ${gw || device.defaultGateway || '—'}`,
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'set-dnsclientserveraddress') {
    const dns = getFlagVal(tokens, '-ServerAddresses') || tokens[1];
    if (!dns || !isValidIPv4(dns)) {
      return { isError: true, lines: ['Set-DnsClientServerAddress : Provide a valid IPv4 address via -ServerAddresses.'], nextSession: session, mutations };
    }
    mutations.push({ kind: 'set_dns_server', dnsServer: dns });
    return { lines: [`DNS server set to ${dns}.`], nextSession: session, mutations };
  }

  if (cmd === 'set-netipinterface') {
    const dhcpVal = (getFlagVal(tokens, '-Dhcp') || '').toLowerCase();
    const alias = getFlagVal(tokens, '-InterfaceAlias') || getFlagVal(tokens, '-Name');
    if (dhcpVal === 'enabled' || dhcpVal === 'disabled') {
      const enabled = dhcpVal === 'enabled';
      const nic = alias
        ? device.interfaces.find((i) => i.name.toLowerCase() === alias.toLowerCase())
        : device.interfaces.find((i) => i.type !== 'power');
      if (alias && !nic) {
        return { isError: true, lines: [`Set-NetIPInterface : Interface '${alias}' not found.`], nextSession: session, mutations };
      }
      if (nic) {
        mutations.push({
          kind: 'update_interface',
          interfaceId: nic.id,
          patch: { dhcpMode: enabled ? 'DHCP' : 'Static' },
        });
      }
      mutations.push({ kind: 'patch_os_profile', patch: { dhcpEnabled: enabled } });
      return { lines: [`DHCP set to ${enabled ? 'Enabled' : 'Disabled'}${nic ? ` on ${nic.name}` : ''}.`], nextSession: session, mutations };
    }
    return { isError: true, lines: ['Set-NetIPInterface : Use -Dhcp Enabled|Disabled [-InterfaceAlias <if>].'], nextSession: session, mutations };
  }

  if (cmd === 'get-netroute') {
    const routes = getEffectiveRoutes(device);
    return {
      lines: [
        'DestinationPrefix   NextHop          InterfaceAlias   RouteMetric',
        '-----------------   -------          --------------   -----------',
        ...routes.map((r) => `${r.destination.padEnd(20)}${r.nextHop.padEnd(17)}${r.interfaceName.padEnd(17)}${r.administrativeDistance}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-netneighbor') {
    const arp = buildArpTable(device, devices, cables);
    return {
      lines: [
        'IPAddress         LinkLayerAddress    InterfaceAlias   State',
        '---------         ----------------    --------------   -----',
        ...arp.map((a) => `${a.ip.padEnd(18)}${a.mac.replace(/:/g, '-').padEnd(20)}${a.interfaceName.padEnd(17)}Reachable`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'test-connection') {
    const target = getFlagVal(tokens, '-ComputerName') || tokens[1];
    if (!target) return { isError: true, lines: ['Test-Connection : Missing target parameter.'], nextSession: session, mutations };
    const res = simulatePing(device, target, devices, cables);
    return {
      isError: !res.success,
      lines: [
        'Source        Destination     IPV4Address      Bytes    Time(ms)',
        '------        -----------     -----------      -----    --------',
        ...(res.success
          ? [1, 2, 3, 4].map(() => `${device.hostname.padEnd(14)}${target.padEnd(16)}${res.targetIp.padEnd(17)}32       ${Math.max(1, Math.round(res.latencyMs))}`)
          : [`Test-Connection : Testing connection to computer '${target}' failed: ${res.reason}`]),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'test-netconnection') {
    const target = getFlagVal(tokens, '-ComputerName') || tokens[1];
    const portStr = getFlagVal(tokens, '-Port');
    if (!target) return { isError: true, lines: ['Test-NetConnection : Missing target parameter.'], nextSession: session, mutations };
    const ping = simulatePing(device, target, devices, cables);
    let tcpLine = '';
    if (portStr) {
      const port = Number(portStr);
      const scan = simulatePortScan(device, target, devices, cables);
      const found = scan.openPorts.find((p) => p.port === port);
      tcpLine = `TcpTestSucceeded         : ${found?.state === 'open' ? 'True' : 'False'} (Port ${port})`;
    }
    return {
      isError: !ping.success,
      lines: [
        `ComputerName             : ${target}`,
        `RemoteAddress            : ${ping.targetIp || 'Unresolved'}`,
        `PingSucceeded            : ${ping.success ? 'True' : 'False'}`,
        `PingReplyDetails (RTT)   : ${ping.success ? `${Math.round(ping.latencyMs)} ms` : 'Timed out'}`,
        ...(tcpLine ? [tcpLine] : []),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'resolve-dnsname') {
    const name = getFlagVal(tokens, '-Name') || tokens[1];
    if (!name) return { isError: true, lines: ['Resolve-DnsName : Missing -Name parameter.'], nextSession: session, mutations };
    const res = simulateDnsLookup(device, name, devices, cables);
    if (!res.success) return { isError: true, lines: [`Resolve-DnsName : ${name} : ${res.reason}`], nextSession: session, mutations };
    return {
      lines: [
        'Name                   Type   TTL   IPAddress',
        '----                   ----   ---   ---------',
        ...res.records.map((r) => `${r.name.padEnd(23)}${r.type.padEnd(7)}${String(r.ttl).padEnd(6)}${r.value}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-service') {
    return {
      lines: [
        'Status   Name               DisplayName',
        '------   ----               -----------',
        ...device.services.map((s) => `${(s.enabled ? 'Running' : 'Stopped').padEnd(9)}${s.name.padEnd(19)}${s.description.slice(0, 40)}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'start-service' || cmd === 'stop-service' || cmd === 'restart-service') {
    const name = getFlagVal(tokens, '-Name') || tokens[1];
    const svc = device.services.find((s) => s.name.toLowerCase() === (name || '').toLowerCase());
    if (!svc) return { isError: true, lines: [`${tokens[0]} : Cannot find any service with service name '${name || ''}'.`], nextSession: session, mutations };
    const enabled = cmd !== 'stop-service';
    mutations.push({ kind: 'toggle_service', serviceName: svc.name, enabled });
    return { lines: [`${svc.name} is now ${enabled ? 'Running' : 'Stopped'}.`], nextSession: session, mutations };
  }

  if (cmd === 'get-process') {
    return {
      lines: [
        'Handles  NPM(K)   PM(K)   WS(K)     Id  ProcessName',
        '-------  ------   -----   -----     --  -----------',
        '    412      28   42120   64210   2140  explorer',
        '    288      19   18400   31240   3112  powershell',
        ...device.services.filter((s) => s.enabled).map((s, i) => `    195      14   12100   22400   ${4100 + i * 21}  ${s.name.toLowerCase()}svc`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-computerinfo') {
    return {
      lines: [
        `CsName                   : ${device.hostname}`,
        `OsName                   : Microsoft ${device.model}`,
        `OsVersion                : ${device.firmwareVersion}`,
        `CsDomain                 : ${device.osProfile?.domainJoined ? device.osProfile.domain : 'WORKGROUP'}`,
        `BiosSeralNumber          : ${device.serialNumber}`,
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-localuser') {
    const users = device.osProfile?.adUsers || [
      { username: 'Administrator', displayName: 'Built-in admin', ou: 'Local', groups: ['Administrators'], enabled: true },
      { username: 'Admin', displayName: 'Lab User', ou: 'Local', groups: ['Administrators'], enabled: true },
    ];
    return {
      lines: [
        'Name             Enabled   Description',
        '----             -------   -----------',
        ...users.map((u) => `${u.username.padEnd(17)}${String(u.enabled).padEnd(10)}${u.displayName}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-localgroup') {
    const groups = device.osProfile?.adGroups || [
      { name: 'Administrators', scope: 'Domain Local', members: ['Administrator', 'Admin'] },
      { name: 'Users', scope: 'Domain Local', members: ['Admin'] },
    ];
    return {
      lines: [
        'Name                Scope           Members',
        '----                -----           -------',
        ...groups.map((g) => `${g.name.padEnd(20)}${g.scope.padEnd(16)}${g.members.join(', ')}`),
      ],
      nextSession: session,
      mutations,
    };
  }

  if (cmd === 'get-eventlog' || cmd === 'get-winevent') {
    return {
      lines: [
        'TimeCreated              Level         Provider         Message',
        '-----------              -----         --------         -------',
        `${new Date().toLocaleTimeString().padEnd(25)}Information   NetAdapter       ${device.hostname} interface telemetry synchronized.`,
        `${new Date().toLocaleTimeString().padEnd(25)}Information   ServiceControl   ${device.services.filter((s) => s.enabled).length} services currently running.`,
      ],
      nextSession: session,
      mutations,
    };
  }

  return {
    isError: true,
    lines: [`${tokens[0]} : The term '${tokens[0]}' is not recognized as the name of a cmdlet, function, script file, or operable program.`],
    nextSession: session,
    mutations,
  };
}
