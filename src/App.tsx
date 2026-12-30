import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useNetworkStore } from './store/useNetworkStore';
import { TopBar } from './components/layout/TopBar';
import { TopologyCanvas } from './components/topology/TopologyCanvas';
import { DeviceInspector } from './components/topology/DeviceInspector';
import { CliDrawer } from './components/topology/CliDrawer';
import { ProjectsModal } from './components/topology/ProjectsModal';
import { RackView } from './components/rack/RackView';
import { LabsView } from './components/labs/LabsView';
import { ActiveLabPanel } from './components/labs/ActiveLabPanel';
import {
  BrowserView,
} from './components/browser/BrowserView';
import { TroubleshootView } from './components/troubleshoot/TroubleshootView';
import { PacketCaptureView } from './components/capture/PacketCaptureView';
import { DocsView } from './components/docs/DocsView';
import { LabHubView } from './components/home/LabHubView';
import { CommandInstructorPanel } from './components/labs/CommandInstructorPanel';
import { WindowsDesktopModal } from './components/os/WindowsDesktopModal';
import { LinuxDesktopModal } from './components/os/LinuxDesktopModal';
import { SwitchManagementModal } from './components/os/SwitchManagementModal';
import { CustomHtmlDeviceModal } from './components/os/CustomHtmlDeviceModal';
import { OsImageManagerModal } from './components/os/OsImageManagerModal';
import { getDeviceOsLaunchMode } from './engine/osLaunch';

export default function App() {
  const { labOpened, activeTab, initPersistence, toasts, dismissToast, project, activeOsDeviceId } = useNetworkStore();
  const activeOsDevice = activeOsDeviceId
    ? project.devices.find((d) => d.id === activeOsDeviceId) || null
    : null;
  const activeOsMode = activeOsDevice ? getDeviceOsLaunchMode(activeOsDevice) : null;

  useEffect(() => {
    void initPersistence();
  }, [initPersistence]);

  if (!labOpened) {
    return (
      <>
        <LabHubView />
        {toasts.length > 0 && (
          <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`pointer-events-auto px-3.5 py-2 rounded-md border shadow-xl text-[12px] font-medium flex items-center gap-2.5 ${
                  t.type === 'success'
                    ? 'bg-[#111827] border-[#22C55E]/50 text-[#86EFAC]'
                    : t.type === 'error'
                    ? 'bg-[#111827] border-[#EF4444]/50 text-[#FCA5A5]'
                    : t.type === 'warning'
                    ? 'bg-[#111827] border-[#F59E0B]/50 text-[#FCD34D]'
                    : 'bg-[#111827] border-[#2585F5]/50 text-[#E5E7EB]'
                }`}
              >
                <span>{t.text}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  className="opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B1120] text-[#E5E7EB] overflow-hidden">
      <TopBar />
      <ActiveLabPanel />

      <main className="flex-1 min-h-0 flex overflow-hidden">
        {activeTab === 'topology' && (
          <div className="flex-1 min-w-0 flex overflow-hidden">
            <TopologyCanvas />
            <DeviceInspector />
            <CommandInstructorPanel />
          </div>
        )}
        {activeTab === 'rack' && <RackView />}
        {activeTab === 'labs' && <LabsView />}
        {activeTab === 'browser' && <BrowserView />}
        {activeTab === 'troubleshoot' && <TroubleshootView />}
        {activeTab === 'capture' && <PacketCaptureView />}
        {activeTab === 'docs' && <DocsView />}
      </main>

      <CliDrawer />
      <ProjectsModal />
      <OsImageManagerModal />

      {/* Dedicated OS Desktop & Switch Management Environments (+ live Instructor when lab is active) */}
      {activeOsDevice && activeOsMode && (
        <div className="fixed inset-0 z-50 flex overflow-hidden">
          <div className="flex-1 min-w-0 relative overflow-hidden">
            {activeOsMode === 'windows' && <WindowsDesktopModal device={activeOsDevice} embedded />}
            {activeOsMode === 'linux' && <LinuxDesktopModal device={activeOsDevice} embedded />}
            {activeOsMode === 'switch' && <SwitchManagementModal device={activeOsDevice} embedded />}
            {activeOsMode === 'html' && <CustomHtmlDeviceModal device={activeOsDevice} embedded />}
          </div>
          {project.activeLab && <CommandInstructorPanel overrideDeviceId={activeOsDevice.id} />}
        </div>
      )}

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto px-3.5 py-2 rounded-md border shadow-xl text-[12px] font-medium flex items-center gap-2.5 ${
                t.type === 'success'
                  ? 'bg-[#111827] border-[#22C55E]/50 text-[#86EFAC]'
                  : t.type === 'error'
                  ? 'bg-[#111827] border-[#EF4444]/50 text-[#FCA5A5]'
                  : t.type === 'warning'
                  ? 'bg-[#111827] border-[#F59E0B]/50 text-[#FCD34D]'
                  : 'bg-[#111827] border-[#2585F5]/50 text-[#E5E7EB]'
              }`}
            >
              <span>{t.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
