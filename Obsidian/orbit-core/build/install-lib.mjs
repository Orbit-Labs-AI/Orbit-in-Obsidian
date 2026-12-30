"use strict";

import { execFile } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PLUGIN_ID = /^[a-z0-9][a-z0-9-]*$/;
const DIST_FILES = Object.freeze(["main.js", "manifest.json", "styles.css"]);
const ENABLED_LIST = "community-plugins.json";
const isContained = (p, c) => { const rel = path.relative(p, c); return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel); };
const statOrNull = async t => { try { return await lstat(t); } catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return null; throw e; } };

async function assertRealDir(target, missingMsg, parentReal, escapeMsg) {
  const st = await statOrNull(target);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Error(missingMsg);
  const real = await realpath(target);
  if (parentReal && !isContained(parentReal, real)) throw new Error(escapeMsg);
  return real;
}

async function contents(file) {
  const st = await statOrNull(file);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`Refusing symlinked or non-regular ${file}.`);
  return readFile(file);
}

async function verify(file, expected) {
  const actual = await contents(file);
  if (expected === null ? actual !== null : !actual?.equals(expected)) throw new Error(`Verification failed for ${file}.`);
}

async function readManifest(file, label) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { throw new Error(`This vault may hold an unsupported Personal 0.0.1, but ${label} cannot be read as JSON (${error.message}). Repair or remove it, then run the installer again. Nothing was installed.`); }
}

async function unsupportedPersonalMarker(vault, pluginsPath) {
  for (const marker of ["Orbit/store-v1.json", ".orbit-personal-v1"]) {
    if (await statOrNull(path.join(vault, ...marker.split("/")))) return marker;
  }
  const personalFile = path.join(pluginsPath, "orbit-personal", "manifest.json");
  const personalSt = await statOrNull(personalFile);
  if (personalSt?.isFile() && !personalSt.isSymbolicLink()) {
    const manifest = await readManifest(personalFile, "plugins/orbit-personal/manifest.json");
    if (typeof manifest?.version === "string" && /^0\.0\.1(?:$|[+-])/.test(manifest.version)) return "plugins/orbit-personal 0.0.1";
  }
  const identityFile = path.join(pluginsPath, "orbit-identity", "manifest.json");
  const identitySt = await statOrNull(identityFile);
  if (identitySt?.isFile() && !identitySt.isSymbolicLink()) {
    const manifest = await readManifest(identityFile, "plugins/orbit-identity/manifest.json");
    if (manifest?.name === "Orbit Personal" || manifest?.name === "Orbit in Obsidian Personal") return "plugins/orbit-identity";
  }
  const collaboration = (await readdir(vault)).find(name => name.toLowerCase() === "collaboration");
  if (collaboration) {
    const collabSt = await statOrNull(path.join(vault, collaboration));
    if (collabSt?.isDirectory() && !collabSt.isSymbolicLink()) {
      const storeFile = path.join(vault, collaboration, "store.json");
      const storeSt = await statOrNull(storeFile);
      if (storeSt?.isFile() && !storeSt.isSymbolicLink()) {
        const store = await readManifest(storeFile, `${collaboration}/store.json`);
        if (store && typeof store === "object" && !Array.isArray(store) && store.movedBy === "me") return `${collaboration}/store.json`;
      }
    }
  }
  return null;
}

async function teamVaultMarked(vault) {
  for (const rel of ["Tools/obsidian/sync.json", "Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json", "Tools/obsidian/protection.json", "tools/obsidian/sync.json", "tools/obsidian/collaboration-plugins.json", "tools/obsidian/team-plugins.json", "tools/obsidian/protection.json", ".git/orbit-sync"]) {
    if (await statOrNull(path.join(vault, ...rel.split("/")))) return true;
  }
  return false;
}

function runGit(cwd, args) {
  return new Promise(resolve => {
    execFile("git", ["-C", cwd, "--no-optional-locks", ...args], { timeout: 5000, windowsHide: true }, error => {
      if (!error) return resolve(0);
      if (typeof error.code === "number") return resolve(error.code);
      resolve(null);
    });
  });
}

function gitignoreIgnored(text, configDirName) {
  const rel = `${configDirName}/community-plugins.json`;
  const glob = pattern => {
    let out = "";
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      if (ch === "*") {
        if (pattern[i + 1] === "*") { out += ".*"; i++; }
        else out += "[^/]*";
      } else if (ch === "?") out += "[^/]";
      else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    return new RegExp(`^${out}$`);
  };
  let ignored = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let pattern = line;
    let negated = false;
    if (pattern.startsWith("!")) { negated = true; pattern = pattern.slice(1); }
    else if (pattern.startsWith("\\!")) pattern = pattern.slice(1);
    if (pattern.startsWith("/")) pattern = pattern.slice(1);
    if (pattern.endsWith("/")) pattern = pattern.slice(0, -1);
    if (!pattern) continue;
    const re = glob(pattern);
    const matched = pattern.includes("/") ? re.test(rel) : (re.test(configDirName) || re.test("community-plugins.json"));
    if (matched) ignored = !negated;
  }
  return ignored;
}

async function oldSyncSharesList(vault, configDirName) {
  if (!(await teamVaultMarked(vault))) return false;
  if (!(await statOrNull(path.join(vault, ".git")))) return false;
  const rel = `${configDirName}/community-plugins.json`;
  if (await runGit(vault, ["ls-files", "--error-unmatch", "--", rel]) === 0) return true;
  const ignoredCode = await runGit(vault, ["check-ignore", "-q", "--", rel]);
  if (ignoredCode === 1) return true;
  if (ignoredCode === 0) return false;
  const ignore = path.join(vault, ".gitignore");
  const st = await statOrNull(ignore);
  if (!st || st.isSymbolicLink() || !st.isFile()) return true;
  return !gitignoreIgnored(await readFile(ignore, "utf8"), configDirName);
}

async function pluginPlan({ sourceDir, id }, files, pluginsPath, replace) {
  if (!sourceDir || typeof sourceDir !== "string") throw new Error("Source directory is required.");
  const source = await assertRealDir(path.resolve(sourceDir), `Invalid plugin source directory: ${sourceDir}`);
  const manifestFile = path.join(source, "manifest.json");
  const bytes = await contents(manifestFile);
  if (!bytes) throw new Error("Missing regular build file: manifest.json.");
  let manifest;
  try { manifest = JSON.parse(bytes); }
  catch { throw new Error(`${manifestFile} is not a readable plugin manifest.`); }
  if (typeof manifest?.id !== "string" || !PLUGIN_ID.test(manifest.id)) throw new Error(`Invalid plugin manifest id in ${manifestFile}`);
  if (id && manifest.id !== id) throw new Error(`${sourceDir} holds ${manifest.id}, not ${id}.`);

  const target = path.join(pluginsPath, manifest.id);
  const exists = await statOrNull(target);
  if (exists) {
    const real = await assertRealDir(target, "Refusing a symlinked or non-directory plugin folder.", pluginsPath, "Target plugin directory escaped vault root.");
    if (real === source) throw new Error("The source is already the installation directory.");
    if (!replace) throw new Error(`Already installed in ${target}. Pass --replace to upgrade.`);
  }
  const changes = [];
  for (const name of files) {
    const file = path.join(source, name);
    const next = name === "manifest.json" ? bytes : await contents(file);
    if (!next) throw new Error(`Missing regular build file: ${name}. Build from source first.`);
    const dest = path.join(target, name);
    changes.push({ dest, source: file, next, before: await contents(dest), key: path.join(manifest.id, name) });
  }
  const result = { id: manifest.id, version: manifest.version || "", target, files: [...files] };
  return { result, changes, exists };
}

async function readEnabledList(config) {
  const dest = path.join(config, ENABLED_LIST);
  const before = await contents(dest);
  let list;
  try { list = before ? JSON.parse(before) : []; }
  catch { list = null; }
  if (!Array.isArray(list) || list.some(item => typeof item !== "string")) throw new Error(`${ENABLED_LIST} must be a JSON array of plugin IDs. Nothing was installed.`);
  return { dest, before, list };
}

function enabledChange({ dest, before, list }, results, transformEnabled = null) {
  if (transformEnabled) {
    const next = transformEnabled(list, results, before !== null);
    if (next === null) return { change: null, added: [] };
    const added = results.map(item => item.id).filter(id => !list.includes(id) && next.includes(id));
    if (before !== null && JSON.stringify(next) === JSON.stringify(list)) return { change: null, added };
    return { change: { dest, key: ENABLED_LIST, before, next: Buffer.from(`${JSON.stringify(next, null, 2)}\n`) }, added };
  }
  const added = [];
  const next = [...list];
  for (const { id } of results) {
    if (!next.includes(id)) {
      next.push(id);
      added.push(id);
    }
  }
  if (before !== null && !added.length) return { change: null, added };
  return { change: { dest, key: ENABLED_LIST, before, next: Buffer.from(`${JSON.stringify(next, null, 2)}\n`) }, added };
}

async function prepare(work, change) {
  const { key, before, dest, source, next } = change;
  change.backup = path.join(work, key);
  change.stage = path.join(work, ".stage", key);
  await mkdir(path.dirname(change.stage), { recursive: true });
  if (source) await copyFile(source, change.stage);
  else await writeFile(change.stage, next, { flag: "wx" });
  await verify(change.stage, next);
  if (before) {
    await mkdir(path.dirname(change.backup), { recursive: true });
    await copyFile(dest, change.backup);
    await verify(change.backup, before);
  }
}

async function checkParent(dest) {
  const parent = path.dirname(dest);
  if (!(await statOrNull(parent))?.isDirectory() || path.relative(parent, await realpath(parent))) throw new Error(`Unsafe installation directory: ${parent}.`);
}

async function restore({ dest, key, before, next, backup, stage }, move) {
  await checkParent(dest);
  const current = await contents(dest);
  if (before === null ? current === null : current?.equals(before)) return false;
  if (key === ENABLED_LIST) {
    if (!current?.equals(next)) return true;
    if (before) {
      await copyFile(backup, stage);
      await verify(stage, before);
      if (!(await contents(dest))?.equals(next)) return true;
      await move(stage, dest);
    } else {
      if (!(await contents(dest))?.equals(next)) return true;
      await rm(dest);
    }
    await verify(dest, before);
    return false;
  }
  if (before) {
    await copyFile(backup, stage);
    await verify(stage, before);
    await move(stage, dest);
  } else if (current) await rm(dest);
  await verify(dest, before);
  return false;
}

export async function planInstallPlugins({ sources, vaultPath, configDirName = ".obsidian", replace = true, files = DIST_FILES, enable = false, refuseEnabled = null, transformEnabled = null, refuseV001 = false, sharedListGuard = false }) {
  if (!vaultPath || typeof vaultPath !== "string") throw new Error("Vault path is required.");
  if (typeof configDirName !== "string" || !configDirName || configDirName === "." || configDirName === ".." || /[\\/\0\r\n]/.test(configDirName)) {
    throw new Error("The config directory must be a single directory name.");
  }
  if (!files.length || files.some(name => !DIST_FILES.includes(name)) || new Set(files).size !== files.length) throw new Error("Expected distinct plugin build file names.");
  const cleanedVault = path.resolve(vaultPath);
  if (cleanedVault === path.parse(cleanedVault).root) throw new Error("Refusing filesystem root as vault target.");
  const vault = await assertRealDir(cleanedVault, "The vault must already exist as a real non-symlink directory. Nothing was installed.");
  const config = await assertRealDir(
    path.join(vault, configDirName),
    `The vault config directory ${configDirName} must already exist and must not be a symlink.`,
    vault, "Vault config directory escaped vault root.",
  );
  const pluginsPath = path.join(config, "plugins");
  if (refuseV001) {
    for (const id of ["orbit-service", "orbit-core-service"]) {
      if (await statOrNull(path.join(pluginsPath, id))) throw new Error(`Orbit cannot migrate this Team 0.0.1 vault directly (plugins/${id}). Keep the original vault intact and ask a maintainer to plan the upgrade using a full backup. Nothing was installed.`);
    }
    const marker = await unsupportedPersonalMarker(vault, pluginsPath);
    if (marker) throw new Error(`This vault runs an unsupported Personal 0.0.1 with its old store (${marker}). Upgrade to Orbit Personal 0.0.9 or later and open the vault in Obsidian once, then run the installer again. Nothing was installed.`);
  }
  const sharedList = sharedListGuard ? await oldSyncSharesList(vault, configDirName) : false;
  const enabledState = await readEnabledList(config);
  if (refuseEnabled && enabledState) {
    const blocked = enabledState.list.find(id => refuseEnabled.match(id));
    if (blocked) throw new Error(refuseEnabled.message(blocked));
  }
  const directories = [];
  if (await statOrNull(pluginsPath)) await assertRealDir(pluginsPath, "Refusing symlinked or non-directory plugins folder.", vault, "Plugins directory escaped vault root.");
  else directories.push(pluginsPath);
  const results = [], changes = [], guards = [];
  for (const source of sources) {
    const plan = await pluginPlan(source, files, pluginsPath, replace);
    if (results.some(item => item.id === plan.result.id)) throw new Error(`Duplicate plugin: ${plan.result.id}`);
    if (!plan.exists) directories.push(plan.result.target);
    results.push(plan.result);
    changes.push(...plan.changes);
  }
  let enableAdded = [];
  if (enabledState) {
    let enabledPlanned = false;
    if (!sharedList && (enable || transformEnabled)) {
      const planned = enabledChange(enabledState, results, transformEnabled);
      enableAdded = planned.added;
      if (planned.change) {
        changes.push(planned.change);
        enabledPlanned = true;
      }
    }
    if (!enabledPlanned) guards.push({ dest: enabledState.dest, before: enabledState.before });
  }
  return { config, directories, results, changes, guards, enableAdded, sharedList };
}

export async function applyInstallPlan(plan, { rename: move = rename, signal } = {}) {
  const { config, directories, results, changes, guards = [] } = plan;
  const rank = change => {
    const base = path.basename(change.dest);
    if (base === "styles.css") return 0;
    if (base === "manifest.json") return 1;
    if (base === "main.js") return 2;
    return 3;
  };
  const ordered = changes.map((change, index) => ({ change, index }))
    .sort((a, b) => rank(a.change) - rank(b.change) || a.index - b.index)
    .map(item => item.change);
  const program = ordered.filter(change => change.key !== ENABLED_LIST);
  const lists = ordered.filter(change => change.key === ENABLED_LIST);
  const work = await mkdtemp(path.join(config, ".orbit-install-backup-"));
  const created = [], touched = [];
  let keep = false;
  try {
    for (const change of ordered) await prepare(work, change);
    signal?.throwIfAborted();
    for (const guard of guards) {
      await checkParent(guard.dest);
      await verify(guard.dest, guard.before);
    }
    for (const change of ordered) {
      if (change.key === ENABLED_LIST) {
        await checkParent(change.dest);
        await verify(change.dest, change.before);
      }
    }
    for (const dir of directories) {
      await mkdir(dir);
      created.push(dir);
    }
    for (const change of program) {
      signal?.throwIfAborted();
      await checkParent(change.dest);
      await verify(change.dest, change.before);
      touched.push(change);
      await move(change.stage, change.dest);
    }
    for (const change of program) await verify(change.dest, change.next);
    signal?.throwIfAborted();
    for (const change of lists) {
      await checkParent(change.dest);
      await verify(change.dest, change.before);
      touched.push(change);
      await move(change.stage, change.dest);
    }
    for (const change of ordered) await verify(change.dest, change.next);
    for (const guard of guards) {
      await checkParent(guard.dest);
      await verify(guard.dest, guard.before);
    }
    signal?.throwIfAborted();
  } catch (error) {
    const failures = [];
    let preservedList = false;
    for (const change of touched.reverse()) {
      try {
        if (await restore(change, move)) preservedList = true;
      } catch (failure) { failures.push(failure.message); }
    }
    for (const dir of created.reverse()) {
      try { await rmdir(dir); }
      catch (failure) { failures.push(failure.message); }
    }
    keep = failures.length > 0;
    const status = keep ? `Could not restore every file (${failures.join("; ")}). Recover the originals from ${work}`
      : preservedList ? `The previous plugins were restored, keeping the concurrent changes in ${ENABLED_LIST}.`
      : touched.length ? "The previous installation was restored." : "Nothing was changed.";
    throw new Error(`${error.message} ${status}`, { cause: error });
  } finally {
    if (!keep) await rm(work, { recursive: true, force: true }).catch(error => console.warn(`Cannot remove ${work}: ${error.message}`));
  }
  return results;
}

export async function installPlugins({ rename: move = rename, signal, ...options }) {
  const plan = await planInstallPlugins(options);
  return applyInstallPlan(plan, { rename: move, signal });
}

export async function installPlugin({ sourceDir, ...options }) {
  const [result] = await installPlugins({ ...options, sources: [{ sourceDir }] });
  return result;
}
