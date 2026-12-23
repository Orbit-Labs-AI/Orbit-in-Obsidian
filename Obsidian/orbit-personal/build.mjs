#!/usr/bin/env node
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  KIT_STYLES_PATH,
  bundleCommonJs,
  computeSuiteBuild,
  kitRulesInStylesheet,
  readKitStyleRules,
} from '../orbit-core/build/bundler.mjs';
import { generatedMirrorText, rerunWithAcorn } from '../orbit-core/build/comments.mjs';
import { suiteMirrors } from '../orbit-core/build/outputs.mjs';

export const BANNED = /\b(?:teams?|teammates?|collaborat\w*|members?|assignees?|assigned|owners?|authors?|mentions?|mentioned|permissions?|decisions?|votes?|voting|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|讨论|分配|与我相关|维护者|管理员/i;

export const PLUGINS = Object.freeze([
  { id: 'orbit-personal', entry: 'src/plugin.js' },
  { id: 'orbit-board', entry: 'src/plugin.js' },
  { id: 'orbit-notify', entry: 'src/plugin.js' },
  { id: 'orbit-split-explorer', entry: 'src/plugin.js' },
  { id: 'orbit-diagrams', entry: 'src/plugin.js' },
  { id: 'orbit-pdf', entry: 'src/plugin.js' },
  { id: 'orbit-projects', entry: 'src/plugin.js' },
  { id: 'orbit-tweet-card', entry: 'src/plugin.js' },
]);
export const KITLESS_PLUGINS = Object.freeze(['orbit-diagrams', 'orbit-tweet-card']);

export const PROCESS_MODULES = Object.freeze({
  'orbit-personal': Object.freeze(['orbit-core/node/git-history.js']),
  'orbit-projects': Object.freeze(['orbit-personal/plugins/orbit-projects/src/auth.js']),
});
export const SHARED_STYLESHEETS = Object.freeze({ 'orbit-personal': Object.freeze(['orbit-core/comments/styles.css']) });
export const SHARED_COLLAB_MODULES = Object.freeze({
  'orbit-board': Object.freeze(['orbit-core/collab/closed-draft.js']),
  'orbit-notify': Object.freeze([
    'orbit-core/collab/agent-identity.js',
    'orbit-core/collab/agent-tags.js',
    'orbit-core/collab/excerpt.js',
    'orbit-core/collab/flash.js',
    'orbit-core/collab/identities.js',
    'orbit-core/collab/person-style.js',
    'orbit-core/collab/reveal.js',
  ]),
  'orbit-personal': Object.freeze([
    'orbit-core/collab/agent-identity.js',
    'orbit-core/collab/agent-tags.js',
    'orbit-core/collab/anchor-follow.js',
    'orbit-core/collab/anchor-track.js',
    'orbit-core/collab/assignees.js',
    'orbit-core/collab/changes-view.js',
    'orbit-core/collab/changes.js',
    'orbit-core/collab/closed-draft.js',
    'orbit-core/collab/comment-anchor.js',
    'orbit-core/collab/comment-origin.js',
    'orbit-core/collab/comment-read-model.js',
    'orbit-core/collab/comment-records.js',
    'orbit-core/collab/comment-render.js',
    'orbit-core/collab/comment-selector.js',
    'orbit-core/collab/document-state.js',
    'orbit-core/collab/editing.js',
    'orbit-core/collab/excerpt.js',
    'orbit-core/collab/flash.js',
    'orbit-core/collab/history-source.js',
    'orbit-core/collab/identities.js',
    'orbit-core/collab/mentions.js',
    'orbit-core/collab/notification-links.js',
    'orbit-core/collab/passage-place.js',
    'orbit-core/collab/person-style.js',
    'orbit-core/collab/piece-index.js',
    'orbit-core/collab/reveal.js',
    'orbit-core/collab/row-match.js',
    'orbit-core/collab/row-weigh.js',
    'orbit-core/collab/structure.js',
    'orbit-core/collab/text-rows.js',
    'orbit-core/collab/ui-kit.js',
    'orbit-core/collab/version-map.js',
  ]),
});
const COLLAB_MODULE = /^orbit-core\/(?:collab|locales\/collab)\//;

export const PERSONAL_MIRRORS = suiteMirrors('personal');
export const KIT_RULES_SHOWN = 3;

const AGENT_MAIN_TAIL = "await runCli('auto');";
const AGENT_PERSONAL_TAIL = "await runCli('personal');";
const USAGE = 'Usage: node build.mjs [--check | --out <dir>]';

async function readTextIfPresent(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function mirrorStates({ obsidianRoot, repoRoot }) {
  const states = [];
  for (const mirror of PERSONAL_MIRRORS) {
    const text = generatedMirrorText(mirror.source, await readFile(path.join(repoRoot, mirror.source), 'utf8'));
    const target = path.join(obsidianRoot, mirror.path);
    states.push({ mirror, target, text, current: await readTextIfPresent(target) === text });
  }
  return states;
}

export function ownRulesProblem(relPath, css, kitRules) {
  const found = kitRulesInStylesheet(css, kitRules);
  if (!found.length) return null;
  const shown = found.slice(0, KIT_RULES_SHOWN).map(({ layer, rule }) => (layer ? `${layer}: ${rule.slice(0, 120)}` : `the core block marker ${rule}`));
  return `${relPath} carries ${found.length} rule(s) of ${KIT_STYLES_PATH} (${shown.join(' | ')}). A plugin stylesheet holds its own rules only; orbit-core/ui/kit-styles.js adds the kit to each window.`;
}

export function collabProblems(pluginId, modules) {
  const allowed = SHARED_COLLAB_MODULES[pluginId] || [];
  return [...modules].filter(id => COLLAB_MODULE.test(id) && !allowed.includes(id));
}

export function processProblems(pluginId, sources) {
  const allowed = PROCESS_MODULES[pluginId] || [];
  return [...sources].filter(([id, code]) => !allowed.includes(id) && code.includes('child_process')).map(([id]) => id);
}

export function wordingProblems(id, code) {
  const problems = [];
  if (id.includes('/locales/') || id.endsWith('/src/catalog.js')) {
    for (const match of code.matchAll(/^\s*(["'])((?:\\.|(?!\1).)*)\1\s*:\s*(["'])((?:\\.|(?!\3).)*)\3/gm)) {
      const hit = [match[2], match[4]].find(text => BANNED.test(text));
      if (hit) problems.push(`${id}: ${hit.slice(0, 80)}`);
    }
    return problems;
  }
  if (id === 'orbit-core/split-explorer/strings-core.js' || id === 'orbit-personal/plugins/orbit-split-explorer/src/personal-strings.js') {
    for (const match of code.matchAll(/^\s*(?:(["'])((?:\\.|(?!\1).)*)\1|([A-Za-z0-9_]+))\s*:\s*(["'])((?:\\.|(?!\4).)*)\4/gm)) {
      const hit = [match[2] || match[3] || '', match[5]].find(text => BANNED.test(text));
      if (hit) problems.push(`${id}: ${hit.slice(0, 80)}`);
    }
    return problems;
  }
  if (!id.endsWith('.js')) return problems;
  for (const match of code.matchAll(/\bt\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) {
    if (BANNED.test(match[2])) problems.push(`${id}: t(${match[1]}${match[2].slice(0, 80)}${match[1]})`);
  }
  return problems;
}

export async function buildPersonal({ toolDir, outDir = null, check = false } = {}) {
  const tool = await realpath(toolDir);
  const obsidianRoot = path.dirname(tool);
  const coreRoot = path.join(obsidianRoot, 'orbit-core');
  const repoRoot = path.dirname(obsidianRoot);
  const out = outDir ? path.resolve(outDir) : path.join(tool, 'dist');
  const writesSources = !check && !outDir;
  const license = (await readFile(path.join(repoRoot, 'LICENSE'), 'utf8')).trim();
  const suite = JSON.parse(await readFile(path.join(tool, 'suite.json'), 'utf8'));
  const suiteBuild = computeSuiteBuild({ suiteVersion: suite.version, suiteDate: suite.date });
  const kitRules = await readKitStyleRules(path.join(obsidianRoot, ...KIT_STYLES_PATH.split('/')));

  for (const state of await mirrorStates({ obsidianRoot, repoRoot })) {
    if (state.current) continue;
    if (!writesSources) throw new Error(`Stale generated mirror: ${state.mirror.path}; run node build.mjs first`);
    await writeFile(state.target, state.text);
    console.log(`Built ${state.mirror.path} from ${state.mirror.source}`);
  }

  const built = [];
  const bundled = new Set();
  for (const plugin of PLUGINS) {
    const folder = path.join(tool, 'plugins', plugin.id);
    const processModules = PROCESS_MODULES[plugin.id] || [];
    const result = await bundleCommonJs({
      entryFile: path.join(folder, plugin.entry),
      sourceRoot: obsidianRoot,
      allowedRoots: [tool, coreRoot],
      forbidChildProcess: processModules.length === 0,
      license,
      banner: `// Generated by orbit-personal/build.mjs: ${suite.name} ${suite.version}. Do not edit this installed copy.`,
      suiteBuild,
      validateSyntax: true,
    });
    for (const id of result.modules) bundled.add(id);
    if (KITLESS_PLUGINS.includes(plugin.id) && result.bundle.includes(KIT_STYLES_PATH)) throw new Error(`${plugin.id} must carry no kit stylesheet (docs/design.md)`);
    const collab = collabProblems(plugin.id, result.modules);
    if (collab.length) throw new Error(`${plugin.id} bundles Collab modules that docs/design.md does not list as shared: ${collab.join(', ')}`);
    if (processModules.length) {
      const sources = [];
      for (const id of result.modules) sources.push([id, await readFile(path.join(obsidianRoot, id), 'utf8')]);
      const named = processProblems(plugin.id, sources);
      if (named.length) throw new Error(`${named.join(', ')} name child_process; in ${plugin.id} only ${processModules.join(', ')} may start a process (docs/design.md, Code rules)`);
    }

    const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
    if (manifest.id !== plugin.id) throw new Error(`plugins/${plugin.id}/manifest.json has the id ${manifest.id}`);
    if (manifest.version !== suite.version) {
      throw new Error(`plugins/${plugin.id}/manifest.json is ${manifest.version}; suite.json says ${suite.version}`);
    }

    let stylesheet = await readFile(path.join(folder, 'styles.css'), 'utf8');
    const problem = ownRulesProblem(`plugins/${plugin.id}/styles.css`, stylesheet, kitRules);
    if (problem) throw new Error(`Plugin stylesheet carries kit rules: ${problem}`);
    for (const shared of SHARED_STYLESHEETS[plugin.id] || []) {
      const text = await readFile(path.join(obsidianRoot, shared), 'utf8');
      const sharedProblem = ownRulesProblem(shared, text, kitRules);
      if (sharedProblem) throw new Error(`Shared stylesheet carries kit rules: ${sharedProblem}`);
      stylesheet = `${stylesheet.replace(/\n*$/, '\n')}${text}`;
    }

    built.push({
      id: plugin.id,
      modules: result.modules,
      files: {
        'main.js': result.bundle,
        'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
        'styles.css': stylesheet,
      },
    });
  }

  const wording = [];
  for (const id of bundled) wording.push(...wordingProblems(id, await readFile(path.join(obsidianRoot, id), 'utf8')));
  if (wording.length) throw new Error(`Interface text holds a word that docs/design.md bans:\n  ${wording.join('\n  ')}`);

  const coreAgentSource = await readFile(path.join(coreRoot, 'node', 'agent.mjs'), 'utf8');
  if (!coreAgentSource.includes(AGENT_MAIN_TAIL)) {
    throw new Error('orbit-core/node/agent.mjs does not contain the expected CLI entry call.');
  }
  const distAgent = coreAgentSource.replace(AGENT_MAIN_TAIL, AGENT_PERSONAL_TAIL);

  if (!check) {
    for (const plugin of built) {
      const folder = path.join(out, plugin.id);
      await mkdir(folder, { recursive: true });
      for (const [name, content] of Object.entries(plugin.files)) await writeFile(path.join(folder, name), content);
      console.log(`Built ${plugin.id} into ${folder}`);
    }
    await mkdir(out, { recursive: true });
    await writeFile(path.join(out, 'agent.mjs'), distAgent);
    await writeFile(path.join(out, 'suite.json'), `${JSON.stringify(suite, null, 2)}\n`);
  }

  return { built, bundled, suite, out };
}

export function parseArguments(args) {
  const options = { check: false, out: null };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--check' && !options.check) options.check = true;
    else if (arg === '--out' && options.out === null && args[index + 1] && !args[index + 1].startsWith('--')) options.out = args[++index];
    else return null;
  }
  return options.check && options.out !== null ? null : options;
}

async function runAsCommand() {
  const args = process.argv.slice(2);
  const options = parseArguments(args);
  if (!options) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const rerunStatus = rerunWithAcorn(fileURLToPath(import.meta.url), args);
  if (rerunStatus !== null) {
    process.exitCode = rerunStatus;
    return;
  }
  const toolDir = path.dirname(fileURLToPath(import.meta.url));
  const result = await buildPersonal({ toolDir, outDir: options.out, check: options.check });
  if (options.check) console.log(`Verified ${result.built.length} plugins from ${result.bundled.size} modules`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) await runAsCommand();
