#!/usr/bin/env node
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { start, stop, status } from '../src/daemon-control.mjs';
import { startServer } from '../src/server.mjs';

const args = process.argv.slice(2);

function help() {
  console.log(`ccsw — Claude Code session switcher (GUI)

usage:
  ccsw                       launch GUI in Edge --app window
  ccsw --no-window           start server only (open URL yourself)
  ccsw daemon start          start Ctrl+Shift+V image-paste hotkey daemon
  ccsw daemon stop           stop hotkey daemon
  ccsw daemon status         show daemon status
  ccsw --help                show this help
`);
}

function findExe() {
  // Known install paths first (Edge / Chrome usually aren't on PATH).
  const pf  = process.env['ProgramFiles']        || 'C:\\Program Files';
  const pfx = process.env['ProgramFiles(x86)']   || 'C:\\Program Files (x86)';
  const lap = process.env['LOCALAPPDATA']        || '';
  const candidates = [
    pfx + '\\Microsoft\\Edge\\Application\\msedge.exe',
    pf  + '\\Microsoft\\Edge\\Application\\msedge.exe',
    pf  + '\\Google\\Chrome\\Application\\chrome.exe',
    pfx + '\\Google\\Chrome\\Application\\chrome.exe',
    lap + '\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return null;
}

function openInBrowser(url) {
  const exe = findExe();
  if (exe) {
    // Try Edge/Chrome --app mode (chromeless window). NOTE: no --user-data-dir —
    // some setups reject the new-profile path; reusing the default profile is
    // more compatible. Use cmd /c start so the spawn truly detaches and Edge's
    // existing process can handle the URL even if our spawn pid exits.
    const cmdLine = `start "" "${exe}" --app="${url}" --window-size=1100,720`;
    try {
      const c = spawn('cmd.exe', ['/c', cmdLine], {
        detached: true, stdio: 'ignore', windowsHide: true,
      });
      c.unref();
      return `${exe.split('\\').pop()} --app`;
    } catch (e) {
      console.error('edge --app open failed:', e.message);
    }
  }
  // Fallback A: default browser
  try {
    const c = spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true });
    c.unref();
    return 'default browser (start)';
  } catch (e) {
    console.error('start fallback failed:', e.message);
  }
  // Fallback B: PowerShell Start-Process
  try {
    const c = spawn('powershell.exe', ['-NoProfile', '-Command', `Start-Process '${url}'`], { detached: true, stdio: 'ignore', windowsHide: true });
    c.unref();
    return 'default browser (powershell)';
  } catch (e) {
    console.error('ps fallback failed:', e.message);
  }
  return null;
}

async function launchGui({ openWindow = true } = {}) {
  let serverHandle = null;
  const onClose = () => {
    if (serverHandle && serverHandle.watchdog) clearInterval(serverHandle.watchdog);
    process.exit(0);
  };
  serverHandle = await startServer({ port: 0, onClose });
  const url = `http://127.0.0.1:${serverHandle.port}/`;
  console.log(`ccsw server listening on ${url}`);
  if (openWindow) {
    const opener = openInBrowser(url);
    if (opener) console.log(`opened via ${opener}`);
    else console.log(`could not auto-open browser — open ${url} manually`);
  }
  // keep node alive while server runs
}

async function main() {
  if (args[0] === '--help' || args[0] === '-h') { help(); return; }

  if (args[0] === 'daemon') {
    const sub = args[1];
    if (sub === 'start') {
      const r = await start();
      if (r.ok) console.log(`daemon started (pid ${r.pid})`);
      else console.error(`daemon start failed: ${r.reason}${r.pid ? ` (existing pid ${r.pid})` : ''}`);
      process.exit(r.ok ? 0 : 1);
    }
    if (sub === 'stop') {
      const r = stop();
      if (r.ok) console.log(`daemon stopped (pid ${r.pid})`);
      else console.error(`daemon stop failed: ${r.reason}`);
      process.exit(r.ok ? 0 : 1);
    }
    if (sub === 'status') {
      const r = status();
      if (r.running) console.log(`running (pid ${r.pid})\nlog: ${r.log}`);
      else console.log(`not running\nlog: ${r.log}`);
      return;
    }
    help();
    process.exit(1);
  }

  if (args[0] === 'tui') {
    const { runTui } = await import('../src/tui.mjs');
    runTui();
    return;
  }

  // default — GUI
  await launchGui({ openWindow: !args.includes('--no-window') });
}

main().catch((e) => {
  console.error(e?.stack || e?.message || e);
  process.exit(1);
});
