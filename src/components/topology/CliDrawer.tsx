import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Maximize2,
  Minimize2,
  Palette,
  Terminal,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  createInitialCliSession,
  executeCliCommand,
  getCliCompletions,
  getCliPrompt,
  getQuickCommands,
  getVendorModeLabel,
  type CliSessionState,
} from '../../engine/cliEngine';
import type { CliMutation } from '../../engine/cli/cliTypes';
import { simulatePing } from '../../engine/networkEngine';
import type { FirewallPolicy } from '../../types/network';

interface HistoryEntry {
  prompt: string;
  command: string;
  lines: string[];
  isError?: boolean;
}

type TerminalTheme = 'dark' | 'green' | 'amber' | 'slate';

const THEME_STYLES: Record<
  TerminalTheme,
  { label: string; bg: string; prompt: string; cmd: string; out: string; err: string; text: string }
> = {
  dark: {
    label: 'Dark',
    bg: '#070B14',
    prompt: '#22C55E',
    cmd: '#60A5FA',
    out: '#CBD5E1',
    err: '#F87171',
    text: '#E5E7EB',
  },
  green: {
    label: 'Matrix',
    bg: '#050D08',
    prompt: '#4ADE80',
    cmd: '#86EFAC',
    out: '#22C55E',
    err: '#FCA5A5',
    text: '#86EFAC',
  },
  amber: {
    label: 'Amber',
    bg: '#0F0B04',
    prompt: '#FBBF24',
    cmd: '#FDE68A',
    out: '#F59E0B',
    err: '#F87171',
    text: '#FDE68A',
  },
  slate: {
    label: 'Slate',
    bg: '#0F172A',
    prompt: '#38BDF8',
    cmd: '#F8FAFC',
    out: '#E2E8F0',
    err: '#FB7185',
    text: '#F8FAFC',
  },
};

export function CliDrawer() {
  const {
    project,
    cliDeviceId,
    openCli,
    updateDevice,
    updateInterface,
    addVirtualInterface,
    addVlan,
    addRoute,
    deleteRoute,
    toggleService,
    addFirewallPolicy,
    updateFirewallPolicy,
    setDevicePower,
    saveDeviceStartupConfig,
    rebootDeviceToStartup,
    upsertFirewallAddress,
    recordPacket,
    incrementPolicyHit,
    logEvent,
    pushToast,
    patchDeviceOsProfile,
    recordExecutedCommand,
  } = useNetworkStore();

  const device = project.devices.find((d) => d.id === cliDeviceId);

  const [cliSessions, setCliSessions] = useState<Record<string, CliSessionState>>({});
  const [entriesMap, setEntriesMap] = useState<Record<string, HistoryEntry[]>>({});
  const [cmdHistory, setCmdHistory] = useState<Record<string, string[]>>({});
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [input, setInput] = useState('');
  const [fontSize, setFontSize] = useState<number>(12);
  const [theme, setTheme] = useState<TerminalTheme>('dark');
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [streamingPing, setStreamingPing] = useState(false);
  const streamPingRef = useRef<{
    timer: ReturnType<typeof setInterval>;
    deviceId: string;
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
    return () => {
      if (streamPingRef.current) clearInterval(streamPingRef.current.timer);
    };
  }, []);

  const stopStreamPing = () => {
    const s = streamPingRef.current;
    if (!s) return;
    clearInterval(s.timer);
    streamPingRef.current = null;
    setStreamingPing(false);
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
    setEntriesMap((prev) => ({
      ...prev,
      [s.deviceId]: (prev[s.deviceId] || []).map((item, idx) =>
        idx === s.entryIndex ? { ...item, lines: [...item.lines, ...statsLines] } : item
      ),
    }));
  };

  useEffect(() => {
    if (device) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [device?.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entriesMap, cliDeviceId]);

  const activeSession = useMemo<CliSessionState | null>(() => {
    if (!device) return null;
    return cliSessions[device.id] || createInitialCliSession(device);
  }, [device, cliSessions]);

  const completions = useMemo(() => {
    if (!device || !activeSession || !input.trim()) return [];
    return getCliCompletions(input, device, activeSession, project.vlans).candidates.slice(0, 8);
  }, [input, device, activeSession, project.vlans]);

  if (!device || !activeSession) return null;

  const prompt = getCliPrompt(device, activeSession);
  const entries = entriesMap[device.id] || [];
  const quickCmds = getQuickCommands(device, activeSession);
  const themeCfg = THEME_STYLES[theme];

  const applyMutation = (m: CliMutation) => {
    switch (m.kind) {
      case 'set_hostname':
        updateDevice(device.id, { hostname: m.hostname });
        logEvent({
          protocol: 'SYSTEM',
          category: 'Device',
          sourceDeviceId: device.id,
          summary: `Hostname changed via CLI to "${m.hostname}".`,
          severity: 'info',
        });
        break;
      case 'update_interface':
        updateInterface(device.id, m.interfaceId, m.patch);
        break;
      case 'add_virtual_interface':
        addVirtualInterface(device.id, m.iface);
        break;
      case 'upsert_vlan':
        addVlan(m.vlan);
        break;
      case 'add_route':
        addRoute(device.id, m.route);
        break;
      case 'delete_route': {
        const match = device.routes.find((r) => r.destination === m.destination);
        if (match) deleteRoute(device.id, match.id);
        break;
      }
      case 'set_default_gateway':
        updateDevice(device.id, { defaultGateway: m.gateway });
        break;
      case 'set_dns_server':
        updateDevice(device.id, { dnsServer: m.dnsServer });
        break;
      case 'toggle_service':
        toggleService(device.id, m.serviceName, m.enabled);
        break;
      case 'upsert_firewall_policy': {
        const pol = m.policy as FirewallPolicy;
        const exists = device.firewallPolicies.some((p) => p.id === pol.id || p.policyId === pol.policyId);
        if (exists) {
          const target = device.firewallPolicies.find((p) => p.id === pol.id || p.policyId === pol.policyId)!;
          updateFirewallPolicy(device.id, target.id, pol);
        } else {
          const { id: _ignore, ...rest } = pol;
          void _ignore;
          addFirewallPolicy(device.id, rest);
        }
        break;
      }
      case 'upsert_firewall_address':
        upsertFirewallAddress(device.id, m.name, m.value, m.addrType);
        break;
      case 'upsert_dhcp_scope': {
        const fresh = useNetworkStore.getState().project.devices.find((d) => d.id === device.id);
        const existing = fresh?.dhcpScopes || [];
        const nextScopes = [
          ...existing.filter((sc) => sc.id !== m.scope.id),
          m.scope,
        ].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
        updateDevice(device.id, { dhcpScopes: nextScopes });
        break;
      }
      case 'delete_dhcp_scope': {
        const fresh = useNetworkStore.getState().project.devices.find((d) => d.id === device.id);
        const nextScopes = (fresh?.dhcpScopes || []).filter((sc) => sc.id !== m.scopeId);
        updateDevice(device.id, { dhcpScopes: nextScopes });
        break;
      }
      case 'save_startup_config':
        saveDeviceStartupConfig(device.id, m.configText);
        break;
      case 'reboot_to_startup':
        rebootDeviceToStartup(device.id);
        break;
      case 'set_device_power':
        setDevicePower(device.id, m.powerState);
        break;
      case 'emit_packet':
        recordPacket(m.packet);
        break;
      case 'increment_policy_hit':
        incrementPolicyHit(m.firewallId, m.policyId);
        break;
      case 'patch_os_profile':
        patchDeviceOsProfile(device.id, m.patch);
        break;
      case 'log_event':
        logEvent({
          protocol: m.protocol,
          category: m.category,
          sourceDeviceId: device.id,
          summary: m.summary,
          severity: m.severity,
        });
        break;
    }
  };

  const runCommand = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setEntriesMap((s) => ({
        ...s,
        [device.id]: [...(s[device.id] || []), { prompt, command: '', lines: [] }],
      }));
      return;
    }

    const res = executeCliCommand(
      trimmed,
      device,
      project.devices,
      project.cables,
      project.vlans,
      activeSession
    );

    if (res.mutations) {
      for (const mut of res.mutations) {
        applyMutation(mut as unknown as CliMutation);
      }
    }

    if (res.mutation) {
      if (res.mutation.kind === 'toggle_interface' && res.mutation.interfaceId) {
        updateInterface(device.id, res.mutation.interfaceId, {
          enabled: Boolean(res.mutation.enabled),
        });
      } else if (res.mutation.kind === 'toggle_service' && res.mutation.serviceName) {
        toggleService(device.id, res.mutation.serviceName, Boolean(res.mutation.enabled));
      }
    }

    if (res.nextSession) {
      setCliSessions((prev) => ({
        ...prev,
        [device.id]: res.nextSession as unknown as CliSessionState,
      }));
    }

    if (res.clear) {
      setEntriesMap((s) => ({ ...s, [device.id]: [] }));
    } else if (res.exit) {
      openCli(null);
    } else if (res.streamPing) {
      if (streamPingRef.current) stopStreamPing();
      const sp = res.streamPing;
      const curList = entriesMap[device.id] || [];
      const targetIndex = curList.length;
      setEntriesMap((s) => ({
        ...s,
        [device.id]: [
          ...(s[device.id] || []),
          { prompt, command: trimmed, lines: res.lines, isError: false },
        ],
      }));
      setStreamingPing(true);
      const emitTick = () => {
        const st = useNetworkStore.getState();
        const curDev = st.project.devices.find((d) => d.id === device.id) || device;
        const pRes = simulatePing(curDev, sp.target, st.project.devices, st.project.cables);
        const oversized = sp.bytes > 1500;
        const rtt = Math.max(1, Math.round(pRes.latencyMs + sp.bytes / 1500));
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
        if (streamPingRef.current) {
          streamPingRef.current.sent += 1;
          if (ok) {
            streamPingRef.current.received += 1;
            streamPingRef.current.rtts.push(rtt);
          }
          streamPingRef.current.targetIp = addr;
          const idx = streamPingRef.current.entryIndex;
          const devId = streamPingRef.current.deviceId;
          setEntriesMap((prev) => ({
            ...prev,
            [devId]: (prev[devId] || []).map((item, i) =>
              i === idx ? { ...item, lines: [...item.lines, line] } : item
            ),
          }));
        }
      };
      const timer = setInterval(emitTick, 900);
      streamPingRef.current = {
        timer,
        deviceId: device.id,
        target: sp.target,
        targetIp: sp.targetIp || sp.target,
        sent: 0,
        received: 0,
        rtts: [],
        entryIndex: targetIndex,
      };
      setTimeout(emitTick, 60);
    } else {
      setEntriesMap((s) => ({
        ...s,
        [device.id]: [
          ...(s[device.id] || []),
          { prompt, command: trimmed, lines: res.lines, isError: res.isError },
        ],
      }));
    }

    recordExecutedCommand(device.id, trimmed, !res.isError);

    setCmdHistory((h) => ({
      ...h,
      [device.id]: [trimmed, ...(h[device.id] || []).filter((c) => c !== trimmed)].slice(0, 50),
    }));
    setHistoryIndex(-1);
    setInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hist = cmdHistory[device.id] || [];

    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (streamPingRef.current) {
        stopStreamPing();
        return;
      }
      setEntriesMap((s) => ({
        ...s,
        [device.id]: [...(s[device.id] || []), { prompt, command: `${input}^C`, lines: [] }],
      }));
      setInput('');
      setHistoryIndex(-1);
      return;
    }

    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setEntriesMap((s) => ({ ...s, [device.id]: [] }));
      return;
    }

    if (e.ctrlKey && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      setInput('');
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const comp = getCliCompletions(input, device, activeSession, project.vlans);
      if (comp.candidates.length === 1) {
        setInput(comp.completedInput);
      } else if (comp.candidates.length > 1) {
        setEntriesMap((s) => ({
          ...s,
          [device.id]: [
            ...(s[device.id] || []),
            { prompt, command: input, lines: [comp.candidates.join('   ')] },
          ],
        }));
      }
      return;
    }

    if (e.key === 'Enter') {
      runCommand(input);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (hist.length === 0) return;
      const nextIdx = Math.min(hist.length - 1, historyIndex + 1);
      setHistoryIndex(nextIdx);
      setInput(hist[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setInput(hist[nextIdx]);
      }
    }
  };

  const handleCopyOutput = async () => {
    const text = entries
      .map((e) => `${e.prompt}${e.command}${e.lines.length ? `\n${e.lines.join('\n')}` : ''}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text || `Connected to ${device.hostname}`);
      setCopied(true);
      pushToast('CLI output copied', 'success');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      pushToast('Clipboard unavailable', 'warning');
    }
  };

  const cycleTheme = () => {
    const order: TerminalTheme[] = ['dark', 'green', 'amber', 'slate'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next);
  };

  const cycleFont = () => {
    setFontSize((f) => (f >= 14 ? 11 : f + 1));
  };

  return (
    <div
      className={`${
        expanded ? 'h-[470px]' : 'h-[310px]'
      } border-t border-[#29374A] flex flex-col shrink-0 z-30 shadow-[0_-10px_30px_rgba(0,0,0,0.5)] transition-[height] duration-150`}
      style={{ backgroundColor: themeCfg.bg }}
    >
      {/* Header */}
      <div className="h-9 bg-[#111827] border-b border-[#29374A] px-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
          <span className="text-[12px] font-semibold text-[#E5E7EB] truncate">
            {device.hostname}
          </span>
          <span className="text-[10.5px] font-mono text-[#60A5FA] bg-[#2585F5]/10 px-1.5 py-0.5 rounded border border-[#2585F5]/30 shrink-0">
            {getVendorModeLabel(activeSession.vendorMode)}
          </span>
          {(activeSession.vendorMode === 'windows_cmd' || activeSession.vendorMode === 'windows_ps') && (
            <div className="flex items-center bg-[#0B1120] border border-[#29374A] rounded overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() =>
                  setCliSessions((prev) => ({
                    ...prev,
                    [device.id]: { ...activeSession, vendorMode: 'windows_cmd' },
                  }))
                }
                className={`px-2 py-0.5 text-[10px] font-mono cursor-pointer ${
                  activeSession.vendorMode === 'windows_cmd'
                    ? 'bg-[#2585F5] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                CMD
              </button>
              <button
                type="button"
                onClick={() =>
                  setCliSessions((prev) => ({
                    ...prev,
                    [device.id]: { ...activeSession, vendorMode: 'windows_ps' },
                  }))
                }
                className={`px-2 py-0.5 text-[10px] font-mono cursor-pointer ${
                  activeSession.vendorMode === 'windows_ps'
                    ? 'bg-[#012456] text-[#93C5FD]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                PowerShell
              </button>
            </div>
          )}
          <span className="text-[11px] text-[#94A3B8] truncate hidden md:inline">
            {device.vendor} {device.model} · {device.firmwareVersion}
          </span>
          {device.startupConfigSavedAt && (
            <span className="text-[10.5px] text-[#22C55E] hidden lg:inline">
              · startup-config saved {new Date(device.startupConfigSavedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={cycleFont}
            title="Cycle font size"
            className="h-6 px-2 rounded text-[11px] text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] flex items-center gap-1 cursor-pointer tabular-nums"
          >
            <Type className="w-3 h-3" />
            {fontSize}px
          </button>
          <button
            type="button"
            onClick={cycleTheme}
            title="Switch terminal theme"
            className="h-6 px-2 rounded text-[11px] text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] flex items-center gap-1 cursor-pointer"
          >
            <Palette className="w-3 h-3" />
            {themeCfg.label}
          </button>
          <button
            type="button"
            onClick={() => void handleCopyOutput()}
            title="Copy terminal output"
            className="h-6 px-2 rounded text-[11px] text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] flex items-center gap-1 cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-[#22C55E]" /> : <Copy className="w-3 h-3" />}
            Copy
          </button>
          <button
            type="button"
            onClick={() => setEntriesMap((s) => ({ ...s, [device.id]: [] }))}
            title="Clear console (Ctrl+L)"
            className="h-6 px-2 rounded text-[11px] text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Restore height' : 'Expand terminal'}
            className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => openCli(null)}
            aria-label="Close CLI terminal"
            className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Mode-aware quick command chips */}
      <div className="px-3 py-1.5 bg-[#0B1120] border-b border-[#29374A]/70 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        {quickCmds.map((cmd) => (
          <button
            key={cmd}
            type="button"
            onClick={() => runCommand(cmd)}
            className="px-2 py-0.5 rounded bg-[#1B2638] hover:bg-[#2585F5]/20 border border-[#29374A] hover:border-[#2585F5]/50 text-[10.5px] font-mono text-[#CBD5E1] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {cmd}
          </button>
        ))}
        <span className="ml-auto pl-2 text-[10px] text-[#64748B] whitespace-nowrap hidden sm:inline">
          Tab: autocomplete · ?: help · ↑↓: history · Ctrl+C / Ctrl+L / Ctrl+U
        </span>
      </div>

      {/* Output area */}
      <div
        onClick={() => inputRef.current?.focus()}
        className="flex-1 overflow-y-auto px-3 py-2 font-mono leading-relaxed cursor-text"
        style={{ fontSize: `${fontSize}px`, color: themeCfg.text }}
      >
        <div className="text-[#64748B] mb-2">
          Simulated {getVendorModeLabel(activeSession.vendorMode)} session connected to {device.hostname} ({device.vendor} {device.model}). Type <span className="text-[#94A3B8]">?</span> for contextual help.
        </div>

        {entries.map((entry, idx) => (
          <div key={idx} className="mb-2">
            <div style={{ color: themeCfg.cmd }}>
              <span style={{ color: themeCfg.prompt }}>{entry.prompt}</span>
              {entry.command}
            </div>
            {entry.lines.length > 0 && (
              <pre
                className="whitespace-pre-wrap mt-0.5"
                style={{ color: entry.isError ? themeCfg.err : themeCfg.out }}
              >
                {entry.lines.join('\n')}
              </pre>
            )}
          </div>
        ))}

        {/* Active prompt line */}
        <div className="flex items-center">
          <span className="whitespace-pre shrink-0" style={{ color: themeCfg.prompt }}>
            {prompt}
          </span>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
            placeholder={streamingPing ? 'Pinging... press Ctrl+C to stop' : 'Type command, abbreviation, or ? ...'}
            className="flex-1 bg-transparent border-none outline-none font-mono placeholder-[#475569]"
            style={{ fontSize: `${fontSize}px`, color: themeCfg.text }}
          />
        </div>
        <div ref={endRef} />
      </div>

      {/* Inline context-sensitive autocomplete suggestions */}
      {completions.length > 0 && (
        <div className="px-3 py-1 bg-[#111827] border-t border-[#29374A] flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
          <span className="text-[10px] uppercase tracking-wider text-[#64748B] shrink-0">
            Tab:
          </span>
          {completions.map((cand) => (
            <button
              key={cand}
              type="button"
              onClick={() => {
                const comp = getCliCompletions(input, device, activeSession, project.vlans);
                if (comp.candidates.length === 1) {
                  setInput(comp.completedInput);
                } else {
                  const hasTrailing = /\s$/.test(input);
                  const parts = input.trim().split(/\s+/).filter(Boolean);
                  const prefix = hasTrailing ? input : input.slice(0, input.length - (parts[parts.length - 1]?.length || 0));
                  setInput(`${prefix}${cand} `);
                }
                inputRef.current?.focus();
              }}
              className="text-[11px] font-mono text-[#93C5FD] hover:text-white hover:bg-[#2585F5]/25 px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap"
            >
              {cand}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
