import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { declarationPaths, discoverHost, PI_VERSION, resolveTranslatorCard } from '../scripts/host-discovery.mjs';
import { SUPPORTED_PI_VERSIONS } from '../src/compatibility.ts';

const SDK = '@earendil-works/pi-coding-agent';
const TUI = '@earendil-works/pi-tui';
const write = (path, content) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); };

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rich-markdown-host-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, options: { env: {}, home: join(root, 'home'), from: pathToFileURL(join(root, 'project/scripts/check.mjs')) } };
}

function makePackage(root, name, version = PI_VERSION) {
  write(join(root, 'package.json'), JSON.stringify({ name, version, type: 'module',
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } }));
  // Discovery must inspect paths/metadata only, never execute a host or launcher.
  const entry = join(root, 'dist/index.js');
  write(entry, 'throw new Error("A discovery fixture must not be imported");\n');
  write(join(root, 'dist/index.d.ts'), 'export {};\n');
  return entry;
}

function install(root, version = PI_VERSION) {
  return {
    sdkPath: makePackage(join(root, 'node_modules', SDK), SDK, version),
    tuiPath: makePackage(join(root, 'node_modules', TUI), TUI, version),
  };
}

function managed(home, version = PI_VERSION) {
  const root = join(home, '.pi/agent/install');
  write(join(root, 'current-version'), `${version}\n`);
  return install(join(root, 'releases', version), version);
}

function directoryLink(target, link) {
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

function hostFailure(fn, pattern) {
  assert.throws(fn, error => {
    assert.match(error.message, pattern);
    assert.match(error.message, /Install Pi 1\.3\.0 or 1\.4\.0/);
    assert.match(error.message, /PI_SDK_PATH.*dist\/index\.js/);
    assert.match(error.message, /not skipped/);
    return true;
  });
}

test('PI_SDK_PATH takes precedence and resolves a nested TUI from the selected SDK', t => {
  const { root, options } = fixture(t);
  managed(options.home, '1.3.1');
  install(join(root, 'project'), '1.3.1');
  const sdkRoot = join(root, 'selected install', SDK);
  const sdkPath = makePackage(sdkRoot, SDK);
  const tuiPath = makePackage(join(sdkRoot, 'node_modules', TUI), TUI);
  assert.deepEqual(discoverHost({ ...options, env: { PI_SDK_PATH: sdkPath } }), { sdkPath, tuiPath });
});

test('SDK overrides support relative paths, file URLs, tilde paths, spaces, and URL metacharacters', t => {
  const { options } = fixture(t);
  const expected = install(join(options.home, 'host # with spaces'));
  for (const PI_SDK_PATH of [expected.sdkPath, relative(process.cwd(), expected.sdkPath),
    pathToFileURL(expected.sdkPath).href, '~/host # with spaces/node_modules/' + SDK + '/dist/index.js']) {
    assert.deepEqual(discoverHost({ ...options, env: { PI_SDK_PATH } }), expected);
  }
});

test('empty, missing, directory, or non-entry SDK overrides fail without falling back to a valid host', t => {
  const { root, options } = fixture(t);
  const valid = managed(options.home);
  const other = join(dirname(valid.sdkPath), 'other.js');
  write(other, 'export {};');
  for (const PI_SDK_PATH of ['', '   ', join(root, 'missing.js'), dirname(valid.sdkPath), other]) {
    hostFailure(() => discoverHost({ ...options, env: { PI_SDK_PATH } }), /empty|ENOENT|regular file|Expected/);
  }
});

for (const version of SUPPORTED_PI_VERSIONS) {
  test(`exact Pi ${version} SDK/TUI pairs are accepted without importing the host`, t => {
    const { root, options } = fixture(t);
    const host = install(join(root, 'host'), version);
    assert.deepEqual(discoverHost({ ...options, env: { PI_SDK_PATH: host.sdkPath } }), host);
  });

  test(`Pi ${version} rejects a TUI from another supported release`, t => {
    const { root, options } = fixture(t);
    const host = install(join(root, 'host'), version);
    const other = SUPPORTED_PI_VERSIONS.find(candidate => candidate !== version);
    makePackage(dirname(dirname(host.tuiPath)), TUI, other);
    hostFailure(() => discoverHost({ ...options, env: { PI_SDK_PATH: host.sdkPath } }),
      /Expected .*pi-tui exactly .* found/);
  });
}

test('SDK identity and exact version are mandatory, including patch and prerelease mismatches', t => {
  const { root, options } = fixture(t);
  for (const version of ['1.2.9', '1.3.1', '1.4.1', '1.5.0', '1.3.0-dev', '1.3.0+local', '1.4.0-dev', '1.4.0+local']) {
    const host = install(join(root, version), version);
    hostFailure(() => discoverHost({ ...options, env: { PI_SDK_PATH: host.sdkPath } }), /Expected .* exactly 1\.3\.0 or 1\.4\.0, found/);
  }
  const wrongName = makePackage(join(root, 'other-package'), 'not-pi');
  hostFailure(() => discoverHost({ ...options, env: { PI_SDK_PATH: wrongName } }), /Expected package .*pi-coding-agent/);
});

test('the active managed release is discovered without assuming the checkout lives under ~/.pi', t => {
  const { options } = fixture(t);
  const expected = managed(options.home);
  assert.deepEqual(discoverHost(options), expected);
});

test('a custom agent directory is searched before the default managed install', t => {
  const { options } = fixture(t);
  managed(options.home, '1.3.1');
  const agent = join(options.home, 'custom agent');
  write(join(agent, 'install/current-version'), PI_VERSION);
  const expected = install(join(agent, 'install/releases', PI_VERSION));
  assert.deepEqual(discoverHost({ ...options, env: { PI_CODING_AGENT_DIR: '~/custom agent' } }), expected);
  // A separate config profile need not contain the host installation itself.
  const fallback = managed(options.home);
  assert.deepEqual(discoverHost({ ...options, env: { PI_CODING_AGENT_DIR: join(agent, 'empty') } }), fallback);
});

test('malformed, incomplete, or incompatible active installs fail rather than selecting a different host', t => {
  const { root, options } = fixture(t);
  install(join(root, 'project'));
  const installRoot = join(options.home, '.pi/agent/install');
  for (const version of ['', '../escape', 'not-a-version']) {
    write(join(installRoot, 'current-version'), version);
    hostFailure(() => discoverHost(options), /Invalid Pi release marker/);
  }
  write(join(installRoot, 'current-version'), PI_VERSION);
  hostFailure(() => discoverHost(options), /ENOENT/);
  managed(options.home, '1.3.1');
  hostFailure(() => discoverHost(options), /exactly 1\.3\.0 or 1\.4\.0, found 1\.3\.1/);
});

test('local import-only SDK packages are discovered using Node module search roots', t => {
  const { root, options } = fixture(t);
  const expected = install(join(root, 'project'));
  assert.deepEqual(discoverHost(options), expected);
});

test('symlinked pnpm-style SDK and TUI packages resolve to one real host installation', t => {
  const { root, options } = fixture(t);
  const sdkRoot = join(root, 'store/sdk/node_modules', SDK);
  const tuiRoot = join(root, 'store/tui/node_modules', TUI);
  const sdkPath = makePackage(sdkRoot, SDK);
  const tuiPath = makePackage(tuiRoot, TUI);
  directoryLink(sdkRoot, join(root, 'project/node_modules', SDK));
  directoryLink(tuiRoot, join(root, 'store/sdk/node_modules', TUI));
  makePackage(join(root, 'project/node_modules', TUI), TUI, '1.3.1');
  assert.deepEqual(discoverHost(options), { sdkPath, tuiPath });
  assert.deepEqual(declarationPaths(discoverHost(options)), {
    [SDK]: [sdkPath.replace(/\.js$/, '.d.ts')], [TUI]: [tuiPath.replace(/\.js$/, '.d.ts')],
  });
});

test('global Pi launcher symlinks and command shims are inspected without running them', t => {
  const { root, options } = fixture(t);
  const expected = install(join(root, 'global'));
  const cli = join(dirname(expected.sdkPath), 'bundle/cli.js');
  write(cli, 'throw new Error("Do not execute a Pi launcher during discovery");');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(cli, join(bin, 'pi'), 'file');
  assert.deepEqual(discoverHost({ ...options, env: { PATH: bin } }), expected);
  const shim = join(root, 'global/pi');
  write(shim, 'throw new Error("Do not execute a Pi command shim during discovery");');
  assert.deepEqual(discoverHost({ ...options, env: { PATH: dirname(shim) } }), expected);
});

test('missing SDK, missing TUI, and mismatched TUI versions fail with setup guidance', t => {
  const { root, options } = fixture(t);
  hostFailure(() => discoverHost(options), /Pi SDK not found/);
  const sdkRoot = join(root, 'host', SDK);
  const sdkPath = makePackage(sdkRoot, SDK);
  // A TUI in the checkout must not hide a broken host installation.
  makePackage(join(root, 'project/node_modules', TUI), TUI);
  const selected = { ...options, env: { PI_SDK_PATH: sdkPath } };
  hostFailure(() => discoverHost(selected), /Cannot resolve .*pi-tui/);
  makePackage(join(sdkRoot, 'node_modules', TUI), TUI, '1.3.1');
  hostFailure(() => discoverHost(selected), /Expected .*pi-tui exactly 1\.4\.0, found 1\.3\.1/);
});

test('missing or malformed SDK package metadata is not treated as an optional host', t => {
  const { root, options } = fixture(t);
  const expected = install(join(root, 'host'));
  const manifest = join(dirname(dirname(expected.sdkPath)), 'package.json');
  rmSync(manifest);
  const selected = { ...options, env: { PI_SDK_PATH: expected.sdkPath } };
  hostFailure(() => discoverHost(selected), /package\.json/);
  write(manifest, '{');
  hostFailure(() => discoverHost(selected), /JSON|property name/);
});

test('typecheck declarations are derived from the selected SDK and missing files fail clearly', t => {
  const { root } = fixture(t);
  const host = install(join(root, 'host'));
  const expected = { [SDK]: [host.sdkPath.replace(/\.js$/, '.d.ts')], [TUI]: [host.tuiPath.replace(/\.js$/, '.d.ts')] };
  assert.deepEqual(declarationPaths(host), expected);
  rmSync(expected[TUI][0]);
  hostFailure(() => declarationPaths(host), /declaration files are missing.*index\.d\.ts/);
});

test('translator lookup uses the repository card or an explicit standalone override', t => {
  const { root, options } = fixture(t);
  const repositoryCard = pathToFileURL(join(root, 'repository/Hooks/translator/pi/card.mjs'));
  write(fileURLToPath(repositoryCard), 'export function createTranslationCard() {}');
  assert.equal(resolveTranslatorCard({ env: {}, repositoryCard }), fileURLToPath(repositoryCard));
  const standalone = join(root, 'standalone # translator/pi/card.mjs');
  write(standalone, 'export function createTranslationCard() {}');
  for (const PI_TRANSLATOR_CARD_PATH of [standalone, pathToFileURL(standalone).href, relative(process.cwd(), standalone)]) {
    assert.equal(resolveTranslatorCard({ ...options, env: { PI_TRANSLATOR_CARD_PATH }, repositoryCard }), standalone);
  }
});

test('missing translator cards and invalid overrides fail, even if the repository default exists', t => {
  const { root } = fixture(t);
  const repositoryCard = join(root, 'repository/Hooks/translator/pi/card.mjs');
  write(repositoryCard, 'export function createTranslationCard() {}');
  const assertMissing = fn => assert.throws(fn, error => {
    assert.match(error.message, /Translator card required/);
    assert.match(error.message, /Hooks\/translator\/pi\/card\.mjs/);
    assert.match(error.message, /PI_TRANSLATOR_CARD_PATH/);
    assert.match(error.message, /not skipped/);
    return true;
  });
  assertMissing(() => resolveTranslatorCard({ env: {}, repositoryCard: join(root, 'absent/card.mjs') }));
  for (const PI_TRANSLATOR_CARD_PATH of ['', join(root, 'missing.mjs'), root]) {
    assertMissing(() => resolveTranslatorCard({ env: { PI_TRANSLATOR_CARD_PATH }, repositoryCard }));
  }
});

test('typecheck and translator test helpers exit unsuccessfully for invalid explicit overrides', t => {
  const { root } = fixture(t);
  const typecheck = fileURLToPath(new URL('../scripts/typecheck.mjs', import.meta.url));
  const check = spawnSync(process.execPath, [typecheck], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PI_SDK_PATH: join(root, 'missing/index.js') },
  });
  assert.ifError(check.error);
  assert.equal(check.status, 1);
  assert.match(check.stderr, /PI_SDK_PATH.*dist\/index\.js/);
  const translator = new URL('./translator.mjs', import.meta.url).href;
  const card = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(translator)})`], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PI_TRANSLATOR_CARD_PATH: join(root, 'missing/card.mjs') },
  });
  assert.ifError(card.error);
  assert.equal(card.status, 1);
  assert.match(card.stderr, /Translator card required/);
});
