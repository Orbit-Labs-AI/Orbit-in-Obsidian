"use strict";

const { Component, TFile } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { place } = require("../../orbit-collab-core/store-layout");
const { openTrajectory, reviewsByDecision, stateChip, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { PRIORITIES, VOTE_GRACE_MS } = require("../../orbit-core/collab/core-constants");
const { tallyDecision, decisionState: computedState, heldBallotsOf, HELD_VOTE_TEXT } = require("../../orbit-core/collab/decisions-tally");
const kit = require("../../orbit-collab-core/ui-kit");
const { element, titleCase, conflicted, friendly, renderMarkdown, renderConflicts, taskLocation, openTaskLocation, openMenu, errorText, adminState, chip, memberLabelMap, kitLoading, kitControls } = require("./ui");
const { itemRow, kindIcon, threadLast, syncPanelGroups } = require("./rows");
const { BoardModal, kitButton } = require("./modals");
const { PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const { decisionWaitsFor } = require("../../orbit-collab-core/relevance");
const inlineMark = (parent, options) => kitControls().inlineMark(parent, options);

const thawsByApi = new WeakMap();
function thawsOf(api) {
  let thaws = thawsByApi.get(api);
  if (!thaws) { thaws = new Map(); thawsByApi.set(api, thaws); }
  return thaws;
}
function warmByKey(api, kind, id, key) {
  if (typeof api.warming !== "function") return api.thaw({ keys: [key] });
  try { api.get?.(kind, id); } catch {}
  return api.warming([key]);
}
function withinLoadDeadline(work) {
  const { LOAD_DEADLINE_MS, loadTimeoutError } = require("../../orbit-core/ui/load-state");
  let started, timer = null;
  try { started = Promise.resolve(work()); } catch (error) { started = Promise.reject(error); }
  const expired = new Promise((resolve, reject) => { timer = setTimeout(() => reject(loadTimeoutError(LOAD_DEADLINE_MS)), LOAD_DEADLINE_MS); });
  return Promise.race([started, expired]).finally(() => clearTimeout(timer));
}
function coldRecord(plugin, kind, id) {
  const api = plugin.provider(), key = `${kind}/${id}`;
  if (!id || typeof api?.isCold !== "function" || (typeof api.thaw !== "function" && typeof api.warming !== "function")) return null;
  const thaws = thawsOf(api), known = thaws.get(key);
  if (known) return known;
  try { if (!api.isCold(kind, id)) return null; } catch { return null; }
  const state = { loading: true, error: "" };
  thaws.set(key, state);
  state.promise = withinLoadDeadline(() => warmByKey(api, kind, id, key)).then(() => { state.loading = false; }, error => { state.loading = false; state.error = errorText(error); throw error; })
    .finally(() => plugin.notify());
  state.promise.catch(() => {});
  return state;
}
function retryCold(plugin, kind, id) {
  const api = plugin.provider();
  if (api) thawsOf(api).delete(`${kind}/${id}`);
  plugin.notify();
}
async function warmRecord(plugin, kind, id) {
  const api = plugin.provider(), key = `${kind}/${id}`;
  if (api && thawsOf(api).get(key)?.loading === false) thawsOf(api).delete(key);
  await coldRecord(plugin, kind, id)?.promise;
}
function coldTopics(plugin, spec) {
  const api = plugin.provider();
  if (typeof api?.coldTopics !== "function" || typeof api.thaw !== "function") return [];
  try { return api.coldTopics(spec)?.topics || []; } catch { return []; }
}
async function thawTopics(plugin, specs) {
  const api = plugin.provider();
  if (typeof api?.thaw !== "function") throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
  for (const spec of specs) await api.thaw(spec);
}
function olderRow(view, parent, { key, label, countLabel, count, items, near = "", narrowed, thaw }) {
  const { runBusy } = kitLoading();
  const loading = view.olderLoading ||= new Map();
  const row = kit.button(parent, { label: count ? t(countLabel, { count }) : t(label), icon: "history", variant: "quiet", onClick: () => {
    if (loading.has(key)) return;
    const doc = row.ownerDocument, focused = doc.activeElement === row, before = new Set([...view.board.querySelectorAll(items)].map(node => node.dataset.focusKey));
    const work = runBusy(row, () => thaw());
    const settled = () => { if (loading.get(key) === work) loading.delete(key); };
    loading.set(key, work);
    work.then(settled, settled);
    void view.plugin.run(label, async () => {
      await work;
      if (view.renderDeferred || view.holdsDrag()) return;
      view.refreshSafely?.(true);
      const shown = node => !node.disabled && (typeof node.getClientRects !== "function" || node.getClientRects().length > 0);
      const listed = [...view.board.querySelectorAll(items)], added = listed.filter(node => !before.has(node.dataset.focusKey));
      if (!added.length && narrowed) view.showStatus?.(t("Older items loaded. None match the current filters."), "info");
      const first = (near && added.find(node => node.closest?.(near) && shown(node))) || added.find(shown) || listed.filter(shown).at(-1);
      if (focused && (!doc.activeElement || doc.activeElement === doc.body)) first?.focus?.();
    }, null, view);
  } });
  row.classList.add("orbit-board-older");
  row.dataset.focusKey = `older:${key}`;
  row.dataset.action = "show-older";
  const running = loading.get(key);
  if (running) runBusy(row, () => running).catch(() => {});
  return row;
}

const activity = record => record.history?.at(-1)?.at || "";
const byTitle = (a, b) => friendly(a.values.title).localeCompare(friendly(b.values.title));
const rank = record => PRIORITIES.indexOf(record.values.priority || "none");
const deadline = record => record.values.closesAt || "9999";
const ORDER = {
  priority: (a, b) => rank(b) - rank(a) || activity(b).localeCompare(activity(a)) || byTitle(a, b),
  deadline: (a, b) => deadline(a).localeCompare(deadline(b)) || rank(b) - rank(a) || byTitle(a, b),
  updated: (a, b) => activity(b).localeCompare(activity(a)) || byTitle(a, b),
};

function teamOf(plugin) { try { return plugin?.provider?.()?.team?.() || null; } catch { return null; } }

function shortTime(value) {
  const date = new Date(value || "");
  if (!Number.isFinite(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function heldBallotsFor(app) {
  let held = null;
  try { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; held = typeof api?.held === "function" ? api.held() : null; } catch { held = null; }
  const records = Array.isArray(held?.records) ? held.records : [];
  return { of: records.length ? id => heldBallotsOf(held, id) : null, key: records.map(entry => String(entry?.key || "")).sort().join("|") };
}

function decisionState(record, ballots = [], { team = null, now = Date.now(), name = login => `@${login}`, heldBallots = null } = {}) {
  if (conflicted(record)) return { key: "conflict", label: "Conflict", tone: "red", vote: null, note: null };
  let vote = null;
  try { vote = Array.isArray(record.values.options) ? computedState(record, ballots, { team, now, heldBallots }) : null; } catch { vote = null; }
  const phase = vote?.phase || (record.values.status === "open" ? "voting" : record.values.status);
  const readyAt = vote?.counting && vote?.deadline ? shortTime(new Date(Date.parse(vote.deadline) + VOTE_GRACE_MS).toISOString()) : "";
  const held = Boolean(vote && (vote.tally?.held > 0 || vote.result?.incomplete === true || vote.tally?.result?.incomplete === true));
  const note = !vote ? null
    : held ? { text: t(HELD_VOTE_TEXT), tone: "orange" }
    : phase === "voting" && vote.counting ? { text: readyAt ? t("Result at {time}", { time: readyAt }) : t("Counting votes"), tone: "orange" }
      : phase === "ended" && vote.waiting === "tiebreak" ? { text: t("Tied, waiting for {name}", { name: name(team?.tieBreaker || record.values.owner) }), tone: "orange" }
        : phase === "ended" && vote.waiting === "owner" ? {
          text: t(vote.result?.other ? "Other leads, waiting for the owner" : vote.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline"),
          tone: "orange",
        }
          : phase === "voting" && vote.extensions > 0 ? { text: t(vote.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}",
            { date: shortDateTime(vote.deadline) }), tone: "orange" } : null;
  if (phase === "draft") return { key: "draft", label: "Draft", tone: "gray", vote, note };
  if (phase === "voting") return { key: "open", label: vote?.counting ? "Counting" : "Voting", tone: vote?.counting ? "orange" : "accent", vote, note };
  return { key: "closed", label: "Closed", tone: "green", vote, note };
}

function shortDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return friendly(value);
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try { return date.toLocaleString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", ...year }); }
  catch { return date.toLocaleString(); }
}

function tally(record, ballots) {
  try { return Array.isArray(record.values.options) && !conflicted(record) ? tallyDecision(record, ballots) : null; } catch { return null; }
}

function outcomeLabel(record, outcome = record.values.outcome) {
  const value = record.values;
  if (!outcome) return "";
  return friendly(value.options?.find(option => option.id === outcome)?.label || t(outcome === "other" ? "Other" : "Unavailable option"));
}

function countsLine(value, result, limit = 3) {
  const plain = text => friendly(text).replace(/[*_~`>#$[\]]/g, "").replace(/\s+/g, " ").trim();
  const ids = [...(value.options || []).map(option => option.id), ...(value.allowOther ? ["other"] : [])];
  const counts = ids.map((id, index) => ({ index, count: result.counts?.[id] || 0,
    label: id === "other" ? t("Other") : plain(value.options.find(option => option.id === id)?.label || "") })).sort((a, b) => b.count - a.count || a.index - b.index);
  const short = text => text.length > 24 ? `${text.slice(0, 24)}…` : text;
  return counts.slice(0, limit).map(item => `${short(item.label)} ${item.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}

function decisionWaits(record, actor, state, { team = null, members = [], ballots = [], ballotsByDecision = null } = {}) {
  if (!actor || !state || state.key === "conflict") return false;
  const candidates = ballotsByDecision ? (ballotsByDecision.get(record.id) || []) : ballots;
  return decisionWaitsFor(record, state.vote, actor, { team, memberIds: members.map(member => member?.id).filter(Boolean), ballot: actorBallot(candidates, record.id, actor) });
}
function actorBallot(candidates, decisionId, actor) {
  for (const item of candidates) if (ballotBelongsToActor(item, decisionId, actor)) return item;
  return null;
}
function ballotBelongsToActor(item, decisionId, actor) {
  if (!item || conflicted(item) || item.values?.withdrawn) return false;
  if (item.id === `${decisionId}--${actor}`) return true;
  if (item.values?.decisionId !== decisionId) return false;
  const voter = item.values?.owner || item.history?.[0]?.actor || "";
  return voter === actor;
}

function decisionRelated(record, actor, { ballots = [], ballotsByDecision = null, state, team = null, members = [] } = {}) {
  if (!actor || !state || conflicted(record)) return false;
  const value = record.values, own = value.owner === actor;
  const candidates = ballotsByDecision ? (ballotsByDecision.get(record.id) || []) : ballots;
  let voted = false;
  for (let i = 0; i < candidates.length; i++) {
    if (ballotBelongsToActor(candidates[i], record.id, actor)) { voted = true; break; }
  }
  if (state.key === "draft") return own;
  if (decisionWaits(record, actor, state, { team, members, ballots, ballotsByDecision })) return true;
  if (state.key === "open") return (!value.eligible?.length || value.eligible.includes(actor)) && !voted;
  return own || voted;
}

function linkedDecisions(snapshot, task) {
  const decisions = snapshot?.decisions || [], own = task?.values?.decisionId || "", found = [];
  if (own) found.push({ id: own, record: decisions.find(record => record.id === own) || null, own: true });
  const linking = decisions.filter(record => record.id !== own && (record.values?.taskId === task?.id
    || (Array.isArray(record.values?.links) && record.values.links.some(link => link.kind === "task" && link.target === task?.id))));
  for (const record of linking.sort((a, b) => activity(b).localeCompare(activity(a)) || a.id.localeCompare(b.id))) found.push({ id: record.id, record, own: false });
  return found;
}

const STATE_ICONS = { draft: "backlog", open: "in-progress", closed: "done" };

const decisionsPanel = {
  renderDecisions(snapshot) {
    const query = this.state.filters.query.trim().toLocaleLowerCase(), context = this.decisionContext(snapshot), ballots = context.ballots;
    const records = snapshot.decisions.filter(record => this.decisionMatches(record, snapshot, context, this.state.filters.assignee, query));
    const sort = ORDER[this.sortFor?.("decisions")] ? this.sortFor("decisions") : "priority";
    const app = this.app || this.plugin.app;
    this.reviewIndex = reviewsByDecision(app);
    const filtered = records.length < snapshot.decisions.length, live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
    const older = coldTopics(this.plugin, { kind: "decision" }).length, narrowed = Boolean(this.state.filters.assignee || (this.filtersOf("decisions").priority || []).length || query);
    const now = context.now;
    this.decisionStates = context.states;
    const done = record => this.decisionStates.get(record.id)?.key === "closed";
    clearTimeout(this.decisionTimer);
    const wakeAt = state => {
      if (state.key !== "open" || !state.vote?.deadline) return NaN;
      const end = Date.parse(state.vote.deadline);
      return state.vote.counting ? end + VOTE_GRACE_MS : end;
    };
    const next = Math.min(...[...this.decisionStates.values()].map(wakeAt).filter(time => time > now));
    if (Number.isFinite(next)) this.decisionTimer = setTimeout(() => { this.decisionCache = null; this.refreshSafely?.(true); }, Math.min(next - now + 50, 2147483647));
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("decisions", snapshot) || null : null, waits = record => Boolean(waitingKeys?.has(`decision:${record.id}`));
    const { notifyEntries, joinWaiting, withEntries } = require("./waiting"), decisionEntries = waitingKeys ? notifyEntries(this, "decisions", snapshot) : null;
    let waitingRecords = records.filter(waits), extraEntries = [];
    if (decisionEntries) { const joined = joinWaiting(decisionEntries, waitingRecords, record => [`decision:${record.id}`]); waitingRecords = joined.items; extraEntries = joined.entries; }
    const groups = waitingKeys ? [
      ["@waiting", "Waiting for me", waitingRecords, "inbox"],
      ["active", "Open and answered", live.filter(record => !waits(record) && !done(record)), "vote"],
      ["closed", "Closed", live.filter(record => !waits(record) && done(record)), "circle-check"],
      ["archived", "Archived", archived.filter(record => !waits(record)), "archive"],
    ] : [
      ["active", "Active decisions", live.filter(record => !done(record)), "vote"],
      ["closed", "Closed", live.filter(done), "circle-check"],
      ["archived", "Archived", archived, "archive"],
    ];
    const compact = this.opt("density", "decisions") === "compact", lang = language();
    const decisionsApi = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    const canManageDecisions = decisionsApi?.version === 1 && typeof decisionsApi.openDecision === "function";
    const canArchive = typeof this.plugin.provider()?.archive === "function", isAdmin = adminState(app).admin;
    const memberLabels = new Map((snapshot.members || []).map(m => [m.id, m.values?.label || ""]));
    const olderCount = narrowed ? 0 : older;
    const built = !records.length && !older && !waitingKeys ? [] : groups.flatMap(([id, label, items, icon]) => {
      const showOlder = id === "closed" && older, nothing = id === "@waiting" && !items.length;
      if (!items.length && !showOlder && !nothing) return [];
      const order = id === "archived" ? (a, b) => String(b.archived?.at || "").localeCompare(String(a.archived?.at || "")) || byTitle(a, b)
        : id === "closed" && sort === "priority" ? ORDER.updated : ORDER[sort];
      return [{
        key: `decisions:${id}`,
        pageKey: `decisions:${id}`,
        datasetGroup: id,
        title: t(label),
        icon,
        iconKey: `dec:${icon}`,
        count: items.length,
        folded: id === "archived" || (Boolean(waitingKeys) && id === "closed"),
        ...(id === "@waiting" ? { tip: t(require("../../orbit-collab-core/notify-sections").SECTION_INFO.decisions.describe) } : {}),
        items: () => [...items].sort((a, b) => Number(conflicted(b)) - Number(conflicted(a)) || order(a, b)),
        rowKey: record => record.id,
        rowSig: record => {
          const st = this.decisionStates?.get(record.id), rv = this.reviewIndex?.get(record.id);
          const people = record.values?.eligible?.length ? record.values.eligible : record.values?.owner ? [record.values.owner] : [];
          const actorNames = [...people, record.archived?.actor].filter(Boolean);
          const value = record.values || {};
          return JSON.stringify([
            record.heads, value.title, value.priority, value.status, value.mode, value.closesAt, value.outcome, value.allowOther, value.owner, value.eligible,
            (value.options || []).map(option => [option.id, option.label]), value.taskId, record.archived, record.conflicts,
            st?.key, st?.label, st?.tone, st?.note?.text, st?.note?.tone,
            st?.vote?.counting, st?.vote?.deadline, st?.vote?.outcome, st?.vote?.waiting, st?.vote?.result,
            st?.vote?.tally?.voters, st?.vote?.tally?.counts,
            rv?.path, rv?.state, rv?.title,
            snapshot.actor, snapshot.members?.length, canManageDecisions, canArchive, isAdmin,
            actorNames.map(login => memberLabels.get(login) || ""), lang,
          ]);
        },
        renderRow: (body, record) => this.renderDecisionRow(body, record, snapshot, ballots),
        tail: nothing ? body => kit.el(body, "p", "orbit-board-group-note", t("Nothing waits for you here.")) : showOlder ? body => olderRow(this, body, { key: "decisions", label: "Show older decisions", countLabel: "Show {count} older decisions",
          count: olderCount, items: ".orbit-board-decision", near: '[data-group="closed"]', narrowed, thaw: () => thawTopics(this.plugin, [{ kind: "decision" }]) }) : null,
        tailSig: nothing ? JSON.stringify(["nothing", lang]) : showOlder ? JSON.stringify([olderCount, narrowed, lang]) : "",
      }];
    });
    const groupSpecs = built.map(spec => (spec.datasetGroup === "@waiting" ? withEntries(spec, extraEntries, this) : spec));
    syncPanelGroups(this, {
      mode: "decisions", cols: "20px minmax(0, 1fr) 188px 52px 64px", compact, className: "is-decisions",
      groups: groupSpecs,
      empty: !groupSpecs.length ? { icon: "vote", text: t(filtered ? "No decisions match the current filters." : "No active decisions. Type /decision in a note to start one.") } : null,
    });
  },

  renderDecisionRow(parent, record, snapshot, ballots = []) {
    const value = record.values, archived = Boolean(record.archived), app = this.app || this.plugin.app;
    const state = this.decisionStates?.get(record.id) || decisionState(record, ballots, { team: teamOf(this.plugin), name: login => this.memberLabel?.(login) || `@${login}`, heldBallots: heldBallotsFor(app).of });
    const closed = state.key === "closed", review = this.reviewIndex?.get(record.id) || null, doc = parent.ownerDocument;
    const open = () => { void this.plugin.run("Open decision", () => this.openDecisionDocument(record), null, this); };
    const row = itemRow(parent, { focusKey: `${record.id}-card`, className: "orbit-board-decision", onOpen: open });
    row.dataset.status = archived ? "archived" : state.key;
    if (state.vote?.counting && !archived) row.dataset.counting = "true";
    else delete row.dataset.counting;
    row.dataset.priority = closed || archived || state.key === "conflict" ? "none" : value.priority || "none";
    row.classList.toggle("is-closed", closed || archived);
    const pageGone = archived && record.archived?.derived === "document-deleted";
    const label = archived ? (pageGone ? "Document deleted" : "Archived") : state.label;
    const iconCell = kit.cell(row, "mod-icon orbit-board-cell is-kind");
    if (archived) kindIcon(iconCell, "archive", t(label));
    else if (state.key === "conflict") kindIcon(iconCell, "triangle-alert", t(label), "red");
    else kindIcon(iconCell, kit.statusIcon(doc.createElement("span"), STATE_ICONS[state.key]), t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", friendly(value.title) || t("Untitled decision")).title = friendly(value.title);
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (!closed && !archived && state.key !== "conflict" && PRIORITY_TONES[value.priority]) kit.priorityIcon(marks, value.priority, { label: t("Priority: {priority}", { priority: t(titleCase(value.priority)) }) });
    const result = state.key === "draft" || archived ? null : state.vote?.tally || null;
    if (!closed && result?.result?.tied?.length) inlineMark(marks, { text: t("Tied"), tone: "warning" });
    if (review && !archived) {
      const page = inlineMark(marks, { icon: "file-check-2", text: t(REVIEW_STATES[review.state]?.label || "Page review"), action: "open-review-page",
        label: t("{field}: {value}", { field: t("Page review"), value: friendly(review.title) }),
        onClick: () => { void this.plugin.run("Open document", () => this.plugin.openNote(review.path), page, this); } });
      page.dataset.focusKey = `${record.id}-page`;
    }
    if (!archived) this.discussion(row, record, "decision", "", marks);
    kit.cell(row, "mod-meta orbit-board-cell is-state", this.decisionText(record, state, result, { archived, pageGone })).title = state.note?.text || "";
    const total = value.eligible?.length || (snapshot.members || []).length;
    kit.cell(row, "mod-num orbit-board-cell is-votes", result ? total ? `${result.voters}/${total}` : String(result.voters) : "")
      .setAttribute("aria-label", result ? total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters }) : "");
    const people = value.eligible?.length ? value.eligible : value.owner ? [value.owner] : [];
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), archived ? [] : people, snapshot, { max: 3 });
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const decisionsApi = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    const canManageDecisions = decisionsApi?.version === 1 && typeof decisionsApi.openDecision === "function";
    if (state.key === "open" && !state.vote?.counting && snapshot.actor && (!value.eligible?.length || value.eligible.includes(snapshot.actor)) && !review) {
      const vote = kit.button(actions, { label: t("Vote"), icon: "vote", variant: "soft", size: "small", onClick: () => { void this.plugin.run("Vote", () => this.plugin.openDecision(record.id, { ballot: true }), null, this); } });
      vote.dataset.focusKey = `${record.id}-vote`; vote.dataset.action = "vote";
    } else if (closed && !archived && state.vote?.waiting === "owner" && state.vote?.result?.other && !review && canManageDecisions
      && snapshot.actor && (value.owner === snapshot.actor || adminState(app).admin)) {
      const choose = kit.button(actions, { label: t("Choose the result"), icon: "vote", variant: "soft", size: "small", onClick: () => { void this.plugin.run("Choose the result", () => this.plugin.openDecision(record.id), null, this); } });
      choose.dataset.focusKey = `${record.id}-choose`; choose.dataset.action = "choose-result";
    }
    const icon = (name, text, key, action) => {
      const control = kit.iconButton(actions, { icon: name, label: t(text), size: "small", onClick: event => { void this.plugin.run(text, () => action(event, control), control, this); } });
      control.dataset.focusKey = `${record.id}-${key}`; control.dataset.action = key;
      return control;
    };
    if (review) icon("git-graph", "Review trajectory", "trajectory", () => openTrajectory(app, review.path));
    icon("panel-right-open", "Open details", "open", () => this.plugin.openDecision(record.id));
    const own = Boolean(snapshot.actor) && (value.owner === snapshot.actor || adminState(app).admin) && typeof this.plugin.provider()?.archive === "function";
    if (own) {
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, this.decisionMenu(record, review, snapshot), event, more, this) });
      more.setAttribute("aria-haspopup", "menu"); more.dataset.focusKey = `${record.id}-more`; more.dataset.action = "more";
    }
    row.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.decisionMenu(record, review, snapshot), event, row, this); });
    threadLast(row);
    return row;
  },

  decisionText(record, state, result, { archived, pageGone }) {
    const value = record.values;
    if (archived) {
      const at = record.archived.at || "", name = record.archived.actor ? this.memberLabel?.(record.archived.actor) || `@${record.archived.actor}` : "";
      return pageGone ? (name ? t("{name} deleted its page {time}", { name, time: kit.relativeTime(at) }) : t("Its page was deleted {time}", { time: kit.relativeTime(at) }))
        : t("{name} archived {time}", { name: name || "", time: kit.relativeTime(at) });
    }
    if (state.key === "conflict") return t("Decision needs resolution");
    if (state.key === "closed") {
      const label = outcomeLabel(record, state.vote ? state.vote.outcome : value.outcome);
      if (label) return t("Outcome: {label}", { label });
      if (value.mode === "multiple" && result) return t("Result: {counts}", { counts: countsLine(value, result) });
      return state.note?.text || t("No recorded outcome");
    }
    if (state.note) return state.note.text;
    if (state.key === "draft") return t("Draft");
    const deadline = state.vote?.deadline || value.closesAt;
    return deadline ? t("Closes {date}", { date: shortDateTime(deadline) }) : t("No deadline");
  },

  decisionMenu(record, review, snapshot) {
    const app = this.app || this.plugin.app, api = this.plugin.provider();
    const own = Boolean(snapshot.actor) && (record.values.owner === snapshot.actor || adminState(app).admin) && typeof api?.archive === "function"
      && record.archived?.derived !== "document-deleted";
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openDecision(record.id) },
      ...(review ? [{ title: "Open document", icon: "file-text", action: () => this.plugin.openNote(review.path) },
        { title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, review.path) }] : []),
      ...(own ? ["separator", record.archived ? { title: "Unarchive", icon: "archive-restore", action: () => this.archiveDecision(record, false) }
        : { title: "Archive", icon: "archive", action: () => this.archiveDecision(record, true) }] : []),
    ];
  },

  async archiveDecision(record, archive) {
    const api = await this.plugin.readyProvider(true);
    if (typeof api.archive !== "function") throw new Error("Update Orbit Identity to archive decisions.");
    const current = api.get("decision", record.id);
    if (!current) throw new Error("The linked decision is not available in this journal.");
    if (archive) await api.archive("decision", record.id, { expectedHeads: current.heads });
    else await api.unarchive("decision", record.id);
    this.showStatus?.(t(archive ? "Archived. Find it under Archived at the end of Closed." : "Unarchived. The decision is back in its lane."), "success");
  },

  memberLabel(login) {
    if (!login) return t("Unknown");
    try { return memberLabelMap(this.plugin.snapshot()).get(login) || login; } catch { return login; }
  },

  async openDecisionDocument(record) {
    const app = this.app || this.plugin.app, vault = app.vault;
    const review = this.reviewIndex?.get(record.id) || reviewsByDecision(app).get(record.id);
    if (review) return this.plugin.openNote(review.path);
    const api = app.plugins?.plugins?.["orbit-decisions"]?.api;
    let found = typeof api?.locate === "function" ? await api.locate(record.id) : null;
    if (!found) {
      const path = `${place("decisions")}/${record.id}.md`;
      if (vault?.getAbstractFileByPath?.(path)) found = { path, line: 0 };
    }
    const file = found && vault?.getAbstractFileByPath?.(found.path);
    if (file instanceof TFile) { await app.workspace.getLeaf(false).openFile(file, found.line ? { eState: { line: found.line } } : {}); return; }
    const task = record.values.taskId ? this.plugin.provider()?.get("task", record.values.taskId) : null;
    if (task && taskLocation(task)) return openTaskLocation(this.plugin, task);
    return this.plugin.openDecision(record.id);
  },
};

class DecisionSummaryModal extends BoardModal {
  constructor(plugin, id) {
    super(plugin);
    this.id = id;
  }

  onOpen() {
    this.mount("Linked decision", "narrow");
    this.chips = element(this.hero, "div", "orbit-board-dialog-chips");
    this.banner = this.statusLine();
    this.body = element(this.contentEl, "div", "orbit-board-summary-body");
    const { start, end } = this.footer();
    this.footerStart = start; this.footerEnd = end;
    this.showError = () => { this.signature = null; this.update(); };
    this.watch(() => this.update());
    this.update();
  }

  onClose() {
    clearTimeout(this.voteTimer);
    this.voteTimer = null;
    super.onClose();
  }

  update() {
    const snapshot = this.plugin.snapshot();
    const record = snapshot.decisions.find((decision) => decision.id === this.id);
    let ballots = [];
    try { ballots = this.plugin.provider()?.list("ballot") || []; } catch { ballots = []; }
    const review = reviewsByDecision(this.app).get(this.id) || null;
    const team = teamOf(this.plugin), now = Date.now();
    const ownBallots = ballots
      .filter(item => item.values?.decisionId === this.id || String(item.id || "").startsWith(`${this.id}--`))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      .map(item => [item.id, item.heads, item.values, item.conflicts, item.archived]);
    const state = record ? decisionState(record, ballots, { team, now, heldBallots: heldBallotsFor(this.app).of }) : null;
    const decisionsApi = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    const decisionsReady = decisionsApi?.version === 1 && typeof decisionsApi.openDecision === "function";
    const cold = record ? null : coldRecord(this.plugin, "decision", this.id);
    const signature = JSON.stringify([
      record?.heads, record?.values, record?.conflicts, record?.archived, review?.state,
      ownBallots, team?.decisionFormat, team?.tieBreaker,
      state?.key, state?.label, state?.note?.text, state?.vote?.deadline, state?.vote?.counting,
      decisionsReady, snapshot.available, this.error, cold && [cold.loading, cold.error],
    ]);
    if (signature === this.signature) return;
    this.signature = signature;
    clearTimeout(this.voteTimer);
    this.voteTimer = null;
    for (const part of [this.chips, this.body, this.footerStart, this.footerEnd]) part.replaceChildren();
    if (this.markdownOwner) this.renderOwner.removeChild(this.markdownOwner);
    this.markdownOwner = new Component(); this.renderOwner.addChild(this.markdownOwner);
    if (!record) {
      if (cold?.loading) this.setStatus(this.banner, "Loading decision", "info");
      else if (cold?.error) {
        this.setStatus(this.banner, t("{field}: {value}", { field: t("Could not load this decision"), value: cold.error }), "error");
        kitButton(this.footerStart, "Retry", () => retryCold(this.plugin, "decision", this.id), { icon: "refresh-cw", mods: ["quiet"] });
      } else this.setStatus(this.banner, snapshot.available ? "The linked decision is not available in this journal." : snapshot.reason);
      return;
    }
    if (state?.key === "open" && state.vote?.deadline) {
      const end = Date.parse(state.vote.deadline), targetAt = state.vote.counting ? end + VOTE_GRACE_MS : end;
      if (Number.isFinite(targetAt) && targetAt > now) {
        this.voteTimer = setTimeout(() => { if (!this.disposed) this.update(); }, Math.min(targetAt - now + 50, 2147483647));
      }
    }
    const countingReady = state?.vote?.counting && state.vote.deadline
      ? shortTime(new Date(Date.parse(state.vote.deadline) + VOTE_GRACE_MS).toISOString()) : "";
    if (this.error) this.setStatus(this.banner, this.error, "error");
    else if (state?.vote?.counting) {
      this.setStatus(this.banner, countingReady ? t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: countingReady }) : t("Counting votes"), "warning");
    } else if (!decisionsReady) this.setStatus(this.banner, "Enable Orbit Decisions to vote or manage this decision.", "info");
    else this.setStatus(this.banner, "");
    const value = record.values, result = state.vote?.tally || tally(record, ballots);
    const label = outcomeLabel(record, state.vote ? state.vote.outcome : value.outcome);
    this.heading.textContent = friendly(value.title) || t("Decision needs resolution");
    chip(this.chips, state.label, state.tone);
    if (state.note && !record.archived) chip(this.chips, state.note.text, state.note.tone, true);
    if (record.archived) chip(this.chips, record.archived.derived === "document-deleted" ? "Document deleted" : "Archived", "gray");
    if (review) { chip(this.chips, "Page review", "cyan"); stateChip(this.chips, review.state); }
    if (PRIORITY_TONES[value.priority] && state.key !== "closed") chip(this.chips, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (state.key === "closed" && label) chip(this.chips, t("Outcome: {label}", { label }), "green", true);
    const options = element(this.body, "section", "orbit-ui-modal-section");
    element(options, "h3", "orbit-ui-modal-section-title", "Options");
    const list = element(options, "ul", "orbit-board-summary-options");
    const includeOther = value.allowOther || value.outcome === "other" || state.vote?.outcome === "other" || Boolean(result?.counts?.other);
    for (const option of [...(value.options || []), ...(includeOther ? [{ id: "other", label: t("Other") }] : [])]) {
      const item = element(list, "li");
      element(item, "span", "orbit-board-summary-option").textContent = friendly(option.label);
      if (result) element(item, "span", "orbit-ui-count", String(result.counts[option.id] || 0));
    }
    const facts = element(this.body, "section", "orbit-ui-modal-section");
    element(facts, "h3", "orbit-ui-modal-section-title", "Details");
    const properties = element(facts, "dl", "orbit-ui-props");
    const closes = state.vote?.deadline || value.closesAt;
    for (const [field, label, text] of [
      ["mode", "Voting mode", value.mode === "multiple" ? "Multiple choices" : "Single choice"],
      ["closesAt", "Deadline", closes ? shortDateTime(closes) : "No deadline"],
      ["quorum", "Quorum", String(value.quorum ?? "—")],
      ["eligible", "Eligible voters", value.eligible?.length ? value.eligible.map((login) => `@${login}`).join(", ") : "All identified members"],
      ["owner", "Owner", value.owner ? `@${value.owner}` : "Unknown"],
    ]) {
      element(properties, "dt", "", label);
      const cell = element(properties, "dd");
      cell.textContent = record.conflicts?.[field] ? t("Unresolved") : (field === "closesAt" && closes ? text : t(text));
    }
    if (value.rationale) {
      const note = element(this.body, "section", "orbit-ui-modal-section");
      element(note, "h3", "orbit-ui-modal-section-title", state.key === "closed" ? "Outcome rationale" : "Context");
      renderMarkdown(this.app, element(note, "div", "orbit-ui-markdown"), value.rationale, "", this.markdownOwner);
    }
    renderConflicts(this.body, record, snapshot);
    if (value.taskId) kitButton(this.footerStart, "Open linked task", () => { void this.attempt("Open linked task", () => this.plugin.openTask(value.taskId)); }, { icon: "list-checks", mods: ["quiet"] });
    if (review) {
      kitButton(this.footerStart, "Open document", () => { void this.attempt("Open document", async () => { await this.plugin.openNote(review.path); this.close(); }); }, { icon: "file-text", mods: ["quiet"] });
      kitButton(this.footerStart, "Review trajectory", () => { void this.attempt("Review trajectory", () => openTrajectory(this.app, review.path)); }, { icon: "git-graph", mods: ["quiet"] });
    }
    const open = this.primary = kitButton(this.footerEnd, "Open voting controls", () => { void this.attempt("Open voting controls", async () => {
      const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
      if (api?.version !== 1 || typeof api.openDecision !== "function") throw new Error("Enable Orbit Decisions to vote or manage this decision.");
      await api.openDecision(this.id);
      this.close();
    }, open); }, { icon: "vote", mods: ["primary"] });
    if (!decisionsReady) {
      open.disabled = true;
      open.title = t("Enable Orbit Decisions to vote or manage this decision.");
    }
  }
}

module.exports = { decisionsPanel, DecisionSummaryModal, coldRecord, retryCold, warmRecord, coldTopics, thawTopics, olderRow, linkedDecisions, decisionState, heldBallotsFor,
  decisionRelated, decisionWaits };
