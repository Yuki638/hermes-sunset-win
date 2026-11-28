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
  status: () => ipcRenderer.invoke('freellmapi:status'),
  openDashboard: () => ipcRenderer.invoke('freellmapi:dashboard'),
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('freellmapi:status', handler);
    return () => ipcRenderer.removeListener('freellmapi:status', handler);
  },
});

contextBridge.exposeInMainWorld('hermesTools', {
  listTools: () => ipcRenderer.invoke('tools:list'),
  executeTool: (name, args, workDir) => ipcRenderer.invoke('tools:execute', { name, args, workDir }),
  doctor: (workDir) => ipcRenderer.invoke('cua:doctor', workDir),
  captureScreen: (opts) => ipcRenderer.invoke('cua:capture', opts || {}),
  listWindows: () => ipcRenderer.invoke('cua:windows'),
  openTerminal: (workDir) => ipcRenderer.invoke('cua:open-terminal', workDir),
  defaultWorkDir: () => ipcRenderer.invoke('fs:default-workdir'),
  pickFolder: (currentPath) => ipcRenderer.invoke('fs:pick-folder', currentPath),
  pickAttachments: () => ipcRenderer.invoke('fs:pick-attachments'),
  pickImages: () => ipcRenderer.invoke('fs:pick-images'),
  openPath: (targetPath) => ipcRenderer.invoke('fs:open-path', targetPath),
  openExternal: (url) => ipcRenderer.invoke('fs:open-external', url),
});

contextBridge.exposeInMainWorld('hermesStore', {
  loadSessions: () => ipcRenderer.invoke('store:load-sessions'),
  saveSessions: (sessions) => ipcRenderer.invoke('store:save-sessions', sessions),
});

contextBridge.exposeInMainWorld('hermesMemory', {
  list: () => ipcRenderer.invoke('memory:list'),
  save: (key, value) => ipcRenderer.invoke('memory:save', { key, value }),
  delete: (key) => ipcRenderer.invoke('memory:delete', key),
});

contextBridge.exposeInMainWorld('hermesSkills', {
  list: () => ipcRenderer.invoke('skills:list'),
  install: (source, workDir) => ipcRenderer.invoke('skills:install', { source, workDir }),
  pickAndInstall: (workDir) => ipcRenderer.invoke('skills:pick-install', workDir),
  toggle: (id, enabled) => ipcRenderer.invoke('skills:toggle', { id, enabled }),
  delete: (id) => ipcRenderer.invoke('skills:delete', id),
});
