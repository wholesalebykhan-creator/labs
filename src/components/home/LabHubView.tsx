import { useMemo, useRef, useState } from 'react';
import {
  Building2,
  Clock,
  Copy,
  FolderOpen,
  Network,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';
import { LAB_SCENARIOS } from '../../data/labScenarios';
import { parseImportedProjectJson } from '../../engine/persistenceEngine';
import type { LabCategory } from '../../types/network';
import { CreateLabModal } from '../labs/CreateLabModal';

const CATEGORIES: Array<'All' | LabCategory> = [
  'All',
  'Corporate',
  'Branch Office',
  'Hospitality',
  'Education',
  'Healthcare',
  'Retail',
  'Data Centre',
  'Security',
  'Troubleshooting',
  'Wireless',
  'VoIP',
];

export function LabHubView() {
  const {
    projects,
    loadProject,
    duplicateProject,
    deleteSavedProject,
    startLab,
    resetToDefaultProject,
    pushToast,
  } = useNetworkStore();

  const [createOpen, setCreateOpen] = useState(false);
  const [category, setCategory] = useState<'All' | LabCategory>('All');
  const fileRef = useRef<HTMLInputElement>(null);

  const filteredLabs = useMemo(
    () =>
      category === 'All'
        ? LAB_SCENARIOS
        : LAB_SCENARIOS.filter((l) => l.category === category),
    [category]
  );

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

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B1120] text-[#E5E7EB] overflow-hidden">
      {/* Clean Hub Header */}
      <header className="h-14 bg-[#111827] border-b border-[#29374A] px-6 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-[#2585F5]/15 border border-[#2585F5]/40 flex items-center justify-center text-[#2585F5]">
            <Network className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[14px] font-semibold text-[#E5E7EB] leading-tight">
              Corporate Network Lab Simulator
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              Select a lab to open or create a new network topology
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            className="h-8 px-3 rounded-md bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[#E5E7EB] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="h-8 px-3.5 rounded-md bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create New Lab
          </button>
        </div>
      </header>

      {/* Scrollable Hub Body */}
      <main className="flex-1 overflow-y-auto px-6 py-7">
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Section 1: Saved Labs & Quick Start */}
          <section className="space-y-3.5">
            <div className="flex items-center justify-between border-b border-[#29374A] pb-2.5">
              <h2 className="text-[15px] font-semibold text-[#E5E7EB] flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#2585F5]" />
                Your Labs &amp; Starters
              </h2>
              <span className="text-[11.5px] text-[#94A3B8] tabular-nums">
                {projects.length} saved
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Create New Lab Card */}
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="rounded-lg bg-[#111827] hover:bg-[#1B2638] border border-dashed border-[#3B4E68] hover:border-[#2585F5] p-5 flex flex-col items-center justify-center text-center gap-2 min-h-[146px] transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full bg-[#2585F5]/15 text-[#2585F5] flex items-center justify-center">
                  <Plus className="w-5 h-5" />
                </div>
                <div className="text-[14px] font-semibold text-[#E5E7EB]">
                  Create New Lab
                </div>
                <div className="text-[12px] text-[#94A3B8]">
                  Start with a Blank Canvas, Small Office, or Corporate HQ
                </div>
              </button>

              {/* Default Corporate HQ Starter */}
              <div className="rounded-lg bg-[#1B2638] border border-[#29374A] hover:border-[#3B4E68] p-4 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                    <span className="flex items-center gap-1.5 text-[#60A5FA]">
                      <Building2 className="w-3.5 h-3.5" />
                      Starter Topology
                    </span>
                    <span>16 devices</span>
                  </div>
                  <h3 className="text-[15px] font-semibold text-[#E5E7EB] mt-1.5">
                    Corporate HQ Default Office
                  </h3>
                  <p className="text-[12px] text-[#94A3B8] mt-1 leading-relaxed">
                    ISP ONT, FortiGate 100F, Core/Access Switches, Servers, PCs, AP, VoIP, CCTV, NVR &amp; UPS.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetToDefaultProject}
                  className="h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Open Lab
                </button>
              </div>

              {/* Saved IndexedDB Labs */}
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg bg-[#1B2638] border border-[#29374A] hover:border-[#3B4E68] p-4 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-[#94A3B8] tabular-nums">
                      <span>Saved Lab</span>
                      <span>
                        {p.devices.length} dev · {p.cables.length} links
                      </span>
                    </div>
                    <h3 className="text-[15px] font-semibold text-[#E5E7EB] mt-1.5 truncate">
                      {p.name}
                    </h3>
                    <p className="text-[12px] text-[#94A3B8] mt-1 line-clamp-2">
                      {p.description || 'Custom saved network lab topology.'}
                    </p>
                    <div className="text-[10.5px] text-[#64748B] mt-2 tabular-nums">
                      Updated {new Date(p.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => loadProject(p)}
                      className="flex-1 h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => void duplicateProject(p.id)}
                      title="Duplicate lab"
                      className="w-8 h-8 rounded bg-[#111827] border border-[#29374A] text-[#94A3B8] hover:text-[#E5E7EB] flex items-center justify-center cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSavedProject(p.id)}
                      title="Delete lab"
                      className="w-8 h-8 rounded bg-[#111827] border border-[#29374A] text-[#94A3B8] hover:text-[#EF4444] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 2: Guided Lab Scenarios */}
          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#29374A] pb-2.5">
              <h2 className="text-[15px] font-semibold text-[#E5E7EB]">
                Guided Lab Scenarios
              </h2>
              <span className="text-[11.5px] text-[#94A3B8] tabular-nums">
                {filteredLabs.length} of {LAB_SCENARIOS.length} labs
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded text-[11.5px] font-medium cursor-pointer transition-colors ${
                    category === cat
                      ? 'bg-[#2585F5] text-white'
                      : 'bg-[#111827] text-[#94A3B8] border border-[#29374A] hover:text-[#E5E7EB]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredLabs.map((lab) => {
                const diffColor =
                  lab.difficulty === 'Beginner'
                    ? 'text-[#22C55E]'
                    : lab.difficulty === 'Intermediate'
                    ? 'text-[#F59E0B]'
                    : 'text-[#EF4444]';
                return (
                  <div
                    key={lab.id}
                    className="rounded-lg bg-[#1B2638] border border-[#29374A] hover:border-[#3B4E68] p-4 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                        <span>{lab.category}</span>
                        <span className={`font-medium ${diffColor}`}>
                          {lab.difficulty}
                        </span>
                      </div>
                      <h3 className="text-[14.5px] font-semibold text-[#E5E7EB] mt-1">
                        {lab.title}
                      </h3>
                      <p className="text-[12px] text-[#94A3B8] mt-1 line-clamp-2">
                        {lab.description}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#29374A]">
                      <span className="text-[11px] text-[#94A3B8] flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        {lab.durationMinutes} min · {lab.points} pts
                      </span>
                      <button
                        type="button"
                        onClick={() => startLab(lab.id)}
                        className="h-7 px-3 rounded bg-[#2585F5]/15 hover:bg-[#2585F5] text-[#60A5FA] hover:text-white text-[11.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Play className="w-3 h-3" />
                        Open Lab
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </main>

      <CreateLabModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
