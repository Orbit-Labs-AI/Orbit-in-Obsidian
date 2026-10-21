"use strict";

const { Plugin, Modal, Component, MarkdownView, MarkdownRenderer, MarkdownRenderChild, Notice, EditorSuggest, TFile, setIcon } = require("obsidian");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { STORE, lineContext, safePath, archivedPath } = require("../../orbit-collab-core/markdown");
const { newId, validLogin, parseDecisionBlock, tallyDecision } = require("./core");
// The two-step red delete of the comment threads, so deleting a decision looks and behaves the same.
const { deleteButton } = require("../../orbit-collab-core/discussion");
// Review decisions: the page each one reviews, its state and steps, and the review trajectory.
const { openTrajectory, reviewsByDecision, reviewSteps, stateChip, roundChip, relativeTime, VERDICT_STEPS } = require("../../orbit-collab-core/trajectory");

const BALLOT_FIELDS = new Set(["decisionId", "choices", "otherText", "withdrawn"]);
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
// Pickers list "no priority" first, then the most urgent.
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const PRIORITY_LABELS = { none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "blue" };
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const STATUS_LABELS = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const PERMISSION_LABELS = { team: "Team", participants: "Participants and editors", owner: "Owner only" };
const PRESETS = {
  yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] },
  abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] },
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

// Kit text button with an optional lucide icon; mods: primary, quiet, danger, small. `setLabel` keeps the icon.
function kitButton(parent, label, action, { icon = "", mods = [] } = {}) {
  const node = element(parent, "button", undefined, ["orbit-ui-btn", ...mods.map(mod => `mod-${mod}`)].join(" "));
  node.type = "button";
  if (icon && typeof setIcon === "function") setIcon(element(node, "span", undefined, "orbit-decisions-glyph"), icon);
  node.labelEl = element(node, "span", t(label), "orbit-decisions-button-label");
  if (action) node.addEventListener("click", action);
  return node;
}

function setLabel(node, text) {
  if (node.labelEl) node.labelEl.textContent = text; else node.textContent = text;
}

function chip(parent, text, tone = "gray", className = "") {
  const node = element(parent, "span", text, `orbit-ui-chip${className ? ` ${className}` : ""}`);
  node.dataset.tone = tone;
  return node;
}

// Kit field: muted label, the control, then optional help.
function field(parent, title, description, tag = "input") {
  const label = element(parent, "label", undefined, "orbit-ui-field orbit-decisions-field");
  element(label, "span", t(title), "orbit-ui-field-label");
  // Obsidian's dropdown class draws the chevron on selects.
  const control = element(label, tag, undefined, tag === "select" ? "dropdown" : undefined);
  if (description) element(label, "span", t(description), "orbit-ui-field-help");
  return control;
}

// One collapsed kit section for rarely needed tools.
function advancedSection(parent, title = "More") {
  const section = element(parent, "details", undefined, "orbit-ui-section orbit-decisions-advanced");
  const summary = element(section, "summary", undefined, "orbit-ui-section-header");
  element(summary, "span", t(title), "orbit-ui-section-title");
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

// Icon-only controls carry the accessible name, which Obsidian also shows as the tooltip. Containers never get
// aria-label, because Obsidian shows aria-label as a hover tooltip.
function iconButton(parent, icon, label, action, className = "") {
  const node = element(parent, "button", undefined, `orbit-ui-icon-btn mod-small orbit-decisions-icon ${className}`.trim());
  node.type = "button";
  node.setAttribute("aria-label", t(label));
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

// Avatar plus display name.
function person(parent, api, login) {
  const node = element(parent, "span", undefined, "orbit-decisions-person");
  api?.renderPerson?.(node, login);
  element(node, "span", personName(api, login), "orbit-decisions-person-name");
  return node;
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

function dateLabel(value, withTime = true) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value || "");
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try { return date.toLocaleString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), ...year }); }
  catch (_) { return date.toLocaleString(); }
}

// Draft / Voting / Closed (草稿 / 投票中 / 已结束). A vote past its deadline reads "Deadline reached" until its owner ends it.
function decisionState(values, { stale = false, conflict = false, closed = false } = {}) {
  if (stale) return { state: "unavailable", label: "Unavailable", tone: "gray" };
  if (conflict) return { state: "unavailable", label: "Conflict", tone: "red" };
  if (values.status === "draft") return { state: "draft", label: "Draft", tone: "gray" };
  if (values.status === "closed") return { state: "closed", label: "Closed", tone: "green" };
  return closed ? { state: "closed", label: "Deadline reached", tone: "orange" } : { state: "open", label: "Voting", tone: "accent" };
}

// Identity keeps deletion receipts; a purged decision reads "deleted" rather than "not found".
function purgedDecision(app, id) {
  try { return Boolean(app.plugins?.plugins?.["orbit-identity"]?.journal?.purged?.has?.(`decision/${id}`)); } catch (_) { return false; }
}

// The ballots and discussion comments that a purge removes together with the decision.
function cascadeCounts(api, id) {
  try {
    const ballots = api.list("ballot").filter(ballot => ballot.values.decisionId === id || ballot.id.startsWith(`${id}--`)).length;
    const comments = api.list("comment"), ids = new Set(comments.filter(comment => comment.values.decisionId === id).map(comment => comment.id));
    for (let grew = true; grew;) {
      grew = false;
      for (const comment of comments) if (!ids.has(comment.id) && ids.has(comment.values.parentId)) { ids.add(comment.id); grew = true; }
    }
    return { ballots, comments: ids.size };
  } catch (_) { return { ballots: 0, comments: 0 }; }
}

// The armed delete text: what leaves every view with the decision, and that the deletion can be undone.
function armedText({ ballots, comments }) {
  const parts = [
    ballots ? t(ballots === 1 ? "1 ballot" : "{count} ballots", { count: ballots }) : "",
    comments ? t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) : "",
  ].filter(Boolean);
  return parts.length ? t("Click again to remove this decision with its {items} from every view. You can restore it.", { items: parts.join(t(" and ")) })
    : t("Click again to remove this decision from every view. You can restore it.");
}

// "Archived · Alice 3 days ago": who archived the decision and when.
function archivedText(api, archived) {
  return t("Archived · {name} {time}", { name: personName(api, archived?.actor), time: relativeTime(Date.parse(archived?.at || "")) });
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

const REFERENCE_HEADING = "# Decision proposal";
// A reference note may go to the trash only while it holds nothing but its properties, the generated heading and the block.
function generatedReference(text, id) {
  const body = String(text || "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "").trim();
  return body.replace(/\s+/g, " ") === `${REFERENCE_HEADING}\n\n${decisionBlock(id)}`.replace(/\s+/g, " ");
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
  const key = JSON.stringify([tasks, selected, language()]);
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

// A decision block inside an archived note (Archive segment or Obsidian's Excluded files) stays inert: one muted card with
// the question as plain text, no ballot, owner actions or discussion. The live decision itself is unchanged.
function renderArchivedBlock(container, decision) {
  const root = element(container, "section", undefined, "orbit-ui-card is-muted orbit-decisions-card");
  root.dataset.state = "archived";
  const header = element(root, "div", undefined, "orbit-ui-card-header");
  chip(header, t("Archived"), "gray", "orbit-decisions-status").dataset.state = "archived";
  const heading = element(header, "div", undefined, "orbit-ui-card-heading");
  element(heading, "div", decision?.values.title || t("Decision"), "orbit-ui-card-title orbit-decisions-question");
  element(heading, "div", t("This note is archived. Its decision block is read-only here: no voting, owner actions or comments."), "orbit-ui-meta");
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
      element(row, "span", `@${personName(api, variant.actor)} · ${variant.at}`, "orbit-ui-field-help");
      element(row, "pre", ["decisionId", "taskId"].includes(name) ? t("Reference differs; review the original record.") : typeof variant.value === "string" ? variant.value : JSON.stringify(variant.value));
    }
  }
}

// The decision view used by the dialog: hero, a main column (outcome, context, ballot, results, discussion, More) and a
// properties panel, with owner actions in a sticky footer. Note blocks use the compact DecisionCardChild instead.
class DecisionRenderChild extends MarkdownRenderChild {
  // `dialog` marks the instance a decision dialog hosts; `close` closes that dialog (after deletion, or to open the note).
  constructor(containerEl, plugin, id, sourcePath = "", { dialog = false, close = null } = {}) {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.dialog = dialog;
    this.closeDialog = close;
    this.drafts = new Map();
    this.discussionDrafts = new Map();
    this.busy = false;
    this.alive = false;
    this.concluding = null;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      this.root?.remove();
    });
    this.buildShell();
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-language:changed", "orbit-reviews:changed", "layout-change"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, () => this.refresh()));
    }
    // A review decision shows its page's state, which changes with the page's front matter.
    const cache = this.plugin.app.metadataCache;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { if (this.review && file?.path === this.review.path) this.refresh(); }));
    this.refresh();
    // The document button appears once the decision's note is known.
    void Promise.resolve(this.plugin.locate?.(this.id)).then(found => {
      this.documentPath = found || null;
      if (this.alive && this.documentButton) this.documentButton.hidden = !found;
    }).catch(() => {});
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    const root = this.root = element(this.containerEl, "section", undefined, "orbit-decisions-view");
    // Named by the visible question; a container aria-label would become a hover tooltip.
    root.setAttribute("aria-labelledby", this.titleId);
    const hero = element(root, "header", undefined, "orbit-ui-modal-hero orbit-decisions-hero");
    this.titleEl = element(hero, "div", t("Loading decision"), "orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "2");
    const chips = element(hero, "div", undefined, "orbit-decisions-chips");
    this.statusEl = chip(chips, "", "gray", "orbit-decisions-status");
    this.archivedChip = chip(chips, t("Archived"), "gray", "orbit-decisions-archived-chip");
    this.reviewChip = chip(chips, t("Page review"), "cyan", "orbit-decisions-review-chip");
    this.deadlineEl = chip(chips, "", "gray", "orbit-decisions-deadline");
    this.priorityEl = chip(chips, "", "gray", "orbit-decisions-priority");
    this.deadlineEl.hidden = this.priorityEl.hidden = this.archivedChip.hidden = this.reviewChip.hidden = true;
    this.metaEl = element(hero, "div", undefined, "orbit-ui-meta orbit-decisions-meta");
    // Archived: one muted line naming who archived it and when; the dialog below is read-only.
    this.archivedEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-archived-banner");
    this.archivedEl.setAttribute("role", "status"); this.archivedEl.hidden = true;
    this.bannerEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-banner");
    this.bannerEl.dataset.tone = "warning";
    this.bannerEl.setAttribute("role", "status");
    const layout = element(root, "div", undefined, "orbit-decisions-layout");
    this.content = element(layout, "div", undefined, "orbit-decisions-main");
    this.sideEl = element(layout, "aside", undefined, "orbit-decisions-side");
    // A review decision: the reviewed page with its state, the steps its options do not cover, and its trajectory.
    this.reviewEl = element(this.content, "section", undefined, "orbit-decisions-review");
    this.reviewEl.hidden = true;
    this.reviewBody = element(this.reviewEl, "div", undefined, "orbit-decisions-review-body");
    this.reviewStatus = feedbackLine(this.reviewEl);
    this.outcomeEl = element(this.content, "div", undefined, "orbit-decisions-outcome");
    this.contextEl = element(this.content, "section", undefined, "orbit-decisions-context");
    this.ballotEl = element(this.content, "section", undefined, "orbit-decisions-ballot");
    this.tallyEl = element(this.content, "div", undefined, "orbit-decisions-tally");
    this.otherResults = element(this.content, "section", undefined, "orbit-decisions-other-results");
    this.ownerEl = element(this.content, "section", undefined, "orbit-decisions-owner");
    this.ownerEl.hidden = true;
    this.ownerStatus = feedbackLine(this.content);
    const thread = element(this.content, "section", undefined, "orbit-decisions-thread");
    const head = element(thread, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Discussion"), "orbit-ui-modal-section-title");
    this.headerActions = element(head, "div", undefined, "orbit-decisions-section-actions");
    // The thread and composer open inline in the decision view; never a floating or modal card.
    this.discussionEl = element(thread, "div", undefined, "orbit-decisions-discussion");
    this.advanced = advancedSection(this.content);
    const tools = element(this.advanced, "div", undefined, "orbit-decisions-toolbar");
    this.referenceButton = kitButton(tools, "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(this.id));
      report(this.toolStatus, t("Copied decision reference."));
    }, this.toolStatus), { icon: "copy", mods: ["small"] });
    this.referenceButton.title = t("Copy the Markdown decision reference");
    this.refreshButton = kitButton(tools, "Refresh", () => this.plugin.guard(async () => {
      const api = provider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }, this.toolStatus), { icon: "refresh-cw", mods: ["small"] });
    this.taskButton = kitButton(tools, "Open linked task", () => this.plugin.guard(async () => {
      const taskId = provider(this.plugin.app)?.get("decision", this.id)?.values.taskId;
      if (!taskId) throw new Error("This decision has no available task link. Refresh its journal first.");
      const api = boardProvider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Board with API v1 to open the linked task.");
      await api.openTask(taskId);
    }, this.toolStatus), { icon: "list-checks", mods: ["small"] });
    this.toolStatus = feedbackLine(this.advanced);
    this.definitionConflicts = element(this.advanced, "div");
    this.ballotDetails = element(this.advanced, "div");
    this.activityEl = element(this.advanced, "ol", undefined, "orbit-decisions-activity");
    this.factsEl = element(this.sideEl, "dl", undefined, "orbit-ui-props orbit-decisions-facts");
    this.buildFooter(root);
    this.mountDiscussion(true);
  }

  // Footer: delete (owner) and navigation start; the owner's next step ends it.
  buildFooter(root) {
    this.footerEl = element(root, "footer", undefined, "orbit-ui-modal-footer orbit-decisions-footer");
    const start = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    element(this.footerEl, "span", undefined, "orbit-ui-spacer");
    const end = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    this.deleteSlot = element(start, "span", undefined, "orbit-decisions-delete");
    this.renderDeleteButton(t("Click again to delete"));
    // The owner archives a decision (read-only, listed apart) or brings it back.
    this.archiveButton = kitButton(start, "Archive", () => this.plugin.guard(() => this.setArchived(!this.lastDecision?.archived), this.ownerStatus), { icon: "archive", mods: ["quiet"] });
    this.archiveButton.hidden = true;
    this.documentButton = kitButton(start, "Open source", () => this.plugin.guard(async () => {
      if (!await this.plugin.openDocument(this.id)) throw new Error("This decision is not in any note yet.");
      this.closeDialog?.();
    }, this.ownerStatus), { icon: "file-text", mods: ["quiet"] });
    this.documentButton.hidden = !this.documentPath;
    this.applyButton = kitButton(end, "Apply to task", () => new ApplyOutcomeModal(this.plugin, this.id).open(), { icon: "list-checks" });
    this.reviseButton = kitButton(end, "Edit outcome", () => this.openOutcomeForm("outcome"));
    this.closeButton = kitButton(end, "Start voting", () => {
      if (this.lastDecision?.values.status === "open") { this.openOutcomeForm("conclude"); return; }
      void this.plugin.guard(() => this.saveOwner("open"), this.ownerStatus);
    }, { mods: ["primary"] });
  }

  // The shared two-step delete (discussion.js). Its armed text names what goes with the decision, so it is
  // rebuilt when those counts change, never while armed.
  renderDeleteButton(label) {
    if (this.deleteButton && (this.deleteLabel === label || this.deleteButton.classList.contains("is-armed"))) return;
    this.deleteLabel = label;
    this.deleteSlot.replaceChildren();
    this.deleteButton = deleteButton(this.deleteSlot, label, () => this.plugin.guard(() => this.deleteDecision(), this.ownerStatus));
  }

  // The outcome form opens inline and scrolls fully into view, its confirm button included.
  openOutcomeForm(mode) {
    this.concluding = mode;
    this.refresh();
    this.outcomeInput?.focus?.({ preventScroll: true });
    this.ownerEl?.scrollIntoView?.({ block: "nearest" });
  }

  // Cmd/Ctrl+Enter in the dialog: confirm the open outcome form, else the footer's primary step.
  runPrimary() {
    const active = this.root?.ownerDocument?.activeElement;
    if (active?.closest?.(".orbit-discussion")) return;
    if (active === this.otherInput) { if (!this.saveButton.disabled) this.saveButton.click(); return; }
    const target = this.concluding ? this.ownerSaveButton : [this.applyButton, this.closeButton].find(node => node && !node.hidden && node.classList.contains("mod-primary"));
    if (target && !target.hidden && !target.disabled) target.click();
  }

  focusBallot() {
    const first = [...(this.optionElements?.values() || [])].map(view => view.control).find(control => !control.disabled);
    first?.focus?.();
    this.ballotEl?.scrollIntoView?.({ block: "nearest" });
  }

  // Orbit Comments renders the thread. Without it the dialog shows one muted line; `force` remounts after a new or
  // unloading Comments instance, whose predecessor's threads are gone.
  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) {
      element(this.discussionEl, "p", t(COMMENTS_MISSING), "orbit-decisions-comments-missing");
      return;
    }
    // Open, but folded to the latest comment behind a one-line summary.
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refresh(), initiallyOpen: true,
      collapsed: true, peek: 1, foldStyle: "summary",
    });
    // The count toggle joins the section header; the component keeps its handler and cleanup.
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
        Object.assign(this, { definitionKey: null, definitionConflictRevision: null, outcomeInput: null, outcomeOptions: null, factCells: null, outcomeKey: null, contextKey: null, metaKey: null, deleteButton: null, deleteLabel: null, reviewKey: null });
        this.buildShell();
        this.advanced.open = advancedOpen;
      }
      this.refreshState();
    } catch (error) {
      this.canEdit = false;
      this.canManage = false;
      this.bannerEl.hidden = false;
      this.bannerEl.dataset.tone = "error";
      this.bannerEl.textContent = t("Read-only: {message} Use More > Refresh after repairing the journal.", { message: errorMessage(error) });
      this.statusEl.textContent = t("Unavailable");
      this.root.dataset.state = "unavailable";
      this.statusEl.dataset.state = "unavailable";
      this.statusEl.dataset.tone = "gray";
      // Reading the thread and navigating stay possible; their own components guard writes.
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.documentButton, this.discussionCleanup?.toggle];
      for (const control of this.root.querySelectorAll("button, input, textarea, select")) {
        if (!keep.includes(control)) control.disabled = true;
      }
    }
  }

  refreshState() {
    const app = this.plugin.app, api = provider(app);
    const liveDecision = api?.get("decision", this.id);
    const decision = liveDecision || this.lastDecision;
    const stale = !api || !liveDecision;
    const diagnostics = api?.errors() || [];
    const deleted = Boolean(api) && !liveDecision && purgedDecision(app, this.id);
    // Keep the last actor's draft visible (but disabled) through provider reloads.
    this.actor = api ? api.getActor() || null : this.actor || null;
    this.canEdit = false;
    this.canManage = false;
    this.taskButton.hidden = !decision?.values.taskId;
    this.taskButton.title = t(boardProvider(app) ? "Open in Orbit Board" : "Requires Orbit Board with API v1");
    this.content.hidden = this.sideEl.hidden = !decision;
    renderMarkdown(this, this.titleEl, decision?.values.title || t(deleted ? "This decision was deleted." : "Decision unavailable"), app, this.sourcePath);
    this.mountDiscussion();
    this.discussionCleanup?.refresh?.();
    this.root.dataset.priority = "none";
    this.root.dataset.state = "unavailable";
    this.priorityEl.hidden = this.deadlineEl.hidden = true;
    this.bannerEl.hidden = false;
    this.bannerEl.dataset.tone = "warning";
    if (!api) {
      this.bannerEl.textContent = t("Read-only: enable Orbit Identity with API v1 and refresh its Git identity, then use Refresh here. Any displayed results are a previous snapshot.");
    } else if (!liveDecision) {
      this.bannerEl.textContent = t(deleted ? "This decision was deleted." : "Decision not found. Sync the shared Agent/collaboration/events/ files with your usual Git workflow, then use Refresh. No replacement is created automatically.");
    } else if (diagnostics.length) {
      this.bannerEl.textContent = t("Read-only: the identity journal reports {count} diagnostic(s). Repair the original event files and refresh Orbit Identity. Do not delete history to silence errors.", { count: diagnostics.length });
    } else if (hasConflicts(decision)) {
      this.bannerEl.textContent = t("Read-only: this decision has unresolved conflicts. Resolve them in the journal before voting; definitions cannot be edited here.");
    } else {
      this.bannerEl.hidden = true;
    }
    if (!decision) {
      this.statusEl.textContent = t("Unavailable");
      this.statusEl.dataset.state = "unavailable";
      this.footerEl.hidden = true;
      return;
    }
    this.footerEl.hidden = false;
    this.lastDecision = decision;
    this.decisionRevision = revision(decision);
    const values = decision.values;
    const conflict = hasConflicts(decision);
    const tally = !stale && !conflict ? tallyDecision(decision, api.list("ballot")) :
      { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true };
    const state = decisionState(values, { stale, conflict, closed: tally.closed });
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.state = state.state;
    this.statusEl.dataset.tone = state.tone;
    this.root.dataset.state = state.state;
    const priority = priorityOf(values);
    this.root.dataset.priority = priority;
    this.priorityEl.textContent = priority === "none" ? "" : t(PRIORITY_LABELS[priority]);
    this.priorityEl.dataset.tone = PRIORITY_TONES[priority] || "gray";
    this.priorityEl.hidden = priority === "none" || values.status === "closed";
    if (values.closesAt) {
      const past = Date.parse(values.closesAt) <= Date.now();
      this.deadlineEl.textContent = t(past ? "Ended {date}" : "Closes {date}", { date: dateLabel(values.closesAt) });
      this.deadlineEl.dataset.tone = past && values.status === "open" ? "orange" : "gray";
      this.deadlineEl.hidden = values.status === "closed";
    }
    const allowed = !values.eligible?.length || values.eligible.includes(this.actor);
    const writable = !stale && !conflict && !diagnostics.length && Boolean(this.actor);
    // An archived decision is read-only: results, votes and the discussion stay; only its owner may unarchive it.
    const archived = Boolean(decision.archived);
    this.archived = archived;
    this.root.dataset.archived = String(archived);
    this.archivedChip.hidden = !archived;
    this.archivedEl.hidden = !archived;
    if (archived) this.archivedEl.textContent = archivedText(api, decision.archived);
    this.canEdit = writable && allowed && !tally.closed && !this.busy && !archived;
    this.canManage = writable && values.owner === this.actor && !this.busy && !archived;
    this.canArchive = writable && values.owner === this.actor && !this.busy && typeof api?.archive === "function";
    // A review decision follows its page: options perform review steps, owner steps move to the page.
    this.review = !stale ? reviewsByDecision(app).get(this.id) || null : null;
    this.reviewWritable = writable && !archived && !this.busy;
    this.renderReview(this.review);
    this.renderMeta(values, api, decision);
    this.renderFacts(values, api, stale || conflict);
    if (this.definitionConflictRevision !== this.decisionRevision) {
      showConflicts(this.definitionConflicts, decision, api);
      this.definitionConflictRevision = this.decisionRevision;
      this.renderActivity(decision, api);
    }
    this.renderOutcome(values);
    this.renderTally(values, tally, stale || conflict, api);
    const own = this.actor && api ? api.get("ballot", `${this.id}--${this.actor}`) : null;
    this.ownRevision = revision(own);
    this.updateDraft(own);
    if (Array.isArray(values.options) && values.options.length >= 2) this.ensureBallot(values);
    if (this.ballotHeading) this.updateBallot(values, tally, own, { stale, conflict, allowed, diagnostics });
    this.renderOther(tally);
    this.updateOwner(values, api, stale || conflict, tally);
    this.scheduleDeadline(values.closesAt, values.status);
  }

  // The reviewed page: name (opens it), review state and round, the steps the options do not cover (a revision report,
  // reopening), and the trajectory. Rebuilt only when the page's review changes, so its status line survives refreshes.
  renderReview(review) {
    this.reviewChip.hidden = !review;
    this.reviewEl.hidden = !review;
    const key = JSON.stringify([review, this.reviewWritable, language()]);
    if (this.reviewKey === key) return;
    this.reviewKey = key;
    this.reviewBody.replaceChildren();
    if (!review) return;
    const app = this.plugin.app;
    element(this.reviewBody, "h3", t("Reviewed page"), "orbit-ui-modal-section-title");
    const row = element(this.reviewBody, "div", undefined, "orbit-decisions-review-row");
    const page = element(row, "button", undefined, "orbit-decisions-review-page");
    page.type = "button";
    if (typeof setIcon === "function") setIcon(element(page, "span", undefined, "orbit-decisions-glyph"), "file-text");
    element(page, "span", review.title, "orbit-decisions-review-title");
    page.title = review.path;
    page.addEventListener("click", () => this.plugin.guard(async () => { await this.plugin.openPage(review.path); this.closeDialog?.(); }, this.reviewStatus));
    stateChip(row, review.state); roundChip(row, review.round);
    element(row, "span", undefined, "orbit-ui-spacer");
    const steps = this.reviewWritable ? review.next.filter(to => !Object.values(VERDICT_STEPS).includes(to)) : [];
    reviewSteps(row, review, { app, steps, report: (text, tone) => report(this.reviewStatus, text, tone === "error" ? "error" : "success"), onDone: () => this.refresh() });
    kitButton(row, "Review trajectory", () => this.plugin.guard(() => openTrajectory(app, review.path), this.reviewStatus), { icon: "git-graph", mods: ["quiet", "small"] });
  }

  // Archive or unarchive the owner's decision; an archived one is read-only and listed apart.
  async setArchived(archive) {
    if (!this.canArchive || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || decision.values.owner !== actor) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (archive) await api.archive("decision", this.id, { expectedHeads: decision.heads });
      else await api.unarchive("decision", this.id);
      report(this.ownerStatus, t(archive ? "Archived. Votes, results and the discussion stay readable." : "Unarchived. Voting and comments are available again."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Who proposed it and when.
  renderMeta(values, api, decision) {
    const key = JSON.stringify([values.owner, decision.history?.[0]?.at, language()]);
    if (this.metaKey === key) return;
    this.metaKey = key;
    this.metaEl.replaceChildren();
    if (values.owner) {
      api?.renderPerson?.(this.metaEl, values.owner);
      element(this.metaEl, "span", t("Proposed by {name}", { name: personName(api, values.owner) }), "orbit-ui-meta-plain");
    }
    const created = decision.history?.[0]?.at;
    if (created) element(this.metaEl, "span", dateLabel(created, false));
  }

  // Properties panel: plain values for everyone; the owner edits priority, linked task and permission in place.
  renderFacts(values, api, unavailable) {
    if (!this.factCells) {
      this.factCells = {};
      for (const [key, label] of [["owner", "Owner"], ["mode", "Voting mode"], ["eligible", "Eligible voters"], ["quorum", "Quorum"], ["deadline", "Deadline"],
        ["priority", "Priority"], ["taskId", "Linked task"], ["permission", "Permission"]]) {
        element(this.factsEl, "dt", t(label));
        const cell = element(this.factsEl, "dd");
        this.factCells[key] = { cell, text: element(cell, "span", "", "orbit-decisions-fact") };
      }
      const pick = (key, build) => {
        const control = element(this.factCells[key].cell, "select", undefined, "dropdown orbit-decisions-prop-select");
        control.setAttribute("aria-label", t({ priority: "Priority", taskId: "Linked task", permission: "Permission" }[key]));
        build(control);
        control.addEventListener("change", () => this.plugin.guard(() => this.saveOwnerField(key, control.value), this.ownerStatus));
        return control;
      };
      this.priorityInput = pick("priority", control => { for (const value of PRIORITY_ORDER) option(control, value, t(PRIORITY_LABELS[value])); });
      this.taskInput = pick("taskId", () => {});
      this.permissionInput = pick("permission", control => { for (const [value, label] of Object.entries(PERMISSION_LABELS)) option(control, value, t(label)); });
    }
    // An archived decision shows plain values, even to its owner.
    const cells = this.factCells, owner = Boolean(this.actor) && values.owner === this.actor && !this.archived;
    const setText = (key, text) => { cells[key].text.textContent = text; };
    cells.owner.text.replaceChildren();
    if (values.owner) person(cells.owner.text, api, values.owner); else setText("owner", t("Unknown"));
    setText("mode", t(values.mode === "multiple" ? "Multiple choices" : "Single choice") + (values.allowOther ? t(" · Other allowed") : ""));
    cells.eligible.text.replaceChildren();
    if (values.eligible?.length) for (const login of values.eligible) api?.renderPerson?.(cells.eligible.text, login);
    else setText("eligible", t("All identified members"));
    setText("quorum", values.quorum ? t("{count} voters", { count: values.quorum }) : t("No minimum"));
    setText("deadline", values.closesAt ? dateLabel(values.closesAt) : t("No deadline"));
    const linked = values.taskId ? tasksFor(api).find(task => task.id === values.taskId)?.title || t("Linked task unavailable") : t("None");
    setText("priority", t(PRIORITY_LABELS[priorityOf(values)]));
    setText("taskId", linked);
    setText("permission", t(PERMISSION_LABELS[values.permission || "team"] || "Unavailable"));
    for (const [key, control] of [["priority", this.priorityInput], ["taskId", this.taskInput], ["permission", this.permissionInput]]) {
      cells[key].text.hidden = owner;
      control.hidden = !owner;
      control.disabled = !this.canManage || unavailable;
    }
    if (owner) {
      fillTasks(this.taskInput, tasksFor(api), values.taskId || "");
      const active = this.root.ownerDocument?.activeElement;
      if (active !== this.priorityInput) this.priorityInput.value = priorityOf(values);
      if (active !== this.permissionInput) this.permissionInput.value = values.permission || "team";
    }
  }

  // The recorded outcome is a green card; the rationale shows inside it once closed, else as context above the ballot.
  renderOutcome(values) {
    const selected = values.options?.find((item) => item.id === values.outcome);
    const outcomeKey = JSON.stringify([values.outcome, values.rationale, selected?.label, language()]);
    if (this.outcomeKey !== outcomeKey) {
      this.outcomeKey = outcomeKey;
      clearMarkdown(this, this.outcomeEl);
      this.outcomeEl.replaceChildren();
      if (values.outcome) {
        const head = element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-head");
        if (typeof setIcon === "function") setIcon(element(head, "span", undefined, "orbit-decisions-glyph"), "check-circle-2");
        element(head, "strong", t("Outcome"));
        renderMarkdown(this, element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-label"), selected?.label || t(values.outcome === "other" ? "Other" : "Unavailable outcome"), this.plugin.app, this.sourcePath);
        if (values.rationale) renderMarkdown(this, element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-rationale"), values.rationale, this.plugin.app, this.sourcePath);
      }
    }
    this.outcomeEl.hidden = !values.outcome;
    const contextKey = JSON.stringify([values.outcome ? "" : values.rationale, language()]);
    if (this.contextKey !== contextKey) {
      this.contextKey = contextKey;
      clearMarkdown(this, this.contextEl);
      this.contextEl.replaceChildren();
      if (values.rationale && !values.outcome) {
        element(this.contextEl, "h3", t("Context"), "orbit-ui-modal-section-title");
        renderMarkdown(this, element(this.contextEl, "div", undefined, "orbit-ui-markdown"), values.rationale, this.plugin.app, this.sourcePath);
      }
    }
    this.contextEl.hidden = !values.rationale || Boolean(values.outcome);
  }

  // Quorum progress: counted voters against the quorum and the eligible total.
  renderTally(values, tally, unavailable, api) {
    this.tallyEl.replaceChildren();
    // A draft has no votes yet; its progress line would only be noise.
    this.tallyEl.hidden = values.status === "draft";
    if (unavailable) { element(this.tallyEl, "span", t("Tally unavailable"), "orbit-decisions-tally-text"); return; }
    const total = values.eligible?.length || 0;
    const line = element(this.tallyEl, "div", undefined, "orbit-decisions-tally-line");
    element(line, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }), "orbit-decisions-tally-text");
    if (values.quorum) {
      element(line, "span", t("Quorum: {count}", { count: values.quorum }), "orbit-decisions-tally-text");
      chip(line, t(tally.quorumMet ? "Met" : "Not met"), tally.quorumMet ? "green" : "gray");
    }
    const withdrawn = api.list("ballot").filter(ballot => (ballot.values.decisionId === this.id || ballot.id.startsWith(`${this.id}--`)) && ballot.values.withdrawn && !hasConflicts(ballot)).length;
    const excluded = Math.max(0, tally.excluded - withdrawn);
    if (excluded) element(line, "span", t("{count} not counted; review More", { count: excluded }), "orbit-decisions-tally-text is-warning");
    const bar = element(this.tallyEl, "div", undefined, "orbit-decisions-progress");
    bar.setAttribute("aria-hidden", "true");
    const goal = Math.max(values.quorum || 0, total, 1);
    element(bar, "span", undefined, "orbit-decisions-progress-fill").style.width = `${Math.min(100, Math.round(tally.voters / goal * 100))}%`;
  }

  // History of the definition: created, voting started, ended, outcome recorded, settings changed.
  renderActivity(decision, api) {
    this.activityEl.replaceChildren();
    const events = decision.history || [];
    if (!events.length) return;
    element(this.activityEl, "li", t("Activity"), "orbit-decisions-activity-title");
    for (const [index, event] of events.entries()) {
      const fields = Object.keys(event.patch || {});
      const text = !index ? "Created the decision" : event.patch?.status === "open" ? "Started voting" : event.patch?.status === "closed" ? (fields.includes("outcome") ? "Ended voting and recorded the outcome" : "Ended voting")
        : fields.includes("outcome") ? "Recorded the outcome" : "Changed the settings";
      const row = element(this.activityEl, "li", undefined, "orbit-decisions-activity-row");
      api?.renderPerson?.(row, event.actor);
      element(row, "span", `${personName(api, event.actor)} · ${t(text)}`);
      element(row, "time", dateLabel(event.at), "orbit-decisions-activity-time");
    }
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
        choices: new Set(own?.values.withdrawn ? [] : own?.values.choices || []),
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

  // Option cards: radio or checkbox semantics, a large hit area, live counts and a thin result bar.
  ensureBallot(values) {
    const key = JSON.stringify([values.options, values.allowOther, values.mode, language()]);
    if (this.definitionKey === key) return;
    this.definitionKey = key;
    clearMarkdown(this, this.ballotEl);
    this.ballotEl.replaceChildren();
    this.ballotDetails.replaceChildren();
    const header = element(this.ballotEl, "div", undefined, "orbit-decisions-section-header");
    this.ballotHeading = element(header, "h3", t("Options"), "orbit-ui-modal-section-title");
    this.ballotHeading.id = uniqueId("orbit-decision-ballot");
    this.ballotHelp = element(header, "span", "", "orbit-decisions-ballot-help");
    const single = values.mode !== "multiple";
    const grid = element(this.ballotEl, "div", undefined, "orbit-decisions-options");
    grid.setAttribute("role", single ? "radiogroup" : "group");
    grid.setAttribute("aria-labelledby", this.ballotHeading.id);
    // Arrow keys move between options, like a native radio group.
    grid.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      const controls = [...this.optionElements.values()].map(view => view.control);
      const index = controls.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      controls[(index + (event.key === "ArrowDown" ? 1 : controls.length - 1)) % controls.length].focus();
    });
    this.optionElements = new Map();
    const options = [...values.options, ...(values.allowOther ? [{ id: "other", label: t("Other") }] : [])];
    for (const item of options) {
      const control = button(grid, "", () => this.choose(item.id, values), "orbit-decisions-option");
      control.setAttribute("role", single ? "radio" : "checkbox");
      element(control, "span", undefined, "orbit-decisions-option-mark");
      const label = element(control, "div", undefined, "orbit-decisions-option-label");
      // The option button owns interaction; rendered links must not nest active controls.
      // Its name comes from the visible label, so no duplicate hover tooltip appears.
      label.id = uniqueId("orbit-decision-option");
      label.setAttribute("inert", "");
      control.setAttribute("aria-labelledby", label.id);
      renderMarkdown(this, label, item.label, this.plugin.app, this.sourcePath);
      const stats = element(control, "span", undefined, "orbit-decisions-option-stats");
      const voters = element(stats, "span", "", "orbit-decisions-voters");
      const count = element(stats, "span", "0", "orbit-decisions-count");
      const share = element(stats, "span", "", "orbit-decisions-share");
      const bar = element(control, "span", undefined, "orbit-decisions-bar");
      const fill = element(bar, "span", undefined, "orbit-decisions-bar-fill");
      this.optionElements.set(item.id, { control, count, share, fill, voters, label });
    }
    this.otherField = element(this.ballotEl, "div", undefined, "orbit-decisions-other");
    this.otherInput = field(this.otherField, "Your answer", "Shared with your ballot.", "textarea");
    this.otherInput.rows = 3;
    this.otherInput.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.otherText = this.otherInput.value;
      this.draft.dirty = true;
      this.updateDirtyLabel();
    });
    this.otherInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); event.stopPropagation?.(); if (!this.saveButton.disabled) this.saveButton.click(); }
    });
    this.ballotActions = element(this.otherField, "div", undefined, "orbit-decisions-actions");
    this.saveButton = kitButton(this.ballotActions, "Save answer", () => this.plugin.guard(() => this.saveBallot(false), this.ballotStatus), { mods: ["primary", "small"] });
    this.dirtyLabel = element(this.ballotActions, "span", "", "orbit-decisions-draft-status");
    this.dirtyLabel.setAttribute("role", "status");
    const yours = element(this.ballotEl, "div", undefined, "orbit-decisions-your-vote");
    this.ballotSaved = element(yours, "span", "", "orbit-decisions-your-vote-text");
    this.withdrawButton = kitButton(yours, "Withdraw", () => this.plugin.guard(() => this.saveBallot(true), this.ballotStatus), { mods: ["quiet", "small"] });
    this.ballotStatus = feedbackLine(this.ballotEl);
    this.ownConflictEl = element(this.ballotDetails, "div");
    this.ownConflictRevision = undefined;
    this.resolveField = element(this.ballotDetails, "div");
    this.resolveCheck = checkbox(this.resolveField, "I reviewed the conflicts. Explicitly replace every conflicting field with this complete ballot and keep the history.");
    this.resolveCheck.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft.resolve = this.resolveCheck.checked;
      this.refresh();
    });
  }

  // Voting needs no extra confirm: a choice saves at once. "Other" waits for its written answer.
  choose(id, values) {
    if (this.review) return this.plugin.guard(() => this.reviewVerdict(id), this.ballotStatus);
    if (!this.canEdit || !this.draft || this.busy) return;
    const choices = new Set(this.draft.choices);
    if (values.mode === "single") {
      if (choices.size === 1 && choices.has(id) && !(id === "other" && !this.draft.otherText.trim())) return;
      choices.clear(); choices.add(id);
    } else if (choices.has(id)) choices.delete(id);
    else choices.add(id);
    this.draft.choices = choices;
    this.draft.dirty = true;
    if (choices.has("other") && !this.draft.otherText.trim()) {
      this.refresh();
      this.otherInput?.focus();
      return;
    }
    return this.plugin.guard(() => this.saveBallot(!choices.size), this.ballotStatus);
  }

  // A review decision's options approve the page or request changes through the review service, so the page's state,
  // its banner and this decision stay in step (a bare ballot would leave the page behind).
  async reviewVerdict(option) {
    const review = this.review, to = VERDICT_STEPS[option];
    if (!review || !to || !this.reviewWritable || !review.next.includes(to)) return;
    const reviews = provider(this.plugin.app)?.reviews;
    if (reviews?.version !== 1) throw new Error("Update and enable Orbit Identity first.");
    this.busy = true;
    this.refresh();
    try {
      await reviews.transition(review.path, to, { expected: review.state });
      report(this.ballotStatus, t("Now {state}. The page banner is updated.", { state: t(to === "approved" ? "Approved" : "Changes requested") }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  updateDirtyLabel() {
    if (!this.dirtyLabel) return;
    this.dirtyLabel.textContent = this.draft?.dirty ?
      t(this.draft.revision !== this.ownRevision ? "Unsaved answer kept. Your saved ballot changed elsewhere; review it before replacing it." : "Not saved yet") : "";
    this.dirtyLabel.hidden = !this.draft?.dirty || !this.draft?.choices.has("other");
  }

  updateBallot(values, tally, own, state) {
    const multiple = values.mode === "multiple", review = this.review;
    this.ballotHelp.textContent = t(state.stale ? "Provider unavailable. Any local draft is kept in this view." :
      state.conflict || state.diagnostics.length ? "Voting is read-only until the journal is repaired." :
      this.archived ? "This decision is archived. Unarchive it to vote again." :
      review ? review.state === "approved" ? "The page passed review. Reopen the review to change it."
        : !review.canReview ? "Only the page's reviewers give a verdict here." : "Choose Approve or Request changes; the page's review state and banner update too." :
      values.status === "draft" ? values.owner === this.actor ? "Voting has not started. Start it when the options are ready." : "Voting has not started yet." :
      tally.closed ? "Voting has ended." :
      !this.actor ? "Refresh your Git identity in Orbit Identity to cast your own ballot." :
      !state.allowed ? "You are not in this decision's eligible logins. Results remain visible." :
      hasConflicts(own) ? "Your ballot has conflicts. Review More before saving." :
      multiple ? "Multiple choice · each click saves" : "Single choice · a click saves your vote");
    const leading = Math.max(0, ...Object.values(tally.counts || {}));
    for (const [id, view] of this.optionElements) {
      const selected = Boolean(this.draft?.choices.has(id));
      const count = tally.counts[id] || 0;
      view.control.disabled = review ? !this.reviewWritable || !review.next.includes(VERDICT_STEPS[id]) : !this.canEdit;
      view.control.setAttribute("aria-checked", String(selected));
      view.control.classList.toggle("is-selected", selected);
      view.control.classList.toggle("is-leading", count > 0 && count === leading);
      view.control.classList.toggle("is-outcome", values.status === "closed" && values.outcome === id);
      view.count.textContent = state.stale || state.conflict ? "—" : String(count);
      const share = tally.voters ? Math.round(count / tally.voters * 100) : 0;
      view.share.textContent = state.stale || state.conflict || !tally.voters ? "" : `${share}%`;
      view.fill.style.width = `${share}%`;
      view.voters.replaceChildren();
      const voters = tally.ballots.filter(ballot => ballot.choices.includes(id));
      view.voters.hidden = voters.length === 0;
      for (const ballot of voters) provider(this.plugin.app)?.renderPerson?.(view.voters, ballot.actor);
    }
    this.otherField.hidden = !values.allowOther || !this.draft?.choices.has("other") || !this.canEdit;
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
    setLabel(this.saveButton, t(conflict ? "Resolve & save ballot" : "Save answer"));
    setLabel(this.withdrawButton, t(conflict ? "Resolve & withdraw" : "Withdraw"));
    const resolutionReady = !conflict || (resolvable && this.draft?.resolve);
    this.saveButton.disabled = !this.canEdit || !resolutionReady;
    this.withdrawButton.disabled = !this.canEdit || !own || (!conflict && own.values.withdrawn === true) || !resolutionReady;
    // A review verdict changes with the page's state, never by withdrawing it here.
    this.withdrawButton.hidden = !own || (!conflict && own.values.withdrawn === true) || tally.closed || Boolean(review) || this.archived;
    const label = id => id === "other" ? t("Other") : values.options?.find((item) => item.id === id)?.label || t("Unavailable option");
    this.ballotSaved.textContent = conflict ? t(resolvable ?
      "Your conflicted ballot is excluded. Choose a complete replacement or explicitly withdraw it, then confirm resolution in More." :
      "This ballot has unsupported conflicting fields. It is read-only; repair the journal before saving.") :
      own?.values.withdrawn ? t("Your ballot was withdrawn. History is preserved.") :
      own ? t("You voted: {choices}", { choices: (own.values.choices || []).map(label).join(t(", ")) || t("None") }) :
      this.canEdit ? t("You have not voted yet.") : "";
    this.ballotSaved.parentNode.hidden = !this.ballotSaved.textContent;
    this.updateDirtyLabel();
  }

  renderOther(tally) {
    this.otherResults.replaceChildren();
    const responses = tally.ballots.filter((ballot) => ballot.choices.includes("other"));
    this.otherResults.hidden = responses.length === 0;
    if (!responses.length) return;
    element(this.otherResults, "h3", t("Other answers"), "orbit-ui-modal-section-title");
    for (const response of responses) {
      const card = element(this.otherResults, "article", undefined, "orbit-decisions-response");
      person(card, provider(this.plugin.app), response.actor);
      element(card, "p", response.otherText, "orbit-decisions-prose");
    }
  }

  // Owner actions: start voting, end it and record the outcome (inline form), edit the outcome, apply it, delete.
  updateOwner(values, api, unavailable, tally) {
    const owner = Boolean(this.actor) && values.owner === this.actor;
    if (!this.ownerDraft || (!this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision)) {
      this.ownerDraft = { outcome: values.outcome || "", rationale: values.rationale || "", dirty: false, dirtyFields: new Set(), revision: this.decisionRevision };
    }
    for (const name of ["outcome", "rationale"]) {
      if (!this.ownerDraft.dirtyFields.has(name)) this.ownerDraft[name] = values[name] || "";
    }
    if (!this.outcomeInput) {
      element(this.ownerEl, "h3", t("Record the outcome"), "orbit-ui-modal-section-title");
      element(this.ownerEl, "p", t("Counts never choose the outcome. Pick it yourself; quorum is advisory."), "orbit-ui-field-help");
      this.outcomeInput = field(this.ownerEl, "Outcome", undefined, "select");
      this.leadingEl = element(this.ownerEl, "p", "", "orbit-ui-field-help orbit-decisions-leading");
      this.rationaleInput = field(this.ownerEl, "Rationale", "Optional. Markdown is supported.", "textarea");
      this.rationaleInput.rows = 3;
      for (const [control, key] of [[this.outcomeInput, "outcome"], [this.rationaleInput, "rationale"]]) {
        control.addEventListener(control === this.rationaleInput ? "input" : "change", () => {
          this.ownerDraft[key] = control.value;
          this.ownerDraft.dirty = true;
          this.ownerDraft.dirtyFields.add(key);
          this.updateOwnerDraftLabel();
        });
      }
      const actions = element(this.ownerEl, "div", undefined, "orbit-decisions-actions");
      this.ownerDraftLabel = element(actions, "span", "", "orbit-decisions-draft-status");
      element(actions, "span", undefined, "orbit-ui-spacer");
      kitButton(actions, "Cancel", () => { this.concluding = null; this.ownerDraft = null; this.refresh(); }, { mods: ["quiet", "small"] });
      this.ownerSaveButton = kitButton(actions, "End voting", () => this.plugin.guard(() => this.saveOwner(this.concluding === "outcome" ? "outcome" : "conclude"), this.ownerStatus), { mods: ["primary", "small"] });
    }
    const outcomeOptions = JSON.stringify([values.options, values.allowOther, language()]);
    if (this.outcomeOptions !== outcomeOptions) {
      this.outcomeInput.replaceChildren();
      option(this.outcomeInput, "", t("No recorded outcome"));
      for (const item of values.options || []) option(this.outcomeInput, item.id, item.label);
      if (values.allowOther) option(this.outcomeInput, "other", t("Other"));
      this.outcomeOptions = outcomeOptions;
    }
    // Ending applies to an open vote and revising to a closed one; a status change elsewhere folds the form.
    if (this.concluding === "conclude" && values.status !== "open") this.concluding = null;
    if (this.concluding === "outcome" && values.status !== "closed") this.concluding = null;
    this.ownerEl.hidden = !owner || !this.concluding;
    this.outcomeInput.value = this.ownerDraft.outcome;
    if (this.rationaleInput.value !== this.ownerDraft.rationale) this.rationaleInput.value = this.ownerDraft.rationale;
    const top = Math.max(0, ...Object.values(tally.counts || {}));
    const leaders = top ? Object.keys(tally.counts).filter(id => tally.counts[id] === top).map(id => id === "other" ? t("Other") : values.options?.find(item => item.id === id)?.label || id) : [];
    this.leadingEl.textContent = leaders.length ? t("Most votes: {options}", { options: leaders.join(t(", ")) }) : "";
    this.leadingEl.hidden = !leaders.length;
    setLabel(this.ownerSaveButton, t(this.concluding === "outcome" ? "Save outcome" : "End voting"));
    for (const control of [this.outcomeInput, this.rationaleInput, this.ownerSaveButton]) control.disabled = !this.canManage || unavailable;
    // Footer: the owner's next step is the one primary action. A review decision opens and closes with its page's
    // review steps, and an archived one only offers to unarchive it.
    const status = values.status, frozen = this.archived || Boolean(this.review);
    if (owner && api && !this.archived) this.renderDeleteButton(armedText(cascadeCounts(api, this.id)));
    this.deleteButton.hidden = !owner || this.archived;
    this.deleteButton.disabled = !this.canManage;
    this.archiveButton.hidden = !owner || typeof api?.archive !== "function" || Boolean(this.concluding);
    setLabel(this.archiveButton, t(this.archived ? "Unarchive" : "Archive"));
    const glyph = this.archiveButton.querySelector(".orbit-decisions-glyph");
    if (glyph && glyph.dataset.icon !== (this.archived ? "archive-restore" : "archive") && typeof setIcon === "function") {
      glyph.replaceChildren(); setIcon(glyph, this.archived ? "archive-restore" : "archive"); glyph.dataset.icon = this.archived ? "archive-restore" : "archive";
    }
    this.archiveButton.disabled = !this.canArchive || unavailable;
    this.closeButton.hidden = !owner || Boolean(this.concluding) || frozen;
    setLabel(this.closeButton, t(status === "draft" ? "Start voting" : status === "closed" ? "Reopen voting" : "End voting and record the outcome"));
    this.closeButton.classList.toggle("mod-primary", status !== "closed");
    this.closeButton.classList.toggle("mod-quiet", status === "closed");
    this.closeButton.disabled = !this.canManage || unavailable;
    this.reviseButton.hidden = !owner || status !== "closed" || Boolean(this.concluding) || frozen;
    this.reviseButton.disabled = !this.canManage || unavailable;
    this.applyButton.hidden = !owner || status !== "closed" || !values.outcome || !values.taskId || Boolean(this.concluding) || frozen;
    this.applyButton.classList.toggle("mod-primary", !this.applyButton.hidden);
    this.applyButton.disabled = !this.canManage || unavailable;
    this.updateOwnerDraftLabel();
  }

  updateOwnerDraftLabel() {
    this.ownerDraftLabel.textContent = this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision ?
      t("Unsaved changes kept. The decision changed elsewhere; review it before saving.") : "";
    this.ownerDraftLabel.hidden = !this.ownerDraftLabel.textContent;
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
      report(this.ballotStatus, t(withdrawn ? "Your ballot was withdrawn. History is preserved." : "Your vote was saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Owner writes: "open" starts or reopens voting, "conclude" ends it with the chosen outcome, "outcome" revises it.
  async saveOwner(mode) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    const draft = { ...this.ownerDraft };
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || decision.values.owner !== actor || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      const patch = {};
      if (mode === "open") patch.status = "open";
      if (mode === "conclude") patch.status = "closed";
      if (mode !== "open") for (const name of ["outcome", "rationale"]) if (draft[name] !== (decision.values[name] || "")) patch[name] = draft[name];
      if (!Object.keys(patch).length) {
        this.concluding = null;
        this.ownerDraft = null;
        report(this.ownerStatus, t("No owner changes to save."), "info");
        return;
      }
      await api.mutate("decision", this.id, patch, { expectedHeads: decision.heads });
      if (mode !== "open") { this.ownerDraft = null; this.concluding = null; }
      report(this.ownerStatus, t(mode === "open" ? decision.values.status === "closed" ? "Voting reopened. The original deadline still applies." : "Voting started."
        : mode === "conclude" ? "Voting ended." : "Outcome saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Inline property edits by the owner save at once against the displayed revision.
  async saveOwnerField(name, value) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || decision.values.owner !== actor || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (name === "taskId" && value) checkTask(api, value);
      if ((decision.values[name] || { priority: "none", permission: "team" }[name] || "") === value) return;
      await api.mutate("decision", this.id, { [name]: value }, { expectedHeads: decision.heads });
      report(this.ownerStatus, t("Saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // True deletion through Identity; the dialog closes afterwards and every view of it disappears.
  async deleteDecision() {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before deleting. Nothing was deleted.");
      const decision = api.get("decision", this.id);
      if (!decision || decision.values.owner !== actor) throw new Error("Only the owner can delete this decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      await this.plugin.deleteDecision(this.id, decision.heads);
      this.closeDialog?.();
    } finally {
      this.busy = false;
      if (this.alive) this.refresh();
    }
  }
}

// The decision block inside a note: a compact card (status, question, counts, Vote and Open details). A decision that
// no longer exists leaves one muted line.
class DecisionCardChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "") {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.discussionDrafts = new Map();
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
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.discussionEl]) node?.remove();
    });
    this.buildShell();
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-language:changed"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, () => this.refresh()));
    }
    this.refresh();
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    this.root = element(this.containerEl, "section", undefined, "orbit-ui-card orbit-decisions-card");
    this.root.setAttribute("aria-labelledby", this.titleId);
    const header = element(this.root, "div", undefined, "orbit-ui-card-header");
    this.statusEl = chip(header, "", "gray", "orbit-decisions-status");
    const heading = element(header, "div", undefined, "orbit-ui-card-heading");
    this.titleEl = element(heading, "div", t("Loading decision"), "orbit-ui-card-title orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "3");
    this.metaEl = element(heading, "div", undefined, "orbit-ui-meta orbit-decisions-card-meta");
    this.headerActions = element(header, "div", undefined, "orbit-ui-card-actions");
    const footer = element(this.root, "div", undefined, "orbit-decisions-card-footer");
    this.voteButton = kitButton(footer, "Vote", () => this.open({ ballot: true }), { icon: "vote", mods: ["primary", "small"] });
    this.detailsButton = kitButton(footer, "Open details", () => this.open(), { icon: "panel-right-open", mods: ["quiet", "small"] });
    this.missingEl = element(this.containerEl, "p", "", "orbit-decisions-missing");
    this.missingEl.hidden = true;
    // The thread and composer open inline, directly under the card.
    this.discussionEl = element(this.containerEl, "section", undefined, "orbit-decisions-discussion");
    this.mountDiscussion(true);
  }

  open(options = {}) {
    return this.plugin.guard(() => this.plugin.openDecision(this.id, options));
  }

  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) return;
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refresh(),
    });
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  refresh() {
    if (!this.alive) return;
    if (this.shellLanguage !== language()) {
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.discussionEl]) node.remove();
      this.buildShell();
    }
    const app = this.plugin.app, api = provider(app);
    let decision = null, ballots = [];
    try { decision = api?.get("decision", this.id) || null; ballots = decision ? api.list("ballot") : []; } catch (_) { decision = null; }
    this.root.hidden = this.discussionEl.hidden = !decision;
    this.missingEl.hidden = Boolean(decision);
    if (!decision) {
      this.missingEl.textContent = t(!api ? "Enable Orbit Identity to show this decision." : api.errors().length ? "Decision unavailable" : "This decision was deleted.");
      return;
    }
    const values = decision.values, conflict = hasConflicts(decision), archived = Boolean(decision.archived);
    let tally = null;
    try { tally = conflict ? null : tallyDecision(decision, ballots); } catch (_) { tally = null; }
    const state = archived ? { state: "archived", label: "Archived", tone: "gray" } : decisionState(values, { conflict, closed: tally?.closed });
    renderMarkdown(this, this.titleEl, values.title || t("Decision"), app, this.sourcePath);
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.tone = state.tone;
    this.statusEl.dataset.state = state.state;
    this.root.dataset.state = state.state;
    // An archived decision reads like the dialog: results and the thread stay, without vote or comment controls.
    this.root.dataset.archived = this.discussionEl.dataset.archived = String(archived);
    this.root.classList.toggle("is-muted", values.status === "closed" || archived);
    this.metaEl.replaceChildren();
    if (archived) element(this.metaEl, "span", archivedText(api, decision.archived), "orbit-decisions-archived-note");
    if (values.closesAt && values.status !== "closed") element(this.metaEl, "span", t(Date.parse(values.closesAt) <= Date.now() ? "Ended {date}" : "Closes {date}", { date: dateLabel(values.closesAt) }));
    if (tally && values.status !== "draft") {
      const total = values.eligible?.length || 0;
      element(this.metaEl, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }));
    }
    if (values.status === "closed" && values.outcome) {
      const label = values.options?.find(item => item.id === values.outcome)?.label || t(values.outcome === "other" ? "Other" : "Unavailable outcome");
      chip(this.metaEl, t("Outcome: {label}", { label }), "green");
    }
    const priority = priorityOf(values);
    if (priority !== "none" && values.status !== "closed") chip(this.metaEl, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority]);
    const actor = api.getActor(), own = actor ? api.get("ballot", `${this.id}--${actor}`) : null;
    const canVote = !archived && Boolean(tally) && !tally.closed && Boolean(actor) && !api.errors().length && (!values.eligible?.length || values.eligible.includes(actor));
    this.voteButton.hidden = !canVote;
    // Only a vote still to cast is the card's primary action.
    const voted = Boolean(own) && !own.values.withdrawn;
    setLabel(this.voteButton, t(voted ? "Change vote" : "Vote"));
    this.voteButton.classList.toggle("mod-primary", !voted);
    this.mountDiscussion();
    this.discussionCleanup?.refresh?.();
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(values.closesAt) - Date.now();
    if (values.status === "open" && remaining > 0) this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(remaining + 25, 2147483647));
  }
}

class DecisionModal extends Modal {
  constructor(plugin, id, { discussion = false, ballot = false } = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.id = id;
    this.discussion = discussion;
    this.ballot = ballot;
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-decisions-modal", "orbit-decisions-reader-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    this.contentEl.classList.add("orbit-decisions-dialog");
    this.child = new DecisionRenderChild(this.contentEl, this.plugin, this.id, "", { dialog: true, close: () => this.close() });
    this.child.load();
    // Named by the visible question. Comments stay inline in this dialog.
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    if (this.discussion) this.child.discussionCleanup?.open?.({ scroll: true });
    if (this.ballot) this.child.focusBallot?.();
    // Key names are identifiers, not UI text.
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.child?.runPrimary?.(); return false; });
  }

  onClose() {
    this.child?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

// Browse decisions: active and closed groups of rows; a row opens the decision. Opening by pasted reference stays secondary.
class OpenDecisionModal extends Modal {
  constructor(plugin, initial = "") {
    super(plugin.app);
    this.plugin = plugin;
    this.initial = initial;
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-list-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decisions"), "orbit-decisions-dialog-title");
    this.countEl = element(hero, "p", "", "orbit-ui-meta");
    this.markdownOwner = new Component();
    this.markdownOwner.load();
    this.feedback = feedbackLine(this.contentEl);
    this.listEl = element(this.contentEl, "div", undefined, "orbit-decisions-list");
    // Pasting a reference stays available but secondary; the list never fills in raw IDs.
    const advanced = advancedSection(this.contentEl, "Open by reference");
    advanced.open = Boolean(this.initial);
    const input = field(advanced, "Decision ID or reference", "Paste a UUID, the JSON reference, or a complete orbit-decision fence.", "textarea");
    input.rows = 3;
    input.value = this.initial;
    kitButton(advanced, "Open decision", () => this.plugin.guard(() => {
      const id = referenceId(input.value);
      this.close();
      this.plugin.openDecision(id);
    }, this.feedback), { mods: ["small"] });
    this.refs = ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed"]
      .map((name) => this.app.workspace?.on?.(name, () => this.renderList())).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  // Active (draft and voting) and closed groups, one level, counted; closed starts folded.
  renderList() {
    if (!this.listEl) return;
    const api = provider(this.app);
    let records = [];
    try { records = api ? api.list("decision") : []; } catch (error) { report(this.feedback, errorMessage(error), "error"); }
    const signature = JSON.stringify([language(), Boolean(api), records.map((record) => [record.id, record.heads, record.values, hasConflicts(record), Boolean(record.archived)])]);
    if (signature === this.signature) return;
    this.signature = signature;
    clearMarkdown(this.markdownOwner, this.listEl);
    this.listEl.replaceChildren();
    this.countEl.textContent = api ? t("{count} decisions", { count: records.length }) : "";
    if (!api) { element(this.listEl, "p", t("Enable Orbit Identity with API v1, then refresh this decision."), "orbit-decisions-empty"); return; }
    if (!records.length) { element(this.listEl, "p", t("No decisions yet. Type /decision in a note to start one."), "orbit-decisions-empty"); return; }
    // Archived decisions are listed apart, in their own group that starts folded.
    const live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
    const active = live.filter(record => record.values?.status !== "closed"), closed = live.filter(record => record.values?.status === "closed");
    const order = (left, right) => PRIORITY_RANK[priorityOf(left.values)] - PRIORITY_RANK[priorityOf(right.values)]
      || String(left.values?.title || "").localeCompare(String(right.values?.title || ""));
    const state = this.plugin.listState ||= new Map();
    this.reviews = reviewsByDecision(this.app);
    for (const [key, label, list, defaultOpen] of [["active", "Active decisions", active, true], ["closed", "Closed", closed, false], ...(archived.length ? [["archived", "Archived", archived, false]] : [])]) {
      const details = element(this.listEl, "details", undefined, "orbit-ui-section orbit-decisions-group");
      details.open = state.has(key) ? state.get(key) : defaultOpen;
      details.addEventListener("toggle", () => state.set(key, details.open));
      const summary = element(details, "summary", undefined, "orbit-ui-section-header");
      element(summary, "span", t(label), "orbit-ui-section-title");
      element(summary, "span", String(list.length), "orbit-ui-count");
      const rows = element(details, "div", undefined, "orbit-decisions-rows");
      for (const record of list.sort(order)) this.renderRow(rows, record, api);
      if (!list.length) element(rows, "p", t(key === "active" ? "No active decisions." : "No closed decisions yet."), "orbit-decisions-empty");
    }
  }

  // Row: status chip | title | priority | people | quiet actions. The whole row opens the decision.
  renderRow(parent, record, api) {
    const values = record.values || {};
    const conflict = hasConflicts(record);
    const deadline = values.status === "open" && values.closesAt && Date.parse(values.closesAt) <= Date.now();
    const state = record.archived ? { state: "archived", label: "Archived", tone: "gray" } : decisionState(values, { conflict, closed: deadline });
    const review = this.reviews?.get(record.id) || null;
    const row = element(parent, "div", undefined, "orbit-decisions-row");
    row.dataset.state = state.state;
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    chip(row, t(state.label), state.tone, "orbit-decisions-status");
    if (review) chip(row, t("Page review"), "cyan", "orbit-decisions-review-chip");
    const title = element(row, "div", undefined, "orbit-decisions-row-title");
    // Rendered links must not act inside the row; the row and its icons own interaction.
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, values.title || t("Conflicted decision"), this.app);
    const priority = priorityOf(values);
    if (priority !== "none" && values.status !== "closed") chip(row, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority], "orbit-decisions-priority");
    const people = element(row, "div", undefined, "orbit-decisions-people");
    const logins = [...new Set([values.owner, ...(values.eligible || [])].filter(Boolean))];
    for (const login of logins.slice(0, 3)) api.renderPerson?.(people, login);
    if (logins.length > 3) element(people, "span", `+${logins.length - 3}`, "orbit-decisions-more");
    const actions = element(row, "div", undefined, "orbit-decisions-row-actions");
    const open = (options) => this.plugin.guard(() => { this.close(); this.plugin.openDecision(record.id, options); }, this.feedback);
    if (review) iconButton(actions, "git-graph", "Review trajectory", () => this.plugin.guard(() => { this.close(); return openTrajectory(this.app, review.path); }, this.feedback));
    iconButton(actions, "message-square", "Discussion", () => open({ discussion: true }));
    iconButton(actions, "copy", "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(record.id));
      report(this.feedback, t("Copied decision reference."));
    }, this.feedback));
    row.addEventListener("click", () => open());
    row.addEventListener("keydown", (event) => { if ((event.key === "Enter" || event.key === " ") && event.target === row) { event.preventDefault(); open(); } });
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
  renderSuggestion(value, el) {
    el.addClass?.("orbit-decisions-suggestion");
    const icon = element(el, "span", undefined, "orbit-decisions-suggestion-icon");
    if (typeof setIcon === "function") setIcon(icon, "vote");
    const text = element(el, "div", undefined, "orbit-decisions-suggestion-text");
    element(text, "div", value, "orbit-decisions-suggestion-title");
    element(text, "small", t("A named team vote with a recorded outcome"), "orbit-decisions-suggestion-note");
  }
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

// A compact confirm dialog that states exactly which task field changes.
class ApplyOutcomeModal extends Modal {
  constructor(plugin, id) { super(plugin.app); this.plugin = plugin; this.id = id; }
  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-decisions-modal", "orbit-decisions-apply-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    this.markdownOwner = new Component(); this.markdownOwner.load();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Apply the outcome to the task"), "orbit-decisions-dialog-title");
    const api = provider(this.app), decision = api?.get("decision", this.id), task = api?.get("task", decision?.values.taskId);
    if (!decision || !task) { element(this.contentEl, "p", t("Linked task unavailable; refresh before applying anything."), "orbit-decisions-empty"); return; }
    const card = element(this.contentEl, "div", undefined, "orbit-decisions-outcome");
    const head = element(card, "div", undefined, "orbit-decisions-outcome-head");
    element(head, "strong", t("Outcome"));
    const outcome = decision.values.options?.find(option => option.id === decision.values.outcome)?.label || t(decision.values.outcome === "other" ? "Other" : "Unavailable outcome");
    renderMarkdown(this.markdownOwner, element(card, "div", undefined, "orbit-decisions-outcome-label"), outcome, this.app);
    if (decision.values.rationale) renderMarkdown(this.markdownOwner, element(card, "div", undefined, "orbit-decisions-outcome-rationale"), decision.values.rationale, this.app);
    const section = element(this.contentEl, "section", undefined, "orbit-decisions-apply");
    element(section, "h3", t("Task"), "orbit-ui-modal-section-title");
    element(section, "p", task.values.title, "orbit-decisions-apply-task");
    const status = field(section, "New status", undefined, "select");
    for (const value of Object.keys(STATUS_LABELS)) option(status, value, t(STATUS_LABELS[value]));
    status.value = task.values.status;
    const change = element(section, "p", "", "orbit-decisions-change");
    element(section, "p", t("Voting and quorum never move work automatically. The change and its history are shared with the team."), "orbit-ui-field-help");
    const feedback = feedbackLine(this.contentEl);
    const footer = element(this.contentEl, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    const confirm = kitButton(footer, "Update the task", () => this.plugin.guard(async () => {
      if (status.value === task.values.status) throw new Error("Choose a different status, or cancel without changing the task.");
      await this.plugin.request({ operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value }, expectedHeads: decision.heads, expectedTaskHeads: task.heads });
      this.close();
    }, feedback), { mods: ["primary"] });
    // The exact change, stated before confirming.
    const describe = () => {
      const same = status.value === task.values.status;
      change.textContent = same ? t("Choose the task's new status.") : t("Status: {from} → {to}", { from: t(STATUS_LABELS[task.values.status] || task.values.status), to: t(STATUS_LABELS[status.value]) });
      change.classList.toggle("is-change", !same);
      confirm.disabled = same;
    };
    status.addEventListener("change", describe);
    describe();
  }
  onClose() { this.markdownOwner?.unload(); this.plugin.modals.delete(this); this.contentEl.replaceChildren(); }
}

// New decision: question, editable option rows, voting rules, voters, deadline, priority and context. Drafts first.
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
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-create-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t(this.defaults.taskId ? "Propose a decision" : "New decision"), "orbit-decisions-dialog-title");
    const where = this.source?.path ? t("Inserted into {path}", { path: this.source.path.replace(/\.md$/i, "") })
      : this.defaults.taskId ? t("Linked to the task “{title}”", { title: this.defaults.title || t("Untitled task") }) : "";
    if (where) element(hero, "p", where, "orbit-ui-meta");
    // A non-blocking note, for example a source line that could not be pinned.
    if (this.defaults.note) element(hero, "div", this.defaults.note, "orbit-ui-banner orbit-decisions-create-note").dataset.tone = "warning";
    const form = this.form = element(this.contentEl, "form", undefined, "orbit-decisions-form");
    this.titleInput = element(form, "input", undefined, "orbit-decisions-title-input");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.value = this.defaults.title || "";
    // Enter moves on to the options instead of creating a decision with the default ones.
    this.titleInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && !(event.metaKey || event.ctrlKey)) { event.preventDefault(); this.rows[0]?.focus(); }
    });
    this.buildOptions(form);
    const grid = element(form, "div", undefined, "orbit-ui-form-grid orbit-decisions-create-grid");
    this.modeInput = field(grid, "Voting mode", undefined, "select");
    option(this.modeInput, "single", t("Single choice"));
    option(this.modeInput, "multiple", t("Multiple choices"));
    this.modeInput.addEventListener("change", () => this.markOptions());
    this.deadlineInput = field(grid, "Deadline", "Optional. Reopening never extends it.");
    this.deadlineInput.type = "datetime-local";
    this.priorityInput = field(grid, "Priority", undefined, "select");
    for (const priority of PRIORITY_ORDER) option(this.priorityInput, priority, t(PRIORITY_LABELS[priority]));
    this.priorityInput.value = this.defaults.priority || "none";
    this.eligible = [...(this.defaults.eligible || [])];
    const voters = element(grid, "div", undefined, "orbit-ui-field is-wide orbit-decisions-participants");
    element(voters, "span", t("Eligible voters"), "orbit-ui-field-label");
    const people = element(voters, "div", undefined, "orbit-decisions-voter-picker");
    const renderParticipants = () => {
      people.replaceChildren();
      const api = provider(this.app);
      const pick = () => api?.pickMembers?.(this.eligible, selected => { this.eligible = selected; renderParticipants(); });
      for (const login of this.eligible) person(people, api, login);
      if (!this.eligible.length) element(people, "span", t("All identified members can vote"), "orbit-decisions-voter-hint");
      kitButton(people, this.eligible.length ? "Change" : "Choose voters", pick, { icon: "users", mods: ["small"] });
    };
    renderParticipants();
    this.rationaleInput = field(form, "Context", "Optional. Background that helps people vote; Markdown is supported.", "textarea");
    this.rationaleInput.rows = 3;
    this.rationaleInput.placeholder = t("Why this decision, and what each option means");
    const advanced = advancedSection(form, "More settings");
    const more = element(advanced, "div", undefined, "orbit-ui-form-grid");
    this.quorumInput = field(more, "Quorum", "Minimum counted voters. Zero means no minimum; it never decides the outcome.");
    this.quorumInput.type = "number";
    this.quorumInput.min = "0";
    this.quorumInput.step = "1";
    this.quorumInput.value = "1";
    this.taskInput = field(more, "Linked task", "Linking does not change the task.", "select");
    fillTasks(this.taskInput, tasksFor(provider(this.app)), this.defaults.taskId || "");
    this.permissionInput = field(more, "Permission", undefined, "select");
    for (const [permission, label] of Object.entries(PERMISSION_LABELS)) option(this.permissionInput, permission, t(label));
    this.permissionInput.value = this.defaults.permission || "team";
    this.otherInput = checkbox(advanced, "Allow Other with a written answer", true);
    this.otherInput.addEventListener("change", () => this.markOptions());
    element(advanced, "p", t("The question, options and voting rules cannot change after creation."), "orbit-ui-field-help");
    this.feedback = feedbackLine(form);
    const footer = element(form, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.openButton = kitButton(footer, "Create and start voting", () => this.submit(true));
    this.createButton = kitButton(footer, "Create draft", null, { mods: ["primary"] });
    this.createButton.type = "submit";
    form.addEventListener("submit", (event) => { event.preventDefault(); this.submit(false); });
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.submit(false); return false; });
    this.titleInput.focus();
  }

  // Option rows: Enter adds a row below, Backspace in an empty row removes it; presets replace all rows.
  buildOptions(form) {
    const section = element(form, "div", undefined, "orbit-ui-field orbit-decisions-option-editor");
    const head = element(section, "div", undefined, "orbit-decisions-section-header");
    element(head, "span", t("Options"), "orbit-ui-field-label");
    element(head, "span", undefined, "orbit-ui-spacer");
    const presets = element(head, "div", undefined, "orbit-decisions-presets");
    this.optionList = element(section, "div", undefined, "orbit-decisions-option-rows");
    this.addOptionButton = kitButton(section, "Add option", () => { this.addRow(""); this.rows.at(-1)?.focus(); }, { icon: "plus", mods: ["quiet", "small", "flush"] });
    this.rows = [];
    this.presetInput = { value: "yesno" };
    const self = this;
    // definition() reads the rows as newline-separated text, the format the earlier textarea used.
    this.optionsInput = {
      get value() { return self.rows.map(row => row.value).join("\n"); },
      set value(text) { self.setRows(String(text).split(/\r?\n/)); },
    };
    for (const [name, label] of [["yesno", "Yes / No"], ["abcd", "A / B / C / D"]]) {
      kitButton(presets, label, () => { this.presetInput.value = name; this.setRows(PRESETS[name].labels.map(text => t(text))); this.rows[0]?.focus(); }, { mods: ["quiet", "small"] });
    }
    this.setRows(PRESETS.yesno.labels.map(text => t(text)));
  }

  setRows(labels) {
    this.optionList.replaceChildren();
    this.rows = [];
    for (const label of labels.length ? labels : ["", ""]) this.addRow(label);
  }

  addRow(value, after = null) {
    if (this.rows.length >= 20) return null;
    const row = element(this.optionList, "div", undefined, "orbit-decisions-option-row");
    element(row, "span", undefined, "orbit-decisions-option-mark");
    const input = element(row, "input");
    input.type = "text";
    input.value = value;
    const remove = iconButton(row, "x", "Remove option", () => {
      if (this.rows.length <= 2) return;
      const index = this.rows.indexOf(input);
      this.rows.splice(index, 1); row.remove();
      this.rows[Math.max(0, index - 1)]?.focus();
      this.markOptions();
    });
    remove.tabIndex = -1;
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && !(event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        this.addRow("", input)?.focus();
      } else if (event.key === "Backspace" && !input.value && this.rows.length > 2) {
        event.preventDefault();
        remove.click();
      }
    });
    if (after && after.parentNode?.nextSibling) this.optionList.insertBefore(row, after.parentNode.nextSibling);
    const index = after ? this.rows.indexOf(after) + 1 : this.rows.length;
    this.rows.splice(index, 0, input);
    this.markOptions();
    return input;
  }

  // Row placeholders, the radio/checkbox marks and the add button follow the current rules.
  markOptions() {
    const multiple = this.modeInput?.value === "multiple";
    this.optionList?.classList.toggle("is-multiple", multiple);
    this.rows.forEach((input, index) => {
      input.placeholder = t("Option {number}", { number: index + 1 });
      input.setAttribute("aria-label", t("Option {number}", { number: index + 1 }));
      input.parentNode.querySelector?.(".orbit-decisions-icon")?.toggleAttribute?.("disabled", this.rows.length <= 2);
    });
    if (this.addOptionButton) this.addOptionButton.disabled = this.rows.length >= 20;
  }

  definition() {
    const labels = this.optionsInput.value.split(/\r?\n/).map((label) => label.trim()).filter(Boolean);
    if (labels.length < 2 || labels.length > 20) throw new Error("A decision needs 2–20 option labels.");
    // Preset IDs apply while the preset's option count is unchanged; otherwise options are numbered.
    const preset = PRESETS[this.presetInput?.value] || PRESETS.custom;
    const ids = preset.ids && labels.length === preset.ids.length ? preset.ids : null;
    const title = this.titleInput.value.trim();
    if (!title) throw new Error("Enter a decision title.");
    const eligible = [...new Set(this.eligible)];
    if (eligible.some((login) => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
    const quorum = Number(this.quorumInput.value);
    if (!this.quorumInput.value.trim() || !Number.isSafeInteger(quorum) || quorum < 0) throw new Error("Quorum must be a nonnegative whole number.");
    const closesAt = this.deadlineInput.value ? new Date(this.deadlineInput.value).toISOString() : "";
    const status = this.openNow ? "open" : this.draftInput ? (this.draftInput.checked ? "draft" : "open") : "draft";
    return {
      title,
      options: labels.map((label, index) => ({ id: ids?.[index] || `option-${index + 1}`, label })),
      mode: this.modeInput.value,
      allowOther: this.otherInput.checked,
      eligible, quorum, closesAt, priority: this.priorityInput?.value ?? "none", permission: this.permissionInput?.value ?? "team",
      status, outcome: "", rationale: this.rationaleInput?.value?.trim?.() || "", taskId: this.taskInput.value,
    };
  }

  submit(open) {
    if (this.busy || this.createdId) return;
    this.openNow = open;
    void this.plugin.guard(() => this.create(), this.feedback);
  }

  async create() {
    if (this.busy || this.createdId) return;
    const definition = this.definition();
    this.source?.assertCurrent();
    this.busy = true;
    const controls = [...this.contentEl.querySelectorAll("input, textarea, select, button")].filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    this.createButton.setAttribute("aria-busy", "true");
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
      this.createButton?.removeAttribute?.("aria-busy");
      if (this.opened && !this.createdId) for (const control of controls) control.disabled = false;
    }
  }

  showCreatedReference(id, error) {
    this.contentEl.replaceChildren();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decision created"), "orbit-decisions-dialog-title");
    const banner = element(this.contentEl, "p", t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: errorMessage(error) }), "orbit-ui-banner");
    banner.dataset.tone = "warning";
    const feedback = feedbackLine(this.contentEl);
    // The raw block stays collapsed; it is only for manual copying when the clipboard fails.
    const advanced = advancedSection(this.contentEl, "Reference");
    const block = field(advanced, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea");
    block.rows = 4;
    block.readOnly = true;
    block.value = decisionBlock(id);
    const footer = element(this.contentEl, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Close", () => this.close(), { mods: ["quiet"] });
    kitButton(footer, "Open decision", () => this.plugin.guard(() => { this.close(); this.plugin.openDecision(id); }, feedback));
    const copy = kitButton(footer, "Copy block", () => this.plugin.guard(async () => {
      try { await this.plugin.copy(decisionBlock(id)); } catch (failure) { advanced.open = true; throw failure; }
      report(feedback, t("Copied decision reference."));
    }, feedback), { icon: "copy", mods: ["primary"] });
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
      // New decision without a note; it gets a reference note like a proposal.
      create: defaults => this.create(defaults),
      // The note that holds a decision ({ path, line }) or null.
      locate: id => this.locate(id),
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
        context.addChild(new DecisionCardChild(container, this, id, context.sourcePath));
      } catch (error) {
        element(container, "p", t("Invalid orbit-decision block: {message}", { message: errorMessage(error) }), "orbit-decisions-missing");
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
    await api.workspace.createDocument(path, `---\nworkspace: agent\n---\n\n${REFERENCE_HEADING}\n\n${decisionBlock(id)}\n`);
    return path;
  }

  async create(defaults = {}) {
    const api = await freshIdentity(this.app);
    new CreateDecisionModal(this, null, api.getActor(), defaults).open();
  }

  // A review decision's page; else the decision's generated reference note, else the first note outside archives that
  // embeds its block.
  async locate(id) {
    const review = reviewsByDecision(this.app).get(id);
    if (review && this.app.vault.getAbstractFileByPath(review.path) instanceof TFile) return { path: review.path, line: 0 };
    const reference = `${STORE}/decisions/${id}.md`;
    if (this.app.vault.getAbstractFileByPath(reference) instanceof TFile) return { path: reference, line: 0 };
    const needle = JSON.stringify({ id });
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!safePath(file.path) || archivedPath(file.path, this.app)) continue;
      // Only notes with code blocks can hold a decision block; the metadata cache spares reading the rest.
      const sections = this.app.metadataCache.getFileCache(file)?.sections;
      if (sections && !sections.some(section => section.type === "code")) continue;
      const text = await this.app.vault.cachedRead(file);
      const index = text.indexOf(needle);
      // The line of the fence opener, just above the JSON reference.
      if (index >= 0) return { path: file.path, line: Math.max(0, text.slice(0, index).split("\n").length - 2) };
    }
    return null;
  }

  async openPage(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== "md") throw new Error("This page is not available for review.");
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  async openDocument(id) {
    const found = await this.locate(id);
    const file = found && this.app.vault.getAbstractFileByPath(found.path);
    if (!(file instanceof TFile)) return false;
    await this.app.workspace.getLeaf(false).openFile(file, found.line > 0 ? { eState: { line: found.line } } : {});
    return true;
  }

  // Deletes the actor's own decision with its ballots and discussion from every view (Identity purge hides them; the
  // events stay), then its generated reference note goes to the trash. A user note that merely embeds the block is never
  // touched. One notice offers to undo it.
  async deleteDecision(id, expectedHeads) {
    const api = requireIdentity(this.app);
    if (typeof api.purge !== "function") throw new Error("Update Orbit Identity to delete decisions.");
    const keys = await api.purge("decision", id, { expectedHeads });
    const file = this.app.vault.getAbstractFileByPath(`${STORE}/decisions/${id}.md`);
    if (file instanceof TFile) {
      try { if (generatedReference(await this.app.vault.read(file), id)) await this.app.fileManager.trashFile(file); }
      catch (error) { new Notice(t("The decision was deleted, but its note could not be moved to the trash: {message}", { message: errorMessage(error) })); }
    }
    this.offerUndo(id);
    return keys;
  }

  // The dialog closes after a deletion, so a short notice carries "Undo" (Identity restores the decision, its ballots,
  // its discussion and its generated note).
  offerUndo(id) {
    const api = provider(this.app);
    let receipt = "";
    try { receipt = api?.hidden?.("decision", id)?.receipt || ""; } catch (_) { receipt = ""; }
    if (!receipt || typeof api.restore !== "function") { new Notice(t("Decision deleted.")); return; }
    const doc = globalThis.activeDocument || globalThis.document;
    const fragment = doc.createDocumentFragment(), line = doc.createElement("span");
    line.className = "orbit-decisions-undo-notice";
    line.append(doc.createTextNode(t("Decision deleted.")));
    const undo = doc.createElement("button");
    undo.type = "button"; undo.className = "orbit-decisions-undo"; undo.textContent = t("Undo");
    line.append(undo); fragment.append(line);
    const notice = new Notice(fragment, 10000);
    undo.addEventListener("click", event => {
      event.stopPropagation(); undo.disabled = true;
      void this.guard(async () => { await api.restore(receipt); notice.hide?.(); new Notice(t("Decision restored.")); });
    });
  }

  async proposeFromTask(id) {
    const api = await freshIdentity(this.app);
    let task = api.get("task", id);
    if (!task || hasConflicts(task)) throw new Error("Refresh the source task or request before proposing a decision.");
    // An unpinned mention or request gets a block ID on its source line first, so the candidate ID that the decision
    // keeps in taskId survives later edits of its text. Without permission it stays unpinned and the dialog says so.
    let note = "";
    if (["mention", "request"].includes(task.nativeKind) && task.source && !task.source.managed && !task.source.stable && typeof api.workspace?.pinTask === "function") {
      try { task = await api.workspace.pinTask(id, { expectedHeads: task.heads }) || api.get("task", id) || task; }
      catch (error) { note = t("The source line was not pinned, so editing its text later may unlink this decision: {message}", { message: errorMessage(error) }); }
    }
    new CreateDecisionModal(this, null, api.getActor(), { title: task.values.title, taskId: id, eligible: task.assignees || (task.values.assignee ? [task.values.assignee] : []), draft: true, priority: priorityOf(task.values), note }).open();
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
    new DecisionModal(this, blockId(JSON.stringify({ id })), { discussion: options?.discussion === true, ballot: options?.ballot === true }).open();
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
