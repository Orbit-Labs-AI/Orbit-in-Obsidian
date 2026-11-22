export const PLUGIN_FOLDERS = Object.freeze({
  "orbit-identity": "orbit-identity",
  "orbit-board": "orbit-board",
  "orbit-decisions": "orbit-decisions",
  "orbit-comments": "orbit-comments",
  "orbit-notify": "orbit-notify",
  "orbit-sync": "orbit-sync",
  "orbit-projects": "orbit-projects",
  "orbit-tweet-card": "tweet-card",
  "orbit-split-explorer": "split-explorer",
  "orbit-diagrams": "diagrams",
});

export const PLUGIN_IDS = Object.freeze(Object.keys(PLUGIN_FOLDERS));

export const PLUGIN_FOLDER_NAMES = Object.freeze(Object.values(PLUGIN_FOLDERS));

export function pluginIdOf(name) {
  if (Object.hasOwn(PLUGIN_FOLDERS, name)) return name;
  return PLUGIN_IDS.find(id => PLUGIN_FOLDERS[id] === name) ?? null;
}
