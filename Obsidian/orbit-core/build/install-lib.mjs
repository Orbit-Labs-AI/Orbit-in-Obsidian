"use strict";

import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";

const PLUGIN_ID = /^[a-z0-9][a-z0-9-]*$/;
const DIST_FILES = Object.freeze(["main.js", "manifest.json", "styles.css"]);

const isSafeConfigName = name => typeof name === "string" && name.length > 0 && name !== "." && name !== ".."
  && !/[\\/\0\r\n]/.test(name);

const isContained = (parentReal, childReal) => {
  const rel = path.relative(parentReal, childReal);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

async function statOrNull(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function assertRealDir(target, missingMsg, parentReal, escapeMsg) {
  const st = await statOrNull(target);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Error(missingMsg);
  const real = await realpath(target);
  if (parentReal && !isContained(parentReal, real)) throw new Error(escapeMsg);
  return real;
}

export async function installPlugin({
  sourceDir, vaultPath, configDirName = ".obsidian", replace = true, files = DIST_FILES, rename: moveEntry = rename,
}) {
  if (!sourceDir || typeof sourceDir !== "string") throw new Error("Source directory is required.");
  if (!vaultPath || typeof vaultPath !== "string") throw new Error("Vault path is required.");
  if (!isSafeConfigName(configDirName)) throw new Error("The config directory must be a single directory name.");

  const sourceReal = await assertRealDir(path.resolve(sourceDir), `Invalid plugin source directory: ${sourceDir}`);
  const manifestFile = path.join(sourceReal, "manifest.json");
  const mStat = await statOrNull(manifestFile);
  if (!mStat || !mStat.isFile() || mStat.isSymbolicLink()) throw new Error("Missing regular build file: manifest.json.");
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  if (!manifest || typeof manifest.id !== "string" || !PLUGIN_ID.test(manifest.id)) {
    throw new Error(`Invalid plugin manifest id in ${manifestFile}`);
  }
  for (const name of files) {
    const st = await statOrNull(path.join(sourceReal, name));
    if (!st || st.isSymbolicLink() || !st.isFile()) throw new Error(`Missing regular build file: ${name}. Build from source first.`);
  }

  const cleanedVault = path.resolve(vaultPath);
  if (cleanedVault === path.parse(cleanedVault).root) throw new Error("Refusing filesystem root as vault target.");
  const vaultReal = await assertRealDir(cleanedVault, "The vault must already exist as a real non-symlink directory. Nothing was installed.");
  const configReal = await assertRealDir(
    path.join(vaultReal, configDirName),
    `The vault config directory ${configDirName} must already exist and must not be a symlink.`,
    vaultReal, "Vault config directory escaped vault root.",
  );

  const pluginsPath = path.join(configReal, "plugins");
  if (await statOrNull(pluginsPath)) {
    await assertRealDir(pluginsPath, "Refusing symlinked or non-directory plugins folder.", vaultReal, "Plugins directory escaped vault root.");
  }

  const targetPath = path.join(pluginsPath, manifest.id);
  if (targetPath === sourceReal) throw new Error("The source is already the installation directory.");
  const targetStat = await statOrNull(targetPath);
  if (targetStat) {
    if (targetStat.isSymbolicLink()) throw new Error("Refusing to replace or follow a plugin directory symlink. Preserve your existing installation link.");
    if (!targetStat.isDirectory()) throw new Error("A plugin directory path is occupied by a non-directory.");
    const targetReal = await realpath(targetPath);
    if (targetReal === sourceReal) throw new Error("The source is already the installation directory.");
    if (!isContained(vaultReal, targetReal)) throw new Error("Target plugin directory escaped vault root.");
    if (!replace) throw new Error(`Already installed in ${targetPath}. Pass --replace to upgrade.`);
    for (const name of files) {
      const st = await statOrNull(path.join(targetReal, name));
      if (!st) continue;
      if (st.isSymbolicLink()) throw new Error(`Refusing to replace or follow the existing ${name} symlink.`);
      if (!st.isFile()) throw new Error(`The destination ${name} is not a regular file.`);
    }
  }

  await mkdir(pluginsPath, { recursive: true });
  const stageDir = await mkdtemp(path.join(configReal, `.orbit-install-${manifest.id}-stage-`));
  let backupDir = "";
  const backedUp = [];
  const placed = [];
  try {
    for (const name of files) await copyFile(path.join(sourceReal, name), path.join(stageDir, name));
    if (!targetStat) {
      await moveEntry(stageDir, targetPath);
    } else {
      backupDir = await mkdtemp(path.join(configReal, `.orbit-install-${manifest.id}-backup-`));
      for (const name of files) {
        const dest = path.join(targetPath, name), bak = path.join(backupDir, name), src = path.join(stageDir, name);
        const existed = Boolean(await statOrNull(dest));
        if (existed) {
          await moveEntry(dest, bak);
          backedUp.push({ name, dest, bak });
        }
        await moveEntry(src, dest);
        placed.push({ name, dest, existed });
      }
      await rm(backupDir, { recursive: true, force: true });
      await rm(stageDir, { recursive: true, force: true });
    }
  } catch (error) {
    if (targetStat) {
      for (let i = placed.length - 1; i >= 0; i--) {
        if (!placed[i].existed) await rm(placed[i].dest, { force: true }).catch(() => {});
        else await rm(placed[i].dest, { force: true }).catch(() => {});
      }
      for (let i = backedUp.length - 1; i >= 0; i--) {
        if (await statOrNull(backedUp[i].bak)) await moveEntry(backedUp[i].bak, backedUp[i].dest).catch(() => {});
      }
      if (backupDir) await rm(backupDir, { recursive: true, force: true }).catch(() => {});
    }
    await rm(stageDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { id: manifest.id, version: manifest.version || "", target: targetPath, files: [...files] };
}
