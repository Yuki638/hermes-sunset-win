/* ==========================================================================
   HERMES SUNSET — TAURI v2 RUST BRIDGE (frontend/tauri-bridge.js)
   Exposes the exact Electron preload surface + native Rust reqwest streaming.
   ========================================================================== */
(() => {
  const tauri = window.__TAURI__;
  if (!tauri || !tauri.core) return;

  const { invoke, Channel } = tauri.core;
  const { listen } = tauri.event;
  const getCurrentWin = () => tauri.window?.getCurrentWindow?.();

  window.hermesWindow = {
    minimize: () => invoke('window_minimize'),
    toggleMaximize: () => invoke('window_maximize_toggle'),
    close: () => invoke('window_close'),
    isMaximized: () => invoke('window_is_maximized'),
    getVersion: () => invoke('app_version'),
    onMaximizedChange: (cb) => {
      let unlisten = null;
      listen('window:maximized', (ev) => cb(Boolean(ev.payload))).then((fn) => {
        unlisten = fn;
      });
      return () => { if (unlisten) unlisten(); };
    },
  };

  window.freellmapi = {
    setup: () => invoke('freellmapi_setup'),
    status: () => invoke('freellmapi_status'),
    openDashboard: () => invoke('freellmapi_dashboard'),
    onStatus: (cb) => {
      let unlisten = null;
      listen('freellmapi:status', (ev) => cb(String(ev.payload || ''))).then((fn) => {
        unlisten = fn;
      });
      return () => { if (unlisten) unlisten(); };
    },
  };

  window.hermesTools = {
    listTools: () => invoke('tools_list'),
    executeTool: (name, args, workDir) =>
      invoke('tools_execute', { name, args: args || {}, workDir: workDir || null }),
    doctor: (workDir) => invoke('cua_doctor', { workDir: workDir || null }),
    captureScreen: (opts) =>
      invoke('cua_capture', { hideApp: opts?.hideApp !== false }),
    listWindows: () => invoke('cua_windows'),
    openTerminal: (workDir) => invoke('cua_open_terminal', { workDir: workDir || null }),
    defaultWorkDir: () => invoke('fs_default_workdir'),
    pickFolder: (currentPath) => invoke('fs_pick_folder', { currentPath: currentPath || null }),
    pickAttachments: () => invoke('fs_pick_attachments'),
    pickImages: () => invoke('fs_pick_images'),
    openPath: (targetPath) => invoke('fs_open_path', { targetPath: String(targetPath || '') }),
    openExternal: (url) => invoke('fs_open_external', { url: String(url || '') }),
  };

  window.hermesStore = {
    loadSessions: () => invoke('store_load_sessions'),
    saveSessions: (sessions) => invoke('store_save_sessions', { sessions }),
    importLegacySettings: () => invoke('store_import_legacy_settings'),
  };

  window.hermesMemory = {
    list: () => invoke('memory_list'),
    save: (key, value) => invoke('memory_save', { key, value }),
    delete: (key) => invoke('memory_delete', { key }),
  };

  window.hermesSkills = {
    list: () => invoke('skills_list'),
    install: (source, workDir) => invoke('skills_install', { source, workDir: workDir || null }),
    pickAndInstall: (workDir) => invoke('skills_pick_install', { workDir: workDir || null }),
    toggle: (id, enabled) => invoke('skills_toggle', { id, enabled }),
    delete: (id) => invoke('skills_delete', { id }),
  };

  // Native Rust reqwest HTTP & zero-CORS async SSE streaming bridge
  window.hermesNet = {
    async fetch(url, opts = {}) {
      const res = await invoke('net_fetch', {
        url,
        method: opts.method || 'GET',
        headers: opts.headers || {},
        body: opts.body || null,
        timeoutMs: opts.timeoutMs || 10000,
      });
      return {
        ok: Boolean(res?.ok),
        status: Number(res?.status || 0),
        body: res?.body || '',
        error: res?.error || '',
        json: async () => JSON.parse(res?.body || '{}'),
        text: async () => res?.body || '',
      };
    },

    async streamChat({ url, headers, body, onText, onReasoning, signal }) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const streamId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const channel = new Channel();
      channel.onmessage = (ev) => {
        if (!ev) return;
        if (ev.type === 'text' && ev.text && onText) onText(ev.text);
        else if (ev.type === 'reasoning' && ev.text && onReasoning) onReasoning(ev.text);
      };

      const onAbort = () => {
        invoke('net_stream_abort', { streamId }).catch(() => {});
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      try {
        const res = await invoke('net_stream_chat', {
          streamId,
          url,
          headers: headers || {},
          body,
          onEvent: channel,
        });

        if (res?.aborted || signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (!res?.ok) {
          const status = Number(res?.status || 0);
          const errBody = String(res?.body || res?.error || 'Network error');
          const err = new Error(status ? `HTTP ${status}: ${errBody.slice(0, 220)}` : errBody);
          err.status = status;
          err.body = errBody;
          throw err;
        }

        return {
          text: res.text || '',
          reasoning: res.reasoning || '',
          toolCalls: Array.isArray(res.toolCalls) ? res.toolCalls : [],
          tokens: Number(res.tokens || 0),
          finishReason: res.finishReason || null,
          truncated: Boolean(res.truncated),
        };
      } finally {
        if (signal) signal.removeEventListener('abort', onAbort);
      }
    },
  };

  // Native frameless titlebar drag & double-click maximize
  window.addEventListener('DOMContentLoaded', () => {
    const titlebar = document.querySelector('.titlebar');
    if (!titlebar) return;
    titlebar.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, select, a, .status-pill')) return;
      if (e.detail === 2) {
        invoke('window_maximize_toggle').catch(() => {});
      } else {
        getCurrentWin()?.startDragging?.().catch(() => {});
      }
    });
  });
})();
