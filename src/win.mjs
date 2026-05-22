import { spawnSync, spawn } from 'node:child_process';
import path from 'node:path';
import { PKG_ROOT } from './paths.mjs';

const HWND_SCRIPT = path.join(PKG_ROOT, 'src', 'win-hwnd.ps1');
const INJECT_SCRIPT = path.join(PKG_ROOT, 'src', 'inject.ps1');
const SPAWN_SCRIPT = path.join(PKG_ROOT, 'src', 'spawn-new.ps1');

const PS_BASE = [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy', 'Bypass',
];

export function getForegroundWindow() {
  const r = spawnSync('powershell.exe', [...PS_BASE, '-File', HWND_SCRIPT, '-Action', 'get'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) return { alive: false, error: r.stderr };
  try { return JSON.parse(r.stdout.trim()); } catch { return { alive: false }; }
}

export function checkWindow(hwnd) {
  const r = spawnSync('powershell.exe', [...PS_BASE, '-File', HWND_SCRIPT, '-Action', 'check', '-Hwnd', hwnd], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) return { alive: false };
  try { return JSON.parse(r.stdout.trim()); } catch { return { alive: false }; }
}

// Fire-and-forget; reads stdout via callback for toast.
export function injectResume(hwnd, sessionId, ccPid, onResult) {
  const child = spawn('powershell.exe', [...PS_BASE, '-File', INJECT_SCRIPT, '-Hwnd', hwnd, '-SessionId', sessionId, '-CcPid', String(ccPid)], {
    windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { out += d.toString(); });
  child.on('exit', (code) => { onResult && onResult({ code, out: out.trim() }); });
}

export function spawnNewTerminal(cwd, sessionId, onResult) {
  const child = spawn('powershell.exe', [...PS_BASE, '-File', SPAWN_SCRIPT, '-Cwd', cwd, '-SessionId', sessionId], {
    windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { out += d.toString(); });
  child.on('exit', (code) => { onResult && onResult({ code, out: out.trim() }); });
}
