// Native Windows Computer Use & Local Agent Tools for Hermes Sunset
// Uses Electron desktopCapturer/screen + PowerShell/.NET Win32 APIs (zero native npm deps).
const { desktopCapturer, screen, shell } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const MAX_OUTPUT_CHARS = 12000;
const DEFAULT_SHOT_MAX_WIDTH = 1280;

// Track last screenshot scale so model clicks on resized screenshot map to real screen pixels
let lastCaptureMeta = {
  screenWidth: 1920,
  screenHeight: 1080,
  imageWidth: 1280,
  imageHeight: 720,
  scaleX: 1.5,
  scaleY: 1.5,
};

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
// SCREEN CAPTURE (via Electron desktopCapturer — works cleanly on Windows 10/11)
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
  if (coordSpace === 'screen') {
    return { x: Math.round(nx), y: Math.round(ny) };
  }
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
    // Convert readable combos like "ctrl+c", "alt+tab", "enter", "esc" to SendKeys format
    const map = {
      enter: '{ENTER}',
      return: '{ENTER}',
      tab: '{TAB}',
      esc: '{ESC}',
      escape: '{ESC}',
      backspace: '{BACKSPACE}',
      delete: '{DELETE}',
      del: '{DELETE}',
      up: '{UP}',
      down: '{DOWN}',
      left: '{LEFT}',
      right: '{RIGHT}',
      home: '{HOME}',
      end: '{END}',
      pgup: '{PGUP}',
      pgdn: '{PGDN}',
      space: ' ',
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
// LOCAL FILESYSTEM, SHELL & WEB TOOLS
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

    // Detect binary automatically or honor explicit hex flag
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
      return {
        ok: true,
        path: full,
        size: stat.size,
        binary: true,
        offset: start,
        bytesShown: hexBytes.length,
        content: lines.join('\n'),
      };
    }

    return {
      ok: true,
      path: full,
      size: stat.size,
      binary: false,
      offset: start,
      bytesRead,
      content: truncate(slice.toString('utf8')),
    };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function writeLocalFile({ file_path, content = '', append = false } = {}, workDir) {
  try {
    const full = resolveTargetPath(file_path, workDir);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (append) {
      fs.appendFileSync(full, String(content), 'utf8');
    } else {
      fs.writeFileSync(full, String(content), 'utf8');
    }
    return { ok: true, path: full, bytes: Buffer.byteLength(String(content), 'utf8') };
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
        try {
          size = fs.statSync(path.join(full, d.name)).size;
        } catch {}
      }
      return { name: d.name, type: d.isDirectory() ? 'dir' : 'file', size };
    });
    return { ok: true, path: full, count: entries.length, entries };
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
      const ps = safeA
        ? `Start-Process -FilePath '${safeT}' -ArgumentList '${safeA}'`
        : `Start-Process -FilePath '${safeT}'`;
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
      headers: { 'User-Agent': 'HermesSunset/1.2 (Windows Desktop Agent)' },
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

  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 320, height: 180 } });
    captureOk = Boolean(sources.length && !sources[0].thumbnail.isEmpty());
    lines.push(`${captureOk ? '✅' : '❌'} screen_capture: ${captureOk ? `OK (${sources.length} display(s))` : 'Empty capture'}`);
  } catch (err) {
    lines.push(`❌ screen_capture: ${err.message}`);
  }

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
      description: 'Capture a screenshot of the user desktop screen so you can see open apps, windows, errors, or UI elements.',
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
      description: 'Move the mouse cursor and click on the Windows desktop. Coordinates are relative to the last screenshot image dimensions.',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'number', description: 'X coordinate on the screenshot.' },
          y: { type: 'number', description: 'Y coordinate on the screenshot.' },
          button: { type: 'string', enum: ['left', 'right', 'double', 'middle'], description: 'Mouse button (default left).' },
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
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          delta: { type: 'number', description: 'Wheel notches (e.g. -3 to scroll down, 3 to scroll up).' },
        },
        required: ['x', 'y', 'delta'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_type',
      description: 'Type text or send a keyboard shortcut (e.g. hotkey="ctrl+c", "alt+tab", "enter") to the active Windows application.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Plain text to type.' },
          hotkey: { type: 'string', description: 'Optional key combo like "ctrl+s", "alt+f4", "enter", "esc".' },
          press_enter: { type: 'boolean', description: 'Press Enter after typing text.' },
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
        properties: {
          target: { type: 'string', description: 'Executable name, file path, or URL.' },
          args: { type: 'string', description: 'Optional command-line arguments.' },
        },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_powershell',
      description: 'Run a PowerShell command on the user Windows PC in the current working directory. Can inspect files, run Python/Blender/Node scripts, check CPU/RAM/GPU, etc.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'PowerShell command or script to execute.' },
          timeout_ms: { type: 'number', description: 'Timeout in milliseconds (default 30000, max 120000).' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a local file on the user PC. Automatically returns a hex dump preview if the file is binary (like .cb, .exe, .bin).',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Absolute path or path relative to working directory.' },
          offset: { type: 'number', description: 'Byte offset to start reading from (default 0).' },
          max_bytes: { type: 'number', description: 'Max bytes to read (default 24000).' },
          hex: { type: 'boolean', description: 'Force hex dump output for binary inspection.' },
        },
        required: ['file_path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or update a local file on the user PC.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Absolute path or path relative to working directory.' },
          content: { type: 'string', description: 'File contents to write.' },
          append: { type: 'boolean', description: 'Append instead of overwriting (default false).' },
        },
        required: ['file_path', 'content'],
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
        properties: {
          dir_path: { type: 'string', description: 'Directory path (defaults to current working directory).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Fetch a web page over HTTP(S) and return its readable text content.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The http:// or https:// URL to fetch.' },
        },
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
    case 'run_powershell': {
      const timeout = Math.min(Math.max(3000, Number(args.timeout_ms) || 30000), 120000);
      return runPowerShell(String(args.command || ''), { cwd: workDir, timeout });
    }
    case 'read_file':
      return readLocalFile(args, workDir);
    case 'write_file':
      return writeLocalFile(args, workDir);
    case 'list_directory':
      return listDirectory(args, workDir);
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
};
