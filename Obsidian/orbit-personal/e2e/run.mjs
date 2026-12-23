import path from 'node:path';
import { buildInto, newEnvironment, removeEnvironment, Run, writeResults } from './harness.mjs';

const SCENARIOS = Object.freeze({ 'comment-copy': () => import('./scenarios/comment-copy.mjs'), history: () => import('./scenarios/history.mjs'), comments: () => import('./scenarios/comments.mjs'), guide: () => import('./scenarios/guide.mjs'), margin: () => import('./scenarios/margin.mjs'), update: () => import('./scenarios/update.mjs'), thread: () => import('./scenarios/thread.mjs'), follow: () => import('./scenarios/follow.mjs'), properties: () => import('./scenarios/properties.mjs'), 'journey-personal-full': () => import('./scenarios/journey-personal-full.mjs'), pdf: () => import('./scenarios/pdf.mjs') });

async function main() {
  const names = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
  const keep = process.argv.includes('--keep');
  const chosen = names.length ? names : Object.keys(SCENARIOS);
  const unknown = chosen.filter(name => !SCENARIOS[name]);
  if (unknown.length) { console.error(`Unknown scenario: ${unknown.join(', ')}. Known: ${Object.keys(SCENARIOS).join(', ')}`); return 2; }
  const env = await newEnvironment();
  const build = await buildInto(path.join(env, 'build'));
  const record = { env, started: new Date().toISOString(), scenarios: [] };
  let failed = false;
  try {
    for (const name of chosen) {
      console.log(`${name}`);
      const scenario = await (SCENARIOS[name])(), run = new Run(path.join(env, 'results')), result = { name };
      try {
        const built = await scenario.prepare(env, build);
        await scenario.run(env, built, run, result);
      } catch (error) {
        run.check(`${name} ran to its end`, false, error.stack || error.message);
      }
      result.status = run.failed ? 'FAIL' : 'PASS';
      Object.assign(result, { checks: run.checks, notes: run.notes, shots: run.shots });
      record.scenarios.push(result);
      if (run.failed) failed = true;
      console.log(`${name}: ${result.status} (${run.checks.filter(check => check.ok).length}/${run.checks.length})`);
      for (const report of result.teardown || []) console.log(`  teardown ${report.name}: gone=${report.gone} port closed=${report.portClosed} (${report.how || report.error})`);
    }
  } finally {
    record.ended = new Date().toISOString();
    const file = await writeResults(env, record);
    console.log(`results: ${file}`);
    if (!keep && !failed) await removeEnvironment(path.join(env, 'build'));
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
