"use strict";

// Decisions tab (OrbitBoardView methods mixed in by plugin.js) and the linked-decision dialog used while Orbit Decisions is off.
// A review decision (linked from a page's orbit_review_decision) carries a review chip, the page and its trajectory;
// archived decisions leave the lanes for one collapsed group at the end of Closed, and older (packed) ones load on request.
// Also the Board's helpers for settled history: by-ID loading of a packed record and the row that shows older items.
const { Component, TFile, setIcon } = require("obsidian");
const { t, language } = require("../../orbit-collab-core/i18n");
const { STORE } = require("../../orbit-collab-core/markdown");
const { openTrajectory, reviewsByDecision, stateChip } = require("../../orbit-collab-core/trajectory");
const { PRIORITIES, tallyDecision } = require("./core");
const { element, button, titleCase, conflicted, friendly, renderMarkdown, renderConflicts, taskLocation, openTaskLocation, relativeTime, openMenu, errorText } = require("./ui");
const { BoardModal, kitButton, chip } = require("./modals");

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
      view.plugin.notify();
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
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "blue" };

// Decision statuses read Draft / Voting / Closed (草稿 / 投票中 / 已结束). An open decision past its deadline waits for its owner.
function decisionState(record, now = Date.now()) {
  if (conflicted(record)) return { key: "conflict", label: "Conflict", tone: "red" };
  const { status, closesAt } = record.values;
  if (status === "draft") return { key: "draft", label: "Draft", tone: "gray" };
  if (status === "closed") return { key: "closed", label: "Closed", tone: "green" };
  return closesAt && Date.parse(closesAt) <= now ? { key: "expired", label: "Deadline reached", tone: "orange" } : { key: "open", label: "Voting", tone: "accent" };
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

function outcomeLabel(record) {
  const value = record.values;
  if (!value.outcome) return "";
  return friendly(value.options?.find(option => option.id === value.outcome)?.label || t(value.outcome === "other" ? "Other" : "Unavailable option"));
}

const decisionsPanel = {
  // Two lanes: active decisions (drafts and open votes) and closed ones, each with its own scroll. No status sub-sections.
  renderDecisions(snapshot) {
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const records = snapshot.decisions.filter(record => this.memberMatches(record, "decision", snapshot) && (!this.state.filters.priority || record.values.priority === this.state.filters.priority)
      && (!query || [record.values.title, ...(record.values.options || []).map(option => option.label)].some(text => String(text || "").toLocaleLowerCase().includes(query))));
    const sort = ORDER[this.sortFor?.("decisions")] ? this.sortFor("decisions") : "priority";
    let ballots = [];
    try { ballots = this.plugin.provider()?.list("ballot") || []; } catch { ballots = []; }
    this.board.classList.remove("is-list", "is-scroll");
    this.board.classList.add("is-lanes");
    const app = this.app || this.plugin.app, decisions = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    // Review decisions by id, from the pages that link them.
    this.reviewIndex = reviewsByDecision(app);
    const filtered = records.length < snapshot.decisions.length, live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
    // Settled decisions not loaded yet; drafts among them join Active decisions once loaded.
    const older = coldTopics(this.plugin, { kind: "decision" }).length, narrowed = Boolean(this.state.filters.assignee || this.state.filters.priority || query);
    const lanes = [
      ["active", "Active decisions", live.filter(record => conflicted(record) || record.values.status !== "closed"), "No active decisions. Type /decision in a note to start one."],
      ["closed", "Closed", live.filter(record => !conflicted(record) && record.values.status === "closed"), "No closed decisions yet."],
    ];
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
      for (const record of items) this.renderDecisionRow(body, record, snapshot, ballots);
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
    for (const record of records) this.renderDecisionRow(list, record, snapshot, ballots);
  },

  // Card: status chip | title | hover actions, then one meta line. Body click opens the decision's document; a review
  // decision's document is the reviewed page. Archived cards are compact and carry no thread.
  renderDecisionRow(parent, record, snapshot, ballots = []) {
    const value = record.values, state = decisionState(record), closed = state.key === "closed", archived = Boolean(record.archived);
    const app = this.app || this.plugin.app, review = this.reviewIndex?.get(record.id) || null;
    const card = element(parent, "article", `orbit-ui-card orbit-board-decision-row${archived ? " is-compact" : ""}`);
    card.dataset.status = archived ? "archived" : state.key;
    card.dataset.priority = closed || archived || state.key === "conflict" ? "none" : value.priority || "none";
    card.classList.toggle("is-muted", closed || archived);
    card.tabIndex = 0;
    card.dataset.focusKey = `${record.id}-card`;
    const head = element(card, "div", "orbit-board-decision-head");
    if (archived) chip(head, "Archived", "gray").classList.add("orbit-board-decision-status");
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
    const own = Boolean(snapshot.actor) && value.owner === snapshot.actor && typeof this.plugin.provider()?.archive === "function";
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
    if (value.closesAt && !closed && !archived && state.key !== "conflict") {
      const due = element(meta, "span", "orbit-board-decision-deadline");
      due.textContent = t(state.key === "expired" ? "Ended {date}" : "Closes {date}", { date: shortDateTime(value.closesAt) });
      due.classList.toggle("is-overdue", state.key === "expired");
    }
    const result = state.key === "draft" || archived ? null : tally(record, ballots);
    if (result) {
      const total = value.eligible?.length || (snapshot.members || []).length;
      element(meta, "span", "orbit-board-decision-votes").textContent = total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters });
    }
    if (closed) {
      const label = outcomeLabel(record);
      if (label) chip(meta, t("Outcome: {label}", { label }), "green", true);
      else if (!archived) element(meta, "span", "", "No recorded outcome");
    } else if (PRIORITY_TONES[value.priority] && state.key !== "conflict" && !archived) chip(meta, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (archived) {
      // Who archived it and when; the exact time is in the tooltip.
      const when = element(meta, "span", "orbit-board-decision-archived"), at = record.archived.at || "";
      when.textContent = t("{name} archived {time}", { name: this.memberLabel?.(record.archived.actor) || `@${record.archived.actor || ""}`, time: relativeTime(at) });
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

  // Card menu: details, the reviewed page and its trajectory, and archiving for the decision's owner.
  decisionMenu(record, review, snapshot) {
    const app = this.app || this.plugin.app, api = this.plugin.provider();
    const own = Boolean(snapshot.actor) && record.values.owner === snapshot.actor && typeof api?.archive === "function";
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openDecision(record.id) },
      ...(review ? [{ title: "Open document", icon: "file-text", action: () => this.plugin.openNote(review.path) },
        { title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, review.path) }] : []),
      ...(own ? ["separator", record.archived ? { title: "Unarchive", icon: "archive-restore", action: () => this.archiveDecision(record, false) }
        : { title: "Archive", icon: "archive", action: () => this.archiveDecision(record, true) }] : []),
    ];
  },

  // Archiving keeps the decision readable with its votes and discussion, but frozen and listed apart; only its owner can.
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
    try { return this.plugin.provider()?.getMembers?.().find(member => member.id === login)?.label || login; } catch { return login; }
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
      const path = `${STORE}/decisions/${record.id}.md`;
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
    const value = record.values, state = decisionState(record), result = tally(record, ballots);
    this.heading.textContent = friendly(value.title) || t("Decision needs resolution");
    chip(this.chips, state.label, state.tone);
    if (record.archived) chip(this.chips, "Archived", "gray");
    if (review) { chip(this.chips, "Page review", "cyan"); stateChip(this.chips, review.state); }
    if (PRIORITY_TONES[value.priority] && state.key !== "closed") chip(this.chips, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (state.key === "closed" && outcomeLabel(record)) chip(this.chips, t("Outcome: {label}", { label: outcomeLabel(record) }), "green", true);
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

module.exports = { decisionsPanel, DecisionSummaryModal, coldRecord, retryCold, warmRecord, coldTopics, thawTopics, olderRow };
