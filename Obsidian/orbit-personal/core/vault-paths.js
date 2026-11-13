"use strict";
// Small helpers for the folders at the vault root. Pure functions with no Obsidian imports.

// The names of the vault root's children in an Obsidian app (folders and files), without touching the disk.
function rootNames(app) {
  const children = app?.vault?.getRoot?.()?.children;
  return Array.isArray(children) ? children.map(child => child?.name).filter(name => typeof name === "string") : [];
}

module.exports = { rootNames };
