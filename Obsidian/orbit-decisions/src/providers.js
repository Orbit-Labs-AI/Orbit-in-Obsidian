"use strict";

const { safeNotePath } = require("../../orbit-core/storage/vault-paths");

const SHARED_KEY = Symbol.for("orbit.shared.v1");
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const retiredComments = new WeakSet();
const IDENTITY_METHODS = ["getActor", "refresh", "list", "get", "mutate", "errors"];

const queued = (plugin, action) => (typeof plugin?.enqueue === "function" ? plugin.enqueue(action) : action());

function provider(app) {
  const api = app?.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.version === 1 && api.workspace?.version === 1 && IDENTITY_METHODS.every(m => typeof api[m] === "function") ? api : null;
}

function adminAccess(api, actor) {
  let admin = false;
  try { admin = Boolean(actor) && typeof api?.isAdmin === "function" && api.isAdmin(actor) === true; } catch {}
  return { admin, ready: admin, waiting: [] };
}

const manages = (api, decision, actor) => Boolean(actor && decision && (decision.values?.owner === actor || adminAccess(api, actor).admin));
const isAdmin = (app, login) => adminAccess(provider(app), login).admin;
const validateNotePath = (app, path) => { provider(app)?.validateNotePath?.(path); };

function followPage(api, path) {
  let next = null;
  try { next = api?.moves?.resolve?.(path) ?? null; } catch {}
  return typeof next === "string" && next && safeNotePath(next) ? next : path;
}

function followedLinks(api, values) {
  if (!Array.isArray(values?.links) || !values.links.some(l => l?.kind === "page")) return values;
  const seen = new Set(), links = [];
  for (const link of values.links) {
    const next = link?.kind === "page" ? { ...link, target: followPage(api, link.target) } : link;
    const key = `${next?.kind}\0${next?.target}`;
    if (!seen.has(key)) { seen.add(key); links.push(next); }
  }
  return { ...values, links };
}

function withMovedLinks(api, values, patch) {
  if (patch.links || require("./vote-view").teamOf(api).decisionFormat < 2) return patch;
  const followed = followedLinks(api, values);
  return followed === values || JSON.stringify(followed.links) === JSON.stringify(values.links) ? patch : { ...patch, links: followed.links };
}

function boardProvider(app) {
  const api = app?.plugins?.plugins?.["orbit-board"]?.api;
  return api?.version === 1 && typeof api.openTask === "function" ? api : null;
}

const routerOf = app => app?.[SHARED_KEY]?.router || null;

function canOpenTask(app, api, taskId) {
  if (!taskId) return false;
  if (routerOf(app)?.has?.("board.openTask") || boardProvider(app)) return true;
  if (typeof api?.workspace?.openSource !== "function") return false;
  const path = api?.get?.("task", taskId)?.source?.path;
  return Boolean(path && app?.vault?.getAbstractFileByPath?.(path));
}

async function openLinkedTask(app, api, taskId) {
  if (!taskId) throw new Error("This decision has no available task link. Refresh its journal first.");
  const router = routerOf(app);
  if (typeof router?.open === "function" && await router.open("board.openTask", { id: taskId })) return true;
  const board = boardProvider(app);
  if (board) return board.openTask(taskId);
  if (canOpenTask(app, api, taskId)) return api.workspace.openSource(taskId);
  throw new Error("Enable Orbit Board with API v1 to open the linked task.");
}

const canPickMembers = api => typeof api?.pickMembers === "function";

function commentsApi(app) {
  const api = app?.plugins?.plugins?.["orbit-comments"]?.api;
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}

function retireComments(app) {
  const api = app?.plugins?.plugins?.["orbit-comments"]?.api;
  if (api && typeof api === "object") retiredComments.add(api);
}

function requireIdentity(app, expectedActor) {
  const api = provider(app);
  if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh this decision.");
  const actor = api.getActor();
  if (!actor) throw new Error("Refresh your Git identity in Orbit Identity before writing.");
  if (expectedActor && actor !== expectedActor) throw new Error("Your identity changed. Review the form under the current identity before saving.");
  if (api.errors().length) throw new Error("The identity journal has diagnostics. Repair its original event files and refresh Orbit Identity before writing.");
  return api;
}

async function refreshedIdentity(app, actor) {
  const api = requireIdentity(app, actor);
  await api.refresh();
  if (requireIdentity(app, actor) !== api) throw new Error("Orbit Identity reloaded during this action. Review and try again.");
  return api;
}

module.exports = {
  queued, provider, adminAccess, manages, isAdmin, validateNotePath, followPage, followedLinks, withMovedLinks,
  boardProvider, canOpenTask, openLinkedTask, canPickMembers, COMMENTS_MISSING, commentsApi, retireComments,
  requireIdentity, refreshedIdentity,
};
