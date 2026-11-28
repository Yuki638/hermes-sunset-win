/* ==========================================================================
   HERMES SUNSET — WINDOWS EDITION (renderer/app.js)
   Multi-backend streaming chat, skills, twilight atmosphere & fireflies
   ========================================================================== */

const STORAGE_SESSIONS = 'hermes_sunset_sessions_v1';
const STORAGE_SETTINGS = 'hermes_sunset_settings_v1';

const PROVIDER_PRESETS = {
  preview: {
    label: 'Preview Mode',
    baseUrl: '',
    model: 'hermes · twilight-preview',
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
  freellmapi: {
    label: 'FreeLLMAPI',
    baseUrl: 'http://127.0.0.1:31415/v1',
    model: 'auto',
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
    desc: 'Balanced, thoughtful assistant for everyday coding, writing, and research.',
    prompt: 'You are Hermes, a concise, helpful, and creative AI assistant.',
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
    prompt: 'You are Hermes in Windows Power User mode. Favor safe, idiomatic PowerShell 7 / Windows 11 solutions with clear steps.',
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
};

let settings = loadJSON(STORAGE_SETTINGS, DEFAULT_SETTINGS);
let sessions = loadJSON(STORAGE_SESSIONS, []);
let activeSessionId = sessions[0]?.id || null;
let abortController = null;

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function loadSessions() {
  try {
    const raw = localStorage.getItem(STORAGE_SESSIONS);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
sessions = loadSessions();
activeSessionId = sessions[0]?.id || null;

function saveSessions() {
  localStorage.setItem(STORAGE_SESSIONS, JSON.stringify(sessions));
}

function saveSettings() {
  localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 2400);
}

/* ==========================================================================
   WINDOW CONTROLS & INIT
   ========================================================================== */
function initWindowControls() {
  const api = window.hermesWindow;
  document.getElementById('btn-min')?.addEventListener('click', () => api?.minimize());
  document.getElementById('btn-max')?.addEventListener('click', () => api?.toggleMaximize());
  document.getElementById('btn-close')?.addEventListener('click', () => api?.close());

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
  const titleModel = document.getElementById('titlebar-model');
  if (statusText) statusText.textContent = preset.label;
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
}

/* ==========================================================================
   DRIFTING TWILIGHT FIREFLIES CANVAS
   ========================================================================== */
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

  const count = 34;
  const flies = Array.from({ length: count }, () => ({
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
   NAVIGATION & VIEWS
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
}

function initNavigation() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
}

/* ==========================================================================
   SESSIONS & MARKDOWN RENDERING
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
  switchView('chat');
  return s;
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
      switchView('chat');
    });
    item.querySelector('.session-del').addEventListener('click', (e) => {
      e.stopPropagation();
      sessions = sessions.filter((x) => x.id !== s.id);
      if (activeSessionId === s.id) activeSessionId = sessions[0]?.id || null;
      saveSessions();
      renderSessions(filter);
      renderMessages();
    });
    list.appendChild(item);
  }
}

function escapeHTML(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderMarkdown(text) {
  const codeBlocks = [];
  let safe = escapeHTML(text).replace(/```([\w-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.trimEnd() });
    return `@@CODEBLOCK_${idx}@@`;
  });

  safe = safe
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
    row.innerHTML = `
      <div class="msg-avatar">${m.role === 'user' ? 'YU' : '✦'}</div>
      <div class="msg-bubble">${renderMarkdown(m.content || '...')}</div>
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

  if (scroll) scroll.scrollTop = scroll.scrollHeight;
}

/* ==========================================================================
   CHAT SEND & STREAMING ENGINE
   ========================================================================== */
async function sendMessage(rawText) {
  const content = rawText.trim();
  if (!content) return;

  let session = getActiveSession();
  if (!session) {
    session = createSession(content.slice(0, 36));
  } else if (session.messages.length === 0) {
    session.title = content.slice(0, 36);
  }

  session.messages.push({ role: 'user', content });
  const assistantMsg = { role: 'assistant', content: '' };
  session.messages.push(assistantMsg);
  saveSessions();
  renderSessions();
  renderMessages();

  const stopBtn = document.getElementById('btn-stop');
  if (stopBtn) stopBtn.hidden = false;

  abortController = new AbortController();

  try {
    if (settings.provider === 'preview' || !settings.baseUrl) {
      await streamPreviewResponse(content, assistantMsg, abortController.signal);
    } else {
      await streamOpenAICompatible(session, assistantMsg, abortController.signal).catch(async (err) => {
        // FreeLLMAPI closed, or its key changed: start it / fetch the new key quietly, then retry once
        const fixable = err.name === 'TypeError' || /^HTTP 40[13]/.test(err.message);
        if (settings.provider !== 'freellmapi' || !fixable || !window.freellmapi) throw err;
        const r = await window.freellmapi.setup();
        if (!r.ok) throw new Error(r.error);
        Object.assign(settings, { baseUrl: r.baseUrl, apiKey: r.key });
        saveSettings();
        assistantMsg.content = '';
        await streamOpenAICompatible(session, assistantMsg, abortController.signal);
      });
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      assistantMsg.content += '\n\n*(Generation stopped)*';
    } else {
      assistantMsg.content = `**Connection Error:** ${err.message}\n\nOpen **Settings** to check your Base URL, API key, or switch to **Ollama** / **Preview Mode**.`;
    }
    renderMessages();
  } finally {
    abortController = null;
    if (stopBtn) stopBtn.hidden = true;
    saveSessions();
  }
}

async function streamPreviewResponse(prompt, targetMsg, signal) {
  const reply = [
    `✦ **Hermes Sunset (Preview Mode)**`,
    '',
    `You asked: *"${prompt}"*`,
    '',
    'This Windows app is ready to connect to **Hermes Agent**, **Ollama (local)**, **OpenRouter**, or **OpenAI**. Head to the **Settings** tab on the left to plug in your local URL or API key.',
    '',
    '```powershell',
    '# Example: run a local model with Ollama on Windows',
    'ollama run llama3.2',
    '```',
    '',
    'Once connected, responses stream live in real time right here in the twilight meadow.',
  ].join('\n');

  for (let i = 0; i < reply.length; i += 4) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    targetMsg.content += reply.slice(i, i + 4);
    renderMessages();
    await new Promise((r) => setTimeout(r, 14));
  }
}

async function streamOpenAICompatible(session, targetMsg, signal) {
  const url = `${settings.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;

  const payload = {
    model: settings.model,
    temperature: Number(settings.temperature) || 0.7,
    stream: true,
    messages: [
      { role: 'system', content: settings.systemPrompt || SKILLS[0].prompt },
      ...session.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
    ],
  };

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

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
      if (data === '[DONE]') return;
      try {
        const json = JSON.parse(data);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) {
          targetMsg.content += delta;
          renderMessages();
        }
      } catch {
        // Ignore partial keepalive chunks
      }
    }
  }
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

// FreeLLMAPI preset: installs/starts FreeLLMAPI if needed and fills in its key, then saves (electron/freellmapi.cjs)
async function connectFreeLLMAPI() {
  if (!window.freellmapi) return showToast('Paste your freellmapi- key from the FreeLLMAPI tray icon');
  const off = window.freellmapi.onStatus(showToast);
  showToast('Connecting to FreeLLMAPI…');
  const r = await window.freellmapi.setup().catch((e) => ({ ok: false, error: String(e) }));
  off();
  if (!r.ok) return showToast(r.error);
  document.getElementById('set-baseurl').value = r.baseUrl;
  document.getElementById('set-apikey').value = r.key;
  document.getElementById('btn-save-settings')?.click();
  showToast('FreeLLMAPI connected. Add a free provider key in its dashboard if you have none yet.');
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

  document.getElementById('btn-save-settings')?.addEventListener('click', () => {
    settings.provider = document.getElementById('set-provider').value;
    settings.baseUrl = document.getElementById('set-baseurl').value.trim();
    settings.apiKey = document.getElementById('set-apikey').value.trim();
    settings.model = document.getElementById('set-model').value.trim();
    settings.temperature = Number(document.getElementById('set-temp').value);
    settings.systemPrompt = document.getElementById('set-system').value.trim();
    saveSettings();
    applyAtmosphere();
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
      const res = await fetch(`${base.replace(/\/$/, '')}/models`, { headers });
      showToast(res.ok ? 'Connection successful!' : `Server replied HTTP ${res.status}`);
    } catch {
      showToast('Could not reach endpoint — check URL or local server');
    }
  });
}

/* ==========================================================================
   BOOT
   ========================================================================== */
function boot() {
  initWindowControls();
  initNavigation();
  initFireflies();
  syncSettingsForm();
  initSettingsEvents();
  applyAtmosphere();
  renderSkills();
  renderSessions();
  renderMessages();

  const input = document.getElementById('chat-input');
  const sendBtn = document.getElementById('btn-send');
  const stopBtn = document.getElementById('btn-stop');

  const triggerSend = () => {
    if (!input) return;
    const text = input.value;
    if (!text.trim()) return;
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
}

boot();
