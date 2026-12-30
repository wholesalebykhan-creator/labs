import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Cpu,
  Globe,
  HardDrive,
  Lock,
  Network,
  Pencil,
  Plus,
  Power,
  RotateCw,
  Server,
  Shield,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import { evaluateFirewallPolicy } from '../../engine/firewallEngine';
import { resolveHostnameOrIp } from '../../engine/networkEngine';
import { traceL3Path } from '../../engine/layer3Engine';
import { getPrimaryIp } from '../../engine/topologyEngine';
import { isValidIPv4 } from '../../engine/ipUtils';
import { getDeviceOsLaunchMode } from '../../engine/osLaunch';
import { DEVICE_TEMPLATES } from '../../data/deviceTemplates';
import { FortiGateGui } from '../guis/FortiGateGui';
import { SophosGui } from '../guis/SophosGui';
import type { Device } from '../../types/network';

interface BrowserResult {
  url: string;
  ok: boolean;
  errorTitle?: string;
  errorDetail?: string;
  targetDevice?: Device;
  port: number;
}

export function BrowserView() {
  const {
    project,
    browserTargetDeviceId,
    setSelectedDevice,
    setActiveTab,
    addDeviceFromTemplate,
    addCable,
    incrementPolicyHit,
    recordPacket,
    logEvent,
    openCli,
    openOsDesktop,
  } = useNetworkStore();

  const defaultSource =
    project.devices.find((d) => d.id === 'dev-admin-pc') ||
    project.devices.find((d) => d.category === 'PC') ||
    project.devices[0];

  const [sourceDeviceId, setSourceDeviceId] = useState(defaultSource?.id || '');
  const [addressBar, setAddressBar] = useState('about:directory');
  const [history, setHistory] = useState<string[]>(['about:directory']);
  const [histIdx, setHistIdx] = useState(0);
  const [result, setResult] = useState<BrowserResult | null>(null);

  const navigate = (rawUrl: string, pushHistory = true) => {
    const clean = rawUrl.trim() || 'about:directory';
    setAddressBar(clean);

    if (pushHistory) {
      const nextHist = [...history.slice(0, histIdx + 1), clean];
      setHistory(nextHist);
      setHistIdx(nextHist.length - 1);
    }

    if (clean === 'about:directory' || clean === 'directory') {
      setResult(null);
      return;
    }

    // Direct local management console fallback (for devices with no IP assigned yet)
    if (clean.startsWith('device://')) {
      const targetId = clean.slice('device://'.length).trim();
      const targetDev = project.devices.find((d) => d.id === targetId);
      if (!targetDev) {
        setResult({
          url: clean,
          ok: false,
          port: 443,
          errorTitle: 'Device not found',
          errorDetail: 'The requested device no longer exists in this lab.',
        });
        return;
      }
      setResult({
        url: clean,
        ok: true,
        port: targetDev.vendor === 'Sophos' ? 4444 : 443,
        targetDevice: targetDev,
      });
      return;
    }

    // Parse URL
    let host = clean;
    let port = clean.startsWith('http://') ? 80 : 443;
    try {
      const normalized = clean.startsWith('http') ? clean : `https://${clean}`;
      const u = new URL(normalized);
      host = u.hostname;
      port = u.port ? Number(u.port) : u.protocol === 'http:' ? 80 : 443;
    } catch {
      host = clean.replace(/^https?:\/\//, '').split(/[/:]/)[0];
    }

    const srcDev = project.devices.find((d) => d.id === sourceDeviceId) || defaultSource;
    if (!srcDev || srcDev.powerState !== 'on') {
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: 'Destination unreachable',
        errorDetail: `Source browser device (${srcDev?.hostname || 'None'}) is powered off.`,
      });
      return;
    }

    const srcIp = srcDev.interfaces.find((i) => i.enabled && i.ip)?.ip;
    if (!srcIp) {
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: 'Destination unreachable',
        errorDetail: `${srcDev.hostname} has no enabled interface with an IPv4 address.`,
      });
      return;
    }

    // DNS Resolution
    const resolved = resolveHostnameOrIp(host, project.devices);
    if (!resolved.ip) {
      recordPacket({
        sourceIp: srcIp,
        destinationIp: resolved.serverIp !== 'None' ? resolved.serverIp : '0.0.0.0',
        destinationPort: 53,
        protocol: 'DNS',
        info: `DNS query failed for ${host}`,
        deviceId: srcDev.id,
        action: 'deny',
      });
      logEvent({
        protocol: 'DNS',
        category: 'DNS',
        sourceDeviceId: srcDev.id,
        sourceIp: srcIp,
        summary: `Browser DNS resolution failed for ${host}.`,
        severity: 'warning',
      });
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: 'DNS resolution failed',
        errorDetail: resolved.reason,
      });
      return;
    }

    const targetDev = resolved.device;
    if (!targetDev) {
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: 'Connection timed out',
        errorDetail: `No simulated web server responds at ${resolved.ip}:${port}.`,
      });
      return;
    }

    if (targetDev.powerState !== 'on') {
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: 'Connection timed out',
        errorDetail: `${targetDev.hostname} (${resolved.ip}) is powered off.`,
      });
      return;
    }

    // Layer 3 & Routing check
    const path = traceL3Path(srcDev, resolved.ip, project.devices, project.cables);
    if (!path.reachable) {
      recordPacket({
        sourceIp: srcIp,
        destinationIp: resolved.ip,
        destinationPort: port,
        protocol: 'HTTPS',
        info: `TCP SYN unreachable to ${resolved.ip}:${port}`,
        deviceId: srcDev.id,
        action: 'deny',
      });
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: path.failureType === 'timeout' ? 'Connection timed out' : 'Destination unreachable',
        errorDetail: path.reason,
      });
      return;
    }

    // Shared Firewall Policy evaluation on any firewall along the path
    for (const hop of path.hops) {
      const hopDev = project.devices.find((d) => d.id === hop.deviceId);
      if (!hopDev || hopDev.category !== 'Firewall' || hopDev.id === targetDev.id) continue;
      const evalRes = evaluateFirewallPolicy(hopDev, {
        sourceIp: srcIp,
        destinationIp: resolved.ip,
        protocol: 'TCP',
        service: port === 80 ? 'HTTP' : 'HTTPS',
        destinationPort: port,
      });
      if (evalRes.matchedPolicy) {
        incrementPolicyHit(hopDev.id, evalRes.matchedPolicy.id);
      }
      if (!evalRes.allowed) {
        recordPacket({
          sourceIp: srcIp,
          destinationIp: resolved.ip,
          destinationPort: port,
          protocol: 'HTTPS',
          info: `BLOCKED by ${hopDev.hostname} policy "${evalRes.matchedPolicy?.name || 'Implicit Deny'}"`,
          deviceId: hopDev.id,
          action: evalRes.action,
        });
        logEvent({
          protocol: 'HTTPS',
          category: 'Firewall',
          sourceDeviceId: hopDev.id,
          sourceIp: srcIp,
          destinationIp: resolved.ip,
          summary: `Access denied: ${srcDev.hostname} → ${targetDev.hostname}:${port} (${evalRes.reason})`,
          severity: 'error',
        });
        setResult({
          url: clean,
          ok: false,
          port,
          errorTitle: 'Access denied',
          errorDetail: evalRes.reason,
        });
        return;
      }
    }

    // Check Web GUI service on target device
    const webEnabled = targetDev.services.some((s) => s.name === 'Web GUI' && s.enabled);
    if (!webEnabled) {
      recordPacket({
        sourceIp: srcIp,
        destinationIp: resolved.ip,
        destinationPort: port,
        protocol: 'HTTPS',
        info: `TCP RST from ${resolved.ip}:${port} (Web GUI disabled)`,
        deviceId: targetDev.id,
        action: 'reject',
      });
      setResult({
        url: clean,
        ok: false,
        port,
        errorTitle: 'Connection refused',
        errorDetail: `Web GUI management service (HTTPS) is stopped on ${targetDev.hostname}.`,
      });
      return;
    }

    // Success!
    recordPacket({
      sourceIp: srcIp,
      destinationIp: resolved.ip,
      destinationPort: port,
      protocol: 'HTTPS',
      info: `TLSv1.3 Application Data (${targetDev.vendor} WebAdmin)`,
      deviceId: targetDev.id,
      action: 'allow',
    });
    logEvent({
      protocol: 'HTTPS',
      category: 'Network',
      sourceDeviceId: srcDev.id,
      destinationDeviceId: targetDev.id,
      sourceIp: srcIp,
      destinationIp: resolved.ip,
      summary: `Browser opened ${targetDev.hostname} (${resolved.ip}:${port}) from ${srcDev.hostname}.`,
      severity: 'success',
    });

    setResult({
      url: clean,
      ok: true,
      port,
      targetDevice: targetDev,
    });
  };

  useEffect(() => {
    if (browserTargetDeviceId) {
      const target = project.devices.find((d) => d.id === browserTargetDeviceId);
      if (target) {
        const ip = getPrimaryIp(target);
        const port = target.vendor === 'Sophos' ? 4444 : 443;
        const webOn = target.services.some((s) => s.name === 'Web GUI' && s.enabled);
        if (ip === 'Unassigned' || (!webOn && target.category !== 'Firewall')) {
          navigate(`device://${target.id}`);
        } else {
          navigate(`https://${ip}:${port}`);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserTargetDeviceId]);

  const handleQuickAddSophos = () => {
    const tpl = DEVICE_TEMPLATES.find((t) => t.templateId === 'sophos-xgs-136');
    const core = project.devices.find((d) => d.id === 'dev-core-sw');
    if (!tpl) return;
    const added = addDeviceFromTemplate(tpl, { x: 340, y: 20 });
    // Assign friendly IP on management VLAN 10
    useNetworkStore.getState().updateInterface(added.id, added.interfaces[1]?.id || added.interfaces[0].id, {
      ip: '192.168.10.254',
      cidr: 24,
      vlanId: 10,
    });
    if (core) {
      const freeCoreIf = core.interfaces.find(
        (i) => i.type === 'ethernet' && !project.cables.some((c) => c.sourceInterfaceId === i.id || c.targetInterfaceId === i.id)
      );
      if (freeCoreIf) {
        addCable(core.id, freeCoreIf.id, added.id, added.interfaces[1]?.id || added.interfaces[0].id, 'lan', 'Sophos Mgmt');
      }
    }
    navigate('https://192.168.10.254:4444');
  };

  const canBack = histIdx > 0;
  const canFwd = histIdx < history.length - 1;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0B1120] overflow-hidden">
      {/* Browser Chrome Toolbar */}
      <div className="h-11 bg-[#111827] border-b border-[#29374A] px-3 flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canBack}
            onClick={() => {
              const idx = histIdx - 1;
              setHistIdx(idx);
              navigate(history[idx], false);
            }}
            className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-[#1B2638] disabled:opacity-30 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canFwd}
            onClick={() => {
              const idx = histIdx + 1;
              setHistIdx(idx);
              navigate(history[idx], false);
            }}
            className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-[#1B2638] disabled:opacity-30 cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => navigate(addressBar, false)}
            className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-[#1B2638] cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => navigate('about:directory')}
            className="h-7 px-2 rounded text-[11.5px] text-[#94A3B8] hover:text-white hover:bg-[#1B2638] cursor-pointer"
          >
            Directory
          </button>
        </div>

        {/* Address Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(addressBar);
          }}
          className="flex-1 flex items-center h-7 bg-[#0B1120] border border-[#29374A] focus-within:border-[#2585F5] rounded px-2.5 gap-2"
        >
          <Lock className="w-3 h-3 text-[#22C55E] shrink-0" />
          <input
            value={addressBar}
            onChange={(e) => setAddressBar(e.target.value)}
            placeholder="https://192.168.10.1 or https://192.168.10.1:4444"
            className="flex-1 bg-transparent border-none outline-none text-[12px] font-mono text-[#E5E7EB]"
          />
        </form>

        {/* Source device selector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] text-[#94A3B8] hidden md:inline">From:</span>
          <select
            value={sourceDeviceId}
            onChange={(e) => setSourceDeviceId(e.target.value)}
            className="h-7 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[11.5px] text-[#E5E7EB] outline-none"
          >
            {project.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.hostname} ({getPrimaryIp(d)})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              const target = project.devices.find((d) => d.id === sourceDeviceId) || defaultSource;
              if (!target) return;
              openCli(target.id);
            }}
            title="Open Command Prompt / CLI for the selected source device"
            className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#2585F5] border border-[#29374A] hover:border-[#2585F5] text-[11.5px] font-mono text-[#4ADE80] hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Terminal className="w-3.5 h-3.5" />
            CMD
          </button>
        </div>
      </div>

      {/* Browser Viewport */}
      {!result ? (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-5xl mx-auto space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#29374A] pb-4">
              <div>
                <h1 className="text-[20px] font-semibold text-[#E5E7EB] flex items-center gap-2">
                  <Globe className="w-5 h-5 text-[#2585F5]" />
                  In-Lab Device Directory
                </h1>
                <p className="text-[12.5px] text-[#94A3B8] mt-1">
                  Open simulated management consoles through live Layer 3 routing, DNS, firewall policies, and service checks.
                </p>
              </div>
              {!project.devices.some((d) => d.vendor === 'Sophos') && (
                <button
                  type="button"
                  onClick={handleQuickAddSophos}
                  className="h-8 px-3 rounded bg-[#00AEEF]/20 hover:bg-[#00AEEF]/30 border border-[#00AEEF]/40 text-[#38BDF8] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Sophos XGS 136 (Port 4444)
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {project.devices.map((d) => {
                const ip = getPrimaryIp(d);
                const webOn = d.services.some((s) => s.name === 'Web GUI' && s.enabled) && d.powerState === 'on';
                const port = d.vendor === 'Sophos' ? 4444 : 443;
                return (
                  <div key={d.id} className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                        <span>{d.vendor} · {d.category}</span>
                        <span className={webOn ? 'text-[#22C55E]' : 'text-[#64748B]'}>
                          {webOn ? `HTTPS:${port}` : 'GUI Off'}
                        </span>
                      </div>
                      <div className="text-[14px] font-semibold text-[#E5E7EB] mt-1">{d.hostname}</div>
                      <div className="text-[11.5px] font-mono text-[#60A5FA]">{ip}</div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (ip === 'Unassigned' || (!webOn && d.category !== 'Firewall')) {
                            navigate(`device://${d.id}`);
                          } else {
                            navigate(`https://${ip}:${port}`);
                          }
                        }}
                        className="flex-1 h-7 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[11.5px] font-medium cursor-pointer"
                      >
                        Open GUI
                      </button>
                      <button
                        type="button"
                        onClick={() => openCli(d.id)}
                        title="Open Command Prompt / CLI Console"
                        className="h-7 px-2 rounded bg-[#111827] hover:bg-[#22C55E]/20 border border-[#29374A] hover:border-[#22C55E]/50 text-[11.5px] font-mono text-[#4ADE80] flex items-center gap-1 cursor-pointer"
                      >
                        <Terminal className="w-3 h-3" />
                        CMD
                      </button>
                      {(getDeviceOsLaunchMode(d) === 'windows' || getDeviceOsLaunchMode(d) === 'linux') && (
                        <button
                          type="button"
                          onClick={() => openOsDesktop(d.id)}
                          title="Open Full OS Desktop"
                          className="h-7 px-2 rounded bg-[#111827] hover:bg-[#2585F5]/25 border border-[#29374A] text-[11px] text-[#93C5FD] cursor-pointer"
                        >
                          OS
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDevice(d.id);
                          setActiveTab('topology');
                        }}
                        className="h-7 px-2.5 rounded bg-[#111827] border border-[#29374A] text-[11.5px] text-[#94A3B8] hover:text-white cursor-pointer"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : !result.ok ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full p-6 rounded-lg bg-[#1B2638] border border-[#EF4444]/40 space-y-3 text-center">
            <AlertTriangle className="w-8 h-8 text-[#F59E0B] mx-auto" />
            <h2 className="text-[17px] font-semibold text-[#E5E7EB]">{result.errorTitle}</h2>
            <p className="text-[12.5px] font-mono text-[#94A3B8]">{result.url}</p>
            <p className="text-[12.5px] text-[#CBD5E1]">{result.errorDetail}</p>
            <div className="pt-2 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => navigate(result.url, false)}
                className="h-8 px-3.5 rounded bg-[#2585F5] text-white text-[12px] font-medium cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => navigate('about:directory')}
                className="h-8 px-3.5 rounded bg-[#111827] border border-[#29374A] text-[12px] text-[#E5E7EB] cursor-pointer"
              >
                Back to Directory
              </button>
            </div>
          </div>
        </div>
      ) : result.targetDevice?.vendor === 'Fortinet' && result.targetDevice.category === 'Firewall' ? (
        <FortiGateGui device={result.targetDevice} />
      ) : result.targetDevice?.vendor === 'Sophos' && result.targetDevice.category === 'Firewall' ? (
        <SophosGui device={result.targetDevice} />
      ) : result.targetDevice ? (
        <GenericDeviceWebConsole device={result.targetDevice} port={result.port} />
      ) : null}
    </div>
  );
}

function GenericDeviceWebConsole({ device, port }: { device: Device; port: number }) {
  const {
    project,
    updateDevice,
    updateInterface,
    toggleService,
    addRoute,
    deleteRoute,
    setDevicePower,
    rebootDevice,
    openCli,
    openOsDesktop,
    pushToast,
  } = useNetworkStore();

  const [tab, setTab] = useState<'overview' | 'interfaces' | 'services' | 'routing' | 'system'>('overview');
  const [hostnameDraft, setHostnameDraft] = useState(device.hostname);
  const [gwDraft, setGwDraft] = useState(device.defaultGateway || '');
  const [dnsDraft, setDnsDraft] = useState(device.dnsServer || '');
  const [newDest, setNewDest] = useState('0.0.0.0/0');
  const [newHop, setNewHop] = useState('');
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [editRouteDest, setEditRouteDest] = useState('');
  const [editRouteHop, setEditRouteHop] = useState('');
  const [editRouteIf, setEditRouteIf] = useState('');

  useEffect(() => {
    setHostnameDraft(device.hostname);
    setGwDraft(device.defaultGateway || '');
    setDnsDraft(device.dnsServer || '');
  }, [device.id, device.hostname, device.defaultGateway, device.dnsServer]);

  const enabledIfaces = device.interfaces.filter((i) => i.enabled && i.type !== 'power').length;
  const totalIfaces = device.interfaces.filter((i) => i.type !== 'power').length;
  const activeServices = device.services.filter((s) => s.enabled).length;
  const connectedCables = project.cables.filter(
    (c) => c.sourceDeviceId === device.id || c.targetDeviceId === device.id
  ).length;

  const CategoryIcon =
    device.category === 'Switch' || device.category === 'Router'
      ? Network
      : device.category === 'Wireless AP' || device.category === 'Controller'
      ? Wifi
      : device.category === 'Firewall'
      ? Shield
      : device.category === 'NAS' || device.category === 'NVR'
      ? HardDrive
      : Server;

  return (
    <div className="flex-1 min-h-0 flex bg-[#0B1120] overflow-hidden">
      {/* Sidebar */}
      <aside className="w-56 shrink-0 bg-[#111827] border-r border-[#29374A] flex flex-col">
        <div className="p-4 border-b border-[#29374A]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded bg-[#2585F5]/15 text-[#2585F5] flex items-center justify-center shrink-0">
              <CategoryIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[#E5E7EB] truncate">{device.hostname}</div>
              <div className="text-[11px] text-[#94A3B8] truncate">{device.vendor} · {device.category}</div>
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-1.5 text-[11px]">
            <span className={`w-2 h-2 rounded-full ${device.powerState === 'on' ? 'bg-[#22C55E]' : 'bg-[#EF4444]'}`} />
            <span className="text-[#CBD5E1] capitalize">{device.powerState}</span>
            <span className="text-[#64748B] ml-auto font-mono">:{port}</span>
          </div>
        </div>

        <nav className="flex-1 p-2 space-y-0.5">
          {[
            { id: 'overview' as const, label: 'Overview' },
            { id: 'interfaces' as const, label: `Interfaces (${totalIfaces})` },
            { id: 'services' as const, label: `Services (${activeServices})` },
            { id: 'routing' as const, label: `Routing (${device.routes.length})` },
            { id: 'system' as const, label: 'System & Power' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`w-full text-left px-3 py-2 rounded text-[12.5px] font-medium cursor-pointer transition-colors ${
                tab === item.id
                  ? 'bg-[#2585F5]/15 text-[#60A5FA]'
                  : 'text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-[#29374A] space-y-1.5">
          {(getDeviceOsLaunchMode(device) === 'windows' || getDeviceOsLaunchMode(device) === 'linux') && (
            <button
              type="button"
              onClick={() => openOsDesktop(device.id)}
              className="w-full h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Globe className="w-3.5 h-3.5" />
              Open OS Desktop
            </button>
          )}
          <button
            type="button"
            onClick={() => openCli(device.id)}
            className="w-full h-8 px-3 rounded bg-[#1B2638] hover:bg-[#22C55E]/20 border border-[#29374A] hover:border-[#22C55E]/50 text-[#4ADE80] text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Terminal className="w-3.5 h-3.5" />
            Command Prompt / CLI
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl space-y-5">
          {tab === 'overview' && (
            <>
              <div>
                <h2 className="text-[19px] font-semibold text-[#E5E7EB]">
                  {device.hostname} Web Management GUI
                </h2>
                <p className="text-[12.5px] text-[#94A3B8] mt-0.5">
                  {device.vendor} {device.model} · Firmware {device.firmwareVersion} · Serial {device.serialNumber} (simulated)
                </p>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#29374A]">
                  <div className="text-[11px] text-[#94A3B8]">Interfaces Up</div>
                  <div className="text-[20px] font-bold tabular-nums text-[#22C55E] mt-0.5">
                    {enabledIfaces} / {totalIfaces}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#29374A]">
                  <div className="text-[11px] text-[#94A3B8]">Active Services</div>
                  <div className="text-[20px] font-bold tabular-nums text-[#2585F5] mt-0.5">
                    {activeServices}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#29374A]">
                  <div className="text-[11px] text-[#94A3B8]">Connected Links</div>
                  <div className="text-[20px] font-bold tabular-nums text-[#E5E7EB] mt-0.5">
                    {connectedCables}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg bg-[#1B2638] border border-[#29374A]">
                  <div className="text-[11px] text-[#94A3B8]">Power Draw</div>
                  <div className="text-[20px] font-bold tabular-nums text-[#F59E0B] mt-0.5">
                    {device.powerState === 'on' ? device.powerDrawWatts : 0}W
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-[#1B2638] border border-[#29374A] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
                <div className="flex items-center justify-between border-b border-[#29374A]/60 pb-2">
                  <span className="text-[#94A3B8]">Primary IP</span>
                  <span className="font-mono text-[#60A5FA]">{getPrimaryIp(device)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 border-b border-[#29374A]/60 pb-2">
                  <span className="text-[#94A3B8]">Default Gateway</span>
                  <input
                    value={gwDraft}
                    placeholder="e.g. 192.168.10.1"
                    onChange={(e) => setGwDraft(e.target.value)}
                    onBlur={() => {
                      const val = gwDraft.trim();
                      if (val && !isValidIPv4(val)) {
                        pushToast('Invalid Default Gateway IPv4 address', 'error');
                        setGwDraft(device.defaultGateway || '');
                        return;
                      }
                      updateDevice(device.id, { defaultGateway: val || undefined });
                    }}
                    className="h-7 w-36 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#E5E7EB] text-right outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 border-b border-[#29374A]/60 pb-2">
                  <span className="text-[#94A3B8]">DNS Server</span>
                  <input
                    value={dnsDraft}
                    placeholder="e.g. 8.8.8.8"
                    onChange={(e) => setDnsDraft(e.target.value)}
                    onBlur={() => {
                      const val = dnsDraft.trim();
                      if (val && !isValidIPv4(val)) {
                        pushToast('Invalid DNS Server IPv4 address', 'error');
                        setDnsDraft(device.dnsServer || '');
                        return;
                      }
                      updateDevice(device.id, { dnsServer: val || undefined });
                    }}
                    className="h-7 w-36 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#E5E7EB] text-right outline-none"
                  />
                </div>
                <div className="flex items-center justify-between border-b border-[#29374A]/60 pb-2">
                  <span className="text-[#94A3B8]">Location</span>
                  <span className="text-[#E5E7EB]">{device.location}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94A3B8]">Rack Mount</span>
                  <span className="font-mono text-[#E5E7EB]">
                    {device.rackPosition ? `${device.rackPosition.rackId} · U${device.rackPosition.startU} (${device.rackPosition.heightU}U)` : 'Unracked'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94A3B8]">System CPU / RAM</span>
                  <span className="font-mono text-[#E5E7EB] flex items-center gap-1">
                    <Cpu className="w-3.5 h-3.5 text-[#22C55E]" /> 12% / 38%
                  </span>
                </div>
              </div>
            </>
          )}

          {tab === 'interfaces' && (
            <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
              <div className="px-4 py-3 bg-[#1B2638] border-b border-[#29374A] text-[13px] font-semibold">
                Network Interfaces
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="text-[#94A3B8] text-[11px] bg-[#1B2638]/40 uppercase">
                    <tr>
                      <th className="py-2 px-3">Port</th>
                      <th className="py-2 px-3">IP Address</th>
                      <th className="py-2 px-3">CIDR</th>
                      {device.category !== 'Laptop' && device.category !== 'PC' && (
                        <th className="py-2 px-3">VLAN</th>
                      )}
                      <th className="py-2 px-3">Mode</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A]/60">
                    {device.interfaces.map((i) => (
                      <tr key={i.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-[#E5E7EB]">{i.name}</td>
                        <td className="py-2 px-3">
                          <input
                            key={`${i.id}-${i.ip || ''}`}
                            defaultValue={i.ip || ''}
                            placeholder="Unassigned"
                            disabled={i.type === 'power'}
                            onBlur={(e) => {
                              const val = e.target.value.trim();
                              if (val && !isValidIPv4(val)) {
                                pushToast(`Invalid IPv4 address for ${i.name}`, 'error');
                                e.target.value = i.ip || '';
                                return;
                              }
                              updateInterface(device.id, i.id, { ip: val || undefined });
                            }}
                            className="h-7 w-32 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#60A5FA] outline-none disabled:opacity-40"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            key={`${i.id}-cidr-${i.cidr ?? 24}`}
                            type="number"
                            min={1}
                            max={32}
                            defaultValue={i.cidr ?? 24}
                            disabled={i.type === 'power'}
                            onBlur={(e) => {
                              const c = Number(e.target.value);
                              if (c >= 1 && c <= 32) updateInterface(device.id, i.id, { cidr: c });
                            }}
                            className="h-7 w-14 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#E5E7EB] outline-none disabled:opacity-40"
                          />
                        </td>
                        {device.category !== 'Laptop' && device.category !== 'PC' && (
                          <td className="py-2 px-3">
                            <input
                              key={`${i.id}-vlan-${i.vlanId}`}
                              type="number"
                              min={1}
                              max={4094}
                              defaultValue={i.vlanId}
                              disabled={i.type === 'power'}
                              onBlur={(e) => {
                                const v = Number(e.target.value);
                                if (v >= 1 && v <= 4094) updateInterface(device.id, i.id, { vlanId: v });
                              }}
                              className="h-7 w-16 px-2 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[11.5px] text-[#E5E7EB] outline-none disabled:opacity-40"
                            />
                          </td>
                        )}
                        <td className="py-2 px-3 capitalize text-[#CBD5E1]">{i.portMode}</td>
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => updateInterface(device.id, i.id, { enabled: !i.enabled })}
                            className={`h-6 px-2.5 rounded text-[11px] font-medium cursor-pointer ${
                              i.enabled
                                ? 'bg-[#22C55E]/15 text-[#86EFAC] border border-[#22C55E]/30'
                                : 'bg-[#EF4444]/15 text-[#FCA5A5] border border-[#EF4444]/30'
                            }`}
                          >
                            {i.enabled ? 'UP' : 'DOWN'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'services' && (
            <div className="space-y-2.5">
              <div className="text-[14px] font-semibold text-[#E5E7EB]">
                Running Services &amp; Daemons
              </div>
              {device.services.map((svc) => (
                <div
                  key={svc.name}
                  className="p-3.5 rounded-lg bg-[#1B2638] border border-[#29374A] flex items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-[13px] font-semibold text-[#E5E7EB]">
                      {svc.name} <span className="text-[11px] font-mono text-[#94A3B8] ml-1">{svc.protocol}/{svc.port}</span>
                    </div>
                    <div className="text-[11.5px] text-[#94A3B8] mt-0.5">{svc.description}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleService(device.id, svc.name, !svc.enabled)}
                    className={`h-7 px-3 rounded text-[11.5px] font-medium cursor-pointer shrink-0 ${
                      svc.enabled
                        ? 'bg-[#22C55E]/20 text-[#86EFAC] border border-[#22C55E]/40'
                        : 'bg-[#111827] text-[#94A3B8] border border-[#29374A]'
                    }`}
                  >
                    {svc.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'routing' && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[11px] text-[#94A3B8] mb-1">Destination CIDR</label>
                  <input
                    value={newDest}
                    onChange={(e) => setNewDest(e.target.value)}
                    placeholder="10.0.0.0/8"
                    className="h-8 w-40 px-2.5 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[12px] text-[#E5E7EB] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#94A3B8] mb-1">Next Hop</label>
                  <input
                    value={newHop}
                    onChange={(e) => setNewHop(e.target.value)}
                    placeholder="192.168.10.1"
                    className="h-8 w-40 px-2.5 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[12px] text-[#E5E7EB] outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!newDest.trim() || !newHop.trim()) return;
                    addRoute(device.id, {
                      destination: newDest.trim(),
                      nextHop: newHop.trim(),
                      interfaceName: device.interfaces.find((i) => i.type !== 'power')?.name || 'eth0',
                      administrativeDistance: 10,
                      status: 'active',
                      type: 'static',
                    });
                    setNewHop('');
                  }}
                  className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium cursor-pointer"
                >
                  Add Route
                </button>
              </div>

              <div className="rounded-lg border border-[#29374A] bg-[#111827] overflow-hidden">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[#1B2638] text-[#94A3B8] text-[11px] uppercase">
                    <tr>
                      <th className="py-2 px-3">Destination</th>
                      <th className="py-2 px-3">Next Hop</th>
                      <th className="py-2 px-3">Interface</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#29374A]/60">
                    {device.routes.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-[#94A3B8]">
                          No static routes configured.
                        </td>
                      </tr>
                    ) : (
                      device.routes.map((r) => {
                        const isEd = editingRouteId === r.id;
                        return (
                          <tr key={r.id}>
                            <td className="py-2 px-3 font-mono text-[#E5E7EB]">
                              {isEd ? (
                                <input value={editRouteDest} onChange={(e) => setEditRouteDest(e.target.value)} className="h-7 px-2 rounded bg-[#0B1120] border border-[#2585F5] font-mono text-[11.5px] w-36" />
                              ) : r.destination}
                            </td>
                            <td className="py-2 px-3 font-mono text-[#60A5FA]">
                              {isEd ? (
                                <input value={editRouteHop} onChange={(e) => setEditRouteHop(e.target.value)} className="h-7 px-2 rounded bg-[#0B1120] border border-[#2585F5] font-mono text-[11.5px] w-36" />
                              ) : r.nextHop}
                            </td>
                            <td className="py-2 px-3 font-mono text-[#94A3B8]">
                              {isEd ? (
                                <input value={editRouteIf} onChange={(e) => setEditRouteIf(e.target.value)} className="h-7 px-2 rounded bg-[#0B1120] border border-[#2585F5] font-mono text-[11.5px] w-28 text-white" />
                              ) : r.interfaceName}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap space-x-2">
                              {isEd ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!editRouteDest.trim() || !editRouteHop.trim()) return;
                                      updateDevice(device.id, {
                                        routes: device.routes.map((rt) =>
                                          rt.id === r.id
                                            ? { ...rt, destination: editRouteDest.trim(), nextHop: editRouteHop.trim(), interfaceName: editRouteIf.trim() || rt.interfaceName }
                                            : rt
                                        ),
                                      });
                                      setEditingRouteId(null);
                                      pushToast('Route updated', 'success');
                                    }}
                                    className="text-[#60A5FA] hover:text-white text-[11.5px] cursor-pointer"
                                  >
                                    Save
                                  </button>
                                  <button type="button" onClick={() => setEditingRouteId(null)} className="text-[#94A3B8] hover:text-white text-[11.5px] cursor-pointer">
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingRouteId(r.id);
                                      setEditRouteDest(r.destination);
                                      setEditRouteHop(r.nextHop);
                                      setEditRouteIf(r.interfaceName);
                                    }}
                                    className="text-[#93C5FD] hover:text-white cursor-pointer"
                                    title="Edit route"
                                  >
                                    <Pencil className="w-3.5 h-3.5 inline" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteRoute(device.id, r.id)}
                                    className="text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                                    title="Delete route"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 inline" />
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'system' && (
            <div className="space-y-4">
              <div className="p-5 rounded-lg bg-[#1B2638] border border-[#29374A] space-y-3.5">
                <div className="text-[14px] font-semibold text-[#E5E7EB]">
                  System Identity &amp; Addressing
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">Hostname</label>
                    <input
                      value={hostnameDraft}
                      onChange={(e) => setHostnameDraft(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] text-[#E5E7EB] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">Default Gateway</label>
                    <input
                      value={gwDraft}
                      onChange={(e) => setGwDraft(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[12px] text-[#E5E7EB] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">DNS Server</label>
                    <input
                      value={dnsDraft}
                      onChange={(e) => setDnsDraft(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] font-mono text-[12px] text-[#E5E7EB] outline-none"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateDevice(device.id, {
                      hostname: hostnameDraft.trim() || device.hostname,
                      defaultGateway: gwDraft.trim() || undefined,
                      dnsServer: dnsDraft.trim() || undefined,
                    })
                  }
                  className="h-8 px-4 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium cursor-pointer"
                >
                  Apply Settings
                </button>
              </div>

              <div className="p-5 rounded-lg bg-[#1B2638] border border-[#29374A] flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => rebootDevice(device.id)}
                  className="h-8 px-3.5 rounded bg-[#F59E0B]/15 hover:bg-[#F59E0B] text-[#FCD34D] hover:text-white border border-[#F59E0B]/40 text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Reboot Device
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDevicePower(device.id, device.powerState === 'on' ? 'off' : 'on')
                  }
                  className="h-8 px-3.5 rounded bg-[#EF4444]/15 hover:bg-[#EF4444] text-[#FCA5A5] hover:text-white border border-[#EF4444]/40 text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                  {device.powerState === 'on' ? 'Power Off' : 'Power On'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
