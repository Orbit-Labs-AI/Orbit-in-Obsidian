"use strict";

const { Component, TFile } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { place } = require("../../orbit-collab-core/store-layout");
const { openTrajectory, reviewsByDecision, stateChip, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { PRIORITIES, VOTE_GRACE_MS } = require("../../orbit-core/collab/core-constants");
const { tallyDecision, decisionState: computedState, heldBallotsOf, HELD_VOTE_TEXT } = require("../../orbit-core/collab/decisions-tally");
const kit = require("../../orbit-collab-core/ui-kit");
const {
  pluginApi, element, titleCase, conflicted, friendly, inlineMark, renderMarkdown, renderConflicts,
  taskLocation, openTaskLocation, openMenu, errorText, adminState, chip, memberLabelMap, kitLoading,
} = require("./ui");
const { itemRow, kindIcon, rowAction, threadLast, syncPanelGroups } = require("./rows");
const { BoardModal, kitButton } = require("./modals");
const { PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const { decisionWaitsFor } = require("../../orbit-collab-core/relevance");

const thawsByApi = new WeakMap();
const thawsOf = api => thawsByApi.get(api) || thawsByApi.set(api, new Map()).get(api);

function withinLoadDeadline(work) {
  const { LOAD_DEADLINE_MS, loadTimeoutError } = require("../../orbit-core/ui/load-state");
  let started;
  let timer = null;
  try { started = Promise.resolve(work()); } catch (err) { started = Promise.reject(err); }
  return Promise.race([
    started,
    new Promise((_, rej) => { timer = setTimeout(() => rej(loadTimeoutError(LOAD_DEADLINE_MS)), LOAD_DEADLINE_MS); }),
  ]).finally(() => clearTimeout(timer));
}

function coldRecord(plugin, kind, id) {
  const api = plugin.provider();
  const key = `${kind}/${id}`;
  if (!id || typeof api?.isCold !== "function" || (typeof api.thaw !== "function" && typeof api.warming !== "function")) return null;
  const thaws = thawsOf(api);
  const known = thaws.get(key);
  if (known) return known;
  try { if (!api.isCold(kind, id)) return null; } catch { return null; }
  const state = { loading: true, error: "" };
  thaws.set(key, state);
  const run = () => {
    if (typeof api.warming !== "function") return api.thaw({ keys: [key] });
    try { api.get?.(kind, id); } catch {}
    return api.warming([key]);
  };
  state.promise = withinLoadDeadline(run)
    .then(() => { state.loading = false; }, err => { state.loading = false; state.error = errorText(err); throw err; })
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
  const api = plugin.provider();
  const key = `${kind}/${id}`;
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
  const row = kit.button(parent, {
    label: count ? t(countLabel, { count }) : t(label),
    icon: "history",
    variant: "quiet",
    onClick: () => {
      if (loading.has(key)) return;
      const doc = row.ownerDocument;
      const focused = doc.activeElement === row;
      const before = new Set([...view.board.querySelectorAll(items)].map(n => n.dataset.focusKey));
      const work = runBusy(row, () => thaw());
      const settled = () => { if (loading.get(key) === work) loading.delete(key); };
      loading.set(key, work);
      work.then(settled, settled);
      void view.plugin.run(label, async () => {
        await work;
        if (view.renderDeferred || view.holdsDrag()) return;
        view.refreshSafely?.(true);
        const shown = n => !n.disabled && (typeof n.getClientRects !== "function" || n.getClientRects().length > 0);
        const listed = [...view.board.querySelectorAll(items)];
        const added = listed.filter(n => !before.has(n.dataset.focusKey));
        if (!added.length && narrowed) view.showStatus?.(t("Older items loaded. None match the current filters."), "info");
        if (focused && (!doc.activeElement || doc.activeElement === doc.body)) {
          ((near && added.find(n => n.closest?.(near) && shown(n))) || added.find(shown) || listed.filter(shown).at(-1))?.focus?.();
        }
      }, null, view);
    },
  });
  row.classList.add("orbit-board-older");
  row.dataset.focusKey = `older:${key}`;
  row.dataset.action = "show-older";
  const running = loading.get(key);
  if (running) runBusy(row, () => running).catch(() => {});
  return row;
}

const activity = r => r.history?.at(-1)?.at || "";
const byTitle = (a, b) => friendly(a.values.title).localeCompare(friendly(b.values.title));
const rank = r => PRIORITIES.indexOf(r.values.priority || "none");
const deadline = r => r.values.closesAt || "9999";
const ORDER = {
  priority: (a, b) => rank(b) - rank(a) || activity(b).localeCompare(activity(a)) || byTitle(a, b),
  deadline: (a, b) => deadline(a).localeCompare(deadline(b)) || rank(b) - rank(a) || byTitle(a, b),
  updated: (a, b) => activity(b).localeCompare(activity(a)) || byTitle(a, b),
};
const STATE_ICONS = { draft: "backlog", open: "in-progress", closed: "done" };
const teamOf = plugin => { try { return plugin?.provider?.()?.team?.() || null; } catch { return null; } };
const shortTime = v => {
  const d = new Date(v || "");
  return Number.isFinite(d.getTime()) ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
};

function shortDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return friendly(value);
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try { return date.toLocaleString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", ...year }); }
  catch { return date.toLocaleString(); }
}

function heldBallotsFor(app) {
  let held = null;
  try {
    const api = pluginApi(app, "orbit-identity");
    held = typeof api?.held === "function" ? api.held() : null;
  } catch {}
  const recs = Array.isArray(held?.records) ? held.records : [];
  return { of: recs.length ? id => heldBallotsOf(held, id) : null, key: recs.map(e => String(e?.key || "")).sort().join("|") };
}

function decisionState(record, ballots = [], { team = null, now = Date.now(), name = l => `@${l}`, heldBallots = null } = {}) {
  if (conflicted(record)) return { key: "conflict", label: "Conflict", tone: "red", vote: null, note: null };
  let vote = null;
  try { vote = Array.isArray(record.values.options) ? computedState(record, ballots, { team, now, heldBallots }) : null; } catch {}
  const phase = vote?.phase || (record.values.status === "open" ? "voting" : record.values.status);
  const readyAt = vote?.counting && vote?.deadline ? shortTime(new Date(Date.parse(vote.deadline) + VOTE_GRACE_MS).toISOString()) : "";
  const held = Boolean(vote && (vote.tally?.held > 0 || vote.result?.incomplete === true || vote.tally?.result?.incomplete === true));
  const note = !vote ? null
    : held ? { text: t(HELD_VOTE_TEXT), tone: "orange" }
    : phase === "voting" && vote.counting ? { text: readyAt ? t("Result at {time}", { time: readyAt }) : t("Counting votes"), tone: "orange" }
    : phase === "ended" && vote.waiting === "tiebreak" ? { text: t("Tied, waiting for {name}", { name: name(team?.tieBreaker || record.values.owner) }), tone: "orange" }
    : phase === "ended" && vote.waiting === "owner" ? { text: t(vote.result?.other ? "Other leads, waiting for the owner" : vote.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline"), tone: "orange" }
    : phase === "voting" && vote.extensions > 0 ? { text: t(vote.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}", { date: shortDateTime(vote.deadline) }), tone: "orange" } : null;
  if (phase === "draft") return { key: "draft", label: "Draft", tone: "gray", vote, note };
  if (phase === "voting") return { key: "open", label: vote?.counting ? "Counting" : "Voting", tone: vote?.counting ? "orange" : "accent", vote, note };
  return { key: "closed", label: "Closed", tone: "green", vote, note };
}

const outcomeLabel = (record, outcome = record.values.outcome) => !outcome
  ? ""
  : friendly(record.values.options?.find(o => o.id === outcome)?.label || t(outcome === "other" ? "Other" : "Unavailable option"));

function countsLine(value, result, limit = 3) {
  const plain = s => friendly(s).replace(/[*_~`>#$[\]]/g, "").replace(/\s+/g, " ").trim();
  const ids = [...(value.options || []).map(o => o.id), ...(value.allowOther ? ["other"] : [])];
  const counts = ids
    .map((id, i) => ({ i, count: result.counts?.[id] || 0, label: id === "other" ? t("Other") : plain(value.options.find(o => o.id === id)?.label || "") }))
    .sort((a, b) => b.count - a.count || a.i - b.i);
  return counts.slice(0, limit).map(c => `${c.label.length > 24 ? `${c.label.slice(0, 24)}…` : c.label} ${c.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}

function ballotBelongsToActor(item, decisionId, actor) {
  if (!item || conflicted(item) || item.values?.withdrawn) return false;
  if (item.id === `${decisionId}--${actor}`) return true;
  return item.values?.decisionId === decisionId && (item.values?.owner || item.history?.[0]?.actor || "") === actor;
}

function decisionWaits(record, actor, state, { team = null, members = [], ballots = [], ballotsByDecision = null } = {}) {
  if (!actor || !state || state.key === "conflict") return false;
  const cands = ballotsByDecision ? (ballotsByDecision.get(record.id) || []) : ballots;
  return decisionWaitsFor(record, state.vote, actor, {
    team,
    memberIds: members.map(m => m?.id).filter(Boolean),
    ballot: cands.find(i => ballotBelongsToActor(i, record.id, actor)) || null,
  });
}

function decisionRelated(record, actor, { ballots = [], ballotsByDecision = null, state, team = null, members = [] } = {}) {
  if (!actor || !state || conflicted(record)) return false;
  const v = record.values;
  const own = v.owner === actor;
  const cands = ballotsByDecision ? (ballotsByDecision.get(record.id) || []) : ballots;
  const voted = cands.some(i => ballotBelongsToActor(i, record.id, actor));
  if (state.key === "draft") return own;
  if (decisionWaits(record, actor, state, { team, members, ballots, ballotsByDecision })) return true;
  if (state.key === "open") return (!v.eligible?.length || v.eligible.includes(actor)) && !voted;
  return own || voted;
}

function linkedDecisions(snapshot, task) {
  const decisions = snapshot?.decisions || [];
  const own = task?.values?.decisionId || "";
  const found = [];
  if (own) found.push({ id: own, record: decisions.find(r => r.id === own) || null, own: true });
  const linking = decisions.filter(r => r.id !== own && (
    r.values?.taskId === task?.id
    || (Array.isArray(r.values?.links) && r.values.links.some(l => l.kind === "task" && l.target === task?.id))
  ));
  for (const r of linking.sort((a, b) => activity(b).localeCompare(activity(a)) || a.id.localeCompare(b.id))) {
    found.push({ id: r.id, record: r, own: false });
  }
  return found;
}

const decisionsPanel = {
  renderDecisions(snapshot) {
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const ctx = this.decisionContext(snapshot);
    const app = this.app || this.plugin.app;
    const records = snapshot.decisions.filter(r => this.decisionMatches(r, snapshot, ctx, this.state.filters.assignee, query));
    const sort = ORDER[this.sortFor?.("decisions")] ? this.sortFor("decisions") : "priority";
    this.reviewIndex = reviewsByDecision(app);
    const filtered = records.length < snapshot.decisions.length;
    const live = records.filter(r => !r.archived);
    const archived = records.filter(r => r.archived);
    const older = coldTopics(this.plugin, { kind: "decision" }).length;
    const narrowed = Boolean(this.state.filters.assignee || (this.filtersOf("decisions").priority || []).length || query);
    this.decisionStates = ctx.states;
    const done = r => this.decisionStates.get(r.id)?.key === "closed";
    clearTimeout(this.decisionTimer);
    const next = Math.min(...[...this.decisionStates.values()].map(s => {
      if (s.key !== "open" || !s.vote?.deadline) return NaN;
      const end = Date.parse(s.vote.deadline);
      return s.vote.counting ? end + VOTE_GRACE_MS : end;
    }).filter(ts => ts > ctx.now));
    if (Number.isFinite(next)) {
      this.decisionTimer = setTimeout(() => { this.decisionCache = null; this.refreshSafely?.(true); }, Math.min(next - ctx.now + 50, 2147483647));
    }
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("decisions", snapshot) || null : null;
    const waits = r => Boolean(waitingKeys?.has(`decision:${r.id}`));
    const waiting = require("./waiting");
    const decEntries = waitingKeys ? waiting.notifyEntries(this, "decisions", snapshot) : null;
    let waitingRecs = records.filter(waits);
    let extraEntries = [];
    if (decEntries) {
      const joined = waiting.joinWaiting(decEntries, waitingRecs, r => [`decision:${r.id}`]);
      waitingRecs = joined.items;
      extraEntries = joined.entries;
    }
    const compact = this.opt("density", "decisions") === "compact";
    const lang = language();
    const decApi = pluginApi(app, "orbit-decisions");
    const canManage = decApi?.version === 1 && typeof decApi.openDecision === "function";
    const canArchive = typeof this.plugin.provider()?.archive === "function";
    const isAdmin = adminState(app).admin;
    const memberLabels = memberLabelMap(snapshot);
    const olderCount = narrowed ? 0 : older;
    const sortBy = id => id === "archived"
      ? (a, b) => String(b.archived?.at || "").localeCompare(String(a.archived?.at || "")) || byTitle(a, b)
      : id === "closed" && sort === "priority" ? ORDER.updated : ORDER[sort];
    const sortItems = (id, list) => [...list].sort((a, b) => Number(conflicted(b)) - Number(conflicted(a)) || sortBy(id)(a, b));
    const rowKey = r => r.id;
    const rowSig = r => {
      const st = this.decisionStates?.get(r.id);
      const rv = this.reviewIndex?.get(r.id);
      const v = r.values || {};
      const people = v.eligible?.length ? v.eligible : v.owner ? [v.owner] : [];
      return JSON.stringify([
        r.heads, v.title, v.priority, v.status, v.mode, v.closesAt, v.outcome, v.allowOther, v.owner, v.eligible,
        (v.options || []).map(o => [o.id, o.label]), v.taskId, r.archived, r.conflicts,
        st?.key, st?.label, st?.tone, st?.note?.text, st?.note?.tone, st?.vote?.counting, st?.vote?.deadline,
        st?.vote?.outcome, st?.vote?.waiting, st?.vote?.result, st?.vote?.tally?.voters, st?.vote?.tally?.counts,
        rv?.path, rv?.state, rv?.title, snapshot.actor, snapshot.members?.length, canManage, canArchive, isAdmin,
        [...people, r.archived?.actor].filter(Boolean).map(l => memberLabels.get(l) || ""), lang,
      ]);
    };
    const renderRow = (body, r) => this.renderDecisionRow(body, r, snapshot, ctx.ballotsByDecision?.get(r.id) || ctx.ballots);
    const restGroups = waitingKeys
      ? [
        ["active", "Open and answered", live.filter(r => !waits(r) && !done(r)), "vote"],
        ["closed", "Closed", live.filter(r => !waits(r) && done(r)), "circle-check"],
        ["archived", "Archived", archived.filter(r => !waits(r)), "archive"],
      ]
      : [
        ["active", "Active decisions", live.filter(r => !done(r)), "vote"],
        ["closed", "Closed", live.filter(done), "circle-check"],
        ["archived", "Archived", archived, "archive"],
      ];
    const groupSpecs = [];
    if (waitingKeys) {
      groupSpecs.push(waiting.waitingSpec(this, {
        section: "decisions", key: "decisions:@waiting", iconKey: "dec:inbox",
        items: sortItems("@waiting", waitingRecs), entries: extraEntries, rowKey, rowSig, renderRow,
      }));
    }
    if (records.length || older || waitingKeys) {
      for (const [id, label, items, icon] of restGroups) {
        const showOlder = id === "closed" && older;
        if (!items.length && !showOlder) continue;
        groupSpecs.push({
          key: `decisions:${id}`,
          pageKey: `decisions:${id}`,
          datasetGroup: id,
          title: t(label),
          icon,
          iconKey: `dec:${icon}`,
          count: items.length,
          folded: id === "archived" || (Boolean(waitingKeys) && id === "closed"),
          items: () => sortItems(id, items),
          rowKey,
          rowSig,
          renderRow,
          tail: showOlder ? body => olderRow(this, body, {
            key: "decisions", label: "Show older decisions", countLabel: "Show {count} older decisions",
            count: olderCount, items: ".orbit-board-decision", near: '[data-group="closed"]', narrowed,
            thaw: () => thawTopics(this.plugin, [{ kind: "decision" }]),
          }) : null,
          tailSig: showOlder ? JSON.stringify([olderCount, narrowed, lang]) : "",
        });
      }
    }
    syncPanelGroups(this, {
      mode: "decisions",
      cols: "20px minmax(0, 1fr) 188px 52px 64px",
      compact,
      className: "is-decisions",
      groups: groupSpecs,
      empty: !groupSpecs.length ? { icon: "vote", text: t(filtered ? "No decisions match the current filters." : "No active decisions. Type /decision in a note to start one.") } : null,
    });
  },

  renderDecisionRow(parent, record, snapshot, ballots = []) {
    const v = record.values;
    const archived = Boolean(record.archived);
    const app = this.app || this.plugin.app;
    const state = this.decisionStates?.get(record.id) || decisionState(record, ballots, {
      team: teamOf(this.plugin), name: l => this.memberLabel?.(l) || `@${l}`, heldBallots: heldBallotsFor(app).of,
    });
    const closed = state.key === "closed";
    const review = this.reviewIndex?.get(record.id) || null;
    const doc = parent.ownerDocument;
    const openDetail = (opts = {}) => {
      void this.plugin.run("Open decision", () => typeof this.openDetail === "function" ? this.openDetail("decision", record.id, opts) : this.plugin.openDecision(record.id, opts), null, this);
    };
    const row = itemRow(parent, { focusKey: `${record.id}-card`, className: "orbit-board-decision", onOpen: () => openDetail() });
    row.dataset.status = archived ? "archived" : state.key;
    if (state.vote?.counting && !archived) row.dataset.counting = "true";
    else delete row.dataset.counting;
    row.dataset.priority = closed || archived || state.key === "conflict" ? "none" : v.priority || "none";
    row.classList.toggle("is-closed", closed || archived);
    const pageGone = archived && record.archived?.derived === "document-deleted";
    const label = archived ? (pageGone ? "Document deleted" : "Archived") : state.label;
    const iconCell = kit.cell(row, "mod-icon orbit-board-cell is-kind");
    if (archived) kindIcon(iconCell, "archive", t(label));
    else if (state.key === "conflict") kindIcon(iconCell, "triangle-alert", t(label), "red");
    else kindIcon(iconCell, kit.statusIcon(doc.createElement("span"), STATE_ICONS[state.key]), t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", friendly(v.title) || t("Untitled decision")).title = friendly(v.title);
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (!closed && !archived && state.key !== "conflict" && PRIORITY_TONES[v.priority]) {
      kit.priorityIcon(marks, v.priority, { label: t("Priority: {priority}", { priority: t(titleCase(v.priority)) }) });
    }
    const result = state.key === "draft" || archived ? null : state.vote?.tally || null;
    if (!closed && result?.result?.tied?.length) inlineMark(marks, { text: t("Tied"), tone: "warning" });
    if (review && !archived) {
      const page = inlineMark(marks, {
        icon: "file-check-2",
        text: t(REVIEW_STATES[review.state]?.label || "Page review"),
        action: "open-review-page",
        label: t("{field}: {value}", { field: t("Page review"), value: friendly(review.title) }),
        onClick: () => { void this.plugin.run("Open document", () => this.plugin.openNote(review.path), page, this); },
      });
      page.dataset.focusKey = `${record.id}-page`;
    }
    if (!archived) this.discussion(row, record, "decision", "", marks);
    kit.cell(row, "mod-meta orbit-board-cell is-state", this.decisionText(record, state, result, { archived, pageGone })).title = state.note?.text || "";
    const total = v.eligible?.length || (snapshot.members || []).length;
    kit.cell(row, "mod-num orbit-board-cell is-votes", result ? (total ? `${result.voters}/${total}` : String(result.voters)) : "")
      .setAttribute("aria-label", result ? (total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters })) : "");
    const people = v.eligible?.length ? v.eligible : v.owner ? [v.owner] : [];
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), archived ? [] : people, snapshot, { max: 3 });
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const decApi = pluginApi(app, "orbit-decisions");
    const canManage = decApi?.version === 1 && typeof decApi.openDecision === "function";
    if (state.key === "open" && !state.vote?.counting && snapshot.actor && (!v.eligible?.length || v.eligible.includes(snapshot.actor)) && !review) {
      const vote = kit.button(actions, { label: t("Vote"), icon: "vote", variant: "soft", size: "small", onClick: () => openDetail({ ballot: true }) });
      vote.dataset.focusKey = `${record.id}-vote`;
      vote.dataset.action = "vote";
    } else if (closed && !archived && state.vote?.waiting === "owner" && state.vote?.result?.other && !review && canManage && snapshot.actor && (v.owner === snapshot.actor || adminState(app).admin)) {
      const choose = kit.button(actions, { label: t("Choose the result"), icon: "vote", variant: "soft", size: "small", onClick: () => openDetail() });
      choose.dataset.focusKey = `${record.id}-choose`;
      choose.dataset.action = "choose-result";
    }
    if (review) {
      rowAction(actions, `${record.id}-trajectory`, {
        icon: "git-graph", label: t("Review trajectory"), action: "trajectory",
        onClick: () => { void this.plugin.run("Review trajectory", () => openTrajectory(app, review.path), null, this); },
      });
    }
    rowAction(actions, `${record.id}-open`, {
      icon: "panel-right-open", label: t("Open details"), action: "open",
      onClick: () => openDetail(),
    });
    if (Boolean(snapshot.actor) && (v.owner === snapshot.actor || adminState(app).admin) && typeof this.plugin.provider()?.archive === "function") {
      const more = rowAction(actions, `${record.id}-more`, {
        icon: "more-horizontal", label: t("More actions"), action: "more", hasPopup: "menu",
        onClick: e => openMenu(this.plugin, this.decisionMenu(record, review, snapshot), e, more, this),
      });
    }
    row.addEventListener("contextmenu", e => {
      e.preventDefault();
      openMenu(this.plugin, this.decisionMenu(record, review, snapshot), e, row, this);
    });
    threadLast(row);
    return row;
  },

  decisionText(record, state, result, { archived, pageGone }) {
    const v = record.values;
    if (archived) {
      const at = record.archived.at || "";
      const name = record.archived.actor ? this.memberLabel?.(record.archived.actor) || `@${record.archived.actor}` : "";
      return pageGone
        ? (name ? t("{name} deleted its page {time}", { name, time: kit.relativeTime(at) }) : t("Its page was deleted {time}", { time: kit.relativeTime(at) }))
        : t("{name} archived {time}", { name, time: kit.relativeTime(at) });
    }
    if (state.key === "conflict") return t("Decision needs resolution");
    if (state.key === "closed") {
      const label = outcomeLabel(record, state.vote ? state.vote.outcome : v.outcome);
      if (label) return t("Outcome: {label}", { label });
      if (v.mode === "multiple" && result) return t("Result: {counts}", { counts: countsLine(v, result) });
      return state.note?.text || t("No recorded outcome");
    }
    if (state.note) return state.note.text;
    if (state.key === "draft") return t("Draft");
    const due = state.vote?.deadline || v.closesAt;
    return due ? t("Closes {date}", { date: shortDateTime(due) }) : t("No deadline");
  },

  decisionMenu(record, review, snapshot) {
    const app = this.app || this.plugin.app;
    const api = this.plugin.provider();
    const own = Boolean(snapshot.actor) && (record.values.owner === snapshot.actor || adminState(app).admin) && typeof api?.archive === "function" && record.archived?.derived !== "document-deleted";
    return [
      { title: "Open details", icon: "panel-right-open", action: () => typeof this.openDetail === "function" ? this.openDetail("decision", record.id) : this.plugin.openDecision(record.id) },
      { title: "Open source", icon: "file-text", action: () => this.openDecisionDocument(record) },
      ...(review ? [{ title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, review.path) }] : []),
      ...(own ? ["separator", { title: record.archived ? "Unarchive" : "Archive", icon: record.archived ? "archive-restore" : "archive", action: () => this.archiveDecision(record, !record.archived) }] : []),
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
    const app = this.app || this.plugin.app;
    const vault = app.vault;
    const review = this.reviewIndex?.get(record.id) || reviewsByDecision(app).get(record.id);
    if (review) return this.plugin.openNote(review.path);
    const api = pluginApi(app, "orbit-decisions");
    let found = typeof api?.locate === "function" ? await api.locate(record.id) : null;
    if (!found && vault?.getAbstractFileByPath?.(`${place("decisions")}/${record.id}.md`)) found = { path: `${place("decisions")}/${record.id}.md`, line: 0 };
    const file = found && vault?.getAbstractFileByPath?.(found.path);
    if (file instanceof TFile) {
      await app.workspace.getLeaf(false).openFile(file, found.line ? { eState: { line: found.line } } : {});
      return;
    }
    const task = record.values.taskId ? this.plugin.provider()?.get("task", record.values.taskId) : null;
    if (task && taskLocation(task)) return openTaskLocation(this.plugin, task);
    return this.plugin.openDecision(record.id);
  },
};

function renderDecisionSummary(host, plugin, app, id, { embedded = false } = {}) {
  const snap = plugin.snapshot();
  const record = snap.decisions.find(d => d.id === id);
  const ballots = snap.ballotsByDecision ? (snap.ballotsByDecision.get(id) || []) : (snap.ballots || []);
  const review = reviewsByDecision(app).get(id) || null;
  const team = teamOf(plugin);
  const now = Date.now();
  const ownBallots = ballots
    .filter(i => i.values?.decisionId === id || String(i.id || "").startsWith(`${id}--`))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(i => [i.id, i.heads, i.values, i.conflicts, i.archived]);
  const state = record ? decisionState(record, ballots, { team, now, heldBallots: heldBallotsFor(app).of }) : null;
  const decApi = pluginApi(app, "orbit-decisions");
  const decReady = decApi?.version === 1 && typeof decApi.openDecision === "function";
  const cold = record ? null : coldRecord(plugin, "decision", id);
  const signature = JSON.stringify([
    record?.heads, record?.values, record?.conflicts, record?.archived, review?.state, ownBallots, team?.decisionFormat, team?.tieBreaker,
    state?.key, state?.label, state?.note?.text, state?.vote?.deadline, state?.vote?.counting, decReady, snap.available, host.error,
    cold && [cold.loading, cold.error],
  ]);
  if (signature === host.signature) return;
  host.signature = signature;
  clearTimeout(host.voteTimer);
  host.voteTimer = null;
  for (const el of [host.chips, host.body, host.footerStart, host.footerEnd]) el.replaceChildren();
  if (host.markdownOwner) host.renderOwner.removeChild(host.markdownOwner);
  host.markdownOwner = new Component();
  host.renderOwner.addChild(host.markdownOwner);
  if (!record) {
    if (cold?.loading) host.setStatus(host.banner, "Loading decision", "info");
    else if (cold?.error) {
      host.setStatus(host.banner, t("{field}: {value}", { field: t("Could not load this decision"), value: cold.error }), "error");
      kitButton(host.footerStart, "Retry", () => retryCold(plugin, "decision", id), { icon: "refresh-cw", mods: ["quiet"] });
    } else {
      host.setStatus(host.banner, snap.available ? "The linked decision is not available in this journal." : snap.reason);
    }
    return;
  }
  if (state?.key === "open" && state.vote?.deadline) {
    const end = Date.parse(state.vote.deadline);
    const at = state.vote.counting ? end + VOTE_GRACE_MS : end;
    if (Number.isFinite(at) && at > now) {
      host.voteTimer = setTimeout(() => { if (!host.disposed) host.update(); }, Math.min(at - now + 50, 2147483647));
    }
  }
  const readyAt = state?.vote?.counting && state.vote.deadline ? shortTime(new Date(Date.parse(state.vote.deadline) + VOTE_GRACE_MS).toISOString()) : "";
  const statusMsg = host.error
    || (state?.vote?.counting
      ? (readyAt ? t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: readyAt }) : t("Counting votes"))
      : !decReady ? "Enable Orbit Decisions to vote or manage this decision." : "");
  host.setStatus(host.banner, statusMsg, host.error ? "error" : state?.vote?.counting ? "warning" : "info");
  const v = record.values;
  let result = state.vote?.tally;
  if (!result && Array.isArray(v.options) && !conflicted(record)) {
    try { result = tallyDecision(record, ballots); } catch {}
  }
  const out = outcomeLabel(record, state.vote ? state.vote.outcome : v.outcome);
  host.heading.textContent = friendly(v.title) || t("Decision needs resolution");
  chip(host.chips, state.label, state.tone);
  if (state.note && !record.archived) chip(host.chips, state.note.text, state.note.tone, true);
  if (record.archived) chip(host.chips, record.archived.derived === "document-deleted" ? "Document deleted" : "Archived", "gray");
  if (review) {
    chip(host.chips, "Page review", "cyan");
    stateChip(host.chips, review.state);
  }
  if (PRIORITY_TONES[v.priority] && state.key !== "closed") chip(host.chips, titleCase(v.priority), PRIORITY_TONES[v.priority]);
  if (state.key === "closed" && out) chip(host.chips, t("Outcome: {label}", { label: out }), "green", true);
  const optsSec = element(host.body, "section", "orbit-ui-modal-section");
  element(optsSec, "h3", "orbit-ui-modal-section-title", "Options");
  const list = element(optsSec, "ul", "orbit-board-summary-options");
  const incOther = v.allowOther || v.outcome === "other" || state.vote?.outcome === "other" || Boolean(result?.counts?.other);
  for (const opt of [...(v.options || []), ...(incOther ? [{ id: "other", label: t("Other") }] : [])]) {
    const li = element(list, "li");
    element(li, "span", "orbit-board-summary-option").textContent = friendly(opt.label);
    if (result) element(li, "span", "orbit-ui-count", String(result.counts[opt.id] || 0));
  }
  const facts = element(host.body, "section", "orbit-ui-modal-section");
  element(facts, "h3", "orbit-ui-modal-section-title", "Details");
  const props = element(facts, "dl", "orbit-ui-props");
  const closes = state.vote?.deadline || v.closesAt;
  for (const [f, l, txt] of [
    ["mode", "Voting mode", v.mode === "multiple" ? "Multiple choices" : "Single choice"],
    ["closesAt", "Deadline", closes ? shortDateTime(closes) : "No deadline"],
    ["quorum", "Quorum", String(v.quorum ?? "—")],
    ["eligible", "Eligible voters", v.eligible?.length ? v.eligible.map(u => `@${u}`).join(", ") : "All identified members"],
    ["owner", "Owner", v.owner ? `@${v.owner}` : "Unknown"],
  ]) {
    element(props, "dt", "", l);
    element(props, "dd").textContent = record.conflicts?.[f] ? t("Unresolved") : (f === "closesAt" && closes ? txt : t(txt));
  }
  if (v.rationale) {
    const note = element(host.body, "section", "orbit-ui-modal-section");
    element(note, "h3", "orbit-ui-modal-section-title", state.key === "closed" ? "Outcome rationale" : "Context");
    renderMarkdown(app, element(note, "div", "orbit-ui-markdown"), v.rationale, "", host.markdownOwner);
  }
  renderConflicts(host.body, record, snap);
  if (v.taskId) {
    kitButton(host.footerStart, "Open linked task", () => {
      void host.attempt("Open linked task", () => host.openTask ? host.openTask(v.taskId) : plugin.openTask(v.taskId));
    }, { icon: "list-checks", mods: ["quiet"] });
  }
  if (review) {
    kitButton(host.footerStart, "Open document", () => {
      void host.attempt("Open document", async () => {
        await plugin.openNote(review.path);
        if (!embedded) host.close?.();
      });
    }, { icon: "file-text", mods: ["quiet"] });
    kitButton(host.footerStart, "Review trajectory", () => {
      void host.attempt("Review trajectory", () => openTrajectory(app, review.path));
    }, { icon: "git-graph", mods: ["quiet"] });
  }
  const open = host.primary = kitButton(host.footerEnd, "Open voting controls", () => {
    void host.attempt("Open voting controls", async () => {
      const api = pluginApi(app, "orbit-decisions");
      if (api?.version !== 1 || typeof api.openDecision !== "function") throw new Error("Enable Orbit Decisions to vote or manage this decision.");
      await api.openDecision(id);
      if (!embedded) host.close?.();
    }, open);
  }, { icon: "vote", mods: ["primary"] });
  if (!decReady) {
    open.disabled = true;
    open.title = t("Enable Orbit Decisions to vote or manage this decision.");
  }
}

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
    this.footerStart = start;
    this.footerEnd = end;
    this.showError = () => {
      this.signature = null;
      this.update();
    };
    this.watch(() => this.update());
    this.update();
  }

  onClose() {
    clearTimeout(this.voteTimer);
    this.voteTimer = null;
    super.onClose();
  }

  update() {
    renderDecisionSummary(this, this.plugin, this.app, this.id);
  }
}

module.exports = {
  decisionsPanel, DecisionSummaryModal, renderDecisionSummary, coldRecord, retryCold, warmRecord,
  coldTopics, thawTopics, olderRow, linkedDecisions, decisionState, heldBallotsFor, decisionRelated, decisionWaits,
};
