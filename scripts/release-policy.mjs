#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { orbitVersion, validateOrbitManifest } from '../Obsidian/orbit/scripts/release.ts';

export const TOOLS = {
  // The Personal edition (orbit-personal): five Obsidian plugins for one person's vault, with their own sources (core/
  // and plugins/). It has one version, in its package, in suite.json and in each plugin's manifest.
  'orbit-personal': { directory: 'Obsidian/orbit-personal', branch: 'orbit-personal', baseline: '0.0.0',
    manifests: ['package.json', 'suite.json', 'plugins/orbit-personal/manifest.json', 'plugins/orbit-board/manifest.json', 'plugins/orbit-notify/manifest.json', 'plugins/orbit-split-explorer/manifest.json', 'plugins/orbit-pdf/manifest.json'] },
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

const SHARED_PATHS = /^(?:(?:README|AGENTS|CONTRIBUTING)(?:\.zh-CN)?\.md|LICENSE|\.gitattributes|\.editorconfig|\.gitignore|\.jscpd\.json|\.oxlintrc\.json|\.markdownlint(?:-cli2)?\.jsonc|\.yamllint\.yaml|\.github\/.*|docs\/.*|scripts\/.*|Obsidian\/orbit-(?:core|testkit)\/.*|Pi\/pi-notify\/shared\/notification\.js)$/;
const DATED_HEADING = /^## (\S+) (?:—|-) (\d{4}-\d{2}-\d{2})$/;

const ownsPath = (tool, file) => (tool.paths ?? []).includes(file) || [tool.directory, ...Object.keys(tool.plugins ?? {}), ...(tool.folders ?? [])].some(directory => file.startsWith(`${directory}/`));

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}`, { cause: error });
  }
}

function findDatedHeading(lines, version, heading = DATED_HEADING) {
  for (let index = 0; index < lines.length; index += 1) {
    const match = heading.exec(lines[index]);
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

function datedNotes(text, version, developmentHeading) {
  const lines = text.split(/\r?\n/);
  const found = findDatedHeading(lines, version, developmentHeading);
  if (!found) throw new Error(`Missing dated changelog heading for ${version}`);
  const boundary = developmentHeading ? /^#{2,3} / : /^## /;
  let fence = '';
  let end = -1;
  for (let index = found.index + 1; index < lines.length; index += 1) {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if (fence) {
      if (mark?.[1]?.startsWith(fence) && !mark[2]?.trim()) fence = '';
      continue;
    }
    if (mark) { fence = mark[1]; continue; }
    if (boundary.test(lines[index])) { end = index; break; }
  }
  const notes = lines.slice(found.index + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!notes) throw new Error(`Empty release notes for ${version}`);
  return { notes, date: found.date };
}

export function releaseNotes(text, version) {
  return datedNotes(text, version).notes;
}

const lastTeamTag = 'orbit-collab-v0.1.0-dev.23';
const developmentHeadings = {
  'CHANGELOG.md': /^### Development build (\S+) \((\d{4}-\d{2}-\d{2})\)$/,
  'CHANGELOG.zh-CN.md': /^### 开发版 (\S+)（(\d{4}-\d{2}-\d{2})）$/,
};

function compareBuilds(a, b) {
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.dev === b.dev) return 0;
  if (a.dev === null || b.dev === null) return a.dev === null ? 1 : -1;
  return a.dev - b.dev;
}

export function validateOrbitRelease(read, head, tag, version) {
  const file = 'Obsidian/orbit/manifest.json';
  const current = validateOrbitManifest(parseJson(read('show', `${head}:${file}`), file), version);
  const tags = read('tag', '--list', '--merged', head, 'orbit-v*', lastTeamTag).split(/\r?\n/);
  const previous = tags.filter(name => name && name !== tag)
    .map(name => ({ name, build: orbitVersion(name.slice(name.indexOf('-v') + 2)) }))
    .sort((a, b) => compareBuilds(b.build, a.build))[0];
  if (!previous) throw new Error(`Missing Orbit release baseline: expected ${lastTeamTag} or a unified tag`);
  if (compareBuilds(current, previous.build) <= 0) throw new Error(`Orbit version must increase from ${previous.name}`);
  const suites = Object.values(TOOLS).map(tool => `${tool.directory}/suite.json`);
  if (read('diff', '--name-only', `refs/tags/${previous.name}`, head, '--', ...suites)) {
    throw new Error('An Orbit release cannot change legacy suite manifests');
  }
  const directory = TOOLS['orbit-collab'].directory;
  const dates = Object.entries(developmentHeadings).map(([name, heading]) => {
    const text = read('show', `${head}:${directory}/${name}`);
    return datedNotes(text, version, current.dev === null ? undefined : heading).date;
  });
  if (dates[0] !== dates[1]) throw new Error('Orbit release dates differ between the two changelogs');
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
  const dates = [];
  for (const file of ['CHANGELOG.md', 'CHANGELOG.zh-CN.md']) {
    const changelog = `${directory}/${file}`;
    if (!files.includes(changelog)) throw new Error(`Update ${changelog} in this release`);
    const text = readRequired(headSha, changelog);
    releaseNotes(text, release);
    dates.push(findDatedHeading(text.split('\n'), release).date);
  }
  if (dates[0] !== dates[1]) throw new Error(`CHANGELOG.zh-CN.md date ${dates[1]} must match CHANGELOG.md date ${dates[0]} for ${release}`);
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
function validateSuitePlugins({ readRequired, readOptional, blob, baseSha, headSha, files, name, tool, approvals }) {
  return Object.entries(tool.plugins ?? {}).map(([directory, baseline]) => {
    const pkgFile = `${directory}/package.json`;
    const oldPlugin = readOptional(baseSha, pkgFile);
    const previous = oldPlugin ? parseJson(oldPlugin, pkgFile).version : baseline;
    const current = parseJson(readRequired(headSha, pkgFile), pkgFile).version;
    const changed = hasShippedChanges({ readRequired, blob, baseSha, headSha, shipped: tool.shipped, directory });
    if (changed && current === previous) throw new Error(`${directory} ships changed files: raise its version to the next patch`);
    if (!changed && current !== previous) throw new Error(`${directory} ships the same files: keep its version ${previous}`);
    if (current !== previous) {
      const approvalKey = directory === tool.suite.host ? name : path.basename(directory);
      checkVersion(approvalKey, previous, current, approvals);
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
  const heading = findDatedHeading(readRequired(headSha, `${tool.directory}/CHANGELOG.md`).split(/\r?\n/), version);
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
  const plugins = validateSuitePlugins({ readRequired, readOptional, blob, baseSha, headSha, files, name, tool, approvals });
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
