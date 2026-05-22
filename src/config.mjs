import fs from 'node:fs';
import { CCSW_DIR, CCSW_CONFIG } from './paths.mjs';

const DEFAULT = {
  setupDone: false,
  enabledProjects: [], // array of cwd strings; empty + !setupDone means first-run
  lastActiveSessionId: null,
};

export function loadConfig() {
  try {
    const raw = fs.readFileSync(CCSW_CONFIG, 'utf8');
    return { ...DEFAULT, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveConfig(cfg) {
  fs.mkdirSync(CCSW_DIR, { recursive: true });
  const tmp = CCSW_CONFIG + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, CCSW_CONFIG);
}

export function setEnabledProjects(cwds) {
  const cfg = loadConfig();
  cfg.enabledProjects = Array.from(new Set(cwds));
  cfg.setupDone = true;
  saveConfig(cfg);
  return cfg;
}

export function setLastActive(sessionId) {
  const cfg = loadConfig();
  cfg.lastActiveSessionId = sessionId;
  saveConfig(cfg);
  return cfg;
}
