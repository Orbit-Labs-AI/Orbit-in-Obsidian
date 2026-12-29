import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { startMockGitHub } from './mock-github.mjs';
import { buildPlugins } from './env.mjs';
import { Host } from './host.mjs';
import { liftAccessRules, reloadPlugins, waitForPanes } from './lib.mjs';

const TOKEN = 'harness-token';
const pageHost = () => ({ eval: async (fn, ...args) => fn(...args) });
const saved = { window: globalThis.window, document: globalThis.document };

afterEach(() => {
  globalThis.window = saved.window;
  globalThis.document = saved.document;
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function fakePluginManager({ installed, enabled = installed, trusted = true, fetchMs = 20 }) {
  const loads = {}, overlaps = {}, inFlight = {}, failures = [], views = new Set(), gates = {};
  const manifestOf = id => ({ id, version: '1.0.0', dir: `.obsidian/plugins/${id}` });
  const plugins = {
    enabledPlugins: new Set(enabled), manifests: Object.fromEntries(installed.map(id => [id, manifestOf(id)])), plugins: {}, loadingPluginId: null, trusted,
    isEnabled() { return this.trusted; },
    async setEnable(on) { this.trusted = on; if (on) for (const id of [...this.enabledPlugins]) await this.enablePlugin(id); },
    async loadManifests() { const fresh = this.manifests = {}; for (const id of installed) { await pause(1); fresh[id] = manifestOf(id); } },
    async loadPlugin(id) {
      if (!this.isEnabled()) return undefined;
      if (this.plugins[id]) return this.plugins[id];
      if (!this.manifests[id]) return null;
      loads[id] = (loads[id] || 0) + 1;
      inFlight[id] = (inFlight[id] || 0) + 1;
      if (inFlight[id] > 1) overlaps[id] = (overlaps[id] || 0) + 1;
      try { await (gates[id] || pause(fetchMs)); } finally { inFlight[id] -= 1; }
      const plugin = {
        _loaded: false,
        async load() { this._loaded = true; if (views.has(id)) throw new Error(`Attempting to register an existing view type "${id}"`); views.add(id); },
        unload() { this._loaded = false; views.delete(id); },
      };
      this.plugins[id] = plugin;
      await plugin.load();
      return plugin;
    },
    async enablePlugin(id) {
      if (!this.manifests[id]) return false;
      try { this.loadingPluginId = id; await this.loadPlugin(id); this.loadingPluginId = null; }
      catch (error) { this.loadingPluginId = null; failures.push(`Plugin failure: ${id} ${error}`); return false; }
      return true;
    },
    async enablePluginAndSave(id) { if (!(await this.enablePlugin(id))) return false; this.enabledPlugins.add(id); return true; },
    async disablePlugin(id) { const plugin = this.plugins[id]; if (plugin) { plugin.unload(); delete this.plugins[id]; } },
  };
  const hold = (id, ms) => { let release; gates[id] = new Promise(resolve => { release = resolve; }); setTimeout(() => { delete gates[id]; release(); }, ms); };
  return { plugins, loads, overlaps, failures, hold };
}

function fakeVault(manager, { trust = false, trustLabel = 'Trust author and enable plugins', modalClass = 'mod-trust-folder', keepModalOpen = false } = {}) {
  const screen = { trust, settings: false };
  const cancel = { textContent: 'Browse vault in Restricted Mode', classList: { contains: name => name === 'mod-cancel' }, click() {} };
  const enable = {
    textContent: trustLabel,
    classList: { contains: () => false },
    click() {
      if (keepModalOpen) {
        void manager.plugins.setEnable(true);
        return;
      }
      void (async () => {
        await manager.plugins.setEnable(true);
        screen.settings = true;
        screen.trust = false;
      })();
    },
  };
  const modal = {
    classList: { contains: name => name === modalClass },
    querySelectorAll: selector => (selector === 'button' ? [cancel, enable] : []),
  };
  globalThis.document = {
    querySelectorAll: selector => (selector === '.modal-container .modal' && screen.trust ? [modal] : []),
  };
  globalThis.window = { app: { plugins: manager.plugins, setting: { close() { screen.settings = false; } } } };
  const host = Object.create(Host.prototype);
  host.device = { name: 'bob1' };
  host.eval = async (fn, ...args) => fn(...args);
  return { host, screen };
}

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

describe('choosing the vault window', () => {
  it('opens and reattaches to the app when a popout with the same title comes first', async () => {
    const host = new Host({ name: 'restart', vault: 'vault-orbit' });
    const title = 'Sample list - vault-orbit - Obsidian';
    const targets = [
      { type: 'page', title, url: 'about:blank' },
      { type: 'page', title: 'Different vault', url: 'app://obsidian.md/index.html' },
      { type: 'page', title, url: 'app://obsidian.md/index.html' },
    ];
    const attached = [];
    host.targets = async () => targets;
    host.attach = async target => { attached.push(target.url); };
    host.waitFor = async () => {};
    await host.openVault();
    await host.reattach();
    assert.deepEqual(attached, [targets[2].url, targets[2].url]);
    targets.pop();
    await assert.rejects(host.reattach(), /vault window not found/);
  });
});

describe('ending the Obsidian of a device', () => {
  it('a host whose launch was refused because the profile is in use leaves the processes of that profile alone', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'orbit-e2e-harness-')), userdata = path.join(folder, 'userdata');
    const other = spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)', '--', `--user-data-dir=${userdata}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await once(other.stdout, 'data');
      const host = new Host({ name: 'second', home: folder, userdata, vault: folder, port: 1, log: path.join(folder, 'log') });
      await assert.rejects(host.launch(), /already running/);
      assert.deepEqual(await host.quit(), { name: 'second', pid: 0, how: 'none', gone: true, portClosed: true });
      assert.deepEqual([other.exitCode, other.signalCode], [null, null]);
    } finally {
      other.kill('SIGKILL');
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('a host whose launch was refused because the debugging port is in use leaves the foreign listener alone', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'orbit-e2e-harness-')), userdata = path.join(folder, 'userdata');
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      const host = new Host({ name: 'port-blocked', home: folder, userdata, vault: folder, port, log: path.join(folder, 'log') });
      await assert.rejects(host.launch(), /already in use/);
      assert.deepEqual(await host.quit(), { name: 'port-blocked', pid: 0, how: 'none', gone: true, portClosed: true });
      assert.equal(server.listening, true);
    } finally {
      await new Promise(resolve => server.close(resolve));
      await rm(folder, { recursive: true, force: true });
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

  it('waits for a plugin that is still loading and enables only the plugins a scenario turned off', async () => {
    const device = fakeDevice({ width: 300 });
    device.overlay.open = false;
    const manager = fakePluginManager({ installed: ['x', 'y', 'z'] });
    globalThis.window.app.plugins = manager.plugins;
    for (const id of ['y', 'z']) await manager.plugins.enablePlugin(id);
    await manager.plugins.disablePlugin('y');
    manager.hold('x', 300);
    const loading = manager.plugins.enablePlugin('x');
    const changed = await device.host.restoreBaseline({ dark: false, left: null, right: null, plugins: ['x', 'y', 'z'], viewport: { width: 1200, height: 800 } });
    await loading;
    assert.deepEqual(manager.loads, { x: 1, y: 2, z: 1 });
    assert.deepEqual(manager.failures, []);
    assert.ok(changed.includes('enabled y') && !changed.includes('enabled x'), changed.join('; '));
  });
});

describe('starting the plugins of a device', () => {
  it('waits for the plugins that Obsidian loads after the trust dialog, enables only the others, and loads each plugin once', async () => {
    const manager = fakePluginManager({ installed: ['a', 'b', 'c', 'd', 'e'], enabled: ['a', 'b', 'c', 'd'], trusted: false });
    const { host, screen } = fakeVault(manager, { trust: true });
    manager.hold('c', 1200);
    const result = await host.enablePlugins(['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(manager.loads, { a: 1, b: 1, c: 1, d: 1, e: 1 });
    assert.deepEqual(manager.overlaps, {});
    assert.deepEqual(manager.failures, []);
    assert.deepEqual(result.enabled, ['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(result.missing, []);
    assert.equal(result.trusted, true);
    assert.equal(screen.settings, false);
  });

  it('clicks the Simplified Chinese trust button and leaves no dialog covering the page', async () => {
    const manager = fakePluginManager({ installed: ['orbit'], enabled: ['orbit'], trusted: false });
    const { host, screen } = fakeVault(manager, { trust: true, trustLabel: '信任仓库作者并启用插件', modalClass: 'mod-trust-folder' });
    const result = await host.enablePlugins(['orbit'], { timeout: 3000 });
    assert.equal(result.trusted, true);
    assert.equal(screen.trust, false);
    assert.equal(manager.plugins.isEnabled(), true);
    assert.deepEqual(result.enabled, ['orbit']);
    assert.deepEqual(result.errors, {});
    assert.equal(screen.settings, false);
  });

  it('refuses to hand the walk a trust dialog that stayed open after enabling plugins', async () => {
    const manager = fakePluginManager({ installed: ['a'], enabled: ['a'], trusted: false });
    const { host, screen } = fakeVault(manager, { trust: true, keepModalOpen: true });
    await assert.rejects(host.enablePlugins(['a'], { timeout: 250 }), /Trust dialog is still open/);
    assert.equal(screen.trust, true);
  });

  it('lists a plugin that Obsidian has not loaded within the wait as missing, and never loads it a second time', async () => {
    const manager = fakePluginManager({ installed: ['a', 'slow'] });
    const { host } = fakeVault(manager);
    manager.hold('slow', 1500);
    const startup = (async () => { for (const id of ['a', 'slow']) await manager.plugins.enablePlugin(id); })();
    const result = await host.enablePlugins(['a', 'slow'], { timeout: 300 });
    assert.deepEqual(result.missing, ['slow']);
    assert.equal(result.settled, false);
    await startup;
    assert.deepEqual(manager.loads, { a: 1, slow: 1 });
    assert.deepEqual(manager.failures, []);
  });

  it('reloading plugins waits for a reload that Orbit Sync has in flight, and never loads a plugin twice at once', async () => {
    const manager = fakePluginManager({ installed: ['x', 'w'] });
    const { host } = fakeVault(manager);
    for (const id of ['x', 'w']) await manager.plugins.enablePlugin(id);
    await manager.plugins.disablePlugin('x');
    manager.hold('x', 300);
    const syncing = manager.plugins.enablePlugin('x');
    const loaded = await reloadPlugins(host, ['x', 'w']);
    await syncing;
    assert.deepEqual(loaded, ['x', 'w']);
    assert.deepEqual(manager.overlaps, {});
    assert.deepEqual(manager.failures, []);
    assert.deepEqual(manager.loads, { x: 3, w: 2 });
  });
});
