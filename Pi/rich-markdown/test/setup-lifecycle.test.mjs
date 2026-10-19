import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { sdk, sdkFile, tui } from './host.mjs';

const { createJiti } = createRequire(sdkFile('index.js'))('jiti');
const SUCCESS = { code: 0, killed: false };
const CANCELLED = { code: -1, killed: true };

// Real factory and shared offer logic; only detection, process execution and the
// renderer adapter are doubles. The SDK/TUI below are the actual host exports.
// Recorded events exercise the shutdown/start boundary, not Pi's reload dispatcher
// (covered by integration.test.mjs). No source rewriting or production test hooks.
async function harness(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rich-markdown-setup-lifecycle-')));
  const profile = join(base, 'agent');
  const cwd = join(base, 'project');
  mkdirSync(profile, { mode: 0o700 });
  mkdirSync(cwd, { mode: 0o700 });
  const files = {
    'settings.json': JSON.stringify({ terminal: { showImages: false } }) + '\n',
    'rich-markdown.json': JSON.stringify({ enabled: true, math: 'auto', prompt: true }) + '\n',
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(profile, name), content, { mode: 0o600 });
  const previous = { PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, PI_OFFLINE: process.env.PI_OFFLINE };
  process.env.PI_CODING_AGENT_DIR = profile;
  process.env.PI_OFFLINE = '1';

  const handlers = new Map();
  const commands = new Map();
  const releases = [];
  const pending = [];
  const f = {
    idle: true, reports: [], inspections: 0, dialogs: [], jobs: [], notifications: [], order: [],
    adapters: 0, disposed: 0,
    recipe: { command: join(base, 'not executable', 'brew'), args: ['install', '--cask', 'ghostty'] },
  };
  f.available = () => ({ platform: 'darwin', terminals: [], usingCapableTerminal: false,
    brew: f.recipe.command, install: structuredClone(f.recipe),
    reason: 'Synthetic Homebrew is available.', guidance: ['Synthetic manual guidance.'] });
  f.installed = () => ({ platform: 'darwin', usingCapableTerminal: false,
    terminals: [{ name: 'Ghostty', path: join(base, 'not executable', 'ghostty') }],
    reason: 'Synthetic Ghostty is installed.', guidance: ['Open the terminal yourself.'] });
  f.gate = fallback => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    releases.push(() => resolve(fallback));
    return { promise, resolve, reject };
  };
  f.context = (name = 'original', mode = 'tui') => ({
    cwd, mode, isIdle: () => f.idle, isProjectTrusted: () => false,
    ui: {
      notify(message, level) { f.order.push('notify'); f.notifications.push({ name, message, level }); },
      confirm(title, message) {
        const reply = f.gate(false);
        f.order.push('confirm');
        f.dialogs.push({ name, title, message, reply });
        return reply.promise;
      },
      getEditorText() { return ''; },
      setWidget(_key, factory) { factory({ invalidate() {}, requestRender() {} }); },
    },
  });
  f.emit = async (type, ctx, reason = 'quit') => {
    const handler = handlers.get(type);
    assert.equal(typeof handler, 'function', `Missing ${type} handler`);
    await handler({ type, ...(type === 'session_shutdown' ? { reason } : {}) }, ctx);
  };
  f.start = ctx => f.emit('session_start', ctx);
  f.shutdown = (reason = 'quit') => f.emit('session_shutdown', undefined, reason);
  f.command = (ctx, args = 'setup install') => {
    const job = commands.get('rich-markdown').handler(args, ctx);
    pending.push(job);
    void job.catch(() => {}); // Assertions still await the original promise.
    return job;
  };
  t.after(async () => {
    try {
      const shutdown = handlers.has('session_shutdown') ? f.shutdown() : Promise.resolve();
      for (const release of releases) release();
      const settled = await Promise.allSettled([...pending, shutdown]);
      for (const result of settled) assert.equal(result.status, 'fulfilled', result.reason?.stack);
      assert.deepEqual(readdirSync(profile).sort(), Object.keys(files).sort(), 'No registrations or extra profile files');
      for (const [name, content] of Object.entries(files)) assert.equal(readFileSync(join(profile, name), 'utf8'), content);
      assert.deepEqual(readdirSync(cwd), [], 'No project settings or installation files');
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
      rmSync(base, { recursive: true, force: true });
    }
  });

  const inspection = { inspectTerminalSetup: async () => {
    f.order.push('inspect');
    f.inspections++;
    assert.ok(f.reports.length, 'Unexpected setup inspection');
    return structuredClone(await f.reports.shift());
  } };
  const processModule = { runInstallCommand(command, args, options) {
    const completion = f.gate(CANCELLED);
    const job = { command, args: [...args], options, completion, aborts: 0 };
    f.order.push('run');
    f.jobs.push(job);
    assert.ok(options.signal instanceof AbortSignal, 'The real command must pass its controller to the process');
    assert.equal(options.signal.aborted, false, 'No process may start after cancellation');
    options.signal.addEventListener('abort', () => { job.aborts++; }, { once: true });
    // Aborting deliberately does not settle this promise: shutdown must await
    // process completion, not merely send the cancellation signal and return.
    return completion.promise;
  } };
  const adapter = { installAdapter() {
    f.adapters++;
    return { transform: text => text, invalidate() {}, clearDraft() {}, useDraft() {}, dispose() { f.disposed++; } };
  } };
  const jiti = createJiti(import.meta.url, {
    fsCache: false, moduleCache: false, tryNative: false,
    virtualModules: {
      '@earendil-works/pi-coding-agent': sdk, '@earendil-works/pi-tui': tui,
      './src/setup.ts': inspection, './setup.ts': inspection,
      './src/install-process.ts': processModule, './install-process.ts': processModule,
      './src/adapter.ts': adapter,
    },
  });
  const factory = await jiti.import(new URL('../index.ts', import.meta.url).href, { default: true });
  assert.equal(typeof factory, 'function');
  factory({
    on(event, handler) { assert.equal(handlers.has(event), false); handlers.set(event, handler); },
    registerCommand(name, command) { assert.equal(commands.has(name), false); commands.set(name, command); },
    registerShortcut(key, shortcut) {
      assert.ok(['ctrl+alt+i', 'ctrl+alt+v'].includes(key));
      assert.equal(typeof shortcut.handler, 'function');
    },
    registerMarkdownTransformer() {}, registerEntryRenderer() {},
  });
  assert.ok(commands.has('rich-markdown'));
  assert.equal(f.adapters, 0, 'Factory must not install the renderer');
  assert.deepEqual(f.order, [], 'Factory must not inspect, prompt, notify or install');
  return f;
}

function noInstallation(f) {
  assert.equal(f.inspections, 0);
  assert.deepEqual(f.dialogs, []);
  assert.deepEqual(f.jobs, []);
}

async function duplicate(f, ctx) {
  const before = [f.inspections, f.dialogs.length, f.jobs.length, f.notifications.length];
  await f.command(ctx);
  assert.deepEqual([f.inspections, f.dialogs.length, f.jobs.length, f.notifications.length],
    [before[0], before[1], before[2], before[3] + 1]);
  assert.equal(f.notifications.at(-1).level, 'warning');
  assert.match(f.notifications.at(-1).message, /Wait until Pi is idle and any previous setup has finished/u);
}

test('real factory/startup and non-TUI commands never inspect, prompt or install', { timeout: 10_000 }, async t => {
  const f = await harness(t);
  noInstallation(f);
  for (const mode of ['rpc', 'json', 'print']) {
    const ctx = f.context(mode, mode);
    await f.start(ctx);
    await f.command(ctx);
    assert.equal(f.adapters, 0);
    noInstallation(f);
    assert.equal(f.notifications.at(-1).level, 'info');
    assert.match(f.notifications.at(-1).message, /TUI-only/u);
  }
  const ctx = f.context();
  const before = f.notifications.length;
  await f.start(ctx);
  await turn();
  assert.equal(f.adapters, 1, 'TUI startup must actually reach the adapter, not silently fail');
  assert.equal(f.notifications.length, before);
  noInstallation(f);
  f.idle = false;
  await duplicate(f, ctx);
  noInstallation(f);
});

test('approved real command rechecks, runs once, verifies success and releases the duplicate guard', { timeout: 10_000 }, async t => {
  const f = await harness(t);
  const ctx = f.context();
  await f.start(ctx);
  f.reports.push(f.available(), f.available(), f.installed());
  const command = f.command(ctx);
  await turn();
  assert.equal(f.dialogs.length, 1);
  assert.equal(f.jobs.length, 0, 'Consent must precede process creation');
  assert.equal(f.inspections, 1);
  assert.deepEqual(f.notifications, []);
  assert.equal(f.dialogs[0].title, 'Install optional Ghostty with Homebrew?');
  assert.ok(f.dialogs[0].message.startsWith(`'${f.recipe.command}' 'install' '--cask' 'ghostty'\n\n`));
  assert.match(f.dialogs[0].message, /downloads an external application/u);
  assert.match(f.dialogs[0].message, /Decline to keep text math/u);
  await duplicate(f, ctx);
  f.dialogs[0].reply.resolve(true);
  await turn();
  assert.equal(f.jobs.length, 1);
  const job = f.jobs[0];
  assert.equal(job.command, f.recipe.command);
  assert.deepEqual(job.args, f.recipe.args);
  assert.equal(f.inspections, 2, 'Use the genuine shared consent-time reinspection');
  assert.match(f.notifications.at(-1).message, /Installing Ghostty/u);
  assert.equal(f.notifications.at(-1).level, 'info');
  await duplicate(f, ctx);
  job.completion.resolve(SUCCESS);
  await command;
  assert.equal(job.aborts, 0);
  assert.equal(f.inspections, 3);
  assert.match(f.notifications.at(-1).message, /Ghostty is installed.*pi --continue/u);
  assert.match(f.notifications.at(-1).message, /settings were not changed/u);
  assert.equal(f.notifications.at(-1).level, 'info');
  assert.deepEqual(f.order, ['inspect', 'confirm', 'notify', 'inspect', 'notify', 'run', 'notify', 'inspect', 'notify']);
  f.reports.push(f.installed());
  await f.command(ctx);
  assert.equal(f.inspections, 4, 'A finished command must release its guard');
  assert.equal(f.dialogs.length, 1);
  assert.equal(f.jobs.length, 1);
});

for (const reason of ['quit', 'reload']) {
  test(`${reason} shutdown aborts and awaits the active process without a late completion notice`, { timeout: 10_000 }, async t => {
    const f = await harness(t);
    const ctx = f.context();
    await f.start(ctx);
    f.reports.push(f.available(), f.available());
    const command = f.command(ctx);
    await turn();
    f.dialogs[0].reply.resolve(true);
    await turn();
    assert.equal(f.jobs.length, 1);
    await duplicate(f, ctx);
    const job = f.jobs[0];
    const notifications = [...f.notifications];
    let stopped = false;
    const shutdown = f.shutdown(reason).then(() => { stopped = true; });
    await turn();
    assert.equal(job.options.signal.aborted, true);
    assert.equal(job.aborts, 1);
    assert.equal(stopped, false, 'Sending abort is not process completion');
    assert.equal(f.disposed, 0, 'Renderer disposal must wait for the active process');
    assert.deepEqual(f.notifications, notifications);
    // Even a zero exit racing with abort must not be verified or reported as success.
    job.completion.resolve(SUCCESS);
    await Promise.all([command, shutdown]);
    assert.equal(stopped, true);
    assert.equal(f.disposed, 1);
    assert.equal(f.inspections, 2);
    assert.equal(f.dialogs.length, 1);
    assert.equal(f.jobs.length, 1);
    assert.deepEqual(f.notifications, notifications);
    await f.shutdown(reason);
    assert.equal(job.aborts, 1, 'Repeated shutdown is idempotent');
    assert.equal(f.disposed, 1);
  });
}

test('shutdown while consent is pending completes without installing or notifying after late approval', { timeout: 10_000 }, async t => {
  const f = await harness(t);
  const ctx = f.context();
  await f.start(ctx);
  f.reports.push(f.available());
  const command = f.command(ctx);
  await turn();
  assert.equal(f.dialogs.length, 1);
  await duplicate(f, ctx);
  const notifications = [...f.notifications];
  await f.shutdown(); // Must not wait for a UI dialog that shutdown has removed.
  assert.equal(f.disposed, 1);
  f.dialogs[0].reply.resolve(true);
  await command;
  assert.equal(f.inspections, 1);
  assert.equal(f.jobs.length, 0);
  assert.deepEqual(f.notifications, notifications);
});

for (const outcome of ['approve', 'reject']) {
  test(`late dialog ${outcome} after restart cannot install, notify or clear the new command's guard`, { timeout: 10_000 }, async t => {
    const f = await harness(t);
    const old = f.context();
    await f.start(old);
    f.reports.push(f.available());
    const oldCommand = f.command(old);
    await turn();
    assert.equal(f.dialogs.length, 1);
    await f.shutdown('reload');
    // Restart the retained factory too: stopped is now false, so the old owner
    // must be rejected by its generation, not only by the stopped flag.
    const fresh = f.context('restarted');
    await f.start(fresh);
    f.reports.push(f.available(), f.available(), f.installed());
    const newCommand = f.command(fresh);
    await turn();
    assert.equal(f.dialogs.length, 2);
    assert.equal(f.dialogs[1].name, 'restarted');
    assert.equal(f.jobs.length, 0);
    const notifications = [...f.notifications];
    if (outcome === 'approve') f.dialogs[0].reply.resolve(true);
    else f.dialogs[0].reply.reject(new Error('Synthetic dialog closed by reload'));
    await oldCommand;
    assert.equal(f.inspections, 2);
    assert.equal(f.jobs.length, 0);
    assert.deepEqual(f.notifications, notifications);
    await duplicate(f, fresh); // Old finally must not clear the new controller.
    f.dialogs[1].reply.resolve(true);
    await turn();
    assert.equal(f.jobs.length, 1);
    assert.equal(f.jobs[0].options.signal.aborted, false);
    f.jobs[0].completion.resolve(SUCCESS);
    await newCommand;
    assert.equal(f.inspections, 4);
    assert.equal(f.dialogs.length, 2);
    assert.match(f.notifications.at(-1).message, /Ghostty is installed/u);
    assert.ok(f.notifications.every(item => item.name === 'restarted'));
  });
}

test('post-process inspection from an old generation cannot announce success after restart', { timeout: 10_000 }, async t => {
  const f = await harness(t);
  const ctx = f.context();
  await f.start(ctx);
  const verification = f.gate(f.installed());
  f.reports.push(f.available(), f.available(), verification.promise);
  const command = f.command(ctx);
  await turn();
  f.dialogs[0].reply.resolve(true);
  await turn();
  assert.equal(f.jobs.length, 1);
  f.jobs[0].completion.resolve(SUCCESS);
  await turn();
  assert.equal(f.inspections, 3, 'Pause in the shared installer verification, after the process exits');
  const notifications = [...f.notifications];
  await f.shutdown('reload');
  await f.start(f.context('restarted'));
  verification.resolve(f.installed());
  await command;
  assert.deepEqual(f.notifications, notifications, 'Generation guard must suppress an otherwise successful stale result');
  assert.equal(f.jobs.length, 1);
  assert.equal(f.dialogs.length, 1);
});
