import { useEffect, useRef, useState } from 'react';
import { Bell, Check, HardDrive, LayoutGrid, Network, Save, Trash2 } from 'lucide-react';
import type { AppTab } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { deriveDeviceStatus, evaluateCableStatus } from '../../engine/topologyEngine';

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'topology', label: 'Topology' },
  { id: 'rack', label: 'Rack View' },
  { id: 'labs', label: 'Labs' },
  { id: 'browser', label: 'Browser' },
  { id: 'troubleshoot', label: 'Troubleshoot' },
  { id: 'capture', label: 'Capture' },
  { id: 'docs', label: 'Docs' },
];

export function TopBar() {
  const {
    activeTab,
    setActiveTab,
    project,
    isDirty,
    events,
    unreadCount,
    markNotificationsRead,
    clearEvents,
    saveCurrentProject,
    renameProject,
    setLabOpened,
    osImages,
    setOsManagerOpen,
  } = useNetworkStore();

  const [notifOpen, setNotifOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(project.name);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftName(project.name);
  }, [project.name]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const onlineCount = project.devices.filter(
    (d) => deriveDeviceStatus(d, project.devices, project.cables) === 'online'
  ).length;
  const activeLinksCount = project.cables.filter(
    (c) => evaluateCableStatus(c, project.devices).up
  ).length;
  const totalLinks = project.cables.length;
  const isHealthy = onlineCount > 0 && activeLinksCount === totalLinks;

  const commitName = () => {
    setEditingName(false);
    if (draftName.trim() && draftName.trim() !== project.name) {
      renameProject(draftName.trim());
    } else {
      setDraftName(project.name);
    }
  };

  return (
    <header className="h-14 bg-[#111827] border-b border-[#29374A] px-4 flex items-center justify-between gap-4 shrink-0 z-30">
      {/* Left: Logo + App Title + Project Name */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        <button
          type="button"
          onClick={() => setLabOpened(false)}
          title="Back to Lab Hub"
          className="w-8 h-8 rounded-md bg-[#2585F5]/15 hover:bg-[#2585F5]/25 border border-[#2585F5]/40 flex items-center justify-center text-[#2585F5] shrink-0 cursor-pointer transition-colors"
        >
          <Network className="w-4 h-4" />
        </button>
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-[#E5E7EB] whitespace-nowrap tracking-tight">
              Corporate Network Lab Simulator
            </span>
            <button
              type="button"
              onClick={() => setLabOpened(false)}
              title="All Labs Hub"
              className="hidden xl:inline-flex items-center gap-1 text-[10.5px] text-[#94A3B8] hover:text-[#E5E7EB] px-1.5 py-0.5 rounded hover:bg-[#1B2638] cursor-pointer"
            >
              <LayoutGrid className="w-3 h-3" />
              Hub
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[#94A3B8] min-w-0">
            {editingName ? (
              <input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitName();
                  if (e.key === 'Escape') {
                    setDraftName(project.name);
                    setEditingName(false);
                  }
                }}
                autoFocus
                className="bg-[#0B1120] border border-[#2585F5] rounded px-1.5 py-0.5 text-[11px] text-[#E5E7EB] outline-none w-44"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingName(true)}
                title="Click to rename project"
                className="hover:text-[#E5E7EB] truncate max-w-[190px] text-left transition-colors"
              >
                {project.name}
              </button>
            )}
            {isDirty && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#F59E0B] whitespace-nowrap">Unsaved</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Center: Primary Navigation Tabs */}
      <nav
        aria-label="Primary workspace views"
        className="flex items-center gap-0.5 overflow-x-auto no-scrollbar h-full"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative h-full px-3 text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer flex items-center ${
                active ? 'text-[#E5E7EB]' : 'text-[#94A3B8] hover:text-[#E5E7EB]'
              }`}
            >
              {tab.label}
              {active && (
                <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#2585F5] rounded-t" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Simulation Indicator + Notifications + Save Lab */}
      <div className="flex items-center gap-3 shrink-0">
        <div
          className="hidden lg:flex items-center gap-2 text-[11.5px] text-[#94A3B8] whitespace-nowrap tabular-nums pr-1"
          title="Live simulation state derived from powered devices and operational cables"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isHealthy ? 'bg-[#22C55E]' : onlineCount > 0 ? 'bg-[#F59E0B]' : 'bg-[#EF4444]'
            }`}
          />
          <span className="text-[#E5E7EB] font-medium">
            {onlineCount}/{project.devices.length}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {activeLinksCount}/{totalLinks} links
          </span>
        </div>

        {/* Notifications */}
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => {
              const next = !notifOpen;
              setNotifOpen(next);
              if (next) markNotificationsRead();
            }}
            aria-label="Notifications"
            className="relative w-8 h-8 rounded-md flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] transition-colors cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-[#EF4444] text-white text-[9px] font-semibold flex items-center justify-center tabular-nums">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-[#1B2638] border border-[#29374A] rounded-lg shadow-2xl overflow-hidden z-50">
              <div className="px-3 py-2 border-b border-[#29374A] flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#E5E7EB]">
                  Simulation Events
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={clearEvents}
                    className="text-[11px] text-[#94A3B8] hover:text-[#EF4444] flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Clear
                  </button>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[#29374A]/60">
                {events.length === 0 ? (
                  <div className="px-3 py-6 text-center text-[12px] text-[#94A3B8]">
                    No simulation events recorded.
                  </div>
                ) : (
                  events.slice(0, 20).map((evt) => (
                    <div key={evt.id} className="px-3 py-2 hover:bg-[#212E44]/70">
                      <div className="flex items-center justify-between text-[10.5px] text-[#94A3B8] font-mono tabular-nums">
                        <span
                          className={
                            evt.severity === 'error'
                              ? 'text-[#EF4444]'
                              : evt.severity === 'warning'
                              ? 'text-[#F59E0B]'
                              : evt.severity === 'success'
                              ? 'text-[#22C55E]'
                              : 'text-[#60A5FA]'
                          }
                        >
                          {evt.protocol}
                        </span>
                        <span>{evt.timestamp}</span>
                      </div>
                      <p className="text-[12px] text-[#E5E7EB] mt-0.5 leading-snug">
                        {evt.summary}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOsManagerOpen(true)}
          title="Upload and manage custom OS images, bundles, and device configs"
          className="h-8 px-2.5 rounded-md bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#E5E7EB] text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <HardDrive className="w-3.5 h-3.5 text-[#60A5FA]" />
          <span className="hidden md:inline">OS Images</span>
          {osImages.length > 0 && (
            <span className="text-[10.5px] font-mono text-[#60A5FA] tabular-nums">
              {osImages.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => void saveCurrentProject()}
          className="h-8 px-3 rounded-md bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          {isDirty ? <Save className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
          Save Lab
        </button>
      </div>
    </header>
  );
}
