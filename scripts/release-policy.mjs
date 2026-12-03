#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const TOOLS = {
  translator: { directory: 'Hooks/translator', branch: 'translator', baseline: '0.6.1', manifests: ['package.json', 'claude-code/.claude-plugin/plugin.json'] },
  'pi-metrics': { directory: 'Pi/pi-metrics', branch: 'pi-metrics', baseline: '0.0.0', manifests: ['package.json'] },
  // Last documented local predecessor; only the 0.0.4 source snapshot is available.
  // See Pi/rich-markdown/docs/provenance.md; do not synthesize older release tags.
  'rich-markdown': { directory: 'Pi/rich-markdown', branch: 'rich-markdown', baseline: '0.0.3', manifests: ['package.json', 'package-lock.json'] },
  'pi-notify': { directory: 'Pi/pi-notify', branch: 'pi-notify', baseline: '0.0.0', manifests: ['package.json'] },
  'pi-antigravity': { directory: 'Pi/pi-antigravity', branch: 'pi-antigravity', baseline: '0.0.0', manifests: ['package.json', 'package-lock.json'] },
  // Orbit in Obsidian Personal: five Obsidian plugins for one person's vault, with their own sources (core/ and plugins/). It has
  // one version, in its package, in suite.json and in each plugin's manifest.
  'orbit-personal': { directory: 'Obsidian/orbit-personal', branch: 'orbit-personal', baseline: '0.0.0',
    manifests: ['package.json', 'suite.json', 'plugins/orbit-personal/manifest.json', 'plugins/orbit-board/manifest.json', 'plugins/orbit-notify/manifest.json', 'plugins/orbit-split-explorer/manifest.json', 'plugins/orbit-pdf/manifest.json'] },
  // One suite, Orbit in Obsidian Team: ten Obsidian plugins released together (eight bundled by the shared
  // core's build.mjs: the six core plugins, Orbit Projects and, from suite 0.1.0, Orbit Cards in the
  // tweet-card folder; plus Split Explorer and Diagrams, whose main.js is their source). The suite version lives in suite.json,
  // which also lists the version of each plugin in the release; the core package carries the same
  // version. Each plugin keeps its own version (baseline per plugin) and raises it only when its
  // shipped files change. Identity carries the suite version, and its BUILD constant is the suite's
  // release date, so device records name the suite build. Core, Identity, Board and Decisions were in
  // use as 0.0.2 before their first release. Split Explorer was its own tool until
  // split-explorer-v0.0.4; from suite 0.0.3 on it is released only through orbit-collab (the
  // split-explorer branch takes no new work), so its baseline is that last separate release. Diagrams
  // was its own tool until diagrams-v0.0.1 and joins the same way from suite 0.0.5 on (the diagrams
  // branch takes no new work). Tweet Card was its own tool until tweet-card-v0.0.4 and joins the same
  // way from suite 0.0.6 on (the tweet-card branch takes no new work). Orbit Projects, the tenth plugin,
  // is new in suite 0.1.0 and was never released on its own, so its baseline is 0.0.0 and its first
  // release is 0.0.1.
  'orbit-collab': {
    directory: 'Obsidian/orbit-collab-core', branch: 'orbit-collab', baseline: '0.0.1', manifests: ['package.json', 'suite.json'],
    paths: ['Obsidian/install.sh'], folders: ['Obsidian/installer'],
    suite: {
      name: 'Orbit in Obsidian Team', manifest: 'suite.json', host: 'Obsidian/orbit-identity',
      build: { file: 'Obsidian/orbit-identity/src/plugin.js', pattern: /^const BUILD = "(\d{4}\.\d{2}\.\d{2})";$/m },
    },
    shipped: ['main.js', 'manifest.json', 'styles.css'],
    plugins: {
      'Obsidian/orbit-identity': '0.0.1', 'Obsidian/orbit-board': '0.0.1', 'Obsidian/orbit-decisions': '0.0.1',
      'Obsidian/orbit-comments': '0.0.0', 'Obsidian/orbit-notify': '0.0.0', 'Obsidian/orbit-sync': '0.0.0',
      'Obsidian/split-explorer': '0.0.4', 'Obsidian/diagrams': '0.0.1', 'Obsidian/tweet-card': '0.0.4',
      'Obsidian/orbit-projects': '0.0.0',
    },
  },
};

const SHARED_PATHS = /^(?:README(?:\.zh-CN)?\.md|AGENTS\.md|CONTRIBUTING\.md|LICENSE|\.gitignore|\.pi-lens\.json|\.oxlintrc\.json|\.markdownlint(?:-cli2)?\.jsonc|\.yamllint\.yaml|\.github\/.*|docs\/.*|scripts\/.*|Obsidian\/orbit-core\/.*)$/;
const DATED_HEADING = /^## (\S+) (?:—|-) (\d{4}-\d{2}-\d{2})$/;

const ownsPath = (tool, file) => (tool.paths ?? []).includes(file) || [tool.directory, ...Object.keys(tool.plugins ?? {}), ...(tool.folders ?? [])].some(directory => file.startsWith(`${directory}/`));

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}`, { cause: error });
  }
}

function findDatedHeading(lines, version) {
  for (let index = 0; index < lines.length; index += 1) {
    const match = DATED_HEADING.exec(lines[index]);
    if (match && match[1] === version) return { index, date: match[2] };
  }
  return null;
}

export function parseVersion(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Expected a stable x.y.z version, received ${version}`);
  }
  const parts = version.split('.').map(Number);
  if (parts.some(part => !Number.isSafeInteger(part))) throw new Error('Version component is too large');
  return parts;
}

export function checkVersion(tool, before, after, approvals = []) {
  const previous = parseVersion(before), next = parseVersion(after);
  const patch = next[0] === previous[0] && next[1] === previous[1] && next[2] === previous[2] + 1;
  if (patch) return 'patch';
  const minor = next[0] === previous[0] && next[1] > previous[1] && next[2] === 0;
  const major = next[0] > previous[0] && next[1] === 0 && next[2] === 0;
  if ((minor || major) && approvals.includes(`${tool}-v${after}`)) return minor ? 'minor' : 'major';
  throw new Error(`${tool}: ${before} -> ${after} is not the next patch. Minor/major requires an exact maintainer approval; resets, skipped patches and prereleases are not allowed.`);
}

export function releaseNotes(text, version) {
  const lines = text.split('\n');
  const found = findDatedHeading(lines, version);
  if (!found) throw new Error(`Missing dated changelog heading for ${version}`);
  const end = lines.findIndex((line, index) => index > found.index && line.startsWith('## '));
  const notes = lines.slice(found.index + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!notes) throw new Error(`Empty release notes for ${version}`);
  return notes;
}

function createGitReader(cwd) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
  const resolve = ref => git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
  const readRequired = (ref, file) => {
    try { return git('show', `${ref}:${file}`); }
    catch (error) { throw new Error(`Missing ${file} at ${ref}`, { cause: error }); }
  };
  const readOptional = (ref, file) => {
    try { return git('show', `${ref}:${file}`); }
    catch { return null; }
  };
  const blob = (ref, file) => {
    try { return git('rev-parse', '--verify', '--quiet', `${ref}:${file}`); }
    catch { return null; }
  };
  return { git, resolve, readRequired, readOptional, blob };
}

function resolveReleaseTool(files, branch) {
  const changed = Object.entries(TOOLS).filter(([, tool]) => files.some(file => ownsPath(tool, file)));
  if (changed.length !== 1) throw new Error(`A release must change exactly one tool; found ${changed.length}`);
  const [name, tool] = changed[0];
  if (branch !== tool.branch) throw new Error(`${name} releases must come from ${tool.branch}, not ${branch}`);
  for (const file of files) {
    if (!ownsPath(tool, file) && !SHARED_PATHS.test(file)) throw new Error(`Unregistered or unrelated release path: ${file}`);
  }
  return [name, tool];
}

function validateManifests(readRequired, headSha, tool, version) {
  for (const manifest of tool.manifests) {
    const file = `${tool.directory}/${manifest}`;
    const data = parseJson(readRequired(headSha, file), file);
    if (data.version !== version) throw new Error(`${manifest} must match ${version}`);
    if (manifest === 'package-lock.json' && data.packages?.['']?.version !== version) {
      throw new Error(`package-lock.json packages[""] must match ${version}`);
    }
  }
}

function requireChangelogs(readRequired, headSha, files, directory, release) {
  for (const file of ['CHANGELOG.md', 'CHANGELOG.zh-CN.md']) {
    const changelog = `${directory}/${file}`;
    if (!files.includes(changelog)) throw new Error(`Update ${changelog} in this release`);
    releaseNotes(readRequired(headSha, changelog), release);
  }
}

function withoutVersion(text, label) {
  const { version: _, ...rest } = parseJson(text, label);
  return JSON.stringify(rest);
}

// Bundles exceed the output buffer of `git show`, so files are compared by blob ID;
// a manifest is compared without its version field.
function hasShippedChanges({ readRequired, blob, baseSha, headSha, shipped, directory }) {
  return (shipped ?? []).some(file => {
    const rel = `${directory}/${file}`;
    const before = blob(baseSha, rel), after = blob(headSha, rel);
    if (before === after) return false;
    if (file === 'manifest.json' && before && after) {
      return withoutVersion(readRequired(baseSha, rel), rel) !== withoutVersion(readRequired(headSha, rel), rel);
    }
    return true;
  });
}

// A suite plugin raises its version by one patch, with its own dated notes, exactly when the files
// it ships change against main; a plugin that ships the same files keeps its version.
function validateSuitePlugins({ readRequired, readOptional, blob, baseSha, headSha, files, tool, approvals }) {
  return Object.entries(tool.plugins ?? {}).map(([directory, baseline]) => {
    const pkgFile = `${directory}/package.json`;
    const oldPlugin = readOptional(baseSha, pkgFile);
    const previous = oldPlugin ? parseJson(oldPlugin, pkgFile).version : baseline;
    const current = parseJson(readRequired(headSha, pkgFile), pkgFile).version;
    const changed = hasShippedChanges({ readRequired, blob, baseSha, headSha, shipped: tool.shipped, directory });
    if (changed && current === previous) throw new Error(`${directory} ships changed files: raise its version to the next patch`);
    if (!changed && current !== previous) throw new Error(`${directory} ships the same files: keep its version ${previous}`);
    if (current !== previous) {
      checkVersion(path.basename(directory), previous, current, approvals);
      requireChangelogs(readRequired, headSha, files, directory, current);
    }
    const manifestFile = `${directory}/manifest.json`;
    const manifest = parseJson(readRequired(headSha, manifestFile), manifestFile);
    if (manifest.version !== current) throw new Error(`${manifestFile} must match ${current}`);
    return { directory, id: manifest.id, before: previous, version: current };
  });
}

function pluginMapsEqual(listed, expected) {
  if (JSON.stringify(Object.keys(listed).sort()) !== JSON.stringify(Object.keys(expected).sort())) return false;
  return !Object.entries(expected).some(([id, value]) => listed[id] !== value);
}

// The suite manifest names the release: its version, its date (the dated changelog heading) and the
// version of every plugin in it. The host plugin carries the suite version and build date.
function validateSuiteManifest({ readRequired, headSha, tool, version, plugins }) {
  const suiteFile = `${tool.directory}/${tool.suite.manifest}`;
  const data = parseJson(readRequired(headSha, suiteFile), suiteFile);
  if (data.name !== tool.suite.name) throw new Error(`${tool.suite.manifest} must name the suite ${tool.suite.name}`);
  const heading = findDatedHeading(readRequired(headSha, `${tool.directory}/CHANGELOG.md`).split('\n'), version);
  if (!heading || data.date !== heading.date) {
    throw new Error(`${tool.suite.manifest} date must be the release date of ${version} in CHANGELOG.md`);
  }
  const expected = Object.fromEntries(plugins.map(plugin => [plugin.id, plugin.version]));
  const listed = data.plugins && typeof data.plugins === 'object' && !Array.isArray(data.plugins) ? data.plugins : {};
  if (!pluginMapsEqual(listed, expected)) {
    const formatted = Object.entries(expected).map(([id, value]) => `${id} ${value}`).join(', ');
    throw new Error(`${tool.suite.manifest} plugins must list ${formatted}`);
  }
  const host = plugins.find(plugin => plugin.directory === tool.suite.host);
  if (!host || host.version !== version) throw new Error(`${tool.suite.host} carries the suite version: it must be ${version}`);
  const build = readRequired(headSha, tool.suite.build.file).match(tool.suite.build.pattern);
  if (!build || build[1] !== data.date.replaceAll('-', '.')) {
    throw new Error(`${tool.suite.build.file} BUILD must be "${data.date.replaceAll('-', '.')}"`);
  }
  return { name: data.name, version, date: data.date, build: `${version}+${build[1]}`, plugins: expected };
}

export function validateRelease({ base, head = 'HEAD', branch, approvals = [], tag }, cwd = process.cwd()) {
  const { git, resolve, readRequired, readOptional, blob } = createGitReader(cwd);
  const baseSha = resolve(base), headSha = resolve(head);
  const common = git('merge-base', baseSha, headSha);
  const files = git('diff', '--name-only', '--no-renames', '-z', common, headSha).split('\0').filter(Boolean);
  const [name, tool] = resolveReleaseTool(files, branch);
  const packageFile = `${tool.directory}/package.json`;
  const oldPackage = readOptional(baseSha, packageFile);
  const before = oldPackage ? parseJson(oldPackage, packageFile).version : tool.baseline;
  const version = parseJson(readRequired(headSha, packageFile), packageFile).version;
  const level = checkVersion(name, before, version, approvals);
  validateManifests(readRequired, headSha, tool, version);
  requireChangelogs(readRequired, headSha, files, tool.directory, version);
  const plugins = validateSuitePlugins({ readRequired, readOptional, blob, baseSha, headSha, files, tool, approvals });
  const suite = tool.suite ? validateSuiteManifest({ readRequired, headSha, tool, version, plugins }) : undefined;
  const expectedTag = `${name}-v${version}`;
  if (tag && tag !== expectedTag) throw new Error(`Expected tag ${expectedTag}, not ${tag}`);
  const result = { tool: name, directory: tool.directory, before, version, level, tag: expectedTag, base: baseSha, head: headSha };
  if (tool.plugins) result.plugins = plugins;
  if (suite) result.suite = suite;
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), options = {};
    for (let index = 0; index < args.length; index += 2) {
      const key = args[index]?.replace(/^--/, '');
      if (!['base', 'head', 'branch', 'tag'].includes(key) || !args[index + 1]) throw new Error('Usage: --base REF --head REF --branch TOOL_BRANCH [--tag TAG]');
      options[key] = args[index + 1];
    }
    if (!options.base || !options.branch) throw new Error('--base and --branch are required');
    options.approvals = parseJson(process.env.MILESTONE_APPROVALS || '[]', 'MILESTONE_APPROVALS');
    if (!Array.isArray(options.approvals) || options.approvals.some(item => typeof item !== 'string')) throw new Error('Invalid milestone approvals');
    console.log(JSON.stringify(validateRelease(options), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
