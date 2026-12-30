import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Circle, GraduationCap, HelpCircle, LogOut, RefreshCw } from 'lucide-react';
import { LAB_SCENARIOS } from '../../data/labScenarios';
import { useNetworkStore } from '../../store/useNetworkStore';
import type { LearningMode } from '../../types/network';

const LEARNING_MODES: Array<{ id: LearningMode; label: string }> = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'expert', label: 'Expert' },
];

export function ActiveLabPanel() {
  const { project, preferences, updatePreferences, exitLab, revealLabHint, evaluateActiveLab, setSelectedDevice } = useNetworkStore();
  const [collapsed, setCollapsed] = useState(false);

  if (!project.activeLab) return null;
  const scenario = LAB_SCENARIOS.find((l) => l.id === project.activeLab!.labId);
  if (!scenario) return null;

  const learningMode: LearningMode = preferences.learningMode || 'beginner';
  const { completedObjectiveIds, score, revealedHints } = project.activeLab;
  const pct = Math.round((completedObjectiveIds.length / scenario.objectives.length) * 100);

  return (
    <div className="bg-[#111827] border-b border-[#2585F5]/50 shrink-0 z-20">
      <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <div className="min-w-0">
            <span className="text-[12.5px] font-semibold text-[#E5E7EB]">
              Lab: {scenario.title}
            </span>
            <span className="text-[11.5px] text-[#94A3B8] ml-2 hidden sm:inline">
              {completedObjectiveIds.length}/{scenario.objectives.length} objectives · Score{' '}
              <span className="font-mono text-[#22C55E] tabular-nums">{score}/100</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Teaching Mode Switcher */}
          <div className="hidden lg:flex items-center gap-0.5 bg-[#0B1120] border border-[#29374A] rounded p-0.5" title="Teaching Mode">
            <GraduationCap className="w-3.5 h-3.5 text-[#60A5FA] mx-1 shrink-0" />
            {LEARNING_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => updatePreferences({ learningMode: m.id })}
                className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                  learningMode === m.id
                    ? 'bg-[#2585F5] text-white'
                    : 'text-[#94A3B8] hover:text-[#E5E7EB]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="hidden md:flex items-center gap-2 w-28">
            <div className="flex-1 h-1.5 rounded-full bg-[#1B2638] overflow-hidden">
              <div
                className="h-full bg-[#22C55E] transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono text-[#94A3B8] tabular-nums w-8 text-right">
              {pct}%
            </span>
          </div>
          <button
            type="button"
            onClick={evaluateActiveLab}
            className="h-7 px-2.5 rounded bg-[#1B2638] hover:bg-[#212E44] border border-[#29374A] text-[11px] font-medium text-[#E5E7EB] flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Check
          </button>
          <button
            type="button"
            onClick={exitLab}
            className="h-7 px-2.5 rounded bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/30 text-[11px] font-medium text-[#FCA5A5] flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3 h-3" />
            Exit Lab
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="px-4 pb-3 pt-1 grid grid-cols-1 md:grid-cols-3 gap-2">
          {scenario.objectives.map((obj) => {
            const done = completedObjectiveIds.includes(obj.id);
            const hintShown = revealedHints.includes(obj.id);
            return (
              <div
                key={obj.id}
                onClick={() => {
                  if (obj.targetDeviceId) setSelectedDevice(obj.targetDeviceId);
                }}
                className={`p-2.5 rounded-md border text-[12px] ${
                  obj.targetDeviceId ? 'cursor-pointer' : ''
                } ${
                  done
                    ? 'bg-[#22C55E]/10 border-[#22C55E]/40'
                    : 'bg-[#1B2638] border-[#29374A] hover:border-[#3B4E68]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    {done ? (
                      <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className={`font-medium leading-snug ${done ? 'text-[#86EFAC]' : 'text-[#E5E7EB]'}`}>
                        {obj.title}
                      </div>
                      <div className="text-[11px] text-[#94A3B8] mt-0.5">{obj.description}</div>
                    </div>
                  </div>
                  <span className="text-[10.5px] font-mono text-[#60A5FA] shrink-0 tabular-nums">
                    {obj.points}p
                  </span>
                </div>

                {!done && (
                  <div className="mt-2 pl-6">
                    {hintShown ? (
                      <p className="text-[11px] text-[#FCD34D] leading-snug">
                        Hint: {obj.hint}
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => revealLabHint(obj.id)}
                        className="text-[11px] text-[#94A3B8] hover:text-[#F59E0B] flex items-center gap-1 cursor-pointer"
                      >
                        <HelpCircle className="w-3 h-3" />
                        Show hint
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
