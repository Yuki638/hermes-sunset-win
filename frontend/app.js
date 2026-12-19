/* ==========================================================================
   HERMES SUNSET — WINDOWS RUST EDITION v2.0.0 (frontend/app.js)
   Parallel multi-session streaming chat, Windows Computer Use & headless
   Chromium browser loop, live searchable model picker, reasoning/thinking
   drawer, SKILL.md installer, persistent memory, universal attachments,
   slash commands, and one-click FreeLLMAPI router.
   ========================================================================== */

const STORAGE_SESSIONS = 'hermes_sunset_sessions_v1';
const STORAGE_SETTINGS = 'hermes_sunset_settings_v1';

const ROUTING_STRATEGIES = [
  'auto:smart',
  'auto',
  'auto:fast',
  'auto:balanced',
  'auto:reliable',
];

const PROVIDER_PRESETS = {
  preview: {
    label: 'Preview Mode',
    baseUrl: '',
    model: 'hermes · twilight-preview',
  },
  freellmapi: {
    label: 'FreeLLMAPI',
    baseUrl: 'http://127.0.0.1:31415/v1',
    model: 'auto:smart',
  },
  hermes: {
    label: 'Hermes Agent',
    baseUrl: 'http://127.0.0.1:9119/v1',
    model: 'hermes-agent',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-4',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  ollama: {
    label: 'Ollama Local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.2',
  },
};

const SKILLS = [
  {
    id: 'general',
    icon: '✦',
    name: 'Hermes Classic',
    desc: 'Balanced, thoughtful assistant for everyday coding, Computer Use, writing, and research.',
    prompt: 'You are Hermes, a concise, helpful, and capable Windows desktop AI agent.',
  },
  {
    id: 'coder',
    icon: '⌘',
    name: 'Full-Stack Architect',
    desc: 'Production-grade TypeScript, Python, Rust, and debugging with clean code blocks.',
    prompt: 'You are Hermes in Full-Stack Architect mode. Provide clean, modular, production-ready code and concise technical reasoning.',
  },
  {
    id: 'windows',
    icon: '⊞',
    name: 'Windows Power User',
    desc: 'PowerShell scripts, Windows 11 tuning, automation, and troubleshooting.',
    prompt: 'You are Hermes in Windows Power User mode. Favor safe, idiomatic PowerShell 7 / Windows 11 solutions and use local tools proactively.',
  },
  {
    id: 'pixel',
    icon: '◈',
    name: 'Pixel Art Director',
    desc: 'Color palettes, dithering, retro UI design, and cozy game art direction.',
    prompt: 'You are Hermes in Pixel Art Director mode. Give concrete palette hex codes, shading tips, and pixel-crisp UI guidance.',
  },
  {
    id: 'writer',
    icon: '✎',
    name: 'Creative Writer',
    desc: 'Vivid storytelling, worldbuilding, dialogue polish, and editing.',
    prompt: 'You are Hermes in Creative Writer mode. Craft evocative prose with strong rhythm, imagery, and clarity.',
  },
  {
    id: 'tutor',
    icon: '☼',
    name: 'Study Companion',
    desc: 'Step-by-step intuitive explanations, analogies, and quick practice checks.',
    prompt: 'You are Hermes in Study Companion mode. Break complex concepts into intuitive steps with concrete examples.',
  },
];

const DEFAULT_SETTINGS = {
  provider: 'preview',
  baseUrl: '',
  apiKey: '',
  model: 'hermes · twilight-preview',
  temperature: 0.7,
  systemPrompt: SKILLS[0].prompt,
  activeSkill: 'general',
  dim: 46,
  blur: 16,
  pixelated: true,
  fireflies: true,
  cuaEnabled: true,
  yoloMode: true,
  workDir: '',
  userName: 'You',
  userPfp: '',
};

let settings = loadJSON(STORAGE_SETTINGS, DEFAULT_SETTINGS);
let sessions = [];
let activeSessionId = null;
let availableModels = [...ROUTING_STRATEGIES];
let modelContextMap = new Map();
let readyModelsCount = 0;
let modelFilterQuery = '';
let pendingImages = []; // [{ name, dataUrl, path? }]
let pendingFiles = [];  // [{ name, path?, size, ext, binary?, truncated?, textContent? }]
let cachedToolDefs = [];
let installedSkills = [];
let savedMemories = [];
let lastPreviewShot = null;
let apiKeyRevealed = false;

// Parallel multi-session execution state: sessionId -> { abortController, startedAt, statusLabel, model }
const runningSessions = new Map();

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

async function initSessionsStorage() {
  let loaded = null;
  if (window.hermesStore?.loadSessions) {
    loaded = await window.hermesStore.loadSessions().catch(() => null);
  }
  if (!Array.isArray(loaded)) {
    try {
      const raw = localStorage.getItem(STORAGE_SESSIONS);
      const parsed = raw ? JSON.parse(raw) : [];
      loaded = Array.isArray(parsed) ? parsed : [];
    } catch {
      loaded = [];
    }
  }
  sessions = loaded;
  activeSessionId = sessions[0]?.id || null;
}

function saveSessions() {
  if (window.hermesStore?.saveSessions) {
    window.hermesStore.saveSessions(sessions).catch(() => {});
  }
  try {
    const lite = sessions.map((s) => ({
      ...s,
      messages: s.messages.map((m) => ({
        role: m.role,
        content: m.content,
        reasoning: m.reasoning,
        durationMs: m.durationMs,
        tokens: m.tokens,
        failed: m.failed,
        truncated: m.truncated,
        toolSteps: (m.toolSteps || []).map((t) => ({ ...t, imageDataUrl: undefined })),
      })),
    }));
    localStorage.setItem(STORAGE_SESSIONS, JSON.stringify(lite));
  } catch {
    // Ignore localStorage quota exceeded when Electron file store is active
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
}

let toastTimer = null;
function showToast(msg, duration = 2800) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), duration);
}

function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/* ==========================================================================
   WINDOW CONTROLS, ATMOSPHERE & FIREFLIES
   ========================================================================== */
function initWindowControls() {
  const api = window.hermesWindow;
  document.getElementById('btn-min')?.addEventListener('click', () => api?.minimize());
  document.getElementById('btn-max')?.addEventListener('click', () => api?.toggleMaximize());
  document.getElementById('btn-close')?.addEventListener('click', () => api?.close());

  document.getElementById('btn-tb-terminal')?.addEventListener('click', () => {
    window.hermesTools?.openTerminal(settings.workDir);
    showToast('Opening terminal in working directory');
  });

  document.getElementById('btn-tb-dashboard')?.addEventListener('click', () => {
    if (window.freellmapi?.openDashboard) window.freellmapi.openDashboard();
    else window.hermesTools?.openExternal('http://127.0.0.1:31415');
  });

  document.getElementById('btn-tb-refresh')?.addEventListener('click', () => {
    refreshAllStatus(true);
  });

  if (api?.getVersion) {
    api.getVersion().then((v) => {
      const el = document.getElementById('app-version');
      if (el && v) el.textContent = `v${v}`;
    });
  }
}

function applyAtmosphere() {
  document.documentElement.style.setProperty('--scrim-opacity', (settings.dim / 100).toFixed(2));
  document.documentElement.style.setProperty('--glass-blur', `${settings.blur}px`);

  const backdrop = document.getElementById('backdrop-layer');
  if (backdrop) backdrop.classList.toggle('smooth', !settings.pixelated);

  const canvas = document.getElementById('firefly-canvas');
  if (canvas) canvas.style.display = settings.fireflies ? 'block' : 'none';

  const preset = PROVIDER_PRESETS[settings.provider] || PROVIDER_PRESETS.preview;
  const statusText = document.getElementById('status-text');
  const statusDot = document.getElementById('status-dot');
  const titleModel = document.getElementById('titlebar-model');
  if (statusText) {
    statusText.textContent =
      settings.provider === 'freellmapi' && readyModelsCount > 0
        ? `FreeLLMAPI · ${readyModelsCount} ready`
        : preset.label;
  }
  if (statusDot) {
    statusDot.className = `status-dot ${settings.provider === 'preview' ? 'warn' : 'ok'}`;
  }
  if (titleModel) titleModel.textContent = settings.model || preset.model;

  const skill = SKILLS.find((s) => s.id === settings.activeSkill);
  const enabledCustom = installedSkills.filter((s) => s.enabled).length;
  const pill = document.getElementById('active-skill-pill');
  if (pill) {
    const parts = [];
    if (skill && skill.id !== 'general') parts.push(`${skill.icon} ${skill.name}`);
    if (enabledCustom > 0) parts.push(`+${enabledCustom} SKILL.md`);
    if (parts.length > 0) {
      pill.textContent = parts.join(' · ');
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }
  }

  const toggleCua = document.getElementById('toggle-cua');
  const cuaEnable = document.getElementById('cua-enable-tools');
  const cuaYolo = document.getElementById('cua-yolo-mode');
  if (toggleCua) toggleCua.checked = Boolean(settings.cuaEnabled);
  if (cuaEnable) cuaEnable.checked = Boolean(settings.cuaEnabled);
  if (cuaYolo) cuaYolo.checked = Boolean(settings.yoloMode);

  updateWorkDirLabels();
}

function updateWorkDirLabels() {
  const wd = settings.workDir || '';
  const shortName = wd ? wd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || wd : 'Home';
  const lbl = document.getElementById('workdir-label');
  const btn = document.getElementById('btn-workdir');
  const chip = document.getElementById('chip-cwd');
  if (lbl) lbl.textContent = shortName;
  if (btn) btn.title = `Working directory: ${wd || 'User Home'}`;
  if (chip) {
    chip.textContent = `Folder: ${shortName}`;
    chip.title = wd || 'User Home';
    chip.className = 'chip ok';
  }
}

function initFireflies() {
  const canvas = document.getElementById('firefly-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h = 0;

  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize);

  const flies = Array.from({ length: 34 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.3 + Math.random() * 2.2,
    vx: (Math.random() - 0.5) * 0.28,
    vy: -0.12 - Math.random() * 0.25,
    phase: Math.random() * Math.PI * 2,
    hue: Math.random() > 0.35 ? '255, 207, 77' : '242, 107, 58',
  }));

  function frame(now) {
    requestAnimationFrame(frame);
    if (!settings.fireflies) return;
    ctx.clearRect(0, 0, w, h);
    const t = now * 0.001;

    for (const f of flies) {
      f.x += f.vx + Math.sin(t * 0.8 + f.phase) * 0.16;
      f.y += f.vy;
      if (f.y < -12) { f.y = h + 12; f.x = Math.random() * w; }
      if (f.x < -12) f.x = w + 12;
      if (f.x > w + 12) f.x = -12;

      const alpha = 0.22 + (Math.sin(t * 2.1 + f.phase) * 0.5 + 0.5) * 0.58;
      ctx.fillStyle = `rgba(${f.hue}, ${alpha.toFixed(3)})`;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), Math.round(f.r * 2), Math.round(f.r * 2));
    }
  }
  requestAnimationFrame(frame);
}

/* ==========================================================================
   NAVIGATION
   ========================================================================== */
function switchView(viewName) {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${viewName}`);
  });
  if (viewName === 'api') refreshFreeLLMAPIView();
  if (viewName === 'cua') runCUADoctor(false);
  if (viewName === 'skills') refreshSkillsAndMemory();
}

function initNavigation() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
}

/* ==========================================================================
   MODEL SELECTOR & PROVIDER MODELS FETCHING
   ========================================================================== */
function renderModelSelectors() {
  const select = document.getElementById('toolbar-model-select');
  const datalist = document.getElementById('settings-model-datalist');
  const chipGrid = document.getElementById('models-chip-grid');
  const countLbl = document.getElementById('api-models-count');

  const models = [];
  const seen = new Set();
  const add = (m) => {
    const clean = String(m || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    models.push(clean);
  };

  if (settings.provider === 'freellmapi') ROUTING_STRATEGIES.forEach(add);
  add(settings.model);
  availableModels.forEach(add);

  const q = modelFilterQuery.trim().toLowerCase();
  const filtered = q ? models.filter((m) => m.toLowerCase().includes(q) || m === settings.model) : models;

  if (select) {
    select.innerHTML = '';
    for (const m of filtered) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      if (m === settings.model) opt.selected = true;
      select.appendChild(opt);
    }
  }

  if (datalist) {
    datalist.innerHTML = '';
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m;
      datalist.appendChild(opt);
    }
  }

  if (countLbl) countLbl.textContent = `${models.length} model${models.length === 1 ? '' : 's'}`;

  if (chipGrid) {
    chipGrid.innerHTML = '';
    if (models.length === 0) {
      chipGrid.innerHTML = '<span class="settings-hint">No models loaded yet. Click Refresh Models.</span>';
    } else {
      for (const m of models) {
        const btn = document.createElement('button');
        btn.className = `model-chip${m === settings.model ? ' active' : ''}`;
        btn.textContent = m;
        btn.title = `Switch Hermes to ${m}`;
        btn.addEventListener('click', () => {
          selectModel(m, true);
          switchView('chat');
        });
        chipGrid.appendChild(btn);
      }
    }
  }
}

function selectModel(modelId, notify = true) {
  const clean = String(modelId || '').trim();
  if (!clean) return;
  settings.model = clean;
  saveSettings();
  const s = getActiveSession();
  if (s) {
    s.model = clean;
    saveSessions();
    renderSessions(document.getElementById('session-search')?.value || '');
  }
  const setModelInput = document.getElementById('set-model');
  if (setModelInput) setModelInput.value = clean;
  applyAtmosphere();
  renderModelSelectors();
  updateContextPill();
  if (notify) showToast(`Model switched to ${clean}`);
}

async function fetchAvailableModels(showFeedback = false) {
  if (settings.provider === 'preview' || !settings.baseUrl) {
    availableModels = ['hermes · twilight-preview'];
    readyModelsCount = 0;
    applyAtmosphere();
    renderModelSelectors();
    if (showFeedback) showToast('Preview Mode active — connect FreeLLMAPI or a provider to load models');
    return;
  }

  const base = settings.baseUrl.replace(/\/$/, '');
  const headers = {};
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;

  const urls = settings.provider === 'freellmapi'
    ? [`${base}/models?execution_status=ready`, `${base}/models`]
    : [`${base}/models`];

  for (const url of urls) {
    try {
      const res = window.hermesNet?.fetch
        ? await window.hermesNet.fetch(url, { headers, timeoutMs: 6000 })
        : await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const json = await res.json();
      const rawList = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
      const ids = [];
      for (const item of rawList) {
        const id = typeof item === 'string' ? item : item?.id || item?.name || '';
        if (!id) continue;
        ids.push(id);
        const ctx = Number(item?.context_length || item?.context_window || item?.max_context_length || item?.top_provider?.context_length || 0);
        if (ctx >= 4096) modelContextMap.set(id, ctx);
      }
      if (ids.length > 0 || url === urls[urls.length - 1]) {
        readyModelsCount = ids.length;
        availableModels = settings.provider === 'freellmapi'
          ? [...new Set([...ROUTING_STRATEGIES, ...ids])]
          : [...new Set(ids)];
        applyAtmosphere();
        renderModelSelectors();
        if (showFeedback) showToast(`Loaded ${ids.length} model${ids.length === 1 ? '' : 's'} from ${PROVIDER_PRESETS[settings.provider]?.label || 'provider'}`);
        return;
      }
    } catch {
      // Try fallback URL
    }
  }

  renderModelSelectors();
  if (showFeedback) showToast('Could not fetch models — check provider connection');
}

/* ==========================================================================
   UNIVERSAL ATTACHMENTS (PICTURES, SCREENSHOTS, DOCUMENTS, CODE, BINARY)
   ========================================================================== */
function compressImageDataUrl(dataUrl, maxDim = 1280, quality = 0.84) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && dataUrl.length < 700_000) {
        resolve(dataUrl);
        return;
      }
      const scale = Math.min(1, maxDim / Math.max(width, height));
      const cw = Math.max(1, Math.round(width * scale));
      const ch = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, cw, ch);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function addAttachmentImage(name, rawDataUrl, filePath = '') {
  if (pendingImages.length + pendingFiles.length >= 6) {
    showToast('Maximum 6 attachments per message');
    return;
  }
  const dataUrl = await compressImageDataUrl(rawDataUrl);
  pendingImages.push({ name: name || 'image.jpg', dataUrl, path: filePath });
  renderAttachmentStrip();
}

function addAttachmentFile(fileObj) {
  if (pendingImages.length + pendingFiles.length >= 6) {
    showToast('Maximum 6 attachments per message');
    return;
  }
  pendingFiles.push(fileObj);
  renderAttachmentStrip();
}

function renderAttachmentStrip() {
  const strip = document.getElementById('attach-strip');
  if (!strip) return;
  if (pendingImages.length === 0 && pendingFiles.length === 0) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }
  strip.hidden = false;
  strip.innerHTML = '';

  pendingImages.forEach((img, idx) => {
    const chip = document.createElement('div');
    chip.className = 'attach-thumb';
    chip.innerHTML = `
      <img src="${img.dataUrl}" alt="${escapeHTML(img.name)}" title="Click to preview">
      <span title="${escapeHTML(img.name)}">${escapeHTML(img.name)}</span>
      <button class="attach-remove" title="Remove image" aria-label="Remove image">×</button>
    `;
    chip.querySelector('img').addEventListener('click', () => openLightbox(img.dataUrl, img.name));
    chip.querySelector('.attach-remove').addEventListener('click', () => {
      pendingImages.splice(idx, 1);
      renderAttachmentStrip();
    });
    strip.appendChild(chip);
  });

  pendingFiles.forEach((f, idx) => {
    const chip = document.createElement('div');
    chip.className = 'attach-thumb';
    chip.innerHTML = `
      <span class="attach-file-badge">${escapeHTML((f.ext || 'FILE').slice(0, 5))}</span>
      <div class="attach-meta">
        <span title="${escapeHTML(f.path || f.name)}">${escapeHTML(f.name)}</span>
        <span class="attach-size">${formatBytes(f.size)}</span>
      </div>
      <button class="attach-remove" title="Remove file" aria-label="Remove file">×</button>
    `;
    chip.querySelector('.attach-remove').addEventListener('click', () => {
      pendingFiles.splice(idx, 1);
      renderAttachmentStrip();
    });
    strip.appendChild(chip);
  });
}

async function handleFileList(files) {
  for (const f of Array.from(files || [])) {
    if (f.type && f.type.startsWith('image/')) {
      const dataUrl = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result || ''));
        r.onerror = () => res('');
        r.readAsDataURL(f);
      });
      if (dataUrl) await addAttachmentImage(f.name, dataUrl, f.path || '');
    } else {
      const ext = (f.name.includes('.') ? f.name.split('.').pop() : 'FILE').toUpperCase();
      const buf = await f.slice(0, 36000).arrayBuffer().catch(() => null);
      let isBinary = true;
      let textContent = '';
      if (buf) {
        const bytes = new Uint8Array(buf);
        isBinary = bytes.includes(0);
        if (!isBinary) textContent = new TextDecoder().decode(bytes);
      }
      addAttachmentFile({
        name: f.name,
        path: f.path || '',
        size: f.size || 0,
        ext,
        binary: isBinary,
        truncated: (f.size || 0) > 36000,
        textContent,
      });
    }
  }
}

function openLightbox(src, caption = '') {
  const modal = document.getElementById('lightbox-modal');
  const img = document.getElementById('lightbox-img');
  const cap = document.getElementById('lightbox-caption');
  if (!modal || !img) return;
  img.src = src;
  if (cap) cap.textContent = caption;
  modal.hidden = false;
}

let renameTargetSessionId = null;
function openRenameModal(session) {
  const modal = document.getElementById('rename-modal');
  const input = document.getElementById('rename-input');
  if (!modal || !input) return;
  renameTargetSessionId = session.id;
  input.value = session.title || '';
  modal.hidden = false;
  setTimeout(() => { input.focus(); input.select(); }, 20);
}

function initModals() {
  const lb = document.getElementById('lightbox-modal');
  document.getElementById('lightbox-close')?.addEventListener('click', () => { lb.hidden = true; });
  lb?.addEventListener('click', (e) => { if (e.target === lb) lb.hidden = true; });

  const renModal = document.getElementById('rename-modal');
  const renInput = document.getElementById('rename-input');
  const closeRename = () => { renModal.hidden = true; renameTargetSessionId = null; };
  const saveRename = () => {
    const val = renInput?.value.trim();
    if (val && renameTargetSessionId) {
      const s = sessions.find((x) => x.id === renameTargetSessionId);
      if (s) {
        s.title = val;
        saveSessions();
        renderSessions(document.getElementById('session-search')?.value || '');
        showToast('Session renamed');
      }
    }
    closeRename();
  };
  document.getElementById('btn-rename-save')?.addEventListener('click', saveRename);
  document.getElementById('btn-rename-cancel')?.addEventListener('click', closeRename);
  renInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveRename();
    if (e.key === 'Escape') closeRename();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && lb && !lb.hidden) lb.hidden = true;
  });
}

/* ==========================================================================
   SESSIONS, PARALLEL CONTROLS, CONTEXT METER & MARKDOWN
   ========================================================================== */
function getActiveSession() {
  return sessions.find((s) => s.id === activeSessionId) || null;
}

function createSession(title = 'New Twilight Session') {
  const s = {
    id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    model: settings.model,
    createdAt: Date.now(),
    messages: [],
  };
  sessions.unshift(s);
  activeSessionId = s.id;
  saveSessions();
  renderSessions(document.getElementById('session-search')?.value || '');
  renderMessages();
  syncActiveSessionControls();
  updateContextPill();
  switchView('chat');
  return s;
}

function formatCtxCap(tokens) {
  if (tokens >= 1000000) return `${(tokens / 1000000).toFixed(tokens % 1000000 === 0 ? 0 : 1)}M`;
  return `${Math.round(tokens / 1000)}k`;
}

function updateContextPill() {
  const pill = document.getElementById('ctx-pill');
  if (!pill) return;
  const cap = modelContextMap.get(settings.model) || 200000;
  const capLabel = formatCtxCap(cap);
  const s = getActiveSession();
  if (!s || s.messages.length === 0) {
    pill.textContent = `Ctx: 0 / ${capLabel}`;
    pill.classList.remove('warn');
    return;
  }
  let chars = (settings.systemPrompt || '').length;
  for (const m of s.messages) {
    chars += (m.content || '').length + (m.reasoning || '').length;
    if (m.images?.length) chars += m.images.length * 1200;
    if (m.files?.length) chars += m.files.reduce((a, f) => a + (f.textContent?.length || 200), 0);
    if (m.toolSteps?.length) {
      for (const st of m.toolSteps) chars += (st.output || '').length;
    }
  }
  const estTokens = Math.round(chars / 3.8) + (settings.cuaEnabled ? 2200 : 0);
  const label = estTokens >= 1000 ? `${(estTokens / 1000).toFixed(1)}k` : String(estTokens);
  pill.textContent = `Ctx: ${label} / ${capLabel}`;
  pill.classList.toggle('warn', estTokens > cap * 0.8);
}

function syncActiveSessionControls() {
  const run = activeSessionId ? runningSessions.get(activeSessionId) : null;
  const stopBtn = document.getElementById('btn-stop');
  const banner = document.getElementById('live-banner');
  const bannerText = document.getElementById('live-banner-text');
  const compactBtn = document.getElementById('btn-compact');

  if (stopBtn) stopBtn.hidden = !run;
  if (compactBtn) compactBtn.disabled = Boolean(run);

  if (run && banner && bannerText) {
    const secs = Math.max(0, Math.floor((Date.now() - run.startedAt) / 1000));
    bannerText.textContent = `⚙ Hermes is working (${secs}s) · ${run.statusLabel}`;
    banner.hidden = false;
  } else if (banner) {
    banner.hidden = true;
  }
}

function renderSessions(filter = '') {
  const list = document.getElementById('session-list');
  if (!list) return;
  const q = filter.trim().toLowerCase();
  const filtered = q
    ? sessions.filter((s) => s.title.toLowerCase().includes(q) || (s.model || '').toLowerCase().includes(q))
    : sessions;

  list.innerHTML = '';
  for (const s of filtered) {
    const isRunning = runningSessions.has(s.id);
    const modelShort = (s.model || settings.model || 'auto:smart').split('/').pop();
    const subText = isRunning ? `${modelShort} · running…` : `${modelShort} · ${s.messages.length} msgs`;

    const item = document.createElement('div');
    item.className = `session-item${s.id === activeSessionId ? ' active' : ''}`;
    item.innerHTML = `
      <div class="session-info">
        <span class="session-title">${escapeHTML(s.title)}</span>
        <span class="session-sub${isRunning ? ' running' : ''}">${escapeHTML(subText)}</span>
      </div>
      <div class="session-actions">
        <button class="session-ren" title="Rename session" aria-label="Rename session">✎</button>
        <button class="session-del" title="Delete session" aria-label="Delete session">×</button>
      </div>
    `;
    item.addEventListener('click', (e) => {
      if (e.target.closest('.session-del') || e.target.closest('.session-ren')) return;
      activeSessionId = s.id;
      if (s.model && s.model !== settings.model) {
        settings.model = s.model;
        saveSettings();
        applyAtmosphere();
        renderModelSelectors();
      }
      renderSessions(filter);
      renderMessages();
      syncActiveSessionControls();
      updateContextPill();
      switchView('chat');
    });
    item.querySelector('.session-ren').addEventListener('click', (e) => {
      e.stopPropagation();
      openRenameModal(s);
    });
    item.querySelector('.session-del').addEventListener('click', (e) => {
      e.stopPropagation();
      const run = runningSessions.get(s.id);
      if (run) {
        run.abortController.abort();
        runningSessions.delete(s.id);
      }
      sessions = sessions.filter((x) => x.id !== s.id);
      if (activeSessionId === s.id) activeSessionId = sessions[0]?.id || null;
      saveSessions();
      renderSessions(filter);
      renderMessages();
      syncActiveSessionControls();
      updateContextPill();
    });
    list.appendChild(item);
  }
}

function renderMarkdown(text) {
  const codeBlocks = [];
  let safe = escapeHTML(text).replace(/```([\w+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.trimEnd() });
    return `@@CODEBLOCK_${idx}@@`;
  });

  safe = safe
    .replace(/^### (.+)$/gm, '<strong>$1</strong>')
    .replace(/^## (.+)$/gm, '<strong>$1</strong>')
    .replace(/^# (.+)$/gm, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');

  codeBlocks.forEach((b, i) => {
    const blockHTML = `
      <div class="code-block">
        <div class="code-head">
          <span>${escapeHTML(b.lang)}</span>
          <button class="code-copy" data-copy-idx="${i}">Copy</button>
        </div>
        <pre><code>${b.code}</code></pre>
      </div>
    `;
    safe = safe.replace(`@@CODEBLOCK_${i}@@`, blockHTML);
  });

  return safe;
}

function renderExecutionDrawerHTML(m) {
  const hasReasoning = Boolean(m.reasoning && m.reasoning.trim());
  const toolSteps = m.toolSteps || [];
  if (!hasReasoning && toolSteps.length === 0) return '';

  const runningCount = toolSteps.filter((t) => t.status === 'running').length;
  let label = 'Thinking';
  if (runningCount > 0) {
    label = `⚙ Running tools (${toolSteps.length} step${toolSteps.length > 1 ? 's' : ''})…`;
  } else if (toolSteps.length > 0) {
    const prefix = hasReasoning ? 'Thinking & execution' : 'Execution';
    label = `✦ ${prefix} · ${toolSteps.length} tool step${toolSteps.length > 1 ? 's' : ''}`;
  } else if (hasReasoning) {
    label = '✦ Thinking / Reasoning';
  }

  const reasoningHTML = hasReasoning
    ? `<div class="tool-step done">
        <div class="tool-step-head"><span>✦ Reasoning</span><span>thought</span></div>
        <div class="tool-step-pre">${escapeHTML(m.reasoning.trim().slice(0, 3500))}</div>
       </div>`
    : '';

  const stepsHTML = toolSteps.map((st, idx) => {
    const icon = st.status === 'running' ? '⏳' : st.status === 'error' ? '✖' : '✓';
    const argsStr = st.args ? JSON.stringify(st.args) : '';
    const outStr = st.output ? String(st.output).slice(0, 900) : '';
    const imgHTML = st.imageDataUrl
      ? `<div class="msg-images" style="margin-top:6px"><img class="msg-img-thumb" data-lightbox-src="${st.imageDataUrl}" data-lightbox-cap="${escapeHTML(st.name)}" src="${st.imageDataUrl}" alt="Tool screenshot"></div>`
      : '';
    return `
      <div class="tool-step ${st.status || ''}">
        <div class="tool-step-head">
          <span>${icon} ${escapeHTML(st.name)}</span>
          <span>#${idx + 1}</span>
        </div>
        ${argsStr && argsStr !== '{}' ? `<div class="tool-step-pre">Args: ${escapeHTML(argsStr.slice(0, 260))}</div>` : ''}
        ${outStr ? `<div class="tool-step-pre">${escapeHTML(outStr)}</div>` : ''}
        ${imgHTML}
      </div>
    `;
  }).join('');

  return `
    <details class="tool-drawer" ${runningCount > 0 ? 'open' : ''}>
      <summary><span>${label}</span><span>▾</span></summary>
      <div class="tool-drawer-body">${reasoningHTML}${stepsHTML}</div>
    </details>
  `;
}

function bindBubbleInteractions(container) {
  container.querySelectorAll('.code-copy').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const pre = btn.closest('.code-block')?.querySelector('pre');
      if (pre) {
        navigator.clipboard.writeText(pre.textContent || '');
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      }
    });
  });

  container.querySelectorAll('.msg-img-thumb').forEach((img) => {
    if (img.dataset.bound) return;
    img.dataset.bound = '1';
    img.addEventListener('click', () => {
      openLightbox(img.dataset.lightboxSrc || img.src, img.dataset.lightboxCap || 'Image');
    });
  });

  container.querySelectorAll('.msg-file-pill').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const p = btn.dataset.openPath;
      if (p && window.hermesTools?.openPath) window.hermesTools.openPath(p);
    });
  });

  container.querySelectorAll('.retry-btn:not(.continue-btn)').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.retryIdx);
      const s = getActiveSession();
      if (!s || Number.isNaN(idx)) return;
      const prevUser = s.messages[idx - 1];
      if (!prevUser || prevUser.role !== 'user') return;
      s.messages.splice(idx - 1, 2);
      pendingImages = [...(prevUser.images || [])];
      pendingFiles = [...(prevUser.files || [])];
      sendMessage(prevUser.content);
    });
  });

  container.querySelectorAll('.continue-btn').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.continueIdx);
      if (!Number.isNaN(idx)) continueAssistantMessage(idx);
    });
  });
}

function buildMessageFooterHTML(m, msgIdx) {
  if (m.role !== 'assistant' || (!m.durationMs && !m.tokens && !m.failed && !m.truncated)) return '';
  const metaParts = [];
  if (m.model) metaParts.push(m.model.split('/').pop());
  if (m.durationMs) metaParts.push(`${(m.durationMs / 1000).toFixed(1)}s`);
  if (m.tokens) metaParts.push(`${Number(m.tokens).toLocaleString()} tokens`);
  if (m.truncated) metaParts.push('cut off');
  const actions = [];
  if (m.truncated) actions.push(`<button class="retry-btn continue-btn" data-continue-idx="${msgIdx}">▶ Continue</button>`);
  if (m.failed || m.truncated) actions.push(`<button class="retry-btn" data-retry-idx="${msgIdx}">↻ Retry</button>`);
  const actionsHTML = actions.length ? `<span class="msg-footer-actions">${actions.join('')}</span>` : '';
  return `<div class="msg-footer"><span>${escapeHTML(metaParts.join(' · '))}</span>${actionsHTML}</div>`;
}

let streamRafId = 0;
let pendingStreamUpdate = null;

function scheduleStreamingUpdate(sessionId, msgIdx, m, updateDrawer = false) {
  if (activeSessionId !== sessionId) return;
  if (!pendingStreamUpdate || pendingStreamUpdate.sessionId !== sessionId || pendingStreamUpdate.msgIdx !== msgIdx) {
    pendingStreamUpdate = { sessionId, msgIdx, m, updateDrawer };
  } else if (updateDrawer) {
    pendingStreamUpdate.updateDrawer = true;
  }
  if (streamRafId) return;
  streamRafId = requestAnimationFrame(() => {
    streamRafId = 0;
    const job = pendingStreamUpdate;
    pendingStreamUpdate = null;
    if (!job || activeSessionId !== job.sessionId) return;
    updateMessageRowInPlace(job.msgIdx, job.m, job.updateDrawer);
  });
}

function updateMessageRowInPlace(msgIdx, m, updateDrawer = false) {
  const list = document.getElementById('messages-list');
  const scroll = document.getElementById('messages-scroll');
  if (!list) return;
  const row = list.querySelector(`.msg[data-msg-idx="${msgIdx}"]`);
  if (!row) {
    renderMessages();
    return;
  }
  const nearBottom = !scroll || (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 160);

  if (updateDrawer) {
    const drawerSlot = row.querySelector('.msg-drawer-slot');
    if (drawerSlot) {
      const wasOpen = drawerSlot.querySelector('details')?.open;
      drawerSlot.innerHTML = renderExecutionDrawerHTML(m);
      const det = drawerSlot.querySelector('details');
      if (det && wasOpen) det.open = true;
      bindBubbleInteractions(drawerSlot);
    }
  }

  const bodySlot = row.querySelector('.msg-body-slot');
  if (bodySlot) {
    bodySlot.innerHTML = m.content ? renderMarkdown(m.content) : (m.toolSteps?.length || m.reasoning ? '' : '...');
    bindBubbleInteractions(bodySlot);
  }

  const footerSlot = row.querySelector('.msg-footer-slot');
  if (footerSlot) {
    footerSlot.innerHTML = buildMessageFooterHTML(m, msgIdx);
    bindBubbleInteractions(footerSlot);
  }

  if (scroll && nearBottom) scroll.scrollTop = scroll.scrollHeight;
}

function getUserInitials() {
  const name = String(settings.userName || 'You').trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'YU';
}

function renderProfilePreview() {
  const box = document.getElementById('profile-avatar-preview');
  const inp = document.getElementById('set-username');
  if (inp && document.activeElement !== inp) inp.value = settings.userName || 'You';
  if (!box) return;
  if (settings.userPfp) {
    box.innerHTML = `<img src="${settings.userPfp}" alt="Profile picture">`;
  } else {
    box.textContent = getUserInitials();
  }
}

function renderMessages() {
  const welcome = document.getElementById('welcome-card');
  const list = document.getElementById('messages-list');
  const scroll = document.getElementById('messages-scroll');
  if (!list || !welcome) return;

  const session = getActiveSession();
  if (!session || session.messages.length === 0) {
    welcome.hidden = false;
    list.innerHTML = '';
    return;
  }

  welcome.hidden = true;
  list.innerHTML = '';

  session.messages.forEach((m, msgIdx) => {
    const row = document.createElement('div');
    row.className = `msg ${m.role}`;
    row.dataset.msgIdx = String(msgIdx);

    const imgsHTML = m.images?.length
      ? `<div class="msg-images">${m.images.map((im) =>
          `<img class="msg-img-thumb" src="${im.dataUrl}" data-lightbox-src="${im.dataUrl}" data-lightbox-cap="${escapeHTML(im.name || 'Image')}" alt="${escapeHTML(im.name || 'Image')}">`
        ).join('')}</div>`
      : '';

    const filesHTML = m.files?.length
      ? `<div class="msg-files">${m.files.map((f) =>
          `<button class="msg-file-pill" data-open-path="${escapeHTML(f.path || '')}" title="${escapeHTML(f.path || f.name)}"><span class="attach-file-badge">${escapeHTML((f.ext || 'FILE').slice(0, 5))}</span><span>${escapeHTML(f.name)}</span></button>`
        ).join('')}</div>`
      : '';

    const drawerHTML = m.role === 'assistant' ? renderExecutionDrawerHTML(m) : '';
    const bodyHTML = m.content ? renderMarkdown(m.content) : (m.toolSteps?.length || m.reasoning ? '' : '...');
    const footerHTML = buildMessageFooterHTML(m, msgIdx);

    const senderName = m.role === 'user'
      ? (settings.userName || 'You')
      : ((m.model || session.model || settings.model || 'Hermes').split('/').pop());
    const avatarInner = m.role === 'user'
      ? (settings.userPfp ? `<img src="${settings.userPfp}" alt="${escapeHTML(senderName)}">` : escapeHTML(getUserInitials()))
      : '✦';

    row.innerHTML = `
      <div class="msg-sender">
        <span class="msg-sender-name" title="${escapeHTML(senderName)}">${escapeHTML(senderName)}</span>
        <div class="msg-avatar">${avatarInner}</div>
      </div>
      <div class="msg-bubble">${imgsHTML}${filesHTML}<div class="msg-drawer-slot">${drawerHTML}</div><div class="msg-body-slot">${bodyHTML}</div><div class="msg-footer-slot">${footerHTML}</div></div>
    `;
    list.appendChild(row);
  });

  bindBubbleInteractions(list);
  if (scroll) scroll.scrollTop = scroll.scrollHeight;
}

/* ==========================================================================
   TOOL APPROVAL MODAL
   ========================================================================== */
function requestToolApproval(toolName, args) {
  if (settings.yoloMode) return Promise.resolve(true);
  return new Promise((resolve) => {
    const modal = document.getElementById('approval-modal');
    const title = document.getElementById('approval-title');
    const pre = document.getElementById('approval-args');
    const btnOnce = document.getElementById('btn-approve-once');
    const btnYolo = document.getElementById('btn-approve-yolo');
    const btnDeny = document.getElementById('btn-approve-deny');

    title.textContent = `Run ${toolName}?`;
    pre.textContent = JSON.stringify(args || {}, null, 2);
    modal.hidden = false;

    const cleanup = (allowed) => {
      modal.hidden = true;
      btnOnce.onclick = null;
      btnYolo.onclick = null;
      btnDeny.onclick = null;
      resolve(allowed);
    };

    btnOnce.onclick = () => cleanup(true);
    btnYolo.onclick = () => {
      settings.yoloMode = true;
      saveSettings();
      applyAtmosphere();
      showToast('Autonomous YOLO mode enabled');
      cleanup(true);
    };
    btnDeny.onclick = () => cleanup(false);
  });
}

/* ==========================================================================
   SLASH COMMANDS, MULTIMODAL & PARALLEL AGENT LOOP
   ========================================================================== */
async function handleSlashCommand(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return false;
  const [cmd, ...rest] = trimmed.split(/\s+/);
  const arg = rest.join(' ').trim();

  switch (cmd.toLowerCase()) {
    case '/model':
      if (!arg) {
        showToast(`Current model: ${settings.model}`);
      } else {
        selectModel(arg, true);
      }
      return true;
    case '/compact':
      await compactActiveSession();
      return true;
    case '/clear':
      createSession();
      showToast('Started a fresh session');
      return true;
    case '/skills':
      switchView('skills');
      return true;
    case '/memory':
      if (arg.startsWith('add ')) {
        const parts = arg.slice(4).trim().split(/\s+/);
        const k = parts.shift();
        const v = parts.join(' ');
        if (k && v && window.hermesMemory?.save) {
          await window.hermesMemory.save(k, v);
          await refreshSkillsAndMemory();
          showToast(`Saved memory "${k}"`);
          return true;
        }
      }
      switchView('skills');
      return true;
    case '/help': {
      const s = getActiveSession() || createSession('Slash Commands');
      s.messages.push({
        role: 'assistant',
        content: [
          '**Hermes Sunset Slash Commands:**',
          '- `/model <id>` — Switch active model immediately',
          '- `/compact` — Summarize older turns to free context tokens',
          '- `/clear` — Start a brand new session',
          '- `/skills` — Open Skills & `SKILL.md` installer',
          '- `/memory` or `/memory add <key> <value>` — View or save persistent memory',
          '- `/help` — Show this command list',
        ].join('\n'),
      });
      saveSessions();
      renderMessages();
      return true;
    }
    default:
      return false;
  }
}

function buildEffectiveSystemPrompt() {
  const parts = [settings.systemPrompt || SKILLS[0].prompt];

  const pinnedSkills = installedSkills.filter((s) => s.enabled && s.prompt && !/^\s*(<!doctype\s+html|<html[\s>])/i.test(s.prompt));
  if (pinnedSkills.length > 0) {
    parts.push('', '## Always-On Pinned Skills');
    for (const sk of pinnedSkills) {
      parts.push(`### Skill: ${sk.name}`, sk.prompt.slice(0, 6000));
    }
  }

  const onDemandSkills = installedSkills.filter((s) => !s.enabled);
  if (onDemandSkills.length > 0) {
    parts.push(
      '',
      '## Installed On-Demand Skills (DO NOT use unless the user explicitly asks for them)',
      ...onDemandSkills.map((sk) => `- **${sk.name}**: ${sk.description || 'Custom skill'} (call load_skill("${sk.name}") ONLY if explicitly requested)`)
    );
  }

  if (savedMemories.length > 0) {
    parts.push('', '## Persistent User Memories');
    for (const m of savedMemories.slice(0, 40)) {
      parts.push(`- **${m.key}**: ${m.value}`);
    }
  }

  if (settings.cuaEnabled && window.hermesTools) {
    parts.push(
      '',
      'You are running inside Hermes Sunset on Windows with native Computer Use, Headless Chromium Browser, Memory, Skills, and local system tools enabled.',
      `Current working directory: ${settings.workDir || 'User Home'}`,
      'You CAN directly access local files (read_file, write_file, edit_file, list_directory, search_files), run PowerShell commands (run_powershell), capture & view the desktop screen (computer_screenshot), list/focus windows (computer_list_windows, computer_focus_window), click/scroll/type on Windows (computer_click, computer_scroll, computer_type), launch apps (computer_open_app), browse JS webpages & take webpage screenshots (browser_browse), read/write clipboard (clipboard_read, clipboard_write), save cross-session memories (memory_save/list/delete), and install SKILL.md files (install_skill).',
      'Always use native tool/function calling directly instead of saying you cannot access the filesystem, screen, browser, or local apps. NEVER print raw JSON tool calls like {"name": "...", "parameters": {...}} as plain text. Keep answers concise and helpful.'
    );
  }
  return parts.join('\n');
}

function sessionMessageToAPI(m) {
  let text = m.content || '';
  if (m.role === 'user' && m.files && m.files.length > 0) {
    const fileBlocks = m.files.map((f) => {
      const header = `[Attached File: ${f.name}${f.path ? ` | Path: ${f.path}` : ''} | Size: ${formatBytes(f.size)}]`;
      if (f.binary || !f.textContent) {
        return `${header}\n(Binary or non-UTF8 file. Use read_file or run_powershell with the local path above to inspect it.)`;
      }
      return `${header}\n\`\`\`${(f.ext || '').toLowerCase()}\n${f.textContent}${f.truncated ? '\n... [truncated]' : ''}\n\`\`\``;
    });
    text = `${text}\n\n${fileBlocks.join('\n\n')}`.trim();
  }

  if (m.role === 'user' && m.images && m.images.length > 0) {
    const parts = [];
    if (text) parts.push({ type: 'text', text });
    for (const im of m.images) {
      parts.push({ type: 'image_url', image_url: { url: im.dataUrl } });
    }
    return { role: 'user', content: parts };
  }
  return { role: m.role, content: text };
}

async function sendMessage(rawText) {
  const content = String(rawText || '').trim();
  if (content && pendingImages.length === 0 && pendingFiles.length === 0) {
    if (await handleSlashCommand(content)) return;
  }

  const attachedImgs = [...pendingImages];
  const attachedFiles = [...pendingFiles];
  if (!content && attachedImgs.length === 0 && attachedFiles.length === 0) return;

  let session = getActiveSession();
  const titleHint = (content || attachedFiles[0]?.name || attachedImgs[0]?.name || 'New Session').slice(0, 38);
  if (!session) {
    session = createSession(titleHint);
  } else if (runningSessions.has(session.id)) {
    showToast('This session is already running — click "+ New Session" to run another chat in parallel');
    return;
  } else if (session.messages.length === 0) {
    session.title = titleHint;
  }

  pendingImages = [];
  pendingFiles = [];
  renderAttachmentStrip();

  const turnModel = settings.model;
  session.model = turnModel;
  const sessionId = session.id;

  const defaultMsg = attachedFiles.length && !attachedImgs.length
    ? 'Please inspect the attached file(s).'
    : 'Please analyze the attached file(s) and image(s).';

  session.messages.push({
    role: 'user',
    content: content || defaultMsg,
    images: attachedImgs.length ? attachedImgs : undefined,
    files: attachedFiles.length ? attachedFiles : undefined,
  });

  const assistantMsg = {
    role: 'assistant',
    content: '',
    reasoning: '',
    model: turnModel,
    toolSteps: [],
    durationMs: 0,
    tokens: 0,
    failed: false,
    truncated: false,
  };
  session.messages.push(assistantMsg);
  const assistantMsgIdx = session.messages.length - 1;

  const ac = new AbortController();
  const startedAt = Date.now();
  const runState = {
    abortController: ac,
    startedAt,
    statusLabel: `Calling ${turnModel || 'model'}…`,
    model: turnModel,
  };
  runningSessions.set(sessionId, runState);

  saveSessions();
  renderSessions(document.getElementById('session-search')?.value || '');
  if (activeSessionId === sessionId) {
    renderMessages();
    syncActiveSessionControls();
    updateContextPill();
  }

  const maybeRenderActive = (updateDrawer = false) => {
    scheduleStreamingUpdate(sessionId, assistantMsgIdx, assistantMsg, updateDrawer);
  };

  try {
    if (settings.provider === 'preview' || !settings.baseUrl) {
      await streamPreviewResponse(content || '[Attachment]', assistantMsg, ac.signal, maybeRenderActive);
    } else {
      await runAgentTurn(session, assistantMsg, runState, ac.signal, maybeRenderActive).catch(async (err) => {
        // Auto-heal FreeLLMAPI if closed or key rotated (preserved from v1.1.1)
        const fixable = err.name === 'TypeError' || /^HTTP 40[13]/.test(err.message);
        if (settings.provider !== 'freellmapi' || !fixable || !window.freellmapi) throw err;
        runState.statusLabel = 'Reconnecting FreeLLMAPI…';
        syncActiveSessionControls();
        const r = await window.freellmapi.setup();
        if (!r.ok) throw new Error(r.error);
        Object.assign(settings, { baseUrl: r.baseUrl, apiKey: r.key });
        saveSettings();
        assistantMsg.content = '';
        assistantMsg.reasoning = '';
        assistantMsg.toolSteps = [];
        await runAgentTurn(session, assistantMsg, runState, ac.signal, maybeRenderActive);
      });
    }
  } catch (err) {
    assistantMsg.failed = true;
    if (err.name === 'AbortError') {
      assistantMsg.content += '\n\n*(Generation stopped)*';
    } else if (assistantMsg.content) {
      assistantMsg.truncated = true;
      assistantMsg.content += `\n\n*(Stream interrupted: ${err.message})*`;
    } else {
      assistantMsg.content = `**Connection Error:** ${err.message}\n\nOpen **API** or **Setup** to check your FreeLLMAPI connection, Base URL, or API key.`;
    }
    maybeRenderActive();
  } finally {
    assistantMsg.durationMs = Date.now() - startedAt;
    runningSessions.delete(sessionId);
    saveSessions();
    renderSessions(document.getElementById('session-search')?.value || '');
    if (activeSessionId === sessionId) {
      renderMessages();
      syncActiveSessionControls();
      updateContextPill();
    } else {
      showToast(`Finished: ${session.title}`);
    }
  }
}

async function continueAssistantMessage(msgIdx) {
  const session = getActiveSession();
  if (!session || runningSessions.has(session.id)) return;
  const assistantMsg = session.messages[msgIdx];
  if (!assistantMsg || assistantMsg.role !== 'assistant') return;
  if (settings.provider === 'preview' || !settings.baseUrl) return;

  const sessionId = session.id;
  const turnModel = assistantMsg.model || session.model || settings.model || 'auto:smart';
  assistantMsg.truncated = false;
  assistantMsg.failed = false;

  const ac = new AbortController();
  const startedAt = Date.now();
  const prevDuration = Number(assistantMsg.durationMs) || 0;
  const runState = {
    abortController: ac,
    startedAt,
    statusLabel: `Continuing ${turnModel}…`,
    model: turnModel,
  };
  runningSessions.set(sessionId, runState);

  if (activeSessionId === sessionId) {
    renderMessages();
    syncActiveSessionControls();
  }

  const maybeRenderActive = (updateDrawer = false) => {
    scheduleStreamingUpdate(sessionId, msgIdx, assistantMsg, updateDrawer);
  };

  try {
    await runAgentTurn(session, assistantMsg, runState, ac.signal, maybeRenderActive, {
      uptoMsgIdx: msgIdx,
      continueExisting: true,
    });
  } catch (err) {
    assistantMsg.failed = true;
    if (err.name === 'AbortError') {
      assistantMsg.content += '\n\n*(Generation stopped)*';
    } else {
      assistantMsg.truncated = true;
      assistantMsg.content += `\n\n*(Continuation failed: ${err.message})*`;
    }
    maybeRenderActive();
  } finally {
    assistantMsg.durationMs = prevDuration + (Date.now() - startedAt);
    runningSessions.delete(sessionId);
    saveSessions();
    renderSessions(document.getElementById('session-search')?.value || '');
    if (activeSessionId === sessionId) {
      renderMessages();
      syncActiveSessionControls();
      updateContextPill();
    }
  }
}

async function streamPreviewResponse(prompt, targetMsg, signal, onUpdate) {
  const reply = [
    `✦ **Hermes Sunset (Preview Mode)**`,
    '',
    `You asked: *"${prompt}"*`,
    '',
    'To unlock **FreeLLMAPI**, **Model Selection**, **Image & Document Vision**, **Headless Browser**, and **Windows Computer Use**, go to the **API** tab (or **Setup → Backend Preset → FreeLLMAPI (Local)**) for one-click setup.',
  ].join('\n');

  for (let i = 0; i < reply.length; i += 4) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    targetMsg.content += reply.slice(i, i + 4);
    onUpdate();
    await new Promise((r) => setTimeout(r, 12));
  }
}

async function streamCompletionOnce(modelId, apiMessages, tools, { onText, onReasoning }, signal) {
  const url = `${settings.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;

  const payload = {
    model: modelId,
    temperature: Number(settings.temperature) || 0.7,
    stream: true,
    messages: apiMessages,
  };
  if (tools && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  if (window.hermesNet?.streamChat) {
    return window.hermesNet.streamChat({
      url,
      headers,
      body: JSON.stringify(payload),
      onText,
      onReasoning,
      signal,
    });
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    const err = new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`);
    err.status = res.status;
    err.body = errText;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const json = await res.json();
    const msg = json.choices?.[0]?.message || {};
    const finishReason = json.choices?.[0]?.finish_reason || null;
    const reasoning = msg.reasoning_content || msg.reasoning || '';
    if (reasoning && onReasoning) onReasoning(reasoning);
    if (msg.content && onText) onText(msg.content);
    return {
      text: msg.content || '',
      reasoning,
      toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
      tokens: json.usage?.total_tokens || 0,
      finishReason,
      truncated: finishReason === 'length',
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let fullReasoning = '';
  let totalTokens = 0;
  let receivedDone = false;
  let finishReason = null;
  let streamDropped = false;
  const tcMap = new Map();

  const processLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (data === '[DONE]') {
      receivedDone = true;
      return;
    }
    try {
      const json = JSON.parse(data);
      if (json.error?.message) {
        throw new Error(json.error.message);
      }
      if (json.usage?.total_tokens) totalTokens = json.usage.total_tokens;
      const choice = json.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta;
      if (!delta) return;

      const rDelta = delta.reasoning_content || delta.reasoning;
      if (rDelta) {
        fullReasoning += rDelta;
        if (onReasoning) onReasoning(rDelta);
      }

      if (delta.content) {
        fullText += delta.content;
        if (onText) onText(delta.content);
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!tcMap.has(idx)) {
            tcMap.set(idx, {
              id: tc.id || `call_${Date.now()}_${idx}`,
              type: 'function',
              function: { name: '', arguments: '' },
            });
          }
          const cur = tcMap.get(idx);
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name += tc.function.name;
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        }
      }
    } catch (parseErr) {
      if (parseErr instanceof SyntaxError) {
        // Ignore partial SSE keepalive chunks
      } else {
        throw parseErr;
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processLine(buffer);
  } catch (readErr) {
    if (signal?.aborted || readErr?.name === 'AbortError') throw readErr;
    if (fullText.length > 0 || fullReasoning.length > 0) {
      streamDropped = true;
    } else {
      throw readErr;
    }
  }

  const toolCalls = Array.from(tcMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v)
    .filter((tc) => tc.function.name);

  const truncated = streamDropped || finishReason === 'length' || (!receivedDone && !finishReason);

  return { text: fullText, reasoning: fullReasoning, toolCalls, tokens: totalTokens, finishReason, truncated };
}

// Fallback parser for open-weights models (Llama/Qwen/Mistral via FreeLLMAPI) that emit
// raw JSON tool calls like {"name": "run_powershell", "parameters": {...}} in text instead of delta.tool_calls
function extractTextToolCalls(text, validNames) {
  if (!text || !validNames || validNames.size === 0) return [];
  const found = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('{', i);
    if (start === -1) break;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let j = start; j < text.length; j++) {
      const ch = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) { end = j; break; }
        }
      }
    }
    if (end === -1) break;
    const candidate = text.slice(start, end + 1);
    if (candidate.includes('"name"')) {
      try {
        const obj = JSON.parse(candidate);
        const fnName = obj?.name || obj?.function?.name;
        const fnArgs = obj?.arguments ?? obj?.parameters ?? obj?.function?.arguments ?? {};
        if (typeof fnName === 'string' && validNames.has(fnName)) {
          found.push({
            id: `textcall_${Date.now()}_${found.length}`,
            type: 'function',
            function: {
              name: fnName,
              arguments: typeof fnArgs === 'string' ? fnArgs : JSON.stringify(fnArgs || {}),
            },
          });
        }
      } catch {
        // Not valid JSON
      }
    }
    i = end + 1;
  }
  return found;
}

async function runAgentTurn(session, targetMsg, runState, signal, onUpdate, opts = {}) {
  const historySlice = typeof opts.uptoMsgIdx === 'number'
    ? session.messages.slice(0, opts.uptoMsgIdx)
    : session.messages.slice(0, -1);

  const apiMessages = [
    { role: 'system', content: buildEffectiveSystemPrompt() },
    ...historySlice.map(sessionMessageToAPI),
  ];

  if (opts.continueExisting) {
    if (targetMsg.content) {
      apiMessages.push({ role: 'assistant', content: targetMsg.content });
      apiMessages.push({
        role: 'user',
        content: 'Continue seamlessly from the exact point where your previous response stopped. Do not repeat anything you already wrote.',
      });
    } else {
      apiMessages.push({
        role: 'user',
        content: 'Your previous attempt timed out before producing an answer. Please keep reasoning brief and give the full answer directly.',
      });
    }
  }

  let useTools = Boolean(settings.cuaEnabled && window.hermesTools && cachedToolDefs.length > 0);
  const validToolNames = new Set(cachedToolDefs.map((t) => t.function?.name).filter(Boolean));
  const MAX_STEPS = 30;
  const MAX_AUTO_CONTINUATIONS = 3;
  let autoContinuations = 0;
  let emptyTimeouts = 0;

  for (let step = 0; step < MAX_STEPS; step++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (autoContinuations === 0 && emptyTimeouts === 0) {
      runState.statusLabel = step === 0
        ? (opts.continueExisting ? `Continuing from ${runState.model}…` : `Streaming from ${runState.model}…`)
        : `Reasoning after tool step ${step}…`;
    }
    if (activeSessionId === session.id) syncActiveSessionControls();

    const contentBeforeStep = targetMsg.content;
    const callbacks = {
      onText: (chunk) => { targetMsg.content += chunk; onUpdate(false); },
      onReasoning: (chunk) => { targetMsg.reasoning += chunk; onUpdate(true); },
    };

    let turnResult;
    try {
      turnResult = await streamCompletionOnce(runState.model, apiMessages, useTools ? cachedToolDefs : null, callbacks, signal);
    } catch (err) {
      const errMsg = `${err.body || ''} ${err.message || ''}`;
      const lacksTools = (err.status === 400 || err.status === 422 || err.status === 429) && /tool|function|lacks tool/i.test(errMsg);
      if (useTools && lacksTools) {
        useTools = false;
        showToast(`${runState.model} lacks native tool-calling — retrying in standard chat mode`, 3800);
        turnResult = await streamCompletionOnce(runState.model, apiMessages, null, callbacks, signal);
      } else {
        throw err;
      }
    }

    if (turnResult.tokens) targetMsg.tokens += turnResult.tokens;

    // Catch models that output tool calls as plain JSON text instead of structured tool_calls
    if ((!turnResult.toolCalls || turnResult.toolCalls.length === 0) && useTools && turnResult.text) {
      const recovered = extractTextToolCalls(turnResult.text, validToolNames);
      if (recovered.length > 0) {
        turnResult.toolCalls = recovered;
        turnResult.text = '';
        targetMsg.content = contentBeforeStep;
        onUpdate(true);
      }
    }

    if (!turnResult.toolCalls || turnResult.toolCalls.length === 0) {
      if (turnResult.truncated) {
        if (turnResult.text && autoContinuations < MAX_AUTO_CONTINUATIONS) {
          autoContinuations++;
          apiMessages.push({ role: 'assistant', content: turnResult.text });
          apiMessages.push({
            role: 'user',
            content: 'Your previous response was cut off mid-stream. Continue seamlessly from the exact point where you stopped without repeating anything you already wrote.',
          });
          runState.statusLabel = `Stream cut off — auto-continuing (${autoContinuations}/${MAX_AUTO_CONTINUATIONS})…`;
          if (activeSessionId === session.id) syncActiveSessionControls();
          step--;
          continue;
        }
        if (!turnResult.text && emptyTimeouts < 1) {
          emptyTimeouts++;
          apiMessages.push({
            role: 'user',
            content: 'Your previous attempt timed out before producing an answer. Please keep reasoning brief and give the answer directly now.',
          });
          runState.statusLabel = 'Timed out while thinking — retrying concisely…';
          if (activeSessionId === session.id) syncActiveSessionControls();
          step--;
          continue;
        }
        targetMsg.truncated = true;
      } else {
        targetMsg.truncated = false;
      }

      if (!targetMsg.tokens) {
        targetMsg.tokens = Math.max(1, Math.round((targetMsg.content.length + targetMsg.reasoning.length) / 3.8));
      }
      return;
    }

    apiMessages.push({
      role: 'assistant',
      content: turnResult.text || null,
      tool_calls: turnResult.toolCalls,
    });

    const injectedScreenshots = [];

    for (const tc of turnResult.toolCalls) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const name = tc.function.name;
      let parsedArgs = {};
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      const stepRecord = { name, args: parsedArgs, status: 'running', output: '', imageDataUrl: '' };
      targetMsg.toolSteps.push(stepRecord);
      runState.statusLabel = `Executing ${name} (step ${targetMsg.toolSteps.length})…`;
      if (activeSessionId === session.id) syncActiveSessionControls();
      onUpdate(true);

      const approved = await requestToolApproval(name, parsedArgs);
      let result;
      if (!approved) {
        result = { ok: false, error: 'User denied tool execution.' };
      } else {
        result = await window.hermesTools.executeTool(name, parsedArgs, settings.workDir);
      }

      stepRecord.status = result?.ok ? 'done' : 'error';

      // Refresh Skills / Memory UI live if agent modified them
      if (name === 'install_skill' || name.startsWith('memory_')) {
        refreshSkillsAndMemory();
      }

      let toolContentForModel;
      if ((name === 'computer_screenshot' || name === 'browser_browse') && result?.ok && result.dataUrl) {
        stepRecord.imageDataUrl = result.dataUrl;
        const { dataUrl, ...restResult } = result;
        injectedScreenshots.push({ name, dataUrl });
        stepRecord.output = name === 'computer_screenshot'
          ? `Captured ${result.width}x${result.height} screenshot (screen ${result.screenWidth}x${result.screenHeight})`
          : JSON.stringify(restResult, null, 2);
        toolContentForModel = JSON.stringify({
          ...restResult,
          note: 'The screenshot image is attached in the next user message so you can inspect it visually.',
        });
      } else {
        const pretty = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        stepRecord.output = pretty;
        toolContentForModel = pretty;
      }

      onUpdate(true);

      apiMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name,
        content: toolContentForModel,
      });
    }

    if (injectedScreenshots.length > 0) {
      apiMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: 'Here is the screenshot you just captured. Inspect it visually and continue.' },
          ...injectedScreenshots.map((s) => ({ type: 'image_url', image_url: { url: s.dataUrl } })),
        ],
      });
    }

    if (targetMsg.content && !targetMsg.content.endsWith('\n')) {
      targetMsg.content += '\n\n';
    }
  }

  targetMsg.truncated = true;
  if (!targetMsg.tokens) {
    targetMsg.tokens = Math.max(1, Math.round((targetMsg.content.length + targetMsg.reasoning.length) / 3.8));
  }
}

async function compactActiveSession() {
  const s = getActiveSession();
  if (!s || s.messages.length < 4) {
    showToast('Not enough messages to compact yet');
    return;
  }
  if (runningSessions.has(s.id)) {
    showToast('Wait for this session to finish before compacting');
    return;
  }
  if (settings.provider === 'preview' || !settings.baseUrl) {
    showToast('Connect a model first to compact context');
    return;
  }
  const btn = document.getElementById('btn-compact');
  if (btn) btn.disabled = true;
  showToast('Compacting older turns…');

  try {
    const keepTail = s.messages.slice(-2);
    const toSummarize = s.messages.slice(0, -2);
    const transcript = toSummarize
      .map((m) => `${m.role.toUpperCase()}: ${(m.content || '').slice(0, 1500)}`)
      .join('\n\n');

    let summary = '';
    await streamCompletionOnce(
      settings.model,
      [
        { role: 'system', content: 'Summarize the following conversation concisely, preserving key facts, file paths, decisions, and code context.' },
        { role: 'user', content: transcript },
      ],
      null,
      { onText: (chunk) => { summary += chunk; } },
      AbortSignal.timeout(45000)
    );

    if (summary.trim()) {
      s.messages = [
        { role: 'assistant', content: `**Compacted Session Summary:**\n\n${summary.trim()}` },
        ...keepTail,
      ];
      saveSessions();
      renderMessages();
      updateContextPill();
      showToast('Session context compacted');
    }
  } catch (err) {
    showToast(`Compact failed: ${err.message}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ==========================================================================
   WINDOWS COMPUTER USE VIEW & DIAGNOSTICS
   ========================================================================== */
async function runCUADoctor(notify = true) {
  const pillText = document.getElementById('cua-pill-text');
  const pillDot = document.getElementById('cua-dot');
  const chipCap = document.getElementById('chip-capture');
  const chipWin = document.getElementById('chip-win32');
  const chipPs = document.getElementById('chip-ps');
  const logEl = document.getElementById('cua-log-console');

  if (!window.hermesTools?.doctor) {
    if (pillText) pillText.textContent = 'CUA N/A';
    return;
  }

  const res = await window.hermesTools.doctor(settings.workDir).catch((e) => ({ ok: false, raw: String(e) }));
  if (logEl) logEl.textContent = res.raw || 'Diagnostics complete.';

  if (chipCap) {
    chipCap.textContent = `Screen Capture: ${res.captureOk ? 'Ready' : 'Unavailable'}`;
    chipCap.className = `chip ${res.captureOk ? 'ok' : 'err'}`;
  }
  if (chipWin) {
    chipWin.textContent = `Win32 Input: ${res.win32Ok ? 'Ready' : res.platform === 'win32' ? 'Error' : 'Windows Only'}`;
    chipWin.className = `chip ${res.win32Ok ? 'ok' : 'warn'}`;
  }
  if (chipPs) {
    chipPs.textContent = `PowerShell: ${res.shellOk ? 'Ready' : 'Error'}`;
    chipPs.className = `chip ${res.shellOk ? 'ok' : 'err'}`;
  }

  if (pillText) pillText.textContent = res.ok ? 'Win CUA Ready' : 'Win CUA Partial';
  if (pillDot) pillDot.className = `status-dot ${res.ok ? 'ok' : 'warn'}`;
  if (notify) showToast(res.ok ? 'Windows Computer Use is ready' : 'Diagnostics finished — check output');
}

function initCUAView() {
  document.getElementById('btn-cua-doctor')?.addEventListener('click', () => runCUADoctor(true));

  document.getElementById('btn-cua-capture')?.addEventListener('click', async () => {
    if (!window.hermesTools?.captureScreen) return;
    showToast('Capturing desktop screen…');
    const r = await window.hermesTools.captureScreen({ hideApp: true });
    if (!r.ok) return showToast(`Capture failed: ${r.error}`);
    lastPreviewShot = r;
    const img = document.getElementById('cua-preview-img');
    const hint = document.getElementById('cua-preview-hint');
    const attachBtn = document.getElementById('btn-cua-attach-preview');
    if (img) {
      img.src = r.dataUrl;
      img.hidden = false;
      img.onclick = () => openLightbox(r.dataUrl, `Desktop ${r.screenWidth}x${r.screenHeight}`);
    }
    if (hint) hint.textContent = `Captured ${r.width}×${r.height} (Display ${r.screenWidth}×${r.screenHeight})`;
    if (attachBtn) attachBtn.hidden = false;
    showToast('Desktop screenshot captured');
  });

  document.getElementById('btn-cua-attach-preview')?.addEventListener('click', async () => {
    if (!lastPreviewShot?.dataUrl) return;
    await addAttachmentImage('desktop-screenshot.jpg', lastPreviewShot.dataUrl, lastPreviewShot.path);
    switchView('chat');
    showToast('Screenshot attached to chat');
  });

  document.getElementById('btn-cua-windows')?.addEventListener('click', async () => {
    if (!window.hermesTools?.listWindows) return;
    const logEl = document.getElementById('cua-log-console');
    const r = await window.hermesTools.listWindows();
    if (!r.ok) {
      if (logEl) logEl.textContent = r.error || 'Could not list windows.';
      return showToast(r.error || 'Window listing failed');
    }
    const lines = r.windows.map((w) => `${w.active ? '★' : '·'} [${w.process}] ${w.title} (${w.width}x${w.height})`);
    if (logEl) logEl.textContent = `Open Windows (${r.count}):\n` + lines.join('\n');
    showToast(`Found ${r.count} open windows`);
  });

  const syncCua = (checked) => {
    settings.cuaEnabled = checked;
    saveSettings();
    applyAtmosphere();
    updateContextPill();
    showToast(checked ? 'Windows Computer Use & Local Tools ON' : 'Computer Use OFF (pure chat mode)');
  };

  document.getElementById('toggle-cua')?.addEventListener('change', (e) => syncCua(e.target.checked));
  document.getElementById('cua-enable-tools')?.addEventListener('change', (e) => syncCua(e.target.checked));
  document.getElementById('cua-yolo-mode')?.addEventListener('change', (e) => {
    settings.yoloMode = e.target.checked;
    saveSettings();
    applyAtmosphere();
    showToast(e.target.checked ? 'YOLO mode ON (auto-approve tools)' : 'YOLO mode OFF (ask before running tools)');
  });
}

/* ==========================================================================
   FREELMAPI ONE-CLICK SETUP & API VIEW
   ========================================================================== */
async function connectFreeLLMAPI() {
  if (!window.freellmapi) return showToast('Paste your freellmapi- key from the FreeLLMAPI tray icon');
  const off = window.freellmapi.onStatus((msg) => showToast(msg, 4000));
  showToast('Connecting to FreeLLMAPI…', 4000);
  const r = await window.freellmapi.setup().catch((e) => ({ ok: false, error: String(e) }));
  off();
  if (!r.ok) return showToast(r.error, 4500);

  settings.provider = 'freellmapi';
  settings.baseUrl = r.baseUrl;
  settings.apiKey = r.key;
  if (!settings.model || settings.model.includes('twilight-preview')) {
    settings.model = 'auto:smart';
  }
  saveSettings();
  syncSettingsForm();
  applyAtmosphere();
  await fetchAvailableModels(false);
  await refreshFreeLLMAPIView();
  showToast('FreeLLMAPI connected! Ready models loaded.', 3600);
}

async function refreshFreeLLMAPIView() {
  const chip = document.getElementById('api-status-chip');
  const summary = document.getElementById('api-summary-text');
  const baseEl = document.getElementById('api-baseurl-val');
  const keyEl = document.getElementById('api-key-val');

  let st = null;
  if (window.freellmapi?.status) {
    st = await window.freellmapi.status().catch(() => null);
  }

  const activeBase = st?.baseUrl || (settings.provider === 'freellmapi' ? settings.baseUrl : 'http://127.0.0.1:31415/v1');
  const activeKey = st?.key || (settings.provider === 'freellmapi' ? settings.apiKey : '');

  if (baseEl) baseEl.textContent = activeBase;
  if (keyEl) {
    keyEl.dataset.rawKey = activeKey;
    keyEl.textContent = activeKey
      ? (apiKeyRevealed ? activeKey : `${activeKey.slice(0, 12)}••••••••••••••••`)
      : '(Not detected yet)';
  }

  if (chip) {
    if (st?.running) {
      chip.textContent = activeKey ? 'Online · Key Ready' : 'Online · Needs Key';
      chip.className = `chip ${activeKey ? 'ok' : 'warn'}`;
    } else {
      chip.textContent = 'Offline';
      chip.className = 'chip err';
    }
  }

  if (summary) {
    summary.textContent = st?.running
      ? 'FreeLLMAPI is running locally. Click any model chip below to switch Hermes, or open the dashboard to add free provider keys (Groq, Gemini, OpenRouter).'
      : 'FreeLLMAPI is not running yet. Click "One-Click Connect / Start FreeLLMAPI" to install, start, and auto-connect it.';
  }

  renderModelSelectors();
}

function initAPIView() {
  document.getElementById('btn-api-oneclick')?.addEventListener('click', () => connectFreeLLMAPI());
  document.getElementById('btn-api-dashboard')?.addEventListener('click', () => {
    if (window.freellmapi?.openDashboard) window.freellmapi.openDashboard();
    else window.hermesTools?.openExternal('http://127.0.0.1:31415');
  });
  document.getElementById('btn-api-refresh-models')?.addEventListener('click', async () => {
    await fetchAvailableModels(true);
    await refreshFreeLLMAPIView();
  });

  document.getElementById('btn-copy-baseurl')?.addEventListener('click', () => {
    const v = document.getElementById('api-baseurl-val')?.textContent || '';
    if (v) { navigator.clipboard.writeText(v); showToast('Base URL copied'); }
  });

  document.getElementById('btn-reveal-key')?.addEventListener('click', (e) => {
    apiKeyRevealed = !apiKeyRevealed;
    e.target.textContent = apiKeyRevealed ? 'Hide' : 'Reveal';
    refreshFreeLLMAPIView();
  });

  document.getElementById('btn-copy-key')?.addEventListener('click', () => {
    const v = document.getElementById('api-key-val')?.dataset.rawKey || settings.apiKey || '';
    if (!v) return showToast('No key available to copy');
    navigator.clipboard.writeText(v);
    showToast('Unified API key copied');
  });
}

/* ==========================================================================
   SKILLS, SKILL.MD INSTALLER & PERSISTENT MEMORY UI
   ========================================================================== */
async function refreshSkillsAndMemory() {
  if (window.hermesSkills?.list) {
    installedSkills = await window.hermesSkills.list().catch(() => []);
  }
  if (window.hermesMemory?.list) {
    savedMemories = await window.hermesMemory.list().catch(() => []);
  }
  renderCustomSkills();
  renderMemories();
  applyAtmosphere();
}

function renderCustomSkills() {
  const list = document.getElementById('custom-skills-list');
  const count = document.getElementById('custom-skills-count');
  if (count) count.textContent = `${installedSkills.length} installed`;
  if (!list) return;

  if (installedSkills.length === 0) {
    list.innerHTML = '<span class="settings-hint">No custom SKILL.md installed yet. Pick a local SKILL.md, paste a raw URL, or tell Hermes in chat to install one.</span>';
    return;
  }

  list.innerHTML = '';
  for (const sk of installedSkills) {
    const row = document.createElement('div');
    row.className = 'custom-row';
    row.innerHTML = `
      <div class="custom-row-main">
        <strong>${escapeHTML(sk.name)}</strong>
        <span>${escapeHTML(sk.description || sk.source || '')}</span>
      </div>
      <div class="custom-row-actions">
        <label class="toggle-row" title="Pin this skill to load automatically in EVERY session (leave OFF for on-demand only)">
          <input type="checkbox" ${sk.enabled ? 'checked' : ''}>
          <span>Always On</span>
        </label>
        <button class="btn-ghost btn-sm">Delete</button>
      </div>
    `;
    row.querySelector('input').addEventListener('change', async (e) => {
      await window.hermesSkills?.toggle(sk.id, e.target.checked);
      await refreshSkillsAndMemory();
      showToast(`${sk.name}: ${e.target.checked ? 'Always On (every session)' : 'On-Demand only'}`);
    });
    row.querySelector('button').addEventListener('click', async () => {
      await window.hermesSkills?.delete(sk.id);
      await refreshSkillsAndMemory();
      showToast(`Removed skill ${sk.name}`);
    });
    list.appendChild(row);
  }
}

function renderMemories() {
  const list = document.getElementById('memory-list');
  const count = document.getElementById('memory-count');
  if (count) count.textContent = `${savedMemories.length} saved`;
  if (!list) return;

  if (savedMemories.length === 0) {
    list.innerHTML = '<span class="settings-hint">No memories saved yet. Hermes can also save memories automatically using memory_save.</span>';
    return;
  }

  list.innerHTML = '';
  for (const m of savedMemories) {
    const row = document.createElement('div');
    row.className = 'custom-row';
    row.innerHTML = `
      <div class="custom-row-main">
        <strong>${escapeHTML(m.key)}</strong>
        <span>${escapeHTML(m.value)}</span>
      </div>
      <div class="custom-row-actions">
        <button class="btn-ghost btn-sm">Delete</button>
      </div>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      await window.hermesMemory?.delete(m.key);
      await refreshSkillsAndMemory();
      showToast(`Deleted memory "${m.key}"`);
    });
    list.appendChild(row);
  }
}

function initSkillsAndMemoryEvents() {
  document.getElementById('btn-skill-install-url')?.addEventListener('click', async () => {
    const inp = document.getElementById('skill-source-input');
    const src = inp?.value.trim();
    if (!src) return showToast('Enter a local SKILL.md path or URL');
    const r = await window.hermesSkills?.install(src, settings.workDir);
    if (!r?.ok) return showToast(r?.error || 'Install failed', 3800);
    inp.value = '';
    await refreshSkillsAndMemory();
    showToast(`Installed skill "${r.skill.name}"`);
  });

  document.getElementById('btn-skill-pick-file')?.addEventListener('click', async () => {
    const r = await window.hermesSkills?.pickAndInstall(settings.workDir);
    if (r?.canceled) return;
    if (!r?.ok) return showToast(r?.error || 'Install failed', 3800);
    await refreshSkillsAndMemory();
    showToast(`Installed skill "${r.skill.name}"`);
  });

  document.getElementById('btn-mem-add')?.addEventListener('click', async () => {
    const kEl = document.getElementById('mem-key-input');
    const vEl = document.getElementById('mem-val-input');
    const k = kEl?.value.trim();
    const v = vEl?.value.trim();
    if (!k || !v) return showToast('Enter both a memory key and value');
    const r = await window.hermesMemory?.save(k, v);
    if (!r?.ok) return showToast(r?.error || 'Save failed');
    kEl.value = '';
    vEl.value = '';
    await refreshSkillsAndMemory();
    showToast(`Saved memory "${k}"`);
  });
}

function renderSkills() {
  const grid = document.getElementById('skills-grid');
  if (!grid) return;
  grid.innerHTML = '';

  for (const sk of SKILLS) {
    const card = document.createElement('div');
    card.className = `skill-card${settings.activeSkill === sk.id ? ' active' : ''}`;
    card.innerHTML = `
      <span class="skill-icon">${sk.icon}</span>
      <h3>${sk.name}</h3>
      <p>${sk.desc}</p>
    `;
    card.addEventListener('click', () => {
      settings.activeSkill = sk.id;
      settings.systemPrompt = sk.prompt;
      saveSettings();
      syncSettingsForm();
      applyAtmosphere();
      renderSkills();
      showToast(`Activated ${sk.name}`);
      switchView('chat');
    });
    grid.appendChild(card);
  }
}

function syncSettingsForm() {
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal('set-provider', settings.provider);
  setVal('set-baseurl', settings.baseUrl);
  setVal('set-apikey', settings.apiKey);
  setVal('set-model', settings.model);
  setVal('set-temp', settings.temperature);
  setVal('set-system', settings.systemPrompt);
  setVal('set-dim', settings.dim);
  setVal('set-blur', settings.blur);

  document.getElementById('temp-readout').textContent = settings.temperature;
  document.getElementById('dim-readout').textContent = `${settings.dim}%`;
  document.getElementById('blur-readout').textContent = `${settings.blur}px`;
  document.getElementById('set-pixelated').checked = Boolean(settings.pixelated);
  document.getElementById('set-fireflies').checked = Boolean(settings.fireflies);
  renderProfilePreview();
}

function initSettingsEvents() {
  document.getElementById('set-username')?.addEventListener('input', (e) => {
    settings.userName = e.target.value.trim() || 'You';
    saveSettings();
    renderProfilePreview();
    renderMessages();
  });

  const hiddenPfpInput = document.getElementById('hidden-pfp-input');
  const applyPfpDataUrl = async (rawDataUrl) => {
    if (!rawDataUrl) return;
    settings.userPfp = await compressImageDataUrl(rawDataUrl, 192, 0.86);
    saveSettings();
    renderProfilePreview();
    renderMessages();
    showToast('Profile picture updated');
  };

  document.getElementById('btn-upload-pfp')?.addEventListener('click', async () => {
    if (window.hermesTools?.pickImages) {
      const imgs = await window.hermesTools.pickImages();
      if (imgs && imgs[0]?.dataUrl) await applyPfpDataUrl(imgs[0].dataUrl);
      return;
    }
    hiddenPfpInput?.click();
  });

  hiddenPfpInput?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const dataUrl = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || ''));
      r.onerror = () => res('');
      r.readAsDataURL(f);
    });
    await applyPfpDataUrl(dataUrl);
    e.target.value = '';
  });

  document.getElementById('btn-clear-pfp')?.addEventListener('click', () => {
    settings.userPfp = '';
    saveSettings();
    renderProfilePreview();
    renderMessages();
    showToast('Profile picture removed');
  });

  const providerEl = document.getElementById('set-provider');
  providerEl?.addEventListener('change', () => {
    const p = PROVIDER_PRESETS[providerEl.value];
    if (p) {
      document.getElementById('set-baseurl').value = p.baseUrl;
      document.getElementById('set-model').value = p.model;
    }
    if (providerEl.value === 'freellmapi') connectFreeLLMAPI();
  });

  document.getElementById('btn-settings-fetch-models')?.addEventListener('click', async () => {
    settings.provider = document.getElementById('set-provider').value;
    settings.baseUrl = document.getElementById('set-baseurl').value.trim();
    settings.apiKey = document.getElementById('set-apikey').value.trim();
    await fetchAvailableModels(true);
  });

  document.getElementById('set-temp')?.addEventListener('input', (e) => {
    document.getElementById('temp-readout').textContent = e.target.value;
  });

  document.getElementById('set-dim')?.addEventListener('input', (e) => {
    settings.dim = Number(e.target.value);
    document.getElementById('dim-readout').textContent = `${settings.dim}%`;
    applyAtmosphere();
    saveSettings();
  });

  document.getElementById('set-blur')?.addEventListener('input', (e) => {
    settings.blur = Number(e.target.value);
    document.getElementById('blur-readout').textContent = `${settings.blur}px`;
    applyAtmosphere();
    saveSettings();
  });

  document.getElementById('set-pixelated')?.addEventListener('change', (e) => {
    settings.pixelated = e.target.checked;
    applyAtmosphere();
    saveSettings();
  });

  document.getElementById('set-fireflies')?.addEventListener('change', (e) => {
    settings.fireflies = e.target.checked;
    applyAtmosphere();
    saveSettings();
  });

  document.getElementById('btn-save-settings')?.addEventListener('click', async () => {
    settings.provider = document.getElementById('set-provider').value;
    settings.baseUrl = document.getElementById('set-baseurl').value.trim();
    settings.apiKey = document.getElementById('set-apikey').value.trim();
    settings.model = document.getElementById('set-model').value.trim();
    settings.temperature = Number(document.getElementById('set-temp').value);
    settings.systemPrompt = document.getElementById('set-system').value.trim();
    saveSettings();
    applyAtmosphere();
    await fetchAvailableModels(false);
    showToast('Settings saved');
  });

  document.getElementById('btn-test-conn')?.addEventListener('click', async () => {
    const base = document.getElementById('set-baseurl').value.trim();
    if (!base) return showToast('Preview Mode active — no server required');
    try {
      const headers = {};
      const key = document.getElementById('set-apikey').value.trim();
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = window.hermesNet?.fetch
        ? await window.hermesNet.fetch(`${base.replace(/\/$/, '')}/models`, { headers, timeoutMs: 5000 })
        : await fetch(`${base.replace(/\/$/, '')}/models`, { headers, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        showToast('Connection successful! Loading models…');
        settings.baseUrl = base;
        settings.apiKey = key;
        await fetchAvailableModels(false);
      } else {
        showToast(`Server replied HTTP ${res.status}`);
      }
    } catch {
      showToast('Could not reach endpoint — check URL or local server');
    }
  });
}

async function refreshAllStatus(notify = false) {
  await Promise.all([
    fetchAvailableModels(false),
    refreshFreeLLMAPIView(),
    runCUADoctor(false),
    refreshSkillsAndMemory(),
  ]);
  if (notify) showToast('Refreshed FreeLLMAPI, models, skills & Windows CUA');
}

/* ==========================================================================
   BOOT
   ========================================================================== */
async function boot() {
  if (!localStorage.getItem(STORAGE_SETTINGS) && window.hermesStore?.importLegacySettings) {
    const legacy = await window.hermesStore.importLegacySettings().catch(() => null);
    if (legacy && typeof legacy === 'object') {
      settings = { ...DEFAULT_SETTINGS, ...legacy };
      saveSettings();
    }
  }
  await initSessionsStorage();

  if (!settings.workDir && window.hermesTools?.defaultWorkDir) {
    settings.workDir = await window.hermesTools.defaultWorkDir().catch(() => '');
    saveSettings();
  }
  if (window.hermesTools?.listTools) {
    cachedToolDefs = await window.hermesTools.listTools().catch(() => []);
  }

  initWindowControls();
  initNavigation();
  initFireflies();
  initModals();
  syncSettingsForm();
  initSettingsEvents();
  initCUAView();
  initAPIView();
  initSkillsAndMemoryEvents();
  applyAtmosphere();
  renderSkills();
  renderSessions();
  renderMessages();
  renderModelSelectors();
  updateContextPill();

  // 1s live timer for any active running session
  setInterval(() => {
    if (activeSessionId && runningSessions.has(activeSessionId)) {
      syncActiveSessionControls();
    }
  }, 1000);

  // Chat Toolbar events
  document.getElementById('toolbar-model-filter')?.addEventListener('input', (e) => {
    modelFilterQuery = e.target.value;
    renderModelSelectors();
  });

  document.getElementById('toolbar-model-select')?.addEventListener('change', (e) => {
    selectModel(e.target.value, true);
  });

  document.getElementById('btn-refresh-models')?.addEventListener('click', () => {
    fetchAvailableModels(true);
  });

  document.getElementById('btn-workdir')?.addEventListener('click', async () => {
    if (!window.hermesTools?.pickFolder) return;
    const picked = await window.hermesTools.pickFolder(settings.workDir);
    if (picked) {
      settings.workDir = picked;
      saveSettings();
      updateWorkDirLabels();
      showToast(`Working folder: ${picked}`);
    }
  });

  document.getElementById('btn-compact')?.addEventListener('click', () => compactActiveSession());

  // Composer screenshot & universal paperclip attach
  document.getElementById('btn-snap-screen')?.addEventListener('click', async () => {
    if (!window.hermesTools?.captureScreen) {
      return showToast('Screenshot capture requires the Windows desktop app');
    }
    const r = await window.hermesTools.captureScreen({ hideApp: true });
    if (!r.ok) return showToast(`Screenshot failed: ${r.error}`);
    await addAttachmentImage(`screen-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.jpg`, r.dataUrl, r.path);
    showToast('Desktop screenshot attached');
  });

  const hiddenFileInput = document.getElementById('hidden-file-input');
  document.getElementById('btn-attach-files')?.addEventListener('click', async () => {
    if (window.hermesTools?.pickAttachments) {
      const items = await window.hermesTools.pickAttachments();
      for (const item of items || []) {
        if (item.kind === 'image') await addAttachmentImage(item.name, item.dataUrl, item.path);
        else addAttachmentFile(item);
      }
      return;
    }
    hiddenFileInput?.click();
  });

  hiddenFileInput?.addEventListener('change', async (e) => {
    await handleFileList(e.target.files);
    e.target.value = '';
  });

  const input = document.getElementById('chat-input');
  input?.addEventListener('paste', async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItems = items.filter((it) => it.type.startsWith('image/'));
    if (imgItems.length === 0) return;
    e.preventDefault();
    for (const it of imgItems) {
      const file = it.getAsFile();
      if (file) await handleFileList([file]);
    }
    showToast('Pasted image attached');
  });

  const dropzone = document.getElementById('composer-dropzone');
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      await handleFileList(e.dataTransfer.files);
      showToast('Attached dropped file(s)');
    }
  });

  const sendBtn = document.getElementById('btn-send');
  const stopBtn = document.getElementById('btn-stop');

  const triggerSend = () => {
    if (!input) return;
    const text = input.value;
    if (!text.trim() && pendingImages.length === 0 && pendingFiles.length === 0) return;
    input.value = '';
    input.style.height = 'auto';
    sendMessage(text);
  };

  sendBtn?.addEventListener('click', triggerSend);
  stopBtn?.addEventListener('click', () => {
    const run = activeSessionId ? runningSessions.get(activeSessionId) : null;
    run?.abortController.abort();
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      triggerSend();
    }
  });

  input?.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(160, input.scrollHeight)}px`;
  });

  document.getElementById('btn-new-chat')?.addEventListener('click', () => createSession());
  document.getElementById('session-search')?.addEventListener('input', (e) => renderSessions(e.target.value));

  document.querySelectorAll('.starter-card').forEach((card) => {
    card.addEventListener('click', () => sendMessage(card.dataset.prompt || ''));
  });

  document.querySelectorAll('.quick-cua-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView('chat');
      sendMessage(btn.dataset.cuaPrompt || '');
    });
  });

  document.getElementById('btn-export')?.addEventListener('click', () => {
    const s = getActiveSession();
    if (!s || s.messages.length === 0) return showToast('No messages to export yet');
    const md = `# ${s.title}\n\n` + s.messages.map((m) => `### ${m.role === 'user' ? 'You' : 'Hermes'}\n${m.content}`).join('\n\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${s.title.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('Exported chat to Markdown');
  });

  refreshAllStatus(false);
}

boot();
