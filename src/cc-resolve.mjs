import { detectCcTerminals } from './cc-detect.mjs';

// Cross-reference detected cc terminals with scanned projects.
// For each cc terminal, find which project it belongs to by looking up
// its currentSessionId (parsed from `--resume <id>` in cmdline) in the
// session DB. Returns enriched list:
//   [{ hwnd, title, ccPid, currentSessionId, projectCwd, projectLabel }, ...]
export function resolveCcTerminals(projects) {
  const sessIdx = new Map(); // sessionId -> { project, session }
  for (const p of projects) for (const s of p.sessions) sessIdx.set(s.sessionId, { project: p, session: s });

  const list = detectCcTerminals();
  return list.map((t) => {
    const sid = t.currentSessionId;
    let projectCwd = null;
    let projectLabel = null;
    let sessionTitle = null;
    if (sid && sessIdx.has(sid)) {
      const { project, session } = sessIdx.get(sid);
      projectCwd = project.cwd;
      projectLabel = project.label;
      sessionTitle = session.title;
    }
    return {
      hwnd: t.hwnd,
      title: t.title,
      windowName: t.windowName,
      ccPid: t.ccPid,
      currentSessionId: sid,
      sessionTitle,
      projectCwd,
      projectLabel,
    };
  });
}

// Find the cc terminal currently bound to a given project cwd (if any).
export function findTerminalForProject(ccTerminals, projectCwd) {
  if (!projectCwd) return null;
  const norm = projectCwd.toLowerCase();
  return ccTerminals.find((t) => t.projectCwd && t.projectCwd.toLowerCase() === norm) || null;
}
