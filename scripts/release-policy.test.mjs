import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkVersion, parseVersion, releaseNotes, validateRelease, TOOLS } from './release-policy.mjs';
import { PLUGIN_FOLDER_NAMES } from '../Obsidian/orbit-collab-core/plugins.mjs';

for (const [before, after] of [['0.0.1', '0.0.2'], ['0.2.0', '0.2.1'], ['0.6.9', '0.6.10'], ['1.0.0', '1.0.1']]) {
  test(`allows the next patch ${before} -> ${after}`, () => assert.equal(checkVersion('tool', before, after), 'patch'));
}
for (const after of ['0.3.0', '1.0.0', '0.0.1', '0.2.0', '0.2.3', '0.2.1-beta.1', '0.02.1', 'v0.2.1']) {
  test(`blocks unapproved/invalid version ${after}`, () => assert.throws(() => checkVersion('tool', '0.2.0', after)));
}
test('milestones require the exact tool and version', () => {
  assert.equal(checkVersion('tool', '0.2.0', '0.3.0', ['tool-v0.3.0']), 'minor');
  assert.equal(checkVersion('tool', '0.2.0', '1.0.0', ['tool-v1.0.0']), 'major');
  assert.throws(() => checkVersion('tool', '0.2.0', '0.3.0', ['other-v0.3.0']));
  assert.throws(() => checkVersion('tool', '0.2.0', '0.3.0', ['tool-v0.4.0']));
  assert.throws(() => checkVersion('tool', '0.2.0', '0.0.1', ['tool-v0.0.1']));
  assert.throws(() => parseVersion('999999999999999999999.0.0'));
});
test('release notes need a dated, nonempty exact heading', () => {
  assert.equal(releaseNotes('## Unreleased\n\n## 0.2.1 — 2026-10-09\n\n- Change.\n\n## 0.2.0 — 2026-10-01\nOld', '0.2.1'), '- Change.');
  assert.throws(() => releaseNotes('## 0.2.1\nChange', '0.2.1'));
  assert.throws(() => releaseNotes('## 0.2.1 — 2026-10-09\n\n## Older', '0.2.1'));
});

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-release-test-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file, data) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), data); };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const tool = (name, version) => {
    const config = TOOLS[name];
    for (const manifest of config.manifests) write(`${config.directory}/${manifest}`, JSON.stringify({ version, ...(manifest === 'package-lock.json' ? { packages: { '': { version } } } : {}) }));
    for (const lang of ['', '.zh-CN']) write(`${config.directory}/CHANGELOG${lang}.md`, `## ${version} — 2026-10-09\n\n- Fixture release.\n`);
  };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
  write('README.md', 'Fixture'); tool('translator', '0.6.1');
  const base = commit();
  return { cwd, git, write, commit, tool, base, check: (options = {}) => validateRelease({ base, head: 'HEAD', branch: 'rich-markdown', ...options }, cwd) };
}

test('extracted wechat-gateway tool is no longer registered in Orbit Tools', () => {
  assert.equal(TOOLS['wechat-gateway'], undefined);
});
test('Orbit in Obsidian Team releases exactly the plugin folders of orbit-collab-core/plugins.mjs', () => {
  assert.deepEqual(Object.keys(TOOLS['orbit-collab'].plugins).sort(), PLUGIN_FOLDER_NAMES.map(folder => `Obsidian/${folder}`).sort());
});
test('Tweet Card is released with Orbit in Obsidian Team from its 0.0.4 baseline, not on its own branch', () => {
  assert.equal(TOOLS['tweet-card'], undefined);
  assert.equal(TOOLS['orbit-collab'].plugins['Obsidian/tweet-card'], '0.0.4');
});
test('Orbit in Obsidian Team has a suite version over plugin versions; Split Explorer continues from its 0.0.4 baseline', t => {
  assert.equal(TOOLS['split-explorer'], undefined);
  assert.equal(TOOLS['orbit-collab'].plugins['Obsidian/split-explorer'], '0.0.4');
  const f = fixture(t);
  const id = directory => directory === 'Obsidian/split-explorer' ? 'orbit-split-explorer' : path.basename(directory);
  const versions = { ...Object.fromEntries(Object.entries(TOOLS['orbit-collab'].plugins)), 'Obsidian/orbit-identity': '0.0.2' };
  const plugin = (directory, version, build) => {
    versions[directory] = version;
    for (const manifest of ['package.json', 'manifest.json']) f.write(`${directory}/${manifest}`, JSON.stringify({ id: id(directory), version }));
    f.write(`${directory}/main.js`, `// ${directory} build ${build}\n`);
    if (directory === 'Obsidian/orbit-identity') f.write(`${directory}/src/plugin.js`, `const BUILD = "${build}";\n`);
  };
  const suite = version => {
    f.tool('orbit-collab', version);
    const plugins = Object.fromEntries(Object.entries(versions).map(([directory, value]) => [id(directory), value]));
    f.write('Obsidian/orbit-collab-core/suite.json', JSON.stringify({ name: 'Orbit in Obsidian Team', version, date: '2026-10-09', plugins }));
  };
  for (const [directory, version] of Object.entries(versions)) plugin(directory, version, '2026.10.01');
  suite('0.0.2');
  const released = f.commit();
  plugin('Obsidian/orbit-identity', '0.0.3', '2026.10.09');
  plugin('Obsidian/split-explorer', '0.0.5', '2026.10.09');
  for (const directory of ['Obsidian/orbit-identity', 'Obsidian/split-explorer']) {
    for (const lang of ['', '.zh-CN']) f.write(`${directory}/CHANGELOG${lang}.md`, `## ${versions[directory]} — 2026-10-09\n\n- Fixture release.\n`);
  }
  suite('0.0.3');
  f.write('Obsidian/install.sh', '#!/bin/sh\n');
  for (const name of ['install.sh', 'install.ps1', 'Install-Orbit.command', 'Install-Orbit.cmd', 'editions.mjs', 'package-release.mjs']) f.write(`Obsidian/installer/${name}`, 'x\n');
  f.commit();
  const result = f.check({ base: released, branch: 'orbit-collab', tag: 'orbit-collab-v0.0.3' });
  assert.equal(result.tool, 'orbit-collab');
  assert.deepEqual(result.plugins.find(item => item.directory === 'Obsidian/split-explorer'), { directory: 'Obsidian/split-explorer', id: 'orbit-split-explorer', before: '0.0.4', version: '0.0.5' });
  assert.equal(result.suite.build, '0.0.3+2026.10.09');
  assert.equal(result.suite.plugins['orbit-board'], '0.0.1');
  assert.throws(() => f.check({ base: released, branch: 'split-explorer' }), /orbit-collab releases/);
  // A plugin whose shipped files are unchanged keeps its version; a changed one must rise.
  plugin('Obsidian/orbit-board', '0.0.2', '2026.10.01'); suite('0.0.3'); f.commit();
  assert.throws(() => f.check({ base: released, branch: 'orbit-collab' }), /ships the same files/);
  plugin('Obsidian/orbit-board', '0.0.1', '2026.10.09'); suite('0.0.3'); f.commit();
  assert.throws(() => f.check({ base: released, branch: 'orbit-collab' }), /ships changed files/);
  plugin('Obsidian/orbit-board', '0.0.1', '2026.10.01'); suite('0.0.3');
  f.write('Obsidian/orbit-identity/src/plugin.js', 'const BUILD = "2026.10.08";\n'); f.commit();
  assert.throws(() => f.check({ base: released, branch: 'orbit-collab' }), /BUILD must be/);
  f.write('Obsidian/orbit-identity/src/plugin.js', 'const BUILD = "2026.10.09";\n');
  f.write('Obsidian/split-explorer/manifest.json', JSON.stringify({ id: 'orbit-split-explorer', version: '0.0.6' })); f.commit();
  assert.throws(() => f.check({ base: released, branch: 'orbit-collab' }), /manifest.json must match/);
});
test('the Team edition owns the vault installers, Obsidian/install.sh and Obsidian/installer/, which no other tool may release', t => {
  assert.deepEqual(TOOLS['orbit-collab'].paths, ['Obsidian/install.sh']);
  assert.deepEqual(TOOLS['orbit-collab'].folders, ['Obsidian/installer']);
  for (const file of ['Obsidian/install.sh', 'Obsidian/installer/install.ps1', 'Obsidian/installer/editions.mjs']) {
    const f = fixture(t); f.tool('orbit-personal', '0.0.1'); f.write(file, 'x\n'); f.commit();
    assert.throws(() => f.check({ branch: 'orbit-personal' }), /exactly one tool/, file);
  }
  const f = fixture(t); f.write('Obsidian/installerx/tool.mjs', 'export {};\n'); f.tool('orbit-personal', '0.0.1'); f.commit();
  assert.throws(() => f.check({ branch: 'orbit-personal' }), /Unregistered/);
});
test('initial Pi Metrics release uses its own branch and zero baseline', t => {
  const f = fixture(t); f.tool('pi-metrics', '0.0.1'); f.commit();
  const result = f.check({ branch: 'pi-metrics', tag: 'pi-metrics-v0.0.1' });
  assert.equal(result.before, '0.0.0');
  assert.equal(result.version, '0.0.1');
  assert.throws(() => f.check({ branch: 'translator' }), /pi-metrics releases/);
});
test('Rich Markdown imports only the available 0.0.4 snapshot on its own branch', t => {
  const f = fixture(t); f.tool('rich-markdown', '0.0.4'); f.commit();
  const result = f.check({ branch: 'rich-markdown', tag: 'rich-markdown-v0.0.4' });
  assert.equal(result.before, '0.0.3');
  assert.equal(result.version, '0.0.4');
  assert.equal(result.directory, 'Pi/rich-markdown');
  assert.throws(() => f.check({ branch: 'pi-metrics' }), /rich-markdown releases/);
  assert.throws(() => f.check({ branch: 'rich-markdown', tag: 'rich-markdown-v0.0.3' }), /Expected tag/);
});
for (const version of ['0.0.1', '0.0.2', '0.0.3', '0.0.5']) {
  test(`Rich Markdown cannot invent an initial ${version} source release`, t => {
    const f = fixture(t); f.tool('rich-markdown', version); f.commit();
    assert.throws(() => f.check({ branch: 'rich-markdown' }), /not the next patch/);
  });
}
test('Rich Markdown checks both lockfile versions, dated bilingual notes and subsequent patches', t => {
  const f = fixture(t); f.tool('rich-markdown', '0.0.4');
  const lock = 'Pi/rich-markdown/package-lock.json';
  f.write(lock, JSON.stringify({ version: '0.0.4', packages: { '': { version: '0.0.3' } } })); f.commit();
  assert.throws(() => f.check({ branch: 'rich-markdown' }), /packages/);
  f.write(lock, JSON.stringify({ version: '0.0.3' })); f.commit();
  assert.throws(() => f.check({ branch: 'rich-markdown' }), /must match/);
  f.tool('rich-markdown', '0.0.4');
  f.write('Pi/rich-markdown/CHANGELOG.zh-CN.md', '## Unreleased\n\n- Import.\n'); f.commit();
  assert.throws(() => f.check({ branch: 'rich-markdown' }), /Missing dated/);
  f.tool('rich-markdown', '0.0.4'); const released = f.commit();
  f.tool('rich-markdown', '0.0.5'); f.commit();
  assert.equal(f.check({ branch: 'rich-markdown', base: released }).version, '0.0.5');
});
test('Pi Metrics remains unreleasable until bilingual Unreleased notes are dated', t => {
  const f = fixture(t); f.tool('pi-metrics', '0.0.1');
  f.write('Pi/pi-metrics/CHANGELOG.md', '## Unreleased\n\n- New extension.\n'); f.commit();
  assert.throws(() => f.check({ branch: 'pi-metrics' }), /Missing dated/);
});
test('rejects unrelated tools and governance-only main PRs', t => {
  const f = fixture(t); f.write('AGENTS.md', 'Policy'); f.commit();
  assert.throws(() => f.check(), /exactly one tool/);
  f.tool('rich-markdown', '0.0.4'); f.tool('translator', '0.6.2'); f.commit();
  assert.throws(() => f.check(), /exactly one tool/);
});
test('rejects unsynchronized lock root and other manifests', t => {
  const f = fixture(t); f.tool('rich-markdown', '0.0.4');
  const lock = 'Pi/rich-markdown/package-lock.json';
  f.write(lock, JSON.stringify({ version: '0.0.4', packages: { '': { version: '0.0.3' } } })); f.commit();
  assert.throws(() => f.check(), /packages/);
  f.write(lock, JSON.stringify({ version: '0.0.3' })); f.commit();
  assert.throws(() => f.check(), /must match/);
});
test('the repository lint settings may accompany a tool release', t => {
  const f = fixture(t); f.tool('pi-metrics', '0.0.1');
  for (const file of ['.pi-lens.json', '.oxlintrc.json', '.markdownlint.jsonc', '.markdownlint-cli2.jsonc', '.yamllint.yaml']) f.write(file, '{}\n');
  f.commit();
  assert.equal(f.check({ branch: 'pi-metrics' }).version, '0.0.1');
  f.write('.eslintrc.json', '{}\n'); f.commit();
  assert.throws(() => f.check({ branch: 'pi-metrics' }), /Unregistered/);
});
test('requires both changelogs and rejects unregistered tool paths', t => {
  const f = fixture(t); f.tool('rich-markdown', '0.0.4');
  fs.unlinkSync(path.join(f.cwd, 'Pi/rich-markdown/CHANGELOG.zh-CN.md')); f.commit();
  assert.throws(() => f.check(), /CHANGELOG.zh-CN/);
  f.tool('rich-markdown', '0.0.4'); f.write('Other/tool.mjs', 'export {};'); f.commit();
  assert.throws(() => f.check(), /Unregistered/);
});
test('diff uses merge-base so other tools released on main do not contaminate a tool branch', t => {
  const f = fixture(t); f.git('switch', '-qc', 'rich-markdown'); f.tool('rich-markdown', '0.0.4'); f.commit();
  f.git('switch', '-q', 'main'); f.tool('translator', '0.6.2'); const updatedMain = f.commit();
  f.git('switch', '-q', 'rich-markdown');
  assert.equal(f.check({ base: updatedMain }).tool, 'rich-markdown');
});
test('compares against current main version to reject stale releases', t => {
  const f = fixture(t); f.git('switch', '-qc', 'rich-markdown'); f.tool('rich-markdown', '0.0.4'); f.commit();
  f.git('switch', '-q', 'main'); f.tool('rich-markdown', '0.0.4'); f.write('README.md', 'Released independently'); const updatedMain = f.commit();
  f.git('switch', '-q', 'rich-markdown');
  assert.throws(() => f.check({ base: updatedMain }), /not the next patch/);
});
test('repeat patch releases retain changelog and version checks', t => {
  const f = fixture(t); f.tool('rich-markdown', '0.0.4'); const released = f.commit();
  f.tool('rich-markdown', '0.0.5'); f.commit();
  assert.equal(f.check({ base: released }).level, 'patch');
});

test('Obsidian/orbit-core/ is shared across orbit-personal and orbit-collab but cannot release alone', t => {
  const f = fixture(t);
  f.write('Obsidian/orbit-core/runtime/capabilities.js', 'export const MODE = 1;\n');
  f.commit();
  assert.throws(() => f.check({ branch: 'orbit-personal' }), /exactly one tool/);

  f.tool('orbit-personal', '0.0.1');
  f.commit();
  const personal = f.check({ branch: 'orbit-personal', tag: 'orbit-personal-v0.0.1' });
  assert.equal(personal.tool, 'orbit-personal');
  assert.equal(personal.version, '0.0.1');

  const fCollab = fixture(t);
  const id = directory => directory === 'Obsidian/split-explorer' ? 'orbit-split-explorer' : path.basename(directory);
  const versions = { ...Object.fromEntries(Object.entries(TOOLS['orbit-collab'].plugins)), 'Obsidian/orbit-identity': '0.0.2' };
  const plugin = (directory, version, build) => {
    versions[directory] = version;
    for (const manifest of ['package.json', 'manifest.json']) fCollab.write(`${directory}/${manifest}`, JSON.stringify({ id: id(directory), version }));
    fCollab.write(`${directory}/main.js`, `// ${directory} build ${build}\n`);
    if (directory === 'Obsidian/orbit-identity') fCollab.write(`${directory}/src/plugin.js`, `const BUILD = "${build}";\n`);
  };
  const suite = version => {
    fCollab.tool('orbit-collab', version);
    const plugins = Object.fromEntries(Object.entries(versions).map(([directory, value]) => [id(directory), value]));
    fCollab.write('Obsidian/orbit-collab-core/suite.json', JSON.stringify({ name: 'Orbit in Obsidian Team', version, date: '2026-10-09', plugins }));
  };
  for (const [directory, version] of Object.entries(versions)) plugin(directory, version, '2026.10.01');
  suite('0.0.2');
  const released = fCollab.commit();
  fCollab.write('Obsidian/orbit-core/runtime/capabilities.js', 'export const MODE = 2;\n');
  plugin('Obsidian/orbit-identity', '0.0.3', '2026.10.09');
  for (const lang of ['', '.zh-CN']) fCollab.write(`Obsidian/orbit-identity/CHANGELOG${lang}.md`, `## 0.0.3 — 2026-10-09\n\n- Shared core update.\n`);
  suite('0.0.3');
  fCollab.commit();
  const collab = fCollab.check({ base: released, branch: 'orbit-collab', tag: 'orbit-collab-v0.0.3' });
  assert.equal(collab.tool, 'orbit-collab');
  assert.equal(collab.version, '0.0.3');

  fCollab.tool('orbit-personal', '0.0.1');
  fCollab.commit();
  assert.throws(() => fCollab.check({ base: released, branch: 'orbit-collab' }), /exactly one tool/);
});

test('pi-antigravity starts from baseline 0.0.0 with first release 0.0.1', t => {
  const f = fixture(t);
  f.tool('pi-antigravity', '0.0.1');
  f.commit();
  const res = f.check({ branch: 'pi-antigravity', tag: 'pi-antigravity-v0.0.1' });
  assert.equal(res.tool, 'pi-antigravity');
  assert.equal(res.version, '0.0.1');
  assert.equal(res.level, 'patch');
});
