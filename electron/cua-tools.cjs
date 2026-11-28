// Native Windows Computer Use, Headless Browser, Memory, Skills & Local Agent Tools
// Uses Electron desktopCapturer/screen/BrowserWindow/clipboard + PowerShell/.NET Win32 APIs (zero native npm deps).
const { app, BrowserWindow, clipboard, desktopCapturer, screen, shell } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const MAX_OUTPUT_CHARS = 12000;
const DEFAULT_SHOT_MAX_WIDTH = 1280;

let lastCaptureMeta = {
  screenWidth: 1920,
  screenHeight: 1080,
  imageWidth: 1280,
  imageHeight: 720,
  scaleX: 1.5,
  scaleY: 1.5,
};

let hiddenBrowserWin = null;

function destroyHiddenBrowser() {
  if (hiddenBrowserWin && !hiddenBrowserWin.isDestroyed()) {
    hiddenBrowserWin.destroy();
  }
  hiddenBrowserWin = null;
}

function truncate(str, limit = MAX_OUTPUT_CHARS) {
  const s = String(str || '');
  if (s.length <= limit) return s;
  return `${s.slice(0, limit)}\n... [truncated ${s.length - limit} chars]`;
}

function runProcess(cmd, args, opts = {}) {
  const timeout = opts.timeout || 30000;
  const cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        env: process.env,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          exitCode: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
          stdout: truncate(stdout),
          stderr: truncate(stderr || (err && !stderr ? err.message : '')),
        });
      }
    );
  });
}

function runPowerShell(script, opts = {}) {
  if (!IS_WIN) {
    return runProcess('bash', ['-lc', script], opts);
  }
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return runProcess(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    opts
  );
}

// ============================================================================
// OPEN TERMINAL IN WORKING DIRECTORY (Windows Terminal / PowerShell)
// ============================================================================
function openTerminal(workDir) {
  const cwd = workDir && fs.existsSync(workDir) ? workDir : os.homedir();
  if (IS_WIN) {
    try {
      const child = spawn('wt.exe', ['-d', cwd], { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', () => {
        const ps = spawn('powershell.exe', ['-NoExit', '-Command', `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'`], {
          detached: true,
          stdio: 'ignore',
        });
        ps.unref();
      });
      child.unref();
      return { ok: true, cwd };
    } catch {
      return { ok: false, error: 'Could not launch terminal' };
    }
  }
  shell.openPath(cwd);
  return { ok: true, cwd };
}

// ============================================================================
// SCREEN CAPTURE (via Electron desktopCapturer)
// ============================================================================
async function captureScreen({ hideWindow = null, maxWidth = DEFAULT_SHOT_MAX_WIDTH } = {}) {
  const display = screen.getPrimaryDisplay();
  const scaleFactor = display.scaleFactor || 1;
  const screenWidth = Math.round(display.size.width * scaleFactor);
  const screenHeight = Math.round(display.size.height * scaleFactor);

  const targetW = Math.min(screenWidth, maxWidth);
  const targetH = Math.max(1, Math.round((screenHeight / screenWidth) * targetW));

  let wasVisible = false;
  try {
    if (hideWindow && !hideWindow.isDestroyed() && hideWindow.isVisible()) {
      wasVisible = true;
      hideWindow.setOpacity(0);
      await new Promise((r) => setTimeout(r, 120));
    }

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: targetW, height: targetH },
    });

    const source = sources[0];
    if (!source || source.thumbnail.isEmpty()) {
      return { ok: false, error: 'Screen capture returned an empty image.' };
    }

    const size = source.thumbnail.getSize();
    const jpgBuf = source.thumbnail.toJPEG(82);
    const dataUrl = `data:image/jpeg;base64,${jpgBuf.toString('base64')}`;

    const shotDir = path.join(os.tmpdir(), 'hermes-sunset-shots');
    fs.mkdirSync(shotDir, { recursive: true });
    const filePath = path.join(shotDir, `screen-${Date.now()}.jpg`);
    fs.writeFileSync(filePath, jpgBuf);

    lastCaptureMeta = {
      screenWidth: display.size.width,
      screenHeight: display.size.height,
      physicalWidth: screenWidth,
      physicalHeight: screenHeight,
      imageWidth: size.width,
      imageHeight: size.height,
      scaleX: display.size.width / size.width,
      scaleY: display.size.height / size.height,
    };

    return {
      ok: true,
      path: filePath,
      dataUrl,
      width: size.width,
      height: size.height,
      screenWidth: display.size.width,
      screenHeight: display.size.height,
    };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  } finally {
    if (wasVisible && hideWindow && !hideWindow.isDestroyed()) {
      hideWindow.setOpacity(1);
    }
  }
}

// ============================================================================
// HEADLESS CHROMIUM BROWSER AUTOMATION (Electron BrowserWindow)
// ============================================================================
async function browserBrowse({ url = '', js = '', scroll_y = 0, screenshot = false, wait_ms = 1200 } = {}) {
  try {
    if (!hiddenBrowserWin || hiddenBrowserWin.isDestroyed()) {
      hiddenBrowserWin = new BrowserWindow({
        width: 1280,
        height: 820,
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
    }

    const wc = hiddenBrowserWin.webContents;
    if (url) {
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'URL must start with http:// or https://' };
      await Promise.race([
        wc.loadURL(url, { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36' }),
        new Promise((r) => setTimeout(r, 15000)),
      ]);
      const delay = Math.min(Math.max(200, Number(wait_ms) || 1200), 6000);
      await new Promise((r) => setTimeout(r, delay));
    }

    if (Number(scroll_y)) {
      await wc.executeJavaScript(`window.scrollBy(0, ${Number(scroll_y)});`).catch(() => {});
      await new Promise((r) => setTimeout(r, 350));
    }

    let jsResult = null;
    if (js) {
      jsResult = await wc.executeJavaScript(`(async () => { ${js} })()`).catch((e) => `JS Error: ${e.message}`);
    }

    const pageInfo = await wc.executeJavaScript(`(() => ({
      title: document.title || '',
      url: location.href,
      text: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 10000)
    }))()`).catch(() => ({ title: '', url: url || '', text: '' }));

    let dataUrl = '';
    if (screenshot) {
      const img = await wc.capturePage();
      const jpg = img.toJPEG(80);
      dataUrl = `data:image/jpeg;base64,${jpg.toString('base64')}`;
    }

    return {
      ok: true,
      title: pageInfo.title,
      url: pageInfo.url,
      text: truncate(pageInfo.text, 9000),
      jsResult: jsResult !== null && jsResult !== undefined ? truncate(typeof jsResult === 'string' ? jsResult : JSON.stringify(jsResult), 4000) : undefined,
      dataUrl: dataUrl || undefined,
    };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

// ============================================================================
// WIN32 WINDOW LISTING, FOCUS & INPUT (PowerShell + user32.dll)
// ============================================================================
async function listWindows() {
  if (!IS_WIN) {
    return { ok: false, error: 'Window enumeration is only available on Windows.', windows: [] };
  }
  const ps = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class WinEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$fg = [WinEnum]::GetForegroundWindow()
$list = New-Object System.Collections.ArrayList
$cb = [WinEnum+EnumWindowsProc]{
  param($hWnd, $lParam)
  if ([WinEnum]::IsWindowVisible($hWnd)) {
    $sb = New-Object System.Text.StringBuilder 256
    [void][WinEnum]::GetWindowText($hWnd, $sb, 256)
    $title = $sb.ToString().Trim()
    if ($title.Length -gt 0) {
      [uint32]$pidVal = 0
      [void][WinEnum]::GetWindowThreadProcessId($hWnd, [ref]$pidVal)
      $rect = New-Object WinEnum+RECT
      [void][WinEnum]::GetWindowRect($hWnd, [ref]$rect)
      $w = $rect.Right - $rect.Left
      $h = $rect.Bottom - $rect.Top
      if ($w -gt 40 -and $h -gt 20) {
        $pname = ""
        try { $pname = (Get-Process -Id $pidVal -ErrorAction SilentlyContinue).ProcessName } catch {}
        [void]$list.Add([PSCustomObject]@{
          title = $title
          process = $pname
          pid = $pidVal
          active = ($hWnd -eq $fg)
          x = $rect.Left
          y = $rect.Top
          width = $w
          height = $h
        })
      }
    }
  }
  return $true
}
[void][WinEnum]::EnumWindows($cb, [IntPtr]::Zero)
$list | Select-Object -First 40 | ConvertTo-Json -Compress
`;
  const r = await runPowerShell(ps, { timeout: 12000 });
  if (!r.ok) return { ok: false, error: r.stderr || 'Failed to enumerate windows', windows: [] };
  try {
    const parsed = r.stdout.trim() ? JSON.parse(r.stdout.trim()) : [];
    const windows = Array.isArray(parsed) ? parsed : [parsed];
    return { ok: true, count: windows.length, windows };
  } catch (err) {
    return { ok: false, error: `Parse error: ${err.message}`, raw: r.stdout, windows: [] };
  }
}

async function focusWindow({ title = '', pid = 0 } = {}) {
  if (!IS_WIN) return { ok: false, error: 'Window focus is only available on Windows.' };
  const safeTitle = String(title || '').replace(/'/g, "''");
  const safePid = Number(pid) || 0;
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$target = $null
if (${safePid} -gt 0) {
  $target = Get-Process -Id ${safePid} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
}
if (-not $target -and '${safeTitle}'.Length -gt 0) {
  $target = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -like '*${safeTitle}*' -or $_.ProcessName -like '*${safeTitle}*') } | Select-Object -First 1
}
if ($target) {
  [WinFocus]::ShowWindow($target.MainWindowHandle, 9) | Out-Null
  [WinFocus]::SetForegroundWindow($target.MainWindowHandle) | Out-Null
  Write-Output "Focused: $($target.ProcessName) - $($target.MainWindowTitle)"
} else {
  Write-Error "Window not found"
  exit 1
}
`;
  const r = await runPowerShell(ps, { timeout: 10000 });
  return r.ok ? { ok: true, message: r.stdout.trim() } : { ok: false, error: r.stderr.trim() || 'Window not found' };
}

function mapCoordinates(x, y, coordSpace = 'screenshot') {
  const nx = Number(x);
  const ny = Number(y);
  if (Number.isNaN(nx) || Number.isNaN(ny)) return { x: 0, y: 0 };
  if (coordSpace === 'screen') return { x: Math.round(nx), y: Math.round(ny) };
  return {
    x: Math.round(nx * (lastCaptureMeta.scaleX || 1)),
    y: Math.round(ny * (lastCaptureMeta.scaleY || 1)),
  };
}

async function mouseAction({ action = 'click', x = 0, y = 0, x2 = 0, y2 = 0, button = 'left', delta = 0, coord_space = 'screenshot' } = {}) {
  if (!IS_WIN) return { ok: false, error: 'Mouse control is only available on Windows.' };
  const p1 = mapCoordinates(x, y, coord_space);
  const p2 = mapCoordinates(x2, y2, coord_space);
  const btn = String(button || 'left').toLowerCase();
  const scrollAmt = Math.round((Number(delta) || 0) * 120);

  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class WinMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  public const uint LEFTDOWN = 0x0002, LEFTUP = 0x0004;
  public const uint RIGHTDOWN = 0x0008, RIGHTUP = 0x0010;
  public const uint MIDDLEDOWN = 0x0020, MIDDLEUP = 0x0040;
  public const uint WHEEL = 0x0800;
}
"@
[WinMouse]::SetCursorPos(${p1.x}, ${p1.y}) | Out-Null
Start-Sleep -Milliseconds 40
switch ('${action}') {
  'move' { }
  'scroll' {
    [WinMouse]::mouse_event([WinMouse]::WHEEL, 0, 0, ${scrollAmt}, [UIntPtr]::Zero)
  }
  'drag' {
    [WinMouse]::mouse_event([WinMouse]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [WinMouse]::SetCursorPos(${p2.x}, ${p2.y}) | Out-Null
    Start-Sleep -Milliseconds 80
    [WinMouse]::mouse_event([WinMouse]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
  }
  default {
    $down = [WinMouse]::LEFTDOWN; $up = [WinMouse]::LEFTUP
    if ('${btn}' -eq 'right') { $down = [WinMouse]::RIGHTDOWN; $up = [WinMouse]::RIGHTUP }
    elseif ('${btn}' -eq 'middle') { $down = [WinMouse]::MIDDLEDOWN; $up = [WinMouse]::MIDDLEUP }
    [WinMouse]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 25
    [WinMouse]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    if ('${btn}' -eq 'double' -or '${action}' -eq 'double_click') {
      Start-Sleep -Milliseconds 60
      [WinMouse]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 25
      [WinMouse]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    }
  }
}
Write-Output "Mouse ${action} (${btn}) at (${p1.x}, ${p1.y})"
`;
  const r = await runPowerShell(ps, { timeout: 10000 });
  return r.ok ? { ok: true, message: r.stdout.trim() } : { ok: false, error: r.stderr.trim() || 'Mouse action failed' };
}

function escapeSendKeys(text) {
  return String(text || '').replace(/([+^%~(){}\[\]])/g, '{$1}');
}

async function keyboardType({ text = '', hotkey = '', press_enter = false } = {}) {
  if (!IS_WIN) return { ok: false, error: 'Keyboard input is only available on Windows.' };
  let sendSpec = '';
  if (hotkey) {
    const map = {
      enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
      backspace: '{BACKSPACE}', delete: '{DELETE}', del: '{DELETE}',
      up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
      home: '{HOME}', end: '{END}', pgup: '{PGUP}', pgdn: '{PGDN}', space: ' ',
    };
    const parts = String(hotkey).toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
    let prefix = '';
    let key = '';
    for (const p of parts) {
      if (p === 'ctrl' || p === 'control') prefix += '^';
      else if (p === 'alt') prefix += '%';
      else if (p === 'shift') prefix += '+';
      else if (map[p]) key = map[p];
      else if (/^f\d{1,2}$/.test(p)) key = `{${p.toUpperCase()}}`;
      else key = p;
    }
    sendSpec = `${prefix}${key}`;
  } else {
    sendSpec = escapeSendKeys(text) + (press_enter ? '{ENTER}' : '');
  }

  const b64 = Buffer.from(sendSpec, 'utf8').toString('base64');
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
$keys = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.SendKeys]::SendWait($keys)
Write-Output "Sent keyboard input"
`;
  const r = await runPowerShell(ps, { timeout: 10000 });
  return r.ok ? { ok: true, message: r.stdout.trim() } : { ok: false, error: r.stderr.trim() || 'Keyboard input failed' };
}

// ============================================================================
// LOCAL FILESYSTEM, SEARCH, EDIT, CLIPBOARD & WEB TOOLS
// ============================================================================
function resolveTargetPath(targetPath, workDir) {
  if (!targetPath) return workDir || os.homedir();
  const expanded = String(targetPath).replace(/^~(?=$|[\\/])/, os.homedir());
  return path.isAbsolute(expanded) ? expanded : path.resolve(workDir || os.homedir(), expanded);
}

async function readLocalFile({ file_path, offset = 0, max_bytes = 24000, hex = false } = {}, workDir) {
  try {
    const full = resolveTargetPath(file_path, workDir);
    if (!fs.existsSync(full)) return { ok: false, error: `File not found: ${full}` };
    const stat = fs.statSync(full);
    if (stat.isDirectory()) return { ok: false, error: `Path is a directory: ${full}. Use list_directory instead.` };

    const limit = Math.min(Math.max(256, Number(max_bytes) || 24000), 65536);
    const start = Math.max(0, Number(offset) || 0);
    const fd = fs.openSync(full, 'r');
    const buf = Buffer.alloc(Math.min(limit, Math.max(0, stat.size - start)));
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const slice = buf.subarray(0, bytesRead);

    const looksBinary = hex || slice.includes(0);
    if (looksBinary) {
      const hexBytes = slice.subarray(0, Math.min(bytesRead, 2048));
      const lines = [];
      for (let i = 0; i < hexBytes.length; i += 16) {
        const chunk = hexBytes.subarray(i, i + 16);
        const hexPart = Array.from(chunk).map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
        const asciiPart = Array.from(chunk).map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
        lines.push(`${(start + i).toString(16).padStart(8, '0')}  ${hexPart}  |${asciiPart}|`);
      }
      return { ok: true, path: full, size: stat.size, binary: true, offset: start, bytesShown: hexBytes.length, content: lines.join('\n') };
    }

    return { ok: true, path: full, size: stat.size, binary: false, offset: start, bytesRead, content: truncate(slice.toString('utf8')) };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function writeLocalFile({ file_path, content = '', append = false } = {}, workDir) {
  try {
    const full = resolveTargetPath(file_path, workDir);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (append) fs.appendFileSync(full, String(content), 'utf8');
    else fs.writeFileSync(full, String(content), 'utf8');
    return { ok: true, path: full, bytes: Buffer.byteLength(String(content), 'utf8') };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function editLocalFile({ file_path, target = '', replacement = '', replace_all = false } = {}, workDir) {
  try {
    const full = resolveTargetPath(file_path, workDir);
    if (!fs.existsSync(full)) return { ok: false, error: `File not found: ${full}` };
    if (!target) return { ok: false, error: 'Missing target text to replace' };
    const content = fs.readFileSync(full, 'utf8');
    if (!content.includes(target)) return { ok: false, error: 'Target text not found in file' };
    const updated = replace_all ? content.split(target).join(replacement) : content.replace(target, replacement);
    fs.writeFileSync(full, updated, 'utf8');
    return { ok: true, path: full, message: 'File updated' };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function listDirectory({ dir_path = '.' } = {}, workDir) {
  try {
    const full = resolveTargetPath(dir_path, workDir);
    if (!fs.existsSync(full)) return { ok: false, error: `Directory not found: ${full}` };
    const entries = fs.readdirSync(full, { withFileTypes: true }).slice(0, 150).map((d) => {
      let size = 0;
      if (d.isFile()) {
        try { size = fs.statSync(path.join(full, d.name)).size; } catch {}
      }
      return { name: d.name, type: d.isDirectory() ? 'dir' : 'file', size };
    });
    return { ok: true, path: full, count: entries.length, entries };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function searchFiles({ dir_path = '.', query = '', filename_pattern = '' } = {}, workDir) {
  try {
    const root = resolveTargetPath(dir_path, workDir);
    if (!fs.existsSync(root)) return { ok: false, error: `Directory not found: ${root}` };
    const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv', 'target']);
    const matches = [];
    const qLower = String(query || '').toLowerCase();
    const fnLower = String(filename_pattern || '').toLowerCase();
    let visited = 0;

    function walk(dir, depth = 0) {
      if (depth > 7 || matches.length >= 60 || visited > 2500) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of entries) {
        if (matches.length >= 60 || visited > 2500) return;
        const full = path.join(dir, d.name);
        if (d.isDirectory()) {
          if (!skipDirs.has(d.name)) walk(full, depth + 1);
          continue;
        }
        visited++;
        const rel = path.relative(root, full);
        if (fnLower && !d.name.toLowerCase().includes(fnLower)) continue;
        if (!qLower) {
          matches.push({ file: rel });
          continue;
        }
        try {
          const stat = fs.statSync(full);
          if (stat.size > 512 * 1024) continue;
          const buf = fs.readFileSync(full);
          if (buf.includes(0)) continue;
          const lines = buf.toString('utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(qLower)) {
              matches.push({ file: rel, line: i + 1, text: lines[i].trim().slice(0, 180) });
              if (matches.length >= 60) break;
            }
          }
        } catch {}
      }
    }

    walk(root, 0);
    return { ok: true, root, count: matches.length, matches };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function openAppOrTarget({ target = '', args = '' } = {}, workDir) {
  try {
    const t = String(target || '').trim();
    if (!t) return { ok: false, error: 'Missing target' };
    if (/^https?:\/\//i.test(t)) {
      await shell.openExternal(t);
      return { ok: true, message: `Opened URL: ${t}` };
    }
    if (IS_WIN) {
      const safeT = t.replace(/'/g, "''");
      const safeA = String(args || '').replace(/'/g, "''");
      const ps = safeA ? `Start-Process -FilePath '${safeT}' -ArgumentList '${safeA}'` : `Start-Process -FilePath '${safeT}'`;
      const r = await runPowerShell(ps, { cwd: workDir, timeout: 10000 });
      return r.ok ? { ok: true, message: `Launched: ${t}` } : { ok: false, error: r.stderr || 'Failed to launch' };
    }
    const err = await shell.openPath(resolveTargetPath(t, workDir));
    return err ? { ok: false, error: err } : { ok: true, message: `Opened: ${t}` };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function webFetch({ url = '' } = {}) {
  try {
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'URL must start with http:// or https://' };
    const res = await fetch(url, {
      headers: { 'User-Agent': 'HermesSunset/1.3 (Windows Desktop Agent)' },
      signal: AbortSignal.timeout(15000),
    });
    const raw = await res.text();
    const cleaned = raw
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
    return { ok: res.ok, status: res.status, url, content: truncate(cleaned, 10000) };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

// ============================================================================
// PERSISTENT CROSS-SESSION MEMORY (userData/memories.json)
// ============================================================================
function memoryFilePath() {
  return path.join(app.getPath('userData'), 'memories.json');
}

function listMemories() {
  try {
    const f = memoryFilePath();
    if (!fs.existsSync(f)) return [];
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveMemory({ key = '', value = '' } = {}) {
  const k = String(key || '').trim();
  const v = String(value || '').trim();
  if (!k || !v) return { ok: false, error: 'Both key and value are required' };
  const list = listMemories();
  const idx = list.findIndex((m) => m.key.toLowerCase() === k.toLowerCase());
  const item = { key: k, value: v, updatedAt: Date.now() };
  if (idx >= 0) list[idx] = item;
  else list.unshift(item);
  fs.writeFileSync(memoryFilePath(), JSON.stringify(list, null, 2), 'utf8');
  return { ok: true, memory: item, count: list.length };
}

function deleteMemory({ key = '' } = {}) {
  const k = String(key || '').trim().toLowerCase();
  const list = listMemories();
  const next = list.filter((m) => m.key.toLowerCase() !== k);
  fs.writeFileSync(memoryFilePath(), JSON.stringify(next, null, 2), 'utf8');
  return { ok: true, deleted: list.length - next.length, count: next.length };
}

// ============================================================================
// REAL SKILL.MD INSTALLER & PERSISTENCE (userData/skills/)
// ============================================================================
function skillsDirPath() {
  const dir = path.join(app.getPath('userData'), 'skills');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function parseSkillMarkdown(raw, fallbackName = 'custom-skill') {
  const text = String(raw || '').trim();
  let name = fallbackName;
  let description = 'Installed custom SKILL.md';
  let body = text;

  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2].trim();
    const nM = fm.match(/^name:\s*["']?(.+?)["']?\s*$/m);
    const dM = fm.match(/^description:\s*["']?(.+?)["']?\s*$/m);
    if (nM) name = nM[1].trim();
    if (dM) description = dM[1].trim();
  } else {
    const h1 = text.match(/^#\s+(.+)$/m);
    if (h1) name = h1[1].trim();
  }

  const slug = name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || `skill-${Date.now()}`;
  return { id: `custom:${slug}`, slug, name, description, prompt: body, raw: text };
}

function listInstalledSkills() {
  const dir = skillsDirPath();
  const out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (parsed && parsed.id && parsed.name) out.push(parsed);
      } catch {}
    }
  } catch {}
  return out.sort((a, b) => (b.installedAt || 0) - (a.installedAt || 0));
}

async function installSkill({ source = '' } = {}, workDir) {
  const src = String(source || '').trim();
  if (!src) return { ok: false, error: 'Provide a local SKILL.md path or an http(s):// URL' };
  try {
    let raw = '';
    let fallbackName = 'custom-skill';
    if (/^https?:\/\//i.test(src)) {
      const res = await fetch(src, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status} fetching ${src}` };
      raw = await res.text();
      fallbackName = path.basename(new URL(src).pathname, '.md') || 'web-skill';
    } else {
      let full = resolveTargetPath(src, workDir);
      if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
        full = path.join(full, 'SKILL.md');
      }
      if (!fs.existsSync(full)) return { ok: false, error: `SKILL.md not found at ${full}` };
      raw = fs.readFileSync(full, 'utf8');
      fallbackName = path.basename(path.dirname(full)) || path.basename(full, '.md');
    }

    const parsed = parseSkillMarkdown(raw, fallbackName);
    const record = {
      ...parsed,
      source: src,
      enabled: false, // On-demand by default; only loaded when requested unless user pins "Always On"
      installedAt: Date.now(),
    };
    const file = path.join(skillsDirPath(), `${parsed.slug}.json`);
    fs.writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
    return { ok: true, skill: record };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

function loadInstalledSkill({ name = '' } = {}) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return { ok: false, error: 'Provide a skill name or slug' };
  const all = listInstalledSkills();
  const match = all.find(
    (s) =>
      s.slug.toLowerCase() === q ||
      s.name.toLowerCase() === q ||
      s.id.toLowerCase() === q ||
      s.name.toLowerCase().includes(q) ||
      s.slug.toLowerCase().includes(q)
  );
  if (!match) {
    return { ok: false, error: `Skill "${name}" not found. Available: ${all.map((s) => s.name).join(', ') || 'none'}` };
  }
  return { ok: true, name: match.name, description: match.description, instructions: match.prompt };
}

function toggleInstalledSkill(id, enabled) {
  const dir = skillsDirPath();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const fp = path.join(dir, f);
    try {
      const rec = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (rec.id === id) {
        rec.enabled = Boolean(enabled);
        fs.writeFileSync(fp, JSON.stringify(rec, null, 2), 'utf8');
        return { ok: true, skill: rec };
      }
    } catch {}
  }
  return { ok: false, error: 'Skill not found' };
}

function deleteInstalledSkill(id) {
  const dir = skillsDirPath();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const fp = path.join(dir, f);
    try {
      const rec = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (rec.id === id || rec.slug === id) {
        fs.unlinkSync(fp);
        return { ok: true };
      }
    } catch {}
  }
  return { ok: false, error: 'Skill not found' };
}

// ============================================================================
// DIAGNOSTICS (CUA Doctor)
// ============================================================================
async function runDoctor(workDir) {
  const lines = [];
  let captureOk = false;
  let win32Ok = false;
  let shellOk = false;

  const display = screen.getPrimaryDisplay();
  lines.push(`Platform: ${process.platform} (${os.release()})`);
  lines.push(`Primary Display: ${display.size.width}x${display.size.height} @ ${display.scaleFactor}x`);
  lines.push(`Working Directory: ${workDir || os.homedir()}`);
  lines.push(`Installed Skills: ${listInstalledSkills().length}  |  Saved Memories: ${listMemories().length}`);

  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 320, height: 180 } });
    captureOk = Boolean(sources.length && !sources[0].thumbnail.isEmpty());
    lines.push(`${captureOk ? '✅' : '❌'} screen_capture: ${captureOk ? `OK (${sources.length} display(s))` : 'Empty capture'}`);
  } catch (err) {
    lines.push(`❌ screen_capture: ${err.message}`);
  }

  lines.push('✅ headless_browser: Built-in Electron Chromium ready (browser_browse)');

  if (IS_WIN) {
    const r = await runPowerShell('$PSVersionTable.PSVersion.ToString()', { timeout: 8000 });
    shellOk = r.ok;
    lines.push(`${shellOk ? '✅' : '❌'} powershell: ${shellOk ? `v${r.stdout.trim()}` : r.stderr}`);

    const w = await listWindows();
    win32Ok = w.ok;
    lines.push(`${win32Ok ? '✅' : '❌'} win32_input_and_windows: ${win32Ok ? `OK (${w.count} visible windows)` : w.error}`);
  } else {
    shellOk = true;
    win32Ok = false;
    lines.push('ℹ️ powershell: running on non-Windows host (bash fallback)');
    lines.push('ℹ️ win32_input_and_windows: requires Windows');
  }

  return {
    ok: captureOk && shellOk && (IS_WIN ? win32Ok : true),
    captureOk,
    win32Ok,
    shellOk,
    platform: process.platform,
    raw: lines.join('\n'),
  };
}

// ============================================================================
// OPENAI TOOL DEFINITIONS & DISPATCHER
// ============================================================================
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'computer_screenshot',
      description: 'Capture a screenshot of the user Windows desktop screen so you can see open apps, windows, errors, or UI elements.',
      parameters: {
        type: 'object',
        properties: {
          hide_app: { type: 'boolean', description: 'Hide the Hermes Sunset window while capturing the screen behind it (default true).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_list_windows',
      description: 'List all currently open visible Windows desktop windows with their titles, process names, PIDs, and positions.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_focus_window',
      description: 'Bring an open window to the foreground by partial title or process ID.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Substring of the window title or process name.' },
          pid: { type: 'number', description: 'Optional process ID.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_click',
      description: 'Move the mouse cursor and click on the Windows desktop. Coordinates are relative to the last screenshot dimensions.',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          button: { type: 'string', enum: ['left', 'right', 'double', 'middle'] },
        },
        required: ['x', 'y'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_scroll',
      description: 'Scroll the mouse wheel at (x, y). Positive delta scrolls up, negative scrolls down.',
      parameters: {
        type: 'object',
        properties: { x: { type: 'number' }, y: { type: 'number' }, delta: { type: 'number' } },
        required: ['x', 'y', 'delta'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_type',
      description: 'Type text or send a keyboard shortcut (e.g. hotkey="ctrl+c", "alt+tab", "enter") to the active Windows app.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          hotkey: { type: 'string' },
          press_enter: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_open_app',
      description: 'Launch a Windows application, file, folder, or URL (e.g. "notepad", "blender", "https://example.com").',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string' }, args: { type: 'string' } },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_browse',
      description: 'Open a URL in a real headless Chromium browser, render JavaScript, optionally scroll or run JS, read visible page text, and optionally capture a webpage screenshot.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to open (omit to operate on current page).' },
          js: { type: 'string', description: 'Optional JavaScript body to execute and return.' },
          scroll_y: { type: 'number', description: 'Optional vertical pixels to scroll.' },
          screenshot: { type: 'boolean', description: 'Capture a screenshot of the rendered webpage (default false).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_powershell',
      description: 'Run a PowerShell command on the user Windows PC in the current working directory.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          timeout_ms: { type: 'number' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a local file on the user PC. Automatically returns a hex dump preview if the file is binary.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string' },
          offset: { type: 'number' },
          max_bytes: { type: 'number' },
          hex: { type: 'boolean' },
        },
        required: ['file_path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a local file on the user PC.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string' },
          content: { type: 'string' },
          append: { type: 'boolean' },
        },
        required: ['file_path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Targeted find-and-replace edit inside an existing local text file.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string' },
          target: { type: 'string', description: 'Exact text to replace.' },
          replacement: { type: 'string', description: 'New replacement text.' },
          replace_all: { type: 'boolean' },
        },
        required: ['file_path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description: 'List files and folders inside a local directory.',
      parameters: {
        type: 'object',
        properties: { dir_path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Recursively search for filenames or text content inside a directory.',
      parameters: {
        type: 'object',
        properties: {
          dir_path: { type: 'string' },
          query: { type: 'string', description: 'Text substring to search inside files.' },
          filename_pattern: { type: 'string', description: 'Substring to match filenames.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clipboard_read',
      description: 'Read the current text from the Windows clipboard.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clipboard_write',
      description: 'Write text to the Windows clipboard.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_save',
      description: 'Save a durable fact, user preference, or project note to persistent cross-session memory.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' }, value: { type: 'string' } },
        required: ['key', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_list',
      description: 'List all saved cross-session memories.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_delete',
      description: 'Delete a saved memory by key.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'install_skill',
      description: 'Install a SKILL.md from a local file path, folder, or https:// URL so it is available on demand in Hermes Skills.',
      parameters: {
        type: 'object',
        properties: { source: { type: 'string', description: 'Local path to SKILL.md (or folder) or raw HTTP(S) URL.' } },
        required: ['source'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'load_skill',
      description: 'Load the full SKILL.md instructions for an installed skill. ONLY call this when the user explicitly asks to use that skill or its specific workflow.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Skill name or slug to load.' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Quickly fetch a web page over HTTP(S) and return plain readable text.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    },
  },
];

async function executeTool(name, args = {}, { workDir = os.homedir(), mainWindow = null } = {}) {
  switch (name) {
    case 'computer_screenshot':
      return captureScreen({ hideWindow: args.hide_app === false ? null : mainWindow });
    case 'computer_list_windows':
      return listWindows();
    case 'computer_focus_window':
      return focusWindow(args);
    case 'computer_click':
      return mouseAction({ action: 'click', ...args });
    case 'computer_scroll':
      return mouseAction({ action: 'scroll', ...args });
    case 'computer_type':
      return keyboardType(args);
    case 'computer_open_app':
      return openAppOrTarget(args, workDir);
    case 'browser_browse':
      return browserBrowse(args);
    case 'run_powershell': {
      const timeout = Math.min(Math.max(3000, Number(args.timeout_ms) || 30000), 120000);
      return runPowerShell(String(args.command || ''), { cwd: workDir, timeout });
    }
    case 'read_file':
      return readLocalFile(args, workDir);
    case 'write_file':
      return writeLocalFile(args, workDir);
    case 'edit_file':
      return editLocalFile(args, workDir);
    case 'list_directory':
      return listDirectory(args, workDir);
    case 'search_files':
      return searchFiles(args, workDir);
    case 'clipboard_read':
      return { ok: true, text: truncate(clipboard.readText(), 8000) };
    case 'clipboard_write':
      clipboard.writeText(String(args.text || ''));
      return { ok: true, message: 'Copied to clipboard' };
    case 'memory_save':
      return saveMemory(args);
    case 'memory_list':
      return { ok: true, memories: listMemories() };
    case 'memory_delete':
      return deleteMemory(args);
    case 'install_skill':
      return installSkill(args, workDir);
    case 'load_skill':
      return loadInstalledSkill(args);
    case 'web_fetch':
      return webFetch(args);
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  executeTool,
  captureScreen,
  listWindows,
  runDoctor,
  openTerminal,
  destroyHiddenBrowser,
  listMemories,
  saveMemory,
  deleteMemory,
  listInstalledSkills,
  installSkill,
  toggleInstalledSkill,
  deleteInstalledSkill,
};
