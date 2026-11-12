// Orbit Personal: the plugins the edition ships and where each comes from in the upstream suite (Obsidian/<folder>).
// `bundle: true` plugins are built from src/plugin.js like upstream's; the others ship a hand-written main.js.
// `manifest` overrides fields of the upstream manifest; `styles` appends files of this folder to the upstream stylesheet.
// The plugin IDs and versions stay upstream's: the plugins find each other by ID, and a version names the upstream code.
export const plugins = [
  { id: 'orbit-identity', folder: 'orbit-identity', bundle: true, styles: ['src/personal.css'],
    manifest: { name: 'Orbit Personal', description: 'The record service of Orbit Personal: it keeps tasks, reminders and reviews in the vault for one person. No account to set up, no Git.' } },
  { id: 'orbit-board', folder: 'orbit-board', bundle: true,
    manifest: { description: 'Tasks for one person: a task list in list, table, board and whiteboard layouts, the checkboxes of your notes, and reviews of pages that agents wrote. Part of Orbit Personal.' } },
  { id: 'orbit-notify', folder: 'orbit-notify', bundle: true,
    manifest: { description: 'To-dos with due-date banners and a feed of what changed in the vault, for one person. Part of Orbit Personal.' } },
  { id: 'orbit-split-explorer', folder: 'split-explorer', bundle: false,
    manifest: { description: 'Split the file explorer into Human and Agent without adding folders, switch between top-level folders, and keep records and AI audits in views of their own. Part of Orbit Personal.' } },
];
// Upstream files copied besides the plugins' own (repository paths). The agent bridge is a command-line script that agents
// run outside Obsidian; build.mjs puts it beside the plugins unchanged.
export const extraFiles = ['Obsidian/orbit-collab-core/agent.mjs'];
