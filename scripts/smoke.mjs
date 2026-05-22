import { scanProjects, findGlobalActive } from '../src/sessions.mjs';
import { loadConfig } from '../src/config.mjs';
import { status } from '../src/daemon-control.mjs';

async function main() {
  console.log('=== ccsw smoke ===');
  const cfg = loadConfig();
  console.log('config:', cfg);

  const t0 = Date.now();
  const projects = await scanProjects();
  const ms = Date.now() - t0;
  console.log(`\nscanned ${projects.length} projects in ${ms}ms`);
  let sessionCount = 0;
  for (const p of projects) sessionCount += p.sessions.length;
  console.log(`total sessions: ${sessionCount}`);

  console.log('\ntop 5 projects by recency:');
  for (const p of projects.slice(0, 5)) {
    console.log(`  [${p.label}] (${p.sessions.length} sessions)  ${p.cwd}`);
    for (const s of p.sessions.slice(0, 3)) {
      console.log(`    · ${s.relTime.padEnd(10)} ${s.title}  (${s.sessionId.slice(0, 8)})`);
    }
  }

  const active = findGlobalActive(projects);
  if (active) {
    console.log(`\nglobal active = [${active.project.label}] ${active.session.title} (${active.session.relTime})`);
  } else {
    console.log('\nno sessions found');
  }

  console.log('\ndaemon status:', status());
}

main().catch((e) => { console.error(e); process.exit(1); });
