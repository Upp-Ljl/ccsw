import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { CCSW_DIR, CCSW_DAEMON_PID, CCSW_DAEMON_LOG, DAEMON_PS1 } from './paths.mjs';

function isAlive(pid) {
  if (!pid || isNaN(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function readPid() {
  try {
    const raw = fs.readFileSync(CCSW_DAEMON_PID, 'utf8').trim();
    const pid = Number(raw);
    if (Number.isFinite(pid)) return pid;
  } catch {}
  return null;
}

export function status() {
  const pid = readPid();
  if (pid && isAlive(pid)) {
    return { running: true, pid, log: CCSW_DAEMON_LOG };
  }
  return { running: false, pid: null, log: CCSW_DAEMON_LOG };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function killOrphanDaemons() {
  // Find any powershell.exe whose command line points to our daemon.ps1 and
  // kill them. Catches the case where the pid file went stale but the daemon
  // (or several of them) are still running.
  try {
    const out = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*\\daemon.ps1*' -and $_.CommandLine -notlike '*-Command*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host $_.ProcessId }",
    ], { encoding: 'utf8', windowsHide: true });
    return (out.stdout || '').trim().split(/\s+/).filter(Boolean);
  } catch { return []; }
}

export async function start() {
  fs.mkdirSync(CCSW_DIR, { recursive: true });
  // Always nuke any leftover daemon processes first — RegisterHotKey is
  // exclusive per (window, id, key combo); a stale daemon will block the new
  // one from registering Ctrl+Shift+V even though both processes "look" alive.
  const killed = killOrphanDaemons();
  if (killed.length) await sleep(300);
  // Wipe stale pid file so we know the daemon wrote a fresh one.
  try { fs.unlinkSync(CCSW_DAEMON_PID); } catch {}

  // Launch via `cmd /c start "" /B powershell ...`: the cmd wrapper exits
  // immediately and the powershell child survives the parent node process.
  // Plain `spawn(powershell, {detached:true})` reliably dies on Win32.
  const psArgs = [
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', DAEMON_PS1,
  ];
  const cmdArgs = ['/c', 'start', '""', '/B', 'powershell.exe', ...psArgs];
  const child = spawn('cmd.exe', cmdArgs, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  // The daemon writes its own pid to CCSW_DAEMON_PID on startup. Wait up to 5s.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(100);
    const pid = readPid();
    if (pid && isAlive(pid)) return { ok: true, pid };
  }
  return { ok: false, reason: 'daemon-did-not-start' };
}

export function stop() {
  const pid = readPid();
  if (!pid) return { ok: false, reason: 'no-pid-file' };
  if (!isAlive(pid)) {
    try { fs.unlinkSync(CCSW_DAEMON_PID); } catch {}
    return { ok: false, reason: 'not-running' };
  }
  try {
    process.kill(pid);
    try { fs.unlinkSync(CCSW_DAEMON_PID); } catch {}
    return { ok: true, pid };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}
