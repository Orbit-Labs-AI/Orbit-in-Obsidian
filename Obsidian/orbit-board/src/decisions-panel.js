"use strict";

// Decisions tab (OrbitBoardView methods mixed in by plugin.js) and the linked-decision dialog used while Orbit Decisions is off.
const { Component, TFile, setIcon } = require("obsidian");
const { t, language } = require("../../orbit-collab-core/i18n");
const { STORE } = require("../../orbit-collab-core/markdown");
const { PRIORITIES, tallyDecision } = require("./core");
const { element, button, titleCase, conflicted, friendly, renderMarkdown, renderConflicts, taskLocation, openTaskLocation } = require("./ui");
const { BoardModal, kitButton, chip } = require("./modals");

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
    const decisions = (this.app || this.plugin.app)?.plugins?.plugins?.["orbit-decisions"]?.api;
    const filtered = records.length < snapshot.decisions.length;
    const lanes = [
      ["active", "Active decisions", records.filter(record => conflicted(record) || record.values.status !== "closed"), "No active decisions. Type /decision in a note to start one."],
      ["closed", "Closed", records.filter(record => !conflicted(record) && record.values.status === "closed"), "No closed decisions yet."],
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
      if (!items.length) element(body, "p", "orbit-board-lane-empty", filtered ? "No decisions match the current filters." : empty);
    }
  },

  // Card: status chip | title | hover actions, then one meta line. Body click opens the decision's document.
  renderDecisionRow(parent, record, snapshot, ballots = []) {
    const value = record.values, state = decisionState(record), closed = state.key === "closed";
    const card = element(parent, "article", "orbit-ui-card orbit-board-decision-row");
    card.dataset.status = state.key;
    card.dataset.priority = closed || state.key === "conflict" ? "none" : value.priority || "none";
    card.classList.toggle("is-muted", closed);
    card.tabIndex = 0;
    card.dataset.focusKey = `${record.id}-card`;
    const head = element(card, "div", "orbit-board-decision-head");
    chip(head, state.label, state.tone).classList.add("orbit-board-decision-status");
    const title = element(head, "div", "orbit-board-row-title");
    renderMarkdown(this.app, title, friendly(value.title) || t("Unresolved decision"), record.source?.path || value.note, this.cardsOwner);
    const actions = element(head, "div", "orbit-ui-card-actions orbit-board-decision-actions");
    const details = button(actions, "", () => { void this.plugin.run("Open details", () => this.plugin.openDecision(record.id), details); }, "orbit-ui-icon-btn mod-small");
    setIcon(details, "panel-right-open"); details.setAttribute("aria-label", t("Open details")); details.dataset.focusKey = `${record.id}-open`;
    const meta = element(card, "div", "orbit-ui-meta orbit-board-decision-meta");
    if (value.closesAt && !closed && state.key !== "conflict") {
      const due = element(meta, "span", "orbit-board-decision-deadline");
      due.textContent = t(state.key === "expired" ? "Ended {date}" : "Closes {date}", { date: shortDateTime(value.closesAt) });
      due.classList.toggle("is-overdue", state.key === "expired");
    }
    const result = state.key === "draft" ? null : tally(record, ballots);
    if (result) {
      const total = value.eligible?.length || (snapshot.members || []).length;
      element(meta, "span", "orbit-board-decision-votes").textContent = total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters });
    }
    if (closed) {
      const label = outcomeLabel(record);
      if (label) chip(meta, t("Outcome: {label}", { label }), "green", true);
      else element(meta, "span", "", "No recorded outcome");
    } else if (PRIORITY_TONES[value.priority] && state.key !== "conflict") chip(meta, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    const people = value.eligible?.length ? value.eligible : value.owner ? [value.owner] : [];
    if (people.length) this.renderPeople(meta, people, snapshot, null, { limit: 4, placeholder: false })?.classList?.add("orbit-ui-meta-plain");
    this.discussion(card, record, "decision", "", actions);
    const open = event => {
      if (event.target?.closest?.("button, a, input, select, textarea, .orbit-board-discussion-slot")) return;
      void this.plugin.run("Open decision", () => this.openDecisionDocument(record), null, this);
    };
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => { if (event.key === 'Enter' && event.target === card) { event.preventDefault(); open(event); } });
  },

  // The decision's own note (its generated reference), else a note that embeds its block, else the linked task's source;
  // with none of these, its details.
  async openDecisionDocument(record) {
    const app = this.app || this.plugin.app, vault = app.vault;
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
    const signature = JSON.stringify([record?.heads, record?.values, record?.conflicts, ballots.length, snapshot.available, this.error]);
    if (signature === this.signature) return;
    this.signature = signature;
    for (const part of [this.chips, this.body, this.footerStart, this.footerEnd]) part.replaceChildren();
    if (this.markdownOwner) this.renderOwner.removeChild(this.markdownOwner);
    this.markdownOwner = new Component(); this.renderOwner.addChild(this.markdownOwner);
    if (!record) {
      this.setStatus(this.banner, snapshot.available ? "The linked decision is not available in this journal." : snapshot.reason);
      return;
    }
    this.setStatus(this.banner, this.error || "Enable Orbit Decisions to vote or manage this decision.", this.error ? "error" : "info");
    const value = record.values, state = decisionState(record), result = tally(record, ballots);
    this.heading.textContent = friendly(value.title) || t("Decision needs resolution");
    chip(this.chips, state.label, state.tone);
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
    const open = this.primary = kitButton(this.footerEnd, "Open voting controls", () => { void this.attempt("Open voting controls", async () => {
      const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
      if (api?.version !== 1 || typeof api.openDecision !== "function") throw new Error("Enable Orbit Decisions to vote or manage this decision.");
      await api.openDecision(this.id);
      this.close();
    }, open); }, { icon: "vote", mods: ["primary"] });
  }
}

module.exports = { decisionsPanel, DecisionSummaryModal };
