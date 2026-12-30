import { useEffect, useState } from 'react';
import {
  HardDrive,
  Laptop,
  Network,
  Server,
  Shield,
  Upload,
  X,
} from 'lucide-react';
import type { DeviceCategory, DeviceLibrarySection } from '../../types/network';
import {
  DEVICE_LIBRARY_SECTIONS,
  detectPresetFromFilename,
  extractHtmlTitle,
  formatBytes,
  getFileExtension,
  inferLibrarySectionFromPreset,
} from '../../engine/customOsEngine';
import { DeviceIcon, getCategoryAccent } from '../icons/DeviceIcon';

const SECTION_ICONS: Record<DeviceLibrarySection, typeof Server> = {
  endpoints: Laptop,
  servers: Server,
  network: Network,
  security: Shield,
  infra: HardDrive,
};

export interface SectionSelectionResult {
  name: string;
  section: DeviceLibrarySection;
  category: DeviceCategory;
  presetId: string;
  placeOnCanvasNow: boolean;
}

export function SelectDeviceSectionModal({
  file,
  onConfirm,
  onCancel,
}: {
  file: File | null;
  onConfirm: (result: SectionSelectionResult) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [section, setSection] = useState<DeviceLibrarySection>('servers');
  const [category, setCategory] = useState<DeviceCategory>('Server');
  const [presetId, setPresetId] = useState('html');
  const [placeOnCanvasNow, setPlaceOnCanvasNow] = useState(true);

  useEffect(() => {
    if (!file) return;
    const ext = getFileExtension(file.name);
    const detected = detectPresetFromFilename(file.name);
    setName(detected.suggestedName);
    setPresetId(ext === '.html' || ext === '.htm' ? 'html' : detected.preset.id);
    const inferred = inferLibrarySectionFromPreset(detected.preset.id);
    setSection(inferred.section);
    setCategory(inferred.category);
    setPlaceOnCanvasNow(true);

    if (ext === '.html' || ext === '.htm') {
      void file.text().then((txt) => {
        const title = extractHtmlTitle(txt);
        if (title) setName(title);
      }).catch(() => {});
    }
  }, [file]);

  if (!file) return null;

  const activeSectionMeta =
    DEVICE_LIBRARY_SECTIONS.find((s) => s.id === section) || DEVICE_LIBRARY_SECTIONS[1];

  const handleSelectSection = (nextSection: DeviceLibrarySection) => {
    setSection(nextSection);
    const meta = DEVICE_LIBRARY_SECTIONS.find((s) => s.id === nextSection);
    if (meta && !meta.categories.includes(category)) {
      setCategory(meta.defaultCategory);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#111827] border border-[#29374A] rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-[#0F172A] border-b border-[#29374A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-md bg-[#2585F5]/15 border border-[#2585F5]/40 flex items-center justify-center text-[#60A5FA] shrink-0">
              <Upload className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[13.5px] font-semibold text-[#E5E7EB]">
                Add Uploaded Device to Library
              </h3>
              <p className="text-[11px] font-mono text-[#94A3B8] truncate">
                {file.name} · {formatBytes(file.size)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-7 h-7 rounded hover:bg-[#1B2638] text-[#94A3B8] hover:text-white flex items-center justify-center cursor-pointer"
            aria-label="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          {/* Device name */}
          <label className="block space-y-1">
            <span className="text-[11.5px] font-medium text-[#CBD5E1]">Device Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Custom Router Panel"
              className="w-full h-9 px-3 rounded-md bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12.5px] text-[#E5E7EB] outline-none"
            />
          </label>

          {/* Section Picker */}
          <div className="space-y-2">
            <div className="text-[11.5px] font-medium text-[#CBD5E1]">
              Which section should this device be added to?
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DEVICE_LIBRARY_SECTIONS.map((sec) => {
                const Icon = SECTION_ICONS[sec.id];
                const active = section === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => handleSelectSection(sec.id)}
                    className={`p-2.5 rounded-lg border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2585F5]/15 border-[#2585F5] ring-1 ring-[#2585F5]/40'
                        : 'bg-[#1B2638] border-[#29374A] hover:border-[#3B4E68]'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                        active ? 'bg-[#2585F5] text-white' : 'bg-[#0B1120] text-[#94A3B8]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[#E5E7EB] truncate">
                        {sec.label}
                      </div>
                      <div className="text-[10px] text-[#94A3B8] truncate">{sec.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Exact Device Category / Icon */}
          <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-[#0B1120] border border-[#29374A]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${getCategoryAccent(category)}`}>
                <DeviceIcon category={category} className="w-3.5 h-3.5" />
              </div>
              <span className="text-[12px] text-[#CBD5E1]">Device Type / Icon</span>
            </div>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as DeviceCategory)}
              className="h-8 px-2.5 rounded bg-[#1B2638] border border-[#29374A] text-[12px] text-[#E5E7EB] outline-none focus:border-[#2585F5]"
            >
              {activeSectionMeta.categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Place on canvas toggle */}
          <label className="flex items-center gap-2 text-[12px] text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={placeOnCanvasNow}
              onChange={(e) => setPlaceOnCanvasNow(e.target.checked)}
              className="accent-[#2585F5] cursor-pointer"
            />
            Also add onto topology canvas &amp; open its design right now
          </label>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-[#0F172A] border-t border-[#29374A] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-3 rounded-md bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[12px] text-[#CBD5E1] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              onConfirm({
                name: name.trim() || file.name.replace(/\.[^.]+$/, ''),
                section,
                category,
                presetId,
                placeOnCanvasNow,
              })
            }
            className="h-8 px-4 rounded-md bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium cursor-pointer"
          >
            Add to {activeSectionMeta.label}
          </button>
        </div>
      </div>
    </div>
  );
}
