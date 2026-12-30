import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  GraduationCap,
  HelpCircle,
  Play,
  Search,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import { LAB_SCENARIOS } from '../../data/labScenarios';
import {
  createInitialCliSession,
  detectVendorMode,
  getVendorModeLabel,
  type CliMutation,
  type CliSessionState,
  type CliVendorMode,
} from '../../engine/cli/cliTypes';
import { executeCliCommand } from '../../engine/cliEngine';
import { getLessonsForVendor } from '../../data/commandCatalog';
import { getDeviceOsLaunchMode } from '../../engine/osLaunch';
import type { FirewallPolicy, LearningMode } from '../../types/network';

const GUIDE_MODES: Array<{ mode: CliVendorMode; label: string }> = [
  { mode: 'windows_cmd', label: 'Win CMD' },
  { mode: 'windows_ps', label: 'PowerShell' },
  { mode: 'cisco_ios', label: 'Cisco IOS' },
  { mode: 'fortigate', label: 'FortiGate' },
  { mode: 'huawei', label: 'Huawei' },
  { mode: 'sophos', label: 'Sophos' },
  { mode: 'linux', label: 'Linux' },
];

const LEARNING_LEVELS: Array<{ id: LearningMode; label: string }> = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'expert', label: 'Expert' },
];

export function CommandInstructorPanel({ overrideDeviceId }: { overrideDeviceId?: string } = {}) {
  const {
    project,
    preferences,
    updatePreferences,
    selectedDeviceId,
    setSelectedDevice,
    openCli,
    openOsDesktop,
    revealLabHint,
    pushToast,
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
    patchDeviceOsProfile,
    recordExecutedCommand,
    evaluateActiveLab,
  } = useNetworkStore();

  const learningMode: LearningMode = preferences.learningMode || 'beginner';
  const activeLab = project.activeLab;
  const scenario = useMemo(
    () => (activeLab ? LAB_SCENARIOS.find((l) => l.id === activeLab.labId) : null),
    [activeLab]
  );

  const effectiveDeviceId = overrideDeviceId || selectedDeviceId;
  const device = useMemo(
    () => project.devices.find((d) => d.id === effectiveDeviceId) || project.devices[0],
    [project.devices, effectiveDeviceId]
  );

  const detectedMode: CliVendorMode = device ? detectVendorMode(device) : 'windows_cmd';

  // Default expanded when a guided lab is running; compact right rail in free-form build mode
  const [collapsed, setCollapsed] = useState<boolean>(() => !activeLab);
  const [modeOverride, setModeOverride] = useState<CliVendorMode | null>(null);
  const [search, setSearch] = useState('');
  const [stepIdx, setStepIdx] = useState(0);
  const [showExplain, setShowExplain] = useState<boolean>(() => learningMode === 'beginner');
  const [showExample, setShowExample] = useState(false);
  const [expertRevealed, setExpertRevealed] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Record<string, CliSessionState>>({});
  const [lastRun, setLastRun] = useState<{ cmd: string; lines: string[]; isError?: boolean; deviceName: string } | null>(null);

  useEffect(() => {
    if (activeLab) setCollapsed(false);
  }, [activeLab]);

  useEffect(() => {
    setShowExplain(learningMode === 'beginner');
    if (learningMode !== 'expert') setExpertRevealed(false);
  }, [learningMode]);

  // Reset manual override when user clicks/opens a different device so the guide follows their selection
  useEffect(() => {
    setModeOverride(null);
    setStepIdx(0);
    setLastRun(null);
  }, [effectiveDeviceId]);

  const activeMode: CliVendorMode = modeOverride || detectedMode;
  const allLessons = useMemo(() => getLessonsForVendor(activeMode), [activeMode]);
  const lessons = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allLessons;
    return allLessons.filter(
      (l) =>
        l.command.toLowerCase().includes(q) ||
        l.title.toLowerCase().includes(q) ||
        l.purpose.toLowerCase().includes(q)
    );
  }, [allLessons, search]);

  const currentLesson = lessons.length > 0 ? lessons[stepIdx % lessons.length] : null;
  const nextLesson = lessons.length > 1 ? lessons[(stepIdx + 1) % lessons.length] : null;
  const executed = activeLab?.executedCommands || [];
  const activeFaults = project.faults.filter((f) => !f.resolved);
  const primaryNic = device?.interfaces.find((i) => i.type !== 'power' && i.enabled) || device?.interfaces.find((i) => i.type !== 'power');

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        title="Open Lab Commands Guide"
        className="w-10 bg-[#111827] border-l border-[#29374A] flex flex-col items-center justify-center gap-2.5 text-[#60A5FA] hover:bg-[#1B2638] cursor-pointer shrink-0 py-3"
      >
        <ChevronLeft className="w-4 h-4 shrink-0" />
        <BookOpen className="w-4 h-4 shrink-0" />
        <span
          className="text-[10px] font-semibold uppercase tracking-widest text-[#93C5FD] select-none"
          style={{ writingMode: 'vertical-rl' }}
        >
          Commands Guide
        </span>
      </button>
    );
  }

  const getCommandExecStatus = (cmd: string): 'ok' | 'err' | 'none' => {
    const clean = cmd.trim().toLowerCase();
    const matches = executed.filter(
      (e) =>
        e.deviceId === device?.id &&
        (e.command.toLowerCase() === clean || e.command.toLowerCase().startsWith(clean))
    );
    if (matches.length === 0) return 'none';
    return matches.some((m) => m.ok) ? 'ok' : 'err';
  };
  const wasExecuted = (cmd: string) => getCommandExecStatus(cmd) === 'ok';

  const currentObj =
    scenario && activeLab
      ? scenario.objectives.find((o) => !activeLab.completedObjectiveIds.includes(o.id)) ||
        scenario.objectives[0]
      : null;

  const hintRevealed = currentObj && activeLab ? activeLab.revealedHints.includes(currentObj.id) : false;

  const handleCopy = (id: string, cmd: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedId(id);
    pushToast(`Copied: ${cmd}`, 'success');
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1400);
  };

  const applyMutation = (targetDeviceId: string, m: CliMutation) => {
    switch (m.kind) {
      case 'set_hostname':
        updateDevice(targetDeviceId, { hostname: m.hostname });
        break;
      case 'update_interface':
        updateInterface(targetDeviceId, m.interfaceId, m.patch);
        break;
      case 'add_virtual_interface':
        addVirtualInterface(targetDeviceId, m.iface);
        break;
      case 'upsert_vlan':
        addVlan(m.vlan);
        break;
      case 'add_route':
        addRoute(targetDeviceId, m.route);
        break;
      case 'delete_route': {
        const d = useNetworkStore.getState().project.devices.find((x) => x.id === targetDeviceId);
        const r = d?.routes.find((rt) => rt.destination === m.destination);
        if (r) deleteRoute(targetDeviceId, r.id);
        break;
      }
      case 'set_default_gateway':
        updateDevice(targetDeviceId, { defaultGateway: m.gateway });
        break;
      case 'set_dns_server':
        updateDevice(targetDeviceId, { dnsServer: m.dnsServer });
        break;
      case 'toggle_service':
        toggleService(targetDeviceId, m.serviceName, m.enabled);
        break;
      case 'upsert_firewall_policy': {
        const d = useNetworkStore.getState().project.devices.find((x) => x.id === targetDeviceId);
        const exists = d?.firewallPolicies.some((p) => p.id === m.policy.id);
        if (exists) updateFirewallPolicy(targetDeviceId, m.policy.id, m.policy);
        else {
          const { id: _ignore, ...rest } = m.policy;
          addFirewallPolicy(targetDeviceId, rest as Omit<FirewallPolicy, 'id'>);
        }
        break;
      }
      case 'upsert_firewall_address':
        upsertFirewallAddress(targetDeviceId, m.name, m.value, m.addrType);
        break;
      case 'upsert_dhcp_scope': {
        const d = useNetworkStore.getState().project.devices.find((x) => x.id === targetDeviceId);
        if (!d) break;
        const nextScopes = [...(d.dhcpScopes || []).filter((s) => s.id !== m.scope.id), m.scope];
        updateDevice(targetDeviceId, { dhcpScopes: nextScopes });
        break;
      }
      case 'delete_dhcp_scope': {
        const d = useNetworkStore.getState().project.devices.find((x) => x.id === targetDeviceId);
        if (!d) break;
        updateDevice(targetDeviceId, { dhcpScopes: (d.dhcpScopes || []).filter((s) => s.id !== m.scopeId) });
        break;
      }
      case 'patch_os_profile':
        patchDeviceOsProfile(targetDeviceId, m.patch);
        break;
      case 'save_startup_config':
        saveDeviceStartupConfig(targetDeviceId, m.configText);
        break;
      case 'reboot_to_startup':
        rebootDeviceToStartup(targetDeviceId);
        break;
      case 'set_device_power':
        setDevicePower(targetDeviceId, m.powerState);
        break;
      case 'emit_packet':
        recordPacket(m.packet);
        break;
      case 'increment_policy_hit':
        incrementPolicyHit(m.firewallId, m.policyId);
        break;
      case 'log_event':
        logEvent({
          protocol: m.protocol,
          category: m.category,
          sourceDeviceId: targetDeviceId,
          summary: m.summary,
          severity: m.severity,
        });
        break;
    }
  };

  const runLiveCommand = (cmd: string, forceMode?: CliVendorMode) => {
    const targetDev = device;
    if (!targetDev) return pushToast('Select a device on the canvas first.', 'warning');

    const freshState = useNetworkStore.getState();
    const freshDev = freshState.project.devices.find((d) => d.id === targetDev.id) || targetDev;
    const baseSession = sessions[freshDev.id] || createInitialCliSession(freshDev);
    const runSession: CliSessionState = forceMode
      ? { ...baseSession, vendorMode: forceMode }
      : modeOverride
      ? { ...baseSession, vendorMode: modeOverride }
      : baseSession;

    const result = executeCliCommand(
      cmd,
      freshDev,
      freshState.project.devices,
      freshState.project.cables,
      freshState.project.vlans,
      runSession
    );

    if (result.nextSession) {
      setSessions((prev) => ({
        ...prev,
        [freshDev.id]: result.nextSession as unknown as CliSessionState,
      }));
    }

    const muts = (result.mutations || []) as unknown as CliMutation[];
    muts.forEach((m) => applyMutation(freshDev.id, m));
    recordExecutedCommand(freshDev.id, cmd, !result.isError);
    if (activeLab) evaluateActiveLab();

    setLastRun({
      cmd,
      lines: result.lines.length ? result.lines : ['(Command executed with no output)'],
      isError: result.isError,
      deviceName: freshDev.hostname,
    });
  };

  const hideGuidesInExpert = learningMode === 'expert' && !expertRevealed;

  return (
    <aside className="w-80 xl:w-[360px] bg-[#0F172A] border-l border-[#29374A] flex flex-col shrink-0 h-full overflow-hidden z-10">
      {/* Header */}
      <div className="px-3 py-2.5 bg-[#111827] border-b border-[#29374A] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#60A5FA] shrink-0" />
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#E5E7EB] truncate">
              {activeLab && scenario ? 'Interactive Instructor' : 'Lab Commands Guide'}
            </div>
            <div className="text-[10.5px] text-[#94A3B8] truncate">
              {device ? `${device.hostname} · ${getVendorModeLabel(activeMode)}` : getVendorModeLabel(activeMode)}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          title="Collapse Commands Guide"
          className="p-1 rounded hover:bg-[#1B2638] text-[#94A3B8] hover:text-white cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Teaching Mode Switcher */}
      <div className="px-3 py-1.5 bg-[#0B1120] border-b border-[#29374A] flex items-center justify-between gap-2 shrink-0">
        <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
          <GraduationCap className="w-3.5 h-3.5 text-[#60A5FA]" /> Mode
        </span>
        <div className="flex items-center gap-0.5 bg-[#111827] border border-[#29374A] rounded p-0.5">
          {LEARNING_LEVELS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => updatePreferences({ learningMode: m.id })}
              className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                learningMode === m.id
                  ? 'bg-[#2585F5] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Vendor / OS switcher + Search (hidden in Expert until revealed) */}
      {!hideGuidesInExpert && (
        <div className="px-3 py-2 bg-[#0B1120] border-b border-[#29374A] space-y-2 shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {GUIDE_MODES.map((g) => {
              const isSel =
                activeMode === g.mode ||
                (g.mode === 'cisco_ios' && (activeMode === 'cisco_ios_xe' || activeMode === 'ruckus')) ||
                (g.mode === 'fortigate' && activeMode === 'fortiswitch');
              return (
                <button
                  key={g.mode}
                  type="button"
                  onClick={() => {
                    setModeOverride(g.mode);
                    setStepIdx(0);
                  }}
                  className={`px-2 py-0.5 rounded text-[10.5px] font-medium whitespace-nowrap cursor-pointer border ${
                    isSel
                      ? 'bg-[#2585F5] text-white border-[#2585F5]'
                      : 'bg-[#111827] text-[#94A3B8] border-[#29374A] hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 bg-[#111827] border border-[#29374A] focus-within:border-[#2585F5] rounded px-2 h-7">
            <Search className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setStepIdx(0);
              }}
              placeholder="Search static IP, DHCP, VLAN, route..."
              className="flex-1 bg-transparent border-none outline-none text-[11.5px] text-[#E5E7EB] placeholder-[#64748B]"
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[11.5px]">
        {/* Live Device Context Card */}
        {device && (
          <div className="p-2 rounded-md bg-[#0B1120] border border-[#29374A] text-[10.5px] space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#E5E7EB] truncate">{device.hostname} ({device.model})</span>
              <span className={`font-mono uppercase text-[9.5px] px-1.5 py-0.5 rounded ${device.powerState === 'on' ? 'bg-[#22C55E]/15 text-[#4ADE80]' : 'bg-[#EF4444]/15 text-[#FCA5A5]'}`}>
                {device.powerState}
              </span>
            </div>
            <div className="text-[#94A3B8] font-mono truncate">
              IP: {primaryNic?.ip ? `${primaryNic.ip}/${primaryNic.cidr ?? 24}` : 'Unassigned'} · {device.osProfile?.dhcpEnabled !== false && primaryNic?.dhcpMode !== 'Static' ? 'DHCP' : 'Static'}
            </div>
            <div className="text-[#94A3B8] font-mono truncate">
              GW: {device.defaultGateway || 'None'} · DNS: {device.dnsServer || 'None'}
            </div>
          </div>
        )}

        {/* Active Objective (always shown in guided lab mode) */}
        {currentObj && activeLab && scenario && (
          <div className="p-2.5 rounded-md bg-[#1B2638] border border-[#29374A] space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] uppercase tracking-wider text-[#60A5FA] font-semibold">
              <span>Current Lab Goal</span>
              <span className="tabular-nums">
                {activeLab.completedObjectiveIds.length}/{scenario.objectives.length} done
              </span>
            </div>
            <div className="text-[#E5E7EB] font-medium leading-snug">{currentObj.title}</div>
            <div className="text-[11px] text-[#94A3B8] leading-snug">{currentObj.description}</div>
            {currentObj.targetDeviceId && device?.id !== currentObj.targetDeviceId && (
              <button
                type="button"
                onClick={() => setSelectedDevice(currentObj.targetDeviceId!)}
                className="text-[10.5px] text-[#60A5FA] hover:underline cursor-pointer"
              >
                → Select target device ({project.devices.find((d) => d.id === currentObj.targetDeviceId)?.hostname || currentObj.targetDeviceId})
              </button>
            )}
            {!hideGuidesInExpert && currentObj.guiSteps && (
              <div className="text-[10.5px] text-[#CBD5E1] bg-[#0F172A] border border-[#29374A] rounded px-2 py-1">
                <strong className="text-[#93C5FD]">GUI:</strong> {currentObj.guiSteps}
              </div>
            )}
            {!hideGuidesInExpert && currentObj.recommendedCommands && currentObj.recommendedCommands.length > 0 && (
              <div className="space-y-1 pt-1">
                <div className="text-[10px] uppercase tracking-wider text-[#94A3B8] font-semibold">
                  Required / Suggested Step Commands
                </div>
                {currentObj.recommendedCommands.map((rc) => {
                  const st = getCommandExecStatus(rc);
                  return (
                    <div key={rc} className="flex items-center justify-between gap-1.5 bg-[#070B14] border border-[#29374A] rounded px-2 py-1">
                      <span className="flex items-center gap-1 min-w-0">
                        {st === 'ok' && <CheckCircle2 className="w-3 h-3 text-[#22C55E] shrink-0" />}
                        {st === 'err' && <AlertTriangle className="w-3 h-3 text-[#F59E0B] shrink-0" />}
                        <code className="font-mono text-[10.5px] text-[#4ADE80] truncate">{rc}</code>
                      </span>
                      <button
                        type="button"
                        onClick={() => runLiveCommand(rc)}
                        title="Run on selected device"
                        className="px-1.5 py-0.5 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[10px] font-medium cursor-pointer shrink-0 flex items-center gap-0.5"
                      >
                        <Play className="w-2.5 h-2.5" /> Run
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {hintRevealed ? (
              <div className="text-[11px] text-[#FCD34D] bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded px-2 py-1.5">
                {currentObj.hint}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => revealLabHint(currentObj.id)}
                className="text-[11px] text-[#93C5FD] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <HelpCircle className="w-3 h-3" /> Show Hint
              </button>
            )}
          </div>
        )}

        {/* Expert Mode gate */}
        {hideGuidesInExpert && (
          <div className="p-4 rounded-md bg-[#111827] border border-[#29374A] text-center space-y-2.5">
            <GraduationCap className="w-7 h-7 text-[#60A5FA] mx-auto" />
            <div className="text-[12.5px] font-semibold text-[#E5E7EB]">Expert Mode Active</div>
            <p className="text-[11px] text-[#94A3B8] leading-relaxed">
              Automatic command suggestions and step-by-step guides are hidden so you can configure devices independently.
            </p>
            <button
              type="button"
              onClick={() => setExpertRevealed(true)}
              className="h-7 px-3 rounded bg-[#1B2638] hover:bg-[#24344D] border border-[#29374A] text-[11px] font-medium text-[#E5E7EB] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" /> Reveal Command Guide
            </button>
          </div>
        )}

        {/* Live Command Execution Result */}
        {lastRun && (
          <div
            className={`p-2.5 rounded-md border space-y-1 ${
              lastRun.isError
                ? 'bg-[#EF4444]/10 border-[#EF4444]/40'
                : 'bg-[#22C55E]/10 border-[#22C55E]/40'
            }`}
          >
            <div className="flex items-center justify-between text-[10.5px] font-semibold">
              <span className={lastRun.isError ? 'text-[#FCA5A5]' : 'text-[#86EFAC]'}>
                {lastRun.isError ? 'Error' : 'Executed'} on {lastRun.deviceName}
              </span>
              <button
                type="button"
                onClick={() => setLastRun(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                Clear
              </button>
            </div>
            <code className="block font-mono text-[10.5px] text-[#60A5FA]">&gt; {lastRun.cmd}</code>
            <pre className="p-2 rounded bg-[#070B14] border border-[#29374A] font-mono text-[10px] text-[#CBD5E1] whitespace-pre-wrap max-h-40 overflow-y-auto">
              {lastRun.lines.join('\n')}
            </pre>
          </div>
        )}

        {/* Active fault alert */}
        {activeFaults.length > 0 && (
          <div className="p-2 rounded bg-[#EF4444]/10 border border-[#EF4444]/35 text-[#FCA5A5] flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <div className="leading-snug">
              <strong>Active fault:</strong> {activeFaults[0].title}. Run diagnostics on the affected device to isolate it.
            </div>
          </div>
        )}

        {/* Selected Command Lesson Card */}
        {!hideGuidesInExpert && (
          currentLesson ? (
            <div className="p-3 rounded-md bg-[#111827] border border-[#29374A] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#2585F5]/15 text-[#93C5FD] border border-[#2585F5]/30">
                  {getVendorModeLabel(activeMode)}
                </span>
                <span className="text-[10.5px] text-[#94A3B8] tabular-nums">
                  {(stepIdx % lessons.length) + 1} / {lessons.length}
                </span>
              </div>

              <div>
                <div className="font-semibold text-[12.5px] text-[#E5E7EB]">{currentLesson.title}</div>
                <div className="text-[10.5px] text-[#94A3B8] mt-0.5">Where: {currentLesson.whereToRun}</div>
              </div>

              <div className="p-2 rounded bg-[#070B14] border border-[#29374A] flex items-start justify-between gap-2">
                <code className="font-mono text-[#4ADE80] text-[11px] break-all leading-relaxed">
                  {currentLesson.command}
                </code>
                <div className="flex items-center gap-1 shrink-0">
                  {wasExecuted(currentLesson.command) && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E]" />
                  )}
                  <button
                    type="button"
                    onClick={() => handleCopy(currentLesson.id, currentLesson.command)}
                    title="Copy command"
                    className="p-1 rounded hover:bg-[#1B2638] text-[#94A3B8] hover:text-white cursor-pointer"
                  >
                    {copiedId === currentLesson.id ? (
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Action buttons */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => runLiveCommand(currentLesson.command, activeMode)}
                  className="h-7 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Play className="w-3 h-3" /> Run Command
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!device) return pushToast('Select a device on the canvas first.', 'warning');
                    navigator.clipboard?.writeText(currentLesson.command).catch(() => {});
                    const osMode = getDeviceOsLaunchMode(device);
                    if (osMode === 'windows' || osMode === 'linux') openOsDesktop(device.id);
                    else openCli(device.id);
                    pushToast(`Copied — paste in ${device.hostname}'s terminal`, 'info');
                  }}
                  className="h-7 rounded bg-[#1B2638] hover:bg-[#24344D] border border-[#29374A] text-[#E5E7EB] text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Terminal className="w-3 h-3" /> Open Terminal
                </button>
                <button
                  type="button"
                  onClick={() => setShowExplain((v) => !v)}
                  className={`h-7 rounded border text-[11px] font-medium cursor-pointer ${
                    showExplain
                      ? 'bg-[#2585F5]/20 border-[#2585F5]/50 text-[#93C5FD]'
                      : 'bg-[#1B2638] border-[#29374A] text-[#CBD5E1]'
                  }`}
                >
                  Explain
                </button>
                <button
                  type="button"
                  onClick={() => setShowExample((v) => !v)}
                  className={`h-7 rounded border text-[11px] font-medium cursor-pointer ${
                    showExample
                      ? 'bg-[#2585F5]/20 border-[#2585F5]/50 text-[#93C5FD]'
                      : 'bg-[#1B2638] border-[#29374A] text-[#CBD5E1]'
                  }`}
                >
                  Example Output
                </button>
              </div>
              <button
                type="button"
                onClick={() => setStepIdx((i) => (i + 1) % lessons.length)}
                className="w-full h-7 rounded bg-[#1B2638] hover:bg-[#24344D] border border-[#29374A] text-[#E5E7EB] text-[11px] font-medium cursor-pointer"
              >
                Next Step →
              </button>

              {showExplain && (
                <div className="space-y-1.5 pt-2 border-t border-[#29374A] text-[#CBD5E1] leading-relaxed">
                  <p><strong className="text-[#E5E7EB]">Device to open:</strong> {device ? `${device.hostname} (${device.vendor} ${device.model})` : 'Select target device'}</p>
                  <p><strong className="text-[#E5E7EB]">Where to run:</strong> {currentLesson.whereToRun}</p>
                  <p><strong className="text-[#E5E7EB]">Why needed:</strong> {currentLesson.whyUsed}</p>
                  <p><strong className="text-[#E5E7EB]">What it does:</strong> {currentLesson.purpose}</p>
                  <p><strong className="text-[#E5E7EB]">Parameters:</strong> {currentLesson.argsBreakdown}</p>
                  <p><strong className="text-[#E5E7EB]">Expected output:</strong> {currentLesson.expectedOutput}</p>
                  <p className={getCommandExecStatus(currentLesson.command) === 'ok' ? 'text-[#86EFAC]' : 'text-[#FCD34D]'}>
                    <strong>How to verify:</strong>{' '}
                    {getCommandExecStatus(currentLesson.command) === 'ok'
                      ? `Verified on ${device?.hostname} (command executed without errors).`
                      : getCommandExecStatus(currentLesson.command) === 'err'
                      ? `Last run returned an error — review output and ${currentLesson.troubleshooting}`
                      : `Run "${currentLesson.command}" on ${device?.hostname || 'the device'} and check output matches expected results.`}
                  </p>
                  <p className="text-[#FCA5A5]"><strong>Common mistake:</strong> {currentLesson.commonMistakes}</p>
                  <p className="text-[#93C5FD]"><strong>Solution:</strong> {currentLesson.troubleshooting}</p>
                  {nextLesson && (
                    <p className="text-[#A5B4FC]">
                      <strong>Next step:</strong> <code className="font-mono text-[#4ADE80]">{nextLesson.command}</code> — {nextLesson.title}
                    </p>
                  )}
                </div>
              )}

              {showExample && (
                <pre className="p-2 rounded bg-[#070B14] border border-[#29374A] font-mono text-[10.5px] text-[#94A3B8] whitespace-pre-wrap overflow-x-auto">
                  {currentLesson.exampleOutput}
                </pre>
              )}
            </div>
          ) : (
            <div className="p-3 rounded bg-[#111827] border border-[#29374A] text-[#94A3B8]">
              No commands match &quot;{search}&quot;. Clear search or pick another device OS above.
            </div>
          )
        )}

        {/* Full clickable command list for quick lab building */}
        {!hideGuidesInExpert && lessons.length > 0 && (
          <div className="p-2.5 rounded-md bg-[#111827] border border-[#29374A] space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              <span className="flex items-center gap-1.5">
                <BookOpen className="w-3 h-3" /> All Commands ({lessons.length})
              </span>
            </div>
            <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
              {lessons.map((l, idx) => {
                const isActive = currentLesson?.id === l.id;
                return (
                  <div
                    key={l.id}
                    onClick={() => setStepIdx(idx)}
                    className={`p-2 rounded border cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#2585F5]/15 border-[#2585F5]/50'
                        : 'bg-[#0B1120] border-[#29374A]/70 hover:border-[#29374A]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-medium text-[#E5E7EB] text-[11px] truncate">{l.title}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopy(l.id, l.command);
                        }}
                        title="Copy command"
                        className="p-0.5 rounded hover:bg-[#1B2638] text-[#64748B] hover:text-white cursor-pointer shrink-0"
                      >
                        {copiedId === l.id ? (
                          <Check className="w-3 h-3 text-[#22C55E]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                    <div className="font-mono text-[10px] text-[#4ADE80] truncate mt-0.5">
                      {l.command}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Recent verified commands (shown when activeLab has records) */}
        {activeLab && (
          <div className="p-2.5 rounded-md bg-[#111827] border border-[#29374A] space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              <Terminal className="w-3 h-3" /> Your Executed Commands ({executed.length})
            </div>
            {executed.length === 0 ? (
              <div className="text-[11px] text-[#64748B]">Run commands in CLI or OS Desktop to track your progress.</div>
            ) : (
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {executed.slice(-8).reverse().map((e, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
                    <span className="truncate text-[#CBD5E1]">{e.command}</span>
                    <span className={e.ok ? 'text-[#4ADE80]' : 'text-[#F87171]'}>{e.ok ? 'OK' : 'ERR'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
