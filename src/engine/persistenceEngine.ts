import type { Cable, CustomOsImageRecord, Device, Project, ProjectSnapshot, UIPreferences } from '../types/network';
import {
  deriveDeviceStatus,
  evaluateCableStatus,
  getCableColor,
  getPrimaryIp,
  getTopologyBounds,
} from './topologyEngine';

const DB_NAME = 'CorpNetLabSimulatorDB';
const DB_VERSION = 2;
const STORE_PROJECTS = 'projects';
const STORE_SNAPSHOTS = 'snapshots';
const STORE_OS_IMAGES = 'os_images';
const STORE_OS_BLOBS = 'os_image_blobs';
const PREFS_KEY = 'corpnet_ui_prefs_v1';
const LAST_PROJECT_KEY = 'corpnet_last_project_id_v1';

const DEFAULT_PREFS: UIPreferences = {
  showGrid: true,
  snapToGrid: true,
  showTrafficAnimation: true,
  showMinimap: true,
  libraryOpen: true,
  learningMode: 'beginner',
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_OS_IMAGES)) {
        db.createObjectStore(STORE_OS_IMAGES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_OS_BLOBS)) {
        db.createObjectStore(STORE_OS_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function loadPreferences(): UIPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePreferences(prefs: UIPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setLastProjectId(id: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, id);
  } catch {
    // ignore
  }
}

export async function saveProjectToDb(project: Project): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put({
      ...project,
      updatedAt: new Date().toISOString(),
    });
    tx.oncomplete = () => {
      setLastProjectId(project.id);
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function listProjectsFromDb(): Promise<Project[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => {
        const list = (req.result as Project[]) || [];
        list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteProjectFromDb(projectId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveSnapshotToDb(project: Project, name: string): Promise<ProjectSnapshot> {
  const snapshot: ProjectSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    projectId: project.id,
    name: name.trim() || `Snapshot ${new Date().toLocaleTimeString()}`,
    createdAt: new Date().toISOString(),
    deviceCount: project.devices.length,
    cableCount: project.cables.length,
    data: JSON.parse(JSON.stringify(project)),
  };
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).put(snapshot);
    tx.oncomplete = () => resolve(snapshot);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listSnapshotsFromDb(): Promise<ProjectSnapshot[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).getAll();
      req.onsuccess = () => {
        const list = (req.result as ProjectSnapshot[]) || [];
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteSnapshotFromDb(snapshotId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).delete(snapshotId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveOsImageToDb(
  record: CustomOsImageRecord,
  blob?: Blob
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_OS_IMAGES, STORE_OS_BLOBS], 'readwrite');
    tx.objectStore(STORE_OS_IMAGES).put(record);
    if (blob && record.blobStored) {
      tx.objectStore(STORE_OS_BLOBS).put(blob, record.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOsImagesFromDb(): Promise<CustomOsImageRecord[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_OS_IMAGES, 'readonly');
      const req = tx.objectStore(STORE_OS_IMAGES).getAll();
      req.onsuccess = () => {
        const list = (req.result as CustomOsImageRecord[]) || [];
        list.sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getOsImageBlobFromDb(id: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_OS_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_OS_BLOBS).get(id);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteOsImageFromDb(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_OS_IMAGES, STORE_OS_BLOBS], 'readwrite');
    tx.objectStore(STORE_OS_IMAGES).delete(id);
    tx.objectStore(STORE_OS_BLOBS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function exportProjectJson(project: Project): void {
  const payload = JSON.stringify(project, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'network-lab'}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseImportedProjectJson(raw: string): Project {
  const parsed = JSON.parse(raw) as Partial<Project>;
  if (!parsed || !Array.isArray(parsed.devices) || !Array.isArray(parsed.cables)) {
    throw new Error('Invalid project JSON: missing devices or cables array.');
  }
  const now = new Date().toISOString();
  return {
    id: parsed.id || `proj-${Date.now()}`,
    name: parsed.name || 'Imported Network Lab',
    description: parsed.description || '',
    createdAt: parsed.createdAt || now,
    updatedAt: now,
    devices: parsed.devices,
    cables: parsed.cables,
    vlans: Array.isArray(parsed.vlans) ? parsed.vlans : [],
    subnets: Array.isArray(parsed.subnets) ? parsed.subnets : [],
    faults: Array.isArray(parsed.faults) ? parsed.faults : [],
    activeLab: parsed.activeLab || null,
  };
}

/**
 * Renders the complete network topology (grid, cables, nodes, status, IPs) cleanly to PNG.
 */
export function exportTopologyPng(projectName: string, devices: Device[], cables: Cable[]): void {
  const pad = 80;
  const nodeW = 176;
  const nodeH = 92;
  const bounds = getTopologyBounds(devices);
  const width = Math.max(1024, Math.ceil(bounds.width + pad * 2));
  const height = Math.max(640, Math.ceil(bounds.height + pad * 2 + 44));

  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(2, 2);
  ctx.fillStyle = '#0B1120';
  ctx.fillRect(0, 0, width, height);

  // Subtle grid
  ctx.strokeStyle = 'rgba(41, 55, 74, 0.35)';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Title banner
  ctx.fillStyle = '#E5E7EB';
  ctx.font = '600 15px Inter, system-ui, sans-serif';
  ctx.fillText(`Corporate Network Lab Simulator — ${projectName}`, 28, 34);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '400 11px Inter, system-ui, sans-serif';
  ctx.fillText(`${devices.length} devices · ${cables.length} links · Exported ${new Date().toLocaleString()}`, 28, 52);

  const ox = pad - bounds.minX;
  const oy = pad + 44 - bounds.minY;

  // Draw cables
  for (const cable of cables) {
    const src = devices.find((d) => d.id === cable.sourceDeviceId);
    const dst = devices.find((d) => d.id === cable.targetDeviceId);
    if (!src || !dst) continue;
    const x1 = src.position.x + nodeW / 2 + ox;
    const y1 = src.position.y + nodeH / 2 + oy;
    const x2 = dst.position.x + nodeW / 2 + ox;
    const y2 = dst.position.y + nodeH / 2 + oy;
    const status = evaluateCableStatus(cable, devices);

    ctx.save();
    ctx.strokeStyle = status.up ? getCableColor(cable.type) : '#475569';
    ctx.lineWidth = cable.type === 'fiber' ? 2.6 : 2;
    if (cable.type === 'power' || cable.type === 'vpn' || !status.up) {
      ctx.setLineDash([6, 5]);
    }
    ctx.beginPath();
    const mx = (x1 + x2) / 2;
    ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(mx, y1, mx, y2, x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  // Draw nodes
  for (const d of devices) {
    const x = d.position.x + ox;
    const y = d.position.y + oy;
    const status = deriveDeviceStatus(d, devices, cables);
    const statusColor =
      status === 'online'
        ? '#22C55E'
        : status === 'offline'
        ? '#EF4444'
        : status === 'warning'
        ? '#F59E0B'
        : '#64748B';

    ctx.fillStyle = '#1B2638';
    ctx.strokeStyle = '#29374A';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(x, y, nodeW, nodeH, 8);
    ctx.fill();
    ctx.stroke();

    // Status dot
    ctx.fillStyle = statusColor;
    ctx.beginPath();
    ctx.arc(x + nodeW - 14, y + 15, 4, 0, Math.PI * 2);
    ctx.fill();

    // Hostname
    ctx.fillStyle = '#E5E7EB';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillText(d.hostname.slice(0, 18), x + 12, y + 26);

    // Model
    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 10px Inter, system-ui, sans-serif';
    ctx.fillText(`${d.vendor} ${d.model}`.slice(0, 24), x + 12, y + 44);

    // IP
    ctx.fillStyle = '#60A5FA';
    ctx.font = '500 10px JetBrains Mono, monospace';
    ctx.fillText(getPrimaryIp(d), x + 12, y + 66);

    // Ports
    ctx.fillStyle = '#64748B';
    ctx.font = '400 10px Inter, system-ui, sans-serif';
    ctx.fillText(`${d.interfaces.length} ports · ${status}`, x + 12, y + 81);
  }

  const link = document.createElement('a');
  link.download = `${projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'topology'}.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
