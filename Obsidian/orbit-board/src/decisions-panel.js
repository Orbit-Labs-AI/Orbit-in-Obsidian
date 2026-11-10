"use strict";

// Decisions tab (OrbitBoardView methods mixed in by plugin.js) and the linked-decision dialog used while Orbit Decisions is off.
// A review decision (linked from a page's orbit_review_decision) carries a review chip, the page and its trajectory;
// archived decisions leave the lanes for one collapsed group at the end of Closed, and older (packed) ones load on request.
// Also the Board's helpers for settled history: by-ID loading of a packed record and the row that shows older items.
const { Component, TFile, setIcon } = require("obsidian");
const { t, language } = require("../../orbit-collab-core/i18n");
const { place } = require("../../orbit-collab-core/store-layout");
const { openTrajectory, reviewsByDecision, stateChip } = require("../../orbit-collab-core/trajectory");
// computedState: a vote as every device computes it from its records (phase, effective deadline, counts, result).
const { PRIORITIES, tallyDecision, decisionState: computedState } = require("./core");
const { element, button, titleCase, conflicted, friendly, renderMarkdown, renderConflicts, taskLocation, openTaskLocation, relativeTime, openMenu, errorText, adminState } = require("./ui");
const { BoardModal, kitButton, chip } = require("./modals");
const { PRIORITY_TONES } = require("../../orbit-collab-core/pickers");

// Settled decisions and threads wait in packs (Identity's storage tiers) until something needs them; lists show only
// loaded records, and Identity builds before the tiers have neither isCold, coldTopics nor thaw. A by-ID view loads a
// packed record itself, one thaw per record at a time. A failure is kept until something retries, so a missing pack
// is not read again on every render. Identity fires orbit-collab:changed after a thaw; Board renders from that.
const thawing = new Map();
function coldRecord(plugin, kind, id) {
  const api = plugin.provider(), key = `${kind}/${id}`;
  if (!id || typeof api?.isCold !== "function" || typeof api.thaw !== "function") return null;
  const known = thawing.get(key);
  if (known?.api === api) return known;
  try { if (!api.isCold(kind, id)) return null; } catch { return null; }
  const state = { api, loading: true, error: "" };
  thawing.set(key, state);
  state.promise = api.thaw({ keys: [key] }).then(() => { state.loading = false; }, error => { state.loading = false; state.error = errorText(error); throw error; })
    .finally(() => plugin.notify());
  state.promise.catch(() => {});
  return state;
}
function retryCold(plugin, kind, id) { thawing.delete(`${kind}/${id}`); plugin.notify(); }
// Explicit actions (opening a linked decision) wait for a packed record and try a failed one again.
async function warmRecord(plugin, kind, id) {
  if (thawing.get(`${kind}/${id}`)?.loading === false) thawing.delete(`${kind}/${id}`);
  await coldRecord(plugin, kind, id)?.promise;
}
// Packed topics a spec names, newest first; index facts only (kind, id, last, records, status or path and taskId).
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
// One quiet full-width row at the end of a list loads its packed items for this session. It names how many only while
// no filter narrows the list (cold topics carry no content to filter), stays busy across re-renders until the thaw
// settles, and the list re-renders from orbit-collab:changed. Keyboard focus then moves to the first item that appeared,
// in the row's own lane (`near`) when one did; errors go to the view's status line, and an info line says so when the
// filters hide everything that was loaded.
function olderRow(view, parent, { key, label, countLabel, count, items, near = "", narrowed, thaw }) {
  const loading = view.olderLoading ||= new Set();
  const row = button(parent, "", () => {
    if (loading.has(key)) return;
    const doc = row.ownerDocument, focused = doc.activeElement === row, before = new Set([...view.board.querySelectorAll(items)].map(node => node.dataset.focusKey));
    loading.add(key); paint(true);
    void view.plugin.run(label, async () => {
      try { await thaw(); } finally { loading.delete(key); }
      if (view.renderDeferred || view.plugin.dragged) return;
      // Drawn now, so the rows the thaw added can take focus.
      view.refreshSafely?.(true);
      const shown = node => !node.disabled && (typeof node.getClientRects !== "function" || node.getClientRects().length > 0);
      const listed = [...view.board.querySelectorAll(items)], added = listed.filter(node => !before.has(node.dataset.focusKey));
      if (!added.length && narrowed) view.showStatus?.(t("Older items loaded. None match the current filters."), "info");
      // The row left with the render that brought the items; focus it had (and lost) goes to the first new one.
      const first = (near && added.find(node => node.closest?.(near) && shown(node))) || added.find(shown) || listed.filter(shown).at(-1);
      if (focused && (!doc.activeElement || doc.activeElement === doc.body)) first?.focus?.();
    }, null, view);
  }, "orbit-ui-btn mod-quiet orbit-board-older");
  row.dataset.focusKey = `older:${key}`;
  // Busy: a turning loader and a loading label; aria-disabled rather than disabled, so keyboard focus stays on the row.
  const paint = busy => {
    row.replaceChildren();
    setIcon(element(row, "span", "orbit-board-glyph"), busy ? "loader" : "history");
    element(row, "span", "orbit-board-older-label").textContent = busy ? t("Loading…") : count ? t(countLabel, { count }) : t(label);
    row.setAttribute("aria-busy", String(busy));
    if (busy) row.setAttribute("aria-disabled", "true"); else row.removeAttribute("aria-disabled");
  };
  paint(loading.has(key));
  return row;
}

const activity = record => record.history?.at(-1)?.at || "";
const byTitle = (a, b) => friendly(a.values.title).localeCompare(friendly(b.values.title));
const rank = record => PRIORITIES.indexOf(record.values.priority || "none");
// ISO timestamps sort as text; decisions without a deadline go last.
const deadline = record => record.values.closesAt || "9999";
// Sort keys from the view's display popover; closed decisions never sort by priority.
const ORDER = {
  priority: (a, b) => rank(b) - rank(a) || activity(b).localeCompare(activity(a)) || byTitle(a, b),
  deadline: (a, b) => deadline(a).localeCompare(deadline(b)) || rank(b) - rank(a) || byTitle(a, b),
  updated: (a, b) => activity(b).localeCompare(activity(a)) || byTitle(a, b),
};

// The team's settings for the computed vote (Identity's api.team(): decision format and tie-breaker), or null (format 1).
function teamOf(plugin) { try { return plugin?.provider?.()?.team?.() || null; } catch { return null; } }

// A decision's state as every device computes it from the records (core decisionState): Draft / Voting / Closed
// (草稿 / 投票中 / 已结束), a vote past its effective deadline being closed like one its owner ended, with what it still
// waits for (`note`: a tie for the tie-breaker; a deadline that moved, or that passed, while nobody or too few voted) and
// the computed vote (`vote`). Nothing is written when a deadline passes. `name` shows a login.
function decisionState(record, ballots = [], { team = null, now = Date.now(), name = login => `@${login}` } = {}) {
  if (conflicted(record)) return { key: "conflict", label: "Conflict", tone: "red", vote: null, note: null };
  let vote = null;
  try { vote = Array.isArray(record.values.options) ? computedState(record, ballots, { team, now }) : null; } catch { vote = null; }
  const phase = vote?.phase || (record.values.status === "open" ? "voting" : record.values.status);
  const note = !vote ? null
    : phase === "ended" && vote.waiting === "tiebreak" ? { text: t("Tied, waiting for {name}", { name: name(team?.tieBreaker || record.values.owner) }), tone: "orange" }
      : phase === "ended" && vote.waiting === "owner" ? { text: t(vote.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline"), tone: "orange" }
        : phase === "voting" && vote.extensions > 0 ? { text: t(vote.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}",
          { date: shortDateTime(vote.deadline) }), tone: "orange" } : null;
  if (phase === "draft") return { key: "draft", label: "Draft", tone: "gray", vote, note };
  if (phase === "voting") return { key: "open", label: "Voting", tone: "accent", vote, note };
  return { key: "closed", label: "Closed", tone: "green", vote, note };
}

function shortDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return friendly(value);
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try { return date.toLocaleString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", ...year }); }
  catch { return date.toLocaleString(); }
}

// Only well-formed definitions are tallied; the shared tally rejects invalid ballots itself.
function tally(record, ballots) {
  try { return Array.isArray(record.values.options) && !conflicted(record) ? tallyDecision(record, ballots) : null; } catch { return null; }
}

// The result's label: the stored outcome, or the computed one of a vote that ended at its deadline (`outcome`).
function outcomeLabel(record, outcome = record.values.outcome) {
  const value = record.values;
  if (!outcome) return "";
  return friendly(value.options?.find(option => option.id === outcome)?.label || t(outcome === "other" ? "Other" : "Unavailable option"));
}

// A closed multiple-choice vote's result is its final counts: "A 3 · B 2 · C 0 …", most votes first (ties keep the
// option order), as on the decision's own card.
function countsLine(value, result, limit = 3) {
  const plain = text => friendly(text).replace(/[*_~`>#$[\]]/g, "").replace(/\s+/g, " ").trim();
  const ids = [...(value.options || []).map(option => option.id), ...(value.allowOther ? ["other"] : [])];
  const counts = ids.map((id, index) => ({ index, count: result.counts?.[id] || 0,
    label: id === "other" ? t("Other") : plain(value.options.find(option => option.id === id)?.label || "") })).sort((a, b) => b.count - a.count || a.index - b.index);
  const short = text => text.length > 24 ? `${text.slice(0, 24)}…` : text;
  return counts.slice(0, limit).map(item => `${short(item.label)} ${item.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}

// Whether a vote waits for `actor` to act (reminders.js's rules): a tie or an unanswered end for its tie-breaker (the
// team's, else the owner), or, for the owner, a running vote without a deadline that every voter has answered.
function decisionWaits(record, actor, state, { team = null, members = [] } = {}) {
  const value = record.values, vote = state?.vote;
  if (!actor || !vote) return false;
  if (vote.waiting && (team?.tieBreaker || value.owner) === actor) return true;
  if (state.key !== "open" || value.owner !== actor || vote.deadline) return false;
  const voted = new Set((vote.tally?.ballots || []).filter(item => !item.preEdit).map(item => item.actor));
  const everyone = value.eligible?.length ? value.eligible : members.map(member => member?.id).filter(Boolean);
  return everyone.length > 0 && everyone.every(login => voted.has(login));
}
// "Related to me" for a decision (relevance.md): a draft I own; a running vote I may vote in and have not; a vote that
// waits for me; a closed vote I owned or voted in. Comments are not a relation. `state` is decisionState's.
function decisionRelated(record, actor, { ballots = [], state, team = null, members = [] } = {}) {
  if (!actor || !state || conflicted(record)) return false;
  const value = record.values, own = value.owner === actor;
  const ballot = ballots.find(item => item.id === `${record.id}--${actor}`);
  const voted = Boolean(ballot && !conflicted(ballot) && !ballot.values?.withdrawn);
  if (state.key === "draft") return own;
  if (decisionWaits(record, actor, state, { team, members })) return true;
  if (state.key === "open") return (!value.eligible?.length || value.eligible.includes(actor)) && !voted;
  return own || voted;
}

// Every decision linked to a task: its own linked decision (decisionId) first, then decisions that link the task
// through their taskId or their links (decision format 2), newest change first.
function linkedDecisions(snapshot, task) {
  const decisions = snapshot?.decisions || [], own = task?.values?.decisionId || "", found = [];
  if (own) found.push({ id: own, record: decisions.find(record => record.id === own) || null, own: true });
  const linking = decisions.filter(record => record.id !== own && (record.values?.taskId === task?.id
    || (Array.isArray(record.values?.links) && record.values.links.some(link => link.kind === "task" && link.target === task?.id))));
  for (const record of linking.sort((a, b) => activity(b).localeCompare(activity(a)) || a.id.localeCompare(b.id))) found.push({ id: record.id, record, own: false });
  return found;
}

const decisionsPanel = {
  // Two lanes: active decisions (drafts and open votes) and closed ones, each with its own scroll. No status sub-sections.
  renderDecisions(snapshot) {
    const query = this.state.filters.query.trim().toLocaleLowerCase(), context = this.decisionContext(snapshot), ballots = context.ballots;
    const records = snapshot.decisions.filter(record => this.decisionMatches(record, snapshot, context, this.state.filters.assignee, query));
    const sort = ORDER[this.sortFor?.("decisions")] ? this.sortFor("decisions") : "priority";
    this.board.classList.remove("is-list", "is-scroll");
    this.board.classList.add("is-lanes");
    const app = this.app || this.plugin.app, decisions = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    // Review decisions by id, from the pages that link them.
    this.reviewIndex = reviewsByDecision(app);
    const filtered = records.length < snapshot.decisions.length, live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
    // Settled decisions not loaded yet; drafts among them join Active decisions once loaded. Their state is computed only
    // once they are loaded (a pack's index keeps the stored status).
    const older = coldTopics(this.plugin, { kind: "decision" }).length, narrowed = Boolean(this.state.filters.assignee || this.state.filters.priority || query);
    // Every vote's state as computed for this snapshot: a vote past its effective deadline is in Closed like one its
    // owner ended.
    const now = context.now;
    this.decisionStates = context.states;
    const done = record => this.decisionStates.get(record.id)?.key === "closed";
    const lanes = [
      ["active", "Active decisions", live.filter(record => !done(record)), "No active decisions. Type /decision in a note to start one."],
      ["closed", "Closed", live.filter(done), "No closed decisions yet."],
    ];
    // At the next effective deadline a vote moves to Closed: compute the states and draw again then.
    clearTimeout(this.decisionTimer);
    const next = Math.min(...[...this.decisionStates.values()].filter(state => state.key === "open" && state.vote?.deadline).map(state => Date.parse(state.vote.deadline)).filter(time => time > now));
    if (Number.isFinite(next)) this.decisionTimer = setTimeout(() => { this.decisionCache = null; this.countsKey = null; this.refreshSafely?.(true); }, Math.min(next - now + 50, 2147483647));
    for (const [id, label, items, empty] of lanes) {
      const lane = element(this.board, "section", "orbit-board-lane orbit-board-decision-lane");
      lane.dataset.lane = id;
      const header = element(lane, "div", "orbit-board-lane-header");
      const title = element(header, "h3", "orbit-board-lane-title", label);
      title.id = `${this.uid || "orbit-board"}-decisions-${id}`;
      lane.setAttribute("aria-labelledby", title.id);
      element(header, "span", "orbit-ui-count", String(items.length));
      if (id === "active" && typeof decisions?.create === "function") {
        element(header, "span", "orbit-ui-spacer");
        const add = button(header, "", () => { void this.plugin.run("New decision", () => decisions.create(), add); }, "orbit-ui-icon-btn mod-small");
        setIcon(add, "plus"); add.setAttribute("aria-label", t("New decision")); add.dataset.focusKey = "decision-new";
      }
      const body = element(lane, "div", "orbit-board-lane-body");
      const order = id === "closed" && sort === "priority" ? ORDER.updated : ORDER[sort];
      items.sort((a, b) => Number(conflicted(b)) - Number(conflicted(a)) || order(a, b));
      this.pageRows(body, `decisions:${id}`, items, record => this.renderDecisionRow(body, record, snapshot, ballots));
      // An empty Closed lane is not empty while older decisions wait to load.
      if (!items.length && !(id === "closed" && older && !filtered)) element(body, "p", "orbit-board-lane-empty", filtered ? "No decisions match the current filters." : empty);
      if (id === "closed" && archived.length) this.renderArchivedDecisions(body, archived, snapshot, ballots);
      if (id === "closed" && older) olderRow(this, body, { key: "decisions", label: "Show older decisions", countLabel: "Show {count} older decisions",
        count: narrowed ? 0 : older, items: ".orbit-board-decision-row", near: '[data-lane="closed"]', narrowed, thaw: () => thawTopics(this.plugin, [{ kind: "decision" }]) });
    }
  },

  // Archived decisions: one group at the end of Closed, collapsed by default; its open state is kept per device.
  renderArchivedDecisions(parent, records, snapshot, ballots) {
    const group = element(parent, "details", "orbit-board-archived");
    group.open = this.archivedOpen === true;
    const summary = element(group, "summary", "orbit-board-archived-header");
    summary.dataset.focusKey = "decisions-archived";
    element(summary, "span", "orbit-board-archived-title").textContent = t("Archived · {count}", { count: records.length });
    group.addEventListener("toggle", () => {
      if (this.archivedOpen === group.open) return;
      this.archivedOpen = group.open; this.savePrefs?.();
    });
    const list = element(group, "div", "orbit-board-archived-list");
    records.sort((a, b) => String(b.archived?.at || "").localeCompare(String(a.archived?.at || "")) || byTitle(a, b));
    this.pageRows(list, "decisions:archived", records, record => this.renderDecisionRow(list, record, snapshot, ballots));
  },

  // Card: status chip | title | hover actions, then one meta line. Body click opens the decision's document; a review
  // decision's document is the reviewed page. Archived cards are compact and carry no thread.
  renderDecisionRow(parent, record, snapshot, ballots = []) {
    const value = record.values, archived = Boolean(record.archived);
    const state = this.decisionStates?.get(record.id) || decisionState(record, ballots, { team: teamOf(this.plugin), name: login => this.memberLabel?.(login) || `@${login}` });
    const closed = state.key === "closed";
    const app = this.app || this.plugin.app, review = this.reviewIndex?.get(record.id) || null;
    const card = element(parent, "article", `orbit-ui-card orbit-board-decision-row${archived ? " is-compact" : ""}`);
    card.dataset.status = archived ? "archived" : state.key;
    card.dataset.priority = closed || archived || state.key === "conflict" ? "none" : value.priority || "none";
    card.classList.toggle("is-muted", closed || archived);
    card.tabIndex = 0;
    card.dataset.focusKey = `${record.id}-card`;
    const head = element(card, "div", "orbit-board-decision-head");
    // A decision archived by derivation (its page was deleted) names that reason instead of Archived.
    const pageGone = archived && record.archived?.derived === "document-deleted";
    if (archived) chip(head, pageGone ? "Document deleted" : "Archived", "gray").classList.add("orbit-board-decision-status");
    else chip(head, state.label, state.tone).classList.add("orbit-board-decision-status");
    const title = element(head, "div", "orbit-board-row-title");
    renderMarkdown(this.app, title, friendly(value.title) || t("Unresolved decision"), record.source?.path || value.note, this.cardsOwner);
    const actions = element(head, "div", "orbit-ui-card-actions orbit-board-decision-actions");
    const icon = (name, label, key, action) => {
      const control = button(actions, "", event => { event.stopPropagation(); void this.plugin.run(label, () => action(event, control), control, this); }, "orbit-ui-icon-btn mod-small");
      setIcon(control, name); control.setAttribute("aria-label", t(label)); control.dataset.focusKey = `${record.id}-${key}`;
      return control;
    };
    if (review) icon("git-graph", "Review trajectory", "trajectory", () => openTrajectory(app, review.path));
    icon("panel-right-open", "Open details", "open", () => this.plugin.openDecision(record.id));
    const own = Boolean(snapshot.actor) && (value.owner === snapshot.actor || adminState(this.app || this.plugin.app).admin) && typeof this.plugin.provider()?.archive === "function";
    // Menus open straight from the click: a run's closing refresh would re-render the card and close the menu.
    if (own) {
      const more = button(actions, "", event => { event.stopPropagation(); openMenu(this.plugin, this.decisionMenu(record, review, snapshot), event, more, this); }, "orbit-ui-icon-btn mod-small");
      setIcon(more, "more-horizontal"); more.setAttribute("aria-label", t("More actions")); more.setAttribute("aria-haspopup", "menu"); more.dataset.focusKey = `${record.id}-more`;
    }
    // The reviewed page on its own quiet line: a review chip, the page's review state and a link that opens it.
    if (review && !archived) {
      const line = element(card, "div", "orbit-ui-meta orbit-board-decision-review");
      chip(line, "Page review", "cyan");
      stateChip(line, review.state);
      const page = button(line, "", event => { event.stopPropagation(); void this.plugin.run("Open document", () => this.plugin.openNote(review.path), page, this); }, "orbit-board-decision-page");
      setIcon(element(page, "span", "orbit-board-glyph"), "file-text");
      element(page, "span", "").textContent = friendly(review.title);
      page.title = review.path; page.dataset.focusKey = `${record.id}-page`;
    }
    const meta = element(card, "div", "orbit-ui-meta orbit-board-decision-meta");
    // When voting ends (the effective deadline; a moved one is named by the note instead).
    const deadline = state.vote?.deadline || value.closesAt;
    if (deadline && !closed && !archived && state.key !== "conflict" && !state.note) {
      element(meta, "span", "orbit-board-decision-deadline").textContent = t("Closes {date}", { date: shortDateTime(deadline) });
    }
    // The counts up to the effective deadline.
    const result = state.key === "draft" || archived ? null : state.vote?.tally || null;
    if (result) {
      const total = value.eligible?.length || (snapshot.members || []).length;
      element(meta, "span", "orbit-board-decision-votes").textContent = total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters });
    }
    if (closed) {
      // The result its owner recorded, or the one the votes (or a tie-break) gave at the deadline.
      const label = outcomeLabel(record, state.vote ? state.vote.outcome : value.outcome);
      if (label) chip(meta, t("Outcome: {label}", { label }), "green", true);
      // A multiple-choice vote's result is its final counts.
      else if (value.mode === "multiple" && result && !archived) chip(meta, t("Result: {counts}", { counts: countsLine(value, result) }), "green", true);
      else if (state.note && !archived) chip(meta, state.note.text, state.note.tone, true);
      else if (!archived) element(meta, "span", "", "No recorded outcome");
    } else if (state.key !== "conflict" && !archived) {
      // A deadline that moved because nobody or too few voted (decision format 2); a single-choice tie so far.
      if (state.note) chip(meta, state.note.text, state.note.tone, true);
      if (result?.result?.tied?.length) chip(meta, "Tied", "orange");
      if (PRIORITY_TONES[value.priority]) chip(meta, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    }
    if (archived) {
      // Who archived it and when; the exact time is in the tooltip.
      const when = element(meta, "span", "orbit-board-decision-archived"), at = record.archived.at || "";
      const name = record.archived.actor ? this.memberLabel?.(record.archived.actor) || `@${record.archived.actor}` : "";
      when.textContent = pageGone ? (name ? t("{name} deleted its page {time}", { name, time: relativeTime(at) }) : t("Its page was deleted {time}", { time: relativeTime(at) }))
        : t("{name} archived {time}", { name: this.memberLabel?.(record.archived.actor) || `@${record.archived.actor || ""}`, time: relativeTime(at) });
      if (pageGone && record.archived.path) when.dataset.path = record.archived.path;
      if (Number.isFinite(Date.parse(at))) when.title = new Date(at).toLocaleString();
    } else {
      const people = value.eligible?.length ? value.eligible : value.owner ? [value.owner] : [];
      if (people.length) this.renderPeople(meta, people, snapshot, null, { limit: 4, placeholder: false })?.classList?.add("orbit-ui-meta-plain");
      this.discussion(card, record, "decision", "", actions);
    }
    const open = event => {
      if (event.target?.closest?.("button, a, input, select, textarea, .orbit-board-discussion-slot")) return;
      void this.plugin.run("Open decision", () => this.openDecisionDocument(record), null, this);
    };
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => { if (event.key === 'Enter' && event.target === card) { event.preventDefault(); open(event); } });
    card.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.decisionMenu(record, review, snapshot), event, card, this); });
  },

  // Card menu: details, the reviewed page and its trajectory, and archiving for the decision's owner and the team's
  // admins (archive flags are separate files every build reads, so an admin needs no readiness gate here).
  decisionMenu(record, review, snapshot) {
    const app = this.app || this.plugin.app, api = this.plugin.provider();
    // A decision archived because its page was deleted stays archived while the page is deleted: no Unarchive here.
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

  // Archiving keeps the decision readable with its votes and discussion, but frozen and listed apart; only its owner
  // (or an admin) can.
  async archiveDecision(record, archive) {
    const api = await this.plugin.readyProvider(true);
    if (typeof api.archive !== "function") throw new Error("Update Orbit Identity to archive decisions.");
    const current = api.get("decision", record.id);
    if (!current) throw new Error("The linked decision is not available in this journal.");
    if (archive) await api.archive("decision", record.id, { expectedHeads: current.heads });
    else await api.unarchive("decision", record.id);
    this.showStatus?.(t(archive ? "Archived. Find it under Archived at the end of Closed." : "Unarchived. The decision is back in its lane."), "success");
  },

  // Display name of a member for short phrases such as who archived a decision.
  memberLabel(login) {
    if (!login) return t("Unknown");
    try { return this.plugin.snapshot().members.find(member => member.id === login)?.values?.label || login; } catch { return login; }
  },

  // The decision's own note (its generated reference), else a note that embeds its block, else the linked task's source;
  // with none of these, its details. A review decision's document is the page it reviews.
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

// Read-only summary of a linked decision while Orbit Decisions is disabled: chips, options with counts, properties.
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

  update() {
    const snapshot = this.plugin.snapshot();
    const record = snapshot.decisions.find((decision) => decision.id === this.id);
    let ballots = [];
    try { ballots = this.plugin.provider()?.list("ballot") || []; } catch { ballots = []; }
    const review = reviewsByDecision(this.app).get(this.id) || null;
    // A packed (settled) decision loads first: the dialog says so, then shows it, instead of calling it unavailable.
    const cold = record ? null : coldRecord(this.plugin, "decision", this.id);
    const signature = JSON.stringify([record?.heads, record?.values, record?.conflicts, record?.archived, review?.state, ballots.length, snapshot.available, this.error, cold && [cold.loading, cold.error]]);
    if (signature === this.signature) return;
    this.signature = signature;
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
    this.setStatus(this.banner, this.error || "Enable Orbit Decisions to vote or manage this decision.", this.error ? "error" : "info");
    // The vote as computed now, with its counts up to the effective deadline.
    const value = record.values, state = decisionState(record, ballots, { team: teamOf(this.plugin) }), result = state.vote?.tally || tally(record, ballots);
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
    for (const option of [...(value.options || []), ...(value.allowOther ? [{ id: "other", label: t("Other") }] : [])]) {
      const item = element(list, "li");
      element(item, "span", "orbit-board-summary-option").textContent = friendly(option.label);
      if (result) element(item, "span", "orbit-ui-count", String(result.counts[option.id] || 0));
    }
    const facts = element(this.body, "section", "orbit-ui-modal-section");
    element(facts, "h3", "orbit-ui-modal-section-title", "Details");
    const properties = element(facts, "dl", "orbit-ui-props");
    for (const [field, label, text] of [
      ["mode", "Voting mode", value.mode === "multiple" ? "Multiple choices" : "Single choice"],
      ["closesAt", "Deadline", value.closesAt ? shortDateTime(value.closesAt) : "No deadline"],
      ["quorum", "Quorum", String(value.quorum ?? "—")],
      ["eligible", "Eligible voters", value.eligible?.length ? value.eligible.map((login) => `@${login}`).join(", ") : "All identified members"],
      ["owner", "Owner", value.owner ? `@${value.owner}` : "Unknown"],
    ]) {
      element(properties, "dt", "", label);
      const cell = element(properties, "dd");
      cell.textContent = record.conflicts?.[field] ? t("Unresolved") : t(text);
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
  }
}

module.exports = { decisionsPanel, DecisionSummaryModal, coldRecord, retryCold, warmRecord, coldTopics, thawTopics, olderRow, linkedDecisions, decisionState,
  decisionRelated, decisionWaits };
