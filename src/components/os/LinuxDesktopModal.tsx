import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Folder,
  Network,
  Package,
  Pencil,
  Server,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import type { Device } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { cidrToMask, isValidIPv4, maskToCidr } from '../../engine/ipUtils';
import { executeLinuxShell } from '../../engine/cli/otherVendorsParser';
import { createInitialCliSession, type CliMutation, type CliSessionState } from '../../engine/cli/cliTypes';

type LinuxApp = 'terminal' | 'network' | 'services' | 'files' | 'users' | 'monitor';

interface TermEntry {
  prompt: string;
  cmd: string;
  lines: string[];
  isError?: boolean;
}

export function LinuxDesktopModal({ device, embedded }: { device: Device; embedded?: boolean }) {
  const {
    updateDevice,
    updateInterface,
    toggleService,
    patchDeviceOsProfile,
    recordExecutedCommand,
    pushToast,
    openOsDesktop,
  } = useNetworkStore();

  const [app, setApp] = useState<LinuxApp>('terminal');
  const user = device.category === 'Server' ? 'root' : 'admin';
  const home = user === 'root' ? '/root' : '/home/admin';
  const sym = user === 'root' ? '#' : '$';

  // Terminal state
  const [session, setSession] = useState<CliSessionState>(() => ({
    ...createInitialCliSession(device),
    vendorMode: 'linux',
    cwd: home,
  }));
  const [entries, setEntries] = useState<TermEntry[]>([]);
  const [input, setInput] = useState('');
  const [cmdHist, setCmdHist] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Network form
  const primaryNic = device.interfaces.find((i) => i.type !== 'power');
  const [ip, setIp] = useState(primaryNic?.ip || '');
  const [mask, setMask] = useState(primaryNic?.cidr ? cidrToMask(primaryNic.cidr) : '255.255.255.0');
  const [gw, setGw] = useState(device.defaultGateway || '');
  const [dns, setDns] = useState(device.dnsServer || '');

  // Files state
  const [selectedFile, setSelectedFile] = useState('');
  const [newPath, setNewPath] = useState(`${home}/script.sh`);
  const [newContent, setNewContent] = useState('#!/bin/bash\necho "Hello from Linux"\n');

  // Users state
  const [newUser, setNewUser] = useState('');
  const [editingLinuxUser, setEditingLinuxUser] = useState<string | null>(null);
  const [editLinuxGroups, setEditLinuxGroups] = useState('');
  const [editLinuxHome, setEditLinuxHome] = useState('');

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  const cwd = session.cwd || home;
  const shortCwd = cwd === home ? '~' : cwd;
  const prompt = `${user}@${device.hostname.toLowerCase()}:${shortCwd}${sym} `;

  const applyMutations = (muts: CliMutation[]) => {
    for (const m of muts) {
      if (m.kind === 'toggle_service') toggleService(device.id, m.serviceName, m.enabled);
      else if (m.kind === 'patch_os_profile') patchDeviceOsProfile(device.id, m.patch);
      else if (m.kind === 'update_interface') updateInterface(device.id, m.interfaceId, m.patch);
      else if (m.kind === 'set_default_gateway') updateDevice(device.id, { defaultGateway: m.gateway });
      else if (m.kind === 'set_dns_server') updateDevice(device.id, { dnsServer: m.dnsServer });
    }
  };

  const runCmd = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setEntries((e) => [...e, { prompt, cmd: '', lines: [] }]);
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
      setEntries((e) => [...e, { prompt, cmd: trimmed, lines }]);
      recordExecutedCommand(device.id, trimmed, true);
      setCmdHist((h) => [trimmed, ...h.filter((x) => x !== trimmed)].slice(0, 40));
      setHistIdx(-1);
      setInput('');
      return;
    }
    const allDevices = useNetworkStore.getState().project.devices;
    const allCables = useNetworkStore.getState().project.cables;
    const res = executeLinuxShell(trimmed, freshDevice, allDevices, allCables, session);
    if (res.mutations.length) applyMutations(res.mutations);
    setSession(res.nextSession);
    recordExecutedCommand(device.id, trimmed, !res.isError);
    if (res.clear) setEntries([]);
    else if (res.exit) openOsDesktop(null);
    else setEntries((e) => [...e, { prompt, cmd: trimmed, lines: res.lines, isError: res.isError }]);
    setCmdHist((h) => [trimmed, ...h.filter((x) => x !== trimmed)].slice(0, 40));
    setHistIdx(-1);
    setInput('');
  };

  const linuxFs = useMemo(
    () => ({
      [`${home}/README.txt`]: `Host: ${device.hostname} (${device.model})\nTry: ip a, ip r, ls -la, cat /etc/hosts, sudo systemctl status ssh`,
      '/etc/hostname': `${device.hostname}\n`,
      '/etc/hosts': `127.0.0.1 localhost\n${primaryNic?.ip || '127.0.1.1'} ${device.hostname}\n`,
      '/etc/resolv.conf': `nameserver ${device.dnsServer || '8.8.8.8'}\nsearch corp.local\n`,
      ...(device.osProfile?.linuxFs || {}),
    }),
    [device.osProfile?.linuxFs, device.hostname, device.model, device.dnsServer, home, primaryNic?.ip]
  );

  const dockItems: Array<{ id: LinuxApp; label: string; icon: typeof Terminal }> = [
    { id: 'terminal', label: 'Terminal', icon: Terminal },
    { id: 'network', label: 'Network', icon: Network },
    { id: 'services', label: 'Services', icon: Server },
    { id: 'files', label: 'Files', icon: Folder },
    { id: 'users', label: 'Users & Apt', icon: Users },
    { id: 'monitor', label: 'Monitor', icon: Activity },
  ];

  return (
    <div className={`${embedded ? 'h-full w-full relative' : 'fixed inset-0 z-50'} flex flex-col bg-gradient-to-br from-[#2C001E] via-[#4B1336] to-[#1D0B28] text-white select-none`}>
      {/* GNOME Top Bar */}
      <div className="h-7 bg-black/80 px-3 flex items-center justify-between text-[11.5px] shrink-0 border-b border-white/10">
        <span className="font-semibold">
          Activities · {device.hostname} ({device.osProfile?.customOs ? `${device.osProfile.customOs.name} v${device.osProfile.customOs.version}` : device.model})
        </span>
        <span className="font-mono text-white/80">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        <button
          type="button"
          onClick={() => openOsDesktop(null)}
          className="flex items-center gap-1 text-white/80 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" /> Return to Topology
        </button>
      </div>

      {/* Main area */}
      <div className="flex-1 flex overflow-hidden">
        {/* Ubuntu Dock */}
        <div className="w-16 bg-black/55 border-r border-white/10 py-3 flex flex-col items-center gap-2 shrink-0">
          {dockItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setApp(item.id)}
                title={item.label}
                className={`w-11 h-11 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[9.5px] cursor-pointer transition-colors ${
                  app === item.id ? 'bg-[#E95420] text-white' : 'hover:bg-white/15 text-white/75'
                }`}
              >
                <Icon className="w-4.5 h-4.5" />
              </button>
            );
          })}
        </div>

        {/* Window canvas */}
        <div className="flex-1 p-5 flex flex-col overflow-hidden">
          <div className="flex-1 bg-[#1E1E2E] rounded-lg shadow-2xl border border-white/15 flex flex-col overflow-hidden">
            <div className="h-9 bg-[#2C2C3C] px-4 flex items-center justify-between border-b border-white/10 shrink-0 text-[12px]">
              <span className="font-medium">{dockItems.find((d) => d.id === app)?.label} — {device.hostname}</span>
              <span className="text-[11px] text-white/50 font-mono">{user}@{device.hostname.toLowerCase()}</span>
            </div>

            {app === 'terminal' && (
              <div
                className="flex-1 bg-[#300A24] font-mono text-[12.5px] flex flex-col overflow-hidden"
                onClick={() => inputRef.current?.focus()}
              >
                <div className="px-3 py-1.5 bg-black/25 border-b border-white/10 flex gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                  {['ip a', 'ip r', 'sudo dhclient eth0', 'sudo ip addr add 192.168.40.25/24 dev eth0', 'ls -la', 'cat /etc/hosts', 'sudo systemctl status ssh', 'nslookup file.corp.local', 'ping 192.168.10.1', 'uname -a'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        runCmd(c);
                      }}
                      className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10.5px] whitespace-nowrap cursor-pointer"
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="flex-1 overflow-y-auto p-3 leading-relaxed">
                  <div className="text-white/55 mb-2">Simulated Bash Shell — type &quot;help&quot; for commands.</div>
                  {entries.map((e, i) => (
                    <div key={i} className="mb-1.5">
                      <div>
                        <span className="text-[#8AE234] font-bold">{e.prompt}</span>
                        <span>{e.cmd}</span>
                      </div>
                      {e.lines.length > 0 && (
                        <pre className={`whitespace-pre-wrap ${e.isError ? 'text-[#FF8A8A]' : 'text-white/90'}`}>
                          {e.lines.join('\n')}
                        </pre>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center">
                    <span className="text-[#8AE234] font-bold whitespace-pre shrink-0">{prompt}</span>
                    <input
                      ref={inputRef}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') runCmd(input);
                        else if (e.key === 'ArrowUp' && cmdHist.length) {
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
                      spellCheck={false}
                      autoComplete="off"
                      className="flex-1 bg-transparent border-none outline-none text-white"
                    />
                  </div>
                  <div ref={endRef} />
                </div>
              </div>
            )}

            {app === 'network' && primaryNic && (
              <div className="flex-1 p-5 overflow-y-auto space-y-4 text-[12.5px]">
                <h3 className="text-[15px] font-semibold">Network Interface ({primaryNic.name})</h3>
                <div className="grid grid-cols-2 gap-3 max-w-xl">
                  <label className="space-y-1">
                    <span className="text-white/70">IPv4 Address</span>
                    <input value={ip} onChange={(e) => setIp(e.target.value)} className="w-full px-2.5 py-1.5 rounded bg-black/30 border border-white/15 font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-white/70">Netmask</span>
                    <input value={mask} onChange={(e) => setMask(e.target.value)} className="w-full px-2.5 py-1.5 rounded bg-black/30 border border-white/15 font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-white/70">Default Gateway</span>
                    <input value={gw} onChange={(e) => setGw(e.target.value)} className="w-full px-2.5 py-1.5 rounded bg-black/30 border border-white/15 font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-white/70">DNS Nameserver</span>
                    <input value={dns} onChange={(e) => setDns(e.target.value)} className="w-full px-2.5 py-1.5 rounded bg-black/30 border border-white/15 font-mono" />
                  </label>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (ip && !isValidIPv4(ip)) return pushToast('Invalid IPv4 address.', 'error');
                      if (gw && !isValidIPv4(gw)) return pushToast('Invalid gateway.', 'error');
                      updateInterface(device.id, primaryNic.id, { ip: ip || undefined, cidr: ip ? maskToCidr(mask) : undefined, dhcpMode: 'Static' });
                      updateDevice(device.id, { defaultGateway: gw, dnsServer: dns });
                      pushToast(`Saved IPv4 config on ${primaryNic.name}`, 'success');
                    }}
                    className="px-4 py-1.5 rounded bg-[#E95420] hover:bg-[#d44717] text-white cursor-pointer"
                  >
                    Apply Netplan
                  </button>
                  <button
                    type="button"
                    onClick={() => updateInterface(device.id, primaryNic.id, { enabled: !primaryNic.enabled })}
                    className="px-4 py-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                  >
                    {primaryNic.enabled ? 'Set Link Down' : 'Set Link Up'}
                  </button>
                </div>
              </div>
            )}

            {app === 'services' && (
              <div className="flex-1 p-5 overflow-y-auto space-y-2 text-[12.5px]">
                <h3 className="text-[15px] font-semibold mb-3">Systemd Units</h3>
                {device.services.map((s) => (
                  <div key={s.name} className="flex items-center justify-between p-3 rounded bg-black/25 border border-white/10">
                    <div>
                      <div className="font-mono font-semibold">{s.name.toLowerCase()}.service</div>
                      <div className="text-[11px] text-white/60">{s.description} ({s.protocol}/{s.port})</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleService(device.id, s.name, !s.enabled)}
                      className={`px-3 py-1 rounded text-[11.5px] cursor-pointer ${s.enabled ? 'bg-emerald-600/80 text-white' : 'bg-white/10 text-white/70'}`}
                    >
                      {s.enabled ? 'active (running)' : 'inactive (dead)'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {app === 'files' && (
              <div className="flex-1 flex overflow-hidden text-[12px]">
                <div className="w-72 border-r border-white/10 p-3 overflow-y-auto space-y-1">
                  {Object.keys(linuxFs).sort().map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setSelectedFile(p);
                        setNewPath(p);
                        setNewContent(linuxFs[p]);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded font-mono truncate cursor-pointer ${selectedFile === p ? 'bg-[#E95420]' : 'hover:bg-white/10'}`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <div className="flex-1 p-4 flex flex-col gap-2">
                  <div className="flex gap-2">
                    <input value={newPath} onChange={(e) => setNewPath(e.target.value)} className="flex-1 px-2.5 py-1.5 rounded bg-black/30 border border-white/15 font-mono" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newPath.trim()) return;
                        patchDeviceOsProfile(device.id, { linuxFs: { ...linuxFs, [newPath.trim()]: newContent } });
                        setSelectedFile(newPath.trim());
                        pushToast(`Saved ${newPath.trim()}`, 'success');
                      }}
                      className="px-3 py-1 rounded bg-[#E95420] cursor-pointer"
                    >
                      Save
                    </button>
                    {selectedFile && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = { ...linuxFs };
                          delete next[selectedFile];
                          patchDeviceOsProfile(device.id, { linuxFs: next });
                          setSelectedFile('');
                        }}
                        className="px-3 py-1 rounded bg-rose-600/80 cursor-pointer"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  <textarea
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    className="flex-1 p-3 rounded bg-black/30 border border-white/15 font-mono outline-none resize-none"
                  />
                </div>
              </div>
            )}

            {app === 'users' && (
              <div className="flex-1 p-5 overflow-y-auto space-y-5 text-[12.5px]">
                <div className="space-y-2">
                  <h3 className="text-[15px] font-semibold">Local Users</h3>
                  <div className="flex gap-2 max-w-md">
                    <input value={newUser} onChange={(e) => setNewUser(e.target.value)} placeholder="new username" className="flex-1 px-2.5 py-1.5 rounded bg-black/30 border border-white/15 font-mono" />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = newUser.trim();
                        if (!clean) return;
                        const existing = device.osProfile?.linuxUsers || [
                          { username: 'root', uid: 0, groups: ['root'], home: '/root' },
                          { username: 'admin', uid: 1000, groups: ['admin', 'sudo'], home: '/home/admin' },
                        ];
                        if (!existing.some((u) => u.username === clean)) {
                          patchDeviceOsProfile(device.id, {
                            linuxUsers: [...existing, { username: clean, uid: 1000 + existing.length, groups: [clean], home: `/home/${clean}` }],
                          });
                        }
                        setNewUser('');
                        pushToast(`Added user ${clean}`, 'success');
                      }}
                      className="px-3 py-1 rounded bg-[#E95420] cursor-pointer"
                    >
                      useradd
                    </button>
                  </div>
                  <div className="space-y-1.5 max-w-2xl">
                    {(device.osProfile?.linuxUsers || [
                      { username: 'root', uid: 0, groups: ['root'], home: '/root' },
                      { username: 'admin', uid: 1000, groups: ['admin', 'sudo'], home: '/home/admin' },
                    ]).map((u) => {
                      const existing = device.osProfile?.linuxUsers || [
                        { username: 'root', uid: 0, groups: ['root'], home: '/root' },
                        { username: 'admin', uid: 1000, groups: ['admin', 'sudo'], home: '/home/admin' },
                      ];
                      const isEditing = editingLinuxUser === u.username;
                      return (
                        <div key={u.username} className="p-2.5 rounded bg-white/5 border border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                          {isEditing ? (
                            <div className="flex flex-1 flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-[#8AE234]">{u.username}</span>
                              <input
                                value={editLinuxGroups}
                                onChange={(e) => setEditLinuxGroups(e.target.value)}
                                placeholder="groups (comma-separated)"
                                className="px-2 py-1 rounded bg-black/40 border border-[#E95420] font-mono flex-1 min-w-[140px]"
                              />
                              <input
                                value={editLinuxHome}
                                onChange={(e) => setEditLinuxHome(e.target.value)}
                                placeholder="/home/user"
                                className="px-2 py-1 rounded bg-black/40 border border-[#E95420] font-mono w-40"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  patchDeviceOsProfile(device.id, {
                                    linuxUsers: existing.map((x) =>
                                      x.username === u.username
                                        ? {
                                            ...x,
                                            groups: editLinuxGroups.split(',').map((s) => s.trim()).filter(Boolean),
                                            home: editLinuxHome.trim() || x.home,
                                          }
                                        : x
                                    ),
                                  });
                                  setEditingLinuxUser(null);
                                  pushToast(`Updated user ${u.username}`, 'success');
                                }}
                                className="px-2.5 py-1 rounded bg-[#E95420] cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingLinuxUser(null)}
                                className="px-2.5 py-1 rounded bg-white/10 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="font-mono">
                                <span className="font-semibold text-white">{u.username}</span>
                                <span className="text-white/60"> (uid={u.uid}) · groups: {u.groups.join(', ')} · home: {u.home}</span>
                              </div>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingLinuxUser(u.username);
                                    setEditLinuxGroups(u.groups.join(', '));
                                    setEditLinuxHome(u.home);
                                  }}
                                  className="inline-flex items-center gap-1 text-sky-300 hover:text-white cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" /> Edit
                                </button>
                                {u.username !== 'root' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      patchDeviceOsProfile(device.id, {
                                        linuxUsers: existing.filter((x) => x.username !== u.username),
                                      });
                                      pushToast(`Deleted user ${u.username}`, 'info');
                                    }}
                                    className="text-rose-400 hover:underline cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-2">
                  <h3 className="text-[15px] font-semibold flex items-center gap-2"><Package className="w-4 h-4" /> Installed Packages</h3>
                  <div className="flex flex-wrap gap-2">
                    {(device.osProfile?.linuxPackages || ['openssh-server', 'curl', 'net-tools', 'dnsutils']).map((pkg) => (
                      <span key={pkg} className="px-2.5 py-1 rounded bg-emerald-900/50 border border-emerald-500/30 font-mono text-[11.5px]">{pkg}</span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {app === 'monitor' && (
              <div className="flex-1 p-5 overflow-y-auto grid grid-cols-3 gap-3 text-[12.5px] content-start">
                <div className="p-4 rounded bg-black/25 border border-white/10"><div className="text-white/60 text-[11px]">CPU Load</div><div className="text-[22px] font-semibold">0.14</div></div>
                <div className="p-4 rounded bg-black/25 border border-white/10"><div className="text-white/60 text-[11px]">Memory</div><div className="text-[22px] font-semibold">4.2 / 16 GiB</div></div>
                <div className="p-4 rounded bg-black/25 border border-white/10"><div className="text-white/60 text-[11px]">Disk /</div><div className="text-[22px] font-semibold">19%</div></div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
