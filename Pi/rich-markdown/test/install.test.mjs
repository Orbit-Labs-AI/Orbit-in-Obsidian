import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync,
  realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import {
  bundleFiles, bundleMatches, findNpm, install, missingDependencies, parseOptions, parseSettings,
  registerPackage, richRegistrations, supportedNode,
} from '../scripts/install.mjs';

import { PI_VERSION, HOST_VERSION_LABELS } from './host-versions.mjs';

const NAME = 'fhgs-pi-rich-markdown';
const VERSION = '0.0.5';
const NPM_ARGS = ['ci', '--omit=dev', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund'];
const SUCCESS = { code: 0, killed: false };
const write = (path, content) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, content, { mode: 0o600 });
};
const writeJSON = (path, value) => write(path, JSON.stringify(value, null, 2) + '\n');
const readJSON = path => JSON.parse(readFileSync(path, 'utf8'));

// Compare contents, permissions and links, not read access times. Never follow a fixture symlink.
function snapshot(root) {
  const entries = [];
  function visit(path) {
    const stat = lstatSync(path);
    entries.push([relative(root, path), stat.mode & 0o777,
      stat.isSymbolicLink() ? ['link', readlinkSync(path)] : stat.isDirectory() ? ['directory'] :
        stat.isFile() ? ['file', readFileSync(path).toString('hex')] : ['special', stat.mode]]);
    if (stat.isDirectory()) for (const name of readdirSync(path).sort()) visit(join(path, name));
  }
  visit(root);
  return entries;
}

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rich-markdown-install-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'checkout/Pi/rich-markdown');
  const home = join(base, 'home');
  const agentDir = join(home, '.pi/agent');
  const target = join(base, 'stable copy');
  const settingsPath = join(agentDir, 'settings.json');
  const sdkPath = join(base, 'dummy-host/dist/index.js');
  const brew = join(base, 'dummy tools/brew');
  const manifest = {
    name: NAME, version: VERSION, private: true, type: 'module', license: 'MIT',
    engines: { node: '>=22.19.0' }, pi: { extensions: ['./index.ts'] },
    dependencies: { '@resvg/resvg-js': '2.6.2', entities: '8.1.0' },
    peerDependencies: { '@earendil-works/pi-coding-agent': '*', '@earendil-works/pi-tui': '*' },
    devDependencies: { typescript: '5.9.3' },
  };
  const native = `node_modules/@resvg/resvg-js-darwin-${process.arch}`;
  const lock = {
    name: NAME, version: VERSION, lockfileVersion: 3, requires: true,
    packages: {
      '': structuredClone(manifest),
      'node_modules/@resvg/resvg-js': {
        version: '2.6.2', optionalDependencies: { [`@resvg/resvg-js-darwin-${process.arch}`]: '2.6.2' },
      },
      'node_modules/entities': { version: '8.1.0' },
      [native]: { version: '2.6.2', optional: true, os: ['darwin'], cpu: [process.arch] },
      [`node_modules/@resvg/resvg-js-linux-${process.arch}-gnu`]: {
        version: '2.6.2', optional: true, os: ['linux'], cpu: [process.arch],
      },
      'node_modules/typescript': { version: '5.9.3', dev: true },
      'node_modules/@earendil-works/pi-coding-agent': { version: '1.3.0', peer: true },
      'node_modules/@earendil-works/pi-tui': { version: '1.3.0', peer: true },
    },
  };
  const source = {
    'package.json': JSON.stringify(manifest),
    'package-lock.json': JSON.stringify(lock),
    'index.ts': 'export default function fixture() {}\n',
    'src/math-worker.mjs': 'throw new Error("The synthetic worker must never be executed");\n',
    'src/nested/deep/fixture.mjs': 'export {};\n',
    'assets/fixture.txt': 'synthetic asset\n',
    'scripts/fixture.mjs': 'export {};\n',
    'docs/fixture.md': '# Synthetic guide\n',
    'test/fixture.test.mjs': '// Synthetic test asset, not a real test.\n',
    'README.md': '# Synthetic package\n',
    'README.zh-CN.md': '# 合成测试包\n',
    'LICENSE': 'MIT License\nSynthetic test fixture, not a distributed package.\n',
    '.gitignore': 'node_modules/\n',
  };
  for (const [name, content] of Object.entries(source)) write(join(root, name), content);
  write(sdkPath, 'throw new Error("A test must not import the dummy SDK");\n');
  writeJSON(join(dirname(sdkPath), '../package.json'), { name: '@earendil-works/pi-coding-agent', version: PI_VERSION });
  write(join(dirname(sdkPath), 'core/settings-manager.js'), 'throw new Error("Use injected storage");\n');
  const available = {
    platform: 'darwin', terminals: [], usingCapableTerminal: false, brew,
    reason: 'Synthetic Homebrew is available.', guidance: ['Synthetic manual guidance.'],
    install: { command: brew, args: ['install', '--cask', 'ghostty'] },
  };
  const installed = {
    ...available, install: undefined, reason: 'Ghostty is already installed.',
    terminals: [{ name: 'Ghostty', path: join(base, 'dummy tools/ghostty') }],
  };
  const calls = { host: [], inspect: 0, confirm: [], run: [], locks: 0, writes: 0, log: [], order: [] };
  const f = { base, root, home, agentDir, target, settingsPath, sdkPath, brew, manifest, lock,
    native, source, available, installed, calls, answers: [], reports: [available] };
  f.settings = value => writeJSON(settingsPath, value);
  f.seedCopy = () => {
    for (const name of Object.keys(source)) write(join(target, name), readFileSync(join(root, name)));
  };
  f.seedDependencies = (directory = target, platform = 'darwin') => {
    for (const [name, entry] of Object.entries(lock.packages)) {
      const nativeMatch = name.startsWith(`node_modules/@resvg/resvg-js-${platform}-${process.arch}`);
      if (name && !entry.dev && !entry.peer && (!entry.optional || nativeMatch)) {
        writeJSON(join(directory, name, 'package.json'), { name: name.slice('node_modules/'.length), version: entry.version });
      }
    }
  };
  // This serial fixture implements the storage callback contract, not Pi's OS file-lock machinery.
  const storage = {
    withLock(scope, update) {
      assert.equal(scope, 'global');
      calls.locks++;
      calls.order.push('lock');
      f.beforeLock?.();
      const raw = existsSync(settingsPath) ? readFileSync(settingsPath, 'utf8') : undefined;
      const next = update(raw);
      if (next !== undefined) {
        assert.equal(typeof next, 'string');
        write(settingsPath, next);
        calls.writes++;
      }
    },
  };
  const env = { HOME: home, PI_CODING_AGENT_DIR: agentDir, PI_SDK_PATH: sdkPath, PATH: '' };
  f.npm = async () => { f.seedDependencies(); return SUCCESS; };
  f.smoke = async () => SUCCESS;
  f.terminal = async () => SUCCESS;
  f.dependencies = {
    root, home, env, platform: 'darwin', storage, npm: 'npm',
    host(options) {
      calls.host.push(options);
      assert.deepEqual(options, { env, home, from: pathToFileURL(join(root, 'package.json')).href });
      return { sdkPath }; // No host discovery, SDK import, or real personal settings.
    },
    inspect: async () => {
      calls.inspect++;
      return structuredClone(f.reports.length > 1 ? f.reports.shift() : f.reports[0]);
    },
    confirm: async question => {
      calls.confirm.push(question);
      assert.ok(f.answers.length, 'Unexpected consent prompt');
      return f.answers.shift();
    },
    run: async (command, args, options = {}) => {
      calls.run.push({ command, args: [...args], options });
      if (command === 'npm') {
        calls.order.push('npm');
        assert.deepEqual(args, NPM_ARGS);
        assert.equal(options.cwd, target);
        assert.equal(options.env, env);
        return f.npm();
      }
      if (command === process.execPath) {
        calls.order.push('smoke');
        assert.deepEqual(args.slice(0, 2), ['--input-type=module', '-e']);
        assert.match(args[2], /math-worker\.mjs/u);
        assert.match(args[2], /source:'x\^2'/u);
        assert.equal(args.length, 3);
        assert.equal(options.cwd, target);
        assert.equal(options.env, env);
        assert.equal(options.timeout, 30_000);
        return f.smoke();
      }
      assert.equal(command, brew, 'An unexpected command must never be executed');
      calls.order.push('terminal');
      assert.deepEqual(args, ['install', '--cask', 'ghostty']);
      return f.terminal();
    },
    log: message => calls.log.push(message),
  };
  f.install = (options = {}) => install({ directory: target, ...options }, f.dependencies);
  return f;
}

function noActions(f) {
  assert.deepEqual(f.calls.run, []);
  assert.deepEqual(f.calls.confirm, []);
  assert.equal(f.calls.locks, 0);
  assert.equal(f.calls.writes, 0);
}

function unchangedSettings(f, raw) {
  assert.equal(readFileSync(f.settingsPath, 'utf8'), raw);
  assert.equal(f.calls.writes, 0);
  assert.equal(existsSync(join(f.agentDir, 'backups')), false);
}

test('parseOptions keeps plugin approval separate from terminal approval', () => {
  assert.deepEqual(parseOptions([]), {});
  assert.deepEqual(parseOptions(['--yes']), { yes: true });
  assert.deepEqual(parseOptions(['--check', '--yes', '--with-ghostty', '--dir', '/a path/$literal']),
    { check: true, yes: true, ghostty: true, directory: '/a path/$literal' });
  assert.deepEqual(parseOptions(['--without-ghostty']), { withoutGhostty: true });
  for (const flag of ['--help', '-h']) assert.deepEqual(parseOptions([flag]), { help: true });
  for (const args of [['--unknown'], ['--dir'], ['--dir', '--yes'], ['--dir', ''], ['extra']]) {
    assert.throws(() => parseOptions(args), /Unknown or incomplete option/u);
  }
  for (const args of [['--with-ghostty', '--without-ghostty'], ['--without-ghostty', '--with-ghostty']]) {
    assert.throws(() => parseOptions(args), /not both/u);
  }
});

test('Node minimum accepts 22.19+ and newer majors, not older runtimes', () => {
  for (const version of ['22.19.0', '22.19.1', '22.20.0', '23.0.0', '24.0.0', '26.12.0']) {
    assert.equal(supportedNode(version), true, version);
  }
  for (const version of ['18.20.0', '20.99.0', '21.99.0', '22.0.0', '22.18.99', 'invalid']) {
    assert.equal(supportedNode(version), false, version);
  }
});

test('--check overrides all approvals without writes, commands, network, or prompts', async t => {
  const f = fixture(t);
  t.mock.method(globalThis, 'fetch', () => assert.fail('No network is permitted'));
  f.settings({ packages: ['npm:unrelated'], terminal: { showImages: false } });
  const before = snapshot(f.base);
  assert.deepEqual(await f.install(parseOptions(['--check', '--yes', '--with-ghostty'])), { status: 'checked' });
  assert.deepEqual(snapshot(f.base), before);
  noActions(f);
  assert.equal(f.calls.host.length, 1);
  assert.equal(f.calls.inspect, 1);
  assert.match(f.calls.log.join('\n'), /Check only/u);
});

test('refusing plugin consent leaves even the target and agent directories absent', async t => {
  const f = fixture(t);
  t.mock.method(globalThis, 'fetch', () => assert.fail('No network is permitted'));
  f.answers.push(false);
  const before = snapshot(f.base);
  assert.deepEqual(await f.install({ ghostty: true }), { status: 'cancelled' });
  assert.deepEqual(snapshot(f.base), before);
  assert.equal(f.calls.confirm.length, 1);
  assert.equal(f.calls.run.length, 0);
  assert.equal(f.calls.locks, 0);
  assert.equal(existsSync(f.agentDir), false);
  assert.equal(existsSync(f.target), false);
});

test('--yes alone copies and registers the plugin but never approves Ghostty', async t => {
  const f = fixture(t);
  const result = await f.install({ yes: true });
  assert.equal(result.status, 'installed');
  assert.equal(result.target, f.target);
  assert.equal(result.changed, true);
  assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock']);
  assert.deepEqual(f.calls.confirm, []);
  assert.deepEqual(readJSON(f.settingsPath), { packages: [f.target] });
  assert.match(f.calls.log.join('\n'), /Optional terminal installation skipped/u);
  assert.equal(lstatSync(f.target).mode & 0o077, 0);
  assert.equal(lstatSync(f.settingsPath).mode & 0o077, 0);
});

test('--with-ghostty gives separate, invocation-local optional consent', async t => {
  const f = fixture(t);
  f.reports = [f.available, f.available, f.available, f.installed];
  const result = await f.install({ yes: true, ghostty: true });
  assert.equal(result.status, 'installed');
  assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock', 'terminal']);
  assert.deepEqual(f.calls.confirm, []);
  assert.equal(f.calls.inspect, 4);
  assert.match(f.calls.log.join('\n'), /Ghostty is installed/u);
  assert.deepEqual(readJSON(f.settingsPath), { packages: [f.target] });
});

for (const approve of [false, true]) {
  test(`interactive optional consent ${approve ? 'approves' : 'declines'} only the terminal`, async t => {
    const f = fixture(t);
    f.answers.push(true, approve);
    if (approve) f.reports = [f.available, f.available, f.available, f.installed];
    assert.equal((await f.install()).status, 'installed');
    assert.equal(f.calls.confirm.length, 2);
    assert.match(f.calls.confirm[0], /stable copy/u);
    assert.match(f.calls.confirm[1], /optional Ghostty.*downloads an external app/u);
    assert.equal(f.calls.run.filter(call => call.command === f.brew).length, Number(approve));
    assert.deepEqual(readJSON(f.settingsPath).packages, [f.target]);
  });
}

test('--without-ghostty suppresses the optional prompt without suppressing plugin consent', async t => {
  const f = fixture(t);
  f.answers.push(true);
  await f.install({ withoutGhostty: true });
  assert.equal(f.calls.confirm.length, 1);
  assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock']);
});

for (const name of ['Ghostty', 'Kitty']) {
  test(`an already installed ${name} suppresses commands even with --with-ghostty`, async t => {
    const f = fixture(t);
    f.reports = [{ ...f.installed, terminals: [{ name, path: join(f.base, name) }] }];
    await f.install({ yes: true, ghostty: true });
    assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock']);
    assert.deepEqual(f.calls.confirm, []);
  });
}

test('a changed optional plan does not reuse consent for a different command', async t => {
  const f = fixture(t);
  f.reports = [f.available, { ...f.available, install: { command: join(f.base, 'other-brew'), args: ['install', '--cask', 'ghostty'] } }];
  await f.install({ yes: true, ghostty: true });
  assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock']);
  assert.match(f.calls.log.join('\n'), /cancelled/u);
});

test('optional terminal failure leaves a successfully verified plugin registered', async t => {
  const f = fixture(t);
  f.terminal = async () => ({ code: 1, killed: false });
  assert.equal((await f.install({ yes: true, ghostty: true })).status, 'installed');
  assert.deepEqual(readJSON(f.settingsPath).packages, [f.target]);
  assert.match(f.calls.log.join('\n'), /Ghostty installation failed/u);
});

for (const platform of ['win32', 'freebsd']) {
  test(`unsupported installer platform ${platform} fails before inspection or commands`, async t => {
    const f = fixture(t);
    f.dependencies.platform = platform;
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /macOS\/Linux only/u);
    assert.deepEqual(snapshot(f.base), before);
    assert.deepEqual(f.calls.host, []);
    assert.equal(f.calls.inspect, 0);
    noActions(f);
  });
}

for (const field of ['directory', 'agent directory']) {
  test(`unsupported ${field} paths fail without any writes or commands`, async t => {
    const f = fixture(t);
    const before = snapshot(f.base);
    for (const path of ['', '//server/share', '\\\\server\\share', 'C:\\network', '/bad\npath', '/bad\0path', '/bad\x1bpath']) {
      const options = { yes: true };
      if (field === 'directory') options.directory = path;
      else f.dependencies.env.PI_CODING_AGENT_DIR = path;
      await assert.rejects(f.install(options), /local path/u);
    }
    assert.deepEqual(snapshot(f.base), before);
    assert.equal(f.calls.inspect, 0);
    noActions(f);
  });
}

for (const kind of ['directory', 'worktree marker']) {
  test(`a synthetic Git ${kind} in a target ancestor is refused`, async t => {
    const f = fixture(t);
    const parent = join(f.base, 'git checkout');
    if (kind === 'directory') mkdirSync(join(parent, '.git'), { recursive: true });
    else write(join(parent, '.git'), 'gitdir: synthetic-only\n');
    const before = snapshot(f.base);
    await assert.rejects(f.install({ directory: join(parent, 'nested/stable'), yes: true }), /outside every Git checkout/u);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

for (const version of HOST_VERSION_LABELS) {
  test(`read-only installer reports the selected Pi ${version}, not the preferred version`, async t => {
    const f = fixture(t);
    writeJSON(join(dirname(f.sdkPath), '../package.json'), { name: '@earendil-works/pi-coding-agent', version });
    const before = snapshot(f.base);
    assert.deepEqual(await install({ check: true, directory: f.target }, f.dependencies), { status: 'checked' });
    assert.ok(f.calls.log.some(line => line.includes(`Pi SDK ${version} detected.`)));
    assert.ok(f.calls.log.some(line => line.includes('Runtime API checks and conflict detection')));
    assert.deepEqual(snapshot(f.base), before);
    assert.deepEqual(f.calls.run, []);
  });
}

for (const message of ['Pi SDK not found', 'Cannot resolve @earendil-works/pi-tui']) {
  test(`host refusal (${message}) cannot install or register anything`, async t => {
    const f = fixture(t);
    f.dependencies.host = () => { throw new Error(message); };
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), { message });
    assert.deepEqual(snapshot(f.base), before);
    assert.equal(f.calls.inspect, 0);
    noActions(f);
  });
}

for (const [label, mutate] of [
  ['package identity', f => { f.manifest.name = 'not-rich-markdown'; }],
  ['package version syntax', f => { f.manifest.version = '0.0.5-dev'; }],
  ['lockfile version', f => { f.lock.version = '0.0.4'; }],
  ['locked root version', f => { f.lock.packages[''].version = '0.0.4'; }],
  ['locked root dependencies', f => { f.lock.packages[''].dependencies.entities = '8.0.0'; }],
  ['missing root lock entry', f => { delete f.lock.packages['']; }],
]) {
  test(`source validation rejects mismatched ${label} before host discovery`, async t => {
    const f = fixture(t);
    mutate(f);
    writeJSON(join(f.root, 'package.json'), f.manifest);
    writeJSON(join(f.root, 'package-lock.json'), f.lock);
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /manifest and pinned lockfile do not match/u);
    assert.deepEqual(snapshot(f.base), before);
    assert.deepEqual(f.calls.host, []);
    noActions(f);
  });
}

for (const kind of ['incomplete', 'different']) {
  test(`an existing ${kind} source copy is never overwritten`, async t => {
    const f = fixture(t);
    f.seedCopy();
    if (kind === 'incomplete') rmSync(join(f.target, 'src/math-worker.mjs'));
    else write(join(f.target, 'src/math-worker.mjs'), 'different source that must be preserved\n');
    const before = snapshot(f.base);
    assert.equal(bundleMatches(f.target, bundleFiles(f.root)), false);
    await assert.rejects(f.install({ yes: true }), /different or incomplete source copy/u);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

for (const name of ['src', 'src/nested/deep', 'src/math-worker.mjs']) {
  for (const complete of [false, true]) {
    test(`a checkout-linked ${name} with ${complete ? 'complete' : 'missing'} dependencies is refused before commands or settings changes`, async t => {
      const f = fixture(t);
      mkdirSync(join(f.root, '../../.git'));
      f.seedCopy();
      if (complete) f.seedDependencies();
      f.settings({ packages: ['npm:unrelated'], future: 'preserve' });
      const files = bundleFiles(f.root);
      assert.equal(bundleMatches(f.target, files), true);
      const path = join(f.target, name);
      rmSync(path, { recursive: true });
      symlinkSync(join(f.root, name), path);
      const before = snapshot(f.base);
      await assert.rejects(f.install({ yes: true, ghostty: true }), /different or incomplete source copy/u);
      assert.equal(bundleMatches(f.target, files), false);
      assert.deepEqual(snapshot(f.base), before);
      assert.equal(f.calls.inspect, 0);
      noActions(f);
    });
  }
}

test('a source-directory symlink is refused even when it stays inside the target', async t => {
  const f = fixture(t);
  f.seedCopy();
  f.seedDependencies();
  const directory = join(f.target, 'src/nested/deep');
  const linked = join(f.target, 'assets/linked-source');
  write(join(linked, 'fixture.mjs'), readFileSync(join(directory, 'fixture.mjs')));
  rmSync(directory, { recursive: true });
  symlinkSync(linked, directory);
  const before = snapshot(f.base);
  await assert.rejects(f.install({ yes: true }), /different or incomplete source copy/u);
  assert.equal(bundleMatches(f.target, bundleFiles(f.root)), false);
  assert.deepEqual(snapshot(f.base), before);
  noActions(f);
});

for (const name of ['src', 'src/nested/deep', 'src/math-worker.mjs']) {
  test(`a FIFO at bundle component ${name} is refused without reading it or mutating settings`, async t => {
    const f = fixture(t);
    f.seedCopy();
    f.seedDependencies();
    f.settings({ packages: ['npm:unrelated'] });
    const path = join(f.target, name);
    rmSync(path, { recursive: true });
    execFileSync('mkfifo', [path], { timeout: 5000 });
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /different or incomplete source copy/u);
    assert.equal(bundleMatches(f.target, bundleFiles(f.root)), false);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

test('bundle paths must stay below the target without absolute or traversal components', t => {
  const f = fixture(t);
  f.seedCopy();
  const file = bundleFiles(f.root).find(item => item.name === 'index.ts');
  write(join(f.base, 'stable copy-sibling/index.ts'), readFileSync(file.from));
  const before = snapshot(f.base);
  for (const name of ['../stable copy-sibling/index.ts', relative(f.target, file.from),
    '/index.ts', './index.ts', 'src/../index.ts', 'index.ts/', '', '.']) {
    assert.equal(bundleMatches(f.target, [{ ...file, name }]), false, name);
  }
  assert.deepEqual(snapshot(f.base), before);
});

test('stable copy includes package assets and LICENSE but excludes dependencies, Git and private state', async t => {
  const f = fixture(t);
  for (const name of ['node_modules/source-only/package.json', '.git/config', '.pi/background-tasks/log.txt',
    'settings.json', 'auth.json', 'unlisted.txt']) write(join(f.root, name), 'must not be copied\n');
  const sourceBefore = snapshot(f.root);
  assert.deepEqual(bundleFiles(f.root).map(file => file.name).sort(), Object.keys(f.source).sort());
  await f.install({ yes: true });
  assert.deepEqual(snapshot(f.root), sourceBefore);
  assert.equal(bundleMatches(f.target, bundleFiles(f.root)), true);
  for (const name of Object.keys(f.source)) {
    assert.equal(readFileSync(join(f.target, name), 'utf8'), readFileSync(join(f.root, name), 'utf8'), name);
  }
  for (const name of ['node_modules/source-only', '.git', '.pi', 'settings.json', 'auth.json', 'unlisted.txt']) {
    assert.equal(existsSync(join(f.target, name)), false, name);
  }
});

test('a repository LICENSE is used when the package has no standalone LICENSE', t => {
  const f = fixture(t);
  rmSync(join(f.root, 'LICENSE'));
  const license = join(f.root, '../../LICENSE');
  write(license, 'MIT repository fixture license\n');
  const item = bundleFiles(f.root).find(file => file.name === 'LICENSE');
  assert.equal(readFileSync(item.from, 'utf8'), 'MIT repository fixture license\n');
});

test('source bundle symlinks are refused instead of copying external files', async t => {
  const f = fixture(t);
  const external = join(f.base, 'external.txt');
  write(external, 'outside the package\n');
  symlinkSync(external, join(f.root, 'src/external.txt'));
  const before = snapshot(f.base);
  await assert.rejects(f.install({ yes: true }), /symlink|special file/u);
  assert.deepEqual(snapshot(f.base), before);
  noActions(f);
});

test('matching source and pinned dependencies skip npm but still smoke-check before registration', async t => {
  const f = fixture(t);
  f.seedCopy();
  f.seedDependencies();
  const before = snapshot(f.target);
  f.npm = async () => assert.fail('Complete dependencies must not be reinstalled');
  await f.install({ yes: true });
  assert.deepEqual(f.calls.order, ['smoke', 'lock']);
  assert.deepEqual(snapshot(f.target), before);
  assert.deepEqual(readJSON(f.settingsPath).packages, [f.target]);
});

test('an unregistered matching copy can repair wrong versions and a missing native dependency', async t => {
  const f = fixture(t);
  f.seedCopy();
  f.seedDependencies();
  writeJSON(join(f.target, 'node_modules/entities/package.json'), { version: '8.0.0' });
  rmSync(join(f.target, f.native), { recursive: true });
  assert.deepEqual(missingDependencies(f.target, f.lock, 'darwin'), ['node_modules/entities', 'native Resvg rasterizer']);
  await f.install({ yes: true });
  assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock']);
  assert.deepEqual(missingDependencies(f.target, f.lock, 'darwin'), []);
});

for (const entryFile of [false, true]) {
  test(`a registered ${entryFile ? 'entry-file' : 'directory'} copy with broken dependencies is never repaired in place`, async t => {
    const f = fixture(t);
    f.seedCopy();
    f.settings({ packages: [entryFile ? join(f.target, 'index.ts') : f.target] });
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /registered installation has incomplete dependencies/u);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

test('dependency checks require exact versions and the selected platform native manifest, but not dev or peers', t => {
  const f = fixture(t);
  f.seedDependencies();
  assert.deepEqual(missingDependencies(f.target, f.lock, 'darwin'), []);
  assert.equal(existsSync(join(f.target, 'node_modules/typescript')), false);
  assert.equal(existsSync(join(f.target, 'node_modules/@earendil-works/pi-coding-agent')), false);
  assert.deepEqual(missingDependencies(f.target, f.lock, 'linux'), ['native Resvg rasterizer']);
  f.seedDependencies(f.target, 'linux');
  assert.deepEqual(missingDependencies(f.target, f.lock, 'linux'), []);
  writeJSON(join(f.target, f.native, 'package.json'), { version: '2.6.1' });
  writeJSON(join(f.target, 'node_modules/entities/package.json'), { version: '8.1.1' });
  assert.deepEqual(missingDependencies(f.target, f.lock, 'darwin'), ['node_modules/entities', 'native Resvg rasterizer']);
  write(join(f.target, 'node_modules/entities/package.json'), 'not JSON');
  assert.ok(missingDependencies(f.target, f.lock, 'darwin').includes('node_modules/entities'));
});

for (const peer of ['pi-coding-agent', 'pi-tui']) {
  test(`duplicate ${peer} in the target fails without deleting or modifying it`, async t => {
    const f = fixture(t);
    f.seedCopy();
    f.seedDependencies();
    writeJSON(join(f.target, 'node_modules/@earendil-works', peer, 'package.json'), { version: '1.3.0' });
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /duplicate Pi peers/u);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

test('lockfile dependency paths cannot escape node_modules', t => {
  const f = fixture(t);
  for (const name of ['outside', '../outside', 'node_modules/../outside', 'node_modules/./outside']) {
    const lock = structuredClone(f.lock);
    lock.packages[name] = { version: '1.0.0' };
    assert.throws(() => missingDependencies(f.target, lock, 'darwin'), /Unsupported package-lock path/u);
  }
});

for (const [label, npm] of [
  ['nonzero exit', async () => ({ code: 1, killed: false })],
  ['timeout', async () => ({ code: 0, killed: true })],
  ['spawn failure', async () => { throw new Error('synthetic spawn failure'); }],
  ['unverified success', async () => SUCCESS],
]) {
  test(`dependency ${label} never runs the smoke check or registers the copy`, async t => {
    const f = fixture(t);
    f.settings({ packages: ['npm:unrelated', `npm:${NAME}@0.0.4`], theme: 'synthetic' });
    const raw = readFileSync(f.settingsPath, 'utf8');
    f.npm = npm;
    await assert.rejects(f.install({ yes: true, ghostty: true }), /Dependency installation failed|synthetic spawn failure/u);
    assert.deepEqual(f.calls.order, ['npm']);
    assert.equal(existsSync(f.target), true, 'Retain the failed copy for inspection');
    unchangedSettings(f, raw);
  });
}

for (const [label, smoke] of [
  ['nonzero exit', async () => ({ code: 1, killed: false })],
  ['timeout', async () => ({ code: 0, killed: true })],
  ['spawn failure', async () => { throw new Error('synthetic smoke failure'); }],
]) {
  test(`rasterizer ${label} never registers an otherwise complete copy`, async t => {
    const f = fixture(t);
    f.settings({ packages: ['npm:unrelated'] });
    const raw = readFileSync(f.settingsPath, 'utf8');
    f.smoke = smoke;
    await assert.rejects(f.install({ yes: true, ghostty: true }), /rasterizer failed|synthetic smoke failure/u);
    assert.deepEqual(f.calls.order, ['npm', 'smoke']);
    unchangedSettings(f, raw);
  });
}

test('registration merges latest unrelated settings and object filters under the lock with a private exact backup', async t => {
  const f = fixture(t);
  const own = { source: `npm:${NAME}@0.0.4`, extensions: ['./index.ts', '!legacy.ts'], skills: [],
    prompts: ['+prompts/fixture.md'], themes: [], autoload: false };
  f.settings({ packages: [own, 'npm:other'], theme: 'old' });
  const unrelated = { source: 'npm:another', extensions: [], skills: ['*'] };
  const latest = { packages: [unrelated, 'npm:other', own], theme: 'new', terminal: { showImages: false },
    extensions: ['/synthetic/unrelated.ts'], futureSetting: { keep: true } };
  const raw = '\uFEFF' + JSON.stringify(latest, null, 4) + '\n';
  f.beforeLock = () => write(f.settingsPath, raw);
  const result = await f.install({ yes: true });
  assert.deepEqual(readJSON(f.settingsPath), { ...latest,
    packages: [unrelated, 'npm:other', { ...own, source: f.target }] });
  assert.equal(f.calls.locks, 1);
  assert.equal(f.calls.writes, 1);
  assert.equal(readFileSync(result.backup, 'utf8'), raw);
  assert.equal(dirname(result.backup), join(f.agentDir, 'backups'));
  assert.equal(lstatSync(result.backup).mode & 0o077, 0);
  assert.equal(lstatSync(dirname(result.backup)).mode & 0o077, 0);
  assert.equal(readdirSync(dirname(result.backup)).length, 1);
});

for (const object of [false, true]) {
  test(`identical ${object ? 'object-form' : 'string'} registration skips settings write and backup`, async t => {
    const f = fixture(t);
    f.seedCopy();
    f.seedDependencies();
    const own = object ? { source: f.target, extensions: [], skills: ['+fixture'] } : f.target;
    f.settings({ packages: ['npm:other', own], terminal: { showImages: false } });
    const before = snapshot(f.base);
    const result = await f.install({ yes: true });
    assert.equal(result.changed, false);
    assert.equal(result.backup, undefined);
    assert.deepEqual(snapshot(f.base), before);
    assert.deepEqual(f.calls.order, ['smoke', 'lock']);
    assert.equal(f.calls.writes, 0);
  });
}

test('parseSettings supports absent files and BOMs without accepting malformed package declarations', () => {
  assert.deepEqual(parseSettings(undefined), {});
  assert.deepEqual(parseSettings('\uFEFF{"packages":[],"future":true}'), { packages: [], future: true });
  for (const raw of ['{', 'null', '[]', 'false', '{"packages":{}}', '{"packages":[null]}',
    '{"packages":[{"source":7}]}', '{"packages":[[]]}', '{"packages":[false]}',
    JSON.stringify({ packages: Array(513).fill('npm:other') })]) {
    assert.throws(() => parseSettings(raw), undefined, raw);
  }
});

test('registration recognition uses exact npm identity or local manifests, including old entry-file paths', t => {
  const f = fixture(t);
  const old = join(f.agentDir, 'local/old-copy');
  writeJSON(join(old, 'package.json'), { name: NAME, version: '0.0.4' });
  write(join(old, 'index.ts'), 'export {};\n');
  const unrelated = ['npm:unrelated', `npm:${NAME}-lookalike`, 'git:example.invalid/other', 'local/missing'];
  for (const source of [`npm:${NAME}`, `npm:${NAME}@0.0.4`, old, 'local/old-copy',
    '~/.pi/agent/local/old-copy', join(old, 'index.ts'), pathToFileURL(old).href, pathToFileURL(join(old, 'index.ts')).href]) {
    const settings = { packages: [...unrelated, { source, extensions: [] }] };
    const found = richRegistrations(settings, f.agentDir, f.home);
    assert.equal(found.length, 1, source);
    assert.equal(found[0].index, unrelated.length);
    assert.deepEqual(found[0].entry, { source, extensions: [] });
  }
  assert.deepEqual(richRegistrations({ packages: unrelated }, f.agentDir, f.home), []);
});

test('registration can append to a previously absent settings file without inventing a backup', t => {
  const f = fixture(t);
  const result = registerPackage({ storage: f.dependencies.storage, target: f.target,
    agentDir: f.agentDir, home: f.home, expected: [] });
  assert.deepEqual(result, { changed: true, backup: undefined });
  assert.deepEqual(readJSON(f.settingsPath), { packages: [f.target] });
  assert.equal(existsSync(join(f.agentDir, 'backups')), false);
});

for (const [label, value] of [
  ['invalid JSON', '{'],
  ['invalid own entry', JSON.stringify({ packages: [{ source: 7 }] })],
  ['multiple own entries', JSON.stringify({ packages: [`npm:${NAME}@0.0.4`, { source: `npm:${NAME}` }] })],
]) {
  test(`${label} is refused before any copy, commands or settings write`, async t => {
    const f = fixture(t);
    write(f.settingsPath, value);
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }));
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

for (const [label, change, pattern] of [
  ['removed', () => [], /registration changed/u],
  ['replaced', () => [`npm:${NAME}@0.0.3`], /registration changed/u],
  ['filters changed', own => [{ ...own, extensions: [] }], /registration changed/u],
  ['duplicated', own => [own, `npm:${NAME}`], /Multiple personal/u],
  ['malformed', () => [{ source: 17 }], /unsupported/u],
]) {
  test(`own registration ${label} during dependency work is refused under the lock`, async t => {
    const f = fixture(t);
    const own = { source: `npm:${NAME}@0.0.4`, extensions: ['./index.ts'] };
    f.settings({ packages: [own] });
    const latest = JSON.stringify({ packages: ['npm:new-unrelated', ...change(own)], theme: 'latest' }) + '\n';
    f.beforeLock = () => write(f.settingsPath, latest);
    await assert.rejects(f.install({ yes: true }), pattern);
    assert.deepEqual(f.calls.order, ['npm', 'smoke', 'lock']);
    unchangedSettings(f, latest);
  });
}

test('a new own registration added concurrently is not silently replaced', async t => {
  const f = fixture(t);
  f.settings({ packages: ['npm:unrelated'] });
  const latest = JSON.stringify({ packages: ['npm:unrelated', `npm:${NAME}@0.0.4`] });
  f.beforeLock = () => write(f.settingsPath, latest);
  await assert.rejects(f.install({ yes: true }), /registration changed/u);
  unchangedSettings(f, latest);
});

test('npm discovery returns an executable absolute path without shell expansion', t => {
  const f = fixture(t);
  const directory = join(f.base, "package manager ' $literal");
  const npm = join(directory, 'npm');
  write(npm, 'synthetic executable, never run\n');
  chmodSync(npm, 0o700);
  assert.equal(findNpm({ PATH: `.::relative:${directory}` }), npm);
});

test('a symlinked target parent cannot bypass the Git checkout boundary', async t => {
  const f = fixture(t);
  const checkout = join(f.base, 'another checkout');
  mkdirSync(join(checkout, '.git'), { recursive: true });
  const alias = join(f.base, 'checkout alias');
  symlinkSync(checkout, alias);
  const before = snapshot(f.base);
  await assert.rejects(f.install({ yes: true, directory: join(alias, 'stable') }), /outside every Git checkout/u);
  assert.deepEqual(snapshot(f.base), before);
  noActions(f);
});

for (const existed of [false, true]) {
  test(`a safe symlinked target parent supports a ${existed ? 'matching' : 'new'} canonical copy`, async t => {
    const f = fixture(t);
    const alias = join(f.base, 'stable parent alias');
    symlinkSync(dirname(f.target), alias);
    if (existed) { f.seedCopy(); f.seedDependencies(); }
    const directory = join(alias, relative(dirname(f.target), f.target));
    const result = await f.install({ yes: true, directory });
    assert.equal(result.target, f.target);
    assert.equal(bundleMatches(directory, bundleFiles(f.root)), true);
    assert.deepEqual(readJSON(f.settingsPath).packages, [f.target]);
    assert.deepEqual(f.calls.order, existed ? ['smoke', 'lock'] : ['npm', 'smoke', 'lock']);
    assert.equal(readlinkSync(alias), dirname(f.target));
  });
}

test('linked dependencies are never repaired through an unregistered target', async t => {
  const f = fixture(t);
  f.seedCopy();
  const shared = join(f.base, 'shared dependencies');
  mkdirSync(shared);
  symlinkSync(shared, join(f.target, 'node_modules'));
  const before = snapshot(f.base);
  await assert.rejects(f.install({ yes: true }), /linked dependencies are not repaired/u);
  assert.deepEqual(snapshot(f.base), before);
  noActions(f);
});

test('source changes after approval stop installation before dependencies or registration', async t => {
  const f = fixture(t);
  f.dependencies.confirm = async () => { write(join(f.root, 'index.ts'), 'changed after plan\n'); return true; };
  await assert.rejects(f.install({ withoutGhostty: true }), /source changed/u);
  assert.deepEqual(f.calls.run, []);
  assert.equal(f.calls.writes, 0);
  assert.equal(existsSync(f.settingsPath), false);
});

test('stable source changes during the smoke check prevent registration', async t => {
  const f = fixture(t);
  f.smoke = async () => { write(join(f.target, 'index.ts'), 'changed during smoke\n'); return SUCCESS; };
  await assert.rejects(f.install({ yes: true }), /source changed during verification/u);
  assert.deepEqual(f.calls.order, ['npm', 'smoke']);
  assert.equal(existsSync(f.settingsPath), false);
});

test('cancellation during dependency work prevents the registration write', async t => {
  const f = fixture(t);
  const controller = new AbortController();
  f.dependencies.signal = controller.signal;
  f.npm = async () => { f.seedDependencies(); controller.abort(); return SUCCESS; };
  await assert.rejects(f.install({ yes: true }), /cancelled/u);
  assert.equal(f.calls.writes, 0);
  assert.equal(existsSync(f.settingsPath), false);
});

test('invalid settings do not echo private source text in the error message', () => {
  assert.throws(() => parseSettings('{SYNTHETIC_PRIVATE_SETTING'), error => {
    assert.match(error.message, /malformed/u);
    assert.doesNotMatch(error.message, /SYNTHETIC_PRIVATE_SETTING/u);
    return true;
  });
});

for (const entryFile of [false, true]) {
  test(`file URL ${entryFile ? 'entry-file' : 'directory'} registrations protect active dependencies`, async t => {
    const f = fixture(t);
    f.seedCopy();
    f.settings({ packages: [pathToFileURL(entryFile ? join(f.target, 'index.ts') : f.target).href] });
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /registered installation has incomplete dependencies/u);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

test('a file URL registration is replaced rather than adding a second package', async t => {
  const f = fixture(t);
  const old = join(f.agentDir, 'local/old copy');
  writeJSON(join(old, 'package.json'), { name: NAME, version: '0.0.4' });
  f.settings({ packages: [{ source: pathToFileURL(old).href, extensions: ['./index.ts'] }, 'npm:other'] });
  await f.install({ yes: true });
  assert.deepEqual(readJSON(f.settingsPath).packages, [{ source: f.target, extensions: ['./index.ts'] }, 'npm:other']);
});

for (const fileURL of [false, true]) {
  test(`an explicit personal extension ${fileURL ? 'file URL' : 'path'} must be migrated rather than duplicated`, async t => {
    const f = fixture(t);
    const old = join(f.agentDir, 'extensions/legacy');
    writeJSON(join(old, 'package.json'), { name: NAME, version: '0.0.4' });
    const path = join(old, 'index.ts');
    write(path, 'export {};\n');
    f.settings({ extensions: [fileURL ? pathToFileURL(path).href : path], packages: ['npm:other'] });
    const before = snapshot(f.base);
    await assert.rejects(f.install({ yes: true }), /personal extensions entry already loads Rich Markdown/u);
    assert.deepEqual(snapshot(f.base), before);
    noActions(f);
  });
}

test('an explicit extension added during installation is detected under the settings lock', async t => {
  const f = fixture(t);
  f.settings({ packages: ['npm:other'] });
  const latest = JSON.stringify({ packages: ['npm:other'], extensions: [join(f.target, 'index.ts')] });
  f.beforeLock = () => write(f.settingsPath, latest);
  await assert.rejects(f.install({ yes: true }), /personal extensions entry/u);
  unchangedSettings(f, latest);
});

test('cancellation during asynchronous host storage import does not register the package', async t => {
  const f = fixture(t);
  f.settings({ packages: ['npm:other'], future: 'preserve' });
  const raw = readFileSync(f.settingsPath, 'utf8');
  const controller = new AbortController();
  f.dependencies.signal = controller.signal;
  delete f.dependencies.storage;
  const imported = join(f.base, 'storage-import-started');
  write(join(dirname(f.sdkPath), 'core/settings-manager.js'), `
    import {writeFileSync} from 'node:fs';
    writeFileSync(${JSON.stringify(imported)}, 'started');
    await new Promise(resolve => setTimeout(resolve, 100));
    export class FileSettingsStorage {
      withLock() { throw new Error('Storage must not be used after cancellation'); }
    }
  `);
  const job = f.install({ yes: true });
  const watchdog = setTimeout(() => controller.abort(), 3000);
  try {
    const deadline = Date.now() + 2000;
    while (!existsSync(imported) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(existsSync(imported), 'Wait for the actual asynchronous import boundary');
    controller.abort();
    await assert.rejects(job, /Installer cancelled/u);
    unchangedSettings(f, raw);
  } finally { clearTimeout(watchdog); controller.abort(); await job.catch(() => {}); }
});

test('a nested destination cannot modify the source package', async t => {
  const f = fixture(t);
  const before = snapshot(f.base);
  await assert.rejects(f.install({ yes: true, directory: join(f.root, 'src/nested-copy') }), /outside the source package/u);
  assert.deepEqual(snapshot(f.base), before);
  noActions(f);
});

test('the real CLI runs through a symlink instead of silently skipping its entry point', t => {
  const f = fixture(t);
  const alias = join(f.base, 'installer alias.mjs');
  symlinkSync(fileURLToPath(new URL('../scripts/install.mjs', import.meta.url)), alias);
  const before = snapshot(f.base);
  const output = execFileSync(process.execPath, [alias, '--help'], {
    encoding: 'utf8', timeout: 5000, env: { ...process.env, ...f.dependencies.env, NODE_OPTIONS: '' },
  });
  assert.match(output, /Rich Markdown guided installer/u);
  assert.match(output, /--with-ghostty/u);
  assert.deepEqual(snapshot(f.base), before);
});

test('a package directory ending in .ts is still recognized and idempotent', t => {
  const f = fixture(t);
  const target = join(f.agentDir, 'local/package.ts');
  writeJSON(join(target, 'package.json'), { name: NAME, version: VERSION });
  f.settings({ packages: [target], unrelated: true });
  const settings = readJSON(f.settingsPath);
  const expected = richRegistrations(settings, f.agentDir, f.home);
  assert.equal(expected.length, 1);
  const before = snapshot(f.base);
  assert.deepEqual(registerPackage({ storage: f.dependencies.storage, target, agentDir: f.agentDir, home: f.home, expected }), { changed: false, backup: undefined });
  assert.deepEqual(snapshot(f.base), before);
});
