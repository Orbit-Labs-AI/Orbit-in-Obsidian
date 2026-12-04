import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Blocked } from './lib.mjs';
import { Aborted, createScope, scopedSleep, assertActive } from './scope.mjs';
import { SIGNAL_NUMBERS } from './host.mjs';

export const SCENARIO_TIMEOUT_MS = 600000;
export const SCENARIO_GRACE_MS = 30000;
export const INTERRUPT_GRACE_MS = 5000;
export const CLEANUP_DEADLINE_MS = 30000;
export const SIGNAL_TEARDOWN_DEADLINE_MS = 20000;
export const EVIDENCE_PRINT_CHARS = 400;
export const FIXTURES = Object.freeze(['classic', 'teamhub']);
export const DEVICE_ORDER = Object.freeze(['maint', 'bob1', 'bob2']);
export const DEVICE_LOGINS = Object.freeze({ maint: 'maint', bob1: 'bob', bob2: 'bob' });
export const EXIT_PASSED = 0;
export const EXIT_FAILED = 1;
export const EXIT_BLOCKED = 2;
export const EXIT_USAGE = 2;
export const RUN_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
const SCENARIO_NAME = /^[a-z0-9][a-z0-9-]*$/;
const BOOLEAN_FIELDS = Object.freeze(['upgrade', 'perf', 'alone']);

export const USAGE = [
  'Usage: node e2e/run.mjs [options] [scenario …]',
  '',
  'Runs end-to-end scenarios in a fresh isolated environment with one isolated Obsidian per device.',
  'Without a scenario name: every scenario of the chosen fixture except smoke and the perf scenarios.',
  '',
  'Options:',
  '  --list                 the scenarios, with the environment each one needs',
  '  --fixture <name>       classic (default) or teamhub',
  '  --from <ref>           start the vault on that commit\'s build and run the upgrade scenarios',
  '  --compare <ref>        run the perf scenarios on that commit\'s build, then on this checkout, and compare (fixture teamhub unless given)',
  '  --sync-json <file>     use a copy of another sync.json (its maintainers become maint)',
  '  --keep                 keep the environment folder',
  '  --keep-results <n>     keep only the newest n result folders',
  '  --help                 this text',
  '',
  'Exit code: 0 all passed, 1 a failure or an unverified teardown, 2 only blocked scenarios or a usage error, 128 + n after signal n.',
].join('\n');

export function parseArguments(argv) {
  const args = [...argv];
  const flag = name => { const index = args.indexOf(name); if (index < 0) return false; args.splice(index, 1); return true; };
  const option = name => { const index = args.indexOf(name); if (index < 0) return null; const value = args[index + 1]; args.splice(index, 2); return value ?? null; };
  const help = flag('--help') || flag('-h');
  const keep = flag('--keep'), list = flag('--list');
  const syncJson = option('--sync-json'), fixture = option('--fixture'), from = option('--from'), compare = option('--compare'), keepResults = option('--keep-results');
  return {
    help, keep, list, syncJson, from, compare,
    fixture: fixture || (compare ? 'teamhub' : 'classic'),
    keepResults: keepResults === null ? null : Number(keepResults),
    names: args.filter(arg => !arg.startsWith('-')),
    unknownFlags: args.filter(arg => arg.startsWith('-')),
  };
}

export function argumentProblems(options) {
  const problems = [];
  if (options.unknownFlags.length) problems.push(`Unknown option: ${options.unknownFlags.join(', ')}.`);
  if (!FIXTURES.includes(options.fixture)) problems.push(`Unknown fixture ${options.fixture}: use ${FIXTURES.join(' or ')}.`);
  if (options.keepResults !== null && !(Number.isInteger(options.keepResults) && options.keepResults >= 1)) problems.push('--keep-results needs a whole number of at least 1.');
  if (options.from && options.compare) problems.push('--from and --compare cannot be combined.');
  return problems;
}

export function scenarioProblems(scenario) {
  if (!scenario || typeof scenario !== 'object') return ['no default export of a scenario object'];
  const problems = [];
  if (typeof scenario.name !== 'string' || !SCENARIO_NAME.test(scenario.name)) problems.push('name');
  if (typeof scenario.title !== 'string' || !scenario.title.trim()) problems.push('title');
  if (!Array.isArray(scenario.devices) || !scenario.devices.length || scenario.devices.some(device => typeof device !== 'string' || !device)) problems.push('devices');
  if (scenario.fixture !== undefined && !FIXTURES.includes(scenario.fixture)) problems.push('fixture');
  if (scenario.timeout !== undefined && !(Number.isFinite(scenario.timeout) && scenario.timeout > 0)) problems.push('timeout');
  for (const field of BOOLEAN_FIELDS) if (scenario[field] !== undefined && typeof scenario[field] !== 'boolean') problems.push(field);
  if (typeof scenario.run !== 'function') problems.push('run');
  return problems;
}

export async function loadScenarios(folder, { load = file => import(pathToFileURL(file).href) } = {}) {
  const files = (await readdir(folder)).filter(name => name.endsWith('.mjs')).sort();
  const scenarios = [], broken = [];
  for (const file of files) {
    try {
      const scenario = (await load(path.join(folder, file)))?.default;
      const problems = scenarioProblems(scenario);
      if (problems.length) broken.push({ file, error: `not a valid scenario (${problems.join(', ')})` });
      else if (scenarios.some(other => other.name === scenario.name)) broken.push({ file, error: `a second scenario named ${scenario.name}` });
      else scenarios.push(scenario);
    } catch (error) {
      broken.push({ file, error: error?.message || String(error) });
    }
  }
  return { scenarios, broken };
}

export function fitsEnvironment(scenario, { fixture = 'classic', from = null, compare = null } = {}) {
  return (scenario.fixture || 'classic') === fixture && Boolean(scenario.upgrade) === Boolean(from) && (!compare || Boolean(scenario.perf));
}

export function chooseScenarios(all, { names = [], fixture = 'classic', from = null, compare = null } = {}) {
  if (from && compare) return { error: '--from and --compare cannot be combined.', code: EXIT_USAGE };
  const unknown = names.filter(name => !all.some(scenario => scenario.name === name));
  if (unknown.length) return { error: `Unknown scenario: ${unknown.join(', ')}. Use --list.`, code: EXIT_USAGE };
  const environment = { fixture, from, compare };
  const misfit = names.filter(name => !fitsEnvironment(all.find(scenario => scenario.name === name), environment));
  if (misfit.length) {
    const described = [`fixture ${fixture}`, from && `from ${from}`, compare && `compare ${compare}`].filter(Boolean).join(', ');
    return { error: `Not for this environment (${described}): ${misfit.join(', ')}. Use --list.`, code: EXIT_USAGE };
  }
  const chosen = names.length
    ? all.filter(scenario => names.includes(scenario.name))
    : all.filter(scenario => scenario.name !== 'smoke' && (Boolean(compare) || !scenario.perf) && fitsEnvironment(scenario, environment));
  if (!chosen.length) return { error: 'No scenario for this environment. Use --list.', code: EXIT_USAGE };
  const alone = chosen.filter(scenario => scenario.alone);
  if (alone.length && chosen.length > 1) return { error: `${alone.map(scenario => scenario.name).join(', ')} must run alone: name it without other scenarios.`, code: EXIT_USAGE };
  return { chosen };
}

export function environmentOf(scenario) {
  return [scenario.fixture || 'classic', scenario.upgrade && 'upgrade', scenario.perf && 'perf'].filter(Boolean).join(',');
}

export function devicesOf(chosen) {
  const rank = name => DEVICE_ORDER.indexOf(name) + 1 || DEVICE_ORDER.length + 1;
  return [...new Set(chosen.flatMap(scenario => scenario.devices))].sort((a, b) => rank(a) - rank(b));
}

export function launchesOf(chosen, { from = null, compare = null } = {}) {
  if (compare) return [{ side: 'before', ref: compare, scenarios: chosen }, { side: 'after', ref: null, scenarios: chosen }];
  if (from) return chosen.map(scenario => ({ side: null, ref: null, scenarios: [scenario] }));
  return [{ side: null, ref: null, scenarios: chosen }];
}

export const PLUGIN_FAILURE = /^Plugin failure: (\S+)\s+([^\n]*)/;

export class LaunchFailure extends Error {
  constructor(problems) {
    super(problems.join('; '));
    this.name = 'LaunchFailure';
    this.problems = problems;
  }
}

export function pluginFailures(errors = []) {
  return errors.flatMap(text => {
    const match = PLUGIN_FAILURE.exec(String(text));
    return match ? [{ id: match[1], message: match[2].trim() }] : [];
  });
}

export function startProblems(name, { errors = [], notify = null, waitedMs = 0 } = {}) {
  const problems = pluginFailures(errors).map(({ id, message }) => `${name}: Plugin failure in ${id}: ${message}`);
  if (notify === 'not cycled') problems.push(`${name}: Notify not cycled ${Math.round(waitedMs / 1000)} s after the start`);
  return problems;
}

export function exitCodeOf({ statuses = [], teardownVerified = true, harnessError = false, signal = null } = {}) {
  if (signal) return 128 + (SIGNAL_NUMBERS[signal] || 0);
  if (harnessError || !teardownVerified || statuses.includes('FAIL')) return EXIT_FAILED;
  return statuses.includes('BLOCKED') ? EXIT_BLOCKED : EXIT_PASSED;
}

export async function settleAll(items, task) {
  const outcomes = await Promise.allSettled(items.map(item => task(item)));
  const failure = outcomes.find(outcome => outcome.status === 'rejected');
  if (failure) throw failure.reason;
  return outcomes.map(outcome => outcome.value);
}

export function createInterruptHandler({ abort, emergencyKill, exit, say = () => {}, deadlineMs = SIGNAL_TEARDOWN_DEADLINE_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let received = null, timer = null;
  const handler = signal => {
    const code = 128 + (SIGNAL_NUMBERS[signal] || 0);
    if (received) {
      say(`${signal} again: the instances are killed now.`);
      emergencyKill();
      exit(code);
      return;
    }
    received = signal;
    say(`${signal}: the run stops; teardown has ${deadlineMs} ms.`);
    abort(signal);
    timer = setTimer(() => {
      say(`Teardown did not finish within ${deadlineMs} ms after ${signal}: the instances are killed.`);
      emergencyKill();
      exit(code);
    }, deadlineMs);
    timer?.unref?.();
  };
  handler.received = () => received;
  handler.finished = () => { if (timer) clearTimer(timer); timer = null; };
  return handler;
}

export async function pruneResults(root, keep, { current = null } = {}) {
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return []; }
  const runs = entries.filter(entry => entry.isDirectory() && RUN_STAMP.test(entry.name)).map(entry => entry.name).sort();
  const removed = runs.slice(0, Math.max(0, runs.length - keep)).filter(name => name !== current);
  for (const name of removed) await rm(path.join(root, name), { recursive: true, force: true });
  return removed;
}

const REAL_TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: handle => clearTimeout(handle) });

function timer(ms, timers) {
  let handle = null;
  const promise = new Promise(resolve => { handle = timers.set(resolve, ms); });
  return { promise, cancel: () => timers.clear(handle) };
}

function abortWatch(signal) {
  if (!signal) return { promise: new Promise(() => {}), cancel: () => {} };
  if (signal.aborted) return { promise: Promise.resolve(), cancel: () => {} };
  let listener = null;
  const promise = new Promise(resolve => { listener = () => resolve(); signal.addEventListener('abort', listener, { once: true }); });
  return { promise, cancel: () => signal.removeEventListener('abort', listener) };
}

const textOf = evidence => (typeof evidence === 'string' ? evidence : JSON.stringify(evidence));

export async function runScenario(scenario, {
  hosts = {}, say = () => {}, context = {}, reset = null, runSignal = null,
  timeoutMs = scenario.timeout || SCENARIO_TIMEOUT_MS, graceMs = SCENARIO_GRACE_MS, interruptGraceMs = INTERRUPT_GRACE_MS,
  cleanupDeadlineMs = CLEANUP_DEADLINE_MS, now = Date.now, timers = REAL_TIMERS,
} = {}) {
  const scope = createScope(scenario.name);
  const checks = [], notes = [], shots = [], steps = [], cleanups = [], cleanupResults = [], resets = {};
  const used = scenario.devices.filter(name => hosts[name]);
  const errorsAtStart = Object.fromEntries(Object.entries(hosts).map(([name, host]) => [name, host.consoleErrors?.length || 0]));
  const ctx = {
    ...context, hosts, say, signal: scope.signal, sleep: scopedSleep,
    device: name => context.env?.devices?.find(device => device.name === name),
    check(label, ok, evidence = '') {
      assertActive();
      checks.push({ label, ok: Boolean(ok), evidence: textOf(evidence) });
      say(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${evidence !== '' ? ` — ${String(textOf(evidence)).slice(0, EVIDENCE_PRINT_CHARS)}` : ''}`);
      return Boolean(ok);
    },
    require(ok, reason) { if (!ok) throw new Blocked(reason); },
    note(text) { assertActive(); notes.push(text); say(`  · ${text}`); },
    async shot(host, name) {
      assertActive();
      const file = await host.screenshot(`${scenario.name}-${host.name}-${name}`);
      if (file) shots.push(file);
      return file;
    },
    defer(cleanup) {
      if (typeof cleanup !== 'function') throw new TypeError('ctx.defer needs a function.');
      cleanups.push(cleanup);
    },
    async step(title, fn) {
      assertActive();
      const startedAt = now();
      say(`  ▸ ${title}`);
      try {
        const value = await fn();
        steps.push({ title, startedAt, ms: now() - startedAt, ok: true });
        return value;
      } catch (error) {
        steps.push({ title, startedAt, ms: now() - startedAt, ok: false, error: error?.message || String(error) });
        throw error;
      }
    },
    consoleErrors(host, pattern = null) {
      const since = (host.consoleErrors || []).slice(errorsAtStart[host.name] || 0);
      return pattern ? since.filter(text => pattern.test(text)) : since;
    },
  };
  say(`▶ ${scenario.name}: ${scenario.title}`);
  const started = now();
  const running = scope.run(() => Promise.resolve().then(() => scenario.run(ctx)));
  const outcome = running.then(() => ({ settled: true, error: null }), error => ({ settled: true, error }));
  const limit = timer(timeoutMs, timers), interrupt = abortWatch(runSignal);
  let result = await Promise.race([outcome, limit.promise.then(() => ({ settled: false, why: `timed out after ${timeoutMs} ms` })),
    interrupt.promise.then(() => ({ settled: false, interrupted: true, why: `stopped by ${runSignal?.reason?.message || runSignal?.reason || 'an interrupt'}` }))]);
  limit.cancel();
  interrupt.cancel();
  let stopRun = false;
  if (!result.settled) {
    scope.stop(new Aborted(`${scenario.name} ${result.why}`));
    const waitMs = result.interrupted ? interruptGraceMs : graceMs;
    const grace = timer(waitMs, timers);
    const late = await Promise.race([outcome, grace.promise.then(() => null)]);
    grace.cancel();
    stopRun = !late;
    result = { settled: Boolean(late), error: new Error(late ? result.why : `${result.why} and still ran ${waitMs} ms after it was told to stop: the run stops here`) };
  }
  let status = 'PASS', error = null;
  if (result.error instanceof Blocked) {
    status = checks.some(check => !check.ok) ? 'FAIL' : 'BLOCKED';
    error = `blocked: ${result.error.message}`;
  } else if (result.error) {
    status = 'FAIL';
    error = result.error?.stack || String(result.error);
  } else if (!checks.length) {
    status = 'FAIL';
    error = 'no checks recorded';
  } else if (checks.some(check => !check.ok)) {
    status = 'FAIL';
  }
  if (result.error || status === 'FAIL') for (const name of used) await ctx.shot(hosts[name], 'end').catch(() => {});
  if (!stopRun && !runSignal?.aborted) {
    for (const cleanup of cleanups.reverse()) {
      const cleanupScope = createScope(`${scenario.name}:cleanup`);
      const deadline = timer(cleanupDeadlineMs, timers);
      const done = await Promise.race([
        cleanupScope.run(() => Promise.resolve().then(cleanup)).then(() => ({ ok: true }), failure => ({ ok: false, error: failure?.message || String(failure) })),
        deadline.promise.then(() => ({ ok: false, error: `did not finish within ${cleanupDeadlineMs} ms` })),
      ]);
      deadline.cancel();
      cleanupScope.stop(new Aborted(`a cleanup of ${scenario.name} has ended`));
      cleanupResults.push(done);
      if (!done.ok) say(`  cleanup failed: ${done.error}`);
    }
    if (reset) {
      for (const name of used) {
        try {
          const changed = await reset(hosts[name]);
          if (changed?.length) { resets[name] = changed; say(`  reset ${name}: ${changed.join(', ')}`); }
        } catch (failure) {
          resets[name] = [`reset failed: ${failure?.message || failure}`];
          say(`  reset ${name} failed: ${failure?.message || failure}`);
        }
      }
    }
  }
  scope.stop(new Aborted(`${scenario.name} has ended; its late actions are refused`));
  const seconds = Number(((now() - started) / 1000).toFixed(1));
  say(`${status} ${scenario.name} (${seconds}s)${error ? ` — ${error.split('\n')[0]}` : ''}`);
  return { entry: { name: scenario.name, title: scenario.title, status, seconds, error, checks, notes, shots, steps, cleanups: cleanupResults, reset: resets }, stopRun };
}

export async function runScenarios(chosen, options = {}) {
  const entries = [], notRun = [];
  for (const [index, scenario] of chosen.entries()) {
    if (options.runSignal?.aborted) { notRun.push(...chosen.slice(index).map(item => item.name)); break; }
    const { entry, stopRun } = await runScenario(scenario, options);
    entries.push(entry);
    if (stopRun) { notRun.push(...chosen.slice(index + 1).map(item => item.name)); break; }
  }
  return { entries, notRun };
}
