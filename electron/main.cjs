const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const freellmapi = require('./freellmapi.cjs');
const cuaTools = require('./cua-tools.cjs');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 850,
    minWidth: 960,
    minHeight: 640,
    frame: false,
    backgroundColor: '#12081f',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    title: 'Hermes Sunset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized', false);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

// --- Window controls ---
ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize-toggle', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});
ipcMain.handle('window:close', () => mainWindow?.close());
ipcMain.handle('window:is-maximized', () => (mainWindow ? mainWindow.isMaximized() : false));
ipcMain.handle('app:version', () => app.getVersion());

// --- FreeLLMAPI ---
ipcMain.handle('freellmapi:setup', () =>
  freellmapi.setup((msg) => mainWindow?.webContents.send('freellmapi:status', msg))
);
ipcMain.handle('freellmapi:status', () => freellmapi.getStatus());
ipcMain.handle('freellmapi:dashboard', async () => {
  const st = await freellmapi.getStatus().catch(() => null);
  const url = (st && st.dashboardUrl) || freellmapi.getDashboardUrl() || 'http://127.0.0.1:31415';
  return shell.openExternal(url);
});

// --- Native Windows Computer Use & Agent Tools ---
ipcMain.handle('tools:list', () => cuaTools.TOOL_DEFINITIONS);
ipcMain.handle('tools:execute', (_event, { name, args, workDir }) =>
  cuaTools.executeTool(name, args || {}, { workDir: workDir || os.homedir(), mainWindow })
);
ipcMain.handle('cua:doctor', (_event, workDir) => cuaTools.runDoctor(workDir || os.homedir()));
ipcMain.handle('cua:capture', (_event, opts = {}) =>
  cuaTools.captureScreen({ hideWindow: opts.hideApp !== false ? mainWindow : null })
);
ipcMain.handle('cua:windows', () => cuaTools.listWindows());
ipcMain.handle('cua:open-terminal', (_event, workDir) => cuaTools.openTerminal(workDir || os.homedir()));

// --- Persistent Memory & SKILL.md Installer ---
ipcMain.handle('memory:list', () => cuaTools.listMemories());
ipcMain.handle('memory:save', (_event, payload) => cuaTools.saveMemory(payload));
ipcMain.handle('memory:delete', (_event, key) => cuaTools.deleteMemory({ key }));

ipcMain.handle('skills:list', () => cuaTools.listInstalledSkills());
ipcMain.handle('skills:install', (_event, { source, workDir }) => cuaTools.installSkill({ source }, workDir || os.homedir()));
ipcMain.handle('skills:toggle', (_event, { id, enabled }) => cuaTools.toggleInstalledSkill(id, enabled));
ipcMain.handle('skills:delete', (_event, id) => cuaTools.deleteInstalledSkill(id));
ipcMain.handle('skills:pick-install', async (_event, workDir) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select SKILL.md File',
    properties: ['openFile'],
    filters: [{ name: 'Skill Markdown', extensions: ['md', 'txt'] }],
  });
  if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
  return cuaTools.installSkill({ source: res.filePaths[0] }, workDir || os.homedir());
});

// --- File / Folder Pickers & Shell ---
ipcMain.handle('fs:default-workdir', () => os.homedir());
ipcMain.handle('fs:pick-folder', async (_event, currentPath) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Working Directory',
    defaultPath: currentPath && fs.existsSync(currentPath) ? currentPath : os.homedir(),
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('fs:pick-attachments', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Attach Documents or Pictures',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'All Files', extensions: ['*'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
      { name: 'Documents & Code', extensions: ['md', 'txt', 'pdf', 'json', 'yaml', 'yml', 'csv', 'py', 'js', 'ts', 'html', 'css', 'ps1', 'bat', 'log', 'xml', 'toml', 'ini'] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return [];

  const imageMimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
  };

  const out = [];
  for (const fp of res.filePaths.slice(0, 6)) {
    try {
      const stat = fs.statSync(fp);
      const ext = path.extname(fp).toLowerCase();
      const name = path.basename(fp);
      if (imageMimeMap[ext]) {
        const buf = fs.readFileSync(fp);
        out.push({
          kind: 'image',
          name,
          path: fp,
          size: stat.size,
          ext: ext.replace(/^\./, '').toUpperCase() || 'IMG',
          dataUrl: `data:${imageMimeMap[ext]};base64,${buf.toString('base64')}`,
        });
      } else {
        const maxRead = Math.min(stat.size, 36000);
        const fd = fs.openSync(fp, 'r');
        const buf = Buffer.alloc(maxRead);
        const bytesRead = fs.readSync(fd, buf, 0, maxRead, 0);
        fs.closeSync(fd);
        const slice = buf.subarray(0, bytesRead);
        const isBinary = slice.includes(0);
        out.push({
          kind: 'file',
          name,
          path: fp,
          size: stat.size,
          ext: ext.replace(/^\./, '').toUpperCase() || 'FILE',
          binary: isBinary,
          truncated: stat.size > maxRead,
          textContent: isBinary ? '' : slice.toString('utf8'),
        });
      }
    } catch {}
  }
  return out;
});

ipcMain.handle('fs:pick-images', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Attach Image(s)',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
  });
  if (res.canceled || !res.filePaths.length) return [];

  const mimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
  };

  const out = [];
  for (const fp of res.filePaths.slice(0, 4)) {
    try {
      const buf = fs.readFileSync(fp);
      const ext = path.extname(fp).toLowerCase();
      const mime = mimeMap[ext] || 'image/png';
      out.push({
        name: path.basename(fp),
        path: fp,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      });
    } catch {}
  }
  return out;
});

ipcMain.handle('fs:open-path', (_event, targetPath) => shell.openPath(String(targetPath || '')));
ipcMain.handle('fs:open-external', (_event, url) => {
  if (/^https?:\/\//i.test(String(url || ''))) return shell.openExternal(url);
});

// --- Persistent Session Storage (avoids 5MB localStorage limit with images) ---
function sessionsFile() {
  return path.join(app.getPath('userData'), 'sessions.json');
}

ipcMain.handle('store:load-sessions', () => {
  try {
    const f = sessionsFile();
    if (!fs.existsSync(f)) return null;
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
});

ipcMain.handle('store:save-sessions', (_event, sessions) => {
  try {
    fs.writeFileSync(sessionsFile(), JSON.stringify(sessions), 'utf8');
    return true;
  } catch {
    return false;
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  cuaTools.destroyHiddenBrowser();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
