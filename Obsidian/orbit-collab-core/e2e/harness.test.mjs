import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startMockGitHub } from './mock-github.mjs';
import { buildPlugins } from './env.mjs';
import { Host } from './host.mjs';
import { liftAccessRules, waitForPanes } from './lib.mjs';

const TOKEN = 'harness-token';
const pageHost = () => ({ eval: async (fn, ...args) => fn(...args) });
const saved = { window: globalThis.window, document: globalThis.document };

afterEach(() => {
  globalThis.window = saved.window;
  globalThis.document = saved.document;
});

describe('the GitHub stand-in, as the redrawn Orbit Projects reads it', () => {
  const call = async (mock, route, headers = {}) => {
    const answer = await fetch(`${mock.url}${route}`, { headers: { authorization: `Bearer ${TOKEN}`, ...headers } });
    const text = await answer.text();
    return { status: answer.status, headers: answer.headers, body: text ? JSON.parse(text) : null };
  };

  it('answers a branch with its head commit, and a repeated read with its validator with 304', async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      const branch = await call(mock, '/repos/acme/widgets/branches/main');
      assert.equal(branch.status, 200);
      assert.equal(branch.body.name, 'main');
      assert.equal(branch.body.commit.sha, 'c'.repeat(40));
      const again = await call(mock, '/repos/acme/widgets/branches/main', { 'if-none-match': branch.headers.get('etag') });
      assert.equal(again.status, 304);
      assert.equal((await call(mock, '/repos/acme/widgets/branches/gone')).status, 404);
    } finally {
      await mock.close();
    }
  });

  it('lists the branches whose names start with a prefix, so publishing picks a free branch name in one request', async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      mock.state.refs['docs/说明-20261122'] = 'd'.repeat(40);
      mock.state.refs['docs/说明-20261122-2'] = 'e'.repeat(40);
      const prefix = ['docs', '说明-20261122'].map(encodeURIComponent).join('/');
      const taken = await call(mock, `/repos/acme/widgets/git/matching-refs/heads/${prefix}`);
      assert.equal(taken.status, 200);
      assert.deepEqual(taken.body.map(entry => entry.ref), ['refs/heads/docs/说明-20261122', 'refs/heads/docs/说明-20261122-2']);
      assert.deepEqual((await call(mock, '/repos/acme/widgets/git/matching-refs/heads/none')).body, []);
    } finally {
      await mock.close();
    }
  });
});

describe('building the plugins of a tree', () => {
  it('copies a plugin of the table in plugins.mjs that the tree\'s builder did not build, and skips a folder the tree does not have', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'orbit-e2e-harness-test-'));
    try {
      const source = path.join(root, 'Obsidian'), out = path.join(root, 'build');
      await mkdir(path.join(source, 'orbit-collab-core'), { recursive: true });
      await writeFile(path.join(source, 'orbit-collab-core', 'build.mjs'), [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "import path from 'node:path';",
        "const out = process.argv[process.argv.indexOf('--out') + 1], folder = path.join(out, 'orbit-identity');",
        'mkdirSync(folder, { recursive: true });',
        "for (const name of ['main.js', 'styles.css']) writeFileSync(path.join(folder, name), '');",
        "writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ id: 'orbit-identity', version: '1.0.0' }));",
      ].join('\n'));
      const split = path.join(source, 'split-explorer');
      await mkdir(split, { recursive: true });
      await writeFile(path.join(split, 'main.js'), '');
      await writeFile(path.join(split, 'styles.css'), '');
      await writeFile(path.join(split, 'manifest.json'), JSON.stringify({ id: 'orbit-split-explorer', version: '2.0.0' }));
      const built = await buildPlugins(out, { source, current: false });
      assert.deepEqual(built.plugins, ['orbit-identity', 'orbit-split-explorer']);
      assert.deepEqual(built.versions, { 'orbit-identity': '1.0.0', 'orbit-split-explorer': '2.0.0' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('shared steps of the scenarios', () => {
  it('lifting access rules removes each path, then turns enforcement off, also when one removal fails', async () => {
    const calls = [];
    const access = {
      remove: async rule => { calls.push(['remove', rule]); if (rule === 'b/') throw new Error('no such rule'); },
      setEnforce: async value => { calls.push(['enforce', value]); },
    };
    globalThis.window = { app: { plugins: { plugins: { 'orbit-identity': { api: { access } } } } } };
    assert.equal(await liftAccessRules(pageHost(), ['a/', 'b/']), true);
    assert.deepEqual(calls, [['remove', 'a/'], ['remove', 'b/'], ['enforce', false]]);
    globalThis.window = { app: { plugins: { plugins: {} } } };
    assert.equal(await liftAccessRules(pageHost(), ['a/']), false);
  });

  it('waiting for the panes ends when every pane type has a leaf, and answers false when one never opens', async () => {
    const leaves = { middle: [{}], agent: [] };
    globalThis.window = { app: { workspace: { getLeavesOfType: type => leaves[type] || [] } } };
    const host = { waitFor: async (fn, args) => { if (fn(...args)) return true; throw new Error('timed out'); } };
    assert.equal(await waitForPanes(host, ['middle']), true);
    assert.equal(await waitForPanes(host, ['middle', 'agent']), false);
  });
});

describe('the device reset between scenarios', () => {
  function fakeDevice({ width, size = undefined }) {
    const overlay = { open: true, getClientRects() { return this.open ? [{}] : []; } };
    const stack = [{ close: reason => { overlay.open = false; overlay.reason = reason; } }];
    const classes = new Set(['theme-light']);
    const sized = [];
    const leftSplit = {
      collapsed: false, size,
      containerEl: { getBoundingClientRect: () => ({ width }) },
      setSize(next) { sized.push(next); width = next; },
      collapse() { this.collapsed = true; }, expand() { this.collapsed = false; },
    };
    globalThis.document = {
      body: { classList: { contains: name => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } },
      querySelectorAll: selector => (selector.includes('modal-close-button') ? [] : overlay.open ? [overlay] : []),
      [Symbol.for('orbit.overlays.v1')]: { stack },
    };
    globalThis.window = { innerWidth: 1200, innerHeight: 800, app: { workspace: { leftSplit, rightSplit: null }, plugins: { plugins: { 'orbit-identity': {} } } } };
    const host = Object.create(Host.prototype);
    host.cdp = { send: async () => ({}) };
    host.eval = async (fn, ...args) => fn(...args);
    host.key = async () => {};
    return { host, overlay, sized, setWidth: next => { width = next; } };
  }

  it('closes a kit overlay that Escape left open through the overlay registry, and reports it', async () => {
    const { host, overlay } = fakeDevice({ width: 300 });
    const changed = await host.restoreBaseline(null);
    assert.equal(overlay.open, false);
    assert.equal(overlay.reason, 'unload');
    assert.ok(changed.includes('closed what Escape left open (1 kit overlays, 0 dialogs)'), changed.join('; '));
  });

  it('puts a sidebar back to its width, read from its box when Obsidian keeps no size', async () => {
    const device = fakeDevice({ width: 300 });
    device.overlay.open = false;
    const baseline = await device.host.captureBaseline();
    assert.equal(baseline.left.size, 300);
    device.setWidth(250);
    const changed = await device.host.restoreBaseline(baseline);
    assert.deepEqual(device.sized, [300]);
    assert.ok(changed.includes('left sidebar width 300'), changed.join('; '));
  });
});
