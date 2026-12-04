"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const { createLoadState } = require("../../orbit-core/ui/load-state");
const { httpsUrl } = require("./safe-html");
const { isGitHubCom } = require("./github");

const STALE_AFTER_MS = 300000, MAX_ROW_LABELS = 3, MAX_ROW_PEOPLE = 3, GITHUB_WEB = "https://github.com";
const PULL_KINDS = Object.freeze({ open: { icon: "git-pull-request", tone: "green" }, draft: { icon: "git-pull-request-draft", tone: "gray" }, merged: { icon: "git-merge", tone: "purple" }, closed: { icon: "git-pull-request-closed", tone: "red" } });
const ISSUE_KINDS = Object.freeze({ open: { icon: "circle-dot", tone: "green" }, closed: { icon: "circle-check", tone: "purple" }, "not-planned": { icon: "circle-slash", tone: "gray" } });
const CHECK_KINDS = Object.freeze({ success: { icon: "circle-check", tone: "green", label: "Checks passed" }, failure: { icon: "circle-x", tone: "red", label: "Checks failed" }, pending: { icon: "circle-dot", tone: "yellow", label: "Checks running" } });
const RUN_KINDS = Object.freeze({ success: { icon: "circle-check", tone: "green", label: "Passed" }, failure: { icon: "circle-x", tone: "red", label: "Failed" }, pending: { icon: "circle-dot", tone: "yellow", label: "Running" }, skipped: { icon: "circle-slash", tone: "gray", label: "Skipped" } });
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale", "error"]);
const SKIPPED_CONCLUSIONS = new Set(["skipped", "neutral"]);
const STATE_WORDS = Object.freeze({ Open: () => t("GitHub state: Open"), Closed: () => t("GitHub state: Closed") });

const lower = v => String(v || "").toLowerCase();
const searchTexts = new WeakMap(), rowSignatures = new WeakMap();
const stateWord = w => { const s = STATE_WORDS[w]?.() ?? w; return s.startsWith("GitHub state: ") ? w : s; };

function stateOf(e) {
  if (!e) return "open";
  if (e.kind === "pull") return e.state === "merged" ? "merged" : e.state === "closed" ? "closed" : e.draft ? "draft" : "open";
  return e.state === "closed" || e.state === "merged" ? (e.stateReason === "not_planned" ? "not-planned" : "closed") : "open";
}

function stateKindOf(e) {
  const s = stateOf(e), p = (e?.kind === "pull" ? PULL_KINDS[s] : ISSUE_KINDS[s]) || ISSUE_KINDS.open;
  const label = s === "merged" ? t("Merged") : s === "draft" ? t("Draft") : s === "not-planned" ? t("Not planned") : stateWord(s === "open" ? "Open" : "Closed");
  return { icon: p.icon, tone: p.tone, label };
}

function reviewDecisionOf(r) {
  if (!r) return null;
  if (r.decision) return r.decision;
  const s = Object.values(r.latest || {});
  return s.includes("CHANGES_REQUESTED") ? "changes_requested" : s.includes("APPROVED") ? "approved" : (r.requested?.length || r.requestedTeams?.length ? "review_required" : null);
}

function reviewChipOf(e, viewer) {
  if (e?.kind !== "pull" || e.state !== "open") return null;
  const me = lower(viewer);
  if (me && (e.requested || []).some(l => lower(l) === me)) return { text: t("Review requested"), tone: "orange" };
  const d = e.review ? reviewDecisionOf(e.review) : (e.requested?.length || e.requestedTeams?.length ? "review_required" : null);
  return d === "changes_requested" ? { text: t("Changes requested"), tone: "red" } : d === "approved" ? { text: t("Approved"), tone: "green" } : d === "review_required" ? { text: t("Awaiting review"), tone: "gray" } : null;
}

const checksKindOf = c => { const p = c ? CHECK_KINDS[c.state] : null; return p ? { icon: p.icon, tone: c.stale ? "gray" : p.tone, label: t(p.label) } : null; };
const checksNote = c => (c?.total ? t("{passed} passed · {failed} failed · {running} running", { passed: c.passed || 0, failed: c.failed || 0, running: c.running || 0 }) : "");
const runStateOf = r => (r?.status !== "completed" ? "pending" : FAILED_CONCLUSIONS.has(r.conclusion) ? "failure" : SKIPPED_CONCLUSIONS.has(r.conclusion) ? "skipped" : "success");
const runKindOf = r => { const p = RUN_KINDS[runStateOf(r)]; return { icon: p.icon, tone: p.tone, label: t(p.label) }; };

function involves(e, viewer) {
  const me = lower(viewer);
  if (!me || !e) return false;
  if (lower(e.author) === me) return true;
  for (const list of [e.assignees, e.requested]) if ((list || []).some(l => lower(l) === me)) return true;
  return Boolean(e.review?.latest && Object.hasOwn(e.review.latest, me));
}

function searchTextOf(e) {
  let s = searchTexts.get(e);
  if (s === undefined) { s = lower(`#${e.number} ${e.title} ${e.author} ${(e.labels || []).map(l => l.name).join(" ")}`); searchTexts.set(e, s); }
  return s;
}

const filterWords = f => { const s = lower(f).trim(); return s ? s.split(/\s+/) : []; };
const matchesWords = (s, w) => w.every(x => s.includes(x));

function peopleOf(e) {
  const seen = new Set(), out = [];
  for (const l of [e?.author, ...(e?.assignees || [])]) {
    const k = lower(l);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(l);
    if (out.length >= MAX_ROW_PEOPLE) break;
  }
  return out;
}

function rowSignature(e) {
  let s = rowSignatures.get(e);
  if (s === undefined) {
    const rev = e.review ? `${e.review.decision || ""}:${Object.entries(e.review.latest || {}).map(([k, v]) => `${k}=${v}`).join(",")}` : "";
    const chk = e.checks ? `${e.checks.state || ""}:${e.checks.passed}/${e.checks.failed}/${e.checks.running}:${e.checks.stale ? 1 : 0}` : "";
    s = [e.number, e.title, e.state, e.stateReason || "", e.draft ? 1 : 0, e.updatedAt, e.comments ?? "", e.author, e.additions ?? "", e.deletions ?? "", (e.assignees || []).join(","), (e.requested || []).join(","), (e.requestedTeams || []).join(","), (e.labels || []).map(l => `${l.name}#${l.color}`).join(","), rev, chk].join("\u0001");
    rowSignatures.set(e, s);
  }
  return s;
}

const webBase = b => { try { return isGitHubCom(b) ? GITHUB_WEB : new URL(b).origin; } catch { return GITHUB_WEB; } };
const itemUrl = (e, b) => httpsUrl(e?.url) || (e?.repo && e.number ? `${webBase(b)}/${e.repo}/${e.kind === "pull" ? "pull" : "issues"}/${e.number}` : "");

function person(plugin, parent, login) {
  const id = lower(login);
  try { const api = plugin.identity?.(); if (id && typeof api?.renderPerson === "function") { const d = api.renderPerson(parent, id); if (d) return d; } }
  catch (err) { plugin.logger?.warn?.("projects.person-failed", { code: err?.code || err?.name || "error" }); }
  return kit.el(parent, "span", "orbit-projects-login op-muted", `@${login}`);
}

const openExternal = (win, href) => { const u = httpsUrl(href); if (!u) return false; (win || globalThis.window)?.open?.(u, "_blank"); return true; };
const copyText = (win, text) => { const cb = (win || globalThis.window)?.navigator?.clipboard || globalThis.navigator?.clipboard; return typeof cb?.writeText === "function" ? cb.writeText(String(text)).then(() => true, () => false) : Promise.resolve(false); };
const errorText = err => (err?.code === "rate" && err.reset > 0 ? t("GitHub's rate limit is reached until {time}.", { time: new Date(err.reset).toLocaleTimeString() }) : (typeof err?.message === "string" && err.message.trim()) || t("GitHub could not be reached."));

function popupMenu(event, items) {
  const { Menu } = require("obsidian"), menu = new Menu();
  for (const it of items) {
    if (it === "-") menu.addSeparator?.();
    else if (it) menu.addItem(m => m.setTitle(it[0]).setIcon(it[1]).onClick(it[2]));
  }
  const box = (event?.currentTarget || event?.target)?.getBoundingClientRect?.();
  if (box && typeof menu.showAtPosition === "function") menu.showAtPosition({ x: box.left, y: box.bottom });
  else menu.showAtMouseEvent?.(event);
}

const makeLoader = (view, win) => createLoadState({ onChange: () => view.invalidate(), setTimer: (r, ms) => win.setTimeout(r, ms), clearTimer: h => win.clearTimeout(h) });
const markAction = (box, action) => { const c = box?.querySelector("button"); if (c) c.dataset.action = action; };
const onceKey = (bag, slot, key, el, fn) => { if (bag[slot] === key) return false; bag[slot] = key; el?.replaceChildren(); fn?.(); return true; };
const destroyAll = (obj, keys) => { for (const k of keys) { obj[k]?.dispose?.(); obj[k]?.destroy?.(); } };

module.exports = {
  STALE_AFTER_MS, MAX_ROW_LABELS, MAX_ROW_PEOPLE, stateWord, stateOf, stateKindOf, reviewDecisionOf, reviewChipOf,
  checksKindOf, checksNote, runStateOf, runKindOf, involves, searchTextOf, filterWords, matchesWords, peopleOf,
  rowSignature, webBase, itemUrl, person, openExternal, copyText, errorText, popupMenu, makeLoader, markAction, onceKey, destroyAll,
};
