import React, { useState, useEffect, useMemo } from 'react';
import { render, Box, Text, useInput, useApp } from 'ink';
import htm from 'htm';
import clipboard from 'clipboardy';
import { scanProjects, findGlobalActive } from './sessions.mjs';
import { loadConfig, setEnabledProjects, setLastActive } from './config.mjs';
import { injectResume, checkWindow } from './win.mjs';
import { detectCcTerminals } from './cc-detect.mjs';

const html = htm.bind(React.createElement);

// ─────────────────────────────────────────────────────────────────────────────
// View modes: 'setup' (first run, pick projects) | 'picker' (pick cc terminal) | 'main'
// ─────────────────────────────────────────────────────────────────────────────

function useProjects() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [v, setV] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    scanProjects().then((p) => { if (!cancelled) { setProjects(p); setLoading(false); } });
    return () => { cancelled = true; };
  }, [v]);
  return { projects, loading, refresh: () => setV((x) => x + 1) };
}

function App() {
  const { exit } = useApp();
  const { projects, loading, refresh } = useProjects();
  const [config, setConfig] = useState(loadConfig());
  const [mode, setMode] = useState(config.setupDone ? 'main' : 'setup');
  const [bound, setBound] = useState(null);    // {hwnd, title, pid}
  const [terminalCandidates, setTerminalCandidates] = useState([]);
  const [toast, setToast] = useState(null);

  function flashToast(msg, ms = 3500) {
    setToast(msg);
    setTimeout(() => setToast(null), ms);
  }

  // auto-detect cc terminals on entering 'main' mode
  useEffect(() => {
    if (mode !== 'main') return;
    const list = detectCcTerminals();
    setTerminalCandidates(list);
    if (list.length === 0) setBound(null);
    else if (list.length === 1) setBound(list[0]);
    else setMode('picker');
  }, [mode]);

  if (mode === 'setup') {
    return html`<${SetupView}
      projects=${projects}
      loading=${loading}
      onDone=${(cwds) => {
        const cfg = setEnabledProjects(cwds);
        setConfig(cfg);
        setMode('main');
      }}
      onCancel=${() => exit()}
    />`;
  }

  if (mode === 'picker') {
    return html`<${TerminalPicker}
      candidates=${terminalCandidates}
      onPick=${(t) => { setBound(t); setMode('main'); }}
      onCancel=${() => exit()}
    />`;
  }

  return html`<${MainView}
    projects=${projects}
    loading=${loading}
    config=${config}
    setConfig=${setConfig}
    bound=${bound}
    onRebindTerminal=${() => {
      const list = detectCcTerminals();
      setTerminalCandidates(list);
      if (list.length === 0) { setBound(null); flashToast('no cc terminal found — open cc first'); }
      else if (list.length === 1) { setBound(list[0]); flashToast(`bound: ${list[0].title}`); }
      else setMode('picker');
    }}
    onReSetup=${() => setMode('setup')}
    refresh=${refresh}
    toast=${toast}
    flashToast=${flashToast}
    exit=${exit}
  />`;
}

// ─── SETUP: first-run project picker ────────────────────────────────────────

function SetupView({ projects, loading, onDone, onCancel }) {
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState(new Set());
  const items = projects;

  useInput((input, key) => {
    if (loading) return;
    if (key.escape || input === 'q') { onCancel(); return; }
    if (key.upArrow || input === 'k') { setCursor((c) => Math.max(0, c - 1)); return; }
    if (key.downArrow || input === 'j') { setCursor((c) => Math.min(items.length - 1, c + 1)); return; }
    if (input === ' ') {
      const cur = items[cursor];
      if (!cur) return;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(cur.cwd)) next.delete(cur.cwd); else next.add(cur.cwd);
        return next;
      });
      return;
    }
    if (input === 'a') {
      setSelected((prev) => prev.size === items.length ? new Set() : new Set(items.map((p) => p.cwd)));
      return;
    }
    if (key.return) {
      onDone(Array.from(selected));
      return;
    }
  });

  return html`
    <${Box} flexDirection="column">
      <${Box} borderStyle="double" borderColor="cyan" paddingX=${1} flexDirection="column">
        <${Text} bold color="cyan">ccsw setup — pick the projects you want to see</${Text}>
        <${Text} dimColor>Space toggle · a select all/none · Enter confirm · q cancel</${Text}>
      </${Box}>
      <${Box} borderStyle="single" borderColor="gray" paddingX=${1} flexDirection="column">
        ${loading
          ? html`<${Text} dimColor>scanning…</${Text}>`
          : items.length === 0
          ? html`<${Text} dimColor>no projects found in ~/.claude/projects/</${Text}>`
          : items.map((p, i) => {
              const sel = selected.has(p.cwd);
              const mark = i === cursor ? '▶ ' : '  ';
              const box = sel ? '[x]' : '[ ]';
              const color = i === cursor ? 'cyan' : undefined;
              return html`
                <${Box} key=${p.cwd}>
                  <${Text} color=${color}>${mark}</${Text}>
                  <${Text} color=${sel ? 'green' : color}>${box} </${Text}>
                  <${Text} bold color=${color}>${p.label}</${Text}>
                  <${Text} dimColor>  ${p.cwd}  (${p.sessions.length} sessions)</${Text}>
                </${Box}>
              `;
            })
        }
      </${Box}>
      <${Box} paddingX=${1}>
        <${Text} dimColor>selected: ${selected.size} / ${items.length}</${Text}>
      </${Box}>
    </${Box}>
  `;
}

// ─── PICKER: choose which cc terminal to bind when multiple found ──────────

function TerminalPicker({ candidates, onPick, onCancel }) {
  const [cursor, setCursor] = useState(0);
  useInput((input, key) => {
    if (key.escape || input === 'q') { onCancel(); return; }
    if (key.upArrow || input === 'k') { setCursor((c) => Math.max(0, c - 1)); return; }
    if (key.downArrow || input === 'j') { setCursor((c) => Math.min(candidates.length - 1, c + 1)); return; }
    if (key.return) { onPick(candidates[cursor]); return; }
  });
  return html`
    <${Box} flexDirection="column">
      <${Box} borderStyle="double" borderColor="yellow" paddingX=${1} flexDirection="column">
        <${Text} bold color="yellow">multiple cc terminals running — pick one</${Text}>
        <${Text} dimColor>↑↓ nav · Enter pick · q cancel</${Text}>
      </${Box}>
      <${Box} borderStyle="single" paddingX=${1} flexDirection="column">
        ${candidates.map((c, i) => html`
          <${Box} key=${c.hwnd}>
            <${Text} color=${i === cursor ? 'cyan' : undefined}>${i === cursor ? '▶ ' : '  '}</${Text}>
            <${Text} color=${i === cursor ? 'cyan' : undefined}>[${c.windowName}] ${c.title}</${Text}>
            <${Text} dimColor>  hwnd ${c.hwnd}  cc-pid ${c.ccPid}</${Text}>
          </${Box}>
        `)}
      </${Box}>
    </${Box}>
  `;
}

// ─── MAIN: the session tree ─────────────────────────────────────────────────

function flattenRows(projects, enabledCwds, expanded) {
  const rows = [];
  for (const p of projects) {
    if (enabledCwds.length > 0 && !enabledCwds.includes(p.cwd)) continue;
    rows.push({ kind: 'project', project: p });
    if (expanded.has(p.dirName)) {
      for (const s of p.sessions) rows.push({ kind: 'session', project: p, session: s });
    }
  }
  return rows;
}

function MainView({ projects, loading, config, setConfig, bound, onRebindTerminal, onReSetup, refresh, toast, flashToast, exit }) {
  const [cursor, setCursor] = useState(0);
  const [expanded, setExpanded] = useState(new Set());

  const filteredProjects = useMemo(() => {
    if (!config.enabledProjects?.length) return projects;
    return projects.filter((p) => config.enabledProjects.includes(p.cwd));
  }, [projects, config.enabledProjects]);

  const active = useMemo(() => {
    if (!filteredProjects.length) return null;
    if (config.lastActiveSessionId) {
      for (const p of filteredProjects) for (const s of p.sessions) {
        if (s.sessionId === config.lastActiveSessionId) return { project: p, session: s };
      }
    }
    return findGlobalActive(filteredProjects);
  }, [filteredProjects, config.lastActiveSessionId]);

  // auto-expand active project once
  useEffect(() => {
    if (!active) return;
    setExpanded((prev) => prev.has(active.project.dirName) ? prev : new Set([...prev, active.project.dirName]));
  }, [active?.project.dirName]);

  const rows = useMemo(
    () => flattenRows(filteredProjects, config.enabledProjects, expanded),
    [filteredProjects, config.enabledProjects, expanded]
  );

  useEffect(() => {
    if (cursor >= rows.length) setCursor(Math.max(0, rows.length - 1));
  }, [rows.length]);

  function doResume(session) {
    const cmd = `claude --resume ${session.sessionId}`;
    try { clipboard.writeSync(cmd); } catch {}
    setConfig(setLastActive(session.sessionId));
    if (!bound || !bound.hwnd) {
      flashToast(`no cc terminal — cmd copied to clipboard`);
      return;
    }
    const chk = checkWindow(bound.hwnd);
    if (!chk || !chk.alive) {
      flashToast(`cc terminal closed — cmd copied; press 't' to re-detect`);
      return;
    }
    flashToast(`→ ${bound.title || bound.hwnd}  (resuming)`);
    injectResume(bound.hwnd, session.sessionId, (r) => {
      if (r.code === 0) flashToast(`resumed: ${session.title}`, 4000);
      else flashToast(`inject failed: ${r.out}`, 6000);
    });
  }

  useInput((input, key) => {
    if (input === 'q' || key.escape) { exit(); return; }
    if (input === 'r') { refresh(); flashToast('refreshed'); return; }
    if (input === 's') { onReSetup(); return; }
    if (input === 't') { onRebindTerminal(); return; }
    if (key.upArrow || input === 'k') { setCursor((c) => Math.max(0, c - 1)); return; }
    if (key.downArrow || input === 'j') { setCursor((c) => Math.min(rows.length - 1, c + 1)); return; }
    const row = rows[cursor];
    if (!row) return;
    if ((input === ' ' || key.rightArrow || key.leftArrow) && row.kind === 'project') {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(row.project.dirName)) next.delete(row.project.dirName); else next.add(row.project.dirName);
        return next;
      });
      return;
    }
    if (key.return) {
      if (row.kind === 'session') doResume(row.session);
      else if (row.kind === 'project') {
        // Enter on project header = toggle expand
        setExpanded((prev) => {
          const next = new Set(prev);
          if (next.has(row.project.dirName)) next.delete(row.project.dirName); else next.add(row.project.dirName);
          return next;
        });
      }
    }
  });

  return html`
    <${Box} flexDirection="column">
      <${Header} active=${active} bound=${bound} toast=${toast} />
      <${Box} borderStyle="single" borderColor="gray" flexDirection="column" paddingX=${1}>
        ${loading
          ? html`<${Text} dimColor>scanning ~/.claude/projects/…</${Text}>`
          : rows.length === 0
          ? html`<${Text} dimColor>no projects enabled — press 's' to pick</${Text}>`
          : rows.map((row, i) => html`<${Row} key=${i} row=${row} selected=${i === cursor} activeSessionId=${config.lastActiveSessionId} expanded=${expanded} />`)
        }
      </${Box}>
      <${Footer} />
    </${Box}>
  `;
}

function Header({ active, bound, toast }) {
  return html`
    <${Box} borderStyle="single" borderColor="cyan" flexDirection="column" paddingX=${1}>
      <${Box}>
        <${Text} bold color="cyan">ccsw</${Text}>
        <${Text} dimColor> · </${Text}>
        ${active
          ? html`<${Text}>active: <${Text} color="green">[${active.project.label}]</${Text}> ${active.session.title} <${Text} dimColor>· ${active.session.relTime}</${Text}></${Text}>`
          : html`<${Text} dimColor>no active session</${Text}>`
        }
      </${Box}>
      <${Box}>
        <${Text} dimColor>cc terminal: </${Text}>
        ${bound
          ? html`<${Text} color="green">${bound.title || bound.hwnd}</${Text}>`
          : html`<${Text} color="yellow">none (open cc, then press 't')</${Text}>`
        }
      </${Box}>
      ${toast ? html`<${Box}><${Text} color="green">${toast}</${Text}></${Box}>` : null}
    </${Box}>
  `;
}

function Row({ row, selected, activeSessionId, expanded }) {
  const marker = selected ? '▶' : ' ';
  const color = selected ? 'cyan' : undefined;
  if (row.kind === 'project') {
    const isOpen = expanded.has(row.project.dirName);
    const arrow = isOpen ? '▼' : '▶';
    return html`
      <${Box}>
        <${Text} color=${color}>${marker} ${arrow} </${Text}>
        <${Text} bold color=${color}>${row.project.label}</${Text}>
        <${Text} dimColor>  (${row.project.sessions.length})  ${row.project.cwd}</${Text}>
      </${Box}>
    `;
  }
  const isActive = row.session.sessionId === activeSessionId;
  return html`
    <${Box}>
      <${Text} color=${color}>${marker}   </${Text}>
      <${Text} color=${isActive ? 'green' : 'gray'}>${isActive ? '●' : '·'} </${Text}>
      <${Text} color=${color}>${row.session.title}</${Text}>
      <${Text} dimColor>   ${row.session.relTime}</${Text}>
    </${Box}>
  `;
}

function Footer() {
  return html`
    <${Box} paddingX=${1}>
      <${Text} dimColor>↑↓ nav · Enter resume / expand · Space expand · t re-detect cc · s re-setup · r refresh · q quit</${Text}>
    </${Box}>
  `;
}

export function runTui() {
  render(html`<${App} />`);
}
