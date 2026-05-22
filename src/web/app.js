// ccsw web UI — single page, vanilla JS.
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const root = $('#root');
  const toastEl = $('#toast');

  let state = { projects: [], config: { setupDone: false, enabledProjects: [], lastActiveSessionId: null }, ccTerminals: [] };
  let toastTimer = null;
  const openProjects = new Set(); // dirNames

  async function api(path, opts = {}) {
    const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
    return r.json();
  }

  function toast(msg, kind = 'ok', ms = 3500) {
    toastEl.textContent = msg;
    toastEl.className = 'toast' + (kind === 'warn' ? ' warn' : kind === 'error' ? ' error' : '');
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms);
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function renderEmpty() {
    root.innerHTML = `
      <div class="empty">
        <h3>No projects picked yet</h3>
        <p>Click <strong>⚙ projects</strong> in the top right to choose which projects to track.</p>
      </div>
    `;
  }

  function activeCcForProject(cwd) {
    if (!cwd) return null;
    const norm = cwd.toLowerCase();
    return state.ccTerminals.find((t) => t.projectCwd && t.projectCwd.toLowerCase() === norm) || null;
  }

  function render() {
    const { projects, config, ccTerminals } = state;
    const enabled = (config.enabledProjects || []).map((s) => s.toLowerCase());
    const visible = enabled.length
      ? projects.filter((p) => enabled.includes(p.cwd.toLowerCase()))
      : (config.setupDone ? [] : projects);

    if (!config.setupDone) {
      renderEmpty();
      return;
    }
    if (visible.length === 0) {
      root.innerHTML = `
        <div class="empty">
          <h3>No projects enabled</h3>
          <p>Click <strong>⚙ projects</strong> to pick some.</p>
        </div>
      `;
      return;
    }

    const html = visible.map((p) => {
      const isOpen = openProjects.has(p.dirName);
      const active = activeCcForProject(p.cwd);
      const lastSid = config.lastActiveSessionId;
      const sessionsHtml = p.sessions.map((s) => {
        const isActive = active && active.currentSessionId === s.sessionId;
        const isLast = !isActive && lastSid === s.sessionId;
        const cls = ['session'];
        if (isActive) cls.push('active');
        else if (isLast) cls.push('last');
        return `
          <div class="${cls.join(' ')}" data-sid="${escapeHtml(s.sessionId)}" data-cwd="${escapeHtml(p.cwd)}">
            <span class="dot"></span>
            <span class="title">${escapeHtml(s.title)}</span>
            <span class="meta">${escapeHtml(s.relTime)} · ${escapeHtml(s.sessionId.slice(0, 8))}</span>
          </div>
        `;
      }).join('');
      return `
        <div class="project ${isOpen ? 'open' : ''} ${active ? 'active' : ''}" data-dir="${escapeHtml(p.dirName)}">
          <div class="project-head">
            <span class="caret">▶</span>
            <span class="label">${escapeHtml(p.label)}</span>
            <span class="cwd">${escapeHtml(p.cwd)}</span>
            ${active ? `<span class="active-pill" title="cc terminal is currently running in this project">● active cc</span>` : ''}
            <span class="count">${p.sessions.length}</span>
          </div>
          <div class="sessions">${sessionsHtml}</div>
        </div>
      `;
    }).join('');

    root.innerHTML = html;

    // Wire up clicks
    $$('.project-head').forEach((el) => {
      el.addEventListener('click', () => {
        const dir = el.parentElement.dataset.dir;
        if (openProjects.has(dir)) openProjects.delete(dir); else openProjects.add(dir);
        render();
      });
    });
    $$('.session').forEach((el) => {
      el.addEventListener('click', () => {
        const sid = el.dataset.sid;
        const cwd = el.dataset.cwd;
        doResume(sid, cwd);
      });
    });
  }

  async function loadState() {
    try {
      state = await api('/api/state');
      // Auto-expand projects that have an active cc terminal, on first load.
      if (openProjects.size === 0) {
        for (const t of state.ccTerminals) {
          if (!t.projectCwd) continue;
          const p = state.projects.find((x) => x.cwd.toLowerCase() === t.projectCwd.toLowerCase());
          if (p) openProjects.add(p.dirName);
        }
      }
      render();
    } catch (e) {
      root.innerHTML = `<div class="empty"><h3>Failed to load</h3><p>${escapeHtml(e.message)}</p></div>`;
    }
  }

  async function doResume(sessionId, projectCwd) {
    toast(`switching session…`, 'ok', 8000);
    try {
      const r = await api('/api/resume', { method: 'POST', body: JSON.stringify({ sessionId, projectCwd }) });
      if (r.mode === 'inject') {
        toast(`✓ switched in place (killed cc pid ${r.terminal.ccPid}, pasted new resume)`, 'ok', 5000);
      } else if (r.mode === 'spawn') {
        const why = r.reason === 'multi-cc-share-window-cannot-pick-tab'
          ? 'multiple cc tabs in one WT — opened separate window for safety'
          : r.reason === 'foreground-was-not-cc'
          ? 'your last focus was not the cc terminal — opened new instead'
          : r.reason === 'no-active-cc'
          ? 'no running cc for this project — opened new'
          : 'opened new terminal';
        toast(`✓ ${why}`, 'ok', 5000);
      } else {
        toast(`unknown mode: ${JSON.stringify(r)}`, 'warn', 5000);
      }
      // Refresh state after the action settles
      setTimeout(() => loadState(), 2500);
    } catch (e) {
      toast(`error: ${e.message}`, 'error', 6000);
    }
  }

  // ── Setup modal ───────────────────────────────────────────────────────────
  const modal = $('#setup-modal');
  const setupList = $('#setup-list');

  function openSetup() {
    setupList.innerHTML = '';
    const enabled = new Set((state.config.enabledProjects || []).map((s) => s.toLowerCase()));
    state.projects.forEach((p) => {
      const checked = enabled.has(p.cwd.toLowerCase());
      const div = document.createElement('label');
      div.className = 'setup-item';
      div.innerHTML = `
        <input type="checkbox" ${checked ? 'checked' : ''} data-cwd="${escapeHtml(p.cwd)}" />
        <span class="label">${escapeHtml(p.label)}</span>
        <span class="count">${p.sessions.length} sessions</span>
        <span class="cwd">${escapeHtml(p.cwd)}</span>
      `;
      setupList.appendChild(div);
    });
    modal.showModal();
  }

  $('#btn-setup').addEventListener('click', openSetup);
  $('#btn-refresh').addEventListener('click', () => { loadState(); toast('refreshed'); });

  // ── daemon toggle ────────────────────────────────────────────────────────
  const btnDaemon = $('#btn-daemon');
  async function refreshDaemon() {
    try {
      const r = await fetch('/api/daemon/status').then((x) => x.json());
      if (r.running) {
        btnDaemon.textContent = `🟢 daemon: on (pid ${r.pid})`;
        btnDaemon.dataset.state = 'on';
      } else {
        btnDaemon.textContent = '⚪ daemon: off';
        btnDaemon.dataset.state = 'off';
      }
    } catch {}
  }
  btnDaemon.addEventListener('click', async () => {
    const state = btnDaemon.dataset.state;
    btnDaemon.disabled = true;
    try {
      if (state === 'on') {
        const r = await fetch('/api/daemon/stop', { method: 'POST' }).then((x) => x.json());
        toast(r.ok ? 'daemon stopped' : `stop failed: ${r.reason || ''}`, r.ok ? 'ok' : 'error');
      } else {
        const r = await fetch('/api/daemon/start', { method: 'POST' }).then((x) => x.json());
        toast(r.ok ? `daemon started — Ctrl+Shift+V works anywhere now` : `start failed: ${r.reason || ''}`, r.ok ? 'ok' : 'error', 6000);
      }
    } catch (e) {
      toast(`error: ${e.message}`, 'error');
    }
    btnDaemon.disabled = false;
    refreshDaemon();
  });
  refreshDaemon();
  setInterval(refreshDaemon, 5000);

  $('#setup-all').addEventListener('click', () => {
    $$('#setup-list input[type=checkbox]').forEach((el) => { el.checked = true; });
  });
  $('#setup-none').addEventListener('click', () => {
    $$('#setup-list input[type=checkbox]').forEach((el) => { el.checked = false; });
  });
  $('#setup-cancel').addEventListener('click', () => modal.close());

  $('#setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cwds = $$('#setup-list input[type=checkbox]:checked').map((el) => el.dataset.cwd);
    try {
      await api('/api/setup', { method: 'POST', body: JSON.stringify({ enabledProjects: cwds }) });
      modal.close();
      await loadState();
      toast(`saved — ${cwds.length} projects`);
    } catch (err) {
      toast(`save failed: ${err.message}`, 'error');
    }
  });

  // ── Heartbeat to server (so it can self-exit if UI tab is closed) ────────
  setInterval(() => {
    fetch('/api/heartbeat', { method: 'POST' }).catch(() => {});
  }, 10000);
  window.addEventListener('beforeunload', () => {
    navigator.sendBeacon('/api/shutdown');
  });

  // ── Paste image anywhere in the page → save + path → clipboard ──────────
  window.addEventListener('paste', async (e) => {
    const items = e.clipboardData?.items || [];
    let file = null;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        file = item.getAsFile();
        break;
      }
    }
    if (!file) return; // not an image paste — ignore
    e.preventDefault();
    toast('saving image…', 'ok', 60000);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const r = await api('/api/paste-image', { method: 'POST', body: JSON.stringify({ dataUrl }) });
      const note = r.clipboardWritten ? '· path copied to clipboard' : '· (clipboard write failed — copy path manually)';
      toast(`✓ saved (${(r.bytes / 1024).toFixed(0)} KB) ${note}\n${r.path}`, 'ok', 8000);
    } catch (err) {
      toast(`paste failed: ${err.message}`, 'error', 6000);
    }
  });

  // ── First load + auto-open setup if not done ─────────────────────────────
  loadState().then(() => {
    if (!state.config.setupDone) openSetup();
  });
})();
