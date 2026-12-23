#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const tool = path.dirname(fileURLToPath(import.meta.url));
const CORE_IDS = ['orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-pdf'];
const NETWORK_IDS = ['orbit-projects', 'orbit-tweet-card'];
const FILES = ['main.js', 'manifest.json', 'styles.css'];
const OLD_ID = 'orbit-identity';
const CARRIED = ['language', 'remindersEnabled', 'textWidthSlider', 'textWidthDefault', 'textWidthSliderLength'];
const OTHER_SUITE = ['orbit-sync', 'orbit-decisions', 'orbit-comments'];
const STORE = 'Orbit', MARKER = { schema: 1, store: 'orbit-personal', layout: 1 };
const WORK = '.orbit-personal-install-', JOURNAL = 'journal.json', LONGEST_RUN_MS = 10 * 60_000;
const usage = 'Usage: node install.mjs <vault> [--from <build folder>] [--config <name>] [--projects <folder>] [--exclude <folder>]... [--with-network] [--enable]';
const fail = message => { console.error(`Orbit in Obsidian Personal: ${message}`); process.exit(1); };

const args = process.argv.slice(2), options = { exclude: [], withNetwork: false };
let vaultArg = null;
for (let index = 0; index < args.length; index++) {
  const name = args[index];
  if (name === '--enable') options.enable = true;
  else if (name === '--with-network') options.withNetwork = true;
  else if (['--from', '--config', '--projects', '--exclude'].includes(name)) {
    const value = args[++index];
    if (!value) fail(usage);
    if (name === '--exclude') options.exclude.push(value); else options[name.slice(2)] = value;
  } else if (name.startsWith('--') || vaultArg !== null) fail(usage);
  else vaultArg = name;
}
if (!vaultArg) fail(usage);
const CHOSEN_IDS = options.withNetwork ? [...CORE_IDS, ...NETWORK_IDS] : CORE_IDS;

const kind = async file => { try { const stat = await lstat(file); return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : 'other'; } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const holdsProgram = async folder => { for (const name of FILES) if (await kind(path.join(folder, name)) !== null) return true; return false; };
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

if (await kind(vaultArg) !== 'folder') fail('The vault must be an existing folder. Nothing was installed.');
const vault = await realpath(vaultArg), config = path.join(vault, configName), pluginsFolder = path.join(config, 'plugins');
if (await kind(config) !== 'folder') fail(`The vault has no ${configName} folder (open it in Obsidian once), or it is a link. Nothing was installed.`);
const from = path.resolve(options.from ?? path.join(tool, 'dist'));
const isInstalled = async id => await kind(path.join(pluginsFolder, id)) === 'folder' && holdsProgram(path.join(pluginsFolder, id));
const IDS = [...CHOSEN_IDS];
if (await kind(pluginsFolder) === 'folder') for (const id of NETWORK_IDS) if (!IDS.includes(id) && await isInstalled(id)) IDS.push(id);
for (const id of IDS) for (const file of FILES) {
  if (await kind(path.join(from, id, file)) !== 'file') fail(`Missing build file ${id}/${file} in ${from}. Run "node build.mjs" first, or point --from at an unpacked release. Nothing was installed.`);
}
if (!['folder', null].includes(await kind(pluginsFolder))) fail('The plugins folder is a link or a file. Nothing was installed.');

const nameOf = file => path.relative(vault, file).split(path.sep).join('/');
const placeOf = name => path.join(vault, ...name.split('/'));
const digest = bytes => bytes === null ? null : createHash('sha256').update(bytes).digest('hex');
const isMissing = error => error.code === 'ENOENT';
async function bytesOf(file) {
  const found = await kind(file);
  if (found === null) return null;
  if (found !== 'file') throw new Error(`${nameOf(file)} is not a regular file`);
  return readFile(file);
}
async function store(file, bytes) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  if (digest(await readFile(file)) !== digest(bytes)) throw new Error(`${file} was not written completely`);
}
async function putBack(work, { name, before, next }) {
  const file = placeOf(name), now = digest(await bytesOf(file));
  if (now === before || (now !== null && now !== next)) return;
  if (before === null) return rm(file);
  const staged = path.join(work, 'next', name);
  await store(staged, await readFile(path.join(work, 'before', name)));
  await rename(staged, file);
}
async function putFolderBack(work, name) {
  const saved = path.join(work, 'before', name);
  if (await kind(saved) === 'folder') await rename(saved, placeOf(name));
}
async function undo(work, { files, folders, moved }) {
  const failures = [];
  const attempt = async (name, step) => { try { await step(); } catch (error) { failures.push(`${name} (${error.message})`); } };
  for (const name of moved.toReversed()) await attempt(name, () => putFolderBack(work, name));
  for (const change of files.toReversed()) await attempt(change.name, () => putBack(work, change));
  for (const name of folders.toReversed()) await rmdir(placeOf(name)).catch(() => {});
  return failures;
}
const removeWork = work => rm(work, { recursive: true, force: true }).catch(error => console.warn(`The working folder ${work} is no longer needed but could not be removed (${error.message}).`));
const notPutBack = (work, failures) => `These could not be put back: ${failures.join('; ')}. The originals are in ${path.join(work, 'before')}\nClose Obsidian and run the installer again: it puts them back first.`;
const isRunning = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

async function takeBackEarlierRuns() {
  let found = false;
  for (const name of (await readdir(config)).filter(entry => entry.startsWith(WORK))) {
    const work = path.join(config, name);
    if (await kind(work) !== 'folder') continue;
    let journal = null;
    try { journal = JSON.parse(await readFile(path.join(work, JOURNAL), 'utf8')); }
    catch (error) { if (!isMissing(error)) fail(`An earlier installation was cut off, and its record ${path.join(work, JOURNAL)} cannot be read (${error.message}). Nothing was installed.`); }
    if (journal) {
      const { mtimeMs } = await lstat(path.join(work, JOURNAL));
      if (isRunning(journal.pid) && Math.abs(Date.now() - mtimeMs) < LONGEST_RUN_MS) fail(`Another installation into this vault is still running (process ${journal.pid}). Nothing was installed.`);
      const failures = await undo(work, journal);
      if (failures.length) fail(`An earlier installation was cut off. ${notPutBack(work, failures)}`);
      found = true;
    }
    await removeWork(work);
  }
  return found;
}

async function apply({ files, folders, moved }) {
  const work = await mkdtemp(path.join(config, WORK));
  const journal = { version: 1, pid: process.pid, files: files.map(({ name, before, next }) => ({ name, before: digest(before), next: digest(next) })), folders, moved };
  let stopped = null, started = false;
  const stop = () => { stopped ??= new Error('The installation was stopped'); };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, stop);
  const proceed = () => { if (stopped) throw stopped; };
  try {
    for (const { name, before, next } of files) {
      await store(path.join(work, 'next', name), next);
      if (before !== null) await store(path.join(work, 'before', name), before);
    }
    for (const name of moved) await mkdir(path.dirname(path.join(work, 'before', name)), { recursive: true });
    await writeFile(path.join(work, 'journal.new'), JSON.stringify(journal));
    proceed();
    started = true;
    await rename(path.join(work, 'journal.new'), path.join(work, JOURNAL));
    for (const name of folders) await mkdir(placeOf(name));
    for (const { name, before } of files) {
      proceed();
      if (digest(await bytesOf(placeOf(name))) !== digest(before)) throw new Error(`${name} changed during the installation`);
      await rename(path.join(work, 'next', name), placeOf(name)).catch(error => { throw Object.assign(new Error(`${name} could not be written (${error.message})`), { code: error.code }); });
    }
    for (const name of moved) {
      proceed();
      await rename(placeOf(name), path.join(work, 'before', name)).catch(error => { throw Object.assign(new Error(`${name} could not be removed (${error.message})`), { code: error.code }); });
    }
    for (const { name, next } of files) if (digest(await bytesOf(placeOf(name))) !== digest(next)) throw new Error(`${name} was not written completely`);
    proceed();
    await rm(path.join(work, JOURNAL));
  } catch (error) {
    const failures = started ? await undo(work, journal) : [];
    if (failures.length) fail(`${error.message}. ${notPutBack(work, failures)}`);
    await removeWork(work);
    const hint = ['EBUSY', 'EPERM', 'EACCES'].includes(error.code) ? ' Close Obsidian and run the installer again.' : '';
    fail(`${error.message}. Nothing was installed; the vault is as it was before.${hint}`);
  }
  await removeWork(work);
  for (const signal of signals) process.off(signal, stop);
}

const takenBack = await takeBackEarlierRuns();
for (const id of OTHER_SUITE) {
  const folder = path.join(pluginsFolder, id), found = await kind(folder);
  if (found !== null && (found !== 'folder' || await holdsProgram(folder))) fail(`This vault has the plugin ${id}: it runs the Orbit suite for shared vaults, which Orbit in Obsidian Personal must not be mixed with. Nothing was installed.`);
}
const readJson = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; fail(`${path.relative(vault, file)} cannot be read as JSON (${error.message}). Nothing was installed.`); } };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const oldFolder = path.join(pluginsFolder, OLD_ID), oldKind = await kind(oldFolder);
if (!['folder', null].includes(oldKind)) fail(`The plugin folder ${OLD_ID} is a link or a file. Nothing was installed.`);
const update = oldKind === 'folder' && await holdsProgram(oldFolder);
let oldSettings = null;
if (update) {
  for (const file of ['manifest.json', 'data.json']) if (!['file', null].includes(await kind(path.join(oldFolder, file)))) fail(`${OLD_ID}/${file} in the vault is not a regular file. Nothing was installed.`);
  const manifest = await readJson(path.join(oldFolder, 'manifest.json'));
  if (!isObject(manifest) || manifest.id !== OLD_ID || manifest.name !== 'Orbit in Obsidian Personal') fail(`This vault has the plugin ${OLD_ID} of the Orbit suite for shared vaults, which Orbit in Obsidian Personal must not be mixed with. Nothing was installed.`);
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

const storeName = (await readdir(vault)).find(name => name.toLowerCase() === STORE.toLowerCase());
const storeFolder = path.join(vault, STORE);
if (storeName && (storeName !== STORE || await kind(storeFolder) !== 'folder')) fail(`The vault has ${storeName} at its top, where Orbit keeps its files in a folder named ${STORE}. Rename yours first. Nothing was installed.`);
if (storeName) {
  const markerKind = await kind(path.join(storeFolder, 'store.json'));
  if (!['file', null].includes(markerKind)) fail(`${STORE}/store.json is not a regular file. Nothing was installed.`);
  const marker = markerKind === 'file' ? await readJson(path.join(storeFolder, 'store.json')) : null;
  if (markerKind === 'file' && !(isObject(marker) && marker.schema === MARKER.schema && marker.store === MARKER.store && marker.layout === MARKER.layout)) fail(`${STORE}/store.json is not Orbit in Obsidian Personal's marker. Nothing was installed.`);
  if (markerKind === null) {
    for (const name of await readdir(storeFolder)) {
      if (name === '.DS_Store' || name === 'data') continue;
      if (await kind(path.join(storeFolder, name)) === 'folder' && await kind(path.join(storeFolder, name, 'orbit-member-folder.json')) === 'file') continue;
      fail(`The vault has a folder ${STORE} that Orbit did not create (it holds ${name}). Orbit keeps its files in a folder of that name: rename yours first. Nothing was installed.`);
    }
  }
}

const dataFolder = path.join(storeFolder, 'data'), scopeFile = path.join(dataFolder, 'scope.json');
if (!['folder', null].includes(await kind(dataFolder)) || !['file', null].includes(await kind(scopeFile))) fail(`${STORE}/data or its scope.json is a link or not what it should be. Nothing was installed.`);
const scope = await readJson(scopeFile);
const folderList = value => Array.isArray(value) && value.length <= 100 && value.every(item => item === '' || safeFolder(item));
if (scope !== null && !(isObject(scope) && scope.version === 1 && folderList(scope.watchedFolders) && folderList(scope.excludedFolders))) fail(`${STORE}/data/scope.json is not a scan scope that Orbit can read. Repair or delete it. Nothing was installed.`);
const carriedFolders = Array.isArray(oldSettings?.excludedFolders) ? oldSettings.excludedFolders.filter(safeFolder) : [];
const before = scope?.excludedFolders ?? [], allExcluded = [...new Set([...before, ...carriedFolders, ...excluded])];
if (allExcluded.length > 100) fail('With the folders that are excluded already, the list would hold more than 100. Nothing was installed.');
const writeScope = allExcluded.length > before.length;

const report = [`Installed ${IDS.join(', ')} in ${pluginsFolder}`];
if (takenBack) report.unshift('An earlier installation was cut off. Its changes were taken back first.');
const files = [], folders = [], moved = [];
const change = async (file, next) => {
  const before = await bytesOf(file), bytes = Buffer.isBuffer(next) ? next : Buffer.from(`${JSON.stringify(next, null, 2)}\n`);
  if (digest(before) !== digest(bytes)) files.push({ name: nameOf(file), before, next: bytes });
};
const folder = async place => { if (await kind(place) === null) folders.push(nameOf(place)); };

await folder(pluginsFolder);
for (const id of IDS) {
  const manifest = await readFile(path.join(from, id, 'manifest.json'), 'utf8').then(JSON.parse).catch(() => null);
  if (manifest?.id !== id) fail(`${path.join(from, id)} does not hold a build of ${id}. Nothing was installed.`);
  await folder(path.join(pluginsFolder, id));
  for (const file of FILES) await change(path.join(pluginsFolder, id, file), await readFile(path.join(from, id, file)));
}
const carried = update ? Object.fromEntries(CARRIED.filter(key => oldSettings && Object.hasOwn(oldSettings, key)).map(key => [key, oldSettings[key]])) : {};
if (settings['orbit-personal'] === null && Object.keys(carried).length) {
  await change(path.join(pluginsFolder, 'orbit-personal/data.json'), carried);
  report.push(`Carried ${Object.keys(carried).join(', ')} over from version 0.0.1 in orbit-personal/data.json.`);
}
if (update) {
  moved.push(nameOf(oldFolder));
  report.push(`Removed the plugin folder ${OLD_ID} of version 0.0.1. The plugins move the vault's records into ${STORE}/ at their next start.`);
}
if (writeScope) {
  await folder(storeFolder);
  await folder(dataFolder);
  await change(scopeFile, { version: 1, watchedFolders: scope?.watchedFolders ?? [''], excludedFolders: allExcluded });
  report.push(`Notes in ${allExcluded.join(', ')} are not read for checkboxes (${STORE}/data/scope.json).`);
}
if (projects !== null) {
  await change(path.join(pluginsFolder, 'orbit-board/data.json'), { ...(settings['orbit-board']), projectRoot: projects });
  report.push('Set projectRoot in orbit-board/data.json.');
}
const manual = 'Turn the installed plugins on in Settings → Community plugins, Orbit in Obsidian Personal first; reload them there after an update.';
if (enabled !== null) {
  const kept = enabled.filter(id => id !== OLD_ID || !update), replaced = update && enabled.includes(OLD_ID) && !enabled.includes('orbit-personal');
  const next = options.enable ? [...kept.filter(id => !CHOSEN_IDS.includes(id)), ...CHOSEN_IDS] : replaced ? enabled.map(id => id === OLD_ID ? 'orbit-personal' : id) : kept;
  if (JSON.stringify(next) !== JSON.stringify(enabled)) await change(enabledFile, next);
  const added = IDS.filter(id => !enabled.includes(id) && next.includes(id));
  report.push(added.length ? `Added ${added.join(', ')} to community-plugins.json. Restart Obsidian to load the plugins.`
    : options.enable ? 'The plugins are already in community-plugins.json. Restart Obsidian to load the new version.' : manual);
} else report.push(manual);
await apply({ files, folders, moved });
console.log(report.join('\n'));
