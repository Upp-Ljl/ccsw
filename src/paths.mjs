import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = os.homedir();
export const CCSW_DIR = path.join(HOME, '.claude', 'ccsw');
export const CCSW_CONFIG = path.join(CCSW_DIR, 'config.json');
export const CCSW_DAEMON_PID = path.join(CCSW_DIR, 'daemon.pid');
export const CCSW_DAEMON_LOG = path.join(CCSW_DIR, 'daemon.log');
export const CC_PROJECTS_DIR = path.join(HOME, '.claude', 'projects');
export const CACHE_DIR = path.join(HOME, '.claude', 'cache', 'ccsw');

const here = path.dirname(fileURLToPath(import.meta.url));
export const PKG_ROOT = path.resolve(here, '..');
export const DAEMON_PS1 = path.join(PKG_ROOT, 'src', 'daemon.ps1');
