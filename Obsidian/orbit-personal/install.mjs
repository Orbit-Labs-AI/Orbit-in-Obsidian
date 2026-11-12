#!/usr/bin/env node
// Installs Orbit Personal into an Obsidian vault: copies each plugin's main.js, manifest.json and styles.css into the
// vault's plugin folders and, in a vault that has no Orbit store yet, marks where the records go (Collaboration/).
// Existing data.json files and every other file of the vault are left as they are.
//
//   node install.mjs <vault> [--from <build folder>] [--config <name>] [--tasks <folder>] [--projects <folder>]
//                            [--exclude <folder>]... [--enable]
//
//   --from      the built plugins (default: dist/ beside this script; run `node build.mjs` first, or unpack a release)
//   --config    the vault's configuration folder (default: .obsidian)
//   --tasks     the folder in which Orbit creates the task folder "<name> (@me)" (default: Orbit)
//   --projects  the folder whose subfolders Board offers as projects (default: 项目)
//   --exclude   a folder that Orbit does not scan for tasks; repeat it for several
//   --enable    add the plugins to the vault's list of enabled community plugins
// The three folder options write the plugins' settings; without them an existing data.json is not touched.
import { copyFile, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const tool = path.dirname(fileURLToPath(import.meta.url));
const IDS = ['orbit-identity', 'orbit-board', 'orbit-notify', 'orbit-split-explorer'], FILES = ['main.js', 'manifest.json', 'styles.css'];
// Plugins of the Orbit collaboration suite that Orbit Personal does not ship. A vault that has one of them runs that suite.
const COLLAB_ONLY = ['orbit-sync', 'orbit-decisions', 'orbit-comments', 'orbit-projects'];
const usage = 'Usage: node install.mjs <vault> [--from <build folder>] [--config <name>] [--tasks <folder>] [--projects <folder>] [--exclude <folder>]... [--enable]';
const fail = message => { console.error(`Orbit Personal: ${message}`); process.exit(1); };

const args = process.argv.slice(2), options = { exclude: [] };
let vaultArg = null;
for (let index = 0; index < args.length; index++) {
  const name = args[index];
  if (name === '--enable') options.enable = true;
  else if (['--from', '--config', '--tasks', '--projects', '--exclude'].includes(name)) {
    const value = args[++index];
    if (!value) fail(usage);
    if (name === '--exclude') options.exclude.push(value); else options[name.slice(2)] = value;
  } else if (name.startsWith('--') || vaultArg !== null) fail(usage);
  else vaultArg = name;
}
if (!vaultArg) fail(usage);

const kind = async file => { try { const stat = await lstat(file); return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : 'other'; } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const folderOption = (name, value) => {
  // The record service's own rules for a folder setting (a path it refuses would stop it at start), and no hidden folder.
  if (typeof value !== 'string' || !value || value.length > 512 || value !== value.trim() || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.') || part.endsWith('.') || part !== part.trim()))
    fail(`--${name} takes a folder inside the vault, written with / and without a leading or trailing slash: ${value}`);
  return value;
};
const tasks = options.tasks === undefined ? null : folderOption('tasks', options.tasks);
const projects = options.projects === undefined ? null : folderOption('projects', options.projects);
const excluded = options.exclude.map(value => folderOption('exclude', value));
if (excluded.length > 100) fail('--exclude takes at most 100 folders.');
const configName = options.config ?? '.obsidian';
if (!configName || /[\\/]/.test(configName) || configName === '.' || configName === '..') fail('--config takes a single folder name.');

// Everything is checked before the first write.
if (await kind(vaultArg) !== 'folder') fail('The vault must be an existing folder. Nothing was installed.');
const vault = await realpath(vaultArg), config = path.join(vault, configName), pluginsFolder = path.join(config, 'plugins');
if (await kind(config) !== 'folder') fail(`The vault has no ${configName} folder (open it in Obsidian once), or it is a link. Nothing was installed.`);
const from = path.resolve(options.from ?? path.join(tool, 'dist'));
for (const id of IDS) for (const file of FILES) {
  if (await kind(path.join(from, id, file)) !== 'file') fail(`Missing build file ${id}/${file} in ${from}. Run "node build.mjs" first, or point --from at an unpacked release. Nothing was installed.`);
}
if (!['folder', null].includes(await kind(pluginsFolder))) fail('The plugins folder is a link or a file. Nothing was installed.');
for (const id of COLLAB_ONLY) {
  if (await kind(path.join(pluginsFolder, id)) !== null) fail(`This vault has the plugin ${id}: it runs the Orbit collaboration suite, which Orbit Personal must not be mixed with. Nothing was installed.`);
}
for (const id of IDS) {
  const target = path.join(pluginsFolder, id);
  if (!['folder', null].includes(await kind(target))) fail(`The plugin folder ${id} is a link or a file. Nothing was installed.`);
  for (const file of [...FILES, 'data.json']) if (!['file', null].includes(await kind(path.join(target, file)))) fail(`${id}/${file} in the vault is not a regular file. Nothing was installed.`);
}
const readJson = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; fail(`${path.relative(vault, file)} cannot be read as JSON (${error.message}). Nothing was installed.`); } };
const settings = { 'orbit-identity': await readJson(path.join(pluginsFolder, 'orbit-identity/data.json')), 'orbit-board': await readJson(path.join(pluginsFolder, 'orbit-board/data.json')) };
for (const [id, data] of Object.entries(settings)) if (data !== null && (typeof data !== 'object' || Array.isArray(data))) fail(`${id}/data.json is not a settings object. Nothing was installed.`);
const kept = settings['orbit-identity']?.excludedFolders, allExcluded = [...new Set([...(Array.isArray(kept) ? kept.filter(item => typeof item === 'string') : []), ...excluded])];
if (allExcluded.length > 100) fail('With the folders that are excluded already, --exclude would list more than 100. Nothing was installed.');
const enabledFile = path.join(config, 'community-plugins.json');
const enabled = options.enable ? (await readJson(enabledFile) ?? []) : null;
if (enabled && (!Array.isArray(enabled) || enabled.some(id => typeof id !== 'string'))) fail('community-plugins.json is not a list of plugin IDs. Nothing was installed.');
// The store: an existing one stays; a folder named "collaboration" that is no store is not taken over.
const storeRoot = (await readdir(vault)).find(name => name.toLowerCase() === 'collaboration');
if (storeRoot && await kind(path.join(vault, storeRoot)) !== 'folder') fail(`${storeRoot} in the vault is a file or a link, where Orbit keeps its records in a folder. Nothing was installed.`);
const hasLegacyStore = await kind(path.join(vault, 'Agent/collaboration')) === 'folder';
const markStore = !storeRoot && !hasLegacyStore;

for (const id of IDS) {
  await mkdir(path.join(pluginsFolder, id), { recursive: true });
  for (const file of FILES) await copyFile(path.join(from, id, file), path.join(pluginsFolder, id, file));
}
const report = [`Installed ${IDS.join(', ')} in ${pluginsFolder}`];
if (markStore) {
  await mkdir(path.join(vault, 'Collaboration'));
  await writeFile(path.join(vault, 'Collaboration/store.json'), `${JSON.stringify({ schema: 1, layout: 2, from: 'Agent/collaboration', movedBy: 'me', movedAt: new Date().toISOString() }, null, 2)}\n`);
  report.push('Created Collaboration/store.json: Orbit keeps its records in Collaboration/.');
} else report.push(storeRoot ? `Kept the existing folder ${storeRoot}/ as it is.` : 'Kept the existing store in Agent/collaboration/.');
const writeSettings = async (id, patch) => {
  const next = { ...(settings[id] || {}), ...patch };
  await writeFile(path.join(pluginsFolder, id, 'data.json'), `${JSON.stringify(next, null, 2)}\n`);
  report.push(`Set ${Object.keys(patch).join(' and ')} in ${id}/data.json.`);
};
if (tasks !== null || excluded.length) await writeSettings('orbit-identity', { ...(tasks !== null ? { memberRoot: tasks } : {}), ...(excluded.length ? { excludedFolders: allExcluded } : {}) });
if (projects !== null) await writeSettings('orbit-board', { projectRoot: projects });
if (enabled) {
  // The four plugins go to the end of the list in their loading order (the record service first); other plugins keep theirs.
  const missing = IDS.filter(id => !enabled.includes(id)), next = [...enabled.filter(id => !IDS.includes(id)), ...IDS];
  if (JSON.stringify(next) !== JSON.stringify(enabled)) await writeFile(enabledFile, `${JSON.stringify(next, null, 2)}\n`);
  report.push(missing.length ? `Added ${missing.join(', ')} to community-plugins.json. Restart Obsidian to load them.` : 'The plugins are already in community-plugins.json.');
} else report.push('Turn the four plugins on in Settings → Community plugins, Orbit Personal first; reload them there after an update.');
console.log(report.join('\n'));
