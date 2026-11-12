#!/usr/bin/env node
// Copies the upstream sources that Orbit Personal builds from, byte for byte, out of one commit of this repository
// (the orbit-collab branch), and records the SHA-256 of each file in upstream.json. Nothing in upstream/ is edited by
// hand: the edition's changes are the exact-text patches in patches.mjs, which build.mjs applies when it bundles.
//
//   node vendor.mjs --from <commit> [--label <build label>] [--tag <tag>]   refresh upstream/ from that commit
//   node vendor.mjs --check                                                   verify upstream/ against upstream.json
//
// --repo <dir> names the Git repository to read (default: the repository that holds this folder).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { plugins, extraFiles } from './edition.mjs';

const tool = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(tool, 'upstream'), record = path.join(tool, 'upstream.json');
const usage = 'Usage: node vendor.mjs --from <commit> [--label <label>] [--tag <tag>] [--repo <dir>] | --check';
const args = process.argv.slice(2), options = {};
for (let index = 0; index < args.length; index++) {
  const name = args[index];
  if (name === '--check') { options.check = true; continue; }
  if (!['--from', '--label', '--tag', '--repo'].includes(name) || !args[index + 1]) throw new Error(usage);
  options[name.slice(2)] = args[++index];
}
if (Boolean(options.check) === Boolean(options.from)) throw new Error(usage);
const sha256 = data => createHash('sha256').update(data).digest('hex');

async function listFiles(folder, prefix = '') {
  const found = [];
  let entries = [];
  try { entries = await readdir(folder, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...await listFiles(path.join(folder, entry.name), relative));
    else found.push(relative);
  }
  return found;
}

if (options.check) {
  const { files, commit } = JSON.parse(await readFile(record, 'utf8'));
  const present = new Set(await listFiles(target)), problems = [];
  for (const [file, hash] of Object.entries(files)) {
    if (!present.delete(file)) { problems.push(`missing ${file}`); continue; }
    if (sha256(await readFile(path.join(target, file))) !== hash) problems.push(`changed ${file}`);
  }
  for (const file of present) problems.push(`not recorded ${file}`);
  if (problems.length) throw new Error(`upstream/ differs from upstream.json (commit ${commit}):\n  ${problems.join('\n  ')}`);
  console.log(`Verified ${Object.keys(files).length} upstream files of commit ${commit.slice(0, 7)}`);
} else {
  const repo = options.repo || execFileSync('git', ['-C', tool, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const git = (...list) => execFileSync('git', ['-C', repo, ...list], { maxBuffer: 256 * 1048576 });
  const commit = git('rev-parse', '--verify', '--end-of-options', `${options.from}^{commit}`).toString('utf8').trim();
  const show = file => git('show', `${commit}:${file}`);
  const has = file => { try { execFileSync('git', ['-C', repo, 'cat-file', '-e', `${commit}:${file}`], { stdio: 'ignore' }); return true; } catch { return false; } };
  const wanted = new Map();
  const take = file => { if (!wanted.has(file)) wanted.set(file, show(file)); return wanted.get(file); };
  // A bundled plugin: every module its entry reaches through relative require calls, as the upstream builder resolves
  // them ("./core" in a plugin's src folder is the shared core).
  const collect = file => {
    if (wanted.has(file)) return;
    const source = take(file).toString('utf8');
    for (const match of source.matchAll(/require\((["'])(\.[^"']+)\1\)/g)) {
      let resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2]));
      if (!path.posix.extname(resolved)) resolved += '.js';
      if (!has(resolved)) {
        if (match[2] !== './core') throw new Error(`${file} requires ${match[2]}, which commit ${commit} does not hold`);
        resolved = 'Obsidian/orbit-collab-core/core.js';
      }
      collect(resolved);
    }
  };
  for (const plugin of plugins) {
    const folder = `Obsidian/${plugin.folder}`;
    if (plugin.bundle) collect(`${folder}/src/plugin.js`); else take(`${folder}/main.js`);
    take(`${folder}/manifest.json`); take(`${folder}/styles.css`);
  }
  for (const file of extraFiles) take(file);
  await rm(target, { recursive: true, force: true });
  const files = {};
  for (const file of [...wanted.keys()].sort()) {
    const destination = path.join(target, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, wanted.get(file));
    files[file] = sha256(wanted.get(file));
  }
  const date = git('show', '-s', '--format=%cs', commit).toString('utf8').trim();
  const data = { suite: 'Orbit Collab', ...(options.label ? { label: options.label } : {}), ...(options.tag ? { tag: options.tag } : {}), commit, date, files };
  await writeFile(record, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`Copied ${wanted.size} files of commit ${commit.slice(0, 7)} into upstream/`);
}
