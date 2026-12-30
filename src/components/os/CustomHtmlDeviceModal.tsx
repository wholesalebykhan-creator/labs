import { useMemo, useRef, useState } from 'react';
import {
  Code2,
  Globe,
  RefreshCw,
  Shield,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import type { Device } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { buildSafeHtmlSrcDoc, formatBytes } from '../../engine/customOsEngine';
import { getPrimaryIp } from '../../engine/topologyEngine';

export function CustomHtmlDeviceModal({ device, embedded }: { device: Device; embedded?: boolean }) {
  const {
    openOsDesktop,
    openCli,
    uploadOsImage,
    mountCustomOsOnDevice,
    pushToast,
  } = useNetworkStore();

  const [allowScripts, setAllowScripts] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const htmlMeta = device.osProfile?.customHtml;
  const rawHtml = htmlMeta?.content || '';
  const srcDoc = useMemo(() => buildSafeHtmlSrcDoc(rawHtml, allowScripts), [rawHtml, allowScripts]);
  const primaryIp = getPrimaryIp(device);

  const handleReplaceHtml = async (file: File | undefined | null) => {
    if (!file) return;
    if (!/\.html?$/i.test(file.name)) {
      pushToast('Please choose an .html or .htm file.', 'error');
      return;
    }
    const rec = await uploadOsImage(file, { presetId: 'html' }, device);
    if (rec) {
      mountCustomOsOnDevice(device.id, rec);
      setReloadKey((k) => k + 1);
    }
  };

  return (
    <div
      className={`${
        embedded ? 'h-full w-full relative' : 'fixed inset-0 z-50'
      } bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5`}
    >
      <div className="w-full max-w-6xl h-[90vh] bg-[#0F172A] text-[#E5E7EB] rounded-xl border border-[#29374A] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Device Window Bar */}
        <div className="h-12 px-4 bg-[#111827] border-b border-[#29374A] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-md bg-[#2585F5]/15 border border-[#2585F5]/40 flex items-center justify-center text-[#60A5FA] shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="text-[13px] font-semibold text-[#E5E7EB] truncate">
                {device.hostname} — {htmlMeta?.title || device.displayName}
              </div>
              <div className="text-[10.5px] font-mono text-[#94A3B8] truncate">
                {primaryIp} · {htmlMeta?.fileName || 'custom.html'} · {formatBytes(htmlMeta?.fileSize || 0)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAllowScripts((v) => !v);
                setReloadKey((k) => k + 1);
              }}
              title="Toggle isolated JavaScript execution (never grants access to app data or external network)"
              className={`h-7 px-2.5 rounded border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                allowScripts
                  ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FCD34D]'
                  : 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#4ADE80]'
              }`}
            >
              {allowScripts ? <Code2 className="w-3.5 h-3.5" /> : <Shield className="w-3.5 h-3.5" />}
              {allowScripts ? 'Isolated JS: On' : 'Safe HTML/CSS'}
            </button>

            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              title="Reload HTML preview"
              className="w-7 h-7 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] flex items-center justify-center text-[#CBD5E1] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="Replace uploaded HTML design"
              className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] text-[#E5E7EB] flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#60A5FA]" />
              Replace HTML
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".html,.htm"
              className="hidden"
              onChange={(e) => {
                void handleReplaceHtml(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => {
                openCli(device.id);
                openOsDesktop(null);
              }}
              className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#2585F5]/20 border border-[#29374A] text-[11px] text-[#E5E7EB] flex items-center gap-1.5 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5 text-[#22C55E]" />
              CLI
            </button>

            <button
              type="button"
              onClick={() => openOsDesktop(null)}
              aria-label="Close device UI"
              className="w-7 h-7 rounded hover:bg-[#1B2638] text-[#94A3B8] hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sandboxed HTML Preview Frame */}
        <div className="flex-1 min-h-0 bg-white relative">
          {device.powerState !== 'on' ? (
            <div className="h-full w-full bg-[#070B14] flex flex-col items-center justify-center text-center p-6">
              <Globe className="w-10 h-10 text-[#475569] mb-3" />
              <div className="text-[14px] font-semibold text-[#E5E7EB]">
                {device.hostname} is {device.powerState.toUpperCase()}
              </div>
              <p className="text-[12px] text-[#94A3B8] mt-1">
                Power on this device from the Device Inspector to view its HTML interface.
              </p>
            </div>
          ) : rawHtml ? (
            <iframe
              key={`${reloadKey}-${allowScripts ? 'js' : 'safe'}`}
              title={`${device.hostname} HTML Design Preview`}
              srcDoc={srcDoc}
              sandbox={allowScripts ? 'allow-scripts' : ''}
              referrerPolicy="no-referrer"
              className="w-full h-full border-0 bg-white"
            />
          ) : (
            <div className="h-full w-full bg-[#070B14] flex flex-col items-center justify-center text-center p-6 gap-3">
              <Globe className="w-9 h-9 text-[#475569]" />
              <div className="text-[13px] text-[#E5E7EB]">No HTML design loaded on this device yet.</div>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="h-8 px-4 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium cursor-pointer"
              >
                Upload HTML File
              </button>
            </div>
          )}
        </div>

        {/* Footer Info Strip */}
        <div className="h-7 px-4 bg-[#111827] border-t border-[#29374A] flex items-center justify-between text-[10.5px] text-[#94A3B8] shrink-0">
          <span>
            Sandboxed preview · External requests and host app access are blocked
          </span>
          <span className="font-mono">
            SHA-256: {htmlMeta?.checksum?.slice(0, 14) || 'n/a'}…
          </span>
        </div>
      </div>
    </div>
  );
}
