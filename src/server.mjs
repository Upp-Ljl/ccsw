import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProjects } from './sessions.mjs';
import { loadConfig, setEnabledProjects, setLastActive } from './config.mjs';
import { resolveCcTerminals, findTerminalForProject } from './cc-resolve.mjs';
import { injectResume, spawnNewTerminal, checkWindow, getForegroundWindow } from './win.mjs';
import { start as daemonStart, stop as daemonStop, status as daemonStatus } from './daemon-control.mjs';
import { PKG_ROOT, CCSW_DIR, CACHE_DIR } from './paths.mjs';
import clipboard from 'clipboardy';

const SERVER_LOG = path.join(CCSW_DIR, 'server.log');
function log(...parts) {
  try {
    fs.mkdirSync(CCSW_DIR, { recursive: true });
    const line = `${new Date().toISOString()} ${parts.map((p) => typeof p === 'string' ? p : JSON.stringify(p)).join(' ')}\n`;
    fs.appendFileSync(SERVER_LOG, line);
    process.stdout.write(line);
  } catch {}
}

const WEB_DIR = path.join(PKG_ROOT, 'src', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.json': 'application/json',
};

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendJson(res, code, obj) {
  send(res, code, 'application/json; charset=utf-8', JSON.stringify(obj));
}

async function readBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { data += c; if (data.length > maxBytes) { req.destroy(); reject(new Error('body too big')); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

let lastHeartbeat = Date.now();
// Tracks the most recent non-ccsw foreground window. Used to decide whether
// the user was "just looking at a cc tab" — if so, we can inject (kill+paste)
// reliably in that WT window's currently-active tab.
let lastNonCcswForeground = null;
let foregroundWatcher = null;

function isCcswWindow(fg) {
  if (!fg || !fg.title) return false;
  const t = fg.title.toLowerCase();
  return t.includes('ccsw') || t.includes('claude code session switcher');
}

function startForegroundWatcher() {
  if (foregroundWatcher) return;
  foregroundWatcher = setInterval(() => {
    try {
      const fg = getForegroundWindow();
      if (fg && fg.alive && !isCcswWindow(fg)) lastNonCcswForeground = fg;
    } catch {}
  }, 1000);
}

async function getState() {
  const projects = await scanProjects();
  const config = loadConfig();
  const ccTerminals = resolveCcTerminals(projects);
  return { projects, config, ccTerminals, lastForeground: lastNonCcswForeground, ts: Date.now() };
}

function handleStatic(req, res) {
  let p = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  // strip leading slash, normalize
  p = p.replace(/^\/+/, '');
  const full = path.join(WEB_DIR, p);
  if (!full.startsWith(WEB_DIR)) { send(res, 403, 'text/plain', 'forbidden'); return; }
  fs.readFile(full, (err, buf) => {
    if (err) { send(res, 404, 'text/plain', 'not found'); return; }
    const ext = path.extname(full).toLowerCase();
    send(res, 200, MIME[ext] || 'application/octet-stream', buf);
  });
}

export function startServer({ port = 0, onClose } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      lastHeartbeat = Date.now();
      const url = req.url || '/';

      if (req.method === 'GET' && url === '/api/state') {
        const s = await getState();
        sendJson(res, 200, s);
        return;
      }

      if (req.method === 'POST' && url === '/api/setup') {
        const body = await readBody(req);
        const cwds = Array.isArray(body.enabledProjects) ? body.enabledProjects : [];
        const cfg = setEnabledProjects(cwds);
        sendJson(res, 200, { ok: true, config: cfg });
        return;
      }

      if (req.method === 'POST' && url === '/api/resume') {
        const body = await readBody(req);
        const sessionId = String(body.sessionId || '');
        const projectCwd = String(body.projectCwd || '');
        log('RESUME request', { sessionId, projectCwd });
        if (!sessionId || !projectCwd) { sendJson(res, 400, { ok: false, error: 'sessionId+projectCwd required' }); return; }

        const projects = await scanProjects();
        const ccTerminals = resolveCcTerminals(projects);
        setLastActive(sessionId);
        log('detected ccTerminals:', ccTerminals.map((t) => ({ ccPid: t.ccPid, sid: t.currentSessionId, project: t.projectCwd })));

        const forceMode = String(body.mode || '').toLowerCase(); // optional: 'inject' | 'spawn'
        const active = findTerminalForProject(ccTerminals, projectCwd);
        const lastFg = lastNonCcswForeground;
        const userWasOnThisCc = !!(active && lastFg && lastFg.hwnd && lastFg.hwnd.toLowerCase() === String(active.hwnd).toLowerCase());

        // Safety: if multiple cc terminals share the SAME hwnd as target
        // (Windows Terminal multi-tab), we can't tell which tab is active —
        // refuse to inject unless user explicitly forces it.
        const sharedHwnd = active
          ? ccTerminals.filter((t) => String(t.hwnd).toLowerCase() === String(active.hwnd).toLowerCase()).length
          : 0;
        const ambiguousTab = sharedHwnd > 1;

        log('decision context:', { lastForeground: lastFg, projectActiveCc: active ? { hwnd: active.hwnd, ccPid: active.ccPid } : null, userWasOnThisCc, sharedHwnd, ambiguousTab, forceMode });

        const shouldInject = forceMode === 'inject'
          || (forceMode !== 'spawn' && active && userWasOnThisCc && !ambiguousTab);

        if (shouldInject && active && active.hwnd) {
          const chk = checkWindow(active.hwnd);
          if (chk && chk.alive) {
            const result = await new Promise((resolve) => {
              injectResume(active.hwnd, sessionId, active.ccPid, (r) => resolve(r));
            });
            log('INJECT result:', result);
            sendJson(res, 200, {
              ok: result.code === 0,
              mode: 'inject',
              terminal: { hwnd: active.hwnd, title: active.title, ccPid: active.ccPid },
              detail: result.out,
            });
            return;
          }
        }

        // SPAWN path: either no active cc, or user wasn't looking at it,
        // or multiple cc share the same WT window (can't pick right tab).
        const reason = !active
          ? 'no-active-cc'
          : ambiguousTab
          ? 'multi-cc-share-window-cannot-pick-tab'
          : !userWasOnThisCc
          ? 'foreground-was-not-cc'
          : 'forced';
        log('SPAWN reason=' + reason);
        const result = await new Promise((resolve) => {
          spawnNewTerminal(projectCwd, sessionId, (r) => resolve(r));
        });
        log('SPAWN result:', result);
        sendJson(res, 200, {
          ok: result.code === 0,
          mode: 'spawn',
          cwd: projectCwd,
          detail: result.out,
          reason,
          existingCcPid: active ? active.ccPid : null,
        });
        return;
      }

      if (req.method === 'GET' && url === '/api/daemon/status') {
        sendJson(res, 200, daemonStatus());
        return;
      }
      if (req.method === 'POST' && url === '/api/daemon/start') {
        const r = await daemonStart();
        log('daemon start:', r);
        sendJson(res, r.ok ? 200 : 400, r);
        return;
      }
      if (req.method === 'POST' && url === '/api/daemon/stop') {
        const r = daemonStop();
        log('daemon stop:', r);
        sendJson(res, r.ok ? 200 : 400, r);
        return;
      }

      if (req.method === 'POST' && url === '/api/paste-image') {
        const body = await readBody(req);
        const dataUrl = String(body.dataUrl || '');
        const m = dataUrl.match(/^data:image\/(png|jpe?g|gif|webp|bmp);base64,(.+)$/);
        if (!m) { sendJson(res, 400, { error: 'invalid dataUrl' }); return; }
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length === 0) { sendJson(res, 400, { error: 'empty image' }); return; }
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        // Sweep old clips before writing: keep only the latest.
        try {
          for (const f of fs.readdirSync(CACHE_DIR)) {
            if (/^clip-.*\.(png|jpe?g|gif|webp|bmp)$/i.test(f)) {
              try { fs.unlinkSync(path.join(CACHE_DIR, f)); } catch {}
            }
          }
        } catch {}
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const fname = `clip-${stamp}.${ext}`;
        const fpath = path.join(CACHE_DIR, fname);
        fs.writeFileSync(fpath, buf);
        let clipOk = true;
        try { clipboard.writeSync(fpath); } catch (e) { clipOk = false; log('clipboard write failed:', e.message); }
        log('paste-image saved:', { path: fpath, bytes: buf.length, clipOk });
        sendJson(res, 200, { ok: true, path: fpath, bytes: buf.length, clipboardWritten: clipOk });
        return;
      }

      if (req.method === 'POST' && url === '/api/heartbeat') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && url === '/api/shutdown') {
        sendJson(res, 200, { ok: true });
        setTimeout(() => { server.close(); onClose && onClose(); }, 50);
        return;
      }

      if (req.method === 'GET') {
        handleStatic(req, res);
        return;
      }

      sendJson(res, 405, { error: 'method not allowed' });
    } catch (e) {
      sendJson(res, 500, { error: String(e?.message || e) });
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      startForegroundWatcher();
      // Idle-shutdown watchdog: if no heartbeat from UI for 5 min, exit.
      const watchdog = setInterval(() => {
        if (Date.now() - lastHeartbeat > 5 * 60 * 1000) {
          clearInterval(watchdog);
          if (foregroundWatcher) clearInterval(foregroundWatcher);
          server.close();
          onClose && onClose();
        }
      }, 10000);
      resolve({ server, port: actualPort, watchdog });
    });
  });
}
