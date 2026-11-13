#!/usr/bin/env node
// Installs Orbit Personal into an Obsidian vault: copies each plugin's main.js, manifest.json and styles.css into the
// vault's plugin folders. Existing data.json files and every note of the vault are left as they are. The plugins create
// their folder in the vault, Orbit/, at their first start.
//
//   node install.mjs <vault> [--from <build folder>] [--config <name>] [--projects <folder>] [--exclude <folder>]...
//                            [--enable]
//
//   --from      the built plugins (default: dist/ beside this script; run `node build.mjs` first, or unpack a release)
//   --config    the vault's configuration folder (default: .obsidian)
//   --projects  the folder whose subfolders Board offers as projects (default: every top-level folder is offered)
//   --exclude   a folder whose notes are not read for checkboxes; repeat it for several
//   --enable    add the plugins to the vault's list of enabled community plugins
//
// A vault that has Orbit Personal 0.0.1 is updated: that version's record service, the plugin folder orbit-identity, is
// replaced by orbit-personal, with its language, reminder and text width settings and its excluded folders carried over.
// The plugins move the vault's records at their next start.
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const tool = path.dirname(fileURLToPath(import.meta.url));
const IDS = ['orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-pdf'], FILES = ['main.js', 'manifest.json', 'styles.css'];
// The record service of Orbit Personal 0.0.1, and the settings of its data.json that this version still has.
const OLD_ID = 'orbit-identity', CARRIED = ['language', 'remindersEnabled', 'textWidthSlider', 'textWidthDefault', 'textWidthSliderLength'];
// Plugins that only the Orbit suite for shared vaults has. A vault that has one of them runs that suite.
const OTHER_SUITE = ['orbit-sync', 'orbit-decisions', 'orbit-comments', 'orbit-projects'];
// Orbit's folder in the vault and what its marker file says (core/store-layout.js).
const STORE = 'Orbit', MARKER = { schema: 1, store: 'orbit-personal', layout: 1 };
const usage = 'Usage: node install.mjs <vault> [--from <build folder>] [--config <name>] [--projects <folder>] [--exclude <folder>]... [--enable]';
const fail = message => { console.error(`Orbit Personal: ${message}`); process.exit(1); };

const args = process.argv.slice(2), options = { exclude: [] };
let vaultArg = null;
for (let index = 0; index < args.length; index++) {
  const name = args[index];
  if (name === '--enable') options.enable = true;
  else if (['--from', '--config', '--projects', '--exclude'].includes(name)) {
    const value = args[++index];
    if (!value) fail(usage);
    if (name === '--exclude') options.exclude.push(value); else options[name.slice(2)] = value;
  } else if (name.startsWith('--') || vaultArg !== null) fail(usage);
  else vaultArg = name;
}
if (!vaultArg) fail(usage);

const kind = async file => { try { const stat = await lstat(file); return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : 'other'; } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
// A folder inside the vault as the plugins accept one: written with /, no hidden part, no leading or trailing slash.
const safeFolder = value => typeof value === 'string' && value !== '' && value.length <= 512 && value === value.trim() && !/[\\:*?"<>|\u0000-\u001f\u007f]/.test(value)
  && value.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('.') && !part.endsWith('.') && part === part.trim());
const folderOption = (name, value) => {
  if (!safeFolder(value)) fail(`--${name} takes a folder inside the vault, written with / and without a leading or trailing slash: ${value}`);
  return value;
};
const projects = options.projects === undefined ? null : folderOption('projects', options.projects);
const excluded = options.exclude.map(value => folderOption('exclude', value));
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
for (const id of OTHER_SUITE) {
  if (await kind(path.join(pluginsFolder, id)) !== null) fail(`This vault has the plugin ${id}: it runs the Orbit suite for shared vaults, which Orbit Personal must not be mixed with. Nothing was installed.`);
}
const readJson = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; fail(`${path.relative(vault, file)} cannot be read as JSON (${error.message}). Nothing was installed.`); } };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Orbit Personal 0.0.1: its record service had the ID orbit-identity and the name Orbit Personal. A plugin of that ID
// with another name belongs to the suite for shared vaults.
const oldFolder = path.join(pluginsFolder, OLD_ID), oldKind = await kind(oldFolder);
if (!['folder', null].includes(oldKind)) fail(`The plugin folder ${OLD_ID} is a link or a file. Nothing was installed.`);
const update = oldKind === 'folder';
let oldSettings = null;
if (update) {
  for (const file of ['manifest.json', 'data.json']) if (!['file', null].includes(await kind(path.join(oldFolder, file)))) fail(`${OLD_ID}/${file} in the vault is not a regular file. Nothing was installed.`);
  const manifest = await readJson(path.join(oldFolder, 'manifest.json'));
  if (!isObject(manifest) || manifest.id !== OLD_ID || manifest.name !== 'Orbit Personal') fail(`This vault has the plugin ${OLD_ID} of the Orbit suite for shared vaults, which Orbit Personal must not be mixed with. Nothing was installed.`);
  oldSettings = await readJson(path.join(oldFolder, 'data.json'));
  if (oldSettings !== null && !isObject(oldSettings)) fail(`${OLD_ID}/data.json is not a settings object. Nothing was installed.`);
}
for (const id of IDS) {
  const target = path.join(pluginsFolder, id);
  if (!['folder', null].includes(await kind(target))) fail(`The plugin folder ${id} is a link or a file. Nothing was installed.`);
  for (const file of [...FILES, 'data.json']) if (!['file', null].includes(await kind(path.join(target, file)))) fail(`${id}/${file} in the vault is not a regular file. Nothing was installed.`);
}
const settings = { 'orbit-personal': await readJson(path.join(pluginsFolder, 'orbit-personal/data.json')), 'orbit-board': await readJson(path.join(pluginsFolder, 'orbit-board/data.json')) };
for (const [id, data] of Object.entries(settings)) if (data !== null && !isObject(data)) fail(`${id}/data.json is not a settings object. Nothing was installed.`);
const enabledFile = path.join(config, 'community-plugins.json');
const enabled = options.enable || update ? (await readJson(enabledFile) ?? (options.enable ? [] : null)) : null;
if (enabled !== null && (!Array.isArray(enabled) || enabled.some(id => typeof id !== 'string'))) fail('community-plugins.json is not a list of plugin IDs. Nothing was installed.');

// Orbit's folder. One that the plugins did not create is not taken over: Orbit would hide the notes in it from the task
// scan and show the folder as its own. Without a marker the folder may hold only what this installer wrote (data/) and
// the task folder that 0.0.1 created there by default.
const storeName = (await readdir(vault)).find(name => name.toLowerCase() === STORE.toLowerCase());
const store = path.join(vault, STORE);
if (storeName && (storeName !== STORE || await kind(store) !== 'folder')) fail(`The vault has ${storeName} at its top, where Orbit keeps its files in a folder named ${STORE}. Rename yours first. Nothing was installed.`);
if (storeName) {
  const markerKind = await kind(path.join(store, 'store.json'));
  if (!['file', null].includes(markerKind)) fail(`${STORE}/store.json is not a regular file. Nothing was installed.`);
  const marker = markerKind === 'file' ? await readJson(path.join(store, 'store.json')) : null;
  if (markerKind === 'file' && !(isObject(marker) && marker.schema === MARKER.schema && marker.store === MARKER.store && marker.layout === MARKER.layout)) fail(`${STORE}/store.json is not Orbit Personal's marker. Nothing was installed.`);
  if (markerKind === null) {
    for (const name of await readdir(store)) {
      if (name === '.DS_Store' || name === 'data') continue;
      if (await kind(path.join(store, name)) === 'folder' && await kind(path.join(store, name, 'orbit-member-folder.json')) === 'file') continue;
      fail(`The vault has a folder ${STORE} that Orbit did not create (it holds ${name}). Orbit keeps its files in a folder of that name: rename yours first. Nothing was installed.`);
    }
  }
}
// The folders that are not read for checkboxes: those the scan scope names already, those 0.0.1 kept in its settings,
// and those of --exclude. The scope file is written only when that list grows.
const dataFolder = path.join(store, 'data'), scopeFile = path.join(dataFolder, 'scope.json');
if (!['folder', null].includes(await kind(dataFolder)) || !['file', null].includes(await kind(scopeFile))) fail(`${STORE}/data or its scope.json is a link or not what it should be. Nothing was installed.`);
const scope = await readJson(scopeFile);
const folderList = value => Array.isArray(value) && value.length <= 100 && value.every(item => item === '' || safeFolder(item));
if (scope !== null && !(isObject(scope) && scope.version === 1 && folderList(scope.watchedFolders) && folderList(scope.excludedFolders))) fail(`${STORE}/data/scope.json is not a scan scope that Orbit can read. Repair or delete it. Nothing was installed.`);
const carriedFolders = Array.isArray(oldSettings?.excludedFolders) ? oldSettings.excludedFolders.filter(safeFolder) : [];
const before = scope?.excludedFolders ?? [], allExcluded = [...new Set([...before, ...carriedFolders, ...excluded])];
if (allExcluded.length > 100) fail('With the folders that are excluded already, the list would hold more than 100. Nothing was installed.');
const writeScope = allExcluded.length > before.length;

for (const id of IDS) {
  await mkdir(path.join(pluginsFolder, id), { recursive: true });
  for (const file of FILES) await copyFile(path.join(from, id, file), path.join(pluginsFolder, id, file));
}
const report = [`Installed ${IDS.join(', ')} in ${pluginsFolder}`];
const writeSettings = async (id, next, what) => {
  await writeFile(path.join(pluginsFolder, id, 'data.json'), `${JSON.stringify(next, null, 2)}\n`);
  report.push(`${what} in ${id}/data.json.`);
};
if (update) {
  // The settings that this version still has go to the new record service, unless it has settings of its own already.
  const carried = Object.fromEntries(CARRIED.filter(key => oldSettings && Object.hasOwn(oldSettings, key)).map(key => [key, oldSettings[key]]));
  if (settings['orbit-personal'] === null && Object.keys(carried).length) await writeSettings('orbit-personal', carried, `Carried ${Object.keys(carried).join(', ')} over from version 0.0.1`);
  await rm(oldFolder, { recursive: true });
  report.push(`Removed the plugin folder ${OLD_ID} of version 0.0.1. The plugins move the vault's records into ${STORE}/ at their next start.`);
}
if (writeScope) {
  await mkdir(dataFolder, { recursive: true });
  await writeFile(scopeFile, `${JSON.stringify({ version: 1, watchedFolders: scope?.watchedFolders ?? [''], excludedFolders: allExcluded }, null, 2)}\n`);
  report.push(`Notes in ${allExcluded.join(', ')} are not read for checkboxes (${STORE}/data/scope.json).`);
}
if (projects !== null) await writeSettings('orbit-board', { ...(settings['orbit-board'] || {}), projectRoot: projects }, 'Set projectRoot');
const manual = 'Turn the five plugins on in Settings → Community plugins, Orbit Personal first; reload them there after an update.';
if (enabled !== null) {
  // With --enable the five plugins go to the end of the list in their loading order (the record service first); other
  // plugins keep their places. An update without --enable only gives the old record service's place to the new one.
  const kept = enabled.filter(id => id !== OLD_ID || !update), replaced = update && enabled.includes(OLD_ID) && !enabled.includes('orbit-personal');
  const next = options.enable ? [...kept.filter(id => !IDS.includes(id)), ...IDS] : replaced ? enabled.map(id => id === OLD_ID ? 'orbit-personal' : id) : kept;
  if (JSON.stringify(next) !== JSON.stringify(enabled)) await writeFile(enabledFile, `${JSON.stringify(next, null, 2)}\n`);
  const added = IDS.filter(id => !enabled.includes(id) && next.includes(id));
  report.push(added.length ? `Added ${added.join(', ')} to community-plugins.json. Restart Obsidian to load the plugins.`
    : options.enable ? 'The plugins are already in community-plugins.json. Restart Obsidian to load the new version.' : manual);
} else report.push(manual);
console.log(report.join('\n'));
