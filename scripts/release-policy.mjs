#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const TOOLS = {
  translator: { directory: 'Hooks/translator', branch: 'translator', baseline: '0.6.1', manifests: ['package.json', 'claude-code/.claude-plugin/plugin.json'] },
  'tweet-card': { directory: 'Obsidian/tweet-card', branch: 'tweet-card', baseline: '0.0.0', manifests: ['package.json', 'manifest.json'] },
  diagrams: { directory: 'Obsidian/diagrams', branch: 'diagrams', baseline: '0.0.0', manifests: ['package.json', 'manifest.json'] },
  'pi-metrics': { directory: 'Pi/pi-metrics', branch: 'pi-metrics', baseline: '0.0.0', manifests: ['package.json'] },
  // Last documented local predecessor; only the 0.0.4 source snapshot is available.
  // See Pi/rich-markdown/docs/provenance.md; do not synthesize older release tags.
  'rich-markdown': { directory: 'Pi/rich-markdown', branch: 'rich-markdown', baseline: '0.0.3', manifests: ['package.json', 'package-lock.json'] },
  'pi-notify': { directory: 'Pi/pi-notify', branch: 'pi-notify', baseline: '0.0.0', manifests: ['package.json'] },
  'wechat-gateway': { directory: 'Gateways/wechat-gateway', branch: 'wechat-gateway', baseline: '0.2.0', manifests: ['package.json', 'package-lock.json'] },
  // One suite: seven Obsidian plugins released together under the core's version (six built
  // from the shared core, plus Split Explorer, whose main.js is its source). Each plugin keeps
  // its own version (baseline per plugin). Core, Identity, Board and Decisions were in use as
  // 0.0.2 before their first release. Split Explorer was its own tool until split-explorer-v0.0.4;
  // from suite 0.0.3 on it is released only through orbit-collab (the split-explorer branch takes
  // no new work), so its baseline is that last separate release.
  'orbit-collab': {
    directory: 'Obsidian/orbit-collab-core', branch: 'orbit-collab', baseline: '0.0.1', manifests: ['package.json'],
    plugins: {
      'Obsidian/orbit-identity': '0.0.1', 'Obsidian/orbit-board': '0.0.1', 'Obsidian/orbit-decisions': '0.0.1',
      'Obsidian/orbit-comments': '0.0.0', 'Obsidian/orbit-notify': '0.0.0', 'Obsidian/orbit-sync': '0.0.0',
      'Obsidian/split-explorer': '0.0.4',
    },
  },
};

const ownsPath = (tool, file) => [tool.directory, ...Object.keys(tool.plugins ?? {})].some(directory => file.startsWith(`${directory}/`));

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
  const heading = new RegExp(`^## ${version.replaceAll('.', '\\.')} (?:—|-) \\d{4}-\\d{2}-\\d{2}$`);
  const start = lines.findIndex(line => heading.test(line));
  if (start < 0) throw new Error(`Missing dated changelog heading for ${version}`);
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  const notes = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!notes) throw new Error(`Empty release notes for ${version}`);
  return notes;
}

export function validateRelease({ base, head = 'HEAD', branch, approvals = [], tag }, cwd = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
  const resolve = ref => git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
  const baseSha = resolve(base), headSha = resolve(head);
  const common = git('merge-base', baseSha, headSha);
  const files = git('diff', '--name-only', '--no-renames', '-z', common, headSha).split('\0').filter(Boolean);
  const changed = Object.entries(TOOLS).filter(([, tool]) => files.some(file => ownsPath(tool, file)));
  if (changed.length !== 1) throw new Error(`A release must change exactly one tool; found ${changed.length}`);
  const [name, tool] = changed[0];
  if (branch !== tool.branch) throw new Error(`${name} releases must come from ${tool.branch}, not ${branch}`);
  const shared = /^(?:README(?:\.zh-CN)?\.md|AGENTS\.md|CONTRIBUTING\.md|LICENSE|\.gitignore|\.github\/.*|docs\/.*|scripts\/.*)$/;
  for (const file of files) {
    if (!ownsPath(tool, file) && !shared.test(file)) throw new Error(`Unregistered or unrelated release path: ${file}`);
  }
  const read = (ref, file, optional = false) => {
    try { return git('show', `${ref}:${file}`); }
    catch (error) { if (optional) return null; throw new Error(`Missing ${file} at ${ref}`, { cause: error }); }
  };
  const packageFile = `${tool.directory}/package.json`;
  const oldPackage = read(baseSha, packageFile, true);
  const before = oldPackage ? JSON.parse(oldPackage).version : tool.baseline;
  const version = JSON.parse(read(headSha, packageFile)).version;
  const level = checkVersion(name, before, version, approvals);
  for (const manifest of tool.manifests) {
    const data = JSON.parse(read(headSha, `${tool.directory}/${manifest}`));
    if (data.version !== version) throw new Error(`${manifest} must match ${version}`);
    if (manifest === 'package-lock.json' && data.packages?.['']?.version !== version) {
      throw new Error(`package-lock.json packages[""] must match ${version}`);
    }
  }
  const requireNotes = (directory, release) => {
    for (const file of ['CHANGELOG.md', 'CHANGELOG.zh-CN.md']) {
      const changelog = `${directory}/${file}`;
      if (!files.includes(changelog)) throw new Error(`Update ${changelog} in this release`);
      releaseNotes(read(headSha, changelog), release);
    }
  };
  requireNotes(tool.directory, version);
  // A suite plugin keeps its version or raises it by one patch, with its own dated notes.
  const plugins = Object.entries(tool.plugins ?? {}).map(([directory, baseline]) => {
    const oldPlugin = read(baseSha, `${directory}/package.json`, true);
    const previous = oldPlugin ? JSON.parse(oldPlugin).version : baseline;
    const current = JSON.parse(read(headSha, `${directory}/package.json`)).version;
    if (current !== previous) {
      checkVersion(path.basename(directory), previous, current, approvals);
      requireNotes(directory, current);
    }
    if (JSON.parse(read(headSha, `${directory}/manifest.json`)).version !== current) {
      throw new Error(`${directory}/manifest.json must match ${current}`);
    }
    return { directory, before: previous, version: current };
  });
  const expectedTag = `${name}-v${version}`;
  if (tag && tag !== expectedTag) throw new Error(`Expected tag ${expectedTag}, not ${tag}`);
  return { tool: name, directory: tool.directory, before, version, level, tag: expectedTag, base: baseSha, head: headSha, ...(tool.plugins ? { plugins } : {}) };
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
    options.approvals = JSON.parse(process.env.MILESTONE_APPROVALS || '[]');
    if (!Array.isArray(options.approvals) || options.approvals.some(item => typeof item !== 'string')) throw new Error('Invalid milestone approvals');
    console.log(JSON.stringify(validateRelease(options), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
