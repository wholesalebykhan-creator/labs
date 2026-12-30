import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { DEVICE_TEMPLATES } from '../../data/deviceTemplates';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  deriveDeviceStatus,
  evaluateCableStatus,
  getCableColor,
  getCableLabel,
  getPrimaryIp,
  getTopologyBounds,
} from '../../engine/topologyEngine';
import { DeviceIcon, getCategoryAccent } from '../icons/DeviceIcon';
import { TopologyToolbar } from './TopologyToolbar';
import { DeviceLibrary } from './DeviceLibrary';
import { CableModal } from './CableModal';
import type { Device, DeviceTemplate } from '../../types/network';
import { getDeviceOsLaunchMode } from '../../engine/osLaunch';

const NODE_W = 176;
const NODE_H = 88;
const GRID_STEP = 24;

export function TopologyCanvas() {
  const {
    project,
    preferences,
    selectedDeviceId,
    selectedCableId,
    highlightedDeviceId,
    cablingMode,
    cablingSourceId,
    setSelectedDevice,
    setSelectedCable,
    selectCablingDevice,
    toggleCablingMode,
    moveDevice,
    addDeviceFromTemplate,
    deleteCable,
    deleteSelected,
    openOsDesktop,
    openDeviceInBrowser,
    osImages,
    createDeviceFromOsImage,
  } = useNetworkStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 30, y: 20 });

  // Panning / dragging refs
  const panState = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const dragNode = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const fitToScreen = useCallback(() => {
    const el = containerRef.current;
    if (!el || project.devices.length === 0) return;
    const rect = el.getBoundingClientRect();
    const bounds = getTopologyBounds(project.devices);
    const pad = 64;
    const scaleX = (rect.width - pad * 2) / bounds.width;
    const scaleY = (rect.height - pad * 2) / bounds.height;
    const nextZoom = Math.max(0.35, Math.min(1.25, Number(Math.min(scaleX, scaleY).toFixed(2))));
    const nextX = (rect.width - bounds.width * nextZoom) / 2 - bounds.minX * nextZoom;
    const nextY = (rect.height - bounds.height * nextZoom) / 2 - bounds.minY * nextZoom;
    setZoom(nextZoom);
    setPan({ x: nextX, y: nextY });
  }, [project.devices]);

  // Fit on first mount
  useEffect(() => {
    const timer = setTimeout(() => fitToScreen(), 60);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // Delete key shortcut when canvas focused
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape' && cablingMode) {
        toggleCablingMode(false);
      } else if (e.key === 'Delete') {
        deleteSelected();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cablingMode, toggleCablingMode, deleteSelected]);

  const focusDevice = useCallback(
    (deviceId: string) => {
      const dev = project.devices.find((d) => d.id === deviceId);
      const el = containerRef.current;
      if (!dev || !el) return;
      const rect = el.getBoundingClientRect();
      setSelectedDevice(deviceId);
      setPan({
        x: rect.width / 2 - (dev.position.x + NODE_W / 2) * zoom,
        y: rect.height / 2 - (dev.position.y + NODE_H / 2) * zoom,
      });
    },
    [project.devices, zoom, setSelectedDevice]
  );

  const handleAddTemplateClick = (template: DeviceTemplate) => {
    const el = containerRef.current;
    const cx = el ? (el.clientWidth / 2 - pan.x) / zoom - NODE_W / 2 : 300;
    const cy = el ? (el.clientHeight / 2 - pan.y) / zoom - NODE_H / 2 : 200;
    const jitter = (project.devices.length % 5) * 28;
    const posX = Math.round((cx + jitter) / GRID_STEP) * GRID_STEP;
    const posY = Math.round((cy + jitter) / GRID_STEP) * GRID_STEP;
    addDeviceFromTemplate(template, { x: posX, y: posY });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let x = (e.clientX - rect.left - pan.x) / zoom - NODE_W / 2;
    let y = (e.clientY - rect.top - pan.y) / zoom - NODE_H / 2;
    if (preferences.snapToGrid) {
      x = Math.round(x / GRID_STEP) * GRID_STEP;
      y = Math.round(y / GRID_STEP) * GRID_STEP;
    }

    const customOsId = e.dataTransfer.getData('application/x-corpnet-custom-os');
    if (customOsId) {
      const img = osImages.find((item) => item.id === customOsId);
      if (img) {
        createDeviceFromOsImage(img, {
          position: { x, y },
          openImmediately: img.kind === 'html',
        });
      }
      return;
    }

    const templateId = e.dataTransfer.getData('application/x-corpnet-template');
    if (!templateId) return;
    const tpl = DEVICE_TEMPLATES.find((t) => t.templateId === templateId);
    if (!tpl) return;
    addDeviceFromTemplate(tpl, { x: Math.round(x), y: Math.round(y) });
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      const nextZoom = Math.max(0.3, Math.min(2, Number((zoom + delta).toFixed(2))));
      const ratio = nextZoom / zoom;
      setPan({
        x: mx - (mx - pan.x) * ratio,
        y: my - (my - pan.y) * ratio,
      });
      setZoom(nextZoom);
    }
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // Click on empty background
    if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === 'true') {
      setSelectedDevice(null);
      setSelectedCable(null);
      panState.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (dragNode.current) {
      const d = dragNode.current;
      const dx = (e.clientX - d.startX) / zoom;
      const dy = (e.clientY - d.startY) / zoom;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) d.moved = true;
      let nextX = d.origX + dx;
      let nextY = d.origY + dy;
      if (preferences.snapToGrid) {
        nextX = Math.round(nextX / GRID_STEP) * GRID_STEP;
        nextY = Math.round(nextY / GRID_STEP) * GRID_STEP;
      }
      moveDevice(d.id, { x: Math.round(nextX), y: Math.round(nextY) }, false);
      return;
    }
    if (panState.current?.active) {
      const p = panState.current;
      setPan({
        x: p.origX + (e.clientX - p.startX),
        y: p.origY + (e.clientY - p.startY),
      });
    }
  };

  const handleMouseUp = () => {
    dragNode.current = null;
    panState.current = null;
  };

  const deviceMap = useMemo(() => {
    const m = new Map<string, Device>();
    for (const d of project.devices) m.set(d.id, d);
    return m;
  }, [project.devices]);

  const selectedCable = useMemo(
    () => project.cables.find((c) => c.id === selectedCableId) || null,
    [project.cables, selectedCableId]
  );

  // Minimap metrics
  const minimapBounds = useMemo(() => getTopologyBounds(project.devices), [project.devices]);
  const miniW = 164;
  const miniH = 104;
  const miniScale = Math.min((miniW - 16) / minimapBounds.width, (miniH - 16) / minimapBounds.height);

  return (
    <div className="flex flex-col flex-1 min-w-0 h-full overflow-hidden">
      <TopologyToolbar
        zoom={zoom}
        onZoomIn={() => setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(2))))}
        onZoomOut={() => setZoom((z) => Math.max(0.3, Number((z - 0.1).toFixed(2))))}
        onFitToScreen={fitToScreen}
        onFocusDevice={focusDevice}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        <DeviceLibrary onAddTemplate={handleAddTemplateClick} />

        {/* Main interactive canvas */}
        <div
          ref={containerRef}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={handleDrop}
          onWheel={handleWheel}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          className={`flex-1 relative overflow-hidden bg-[#0B1120] select-none ${
            cablingMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
          }`}
          style={{
            backgroundImage: preferences.showGrid
              ? `radial-gradient(#29374A 1px, transparent 1px)`
              : undefined,
            backgroundSize: preferences.showGrid
              ? `${GRID_STEP * zoom}px ${GRID_STEP * zoom}px`
              : undefined,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
          data-canvas-bg="true"
        >
          {/* Cabling mode banner */}
          {cablingMode && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-md bg-[#1B2638] border border-[#2585F5] text-[12px] text-[#E5E7EB] shadow-lg flex items-center gap-2.5">
              <span>
                {cablingSourceId
                  ? `Source: ${deviceMap.get(cablingSourceId)?.hostname} — now click destination device`
                  : 'Cable Mode: Click the first device to start a physical link'}
              </span>
              <button
                type="button"
                onClick={() => toggleCablingMode(false)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Selected cable bar */}
          {selectedCable && (() => {
            const src = deviceMap.get(selectedCable.sourceDeviceId);
            const dst = deviceMap.get(selectedCable.targetDeviceId);
            const srcIf = src?.interfaces.find((i) => i.id === selectedCable.sourceInterfaceId);
            const dstIf = dst?.interfaces.find((i) => i.id === selectedCable.targetInterfaceId);
            const link = evaluateCableStatus(selectedCable, project.devices);
            return (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3.5 py-2 rounded-md bg-[#1B2638] border border-[#29374A] shadow-xl flex items-center gap-3 text-[12px]">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: link.up ? getCableColor(selectedCable.type) : '#64748B' }}
                />
                <span className="font-medium text-[#E5E7EB] whitespace-nowrap">
                  {src?.hostname}:{srcIf?.name}
                </span>
                <span className="text-[#64748B]">↔</span>
                <span className="font-medium text-[#E5E7EB] whitespace-nowrap">
                  {dst?.hostname}:{dstIf?.name}
                </span>
                <span className="text-[#94A3B8] hidden sm:inline">
                  · {getCableLabel(selectedCable.type)} · {link.reason}
                </span>
                <button
                  type="button"
                  onClick={() => deleteCable(selectedCable.id)}
                  className="ml-1 px-2 py-1 rounded bg-[#EF4444]/15 hover:bg-[#EF4444]/25 text-[#FCA5A5] text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  Disconnect
                </button>
              </div>
            );
          })()}

          {/* Transformed world layer */}
          <div
            data-canvas-bg="true"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
            }}
          >
            {/* SVG Cables Layer */}
            <svg
              width={4000}
              height={3000}
              className="overflow-visible"
              style={{ position: 'absolute', left: -1000, top: -1000, pointerEvents: 'none' }}
            >
              <g transform="translate(1000, 1000)">
                {project.cables.map((cable) => {
                  const src = deviceMap.get(cable.sourceDeviceId);
                  const dst = deviceMap.get(cable.targetDeviceId);
                  if (!src || !dst) return null;
                  const x1 = src.position.x + NODE_W / 2;
                  const y1 = src.position.y + NODE_H / 2;
                  const x2 = dst.position.x + NODE_W / 2;
                  const y2 = dst.position.y + NODE_H / 2;
                  const dx = Math.abs(x2 - x1);
                  const dy = Math.abs(y2 - y1);
                  const horizontal = dx >= dy;
                  const d = horizontal
                    ? `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`
                    : `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`;

                  const link = evaluateCableStatus(cable, project.devices);
                  const isSelected = selectedCableId === cable.id;
                  const color = !link.up
                    ? '#475569'
                    : !link.vlanCompatible
                    ? '#F59E0B'
                    : getCableColor(cable.type);
                  const dashed = cable.type === 'power' || cable.type === 'vpn' || !link.up;
                  const showAnim =
                    preferences.showTrafficAnimation && link.up && cable.type !== 'power';

                  return (
                    <g key={cable.id} style={{ pointerEvents: 'stroke', cursor: 'pointer' }}>
                      {/* Wide invisible click hitbox */}
                      <path
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCable(cable.id);
                        }}
                      />
                      {/* Highlight halo when selected */}
                      {isSelected && (
                        <path
                          d={d}
                          fill="none"
                          stroke="#2585F5"
                          strokeWidth={7}
                          strokeOpacity={0.35}
                        />
                      )}
                      {/* Base cable path */}
                      <path
                        d={d}
                        fill="none"
                        stroke={color}
                        strokeWidth={cable.type === 'fiber' ? 2.6 : 2}
                        strokeDasharray={dashed ? '7 5' : undefined}
                        strokeOpacity={link.up ? 0.92 : 0.6}
                      />
                      {/* Animated traffic dashes/dots on active links */}
                      {showAnim && (
                        <path
                          d={d}
                          fill="none"
                          stroke="#E5E7EB"
                          strokeWidth={2}
                          strokeDasharray="3 29"
                          strokeLinecap="round"
                          strokeOpacity={0.85}
                          className="animate-traffic"
                        />
                      )}
                      {/* Optional midpoint label */}
                      {cable.label && (
                        <g transform={`translate(${(x1 + x2) / 2}, ${(y1 + y2) / 2})`}>
                          <rect
                            x={-28}
                            y={-9}
                            width={56}
                            height={16}
                            rx={3}
                            fill="#0B1120"
                            fillOpacity={0.92}
                            stroke="#29374A"
                            strokeWidth={0.75}
                          />
                          <text
                            textAnchor="middle"
                            y={2.5}
                            fontSize={9}
                            fill="#94A3B8"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {cable.label.slice(0, 10)}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Device Nodes Layer */}
            {project.devices.map((device) => {
              const status = deriveDeviceStatus(device, project.devices, project.cables);
              const isSelected = selectedDeviceId === device.id;
              const isCableSrc = cablingSourceId === device.id;
              const isHighlighted = highlightedDeviceId === device.id;
              const primaryIp = getPrimaryIp(device);
              const statusColor =
                status === 'online'
                  ? '#22C55E'
                  : status === 'offline'
                  ? '#EF4444'
                  : status === 'warning'
                  ? '#F59E0B'
                  : '#64748B';

              return (
                <div
                  key={device.id}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    if (cablingMode) {
                      selectCablingDevice(device.id);
                      return;
                    }
                    setSelectedDevice(device.id);
                    dragNode.current = {
                      id: device.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: device.position.x,
                      origY: device.position.y,
                      moved: false,
                    };
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (cablingMode) return;
                    const mode = getDeviceOsLaunchMode(device);
                    if (mode === 'windows' || mode === 'linux' || mode === 'switch' || mode === 'html') {
                      openOsDesktop(device.id);
                    } else {
                      openDeviceInBrowser(device.id);
                    }
                  }}
                  title={`${device.hostname} (${device.model}) — Double-click to open ${getDeviceOsLaunchMode(device) === 'html' ? 'Uploaded HTML Design' : getDeviceOsLaunchMode(device) === 'windows' ? 'Windows Desktop' : getDeviceOsLaunchMode(device) === 'linux' ? 'Linux Desktop' : getDeviceOsLaunchMode(device) === 'switch' ? 'Switch Management GUI' : 'Web GUI'}`}
                  style={{
                    position: 'absolute',
                    left: device.position.x,
                    top: device.position.y,
                    width: NODE_W,
                    height: NODE_H,
                    pointerEvents: 'auto',
                  }}
                  className={`rounded-lg bg-[#1B2638] border px-3 py-2.5 flex flex-col justify-between transition-shadow cursor-pointer ${
                    isHighlighted
                      ? 'border-[#2585F5] ring-2 ring-[#2585F5]/60 shadow-[0_0_24px_rgba(37,133,245,0.35)]'
                      : isCableSrc
                      ? 'border-[#22C55E] ring-2 ring-[#22C55E]/40'
                      : isSelected
                      ? 'border-[#2585F5] ring-1 ring-[#2585F5]/40'
                      : 'border-[#29374A] hover:border-[#3B4E68]'
                  }`}
                >
                  {/* Top row: Icon + Hostname + Status Indicator */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${getCategoryAccent(
                          device.category
                        )}`}
                      >
                        <DeviceIcon category={device.category} className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 leading-tight">
                        <div className="text-[12px] font-semibold text-[#E5E7EB] truncate">
                          {device.hostname}
                        </div>
                        <div className="text-[10px] text-[#94A3B8] truncate">
                          {device.osProfile?.customOs ? `OS: ${device.osProfile.customOs.name}` : device.model}
                        </div>
                      </div>
                    </div>
                    <span
                      title={`Status: ${status}`}
                      className="w-2.5 h-2.5 rounded-full shrink-0 mt-0.5 border border-[#0B1120]"
                      style={{ backgroundColor: statusColor }}
                    />
                  </div>

                  {/* Bottom row: IP + interface count */}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#29374A]/60 text-[10.5px]">
                    <span className="font-mono text-[#60A5FA] truncate tabular-nums">
                      {primaryIp}
                    </span>
                    <span className="text-[#94A3B8] whitespace-nowrap tabular-nums">
                      {device.osProfile?.customOs ? 'Custom' : `${device.interfaces.length}p`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Cable Legend */}
          <div className="absolute bottom-3 left-3 bg-[#111827]/90 border border-[#29374A] rounded-md px-2.5 py-2 text-[10.5px] text-[#94A3B8] flex flex-wrap items-center gap-x-3 gap-y-1 pointer-events-none">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-[#2585F5]" /> LAN
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-[#F59E0B]" /> WAN
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-[#A855F7]" /> Fibre
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t border-dashed border-[#F97316]" /> Power
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t border-dashed border-[#22C55E]" /> VPN
            </span>
          </div>

          {/* Minimap */}
          {preferences.showMinimap && project.devices.length > 0 && (
            <div
              className="absolute bottom-3 right-3 bg-[#111827]/92 border border-[#29374A] rounded-md p-1.5 shadow-lg overflow-hidden"
              style={{ width: miniW, height: miniH }}
            >
              <svg width={miniW - 12} height={miniH - 12}>
                <g
                  transform={`translate(${4 - minimapBounds.minX * miniScale}, ${
                    4 - minimapBounds.minY * miniScale
                  }) scale(${miniScale})`}
                >
                  {project.cables.map((c) => {
                    const s = deviceMap.get(c.sourceDeviceId);
                    const t = deviceMap.get(c.targetDeviceId);
                    if (!s || !t) return null;
                    return (
                      <line
                        key={c.id}
                        x1={s.position.x + NODE_W / 2}
                        y1={s.position.y + NODE_H / 2}
                        x2={t.position.x + NODE_W / 2}
                        y2={t.position.y + NODE_H / 2}
                        stroke={getCableColor(c.type)}
                        strokeWidth={2 / Math.max(0.05, miniScale)}
                        strokeOpacity={0.55}
                      />
                    );
                  })}
                  {project.devices.map((d) => {
                    const st = deriveDeviceStatus(d, project.devices, project.cables);
                    return (
                      <rect
                        key={d.id}
                        x={d.position.x}
                        y={d.position.y}
                        width={NODE_W}
                        height={NODE_H}
                        rx={12}
                        fill={
                          selectedDeviceId === d.id
                            ? '#2585F5'
                            : st === 'online'
                            ? '#22C55E'
                            : st === 'offline'
                            ? '#EF4444'
                            : '#F59E0B'
                        }
                        onClick={() => focusDevice(d.id)}
                        style={{ cursor: 'pointer' }}
                      />
                    );
                  })}
                </g>
              </svg>
            </div>
          )}
        </div>
      </div>

      <CableModal />
    </div>
  );
}
