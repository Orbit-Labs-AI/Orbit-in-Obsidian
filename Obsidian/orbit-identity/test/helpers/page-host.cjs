"use strict";

const { CONFIG_SAVE_MS } = require("../../../orbit-testkit/vault.mjs");
const { compose } = require("../../../orbit-testkit/compose.mjs");

function page(fields, body = "Text") {
  const lines = Object.entries({ added: "2026-12-01", updated: "2026-12-01", ...fields })
    .flatMap(([key, value]) => (Array.isArray(value) ? (value.length ? [`${key}:`, ...value.map(item => `  - ${item}`)] : [`${key}: []`]) : [`${key}: ${value}`]));
  return ["---", ...lines, "---", "", body, ""].join("\n");
}

async function createPageHost(t, {
  actor = "alice", admins = ["carol"], members = ["alice", "bob", "carol"], files = {}, access, protection, split, storage = {}, ...options
} = {}) {
  const host = await compose({
    ...options,
    files: {
      "Tools/obsidian/sync.json": JSON.stringify({ maintainers: admins }), ...files,
      ...(access && { "Tools/obsidian/access.json": JSON.stringify(access) }),
      ...(protection && { "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, ...protection }) }),
    },
  });
  const { app, vault, disk, dom: { window: { localStorage } } } = host;
  for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
  const load = host.sandbox().source;
  const Identity = load("orbit-identity/src/plugin.js");
  class PageIdentity extends Identity { onload() {} }
  const plugin = new PageIdentity(app, load("orbit-identity/manifest.json"));
  t.after(async () => {
    plugin.unload();
    app.plugins.enabledPlugins.delete("orbit-split-explorer");
    await host.dispose();
  });
  await plugin.load();
  await host.clock.advance(CONFIG_SAVE_MS);
  const start = disk.log.length;
  if (split) {
    app.plugins.plugins["orbit-split-explorer"] = split;
    app.plugins.enabledPlugins.add("orbit-split-explorer");
  }
  const properties = load("orbit-collab-core/properties.js");
  const state = { actor }, audits = [], issues = {};
  Object.assign(plugin, {
    disposed: false, layoutStarted: true, settingsTrusted: true, lifetime: new AbortController(), changed() {},
    settings: { autoAttributeNewNotes: true, excludedFolders: [], language: "en" }, devices: new Map(), deviceId: () => "11111111-1111-4111-8111-111111111111",
    getActor: () => state.actor, admins: () => [...admins], isAdmin: login => admins.includes(login), getMembers: () => members.map(member => (typeof member === "string" ? { id: member, label: member, joined: true } : member)),
    notifyError(error) { throw error; }, setIssue(key, error) { if (error) issues[key] = error.message; else delete issues[key]; },
    logger: { warn() {}, info() {}, error() {}, span: () => ({ end() {} }) }, journal: { errors: () => [], get: () => ({}), list: () => [], revision: () => 1 },
    workspaceService: {
      scope: { version: 1, watchedFolders: [""], excludedFolders: [] }, personalPaths: new Set(), documents: new Map(), schedule() {}, dispose() {},
      assertWrite() { if (!state.actor) throw new Error("Refresh your Git identity before writing collaboration data."); },
      async audit(entry) { audits.push(entry); return `audit-${audits.length}`; },
    },
  });
  plugin.api = { getMembers: plugin.getMembers, get: () => null };
  app.plugins.plugins[plugin.manifest.id] = plugin;
  load("orbit-collab-core/permissions.js").configurePermissions({ isAdmin: plugin.isAdmin });
  load("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  plugin.access = new (load("orbit-identity/src/access.js").AccessHost)(plugin);
  plugin.extension = new (load("orbit-collab-core/identity-extension.js").IdentityExtension)(plugin);
  plugin.extension.ready = true;
  const { dispatchRequest } = load("orbit-identity/src/request-router.js"), { requestError } = load("orbit-core/runtime/request-errors.js");
  const services = { commentsProvider() { throw new Error("Enable Orbit Comments to use comments."); }, liveComments: () => null, topicSpec: args => args };
  return {
    ...host, plugin, extension: plugin.extension, audits, issues, state, load,
    fileAt: path => vault.getFileByPath(path), storage: () => ({ ...localStorage }),
    writes: () => disk.log.slice(start).filter(entry => entry.op === "writeFile").map(entry => entry.path),
    properties: path => properties.parse(disk.text(path)).frontmatter,
    async request(operation, args = {}) {
      try { return await dispatchRequest(plugin, { operation, ...args }, services); } catch (error) { throw requestError(error); }
    },
  };
}

module.exports = { createPageHost, page };
