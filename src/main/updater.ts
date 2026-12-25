import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/types';

const INITIAL_CHECK_DELAY_MS = 5000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let status: UpdateStatus = { state: 'idle', currentVersion: '' };
let notify: (update: UpdateStatus) => void = () => {};
let initialized = false;
let timer: NodeJS.Timeout | null = null;

/**
 * Auto-update is delivered from GitHub Releases through electron-updater.
 * Packaged AppImage builds and Windows NSIS installs can self-update; dev runs and
 * distro-packaged `.deb` installs cannot (they have no writable AppImage / installer).
 */
export function updatesSupported(): boolean {
  if (!app.isPackaged) return false;
  if (process.platform === 'linux') return Boolean(process.env.APPIMAGE);
  return true;
}

function setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch };
  notify(status);
  return status;
}

export function getUpdateStatus(): UpdateStatus {
  return status;
}

function attachListeners(): void {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = console;

  autoUpdater.on('checking-for-update', () => {
    setStatus({ state: 'checking', message: undefined });
  });
  autoUpdater.on('update-available', (info) => {
    setStatus({ state: 'available', version: info.version, percent: 0, message: undefined });
  });
  autoUpdater.on('update-not-available', () => {
    setStatus({ state: 'up-to-date', version: undefined, percent: undefined, message: undefined });
  });
  autoUpdater.on('download-progress', (progress) => {
    setStatus({
      state: 'downloading',
      percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    setStatus({ state: 'downloaded', version: info.version, percent: 100, message: undefined });
  });
  autoUpdater.on('error', (error) => {
    setStatus({ state: 'error', message: error.message });
  });
}

export function initUpdater(broadcast: (update: UpdateStatus) => void): void {
  notify = broadcast;
  status = { state: 'idle', currentVersion: app.getVersion() };
  if (initialized) return;
  initialized = true;
  attachListeners();

  if (!updatesSupported()) return;

  const check = () => {
    void checkForUpdates().catch((err) => console.error('[updater] check failed:', err));
  };
  setTimeout(check, INITIAL_CHECK_DELAY_MS);
  timer = setInterval(check, CHECK_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

export async function checkForUpdates(): Promise<UpdateStatus> {
  status = { ...status, currentVersion: app.getVersion() };
  if (!updatesSupported()) {
    return setStatus({ state: 'unsupported', version: undefined, percent: undefined, message: undefined });
  }
  if (status.state === 'checking' || status.state === 'downloading' || status.state === 'downloaded') {
    return status;
  }
  try {
    // autoDownload is enabled, so this resolves after checking and downloading continues via events.
    await autoUpdater.checkForUpdates();
  } catch (err) {
    return setStatus({ state: 'error', message: (err as Error).message });
  }
  return status;
}

export function installUpdate(): void {
  if (status.state !== 'downloaded') {
    throw new Error('No downloaded update is ready to install');
  }
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
}

export function stopUpdater(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
