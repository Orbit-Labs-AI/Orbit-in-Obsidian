import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkVersion, parseVersion, releaseNotes, validateRelease, TOOLS } from './release-policy.mjs';
import { syncOrbitCore } from './sync-orbit-core.mjs';

for (const name of Object.keys(process.env)) if (/^GIT_/i.test(name)) delete process.env[name];

const pluginsModule = new URL('../Obsidian/orbit-collab-core/plugins.mjs', import.meta.url);
const pluginList = fs.existsSync(pluginsModule) ? (await import(pluginsModule)).PLUGIN_FOLDER_NAMES : null;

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
test('release notes normalize multiline CRLF without swallowing the next heading', () => {
  assert.equal(releaseNotes('## 0.2.1 — 2026-10-09\r\n\r\n- First.\r\n- Second.\r\n## Older\r\n- Gone.', '0.2.1'), '- First.\n- Second.');
});

test('release notes need a dated, nonempty exact heading', () => {
  assert.equal(releaseNotes('## Unreleased\n\n## 0.2.1 — 2026-10-09\n\n- Change.\n\n## 0.2.0 — 2026-10-01\nOld', '0.2.1'), '- Change.');
  assert.throws(() => releaseNotes('## 0.2.1\nChange', '0.2.1'));
  assert.throws(() => releaseNotes('## 0.2.1 — 2026-10-09\n\n## Older', '0.2.1'));
});
test('release notes preserve links, reference definitions and subsections up to the next release heading', () => {
  const text = [
    '## 0.2.1 — 2026-10-09',
    '',
    '### Added',
    '- Sync keeps [internal links](notes/Design.md#architecture) and [PR #42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/42).',
    '- Docs keep a [parenthesized link](https://en.wikipedia.org/wiki/Orbit_(disambiguation)) and [the guide][guide].',
    '',
    '### Fixed',
    '- Crash on reopen; see [guide].',
    '',
    '[guide]: https://example.com/docs/guide?from=0.2.0#install',
    '',
    '## 0.2.0 — 2026-10-01',
    '',
    '- Older link [changelog](https://example.com/older).',
  ].join('\n');
  assert.equal(releaseNotes(text, '0.2.1'), [
    '### Added',
    '- Sync keeps [internal links](notes/Design.md#architecture) and [PR #42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/42).',
    '- Docs keep a [parenthesized link](https://en.wikipedia.org/wiki/Orbit_(disambiguation)) and [the guide][guide].',
    '',
    '### Fixed',
    '- Crash on reopen; see [guide].',
    '',
    '[guide]: https://example.com/docs/guide?from=0.2.0#install',
  ].join('\n'));
});
test('release notes keep items and links after a fenced code sample up to the next release heading', () => {
  const text = [
    '## 0.2.1 — 2026-10-09',
    '',
    'Upgrade notes:',
    '',
    '~~~md',
    '## Example heading inside a code sample',
    '~~~',
    '',
    '- Keep this item and [guide](https://example.com/guide).',
    '',
    '## 0.2.0 — 2026-10-01',
    'Old',
  ].join('\n');
  const notes = releaseNotes(text, '0.2.1');
  assert.ok(notes.includes('## Example heading inside a code sample'));
  assert.ok(notes.includes('[guide](https://example.com/guide)'));
  assert.ok(!notes.includes('Old'));
});

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-release-test-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file, data) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), data); };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const tool = (name, version) => {
    const config = TOOLS[name];
    for (const manifest of config.manifests) write(`${config.directory}/${manifest}`, JSON.stringify({ version }));
    for (const lang of ['', '.zh-CN']) write(`${config.directory}/CHANGELOG${lang}.md`, `## ${version} — 2026-10-09\n\n- Fixture release.\n`);
  };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
  write('README.md', 'Fixture');
  const base = commit();
  return { cwd, git, write, commit, tool, base, check: (options = {}) => validateRelease({ base, head: 'HEAD', branch: 'orbit-personal', ...options }, cwd) };
}

function syncFixture(t) {
  const f = fixture(t);
  f.git('config', 'core.autocrlf', 'false');
  const core = 'Obsidian/orbit-core/';
  const obsolete = core + (process.platform === 'win32' ? '旧 文件.js' : '旧\n文件.js');
  f.write(core + 'entry.js', 'team\n');
  f.write(core + 'added.js', 'new\n');
  f.git('branch', 'orbit-collab', f.commit());
  f.git('rm', '-q', core + 'added.js');
  f.write(core + 'entry.js', 'personal\n');
  f.write(obsolete, 'old\n');
  f.write('.gitignore', 'added.js\n');
  f.commit();
  return { ...f, core, obsolete, read: file => fs.readFileSync(path.join(f.cwd, file), 'utf8') };
}

for (const kind of ['edited', 'staged', 'untracked', 'ignored collision', 'assume-unchanged', 'skip-worktree']) {
  test(`a core sync refuses ${kind} files before deleting or replacing any path`, t => {
    const f = syncFixture(t);
    const file = f.core + (kind === 'untracked' ? 'extra.js' : kind === 'ignored collision' ? 'added.js' : 'entry.js');
    if (kind === 'assume-unchanged' || kind === 'skip-worktree') f.git('update-index', '--' + kind, file);
    f.write(file, 'my work\n');
    if (kind === 'staged') f.git('add', file);
    const index = f.git('ls-files', '--stage', '-z');
    assert.throws(() => syncOrbitCore({ cwd: f.cwd }), /local changes/);
    assert.equal(f.read(file), 'my work\n');
    assert.equal(f.read(f.obsolete), 'old\n');
    assert.equal(f.git('ls-files', '--stage', '-z'), index);
  });
}

test('a core sync runs from the package directory, stages literal paths and leaves unrelated work alone', t => {
  const f = syncFixture(t);
  f.write('Obsidian/orbit-personal/note', 'draft');
  const cwd = path.join(f.cwd, 'Obsidian/orbit-personal');
  assert.throws(() => syncOrbitCore({ cwd, check: true }), /drifted/);
  const result = syncOrbitCore({ cwd });
  assert.deepEqual(result.removed, [f.obsolete]);
  assert.equal(result.synced, 2);
  assert.equal(f.read(f.core + 'entry.js'), 'team\n');
  assert.equal(f.read(f.core + 'added.js'), 'new\n');
  assert.equal(f.read('Obsidian/orbit-personal/note'), 'draft');
  assert.equal(f.git('diff', '--cached', '--name-only', 'orbit-collab', '--', f.core), '');
  assert.equal(syncOrbitCore({ cwd, check: true }).ok, true);
});

test('a core sync brings the test kit that the tests of the core load, and leaves none beside a core that had none', t => {
  const f = syncFixture(t), kit = 'Obsidian/orbit-testkit/clock.mjs';
  const before = f.git('rev-parse', 'orbit-collab');
  f.git('switch', '-q', 'orbit-collab'); f.write(kit, 'team\n'); f.commit(); f.git('switch', '-q', 'main');
  assert.throws(() => syncOrbitCore({ cwd: f.cwd, check: true }), /orbit-testkit\/clock\.mjs/);
  assert.equal(syncOrbitCore({ cwd: f.cwd }).synced, 3);
  assert.equal(f.read(kit), 'team\n');
  assert.equal(syncOrbitCore({ cwd: f.cwd, check: true }).ok, true);
  f.commit();
  f.write(kit, 'my work\n');
  assert.throws(() => syncOrbitCore({ cwd: f.cwd }), /local changes/);
  assert.equal(f.read(kit), 'my work\n');
  f.git('checkout', '--', kit);
  assert.deepEqual(syncOrbitCore({ cwd: f.cwd, from: before }).removed, [kit]);
  assert.equal(fs.existsSync(path.join(f.cwd, kit)), false);
});

test('a source without a shared core cannot erase the current core', t => {
  const f = syncFixture(t);
  assert.throws(() => syncOrbitCore({ cwd: f.cwd, from: f.base }), /no shared core/);
  assert.equal(f.read(f.obsolete), 'old\n');
  assert.equal(f.read(f.core + 'entry.js'), 'personal\n');
});

function collabFixture(t) {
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
    f.write('Obsidian/orbit-collab-core/suite.json', JSON.stringify({ name: TOOLS['orbit-collab'].suite.name, version, date: '2026-10-09', plugins }));
  };
  for (const [directory, version] of Object.entries(versions)) plugin(directory, version, '2026.10.01');
  suite('0.0.2');
  return { ...f, plugin, suite, versions, released: f.commit() };
}

test('the repository releases exactly the two editions', () => {
  assert.deepEqual(Object.keys(TOOLS).sort(), ['orbit-collab', 'orbit-personal']);
});
test('the Team edition releases exactly the plugin folders of orbit-collab-core/plugins.mjs', { skip: pluginList ? false : 'this branch carries a Team release older than plugins.mjs' }, () => {
  assert.deepEqual(Object.keys(TOOLS['orbit-collab'].plugins).sort(), pluginList.map(folder => `Obsidian/${folder}`).sort());
});
test('plugins that were released on their own continue from their last separate release', () => {
  assert.equal(TOOLS['orbit-collab'].plugins['Obsidian/split-explorer'], '0.0.4');
  assert.equal(TOOLS['orbit-collab'].plugins['Obsidian/diagrams'], '0.0.1');
  assert.equal(TOOLS['orbit-collab'].plugins['Obsidian/tweet-card'], '0.0.4');
  assert.equal(TOOLS['orbit-collab'].plugins['Obsidian/orbit-projects'], '0.0.0');
});
test('the Team edition can release its test kit alongside a suite version over plugin versions', t => {
  const f = collabFixture(t);
  f.plugin('Obsidian/orbit-identity', '0.0.3', '2026.10.09');
  f.plugin('Obsidian/split-explorer', '0.0.5', '2026.10.09');
  for (const directory of ['Obsidian/orbit-identity', 'Obsidian/split-explorer']) {
    for (const lang of ['', '.zh-CN']) f.write(`${directory}/CHANGELOG${lang}.md`, `## ${f.versions[directory]} — 2026-10-09\n\nReleased with the suite's 0.0.3.\n`);
  }
  f.suite('0.0.3');
  f.write('Obsidian/install.sh', '#!/bin/sh\n');
  f.write('Obsidian/orbit-testkit/README.md', 'Test kit\n');
  for (const name of ['install.sh', 'install.ps1', 'Install-Orbit.command', 'Install-Orbit.cmd', 'editions.mjs', 'package-release.mjs']) f.write(`Obsidian/installer/${name}`, 'x\n');
  f.commit();
  const result = f.check({ base: f.released, branch: 'orbit-collab', tag: 'orbit-collab-v0.0.3' });
  assert.equal(result.tool, 'orbit-collab');
  assert.deepEqual(result.plugins.find(item => item.directory === 'Obsidian/split-explorer'), { directory: 'Obsidian/split-explorer', id: 'orbit-split-explorer', before: '0.0.4', version: '0.0.5' });
  assert.equal(result.suite.build, '0.0.3+2026.10.09');
  assert.equal(result.suite.name, TOOLS['orbit-collab'].suite.name);
  assert.throws(() => f.check({ base: f.released, branch: 'orbit-personal' }), /orbit-collab releases/);
  f.plugin('Obsidian/orbit-board', '0.0.2', '2026.10.01'); f.suite('0.0.3'); f.commit();
  assert.throws(() => f.check({ base: f.released, branch: 'orbit-collab' }), /ships the same files/);
  f.plugin('Obsidian/orbit-board', '0.0.1', '2026.10.09'); f.suite('0.0.3'); f.commit();
  assert.throws(() => f.check({ base: f.released, branch: 'orbit-collab' }), /ships changed files/);
  f.plugin('Obsidian/orbit-board', '0.0.1', '2026.10.01'); f.suite('0.0.3');
  f.write('Obsidian/orbit-identity/src/plugin.js', 'const BUILD = "2026.10.08";\n'); f.commit();
  assert.throws(() => f.check({ base: f.released, branch: 'orbit-collab' }), /BUILD must be/);
  f.write('Obsidian/orbit-identity/src/plugin.js', 'const BUILD = "2026.10.09";\n');
  f.write('Obsidian/split-explorer/manifest.json', JSON.stringify({ id: 'orbit-split-explorer', version: '0.0.6' })); f.commit();
  assert.throws(() => f.check({ base: f.released, branch: 'orbit-collab' }), /manifest.json must match/);
});
test('a Team milestone approval covers its matching host and no other plugin', t => {
  const f = collabFixture(t);
  const options = { base: f.released, branch: 'orbit-collab' };
  const approved = { ...options, approvals: ['orbit-collab-v0.1.0'] };
  const ship = (directory, version) => {
    f.plugin(directory, version, '2026.10.09');
    for (const lang of ['', '.zh-CN']) f.write(`${directory}/CHANGELOG${lang}.md`, `## ${version} — 2026-10-09\n\nReleased with the suite.\n`);
    f.suite('0.1.0');
    f.commit();
  };
  ship('Obsidian/orbit-identity', '0.1.0');
  assert.throws(() => f.check(options), /orbit-collab: .*not the next patch/);
  assert.throws(() => f.check({ ...options, approvals: ['orbit-identity-v0.1.0'] }), /orbit-collab: .*not the next patch/);
  assert.equal(f.check(approved).level, 'minor');
  ship('Obsidian/orbit-identity', '0.0.3');
  assert.throws(() => f.check(approved), /carries the suite version/);
  ship('Obsidian/orbit-identity', '0.1.0');
  ship('Obsidian/orbit-board', '0.1.0');
  assert.throws(() => f.check(approved), /orbit-board: .*not the next patch/);
});
test('a suite manifest with another name is refused', t => {
  const f = collabFixture(t);
  f.plugin('Obsidian/orbit-identity', '0.0.3', '2026.10.09');
  for (const lang of ['', '.zh-CN']) f.write(`Obsidian/orbit-identity/CHANGELOG${lang}.md`, '## 0.0.3 — 2026-10-09\n\nReleased with the suite.\n');
  f.suite('0.0.3');
  const suiteFile = 'Obsidian/orbit-collab-core/suite.json';
  const data = JSON.parse(fs.readFileSync(path.join(f.cwd, suiteFile), 'utf8'));
  f.write(suiteFile, JSON.stringify({ ...data, name: 'Another suite' })); f.commit();
  assert.throws(() => f.check({ base: f.released, branch: 'orbit-collab' }), /must name the suite/);
});
test('the Personal edition cannot release the Team vault installers', t => {
  assert.deepEqual(TOOLS['orbit-collab'].paths, ['Obsidian/install.sh']);
  assert.deepEqual(TOOLS['orbit-collab'].folders, ['Obsidian/installer']);
  for (const file of ['Obsidian/install.sh', 'Obsidian/installer/install.ps1', 'Obsidian/installer/editions.mjs']) {
    const f = fixture(t); f.tool('orbit-personal', '0.0.1'); f.write(file, 'x\n'); f.commit();
    assert.throws(() => f.check(), /exactly one tool/, file);
  }
});
test('the test kit accompanies a release of either edition, as the core whose tests load it, but cannot be released alone', t => {
  const f = fixture(t); f.write('Obsidian/orbit-testkit/index.mjs', 'export {};\n'); f.commit();
  assert.throws(() => f.check(), /exactly one tool/);
  f.tool('orbit-personal', '0.0.1'); f.commit();
  assert.equal(f.check().tool, 'orbit-personal');
});
test('the first Personal release uses its own branch and the zero baseline', t => {
  const f = fixture(t); f.tool('orbit-personal', '0.0.1'); f.commit();
  const result = f.check({ tag: 'orbit-personal-v0.0.1' });
  assert.equal(result.before, '0.0.0');
  assert.equal(result.version, '0.0.1');
  assert.equal(result.directory, 'Obsidian/orbit-personal');
  assert.throws(() => f.check({ branch: 'orbit-collab' }), /orbit-personal releases/);
  assert.throws(() => f.check({ tag: 'orbit-personal-v0.0.2' }), /Expected tag/);
});
for (const version of ['0.0.2', '0.0.3', '0.1.0']) {
  test(`the Personal edition cannot start at ${version}`, t => {
    const f = fixture(t); f.tool('orbit-personal', version); f.commit();
    assert.throws(() => f.check(), /not the next patch/);
  });
}
test('every Personal manifest carries the version', t => {
  const f = fixture(t); f.tool('orbit-personal', '0.0.1');
  f.write('Obsidian/orbit-personal/plugins/orbit-pdf/manifest.json', JSON.stringify({ version: '0.0.0' })); f.commit();
  assert.throws(() => f.check(), /must match/);
});
test('a release needs dated notes in both changelogs', t => {
  const f = fixture(t); f.tool('orbit-personal', '0.0.1');
  f.write('Obsidian/orbit-personal/CHANGELOG.zh-CN.md', '## Unreleased\n\n- Change.\n'); f.commit();
  assert.throws(() => f.check(), /Missing dated/);
  f.tool('orbit-personal', '0.0.1');
  fs.unlinkSync(path.join(f.cwd, 'Obsidian/orbit-personal/CHANGELOG.zh-CN.md')); f.commit();
  assert.throws(() => f.check(), /CHANGELOG.zh-CN/);
});
test('bilingual release validation refuses mismatched Chinese sections and keeps linked sections intact', t => {
  const f = fixture(t);
  f.tool('orbit-personal', '0.0.1');
  const dir = 'Obsidian/orbit-personal';
  const zhPath = `${dir}/CHANGELOG.zh-CN.md`;
  const enText = [
    '## 0.0.1 — 2026-10-09',
    '',
    '### Added',
    '- New sync mode, see [guide](docs/guide.md#sync).',
    '',
    '## 0.0.0 — 2026-10-01',
    '',
    '- Baseline [notes](https://example.com/0.0.0).',
  ].join('\n');
  const zhBody = ['### 新增', '- 新同步模式，见[指南](docs/guide.zh-CN.md#sync)。'].join('\n');
  const zhValid = ['## 0.0.1 — 2026-10-09', '', zhBody, '', '## 0.0.0 — 2026-10-01', '', '- 基线。'].join('\n');
  f.write(`${dir}/CHANGELOG.md`, enText);
  f.write(zhPath, zhValid);
  f.commit();
  assert.equal(f.check().version, '0.0.1');
  assert.equal(releaseNotes(zhValid, '0.0.1'), zhBody);

  for (const [mismatched, message] of [
    [['## 0.0.10 — 2026-10-09', '', '- 误配到相邻版本。'].join('\n'), 'Missing dated changelog heading for 0.0.1'],
    [['## [0.0.1] — 2026-10-09', '', '- 标题格式不一致。'].join('\n'), 'Missing dated changelog heading for 0.0.1'],
    [['## 0.0.1 — 2026-10-09', '', '## 0.0.0 — 2026-10-01', '', '- 只有旧版本内容。'].join('\n'), 'Empty release notes for 0.0.1'],
  ]) {
    f.write(zhPath, mismatched);
    f.commit();
    assert.throws(() => f.check(), { message });
  }
});
test('bilingual release validation refuses an English and Chinese release date mismatch', t => {
  const f = fixture(t);
  f.tool('orbit-personal', '0.0.1');
  f.write('Obsidian/orbit-personal/CHANGELOG.md', '## 0.0.1 — 2026-10-09\n\n- English release notes.\n');
  f.write('Obsidian/orbit-personal/CHANGELOG.zh-CN.md', '## 0.0.1 — 2026-10-08\n\n- 中文发布说明。\n');
  f.commit();
  assert.throws(() => f.check(), /CHANGELOG\.zh-CN\.md date 2026-10-08 must match CHANGELOG\.md date 2026-10-09/);
});
test('repeat patch releases retain changelog and version checks', t => {
  const f = fixture(t); f.tool('orbit-personal', '0.0.1'); const released = f.commit();
  f.tool('orbit-personal', '0.0.2'); f.commit();
  assert.equal(f.check({ base: released }).level, 'patch');
});
test('rejects unregistered paths and governance-only releases', t => {
  const f = fixture(t); f.write('AGENTS.md', 'Policy'); f.commit();
  assert.throws(() => f.check(), /exactly one tool/);
  f.tool('orbit-personal', '0.0.1'); f.write('Other/tool.mjs', 'export {};'); f.commit();
  assert.throws(() => f.check(), /Unregistered/);
});
for (const file of ['AGENTS.zh-CN.md', 'CONTRIBUTING.zh-CN.md']) {
  test(`${file} may accompany a release but cannot be released alone`, t => {
    const f = fixture(t); f.write(file, 'Policy'); f.commit();
    assert.throws(() => f.check(), /exactly one tool/);
    f.tool('orbit-personal', '0.0.1'); f.commit();
    assert.equal(f.check().tool, 'orbit-personal');
  });
}
test('the repository line endings, lint settings and shared notification source may accompany a release', t => {
  const f = fixture(t); f.tool('orbit-personal', '0.0.1');
  f.write('.gitattributes', '*.js text eol=lf\n');
  f.write('.editorconfig', 'root = true\n');
  for (const file of ['.oxlintrc.json', '.markdownlint.jsonc', '.markdownlint-cli2.jsonc', '.yamllint.yaml', '.jscpd.json']) f.write(file, '{}\n');
  f.write('Pi/pi-notify/shared/notification.js', 'module.exports = 1;\n');
  f.commit();
  assert.equal(f.check().version, '0.0.1');
  f.write('.eslintrc.json', '{}\n'); f.commit();
  assert.throws(() => f.check(), /Unregistered/);
});
test('diff uses merge-base so a release of the other edition on main does not contaminate a line', t => {
  const f = fixture(t); f.git('switch', '-qc', 'orbit-personal'); f.tool('orbit-personal', '0.0.1'); f.commit();
  f.git('switch', '-q', 'main'); f.write('Obsidian/orbit-collab-core/notes.md', 'Released elsewhere'); const updatedMain = f.commit();
  f.git('switch', '-q', 'orbit-personal');
  assert.equal(f.check({ base: updatedMain }).tool, 'orbit-personal');
});
test('compares against the current main version to reject stale releases', t => {
  const f = fixture(t); f.git('switch', '-qc', 'orbit-personal'); f.tool('orbit-personal', '0.0.1'); f.commit();
  f.git('switch', '-q', 'main'); f.tool('orbit-personal', '0.0.1'); f.write('README.md', 'Released independently'); const updatedMain = f.commit();
  f.git('switch', '-q', 'orbit-personal');
  assert.throws(() => f.check({ base: updatedMain }), /not the next patch/);
});
test('a shared core fix needs one edition and even one plugin edit from the other edition blocks release', t => {
  const f = fixture(t);
  f.write('Obsidian/orbit-core/runtime/capabilities.js', 'export const MODE = 1;\n'); f.commit();
  assert.throws(() => f.check(), /exactly one tool/);
  f.tool('orbit-personal', '0.0.1'); f.commit();
  assert.equal(f.check({ tag: 'orbit-personal-v0.0.1' }).tool, 'orbit-personal');
  const c = collabFixture(t);
  const personal = 'Obsidian/orbit-personal/plugins/orbit-notify/src/plugin.js';
  c.write(personal, 'export const retry = false;\n');
  const base = c.commit();
  c.write('Obsidian/orbit-core/runtime/capabilities.js', 'export const MODE = 2;\n');
  c.plugin('Obsidian/orbit-identity', '0.0.3', '2026.10.09');
  for (const lang of ['', '.zh-CN']) c.write(`Obsidian/orbit-identity/CHANGELOG${lang}.md`, '## 0.0.3 — 2026-10-09\n\nShared core update.\n');
  c.suite('0.0.3'); c.commit();
  const release = { base, branch: 'orbit-collab', tag: 'orbit-collab-v0.0.3' };
  assert.equal(c.check(release).version, '0.0.3');
  c.write(personal, 'export const retry = true;\n'); c.commit();
  assert.throws(() => c.check(release), /exactly one tool; found 2/);
  c.git('restore', '--source', base, '--', personal); c.commit();
  assert.equal(c.check(release).version, '0.0.3');
  c.tool('orbit-personal', '0.0.1'); c.commit();
  assert.throws(() => c.check(release), /exactly one tool; found 2/);
});
