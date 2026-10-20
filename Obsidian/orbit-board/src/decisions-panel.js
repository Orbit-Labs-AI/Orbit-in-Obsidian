"use strict";

// Decisions tab: OrbitBoardView methods applied by plugin.js, plus the read-only linked decision dialog.
const { t } = require("../../orbit-collab-core/i18n");
const { PRIORITIES } = require("./core");
const { element, asyncButton, iconButton, titleCase, conflicted, dateTime, friendly, renderMarkdown, renderConflicts } = require("./ui");
const { BoardModal } = require("./modals");

const CATEGORIES = [["open", "Open decisions", ["draft", "open"]], ["closed", "Closed decisions", ["closed"]]];
const activity = record => record.history?.at(-1)?.at || "";
const byTitle = (a, b) => friendly(a.values.title).localeCompare(friendly(b.values.title));
// Unclosed lists put urgent work first; closed lists show the most recently changed first.
const unclosedOrder = (a, b) => PRIORITIES.indexOf(b.values.priority) - PRIORITIES.indexOf(a.values.priority) || activity(b).localeCompare(activity(a)) || byTitle(a, b);
const closedOrder = (a, b) => activity(b).localeCompare(activity(a)) || byTitle(a, b);

const decisionsPanel = {
  renderDecisions(snapshot) {
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const records = snapshot.decisions.filter(record => this.memberMatches(record, "decision", snapshot) && (!this.state.filters.priority || record.values.priority === this.state.filters.priority)
      && (!query || [record.values.title, ...(record.values.options || []).map(option => option.label)].some(text => String(text || "").toLocaleLowerCase().includes(query))));
    for (const [id, label, statuses] of CATEGORIES) {
      const items = records.filter(record => statuses.includes(record.values.status) && !conflicted(record));
      const section = element(this.board, "details", "orbit-board-decision-category");
      section.classList.toggle("is-single", statuses.length === 1);
      section.open = !this.folded.get(`decision-category:${id}`);
      section.addEventListener("toggle", () => this.folded.set(`decision-category:${id}`, !section.open));
      const header = element(section, "summary", "orbit-board-decision-category-header");
      header.dataset.focusKey = `decision-category:${id}`;
      element(header, "h3", "", label); element(header, "span", "orbit-board-count", items.length);
      for (const status of statuses) {
        const list = items.filter(record => record.values.status === status).sort(status === "closed" ? closedOrder : unclosedOrder);
        // A single-status category is its own list; its inner header stays hidden and expanded.
        const group = element(section, "details", "orbit-board-column");
        group.open = statuses.length === 1 || !this.folded.get(`decision:${status}`);
        group.addEventListener("toggle", () => { if (statuses.length > 1) this.folded.set(`decision:${status}`, !group.open); });
        const summary = element(group, "summary", "orbit-board-column-header");
        summary.dataset.focusKey = `decision:${status}`;
        element(summary, "span", "orbit-board-status-dot").dataset.status = status;
        element(summary, "span", "orbit-board-decision-status", titleCase(status)); element(summary, "span", "orbit-board-count", list.length);
        const rows = element(group, "div", "orbit-board-decision-list");
        for (const record of list) this.renderDecisionRow(rows, record, snapshot);
        if (!list.length) element(rows, "p", "orbit-board-empty", "No matching decisions");
      }
    }
    const conflicts = records.filter(conflicted);
    if (conflicts.length) {
      const group = element(this.board, "section", "orbit-board-conflict-list"); element(group, "h3", "", "Needs resolution");
      for (const record of conflicts) this.renderDecisionRow(group, record, snapshot);
    }
  },

  // One grid line: status chip | title | people | actions; the discussion slot spans the row below.
  renderDecisionRow(parent, record, snapshot) {
    const status = record.values.status, closed = status === "closed";
    const row = element(parent, "article", "orbit-board-decision-row");
    row.dataset.status = status;
    row.dataset.priority = closed || conflicted(record) ? "none" : record.values.priority || "none";
    row.classList.toggle("is-closed", closed);
    const chip = element(row, "span", "orbit-board-chip orbit-board-status-chip", conflicted(record) ? "Conflict" : titleCase(status));
    chip.dataset.status = conflicted(record) ? "conflict" : status;
    const title = element(row, "div", "orbit-board-row-title");
    renderMarkdown(this.app, title, friendly(record.values.title) || t("Unresolved decision"), record.source?.path || record.values.note, this.cardsOwner);
    const owner = record.values.owner ? [record.values.owner] : [];
    this.renderPeople(row, record.values.eligible?.length ? record.values.eligible : owner, snapshot, null, { limit: 3, placeholder: false });
    const actions = element(row, "div", "orbit-board-row-actions");
    iconButton(this.plugin, actions, "external-link", "Open decision", () => this.plugin.openDecision(record.id)).dataset.focusKey = `${record.id}-open`;
    this.discussion(row, record, "decision", "", actions);
  },
};

class DecisionSummaryModal extends BoardModal {
  constructor(plugin, id) {
    super(plugin);
    this.id = id;
  }

  onOpen() {
    this.mount("Linked decision");
    this.body = element(this.contentEl, "section");
    const update = () => {
      const snapshot = this.plugin.snapshot();
      const record = snapshot.decisions.find((decision) => decision.id === this.id);
      this.body.replaceChildren();
      if (!record) {
        element(this.body, "p", "orbit-board-banner", snapshot.available ? "The linked decision is not available in this journal." : snapshot.reason);
        return;
      }
      this.heading.textContent = friendly(record.values.title) || t("Decision needs resolution");
      const value = record.values;
      element(this.body, "span", "orbit-board-chip", conflicted(record) ? "Conflict" : titleCase(value.status));
      const list = element(this.body, "ul", "orbit-board-decision-options");
      for (const option of value.options || []) element(list, "li", "", option.label);
      if (value.allowOther) element(list, "li", "", "Other");
      const advanced = element(this.body, "details", "orbit-board-advanced");
      element(advanced, "summary", "", "Advanced");
      element(advanced, "p", "orbit-board-help", "Enable Orbit Decisions for voters and voting controls.");
      renderConflicts(advanced, record, snapshot);
      const properties = element(advanced, "dl", "orbit-board-detail-properties");
      for (const [field, label, text] of [
        ["status", "Status", titleCase(value.status)], ["mode", "Voting", value.mode === "multiple" ? "Multiple choices" : "Single choice"],
        ["closesAt", "Closes", value.closesAt ? dateTime(value.closesAt) : "No deadline"], ["quorum", "Quorum", value.quorum ?? "Not set"],
        ["eligible", "Eligible", value.eligible?.length ? value.eligible.map((login) => `@${login}`).join(", ") : "All locally identified participants"],
        ["owner", "Owner", value.owner ? `@${value.owner}` : "Not set"],
        ["outcome", "Recorded outcome", value.outcome ? (value.options || []).find((option) => option.id === value.outcome)?.label || t("Unavailable option") : "Not finalized"],
      ]) {
        element(properties, "dt", "", label);
        element(properties, "dd", "", record.conflicts?.[field] ? "Unresolved" : text);
      }
      if (value.rationale) element(advanced, "p", "orbit-board-description", value.rationale);
      asyncButton(this.plugin, advanced, "Open voting controls", async () => {
        const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
        if (api?.version !== 1 || typeof api.openDecision !== "function") throw new Error("Enable Orbit Decisions to vote or manage this decision.");
        await api.openDecision(this.id);
      }, "mod-cta");
      if (record.values.taskId) asyncButton(this.plugin, advanced, "Open decision's linked task", () => this.plugin.openTask(record.values.taskId));
    };
    this.watch(update);
    update();
  }
}

module.exports = { decisionsPanel, DecisionSummaryModal };
