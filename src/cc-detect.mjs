import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { PKG_ROOT } from './paths.mjs';

const SCRIPT = path.join(PKG_ROOT, 'src', 'cc-detect.ps1');

export function detectCcTerminals() {
  const r = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', SCRIPT,
  ], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return [];
  const out = (r.stdout || '').trim();
  if (!out) return [];
  try {
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}
