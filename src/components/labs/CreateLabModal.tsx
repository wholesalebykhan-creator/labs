import { useState } from 'react';
import { Building2, Layers, Plus, SquareDashed, X } from 'lucide-react';
import { useNetworkStore } from '../../store/useNetworkStore';

type LabTemplateChoice = 'blank' | 'small_office' | 'corporate_hq';

export function CreateLabModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { createNewLab } = useNetworkStore();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState<LabTemplateChoice>('blank');
  const [creating, setCreating] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await createNewLab({
        name: name.trim() || 'New Network Lab',
        description: description.trim() || 'Custom network lab workspace.',
        template,
      });
      setName('');
      setDescription('');
      setTemplate('blank');
      onClose();
    } finally {
      setCreating(false);
    }
  };

  const TEMPLATES: Array<{
    id: LabTemplateChoice;
    title: string;
    subtitle: string;
    icon: typeof SquareDashed;
  }> = [
    {
      id: 'blank',
      title: 'Blank Canvas',
      subtitle: 'Empty topology grid ready to drag and cable devices from scratch.',
      icon: SquareDashed,
    },
    {
      id: 'small_office',
      title: 'Small Office Starter',
      subtitle: 'ISP ONT, FortiGate 100F, Core Switch, File Server, and Admin PC.',
      icon: Layers,
    },
    {
      id: 'corporate_hq',
      title: 'Corporate HQ (16 Devices)',
      subtitle: 'Full VLAN 10–70 enterprise office with servers, AP, VoIP, CCTV, and UPS.',
      icon: Building2,
    },
  ];

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-lg bg-[#1B2638] border border-[#29374A] rounded-lg shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 bg-[#111827] border-b border-[#29374A] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#E5E7EB]">
            <Plus className="w-4 h-4 text-[#2585F5]" />
            Create New Lab
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-1.5">
              Lab Name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Branch Office Firewall Lab"
              autoFocus
              className="w-full h-9 px-3 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[13px] text-[#E5E7EB] outline-none"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-1.5">
              Description (optional)
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Describe the lab goal, VLANs, or devices to test..."
              className="w-full px-3 py-2 rounded bg-[#0B1120] border border-[#29374A] focus:border-[#2585F5] text-[12.5px] text-[#E5E7EB] outline-none resize-none"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-medium text-[#94A3B8] mb-2">
              Starting Topology Template
            </label>
            <div className="space-y-2">
              {TEMPLATES.map((tpl) => {
                const Icon = tpl.icon;
                const active = template === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setTemplate(tpl.id)}
                    className={`w-full p-3 rounded-md border text-left flex items-start gap-3 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2585F5]/15 border-[#2585F5]'
                        : 'bg-[#111827] border-[#29374A] hover:border-[#3B4E68]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        active ? 'text-[#60A5FA]' : 'text-[#94A3B8]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#E5E7EB]">
                        {tpl.title}
                      </div>
                      <div className="text-[11.5px] text-[#94A3B8] mt-0.5">
                        {tpl.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 bg-[#111827]/70 border-t border-[#29374A] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded border border-[#29374A] text-[12px] text-[#94A3B8] hover:text-[#E5E7EB] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={creating}
            className="h-8 px-4 rounded bg-[#2585F5] hover:bg-[#1D72D6] disabled:opacity-50 text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {creating ? 'Creating...' : 'Create & Open Lab'}
          </button>
        </div>
      </form>
    </div>
  );
}
