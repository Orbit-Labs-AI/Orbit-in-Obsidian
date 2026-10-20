"use strict";

const { Plugin, Modal, Component, MarkdownView, MarkdownRenderer, MarkdownRenderChild, Notice, EditorSuggest, setIcon } = require("obsidian");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { STORE, lineContext, safePath, archivedPath } = require("../../orbit-collab-core/markdown");
const { newId, validLogin, parseDecisionBlock, tallyDecision } = require("./core");

const BALLOT_FIELDS = new Set(["decisionId", "choices", "otherText", "withdrawn"]);
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
const PRIORITY_LABELS = { none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const STATUS_LABELS = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const PERMISSION_LABELS = { team: "Team", participants: "Participants and editors", owner: "Owner only" };
const PRESETS = {
  abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] },
  yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] },
  custom: { labels: ["First option", "Second option"] },
};

function element(parent, tag, text, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  parent.appendChild(node);
  return node;
}

function button(parent, text, action, className) {
  const node = element(parent, "button", t(text), className);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function field(parent, title, description, tag = "input") {
  const label = element(parent, "label", undefined, "orbit-decisions-field");
  element(label, "span", t(title), "orbit-decisions-label");
  if (description) element(label, "span", t(description), "orbit-decisions-help");
  return element(label, tag);
}

function advancedSection(parent) {
  const section = element(parent, "details", undefined, "orbit-decisions-advanced");
  element(section, "summary", t("Advanced"));
  return section;
}

function option(select, value, label) {
  const item = element(select, "option", label);
  item.value = value;
  return item;
}

function checkbox(parent, text, checked = false) {
  const label = element(parent, "label", undefined, "orbit-decisions-check");
  const input = element(label, "input");
  input.type = "checkbox";
  input.checked = checked;
  element(label, "span", t(text));
  return input;
}

let uniqueCounter = 0;
function uniqueId(prefix) {
  uniqueCounter += 1;
  return `${prefix}-${uniqueCounter}`;
}

// Icon-only controls carry the accessible name. Containers never get aria-label,
// because Obsidian shows aria-label as a hover tooltip.
function iconButton(parent, icon, label, action, className = "") {
  const node = element(parent, "button", undefined, `clickable-icon orbit-decisions-icon ${className}`.trim());
  node.type = "button";
  node.title = t(label);
  node.setAttribute("aria-label", node.title);
  if (typeof setIcon === "function") setIcon(node, icon);
  node.addEventListener("click", (event) => { event?.stopPropagation?.(); action(event); });
  return node;
}

// Inline status replaces Notice toasts: successes fade, errors stay until the next action.
function feedbackLine(parent) {
  const node = element(parent, "p", "", "orbit-decisions-feedback");
  node.setAttribute("role", "status");
  node.hidden = true;
  return node;
}

function report(node, message, kind = "success") {
  if (!node) return;
  clearTimeout(node.orbitTimer);
  node.textContent = message || "";
  node.hidden = !message;
  node.dataset.kind = kind;
  if (!message || kind === "error") return;
  node.orbitTimer = setTimeout(() => { node.textContent = ""; node.hidden = true; }, 6000);
  node.orbitTimer?.unref?.();
}

function priorityOf(values) {
  return PRIORITIES.includes(values?.priority) ? values.priority : "none";
}

function personName(api, login) {
  if (!login) return t("Unknown");
  try { return api?.getMembers?.().find((member) => member.id === login)?.label || login; } catch (_) { return login; }
}

function hasConflicts(record) {
  return Object.keys(record?.conflicts || {}).length > 0;
}

function revision(record) {
  return record ? JSON.stringify([record.heads, record.values, record.conflicts]) : "missing";
}

function errorMessage(error) {
  return t(error instanceof Error ? error.message : String(error || "Unknown error"))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, t("[record reference]"))
    .replace(/\b[0-9a-f]{64}\b/gi, t("[revision]"))
    .replace(/\b[0-9a-f]{40}\b/gi, t("[revision]"))
    .slice(0, 500);
}

function notifyError(error) {
  new Notice(t("Orbit Decisions: {message}", { message: errorMessage(error) }));
}

// Render display-only Markdown; raw HTML is text, never injected into the DOM.
// Each target owns a child Component so embeds/processors unload with its view.
function clearMarkdown(owner, parent) {
  for (const [target, entry] of owner.markdownViews || []) {
    if (target === parent || parent.contains(target)) {
      owner.removeChild(entry.component);
      owner.markdownViews.delete(target);
    }
  }
}

function renderMarkdown(owner, parent, text, app, sourcePath = "") {
  const source = String(text || "");
  owner.markdownViews ||= new Map();
  const previous = owner.markdownViews.get(parent);
  if (previous?.source === source && previous.sourcePath === sourcePath) return;
  clearMarkdown(owner, parent);
  parent.replaceChildren();
  const component = new Component();
  owner.addChild(component);
  const entry = { component, source, sourcePath };
  owner.markdownViews.set(parent, entry);
  const target = element(parent, "div", undefined, "orbit-decisions-markdown");
  const fail = () => {
    if (owner.markdownViews.get(parent) === entry) target.textContent = source;
  };
  try {
    const escaped = source.replace(/</g, "&lt;");
    Promise.resolve(MarkdownRenderer.render(app, escaped, target, sourcePath, component)).catch(fail);
  } catch (_) { fail(); }
}

function provider(app) {
  const api = app.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.version === 1 && api.workspace?.version === 1 && ["getActor", "refresh", "list", "get", "mutate", "errors"]
    .every((name) => typeof api[name] === "function") ? api : null;
}

function boardProvider(app) {
  const api = app.plugins?.plugins?.["orbit-board"]?.api;
  return api?.version === 1 && typeof api.openTask === "function" ? api : null;
}

// Orbit Comments renders every decision thread. Reacquire its API for each render: null while it is disabled, outdated or unloading.
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const retiredComments = new WeakSet();
function commentsApi(app) {
  const api = app.plugins?.plugins?.["orbit-comments"]?.api;
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}
// An unloading instance may still expose its API while it disposes the threads it rendered; never render through it again.
function retireComments(app) {
  const api = app.plugins?.plugins?.["orbit-comments"]?.api;
  if (api && typeof api === "object") retiredComments.add(api);
}

function requireIdentity(app, expectedActor) {
  const api = provider(app);
  if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh this decision.");
  const actor = api.getActor();
  if (!actor) throw new Error("Refresh your Git identity in Orbit Identity before writing.");
  if (expectedActor && actor !== expectedActor) {
    throw new Error("Your identity changed. Review the form under the current identity before saving.");
  }
  if (api.errors().length) {
    throw new Error("The identity journal has diagnostics. Repair its original event files and refresh Orbit Identity before writing.");
  }
  return api;
}

async function freshIdentity(app, actor) {
  const api = requireIdentity(app, actor);
  await api.refresh();
  if (requireIdentity(app, actor) !== api) {
    throw new Error("Orbit Identity reloaded during this action. Review and try again.");
  }
  return api;
}

function blockId(source) {
  const parsed = parseDecisionBlock(source);
  // Accept either the parsed reference object or its id from the core parser.
  const id = typeof parsed === "string" ? parsed : parsed?.id;
  if (typeof id !== "string") throw new Error("Expected an orbit-decision JSON object containing only a UUID id.");
  return id;
}

function referenceId(source) {
  const text = String(source || "").trim();
  const fence = /^```orbit-decision\s*\r?\n([\s\S]*?)\r?\n```$/.exec(text);
  return blockId(fence ? fence[1] : text.startsWith("{") ? text : JSON.stringify({ id: text }));
}

function decisionBlock(id) {
  return `\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\``;
}

function tasksFor(api) {
  const tasks = (api?.list("task") || []).filter(task => !hasConflicts(task))
    .map(task => ({ id: task.id, title: task.values.title || t("Untitled task"),
      context: task.source && !task.source.managed ? `${task.source.path}:${task.source.line + 1}`
        : [task.values.project, task.values.cycle, task.values.assignee ? `@${task.values.assignee}` : ""].filter(Boolean).join(" / ") }))
    .sort((left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
  const titles = new Map();
  for (const task of tasks) titles.set(task.title, (titles.get(task.title) || 0) + 1);
  const labels = tasks.map(task => titles.get(task.title) > 1 && task.context ? `${task.title} — ${task.context}` : task.title);
  const totals = new Map(), seen = new Map();
  for (const label of labels) totals.set(label, (totals.get(label) || 0) + 1);
  return tasks.map((task, index) => {
    const label = labels[index];
    let number = (seen.get(label) || 0) + 1;
    while (totals.has(`${label} (${number})`)) number++;
    seen.set(label, number);
    return { id: task.id, title: totals.get(label) > 1 ? `${label} (${number})` : label };
  });
}

function fillTasks(select, tasks, selected) {
  const key = JSON.stringify([tasks, selected]);
  if (select.dataset.tasks === key) return;
  select.dataset.tasks = key;
  select.replaceChildren();
  option(select, "", t("No linked task"));
  for (const task of tasks) option(select, task.id, task.title);
  if (selected && !tasks.some((task) => task.id === selected)) {
    option(select, selected, t("Linked task unavailable"));
  }
  select.value = selected;
}

function checkTask(api, id) {
  if (!id) return;
  const task = api.get("task", id);
  if (!task || hasConflicts(task)) throw new Error("Choose an existing, conflict-free task, or remove the task link.");
}

// A decision block inside an archived note (Archive segment or Obsidian's Excluded files) stays inert: one notice with
// the question as plain text, no ballot, owner actions or discussion. The live decision itself is unchanged.
function renderArchivedBlock(container, decision) {
  const root = element(container, "section", undefined, "orbit-decisions-card");
  root.dataset.state = "archived";
  const header = element(root, "header", undefined, "orbit-decisions-header");
  element(header, "span", t("Archived"), "orbit-decisions-status").dataset.state = "archived";
  element(element(header, "div", undefined, "orbit-decisions-heading"), "div", decision?.values.title || t("Decision"), "orbit-decisions-question");
  element(root, "p", t("This note is archived. Its decision block is read-only here: no voting, owner actions or comments."), "orbit-decisions-banner");
  return root;
}

function showConflicts(container, record, api = null) {
  container.replaceChildren();
  if (!hasConflicts(record)) return;
  const details = element(container, "details", undefined, "orbit-decisions-conflicts");
  element(details, "summary", t("Conflicting values · excluded from the tally"));
  for (const [name, variants] of Object.entries(record.conflicts)) {
    element(details, "h5", t({ title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other", eligible: "Eligible voters", quorum: "Quorum", closesAt: "Deadline", status: "Status", outcome: "Outcome", rationale: "Outcome rationale", owner: "Owner", decisionId: "Decision reference", taskId: "Task reference", choices: "Choices", otherText: "Other response", withdrawn: "Withdrawn", priority: "Priority", permission: "Permission", editors: "Editors" }[name] || name));
    for (const variant of variants) {
      const row = element(details, "div", undefined, "orbit-decisions-conflict-value");
      element(row, "span", `@${personName(api, variant.actor)} · ${variant.at}`, "orbit-decisions-help");
      element(row, "pre", ["decisionId", "taskId"].includes(name) ? t("Reference differs; review the original record.") : typeof variant.value === "string" ? variant.value : JSON.stringify(variant.value));
    }
  }
}

class DecisionRenderChild extends MarkdownRenderChild {
  // `dialog`: the decision dialog shows a muted line instead of the thread while Orbit Comments is absent.
  constructor(containerEl, plugin, id, sourcePath = "", { dialog = false } = {}) {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.dialog = dialog;
    this.drafts = new Map();
    this.discussionDrafts = new Map();
    this.busy = false;
    this.alive = false;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.closeDiscussion();
      this.discussionEl?.remove();
      clearMarkdown(this, this.root);
      this.root?.remove();
    });
    this.buildShell();
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-language:changed", "layout-change"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, () => this.refresh()));
    }
    this.refresh();
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    this.root = element(this.containerEl, "section", undefined, "orbit-decisions-card");
    // Named by the visible question; a container aria-label would become a hover tooltip.
    this.root.setAttribute("aria-labelledby", this.titleId);
    // One centered line: status chip | question | priority label | icon actions.
    const header = element(this.root, "header", undefined, "orbit-decisions-header");
    this.statusEl = element(header, "span", "", "orbit-decisions-status");
    const heading = element(header, "div", undefined, "orbit-decisions-heading");
    this.titleEl = element(heading, "div", t("Loading decision"), "orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "3");
    this.priorityEl = element(header, "span", "", "orbit-decisions-priority");
    this.priorityEl.hidden = true;
    this.headerActions = element(header, "div", undefined, "orbit-decisions-header-actions");
    this.bannerEl = element(this.root, "div", "", "orbit-decisions-banner");
    this.bannerEl.setAttribute("role", "status");
    this.content = element(this.root, "div");
    this.outcomeEl = element(this.content, "div", undefined, "orbit-decisions-outcome");
    this.ballotEl = element(this.content, "section", undefined, "orbit-decisions-ballot");
    this.otherResults = element(this.content, "section", undefined, "orbit-decisions-other-results");
    this.tallyEl = element(this.content, "div", undefined, "orbit-decisions-tally");
    this.advanced = advancedSection(this.root);
    const tools = element(this.advanced, "div", undefined, "orbit-decisions-toolbar");
    this.referenceButton = button(tools, "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(this.id));
      report(this.toolStatus, t("Copied decision reference."));
    }, this.toolStatus));
    this.referenceButton.title = t("Copy the Markdown decision reference");
    this.refreshButton = button(tools, "Refresh", () => this.plugin.guard(async () => {
      const api = provider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }, this.toolStatus));
    this.taskButton = button(tools, "Open linked task", () => this.plugin.guard(async () => {
      const taskId = provider(this.plugin.app)?.get("decision", this.id)?.values.taskId;
      if (!taskId) throw new Error("This decision has no available task link. Refresh its journal first.");
      const api = boardProvider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Board with API v1 to open the linked task.");
      await api.openTask(taskId);
    }, this.toolStatus));
    this.toolStatus = feedbackLine(this.advanced);
    this.factsEl = element(this.advanced, "dl", undefined, "orbit-decisions-facts");
    this.definitionConflicts = element(this.advanced, "div");
    this.ballotDetails = element(this.advanced, "div");
    this.ownerEl = element(this.advanced, "section", undefined, "orbit-decisions-owner");
    // The thread and composer open inline, directly under the card; never a floating or modal card.
    this.discussionEl = element(this.containerEl, "section", undefined, "orbit-decisions-discussion");
    this.mountDiscussion(true);
  }

  // Orbit Comments renders the thread. Without it a note card has no comment control and the dialog one muted line;
  // `force` remounts after a new or unloading Comments instance, whose predecessor's threads are gone.
  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) {
      if (this.dialog) element(this.discussionEl, "p", t(COMMENTS_MISSING), "orbit-decisions-comments-missing");
      return;
    }
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refresh(),
    });
    // The comment button joins the header's icon actions; the component keeps its handler and cleanup.
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  refresh() {
    if (!this.alive) return;
    try {
      if (this.shellLanguage !== language()) {
        const advancedOpen = this.advanced.open;
        this.closeDiscussion();
        clearMarkdown(this, this.root);
        this.root.remove();
        this.discussionEl.remove();
        this.definitionKey = null;
        this.definitionConflictRevision = null;
        this.outcomeInput = null;
        this.outcomeOptions = null;
        this.buildShell();
        this.advanced.open = advancedOpen;
      }
      this.refreshState();
    } catch (error) {
      this.canEdit = false;
      this.canManage = false;
      this.bannerEl.hidden = false;
      this.bannerEl.textContent = t("Read-only: {message} Use Advanced > Refresh after repairing the journal.", { message: errorMessage(error) });
      this.statusEl.textContent = t("Unavailable");
      this.root.dataset.state = "unavailable";
      this.statusEl.dataset.state = "unavailable";
      // Reading the thread stays possible; its own component guards writes.
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.discussionCleanup?.toggle];
      for (const control of this.root.querySelectorAll("button, input, textarea, select")) {
        if (!keep.includes(control)) control.disabled = true;
      }
    }
  }

  refreshState() {
    const api = provider(this.plugin.app);
    const liveDecision = api?.get("decision", this.id);
    const decision = liveDecision || this.lastDecision;
    const stale = !api || !liveDecision;
    const diagnostics = api?.errors() || [];
    // Keep the last actor's draft visible (but disabled) through provider reloads.
    this.actor = api ? api.getActor() || null : this.actor || null;
    this.canEdit = false;
    this.canManage = false;
    this.taskButton.hidden = !decision?.values.taskId;
    this.taskButton.title = t(boardProvider(this.plugin.app) ? "Open in Orbit Board" : "Requires Orbit Board with API v1");
    this.content.hidden = !decision;
    renderMarkdown(this, this.titleEl, decision?.values.title || t("Decision unavailable"), this.plugin.app, this.sourcePath);
    this.discussionEl.hidden = !decision;
    this.mountDiscussion();
    this.discussionCleanup?.refresh?.();
    this.root.dataset.priority = "none";
    this.root.dataset.state = "unavailable";
    delete this.root.dataset.category;
    this.priorityEl.hidden = true;
    this.bannerEl.hidden = false;
    if (!api) {
      this.bannerEl.textContent = t("Read-only: enable Orbit Identity with API v1 and refresh its Git identity, then use Refresh here. Any displayed results are a previous snapshot.");
    } else if (!liveDecision) {
      this.bannerEl.textContent = t("Decision not found. Sync the shared Agent/collaboration/events/ files with your usual Git workflow, then use Refresh. No replacement is created automatically.");
    } else if (diagnostics.length) {
      this.bannerEl.textContent = t("Read-only: the identity journal reports {count} diagnostic(s). Repair the original event files and refresh Orbit Identity. Do not delete history to silence errors.", { count: diagnostics.length });
    } else if (hasConflicts(decision)) {
      this.bannerEl.textContent = t("Read-only: this decision has unresolved conflicts. Resolve them in the journal before voting; definitions cannot be edited here.");
    } else {
      this.bannerEl.hidden = true;
    }
    if (!decision) {
      this.statusEl.textContent = t("Unavailable");
      return;
    }
    this.lastDecision = decision;
    this.decisionRevision = revision(decision);
    const values = decision.values;
    const conflict = hasConflicts(decision);
    const tally = !stale && !conflict ? tallyDecision(decision, api.list("ballot")) :
      { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true };
    this.statusEl.textContent = t(stale ? "Unavailable" : conflict ? "Conflict" :
      values.status === "draft" ? "Draft" : values.status === "closed" ? "Closed" : tally.closed ? "Deadline reached" : "Open");
    this.statusEl.dataset.state = stale || conflict ? "unavailable" : values.status === "draft" ? "draft" : tally.closed ? "closed" : "open";
    this.root.dataset.state = this.statusEl.dataset.state;
    // Category follows the recorded status: draft and open are "open", closed is muted.
    this.root.dataset.category = values.status === "closed" ? "closed" : "open";
    const priority = priorityOf(values);
    this.root.dataset.priority = priority;
    this.priorityEl.dataset.priority = priority;
    this.priorityEl.textContent = priority === "none" ? "" : t(PRIORITY_LABELS[priority]);
    this.priorityEl.hidden = priority === "none";
    this.factsEl.replaceChildren();
    const facts = [
      ["Owner", values.owner ? personName(api, values.owner) : t("Unknown")],
      ["Voting", t(values.mode === "multiple" ? "Multiple choices" : "Single choice")],
      ["Eligible voters", values.eligible?.length ? values.eligible.map(login => personName(api, login)).join(", ") : t("All identified members")],
      ["Quorum", `${values.quorum ?? "—"}${stale || conflict ? "" : t(tally.quorumMet ? " · met" : " · not met")}`],
      ["Deadline", values.closesAt ? new Date(values.closesAt).toLocaleString(language()) : t("None")],
      ["Priority", t(PRIORITY_LABELS[values.priority || "none"] || "None")],
      ["Permission", t(PERMISSION_LABELS[values.permission || "team"] || "Unavailable")],
    ];
    for (const [label, value] of facts) { element(this.factsEl, "dt", t(label)); element(this.factsEl, "dd", value); }
    if (this.definitionConflictRevision !== this.decisionRevision) {
      showConflicts(this.definitionConflicts, decision, api);
      this.definitionConflictRevision = this.decisionRevision;
    }
    clearMarkdown(this, this.outcomeEl);
    this.outcomeEl.replaceChildren();
    const selectedOutcome = values.options?.find((item) => item.id === values.outcome);
    this.outcomeEl.hidden = !values.outcome;
    if (values.outcome) {
      element(this.outcomeEl, "strong", t("Outcome"));
      const outcome = element(this.outcomeEl, "div");
      renderMarkdown(this, outcome, selectedOutcome?.label || t(values.outcome === "other" ? "Other" : "Unavailable outcome"), this.plugin.app, this.sourcePath);
      if (values.rationale) renderMarkdown(this, element(this.outcomeEl, "div"), values.rationale, this.plugin.app, this.sourcePath);
    }
    this.tallyEl.textContent = stale || conflict ? t("Tally unavailable") :
      t("{count} voted", { count: tally.voters }) + (tally.excluded ? t(" · {count} excluded — review Advanced", { count: tally.excluded }) : "");
    const allowed = !values.eligible?.length || values.eligible.includes(this.actor);
    const writable = !stale && !conflict && !diagnostics.length && Boolean(this.actor);
    this.canEdit = writable && allowed && !tally.closed && !this.busy;
    this.canManage = writable && values.owner === this.actor && !this.busy;
    const own = this.actor && api ? api.get("ballot", `${this.id}--${this.actor}`) : null;
    this.ownRevision = revision(own);
    this.updateDraft(own);
    if (Array.isArray(values.options) && values.options.length >= 2) this.ensureBallot(values);
    if (this.ballotHeading) this.updateBallot(values, tally, own, { stale, conflict, allowed, diagnostics });
    this.renderOther(tally);
    this.updateOwner(values, api, stale || conflict);
    this.scheduleDeadline(values.closesAt, values.status);
  }

  scheduleDeadline(deadline, status) {
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(deadline) - Date.now();
    if (status === "open" && remaining > 0) {
      this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(remaining + 25, 2147483647));
    }
  }

  updateDraft(own) {
    if (!this.actor) { this.draft = null; return; }
    let draft = this.drafts.get(this.actor);
    if (!draft || (!draft.dirty && draft.revision !== this.ownRevision)) {
      draft = {
        choices: new Set(own?.values.choices || []),
        otherText: own?.values.otherText || "",
        dirty: false,
        resolve: false,
        revision: this.ownRevision,
        seenRevision: this.ownRevision,
      };
      this.drafts.set(this.actor, draft);
    }
    if (draft.seenRevision !== this.ownRevision) {
      draft.resolve = false;
      draft.seenRevision = this.ownRevision;
    }
    this.draft = draft;
  }

  ensureBallot(values) {
    const key = JSON.stringify([values.options, values.allowOther, values.mode, language()]);
    if (this.definitionKey === key) return;
    this.definitionKey = key;
    clearMarkdown(this, this.ballotEl);
    this.ballotEl.replaceChildren();
    this.ballotDetails.replaceChildren();
    this.ballotHeading = element(this.ballotEl, "h4", t("Your ballot"), "orbit-decisions-sr-only");
    this.ballotHeading.id = uniqueId("orbit-decision-ballot");
    this.ballotHelp = element(this.ballotEl, "p", "", "orbit-decisions-help");
    const grid = element(this.ballotEl, "div", undefined, "orbit-decisions-options");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-labelledby", this.ballotHeading.id);
    this.optionElements = new Map();
    const options = [...values.options, ...(values.allowOther ? [{ id: "other", label: t("Other") }] : [])];
    for (const item of options) {
      const card = element(grid, "div", undefined, "orbit-decisions-option-card");
      const control = button(card, "", () => {
        if (!this.canEdit || !this.draft) return;
        if (values.mode === "single") this.draft.choices = new Set([item.id]);
        else if (this.draft.choices.has(item.id)) this.draft.choices.delete(item.id);
        else this.draft.choices.add(item.id);
        this.draft.dirty = true;
        this.refresh();
      }, "orbit-decisions-option");
      const label = element(control, "div", undefined, "orbit-decisions-option-label");
      // The ballot button owns interaction; rendered links must not nest active controls.
      // Its name comes from the visible label, so no duplicate hover tooltip appears.
      label.id = uniqueId("orbit-decision-option");
      label.setAttribute("inert", "");
      control.setAttribute("aria-labelledby", label.id);
      renderMarkdown(this, label, item.label, this.plugin.app, this.sourcePath);
      const count = element(control, "span", "0", "orbit-decisions-count");
      const voters = element(card, "div", "", "orbit-decisions-voters");
      this.optionElements.set(item.id, { control, count, voters, label });
    }
    this.otherField = element(this.ballotEl, "div");
    this.otherInput = field(this.otherField, "Your response", "Shared with your ballot.", "textarea");
    this.otherInput.rows = 3;
    this.otherInput.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.otherText = this.otherInput.value;
      this.draft.dirty = true;
      this.updateDirtyLabel();
    });
    this.ownConflictEl = element(this.ballotDetails, "div");
    this.ownConflictRevision = undefined;
    this.resolveField = element(this.ballotDetails, "div");
    this.resolveCheck = checkbox(this.resolveField, "I reviewed the conflicts. Explicitly replace every conflicting field with this complete ballot and keep the history.");
    this.resolveCheck.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft.resolve = this.resolveCheck.checked;
      this.refresh();
    });
    this.dirtyLabel = element(this.ballotEl, "p", "", "orbit-decisions-draft-status");
    this.dirtyLabel.setAttribute("role", "status");
    this.ballotActions = element(this.ballotEl, "div", undefined, "orbit-decisions-actions");
    this.saveButton = button(this.ballotActions, "Save ballot", () => this.plugin.guard(() => this.saveBallot(false), this.ballotStatus), "mod-cta");
    this.ballotStatus = feedbackLine(this.ballotEl);
    this.ballotSaved = element(this.ballotDetails, "p", "", "orbit-decisions-help");
    this.withdrawButton = button(this.ballotDetails, "Withdraw ballot", () => this.plugin.guard(() => this.saveBallot(true), this.ballotStatus));
  }

  updateDirtyLabel() {
    if (!this.dirtyLabel) return;
    this.dirtyLabel.textContent = this.draft?.dirty ?
      t(this.draft.revision !== this.ownRevision ? "Unsaved draft kept. Your saved ballot changed elsewhere; review Advanced before replacing it." : "Unsaved ballot") : "";
    this.dirtyLabel.hidden = !this.draft?.dirty;
  }

  updateBallot(values, tally, own, state) {
    this.ballotHeading.textContent = t("Your ballot");
    this.ballotHelp.textContent = t(state.stale ? "Provider unavailable. Any local draft is kept in this view." :
      state.conflict || state.diagnostics.length ? "Voting is read-only until the journal is repaired." :
      !this.actor ? "Refresh your Git identity in Orbit Identity to cast your own ballot." :
      !state.allowed ? "You are not in this decision's eligible logins. Results remain visible." :
      values.status === "draft" ? values.owner === this.actor ? "Open voting in Advanced when ready." : "Waiting for the owner to open voting." :
      hasConflicts(own) ? "Your ballot has conflicts. Review Advanced before saving." : "");
    this.ballotHelp.hidden = !this.ballotHelp.textContent;
    this.ballotActions.hidden = state.stale || state.conflict || !this.actor || !state.allowed || tally.closed;
    for (const [id, view] of this.optionElements) {
      const selected = Boolean(this.draft?.choices.has(id));
      view.control.disabled = !this.canEdit;
      view.control.setAttribute("aria-pressed", String(selected));
      view.control.classList.toggle("is-selected", selected);
      view.count.textContent = state.stale || state.conflict ? "—" : String(tally.counts[id] || 0);
      view.voters.replaceChildren();
      const voters = tally.ballots.filter(ballot => ballot.choices.includes(id));
      view.voters.hidden = voters.length === 0;
      for (const ballot of voters) provider(this.plugin.app)?.renderPerson?.(view.voters, ballot.actor);
    }
    this.otherField.hidden = !values.allowOther || !this.draft?.choices.has("other");
    if (this.otherInput.value !== (this.draft?.otherText || "")) this.otherInput.value = this.draft?.otherText || "";
    this.otherInput.disabled = !this.canEdit;
    if (this.ownConflictRevision !== `${this.actor}:${this.ownRevision}`) {
      showConflicts(this.ownConflictEl, own, provider(this.plugin.app));
      this.ownConflictRevision = `${this.actor}:${this.ownRevision}`;
    }
    const conflict = hasConflicts(own);
    const resolvable = Object.keys(own?.conflicts || {}).every((name) => BALLOT_FIELDS.has(name));
    this.resolveField.hidden = !conflict;
    this.resolveCheck.checked = Boolean(this.draft?.resolve);
    this.resolveCheck.disabled = !this.canEdit || !resolvable;
    this.saveButton.textContent = t(conflict ? "Resolve & save ballot" : own && !own.values.withdrawn ? "Update ballot" : "Save ballot");
    this.withdrawButton.textContent = t(conflict ? "Resolve & withdraw" : "Withdraw ballot");
    const resolutionReady = !conflict || (resolvable && this.draft?.resolve);
    this.saveButton.disabled = !this.canEdit || !resolutionReady;
    this.withdrawButton.disabled = !this.canEdit || !own || (!conflict && own.values.withdrawn === true) || !resolutionReady;
    this.withdrawButton.hidden = !own || (!conflict && own.values.withdrawn === true);
    this.ballotSaved.textContent = conflict ? t(resolvable ?
      "Your conflicted ballot is excluded. Choose a complete replacement or explicitly withdraw it, then confirm resolution above." :
      "This ballot has unsupported conflicting fields. It is read-only; repair the journal before saving.") :
      own?.values.withdrawn ? t("Your ballot was withdrawn. History is preserved.") :
      own ? t("Your saved ballot: {choices}", { choices: (own.values.choices || []).map((id) => id === "other" ? t("Other") : values.options?.find((item) => item.id === id)?.label || t("Unavailable option")).join(", ") || t("None") }) : "";
    this.ballotSaved.hidden = !this.ballotSaved.textContent;
    this.updateDirtyLabel();
  }

  renderOther(tally) {
    this.otherResults.replaceChildren();
    const responses = tally.ballots.filter((ballot) => ballot.choices.includes("other"));
    this.otherResults.hidden = responses.length === 0;
    if (!responses.length) return;
    element(this.otherResults, "h4", t("Other responses"));
    for (const response of responses) {
      const card = element(this.otherResults, "article", undefined, "orbit-decisions-response");
      const author = element(card, "strong", "", "orbit-decisions-response-author");
      provider(this.plugin.app)?.renderPerson?.(author, response.actor);
      element(card, "p", response.otherText, "orbit-decisions-prose");
    }
  }

  updateOwner(values, api, unavailable) {
    this.ownerEl.hidden = !this.actor || values.owner !== this.actor;
    if (this.ownerEl.hidden) return;
    if (!this.ownerDraft || (!this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision)) {
      this.ownerDraft = {
        outcome: values.outcome || "", rationale: values.rationale || "", taskId: values.taskId || "", priority: values.priority || "none", permission: values.permission || "team",
        dirty: false, dirtyFields: new Set(), revision: this.decisionRevision,
      };
    }
    for (const name of ["outcome", "rationale", "taskId", "priority", "permission"]) {
      if (!this.ownerDraft.dirtyFields.has(name)) this.ownerDraft[name] = values[name] || (name === "priority" ? "none" : name === "permission" ? "team" : "");
    }
    if (!this.outcomeInput) {
      element(this.ownerEl, "p", t("Only the owner can open or close voting and record an outcome. Counts never choose the outcome."), "orbit-decisions-help");
      this.closeButton = button(this.ownerEl, "Close voting", () => this.plugin.guard(() => this.saveOwner(true), this.ownerStatus));
      this.outcomeInput = field(this.ownerEl, "Explicit outcome", "Choose deliberately; quorum and counts are advisory.", "select");
      this.rationaleInput = field(this.ownerEl, "Outcome rationale", "A transparent explanation, not an automatic summary.", "textarea");
      this.rationaleInput.rows = 3;
      this.taskInput = field(this.ownerEl, "Linked board task", "Links this decision to an existing task; it does not modify that task.", "select");
      this.priorityInput = field(this.ownerEl, "Priority", "Only the owner can change priority. This does not change the voting definition.", "select");
      for (const priority of PRIORITIES) option(this.priorityInput, priority, t(PRIORITY_LABELS[priority]));
      this.permissionInput = field(this.ownerEl, "Permission", undefined, "select");
      for (const [permission, label] of Object.entries(PERMISSION_LABELS)) option(this.permissionInput, permission, t(label));
      for (const [control, key] of [[this.outcomeInput, "outcome"], [this.rationaleInput, "rationale"], [this.taskInput, "taskId"], [this.priorityInput, "priority"], [this.permissionInput, "permission"]]) {
        control.addEventListener(control === this.rationaleInput ? "input" : "change", () => {
          this.ownerDraft[key] = control.value;
          this.ownerDraft.dirty = true;
          this.ownerDraft.dirtyFields.add(key);
          this.updateOwnerDraftLabel();
        });
      }
      this.ownerDraftLabel = element(this.ownerEl, "p", "", "orbit-decisions-draft-status");
      this.ownerSaveButton = button(this.ownerEl, "Save owner changes", () => this.plugin.guard(() => this.saveOwner(false), this.ownerStatus), "mod-cta");
      this.ownerStatus = feedbackLine(this.ownerEl);
      this.applyButton = button(this.ownerEl, "Review task changes from this outcome", () => new ApplyOutcomeModal(this.plugin, this.id).open());
    }
    this.applyButton.hidden = values.status !== "closed" || !values.outcome || !values.taskId;
    this.applyButton.disabled = !this.canManage || unavailable;
    const outcomeOptions = JSON.stringify([values.options, values.allowOther]);
    if (this.outcomeOptions !== outcomeOptions) {
      this.outcomeInput.replaceChildren();
      option(this.outcomeInput, "", t("No recorded outcome"));
      for (const item of values.options || []) option(this.outcomeInput, item.id, item.label);
      if (values.allowOther) option(this.outcomeInput, "other", t("Other"));
      this.outcomeOptions = outcomeOptions;
    }
    this.priorityInput.value = this.ownerDraft.priority;
    this.permissionInput.value = this.ownerDraft.permission;
    this.outcomeInput.value = this.ownerDraft.outcome;
    if (this.rationaleInput.value !== this.ownerDraft.rationale) this.rationaleInput.value = this.ownerDraft.rationale;
    fillTasks(this.taskInput, tasksFor(api), this.ownerDraft.taskId);
    this.closeButton.textContent = t(values.status === "draft" ? "Open voting after review" : values.status === "closed" ? "Reopen voting" : "Close voting");
    for (const control of [this.closeButton, this.outcomeInput, this.rationaleInput, this.taskInput, this.priorityInput, this.permissionInput, this.ownerSaveButton]) {
      control.disabled = !this.canManage || unavailable;
    }
    this.updateOwnerDraftLabel();
  }

  updateOwnerDraftLabel() {
    this.ownerDraftLabel.textContent = this.ownerDraft.dirty ?
      t(this.ownerDraft.revision !== this.decisionRevision ? "Unsaved owner changes kept. The saved decision changed elsewhere; review before saving." : "Unsaved owner changes.") :
      "";
    this.ownerDraftLabel.hidden = !this.ownerDraft.dirty;
  }

  async saveBallot(withdrawn) {
    if (!this.canEdit || !this.actor || !this.draft || this.busy) return;
    const actor = this.actor;
    const draft = this.draft;
    const expected = this.ownRevision;
    const resolve = draft.resolve;
    const choices = withdrawn ? [] : [...draft.choices];
    const patch = {
      decisionId: this.id,
      choices,
      otherText: !withdrawn && choices.includes("other") ? draft.otherText : "",
      withdrawn,
    };
    if (!withdrawn && !choices.length) throw new Error("Choose at least one option before saving your ballot.");
    if (!withdrawn && choices.includes("other") && !patch.otherText.trim()) throw new Error("Type your Other response before saving.");
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const own = api.get("ballot", `${this.id}--${actor}`);
      if (revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      const conflicted = hasConflicts(own);
      if (conflicted && (!resolve || Object.keys(own.conflicts).some((name) => !BALLOT_FIELDS.has(name)))) {
        throw new Error("Review and explicitly confirm resolution of every conflicting ballot field first.");
      }
      await api.mutate("ballot", `${this.id}--${actor}`, patch, { resolve: conflicted && resolve });
      this.drafts.delete(actor);
      report(this.ballotStatus, t(withdrawn ? "Your ballot was withdrawn. History is preserved." : "Your ballot was saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  async saveOwner(toggleStatus) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    const draft = { ...this.ownerDraft, dirtyFields: new Set(this.ownerDraft.dirtyFields) };
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || decision.values.owner !== actor || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      const patch = {};
      if (toggleStatus) patch.status = decision.values.status === "open" ? "closed" : "open";
      else {
        if (draft.dirtyFields.has("taskId") && draft.taskId !== (decision.values.taskId || "")) checkTask(api, draft.taskId);
        for (const name of draft.dirtyFields) {
          if (draft[name] !== (decision.values[name] || (name === "priority" ? "none" : name === "permission" ? "team" : ""))) patch[name] = draft[name];
        }
      }
      if (!Object.keys(patch).length) {
        this.ownerDraft = null;
        report(this.ownerStatus, t("No owner changes to save."), "info");
        return;
      }
      await api.mutate("decision", this.id, patch, { expectedHeads: decision.heads });
      if (!toggleStatus) this.ownerDraft = null;
      report(this.ownerStatus, t(toggleStatus ? patch.status === "closed" ? "Voting closed. No outcome was selected automatically." : "Voting reopened. The original deadline still applies." : "Owner changes saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }
}

class DecisionModal extends Modal {
  constructor(plugin, id, { discussion = false } = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.id = id;
    this.discussion = discussion;
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-decisions-modal", "orbit-decisions-reader-modal");
    this.titleEl.hidden = true;
    this.child = new DecisionRenderChild(this.contentEl, this.plugin, this.id, "", { dialog: true });
    this.child.load();
    // Named by the visible question. Comments stay inline under the card in this dialog.
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    if (this.discussion) this.child.discussionCleanup?.open?.();
  }

  onClose() {
    this.child?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

class OpenDecisionModal extends Modal {
  constructor(plugin, initial = "") {
    super(plugin.app);
    this.plugin = plugin;
    this.initial = initial;
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-decisions-modal", "orbit-decisions-list-modal");
    this.titleEl.textContent = t("Decisions");
    this.markdownOwner = new Component();
    this.markdownOwner.load();
    this.feedback = feedbackLine(this.contentEl);
    this.listEl = element(this.contentEl, "div", undefined, "orbit-decisions-list");
    // Pasting a reference stays available but secondary; the list never fills in raw IDs.
    const advanced = advancedSection(this.contentEl);
    advanced.open = Boolean(this.initial);
    const input = field(advanced, "Decision ID or reference", "Paste a UUID, the JSON reference, or a complete orbit-decision fence.", "textarea");
    input.rows = 3;
    input.value = this.initial;
    button(advanced, "Open decision", () => this.plugin.guard(() => {
      const id = referenceId(input.value);
      this.close();
      this.plugin.openDecision(id);
    }, this.feedback), "mod-cta");
    this.refs = ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed"]
      .map((name) => this.app.workspace?.on?.(name, () => this.renderList())).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  // Open (draft, open) and Closed categories; each status list is collapsible and counted.
  renderList() {
    if (!this.listEl) return;
    const api = provider(this.app);
    let records = [];
    try { records = api ? api.list("decision") : []; } catch (error) { report(this.feedback, errorMessage(error), "error"); }
    const signature = JSON.stringify([language(), Boolean(api), records.map((record) => [record.id, record.heads, record.values, hasConflicts(record)])]);
    if (signature === this.signature) return;
    this.signature = signature;
    clearMarkdown(this.markdownOwner, this.listEl);
    this.listEl.replaceChildren();
    if (!api) { element(this.listEl, "p", t("Enable Orbit Identity with API v1, then refresh this decision."), "orbit-decisions-help"); return; }
    if (!records.length) { element(this.listEl, "p", t("No decisions yet."), "orbit-decisions-help"); return; }
    const groups = { draft: [], open: [], closed: [] };
    for (const record of records) groups[record.values?.status === "closed" ? "closed" : record.values?.status === "draft" ? "draft" : "open"].push(record);
    const order = (left, right) => PRIORITY_RANK[priorityOf(left.values)] - PRIORITY_RANK[priorityOf(right.values)]
      || String(left.values?.title || "").localeCompare(String(right.values?.title || ""));
    for (const list of Object.values(groups)) list.sort(order);
    const state = this.plugin.listState ||= new Map();
    const section = (parent, key, label, count, className, defaultOpen) => {
      const details = element(parent, "details", undefined, className);
      details.open = state.has(key) ? state.get(key) : defaultOpen;
      details.addEventListener("toggle", () => state.set(key, details.open));
      const summary = element(details, "summary");
      element(summary, "span", label, "orbit-decisions-list-label");
      element(summary, "span", String(count), "orbit-decisions-list-count");
      return details;
    };
    const open = section(this.listEl, "category:open", t("Open decisions"), groups.draft.length + groups.open.length, "orbit-decisions-category", true);
    open.dataset.category = "open";
    for (const status of ["draft", "open"]) {
      if (!groups[status].length) continue;
      const group = section(open, `status:${status}`, t(status === "draft" ? "Draft" : "Open"), groups[status].length, "orbit-decisions-group", true);
      group.dataset.status = status;
      const rows = element(group, "div", undefined, "orbit-decisions-rows");
      for (const record of groups[status]) this.renderRow(rows, record, api);
    }
    if (!groups.draft.length && !groups.open.length) element(open, "p", t("No open decisions."), "orbit-decisions-help");
    const closed = section(this.listEl, "category:closed", t("Closed decisions"), groups.closed.length, "orbit-decisions-category", false);
    closed.dataset.category = "closed";
    const rows = element(closed, "div", undefined, "orbit-decisions-rows");
    for (const record of groups.closed) this.renderRow(rows, record, api);
  }

  // Single-line grid: status chip | title | priority | people | icon actions.
  renderRow(parent, record, api) {
    const values = record.values || {};
    const conflict = hasConflicts(record);
    const priority = priorityOf(values);
    const status = values.status === "closed" ? "closed" : values.status === "draft" ? "draft" : "open";
    const deadline = status === "open" && values.closesAt && Date.parse(values.closesAt) <= Date.now();
    const row = element(parent, "div", undefined, "orbit-decisions-row");
    row.dataset.state = status;
    row.dataset.priority = priority;
    const chip = element(row, "span", t(conflict ? "Conflict" : status === "draft" ? "Draft" : status === "closed" ? "Closed" : deadline ? "Deadline reached" : "Open"), "orbit-decisions-status");
    chip.dataset.state = conflict ? "unavailable" : deadline ? "closed" : status;
    const title = element(row, "div", undefined, "orbit-decisions-row-title");
    // Rendered links must not act inside the row; the row and its icons own interaction.
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, values.title || t("Conflicted decision"), this.app);
    const label = element(row, "span", priority === "none" ? "" : t(PRIORITY_LABELS[priority]), "orbit-decisions-priority");
    label.dataset.priority = priority;
    label.hidden = priority === "none";
    const people = element(row, "div", undefined, "orbit-decisions-people");
    const logins = [...new Set([values.owner, ...(values.eligible || [])].filter(Boolean))];
    for (const login of logins.slice(0, 3)) api.renderPerson?.(people, login);
    if (logins.length > 3) element(people, "span", `+${logins.length - 3}`, "orbit-decisions-more");
    const actions = element(row, "div", undefined, "orbit-decisions-row-actions");
    const open = (options) => this.plugin.guard(() => { this.close(); this.plugin.openDecision(record.id, options); }, this.feedback);
    iconButton(actions, "message-square", "Discussion", () => open({ discussion: true }));
    iconButton(actions, "copy", "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(record.id));
      report(this.feedback, t("Copied decision reference."));
    }, this.feedback));
    iconButton(actions, "arrow-up-right", "Open decision", () => open());
    row.addEventListener("click", () => open());
  }

  onClose() {
    for (const ref of this.refs || []) this.app.workspace?.offref?.(ref);
    this.refs = [];
    this.markdownOwner?.unload();
    this.listEl = null;
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

function captureSource(app, editor, context) {
  const file = context.file;
  if (file && (!safePath(file.path) || archivedPath(file.path, app))) throw new Error("Protected or unsafe note paths cannot receive collaboration blocks.");
  if (!file || file.extension !== "md") throw new Error("Open a Markdown note before inserting a decision.");
  const source = {
    editor, context, file, path: file.path, text: editor.getValue(),
    from: { ...editor.getCursor("from") }, to: { ...editor.getCursor("to") },
  };
  source.assertCurrent = () => {
    if (context.file !== file || file.path !== source.path || context.editor !== editor ||
        app.vault.getAbstractFileByPath(source.path) !== file || editor.getValue() !== source.text ||
        !app.workspace.getLeavesOfType("markdown").some((leaf) => leaf.view.editor === editor && leaf.view.file === file)) {
      throw new Error("The original note or editor changed. Nothing was inserted into another note.");
    }
  };
  return source;
}

class DecisionSlashSuggest extends EditorSuggest {
  constructor(app, plugin) { super(app); this.plugin = plugin; }
  onTrigger(cursor, editor, file) {
    if (!file || !safePath(file.path) || archivedPath(file.path, this.app)) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const match = /^\s*\/(decision|vote|dec|vot|决策|投票)?$/i.exec(before);
    if (!match) return null;
    const context = lineContext(editor.getRange({ line: 0, ch: 0 }, cursor));
    if (context.fence || context.yaml || context.comment) return null;
    return { start: { line: cursor.line, ch: before.indexOf("/") }, end: cursor, query: match[1] || "" };
  }
  getSuggestions() { return [t("Insert decision / vote")]; }
  renderSuggestion(value, el) { el.createDiv({ text: value }); el.createEl("small", { text: t("Member choices, attributed ballots and personal Other responses") }); }
  selectSuggestion() {
    const context = this.context; if (!context) return;
    void this.plugin.guard(() => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.editor !== context.editor) throw new Error("Return to the original Markdown editor.");
      const api = requireIdentity(this.app);
      context.editor.replaceRange("", context.start, context.end); context.editor.setCursor(context.start);
      new CreateDecisionModal(this.plugin, captureSource(this.app, context.editor, view), api.getActor()).open();
      this.close();
    });
  }
}

class ApplyOutcomeModal extends Modal {
  constructor(plugin, id) { super(plugin.app); this.plugin = plugin; this.id = id; }
  onOpen() {
    this.plugin.modals.add(this); this.titleEl.textContent = t("Apply a recorded outcome");
    this.markdownOwner = new Component(); this.markdownOwner.load();
    const api = provider(this.app), decision = api?.get("decision", this.id), task = api?.get("task", decision?.values.taskId);
    if (!decision || !task) { element(this.contentEl, "p", t("Linked task unavailable; refresh before applying anything.")); return; }
    element(this.contentEl, "p", t("Choose the task change explicitly. Voting and quorum never move work automatically. The source edit and its history will be shared."), "orbit-decisions-banner");
    const outcome = decision.values.options?.find(option => option.id === decision.values.outcome)?.label || t(decision.values.outcome === "other" ? "Other" : "Unavailable outcome");
    element(this.contentEl, "strong", t("Outcome"));
    renderMarkdown(this.markdownOwner, element(this.contentEl, "div"), outcome, this.app);
    if (decision.values.rationale) renderMarkdown(this.markdownOwner, element(this.contentEl, "div"), decision.values.rationale, this.app);
    element(this.contentEl, "p", task.values.title);
    const status = field(this.contentEl, "Task status", "", "select");
    for (const value of Object.keys(STATUS_LABELS)) option(status, value, t(STATUS_LABELS[value]));
    status.value = task.values.status;
    const feedback = feedbackLine(this.contentEl);
    button(this.contentEl, "Confirm and update linked task", () => this.plugin.guard(async () => {
      if (status.value === task.values.status) throw new Error("Choose a different status, or cancel without changing the task.");
      await this.plugin.request({ operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value }, expectedHeads: decision.heads, expectedTaskHeads: task.heads });
      this.close();
    }, feedback), "mod-cta");
  }
  onClose() { this.markdownOwner?.unload(); this.plugin.modals.delete(this); this.contentEl.replaceChildren(); }
}

class CreateDecisionModal extends Modal {
  constructor(plugin, source, actor, defaults = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.source = source;
    this.actor = actor;
    this.defaults = defaults;
  }

  onOpen() {
    this.opened = true;
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-decisions-modal");
    this.titleEl.textContent = t("Create a decision");
    this.titleInput = field(this.contentEl, "Question");
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.value = this.defaults.title || "";
    this.optionsInput = field(this.contentEl, "Options", "One per line. Change presets in Advanced.", "textarea");
    this.optionsInput.rows = 4;
    this.optionsInput.value = PRESETS.abcd.labels.join("\n");
    this.priorityInput = field(this.contentEl, "Priority", "Open decisions show a priority border.", "select");
    for (const priority of PRIORITIES) option(this.priorityInput, priority, t(PRIORITY_LABELS[priority]));
    this.priorityInput.value = this.defaults.priority || "none";
    const advanced = advancedSection(this.contentEl);
    this.permissionInput = field(advanced, "Permission", undefined, "select");
    for (const [permission, label] of Object.entries(PERMISSION_LABELS)) option(this.permissionInput, permission, t(label));
    this.permissionInput.value = this.defaults.permission || "team";
    element(advanced, "p", t("The question, options and voting rules cannot change after creation."), "orbit-decisions-help");
    element(advanced, "p", t("Save to {path}", { path: this.source?.path || `${STORE}/decisions/` }), "orbit-decisions-help");
    this.presetInput = field(advanced, "Options preset", "Choose Custom for 2–20 options.", "select");
    option(this.presetInput, "abcd", "A / B / C / D");
    option(this.presetInput, "yesno", t("Yes / No"));
    option(this.presetInput, "custom", t("Custom"));
    this.presetInput.addEventListener("change", () => {
      this.optionsInput.value = PRESETS[this.presetInput.value].labels.map(label => t(label)).join("\n");
    });
    this.modeInput = field(advanced, "Voting mode", "A single-choice ballot picks exactly one; multiple-choice picks one or more.", "select");
    option(this.modeInput, "single", t("Single choice"));
    option(this.modeInput, "multiple", t("Multiple choices"));
    this.otherInput = checkbox(advanced, "Allow Other with a written response", true);
    this.eligible = [...(this.defaults.eligible || [])];
    const participants = element(advanced, "div", undefined, "orbit-decisions-participants");
    const renderParticipants = () => {
      participants.replaceChildren();
      element(participants, "span", t(this.eligible.length ? "Invited members" : "All identified members"), "orbit-decisions-label");
      const api = provider(this.app);
      for (const login of this.eligible.length ? this.eligible : [""]) api?.renderPerson?.(participants, login, { onClick: () => api.pickMembers(this.eligible, selected => { this.eligible = selected; renderParticipants(); }) });
    };
    renderParticipants();
    this.draftInput = checkbox(advanced, "Save as draft; open voting after review", Boolean(this.defaults.draft));
    this.quorumInput = field(advanced, "Quorum", "Minimum counted voters, not selections. Zero means no minimum. This never finalizes the outcome.");
    this.quorumInput.type = "number";
    this.quorumInput.min = "0";
    this.quorumInput.step = "1";
    this.quorumInput.value = "1";
    this.deadlineInput = field(advanced, "Voting deadline", "Optional local date/time, stored as an ISO timestamp. Reopening cannot extend it.");
    this.deadlineInput.type = "datetime-local";
    this.taskInput = field(advanced, "Linked task", "Optional. Linking does not change the task.", "select");
    fillTasks(this.taskInput, tasksFor(provider(this.app)), this.defaults.taskId || "");
    this.feedback = feedbackLine(this.contentEl);
    const actions = element(this.contentEl, "div", undefined, "orbit-decisions-actions");
    this.createButton = button(actions, this.source ? "Create & insert" : "Create proposal", () => this.plugin.guard(() => this.create(), this.feedback), "mod-cta");
    button(actions, "Cancel", () => this.close());
    this.titleInput.focus();
  }

  definition() {
    const labels = this.optionsInput.value.split(/\r?\n/).map((label) => label.trim()).filter(Boolean);
    const preset = PRESETS[this.presetInput.value];
    if (labels.length < 2 || labels.length > 20) throw new Error("A decision needs 2–20 option labels.");
    if (preset.ids && labels.length !== preset.ids.length) throw new Error("Keep the preset's number of options, or choose Custom in Advanced.");
    const title = this.titleInput.value.trim();
    if (!title) throw new Error("Enter a decision title.");
    const eligible = [...new Set(this.eligible)];
    if (eligible.some((login) => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
    const quorum = Number(this.quorumInput.value);
    if (!this.quorumInput.value.trim() || !Number.isSafeInteger(quorum) || quorum < 0) throw new Error("Quorum must be a nonnegative whole number.");
    const closesAt = this.deadlineInput.value ? new Date(this.deadlineInput.value).toISOString() : "";
    return {
      title,
      options: labels.map((label, index) => ({ id: preset.ids?.[index] || `option-${index + 1}`, label })),
      mode: this.modeInput.value,
      allowOther: this.otherInput.checked,
      eligible, quorum, closesAt, priority: this.priorityInput?.value ?? "none", permission: this.permissionInput?.value ?? "team",
      status: this.draftInput.checked ? "draft" : "open", outcome: "", rationale: "", taskId: this.taskInput.value,
    };
  }

  async create() {
    if (this.busy || this.createdId) return;
    const definition = this.definition();
    this.source?.assertCurrent();
    this.busy = true;
    this.createButton.disabled = true;
    for (const control of this.contentEl.querySelectorAll("input, textarea, select")) control.disabled = true;
    try {
      const api = await freshIdentity(this.app, this.actor);
      if (!this.opened || !this.plugin.active) return;
      this.source?.assertCurrent();
      checkTask(api, definition.taskId);
      const id = newId();
      await api.mutate("decision", id, definition);
      this.createdId = id;
      if (!this.opened || !this.plugin.active) {
        new Notice(t("Decision saved. The dialog closed, so no block was inserted. Find it under Browse decisions; do not create a duplicate."));
        return;
      }
      if (!this.source) {
        try { await this.plugin.saveReference(id); this.close(); this.plugin.openDecision(id); }
        catch (error) { this.showCreatedReference(id, error); }
        return;
      }
      try {
        this.source.assertCurrent();
        this.source.editor.replaceRange(`\n${decisionBlock(id)}\n`, this.source.from, this.source.to);
        this.close();
      } catch (error) {
        this.showCreatedReference(id, error);
      }
    } finally {
      this.busy = false;
      if (this.opened && !this.createdId) {
        this.createButton.disabled = false;
        for (const control of this.contentEl.querySelectorAll("input, textarea, select")) control.disabled = false;
      }
    }
  }

  showCreatedReference(id, error) {
    this.contentEl.replaceChildren();
    element(this.contentEl, "p", t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: errorMessage(error) }), "orbit-decisions-banner");
    const feedback = feedbackLine(this.contentEl);
    const actions = element(this.contentEl, "div", undefined, "orbit-decisions-actions");
    // The raw block stays collapsed; it is only for manual copying when the clipboard fails.
    const advanced = advancedSection(this.contentEl);
    const block = field(advanced, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea");
    block.rows = 4;
    block.readOnly = true;
    block.value = decisionBlock(id);
    const copy = button(actions, "Copy block", () => this.plugin.guard(async () => {
      try { await this.plugin.copy(decisionBlock(id)); } catch (failure) { advanced.open = true; throw failure; }
      report(feedback, t("Copied decision reference."));
    }, feedback), "mod-cta");
    button(actions, "Open decision", () => this.plugin.guard(() => { this.close(); this.plugin.openDecision(id); }, feedback));
    button(actions, "Close", () => this.close());
    copy.focus();
  }

  onClose() {
    this.opened = false;
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

module.exports = class OrbitDecisionsPlugin extends Plugin {
  onload() {
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.active = true;
    this.renderers = new Set();
    this.modals = new Set();
    this.api = {
      version: 1,
      openDecision: (id, options) => this.guard(() => this.openDecision(id, options)),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      proposeFromTask: id => this.proposeFromTask(id),
      query: () => provider(this.app)?.list("decision") || [],
      request: request => this.request(request),
    };
    // A ready or unloading Comments instance replaces every rendered decision thread.
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.registerEditorSuggest(new DecisionSlashSuggest(this.app, this));
    this.registerMarkdownCodeBlockProcessor("orbit-decision", (source, container, context) => {
      try {
        const id = blockId(source);
        if (archivedPath(context.sourcePath, this.app)) { renderArchivedBlock(container, provider(this.app)?.get("decision", id)); return; }
        context.addChild(new DecisionRenderChild(container, this, id, context.sourcePath));
      } catch (error) {
        element(container, "p", t("Invalid orbit-decision block: {message}", { message: errorMessage(error) }), "orbit-decisions-banner");
      }
    });
    this.addCommand({
      id: "insert-decision",
      name: t("Insert a new decision"),
      editorCallback: (editor, context) => this.guard(() => {
        const api = requireIdentity(this.app);
        const source = captureSource(this.app, editor, context);
        new CreateDecisionModal(this, source, api.getActor()).open();
      }),
    });
    this.addCommand({
      id: "open-decision",
      name: t("Browse decisions or open the selected reference"),
      callback: () => this.guard(() => {
        const selection = this.app.workspace.getActiveViewOfType(MarkdownView)?.editor.getSelection().trim() || "";
        if (selection) {
          try { this.openDecision(referenceId(selection)); return; } catch (_) { /* Let the user repair the selected reference. */ }
        }
        new OpenDecisionModal(this, selection).open();
      }),
    });
  }

  async saveReference(id) {
    const api = requireIdentity(this.app); await api.workspace.ensureStore();
    const path = `${STORE}/decisions/${id}.md`;
    if (await this.app.vault.adapter.exists(path)) return path;
    await api.workspace.createDocument(path, `---\nworkspace: agent\n---\n\n# Decision proposal\n\n${decisionBlock(id)}\n`);
    return path;
  }

  async proposeFromTask(id) {
    const api = await freshIdentity(this.app); const task = api.get("task", id);
    if (!task || hasConflicts(task)) throw new Error("Refresh the source task or request before proposing a decision.");
    new CreateDecisionModal(this, null, api.getActor(), { title: task.values.title, taskId: id, eligible: task.assignees || (task.values.assignee ? [task.values.assignee] : []), draft: true, priority: priorityOf(task.values) }).open();
  }

  async request(request) {
    if (!this.active || !request || typeof request !== "object") throw new Error("Provide a JSON request to an enabled Decisions plugin.");
    if (request.operation === "decision.query") return provider(this.app)?.list("decision") || [];
    const api = await freshIdentity(this.app); const actor = api.getActor();
    if (request.operation === "decision.propose") {
      const id = newId(); const input = request.values || {};
      const task = input.taskId ? api.get("task", input.taskId) : null;
      const values = { options: [{ id: "yes", label: t("Yes") }, { id: "no", label: t("No") }], mode: "single", allowOther: true, eligible: task?.assignees || [], quorum: 1, closesAt: "", outcome: "", rationale: "", taskId: "", priority: "none", ...input, status: "draft" };
      await api.mutate("decision", id, values);
      try { await this.saveReference(id); }
      catch (error) { throw new Error(t("The draft was saved, but its note could not be created: {message}. Find it under Browse decisions; do not create a duplicate.", { message: errorMessage(error) })); }
      return api.get("decision", id);
    }
    const decision = api.get("decision", request.id);
    if (!decision || decision.values.owner !== actor || hasConflicts(decision)) throw new Error("Only the decision owner can perform this action on a conflict-free record.");
    if (!Array.isArray(request.expectedHeads) || JSON.stringify([...request.expectedHeads].sort()) !== JSON.stringify([...decision.heads].sort())) throw new Error("Provide the current decision expectedHeads after reviewing it.");
    if (request.operation === "decision.open") return api.mutate("decision", request.id, { status: "open" }, { expectedHeads: request.expectedHeads });
    if (request.operation === "decision.conclude") return api.mutate("decision", request.id, { status: "closed", outcome: request.outcome, rationale: request.rationale || "" }, { expectedHeads: request.expectedHeads });
    if (request.operation === "decision.apply") {
      if (request.confirmed !== true || decision.values.status !== "closed" || !decision.values.outcome || !decision.values.taskId) throw new Error("Explicit confirmation, a recorded closed outcome and a linked task are required.");
      if (!request.patch || Object.keys(request.patch).some(key => !["status", "assignee", "assignees"].includes(key)) || !Array.isArray(request.expectedTaskHeads)) throw new Error("Supply only the reviewed task status/people patch and current expectedTaskHeads.");
      const beforeWrite = () => {
        if (!this.active || requireIdentity(this.app, actor) !== api) throw new Error("Decision or Identity provider changed before application.");
        const current = api.get("decision", decision.id);
        if (!current || hasConflicts(current) || current.values.owner !== actor || current.values.status !== "closed"
          || JSON.stringify([...current.heads].sort()) !== JSON.stringify([...decision.heads].sort())) throw new Error("Decision changed before task application. Review the current outcome again.");
      };
      const intent = await api.workspace.audit({ action: "apply-decision-intent", actor, decisionId: decision.id, taskId: decision.values.taskId, outcome: decision.values.outcome, patch: request.patch });
      beforeWrite();
      const task = await api.mutate("task", decision.values.taskId, request.patch, { expectedHeads: request.expectedTaskHeads, beforeWrite });
      await api.workspace.audit({ action: "apply-decision-completed", actor, intent, decisionId: decision.id, taskId: decision.values.taskId });
      return task;
    }
    throw new Error("Unknown Decisions request operation.");
  }

  // Dispose the threads of the previous Comments instance first, then remount every rendered decision.
  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    for (const renderer of [...this.renderers]) renderer.mountDiscussion(true);
  }

  // Decision comments always open inline under a decision card: the caller's card or row
  // (the shared module reuses a section already rendered there), a visible rendered decision
  // block, or else the decision dialog with its thread expanded. Never a separate comment card.
  openDiscussion(id, { anchor = null } = {}) {
    if (!this.active || !provider(this.app)?.get("decision", id)) throw new Error("Decision unavailable.");
    const comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    const shown = child => child.id === id && child.alive && child.root?.isConnected !== false
      && (typeof child.root?.isShown !== "function" || child.root.isShown());
    const renderer = [...this.renderers].find(shown);
    if (anchor) {
      this.commentDrafts ||= new Map();
      try {
        return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.commentDrafts, topicKind: "decision", topicId: id, sourcePath: renderer?.sourcePath || "" });
      } catch (_) { /* No usable inline host at the anchor; fall through to the decision itself. */ }
    }
    if (renderer?.discussionCleanup?.open) {
      renderer.discussionCleanup.open({ scroll: true });
      return true;
    }
    return this.openDecision(id, { discussion: true });
  }

  openDecision(id, options = {}) {
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    new DecisionModal(this, blockId(JSON.stringify({ id })), { discussion: options?.discussion === true }).open();
    return true;
  }

  async copy(text) {
    if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable. Select and copy the reference manually.");
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  }

  // Explicit-action errors go to the caller's inline status line. A Notice is only the
  // fallback for commands with no view (or a view that closed during the action).
  async guard(action, feedback = null) {
    report(feedback, "");
    try { return await action(); } catch (error) {
      if (feedback && feedback.isConnected !== false) report(feedback, errorMessage(error), "error");
      else notifyError(error);
      return false;
    }
  }

  onunload() {
    this.active = false;
    this.api = undefined;
    for (const modal of [...this.modals]) modal.close();
    for (const renderer of [...this.renderers]) renderer.unload();
  }
};
