"use strict";

// The other plugins Decisions talks to (Orbit Identity, Board and Comments), reacquired for every action, the plugin's
// write queue, and pages linked from a decision at their current paths.
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { teamOf } = require("./vote-view");

// Owner writes go through the plugin's write queue, so two actions on the same device never race.
function queued(plugin, action) { return typeof plugin?.enqueue === "function" ? plugin.enqueue(action) : action(); }

function provider(app) {
  const api = app.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.version === 1 && api.workspace?.version === 1 && ["getActor", "refresh", "list", "get", "mutate", "errors"]
    .every((name) => typeof api[name] === "function") ? api : null;
}

// Where a page that a decision links lives now: Identity's moves follow renames and moves (Git and this session); the
// stored path while it exists or when nothing is known.
function followPage(api, path) {
  let next = null;
  try { next = typeof api?.moves?.resolve === "function" ? api.moves.resolve(path) : null; } catch { next = null; }
  return typeof next === "string" && next && safeNotePath(next) ? next : path;
}
// The decision's values with its page links at their current paths (duplicates folded).
function followedLinks(api, values) {
  if (!Array.isArray(values?.links) || !values.links.some(link => link?.kind === "page")) return values;
  const seen = new Set(), links = [];
  for (const link of values.links) {
    const next = link?.kind === "page" ? { ...link, target: followPage(api, link.target) } : link, key = `${next?.kind}\0${next?.target}`;
    if (!seen.has(key)) { seen.add(key); links.push(next); }
  }
  return { ...values, links };
}
// An owner edit also stores the current paths of linked pages that moved (decision format 2, which writes links).
function withMovedLinks(api, values, patch) {
  if (patch.links || teamOf(api).decisionFormat < 2) return patch;
  const followed = followedLinks(api, values);
  return followed === values || JSON.stringify(followed.links) === JSON.stringify(values.links) ? patch : { ...patch, links: followed.links };
}

function boardProvider(app) {
  const api = app.plugins?.plugins?.["orbit-board"]?.api;
  return api?.version === 1 && typeof api.openTask === "function" ? api : null;
}

function canOpenTask(app, api, taskId) {
  if (!taskId) return false;
  if (boardProvider(app)) return true;
  if (typeof api?.workspace?.openSource !== "function") return false;
  const task = api?.get?.("task", taskId);
  return Boolean(task?.source?.path && app?.vault?.getAbstractFileByPath?.(task.source.path));
}

async function openLinkedTask(app, api, taskId) {
  if (!taskId) throw new Error("This decision has no available task link. Refresh its journal first.");
  const board = boardProvider(app);
  if (board) return board.openTask(taskId);
  if (canOpenTask(app, api, taskId)) return api.workspace.openSource(taskId);
  throw new Error("Enable Orbit Board with API v1 to open the linked task.");
}

function canPickMembers(api) {
  return typeof api?.pickMembers === "function";
}

// Orbit Comments renders every decision thread. Reacquire its API for each render: null while it is disabled, outdated or unloading.
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const retiredComments = new WeakSet();
function commentsApi(app) {
  const api = app.plugins?.plugins?.["orbit-comments"]?.api;
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}
// An unloading instance may still expose its API while it disposes the threads it rendered; never render through it again.
function retireComments(app) {
  const api = app.plugins?.plugins?.["orbit-comments"]?.api;
  if (api && typeof api === "object") retiredComments.add(api);
}

function requireIdentity(app, expectedActor) {
  const api = provider(app);
  if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh this decision.");
  const actor = api.getActor();
  if (!actor) throw new Error("Refresh your Git identity in Orbit Identity before writing.");
  if (expectedActor && actor !== expectedActor) {
    throw new Error("Your identity changed. Review the form under the current identity before saving.");
  }
  if (api.errors().length) {
    throw new Error("The identity journal has diagnostics. Repair its original event files and refresh Orbit Identity before writing.");
  }
  return api;
}

async function freshIdentity(app, actor) {
  const api = requireIdentity(app, actor);
  await api.refresh();
  if (requireIdentity(app, actor) !== api) {
    throw new Error("Orbit Identity reloaded during this action. Review and try again.");
  }
  return api;
}

module.exports = { queued, provider, followPage, followedLinks, withMovedLinks, boardProvider, canOpenTask, openLinkedTask, canPickMembers, COMMENTS_MISSING, commentsApi, retireComments, requireIdentity, freshIdentity };
