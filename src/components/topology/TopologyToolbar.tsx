import { useRef, useState } from 'react';
import {
  Activity,
  Cable,
  Download,
  FolderOpen,
  Grid3X3,
  Image as ImageIcon,
  Magnet,
  Map,
  Maximize2,
  PanelLeft,
  Redo2,
  Search,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  exportProjectJson,
  exportTopologyPng,
  parseImportedProjectJson,
} from '../../engine/persistenceEngine';

interface TopologyToolbarProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitToScreen: () => void;
  onFocusDevice: (deviceId: string) => void;
}

export function TopologyToolbar({
  zoom,
  onZoomIn,
  onZoomOut,
  onFitToScreen,
  onFocusDevice,
}: TopologyToolbarProps) {
  const {
    project,
    preferences,
    updatePreferences,
    past,
    future,
    undo,
    redo,
    cablingMode,
    toggleCablingMode,
    selectedDeviceId,
    selectedCableId,
    deleteSelected,
    setProjectsModalOpen,
    loadProject,
    pushToast,
    setHighlightedDevice,
  } = useNetworkStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const matches = searchQuery.trim()
    ? project.devices.filter((d) => {
        const q = searchQuery.toLowerCase();
        return (
          d.hostname.toLowerCase().includes(q) ||
          d.displayName.toLowerCase().includes(q) ||
          d.model.toLowerCase().includes(q) ||
          d.interfaces.some((i) => i.ip?.includes(q))
        );
      })
    : project.devices.slice(0, 8);

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseImportedProjectJson(String(reader.result));
        loadProject(parsed);
        pushToast(`Imported "${parsed.name}"`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Invalid JSON file', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const canDelete = Boolean(selectedDeviceId || selectedCableId);

  const iconBtn = (active = false, danger = false) =>
    `h-7 px-2 rounded flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
      danger
        ? 'text-[#EF4444] hover:bg-[#EF4444]/15'
        : active
        ? 'bg-[#2585F5]/20 text-[#60A5FA] border border-[#2585F5]/40'
        : 'text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] border border-transparent'
    }`;

  return (
    <div className="h-11 bg-[#111827] border-b border-[#29374A] px-2.5 flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar z-20">
      {/* Left group: Library, Undo/Redo, Canvas Toggles */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => updatePreferences({ libraryOpen: !preferences.libraryOpen })}
          title="Toggle Device Library"
          className={iconBtn(preferences.libraryOpen)}
        >
          <PanelLeft className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Library</span>
        </button>

        <div className="w-px h-5 bg-[#29374A] mx-1" />

        <button
          type="button"
          onClick={undo}
          disabled={past.length === 0}
          title="Undo"
          aria-label="Undo"
          className={iconBtn()}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={redo}
          disabled={future.length === 0}
          title="Redo"
          aria-label="Redo"
          className={iconBtn()}
        >
          <Redo2 className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-5 bg-[#29374A] mx-1" />

        <button
          type="button"
          onClick={() => updatePreferences({ showGrid: !preferences.showGrid })}
          title="Toggle Grid"
          className={iconBtn(preferences.showGrid)}
        >
          <Grid3X3 className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Grid</span>
        </button>
        <button
          type="button"
          onClick={() => updatePreferences({ snapToGrid: !preferences.snapToGrid })}
          title="Snap to Grid"
          className={iconBtn(preferences.snapToGrid)}
        >
          <Magnet className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Snap</span>
        </button>
        <button
          type="button"
          onClick={() =>
            updatePreferences({ showTrafficAnimation: !preferences.showTrafficAnimation })
          }
          title="Toggle Traffic Animation"
          className={iconBtn(preferences.showTrafficAnimation)}
        >
          <Activity className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Traffic</span>
        </button>
        <button
          type="button"
          onClick={() => updatePreferences({ showMinimap: !preferences.showMinimap })}
          title="Toggle Minimap"
          className={iconBtn(preferences.showMinimap)}
        >
          <Map className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-5 bg-[#29374A] mx-1" />

        <button
          type="button"
          onClick={onZoomOut}
          title="Zoom Out"
          aria-label="Zoom Out"
          className={iconBtn()}
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="text-[11px] font-mono tabular-nums text-[#E5E7EB] w-10 text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={onZoomIn}
          title="Zoom In"
          aria-label="Zoom In"
          className={iconBtn()}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onFitToScreen}
          title="Fit to Screen"
          className={iconBtn()}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Right group: Search/Highlight, Draw Cable, Delete, Projects, Import/Export */}
      <div className="flex items-center gap-1 shrink-0">
        {/* Device Search & Highlight */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            title="Search & Highlight Device"
            className={iconBtn(searchOpen)}
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Find</span>
          </button>
          {searchOpen && (
            <div className="absolute right-0 mt-1.5 w-64 bg-[#1B2638] border border-[#29374A] rounded-lg shadow-2xl p-2 z-50">
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Hostname, model, or IP..."
                className="w-full h-7 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
              />
              <div className="mt-1.5 max-h-52 overflow-y-auto space-y-0.5">
                {matches.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setHighlightedDevice(d.id);
                      onFocusDevice(d.id);
                      setSearchOpen(false);
                      setSearchQuery('');
                      setTimeout(() => setHighlightedDevice(null), 3200);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-[#2585F5]/15 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="text-[12px] text-[#E5E7EB] truncate">{d.hostname}</span>
                    <span className="text-[10.5px] font-mono text-[#94A3B8] shrink-0">
                      {d.interfaces.find((i) => i.ip)?.ip || d.category}
                    </span>
                  </button>
                ))}
                {matches.length === 0 && (
                  <div className="py-3 text-center text-[11.5px] text-[#94A3B8]">
                    No matching devices.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => toggleCablingMode()}
          className={`h-7 px-2.5 rounded flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            cablingMode
              ? 'bg-[#2585F5] text-white'
              : 'bg-[#1B2638] text-[#E5E7EB] border border-[#29374A] hover:border-[#2585F5]'
          }`}
        >
          <Cable className="w-3.5 h-3.5" />
          {cablingMode ? 'Exit Cable Mode' : 'Draw Cable'}
        </button>

        <button
          type="button"
          onClick={deleteSelected}
          disabled={!canDelete}
          title="Delete Selected Device or Cable"
          className={iconBtn(false, canDelete)}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-5 bg-[#29374A] mx-1" />

        <button
          type="button"
          onClick={() => setProjectsModalOpen(true)}
          className={iconBtn()}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Projects</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportJson}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Import JSON"
          className={iconBtn()}
        >
          <Upload className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Import</span>
        </button>
        <button
          type="button"
          onClick={() => {
            exportProjectJson(project);
            pushToast('Exported project JSON', 'success');
          }}
          title="Export JSON"
          className={iconBtn()}
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">JSON</span>
        </button>
        <button
          type="button"
          onClick={() => {
            exportTopologyPng(project.name, project.devices, project.cables);
            pushToast('Exported topology PNG', 'success');
          }}
          title="Export PNG"
          className={iconBtn()}
        >
          <ImageIcon className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">PNG</span>
        </button>
      </div>
    </div>
  );
}
