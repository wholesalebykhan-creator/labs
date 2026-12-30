import type { Device } from '../types/network';

export type DeviceOsLaunchMode = 'windows' | 'linux' | 'switch' | 'browser' | 'html';

export function getDeviceOsLaunchMode(device: Device): DeviceOsLaunchMode {
  if (device.osProfile?.customHtml?.content) return 'html';
  const custom = device.osProfile?.customOs;
  if (custom) {
    if (custom.launchMode === 'html') return 'html';
    if (custom.launchMode === 'windows') return 'windows';
    if (custom.launchMode === 'linux') return 'linux';
    if (custom.launchMode === 'switch') return 'switch';
    return 'browser';
  }
  if (device.cliPromptStyle === 'windows') return 'windows';
  if (/windows/i.test(device.model) || /windows/i.test(device.displayName)) return 'windows';
  if (device.cliPromptStyle === 'linux') return 'linux';
  if (/ubuntu|debian|centos|rocky|red hat|rhel|linux|chromebook|macos/i.test(device.model)) {
    return 'linux';
  }
  if (device.category === 'Switch') return 'switch';
  return 'browser';
}

export function getDeviceLaunchLabel(device: Device): string {
  const mode = getDeviceOsLaunchMode(device);
  if (mode === 'html') return 'Open UI';
  const custom = device.osProfile?.customOs;
  if (custom) {
    if (mode === 'windows') return 'Custom Win';
    if (mode === 'linux') return 'Custom OS';
    if (mode === 'switch') return 'Switch GUI';
    return 'GUI';
  }
  if (mode === 'windows') return device.category === 'Server' ? 'Server Desktop' : 'Desktop';
  if (mode === 'linux') return 'Linux OS';
  if (mode === 'switch') return 'Switch GUI';
  return 'GUI';
}
