// One-click FreeLLMAPI: install it (Microsoft Store build, signed) if missing, start it, and read its unified key.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const STORE_ID = '9PBN6G8K2B7F'; // FreeLLMAPI on the Microsoft Store
// the .exe build keeps its data in %APPDATA%\FreeLLMAPI; the Microsoft Store build's is redirected into its package folder
function dataDirs() {
  const dirs = [path.join(process.env.APPDATA || '', 'FreeLLMAPI')];
  const pk = path.join(process.env.LOCALAPPDATA || '', 'Packages');
  try {
    for (const d of fs.readdirSync(pk)) if (/FreeLLMAPI/i.test(d)) dirs.push(path.join(pk, d, 'LocalCache', 'Roaming', 'FreeLLMAPI'));
  } catch {}
  return dirs;
}
// the desktop app listens on 31415 (or the port in its config.json); 3001 is the Docker/server build
function ports() {
  let cfg = {};
  for (const d of dataDirs())
    try {
      cfg = { ...cfg, ...JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8')) };
    } catch {}
  return [...new Set([cfg.port, 31415, 3001].filter(Boolean))];
}
let BASE = 'http://127.0.0.1:31415';

const run = (cmd, args) =>
  new Promise((resolve) => execFile(cmd, args, { windowsHide: true, maxBuffer: 1 << 20 }, (err, out) => resolve({ ok: !err, out: String(out || '') })));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function status(key) {
  for (const p of ports()) {
    const base = `http://127.0.0.1:${p}`;
    const code = await statusAt(base, key);
    if (code) {
      BASE = base;
      return code;
    }
  }
  return 0;
}

async function statusAt(BASE, key) {
  try {
    const res = await fetch(`${BASE}/v1/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(3000) });
    return res.status;
  } catch {
    return 0; // not running
  }
}

async function appId() {
  const r = await run('powershell.exe', ['-NoProfile', '-Command', "(Get-StartApps | Where-Object Name -like 'FreeLLMAPI*' | Select-Object -First 1).AppID"]);
  return r.out.trim();
}

// shortcut: the key sits in plain text in FreeLLMAPI's SQLite settings table, so we scan the db + WAL bytes instead of shipping a
// native SQLite module; old regenerated keys may linger in free pages, so every candidate is tried against the server.
async function findKey() {
  const seen = new Set();
  for (const f of dataDirs().flatMap((d) => [path.join(d, 'freeapi.db-wal'), path.join(d, 'freeapi.db')])) {
    let buf;
    try {
      buf = fs.readFileSync(f);
    } catch {
      continue;
    }
    const found = buf.toString('latin1').match(/freellmapi-[0-9a-f]{48}/g) || [];
    for (const k of found.reverse()) seen.add(k); // newest WAL frames last
  }
  for (const k of seen) if ((await status(k)) === 200) return k;
  return '';
}

async function setup(say) {
  if (!(await status())) {
    let id = await appId();
    if (!id) {
      say('Installing FreeLLMAPI from the Microsoft Store…');
      const r = await run('winget', ['install', '--id', STORE_ID, '-s', 'msstore', '--accept-package-agreements', '--accept-source-agreements']);
      id = await appId();
      if (!id) return { ok: false, error: r.ok ? 'FreeLLMAPI installed but could not be found. Open it once from the Start menu.' : 'Could not install FreeLLMAPI (winget / Microsoft Store failed).' };
    }
    say('Starting FreeLLMAPI…');
    // its first start after installing can take well over a minute; launch again once in case the first call came too early
    for (let i = 0; i < 150 && !(await status()); i++) {
      // Start-Process, not explorer.exe: explorer started from Electron/Node did not launch the Store app (tested 2026-11-28)
      if (i === 0 || i === 30) await run('powershell.exe', ['-NoProfile', '-Command', `Start-Process ('shell:AppsFolder' + [char]92 + '${id}')`]);
      await sleep(1000);
    }
    if (!(await status())) return { ok: false, error: 'FreeLLMAPI did not start. Open it from the Start menu and try again.' };
  }
  say('Reading your FreeLLMAPI key…');
  for (let i = 0; i < 10; i++) {
    const key = await findKey();
    if (key) return { ok: true, key, baseUrl: `${BASE}/v1` };
    await sleep(1000);
  }
  return { ok: false, error: 'FreeLLMAPI is running but its key was not found. Copy it from the tray icon (Copy Key).' };
}

async function getStatus() {
  const code = await status();
  const running = code > 0;
  let key = '';
  if (running) {
    key = await findKey();
  }
  return {
    running,
    baseUrl: `${BASE}/v1`,
    dashboardUrl: BASE,
    key,
  };
}

function getDashboardUrl() {
  return BASE;
}

module.exports = { setup, findKey, getStatus, getDashboardUrl };
