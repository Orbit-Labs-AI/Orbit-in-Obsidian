import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";

export const PLUGIN_ENTRY_PATH = "src/plugin.js";
export const PLUGIN_BUNDLE_FILE = "main.js";
export const PLUGIN_STYLESHEET_FILE = "styles.css";
export const PLUGIN_STYLE_PARTS_FOLDER = "styles";
export const GENERATED_MIRRORS = Object.freeze([
  Object.freeze({ suite: "collab", path: "orbit-collab-core/native-notification.js", source: "Pi/pi-notify/shared/notification.js" }),
  Object.freeze({ suite: "collab", path: "orbit-comments/styles.css", source: "Obsidian/orbit-core/comments/styles.css" }),
  Object.freeze({ suite: "personal", path: "orbit-personal/plugins/orbit-notify/src/native-notification.js", source: "Pi/pi-notify/shared/notification.js" }),
]);

function entryExists(file) {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

function isDirectory(file) {
  try {
    return lstatSync(file).isDirectory();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

const byPath = (left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0);

export function pluginOutputs(obsidianRoot, plugin) {
  const folder = path.join(obsidianRoot, plugin);
  if (!entryExists(path.join(folder, ...PLUGIN_ENTRY_PATH.split("/")))) return [];
  const outputs = [{ kind: "bundle", plugin, path: `${plugin}/${PLUGIN_BUNDLE_FILE}` }];
  if (isDirectory(path.join(folder, PLUGIN_STYLE_PARTS_FOLDER))) {
    outputs.push({ kind: "stylesheet", plugin, path: `${plugin}/${PLUGIN_STYLESHEET_FILE}`, parts: `${plugin}/${PLUGIN_STYLE_PARTS_FOLDER}` });
  }
  return outputs;
}

export function suiteMirrors(suite) {
  return GENERATED_MIRRORS.filter(mirror => mirror.suite === suite);
}

export function generatedOutputs(obsidianRoot) {
  const outputs = [];
  for (const entry of readdirSync(obsidianRoot, { withFileTypes: true })) {
    if (entry.isDirectory()) outputs.push(...pluginOutputs(obsidianRoot, entry.name));
  }
  for (const mirror of GENERATED_MIRRORS) {
    if (entryExists(path.join(obsidianRoot, ...mirror.path.split("/")))) outputs.push({ kind: "mirror", ...mirror });
  }
  return outputs.sort(byPath);
}

export function generatedFiles(obsidianRoot) {
  return generatedOutputs(obsidianRoot).map(output => output.path);
}
