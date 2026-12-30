import { useMemo, useState } from 'react';
import { Clock, Eye, Play, Plus, X } from 'lucide-react';
import { LAB_SCENARIOS } from '../../data/labScenarios';
import type { LabCategory, LabScenario } from '../../types/network';
import { useNetworkStore } from '../../store/useNetworkStore';
import { CreateLabModal } from './CreateLabModal';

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

export function LabsView() {
  const { startLab, project } = useNetworkStore();
  const [category, setCategory] = useState<'All' | LabCategory>('All');
  const [previewLab, setPreviewLab] = useState<LabScenario | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const filtered = useMemo(
    () =>
      category === 'All'
        ? LAB_SCENARIOS
        : LAB_SCENARIOS.filter((l) => l.category === category),
    [category]
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0B1120] p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#29374A] pb-5">
          <div>
            <h1 className="text-[22px] font-semibold text-[#E5E7EB] tracking-tight">
              Guided Network Labs
            </h1>
            <p className="text-[13px] text-[#94A3B8] mt-1 max-w-2xl">
              Launch {LAB_SCENARIOS.length} realistic enterprise IT scenarios covering Windows Server AD, Linux, VLANs, FortiGate, Sophos, Wi-Fi, VoIP, and troubleshooting.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-[12px] text-[#94A3B8] tabular-nums">
              {filtered.length} of {LAB_SCENARIOS.length} labs
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="h-8 px-3.5 rounded-md bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create New Lab
            </button>
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2585F5] text-white'
                    : 'bg-[#111827] text-[#94A3B8] border border-[#29374A] hover:text-[#E5E7EB] hover:bg-[#1B2638]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Lab Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((lab) => {
            const isActive = project.activeLab?.labId === lab.id;
            const diffColor =
              lab.difficulty === 'Beginner'
                ? 'text-[#22C55E]'
                : lab.difficulty === 'Intermediate'
                ? 'text-[#F59E0B]'
                : 'text-[#EF4444]';

            return (
              <div
                key={lab.id}
                className={`rounded-lg bg-[#1B2638] border p-4 flex flex-col justify-between gap-4 transition-colors ${
                  isActive ? 'border-[#2585F5]' : 'border-[#29374A] hover:border-[#3B4E68]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                    <span>{lab.category}</span>
                    <span className={`font-medium ${diffColor}`}>{lab.difficulty}</span>
                  </div>
                  <h2 className="text-[15px] font-semibold text-[#E5E7EB] leading-snug">
                    {lab.title}
                  </h2>
                  <p className="text-[12.5px] text-[#94A3B8] leading-relaxed">
                    {lab.description}
                  </p>
                </div>

                <div className="space-y-3 pt-3 border-t border-[#29374A]">
                  <div className="flex items-center justify-between text-[11.5px] text-[#94A3B8] tabular-nums">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {lab.durationMinutes} min
                    </span>
                    <span>{lab.objectives.length} objectives · {lab.points} pts</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewLab(lab)}
                      className="flex-1 h-8 px-3 rounded bg-[#111827] hover:bg-[#0B1120] border border-[#29374A] text-[12px] font-medium text-[#E5E7EB] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => startLab(lab.id)}
                      className="flex-1 h-8 px-3 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-[12px] font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {isActive ? 'Restart' : 'Start Lab'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Preview Modal */}
      {previewLab && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-lg bg-[#1B2638] border border-[#29374A] rounded-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#29374A] bg-[#111827] flex items-center justify-between">
              <div>
                <div className="text-[11px] text-[#94A3B8]">
                  {previewLab.category} · {previewLab.difficulty} · {previewLab.durationMinutes} min
                </div>
                <h3 className="text-[15px] font-semibold text-[#E5E7EB]">
                  {previewLab.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewLab(null)}
                className="text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[13px] text-[#CBD5E1] leading-relaxed">
                {previewLab.description}
              </p>
              <div className="space-y-2">
                <div className="text-[11.5px] font-semibold text-[#94A3B8]">
                  Objectives ({previewLab.points} points total)
                </div>
                <div className="divide-y divide-[#29374A] rounded-md border border-[#29374A] bg-[#111827]/60">
                  {previewLab.objectives.map((obj, idx) => (
                    <div key={obj.id} className="px-3 py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[12.5px] font-medium text-[#E5E7EB]">
                          {idx + 1}. {obj.title}
                        </div>
                        <div className="text-[11.5px] text-[#94A3B8] mt-0.5">{obj.description}</div>
                      </div>
                      <span className="text-[11px] font-mono text-[#60A5FA] shrink-0 tabular-nums">
                        {obj.points} pts
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-[#29374A] bg-[#111827]/60 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewLab(null)}
                className="h-8 px-3 rounded border border-[#29374A] text-[12px] text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = previewLab.id;
                  setPreviewLab(null);
                  startLab(id);
                }}
                className="h-8 px-4 rounded bg-[#2585F5] hover:bg-[#1D72D6] text-white text-[12px] font-medium cursor-pointer"
              >
                Start Lab
              </button>
            </div>
          </div>
        </div>
      )}
      <CreateLabModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
