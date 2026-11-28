const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hermesWindow', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:maximize-toggle'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  onMaximizedChange: (cb) => {
    const handler = (_event, isMax) => cb(isMax);
    ipcRenderer.on('window:maximized', handler);
    return () => ipcRenderer.removeListener('window:maximized', handler);
  },
});

contextBridge.exposeInMainWorld('freellmapi', {
  setup: () => ipcRenderer.invoke('freellmapi:setup'),
  openDashboard: () => ipcRenderer.invoke('freellmapi:dashboard'),
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('freellmapi:status', handler);
    return () => ipcRenderer.removeListener('freellmapi:status', handler);
  },
});
