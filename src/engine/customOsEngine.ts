import type {
  CustomOsImageRecord,
  CustomOsKind,
  CustomOsLaunchTarget,
  Device,
  DeviceOsProfile,
  DeviceTemplate,
} from '../types/network';

export const MAX_STORED_BLOB_BYTES = 200 * 1024 * 1024; // 200 MB in IndexedDB
const FULL_HASH_MAX_BYTES = 32 * 1024 * 1024; // Full SHA-256 up to 32 MB
const PARTIAL_HASH_BYTES = 4 * 1024 * 1024; // First 4 MB fingerprint for huge ISOs
const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB max for JSON bundle / cfg text

export const SUPPORTED_OS_EXTENSIONS = [
  '.iso',
  '.img',
  '.bin',
  '.qcow2',
  '.vhd',
  '.vhdx',
  '.vmdk',
  '.ova',
  '.ovf',
  '.tar',
  '.gz',
  '.xz',
  '.zip',
  '.out',
  '.swi',
  '.cc',
  '.fw',
  '.rom',
  '.pkg',
  '.json',
  '.cfg',
  '.conf',
  '.txt',
  '.sh',
  '.bat',
  '.ps1',
  '.rsc',
];

export const OS_FILE_ACCEPT = SUPPORTED_OS_EXTENSIONS.join(',');

export interface OsRuntimePreset {
  id: string;
  label: string;
  osFamily: NonNullable<DeviceOsProfile['osFamily']>;
  cliPromptStyle: DeviceTemplate['cliPromptStyle'];
  launchMode: CustomOsLaunchTarget;
  description: string;
}

export const OS_RUNTIME_PRESETS: OsRuntimePreset[] = [
  {
    id: 'windows',
    label: 'Windows Desktop (10/11)',
    osFamily: 'windows',
    cliPromptStyle: 'windows',
    launchMode: 'windows',
    description: 'Windows desktop with CMD, PowerShell, Settings, Explorer & Edge browser',
  },
  {
    id: 'windows_server',
    label: 'Windows Server (AD/DNS/DHCP)',
    osFamily: 'windows_server',
    cliPromptStyle: 'windows',
    launchMode: 'windows',
    description: 'Windows Server desktop with Server Manager, AD DS, DNS, DHCP & IIS',
  },
  {
    id: 'linux',
    label: 'Linux (Ubuntu/Debian/Kali/RHEL)',
    osFamily: 'linux',
    cliPromptStyle: 'linux',
    launchMode: 'linux',
    description: 'Linux desktop environment with Bash shell, Network, Services, Files & Users',
  },
  {
    id: 'cisco',
    label: 'Cisco IOS / IOS-XE',
    osFamily: 'embedded',
    cliPromptStyle: 'cisco',
    launchMode: 'switch',
    description: 'Cisco IOS CLI with abbreviated commands, VLANs, routing & Switch GUI',
  },
  {
    id: 'fortigate',
    label: 'Fortinet FortiOS',
    osFamily: 'embedded',
    cliPromptStyle: 'fortigate',
    launchMode: 'browser',
    description: 'FortiOS hierarchical CLI + FortiGate Web GUI dashboard & policies',
  },
  {
    id: 'sophos',
    label: 'Sophos SFOS (XGS)',
    osFamily: 'embedded',
    cliPromptStyle: 'sophos',
    launchMode: 'browser',
    description: 'Sophos XGS CLI + Web Admin GUI',
  },
  {
    id: 'huawei',
    label: 'Huawei VRP',
    osFamily: 'embedded',
    cliPromptStyle: 'huawei',
    launchMode: 'switch',
    description: 'Huawei VRP CLI (sys, dis, undo) + Switch management panel',
  },
  {
    id: 'ruckus',
    label: 'Ruckus ICX / FastIron',
    osFamily: 'embedded',
    cliPromptStyle: 'ruckus',
    launchMode: 'switch',
    description: 'Ruckus ICX CLI + Switch management panel',
  },
  {
    id: 'generic',
    label: 'Generic Network OS / CLI',
    osFamily: 'embedded',
    cliPromptStyle: 'generic',
    launchMode: 'cli',
    description: 'Generic terminal shell connected to the central network engine',
  },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 10 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx < 0) return '';
  return fileName.slice(idx).toLowerCase();
}

export function isSupportedOsExtension(ext: string): boolean {
  return SUPPORTED_OS_EXTENSIONS.includes(ext.toLowerCase());
}

export function classifyOsFileKind(ext: string): CustomOsKind {
  const lower = ext.toLowerCase();
  if (lower === '.json') return 'bundle';
  if (['.cfg', '.conf', '.txt', '.sh', '.bat', '.ps1', '.rsc'].includes(lower)) return 'config';
  return 'image';
}

export function detectPresetFromFilename(fileName: string, fallbackDevice?: Device): {
  preset: OsRuntimePreset;
  suggestedName: string;
  suggestedVersion: string;
} {
  const base = fileName.replace(/\.[^.]+$/, '');
  const lower = base.toLowerCase();

  let presetId = 'linux';
  if (/win.*server|2016|2019|2022|2025|ws20/i.test(lower)) {
    presetId = 'windows_server';
  } else if (/win(dows)?|w10|w11|win10|win11|win7|tiny10|tiny11/i.test(lower)) {
    presetId = 'windows';
  } else if (/sfos|sophos|xgs|xg\d/i.test(lower)) {
    presetId = 'sophos';
  } else if (/fgt|forti|fortios|fortiswitch|\bfos\b/i.test(lower)) {
    presetId = 'fortigate';
  } else if (/c2960|c3560|c9300|c9200|isr|ios|nxos|cisco|cat\d/i.test(lower)) {
    presetId = 'cisco';
  } else if (/huawei|vrp|s57\d\d|s67\d\d|ar\d\d/i.test(lower)) {
    presetId = 'huawei';
  } else if (/ruckus|icx|fastiron|spr\d/i.test(lower)) {
    presetId = 'ruckus';
  } else if (
    /ubuntu|debian|kali|centos|rocky|rhel|fedora|arch|alpine|linux|mint|proxmox|truenas|pfsense|opnsense|openwrt/i.test(
      lower
    )
  ) {
    presetId = 'linux';
  } else if (fallbackDevice) {
    if (fallbackDevice.cliPromptStyle === 'windows') {
      presetId = fallbackDevice.category === 'Server' ? 'windows_server' : 'windows';
    } else if (fallbackDevice.cliPromptStyle === 'linux') {
      presetId = 'linux';
    } else if (fallbackDevice.cliPromptStyle === 'cisco') {
      presetId = 'cisco';
    } else if (fallbackDevice.cliPromptStyle === 'fortigate') {
      presetId = 'fortigate';
    } else if (fallbackDevice.cliPromptStyle === 'sophos') {
      presetId = 'sophos';
    } else if (fallbackDevice.cliPromptStyle === 'huawei') {
      presetId = 'huawei';
    } else if (fallbackDevice.cliPromptStyle === 'ruckus') {
      presetId = 'ruckus';
    } else {
      presetId = 'generic';
    }
  }

  const preset = OS_RUNTIME_PRESETS.find((p) => p.id === presetId) || OS_RUNTIME_PRESETS[2];

  // Extract a plausible version string
  const verMatch = base.match(/(?:v|ver|release|r)?(\d+(?:\.\d+){1,3}[a-z0-9-]*)/i);
  const suggestedVersion = verMatch ? verMatch[1] : 'Custom 1.0';
  const suggestedName = base
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48) || 'Custom OS Image';

  return { preset, suggestedName, suggestedVersion };
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Lightweight fallback hash if subtle crypto is unavailable
  const bytes = new Uint8Array(buffer);
  let h1 = 0xdeadbeef ^ bytes.length;
  let h2 = 0x41c6ce57 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).repeat(4);
}

export interface BundlePayload {
  name?: string;
  version?: string;
  osFamily?: NonNullable<DeviceOsProfile['osFamily']>;
  cliPromptStyle?: DeviceTemplate['cliPromptStyle'];
  launchMode?: CustomOsLaunchTarget;
  banner?: string;
  notes?: string;
  files?: Record<string, string>;
  packages?: string[];
  customCommands?: Record<string, string[]>;
}

const VALID_OS_FAMILIES: Array<NonNullable<DeviceOsProfile['osFamily']>> = [
  'windows',
  'windows_server',
  'linux',
  'macos',
  'chromeos',
  'ios',
  'android',
  'embedded',
];

const VALID_PROMPT_STYLES: Array<DeviceTemplate['cliPromptStyle']> = [
  'fortigate',
  'cisco',
  'huawei',
  'ruckus',
  'sophos',
  'linux',
  'windows',
  'generic',
];

const VALID_LAUNCH_MODES: CustomOsLaunchTarget[] = ['windows', 'linux', 'switch', 'browser', 'cli'];

function sanitizeStringMap(input: unknown, maxEntries = 60): Record<string, string> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(input)) {
    if (count >= maxEntries) break;
    if (typeof k === 'string' && typeof v === 'string' && k.trim()) {
      out[k.slice(0, 180)] = v.slice(0, 16000);
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

function sanitizeCommandsMap(input: unknown, maxEntries = 40): Record<string, string[]> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, string[]> = {};
  let count = 0;
  for (const [k, v] of Object.entries(input)) {
    if (count >= maxEntries) break;
    const key = k.trim().toLowerCase();
    if (!key) continue;
    if (typeof v === 'string') {
      out[key] = v.split(/\r?\n/).slice(0, 100);
      count++;
    } else if (Array.isArray(v)) {
      out[key] = v.filter((x): x is string => typeof x === 'string').slice(0, 100);
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

export async function processUploadedOsFile(
  file: File,
  overrides?: {
    name?: string;
    version?: string;
    presetId?: string;
    banner?: string;
    notes?: string;
  },
  fallbackDevice?: Device
): Promise<{ record: CustomOsImageRecord; blob?: Blob }> {
  const ext = getFileExtension(file.name);
  const kind = classifyOsFileKind(ext);
  const detected = detectPresetFromFilename(file.name, fallbackDevice);
  const chosenPreset =
    (overrides?.presetId && OS_RUNTIME_PRESETS.find((p) => p.id === overrides.presetId)) ||
    detected.preset;

  // Compute checksum (full SHA-256 up to 32 MB, partial fingerprint for huge images)
  const checksumPartial = file.size > FULL_HASH_MAX_BYTES;
  const slice = checksumPartial ? file.slice(0, PARTIAL_HASH_BYTES) : file;
  const buffer = await slice.arrayBuffer();
  const checksum = await computeSha256Hex(buffer);

  let parsedName = overrides?.name?.trim() || detected.suggestedName;
  let parsedVersion = overrides?.version?.trim() || detected.suggestedVersion;
  let osFamily = chosenPreset.osFamily;
  let cliPromptStyle = chosenPreset.cliPromptStyle;
  let launchMode = chosenPreset.launchMode;
  let banner = overrides?.banner?.trim() || undefined;
  let notes = overrides?.notes?.trim() || undefined;
  let files: Record<string, string> | undefined;
  let packages: string[] | undefined;
  let customCommands: Record<string, string[]> | undefined;
  let configText: string | undefined;

  if (kind === 'bundle' && file.size <= MAX_TEXT_FILE_BYTES) {
    const raw = await file.text();
    let json: BundlePayload;
    try {
      json = JSON.parse(raw) as BundlePayload;
    } catch {
      throw new Error('Invalid JSON OS Bundle: file could not be parsed as JSON.');
    }
    if (!json || typeof json !== 'object') {
      throw new Error('Invalid JSON OS Bundle: expected an object at root.');
    }
    if (!overrides?.name?.trim() && typeof json.name === 'string' && json.name.trim()) {
      parsedName = json.name.trim().slice(0, 64);
    }
    if (!overrides?.version?.trim() && typeof json.version === 'string' && json.version.trim()) {
      parsedVersion = json.version.trim().slice(0, 48);
    }
    if (!overrides?.presetId) {
      if (json.osFamily && VALID_OS_FAMILIES.includes(json.osFamily)) {
        osFamily = json.osFamily;
      }
      if (json.cliPromptStyle && VALID_PROMPT_STYLES.includes(json.cliPromptStyle)) {
        cliPromptStyle = json.cliPromptStyle;
      }
      if (json.launchMode && VALID_LAUNCH_MODES.includes(json.launchMode)) {
        launchMode = json.launchMode;
      }
    }
    if (!banner && typeof json.banner === 'string' && json.banner.trim()) {
      banner = json.banner.trim().slice(0, 600);
    }
    if (!notes && typeof json.notes === 'string' && json.notes.trim()) {
      notes = json.notes.trim().slice(0, 600);
    }
    files = sanitizeStringMap(json.files);
    if (Array.isArray(json.packages)) {
      packages = json.packages.filter((p): p is string => typeof p === 'string').slice(0, 60);
    }
    customCommands = sanitizeCommandsMap(json.customCommands);
  } else if (kind === 'config' && file.size <= MAX_TEXT_FILE_BYTES) {
    configText = await file.text();
    const fileKey =
      osFamily === 'windows' || osFamily === 'windows_server'
        ? `C:\\Users\\Admin\\Desktop\\${file.name}`
        : `/root/${file.name}`;
    files = { [fileKey]: configText.slice(0, 32000) };
    if (!banner) {
      banner = `Loaded config/script: ${file.name}`;
    }
  }

  const blobStored = file.size > 0 && file.size <= MAX_STORED_BLOB_BYTES;

  const record: CustomOsImageRecord = {
    id: `os-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: parsedName,
    version: parsedVersion,
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type || 'application/octet-stream',
    extension: ext || '.img',
    checksum,
    checksumPartial,
    blobStored,
    kind,
    osFamily,
    cliPromptStyle,
    launchMode,
    banner,
    notes,
    files,
    packages,
    customCommands,
    configText,
    uploadedAt: new Date().toISOString(),
  };

  return { record, blob: blobStored ? file : undefined };
}

export function buildBootSequenceLines(device: Device, image: CustomOsImageRecord): string[] {
  const modeLabel =
    OS_RUNTIME_PRESETS.find((p) => p.osFamily === image.osFamily && p.cliPromptStyle === image.cliPromptStyle)
      ?.label || image.cliPromptStyle.toUpperCase();
  const lines = [
    `[BIOS] Target hardware: ${device.vendor} ${device.model} (${device.hostname})`,
    `[BIOS] Boot device: /dev/custom-os/${image.fileName}`,
    `[BIOS] Image size: ${formatBytes(image.fileSize)} | Kind: ${image.kind.toUpperCase()}`,
    `[VERIFY] SHA-256${image.checksumPartial ? ' (first 4 MB)' : ''}: ${image.checksum.slice(0, 24)}... OK`,
    `[BOOT] Loading OS: ${image.name} v${image.version}`,
    `[BOOT] Runtime environment: ${modeLabel}`,
  ];
  if (image.files && Object.keys(image.files).length > 0) {
    lines.push(`[FS] Mounting ${Object.keys(image.files).length} bundled file(s) into local filesystem... OK`);
  }
  if (image.packages && image.packages.length > 0) {
    lines.push(`[PKG] Registering ${image.packages.length} package(s): ${image.packages.slice(0, 5).join(', ')}... OK`);
  }
  if (image.customCommands && Object.keys(image.customCommands).length > 0) {
    lines.push(`[CLI] Loaded ${Object.keys(image.customCommands).length} custom command(s)`);
  }
  const activeIfs = device.interfaces.filter((i) => i.type !== 'power' && i.enabled).length;
  lines.push(`[NET] Attached ${activeIfs} active interface(s) to central network simulation engine... OK`);
  if (image.kind === 'image') {
    lines.push(`[NOTE] Running inside simulator runtime (raw x86/ARM binary not executed natively).`);
  }
  if (image.banner) {
    lines.push(`[MOTD] ${image.banner.split('\n')[0]}`);
  }
  lines.push(`[READY] Boot complete — launching ${image.launchMode.toUpperCase()} environment...`);
  return lines;
}

export function downloadSampleOsBundle(): void {
  const sample = {
    name: 'Kali NetLab Custom Linux',
    version: '2026.1-lab',
    osFamily: 'linux',
    cliPromptStyle: 'linux',
    launchMode: 'linux',
    banner: 'Welcome to Kali NetLab Custom OS — Authorized Lab Testing Only',
    notes: 'Sample JSON OS bundle showing custom files, packages, and CLI commands.',
    packages: ['nmap', 'tcpdump', 'curl', 'netcat', 'wireshark-cli'],
    files: {
      '/root/README.txt': 'This file was mounted automatically from your uploaded OS bundle.\nUse `help-custom` or `netcheck` in Terminal.',
      '/root/scan.sh': '#!/bin/bash\necho "Scanning lab subnet..."\nnmap -sn 192.168.10.0/24\n',
    },
    customCommands: {
      'help-custom': [
        'Custom OS Commands (Kali NetLab 2026.1-lab):',
        '  help-custom  - Show custom commands bundled in this OS',
        '  netcheck     - Print lab checklist',
        '  osabout      - Display custom OS metadata',
      ],
      netcheck: [
        '[1] Verify link status with: ip a',
        '[2] Check default route with: ip r',
        '[3] Ping gateway / server with: ping 192.168.10.1',
        '[4] Inspect open services with: ss -tuln',
      ],
      osabout: [
        'OS Name: Kali NetLab Custom Linux',
        'Version: 2026.1-lab',
        'Loaded via Corporate Network Lab Simulator OS Upload.',
      ],
    },
  };
  const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'sample-custom-os-bundle.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
