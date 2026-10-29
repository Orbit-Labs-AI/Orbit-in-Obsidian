#!/usr/bin/env node
// Isolated end-to-end environment for the Orbit collaboration suite. Everything lives in one fresh folder under
// os.tmpdir() (or $ORBIT_E2E_TMP): a bare Git remote, one clone per device on branch `collab` tracking `origin/collab`,
// each with its own Git identity, HOME and Obsidian profile, and a synthetic fixture vault with the plugins built from
// this checkout (build.mjs --out) plus the sources of Split Explorer, Diagrams and Tweet Card. It never reads or writes a real vault, never uses the
// user's Git configuration (HOME and GIT_CONFIG_GLOBAL point into the environment) and refuses a root inside a Git
// repository.
//
// CLI: node env.mjs create [--devices maint,bob1:bob,bob2:bob] [--sync-json <file>] → prints the environment JSON
//      node env.mjs destroy <root>
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, readdir, realpath, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
export const CORE = path.resolve(here, '..');
export const OBSIDIAN_SRC = path.resolve(CORE, '..');
export const BUNDLED = ['orbit-identity', 'orbit-board', 'orbit-decisions', 'orbit-comments', 'orbit-notify', 'orbit-sync'];
// Split Explorer, Diagrams and Tweet Card ship their source main.js; build.mjs does not bundle them.
export const SOURCE_PLUGINS = { 'orbit-split-explorer': 'split-explorer', 'orbit-diagrams': 'diagrams', 'orbit-tweet-card': 'tweet-card' };
export const PLUGINS = [...BUNDLED, ...Object.keys(SOURCE_PLUGINS)];
export const MAINTAINER = 'maint';
// Orbit Sync trusts a first tools/obsidian/sync.json only from its built-in default maintainers (TeamHub's was written
// by one of them), so the fixture's bootstrap commit adds sync.json as that login, and sync.json hands the team settings
// to `maint`. The identity exists only in this temporary repository.
export const BOOTSTRAP = createRequire(import.meta.url)('../../orbit-sync/src/config-policy.js').DEFAULT_MAINTAINERS[0];
export const PREFIX = 'orbit-e2e-';
// Ports 9350–9359 belong to this harness; device i gets 9350 + i. ORBIT_E2E_PORT_BASE moves the block of ten ports, so
// parallel runs in separate environments never share a debug port.
const PORT_ENV = Number(process.env.ORBIT_E2E_PORT_BASE);
export const PORT_BASE = Number.isInteger(PORT_ENV) && PORT_ENV >= 1024 && PORT_ENV <= 65520 ? PORT_ENV : 9350, PORT_MAX = PORT_BASE + 9;
// The default devices: the maintainer, and one member with two devices (same GitHub account).
export const DEFAULT_DEVICES = [{ name: 'maint', login: MAINTAINER }, { name: 'bob1', login: 'bob' }, { name: 'bob2', login: 'bob' }];

// A clean Git environment: no system or user configuration, no prompts, no hooks from the user's setup.
export function gitEnv(home) {
  return { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
}
export async function git(cwd, args, home, extraEnv = {}) {
  const { stdout } = await run('git', args, { cwd, env: { ...gitEnv(home), ...extraEnv }, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}
export const noreply = login => `${login}@users.noreply.github.com`;

// Refuses a root that is inside any Git work tree or near the production vault.
async function assertIsolated(root) {
  const real = await realpath(root);
  if (/Orbit Labs\/TeamHub/.test(real) || real.startsWith(path.resolve(OBSIDIAN_SRC, '..'))) throw new Error(`Refusing e2e root inside a repository: ${real}`);
  try { const top = (await run('git', ['rev-parse', '--show-toplevel'], { cwd: real, env: gitEnv(real) })).stdout.trim(); throw new Error(`Refusing e2e root inside the Git work tree ${top}`); }
  catch (error) { if (/Refusing/.test(error.message)) throw error; }
  return real;
}

// Parses "maint,bob1:bob,bob2:bob" (name[:login]).
export function parseDevices(spec) {
  if (!spec) return DEFAULT_DEVICES.map(device => ({ ...device }));
  return spec.split(',').map(part => part.trim()).filter(Boolean).map(part => { const [name, login = name] = part.split(':'); return { name, login }; });
}

// The synthetic fixture: Chinese and English notes in TeamHub's shape, no real member content.
function fixtureFiles(syncJson) {
  const fm = (lines, body) => `---\n${lines.join('\n')}\n---\n\n${body}`;
  const files = {
    'README.md': '# Orbit E2E vault\n\nA synthetic vault for the Orbit collaboration suite end-to-end harness. Nothing here is real team data.\n',
    '.gitattributes': '* text=auto eol=lf\n.split-explorer merge=union\n',
    '.split-explorer': '# Agent rules for this vault (synthetic)\n/Agent\n/tools\n',
    '.agents/skills/demo/SKILL.md': '# Demo skill\n\nA hidden folder that Split Explorer lists only while Show hidden items is on.\n',
    'AGENTS.md': '# Agent entry (synthetic)\n\nStart here.\n',
    '项目/示例项目/项目说明.md': fm(['Author: [maint]', 'orbit_owner: maint'], '# 示例项目\n\n## 背景\n\n这是一个用于端到端测试的示例项目。\n\n## 目标\n\n- 验证同步\n- 验证通知\n'),
    '项目/协作测试/并发编辑.md': fm(['Author: [maint, bob]'], '# 并发编辑\n\n## 第一段\n\n春天的早晨，团队在讨论第一段的内容。\n\n## 第二段\n\n第二段描述了项目的进度和下一步计划。\n\n## 第三段\n\nThe third paragraph says the release is planned for Friday.\n'),
    '项目/协作测试/编辑保持.md': fm(['Author: [bob, maint]'], '# 编辑保持\n\n## 草稿\n\n这里是草稿区。\n\n## 结论\n\n暂无结论。\n'),
    '项目/拖拽测试/资料A.md': '# 资料 A\n\n人工区的一份资料。\n',
    '项目/拖拽测试/资料B.md': '# 资料 B\n\n另一份资料，将被归档。\n',
    '项目/拖拽测试/子目录/说明.md': '# 说明\n\n子目录里的说明。\n',
    '项目/智能体资料/提示词.md': fm(['workspace: agent'], '# 提示词\n\n智能体区的一份笔记。\n'),
    '项目/智能体资料/目标文件夹/占位.md': fm(['workspace: agent'], '# 占位\n\n智能体区的目标文件夹。\n'),
    '团队/成员与分工/团队分工.md': '# 团队分工\n\n- @maint：维护者\n- @bob：成员\n',
    '知识库/Getting started.md': '# Getting started\n\nAn English note in the knowledge base.\n\n## Links\n\n- [[项目说明]]\n',
    '指南/使用说明.md': '# 使用说明\n\n给成员的使用说明（合成内容）。\n',
    'Archive/项目/旧项目/记录.md': '# 旧记录\n\n已归档的内容。\n',
    'Agent/collaboration/README.md': '# Collaboration records\n\nGenerated by the Orbit plugins.\n',
    'Agent/collaboration/settings.json': JSON.stringify({ version: 1, rosterSource: '', watchedFolders: [''], excludedFolders: ['templates', 'attachments', 'tools', 'guides'] }, null, 2) + '\n',
    'Agent/collaboration/releases/.gitkeep': '',
    'tools/obsidian/sync.json': JSON.stringify(syncJson, null, 2) + '\n',
    '.obsidian/app.json': JSON.stringify({ readableLineLength: true, promptDelete: false, nativeMenus: false, alwaysUpdateLinks: true }, null, 2) + '\n',
    '.obsidian/community-plugins.json': JSON.stringify(PLUGINS, null, 2) + '\n',
    '.gitignore': [
      '# Mirrors TeamHub: Obsidian team configuration is shared, device files stay local.',
      '.obsidian/*', '!.obsidian/app.json', '!.obsidian/appearance.json', '!.obsidian/community-plugins.json', '!.obsidian/core-plugins.json', '!.obsidian/types.json',
      '!.obsidian/plugins/', '.obsidian/plugins/*', ...PLUGINS.map(id => `!.obsidian/plugins/${id}/`),
      '.obsidian/plugins/*/*', '!.obsidian/plugins/*/main.js', '!.obsidian/plugins/*/manifest.json', '!.obsidian/plugins/*/styles.css',
      '.trash/', '.DS_Store', 'Thumbs.db', '私有/', ''].join('\n'),
  };
  return files;
}

// The team policies the round-5 contract (brief §2.4) asks for: every plugin shared except device bindings.
export function defaultSyncJson() {
  return {
    schema: 1, maintainers: [MAINTAINER],
    plugins: {
      'orbit-identity': { policy: 'shared' },
      'orbit-board': { policy: 'shared' },
      'orbit-decisions': { policy: 'shared' },
      'orbit-comments': { policy: 'shared' },
      'orbit-notify': { policy: 'shared', local: ['schema', 'actors'] },
      'orbit-split-explorer': { policy: 'shared', local: ['author', 'history'] },
      'orbit-diagrams': { policy: 'shared' },
      // The post cache, its size and its refresh interval stay on each device (TeamHub's policy since Orbit Collab 0.0.7).
      'orbit-tweet-card': { policy: 'shared', local: ['cache', 'settings.cacheSize', 'settings.refreshHours'] },
      'orbit-sync': { policy: 'local' },
    },
    startup: [{ view: 'orbit-notify-inbox', place: 'right' }],
  };
}

async function writeTree(base, files) {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(base, ...rel.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

// Builds the six bundled plugins with build.mjs --out and copies the source build files of Split Explorer, Diagrams and Tweet Card.
export async function buildPlugins(out) {
  await mkdir(out, { recursive: true });
  await run(process.execPath, [path.join(CORE, 'build.mjs'), '--out', out], { cwd: CORE, maxBuffer: 16 * 1024 * 1024 });
  for (const [id, directory] of Object.entries(SOURCE_PLUGINS)) {
    const target = path.join(out, id);
    await mkdir(target, { recursive: true });
    for (const name of ['main.js', 'manifest.json', 'styles.css']) await cp(path.join(OBSIDIAN_SRC, directory, name), path.join(target, name));
  }
  const versions = {};
  for (const id of PLUGINS) versions[id] = JSON.parse(await readFile(path.join(out, id, 'manifest.json'), 'utf8')).version;
  return versions;
}

// Creates the whole environment and returns its description (also saved as <root>/env.json).
export async function createEnv({ devices = DEFAULT_DEVICES, syncJsonFile = null, tmp = process.env.ORBIT_E2E_TMP || os.tmpdir() } = {}) {
  if (devices.length > PORT_MAX - PORT_BASE + 1) throw new Error(`At most ${PORT_MAX - PORT_BASE + 1} devices (ports ${PORT_BASE}–${PORT_MAX}).`);
  const root = await assertIsolated(await mkdtemp(path.join(tmp, PREFIX)));
  const seedHome = path.join(root, 'seed-home'), remote = path.join(root, 'remote.git'), seed = path.join(root, 'seed');
  await mkdir(seedHome, { recursive: true });
  let syncJson = defaultSyncJson();
  if (syncJsonFile) { syncJson = JSON.parse(await readFile(syncJsonFile, 'utf8')); syncJson.maintainers = [MAINTAINER]; }
  // Plugins first: a build failure leaves no half-made vault behind.
  const build = path.join(root, 'build'), versions = await buildPlugins(build);
  await git(root, ['init', '-q', '--bare', '-b', 'collab', remote], seedHome);
  await mkdir(seed, { recursive: true });
  const files = fixtureFiles(syncJson), bootstrap = { 'tools/obsidian/sync.json': files['tools/obsidian/sync.json'] };
  delete files['tools/obsidian/sync.json'];
  await git(seed, ['init', '-q', '-b', 'collab'], seedHome);
  await writeTree(seed, bootstrap);
  await git(seed, ['add', '-A'], seedHome);
  await git(seed, ['-c', `user.name=${BOOTSTRAP}`, '-c', `user.email=${noreply(BOOTSTRAP)}`, 'commit', '-q', '-m', `chore: team settings name ${MAINTAINER} as maintainer`], seedHome);
  await writeTree(seed, files);
  for (const id of PLUGINS) await cp(path.join(build, id), path.join(seed, '.obsidian', 'plugins', id), { recursive: true });
  await git(seed, ['config', 'user.name', MAINTAINER], seedHome);
  await git(seed, ['config', 'user.email', noreply(MAINTAINER)], seedHome);
  await git(seed, ['add', '-A'], seedHome);
  await git(seed, ['commit', '-q', '-m', 'chore: synthetic fixture vault'], seedHome);
  await git(seed, ['remote', 'add', 'origin', remote], seedHome);
  await git(seed, ['push', '-q', '-u', 'origin', 'collab'], seedHome);
  await rm(seed, { recursive: true, force: true });
  const list = [];
  for (const [index, device] of devices.entries()) {
    const dir = path.join(root, 'devices', device.name), home = path.join(dir, 'home'), vault = path.join(dir, `vault-${device.name}`);
    await mkdir(home, { recursive: true }); await mkdir(path.join(dir, 'userdata'), { recursive: true });
    await writeFile(path.join(home, '.gitconfig'), '');
    await git(dir, ['clone', '-q', '--branch', 'collab', remote, vault], home);
    await git(vault, ['config', 'user.name', device.login], home);
    await git(vault, ['config', 'user.email', noreply(device.login)], home);
    await git(vault, ['config', 'commit.gpgsign', 'false'], home);
    list.push({ ...device, email: noreply(device.login), dir, home, userdata: path.join(dir, 'userdata'), vault, port: PORT_BASE + index, log: path.join(dir, 'obsidian.log') });
  }
  const env = { root, remote, build, versions, maintainer: MAINTAINER, devices: list, created: new Date().toISOString() };
  await writeFile(path.join(root, 'env.json'), JSON.stringify(env, null, 2) + '\n');
  return env;
}

// Removes an environment root; only folders created by createEnv (prefix and env.json, under the temp folder).
export async function destroyEnv(root) {
  const real = await realpath(root);
  const tmp = await realpath(process.env.ORBIT_E2E_TMP || os.tmpdir());
  if (!path.basename(real).startsWith(PREFIX) || path.dirname(real) !== tmp) throw new Error(`Not an e2e environment: ${real}`);
  await stat(path.join(real, 'env.json'));
  await rm(real, { recursive: true, force: true });
}

// Lists leftover environments (for cleanup after an interrupted run).
export async function listEnvs(tmp = process.env.ORBIT_E2E_TMP || os.tmpdir()) {
  return (await readdir(tmp)).filter(name => name.startsWith(PREFIX) && name !== 'orbit-e2e-results').map(name => path.join(tmp, name));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const option = name => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  if (command === 'create') console.log(JSON.stringify(await createEnv({ devices: parseDevices(option('--devices')), syncJsonFile: option('--sync-json') }), null, 2));
  else if (command === 'destroy' && rest[0]) { await destroyEnv(rest[0]); console.log(`Removed ${rest[0]}`); }
  else if (command === 'list') console.log((await listEnvs()).join('\n'));
  else { console.error('Usage: node env.mjs create [--devices name[:login],…] [--sync-json <file>] | destroy <root> | list'); process.exit(2); }
}
