/* ==========================================================================
   HERMES SUNSET — WINDOWS EDITION (renderer/app.js)
   Multi-backend streaming chat, Windows Computer Use agent loop,
   live model selector, multimodal vision images, FreeLLMAPI one-click router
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
};

let settings = loadJSON(STORAGE_SETTINGS, DEFAULT_SETTINGS);
let sessions = [];
let activeSessionId = null;
let abortController = null;
let availableModels = [...ROUTING_STRATEGIES];
let pendingImages = []; // [{ name, dataUrl, path? }]
let pendingFiles = [];  // [{ name, path?, size, ext, binary?, truncated?, textContent? }]
let cachedToolDefs = [];
let lastPreviewShot = null;
let apiKeyRevealed = false;
let liveTimerInterval = null;
let liveStartTime = 0;
let liveStatusLabel = '';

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
    // Keep a lightweight backup in localStorage if it fits
    const lite = sessions.map((s) => ({
      ...s,
      messages: s.messages.map((m) => ({
        role: m.role,
        content: m.content,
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

/* ==========================================================================
   WINDOW CONTROLS, ATMOSPHERE & FIREFLIES
   ========================================================================== */
function initWindowControls() {
  const api = window.hermesWindow;
  document.getElementById('btn-min')?.addEventListener('click', () => api?.minimize());
  document.getElementById('btn-max')?.addEventListener('click', () => api?.toggleMaximize());
  document.getElementById('btn-close')?.addEventListener('click', () => api?.close());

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
  if (statusText) statusText.textContent = preset.label;
  if (statusDot) {
    statusDot.className = `status-dot ${settings.provider === 'preview' ? 'warn' : 'ok'}`;
  }
  if (titleModel) titleModel.textContent = settings.model || preset.model;

  const skill = SKILLS.find((s) => s.id === settings.activeSkill);
  const pill = document.getElementById('active-skill-pill');
  if (pill) {
    if (skill && skill.id !== 'general') {
      pill.textContent = `${skill.icon} ${skill.name}`;
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }
  }

  // Sync CUA & YOLO toggles across toolbar & CUA page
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
      if (f.y < -12) {
        f.y = h + 12;
        f.x = Math.random() * w;
      }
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

  if (settings.provider === 'freellmapi') {
    ROUTING_STRATEGIES.forEach(add);
  }
  add(settings.model);
  availableModels.forEach(add);

  if (select) {
    select.innerHTML = '';
    for (const m of models) {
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
  const setModelInput = document.getElementById('set-model');
  if (setModelInput) setModelInput.value = clean;
  applyAtmosphere();
  renderModelSelectors();
  if (notify) showToast(`Model switched to ${clean}`);
}

async function fetchAvailableModels(showFeedback = false) {
  if (settings.provider === 'preview' || !settings.baseUrl) {
    availableModels = ['hermes · twilight-preview'];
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
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const json = await res.json();
      const rawList = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
      const ids = rawList
        .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''))
        .filter(Boolean);
      if (ids.length > 0 || url === urls[urls.length - 1]) {
        availableModels = settings.provider === 'freellmapi'
          ? [...new Set([...ROUTING_STRATEGIES, ...ids])]
          : [...new Set(ids)];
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
   IMAGE ATTACHMENTS (SCREENSHOT, FILE PICKER, PASTE, DRAG-DROP)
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

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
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

function initModals() {
  const lb = document.getElementById('lightbox-modal');
  document.getElementById('lightbox-close')?.addEventListener('click', () => { lb.hidden = true; });
  lb?.addEventListener('click', (e) => {
    if (e.target === lb) lb.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && lb && !lb.hidden) lb.hidden = true;
  });
}

/* ==========================================================================
   SESSIONS, CONTEXT ESTIMATION & MARKDOWN RENDERING
   ========================================================================== */
function getActiveSession() {
  return sessions.find((s) => s.id === activeSessionId) || null;
}

function createSession(title = 'New Twilight Session') {
  const s = {
    id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    createdAt: Date.now(),
    messages: [],
  };
  sessions.unshift(s);
  activeSessionId = s.id;
  saveSessions();
  renderSessions();
  renderMessages();
  updateContextPill();
  switchView('chat');
  return s;
}

function updateContextPill() {
  const pill = document.getElementById('ctx-pill');
  if (!pill) return;
  const s = getActiveSession();
  if (!s || s.messages.length === 0) {
    pill.textContent = 'Ctx: 0 / 48k';
    pill.classList.remove('warn');
    return;
  }
  let chars = (settings.systemPrompt || '').length;
  for (const m of s.messages) {
    chars += (m.content || '').length;
    if (m.images?.length) chars += m.images.length * 1200;
    if (m.toolSteps?.length) {
      for (const st of m.toolSteps) chars += (st.output || '').length;
    }
  }
  const estTokens = Math.round(chars / 3.8) + (settings.cuaEnabled ? 1800 : 0);
  const label = estTokens >= 1000 ? `${(estTokens / 1000).toFixed(1)}k` : String(estTokens);
  pill.textContent = `Ctx: ${label} / 48k`;
  pill.classList.toggle('warn', estTokens > 36000);
}

function renderSessions(filter = '') {
  const list = document.getElementById('session-list');
  if (!list) return;
  const q = filter.trim().toLowerCase();
  const filtered = q ? sessions.filter((s) => s.title.toLowerCase().includes(q)) : sessions;

  list.innerHTML = '';
  for (const s of filtered) {
    const item = document.createElement('div');
    item.className = `session-item${s.id === activeSessionId ? ' active' : ''}`;
    item.innerHTML = `
      <span class="session-title">${escapeHTML(s.title)}</span>
      <button class="session-del" title="Delete session" aria-label="Delete session">×</button>
    `;
    item.addEventListener('click', (e) => {
      if (e.target.closest('.session-del')) return;
      activeSessionId = s.id;
      renderSessions(filter);
      renderMessages();
      updateContextPill();
      switchView('chat');
    });
    item.querySelector('.session-del').addEventListener('click', (e) => {
      e.stopPropagation();
      sessions = sessions.filter((x) => x.id !== s.id);
      if (activeSessionId === s.id) activeSessionId = sessions[0]?.id || null;
      saveSessions();
      renderSessions(filter);
      renderMessages();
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

function renderToolDrawerHTML(toolSteps) {
  if (!toolSteps || toolSteps.length === 0) return '';
  const runningCount = toolSteps.filter((t) => t.status === 'running').length;
  const label = runningCount > 0
    ? `⚙ Running tools (${toolSteps.length} step${toolSteps.length > 1 ? 's' : ''})…`
    : `✦ Used ${toolSteps.length} Computer Use / local tool${toolSteps.length > 1 ? 's' : ''}`;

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
      <div class="tool-drawer-body">${stepsHTML}</div>
    </details>
  `;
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

  for (const m of session.messages) {
    const row = document.createElement('div');
    row.className = `msg ${m.role}`;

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

    const drawerHTML = m.role === 'assistant' ? renderToolDrawerHTML(m.toolSteps) : '';
    const bodyHTML = m.content ? renderMarkdown(m.content) : (m.toolSteps?.length ? '' : '...');

    row.innerHTML = `
      <div class="msg-avatar">${m.role === 'user' ? 'YU' : '✦'}</div>
      <div class="msg-bubble">${imgsHTML}${filesHTML}${drawerHTML}${bodyHTML}</div>
    `;
    list.appendChild(row);
  }

  list.querySelectorAll('.code-copy').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pre = btn.closest('.code-block')?.querySelector('pre');
      if (pre) {
        navigator.clipboard.writeText(pre.textContent || '');
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      }
    });
  });

  list.querySelectorAll('.msg-img-thumb').forEach((img) => {
    img.addEventListener('click', () => {
      openLightbox(img.dataset.lightboxSrc || img.src, img.dataset.lightboxCap || 'Image');
    });
  });

  list.querySelectorAll('.msg-file-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.openPath;
      if (p && window.hermesTools?.openPath) window.hermesTools.openPath(p);
    });
  });

  if (scroll) scroll.scrollTop = scroll.scrollHeight;
}

/* ==========================================================================
   LIVE ACTIVITY BANNER & TOOL APPROVAL MODAL
   ========================================================================== */
function startLiveBanner(label = 'Thinking…') {
  liveStartTime = Date.now();
  liveStatusLabel = label;
  const banner = document.getElementById('live-banner');
  if (banner) banner.hidden = false;
  updateLiveBannerText();
  clearInterval(liveTimerInterval);
  liveTimerInterval = setInterval(updateLiveBannerText, 1000);
}

function setLiveBannerLabel(label) {
  liveStatusLabel = label;
  updateLiveBannerText();
}

function updateLiveBannerText() {
  const el = document.getElementById('live-banner-text');
  if (!el) return;
  const secs = Math.max(0, Math.floor((Date.now() - liveStartTime) / 1000));
  el.textContent = `⚙ Hermes is working (${secs}s) · ${liveStatusLabel}`;
}

function stopLiveBanner() {
  clearInterval(liveTimerInterval);
  liveTimerInterval = null;
  const banner = document.getElementById('live-banner');
  if (banner) banner.hidden = true;
}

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
   CHAT SEND, MULTIMODAL & WINDOWS COMPUTER USE AGENT LOOP
   ========================================================================== */
function buildEffectiveSystemPrompt() {
  const base = settings.systemPrompt || SKILLS[0].prompt;
  if (!settings.cuaEnabled || !window.hermesTools) return base;
  return [
    base,
    '',
    'You are running inside Hermes Sunset on Windows with native Computer Use and local system tools enabled.',
    `Current working directory: ${settings.workDir || 'User Home'}`,
    'You CAN directly access local files (read_file, write_file, list_directory), run PowerShell commands (run_powershell), capture & view the desktop screen (computer_screenshot), list/focus windows (computer_list_windows, computer_focus_window), click/scroll/type on Windows (computer_click, computer_scroll, computer_type), launch apps (computer_open_app), and fetch web pages (web_fetch).',
    'Always use your tools directly instead of saying you cannot access the filesystem, screen, or local apps. Keep answers concise and helpful.',
  ].join('\n');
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
  const attachedImgs = [...pendingImages];
  const attachedFiles = [...pendingFiles];
  if (!content && attachedImgs.length === 0 && attachedFiles.length === 0) return;

  pendingImages = [];
  pendingFiles = [];
  renderAttachmentStrip();

  let session = getActiveSession();
  const titleHint = (content || attachedFiles[0]?.name || attachedImgs[0]?.name || 'New Session').slice(0, 38);
  if (!session) {
    session = createSession(titleHint);
  } else if (session.messages.length === 0) {
    session.title = titleHint;
  }

  const defaultMsg = attachedFiles.length && !attachedImgs.length
    ? 'Please inspect the attached file(s).'
    : 'Please analyze the attached file(s) and image(s).';

  session.messages.push({
    role: 'user',
    content: content || defaultMsg,
    images: attachedImgs.length ? attachedImgs : undefined,
    files: attachedFiles.length ? attachedFiles : undefined,
  });
  const assistantMsg = { role: 'assistant', content: '', toolSteps: [] };
  session.messages.push(assistantMsg);
  saveSessions();
  renderSessions();
  renderMessages();
  updateContextPill();

  const stopBtn = document.getElementById('btn-stop');
  if (stopBtn) stopBtn.hidden = false;
  startLiveBanner(`Calling ${settings.model || 'model'}…`);

  abortController = new AbortController();

  try {
    if (settings.provider === 'preview' || !settings.baseUrl) {
      await streamPreviewResponse(content || '[Image attached]', assistantMsg, abortController.signal);
    } else {
      await runAgentTurn(session, assistantMsg, abortController.signal).catch(async (err) => {
        // Auto-heal FreeLLMAPI if closed or key rotated (preserved from v1.1.1)
        const fixable = err.name === 'TypeError' || /^HTTP 40[13]/.test(err.message);
        if (settings.provider !== 'freellmapi' || !fixable || !window.freellmapi) throw err;
        setLiveBannerLabel('Reconnecting FreeLLMAPI…');
        const r = await window.freellmapi.setup();
        if (!r.ok) throw new Error(r.error);
        Object.assign(settings, { baseUrl: r.baseUrl, apiKey: r.key });
        saveSettings();
        assistantMsg.content = '';
        assistantMsg.toolSteps = [];
        await runAgentTurn(session, assistantMsg, abortController.signal);
      });
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      assistantMsg.content += '\n\n*(Generation stopped)*';
    } else {
      assistantMsg.content = `**Connection Error:** ${err.message}\n\nOpen **API** or **Setup** to check your FreeLLMAPI connection, Base URL, or API key.`;
    }
    renderMessages();
  } finally {
    abortController = null;
    stopLiveBanner();
    if (stopBtn) stopBtn.hidden = true;
    saveSessions();
    updateContextPill();
  }
}

async function streamPreviewResponse(prompt, targetMsg, signal) {
  const reply = [
    `✦ **Hermes Sunset (Preview Mode)**`,
    '',
    `You asked: *"${prompt}"*`,
    '',
    'To unlock **FreeLLMAPI**, **Model Selection**, **Image Vision**, and **Windows Computer Use**, go to the **API** tab (or **Setup → Backend Preset → FreeLLMAPI (Local)**) for one-click setup.',
    '',
    'Once connected, Hermes can see your screen, inspect files, run PowerShell scripts, and switch between all ready models.',
  ].join('\n');

  for (let i = 0; i < reply.length; i += 4) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    targetMsg.content += reply.slice(i, i + 4);
    renderMessages();
    await new Promise((r) => setTimeout(r, 12));
  }
}

async function streamCompletionOnce(apiMessages, tools, onTextDelta, signal) {
  const url = `${settings.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;

  const payload = {
    model: settings.model,
    temperature: Number(settings.temperature) || 0.7,
    stream: true,
    messages: apiMessages,
  };
  if (tools && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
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
    if (msg.content) onTextDelta(msg.content);
    return {
      text: msg.content || '',
      toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  const tcMap = new Map();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const json = JSON.parse(data);
        const choice = json.choices?.[0];
        const delta = choice?.delta;
        if (!delta) continue;

        if (delta.content) {
          fullText += delta.content;
          onTextDelta(delta.content);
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
      } catch {
        // Ignore SSE keepalive chunks
      }
    }
  }

  const toolCalls = Array.from(tcMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v)
    .filter((tc) => tc.function.name);

  return { text: fullText, toolCalls };
}

async function runAgentTurn(session, targetMsg, signal) {
  const apiMessages = [
    { role: 'system', content: buildEffectiveSystemPrompt() },
    ...session.messages.slice(0, -1).map(sessionMessageToAPI),
  ];

  let useTools = Boolean(settings.cuaEnabled && window.hermesTools && cachedToolDefs.length > 0);
  const MAX_STEPS = 12;

  for (let step = 0; step < MAX_STEPS; step++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    setLiveBannerLabel(step === 0 ? `Streaming from ${settings.model}…` : `Reasoning after tool step ${step}…`);

    let turnResult;
    try {
      turnResult = await streamCompletionOnce(
        apiMessages,
        useTools ? cachedToolDefs : null,
        (chunk) => {
          targetMsg.content += chunk;
          renderMessages();
        },
        signal
      );
    } catch (err) {
      // If a provider/model rejects function calling (`tools`), retry gracefully without tools
      if (useTools && (err.status === 400 || err.status === 422) && /tool|function/i.test(err.body || err.message)) {
        useTools = false;
        showToast('This model does not support tool calling — retrying in standard chat mode', 3600);
        turnResult = await streamCompletionOnce(
          apiMessages,
          null,
          (chunk) => {
            targetMsg.content += chunk;
            renderMessages();
          },
          signal
        );
      } else {
        throw err;
      }
    }

    if (!turnResult.toolCalls || turnResult.toolCalls.length === 0) {
      return;
    }

    // Record assistant tool_calls turn in API history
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

      const stepRecord = {
        name,
        args: parsedArgs,
        status: 'running',
        output: '',
        imageDataUrl: '',
      };
      targetMsg.toolSteps.push(stepRecord);
      setLiveBannerLabel(`Executing ${name} (step ${targetMsg.toolSteps.length})…`);
      renderMessages();

      const approved = await requestToolApproval(name, parsedArgs);
      let result;
      if (!approved) {
        result = { ok: false, error: 'User denied tool execution.' };
      } else {
        result = await window.hermesTools.executeTool(name, parsedArgs, settings.workDir);
      }

      stepRecord.status = result?.ok ? 'done' : 'error';

      let toolContentForModel;
      if (name === 'computer_screenshot' && result?.ok && result.dataUrl) {
        stepRecord.imageDataUrl = result.dataUrl;
        stepRecord.output = `Captured ${result.width}x${result.height} screenshot (screen ${result.screenWidth}x${result.screenHeight})`;
        injectedScreenshots.push(result);
        toolContentForModel = JSON.stringify({
          ok: true,
          width: result.width,
          height: result.height,
          screenWidth: result.screenWidth,
          screenHeight: result.screenHeight,
          note: 'The screenshot image is attached in the next user message so you can inspect it visually.',
        });
      } else {
        const pretty = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        stepRecord.output = pretty;
        toolContentForModel = pretty;
      }

      renderMessages();

      apiMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name,
        content: toolContentForModel,
      });
    }

    // Feed captured screenshots via multimodal user message so FreeLLMAPI/Gemini/OpenRouter/OpenAI vision models see them
    if (injectedScreenshots.length > 0) {
      apiMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: 'Here is the desktop screenshot you just captured. Inspect it and continue.' },
          ...injectedScreenshots.map((s) => ({ type: 'image_url', image_url: { url: s.dataUrl } })),
        ],
      });
    }

    if (targetMsg.content && !targetMsg.content.endsWith('\n')) {
      targetMsg.content += '\n\n';
    }
  }
}

async function compactActiveSession() {
  const s = getActiveSession();
  if (!s || s.messages.length < 4) {
    showToast('Not enough messages to compact yet');
    return;
  }
  if (settings.provider === 'preview' || !settings.baseUrl) {
    showToast('Connect a model first to compact context');
    return;
  }
  const btn = document.getElementById('btn-compact');
  if (btn) btn.disabled = true;
  startLiveBanner('Compacting older conversation turns…');

  try {
    const keepTail = s.messages.slice(-2);
    const toSummarize = s.messages.slice(0, -2);
    const transcript = toSummarize
      .map((m) => `${m.role.toUpperCase()}: ${(m.content || '').slice(0, 1500)}`)
      .join('\n\n');

    let summary = '';
    await streamCompletionOnce(
      [
        { role: 'system', content: 'Summarize the following conversation concisely, preserving key facts, file paths, decisions, and code context.' },
        { role: 'user', content: transcript },
      ],
      null,
      (chunk) => { summary += chunk; },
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
    stopLiveBanner();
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
    if (!r.ok) {
      showToast(`Capture failed: ${r.error}`);
      return;
    }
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
      showToast(r.error || 'Window listing failed');
      return;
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
    if (v) {
      navigator.clipboard.writeText(v);
      showToast('Base URL copied');
    }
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
   SKILLS & SETTINGS UI
   ========================================================================== */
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
}

function initSettingsEvents() {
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
    if (!base) {
      showToast('Preview Mode active — no server required');
      return;
    }
    try {
      const headers = {};
      const key = document.getElementById('set-apikey').value.trim();
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await fetch(`${base.replace(/\/$/, '')}/models`, { headers, signal: AbortSignal.timeout(5000) });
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
  ]);
  if (notify) showToast('Refreshed FreeLLMAPI, models & Windows CUA');
}

/* ==========================================================================
   BOOT
   ========================================================================== */
async function boot() {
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
  applyAtmosphere();
  renderSkills();
  renderSessions();
  renderMessages();
  renderModelSelectors();
  updateContextPill();

  // Chat Toolbar events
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

  // Composer image attach & screenshot capture
  document.getElementById('btn-snap-screen')?.addEventListener('click', async () => {
    if (!window.hermesTools?.captureScreen) {
      showToast('Screenshot capture requires the Windows desktop app');
      return;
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
        if (item.kind === 'image') {
          await addAttachmentImage(item.name, item.dataUrl, item.path);
        } else {
          addAttachmentFile(item);
        }
      }
      return;
    }
    hiddenFileInput?.click();
  });

  hiddenFileInput?.addEventListener('change', async (e) => {
    await handleFileList(e.target.files);
    e.target.value = '';
  });

  // Paste images directly into composer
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

  // Drag-and-drop any files or images onto composer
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

  // Send / Stop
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
  stopBtn?.addEventListener('click', () => abortController?.abort());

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
    if (!s || s.messages.length === 0) {
      showToast('No messages to export yet');
      return;
    }
    const md = `# ${s.title}\n\n` + s.messages.map((m) => `### ${m.role === 'user' ? 'You' : 'Hermes'}\n${m.content}`).join('\n\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${s.title.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('Exported chat to Markdown');
  });

  // Initial background status & models sync
  refreshAllStatus(false);
}

boot();
