"use strict";

const { Modal } = require("obsidian");
const { digest, mentions, archivedPath } = require("./markdown");
const { t } = require("./i18n");
const clean = record => record && !Object.keys(record.conflicts || {}).length;
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const DAY = 86400000;
const { reviewState, OPTIONS: REVIEW_OPTIONS } = require("./review-state");

// Deterministic local inbox. Never sends watched note text to a network service.
// Reminder IDs are stable per subject (one per task assignment, vote, comment mention or review page), so a status,
// due-date or co-assignee change never repeats a banner. Deadline and expiry keys renew daily on purpose.
function collectReminders({ actor, tasks = [], decisions = [], ballots = [], comments = [], members = [], documentTopic = () => null, pages = [], now = new Date() }) {
  if (!actor) return [];
  const today = dateKey(now), soon = new Date(now); soon.setDate(soon.getDate() + 3);
  const rows = [], assignedDocuments = new Set(tasks.filter(r => r.source?.structure === "document" && r.assignees?.includes(actor)).map(r => r.source.path));
  // Agent pages under review: reviewers act on pending and revised pages, the page's authors on requested changes.
  const reviews = pages.filter(page => typeof page?.path === "string").map(page => ({ page, info: reviewState(page.frontmatter) })).filter(({ info }) => info);
  const reviewed = new Set(reviews.filter(({ info }) => info.reviewers.includes(actor)).map(({ page }) => page.path));
  // A mention or request already turned into a task (sourceId) or a decision (taskId) is one to-do: the result's.
  const converted = new Set([...tasks.map(r => r.values?.sourceId), ...decisions.map(r => r.values?.taskId)].filter(Boolean));
  // A page's review decision is that review's vote: the page's review row is its one to-do. A page links it through
  // orbit_review_decision; an approved or out-of-scope page is recognized by the decision's own shape.
  const reviewDecisions = new Set(reviews.map(({ info }) => info.decisionId).filter(Boolean));
  const reviewOptions = REVIEW_OPTIONS.map(option => option.id).join(",");
  const reviewDecision = record => reviewDecisions.has(record.id) || (String(record.values.title || "").startsWith("审阅：")
    && (record.values.options || []).map(option => option.id).join(",") === reviewOptions);
  const add = (kind, record, reason, key, category, title = record.values.title, extra = {}) => rows.push({
    id: digest(JSON.stringify([actor, ...key])), kind, targetId: record.id, reason, category,
    title: title || t("Untitled"), sourcePath: record.source?.path || record.values.note || "", due: record.values.due || "", ...extra,
  });
  for (const record of tasks) {
    if (!clean(record) || record.values.archived) continue;
    const assigned = record.assignees || (record.values.assignee ? [record.values.assignee] : []);
    if (!assigned.includes(actor)) continue;
    // An agent page that names the reader as reviewer shows one review row, not a second document review.
    if (record.source?.structure === "document" && record.values.documentReview && !reviewed.has(record.source.path)) add("task", record, "Document review pending", [record.id, "document-review"], "document-review");
    if (["done", "canceled"].includes(record.values.status)) continue;
    const candidate = ["mention", "request"].includes(record.nativeKind);
    // Inherited paragraph candidates do not each repeat a document assignment.
    if (candidate && (converted.has(record.id) || record.source?.structure !== "document" && assignedDocuments.has(record.source?.path))) continue;
    const assignment = [record.id, "assignment"];
    if (candidate) add("task", record, record.nativeKind === "request" ? "Decision requested" : "Mentioned or assigned", assignment, record.nativeKind === "request" ? "decision-request-candidate" : "mention-candidate");
    else if (!record.values.due) add("task", record, "Deadline needs confirmation", assignment, "assignment");
    else if (record.values.due <= dateKey(soon)) { const reason = record.values.due < today ? "Overdue" : "Due soon"; add("task", record, reason, [record.id, reason, record.values.due, today], "deadline"); }
    else add("task", record, "Assigned to you", assignment, "assignment");
  }
  for (const record of decisions) {
    // An archived decision is frozen: no vote, draft or deadline reminder until its owner restores it.
    if (!clean(record) || record.archived || reviewDecision(record)) continue;
    const value = record.values;
    if (value.status === "draft" && value.owner === actor) add("decision", record, "Draft decision needs owner action", [record.id, "draft"], "draft");
    if (value.status !== "open") continue;
    const deadlinePassed = value.closesAt && Date.parse(value.closesAt) <= now.getTime();
    if (deadlinePassed) {
      if (value.owner === actor) add("decision", record, "Decision deadline reached; owner review required", [record.id, "expired", today], "expired");
      continue; // Never close, conclude or apply an outcome automatically.
    }
    if (value.eligible?.length && !value.eligible.includes(actor)) continue;
    const ballot = ballots.find(r => r.id === `${record.id}--${actor}`);
    if (!clean(ballot) || ballot.values.withdrawn) add("decision", record, "Your vote is requested", [record.id, "vote"], "vote", value.title, { due: value.closesAt || "" });
  }
  for (const record of comments) {
    if (!clean(record) || record.values.deleted || record.values.owner === actor || !mentions(record.values.text || "", members).includes(actor)) continue;
    const decision = decisions.find(r => r.id === record.values.decisionId), task = tasks.find(r => r.id === record.values.taskId);
    const document = record.values.documentId ? documentTopic(record) : null;
    const topic = decision || task || document;
    if (!clean(topic)) continue;
    add(decision ? "decision" : document ? "document" : "task", topic, "Mentioned in a comment", [record.id, "comment-mention"], "comment-mention", topic.values.title,
      { sender: record.values.owner, commentId: record.id });
  }
  for (const { page, info } of reviews) {
    const title = page.path.split("/").at(-1).replace(/\.md$/i, ""), base = { kind: "page", targetId: page.path, title, sourcePath: page.path, due: "", review: info.state, round: info.round };
    // The first round keeps the earlier reminder ID, so pages that waited before this change are not announced twice.
    if (info.reviewers.includes(actor) && info.state === "pending") rows.push({ id: digest(JSON.stringify([actor, "page", page.path, ...(info.round > 1 ? [info.round] : [])])), reason: "Agent page waits for your review", category: "page-review", ...base });
    else if (info.reviewers.includes(actor) && info.state === "revised") rows.push({ id: digest(JSON.stringify([actor, "page-revised", page.path, info.round])), reason: "Revised page waits for your re-review", category: "page-rereview", ...base });
    else if (info.state === "changes-requested" && info.authors.includes(actor)) rows.push({ id: digest(JSON.stringify([actor, "page-changes", page.path, info.round])), reason: "Changes were requested on your page", category: "page-revise", ...base });
  }
  return rows;
}

class ReminderService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.disposed = false; this.started = false;
    this.state = { schema: 1, shown: {}, acknowledged: {} }; this.queue = Promise.resolve(); this.modals = new Set();
  }
  get path() { return `${this.app.vault.configDir}/plugins/orbit-identity/reminders.json`; }
  async start() {
    if (this.started || this.disposed) return;
    const adapter = this.app.vault.adapter;
    if (await adapter.exists(this.path)) {
      const state = JSON.parse(await adapter.read(this.path));
      if (state.schema !== 1 || ![state.shown, state.acknowledged].every(map => map && typeof map === "object" && !Array.isArray(map)
        && Object.entries(map).every(([id, time]) => /^[a-f0-9]{64}$/.test(id) && Number.isFinite(time)))) throw new Error(t("Invalid local reminder receipts; preserve the file and review it before restarting Identity."));
      this.state = state;
    }
    if (this.disposed) return;
    this.started = true;
    for (const event of ["orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-comments:changed"]) this.plugin.registerEvent(this.app.workspace.on(event, () => {
      // Immediately replace stale actor/scope content, even if the next poll fails.
      for (const modal of this.modals) modal.render();
      this.schedule();
    }));
    // Review requests live in front matter, which can change before the workspace rescans the page.
    const reviews = this.app.metadataCache?.on?.("changed", (file, _data, cache) => { if (cache?.frontmatter && Object.hasOwn(cache.frontmatter, "orbit_reviewers")) this.schedule(); });
    if (reviews) this.plugin.registerEvent(reviews);
    this.plugin.registerInterval(setInterval(() => this.schedule(), 60000));
    this.status = this.plugin.addStatusBarItem();
    this.status.setAttribute("role", "button"); this.status.setAttribute("tabindex", "0");
    this.plugin.registerDomEvent(this.status, "click", () => { void this.show().catch(error => this.plugin.notifyError(error)); });
    this.plugin.registerDomEvent(this.status, "keydown", event => {
      if (["Enter", " "].includes(event.key)) { event.preventDefault(); void this.show().catch(error => this.plugin.notifyError(error)); }
    });
    this.schedule();
  }
  assertAvailable() {
    if (this.disposed || !this.started) throw new Error(t("Local reminders are not ready."));
    if (this.plugin.settingsTrusted === false || this.plugin.workspaceService.scopeError || this.plugin.workspaceService.diagnostics.length || this.plugin.journal.errors().length) throw new Error(t("Resolve collaboration diagnostics before reading reminders."));
  }
  list() {
    this.assertAvailable();
    const api = this.plugin.api;
    const tasks = api.list("task").filter(record => !record.source || this.plugin.workspaceService.allowedSource(record.source.path));
    const documentTopic = record => {
      const root = api.get("comment", record.values.documentId);
      if (!clean(root) || root.values.resolved) return null;
      const doc = this.plugin.commentsService?.sourceFor(record.values, record.id);
      if (!doc || !this.plugin.workspaceService.allowedSource(doc.source.path)) return null;
      return { ...root, source: doc.source, values: { ...root.values, title: doc.source.path.split("/").at(-1).replace(/\.md$/i, "") } };
    };
    return collectReminders({ actor: api.getActor(), tasks, decisions: api.list("decision"), ballots: api.list("ballot"), comments: api.list("comment"), members: api.getMembers(), documentTopic, pages: this.reviewPages() })
      .map(row => ({ ...row, acknowledged: Boolean(this.state.acknowledged[row.id]) }));
  }
  // Candidates come only from pages that the last workspace scan allowed; each match is rechecked before it becomes
  // a reminder. Only cached front matter is consulted, never file contents.
  reviewPages() {
    const workspace = this.plugin.workspaceService, cache = this.app.metadataCache, pages = [];
    for (const doc of workspace.documents?.values?.() || []) {
      const path = doc?.source?.path, file = doc?.file, frontmatter = file && file.path === path ? cache?.getFileCache?.(file)?.frontmatter : null;
      if (frontmatter?.origin !== "agent" || frontmatter.status !== "review" || !Object.hasOwn(frontmatter, "orbit_reviewers")) continue;
      if (this.app.vault.getAbstractFileByPath(path) !== file || !workspace.allowedSource(path) || archivedPath(path, this.app)) continue;
      const keep = ["origin", "status", "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision", "Author", "orbit_author"];
      pages.push({ path, frontmatter: Object.fromEntries(keep.filter(key => Object.hasOwn(frontmatter, key)).map(key => [key, frontmatter[key]])) });
    }
    return pages;
  }
  schedule() {
    if (this.disposed || !this.started) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.refresh().catch(error => {
      this.lastError = error.message;
      this.status?.setText(t("Orbit reminders unavailable"));
      this.status?.setAttribute("title", error.message);
      for (const modal of this.modals) modal.render();
    }); }, 500);
  }
  save() {
    const operation = this.queue.then(async () => {
      for (const name of ["shown", "acknowledged"]) this.state[name] = Object.fromEntries(Object.entries(this.state[name])
        .filter(([, time]) => Date.now() - time < 90 * DAY).sort((a, b) => b[1] - a[1]).slice(0, 10000));
      await this.app.vault.adapter.write(this.path, `${JSON.stringify(this.state, null, 2)}\n`);
    });
    this.queue = operation.catch(() => {}); return operation;
  }
  async refresh() {
    const pending = this.list().filter(row => !row.acknowledged); this.lastError = "";
    this.status?.setText(t("Orbit reminders: {count}", { count: pending.length }));
    for (const modal of this.modals) modal.render();
    if (!this.plugin.settings.remindersEnabled || !this.plugin.getActor()) return;
    const unseen = pending.filter(row => !this.state.shown[row.id]);
    if (!unseen.length) return;
    // Show a persistent local status, not a new popup on each synchronization cycle.
    this.status?.setAttribute("title", t("Orbit: {count} new reminder(s). Open Show my reminders to review them.", { count: unseen.length }));
    const time = Date.now(); for (const row of unseen) this.state.shown[row.id] = time;
    await this.save();
  }
  async acknowledge(id) {
    const row = this.list().find(item => item.id === id);
    if (!row) throw new Error(t("Reminder changed or disappeared; refresh before acknowledging it."));
    this.state.acknowledged[id] = Date.now(); await this.save(); this.schedule();
    return { id, acknowledged: true, deviceLocal: true };
  }
  async open(row) {
    const current = this.list().find(item => item.id === row.id);
    if (!current) throw new Error(t("Reminder changed or disappeared; refresh before opening it."));
    if (current.kind === "page") {
      // list() just rechecked the scope, the archive and the review front matter for this path.
      const file = this.app.vault.getAbstractFileByPath(current.targetId);
      if (!file || file.extension !== "md" || file.path !== current.targetId) throw new Error(t("This page is no longer available."));
      const leaf = this.app.workspace.getLeavesOfType?.("markdown").find(item => item.view?.file === file) || this.app.workspace.getLeaf(false);
      return leaf.openFile(file);
    }
    const api = this.app.plugins.plugins[current.kind === "decision" ? "orbit-decisions" : current.kind === "document" ? "orbit-comments" : "orbit-board"]?.api;
    const method = current.kind === "decision" ? "openDecision" : current.kind === "document" ? "open" : "openTask";
    if (typeof api?.[method] !== "function") throw new Error(t("Enable the matching collaboration plugin to open this reminder."));
    await api[method](current.kind === "document" ? { topicId: current.targetId } : current.targetId);
  }
  async show() {
    // Diagnostics render inside the inbox instead of a toast; only an unloaded service refuses.
    if (this.disposed || !this.started) throw new Error(t("Local reminders are not ready."));
    // Orbit Notify's sidebar inbox replaces the modal when it is enabled.
    const notify = this.app.plugins?.plugins?.["orbit-notify"]?.api;
    if (notify?.version === 1 && typeof notify.open === "function") { await notify.open(); return; }
    const modal = new ReminderModal(this); this.modals.add(modal); modal.open();
  }
  dispose() { this.disposed = true; clearTimeout(this.timer); for (const modal of [...this.modals]) modal.close(); this.status?.remove(); }
}
class ReminderModal extends Modal {
  constructor(service) { super(service.app); this.service = service; }
  onOpen() { this.render(); }
  render() {
    this.contentEl.replaceChildren(); this.contentEl.createEl("h2", { text: t("My reminders") });
    this.contentEl.createEl("p", { text: t("Local inbox only. Other members see their own reminders after synchronization and opening Obsidian.") });
    let rows;
    try { rows = this.service.list().filter(row => !row.acknowledged); }
    catch (error) { this.contentEl.createEl("p", { cls: "orbit-identity-inline-error", text: t(error.message) }); return; }
    if (!rows.length) this.contentEl.createEl("p", { text: t("No pending reminders.") });
    // Bound the DOM without marking hidden entries as read.
    for (const row of rows.slice(0, 200)) {
      const item = this.contentEl.createDiv({ cls: "orbit-reminder" });
      item.createEl("h3", { text: row.title });
      item.createEl("p", { text: `${t(row.reason)}${row.due ? ` · ${row.due}` : ""}` });
      const error = item.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
      for (const [label, action] of [["Open item", () => this.service.open(row)], ["Acknowledge on this device", () => this.service.acknowledge(row.id)]]) {
        const button = item.createEl("button", { text: t(label) });
        button.addEventListener("click", () => { button.disabled = true; error.setText(""); void action().then(() => this.render()).catch(failure => { button.disabled = false; error.setText(t(failure.message)); }); });
      }
    }
    if (rows.length > 200) this.contentEl.createEl("p", { text: t("Showing the first 200 reminders. Acknowledge reviewed items to see more.") });
  }
  onClose() { this.service.modals.delete(this); this.contentEl.replaceChildren(); }
}
module.exports = { ReminderService, collectReminders };
