import { useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  FolderOpen,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import {
  exportProjectJson,
  parseImportedProjectJson,
} from '../../engine/persistenceEngine';

export function ProjectsModal() {
  const {
    project,
    projects,
    snapshots,
    projectsModalOpen,
    setProjectsModalOpen,
    saveCurrentProject,
    saveSnapshot,
    loadProject,
    loadSnapshot,
    deleteSnapshot,
    deleteSavedProject,
    renameSavedProject,
    duplicateProject,
    resetToDefaultProject,
    pushToast,
  } = useNetworkStore();

  const [snapshotName, setSnapshotName] = useState('');
  const [tab, setTab] = useState<'projects' | 'snapshots'>('projects');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  if (!projectsModalOpen) return null;

  const commitRename = async () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      await renameSavedProject(editingId, trimmed);
    }
    setEditingId(null);
    setEditingName('');
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseImportedProjectJson(String(reader.result));
        loadProject(parsed);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Invalid JSON file', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCreateSnapshot = async () => {
    await saveSnapshot(snapshotName.trim() || `${project.name} · ${new Date().toLocaleTimeString()}`);
    setSnapshotName('');
  };

  return (
    <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div className="w-full max-w-2xl bg-[#1B2638] border border-[#29374A] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#29374A] flex items-center justify-between bg-[#111827]">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#E5E7EB]">
            <FolderOpen className="w-4 h-4 text-[#2585F5]" />
            Projects &amp; Snapshots
          </div>
          <button
            type="button"
            onClick={() => setProjectsModalOpen(false)}
            className="text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Actions strip */}
        <div className="px-5 py-3 border-b border-[#29374A] flex flex-wrap items-center gap-2 bg-[#0B1120]/50">
          <button
            type="button"
            onClick={() => void saveCurrentProject()}
            className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save Project
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleImport}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#E5E7EB] text-[12px] flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={() => {
              exportProjectJson(project);
              pushToast('Exported project JSON', 'success');
            }}
            className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#E5E7EB] text-[12px] flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={resetToDefaultProject}
            className="h-8 px-3 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB] text-[12px] flex items-center gap-1.5 ml-auto cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Default
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 flex border-b border-[#29374A] bg-[#111827]/40">
          <button
            type="button"
            onClick={() => setTab('projects')}
            className={`px-3 py-2.5 text-[12px] font-medium border-b-2 cursor-pointer ${
              tab === 'projects'
                ? 'border-[#2585F5] text-[#E5E7EB]'
                : 'border-transparent text-[#94A3B8] hover:text-[#E5E7EB]'
            }`}
          >
            Saved Projects ({projects.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('snapshots')}
            className={`px-3 py-2.5 text-[12px] font-medium border-b-2 cursor-pointer ${
              tab === 'snapshots'
                ? 'border-[#2585F5] text-[#E5E7EB]'
                : 'border-transparent text-[#94A3B8] hover:text-[#E5E7EB]'
            }`}
          >
            Snapshots ({snapshots.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {tab === 'projects' && (
            <>
              {projects.length === 0 ? (
                <p className="text-[12.5px] text-[#94A3B8] text-center py-8">
                  No projects saved to IndexedDB yet. Click Save Project above.
                </p>
              ) : (
                projects.map((p) => {
                  const isCurrent = p.id === project.id;
                  const isEditing = editingId === p.id;
                  return (
                    <div
                      key={p.id}
                      className="p-3 rounded-md bg-[#111827] border border-[#29374A] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitRename();
                                if (e.key === 'Escape') {
                                  setEditingId(null);
                                  setEditingName('');
                                }
                              }}
                              autoFocus
                              className="flex-1 h-7 px-2 rounded bg-[#0B1120] border border-[#2585F5] text-[12.5px] text-[#E5E7EB] outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void commitRename()}
                              title="Save name"
                              className="w-7 h-7 rounded bg-[#22C55E]/15 hover:bg-[#22C55E] text-[#86EFAC] hover:text-white flex items-center justify-center cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditingName('');
                              }}
                              title="Cancel"
                              className="w-7 h-7 rounded text-[#94A3B8] hover:text-[#E5E7EB] flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="text-[13px] font-semibold text-[#E5E7EB] truncate">
                              {p.name}
                              {isCurrent && (
                                <span className="ml-2 text-[11px] font-normal text-[#22C55E]">
                                  Active
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#94A3B8] tabular-nums mt-0.5">
                              {p.devices.length} devices · {p.cables.length} links · Updated{' '}
                              {new Date(p.updatedAt).toLocaleString()}
                            </div>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => loadProject(p)}
                          className="h-7 px-3 rounded bg-[#2585F5]/15 hover:bg-[#2585F5] text-[#60A5FA] hover:text-white text-[11.5px] font-medium cursor-pointer transition-colors"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(p.id);
                            setEditingName(p.name);
                          }}
                          title="Rename project"
                          className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void duplicateProject(p.id)}
                          title="Duplicate project"
                          className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#E5E7EB] hover:bg-[#1B2638] cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => void deleteSavedProject(p.id)}
                            title="Delete project"
                            className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#1B2638] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'snapshots' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  value={snapshotName}
                  onChange={(e) => setSnapshotName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateSnapshot()}
                  placeholder="Snapshot name (e.g. Before Firewall Hardening)"
                  className="flex-1 h-8 px-3 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12px] text-[#E5E7EB] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateSnapshot()}
                  className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Save Snapshot
                </button>
              </div>

              {snapshots.length === 0 ? (
                <p className="text-[12.5px] text-[#94A3B8] text-center py-6">
                  No snapshots captured yet. Snapshots preserve full device configurations, cables, and lab progress in IndexedDB.
                </p>
              ) : (
                snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="p-3 rounded-md bg-[#111827] border border-[#29374A] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#E5E7EB] truncate">
                        {snap.name}
                      </div>
                      <div className="text-[11px] text-[#94A3B8] tabular-nums mt-0.5">
                        {snap.deviceCount} devices · {snap.cableCount} links ·{' '}
                        {new Date(snap.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => loadSnapshot(snap)}
                        className="h-7 px-3 rounded bg-[#2585F5]/15 hover:bg-[#2585F5] text-[#60A5FA] hover:text-white text-[11.5px] font-medium cursor-pointer"
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteSnapshot(snap.id)}
                        className="w-7 h-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
