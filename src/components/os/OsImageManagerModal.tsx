import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  HardDrive,
  Info,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CustomOsImageRecord, Device, DeviceCategory, DeviceLibrarySection } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  buildBootSequenceLines,
  detectPresetFromFilename,
  DEVICE_LIBRARY_SECTIONS,
  downloadSampleOsBundle,
  formatBytes,
  getFileExtension,
  inferLibrarySectionFromPreset,
  OS_FILE_ACCEPT,
  OS_RUNTIME_PRESETS,
  triggerBlobDownload,
} from '../../engine/customOsEngine';
import { getOsImageBlobFromDb } from '../../engine/persistenceEngine';
import { getDeviceOsLaunchMode } from '../../engine/osLaunch';

function OsBootSequenceOverlay({
  device,
  image,
  onDone,
}: {
  device: Device;
  image: CustomOsImageRecord;
  onDone: () => void;
}) {
  const lines = buildBootSequenceLines(device, image);
  const [visibleCount, setVisibleCount] = useState(1);

  useEffect(() => {
    if (visibleCount >= lines.length) {
      const finishTimer = setTimeout(onDone, 550);
      return () => clearTimeout(finishTimer);
    }
    const timer = setTimeout(() => setVisibleCount((c) => c + 1), 160);
    return () => clearTimeout(timer);
  }, [visibleCount, lines.length, onDone]);

  return (
    <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#070B14] border border-[#2585F5]/50 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-2.5 bg-[#0F172A] border-b border-[#29374A] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#E5E7EB]">
            <HardDrive className="w-4 h-4 text-[#2585F5]" />
            Booting {device.hostname} — {image.name} v{image.version}
          </div>
          <button
            type="button"
            onClick={onDone}
            className="text-[11px] text-[#94A3B8] hover:text-white cursor-pointer"
          >
            Skip
          </button>
        </div>
        <div className="p-4 font-mono text-[11.5px] leading-relaxed space-y-1 min-h-[240px] max-h-[60vh] overflow-y-auto">
          {lines.slice(0, visibleCount).map((line, idx) => (
            <div
              key={idx}
              className={
                line.startsWith('[READY]')
                  ? 'text-[#4ADE80] font-semibold'
                  : line.startsWith('[NOTE]')
                  ? 'text-[#FBBF24]'
                  : line.startsWith('[VERIFY]')
                  ? 'text-[#38BDF8]'
                  : 'text-[#CBD5E1]'
              }
            >
              {line}
            </div>
          ))}
          {visibleCount < lines.length && (
            <div className="text-[#2585F5] animate-pulse">_</div>
          )}
        </div>
        <div className="h-1.5 bg-[#1B2638] overflow-hidden">
          <div
            className="h-full bg-[#2585F5] transition-all duration-150"
            style={{ width: `${Math.round((visibleCount / lines.length) * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

export function OsImageManagerModal() {
  const {
    project,
    osImages,
    osManagerOpen,
    selectedDeviceId,
    setOsManagerOpen,
    uploadOsImage,
    deleteOsImage,
    mountCustomOsOnDevice,
    unmountCustomOsFromDevice,
    createDeviceFromOsImage,
    openOsDesktop,
    openCli,
    openDeviceInBrowser,
    pushToast,
  } = useNetworkStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftVersion, setDraftVersion] = useState('');
  const [draftPresetId, setDraftPresetId] = useState('linux');
  const [draftBanner, setDraftBanner] = useState('');
  const [addAsNewDevice, setAddAsNewDevice] = useState(false);
  const [newDeviceSection, setNewDeviceSection] = useState<DeviceLibrarySection>('servers');
  const [newDeviceCategory, setNewDeviceCategory] = useState<DeviceCategory>('Server');
  const [uploading, setUploading] = useState(false);
  const [targetDeviceId, setTargetDeviceId] = useState<string>('');
  const [bootState, setBootState] = useState<{ device: Device; image: CustomOsImageRecord } | null>(null);

  useEffect(() => {
    if (osManagerOpen) {
      setTargetDeviceId(selectedDeviceId || project.devices[0]?.id || '');
    }
  }, [osManagerOpen, selectedDeviceId, project.devices]);

  if (!osManagerOpen && !bootState) return null;

  const targetDevice = project.devices.find((d) => d.id === targetDeviceId) || null;

  const handleFilePicked = (file: File | undefined | null) => {
    if (!file) return;
    const ext = getFileExtension(file.name);
    const detected = detectPresetFromFilename(file.name, targetDevice || undefined);
    const inferred = inferLibrarySectionFromPreset(detected.preset.id);
    setPendingFile(file);
    setDraftName(detected.suggestedName);
    setDraftVersion(ext === '.html' || ext === '.htm' ? 'HTML 1.0' : detected.suggestedVersion);
    setDraftPresetId(detected.preset.id);
    setDraftBanner('');
    setAddAsNewDevice(ext === '.html' || ext === '.htm');
    setNewDeviceSection(inferred.section);
    setNewDeviceCategory(inferred.category);
  };

  const handleUploadSubmit = async () => {
    if (!pendingFile) return;
    setUploading(true);
    const saved = await uploadOsImage(
      pendingFile,
      {
        name: draftName,
        version: draftVersion,
        presetId: draftPresetId,
        banner: draftBanner,
        librarySection: newDeviceSection,
        deviceCategory: newDeviceCategory,
      },
      targetDevice || undefined
    );
    setUploading(false);
    if (saved) {
      setPendingFile(null);
      setDraftName('');
      setDraftVersion('');
      setDraftBanner('');
      if (addAsNewDevice) {
        setOsManagerOpen(false);
        createDeviceFromOsImage(saved, {
          category: newDeviceCategory,
          openImmediately: true,
        });
      }
    }
  };

  const launchMountedDevice = (dev: Device) => {
    const fresh = useNetworkStore.getState().project.devices.find((d) => d.id === dev.id) || dev;
    const launchTarget = fresh.osProfile?.customOs?.launchMode;
    if (launchTarget === 'cli') {
      openCli(fresh.id);
      return;
    }
    const mode = getDeviceOsLaunchMode(fresh);
    if (mode === 'windows' || mode === 'linux' || mode === 'switch') {
      openOsDesktop(fresh.id);
    } else {
      openDeviceInBrowser(fresh.id);
    }
  };

  const handleMountAndBoot = (image: CustomOsImageRecord) => {
    if (!targetDevice) {
      pushToast('Select a target device first.', 'warning');
      return;
    }
    mountCustomOsOnDevice(targetDevice.id, image);
    setOsManagerOpen(false);
    setBootState({ device: targetDevice, image });
  };

  const handleDownloadBlob = async (image: CustomOsImageRecord) => {
    if (!image.blobStored) {
      pushToast('Only metadata/checksum was stored (file exceeded 200 MB limit).', 'warning');
      return;
    }
    const blob = await getOsImageBlobFromDb(image.id);
    if (!blob) {
      pushToast('Stored file blob not found in local IndexedDB.', 'error');
      return;
    }
    triggerBlobDownload(blob, image.fileName);
  };

  if (bootState) {
    return (
      <OsBootSequenceOverlay
        device={bootState.device}
        image={bootState.image}
        onDone={() => {
          const dev = bootState.device;
          setBootState(null);
          launchMountedDevice(dev);
        }}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#111827] border border-[#29374A] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#29374A] flex items-center justify-between bg-[#0F172A] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#2585F5]/15 border border-[#2585F5]/40 flex items-center justify-center text-[#60A5FA]">
              <HardDrive className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#E5E7EB]">Custom OS Library &amp; Upload</h2>
              <p className="text-[11.5px] text-[#94A3B8]">
                Upload an OS image, JSON OS bundle, or device config and boot it on any device in the lab.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadSampleOsBundle}
              className="h-8 px-2.5 rounded-md bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11.5px] text-[#CBD5E1] flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Sample OS (.json)
            </button>
            <button
              type="button"
              onClick={() => setOsManagerOpen(false)}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-[#1B2638] cursor-pointer"
              aria-label="Close OS Library"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Honest runtime note */}
          <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#2585F5]/10 border border-[#2585F5]/30 text-[11.5px] text-[#BFDBFE]">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#60A5FA]" />
            <p className="leading-relaxed">
              HTML files (`.html`, `.htm`) display your uploaded design inside a sandboxed preview and can be added straight as a new device. JSON OS bundles (`.json`) and configs mount files/commands directly. Raw disk/firmware images (`.iso`, `.img`, `.bin`, `.qcow2`, `.out`, `.swi`) are stored with SHA-256 verification and boot inside your selected simulated OS runtime.
            </p>
          </div>

          {/* Target device selector */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#1B2638] border border-[#29374A]">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[12px] font-medium text-[#94A3B8]">Target Device:</span>
              <select
                value={targetDeviceId}
                onChange={(e) => setTargetDeviceId(e.target.value)}
                className="h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] text-[12px] text-[#E5E7EB] outline-none focus:border-[#2585F5]"
              >
                {project.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.hostname} ({d.vendor} {d.model}){d.osProfile?.customOs ? ` · Custom: ${d.osProfile.customOs.name}` : ''}
                  </option>
                ))}
              </select>
            </div>
            {targetDevice?.osProfile?.customOs && (
              <button
                type="button"
                onClick={() => unmountCustomOsFromDevice(targetDevice.id)}
                className="h-8 px-2.5 rounded bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/30 text-[#FCD34D] text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Default OS
              </button>
            )}
          </div>

          {/* Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFilePicked(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-lg border-2 border-dashed p-5 transition-colors ${
              dragging
                ? 'border-[#2585F5] bg-[#2585F5]/10'
                : 'border-[#29374A] bg-[#0B1120]/60 hover:border-[#3B4E68]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={OS_FILE_ACCEPT}
              className="hidden"
              onChange={(e) => {
                handleFilePicked(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            {!pendingFile ? (
              <div className="flex flex-col items-center text-center gap-2">
                <div className="w-11 h-11 rounded-full bg-[#1B2638] border border-[#29374A] flex items-center justify-center text-[#60A5FA]">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="text-[13px] font-medium text-[#E5E7EB]">
                  Drop an HTML design, OS image, firmware, config, or JSON bundle here
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Supports .html, .htm, .iso, .img, .bin, .qcow2, .vhd, .vhdx, .vmdk, .out, .swi, .tar.gz, .json, .cfg, .sh, .ps1
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1 h-8 px-4 rounded-md bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium cursor-pointer"
                >
                  Choose File from Computer
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#29374A]">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
                    <span className="text-[12.5px] font-medium text-[#E5E7EB] truncate">
                      {pendingFile.name}
                    </span>
                    <span className="text-[11px] font-mono text-[#94A3B8] shrink-0">
                      ({formatBytes(pendingFile.size)} · {getFileExtension(pendingFile.name) || 'file'})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingFile(null)}
                    className="text-[11px] text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#94A3B8]">OS Name</span>
                    <input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#94A3B8]">Version / Build</span>
                    <input
                      value={draftVersion}
                      onChange={(e) => setDraftVersion(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none font-mono"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#94A3B8]">Simulated OS Runtime</span>
                    <select
                      value={draftPresetId}
                      onChange={(e) => setDraftPresetId(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
                    >
                      {OS_RUNTIME_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#94A3B8]">Boot Banner / MOTD (optional)</span>
                  <input
                    value={draftBanner}
                    onChange={(e) => setDraftBanner(e.target.value)}
                    placeholder="e.g. Custom Lab OS — Authorized Access Only"
                    className="w-full h-8 px-2.5 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
                  />
                </label>

                <div className="p-3 rounded-md bg-[#111827] border border-[#29374A] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-[#CBD5E1]">
                      Device Library Section (where to add it):
                    </span>
                    <label className="flex items-center gap-2 text-[11.5px] text-[#E5E7EB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={addAsNewDevice}
                        onChange={(e) => setAddAsNewDevice(e.target.checked)}
                        className="accent-[#2585F5] cursor-pointer"
                      />
                      Also add on topology canvas now
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {DEVICE_LIBRARY_SECTIONS.map((sec) => (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => {
                          setNewDeviceSection(sec.id);
                          if (!sec.categories.includes(newDeviceCategory)) {
                            setNewDeviceCategory(sec.defaultCategory);
                          }
                        }}
                        className={`h-7 px-2.5 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
                          newDeviceSection === sec.id
                            ? 'bg-[#2585F5] border-[#2585F5] text-white'
                            : 'bg-[#0B1120] border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB]'
                        }`}
                      >
                        {sec.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-[#94A3B8]">Device Type / Icon:</span>
                    <select
                      value={newDeviceCategory}
                      onChange={(e) => setNewDeviceCategory(e.target.value as DeviceCategory)}
                      className="h-7 px-2 rounded bg-[#0B1120] border border-[#29374A] text-[11.5px] text-[#E5E7EB] outline-none"
                    >
                      {(DEVICE_LIBRARY_SECTIONS.find((s) => s.id === newDeviceSection)?.categories || ['Server']).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-[#94A3B8]">
                    {pendingFile.size > 200 * 1024 * 1024
                      ? 'File > 200 MB: metadata & SHA-256 fingerprint will be saved in local library.'
                      : 'Full file will be stored locally in browser IndexedDB.'}
                  </span>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => void handleUploadSubmit()}
                    className="h-8 px-4 rounded-md bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#052E16] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploading
                      ? 'Hashing & Saving...'
                      : addAsNewDevice
                      ? 'Upload & Add New Device'
                      : 'Save to OS Library'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Saved Library List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[12.5px] font-semibold text-[#E5E7EB]">
                Uploaded OS Images ({osImages.length})
              </h3>
              <span className="text-[11px] text-[#94A3B8]">Stored locally in your browser</span>
            </div>

            {osImages.length === 0 ? (
              <div className="rounded-lg border border-[#29374A] bg-[#0B1120]/40 py-8 text-center text-[12px] text-[#94A3B8]">
                No custom OS images uploaded yet. Upload an image above or download the sample `.json` bundle to try it out.
              </div>
            ) : (
              <div className="space-y-2">
                {osImages.map((img) => {
                  const isActiveOnTarget = targetDevice?.osProfile?.customOs?.imageId === img.id;
                  const presetLabel =
                    OS_RUNTIME_PRESETS.find(
                      (p) => p.osFamily === img.osFamily && p.cliPromptStyle === img.cliPromptStyle
                    )?.label || img.cliPromptStyle;
                  return (
                    <div
                      key={img.id}
                      className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isActiveOnTarget
                          ? 'bg-[#22C55E]/10 border-[#22C55E]/40'
                          : 'bg-[#1B2638] border-[#29374A]'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-semibold text-[#E5E7EB] truncate">
                            {img.name}
                          </span>
                          <span className="text-[11px] font-mono text-[#60A5FA]">v{img.version}</span>
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#0B1120] border border-[#29374A] text-[#CBD5E1] uppercase">
                            {img.kind}
                          </span>
                          {isActiveOnTarget && (
                            <span className="text-[10.5px] text-[#4ADE80] flex items-center gap-1 font-medium">
                              <CheckCircle2 className="w-3 h-3" /> Active on {targetDevice?.hostname}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#94A3B8] font-mono truncate">
                          {img.fileName} · {formatBytes(img.fileSize)} · {presetLabel} · SHA-256:{' '}
                          {img.checksum.slice(0, 12)}…
                        </div>
                        {(img.files || img.customCommands) && (
                          <div className="text-[10.5px] text-[#94A3B8]">
                            {img.files ? `${Object.keys(img.files).length} file(s)` : ''}
                            {img.files && img.customCommands ? ' · ' : ''}
                            {img.customCommands
                              ? `${Object.keys(img.customCommands).length} custom command(s): ${Object.keys(img.customCommands).slice(0, 4).join(', ')}`
                              : ''}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setOsManagerOpen(false);
                            createDeviceFromOsImage(img, { openImmediately: true });
                          }}
                          title="Add as a brand-new device on topology and open it"
                          className="h-8 px-2.5 rounded bg-[#22C55E]/15 hover:bg-[#22C55E] border border-[#22C55E]/40 text-[#4ADE80] hover:text-[#052E16] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          New Device
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMountAndBoot(img)}
                          disabled={!targetDevice}
                          className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] disabled:opacity-40 text-white text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Boot on {targetDevice ? targetDevice.hostname : 'Device'}
                        </button>
                        {img.blobStored && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadBlob(img)}
                            title="Download stored file"
                            className="w-8 h-8 rounded bg-[#0B1120] hover:bg-[#212E44] border border-[#29374A] flex items-center justify-center text-[#94A3B8] hover:text-white cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteOsImage(img.id)}
                          title="Delete from library"
                          className="w-8 h-8 rounded bg-[#0B1120] hover:bg-[#EF4444]/20 border border-[#29374A] hover:border-[#EF4444]/40 flex items-center justify-center text-[#94A3B8] hover:text-[#F87171] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
