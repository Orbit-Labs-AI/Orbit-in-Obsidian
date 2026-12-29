#!/usr/bin/env node
import { mkdtemp, mkdir, writeFile, readFile, cp, copyFile, constants, rm, readdir, realpath, access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PLUGIN_FOLDERS } from '../plugins.mjs';
import { environmentWithoutGit } from '../../orbit-testkit/quiet-git.cjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
export const CORE = path.resolve(here, '..');
export const OBSIDIAN_SRC = path.resolve(CORE, '..');
export const BUILD_FILES = Object.freeze(['main.js', 'manifest.json', 'styles.css']);
export let PLUGINS = [];
export const MAINTAINER = 'maint';
export const BOOTSTRAP = createRequire(import.meta.url)('../../orbit-sync/src/config-policy.js').DEFAULT_MAINTAINERS[0] || MAINTAINER;
export const PREFIX = 'orbit-e2e-';
export const ROOT_MARKER = '.orbit-e2e-root';
const PORT_ENV = Number(process.env.ORBIT_E2E_PORT_BASE);
export const PORT_BASE = Number.isInteger(PORT_ENV) && PORT_ENV >= 1024 && PORT_ENV <= 65520 ? PORT_ENV : 9350, PORT_MAX = PORT_BASE + 9;
export const OBSIDIAN_ASAR = process.env.ORBIT_E2E_OBSIDIAN_ASAR || '';
export const READY_BUILD = process.env.ORBIT_E2E_BUILD || '';
export const DEFAULT_DEVICES = [{ name: 'maint', login: MAINTAINER }, { name: 'bob1', login: 'bob' }, { name: 'bob2', login: 'bob' }];

export function gitEnv(home) {
  return { ...environmentWithoutGit(), HOME: home, USERPROFILE: home, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
}
export async function git(cwd, args, home, extraEnv = {}) {
  const { stdout } = await run('git', args, { cwd, env: { ...gitEnv(home), ...extraEnv }, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}
export const noreply = login => `${login}@users.noreply.github.com`;

const present = async file => { try { await access(file); return true; } catch { return false; } };
export const isInside = (child, parent) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };

async function existingAncestor(folder) {
  let current = path.resolve(folder);
  while (!await present(current) && path.dirname(current) !== current) current = path.dirname(current);
  return current;
}

export async function resolvedPath(folder) {
  const target = path.resolve(folder), anchor = await existingAncestor(target);
  return path.join(await realpath(anchor), path.relative(anchor, target));
}

export async function isolationProblem(folder) {
  const real = await resolvedPath(folder), existing = await realpath(await existingAncestor(folder));
  const checkout = await realpath(path.resolve(OBSIDIAN_SRC, '..')).catch(() => path.resolve(OBSIDIAN_SRC, '..'));
  if (isInside(real, checkout)) return `it is inside the Orbit Tools checkout ${checkout}`;
  if (/Orbit Labs[\\/]TeamHub([\\/]|$)/.test(real)) return 'it is inside TeamHub';
  for (let current = real; ; current = path.dirname(current)) {
    if (await present(path.join(current, '.obsidian'))) return `it is inside the vault ${current}`;
    if (await present(path.join(current, 'TeamHub')) && await present(path.join(current, 'AGENTS.md'))) return `it is inside the Orbit Labs workspace ${current}`;
    if (path.dirname(current) === current) break;
  }
  try {
    const top = (await run('git', ['rev-parse', '--show-toplevel'], { cwd: existing, env: gitEnv(existing) })).stdout.trim();
    if (top) return `it is inside the Git work tree ${top}`;
  } catch { return null; }
  return null;
}

export async function assertIsolated(folder) {
  const problem = await isolationProblem(folder);
  if (problem) throw new Error(`Refusing e2e root in ${folder}: ${problem}.`);
  return resolvedPath(folder);
}

export function parseDevices(spec) {
  if (!spec) return DEFAULT_DEVICES.map(device => ({ ...device }));
  return spec.split(',').map(part => part.trim()).filter(Boolean).map(part => { const [name, login = name] = part.split(':'); return { name, login }; });
}

function teamhubFiles(syncJson, plugins) {
  const fm = (lines, body) => `---\n${lines.join('\n')}\n---\n\n${body}`;
  const dated = ['added: 2026-11-01', 'updated: 2026-11-01'];
  const agentPage = tag => [...dated, 'Author: []', 'Agent:', '  - e2e:synthetic', 'origin: agent', 'status: review', 'orbit_reviewers:', '  - bob', 'tags:', `  - ${tag}`];
  return {
    'README.md': '# Orbit E2E vault (TeamHub shape)\n\nA synthetic vault for the end-to-end harness. Nothing here is real team data.\n',
    'AGENTS.md': '# Agent entry (synthetic)\n\nStart here.\n',
    '.gitattributes': '* text=auto eol=lf\n',
    '.split-explorer': ['# Orbit Split View: Agent rules (synthetic, as in TeamHub)', 'AGENTS.md', '/README.md', '/Guides', '/Memory', '/Templates', '/Tools', '/Attachments', '/Collaboration', '/Archive', 'record: 迭代记录*/', 'audit: *调研/', ''].join('\n'),
    '.agents/skills/demo/SKILL.md': '# Demo skill\n\nA hidden folder.\n',
    'Guides/README.md': fm(dated, '# Guides index\n\nSynthetic rules.\n'),
    'Memory/README.md': fm(dated, '# Memory index\n\nSynthetic memory.\n'),
    'Memory/Members/bob.md': fm(dated, '# bob\n\nMember memory (synthetic).\n'),
    'Tools/README.md': fm(dated, '# Tools index\n\nSynthetic tools.\n'),
    'Attachments/README.md': fm(dated, '# Attachments\n\nSynthetic.\n'),
    'Tools/obsidian/sync.json': JSON.stringify(syncJson, null, 2) + '\n',
    'Tools/obsidian/protection.json': JSON.stringify({ schema: 1, paths: ['AGENTS.md', 'README.md', '.agents/', '.gitignore', '.gitattributes', '.split-explorer', 'Guides/', 'Memory/', 'Templates/', 'Tools/'], allow: ['Memory/Members/{login}.md', 'Memory/Members/{login}/'], topLevel: true, gitHook: true, privateFolder: '私有' }, null, 2) + '\n',
    'Tools/obsidian/plugins/orbit-split-explorer.json': JSON.stringify({ property: 'workspace', language: 'zh', rules: ['AGENTS.md', '/Archive'], labels: true, position: 'below', moves: 'vault', showHidden: false, hiddenSection: 'agent', hidden: [], layout: 'panes', switcher: '公司 = building-2\n团队 = users-round\n知识与指南 = library\n\n产品与研发 = flask-conical\n市场与增长 = trending-up', memberRoot: '团队', newestFirst: true, hiddenExtensions: ['json'] }, null, 2) + '\n',
    'Collaboration/store.json': JSON.stringify({ schema: 1, layout: 2, from: 'Agent/collaboration', movedBy: MAINTAINER, movedAt: '2026-10-29T01:07:13.700Z' }, null, 2) + '\n',
    'Collaboration/README.md': fm([...dated, 'workspace: agent'], '# Collaboration records\n\nGenerated by the Orbit plugins (synthetic).\n'),
    'Collaboration/team/scope.json': JSON.stringify({ version: 1, rosterSource: '', watchedFolders: [''], excludedFolders: ['Guides', 'Memory', 'Templates', 'Tools', 'Attachments', 'Collaboration/records', 'Collaboration/log', 'Collaboration/state', 'Collaboration/reports'], maxFiles: 5000, maxFileBytes: 1048576 }, null, 2) + '\n',
    'Collaboration/team/team.json': JSON.stringify({ schema: 1, tieBreaker: MAINTAINER, decisionFormat: 1, changedBy: MAINTAINER, changedAt: '2026-10-22T06:01:36.000Z' }, null, 2) + '\n',
    'Collaboration/records/releases/.gitkeep': '',
    '公司/会议记录/2026-11-01-周会.md': fm([...dated, 'Author:', '  - maint'], '## 议题\n\n- 进度同步\n- 下周计划\n'),
    '团队/分工.md': fm([...dated, 'Author:', '  - maint'], '- @maint：维护者\n- @bob：成员\n'),
    '知识与指南/使用说明.md': fm([...dated, 'Author:', '  - maint'], '给成员的使用说明（合成内容）。\n\n## 第一步\n\n打开分栏。\n'),
    '产品与研发/示例项目/项目说明.md': fm([...dated, 'Author:', '  - maint', 'orbit_owner: maint'], '## 背景\n\n这是一个用于端到端测试的示例项目。\n\n## 目标\n\n- 验证同步\n- 验证通知\n'),
    '产品与研发/示例项目/设计/接口设计.md': fm([...dated, 'Author:', '  - bob'], '## 接口\n\n第一版接口说明。\n'),
    '产品与研发/示例项目/迭代记录/2026-11-01-Feature 1.md': fm(agentPage('orbit/log'), '> [!danger] Agent 撰写 · 待 bob 审阅\n\n## 变更\n\n- 第一轮迭代记录。\n'),
    '产品与研发/示例项目/迭代记录/2026-10-20-ADR 存储格式.md': fm([...dated, 'Author: []', 'tags:', '  - orbit/log/adr'], '## 决定\n\n采用每任务一个文件。\n'),
    '产品与研发/示例项目/Agent 调研/2026-11-02-竞品调研.md': fm(agentPage('orbit/agent'), '> [!danger] Agent 撰写 · 待 bob 审阅\n\n## 结论\n\n合成的调研结论。\n'),
    '产品与研发/协作测试/并发编辑.md': fm([...dated, 'Author:', '  - maint', '  - bob'], '## 第一段\n\n春天的早晨，团队在讨论第一段的内容。\n\n## 第二段\n\n第二段描述了项目的进度和下一步计划。\n'),
    '市场与增长/推广计划.md': fm([...dated, 'Author:', '  - bob'], '## 渠道\n\n- 社区\n- 公众号\n'),
    'Archive/项目/旧项目/记录.md': '# 旧记录\n\n已归档的内容。\n',
    '.obsidian/app.json': JSON.stringify({ readableLineLength: true, promptDelete: false, nativeMenus: false, alwaysUpdateLinks: true, newFileLocation: 'current', trashOption: 'local' }, null, 2) + '\n',
    '.obsidian/community-plugins.json': JSON.stringify(plugins, null, 2) + '\n',
    '.gitignore': ignoreLines(plugins),
  };
}
const ignoreLines = plugins => [
  '# Mirrors TeamHub: Obsidian team configuration is shared, device files stay local.',
  '.obsidian/*', '!.obsidian/app.json', '!.obsidian/appearance.json', '!.obsidian/community-plugins.json', '!.obsidian/core-plugins.json', '!.obsidian/types.json',
  '!.obsidian/plugins/', '.obsidian/plugins/*', ...plugins.map(id => `!.obsidian/plugins/${id}/`),
  '.obsidian/plugins/*/*', '!.obsidian/plugins/*/main.js', '!.obsidian/plugins/*/manifest.json', '!.obsidian/plugins/*/styles.css',
  '.trash/', '.DS_Store', 'Thumbs.db', '私有/', ''].join('\n');

function fixtureFiles(syncJson, plugins) {
  const fm = (lines, body) => `---\n${lines.join('\n')}\n---\n\n${body}`;
  const files = {
    'README.md': '# Orbit E2E vault\n\nA synthetic vault for the Team edition of Orbit in Obsidian end-to-end harness. Nothing here is real team data.\n',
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
    '.obsidian/app.json': JSON.stringify({ readableLineLength: true, promptDelete: false, nativeMenus: false, alwaysUpdateLinks: true, trashOption: 'local' }, null, 2) + '\n',
    '.obsidian/community-plugins.json': JSON.stringify(plugins, null, 2) + '\n',
    '.gitignore': ignoreLines(plugins),
  };
  return files;
}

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
      'orbit-tweet-card': { policy: 'shared', local: ['cache', 'settings.cacheSize', 'settings.refreshHours'] },
      'orbit-projects': { policy: 'shared', local: ['source', 'openIn', 'lastProject'] },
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

export async function buildPlugins(out, { source = OBSIDIAN_SRC, current = true } = {}) {
  await mkdir(out, { recursive: true });
  const core = path.join(source, 'orbit-collab-core');
  if (READY_BUILD && source === OBSIDIAN_SRC) await cp(READY_BUILD, out, { recursive: true });
  else await run(process.execPath, [path.join(core, 'build.mjs'), '--out', out], { cwd: core, maxBuffer: 16 * 1024 * 1024 });
  const built = new Set(await readdir(out));
  for (const [id, directory] of Object.entries(PLUGIN_FOLDERS)) {
    if (built.has(id) || !(await present(path.join(source, directory, 'manifest.json')))) continue;
    const target = path.join(out, id);
    await mkdir(target, { recursive: true });
    for (const name of BUILD_FILES) if (await present(path.join(source, directory, name))) await cp(path.join(source, directory, name), path.join(target, name));
  }
  const plugins = [], versions = {};
  for (const folder of (await readdir(out)).sort()) {
    const manifest = JSON.parse(await readFile(path.join(out, folder, 'manifest.json'), 'utf8'));
    if (manifest.id !== folder) throw new Error(`Build folder ${folder} holds plugin ${manifest.id}`);
    plugins.push(manifest.id); versions[manifest.id] = manifest.version;
  }
  plugins.sort((a, b) => (a === 'orbit-identity' ? -1 : b === 'orbit-identity' ? 1 : 0));
  if (current) PLUGINS = plugins;
  return { plugins, versions };
}

export async function extractTree(ref, target) {
  const repo = path.resolve(OBSIDIAN_SRC, '..');
  await mkdir(target, { recursive: true });
  const archive = path.join(target, 'tree.tar');
  await run('git', ['-C', repo, 'archive', '--format=tar', '-o', archive, ref, 'Obsidian', 'LICENSE', 'Pi/pi-notify/shared/notification.js'], { env: environmentWithoutGit(), maxBuffer: 16 * 1024 * 1024 });
  await run('tar', ['-xf', archive, '-C', target]);
  await rm(archive, { force: true });
  return path.join(target, 'Obsidian');
}

export async function createEnv({ devices = DEFAULT_DEVICES, syncJsonFile = null, tmp = process.env.ORBIT_E2E_TMP || os.tmpdir(), fixture = 'classic', from = null, buildRef = null } = {}) {
  if (!['classic', 'teamhub'].includes(fixture)) throw new Error(`Unknown fixture ${fixture}`);
  if (from && buildRef) throw new Error('An environment starts on one older build: from or buildRef, not both.');
  if (devices.length > PORT_MAX - PORT_BASE + 1) throw new Error(`At most ${PORT_MAX - PORT_BASE + 1} devices (ports ${PORT_BASE}–${PORT_MAX}).`);
  const base = await assertIsolated(tmp);
  const root = await mkdtemp(path.join(base, PREFIX));
  await writeFile(path.join(root, ROOT_MARKER), '');
  try {
    return await populateEnv(root, { devices, syncJsonFile, fixture, from, buildRef });
  } catch (error) {
    await rm(root, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function prepareProfile(userdata, { asar = OBSIDIAN_ASAR } = {}) {
  await mkdir(userdata, { recursive: true });
  await writeFile(path.join(userdata, 'obsidian.json'), JSON.stringify({ updateDisabled: true }));
  if (!asar) return;
  if (!/^obsidian-\d+\.\d+\.\d+\.asar$/.test(path.basename(asar))) throw new Error(`ORBIT_E2E_OBSIDIAN_ASAR must name a file obsidian-<version>.asar: ${asar}`);
  await copyFile(asar, path.join(userdata, path.basename(asar)), constants.COPYFILE_FICLONE);
}

async function populateEnv(root, { devices, syncJsonFile, fixture, from, buildRef }) {
  const seedHome = path.join(root, 'seed-home'), remote = path.join(root, 'remote.git'), seed = path.join(root, 'seed');
  await mkdir(seedHome, { recursive: true });
  let syncJson = defaultSyncJson();
  if (syncJsonFile) { syncJson = JSON.parse(await readFile(syncJsonFile, 'utf8')); syncJson.maintainers = [MAINTAINER]; }
  const build = path.join(root, 'build'), nextBuild = from ? path.join(root, 'next-build') : null;
  const next = from ? await buildPlugins(nextBuild) : null;
  const oldObsidian = from || buildRef ? await extractTree(from || buildRef, path.join(root, 'old-src')) : null;
  let bootstrapAuthor = BOOTSTRAP;
  if (oldObsidian) {
    try {
      const oldBootstrap = createRequire(import.meta.url)(path.join(oldObsidian, 'orbit-sync', 'src', 'config-policy.js'))?.DEFAULT_MAINTAINERS?.[0];
      if (oldBootstrap) {
        bootstrapAuthor = oldBootstrap;
        if (!Array.isArray(syncJson.maintainers)) syncJson.maintainers = [MAINTAINER];
        if (!syncJson.maintainers.includes(oldBootstrap)) syncJson.maintainers.push(oldBootstrap);
      }
    } catch {}
  }
  const { plugins, versions } = oldObsidian ? await buildPlugins(build, { source: oldObsidian, current: false }) : await buildPlugins(build);
  const settingsFile = fixture === 'teamhub' ? 'Tools/obsidian/sync.json' : 'tools/obsidian/sync.json';
  await git(root, ['init', '-q', '--bare', '-b', 'collab', remote], seedHome);
  await mkdir(seed, { recursive: true });
  const files = fixture === 'teamhub' ? teamhubFiles(syncJson, plugins) : fixtureFiles(syncJson, plugins), bootstrap = { [settingsFile]: files[settingsFile] };
  delete files[settingsFile];
  await git(seed, ['init', '-q', '-b', 'collab'], seedHome);
  await writeTree(seed, bootstrap);
  await git(seed, ['add', '-A'], seedHome);
  await git(seed, ['-c', `user.name=${bootstrapAuthor}`, '-c', `user.email=${noreply(bootstrapAuthor)}`, 'commit', '-q', '-m', `chore: team settings name ${MAINTAINER} as maintainer`], seedHome);
  await writeTree(seed, files);
  for (const id of plugins) await cp(path.join(build, id), path.join(seed, '.obsidian', 'plugins', id), { recursive: true });
  await git(seed, ['config', 'user.name', MAINTAINER], seedHome);
  await git(seed, ['config', 'user.email', noreply(MAINTAINER)], seedHome);
  await git(seed, ['add', '-A'], seedHome);
  await git(seed, ['commit', '-q', '-m', 'chore: synthetic fixture vault'], seedHome);
  await git(seed, ['remote', 'add', 'origin', remote], seedHome);
  await git(seed, ['push', '-q', '-u', 'origin', 'collab'], seedHome);
  await rm(seed, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  const list = [];
  for (const [index, device] of devices.entries()) {
    const dir = path.join(root, 'devices', device.name), home = path.join(dir, 'home'), vault = path.join(dir, `vault-${device.name}`);
    await mkdir(home, { recursive: true }); await prepareProfile(path.join(dir, 'userdata'));
    await writeFile(path.join(home, '.gitconfig'), '');
    await git(dir, ['clone', '-q', '--branch', 'collab', remote, vault], home);
    await git(vault, ['config', 'user.name', device.login], home);
    await git(vault, ['config', 'user.email', noreply(device.login)], home);
    await git(vault, ['config', 'commit.gpgsign', 'false'], home);
    list.push({ ...device, email: noreply(device.login), dir, home, userdata: path.join(dir, 'userdata'), vault, port: PORT_BASE + index, log: path.join(dir, 'obsidian.log') });
  }
  const env = { root, remote, build, versions, plugins, fixture, from, buildRef, nextBuild, nextPlugins: next?.plugins || null, nextVersions: next?.versions || null, maintainer: MAINTAINER, devices: list, created: new Date().toISOString() };
  await writeFile(path.join(root, 'env.json'), JSON.stringify(env, null, 2) + '\n');
  return env;
}

export async function destroyEnv(root, { tmp = process.env.ORBIT_E2E_TMP || os.tmpdir() } = {}) {
  const real = await realpath(root);
  const base = await realpath(tmp);
  if (!path.basename(real).startsWith(PREFIX) || path.dirname(real) !== base) throw new Error(`Not an e2e environment: ${real}`);
  if (!await present(path.join(real, 'env.json')) && !await present(path.join(real, ROOT_MARKER))) throw new Error(`Not an e2e environment (neither env.json nor ${ROOT_MARKER}): ${real}`);
  await rm(real, { recursive: true, force: true });
}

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
