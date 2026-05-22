import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { CC_PROJECTS_DIR } from './paths.mjs';

const FIRST_USER_SCAN_LINES = 80; // how far to scan for first user message + cwd
const TITLE_MAX = 50;

const META_PREFIXES = [
  '<local-command-caveat>',
  '<local-command-stdout>',
  '<local-command-stderr>',
  '<command-name>',
  '<command-message>',
  '<command-args>',
  '<command-output>',
  '<system-reminder>',
  '<bash-stdout>',
  '<bash-stderr>',
  '<bash-input>',
  '<user-prompt-submit-hook>',
  '<stdin>',
  'Caveat:',
];

function isMetaContent(s) {
  if (typeof s !== 'string') return true;
  const t = s.trim();
  if (!t) return true;
  for (const p of META_PREFIXES) if (t.startsWith(p)) return true;
  return false;
}

function stripMetaBlocks(s) {
  // Some user messages prepend a <command-name> or <system-reminder> block then
  // the real question. Strip leading tag blocks and return the remainder.
  let cur = s;
  let changed = true;
  while (changed) {
    changed = false;
    cur = cur.trimStart();
    for (const p of META_PREFIXES) {
      if (!cur.startsWith(p)) continue;
      if (p.startsWith('<')) {
        const tag = p.slice(1, -1);
        const close = `</${tag}>`;
        const idx = cur.indexOf(close);
        if (idx !== -1) {
          cur = cur.slice(idx + close.length);
          changed = true;
          break;
        }
      }
    }
  }
  return cur.trim();
}

function extractContent(message) {
  if (!message) return '';
  const c = message.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    for (const part of c) {
      if (part?.type === 'text' && typeof part.text === 'string') return part.text;
    }
  }
  return '';
}

function clip(s, n) {
  const cleaned = s.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= n) return cleaned;
  return cleaned.slice(0, n - 1) + '…';
}

async function extractMeta(jsonlPath) {
  let firstUserTitle = null;
  let cwd = null;
  let summary = null;
  let customTitle = null;       // /rename overwrites this; last one wins
  let lines = 0;
  const stream = fs.createReadStream(jsonlPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    lines++;
    if (!line.trim()) continue;

    // Fast pre-filter for late-file lines: only fully parse if line is
    // potentially a rename/summary marker. (Big jsonls can be MBs.)
    const earlyWindow = lines <= FIRST_USER_SCAN_LINES;
    if (!earlyWindow) {
      if (line.indexOf('"type":"custom-title"') === -1 &&
          line.indexOf('"type":"summary"') === -1) {
        continue;
      }
    }

    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (!cwd && typeof ev.cwd === 'string') cwd = ev.cwd;
    if (ev.type === 'custom-title' && typeof ev.customTitle === 'string' && ev.customTitle.trim()) {
      customTitle = ev.customTitle.trim();
    }
    if (!summary && ev.type === 'summary' && typeof ev.summary === 'string') {
      summary = ev.summary;
    }
    if (!firstUserTitle && ev.type === 'user' && !ev.isMeta) {
      const raw = extractContent(ev.message);
      if (!isMetaContent(raw)) {
        firstUserTitle = clip(raw, TITLE_MAX);
      } else {
        const stripped = stripMetaBlocks(raw);
        if (stripped && !isMetaContent(stripped)) firstUserTitle = clip(stripped, TITLE_MAX);
      }
    }
  }
  rl.close();
  stream.destroy();
  // Priority: user /rename > cc auto summary > first user message
  const title = customTitle ? clip(customTitle, TITLE_MAX)
              : summary ? clip(summary, TITLE_MAX)
              : (firstUserTitle || '(no user message yet)');
  return { title, cwd, customTitle, isRenamed: !!customTitle };
}

function relTime(mtimeMs) {
  const diff = Date.now() - mtimeMs;
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30);
  return `${mo}mo ago`;
}

export async function scanProjects() {
  let dirs;
  try {
    dirs = fs.readdirSync(CC_PROJECTS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const projects = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const projDir = path.join(CC_PROJECTS_DIR, d.name);
    let files;
    try {
      files = fs.readdirSync(projDir, { withFileTypes: true });
    } catch { continue; }
    const sessions = [];
    let projectCwd = null;
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      const full = path.join(projDir, f.name);
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      const sessionId = f.name.slice(0, -'.jsonl'.length);
      let meta;
      try {
        meta = await extractMeta(full);
      } catch {
        meta = { title: '(unreadable)', cwd: null };
      }
      if (meta.cwd && !projectCwd) projectCwd = meta.cwd;
      sessions.push({
        sessionId,
        title: meta.title,
        isRenamed: !!meta.isRenamed,
        cwd: meta.cwd,
        mtimeMs: stat.mtimeMs,
        relTime: relTime(stat.mtimeMs),
        path: full,
      });
    }
    if (!sessions.length) continue;
    sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
    projects.push({
      dirName: d.name,
      cwd: projectCwd || d.name,
      label: projectCwd ? path.basename(projectCwd) : d.name,
      sessions,
      latestMtimeMs: sessions[0].mtimeMs,
    });
  }
  projects.sort((a, b) => b.latestMtimeMs - a.latestMtimeMs);
  return projects;
}

export function findGlobalActive(projects) {
  let best = null;
  for (const p of projects) {
    for (const s of p.sessions) {
      if (!best || s.mtimeMs > best.session.mtimeMs) {
        best = { project: p, session: s };
      }
    }
  }
  return best;
}
