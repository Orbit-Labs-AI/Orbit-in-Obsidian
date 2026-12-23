"use strict";

const { Notice } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");

const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const NO_IDENTITY = "Enable Orbit Identity with API v1, then refresh this decision.";
const NO_DECISION = "No decision matches {id}.";
const DISABLED_MSG = "Orbit Decisions is disabled. Enable it and try again.";
const OWNER_ONLY = "Only the owner can update a conflict-free decision.";
const CLOSED_BALLOT = "The decision view closed before saving. No new ballot was submitted.";
const CLOSED_OWNER = "The decision view closed before saving. No owner change was submitted.";
const MISSING_CONFLICT = "The decision is missing or conflicted. Refresh before voting.";
const CONFIRM_CONFLICTS = "Review and explicitly confirm resolution of every conflicting ballot field first.";
const PAGE_DELETED = "The page with this decision was deleted, so the decision is read-only. Restore the page first.";
const ARCHIVED_VOTE = "This decision is archived. Unarchive it to vote again.";
const BALLOT_CHANGED = "The vote changed, so nothing was submitted; review the question and options before voting again.";
const VOTES_CHANGED = "The votes changed while you chose. Review them and end the vote again.";
const STALE_DECISION = "The decision changed during this action. Review the refreshed record and try again.";
const IDENTITY_CHANGED = "Your identity changed. Review the form under the current identity before saving.";
const MAX_LINKS_MSG = "A decision links at most 50 tasks, pages and decisions.";
const UNTRANSLATED = "The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.";
const REF_RE = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64}|[0-9a-f]{40})\b/gi;
const IDENTITY_METHODS = ["getActor", "refresh", "list", "get", "mutate", "errors"];
const retired = new WeakSet();

const END_REASONS = {
  empty: "No votes yet",
  "below-quorum": "Quorum not reached",
  tie: "Tied: {name} decides",
  counting: "Counting votes",
  get held() { return require("../../orbit-core/collab/decisions-tally").HELD_VOTE_TEXT; },
};

const END_ERRORS = {
  conflict: "Resolve the decision's conflicts first.",
  archived: "This decision is archived. Unarchive it before ending the vote.",
  "page-deleted": PAGE_DELETED,
  review: "A review decision ends through its page's review.",
  "not-owner": "Only the decision owner can end the vote.",
  "not-open": "Only an open vote can end.",
  empty: "No one has voted yet, so the vote cannot end.",
  "below-quorum": "Fewer people voted than the quorum, so the vote cannot end.",
  tie: "The vote is tied; {name} breaks the tie.",
  choose: "The vote is tied. Choose one of the tied options: {options}.",
  choice: "Choose one of the tied options: {options}.",
  ended: "Voting has ended at its deadline: the votes decide the result, so there is nothing to end.",
  running: "Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.",
  counting: "The deadline has passed and the votes are being counted until {time}; then they decide the result.",
  "other-choose": "Other leads, and its answers differ. Choose the result among the options: {options}.",
  "other-choice": "Choose one of the options: {options}.",
};

const coded = (code, msg, values = {}, extra = {}) => Object.assign(new Error(msg), { code, values, ...extra });
const need = (ok, code, msg, values) => { if (!ok) throw coded(code, msg, values); };
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const queued = (plugin, fn) => (typeof plugin?.enqueue === "function" ? plugin.enqueue(fn) : fn());
const pluginApi = (app, id) => app?.plugins?.plugins?.[id]?.api || null;
const routerOf = app => app?.[require("../../orbit-core/runtime/shared").ORBIT_SHARED_KEY]?.router || null;
const canPickMembers = api => typeof api?.pickMembers === "function";

function provider(app) {
  const api = pluginApi(app, "orbit-identity");
  return api?.version === 1 && api.workspace?.version === 1 && IDENTITY_METHODS.every(m => typeof api[m] === "function") ? api : null;
}

function isAdminApi(api, actor) {
  try { return !!actor && typeof api?.isAdmin === "function" && api.isAdmin(actor) === true; }
  catch { return false; }
}

const manages = (api, d, actor) => !!actor && !!d && (d.values?.owner === actor || isAdminApi(api, actor));
const isAdmin = (app, login) => isAdminApi(provider(app), login);

function personName(api, login) {
  if (!login) return t("Unknown");
  try { return api?.getMembers?.().find(m => m.id === login)?.label || login; }
  catch { return login; }
}

function standingAt(api, path, options) {
  let next = null;
  try { next = api?.moves?.resolve?.(path, options) ?? null; } catch {}
  return typeof next === "string" && next && safeNotePath(next) ? next : "";
}

const followPage = (api, path, options) => standingAt(api, path, options) || path;

const hasPages = values => Array.isArray(values?.links) && values.links.some(l => l?.kind === "page");
const pageLinks = () => require("../../orbit-core/collab/page-links");
const placesOf = (api, record, options) => pageLinks().linkedPages(record, api?.moves, (path, written) => followPage(api, path, { ...options, ...written }));
const followLink = (api, places, link, options) => link?.kind === "page" ? { ...link, target: places.get(link.target) ?? followPage(api, link.target, options) } : link;

const placeOf = (api, record, link) => placesOf(api, record).get(link.target) ?? followPage(api, link.target);

function deletedAt(api, record, link) {
  try {
    const written = pageLinks().whenLinked(record, api.moves).get(link.target), { state, path } = written ? api.documentLifecycle.status(link.target, written) : {};
    return state === "deleted" ? path || link.target : "";
  } catch { return ""; }
}

function followedLinks(api, record, options) {
  const { values } = record;
  if (!hasPages(values)) return values;
  const seen = new Set(), links = [], places = placesOf(api, record, options);
  for (const l of values.links) {
    const next = followLink(api, places, l, options);
    const k = `${next?.kind}\0${next?.target}`;
    if (!seen.has(k)) { seen.add(k); links.push(next); }
  }
  return { ...values, links };
}

function linksShownAs(api, record, name) {
  const places = [...placesOf(api, record)], shownAs = path => places.filter(([, place]) => place === path).map(([target]) => target);
  return [shownAs(name), places.map(([target]) => target).filter(target => target === name), shownAs(followPage(api, name))].find(found => found.length) || [];
}

function withoutPages(api, record, targets) {
  if (!targets.length) return record.values;
  const standing = pageLinks().linkedPages(record, api?.moves, (path, written) => standingAt(api, path, written || {})), places = new Set(targets.map(target => standing.get(target)).filter(Boolean));
  return { ...record.values, links: record.values.links.filter(link => link?.kind !== "page" || !(targets.includes(link.target) || places.has(standing.get(link.target) || link.target))) };
}

async function linksForWrite(api, record, remove = []) {
  if (!hasPages(record.values)) return record.values;
  let isCurrent = false;
  try { isCurrent = api.team().decisionFormat === 2 && Boolean(await api.moves?.current?.()); } catch {}
  const values = withoutPages(api, record, remove.filter(link => link.kind === "page").map(link => link.target));
  return isCurrent ? followedLinks(api, { ...record, values }, { sure: true }) : values;
}

async function withMovedLinks(api, record, patch) {
  if (patch.links || Object.hasOwn(patch, "taskId")) return patch;
  const { links } = await linksForWrite(api, record);
  return JSON.stringify(links) === JSON.stringify(record.values?.links) ? patch : { ...patch, links };
}

function boardProvider(app) {
  const api = pluginApi(app, "orbit-board");
  return api?.version === 1 && typeof api.openTask === "function" ? api : null;
}

function canOpenTask(app, api, taskId) {
  if (!taskId) return false;
  if (routerOf(app)?.has?.("board.openTask") || boardProvider(app)) return true;
  const p = typeof api?.workspace?.openSource === "function" && api.get?.("task", taskId)?.source?.path;
  return !!p && !!app?.vault?.getAbstractFileByPath?.(p);
}

async function openLinkedTask(app, api, taskId) {
  must(taskId, "This decision has no available task link. Refresh its journal first.");
  const r = routerOf(app);
  if (typeof r?.open === "function" && await r.open("board.openTask", { id: taskId })) return true;
  const board = boardProvider(app);
  if (board) return board.openTask(taskId);
  must(canOpenTask(app, api, taskId), "Enable Orbit Board with API v1 to open the linked task.");
  return api.workspace.openSource(taskId);
}

function commentsApi(app) {
  const api = pluginApi(app, "orbit-comments");
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retired.has(api) ? api : null;
}

function retireComments(app) {
  const api = pluginApi(app, "orbit-comments");
  if (api && typeof api === "object") retired.add(api);
}

function requireIdentity(app, expected) {
  const api = provider(app);
  must(api, NO_IDENTITY);
  const actor = api.getActor();
  must(actor, "Refresh your Git identity in Orbit Identity before writing.");
  must(!expected || actor === expected, IDENTITY_CHANGED);
  must(!api.errors().length, "The identity journal has diagnostics. Repair its original event files and refresh Orbit Identity before writing.");
  return api;
}

async function refreshedIdentity(app, actor) {
  const api = requireIdentity(app, actor);
  await api.refresh();
  must(requireIdentity(app, actor) === api, "Orbit Identity reloaded during this action. Review and try again.");
  return api;
}

function errorMessage(error) {
  const src = error instanceof Error ? error.message : String(error || "Unknown error");
  const text = t(src, error?.values || {});
  const shown = text !== src || language() === "en" || /[\u3400-\u9fff]/u.test(text) ? text : t(UNTRANSLATED);
  return shown.replace(REF_RE, h => t(h.includes("-") ? "[record reference]" : "[revision]")).slice(0, 500);
}

function agentError(error) {
  if (!(error instanceof Error)) return new Error(String(error || "Unknown error"));
  error.message = error.message.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(error.values || {}, k) ? String(error.values[k]) : m));
  return error;
}

function endRefusal(plan, api) {
  if (plan.code === "held") return require("../../orbit-core/collab/decisions-tally").heldVoteError();
  const key = plan.pageDeleted ? "page-deleted" : plan.other && (plan.code === "choose" || plan.code === "choice") ? `other-${plan.code}` : plan.code;
  return coded(
    plan.code, END_ERRORS[key] || "The vote cannot end now.",
    { name: personName(api, plan.decider), options: (plan.tied || []).join(", "), time: plan.readyAt || "" },
    { tied: plan.tied || [], decider: plan.decider || "" },
  );
}

const notifyError = error => new Notice(t("Orbit Decisions: {message}", { message: errorMessage(error) }));

module.exports = {
  COMMENTS_MISSING, NO_IDENTITY, NO_DECISION, DISABLED_MSG, OWNER_ONLY, CLOSED_BALLOT, CLOSED_OWNER,
  MISSING_CONFLICT, CONFIRM_CONFLICTS, PAGE_DELETED, ARCHIVED_VOTE, BALLOT_CHANGED, VOTES_CHANGED, STALE_DECISION, IDENTITY_CHANGED, MAX_LINKS_MSG, END_REASONS, END_ERRORS, coded, need, must, queued, provider, isAdminApi,
  manages, isAdmin, personName, followPage, followedLinks, linksShownAs, placeOf, deletedAt, linksForWrite, withMovedLinks, boardProvider, canOpenTask,
  openLinkedTask, canPickMembers, commentsApi, retireComments, requireIdentity, refreshedIdentity,
  errorMessage, agentError, endRefusal, notifyError,
};
