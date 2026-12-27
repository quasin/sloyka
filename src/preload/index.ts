import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type AppEvent, type SloykaApi } from '../shared/types';

const api: SloykaApi = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
  testConnection: (draft) => ipcRenderer.invoke(IPC.testConnection, draft),
  getBalance: () => ipcRenderer.invoke(IPC.getBalance),
  getStorageInfo: () => ipcRenderer.invoke(IPC.getStorageInfo),
  addSource: (input) => ipcRenderer.invoke(IPC.addSource, input),
  removeSource: (id) => ipcRenderer.invoke(IPC.removeSource, id),
  toggleSource: (id, enabled) => ipcRenderer.invoke(IPC.toggleSource, id, enabled),
  importOpml: () => ipcRenderer.invoke(IPC.pickOpml),
  fetchFeeds: () => ipcRenderer.invoke(IPC.fetchFeeds),
  refreshSource: (id) => ipcRenderer.invoke(IPC.refreshSource, id),
  summarizeArticle: (id, force) => ipcRenderer.invoke(IPC.summarizeArticle, id, force),
  fetchFullArticle: (id, force) => ipcRenderer.invoke(IPC.fetchFullArticle, id, force),
  translateFullArticle: (id, force) => ipcRenderer.invoke(IPC.translateFullArticle, id, force),
  rankArticles: () => ipcRenderer.invoke(IPC.rankArticles),
  generateDigest: () => ipcRenderer.invoke(IPC.generateDigest),
  deleteDigest: (id) => ipcRenderer.invoke(IPC.deleteDigest, id),
  updateArticle: (id, patch) => ipcRenderer.invoke(IPC.updateArticle, id, patch),
  markAllRead: () => ipcRenderer.invoke(IPC.markAllRead),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  getAppInfo: () => ipcRenderer.invoke(IPC.getAppInfo),
  getUpdateStatus: () => ipcRenderer.invoke(IPC.getUpdateStatus),
  checkForUpdates: () => ipcRenderer.invoke(IPC.checkUpdates),
  installUpdate: () => ipcRenderer.invoke(IPC.installUpdate),
  onEvent: (callback: (event: AppEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AppEvent) => callback(payload);
    ipcRenderer.on('app:event', listener);
    return () => {
      ipcRenderer.removeListener('app:event', listener);
    };
  },
};

contextBridge.exposeInMainWorld('sloyka', api);
