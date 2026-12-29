#!/usr/bin/env node
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

let coreInstaller = null;
try {
  coreInstaller = await import(new URL('../orbit-core/build/install-lib.mjs', import.meta.url).href);
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND' && error?.code !== 'ENOENT') throw error;
}

const tool = path.dirname(fileURLToPath(import.meta.url));
const IDS = ['orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-pdf'];
const FILES = ['main.js', 'manifest.json', 'styles.css'];
const OLD_ID = 'orbit-identity';
const CARRIED = ['language', 'remindersEnabled', 'textWidthSlider', 'textWidthDefault', 'textWidthSliderLength'];
const OTHER_SUITE = ['orbit-sync', 'orbit-decisions', 'orbit-comments', 'orbit-projects'];
const STORE = 'Orbit', MARKER = { schema: 1, store: 'orbit-personal', layout: 1 };
const usage = 'Usage: node install.mjs <vault> [--from <build folder>] [--config <name>] [--projects <folder>] [--exclude <folder>]... [--enable]';
const fail = message => { console.error(`Orbit Personal: ${message}`); process.exit(1); };

async function statOrNull(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function copyTree(sourceDir, targetDir) {
  await mkdir(targetDir, { recursive: true });
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    const src = path.join(sourceDir, entry.name), dst = path.join(targetDir, entry.name);
    const st = await lstat(src);
    if (st.isSymbolicLink()) throw new Error(`Refusing symlink inside target directory: ${src}`);
    if (st.isDirectory()) await copyTree(src, dst);
    else if (st.isFile()) await copyFile(src, dst);
    else throw new Error(`Unsupported file entry inside target directory: ${src}`);
  }
}
async function readBytesOrNull(file) {
  const st = await statOrNull(file);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`Refusing symlinked or non-regular ${file}.`);
  return readFile(file);
}
async function verifyBytes(file, expected) {
  const actual = await readBytesOrNull(file);
  if (expected === null ? actual !== null : !actual?.equals(expected)) throw new Error(`Verification failed for ${file}.`);
}
async function standaloneInstallAll({ sources, configDir, enabledFile, enabledBefore, nextEnabled, files = FILES }) {
  const pluginsPath = path.join(configDir, 'plugins');
  await mkdir(pluginsPath, { recursive: true });
  const swapped = [];
  try {
    await verifyBytes(enabledFile, enabledBefore);
    for (const { sourceDir, id } of sources) {
      const sourceReal = await realpath(path.resolve(sourceDir));
      const targetPath = path.join(pluginsPath, id);
      const targetStat = await statOrNull(targetPath);
      if (targetStat) {
        if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) throw new Error(`Invalid target plugin directory: ${targetPath}`);
        for (const name of files) {
          const st = await statOrNull(path.join(targetPath, name));
          if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error(`Invalid destination file: ${name}`);
        }
      }
      const stageDir = await mkdtemp(path.join(pluginsPath, `.${id}-stage-`));
      const backupDir = targetStat ? `${targetPath}.bak-${process.pid}-${Date.now()}-${swapped.length}` : null;
      try {
        if (targetStat) await copyTree(targetPath, stageDir);
        for (const name of files) await copyFile(path.join(sourceReal, name), path.join(stageDir, name));
        if (backupDir) await rename(targetPath, backupDir);
        await rename(stageDir, targetPath);
        swapped.push({ targetPath, backupDir });
      } catch (error) {
        if (backupDir && !(await statOrNull(targetPath))) await rename(backupDir, targetPath).catch(() => {});
        await rm(stageDir, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    }
    await verifyBytes(enabledFile, enabledBefore);
    if (nextEnabled !== null) {
      const stageList = path.join(configDir, `.community-plugins.stage-${process.pid}-${Date.now()}`);
      const nextBytes = Buffer.from(`${JSON.stringify(nextEnabled, null, 2)}\n`);
      try {
        await writeFile(stageList, nextBytes, { flag: 'wx' });
        await verifyBytes(enabledFile, enabledBefore);
        await rename(stageList, enabledFile);
      } catch (error) {
        await rm(stageList, { force: true }).catch(() => {});
        throw error;
      }
    }
    for (const { backupDir } of swapped) if (backupDir) await rm(backupDir, { recursive: true, force: true });
  } catch (error) {
    for (const { targetPath, backupDir } of swapped.reverse()) {
      await rm(targetPath, { recursive: true, force: true }).catch(() => {});
      if (backupDir) await rename(backupDir, targetPath).catch(() => {});
    }
    throw error;
  }
}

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
for (const id of IDS) for (const file of FILES) {
  if (await kind(path.join(from, id, file)) !== 'file') fail(`Missing build file ${id}/${file} in ${from}. Run "node build.mjs" first, or point --from at an unpacked release. Nothing was installed.`);
}
if (!['folder', null].includes(await kind(pluginsFolder))) fail('The plugins folder is a link or a file. Nothing was installed.');
for (const id of OTHER_SUITE) {
  if (await kind(path.join(pluginsFolder, id)) !== null) fail(`This vault has the plugin ${id}: it runs the Orbit suite for shared vaults, which Orbit Personal must not be mixed with. Nothing was installed.`);
}
const readJson = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; fail(`${path.relative(vault, file)} cannot be read as JSON (${error.message}). Nothing was installed.`); } };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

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
const orbitRefusal = {
  match: id => id === 'orbit',
  message: () => 'This vault has Orbit in Obsidian (orbit) enabled: Orbit Personal must not be mixed with it. Nothing was installed.',
};
const transformEnabled = options.enable || update
  ? (list, _results, existed) => {
      if (!existed && !options.enable) return null;
      const kept = list.filter(id => id !== OLD_ID || !update);
      const replaced = update && list.includes(OLD_ID) && !list.includes('orbit-personal');
      return options.enable
        ? [...kept.filter(id => !IDS.includes(id)), ...IDS]
        : replaced ? list.map(id => id === OLD_ID ? 'orbit-personal' : id) : kept;
    }
  : null;
const sources = IDS.map(id => ({ sourceDir: path.join(from, id), id }));
let installPlan = null;
let enabledBefore = null;
let standaloneNextEnabled = null;
let standaloneAdded = [];
if (coreInstaller) {
  try {
    installPlan = await coreInstaller.planInstallPlugins({
      sources,
      vaultPath: vault,
      configDirName: configName,
      replace: true,
      files: FILES,
      enable: false,
      refuseEnabled: orbitRefusal,
      transformEnabled,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
} else {
  try { enabledBefore = await readBytesOrNull(enabledFile); }
  catch (error) { fail(error instanceof Error ? error.message : String(error)); }
  let currentEnabled = null;
  if (enabledBefore !== null) {
    try { currentEnabled = JSON.parse(enabledBefore.toString('utf8')); }
    catch (error) { fail(`${path.relative(vault, enabledFile)} cannot be read as JSON (${error.message}). Nothing was installed.`); }
  }
  if (currentEnabled !== null && (!Array.isArray(currentEnabled) || currentEnabled.some(id => typeof id !== 'string'))) fail('community-plugins.json is not a list of plugin IDs. Nothing was installed.');
  if (currentEnabled?.includes('orbit')) fail(orbitRefusal.message('orbit'));
  if (transformEnabled) {
    const base = currentEnabled ?? [];
    const computed = transformEnabled(base, IDS.map(id => ({ id })), enabledBefore !== null);
    if (computed !== null) {
      standaloneAdded = IDS.filter(id => !base.includes(id) && computed.includes(id));
      if (enabledBefore === null || JSON.stringify(computed) !== JSON.stringify(base)) standaloneNextEnabled = computed;
    }
  }
}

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

const dataFolder = path.join(store, 'data'), scopeFile = path.join(dataFolder, 'scope.json');
if (!['folder', null].includes(await kind(dataFolder)) || !['file', null].includes(await kind(scopeFile))) fail(`${STORE}/data or its scope.json is a link or not what it should be. Nothing was installed.`);
const scope = await readJson(scopeFile);
const folderList = value => Array.isArray(value) && value.length <= 100 && value.every(item => item === '' || safeFolder(item));
if (scope !== null && !(isObject(scope) && scope.version === 1 && folderList(scope.watchedFolders) && folderList(scope.excludedFolders))) fail(`${STORE}/data/scope.json is not a scan scope that Orbit can read. Repair or delete it. Nothing was installed.`);
const carriedFolders = Array.isArray(oldSettings?.excludedFolders) ? oldSettings.excludedFolders.filter(safeFolder) : [];
const before = scope?.excludedFolders ?? [], allExcluded = [...new Set([...before, ...carriedFolders, ...excluded])];
if (allExcluded.length > 100) fail('With the folders that are excluded already, the list would hold more than 100. Nothing was installed.');
const writeScope = allExcluded.length > before.length;

const cancellation = new AbortController();
const cancel = () => cancellation.abort(new Error('Installation interrupted.'));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, cancel);
try {
  if (coreInstaller) await coreInstaller.applyInstallPlan(installPlan, { signal: cancellation.signal });
  else await standaloneInstallAll({ sources, configDir: config, enabledFile, enabledBefore, nextEnabled: standaloneNextEnabled, files: FILES });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
const report = [`Installed ${IDS.join(', ')} in ${pluginsFolder}`];
const writeSettings = async (id, next, what) => {
  await writeFile(path.join(pluginsFolder, id, 'data.json'), `${JSON.stringify(next, null, 2)}\n`);
  report.push(`${what} in ${id}/data.json.`);
};
if (update) {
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
if (projects !== null) await writeSettings('orbit-board', { ...(settings['orbit-board']), projectRoot: projects }, 'Set projectRoot');
const manual = 'Turn the five plugins on in Settings → Community plugins, Orbit Personal first; reload them there after an update.';
const added = coreInstaller ? installPlan.enableAdded : standaloneAdded;
if (options.enable || update) {
  report.push(added.length ? `Added ${added.join(', ')} to community-plugins.json. Restart Obsidian to load the plugins.`
    : options.enable ? 'The plugins are already in community-plugins.json. Restart Obsidian to load the new version.' : manual);
} else report.push(manual);
console.log(report.join('\n'));
