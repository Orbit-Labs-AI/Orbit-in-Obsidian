import path from "node:path";

import { COLLAB_PLUGINS, javaScriptOf, requiresOf, resolveSpecifier, rootOf, sourceFiles } from "./source-walk.mjs";

export const CORE_LAYERS = Object.freeze([
  Object.freeze(["locales", "styles"]),
  Object.freeze(["runtime"]),
  Object.freeze(["storage", "node", "tasks"]),
  Object.freeze(["markdown"]),
  Object.freeze(["ui"]),
  Object.freeze(["stats", "collab"]),
  Object.freeze(["comments", "projects", "split-explorer"]),
]);

export const PLUGIN_ENTRIES = Object.freeze(COLLAB_PLUGINS.map(plugin => `${plugin}/src/plugin.js`));

export const coreFolderOf = rel => (rootOf(rel) === "orbit-core" ? rel.split("/")[1] : "");

export function layerOf(rel) {
  if (COLLAB_PLUGINS.includes(rootOf(rel))) return CORE_LAYERS.length + 1;
  if (rootOf(rel) === "orbit-collab-core") return CORE_LAYERS.length;
  return CORE_LAYERS.findIndex(folders => folders.includes(coreFolderOf(rel)));
}

export function keepsLayerOrder(from, to) {
  if (coreFolderOf(from) === coreFolderOf(to)) return true;
  return layerOf(to) >= 0 && layerOf(to) < layerOf(from);
}

export function sourceTree() {
  const files = sourceFiles();
  const known = new Set(files);
  return { files, modelOf: rel => (known.has(rel) ? javaScriptOf(rel) : null), resolve: resolveSpecifier };
}

export function plantedTree(sources) {
  const models = new Map(Object.entries(sources).map(([rel, lines]) => [rel, javaScriptOf(rel, [lines].flat().join("\n"))]));
  return {
    files: [...models.keys()],
    modelOf: rel => models.get(rel) ?? null,
    resolve: (from, specifier) => {
      if (!specifier.startsWith(".")) return null;
      const target = path.posix.join(path.posix.dirname(from), specifier);
      return models.has(target) ? target : `${target}.js`;
    },
  };
}

export function importGraph(tree) {
  const known = new Set(tree.files);
  return new Map(tree.files.map(from => [from, requiresOf(tree.modelOf(from))
    .map(({ specifier, line }) => ({ from, to: tree.resolve(from, specifier), specifier, line }))
    .filter(edge => known.has(edge.to))]));
}

export function reachedFrom(graph, entries) {
  const reached = new Set(entries);
  for (const file of reached) for (const { to } of graph.get(file) ?? []) reached.add(to);
  return reached;
}

export function pathBetween(graph, from, to) {
  const cameFrom = new Map([[from, null]]);
  for (const file of cameFrom.keys()) {
    if (file === to) {
      const steps = [];
      for (let step = to; step !== null; step = cameFrom.get(step)) steps.unshift(step);
      return steps;
    }
    for (const edge of graph.get(file) ?? []) if (!cameFrom.has(edge.to)) cameFrom.set(edge.to, file);
  }
  return null;
}
