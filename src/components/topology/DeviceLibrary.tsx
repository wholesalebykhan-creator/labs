import { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { DEVICE_TEMPLATES, VENDOR_LIST } from '../../data/deviceTemplates';
import type { CustomOsImageRecord, DeviceLibrarySection, DeviceTemplate, Vendor } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { DeviceIcon, getCategoryAccent } from '../icons/DeviceIcon';
import { buildTemplateFromOsImage, DEVICE_LIBRARY_SECTIONS } from '../../engine/customOsEngine';
import { SelectDeviceSectionModal } from '../os/SelectDeviceSectionModal';

interface DeviceLibraryProps {
  onAddTemplate: (template: DeviceTemplate) => void;
}

const LIB_GROUPS = [
  { id: 'all', label: 'All' },
  { id: 'endpoints', label: 'Endpoints' },
  { id: 'servers', label: 'Servers' },
  { id: 'network', label: 'Network' },
  { id: 'security', label: 'Security' },
  { id: 'infra', label: 'Infra' },
] as const;

type LibGroup = (typeof LIB_GROUPS)[number]['id'];

function matchesGroup(cat: DeviceTemplate['category'], group: LibGroup): boolean {
  if (group === 'all') return true;
  if (group === 'endpoints') {
    return ['PC', 'Desktop', 'Laptop', 'Smartphone', 'Tablet', 'Smart TV', 'IoT', 'Printer', 'VoIP', 'IP Phone', 'Camera'].includes(cat);
  }
  if (group === 'servers') return cat === 'Server';
  if (group === 'network') return ['Router', 'Switch', 'AP', 'Wireless AP', 'Controller', 'ISP ONT', 'Cloud'].includes(cat);
  if (group === 'security') return cat === 'Firewall';
  if (group === 'infra') return ['UPS', 'NAS', 'SAN', 'Hypervisor', 'Load Balancer', 'NVR', 'PBX', 'IP PBX', 'Patch Panel'].includes(cat);
  return true;
}

export function DeviceLibrary({ onAddTemplate }: DeviceLibraryProps) {
  const {
    preferences,
    updatePreferences,
    osImages,
    uploadOsImage,
    deleteOsImage,
    createDeviceFromOsImage,
    pushToast,
  } = useNetworkStore();
  const htmlInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<LibGroup>('all');
  const [expanded, setExpanded] = useState<Record<Vendor, boolean>>({
    Fortinet: true,
    Cisco: true,
    Huawei: false,
    Ruckus: false,
    Sophos: false,
    Generic: true,
  });

  const filteredByVendor = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = {} as Record<Vendor, DeviceTemplate[]>;
    for (const v of VENDOR_LIST) {
      map[v] = DEVICE_TEMPLATES.filter((t) => {
        if (t.vendor !== v) return false;
        if (!matchesGroup(t.category, group)) return false;
        if (!q) return true;
        return (
          t.displayName.toLowerCase().includes(q) ||
          t.model.toLowerCase().includes(q) ||
          t.vendor.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
        );
      });
    }
    return map;
  }, [query, group]);

  const customEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return osImages
      .filter((img) => {
        const sec: DeviceLibrarySection = img.librarySection || (img.kind === 'html' ? 'servers' : 'infra');
        if (group !== 'all' && sec !== group) return false;
        if (!q) return true;
        return (
          img.name.toLowerCase().includes(q) ||
          img.fileName.toLowerCase().includes(q) ||
          sec.includes(q)
        );
      })
      .map((img) => ({ img, tpl: buildTemplateFromOsImage(img) }));
  }, [osImages, query, group]);

  const totalMatches = useMemo(
    () => VENDOR_LIST.reduce((acc, v) => acc + filteredByVendor[v].length, 0) + customEntries.length,
    [filteredByVendor, customEntries.length]
  );

  if (!preferences.libraryOpen) return null;

  const toggleVendor = (v: Vendor) => {
    setExpanded((prev) => ({ ...prev, [v]: !prev[v] }));
  };

  return (
    <aside className="w-64 bg-[#111827] border-r border-[#29374A] flex flex-col shrink-0 h-full overflow-hidden z-10">
      <div className="px-3 py-2.5 border-b border-[#29374A] flex items-center justify-between">
        <div>
          <h2 className="text-[12.5px] font-semibold text-[#E5E7EB]">Device Library</h2>
          <p className="text-[11px] text-[#94A3B8] tabular-nums">
            {totalMatches} templates · Click or drag
          </p>
        </div>
        <button
          type="button"
          onClick={() => updatePreferences({ libraryOpen: false })}
          aria-label="Close device library"
          className="w-6 h-6 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quick Upload HTML Device */}
      <div className="px-2.5 pt-2.5">
        <input
          ref={htmlInputRef}
          type="file"
          accept=".html,.htm"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (!/\.html?$/i.test(file.name)) {
              pushToast('Please select an .html or .htm file.', 'error');
              return;
            }
            setPendingFile(file);
          }}
        />
        <button
          type="button"
          onClick={() => htmlInputRef.current?.click()}
          title="Upload an .html file, choose its library section, and add it as a new device"
          className="w-full h-8 px-2.5 rounded-md bg-[#2585F5]/15 hover:bg-[#2585F5] border border-[#2585F5]/40 text-[#60A5FA] hover:text-white text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload HTML Device
        </button>
      </div>

      {/* Search */}
      <div className="p-2.5 border-b border-[#29374A]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search vendor or model..."
            className="w-full h-8 pl-8 pr-7 rounded-md bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] placeholder-[#64748B] outline-none transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#E5E7EB] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1 mt-2">
          {LIB_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGroup(g.id)}
              className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                group === g.id
                  ? 'bg-[#2585F5] text-white'
                  : 'bg-[#0B1120] text-[#94A3B8] hover:text-[#E5E7EB] border border-[#29374A]'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      {/* Collapsible Vendor Groups + Custom Uploaded Devices */}
      <div className="flex-1 overflow-y-auto py-1">
        {customEntries.length > 0 && (
          <div className="border-b border-[#29374A]/60 bg-[#2585F5]/5">
            <div className="px-3 py-2 flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[#60A5FA]">
                Custom Uploaded
              </span>
              <span className="text-[11px] text-[#60A5FA]/80 tabular-nums">
                {customEntries.length}
              </span>
            </div>
            <div className="px-2 pb-2 space-y-1">
              {customEntries.map(({ img, tpl }: { img: CustomOsImageRecord; tpl: DeviceTemplate }) => {
                const secLabel =
                  DEVICE_LIBRARY_SECTIONS.find((s) => s.id === (img.librarySection || 'servers'))?.label || 'Servers';
                return (
                  <div
                    key={img.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-corpnet-custom-os', img.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => createDeviceFromOsImage(img, { openImmediately: img.kind === 'html' })}
                    title={`${img.name} (${img.fileName}) · Section: ${secLabel}\nClick or drag onto canvas to add.`}
                    className="group flex items-center gap-2 px-2 py-1.5 rounded-md border border-[#2585F5]/20 bg-[#1B2638]/70 hover:border-[#2585F5] hover:bg-[#1B2638] cursor-grab active:cursor-grabbing transition-colors"
                  >
                    <div
                      className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${getCategoryAccent(
                        tpl.category
                      )}`}
                    >
                      <DeviceIcon category={tpl.category} className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-[#E5E7EB] truncate">
                        {img.name}
                      </div>
                      <div className="text-[10px] text-[#94A3B8] truncate">
                        {secLabel} · {img.kind.toUpperCase()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteOsImage(img.id);
                      }}
                      title="Remove custom device from library"
                      className="w-6 h-6 rounded flex items-center justify-center text-[#64748B] hover:text-[#F87171] hover:bg-[#0B1120] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {VENDOR_LIST.map((vendor) => {
          const items = filteredByVendor[vendor];
          if (items.length === 0) return null;
          const isOpen = query.trim().length > 0 || group !== 'all' || expanded[vendor];

          return (
            <div key={vendor} className="border-b border-[#29374A]/40 last:border-b-0">
              <button
                type="button"
                onClick={() => toggleVendor(vendor)}
                className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[#1B2638]/60 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[#E5E7EB]">
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8]" />
                  )}
                  {vendor}
                </span>
                <span className="text-[11px] text-[#64748B] tabular-nums">{items.length}</span>
              </button>

              {isOpen && (
                <div className="px-2 pb-2 space-y-1">
                  {items.map((tpl) => (
                    <div
                      key={tpl.templateId}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-corpnet-template', tpl.templateId);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => onAddTemplate(tpl)}
                      title={`${tpl.description}\nClick or drag onto canvas to add.`}
                      className="group flex items-center gap-2.5 px-2 py-1.5 rounded-md border border-transparent hover:border-[#29374A] hover:bg-[#1B2638] cursor-grab active:cursor-grabbing transition-colors"
                    >
                      <div
                        className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${getCategoryAccent(
                          tpl.category
                        )}`}
                      >
                        <DeviceIcon category={tpl.category} className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium text-[#E5E7EB] truncate">
                          {tpl.displayName}
                        </div>
                        <div className="text-[10.5px] text-[#94A3B8] truncate tabular-nums">
                          {tpl.model} · {tpl.defaultInterfaces.length}p
                        </div>
                      </div>
                      <Plus className="w-3.5 h-3.5 text-[#64748B] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {totalMatches === 0 && (
          <div className="px-4 py-8 text-center text-[12px] text-[#94A3B8]">
            No templates match "{query}".
          </div>
        )}
      </div>

      <SelectDeviceSectionModal
        file={pendingFile}
        onCancel={() => setPendingFile(null)}
        onConfirm={(choice) => {
          const fileToUpload = pendingFile;
          setPendingFile(null);
          if (!fileToUpload) return;
          void uploadOsImage(fileToUpload, {
            name: choice.name,
            presetId: choice.presetId,
            librarySection: choice.section,
            deviceCategory: choice.category,
          }).then((rec) => {
            if (!rec) return;
            setGroup(choice.section);
            if (choice.placeOnCanvasNow) {
              createDeviceFromOsImage(rec, {
                category: choice.category,
                openImmediately: rec.kind === 'html',
              });
            }
          });
        }}
      />
    </aside>
  );
}
