import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Folder,
  Globe,
  HardDrive,
  ListChecks,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  Network,
  Pencil,
  Power,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  Terminal,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { Device, DhcpServerConfig, DnsZone, DnsZoneRecord } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { cidrToMask, isValidIPv4, maskToCidr } from '../../engine/ipUtils';
import { evaluateCableStatus, getCableForInterface } from '../../engine/topologyEngine';
import { createInitialCliSession, type CliMutation, type CliSessionState } from '../../engine/cli/cliTypes';
import { getCliCompletions } from '../../engine/cliEngine';
import { executeWindowsCmd } from '../../engine/cli/windowsCmdParser';
import { executePowerShell } from '../../engine/cli/powershellParser';
import { simulateDnsLookup, simulatePing } from '../../engine/networkEngine';

type WinAppId =
  | 'cmd'
  | 'ps'
  | 'terminal'
  | 'settings'
  | 'control_panel'
  | 'explorer'
  | 'taskmgr'
  | 'devmgmt'
  | 'services'
  | 'eventvwr'
  | 'browser'
  | 'recycle'
  | 'server_mgr';

interface WinWindow {
  id: WinAppId;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized: boolean;
  maximized: boolean;
  z: number;
}

interface TermLine {
  prompt: string;
  cmd: string;
  lines: string[];
  isError?: boolean;
}

const APP_META: Record<WinAppId, { title: string; defaultW: number; defaultH: number }> = {
  cmd: { title: 'Command Prompt', defaultW: 720, defaultH: 430 },
  ps: { title: 'Windows PowerShell', defaultW: 740, defaultH: 440 },
  terminal: { title: 'Windows Terminal', defaultW: 760, defaultH: 460 },
  settings: { title: 'Settings — Network & Internet', defaultW: 760, defaultH: 500 },
  control_panel: { title: 'Network and Sharing Center', defaultW: 720, defaultH: 460 },
  explorer: { title: 'File Explorer', defaultW: 720, defaultH: 450 },
  taskmgr: { title: 'Task Manager', defaultW: 660, defaultH: 420 },
  devmgmt: { title: 'Device Manager', defaultW: 620, defaultH: 430 },
  services: { title: 'Services', defaultW: 720, defaultH: 440 },
  eventvwr: { title: 'Event Viewer', defaultW: 740, defaultH: 440 },
  browser: { title: 'Edge Browser', defaultW: 760, defaultH: 470 },
  recycle: { title: 'Recycle Bin', defaultW: 520, defaultH: 340 },
  server_mgr: { title: 'Server Manager', defaultW: 860, defaultH: 540 },
};

function EmbeddedTerminal({
  device,
  mode,
}: {
  device: Device;
  mode: 'cmd' | 'ps';
}) {
  const {
    project,
    updateDevice,
    updateInterface,
    addRoute,
    deleteRoute,
    toggleService,
    setDevicePower,
    rebootDeviceToStartup,
    recordPacket,
    incrementPolicyHit,
    logEvent,
    patchDeviceOsProfile,
    recordExecutedCommand,
  } = useNetworkStore();

  const [session, setSession] = useState<CliSessionState>(() => ({
    ...createInitialCliSession(device),
    vendorMode: mode === 'ps' ? 'windows_ps' : 'windows_cmd',
    cwd: device.category === 'Server' ? 'C:\\Users\\Administrator' : 'C:\\Users\\Admin',
  }));
  const [history, setHistory] = useState<TermLine[]>([]);
  const [cmdHist, setCmdHist] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const streamRef = useRef<{
    timer: ReturnType<typeof setInterval>;
    target: string;
    targetIp: string;
    sent: number;
    received: number;
    rtts: number[];
    entryIndex: number;
  } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history]);

  useEffect(() => {
    return () => {
      if (streamRef.current) clearInterval(streamRef.current.timer);
    };
  }, []);

  const stopStreamPing = (emitStats = true) => {
    const s = streamRef.current;
    if (!s) return;
    clearInterval(s.timer);
    streamRef.current = null;
    setStreaming(false);
    if (emitStats) {
      const lost = s.sent - s.received;
      const pct = s.sent > 0 ? Math.round((lost / s.sent) * 100) : 0;
      const min = s.rtts.length ? Math.min(...s.rtts) : 0;
      const max = s.rtts.length ? Math.max(...s.rtts) : 0;
      const avg = s.rtts.length ? Math.round(s.rtts.reduce((a, b) => a + b, 0) / s.rtts.length) : 0;
      const statsLines = [
        '',
        `Ping statistics for ${s.targetIp || s.target}:`,
        `    Packets: Sent = ${s.sent}, Received = ${s.received}, Lost = ${lost} (${pct}% loss),`,
        ...(s.rtts.length
          ? [
              'Approximate round trip times in milli-seconds:',
              `    Minimum = ${min}ms, Maximum = ${max}ms, Average = ${avg}ms`,
            ]
          : []),
        'Control-C',
      ];
      setHistory((prev) =>
        prev.map((item, idx) => (idx === s.entryIndex ? { ...item, lines: [...item.lines, ...statsLines] } : item))
      );
    }
    setTimeout(() => inputRef.current?.focus(), 20);
  };

  const cwd = session.cwd || (device.category === 'Server' ? 'C:\\Users\\Administrator' : 'C:\\Users\\Admin');
  const prompt = mode === 'ps' ? `PS ${cwd}> ` : `${cwd}> `;

  const applyMutations = (muts: CliMutation[]) => {
    for (const m of muts) {
      if (m.kind === 'update_interface') updateInterface(device.id, m.interfaceId, m.patch);
      else if (m.kind === 'add_route') addRoute(device.id, m.route);
      else if (m.kind === 'delete_route') {
        const fresh = useNetworkStore.getState().project.devices.find((d) => d.id === device.id);
        const match = fresh?.routes.find((r) => r.destination === m.destination);
        if (match) deleteRoute(device.id, match.id);
      } else if (m.kind === 'set_default_gateway') updateDevice(device.id, { defaultGateway: m.gateway });
      else if (m.kind === 'set_dns_server') updateDevice(device.id, { dnsServer: m.dnsServer });
      else if (m.kind === 'toggle_service') toggleService(device.id, m.serviceName, m.enabled);
      else if (m.kind === 'patch_os_profile') patchDeviceOsProfile(device.id, m.patch);
      else if (m.kind === 'set_device_power') setDevicePower(device.id, m.powerState);
      else if (m.kind === 'reboot_to_startup') rebootDeviceToStartup(device.id);
      else if (m.kind === 'emit_packet') recordPacket(m.packet);
      else if (m.kind === 'increment_policy_hit') incrementPolicyHit(m.firewallId, m.policyId);
      else if (m.kind === 'log_event') {
        logEvent({
          protocol: m.protocol,
          category: m.category,
          sourceDeviceId: device.id,
          summary: m.summary,
          severity: m.severity,
        });
      }
    }
  };

  const run = (raw: string) => {
    if (streamRef.current) stopStreamPing(true);
    const trimmed = raw.trim();
    if (!trimmed) {
      setHistory((h) => [...h, { prompt, cmd: '', lines: [] }]);
      return;
    }
    const freshDevice = useNetworkStore.getState().project.devices.find((d) => d.id === device.id) || device;
    const lowerCmd = trimmed.toLowerCase();
    const customOs = freshDevice.osProfile?.customOs;
    if (customOs && (lowerCmd === 'osinfo' || customOs.customCommands?.[lowerCmd])) {
      const lines =
        lowerCmd === 'osinfo'
          ? [
              `Mounted Custom OS: ${customOs.name} v${customOs.version}`,
              `Image File:        ${customOs.fileName} (${customOs.fileSize.toLocaleString()} bytes)`,
              `SHA-256${customOs.checksumPartial ? ' (partial)' : ''}: ${customOs.checksum}`,
              ...(customOs.customCommands && Object.keys(customOs.customCommands).length > 0
                ? [`Custom Commands:   ${Object.keys(customOs.customCommands).join(', ')}`]
                : []),
            ]
          : customOs.customCommands![lowerCmd];
      setHistory((h) => [...h, { prompt, cmd: trimmed, lines }]);
      recordExecutedCommand(device.id, trimmed, true);
      setCmdHist((h) => [trimmed, ...h.filter((x) => x !== trimmed)].slice(0, 50));
      setHistIdx(-1);
      setInput('');
      return;
    }
    const allDevices = useNetworkStore.getState().project.devices;
    const allCables = useNetworkStore.getState().project.cables;
    const res =
      mode === 'ps'
        ? executePowerShell(trimmed, freshDevice, allDevices, allCables, session)
        : executeWindowsCmd(trimmed, freshDevice, allDevices, allCables, session);
    if (res.mutations.length) applyMutations(res.mutations);
    setSession(res.nextSession);
    recordExecutedCommand(device.id, trimmed, !res.isError);
    if (res.clear) {
      setHistory([]);
    } else if (res.streamPing) {
      const sp = res.streamPing;
      const targetIndex = history.length;
      setHistory((h) => [...h, { prompt, cmd: trimmed, lines: res.lines, isError: false }]);
      setStreaming(true);

      const emitTick = () => {
        const st = useNetworkStore.getState();
        const curDev = st.project.devices.find((d) => d.id === device.id) || device;
        const pRes = simulatePing(curDev, sp.target, st.project.devices, st.project.cables);
        const oversized = sp.bytes > 1500;
        const rtt = Math.max(1, Math.round(pRes.latencyMs + sp.bytes / 1500 + (Math.random() * 2 - 1)));
        const ok = (sp.ipv6 ? Boolean(curDev.osProfile?.ipv6Enabled) : true) && pRes.success && !oversized && rtt <= sp.timeoutMs;
        const addr = sp.ipv6 ? (sp.targetIp || sp.target) : (pRes.targetIp || sp.targetIp || sp.target);
        const line = oversized
          ? 'Packet needs to be fragmented but DF set.'
          : ok
          ? sp.ipv6
            ? `Reply from ${addr}: time=${rtt}ms`
            : `Reply from ${addr}: bytes=${sp.bytes} time=${rtt}ms TTL=${pRes.ttl}`
          : pRes.statusText === 'Destination unreachable'
          ? `Reply from ${pRes.sourceIp}: Destination host unreachable.`
          : 'Request timed out.';
        if (streamRef.current) {
          streamRef.current.sent += 1;
          if (ok) {
            streamRef.current.received += 1;
            streamRef.current.rtts.push(rtt);
          }
          streamRef.current.targetIp = addr;
          const idx = streamRef.current.entryIndex;
          setHistory((prev) =>
            prev.map((item, i) => (i === idx ? { ...item, lines: [...item.lines, line] } : item))
          );
        }
      };

      const timer = setInterval(emitTick, 900);
      streamRef.current = {
        timer,
        target: sp.target,
        targetIp: sp.targetIp || sp.target,
        sent: 0,
        received: 0,
        rtts: [],
        entryIndex: targetIndex,
      };
      setTimeout(emitTick, 60);
    } else {
      setHistory((h) => [...h, { prompt, cmd: trimmed, lines: res.lines, isError: res.isError }]);
    }
    setCmdHist((ch) => [trimmed, ...ch.filter((c) => c !== trimmed)].slice(0, 40));
    setHistIdx(-1);
    setInput('');
  };

  const quickChips =
    mode === 'ps'
      ? ['Get-NetAdapter', 'Get-NetIPConfiguration', 'Get-NetRoute', 'Set-NetIPInterface -InterfaceAlias Ethernet0 -Dhcp Enabled', 'Test-Connection 192.168.10.1', 'Resolve-DnsName file.corp.local', 'Get-Service']
      : ['ipconfig /all', 'ipconfig /displaydns', 'ipconfig /renew', 'ping -t 192.168.10.1', 'ping -n 4 192.168.10.1', 'tracert -d 8.8.8.8', 'nslookup file.corp.local', 'arp -a', 'route print', 'netstat -ano', 'systeminfo'];

  return (
    <div
      className={`h-full flex flex-col font-mono text-[12px] ${
        mode === 'ps' ? 'bg-[#012456] text-[#EEEDF0]' : 'bg-[#0C0C0C] text-[#CCCCCC]'
      }`}
      onClick={() => inputRef.current?.focus()}
    >
      <div className="px-2 py-1.5 bg-black/30 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        {streaming && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stopStreamPing(true);
            }}
            className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-semibold whitespace-nowrap cursor-pointer shrink-0"
          >
            Ctrl+C Stop
          </button>
        )}
        {quickChips.map((c) => (
          <button
            key={c}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              run(c);
            }}
            className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10.5px] whitespace-nowrap cursor-pointer"
          >
            {c}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto p-3 leading-relaxed">
        <div className="text-white/60 mb-2">
          {mode === 'ps'
            ? `Windows PowerShell\nCopyright (C) Simulated Microsoft Corp. All rights reserved.\nHost: ${device.hostname}`
            : `Microsoft Windows [Version 10.0.19045.4529]\nSimulated Command Prompt — ${device.hostname} (Tab: autocomplete · Ctrl+C: stop ping)`}
        </div>
        {history.map((item, i) => (
          <div key={i} className="mb-1.5">
            <div>
              <span className={mode === 'ps' ? 'text-[#F9F1A5]' : 'text-[#CCCCCC]'}>{item.prompt}</span>
              <span className="text-white">{item.cmd}</span>
            </div>
            {item.lines.length > 0 && (
              <pre className={`whitespace-pre-wrap ${item.isError ? 'text-[#FF8A8A]' : 'text-white/90'}`}>
                {item.lines.join('\n')}
              </pre>
            )}
          </div>
        ))}
        <div className="flex items-center">
          <span className={`whitespace-pre shrink-0 ${mode === 'ps' ? 'text-[#F9F1A5]' : 'text-[#CCCCCC]'}`}>
            {streaming ? '' : prompt}
          </span>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                if (streamRef.current) {
                  stopStreamPing(true);
                } else {
                  setHistory((h) => [...h, { prompt, cmd: `${input}^C`, lines: [] }]);
                  setInput('');
                  setHistIdx(-1);
                }
                return;
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                const comp = getCliCompletions(input, device, session, project.vlans);
                if (comp.candidates.length === 1) {
                  setInput(comp.completedInput);
                } else if (comp.candidates.length > 1) {
                  setHistory((h) => [...h, { prompt, cmd: input, lines: [comp.candidates.join('   ')] }]);
                }
                return;
              }
              if (e.key === 'Enter') {
                if (streamRef.current) stopStreamPing(true);
                else run(input);
              } else if (e.key === 'ArrowUp' && cmdHist.length) {
                e.preventDefault();
                const ni = Math.min(cmdHist.length - 1, histIdx + 1);
                setHistIdx(ni);
                setInput(cmdHist[ni]);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (histIdx <= 0) {
                  setHistIdx(-1);
                  setInput('');
                } else {
                  const ni = histIdx - 1;
                  setHistIdx(ni);
                  setInput(cmdHist[ni]);
                }
              }
            }}
            placeholder={streaming ? 'Pinging... press Ctrl+C to stop' : ''}
            spellCheck={false}
            autoComplete="off"
            className="flex-1 bg-transparent border-none outline-none text-white placeholder-rose-300/70"
          />
        </div>
        <div ref={endRef} />
      </div>
    </div>
  );
}

function NetworkSettingsPane({ device }: { device: Device }) {
  const { project, updateDevice, updateInterface, patchDeviceOsProfile, pushToast } = useNetworkStore();
  const nics = device.interfaces.filter((i) => i.type !== 'power');
  const [selectedNicId, setSelectedNicId] = useState(nics[0]?.id || '');
  const nic = nics.find((i) => i.id === selectedNicId) || nics[0];
  const [ip, setIp] = useState(nic?.ip || '');
  const [mask, setMask] = useState(nic?.cidr ? cidrToMask(nic.cidr) : '255.255.255.0');
  const [gw, setGw] = useState(device.defaultGateway || '');
  const [dns, setDns] = useState(device.dnsServer || '');
  const [ipv6Addr, setIpv6Addr] = useState(device.osProfile?.ipv6Address || '');
  const [mode, setMode] = useState<'DHCP' | 'Static'>(
    nic?.dhcpMode === 'Static' || device.osProfile?.dhcpEnabled === false ? 'Static' : 'DHCP'
  );

  useEffect(() => {
    if (!nic) return;
    setIp(nic.ip || '');
    setMask(nic.cidr ? cidrToMask(nic.cidr) : '255.255.255.0');
    setMode(nic.dhcpMode === 'Static' || device.osProfile?.dhcpEnabled === false ? 'Static' : 'DHCP');
  }, [nic?.id, nic?.ip, nic?.cidr, nic?.dhcpMode, device.osProfile?.dhcpEnabled]);

  useEffect(() => {
    setGw(device.defaultGateway || '');
    setDns(device.dnsServer || '');
    setIpv6Addr(device.osProfile?.ipv6Address || '');
  }, [device.defaultGateway, device.dnsServer, device.osProfile?.ipv6Address]);

  if (!nic) return <div className="p-4 text-sm text-slate-600">No network adapters present.</div>;

  const cable = getCableForInterface(project.cables, device.id, nic.id);
  const link = cable ? evaluateCableStatus(cable, project.devices) : null;

  const handleSave = () => {
    if (mode === 'Static') {
      if (ip && !isValidIPv4(ip)) return pushToast('Invalid IPv4 address.', 'error');
      if (mask && !isValidIPv4(mask)) return pushToast('Invalid subnet mask.', 'error');
      if (gw && !isValidIPv4(gw)) return pushToast('Invalid default gateway.', 'error');
      if (dns && !isValidIPv4(dns)) return pushToast('Invalid DNS server.', 'error');
      updateInterface(device.id, nic.id, {
        ip: ip || undefined,
        cidr: ip ? maskToCidr(mask) : undefined,
        dhcpMode: 'Static',
      });
      updateDevice(device.id, { defaultGateway: gw, dnsServer: dns });
      patchDeviceOsProfile(device.id, { dhcpEnabled: false });
      pushToast(`Applied static IPv4 on ${nic.name}`, 'success');
    } else {
      updateInterface(device.id, nic.id, { dhcpMode: 'DHCP' });
      patchDeviceOsProfile(device.id, { dhcpEnabled: true });
      pushToast(`Switched ${nic.name} to DHCP — run "ipconfig /renew" to request a lease`, 'info');
    }
  };

  return (
    <div className="h-full flex bg-[#F3F4F6] text-slate-900">
      <div className="w-48 bg-[#E5E7EB] border-r border-slate-300 p-2 space-y-1">
        <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 uppercase">Adapters</div>
        {nics.map((n) => (
          <button
            key={n.id}
            type="button"
            onClick={() => setSelectedNicId(n.id)}
            className={`w-full text-left px-2.5 py-2 rounded text-[12px] flex items-center gap-2 cursor-pointer ${
              n.id === nic.id ? 'bg-blue-600 text-white' : 'hover:bg-slate-300/70 text-slate-800'
            }`}
          >
            {n.type === 'wireless' ? <Wifi className="w-3.5 h-3.5" /> : <Network className="w-3.5 h-3.5" />}
            <span className="truncate">{n.name}</span>
          </button>
        ))}
        <div className="pt-3 px-2 border-t border-slate-300 mt-3 space-y-2 text-[11.5px]">
          <div className="font-semibold text-slate-600">Network Profile</div>
          <select
            value={device.osProfile?.networkProfile || 'Private'}
            onChange={(e) =>
              patchDeviceOsProfile(device.id, {
                networkProfile: e.target.value as 'Domain' | 'Private' | 'Public',
              })
            }
            className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11.5px]"
          >
            <option value="Domain">Domain Network</option>
            <option value="Private">Private Network</option>
            <option value="Public">Public Network</option>
          </select>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(device.osProfile?.ipv6Enabled)}
              onChange={(e) => patchDeviceOsProfile(device.id, { ipv6Enabled: e.target.checked })}
            />
            <span>Enable IPv6</span>
          </label>
        </div>
      </div>

      <div className="flex-1 p-5 overflow-y-auto space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[16px] font-semibold">{nic.name} Properties</h3>
            <p className="text-[12px] text-slate-500">
              MAC: <span className="font-mono">{nic.mac}</span>
              {device.category !== 'Laptop' && device.category !== 'PC' ? ` · VLAN ${nic.vlanId}` : ''} ·{' '}
              <span className={nic.enabled && link?.up ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                {!nic.enabled ? 'Disabled' : link?.up ? 'Connected' : 'Media Disconnected'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => updateInterface(device.id, nic.id, { enabled: !nic.enabled })}
            className={`px-3 py-1.5 rounded text-[12px] font-medium cursor-pointer ${
              nic.enabled
                ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
            }`}
          >
            {nic.enabled ? 'Disable Adapter' : 'Enable Adapter'}
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
          <div className="flex items-center gap-4 text-[12.5px]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={mode === 'DHCP'} onChange={() => setMode('DHCP')} />
              Obtain IP address automatically (DHCP)
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={mode === 'Static'} onChange={() => setMode('Static')} />
              Use the following IP address (Static)
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 text-[12px]">
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">IPv4 Address</span>
              <input
                value={ip}
                disabled={mode === 'DHCP'}
                onChange={(e) => setIp(e.target.value)}
                placeholder="192.168.20.15"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono disabled:bg-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">Subnet Mask</span>
              <input
                value={mask}
                disabled={mode === 'DHCP'}
                onChange={(e) => setMask(e.target.value)}
                placeholder="255.255.255.0"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono disabled:bg-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">Default Gateway</span>
              <input
                value={gw}
                disabled={mode === 'DHCP'}
                onChange={(e) => setGw(e.target.value)}
                placeholder="192.168.20.1"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono disabled:bg-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">Preferred DNS Server</span>
              <input
                value={dns}
                disabled={mode === 'DHCP'}
                onChange={(e) => setDns(e.target.value)}
                placeholder="192.168.40.11"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono disabled:bg-slate-100"
              />
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[12px] font-medium cursor-pointer"
            >
              Save IPv4 Settings
            </button>
          </div>
        </div>

        {/* IPv6 Configuration */}
        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[13px] font-semibold">Internet Protocol Version 6 (TCP/IPv6)</div>
            <label className="flex items-center gap-1.5 text-[12px] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(device.osProfile?.ipv6Enabled)}
                onChange={(e) => patchDeviceOsProfile(device.id, { ipv6Enabled: e.target.checked })}
              />
              Enabled
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[12px]">
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">Link-Local IPv6 (Auto)</span>
              <input
                disabled
                value={`fe80::${nic.mac.slice(-5).replace(/:/g, '').toLowerCase()}%${nic.vlanId}`}
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono bg-slate-100 text-slate-600"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">Global / Static IPv6 Address</span>
              <input
                value={ipv6Addr}
                disabled={!device.osProfile?.ipv6Enabled}
                onChange={(e) => setIpv6Addr(e.target.value)}
                placeholder="fd00:10::25/64"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono disabled:bg-slate-100"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                patchDeviceOsProfile(device.id, { ipv6Address: ipv6Addr.trim() || undefined });
                pushToast('Saved IPv6 configuration', 'success');
              }}
              className="px-3.5 py-1.5 rounded bg-slate-800 hover:bg-slate-900 text-white text-[12px] font-medium cursor-pointer"
            >
              Save IPv6 Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ServerManagerPane({ device }: { device: Device }) {
  const { updateDevice, toggleService, patchDeviceOsProfile, pushToast } = useNetworkStore();
  const [tab, setTab] = useState<'roles' | 'ad' | 'dns' | 'dhcp' | 'iis' | 'shares' | 'fw'>('roles');
  const os = device.osProfile || {};

  // AD forms
  const [newUser, setNewUser] = useState('');
  const [newUserOu, setNewUserOu] = useState('OU=Users,DC=corp,DC=local');
  const [newGroup, setNewGroup] = useState('');
  // DNS forms
  const [recName, setRecName] = useState('');
  const [recType, setRecType] = useState<DnsZoneRecord['type']>('A');
  const [recValue, setRecValue] = useState('');
  // DHCP forms
  const [scopeName, setScopeName] = useState('');
  const [scopeStart, setScopeStart] = useState('192.168.50.10');
  const [scopeEnd, setScopeEnd] = useState('192.168.50.200');
  const [scopeGw, setScopeGw] = useState('192.168.50.1');
  const [scopeVlan, setScopeVlan] = useState('50');
  // Share forms
  const [shareName, setShareName] = useState('');
  const [sharePath, setSharePath] = useState('C:\\Shares\\');
  const [sharePerm, setSharePerm] = useState<'Read' | 'Write' | 'Deny'>('Read');
  // IIS forms
  const [siteName, setSiteName] = useState('');
  const [sitePort, setSitePort] = useState('8080');

  // Inline edit states for all Server Manager entities
  const [editingUser, setEditingUser] = useState<string | null>(null);
  const [euDisplay, setEuDisplay] = useState('');
  const [euOu, setEuOu] = useState('');
  const [euGroups, setEuGroups] = useState('');

  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [egScope, setEgScope] = useState<'Global' | 'Domain Local' | 'Universal'>('Global');
  const [egMembers, setEgMembers] = useState('');

  const [editingGpo, setEditingGpo] = useState<string | null>(null);
  const [egpoScope, setEgpoScope] = useState('');
  const [egpoSummary, setEgpoSummary] = useState('');

  const [editingDnsIdx, setEditingDnsIdx] = useState<number | null>(null);
  const [edHost, setEdHost] = useState('');
  const [edType, setEdType] = useState<DnsZoneRecord['type']>('A');
  const [edVal, setEdVal] = useState('');
  const [edTtl, setEdTtl] = useState('3600');

  const [editingScopeId, setEditingScopeId] = useState<string | null>(null);
  const [esName, setEsName] = useState('');
  const [esVlan, setEsVlan] = useState('10');
  const [esStart, setEsStart] = useState('');
  const [esEnd, setEsEnd] = useState('');
  const [esMask, setEsMask] = useState('255.255.255.0');
  const [esGw, setEsGw] = useState('');
  const [esDns, setEsDns] = useState('');
  const [esLease, setEsLease] = useState('24');

  const [editingSite, setEditingSite] = useState<string | null>(null);
  const [eiPort, setEiPort] = useState('80');
  const [eiPath, setEiPath] = useState('');

  const [editingShare, setEditingShare] = useState<string | null>(null);
  const [eshPath, setEshPath] = useState('');
  const [eshPrincipal, setEshPrincipal] = useState('Everyone');
  const [eshAccess, setEshAccess] = useState<'Read' | 'Write' | 'Deny'>('Read');

  const zones: DnsZone[] = os.dnsZones && os.dnsZones.length > 0
    ? os.dnsZones
    : [{ name: 'corp.local', type: 'Forward', records: [] }];
  const activeZone = zones[0];

  return (
    <div className="h-full flex bg-[#F8FAFC] text-slate-900">
      <div className="w-48 bg-[#1E3A5F] text-white p-2 space-y-1 text-[12px] shrink-0">
        <div className="px-2 py-2 font-semibold text-[13px] border-b border-white/15 mb-1 flex items-center gap-2">
          <Server className="w-4 h-4 text-sky-300" /> Server Manager
        </div>
        {(
          [
            ['roles', 'Dashboard & Roles'],
            ['ad', 'Active Directory (AD DS)'],
            ['dns', 'DNS Manager'],
            ['dhcp', 'DHCP Manager'],
            ['iis', 'IIS Manager'],
            ['shares', 'File & Storage'],
            ['fw', 'Windows Firewall'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`w-full text-left px-2.5 py-2 rounded cursor-pointer ${
              tab === id ? 'bg-sky-500 text-white font-medium' : 'hover:bg-white/10 text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 p-4 overflow-y-auto text-[12px] space-y-4">
        {tab === 'roles' && (
          <>
            <div>
              <h3 className="text-[16px] font-semibold">{device.hostname} — {device.model}</h3>
              <p className="text-slate-500">Domain: <span className="font-mono">{os.domain || 'corp.local'}</span> · Roles active: {device.services.filter((s) => s.enabled).length}</p>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
              {device.services.map((svc) => (
                <div key={svc.name} className="bg-white border border-slate-200 rounded p-3 flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{svc.name}</div>
                    <div className="text-[11px] text-slate-500">{svc.protocol}/{svc.port}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleService(device.id, svc.name, !svc.enabled)}
                    className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      svc.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {svc.enabled ? 'Running' : 'Stopped'}
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'ad' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold">Active Directory Users and Computers ({os.domain || 'corp.local'})</h3>
              <button
                type="button"
                onClick={() => {
                  patchDeviceOsProfile(device.id, { domainJoined: true, domain: os.domain || 'corp.local' });
                  pushToast(`Promoted/verified Domain Controller for ${os.domain || 'corp.local'}`, 'success');
                }}
                className="px-2.5 py-1 rounded bg-blue-600 text-white text-[11px] cursor-pointer"
              >
                Verify DC Role
              </button>
            </div>
            <div className="bg-white border border-slate-200 rounded p-3 space-y-2">
              <div className="font-semibold">Create AD User</div>
              <div className="flex gap-2">
                <input value={newUser} onChange={(e) => setNewUser(e.target.value)} placeholder="username (e.g. jsmith)" className="px-2 py-1 border border-slate-300 rounded flex-1" />
                <select value={newUserOu} onChange={(e) => setNewUserOu(e.target.value)} className="px-2 py-1 border border-slate-300 rounded">
                  {(os.adOUs || ['OU=Users,DC=corp,DC=local', 'OU=IT,DC=corp,DC=local', 'OU=Finance,DC=corp,DC=local']).map((ou) => (
                    <option key={ou} value={ou}>{ou}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!newUser.trim()) return;
                    const users = os.adUsers || [];
                    patchDeviceOsProfile(device.id, {
                      adUsers: [...users, { username: newUser.trim(), displayName: newUser.trim(), ou: newUserOu, enabled: true, groups: ['Domain Users'] }],
                    });
                    setNewUser('');
                    pushToast(`Created AD user ${newUser.trim()}`, 'success');
                  }}
                  className="px-3 py-1 rounded bg-emerald-600 text-white cursor-pointer"
                >
                  Add User
                </button>
              </div>
              <table className="w-full text-left border-collapse mt-2">
                <thead>
                  <tr className="border-b text-slate-500"><th className="py-1">User</th><th>Display / Groups</th><th>OU</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {(os.adUsers || []).map((u) => {
                    const isEd = editingUser === u.username;
                    return (
                      <tr key={u.username} className="border-b border-slate-100">
                        <td className="py-1.5 font-mono">{u.username}</td>
                        <td className="py-1 pr-2">
                          {isEd ? (
                            <div className="flex flex-col gap-1">
                              <input value={euDisplay} onChange={(e) => setEuDisplay(e.target.value)} placeholder="Display Name" className="px-1.5 py-0.5 border border-blue-400 rounded text-[11px]" />
                              <input value={euGroups} onChange={(e) => setEuGroups(e.target.value)} placeholder="Groups CSV" className="px-1.5 py-0.5 border border-blue-400 rounded text-[11px]" />
                            </div>
                          ) : (
                            <span className="text-slate-600">{u.displayName} <span className="text-slate-400 text-[10.5px]">({u.groups.join(', ')})</span></span>
                          )}
                        </td>
                        <td className="py-1 pr-2 text-slate-600">
                          {isEd ? (
                            <input value={euOu} onChange={(e) => setEuOu(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded text-[11px] w-44" />
                          ) : (
                            u.ou
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            onClick={() =>
                              patchDeviceOsProfile(device.id, {
                                adUsers: (os.adUsers || []).map((x) => (x.username === u.username ? { ...x, enabled: !x.enabled } : x)),
                              })
                            }
                            className={`px-1.5 py-0.5 rounded text-[10.5px] cursor-pointer ${u.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}
                          >
                            {u.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </td>
                        <td className="text-right whitespace-nowrap space-x-2">
                          {isEd ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  patchDeviceOsProfile(device.id, {
                                    adUsers: (os.adUsers || []).map((x) =>
                                      x.username === u.username
                                        ? {
                                            ...x,
                                            displayName: euDisplay.trim() || x.displayName,
                                            ou: euOu.trim() || x.ou,
                                            groups: euGroups.split(',').map((s) => s.trim()).filter(Boolean),
                                          }
                                        : x
                                    ),
                                  });
                                  setEditingUser(null);
                                  pushToast(`Updated AD user ${u.username}`, 'success');
                                }}
                                className="text-blue-600 font-medium hover:underline cursor-pointer"
                              >
                                Save
                              </button>
                              <button type="button" onClick={() => setEditingUser(null)} className="text-slate-500 hover:underline cursor-pointer">
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUser(u.username);
                                  setEuDisplay(u.displayName);
                                  setEuOu(u.ou);
                                  setEuGroups(u.groups.join(', '));
                                }}
                                className="text-blue-600 hover:underline cursor-pointer inline-flex items-center gap-0.5"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchDeviceOsProfile(device.id, { adUsers: (os.adUsers || []).filter((x) => x.username !== u.username) })
                                }
                                className="text-rose-600 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="bg-white border border-slate-200 rounded p-3 space-y-2">
              <div className="font-semibold">Security Groups & Group Policy (GPO)</div>
              <div className="flex gap-2">
                <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="New group name" className="px-2 py-1 border border-slate-300 rounded flex-1" />
                <button
                  type="button"
                  onClick={() => {
                    if (!newGroup.trim()) return;
                    patchDeviceOsProfile(device.id, {
                      adGroups: [...(os.adGroups || []), { name: newGroup.trim(), scope: 'Global', members: [] }],
                    });
                    setNewGroup('');
                  }}
                  className="px-3 py-1 rounded bg-blue-600 text-white cursor-pointer"
                >
                  Add Group
                </button>
              </div>
              <div className="space-y-1 pt-1">
                {(os.adGroups || []).map((g) => {
                  const isEd = editingGroup === g.name;
                  return (
                    <div key={g.name} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 bg-slate-50 border rounded text-[11px]">
                      {isEd ? (
                        <div className="flex flex-1 flex-wrap items-center gap-1.5">
                          <span className="font-semibold">{g.name}</span>
                          <select value={egScope} onChange={(e) => setEgScope(e.target.value as 'Global' | 'Domain Local' | 'Universal')} className="border border-blue-400 rounded px-1 py-0.5 bg-white">
                            <option value="Global">Global</option>
                            <option value="Domain Local">Domain Local</option>
                            <option value="Universal">Universal</option>
                          </select>
                          <input value={egMembers} onChange={(e) => setEgMembers(e.target.value)} placeholder="Members CSV" className="border border-blue-400 rounded px-1.5 py-0.5 flex-1 min-w-[120px] bg-white" />
                          <button
                            type="button"
                            onClick={() => {
                              patchDeviceOsProfile(device.id, {
                                adGroups: (os.adGroups || []).map((x) =>
                                  x.name === g.name
                                    ? { ...x, scope: egScope, members: egMembers.split(',').map((s) => s.trim()).filter(Boolean) }
                                    : x
                                ),
                              });
                              setEditingGroup(null);
                            }}
                            className="px-2 py-0.5 bg-blue-600 text-white rounded cursor-pointer"
                          >
                            Save
                          </button>
                          <button type="button" onClick={() => setEditingGroup(null)} className="px-2 py-0.5 border rounded cursor-pointer">Cancel</button>
                        </div>
                      ) : (
                        <>
                          <span><strong>{g.name}</strong> <span className="text-slate-500">({g.scope}) · Members: {g.members.join(', ') || 'None'}</span></span>
                          <span className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingGroup(g.name);
                                setEgScope(g.scope);
                                setEgMembers(g.members.join(', '));
                              }}
                              className="text-blue-600 hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => patchDeviceOsProfile(device.id, { adGroups: (os.adGroups || []).filter((x) => x.name !== g.name) })}
                              className="text-rose-600 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="pt-2 border-t space-y-1">
                {(os.gpoList || []).map((gpo) => {
                  const isEd = editingGpo === gpo.name;
                  return (
                    <div key={gpo.name} className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-b-0">
                      {isEd ? (
                        <div className="flex flex-1 flex-wrap items-center gap-1.5">
                          <span className="font-medium">{gpo.name}</span>
                          <input value={egpoScope} onChange={(e) => setEgpoScope(e.target.value)} placeholder="Scope" className="border border-blue-400 rounded px-1.5 py-0.5 w-36 text-[11px]" />
                          <input value={egpoSummary} onChange={(e) => setEgpoSummary(e.target.value)} placeholder="Summary" className="border border-blue-400 rounded px-1.5 py-0.5 flex-1 min-w-[140px] text-[11px]" />
                          <button
                            type="button"
                            onClick={() => {
                              patchDeviceOsProfile(device.id, {
                                gpoList: (os.gpoList || []).map((x) =>
                                  x.name === gpo.name ? { ...x, scope: egpoScope.trim() || x.scope, summary: egpoSummary.trim() || x.summary } : x
                                ),
                              });
                              setEditingGpo(null);
                            }}
                            className="px-2 py-0.5 bg-blue-600 text-white rounded text-[11px] cursor-pointer"
                          >
                            Save
                          </button>
                          <button type="button" onClick={() => setEditingGpo(null)} className="px-2 py-0.5 border rounded text-[11px] cursor-pointer">Cancel</button>
                        </div>
                      ) : (
                        <>
                          <label className="flex items-center gap-2 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={gpo.enabled}
                              onChange={(e) =>
                                patchDeviceOsProfile(device.id, {
                                  gpoList: (os.gpoList || []).map((x) => (x.name === gpo.name ? { ...x, enabled: e.target.checked } : x)),
                                })
                              }
                            />
                            <span><span className="font-medium">{gpo.name}</span> <span className="text-slate-400">({gpo.scope})</span> — <span className="text-slate-500 text-[11px]">{gpo.summary}</span></span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGpo(gpo.name);
                              setEgpoScope(gpo.scope);
                              setEgpoSummary(gpo.summary);
                            }}
                            className="text-blue-600 hover:underline text-[11px] cursor-pointer"
                          >
                            Edit
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {tab === 'dns' && (
          <div className="space-y-3">
            <h3 className="text-[15px] font-semibold">DNS Manager — Zone: {activeZone.name}</h3>
            <div className="bg-white border border-slate-200 rounded p-3 flex gap-2 flex-wrap">
              <input value={recName} onChange={(e) => setRecName(e.target.value)} placeholder="Host (e.g. app)" className="px-2 py-1 border rounded w-32" />
              <select value={recType} onChange={(e) => setRecType(e.target.value as DnsZoneRecord['type'])} className="px-2 py-1 border rounded">
                <option value="A">A</option>
                <option value="AAAA">AAAA</option>
                <option value="CNAME">CNAME</option>
                <option value="MX">MX</option>
                <option value="PTR">PTR</option>
              </select>
              <input value={recValue} onChange={(e) => setRecValue(e.target.value)} placeholder="Value (e.g. 192.168.40.25)" className="px-2 py-1 border rounded flex-1 font-mono" />
              <button
                type="button"
                onClick={() => {
                  if (!recName.trim() || !recValue.trim()) return;
                  const newRec: DnsZoneRecord = { host: recName.trim(), type: recType, value: recValue.trim(), ttl: 3600 };
                  const nextZones: DnsZone[] = [{ ...activeZone, records: [...activeZone.records, newRec] }, ...zones.slice(1)];
                  patchDeviceOsProfile(device.id, { dnsZones: nextZones });
                  setRecName('');
                  setRecValue('');
                  pushToast(`Added DNS ${recType} record ${newRec.host}`, 'success');
                }}
                className="px-3 py-1 rounded bg-blue-600 text-white cursor-pointer"
              >
                Add Record
              </button>
            </div>
            <div className="bg-white border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-100 border-b"><tr><th className="p-2">Host</th><th>Type</th><th>Data</th><th>TTL</th><th></th></tr></thead>
                <tbody>
                  {activeZone.records.map((r, ri) => {
                    const isEd = editingDnsIdx === ri;
                    return (
                      <tr key={`${r.host}-${r.type}-${ri}`} className="border-b border-slate-100">
                        <td className="p-2 font-mono">
                          {isEd ? <input value={edHost} onChange={(e) => setEdHost(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded w-28 font-mono" /> : r.host}
                        </td>
                        <td>
                          {isEd ? (
                            <select value={edType} onChange={(e) => setEdType(e.target.value as DnsZoneRecord['type'])} className="px-1 py-0.5 border border-blue-400 rounded">
                              <option value="A">A</option>
                              <option value="AAAA">AAAA</option>
                              <option value="CNAME">CNAME</option>
                              <option value="MX">MX</option>
                              <option value="PTR">PTR</option>
                            </select>
                          ) : r.type}
                        </td>
                        <td className="font-mono">
                          {isEd ? <input value={edVal} onChange={(e) => setEdVal(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded w-36 font-mono" /> : r.value}
                        </td>
                        <td>
                          {isEd ? <input value={edTtl} onChange={(e) => setEdTtl(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded w-16 font-mono" /> : `${r.ttl}s`}
                        </td>
                        <td className="p-2 text-right whitespace-nowrap space-x-2">
                          {isEd ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  if (!edHost.trim() || !edVal.trim()) return;
                                  const nextRecords = activeZone.records.map((rec, idx) =>
                                    idx === ri ? { host: edHost.trim(), type: edType, value: edVal.trim(), ttl: Number(edTtl) || 3600 } : rec
                                  );
                                  patchDeviceOsProfile(device.id, { dnsZones: [{ ...activeZone, records: nextRecords }, ...zones.slice(1)] });
                                  setEditingDnsIdx(null);
                                  pushToast(`Updated DNS record ${edHost.trim()}`, 'success');
                                }}
                                className="text-blue-600 font-medium hover:underline cursor-pointer"
                              >
                                Save
                              </button>
                              <button type="button" onClick={() => setEditingDnsIdx(null)} className="text-slate-500 hover:underline cursor-pointer">
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDnsIdx(ri);
                                  setEdHost(r.host);
                                  setEdType(r.type);
                                  setEdVal(r.value);
                                  setEdTtl(String(r.ttl));
                                }}
                                className="text-blue-600 hover:underline cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchDeviceOsProfile(device.id, {
                                    dnsZones: [{ ...activeZone, records: activeZone.records.filter((_, idx) => idx !== ri) }, ...zones.slice(1)],
                                  })
                                }
                                className="text-rose-600 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </>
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

        {tab === 'dhcp' && (
          <div className="space-y-3">
            <h3 className="text-[15px] font-semibold">DHCP Manager — IPv4 Scopes</h3>
            <div className="bg-white border border-slate-200 rounded p-3 grid grid-cols-5 gap-2">
              <input value={scopeName} onChange={(e) => setScopeName(e.target.value)} placeholder="Scope Name" className="px-2 py-1 border rounded" />
              <input value={scopeStart} onChange={(e) => setScopeStart(e.target.value)} placeholder="Start IP" className="px-2 py-1 border rounded font-mono" />
              <input value={scopeEnd} onChange={(e) => setScopeEnd(e.target.value)} placeholder="End IP" className="px-2 py-1 border rounded font-mono" />
              <input value={scopeGw} onChange={(e) => setScopeGw(e.target.value)} placeholder="Gateway" className="px-2 py-1 border rounded font-mono" />
              <div className="flex gap-1">
                <input value={scopeVlan} onChange={(e) => setScopeVlan(e.target.value)} placeholder="VLAN" className="px-2 py-1 border rounded w-14 font-mono" />
                <button
                  type="button"
                  onClick={() => {
                    if (!isValidIPv4(scopeStart) || !isValidIPv4(scopeEnd) || !isValidIPv4(scopeGw)) {
                      return pushToast('Enter valid IPv4 addresses for scope.', 'error');
                    }
                    const sc: DhcpServerConfig = {
                      id: `sc-${Date.now()}`,
                      interfaceName: scopeName.trim() || `vlan${scopeVlan}`,
                      vlanId: Number(scopeVlan) || 10,
                      rangeStart: scopeStart,
                      rangeEnd: scopeEnd,
                      netmask: '255.255.255.0',
                      gateway: scopeGw,
                      dnsServer: device.interfaces.find((i) => i.ip)?.ip || '192.168.40.11',
                      leaseTimeHours: 24,
                      enabled: true,
                    };
                    updateDevice(device.id, { dhcpScopes: [...(device.dhcpScopes || []), sc] });
                    toggleService(device.id, 'DHCP', true);
                    setScopeName('');
                    pushToast(`Added DHCP scope "${sc.interfaceName}"`, 'success');
                  }}
                  className="px-2.5 py-1 bg-blue-600 text-white rounded flex-1 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-100 border-b"><tr><th className="p-2">Interface</th><th>VLAN</th><th>Range</th><th>Gateway</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {(device.dhcpScopes || []).map((sc) => {
                    const isEd = editingScopeId === sc.id;
                    return (
                      <tr key={sc.id} className="border-b border-slate-100">
                        <td className="p-2 font-medium font-mono">
                          {isEd ? <input value={esName} onChange={(e) => setEsName(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded w-24 font-mono" /> : sc.interfaceName}
                        </td>
                        <td>
                          {isEd ? <input value={esVlan} onChange={(e) => setEsVlan(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded w-12 font-mono" /> : sc.vlanId}
                        </td>
                        <td className="font-mono">
                          {isEd ? (
                            <div className="flex flex-col gap-1">
                              <div className="flex gap-1">
                                <input value={esStart} onChange={(e) => setEsStart(e.target.value)} placeholder="Start IP" className="px-1 py-0.5 border border-blue-400 rounded w-28 text-[11px]" />
                                <input value={esEnd} onChange={(e) => setEsEnd(e.target.value)} placeholder="End IP" className="px-1 py-0.5 border border-blue-400 rounded w-28 text-[11px]" />
                              </div>
                              <div className="flex gap-1">
                                <input value={esMask} onChange={(e) => setEsMask(e.target.value)} placeholder="Mask" className="px-1 py-0.5 border border-blue-400 rounded w-28 text-[11px]" />
                                <input value={esLease} onChange={(e) => setEsLease(e.target.value)} placeholder="Lease h" className="px-1 py-0.5 border border-blue-400 rounded w-16 text-[11px]" />
                              </div>
                            </div>
                          ) : (
                            `${sc.rangeStart} – ${sc.rangeEnd}`
                          )}
                        </td>
                        <td className="font-mono">
                          {isEd ? (
                            <div className="flex flex-col gap-1">
                              <input value={esGw} onChange={(e) => setEsGw(e.target.value)} placeholder="Gateway" className="px-1 py-0.5 border border-blue-400 rounded w-28 text-[11px]" />
                              <input value={esDns} onChange={(e) => setEsDns(e.target.value)} placeholder="DNS" className="px-1 py-0.5 border border-blue-400 rounded w-28 text-[11px]" />
                            </div>
                          ) : (
                            sc.gateway
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            onClick={() =>
                              updateDevice(device.id, {
                                dhcpScopes: (device.dhcpScopes || []).map((x) => (x.id === sc.id ? { ...x, enabled: !x.enabled } : x)),
                              })
                            }
                            className={`px-1.5 py-0.5 rounded text-[10.5px] cursor-pointer ${sc.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}
                          >
                            {sc.enabled ? 'Active' : 'Paused'}
                          </button>
                        </td>
                        <td className="p-2 text-right whitespace-nowrap space-x-2">
                          {isEd ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  if (!isValidIPv4(esStart) || !isValidIPv4(esEnd) || !isValidIPv4(esGw)) {
                                    return pushToast('Enter valid IPv4 addresses.', 'error');
                                  }
                                  updateDevice(device.id, {
                                    dhcpScopes: (device.dhcpScopes || []).map((x) =>
                                      x.id === sc.id
                                        ? {
                                            ...x,
                                            interfaceName: esName.trim() || x.interfaceName,
                                            vlanId: Number(esVlan) || x.vlanId,
                                            rangeStart: esStart.trim(),
                                            rangeEnd: esEnd.trim(),
                                            netmask: esMask.trim() || x.netmask,
                                            gateway: esGw.trim(),
                                            dnsServer: esDns.trim() || x.dnsServer,
                                            leaseTimeHours: Number(esLease) || x.leaseTimeHours,
                                          }
                                        : x
                                    ),
                                  });
                                  setEditingScopeId(null);
                                  pushToast(`Updated DHCP scope "${esName.trim() || sc.interfaceName}"`, 'success');
                                }}
                                className="text-blue-600 font-medium hover:underline cursor-pointer"
                              >
                                Save
                              </button>
                              <button type="button" onClick={() => setEditingScopeId(null)} className="text-slate-500 hover:underline cursor-pointer">
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingScopeId(sc.id);
                                  setEsName(sc.interfaceName);
                                  setEsVlan(String(sc.vlanId));
                                  setEsStart(sc.rangeStart);
                                  setEsEnd(sc.rangeEnd);
                                  setEsMask(sc.netmask);
                                  setEsGw(sc.gateway);
                                  setEsDns(sc.dnsServer);
                                  setEsLease(String(sc.leaseTimeHours));
                                }}
                                className="text-blue-600 hover:underline cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateDevice(device.id, {
                                    dhcpScopes: (device.dhcpScopes || []).filter((x) => x.id !== sc.id),
                                  })
                                }
                                className="text-rose-600 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {(!device.dhcpScopes || device.dhcpScopes.length === 0) && (
                    <tr><td colSpan={6} className="p-3 text-slate-400">No DHCP scopes configured.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'iis' && (
          <div className="space-y-3">
            <h3 className="text-[15px] font-semibold">IIS Manager — Websites</h3>
            <div className="bg-white border border-slate-200 rounded p-3 flex gap-2">
              <input value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="Site name (e.g. Intranet)" className="px-2 py-1 border rounded flex-1" />
              <input value={sitePort} onChange={(e) => setSitePort(e.target.value)} placeholder="Port" className="px-2 py-1 border rounded w-20 font-mono" />
              <button
                type="button"
                onClick={() => {
                  if (!siteName.trim()) return;
                  patchDeviceOsProfile(device.id, {
                    iisSites: [...(os.iisSites || []), { name: siteName.trim(), port: Number(sitePort) || 80, status: 'Started', path: `C:\\inetpub\\${siteName.trim()}` }],
                  });
                  setSiteName('');
                }}
                className="px-3 py-1 bg-blue-600 text-white rounded cursor-pointer"
              >
                Add Site
              </button>
            </div>
            <div className="space-y-2">
              {(os.iisSites || []).map((site) => {
                const isEd = editingSite === site.name;
                return (
                  <div key={site.name} className="bg-white border border-slate-200 rounded p-3 flex flex-wrap items-center justify-between gap-2">
                    {isEd ? (
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <span className="font-semibold">{site.name}</span>
                        <input value={eiPort} onChange={(e) => setEiPort(e.target.value)} placeholder="Port" className="px-2 py-0.5 border border-blue-400 rounded w-20 font-mono" />
                        <input value={eiPath} onChange={(e) => setEiPath(e.target.value)} placeholder="Physical Path" className="px-2 py-0.5 border border-blue-400 rounded flex-1 min-w-[160px] font-mono" />
                        <button
                          type="button"
                          onClick={() => {
                            patchDeviceOsProfile(device.id, {
                              iisSites: (os.iisSites || []).map((x) =>
                                x.name === site.name ? { ...x, port: Number(eiPort) || x.port, path: eiPath.trim() || x.path } : x
                              ),
                            });
                            setEditingSite(null);
                            pushToast(`Updated IIS site ${site.name}`, 'success');
                          }}
                          className="px-2.5 py-1 bg-blue-600 text-white rounded text-[11px] cursor-pointer"
                        >
                          Save
                        </button>
                        <button type="button" onClick={() => setEditingSite(null)} className="px-2.5 py-1 border rounded text-[11px] cursor-pointer">Cancel</button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <div className="font-semibold">{site.name}</div>
                          <div className="text-[11px] text-slate-500 font-mono">*:{site.port} · {site.path}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSite(site.name);
                              setEiPort(String(site.port));
                              setEiPath(site.path);
                            }}
                            className="text-blue-600 hover:underline text-[11px] cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              patchDeviceOsProfile(device.id, {
                                iisSites: (os.iisSites || []).map((x) => (x.name === site.name ? { ...x, status: x.status === 'Started' ? 'Stopped' : 'Started' } : x)),
                              })
                            }
                            className={`px-2.5 py-1 rounded text-[11px] cursor-pointer ${site.status === 'Started' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}
                          >
                            {site.status}
                          </button>
                          <button
                            type="button"
                            onClick={() => patchDeviceOsProfile(device.id, { iisSites: (os.iisSites || []).filter((x) => x.name !== site.name) })}
                            className="text-rose-600 hover:underline text-[11px] cursor-pointer"
                          >
                            Delete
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

        {tab === 'shares' && (
          <div className="space-y-3">
            <h3 className="text-[15px] font-semibold">File and Storage Services — Shares</h3>
            <div className="bg-white border border-slate-200 rounded p-3 flex gap-2">
              <input value={shareName} onChange={(e) => setShareName(e.target.value)} placeholder="Share name" className="px-2 py-1 border rounded w-36" />
              <input value={sharePath} onChange={(e) => setSharePath(e.target.value)} placeholder="Local path" className="px-2 py-1 border rounded flex-1 font-mono" />
              <select value={sharePerm} onChange={(e) => setSharePerm(e.target.value as 'Read' | 'Write' | 'Deny')} className="px-2 py-1 border rounded">
                <option value="Read">Read</option>
                <option value="Write">Write</option>
                <option value="Deny">Deny</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!shareName.trim()) return;
                  patchDeviceOsProfile(device.id, {
                    fileShares: [...(os.fileShares || []), { name: shareName.trim(), path: sharePath.trim(), permissions: [{ principal: 'Everyone', access: sharePerm }] }],
                  });
                  setShareName('');
                  pushToast(`Created SMB share \\\\${device.hostname}\\${shareName.trim()}`, 'success');
                }}
                className="px-3 py-1 bg-blue-600 text-white rounded cursor-pointer"
              >
                Create
              </button>
            </div>
            <div className="bg-white border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-100 border-b"><tr><th className="p-2">Share</th><th>Path</th><th>Principal / Permission</th><th></th></tr></thead>
                <tbody>
                  {(os.fileShares || []).map((sh) => {
                    const currentPrincipal = sh.permissions[0]?.principal || 'Everyone';
                    const currentAccess = sh.permissions[0]?.access || 'Read';
                    const isEd = editingShare === sh.name;
                    return (
                      <tr key={sh.name} className="border-b border-slate-100">
                        <td className="p-2 font-mono">\\{device.hostname}\{sh.name}</td>
                        <td className="font-mono">
                          {isEd ? (
                            <input value={eshPath} onChange={(e) => setEshPath(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded font-mono w-44" />
                          ) : (
                            sh.path
                          )}
                        </td>
                        <td>
                          {isEd ? (
                            <div className="flex gap-1">
                              <input value={eshPrincipal} onChange={(e) => setEshPrincipal(e.target.value)} className="px-1.5 py-0.5 border border-blue-400 rounded w-24 text-[11px]" />
                              <select
                                value={eshAccess}
                                onChange={(e) => setEshAccess(e.target.value as 'Read' | 'Write' | 'Deny')}
                                className="border border-blue-400 rounded px-1 py-0.5 text-[11px]"
                              >
                                <option value="Read">Read</option>
                                <option value="Write">Write</option>
                                <option value="Deny">Deny</option>
                              </select>
                            </div>
                          ) : (
                            <select
                              value={currentAccess}
                              onChange={(e) =>
                                patchDeviceOsProfile(device.id, {
                                  fileShares: (os.fileShares || []).map((x) =>
                                    x.name === sh.name ? { ...x, permissions: [{ principal: currentPrincipal, access: e.target.value as 'Read' | 'Write' | 'Deny' }] } : x
                                  ),
                                })
                              }
                              className="border rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="Read">Read ({currentPrincipal})</option>
                              <option value="Write">Write ({currentPrincipal})</option>
                              <option value="Deny">Deny ({currentPrincipal})</option>
                            </select>
                          )}
                        </td>
                        <td className="p-2 text-right whitespace-nowrap space-x-2">
                          {isEd ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  patchDeviceOsProfile(device.id, {
                                    fileShares: (os.fileShares || []).map((x) =>
                                      x.name === sh.name
                                        ? { ...x, path: eshPath.trim() || x.path, permissions: [{ principal: eshPrincipal.trim() || 'Everyone', access: eshAccess }] }
                                        : x
                                    ),
                                  });
                                  setEditingShare(null);
                                  pushToast(`Updated share ${sh.name}`, 'success');
                                }}
                                className="text-blue-600 font-medium hover:underline cursor-pointer"
                              >
                                Save
                              </button>
                              <button type="button" onClick={() => setEditingShare(null)} className="text-slate-500 hover:underline cursor-pointer">
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingShare(sh.name);
                                  setEshPath(sh.path);
                                  setEshPrincipal(currentPrincipal);
                                  setEshAccess(currentAccess);
                                }}
                                className="text-blue-600 hover:underline cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchDeviceOsProfile(device.id, { fileShares: (os.fileShares || []).filter((x) => x.name !== sh.name) })
                                }
                                className="text-rose-600 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </>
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

        {tab === 'fw' && (
          <div className="bg-white border border-slate-200 rounded p-4 space-y-3">
            <h3 className="text-[15px] font-semibold">Windows Defender Firewall</h3>
            <p className="text-slate-600">Status: <strong>{os.winFirewallEnabled !== false ? 'ON (Active)' : 'OFF (Disabled)'}</strong></p>
            <button
              type="button"
              onClick={() => {
                const next = os.winFirewallEnabled === false;
                patchDeviceOsProfile(device.id, { winFirewallEnabled: next });
                pushToast(`Windows Firewall ${next ? 'enabled' : 'disabled'}`, next ? 'success' : 'warning');
              }}
              className={`px-4 py-1.5 rounded text-white text-[12px] cursor-pointer ${
                os.winFirewallEnabled !== false ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {os.winFirewallEnabled !== false ? 'Turn Firewall Off' : 'Turn Firewall On'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function WindowsDesktopModal({ device, embedded }: { device: Device; embedded?: boolean }) {
  const { project, events, openOsDesktop, toggleService, setDevicePower, rebootDevice, patchDeviceOsProfile, updateInterface, pushToast } = useNetworkStore();
  const isServer = device.category === 'Server';

  const [startOpen, setStartOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [termTab, setTermTab] = useState<'cmd' | 'ps'>('cmd');
  const [browserUrl, setBrowserUrl] = useState('http://file.corp.local');
  const [browserOutput, setBrowserOutput] = useState<string>('');
  const [explorerSelected, setExplorerSelected] = useState<string>('');
  const [explorerDraftPath, setExplorerDraftPath] = useState<string>('');
  const [explorerDraftContent, setExplorerDraftContent] = useState<string>('');
  const [newFileName, setNewFileName] = useState('');
  const [zCounter, setZCounter] = useState(20);
  const [windows, setWindows] = useState<WinWindow[]>(() =>
    isServer
      ? [{ id: 'server_mgr', title: APP_META.server_mgr.title, x: 90, y: 24, w: 860, h: 520, minimized: false, maximized: false, z: 10 }]
      : [{ id: 'cmd', title: APP_META.cmd.title, x: 110, y: 40, w: 720, h: 430, minimized: false, maximized: false, z: 10 }]
  );

  const dragRef = useRef<{ id: WinAppId; offX: number; offY: number } | null>(null);

  const primaryNic = device.interfaces.find((i) => i.type !== 'power');
  const primaryCable = primaryNic ? getCableForInterface(project.cables, device.id, primaryNic.id) : null;
  const primaryUp = Boolean(primaryNic?.enabled && primaryCable && evaluateCableStatus(primaryCable, project.devices).up);

  const openApp = (id: WinAppId) => {
    setStartOpen(false);
    setZCounter((z) => z + 1);
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === id);
      if (existing) {
        return prev.map((w) => (w.id === id ? { ...w, minimized: false, z: zCounter + 1 } : w));
      }
      const meta = APP_META[id];
      const offset = (prev.length % 5) * 26;
      return [
        ...prev,
        { id, title: meta.title, x: 70 + offset, y: 28 + offset, w: meta.defaultW, h: meta.defaultH, minimized: false, maximized: false, z: zCounter + 1 },
      ];
    });
  };

  const focusWin = (id: WinAppId) => {
    setZCounter((z) => z + 1);
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, z: zCounter + 1, minimized: false } : w)));
  };

  const closeWin = (id: WinAppId) => setWindows((prev) => prev.filter((w) => w.id !== id));
  const toggleMin = (id: WinAppId) => setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, minimized: !w.minimized } : w)));
  const toggleMax = (id: WinAppId) => setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, maximized: !w.maximized } : w)));

  const winFiles = useMemo<Record<string, string>>(
    () => ({
      'C:\\Users\\Admin\\Desktop\\notes.txt': `Workstation: ${device.hostname}\nIP: ${primaryNic?.ip || 'DHCP / Unassigned'}\nGateway: ${device.defaultGateway || 'None'}`,
      'C:\\Users\\Admin\\Documents\\lab-checklist.txt': '1. ipconfig /all\n2. ping gateway\n3. nslookup file.corp.local',
      ...(device.osProfile?.winFiles || {}),
    }),
    [device.osProfile?.winFiles, device.hostname, device.defaultGateway, primaryNic?.ip]
  );

  const deviceEvents = useMemo(
    () => events.filter((e) => !e.sourceDeviceId || e.sourceDeviceId === device.id).slice(0, 30),
    [events, device.id]
  );

  const desktopIcons: Array<{ id: WinAppId; label: string; icon: typeof Monitor }> = [
    ...(isServer ? [{ id: 'server_mgr' as WinAppId, label: 'Server Manager', icon: Server }] : []),
    { id: 'cmd', label: 'Command Prompt', icon: Terminal },
    { id: 'ps', label: 'PowerShell', icon: Terminal },
    { id: 'terminal', label: 'Win Terminal', icon: Terminal },
    { id: 'settings', label: 'Network Settings', icon: Settings },
    { id: 'explorer', label: 'File Explorer', icon: Folder },
    { id: 'browser', label: 'Edge Browser', icon: Globe },
    { id: 'taskmgr', label: 'Task Manager', icon: Activity },
    { id: 'recycle', label: 'Recycle Bin', icon: Trash2 },
  ];

  const startItems: Array<{ id: WinAppId; label: string }> = [
    ...(isServer ? [{ id: 'server_mgr' as WinAppId, label: 'Server Manager' }] : []),
    { id: 'cmd', label: 'Command Prompt' },
    { id: 'ps', label: 'Windows PowerShell' },
    { id: 'terminal', label: 'Windows Terminal' },
    { id: 'settings', label: 'Settings (Network)' },
    { id: 'control_panel', label: 'Control Panel' },
    { id: 'explorer', label: 'File Explorer' },
    { id: 'devmgmt', label: 'Device Manager' },
    { id: 'taskmgr', label: 'Task Manager' },
    { id: 'services', label: 'Services' },
    { id: 'eventvwr', label: 'Event Viewer' },
    { id: 'browser', label: 'Browser' },
  ];

  const filteredStart = searchText.trim()
    ? startItems.filter((i) => i.label.toLowerCase().includes(searchText.toLowerCase()))
    : startItems;

  return (
    <div
      className={`${embedded ? 'h-full w-full relative' : 'fixed inset-0 z-50'} flex flex-col select-none bg-gradient-to-br from-[#0B2D5C] via-[#134E8C] to-[#081A36]`}
      onMouseMove={(e) => {
        if (!dragRef.current) return;
        const { id, offX, offY } = dragRef.current;
        setWindows((prev) =>
          prev.map((w) => (w.id === id ? { ...w, x: Math.max(0, e.clientX - offX), y: Math.max(0, e.clientY - offY) } : w))
        );
      }}
      onMouseUp={() => {
        dragRef.current = null;
      }}
    >
      {/* Top exit pill for easy return to Lab Topology */}
      <button
        type="button"
        onClick={() => openOsDesktop(null)}
        className="absolute top-3 right-3 z-[900] px-3 py-1.5 rounded bg-slate-950/75 hover:bg-slate-900 text-white text-[12px] border border-white/20 flex items-center gap-1.5 cursor-pointer backdrop-blur"
      >
        <X className="w-3.5 h-3.5" /> Return to Topology ({device.hostname})
      </button>

      {/* Desktop workspace */}
      <div className="flex-1 relative overflow-hidden" onClick={() => setStartOpen(false)}>
        {/* Desktop icons */}
        <div className="p-4 grid grid-cols-1 gap-2 w-28">
          {desktopIcons.map((ic) => {
            const Icon = ic.icon;
            return (
              <button
                key={ic.id}
                type="button"
                onDoubleClick={() => openApp(ic.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (e.detail >= 2) openApp(ic.id);
                }}
                className="flex flex-col items-center gap-1 p-2 rounded hover:bg-white/15 focus:bg-white/20 text-white text-[11px] cursor-pointer"
              >
                <Icon className="w-6 h-6 text-sky-200 drop-shadow" />
                <span className="text-center leading-tight drop-shadow">{ic.label}</span>
              </button>
            );
          })}
        </div>

        {/* Open Windows */}
        {windows
          .filter((w) => !w.minimized)
          .map((win) => (
            <div
              key={win.id}
              onMouseDown={() => focusWin(win.id)}
              style={{
                zIndex: win.z,
                left: win.maximized ? 0 : win.x,
                top: win.maximized ? 0 : win.y,
                width: win.maximized ? '100%' : win.w,
                height: win.maximized ? '100%' : win.h,
              }}
              className="absolute bg-white rounded-md shadow-2xl border border-slate-400/50 flex flex-col overflow-hidden"
            >
              {/* Titlebar */}
              <div
                onMouseDown={(e) => {
                  if (win.maximized) return;
                  dragRef.current = { id: win.id, offX: e.clientX - win.x, offY: e.clientY - win.y };
                  focusWin(win.id);
                }}
                className="h-8 bg-[#1E293B] text-white px-3 flex items-center justify-between text-[12px] shrink-0 cursor-move"
              >
                <span className="font-medium truncate">{win.title} — {device.hostname}</span>
                <div className="flex items-center gap-1 shrink-0" onMouseDown={(e) => e.stopPropagation()}>
                  <button type="button" onClick={() => toggleMin(win.id)} className="w-6 h-6 hover:bg-white/15 rounded flex items-center justify-center cursor-pointer"><Minus className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => toggleMax(win.id)} className="w-6 h-6 hover:bg-white/15 rounded flex items-center justify-center cursor-pointer">{win.maximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}</button>
                  <button type="button" onClick={() => closeWin(win.id)} className="w-6 h-6 hover:bg-rose-600 rounded flex items-center justify-center cursor-pointer"><X className="w-3.5 h-3.5" /></button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-hidden">
                {win.id === 'cmd' && <EmbeddedTerminal device={device} mode="cmd" />}
                {win.id === 'ps' && <EmbeddedTerminal device={device} mode="ps" />}
                {win.id === 'terminal' && (
                  <div className="h-full flex flex-col">
                    <div className="h-8 bg-[#0F172A] px-2 flex items-center gap-1 border-b border-white/10">
                      <button type="button" onClick={() => setTermTab('cmd')} className={`px-3 py-1 rounded-t text-[11px] cursor-pointer ${termTab === 'cmd' ? 'bg-[#0C0C0C] text-white' : 'text-slate-400 hover:text-white'}`}>Command Prompt</button>
                      <button type="button" onClick={() => setTermTab('ps')} className={`px-3 py-1 rounded-t text-[11px] cursor-pointer ${termTab === 'ps' ? 'bg-[#012456] text-white' : 'text-slate-400 hover:text-white'}`}>PowerShell</button>
                    </div>
                    <div className="flex-1 overflow-hidden">
                      <EmbeddedTerminal key={termTab} device={device} mode={termTab} />
                    </div>
                  </div>
                )}
                {win.id === 'settings' && <NetworkSettingsPane device={device} />}
                {win.id === 'server_mgr' && <ServerManagerPane device={device} />}
                {win.id === 'control_panel' && (
                  <div className="p-5 text-slate-900 space-y-4 overflow-y-auto h-full bg-[#F8FAFC] text-[12.5px]">
                    <h3 className="text-[16px] font-semibold">Network and Sharing Center</h3>
                    <div className="bg-white border rounded p-4 flex items-center justify-between">
                      <div>
                        <div className="font-semibold">{primaryUp ? (device.osProfile?.domainJoined ? device.osProfile.domain : 'Corporate LAN') : 'No Internet Access'}</div>
                        <div className="text-slate-500 text-[12px]">Access type: {primaryUp ? 'Simulated LAN' : 'Disconnected'} · Profile: {device.osProfile?.networkProfile || 'Private'}</div>
                      </div>
                      <button type="button" onClick={() => openApp('settings')} className="px-3 py-1.5 bg-blue-600 text-white rounded cursor-pointer text-[12px]">Change adapter settings</button>
                    </div>
                    <div className="bg-white border rounded p-4 space-y-1.5">
                      <div className="font-semibold">Windows Defender Firewall</div>
                      <div className="flex items-center justify-between">
                        <span>State: {device.osProfile?.winFirewallEnabled !== false ? 'On' : 'Off'}</span>
                        <button
                          type="button"
                          onClick={() => patchDeviceOsProfile(device.id, { winFirewallEnabled: device.osProfile?.winFirewallEnabled === false })}
                          className="px-2.5 py-1 border rounded hover:bg-slate-100 cursor-pointer text-[11.5px]"
                        >
                          Toggle Firewall
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {win.id === 'explorer' && (
                  <div className="h-full flex bg-white text-slate-900 text-[12px]">
                    <div className="w-44 bg-slate-100 border-r p-2 space-y-1">
                      <div className="font-semibold px-2 py-1 text-slate-500 text-[11px] uppercase">Quick Access</div>
                      <div className="px-2 py-1 text-slate-700 flex items-center gap-1.5"><HardDrive className="w-3.5 h-3.5" /> Local Disk (C:)</div>
                      <div className="font-semibold px-2 pt-3 text-slate-500 text-[11px] uppercase">New File</div>
                      <input value={newFileName} onChange={(e) => setNewFileName(e.target.value)} placeholder="test.txt" className="w-full px-2 py-1 border rounded bg-white" />
                      <button
                        type="button"
                        onClick={() => {
                          if (!newFileName.trim()) return;
                          const path = `C:\\Users\\Admin\\Documents\\${newFileName.trim()}`;
                          patchDeviceOsProfile(device.id, { winFiles: { ...winFiles, [path]: 'Created in File Explorer.' } });
                          setNewFileName('');
                          setExplorerSelected(path);
                        }}
                        className="w-full py-1 bg-blue-600 text-white rounded cursor-pointer"
                      >
                        Create File
                      </button>
                    </div>
                    <div className="flex-1 p-3 overflow-y-auto space-y-1">
                      {Object.keys(winFiles).sort().map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setExplorerSelected(p);
                            setExplorerDraftPath(p);
                            setExplorerDraftContent(winFiles[p]);
                          }}
                          className={`w-full text-left px-2 py-1.5 rounded font-mono text-[11.5px] flex items-center justify-between cursor-pointer ${explorerSelected === p ? 'bg-blue-100 text-blue-900' : 'hover:bg-slate-100'}`}
                        >
                          <span className="truncate">{p}</span>
                        </button>
                      ))}
                      {explorerSelected && winFiles[explorerSelected] !== undefined && (
                        <div className="mt-3 p-3 bg-slate-50 border rounded space-y-2">
                          <div className="flex items-center gap-2">
                            <input
                              value={explorerDraftPath}
                              onChange={(e) => setExplorerDraftPath(e.target.value)}
                              className="flex-1 px-2 py-1 bg-white border rounded font-mono text-[11px]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const nextPath = explorerDraftPath.trim() || explorerSelected;
                                const next = { ...winFiles };
                                if (nextPath !== explorerSelected) delete next[explorerSelected];
                                next[nextPath] = explorerDraftContent;
                                patchDeviceOsProfile(device.id, { winFiles: next });
                                setExplorerSelected(nextPath);
                                setExplorerDraftPath(nextPath);
                                pushToast(`Saved ${nextPath}`, 'success');
                              }}
                              className="px-2.5 py-1 bg-blue-600 text-white rounded text-[11px] cursor-pointer"
                            >
                              Save Changes
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const next = { ...winFiles };
                                delete next[explorerSelected];
                                patchDeviceOsProfile(device.id, { winFiles: next });
                                setExplorerSelected('');
                              }}
                              className="text-rose-600 text-[11px] cursor-pointer hover:underline"
                            >
                              Delete
                            </button>
                          </div>
                          <textarea
                            value={explorerDraftContent}
                            onChange={(e) => setExplorerDraftContent(e.target.value)}
                            rows={6}
                            className="w-full p-2 bg-white border rounded font-mono text-[11.5px] text-slate-800 outline-none resize-y"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {win.id === 'taskmgr' && (
                  <div className="p-4 h-full overflow-y-auto bg-white text-slate-900 text-[12px] space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="p-2.5 border rounded"><div className="text-slate-500 text-[11px]">CPU</div><div className="text-[18px] font-semibold">14%</div></div>
                      <div className="p-2.5 border rounded"><div className="text-slate-500 text-[11px]">Memory</div><div className="text-[18px] font-semibold">4.2 / 16 GB</div></div>
                      <div className="p-2.5 border rounded"><div className="text-slate-500 text-[11px]">Ethernet</div><div className="text-[18px] font-semibold">{primaryUp ? '1.0 Gbps' : '0 Kbps'}</div></div>
                    </div>
                    <table className="w-full text-left border-collapse">
                      <thead><tr className="border-b text-slate-500"><th className="py-1">Process</th><th>Port</th><th>State</th><th>Action</th></tr></thead>
                      <tbody>
                        {device.services.map((s) => (
                          <tr key={s.name} className="border-b border-slate-100">
                            <td className="py-1.5 font-mono">{s.name.toLowerCase()}svc.exe</td>
                            <td>{s.port}</td>
                            <td className={s.enabled ? 'text-emerald-600' : 'text-slate-400'}>{s.enabled ? 'Running' : 'Stopped'}</td>
                            <td>
                              <button type="button" onClick={() => toggleService(device.id, s.name, !s.enabled)} className="text-blue-600 hover:underline cursor-pointer">
                                {s.enabled ? 'End Task' : 'Start'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {win.id === 'devmgmt' && (
                  <div className="p-4 h-full overflow-y-auto bg-white text-slate-900 text-[12px] space-y-2">
                    <div className="font-semibold flex items-center gap-1.5"><Cpu className="w-4 h-4" /> {device.hostname}</div>
                    <div className="pl-4 space-y-1.5">
                      <div className="font-medium text-slate-600">Network adapters</div>
                      {device.interfaces.filter((i) => i.type !== 'power').map((nic) => (
                        <div key={nic.id} className="pl-4 flex items-center justify-between py-1 border-b border-slate-100">
                          <span>{nic.name} ({nic.description})</span>
                          <button type="button" onClick={() => updateInterface(device.id, nic.id, { enabled: !nic.enabled })} className="text-blue-600 hover:underline cursor-pointer">
                            {nic.enabled ? 'Disable' : 'Enable'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {win.id === 'services' && (
                  <div className="p-4 h-full overflow-y-auto bg-white text-slate-900 text-[12px]">
                    <table className="w-full text-left border-collapse">
                      <thead><tr className="border-b text-slate-500"><th className="py-1.5">Name</th><th>Description</th><th>Status</th><th>Action</th></tr></thead>
                      <tbody>
                        {device.services.map((s) => (
                          <tr key={s.name} className="border-b border-slate-100">
                            <td className="py-2 font-medium">{s.name}</td>
                            <td className="text-slate-600">{s.description}</td>
                            <td className={s.enabled ? 'text-emerald-600 font-medium' : 'text-slate-400'}>{s.enabled ? 'Running' : 'Stopped'}</td>
                            <td>
                              <button type="button" onClick={() => toggleService(device.id, s.name, !s.enabled)} className="px-2 py-0.5 rounded border hover:bg-slate-100 cursor-pointer">
                                {s.enabled ? 'Stop' : 'Start'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {win.id === 'eventvwr' && (
                  <div className="p-4 h-full overflow-y-auto bg-white text-slate-900 text-[11.5px]">
                    <table className="w-full text-left border-collapse">
                      <thead><tr className="border-b text-slate-500"><th className="py-1">Level</th><th>Category</th><th>Event</th><th>Time</th></tr></thead>
                      <tbody>
                        {deviceEvents.map((ev) => (
                          <tr key={ev.id} className="border-b border-slate-100">
                            <td className={`py-1.5 uppercase font-medium ${ev.severity === 'error' ? 'text-rose-600' : ev.severity === 'warning' ? 'text-amber-600' : 'text-slate-600'}`}>{ev.severity}</td>
                            <td>{ev.category}</td>
                            <td>{ev.summary}</td>
                            <td className="text-slate-400 font-mono">{new Date(ev.timestamp).toLocaleTimeString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {win.id === 'browser' && (
                  <div className="h-full flex flex-col bg-white text-slate-900">
                    <div className="p-2 bg-slate-100 border-b flex gap-2">
                      <input value={browserUrl} onChange={(e) => setBrowserUrl(e.target.value)} className="flex-1 px-3 py-1 rounded border bg-white text-[12px] font-mono" />
                      <button
                        type="button"
                        onClick={() => {
                          const host = browserUrl.replace(/^https?:\/\//i, '').split(/[/:]/)[0];
                          const dnsRes = simulateDnsLookup(device, host, project.devices, project.cables);
                          const targetIp = dnsRes.records[0]?.value || host;
                          const pingRes = simulatePing(device, targetIp, project.devices, project.cables);
                          setBrowserOutput(
                            pingRes.success
                              ? `HTTP 200 OK — Connected to ${host} (${targetIp}) in ${Math.round(pingRes.latencyMs)}ms.\n\nSimulated Corporate Web Portal: ${host}`
                              : `ERR_NAME_NOT_RESOLVED / TIMED_OUT\nHost: ${host}\nReason: ${dnsRes.success ? pingRes.reason : dnsRes.reason}`
                          );
                        }}
                        className="px-3 py-1 bg-blue-600 text-white rounded text-[12px] cursor-pointer"
                      >
                        Go
                      </button>
                      <button
                        type="button"
                        onClick={() => openApp('cmd')}
                        title="Open Command Prompt"
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-900 text-white rounded text-[11.5px] font-mono flex items-center gap-1 cursor-pointer"
                      >
                        <Terminal className="w-3 h-3" /> CMD
                      </button>
                    </div>
                    <pre className="p-5 text-[12.5px] font-mono whitespace-pre-wrap text-slate-700">
                      {browserOutput || 'Enter an internal hostname (e.g. file.corp.local) or IP address and click Go.'}
                    </pre>
                  </div>
                )}
                {win.id === 'recycle' && (
                  <div className="p-6 text-center text-slate-500 text-[13px]">
                    <Trash2 className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                    Recycle Bin is empty.
                  </div>
                )}
              </div>
            </div>
          ))}

        {/* Start Menu */}
        {startOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-2 left-2 z-[950] w-80 bg-[#182234]/95 backdrop-blur-md text-white rounded-md border border-white/15 shadow-2xl overflow-hidden"
          >
            <div className="p-2.5 border-b border-white/10">
              <div className="flex items-center gap-2 bg-white/10 rounded px-2.5 py-1.5">
                <Search className="w-3.5 h-3.5 text-slate-300" />
                <input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search apps..."
                  className="bg-transparent outline-none text-[12px] flex-1 text-white placeholder-slate-400"
                />
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
              {filteredStart.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openApp(item.id)}
                  className="w-full text-left px-3 py-2 rounded hover:bg-white/10 text-[12.5px] flex items-center gap-2 cursor-pointer"
                >
                  <ListChecks className="w-3.5 h-3.5 text-sky-300" />
                  {item.label}
                </button>
              ))}
            </div>
            <div className="p-2 border-t border-white/10 bg-black/25 flex items-center justify-between text-[11.5px]">
              <span className="text-slate-300 px-1 truncate">{isServer ? 'Administrator' : 'Admin'} · {device.hostname}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    rebootDevice(device.id);
                    pushToast(`Restarting ${device.hostname}...`, 'info');
                    setStartOpen(false);
                  }}
                  title="Restart"
                  className="p-1.5 rounded hover:bg-white/15 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDevicePower(device.id, 'off');
                    openOsDesktop(null);
                  }}
                  title="Shut down"
                  className="p-1.5 rounded hover:bg-rose-600 cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Taskbar */}
      <div className="h-10 bg-[#0F172A]/95 border-t border-white/10 px-2 flex items-center justify-between text-white shrink-0 z-[960]">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setStartOpen((v) => !v);
            }}
            className="h-8 px-3 rounded hover:bg-white/15 flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer"
          >
            <Monitor className="w-4 h-4 text-sky-400" />
            Start
          </button>
          <button type="button" onClick={() => openApp('cmd')} className="h-8 px-2 rounded hover:bg-white/15 text-[11px] font-mono cursor-pointer">CMD</button>
          <button type="button" onClick={() => openApp('ps')} className="h-8 px-2 rounded hover:bg-white/15 text-[11px] font-mono text-sky-300 cursor-pointer">PS</button>
          <div className="w-px h-5 bg-white/15 mx-1" />
          {windows.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => (w.minimized ? focusWin(w.id) : toggleMin(w.id))}
              className={`h-8 px-2.5 rounded text-[11.5px] max-w-[160px] truncate cursor-pointer border-b-2 ${
                !w.minimized ? 'bg-white/15 border-sky-400' : 'hover:bg-white/10 border-transparent text-slate-300'
              }`}
            >
              {w.title}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-300 pr-2 shrink-0">
          <button
            type="button"
            onClick={() => openApp('settings')}
            title={primaryUp ? `Connected (${primaryNic?.ip || 'DHCP'})` : 'Disconnected'}
            className="flex items-center gap-1 hover:text-white cursor-pointer"
          >
            {primaryUp ? <Wifi className="w-3.5 h-3.5 text-emerald-400" /> : <WifiOff className="w-3.5 h-3.5 text-rose-400" />}
          </button>
          <Shield className={`w-3.5 h-3.5 ${device.osProfile?.winFirewallEnabled !== false ? 'text-sky-400' : 'text-slate-500'}`} />
          <Users className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
          <span className="font-mono tabular-nums">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
      </div>
    </div>
  );
}
