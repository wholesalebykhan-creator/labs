import { create } from 'zustand';
import type {
  ActiveLabState,
  AppTab,
  Cable,
  CableType,
  CapturedPacket,
  CustomOsImageRecord,
  CustomOsLaunchTarget,
  Device,
  DeviceCategory,
  DeviceLibrarySection,
  DeviceOsProfile,
  DeviceTemplate,
  Fault,
  FaultType,
  FirewallPolicy,
  NetworkInterface,
  PacketEvent,
  PacketProtocol,
  PowerState,
  Project,
  ProjectSnapshot,
  Route,
  SecurityProfileConfig,
  ServiceName,
  Subnet,
  UIPreferences,
  VLAN,
  VpnTunnelConfig,
} from '../types/network';
import { createDefaultProject } from '../data/defaultTopology';
import { createDeviceFromTemplate } from '../data/deviceTemplates';
import { evaluateLabProgress, LAB_SCENARIOS } from '../data/labScenarios';
import { createPacketEvent } from '../engine/eventEngine';
import { generateMac } from '../engine/ipUtils';
import {
  createCapturedPacket,
  resetPacketSeq,
} from '../engine/packetCaptureEngine';
import {
  deleteOsImageFromDb,
  deleteProjectFromDb,
  deleteSnapshotFromDb,
  getLastProjectId,
  listOsImagesFromDb,
  listProjectsFromDb,
  listSnapshotsFromDb,
  loadPreferences,
  saveOsImageToDb,
  savePreferences,
  saveProjectToDb,
  saveSnapshotToDb,
} from '../engine/persistenceEngine';
import { processUploadedOsFile, sanitizeHostname } from '../engine/customOsEngine';
import { validateNewCable } from '../engine/topologyEngine';

interface HistorySnapshot {
  devices: Device[];
  cables: Cable[];
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

interface NetworkStoreState {
  // Active tab & project
  labOpened: boolean;
  activeTab: AppTab;
  project: Project;
  projects: Project[];
  snapshots: ProjectSnapshot[];
  isDirty: boolean;

  // Selection & UI modes
  selectedDeviceId: string | null;
  selectedCableId: string | null;
  highlightedDeviceId: string | null;
  cliDeviceId: string | null;
  activeOsDeviceId: string | null;
  browserTargetDeviceId: string | null;
  cablingMode: boolean;
  cablingSourceId: string | null;
  cablingTargetId: string | null;
  projectsModalOpen: boolean;
  osManagerOpen: boolean;
  osImages: CustomOsImageRecord[];
  preferences: UIPreferences;

  // Simulation events & notifications
  events: PacketEvent[];
  unreadCount: number;
  toasts: ToastMessage[];

  // Packet capture state
  packets: CapturedPacket[];
  captureRunning: boolean;
  captureDeviceId: string;
  captureInterfaceId: string;

  // Undo / Redo
  past: HistorySnapshot[];
  future: HistorySnapshot[];

  // Actions
  initPersistence: () => Promise<void>;
  setLabOpened: (open: boolean) => void;
  createNewLab: (input: {
    name: string;
    description: string;
    template: 'blank' | 'small_office' | 'corporate_hq';
  }) => Promise<void>;
  setActiveTab: (tab: AppTab) => void;
  setSelectedDevice: (id: string | null) => void;
  setSelectedCable: (id: string | null) => void;
  setHighlightedDevice: (id: string | null) => void;
  openCli: (deviceId: string | null) => void;
  openOsDesktop: (deviceId: string | null) => void;
  openDeviceInBrowser: (deviceId: string) => void;
  patchDeviceOsProfile: (deviceId: string, patch: Partial<DeviceOsProfile>) => void;
  recordExecutedCommand: (deviceId: string, command: string, ok: boolean) => void;
  setProjectsModalOpen: (open: boolean) => void;
  setOsManagerOpen: (open: boolean) => void;
  uploadOsImage: (
    file: File,
    overrides?: {
      name?: string;
      version?: string;
      presetId?: string;
      banner?: string;
      notes?: string;
      librarySection?: DeviceLibrarySection;
      deviceCategory?: DeviceCategory;
    },
    fallbackDevice?: Device
  ) => Promise<CustomOsImageRecord | null>;
  deleteOsImage: (id: string) => Promise<void>;
  mountCustomOsOnDevice: (
    deviceId: string,
    image: CustomOsImageRecord,
    runtimeOverride?: {
      osFamily: NonNullable<DeviceOsProfile['osFamily']>;
      cliPromptStyle: DeviceTemplate['cliPromptStyle'];
      launchMode: CustomOsLaunchTarget;
    }
  ) => void;
  unmountCustomOsFromDevice: (deviceId: string) => void;
  createDeviceFromOsImage: (
    image: CustomOsImageRecord,
    options?: {
      hostname?: string;
      category?: DeviceCategory;
      position?: { x: number; y: number };
      openImmediately?: boolean;
    }
  ) => Device;
  updatePreferences: (patch: Partial<UIPreferences>) => void;
  renameProject: (name: string) => void;
  renameSavedProject: (projectId: string, name: string) => Promise<void>;
  duplicateProject: (projectId: string) => Promise<void>;

  // Toast & events
  pushToast: (text: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  logEvent: (evt: Omit<PacketEvent, 'id' | 'timestamp'>) => void;
  markNotificationsRead: () => void;
  clearEvents: () => void;

  // Packet capture
  recordPacket: (pkt: {
    sourceIp: string;
    destinationIp: string;
    sourceMac?: string;
    destinationMac?: string;
    sourcePort?: number;
    destinationPort?: number;
    protocol: PacketProtocol;
    info: string;
    deviceId?: string;
    interfaceName?: string;
    action?: 'allow' | 'deny' | 'reject' | 'info';
  }) => void;
  setCaptureConfig: (patch: { captureRunning?: boolean; captureDeviceId?: string; captureInterfaceId?: string }) => void;
  clearPackets: () => void;

  // Undo / Redo
  undo: () => void;
  redo: () => void;

  // Device CRUD
  addDeviceFromTemplate: (template: DeviceTemplate, position: { x: number; y: number }) => Device;
  moveDevice: (id: string, position: { x: number; y: number }, recordHistory?: boolean) => void;
  updateDevice: (id: string, patch: Partial<Device>) => void;
  setDevicePower: (id: string, powerState: PowerState) => void;
  rebootDevice: (id: string) => void;
  deleteSelected: () => void;
  deleteDevice: (id: string) => void;

  // Rack assignment
  assignDeviceRackPosition: (deviceId: string, startU: number, heightU: number, rackId?: string) => { ok: boolean; error?: string };
  removeDeviceFromRack: (deviceId: string) => void;

  // Interface CRUD
  updateInterface: (deviceId: string, interfaceId: string, patch: Partial<NetworkInterface>) => void;
  addVirtualInterface: (deviceId: string, iface: Omit<NetworkInterface, 'id' | 'mac'>) => void;
  deleteVirtualInterface: (deviceId: string, interfaceId: string) => void;

  // Services
  toggleService: (deviceId: string, serviceName: ServiceName, enabled: boolean) => void;

  // Routes
  addRoute: (deviceId: string, route: Omit<Route, 'id'>) => void;
  updateRoute: (deviceId: string, routeId: string, patch: Partial<Route>) => void;
  deleteRoute: (deviceId: string, routeId: string) => void;

  // Shared Firewall Policy Engine CRUD
  addFirewallPolicy: (deviceId: string, policy: Omit<FirewallPolicy, 'id'>) => void;
  updateFirewallPolicy: (deviceId: string, policyId: string, patch: Partial<FirewallPolicy>) => void;
  deleteFirewallPolicy: (deviceId: string, policyId: string) => void;
  duplicateFirewallPolicy: (deviceId: string, policyId: string) => void;
  reorderFirewallPolicy: (deviceId: string, policyId: string, direction: 'up' | 'down') => void;
  incrementPolicyHit: (deviceId: string, policyId: string) => void;
  updateSecurityProfile: (deviceId: string, profileId: string, patch: Partial<SecurityProfileConfig>) => void;
  saveVpnTunnel: (deviceId: string, tunnel: VpnTunnelConfig) => void;
  deleteVpnTunnel: (deviceId: string, tunnelId: string) => void;

  // Fault Injector
  injectFault: (faultType: FaultType, deviceId: string, interfaceId?: string) => { ok: boolean; message: string };
  clearFault: (faultId: string) => void;
  clearAllFaults: () => void;

  // Cabling
  toggleCablingMode: (active?: boolean) => void;
  selectCablingDevice: (deviceId: string) => void;
  cancelCablingPair: () => void;
  addCable: (
    sourceDeviceId: string,
    sourceInterfaceId: string,
    targetDeviceId: string,
    targetInterfaceId: string,
    type: CableType,
    label?: string
  ) => { ok: boolean; error?: string };
  deleteCable: (cableId: string) => void;

  // Labs
  startLab: (labId: string) => void;
  exitLab: () => void;
  revealLabHint: (objectiveId: string) => void;
  evaluateActiveLab: () => void;

  // Persistence
  saveCurrentProject: () => Promise<void>;
  saveSnapshot: (name: string) => Promise<void>;
  loadProject: (project: Project) => void;
  loadSnapshot: (snapshot: ProjectSnapshot) => void;
  deleteSnapshot: (snapshotId: string) => Promise<void>;
  deleteSavedProject: (projectId: string) => Promise<void>;
  resetToDefaultProject: () => void;
  addVlan: (vlan: VLAN) => void;
  addSubnet: (subnet: Subnet) => void;
  addFault: (fault: Fault) => void;
  saveDeviceStartupConfig: (deviceId: string, configText: string) => void;
  rebootDeviceToStartup: (deviceId: string) => void;
  upsertFirewallAddress: (deviceId: string, name: string, value: string, addrType: 'subnet' | 'host' | 'fqdn') => void;
}

function cloneTopo(devices: Device[], cables: Cable[]): HistorySnapshot {
  return {
    devices: JSON.parse(JSON.stringify(devices)),
    cables: JSON.parse(JSON.stringify(cables)),
  };
}

function computeLabUpdate(project: Project, devices: Device[], cables: Cable[]): ActiveLabState | null {
  if (!project.activeLab) return null;
  const scenario = LAB_SCENARIOS.find((l) => l.id === project.activeLab!.labId);
  if (!scenario) return project.activeLab;
  const { completedIds, score } = evaluateLabProgress(scenario, devices, cables);
  return {
    ...project.activeLab,
    completedObjectiveIds: completedIds,
    score,
  };
}

function inferCategory(protocol: PacketEvent['protocol']): PacketEvent['category'] {
  switch (protocol) {
    case 'DHCP':
      return 'DHCP';
    case 'DNS':
      return 'DNS';
    case 'VPN':
      return 'VPN';
    case 'L2':
      return 'Interface';
    case 'ICMP':
    case 'ARP':
    case 'L3':
    case 'TCP':
    case 'UDP':
    case 'HTTP':
    case 'HTTPS':
      return 'Network';
    default:
      return 'System';
  }
}

const initialProject = createDefaultProject();

const initialPackets: CapturedPacket[] = [
  createCapturedPacket({
    sourceIp: '192.168.20.10',
    destinationIp: '192.168.10.1',
    protocol: 'ARP',
    info: 'Who has 192.168.10.1? Tell 192.168.20.10',
    deviceId: 'dev-fg-100f',
    interfaceName: 'vlan20',
  }),
  createCapturedPacket({
    sourceIp: '192.168.20.10',
    destinationIp: '192.168.40.11',
    destinationPort: 53,
    protocol: 'DNS',
    info: 'Standard query A file.corp.local',
    deviceId: 'dev-win-srv',
    interfaceName: 'Ethernet0',
  }),
  createCapturedPacket({
    sourceIp: '192.168.40.11',
    destinationIp: '192.168.20.10',
    sourcePort: 53,
    protocol: 'DNS',
    info: 'Standard query response A 192.168.40.10',
    deviceId: 'dev-win-srv',
    interfaceName: 'Ethernet0',
  }),
];

export const useNetworkStore = create<NetworkStoreState>((set, get) => ({
  labOpened: false,
  activeTab: 'topology',
  project: initialProject,
  projects: [initialProject],
  snapshots: [],
  isDirty: false,

  selectedDeviceId: 'dev-fg-100f',
  selectedCableId: null,
  highlightedDeviceId: null,
  cliDeviceId: null,
  activeOsDeviceId: null,
  browserTargetDeviceId: null,
  cablingMode: false,
  cablingSourceId: null,
  cablingTargetId: null,
  projectsModalOpen: false,
  osManagerOpen: false,
  osImages: [],
  preferences: loadPreferences(),

  events: [
    createPacketEvent({
      protocol: 'SYSTEM',
      category: 'System',
      summary: 'Loaded default corporate topology (VLAN 10–70, FortiGate 100F, 16 devices).',
      severity: 'info',
    }),
  ],
  unreadCount: 0,
  toasts: [],

  packets: initialPackets,
  captureRunning: true,
  captureDeviceId: 'all',
  captureInterfaceId: 'all',

  past: [],
  future: [],

  initPersistence: async () => {
    const [savedProjects, savedSnapshots, savedOsImages] = await Promise.all([
      listProjectsFromDb(),
      listSnapshotsFromDb(),
      listOsImagesFromDb(),
    ]);
    // Do NOT auto-open any lab on startup; let the user pick or create one from the Lab Hub.
    set({
      projects: savedProjects,
      snapshots: savedSnapshots,
      osImages: savedOsImages,
      labOpened: false,
    });
  },

  setLabOpened: (open) => set({ labOpened: open }),

  createNewLab: async ({ name, description, template }) => {
    const now = new Date().toISOString();
    const cleanName = name.trim() || 'Untitled Network Lab';
    const cleanDesc = description.trim() || 'Custom network lab topology.';
    const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

    let newProject: Project;
    if (template === 'corporate_hq') {
      const base = createDefaultProject();
      newProject = {
        ...base,
        id,
        name: cleanName,
        description: cleanDesc,
        createdAt: now,
        updatedAt: now,
        activeLab: null,
      };
    } else if (template === 'small_office') {
      const base = createDefaultProject();
      const keepIds = new Set([
        'dev-isp-ont',
        'dev-fg-100f',
        'dev-core-sw',
        'dev-file-srv',
        'dev-admin-pc',
      ]);
      const devices = base.devices.filter((d) => keepIds.has(d.id));
      const cables = base.cables.filter(
        (c) => keepIds.has(c.sourceDeviceId) && keepIds.has(c.targetDeviceId)
      );
      newProject = {
        ...base,
        id,
        name: cleanName,
        description: cleanDesc,
        createdAt: now,
        updatedAt: now,
        devices,
        cables,
        faults: [],
        activeLab: null,
      };
    } else {
      newProject = {
        id,
        name: cleanName,
        description: cleanDesc,
        createdAt: now,
        updatedAt: now,
        devices: [],
        cables: [],
        vlans: [
          { id: 10, name: 'MANAGEMENT', subnet: '192.168.10.0/24', gateway: '192.168.10.1', color: '#2585F5' },
          { id: 20, name: 'STAFF', subnet: '192.168.20.0/24', gateway: '192.168.20.1', color: '#22C55E' },
        ],
        subnets: [
          { id: 'sub-10', name: 'Management', cidr: '192.168.10.0/24', network: '192.168.10.0', mask: '255.255.255.0', gateway: '192.168.10.1', vlanId: 10 },
          { id: 'sub-20', name: 'Staff', cidr: '192.168.20.0/24', network: '192.168.20.0', mask: '255.255.255.0', gateway: '192.168.20.1', vlanId: 20 },
        ],
        faults: [],
        activeLab: null,
      };
    }

    await saveProjectToDb(newProject);
    const list = await listProjectsFromDb();
    set({
      project: newProject,
      projects: list,
      selectedDeviceId: newProject.devices[0]?.id || null,
      selectedCableId: null,
      cliDeviceId: null,
      browserTargetDeviceId: null,
      labOpened: true,
      activeTab: 'topology',
      past: [],
      future: [],
      isDirty: false,
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'System',
      summary: `Created new lab "${cleanName}" (${template.replace('_', ' ')}).`,
      severity: 'success',
    });
    get().pushToast(`Created lab "${cleanName}"`, 'success');
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  setSelectedDevice: (id) =>
    set({
      selectedDeviceId: id,
      selectedCableId: id ? null : get().selectedCableId,
    }),

  setSelectedCable: (id) =>
    set({
      selectedCableId: id,
      selectedDeviceId: id ? null : get().selectedDeviceId,
    }),

  setHighlightedDevice: (id) => set({ highlightedDeviceId: id }),

  openCli: (deviceId) => set({ cliDeviceId: deviceId }),

  openOsDesktop: (deviceId) => set({ activeOsDeviceId: deviceId }),

  patchDeviceOsProfile: (deviceId, patch) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    get().updateDevice(deviceId, {
      osProfile: { ...(dev.osProfile || {}), ...patch },
    });
  },

  recordExecutedCommand: (deviceId, command, ok) => {
    const clean = command.trim();
    if (!clean) return;
    set((s) => {
      if (!s.project.activeLab) return s;
      const prev = s.project.activeLab.executedCommands || [];
      const next = [
        ...prev,
        { deviceId, command: clean, ok, timestamp: new Date().toISOString() },
      ].slice(-120);
      return {
        project: {
          ...s.project,
          activeLab: { ...s.project.activeLab, executedCommands: next },
        },
      };
    });
  },

  openDeviceInBrowser: (deviceId) =>
    set({
      browserTargetDeviceId: deviceId,
      labOpened: true,
      activeTab: 'browser',
    }),

  setProjectsModalOpen: (open) => set({ projectsModalOpen: open }),

  updatePreferences: (patch) => {
    const next = { ...get().preferences, ...patch };
    savePreferences(next);
    set({ preferences: next });
  },

  renameProject: (name) => {
    const clean = name.trim();
    if (!clean) return;
    set((s) => ({
      project: { ...s.project, name: clean, updatedAt: new Date().toISOString() },
      isDirty: true,
    }));
  },

  renameSavedProject: async (projectId, name) => {
    const clean = name.trim();
    if (!clean) return;
    const { project, projects } = get();
    const target = projects.find((p) => p.id === projectId);
    if (target) {
      const updated = { ...target, name: clean, updatedAt: new Date().toISOString() };
      await saveProjectToDb(updated);
      const list = await listProjectsFromDb();
      set({
        projects: list,
        project: project.id === projectId ? updated : project,
      });
      get().pushToast(`Renamed project to "${clean}"`, 'success');
    }
  },

  duplicateProject: async (projectId) => {
    const target = get().projects.find((p) => p.id === projectId) || get().project;
    const now = new Date().toISOString();
    const copy: Project = {
      ...JSON.parse(JSON.stringify(target)),
      id: `proj-${Date.now().toString(36)}`,
      name: `${target.name} (Copy)`,
      createdAt: now,
      updatedAt: now,
    };
    await saveProjectToDb(copy);
    const list = await listProjectsFromDb();
    set({ projects: list });
    get().pushToast(`Duplicated "${target.name}"`, 'success');
  },

  pushToast: (text, type = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, type }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3200);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  logEvent: (evt) => {
    const created = createPacketEvent({
      ...evt,
      category: evt.category || inferCategory(evt.protocol),
      relatedDeviceId: evt.relatedDeviceId || evt.sourceDeviceId,
    });
    set((s) => ({
      events: [created, ...s.events].slice(0, 200),
      unreadCount: s.unreadCount + (evt.severity === 'warning' || evt.severity === 'error' ? 1 : 0),
    }));
  },

  markNotificationsRead: () => set({ unreadCount: 0 }),

  clearEvents: () => set({ events: [], unreadCount: 0 }),

  recordPacket: (pkt) => {
    if (!get().captureRunning) return;
    const created = createCapturedPacket(pkt);
    set((s) => ({ packets: [...s.packets, created].slice(-300) }));
  },

  setCaptureConfig: (patch) => set((s) => ({ ...s, ...patch })),

  clearPackets: () => {
    resetPacketSeq();
    set({ packets: [] });
  },

  undo: () => {
    const { past, future, project } = get();
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    const currentSnap = cloneTopo(project.devices, project.cables);
    const activeLab = computeLabUpdate(project, prev.devices, prev.cables);
    set({
      past: past.slice(0, -1),
      future: [currentSnap, ...future.slice(0, 29)],
      project: { ...project, devices: prev.devices, cables: prev.cables, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    get().pushToast('Undid last change', 'info');
  },

  redo: () => {
    const { past, future, project } = get();
    if (future.length === 0) return;
    const next = future[0];
    const currentSnap = cloneTopo(project.devices, project.cables);
    const activeLab = computeLabUpdate(project, next.devices, next.cables);
    set({
      past: [...past, currentSnap].slice(-30),
      future: future.slice(1),
      project: { ...project, devices: next.devices, cables: next.cables, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    get().pushToast('Redid change', 'info');
  },

  addDeviceFromTemplate: (template, position) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const newDevice = createDeviceFromTemplate(template, position, project.devices);
    const devices = [...project.devices, newDevice];
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      selectedDeviceId: newDevice.id,
      selectedCableId: null,
      isDirty: true,
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      sourceDeviceId: newDevice.id,
      summary: `Added ${newDevice.hostname} (${newDevice.vendor} ${newDevice.model}).`,
      severity: 'info',
    });
    get().pushToast(`Added ${newDevice.hostname}`, 'success');
    return newDevice;
  },

  moveDevice: (id, position, recordHistory = false) => {
    const { project, past } = get();
    const devices = project.devices.map((d) =>
      d.id === id ? { ...d, position } : d
    );
    set({
      past: recordHistory ? [...past.slice(-29), cloneTopo(project.devices, project.cables)] : past,
      project: { ...project, devices, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
  },

  updateDevice: (id, patch) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.map((d) => (d.id === id ? { ...d, ...patch } : d));
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
  },

  setDevicePower: (id, powerState) => {
    const target = get().project.devices.find((d) => d.id === id);
    if (!target) return;
    get().updateDevice(id, { powerState });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      sourceDeviceId: id,
      summary: `${target.hostname} powered ${powerState.toUpperCase()}.`,
      severity: powerState === 'off' ? 'warning' : 'success',
    });
    get().pushToast(`${target.hostname} powered ${powerState}`, powerState === 'off' ? 'warning' : 'success');
  },

  rebootDevice: (id) => {
    const target = get().project.devices.find((d) => d.id === id);
    if (!target) return;
    get().updateDevice(id, { powerState: 'rebooting' });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      sourceDeviceId: id,
      summary: `Rebooting ${target.hostname}...`,
      severity: 'info',
    });
    setTimeout(() => {
      const stillExists = get().project.devices.some((d) => d.id === id);
      if (!stillExists) return;
      const devices = get().project.devices.map((d) =>
        d.id === id ? { ...d, powerState: 'on' as const, uptimeSeconds: 1 } : d
      );
      const activeLab = computeLabUpdate(get().project, devices, get().project.cables);
      set((s) => ({
        project: { ...s.project, devices, activeLab },
      }));
      get().logEvent({
        protocol: 'SYSTEM',
        category: 'Device',
        sourceDeviceId: id,
        summary: `${target.hostname} boot sequence completed.`,
        severity: 'success',
      });
      get().pushToast(`${target.hostname} is back online`, 'success');
    }, 1500);
  },

  deleteDevice: (id) => {
    const { project, past, selectedDeviceId, cliDeviceId } = get();
    const target = project.devices.find((d) => d.id === id);
    if (!target) return;
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.filter((d) => d.id !== id);
    const cables = project.cables.filter((c) => c.sourceDeviceId !== id && c.targetDeviceId !== id);
    const activeLab = computeLabUpdate(project, devices, cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, cables, activeLab, updatedAt: new Date().toISOString() },
      selectedDeviceId: selectedDeviceId === id ? null : selectedDeviceId,
      cliDeviceId: cliDeviceId === id ? null : cliDeviceId,
      activeOsDeviceId: get().activeOsDeviceId === id ? null : get().activeOsDeviceId,
      isDirty: true,
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      summary: `Deleted ${target.hostname} and its attached cables.`,
      severity: 'warning',
    });
    get().pushToast(`Deleted ${target.hostname}`, 'info');
  },

  deleteSelected: () => {
    const { selectedDeviceId, selectedCableId } = get();
    if (selectedDeviceId) {
      get().deleteDevice(selectedDeviceId);
    } else if (selectedCableId) {
      get().deleteCable(selectedCableId);
    }
  },

  assignDeviceRackPosition: (deviceId, startU, heightU, rackId = 'A1') => {
    const { project } = get();
    const device = project.devices.find((d) => d.id === deviceId);
    if (!device) return { ok: false, error: 'Device not found.' };
    const safeHeight = Math.max(1, Math.min(8, Math.round(heightU || device.rackHeightU || 1)));
    const endU = startU + safeHeight - 1;
    if (startU < 1 || endU > 42) {
      return { ok: false, error: `Position U${startU}–U${endU} exceeds 42U rack bounds.` };
    }
    for (const other of project.devices) {
      if (other.id === deviceId || !other.rackPosition || other.rackPosition.rackId !== rackId) continue;
      const oStart = other.rackPosition.startU;
      const oEnd = oStart + other.rackPosition.heightU - 1;
      if (startU <= oEnd && endU >= oStart) {
        return { ok: false, error: `Overlaps with ${other.hostname} (U${oStart}${oEnd > oStart ? `–U${oEnd}` : ''}).` };
      }
    }
    get().updateDevice(deviceId, {
      rackHeightU: safeHeight,
      rackPosition: { rackId, startU, heightU: safeHeight },
    });
    get().pushToast(`Mounted ${device.hostname} at U${startU}${safeHeight > 1 ? `–U${endU}` : ''}`, 'success');
    return { ok: true };
  },

  removeDeviceFromRack: (deviceId) => {
    const device = get().project.devices.find((d) => d.id === deviceId);
    if (!device) return;
    get().updateDevice(deviceId, { rackPosition: null });
    get().pushToast(`Removed ${device.hostname} from rack`, 'info');
  },

  updateInterface: (deviceId, interfaceId, patch) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.map((d) => {
      if (d.id !== deviceId) return d;
      return {
        ...d,
        interfaces: d.interfaces.map((iface) =>
          iface.id === interfaceId ? { ...iface, ...patch } : iface
        ),
      };
    });
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    const dev = devices.find((d) => d.id === deviceId);
    const inf = dev?.interfaces.find((i) => i.id === interfaceId);
    if (dev && inf) {
      get().logEvent({
        protocol: 'L2',
        category: 'Interface',
        sourceDeviceId: deviceId,
        summary: `Interface ${dev.hostname}:${inf.name} updated (${inf.enabled ? 'UP' : 'DOWN'}, VLAN ${inf.vlanId}${inf.ip ? `, ${inf.ip}/${inf.cidr ?? 24}` : ''}).`,
        severity: inf.enabled ? 'info' : 'warning',
      });
      if (patch.enabled === false) {
        get().recordPacket({
          sourceIp: inf.ip || '0.0.0.0',
          destinationIp: '255.255.255.255',
          protocol: 'ARP',
          info: `Interface ${dev.hostname}:${inf.name} went DOWN`,
          deviceId,
          interfaceName: inf.name,
          action: 'deny',
        });
      }
    }
  },

  addVirtualInterface: (deviceId, ifaceInput) => {
    const { project, past } = get();
    const dev = project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const snap = cloneTopo(project.devices, project.cables);
    const id = `${deviceId}-vif-${Date.now().toString(36)}`;
    const newIf: NetworkInterface = {
      ...ifaceInput,
      id,
      mac: generateMac(id),
      isVirtual: true,
    };
    const devices = project.devices.map((d) =>
      d.id === deviceId ? { ...d, interfaces: [...d.interfaces, newIf] } : d
    );
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    get().pushToast(`Added interface ${newIf.name}`, 'success');
  },

  deleteVirtualInterface: (deviceId, interfaceId) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.map((d) =>
      d.id === deviceId
        ? { ...d, interfaces: d.interfaces.filter((i) => i.id !== interfaceId) }
        : d
    );
    const cables = project.cables.filter(
      (c) =>
        !(c.sourceDeviceId === deviceId && c.sourceInterfaceId === interfaceId) &&
        !(c.targetDeviceId === deviceId && c.targetInterfaceId === interfaceId)
    );
    const activeLab = computeLabUpdate(project, devices, cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, cables, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    get().pushToast('Removed virtual interface', 'info');
  },

  toggleService: (deviceId, serviceName, enabled) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.map((d) => {
      if (d.id !== deviceId) return d;
      return {
        ...d,
        services: d.services.map((svc) =>
          svc.name === serviceName ? { ...svc, enabled } : svc
        ),
        vpnTunnels:
          serviceName === 'VPN' && d.vpnTunnels
            ? d.vpnTunnels.map((t) => ({
                ...t,
                status: (enabled && t.enabled && d.powerState === 'on' ? 'up' : 'down') as 'up' | 'down',
              }))
            : d.vpnTunnels,
      };
    });
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    const dev = devices.find((d) => d.id === deviceId);
    if (dev) {
      const cat =
        serviceName === 'DHCP'
          ? 'DHCP'
          : serviceName === 'DNS'
          ? 'DNS'
          : serviceName === 'VPN'
          ? 'VPN'
          : serviceName === 'Firewall' || serviceName === 'NAT'
          ? 'Firewall'
          : 'System';
      get().logEvent({
        protocol:
          serviceName === 'DHCP'
            ? 'DHCP'
            : serviceName === 'DNS'
            ? 'DNS'
            : serviceName === 'VPN'
            ? 'VPN'
            : 'SYSTEM',
        category: cat,
        sourceDeviceId: deviceId,
        summary: `${serviceName} ${enabled ? 'enabled' : 'disabled'} on ${dev.hostname}.`,
        severity: enabled ? 'success' : 'warning',
      });
      if (serviceName === 'DHCP') {
        get().recordPacket({
          sourceIp: dev.interfaces.find((i) => i.ip)?.ip || '192.168.10.1',
          destinationIp: '255.255.255.255',
          destinationPort: 67,
          protocol: 'DHCP',
          info: enabled ? 'DHCP server service started' : 'DHCP server stopped — leases unavailable',
          deviceId,
          action: enabled ? 'allow' : 'deny',
        });
      }
      if (serviceName === 'VPN' && enabled) {
        get().logEvent({
          protocol: 'VPN',
          category: 'VPN',
          sourceDeviceId: deviceId,
          summary: `VPN tunnel service established on ${dev.hostname}.`,
          severity: 'success',
        });
      }
    }
  },

  addRoute: (deviceId, routeInput) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const route: Route = { ...routeInput, id: `rt-${Date.now().toString(36)}` };
    const devices = project.devices.map((d) =>
      d.id === deviceId ? { ...d, routes: [...d.routes, route] } : d
    );
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    get().logEvent({
      protocol: 'L3',
      category: 'Network',
      sourceDeviceId: deviceId,
      summary: `Added static route ${route.destination} via ${route.nextHop}.`,
      severity: 'info',
    });
    get().pushToast(`Added route ${route.destination}`, 'success');
  },

  updateRoute: (deviceId, routeId, patch) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.map((d) =>
      d.id === deviceId
        ? { ...d, routes: d.routes.map((r) => (r.id === routeId ? { ...r, ...patch } : r)) }
        : d
    );
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
  },

  deleteRoute: (deviceId, routeId) => {
    const { project, past } = get();
    const snap = cloneTopo(project.devices, project.cables);
    const devices = project.devices.map((d) =>
      d.id === deviceId ? { ...d, routes: d.routes.filter((r) => r.id !== routeId) } : d
    );
    const activeLab = computeLabUpdate(project, devices, project.cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, devices, activeLab, updatedAt: new Date().toISOString() },
      isDirty: true,
    });
    get().pushToast('Deleted static route', 'info');
  },

  // Shared Firewall Policy CRUD
  addFirewallPolicy: (deviceId, policyInput) => {
    const { project } = get();
    const dev = project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const nextNum =
      dev.firewallPolicies.reduce((m, p) => Math.max(m, p.policyId || 0), 0) + 1;
    const policy: FirewallPolicy = {
      ...policyInput,
      id: `pol-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      policyId: policyInput.policyId ?? nextNum,
      hitCount: policyInput.hitCount ?? 0,
    };
    get().updateDevice(deviceId, {
      firewallPolicies: [...dev.firewallPolicies, policy],
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Firewall',
      sourceDeviceId: deviceId,
      summary: `Created firewall policy #${policy.policyId} "${policy.name}" (${policy.action.toUpperCase()}) on ${dev.hostname}.`,
      severity: policy.action === 'allow' ? 'info' : 'warning',
    });
    get().pushToast(`Added policy "${policy.name}"`, 'success');
  },

  updateFirewallPolicy: (deviceId, policyId, patch) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    get().updateDevice(deviceId, {
      firewallPolicies: dev.firewallPolicies.map((p) =>
        p.id === policyId ? { ...p, ...patch } : p
      ),
    });
    const updated = dev.firewallPolicies.find((p) => p.id === policyId);
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Firewall',
      sourceDeviceId: deviceId,
      summary: `Updated firewall policy "${updated?.name || policyId}" on ${dev.hostname}.`,
      severity: 'info',
    });
  },

  deleteFirewallPolicy: (deviceId, policyId) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const target = dev.firewallPolicies.find((p) => p.id === policyId);
    get().updateDevice(deviceId, {
      firewallPolicies: dev.firewallPolicies.filter((p) => p.id !== policyId),
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Firewall',
      sourceDeviceId: deviceId,
      summary: `Deleted firewall policy "${target?.name || policyId}" on ${dev.hostname}.`,
      severity: 'warning',
    });
    get().pushToast('Firewall policy deleted', 'info');
  },

  duplicateFirewallPolicy: (deviceId, policyId) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const orig = dev.firewallPolicies.find((p) => p.id === policyId);
    if (!orig) return;
    const nextNum =
      dev.firewallPolicies.reduce((m, p) => Math.max(m, p.policyId || 0), 0) + 1;
    const copy: FirewallPolicy = {
      ...orig,
      id: `pol-${Date.now().toString(36)}`,
      policyId: nextNum,
      name: `${orig.name}-Copy`,
      hitCount: 0,
    };
    get().updateDevice(deviceId, {
      firewallPolicies: [...dev.firewallPolicies, copy],
    });
    get().pushToast(`Duplicated "${orig.name}"`, 'success');
  },

  reorderFirewallPolicy: (deviceId, policyId, direction) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const arr = [...dev.firewallPolicies];
    const idx = arr.findIndex((p) => p.id === policyId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= arr.length) return;
    [arr[idx], arr[targetIdx]] = [arr[targetIdx], arr[idx]];
    get().updateDevice(deviceId, { firewallPolicies: arr });
  },

  incrementPolicyHit: (deviceId, policyId) => {
    set((s) => ({
      project: {
        ...s.project,
        devices: s.project.devices.map((d) =>
          d.id === deviceId
            ? {
                ...d,
                firewallPolicies: d.firewallPolicies.map((p) =>
                  p.id === policyId ? { ...p, hitCount: (p.hitCount || 0) + 1 } : p
                ),
              }
            : d
        ),
      },
    }));
  },

  updateSecurityProfile: (deviceId, profileId, patch) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev || !dev.securityProfiles) return;
    get().updateDevice(deviceId, {
      securityProfiles: dev.securityProfiles.map((sp) =>
        sp.id === profileId ? { ...sp, ...patch } : sp
      ),
    });
  },

  saveVpnTunnel: (deviceId, tunnel) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const existing = dev.vpnTunnels || [];
    const vpnServiceUp = dev.services.some((s) => s.name === 'VPN' && s.enabled) && dev.powerState === 'on';
    const nextTunnel: VpnTunnelConfig = {
      ...tunnel,
      status: tunnel.enabled && vpnServiceUp ? 'up' : 'down',
    };
    const exists = existing.some((t) => t.id === tunnel.id);
    const updated = exists
      ? existing.map((t) => (t.id === tunnel.id ? nextTunnel : t))
      : [...existing, nextTunnel];

    // Automatically ensure static route to remote networks when IPsec tunnel is up
    let nextRoutes = [...dev.routes];
    if (nextTunnel.status === 'up' && nextTunnel.type === 'ipsec') {
      for (const remCidr of nextTunnel.remoteNetworks) {
        if (!nextRoutes.some((r) => r.destination === remCidr)) {
          nextRoutes.push({
            id: `rt-vpn-${nextTunnel.id}-${remCidr}`,
            destination: remCidr,
            nextHop: nextTunnel.peerAddress,
            interfaceName: nextTunnel.localInterface,
            administrativeDistance: 10,
            status: 'active',
            type: 'static',
            comment: `VPN ${nextTunnel.name}`,
          });
        }
      }
    }

    get().updateDevice(deviceId, { vpnTunnels: updated, routes: nextRoutes });
    get().logEvent({
      protocol: 'VPN',
      category: 'VPN',
      sourceDeviceId: deviceId,
      summary: `VPN tunnel "${nextTunnel.name}" is now ${nextTunnel.status.toUpperCase()} (${nextTunnel.peerAddress}).`,
      severity: nextTunnel.status === 'up' ? 'success' : 'warning',
    });
    get().pushToast(`VPN tunnel "${nextTunnel.name}" ${nextTunnel.status.toUpperCase()}`, nextTunnel.status === 'up' ? 'success' : 'warning');
  },

  deleteVpnTunnel: (deviceId, tunnelId) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev || !dev.vpnTunnels) return;
    get().updateDevice(deviceId, {
      vpnTunnels: dev.vpnTunnels.filter((t) => t.id !== tunnelId),
    });
    get().pushToast('VPN tunnel removed', 'info');
  },

  // Fault Injector
  injectFault: (faultType, deviceId, interfaceId) => {
    const { project } = get();
    const device = project.devices.find((d) => d.id === deviceId);
    if (!device) return { ok: false, message: 'Device not found.' };

    const iface =
      (interfaceId ? device.interfaces.find((i) => i.id === interfaceId) : undefined) ||
      device.interfaces.find((i) => i.type !== 'power');

    const now = new Date().toISOString();
    const faultId = `flt-${Date.now().toString(36)}`;
    let fault: Fault | null = null;

    if (faultType === 'cable_unplugged') {
      const cable = project.cables.find(
        (c) =>
          c.type !== 'power' &&
          (c.sourceDeviceId === device.id || c.targetDeviceId === device.id) &&
          (!iface || c.sourceInterfaceId === iface.id || c.targetInterfaceId === iface.id)
      );
      if (!cable) return { ok: false, message: `No data cable found on ${device.hostname}.` };
      fault = {
        id: faultId,
        faultType,
        title: `Cable Unplugged (${device.hostname})`,
        description: `Physically disconnected cable on ${device.hostname}${iface ? `:${iface.name}` : ''}.`,
        severity: 'critical',
        deviceId: device.id,
        interfaceId: iface?.id,
        cableId: cable.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, removedCable: cable },
      };
      set((s) => ({
        project: {
          ...s.project,
          cables: s.project.cables.filter((c) => c.id !== cable.id),
          faults: [fault!, ...s.project.faults],
        },
        isDirty: true,
      }));
    } else if (faultType === 'wrong_vlan') {
      if (!iface) return { ok: false, message: 'No configurable interface found.' };
      const wrongVlan = iface.vlanId === 99 ? 88 : 99;
      fault = {
        id: faultId,
        faultType,
        title: `Wrong VLAN (${device.hostname}:${iface.name})`,
        description: `Reassigned ${device.hostname}:${iface.name} from VLAN ${iface.vlanId} to isolated VLAN ${wrongVlan}.`,
        severity: 'critical',
        deviceId: device.id,
        interfaceId: iface.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, prevVlanId: iface.vlanId, targetDeviceId: device.id, targetInterfaceId: iface.id },
      };
      get().updateInterface(device.id, iface.id, { vlanId: wrongVlan });
      get().addFault(fault);
    } else if (faultType === 'dhcp_failure') {
      const dhcpSvc = device.services.find((s) => s.name === 'DHCP');
      if (!dhcpSvc) return { ok: false, message: `${device.hostname} does not run DHCP.` };
      fault = {
        id: faultId,
        faultType,
        title: `DHCP Failure (${device.hostname})`,
        description: `Stopped DHCP service on ${device.hostname}.`,
        severity: 'critical',
        deviceId: device.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, prevServiceName: 'DHCP', prevServiceEnabled: dhcpSvc.enabled, targetDeviceId: device.id },
      };
      get().toggleService(device.id, 'DHCP', false);
      get().addFault(fault);
    } else if (faultType === 'dns_failure') {
      const dnsSvc = device.services.find((s) => s.name === 'DNS');
      if (!dnsSvc) return { ok: false, message: `${device.hostname} does not run DNS.` };
      fault = {
        id: faultId,
        faultType,
        title: `DNS Failure (${device.hostname})`,
        description: `Stopped DNS resolver on ${device.hostname}.`,
        severity: 'warning',
        deviceId: device.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, prevServiceName: 'DNS', prevServiceEnabled: dnsSvc.enabled, targetDeviceId: device.id },
      };
      get().toggleService(device.id, 'DNS', false);
      get().addFault(fault);
    } else if (faultType === 'ip_conflict') {
      if (!iface) return { ok: false, message: 'No IP interface found.' };
      const conflictIp =
        project.devices
          .flatMap((d) => (d.id !== device.id ? d.interfaces : []))
          .find((i) => i.ip && i.type !== 'power')?.ip || '192.168.10.1';
      fault = {
        id: faultId,
        faultType,
        title: `IP Conflict (${device.hostname}:${iface.name})`,
        description: `Assigned duplicate IP ${conflictIp} onto ${device.hostname}:${iface.name}.`,
        severity: 'critical',
        deviceId: device.id,
        interfaceId: iface.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, prevIp: iface.ip, prevCidr: iface.cidr, targetDeviceId: device.id, targetInterfaceId: iface.id },
      };
      get().updateInterface(device.id, iface.id, { ip: conflictIp, cidr: iface.cidr ?? 24 });
      get().addFault(fault);
    } else if (faultType === 'gateway_down') {
      fault = {
        id: faultId,
        faultType,
        title: `Gateway Down (${device.hostname})`,
        description: `Powered off gateway device ${device.hostname}.`,
        severity: 'critical',
        deviceId: device.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, prevPowerState: device.powerState, targetDeviceId: device.id },
      };
      get().setDevicePower(device.id, 'off');
      get().addFault(fault);
    } else if (faultType === 'poe_failure') {
      if (!iface) return { ok: false, message: 'No interface found.' };
      fault = {
        id: faultId,
        faultType,
        title: `PoE Failure (${device.hostname}:${iface.name})`,
        description: `Disabled PoE power/link on ${device.hostname}:${iface.name}.`,
        severity: 'warning',
        deviceId: device.id,
        interfaceId: iface.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, prevEnabled: iface.enabled, targetDeviceId: device.id, targetInterfaceId: iface.id },
      };
      get().updateInterface(device.id, iface.id, { enabled: false });
      get().addFault(fault);
    } else if (faultType === 'network_loop') {
      fault = {
        id: faultId,
        faultType,
        title: `Network Loop (${device.hostname})`,
        description: `Broadcast storm / switching loop detected involving ${device.hostname}.`,
        severity: 'critical',
        deviceId: device.id,
        resolved: false,
        timestamp: now,
        restoreData: { kind: faultType, targetDeviceId: device.id },
      };
      get().addFault(fault);
      get().recordPacket({
        sourceIp: '192.168.10.2',
        destinationIp: '255.255.255.255',
        protocol: 'ARP',
        info: `Broadcast storm loop detected on ${device.hostname}`,
        deviceId: device.id,
        action: 'deny',
      });
    }

    if (fault) {
      get().logEvent({
        protocol: 'SYSTEM',
        category: 'Security',
        sourceDeviceId: device.id,
        summary: `Fault injected: ${fault.title}.`,
        severity: 'error',
      });
      get().pushToast(`Injected fault: ${fault.title}`, 'warning');
      return { ok: true, message: fault.description };
    }
    return { ok: false, message: 'Unsupported fault type.' };
  },

  clearFault: (faultId) => {
    const fault = get().project.faults.find((f) => f.id === faultId);
    if (!fault) return;
    const rd = fault.restoreData;
    if (rd) {
      if (rd.kind === 'cable_unplugged' && rd.removedCable) {
        set((s) => ({
          project: {
            ...s.project,
            cables: [...s.project.cables, rd.removedCable!],
          },
        }));
      } else if (rd.kind === 'wrong_vlan' && rd.targetDeviceId && rd.targetInterfaceId && rd.prevVlanId !== undefined) {
        get().updateInterface(rd.targetDeviceId, rd.targetInterfaceId, { vlanId: rd.prevVlanId });
      } else if ((rd.kind === 'dhcp_failure' || rd.kind === 'dns_failure') && rd.targetDeviceId && rd.prevServiceName) {
        get().toggleService(rd.targetDeviceId, rd.prevServiceName, rd.prevServiceEnabled ?? true);
      } else if (rd.kind === 'ip_conflict' && rd.targetDeviceId && rd.targetInterfaceId) {
        get().updateInterface(rd.targetDeviceId, rd.targetInterfaceId, { ip: rd.prevIp, cidr: rd.prevCidr });
      } else if (rd.kind === 'gateway_down' && rd.targetDeviceId) {
        get().setDevicePower(rd.targetDeviceId, rd.prevPowerState ?? 'on');
      } else if (rd.kind === 'poe_failure' && rd.targetDeviceId && rd.targetInterfaceId) {
        get().updateInterface(rd.targetDeviceId, rd.targetInterfaceId, { enabled: rd.prevEnabled ?? true });
      }
    }
    set((s) => ({
      project: {
        ...s.project,
        faults: s.project.faults.filter((f) => f.id !== faultId),
      },
      isDirty: true,
    }));
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Network',
      sourceDeviceId: fault.deviceId,
      summary: `Cleared fault: ${fault.title}.`,
      severity: 'success',
    });
    get().pushToast(`Cleared fault: ${fault.title}`, 'success');
  },

  clearAllFaults: () => {
    const ids = get().project.faults.map((f) => f.id);
    for (const id of ids) {
      get().clearFault(id);
    }
  },

  toggleCablingMode: (active) => {
    const next = active !== undefined ? active : !get().cablingMode;
    set({ cablingMode: next, cablingSourceId: null, cablingTargetId: null });
    if (next) {
      get().pushToast('Cable mode: select source device, then destination device', 'info');
    }
  },

  selectCablingDevice: (deviceId) => {
    const { cablingSourceId } = get();
    if (!cablingSourceId) {
      set({ cablingSourceId: deviceId });
      return;
    }
    if (cablingSourceId === deviceId) {
      get().pushToast('Select a different target device to connect.', 'warning');
      return;
    }
    set({ cablingTargetId: deviceId });
  },

  cancelCablingPair: () => set({ cablingSourceId: null, cablingTargetId: null }),

  addCable: (sourceDeviceId, sourceInterfaceId, targetDeviceId, targetInterfaceId, type, label) => {
    const { project, past } = get();
    const validation = validateNewCable(
      project.cables,
      project.devices,
      sourceDeviceId,
      sourceInterfaceId,
      targetDeviceId,
      targetInterfaceId,
      type
    );
    if (!validation.valid) return { ok: false, error: validation.error };
    const snap = cloneTopo(project.devices, project.cables);
    const cable: Cable = {
      id: `cbl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      sourceDeviceId,
      sourceInterfaceId,
      targetDeviceId,
      targetInterfaceId,
      type,
      label,
    };
    const cables = [...project.cables, cable];
    const activeLab = computeLabUpdate(project, project.devices, cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, cables, activeLab, updatedAt: new Date().toISOString() },
      cablingSourceId: null,
      cablingTargetId: null,
      selectedCableId: cable.id,
      selectedDeviceId: null,
      isDirty: true,
    });
    const src = project.devices.find((d) => d.id === sourceDeviceId);
    const dst = project.devices.find((d) => d.id === targetDeviceId);
    get().logEvent({
      protocol: 'L2',
      category: 'Interface',
      sourceDeviceId,
      destinationDeviceId: targetDeviceId,
      summary: `Connected ${src?.hostname || sourceDeviceId} to ${dst?.hostname || targetDeviceId} (${type.toUpperCase()}).`,
      severity: 'success',
    });
    get().pushToast('Physical cable connected', 'success');
    return { ok: true };
  },

  deleteCable: (cableId) => {
    const { project, past, selectedCableId } = get();
    const cable = project.cables.find((c) => c.id === cableId);
    if (!cable) return;
    const snap = cloneTopo(project.devices, project.cables);
    const cables = project.cables.filter((c) => c.id !== cableId);
    const activeLab = computeLabUpdate(project, project.devices, cables);
    set({
      past: [...past.slice(-29), snap],
      future: [],
      project: { ...project, cables, activeLab, updatedAt: new Date().toISOString() },
      selectedCableId: selectedCableId === cableId ? null : selectedCableId,
      isDirty: true,
    });
    get().logEvent({
      protocol: 'L2',
      category: 'Interface',
      sourceDeviceId: cable.sourceDeviceId,
      destinationDeviceId: cable.targetDeviceId,
      summary: `Disconnected cable (${cable.type.toUpperCase()}).`,
      severity: 'warning',
    });
    get().pushToast('Cable disconnected', 'info');
  },

  startLab: (labId) => {
    const scenario = LAB_SCENARIOS.find((l) => l.id === labId);
    if (!scenario) return;
    const topo = scenario.buildTopology();
    const { completedIds, score } = evaluateLabProgress(scenario, topo.devices, topo.cables);
    const now = new Date().toISOString();
    const labProject: Project = {
      id: `proj-lab-${scenario.id}`,
      name: scenario.title,
      description: scenario.description,
      createdAt: now,
      updatedAt: now,
      devices: topo.devices,
      cables: topo.cables,
      vlans: topo.vlans,
      subnets: topo.subnets,
      faults: [],
      activeLab: {
        labId: scenario.id,
        startedAt: now,
        completedObjectiveIds: completedIds,
        score,
        revealedHints: [],
      },
    };
    set({
      project: labProject,
      activeTab: 'topology',
      selectedDeviceId: topo.devices[0]?.id || null,
      selectedCableId: null,
      cliDeviceId: null,
      labOpened: true,
      cablingMode: false,
      cablingSourceId: null,
      cablingTargetId: null,
      past: [],
      future: [],
      isDirty: true,
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'System',
      summary: `Started lab scenario: ${scenario.title} (${scenario.difficulty}).`,
      severity: 'info',
    });
    get().pushToast(`Lab started: ${scenario.title}`, 'success');
  },

  exitLab: () => {
    const defaultProj = createDefaultProject();
    set({
      project: defaultProj,
      activeTab: 'labs',
      selectedDeviceId: defaultProj.devices[0]?.id || null,
      selectedCableId: null,
      cliDeviceId: null,
      past: [],
      future: [],
      isDirty: false,
    });
    get().pushToast('Exited lab and restored HQ topology', 'info');
  },

  revealLabHint: (objectiveId) => {
    const active = get().project.activeLab;
    if (!active || active.revealedHints.includes(objectiveId)) return;
    set((s) => ({
      project: {
        ...s.project,
        activeLab: s.project.activeLab
          ? {
              ...s.project.activeLab,
              revealedHints: [...s.project.activeLab.revealedHints, objectiveId],
            }
          : null,
      },
    }));
  },

  evaluateActiveLab: () => {
    const { project } = get();
    const updated = computeLabUpdate(project, project.devices, project.cables);
    if (!updated) return;
    set({ project: { ...project, activeLab: updated } });
  },

  saveCurrentProject: async () => {
    const { project } = get();
    try {
      await saveProjectToDb(project);
      const list = await listProjectsFromDb();
      set({ projects: list, isDirty: false });
      get().logEvent({
        protocol: 'SYSTEM',
        category: 'System',
        summary: `Saved project "${project.name}" to browser IndexedDB.`,
        severity: 'success',
      });
      get().pushToast(`Saved "${project.name}"`, 'success');
    } catch {
      get().pushToast('Could not save project to IndexedDB.', 'error');
    }
  },

  saveSnapshot: async (name) => {
    const { project } = get();
    try {
      await saveSnapshotToDb(project, name);
      const snapshots = await listSnapshotsFromDb();
      set({ snapshots });
      get().pushToast(`Snapshot "${name || 'Saved'}" created`, 'success');
    } catch {
      get().pushToast('Failed to create snapshot.', 'error');
    }
  },

  loadProject: (project) => {
    set({
      project: JSON.parse(JSON.stringify(project)),
      selectedDeviceId: project.devices[0]?.id || null,
      selectedCableId: null,
      cliDeviceId: null,
      labOpened: true,
      activeTab: 'topology',
      cablingMode: false,
      cablingSourceId: null,
      cablingTargetId: null,
      past: [],
      future: [],
      isDirty: false,
      projectsModalOpen: false,
    });
    get().pushToast(`Loaded project "${project.name}"`, 'success');
  },

  loadSnapshot: (snapshot) => {
    get().loadProject(snapshot.data);
    get().pushToast(`Restored snapshot "${snapshot.name}"`, 'success');
  },

  deleteSnapshot: async (snapshotId) => {
    await deleteSnapshotFromDb(snapshotId);
    const snapshots = await listSnapshotsFromDb();
    set({ snapshots });
    get().pushToast('Snapshot deleted', 'info');
  },

  deleteSavedProject: async (projectId) => {
    await deleteProjectFromDb(projectId);
    const projects = await listProjectsFromDb();
    set({ projects });
    get().pushToast('Saved project removed', 'info');
  },

  resetToDefaultProject: () => {
    const fresh = createDefaultProject();
    set({
      project: fresh,
      selectedDeviceId: fresh.devices[0]?.id || null,
      selectedCableId: null,
      cliDeviceId: null,
      labOpened: true,
      activeTab: 'topology',
      past: [],
      future: [],
      isDirty: true,
      projectsModalOpen: false,
    });
    get().pushToast('Opened default HQ corporate topology', 'info');
  },

  addVlan: (vlan) => {
    set((s) => ({
      project: {
        ...s.project,
        vlans: [...s.project.vlans.filter((v) => v.id !== vlan.id), vlan].sort((a, b) => a.id - b.id),
      },
      isDirty: true,
    }));
  },

  addSubnet: (subnet) => {
    set((s) => ({
      project: {
        ...s.project,
        subnets: [...s.project.subnets.filter((x) => x.id !== subnet.id), subnet],
      },
      isDirty: true,
    }));
  },

  addFault: (fault) => {
    set((s) => ({
      project: { ...s.project, faults: [fault, ...s.project.faults] },
      isDirty: true,
    }));
  },

  saveDeviceStartupConfig: (deviceId, configText) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const savedAt = new Date().toISOString();
    get().updateDevice(deviceId, {
      startupConfig: configText,
      startupConfigSavedAt: savedAt,
      startupState: {
        hostname: dev.hostname,
        defaultGateway: dev.defaultGateway,
        dnsServer: dev.dnsServer,
        interfaces: JSON.parse(JSON.stringify(dev.interfaces)),
        routes: JSON.parse(JSON.stringify(dev.routes)),
        firewallPolicies: JSON.parse(JSON.stringify(dev.firewallPolicies)),
      },
    });
    get().pushToast(`Saved startup-config on ${dev.hostname}`, 'success');
  },

  rebootDeviceToStartup: (deviceId) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    get().updateDevice(deviceId, { powerState: 'rebooting' });
    setTimeout(() => {
      const current = get().project.devices.find((d) => d.id === deviceId);
      if (!current) return;
      const restore = current.startupState;
      const patch: Partial<Device> = { powerState: 'on', uptimeSeconds: 1 };
      if (restore) {
        patch.hostname = restore.hostname;
        patch.defaultGateway = restore.defaultGateway;
        patch.dnsServer = restore.dnsServer;
        patch.interfaces = JSON.parse(JSON.stringify(restore.interfaces));
        patch.routes = JSON.parse(JSON.stringify(restore.routes));
        patch.firewallPolicies = JSON.parse(JSON.stringify(restore.firewallPolicies));
      }
      const devices = get().project.devices.map((d) =>
        d.id === deviceId ? { ...d, ...patch } : d
      );
      const activeLab = computeLabUpdate(get().project, devices, get().project.cables);
      set((s) => ({
        project: { ...s.project, devices, activeLab, updatedAt: new Date().toISOString() },
      }));
      get().logEvent({
        protocol: 'SYSTEM',
        category: 'Device',
        sourceDeviceId: deviceId,
        summary: `${current.hostname} reloaded${restore ? ' from saved startup-config' : ''}.`,
        severity: 'success',
      });
      get().pushToast(`${current.hostname} reload complete`, 'success');
    }, 1200);
  },

  upsertFirewallAddress: (deviceId, name, value, addrType) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev || !dev.firewallObjects) return;
    const existing = dev.firewallObjects.addresses;
    const exists = existing.some((a) => a.name.toLowerCase() === name.toLowerCase());
    const addresses = exists
      ? existing.map((a) =>
          a.name.toLowerCase() === name.toLowerCase() ? { ...a, value, type: addrType } : a
        )
      : [...existing, { id: `addr-${Date.now().toString(36)}`, name, value, type: addrType }];
    get().updateDevice(deviceId, {
      firewallObjects: { ...dev.firewallObjects, addresses },
    });
  },

  setOsManagerOpen: (open) => set({ osManagerOpen: open }),

  uploadOsImage: async (file, overrides, fallbackDevice) => {
    try {
      const { record, blob } = await processUploadedOsFile(file, overrides, fallbackDevice);
      await saveOsImageToDb(record, blob);
      set((s) => ({
        osImages: [record, ...s.osImages.filter((x) => x.id !== record.id)],
      }));
      get().logEvent({
        protocol: 'SYSTEM',
        category: 'System',
        sourceDeviceId: fallbackDevice?.id,
        summary: `Uploaded OS "${record.name} v${record.version}" (${record.fileName}) to OS Library.`,
        severity: 'success',
      });
      get().pushToast(
        record.blobStored
          ? `Uploaded OS: ${record.name}`
          : `Saved OS metadata: ${record.name} (file > 200 MB kept as checksum/metadata)`,
        'success'
      );
      return record;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload OS image.';
      get().pushToast(msg, 'error');
      return null;
    }
  },

  deleteOsImage: async (id) => {
    try {
      await deleteOsImageFromDb(id);
      set((s) => ({
        osImages: s.osImages.filter((x) => x.id !== id),
      }));
      get().pushToast('Removed OS image from library', 'info');
    } catch {
      get().pushToast('Failed to delete OS image.', 'error');
    }
  },

  mountCustomOsOnDevice: (deviceId, image, runtimeOverride) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev) return;

    const prevProfile = dev.osProfile || {};
    const backup = prevProfile.defaultOsBackup || {
      firmwareVersion: dev.firmwareVersion,
      cliPromptStyle: dev.cliPromptStyle,
      osFamily: prevProfile.osFamily,
    };

    const osFamily = runtimeOverride?.osFamily || image.osFamily;
    const cliPromptStyle = runtimeOverride?.cliPromptStyle || image.cliPromptStyle;
    const launchMode = runtimeOverride?.launchMode || image.launchMode;

    const mergedWinFiles =
      image.files && (osFamily === 'windows' || osFamily === 'windows_server')
        ? { ...(prevProfile.winFiles || {}), ...image.files }
        : prevProfile.winFiles;
    const mergedLinuxFs =
      image.files && osFamily !== 'windows' && osFamily !== 'windows_server'
        ? { ...(prevProfile.linuxFs || {}), ...image.files }
        : prevProfile.linuxFs;
    const mergedPackages =
      image.packages && image.packages.length > 0
        ? Array.from(new Set([...(prevProfile.linuxPackages || []), ...image.packages]))
        : prevProfile.linuxPackages;

    get().updateDevice(deviceId, {
      firmwareVersion: `${image.name} ${image.version}`,
      cliPromptStyle,
      startupConfig: image.configText ? image.configText : dev.startupConfig,
      osProfile: {
        ...prevProfile,
        osFamily,
        winFiles: mergedWinFiles,
        linuxFs: mergedLinuxFs,
        linuxPackages: mergedPackages,
        defaultOsBackup: backup,
        customHtml:
          image.htmlContent
            ? {
                fileName: image.fileName,
                title: image.name,
                fileSize: image.fileSize,
                checksum: image.checksum,
                content: image.htmlContent,
                uploadedAt: image.uploadedAt,
                imageId: image.id,
              }
            : prevProfile.customHtml,
        customOs: {
          imageId: image.id,
          name: image.name,
          version: image.version,
          fileName: image.fileName,
          fileSize: image.fileSize,
          checksum: image.checksum,
          checksumPartial: image.checksumPartial,
          kind: image.kind,
          osFamily,
          cliPromptStyle,
          launchMode,
          banner: image.banner,
          customCommands: image.customCommands,
          bootedAt: new Date().toISOString(),
        },
      },
    });

    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      sourceDeviceId: deviceId,
      summary: `Booted custom OS "${image.name} v${image.version}" (${image.fileName}) on ${dev.hostname}.`,
      severity: 'success',
    });
    get().pushToast(`Booted ${image.name} on ${dev.hostname}`, 'success');
  },

  unmountCustomOsFromDevice: (deviceId) => {
    const dev = get().project.devices.find((d) => d.id === deviceId);
    if (!dev || (!dev.osProfile?.customOs && !dev.osProfile?.customHtml)) return;
    const backup = dev.osProfile.defaultOsBackup;
    const nextProfile: DeviceOsProfile = { ...dev.osProfile };
    delete nextProfile.customOs;
    delete nextProfile.customHtml;
    delete nextProfile.defaultOsBackup;
    if (backup) {
      nextProfile.osFamily = backup.osFamily;
    }
    get().updateDevice(deviceId, {
      firmwareVersion: backup?.firmwareVersion || dev.firmwareVersion,
      cliPromptStyle: backup?.cliPromptStyle || dev.cliPromptStyle,
      osProfile: nextProfile,
    });
    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      sourceDeviceId: deviceId,
      summary: `Restored default OS on ${dev.hostname}.`,
      severity: 'info',
    });
    get().pushToast(`Restored default OS on ${dev.hostname}`, 'info');
  },

  createDeviceFromOsImage: (image, options) => {
    const st = get();
    const existing = st.project.devices;
    const baseHost = sanitizeHostname(options?.hostname || image.name);
    let hostname = baseHost;
    let suffix = 2;
    while (existing.some((d) => d.hostname.toLowerCase() === hostname.toLowerCase())) {
      hostname = `${baseHost.slice(0, 16)}-${suffix++}`;
    }

    const category: DeviceCategory =
      options?.category ||
      image.deviceCategory ||
      (image.osFamily === 'windows_server'
        ? 'Server'
        : image.osFamily === 'windows' || image.osFamily === 'linux'
        ? 'PC'
        : image.cliPromptStyle === 'fortigate' || image.cliPromptStyle === 'sophos'
        ? 'Firewall'
        : image.cliPromptStyle === 'cisco' || image.cliPromptStyle === 'huawei' || image.cliPromptStyle === 'ruckus'
        ? 'Switch'
        : 'Server');

    const count = existing.length;
    const position = options?.position || {
      x: 240 + (count % 5) * 210,
      y: 180 + Math.floor(count / 5) * 140,
    };

    const id = `dev-custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const newDevice: Device = {
      id,
      templateId: image.kind === 'html' ? 'custom-html-device' : 'custom-os-device',
      hostname,
      displayName: image.name,
      vendor: 'Generic',
      model: image.kind === 'html' ? 'Custom HTML Device' : `Custom ${image.name}`.slice(0, 28),
      category,
      position,
      powerState: 'on',
      location: 'Custom Lab Rack',
      rackPosition: null,
      rackHeightU: 1,
      powerDrawWatts: 25,
      notes: `Created from uploaded file: ${image.fileName}`,
      cliPromptStyle: image.cliPromptStyle,
      firmwareVersion: `${image.name} ${image.version}`,
      interfaces: [
        {
          id: `${id}-eth0`,
          name: 'eth0',
          type: 'ethernet',
          mac: generateMac(`${id}-eth0`),
          enabled: true,
          vlanId: 10,
          portMode: 'access',
          speedMbps: 1000,
          duplex: 'full',
          description: 'Primary network interface',
        },
        {
          id: `${id}-eth1`,
          name: 'eth1',
          type: 'ethernet',
          mac: generateMac(`${id}-eth1`),
          enabled: true,
          vlanId: 10,
          portMode: 'access',
          speedMbps: 1000,
          duplex: 'full',
          description: 'Secondary network interface',
        },
      ],
      services: [
        { name: 'Web GUI', enabled: true, port: 80, protocol: 'TCP', description: 'Uploaded device web UI' },
        { name: 'SSH', enabled: true, port: 22, protocol: 'TCP', description: 'Remote shell access' },
      ],
      routes: [],
      firewallPolicies: [],
      serialNumber: `HTML-${Date.now().toString(36).toUpperCase().slice(-6)}`,
      uptimeSeconds: 1,
      osProfile: {
        osFamily: image.osFamily,
        winFiles:
          image.files && (image.osFamily === 'windows' || image.osFamily === 'windows_server')
            ? { ...image.files }
            : undefined,
        linuxFs:
          image.files && image.osFamily !== 'windows' && image.osFamily !== 'windows_server'
            ? { ...image.files }
            : undefined,
        linuxPackages: image.packages ? [...image.packages] : undefined,
        customHtml: image.htmlContent
          ? {
              fileName: image.fileName,
              title: image.name,
              fileSize: image.fileSize,
              checksum: image.checksum,
              content: image.htmlContent,
              uploadedAt: image.uploadedAt,
              imageId: image.id,
            }
          : undefined,
        customOs: {
          imageId: image.id,
          name: image.name,
          version: image.version,
          fileName: image.fileName,
          fileSize: image.fileSize,
          checksum: image.checksum,
          checksumPartial: image.checksumPartial,
          kind: image.kind,
          osFamily: image.osFamily,
          cliPromptStyle: image.cliPromptStyle,
          launchMode: image.launchMode,
          banner: image.banner,
          customCommands: image.customCommands,
          bootedAt: new Date().toISOString(),
        },
      },
    };

    const past = [...st.past, cloneTopo(st.project.devices, st.project.cables)].slice(-30);
    const devices = [...st.project.devices, newDevice];
    const activeLab = computeLabUpdate(st.project, devices, st.project.cables);

    set({
      past,
      future: [],
      isDirty: true,
      selectedDeviceId: newDevice.id,
      project: { ...st.project, devices, activeLab, updatedAt: new Date().toISOString() },
      ...(options?.openImmediately ? { activeOsDeviceId: newDevice.id } : {}),
    });

    get().logEvent({
      protocol: 'SYSTEM',
      category: 'Device',
      sourceDeviceId: newDevice.id,
      summary: `Added new device ${newDevice.hostname} from uploaded ${image.kind.toUpperCase()} "${image.fileName}".`,
      severity: 'success',
    });
    get().pushToast(`Added new device: ${newDevice.hostname}`, 'success');
    return newDevice;
  },
}));
