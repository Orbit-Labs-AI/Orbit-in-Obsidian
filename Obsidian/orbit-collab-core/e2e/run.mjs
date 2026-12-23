#!/usr/bin/env node
import { mkdir, writeFile, copyFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createEnv, destroyEnv, assertIsolated } from './env.mjs';
import { Host, onInterrupt, emergencyKill } from './host.mjs';
import { syncNow, waitSynced, buildOf, DIAGNOSTICS_RING_FALLBACK } from './lib.mjs';
import {
  USAGE, EXIT_USAGE, DEVICE_LOGINS, parseArguments, argumentProblems, loadScenarios, chooseScenarios, environmentOf, devicesOf,
  exitCodeOf, settleAll, createInterruptHandler, pruneResults, runScenarios, launchesOf, LaunchFailure, startProblems,
} from './runner.mjs';
import { createPerfRecorder, comparePerf, perfTable, machineInfo, PERF_CAVEATS } from './perf.mjs';
import { PROBE_SCRIPT } from './probe.mjs';

export const IDENTITY_WAIT_MS = 60000;
export const FIRST_SYNC_WAIT_MS = 90000;
export const NOTIFY_CYCLE_WAIT_MS = 90000;
export const GUIDE_WAIT_MS = 75000;
export const SETTLE_ROUNDS = 2;

const here = path.dirname(fileURLToPath(import.meta.url));
const options = parseArguments(process.argv.slice(2));
if (options.help) { console.log(USAGE); process.exit(0); }
const problems = argumentProblems(options);
if (problems.length) { console.error(`${problems.join('\n')}\n\n${USAGE}`); process.exit(EXIT_USAGE); }

const { scenarios: all, broken } = await loadScenarios(path.join(here, 'scenarios'));
if (options.list) {
  for (const scenario of all) console.log(`${scenario.name.padEnd(18)} ${environmentOf(scenario).padEnd(16)} ${scenario.title}`);
  for (const module of broken) console.log(`${'(did not load)'.padEnd(18)} ${module.file.padEnd(16)} ${module.error}`);
  process.exit(broken.length ? 1 : 0);
}
const choice = chooseScenarios(all, options);
if (choice.error) {
  const modules = broken.length ? `\nModules that did not load: ${broken.map(module => `${module.file} (${module.error})`).join('; ')}` : '';
  console.error(`${choice.error}${modules}`);
  process.exit(choice.code);
}
const chosen = choice.chosen, perfRun = chosen.some(scenario => scenario.perf);

const tmp = await assertIsolated(process.env.ORBIT_E2E_TMP || os.tmpdir());
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const resultsRoot = path.join(tmp, 'orbit-e2e-results'), results = path.join(resultsRoot, stamp);
await mkdir(results, { recursive: true });
const lines = [];
const say = text => { const line = `[${new Date().toISOString().slice(11, 19)}] ${text}`; lines.push(line); console.log(line); };

const runAbort = new AbortController();
const interrupt = createInterruptHandler({ abort: signal => runAbort.abort(signal), emergencyKill, exit: code => process.exit(code), say });
onInterrupt(interrupt);

const devices = devicesOf(chosen);
const report = { stamp, results, environment: { fixture: options.fixture, from: options.from, compare: options.compare }, scenarios: [], notRun: [], broken, teardown: [], setup: {}, sides: {} };
const perf = {};
let harnessError = false;
say(`Scenarios: ${chosen.map(scenario => scenario.name).join(', ')}; devices: ${devices.join(', ')}`);
if (broken.length) say(`Modules that did not load: ${broken.map(module => `${module.file} (${module.error})`).join('; ')}`);

function failStart(host, side, tag, problems) {
  if (!problems.length) return;
  for (const problem of problems) say(`${tag}${problem}`);
  side.setup[host.name] = { ...side.setup[host.name], problems };
  throw new LaunchFailure(problems);
}

async function startDevice(host, env, side, tag) {
  const phases = {};
  const timed = async (phase, task) => { const startedAt = Date.now(); try { return await task(); } finally { phases[phase] = Date.now() - startedAt; } };
  await timed('launch', () => host.launch());
  await timed('vault', () => host.openVault());
  const enabled = await timed('plugins', () => host.enablePlugins(env.plugins));
  const app = await host.eval(() => { try { return window.require('electron').ipcRenderer.sendSync('version'); } catch { return navigator.userAgent; } }).catch(error => error.message);
  side.setup[host.name] = { app, enabled, phases };
  failStart(host, side, tag, startProblems(host.name, { errors: host.consoleErrors }));
  const recorder = await timed('recorder', () => host.verifyRecorder());
  const who = await timed('actor', () => host.waitFor(login => { try { return window.app.plugins.plugins['orbit-identity']?.api?.getActor?.() === login ? login : null; } catch { return null; } },
    [host.device.login], { timeout: IDENTITY_WAIT_MS, label: 'Identity actor' }).catch(error => error.message));
  const synced = await timed('sync', () => waitSynced(host, FIRST_SYNC_WAIT_MS).then(status => status.state).catch(error => error.message));
  side.setup[host.name] = { app, enabled, actor: who, sync: synced, recorder, phases };
  const missing = enabled.missing.length ? ` (missing ${enabled.missing.join(', ')}${enabled.settled ? '' : `; Obsidian was still loading ${enabled.loading || 'plugins'}`})` : '';
  const errors = Object.keys(enabled.errors).length ? ` errors ${JSON.stringify(enabled.errors)}` : '';
  say(`${tag}${host.name}: Obsidian ${app}; plugins ${enabled.enabled.length}/${env.plugins.length}${missing}${errors}; actor ${who}; sync ${synced}`);
}

async function recordStart(host, env, side, tag) {
  const phases = side.setup[host.name].phases;
  let startedAt = Date.now();
  const notify = await host.waitFor(expected => { const plugin = window.app.plugins.plugins['orbit-notify'], cycle = plugin?.refreshCycle ?? plugin; return !plugin ? (expected ? null : 'absent') : cycle.cycled === true || typeof cycle.lastSignature === 'string' ? 'cycled' : null; },
    [env.plugins.includes('orbit-notify')], { timeout: NOTIFY_CYCLE_WAIT_MS, label: 'Notify\'s first cycle' }).catch(() => 'not cycled');
  phases.notify = Date.now() - startedAt;
  failStart(host, side, tag, startProblems(host.name, { errors: host.consoleErrors, notify, waitedMs: NOTIFY_CYCLE_WAIT_MS }));
  startedAt = Date.now();
  await host.waitFor(() => { const guide = window.app.plugins.plugins['orbit-identity']?.guide; return !guide || guide.status().value !== null; },
    [], { timeout: GUIDE_WAIT_MS, label: 'the guide decided' }).catch(() => null);
  phases.guide = Date.now() - startedAt;
  const start = side.setup[host.name].start = await host.eval((notify, fallback) => {
    const sink = window.app.orbitDiagnostics, capacity = Number(sink?.capacity) || fallback;
    const ring = sink?.recent?.(capacity) || [], guide = window.app.plugins.plugins['orbit-identity']?.guide?.status?.() || null;
    const dialog = [...document.querySelectorAll('.modal.orbit-guide')].some(node => node.getClientRects().length > 0);
    return { at: Date.now(), notify, guide: guide && { ...guide, dialog }, ring: ring.length, capacity, full: ring.length >= capacity, records: ring.filter(record => record.level === 'warn' || record.level === 'error') };
  }, notify, DIAGNOSTICS_RING_FALLBACK);
  const full = start.full ? ` (the ring of ${start.capacity} is full: earlier records are lost)` : '';
  say(`${tag}${host.name}: start — Notify ${start.notify}; guide ${JSON.stringify(start.guide)}; ${start.records.length} warnings or errors in ${start.ring} records${full}`);
}

async function runSide({ side, ref, scenarios }) {
  const tag = side ? `${side}: ` : '', label = side || 'after', launchedAt = Date.now();
  const sideReport = { ref: ref || null, env: null, setup: {}, teardown: [] };
  if (side) report.sides[side] = sideReport;
  report.setup = sideReport.setup;
  const hosts = {};
  let env = null;
  try {
    env = await createEnv({ devices: devicesOf(scenarios).map(name => ({ name, login: DEVICE_LOGINS[name] || name })), syncJsonFile: options.syncJson, fixture: options.fixture, from: options.from, buildRef: ref });
    sideReport.env = env.root;
    if (!side) report.env = env.root;
    const started = env.from ? `, starting on ${env.from}` : env.buildRef ? `, the build of ${env.buildRef}` : '';
    say(`${tag}Environment ${env.root} (fixture ${env.fixture}${started}; plugins ${Object.entries(env.versions).map(([id, version]) => `${id}@${version}`).join(', ')})`);
    for (const device of env.devices) hosts[device.name] = new Host(device, { shots: path.join(results, side ? `shots-${side}` : 'shots'), log: say, probe: perfRun ? PROBE_SCRIPT : '' });
    await settleAll(Object.values(hosts), host => startDevice(host, env, sideReport, tag));
    for (let round = 0; round < SETTLE_ROUNDS; round++) for (const host of Object.values(hosts)) await syncNow(host);
    await Promise.all(Object.values(hosts).map(host => recordStart(host, env, sideReport, tag)));
    const baselines = {};
    for (const host of Object.values(hosts)) baselines[host.name] = await host.captureBaseline();
    if (process.env.ORBIT_E2E_CLEAR_START === '1') for (const host of Object.values(hosts)) await host.restoreBaseline(baselines[host.name]);
    const recorder = perfRun ? createPerfRecorder({ side: label }) : null;
    const { entries, notRun } = await runScenarios(scenarios, {
      hosts, say, runSignal: runAbort.signal,
      reset: host => host.restoreBaseline(baselines[host.name]),
      context: { env, results, setup: sideReport.setup, side: label, perf: recorder },
    });
    report.scenarios.push(...entries.map(entry => (side ? { ...entry, side } : entry)));
    report.notRun.push(...notRun.map(name => (side ? `${side}: ${name}` : name)));
    if (notRun.length) say(`${tag}Not run: ${notRun.join(', ')}`);
    if (recorder) perf[label] = { ref: ref || 'this checkout', build: await buildOf(Object.values(hosts)[0]).catch(() => null), loadavg: os.loadavg(), ...recorder.toJSON() };
  } catch (error) {
    if (error instanceof LaunchFailure) {
      const names = scenarios.map(scenario => scenario.name);
      say(`${tag}Launch failed: ${error.message}. Not run: ${names.join(', ')}`);
      report.scenarios.push({ name: 'launch', title: 'Every device of the launch started', status: 'FAIL', seconds: Number(((Date.now() - launchedAt) / 1000).toFixed(1)), error: error.message,
        checks: error.problems.map(problem => ({ label: problem, ok: false, evidence: null })), notes: [], shots: [], steps: [], cleanups: [], reset: {}, ...(side ? { side } : {}) });
      report.notRun.push(...names.map(name => (side ? `${side}: ${name}` : name)));
    } else {
      say(`${tag}Harness error: ${error?.stack || error}`);
      harnessError = true;
    }
  } finally {
    for (const host of Object.values(hosts)) {
      const prefix = side ? `${side}-` : '';
      if (host.consoleErrors.length) await writeFile(path.join(results, `${prefix}${host.name}-console-errors.txt`), host.consoleErrors.join('\n')).catch(() => {});
      const result = await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false }));
      sideReport.teardown.push(result);
      report.teardown.push(side ? { ...result, side } : result);
      say(`${tag}teardown ${host.name}: ${result.how || ''} gone=${result.gone} portClosed=${result.portClosed}${result.error ? ` ${result.error}` : ''}`);
      await copyFile(host.device.log, path.join(results, `${prefix}${host.name}-obsidian.log`)).catch(() => {});
    }
    if (env && options.keep) say(`${tag}Kept environment ${env.root}`);
    else if (env) await destroyEnv(env.root).catch(error => say(`${tag}Could not remove ${env.root}: ${error.message}`));
  }
}

for (const launch of launchesOf(chosen, options)) {
  if (runAbort.signal.aborted) break;
  await runSide(launch);
}

if (perfRun) {
  const budgets = JSON.parse(await readFile(path.join(here, 'perf-budget.json'), 'utf8'));
  const rows = comparePerf({ before: perf.before || null, after: perf.after || null, budgets });
  say('Perf (median unless the metric names another statistic):');
  for (const line of perfTable(rows)) say(`  ${line}`);
  await writeFile(path.join(results, 'perf.json'), `${JSON.stringify({ machine: machineInfo(), sides: perf, rows, caveats: PERF_CAVEATS }, null, 2)}\n`);
  const failing = rows.filter(row => row.verdict === 'fail');
  report.scenarios.push({
    name: 'perf-budgets', title: 'Budgets and regressions of the perf scenarios', status: failing.length ? 'FAIL' : 'PASS', seconds: 0, error: null,
    checks: rows.filter(row => row.verdict !== 'n/a').map(row => ({ label: `${row.metric} (${row.stat})`, ok: row.verdict !== 'fail', evidence: JSON.stringify({ before: row.before, after: row.after, budget: row.budget, reason: row.reason }) })),
    notes: [], shots: [], steps: [], cleanups: [], reset: {},
  });
}
if (broken.length && !options.names.length) {
  for (const module of broken) report.scenarios.push({ name: module.file, title: 'A scenario module that did not load', status: 'FAIL', seconds: 0, error: module.error, checks: [], notes: [], shots: [], steps: [], cleanups: [], reset: {} });
}

const statuses = report.scenarios.map(scenario => scenario.status);
const teardownVerified = report.teardown.every(result => result.gone && result.portClosed);
if (!teardownVerified) say('Teardown could not verify every instance is gone.');
const exitCode = exitCodeOf({ statuses, teardownVerified, harnessError, signal: interrupt.received() });
report.summary = Object.fromEntries(['PASS', 'FAIL', 'BLOCKED'].map(status => [status, statuses.filter(value => value === status).length]));
await writeFile(path.join(results, 'results.json'), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(path.join(results, 'run.log'), `${lines.join('\n')}\n`);
if (options.keepResults) {
  const removed = await pruneResults(resultsRoot, options.keepResults, { current: stamp });
  if (removed.length) console.log(`Removed ${removed.length} older result folders (--keep-results ${options.keepResults}).`);
}
console.log(`\n${report.scenarios.map(scenario => `${scenario.status.padEnd(7)} ${scenario.side ? `${scenario.side}: ` : ''}${scenario.name}`).join('\n')}\nResults: ${results}`);
interrupt.finished();
process.exit(exitCode);
