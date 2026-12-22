"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const { createLoadState } = require("../../orbit-core/ui/load-state");
const { httpsUrl } = require("../../orbit-core/projects/safe-gfm");
const { FAILED_CONCLUSIONS, SKIPPED_CONCLUSIONS, reviewedBy } = require("../../orbit-core/projects/entities");
const { webBase } = require("../../orbit-core/projects/web-origin");

const STALE_AFTER_MS = 300000;
const MAX_ROW_LABELS = 3;
const MAX_ROW_PEOPLE = 3;

const PULL_KINDS = {
  open: ["git-pull-request", "green"], draft: ["git-pull-request-draft", "gray"],
  merged: ["git-merge", "purple"], closed: ["git-pull-request-closed", "red"],
};
const ISSUE_KINDS = { open: ["circle-dot", "green"], closed: ["circle-check", "purple"], "not-planned": ["circle-slash", "gray"] };
const STATUS_ICONS = {
  success: ["circle-check", "green"], failure: ["circle-x", "red"],
  pending: ["circle-dot", "yellow"], skipped: ["circle-slash", "gray"],
};
const CHECK_LABELS = { success: () => t("Checks passed"), failure: () => t("Checks failed"), pending: () => t("Checks running") };
const RUN_LABELS = { success: () => t("Passed"), failure: () => t("Failed"), pending: () => t("Running"), skipped: () => t("Skipped") };
const REVIEW_TEXTS = {
  changes_requested: [() => t("Changes requested"), "red"],
  approved: [() => t("Approved"), "green"],
  review_required: [() => t("Awaiting review"), "gray"],
};
const STATE_WORDS = { Open: () => t("GitHub state: Open"), Closed: () => t("GitHub state: Closed") };

const lower = v => String(v || "").toLowerCase();
const searchTexts = new WeakMap();
const rowSignatures = new WeakMap();

const stateWord = w => {
  const s = STATE_WORDS[w]?.() ?? w;
  return s.startsWith("GitHub state: ") ? w : s;
};

function stateOf(e) {
  if (!e) return "open";
  if (e.kind === "pull") return e.state === "merged" ? "merged" : e.state === "closed" ? "closed" : e.draft ? "draft" : "open";
  return e.state === "closed" || e.state === "merged" ? (e.stateReason === "not_planned" ? "not-planned" : "closed") : "open";
}

function stateKindOf(e) {
  const s = stateOf(e);
  const [icon, tone] = (e?.kind === "pull" ? PULL_KINDS[s] : ISSUE_KINDS[s]) || ISSUE_KINDS.open;
  const label = s === "merged" ? t("Merged") : s === "draft" ? t("Draft") : s === "not-planned" ? t("Not planned") : stateWord(s === "open" ? "Open" : "Closed");
  return { icon, tone, label };
}

function reviewDecisionOf(r) {
  if (!r) return null;
  if (r.decision) return r.decision;
  const s = Object.values(r.latest || {});
  if (s.includes("CHANGES_REQUESTED")) return "changes_requested";
  if (s.includes("APPROVED")) return "approved";
  return r.requested?.length || r.requestedTeams?.length ? "review_required" : null;
}

function reviewChipOf(e, viewer) {
  if (e?.kind !== "pull" || e.state !== "open") return null;
  const me = lower(viewer);
  if (me && (e.requested || []).some(l => lower(l) === me)) return { text: t("Review requested"), tone: "orange" };
  const d = e.review ? reviewDecisionOf(e.review) : (e.requested?.length || e.requestedTeams?.length ? "review_required" : null);
  const spec = REVIEW_TEXTS[d];
  return spec ? { text: spec[0](), tone: spec[1] } : null;
}

const checksKindOf = c => {
  const p = c ? STATUS_ICONS[c.state] : null;
  return p && CHECK_LABELS[c.state] ? { icon: p[0], tone: c.stale ? "gray" : p[1], label: CHECK_LABELS[c.state]() } : null;
};
const checksNote = c => (c?.total ? t("{passed} passed · {failed} failed · {running} running", { passed: c.passed || 0, failed: c.failed || 0, running: c.running || 0 }) : "");
const runStateOf = r => (r?.status !== "completed" ? "pending" : FAILED_CONCLUSIONS.includes(r.conclusion) ? "failure" : SKIPPED_CONCLUSIONS.includes(r.conclusion) ? "skipped" : "success");
const runKindOf = r => {
  const s = runStateOf(r);
  const [icon, tone] = STATUS_ICONS[s];
  return { icon, tone, label: RUN_LABELS[s]() };
};

function involves(e, viewer, session) {
  const me = lower(viewer);
  if (!me || !e) return false;
  return lower(e.author) === me
    || [e.assignees, e.requested].some(list => (list || []).some(l => lower(l) === me))
    || (e.kind === "pull" && reviewedBy(e, me, session));
}

function searchTextOf(e) {
  let s = searchTexts.get(e);
  if (s === undefined) {
    s = lower(`#${e.number} ${e.title} ${e.author} ${(e.labels || []).map(l => l.name).join(" ")}`);
    searchTexts.set(e, s);
  }
  return s;
}

const filterWords = f => { const s = lower(f).trim(); return s ? s.split(/\s+/) : []; };
const matchesWords = (s, w) => w.every(x => s.includes(x));

function peopleOf(e, limit = MAX_ROW_PEOPLE) {
  const seen = new Set();
  const out = [];
  for (const l of [e?.author, ...(e?.assignees || [])]) {
    const k = lower(l);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(l);
    if (limit > 0 && out.length >= limit) break;
  }
  return out;
}

function rowSignature(e) {
  let s = rowSignatures.get(e);
  if (s === undefined) {
    const rev = e.review ? `${e.review.decision || ""}:${Object.entries(e.review.latest || {}).map(([k, v]) => `${k}=${v}`).join(",")}` : "";
    const chk = e.checks ? `${e.checks.state || ""}:${e.checks.passed}/${e.checks.failed}/${e.checks.running}:${e.checks.stale ? 1 : 0}` : "";
    s = [
      e.repo, e.kind, e.url, e.number, e.title, e.state, e.stateReason || "", e.draft ? 1 : 0, e.updatedAt, e.comments ?? "", e.author,
      e.additions ?? "", e.deletions ?? "", (e.assignees || []).join(","), (e.requested || []).join(","),
      (e.requestedTeams || []).join(","), (e.labels || []).map(l => `${l.name}#${l.color}`).join(","), rev, chk,
    ].join("\u0001");
    rowSignatures.set(e, s);
  }
  return s;
}

const listUrl = (repo, tab, state, b) => `${webBase(b)}/${repo}/${tab}?q=${encodeURIComponent(`is:${tab === "pulls" ? "pr" : "issue"}${state === "all" ? "" : ` is:${state}`}`)}`;
const itemUrl = (e, b) => httpsUrl(e?.url) || (e?.repo && e.number ? `${webBase(b)}/${e.repo}/${e.kind === "pull" ? "pull" : "issues"}/${e.number}` : "");

function person(plugin, parent, login) {
  const id = lower(login);
  try {
    const d = id && plugin.identity?.()?.renderPerson?.(parent, id);
    if (d) return d;
  } catch (err) {
    plugin.logger?.warn?.("projects.person-failed", { code: err?.code || err?.name || "error" });
  }
  return kit.el(parent, "span", "op-muted", `@${login}`);
}

function openExternal(win, href) {
  const u = httpsUrl(href);
  if (!u) return false;
  (win || globalThis.window)?.open?.(u, "_blank");
  return true;
}

function copyText(win, text) {
  const cb = (win || globalThis.window)?.navigator?.clipboard || globalThis.navigator?.clipboard;
  return typeof cb?.writeText === "function" ? cb.writeText(String(text)).then(() => true, () => false) : Promise.resolve(false);
}

const errorText = err => (err?.code === "rate" && err.reset > 0
  ? t("GitHub's rate limit is reached until {time}.", { time: new Date(err.reset).toLocaleTimeString() })
  : (typeof err?.message === "string" && err.message.trim()) || t("GitHub could not be reached."));

function popupMenu(event, items) {
  const { Menu } = require("obsidian");
  const menu = new Menu();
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
const actionButton = (parent, icon, label, action, onClick) => {
  const c = kit.iconButton(parent, { icon, label, size: "small", onClick });
  c.dataset.action = action;
  return c;
};
function onceKey(bag, slot, key, el, fn) {
  if (bag[slot] === key) return false;
  bag[slot] = key;
  el?.replaceChildren();
  fn?.();
  return true;
}
function destroyAll(obj, keys) { for (const k of keys) { obj[k]?.dispose?.(); obj[k]?.destroy?.(); } }

module.exports = {
  STALE_AFTER_MS, MAX_ROW_LABELS, MAX_ROW_PEOPLE, stateWord, stateOf, stateKindOf, reviewDecisionOf, reviewChipOf,
  checksKindOf, checksNote, runStateOf, runKindOf, involves, searchTextOf, filterWords, matchesWords, peopleOf,
  rowSignature, webBase, listUrl, itemUrl, person, openExternal, copyText, errorText, popupMenu,
  makeLoader, markAction, actionButton, onceKey, destroyAll,
};
