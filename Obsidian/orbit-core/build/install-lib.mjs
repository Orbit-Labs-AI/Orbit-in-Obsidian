"use strict";

import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";

const PLUGIN_ID = /^[a-z0-9][a-z0-9-]*$/;
const DIST_FILES = Object.freeze(["main.js", "manifest.json", "styles.css"]);

function isSafeConfigName(name) {
  return typeof name === "string"
    && name.length > 0
    && name !== "."
    && name !== ".."
    && !name.includes("/")
    && !name.includes("\\")
    && !name.includes("\0")
    && !/[\r\n]/.test(name);
}

function isContained(parentReal, childReal) {
  const rel = path.relative(parentReal, childReal);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function copyTree(sourceDir, targetDir) {
  await mkdir(targetDir, { recursive: true });
  const entries = await readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(sourceDir, entry.name);
    const dst = path.join(targetDir, entry.name);
    const st = await lstat(src);
    if (st.isSymbolicLink()) throw new Error(`Refusing symlink inside target directory: ${src}`);
    if (st.isDirectory()) await copyTree(src, dst);
    else if (st.isFile()) await copyFile(src, dst);
    else throw new Error(`Unsupported file entry inside target directory: ${src}`);
  }
}

async function statOrNull(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

/**
 * Validates and installs built plugin distribution files (`main.js`, `manifest.json`, `styles.css`)
 * into `<vault>/<configDir>/plugins/<id>/` with canonical containment, symlink refusal, and atomic swap/rollback.
 * Preserves existing `data.json`, `device.json`, and unrelated files in the target plugin folder.
 */
export async function installPlugin({
  sourceDir,
  vaultPath,
  configDirName = ".obsidian",
  replace = true,
  files = DIST_FILES,
}) {
  if (!sourceDir || typeof sourceDir !== "string") throw new Error("Source directory is required.");
  if (!vaultPath || typeof vaultPath !== "string") throw new Error("Vault path is required.");
  if (!isSafeConfigName(configDirName)) throw new Error("The config directory must be a single directory name.");

  const resolvedSource = path.resolve(sourceDir);
  const sourceStat = await statOrNull(resolvedSource);
  if (!sourceStat || !sourceStat.isDirectory() || sourceStat.isSymbolicLink()) {
    throw new Error(`Invalid plugin source directory: ${sourceDir}`);
  }
  const sourceReal = await realpath(resolvedSource);

  const manifestFile = path.join(sourceReal, "manifest.json");
  const manifestStat = await statOrNull(manifestFile);
  if (!manifestStat || !manifestStat.isFile() || manifestStat.isSymbolicLink()) {
    throw new Error("Missing regular build file: manifest.json.");
  }
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  if (!manifest || typeof manifest.id !== "string" || !PLUGIN_ID.test(manifest.id)) {
    throw new Error(`Invalid plugin manifest id in ${manifestFile}`);
  }

  for (const name of files) {
    const file = path.join(sourceReal, name);
    const st = await statOrNull(file);
    if (!st || st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Missing regular build file: ${name}. Build from source first.`);
    }
  }

  const cleanedVaultArg = path.resolve(vaultPath);
  const parsedRoot = path.parse(cleanedVaultArg).root;
  if (cleanedVaultArg === parsedRoot) {
    throw new Error("Refusing filesystem root as vault target.");
  }
  const vaultStat = await statOrNull(cleanedVaultArg);
  if (!vaultStat || vaultStat.isSymbolicLink() || !vaultStat.isDirectory()) {
    throw new Error("The vault must already exist as a real non-symlink directory. Nothing was installed.");
  }
  const vaultReal = await realpath(cleanedVaultArg);

  const configPath = path.join(vaultReal, configDirName);
  const configStat = await statOrNull(configPath);
  if (!configStat || configStat.isSymbolicLink() || !configStat.isDirectory()) {
    throw new Error(`The vault config directory ${configDirName} must already exist and must not be a symlink.`);
  }
  const configReal = await realpath(configPath);
  if (!isContained(vaultReal, configReal)) {
    throw new Error("Vault config directory escaped vault root.");
  }

  const pluginsPath = path.join(configReal, "plugins");
  const pluginsStat = await statOrNull(pluginsPath);
  if (pluginsStat) {
    if (pluginsStat.isSymbolicLink() || !pluginsStat.isDirectory()) {
      throw new Error("Refusing symlinked or non-directory plugins folder.");
    }
    const pluginsReal = await realpath(pluginsPath);
    if (!isContained(vaultReal, pluginsReal)) {
      throw new Error("Plugins directory escaped vault root.");
    }
  }

  const targetPath = path.join(pluginsPath, manifest.id);
  if (targetPath === sourceReal) {
    throw new Error("The source is already the installation directory.");
  }
  const targetStat = await statOrNull(targetPath);
  if (targetStat) {
    if (targetStat.isSymbolicLink()) {
      throw new Error("Refusing to replace or follow a plugin directory symlink. Preserve your existing installation link.");
    }
    if (!targetStat.isDirectory()) {
      throw new Error("A plugin directory path is occupied by a non-directory.");
    }
    const targetReal = await realpath(targetPath);
    if (targetReal === sourceReal) {
      throw new Error("The source is already the installation directory.");
    }
    if (!isContained(vaultReal, targetReal)) {
      throw new Error("Target plugin directory escaped vault root.");
    }
    if (!replace) {
      throw new Error(`Already installed in ${targetPath}. Pass --replace to upgrade.`);
    }
    for (const name of files) {
      const destFile = path.join(targetReal, name);
      const destStat = await statOrNull(destFile);
      if (!destStat) continue;
      if (destStat.isSymbolicLink()) {
        throw new Error(`Refusing to replace or follow the existing ${name} symlink.`);
      }
      if (!destStat.isFile()) {
        throw new Error(`The destination ${name} is not a regular file.`);
      }
    }
  }

  await mkdir(pluginsPath, { recursive: true });
  const stageDir = await mkdtemp(path.join(pluginsPath, `.${manifest.id}-stage-`));
  const backupDir = `${targetPath}.bak-${process.pid}-${Date.now()}`;
  let swappedBackup = false;
  let movedStage = false;
  try {
    if (targetStat) {
      await copyTree(targetPath, stageDir);
    }
    for (const name of files) {
      await copyFile(path.join(sourceReal, name), path.join(stageDir, name));
    }
    if (targetStat) {
      await rename(targetPath, backupDir);
      swappedBackup = true;
    }
    await rename(stageDir, targetPath);
    movedStage = true;
    if (swappedBackup) {
      await rm(backupDir, { recursive: true, force: true });
    }
  } catch (error) {
    if (swappedBackup && !movedStage && !(await statOrNull(targetPath))) {
      await rename(backupDir, targetPath).catch(() => {});
    }
    await rm(stageDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }

  return {
    id: manifest.id,
    version: manifest.version || "",
    target: targetPath,
    files: [...files],
  };
}
