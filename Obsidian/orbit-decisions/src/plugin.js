"use strict";

const { Plugin, MarkdownView, EditorSuggest, TFile, setIcon } = require("obsidian");
const { t, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const permissions = require("../../orbit-core/collab/permissions");
const { manages } = require("./admin");
const { safePath, archivedPath } = require("../../orbit-core/storage/vault-paths");
const { place, followLayout } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");

const DECISION_LOCALES = [
  () => require("../../orbit-core/locales/shared/common"),
  () => require("../../orbit-core/locales/shared/board"),
  () => require("../../orbit-core/locales/shared/notify"),
  () => require("../../orbit-core/locales/shared/ui-dialogs"),
  () => require("../../orbit-core/locales/shared/ui-widgets"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/overlay"),
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/decisions"),
  () => require("../../orbit-core/locales/collab/decision-refusals"),
  () => require("../../orbit-core/locales/collab/board"),
  () => require("../../orbit-core/locales/collab/board-tasks"),
  () => require("../../orbit-core/locales/collab/discussion"),
  () => require("../../orbit-core/locales/collab/identity"),
  () => require("../../orbit-core/locales/collab/notify"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/ui-widgets"),
  () => require("../../orbit-core/locales/shared/keyed-list"),
];
registerCatalogs(DECISION_LOCALES);
const { splitLinePrefix, decisionBlocks } = require("./fences");
const { DecisionHomes } = require("./homes");
const { errorMessage, coded, endRefusal, notifyError } = require("./errors");
const { provider, COMMENTS_MISSING, commentsApi, retireComments, requireIdentity } = require("./providers");

const WARM_RETRY_MS = 60000;
const MAX_SLASH_LINE = 4096;
const MAX_SLASH_QUERY = 12;
const HISTORY_NOT_SYNCED = "The history files may not have synced yet.";

let quickModule = null;
let requestsMixed = false;
const quickVotes = () => (quickModule ||= require("./quick"));
const cards = () => require("./card");
const dialogs = () => require("./dialog/shell");
const forms = () => require("./modals");
const notes = () => require("./blocks");
const views = () => require("./vote-view");
const rules = () => require("./results");
const listing = () => require("./lists");
const ui = () => require("./ui");
const blockedAtLine = (...args) => require("../../orbit-core/collab/placement").blockedAtLine(...args);
const reviewsOf = app => require("../../orbit-core/collab/trajectory").reviewsByDecision(app);

const SLASH_COMMANDS = Object.freeze([
  Object.freeze({ id: "vote", names: ["vote", "投票"], title: "Start a vote", note: "Question and options, right here", icon: "vote" }),
  Object.freeze({ id: "decision", names: ["decision", "决策"], title: "New decision…", note: "Every setting in one dialog", icon: "scale" }),
]);
const slashMatches = query => SLASH_COMMANDS.filter(command => command.names.some(name => name.startsWith(String(query || "").toLowerCase())));

class DecisionSlashSuggest extends EditorSuggest {
  constructor(app, plugin) { super(app); this.plugin = plugin; }
  onTrigger(cursor, editor, file) {
    if (!file || !safePath(file.path) || archivedPath(file.path, this.app)) return null;
    const raw = editor.getLine(cursor.line);
    if (typeof raw !== "string" || raw.length > MAX_SLASH_LINE) return null;
    const before = raw.slice(0, cursor.ch);
    if (!before.includes("/")) return null;
    const parts = splitLinePrefix(before);
    if (!parts.body.startsWith("/")) return null;
    const query = parts.body.slice(1);
    if (query.length > MAX_SLASH_QUERY || /[\s/]/.test(query)) return null;
    if (!slashMatches(query).length) return null;
    if (blockedAtLine(editor, cursor.line, before)) return null;
    return { start: { line: cursor.line, ch: before.length - parts.body.length }, end: cursor, query };
  }
  getSuggestions(context) { return slashMatches(context?.query); }
  renderSuggestion(command, el) {
    const { element } = ui();
    el.addClass?.("orbit-decisions-suggestion");
    const icon = element(el, "span", undefined, "orbit-decisions-suggestion-icon");
    if (typeof setIcon === "function") setIcon(icon, command.icon);
    const text = element(el, "div", undefined, "orbit-decisions-suggestion-text");
    element(text, "div", t(command.title), "orbit-decisions-suggestion-title");
    element(text, "small", t(command.note), "orbit-decisions-suggestion-note");
  }
  selectSuggestion(command) {
    const context = this.context; if (!context) return;
    void this.plugin.guard(() => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.editor !== context.editor) throw new Error("Return to the original Markdown editor.");
      const api = requireIdentity(this.app);
      const { lineInsertPrefix, captureSource } = notes();
      context.editor.replaceRange("", context.start, context.end); context.editor.setCursor(context.start);
      const lineText = context.editor.getLine(context.start.line) || "";
      const prefix = lineInsertPrefix(lineText, context.editor, context.start.line);
      const parts = splitLinePrefix(lineText);
      const replaceEmptyLine = !parts.body.trim();
      const range = replaceEmptyLine
        ? { from: { line: context.start.line, ch: 0 }, to: { line: context.start.line, ch: lineText.length } }
        : { from: context.start, to: context.start };
      const source = captureSource(this.app, context.editor, view, { range, prefix, replaceEmptyLine });
      this.close();
      if (command?.id === "vote") this.plugin.quickVote(source);
      else new (forms().CreateDecisionModal)(this.plugin, source, api.getActor()).open();
    });
  }
}
const LIST_REASONS = Object.freeze({ few: "it needs at least two items", nesting: "the list levels are unclear", outside: "other text is selected" });

class OrbitDecisionsPlugin extends Plugin {
  onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-decisions", build: this.manifest?.version });
    if (typeof permissions.configurePermissions === "function") permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.active = true;
    this.lifetime = new AbortController();
    try { this.startup = startupScheduler(this.app); } catch (error) { this.startup = null; this.logger?.warn?.("decisions.scheduler-missing", { error: error?.message || "Error" }); }
    void followLayout(this);
    this.renderers = new Set();
    this.modals = new Set();
    this.api = {
      version: 1,
      openDecision: (id, options) => this.guard(() => this.openDecision(id, options)),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      proposeFromTask: id => this.proposeFromTask(id),
      create: defaults => this.create(defaults),
      locate: id => this.locate(id),
      vote: (id, choices) => this.vote(id, choices),
      documentBound: id => { try { return this.homes?.bound(id) || null; } catch { return null; } },
      placements: () => { try { return Object.fromEntries([...(this.homes?.byPath || [])].map(([path, ids]) => [path, [...ids]])); } catch { return {}; } },
      query: () => provider(this.app)?.list("decision") || [],
      request: request => this.request(request),
    };
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.watchHomes();
    this.watchViews();
    this.registerEditorSuggest(new DecisionSlashSuggest(this.app, this));
    this.registerMarkdownCodeBlockProcessor("orbit-decision", (source, container, context) => {
      try {
        const { blockId, renderArchivedBlock } = notes();
        const id = blockId(source);
        if (archivedPath(context.sourcePath, this.app)) { renderArchivedBlock(container, provider(this.app)?.get("decision", id)); return; }
        context.addChild(new (cards().DecisionCardChild)(container, this, id, context.sourcePath));
      } catch (error) {
        ui().element(container, "p", t("Invalid orbit-decision block: {message}", { message: errorMessage(error) }), "orbit-decisions-missing");
      }
    });
    this.addCommand({
      id: "insert-decision",
      name: t("Insert a new decision"),
      editorCallback: (editor, context) => this.guard(() => {
        const api = requireIdentity(this.app);
        const source = notes().commandSource(this.app, editor, context);
        new (forms().CreateDecisionModal)(this, source, api.getActor()).open();
      }),
    });
    this.addCommand({
      id: "start-vote",
      name: t("Start a vote at the cursor"),
      editorCallback: (editor, context) => this.guard(() => {
        requireIdentity(this.app);
        const offer = this.listOffer(editor, context);
        if (offer?.parsed.ok) { this.listToVote(editor, context, offer); return; }
        this.quickVote(notes().commandSource(this.app, editor, context));
      }),
    });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => this.offerListVote(menu, editor, info)));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => quickModule?.openQuickVote()?.close()));
    this.addCommand({
      id: "open-decision",
      name: t("Browse decisions or open the selected reference"),
      callback: () => this.guard(() => {
        const selection = this.app.workspace.getActiveViewOfType(MarkdownView)?.editor.getSelection().trim() || "";
        if (selection) {
          try { this.openDecision(notes().referenceId(selection)); return; } catch {}
        }
        new (forms().OpenDecisionModal)(this, selection).open();
      }),
    });
    this.startup?.mark?.("decisions:onload-end");
  }

  watchHomes() {
    this.homes = new DecisionHomes(this);
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { void this.homes?.index(file).then(changed => { if (changed) this.refreshViews(); }); }));
    if (typeof vault?.on === "function") this.registerEvent(vault.on("rename", (file, previous) => this.homes?.rename(file, previous)));
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => { if (this.homes?.scanned) this.scheduleHomes("decisions:backfill", () => this.learnPlacements()); }));
    this.scheduleHomes("decisions:homes", async ({ signal }) => {
      const changed = await this.homes?.scan({ signal });
      if (changed && this.active) this.refreshViews();
      await this.learnPlacements();
    });
  }

  scheduleHomes(label, task) {
    if (!this.startup) return;
    void this.startup.schedule(task, { priority: "idle", label, signal: this.lifetime?.signal }).catch(error => {
      if (error?.name !== "AbortError") this.logger?.warn?.("decisions.homes-task-failed", { label, error: error?.message || "Error" });
    });
  }

  async learnPlacements() {
    if (!this.active || !this.homes) return false;
    const learned = await this.homes.fromGit();
    if (!learned || !this.active) return false;
    this.app.workspace.trigger("orbit-collab:changed");
    this.refreshViews();
    return true;
  }

  watchViews() {
    const workspace = this.app.workspace;
    try {
      this.register(changeBus(this.app).subscribe(["store.records", "identity.actor"], (detail, kind) => {
        if (kind === "store.records") this.recordsChanged(Array.isArray(detail?.keys) ? detail.keys : null);
        else this.cardsChanged();
      }));
    } catch (error) { this.logger?.warn?.("decisions.change-bus-missing", { error: error?.message || "Error" }); }
    this.registerEvent(workspace.on("orbit-collab:changed", detail => { if (!detail || typeof detail !== "object" || !Object.hasOwn(detail, "keys")) this.recordsChanged(null); }));
    for (const event of ["orbit-identity:changed", "orbit-identity:lifecycle", "orbit-language:changed"]) this.registerEvent(workspace.on(event, () => this.cardsChanged()));
  }

  recordsChanged(keys) {
    for (const renderer of [...(this.renderers || [])]) renderer.recordsChanged?.(keys);
  }

  cardsChanged() {
    for (const renderer of [...(this.renderers || [])]) if (typeof renderer.recordsChanged === "function") renderer.refreshSoon?.();
  }

  enqueue(action) {
    const run = (this.writes || Promise.resolve()).then(action);
    this.writes = run.catch(() => {});
    return run;
  }

  refreshViews() { for (const renderer of [...(this.renderers || [])]) (renderer.refreshSoon || renderer.refresh)?.call(renderer); }

  track(modal) {
    if (!modal || typeof modal.onClose !== "function") return modal;
    this.modals.add(modal);
    const close = modal.onClose.bind(modal);
    modal.onClose = () => { this.modals.delete(modal); close(); };
    return modal;
  }

  warmDecision(id, { retry = false } = {}) {
    const api = provider(this.app);
    if (!api || (typeof api.thaw !== "function" && typeof api.warming !== "function")) return null;
    if (!retry && this.warmErrors?.has(id) && Date.now() - (this.warmFailedAt?.get(id) || 0) < WARM_RETRY_MS) return null;
    this.warming ||= new Map();
    if (this.warming.has(id)) return this.warming.get(id);
    const key = `decision/${id}`;
    const start = () => {
      if (typeof api.warming === "function" && (!retry || typeof api.thaw !== "function")) {
        api.get("decision", id);
        return api.warming([key]);
      }
      return api.thaw({ keys: [key] });
    };
    const settle = failure => {
      this.warming.delete(id);
      const warm = !failure && !views().coldDecision(api, id);
      if (warm) {
        this.warmErrors?.delete(id);
        this.warmFailedAt?.delete(id);
      } else {
        (this.warmErrors ||= new Map()).set(id, failure ? errorMessage(failure) : t(HISTORY_NOT_SYNCED));
        (this.warmFailedAt ||= new Map()).set(id, Date.now());
        this.logger?.warn?.("decisions.warm-failed", { retry, error: failure?.message || "still-cold" });
      }
      if (this.active) this.refreshViews();
      return warm;
    };
    let started;
    try { started = Promise.resolve(start()); } catch (error) { started = Promise.reject(error); }
    const run = started.then(() => settle(null), error => settle(error || new Error("Unknown error")));
    this.warming.set(id, run);
    return run;
  }
  async vote(id, choices) {
    try {
      const actor = provider(this.app)?.getActor?.() || "";
      const api = requireIdentity(this.app, actor);
      if (!this.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      if (typeof id === "string" && id) await this.thawDecision(api, id);
      const { hasConflicts, pageDeleted, voteState, isReviewDecision } = views();
      const decision = typeof id === "string" && id ? api.get("decision", id) : null;
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      if (decision.archived || pageDeleted(this.app, decision)) throw new Error("This decision is archived. Unarchive it to vote again.");
      if (isReviewDecision(this.app, decision)) throw new Error("Answer a review on its page: approve it or request changes.");
      const values = decision.values, vote = voteState(api, decision);
      if (vote?.phase !== "voting") throw new Error(vote?.phase === "draft" ? "Voting has not started yet." : "Voting has ended.");
      if (vote.counting) throw new Error("The deadline has passed and the votes are being counted.");
      if (values.eligible?.length && !values.eligible.includes(actor)) throw new Error("This identity is not eligible for this decision.");
      const list = [...new Set(Array.isArray(choices) ? choices : [choices])], allowed = new Set((values.options || []).map(item => item.id));
      if (list.includes("other")) throw new Error("Type your Other response before saving.");
      if (!list.length || !list.every(choice => typeof choice === "string" && allowed.has(choice))) throw new Error("Unknown ballot option.");
      if (values.mode !== "multiple" && list.length !== 1) throw new Error("Choose the required number of options.");
      const own = api.get("ballot", `${id}--${actor}`);
      if (hasConflicts(own)) throw new Error("Your ballot has conflicts. Review More before saving.");
      await api.mutate("ballot", `${id}--${actor}`, { decisionId: id, choices: list, otherText: "", withdrawn: false }, { expectedHeads: own ? own.heads : [] });
      this.refreshViews();
      return { decisionId: id, choices: list };
    } catch (error) { throw new Error(errorMessage(error)); }
  }

  async thawDecision(api, id) {
    if (views().coldDecision(api, id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] });
  }

  endVote(id, { expectedHeads, choice = "", actor } = {}) {
    return this.enqueue(async () => {
      const api = requireIdentity(this.app, actor);
      await this.thawDecision(api, id);
      const { sameHeads, effective, voteState, teamOf } = views(), { endPlan, tieBreakerOf } = rules();
      const decision = api.get("decision", id), me = api.getActor();
      if (!decision) throw coded("not-found", "Decision unavailable.");
      if (!manages(api, decision, me)) throw coded("not-owner", "Only the decision owner can end the vote.");
      if (!sameHeads(expectedHeads, decision.heads)) throw coded("stale", "The decision changed during this action. Review the refreshed record and try again.");
      const now = Date.now();
      const plan = endPlan(effective(this.app, decision), voteState(api, decision, now), { actor: me, tieBreaker: tieBreakerOf(api), choice, review: reviewsOf(this.app).has(id),
        stopTie: teamOf(api).decisionFormat >= 2, admin: decision.values.owner !== me, now });
      if (!plan.ok) throw endRefusal(plan, api);
      if (choice && !plan.choice) throw coded("stale", "The votes changed while you chose. Review them and end the vote again.");
      return api.mutate("decision", id, plan.patch, { expectedHeads: decision.heads });
    });
  }

  repairVote(id, { expectedHeads, actor, patch } = {}) {
    return this.enqueue(async () => {
      const api = requireIdentity(this.app, actor);
      await this.thawDecision(api, id);
      const { sameHeads } = views(), { repairable, REPAIRABLE } = rules();
      const decision = api.get("decision", id), me = api.getActor();
      if (!decision) throw coded("not-found", "Decision unavailable.");
      if (decision.values.owner !== me) throw coded("not-owner", "Only the decision owner can resolve its conflict.");
      if (!sameHeads(expectedHeads, decision.heads)) throw coded("stale", "The decision changed during this action. Review the refreshed record and try again.");
      if (!repairable(decision)) throw coded("conflict", "Only a conflict in the status, result or deadline can be resolved here.");
      const fields = Object.keys(patch || {});
      if (fields.some(field => !REPAIRABLE.includes(field)) || Object.keys(decision.conflicts).some(field => !fields.includes(field))) {
        throw coded("invalid", "Choose a value for every conflicting field: {fields}.", { fields: Object.keys(decision.conflicts).join(", ") });
      }
      const kept = { ...decision.values, ...patch }, ids = [...(kept.options || []).map(item => item.id), ...(kept.allowOther ? ["other"] : [])];
      if (kept.status === "closed" && kept.mode !== "multiple" && !ids.includes(kept.outcome)) throw coded("invalid", "Choose a result for a closed vote.");
      if (kept.status !== "closed" && kept.outcome) throw coded("invalid", "An open vote has no result: choose Closed, or no result.");
      return api.mutate("decision", id, patch, { expectedHeads: decision.heads, resolve: true });
    });
  }

  quickVote(source, { title = "", options = [] } = {}) {
    const actor = requireIdentity(this.app).getActor();
    const { cursorRect, restoreEditor } = notes();
    return new (quickVotes().QuickVote)(this.app, {
      title, options, replace: source.replace, anchor: () => cursorRect(source.editor, source.from),
      onSubmit: values => this.createInPlace(source, actor, values),
      onMore: values => new (forms().CreateDecisionModal)(this, source, actor, { title: values.title, options: values.labels, closesAt: values.closesAt, expand: true }).open(),
      onCancel: () => restoreEditor(source),
      owner: this,
    }).open();
  }

  async createInPlace(source, actor, values) {
    if (values.closesAt && Date.parse(values.closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    source.assertCurrent();
    const api = requireIdentity(this.app, actor);
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    source.assertCurrent();
    const id = newId();
    await this.enqueue(() => api.mutate("decision", id, { title: values.title, options: values.labels.map((label, index) => ({ id: `option-${index + 1}`, label })),
      mode: "single", allowOther: true, eligible: [], quorum: 1, closesAt: values.closesAt || "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team" }));
    let placement = null;
    try { placement = notes().insertBlock(source, id); } catch (error) { new (forms().CreatedModal)(this, id, error).open(); }
    if (placement) this.offerStartUndo(id, placement);
  }

  offerStartUndo(id, placement) {
    return ui().undoToast(globalThis.activeDocument || globalThis.document, {
      text: t("Vote started"), undoName: t("Undo: delete this vote and take it out of the note"), owner: this,
      onUndo: () => this.guard(() => this.undoStart(id, placement)),
    });
  }

  notify(text, tone = "neutral") {
    return require("../../orbit-core/ui/overlay").toast(globalThis.activeDocument || globalThis.document, { text, tone, owner: this });
  }

  async undoStart(id, placement) {
    const api = requireIdentity(this.app), decision = api.get("decision", id);
    if (!decision) throw new Error("This vote is no longer available.");
    await this.enqueue(() => this.deleteDecision(id, decision.heads, { notice: false }));
    try { await notes().removePlacement(this.app, placement); this.notify(t("Vote removed.")); }
    catch (error) { this.notify(t("The vote was deleted, but its block could not be taken out of the note: {message}", { message: errorMessage(error) }), "warning"); }
  }

  offerListVote(menu, editor, info) {
    const offer = this.listOffer(editor, info);
    if (!offer) return;
    menu.addItem(item => {
      item.setTitle(offer.parsed.ok ? t("Turn into a vote") : t("Turn into a vote: {reason}", { reason: t(LIST_REASONS[offer.parsed.code] || "the list cannot become options") }));
      item.setIcon?.("vote");
      if (!offer.parsed.ok) { item.setDisabled?.(true); return; }
      item.onClick(() => { void this.guard(() => this.listToVote(editor, info, offer)); });
    });
  }
  listOffer(editor, info) {
    const file = info?.file;
    if (!this.active || !file || file.extension !== "md" || !safePath(file.path) || archivedPath(file.path, this.app) || !editor?.somethingSelected?.()) return null;
    const from = editor.getCursor("from"), to = editor.getCursor("to");
    const last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line, lines = [];
    for (let line = from.line; line <= last; line++) lines.push(editor.getLine(line));
    const { listItem, parseListSelection } = listing();
    if (!lines.some(line => listItem(line))) return null;
    if (blockedAtLine(editor, from.line)) return null;
    const parsed = parseListSelection(lines, from.line > 0 ? editor.getLine(from.line - 1) : "");
    return parsed.code === "no-list" ? null : { parsed, start: from.line };
  }
  listToVote(editor, info, { parsed, start }) {
    requireIdentity(this.app);
    const last = start + parsed.to;
    const range = { from: { line: start + parsed.from, ch: 0 }, to: { line: last, ch: editor.getLine(last).length } };
    this.quickVote(notes().captureSource(this.app, editor, info, { range, replace: true, prefix: parsed.prefix || "" }), { title: parsed.question, options: parsed.options });
  }

  async saveReference(id) {
    const api = requireIdentity(this.app); await api.workspace.ensureStore();
    const path = `${place("decisions")}/${id}.md`;
    if (await this.app.vault.adapter.exists(path)) return path;
    const { REFERENCE_HEADING, decisionBlock } = notes();
    await api.workspace.createDocument(path, `---\nworkspace: agent\n---\n\n${REFERENCE_HEADING}\n\n${decisionBlock(id)}\n`);
    return path;
  }

  async create(defaults = {}) {
    const api = requireIdentity(this.app);
    new (forms().CreateDecisionModal)(this, null, api.getActor(), defaults).open();
  }

  async locate(id) {
    const review = reviewsOf(this.app).get(id);
    if (review && this.app.vault.getAbstractFileByPath(review.path) instanceof TFile) return { path: review.path, line: 0 };
    const reference = `${place("decisions")}/${id}.md`;
    const key = String(id || "").toLowerCase(), blockIn = text => decisionBlocks(text).find(block => block.id === key);
    const usable = file => file instanceof TFile && file.extension === "md" && safePath(file.path) && !archivedPath(file.path, this.app);
    const inFile = async file => {
      let text = "";
      try { text = await this.app.vault.cachedRead(file); } catch { return null; }
      const block = blockIn(text);
      return block ? { path: file.path, line: block.line } : null;
    };
    const indexed = async () => {
      for (const path of this.homes?.ids().get(key) || []) {
        if (path === reference) continue;
        const file = this.app.vault.getAbstractFileByPath(path), found = usable(file) ? await inFile(file) : null;
        if (found) return found;
      }
      return null;
    };
    const known = await indexed();
    if (known) return known;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const file = leaf.view?.file;
      if (file?.path === reference) continue;
      const block = usable(file) ? blockIn(leaf.view.editor?.getValue?.() ?? "") : null;
      if (block) return { path: file.path, line: block.line };
    }
    if (this.homes && !this.homes.scanned && await this.homes.scan()) {
      const found = await indexed();
      if (found) return found;
    }
    if (this.app.vault.getAbstractFileByPath(reference) instanceof TFile) return { path: reference, line: 0 };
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

  async deleteDecision(id, expectedHeads, { notice = true } = {}) {
    const api = requireIdentity(this.app);
    if (typeof api.purge !== "function") throw new Error("Update Orbit Identity to delete decisions.");
    const keys = await api.purge("decision", id, { expectedHeads });
    const file = this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`);
    if (file instanceof TFile) {
      try { if (notes().generatedReference(await this.app.vault.read(file), id)) await this.app.fileManager.trashFile(file); }
      catch (error) { if (notice) this.notify(t("The decision was deleted, but its note could not be moved to the trash: {message}", { message: errorMessage(error) }), "warning"); }
    }
    if (notice) this.offerUndo(id);
    return keys;
  }

  offerUndo(id) {
    const api = provider(this.app);
    let receipt = "";
    try { receipt = api?.hidden?.("decision", id)?.receipt || ""; } catch { receipt = ""; }
    if (!receipt || typeof api.restore !== "function") { this.notify(t("Decision deleted.")); return; }
    ui().undoToast(globalThis.activeDocument || globalThis.document, {
      text: t("Decision deleted."), owner: this,
      onUndo: () => this.guard(async () => { await api.restore(receipt); this.notify(t("Decision restored.")); }),
    });
  }

  async proposeFromTask(id) {
    const api = requireIdentity(this.app);
    const { hasConflicts, priorityOf } = views();
    let task = api.get("task", id);
    if (!task || hasConflicts(task)) throw new Error("Refresh the source task or request before proposing a decision.");
    let note = "";
    if (["mention", "request"].includes(task.nativeKind) && task.source && !task.source.managed && !task.source.stable && typeof api.workspace?.pinTask === "function") {
      try { task = await api.workspace.pinTask(id, { expectedHeads: task.heads }) || api.get("task", id) || task; }
      catch (error) { note = t("The source line was not pinned, so editing its text later may unlink this decision: {message}", { message: errorMessage(error) }); }
    }
    new (forms().CreateDecisionModal)(this, null, api.getActor(), { title: task.values.title, taskId: id, eligible: task.assignees || (task.values.assignee ? [task.values.assignee] : []), draft: true, priority: priorityOf(task.values), note }).open();
  }

  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    for (const renderer of [...this.renderers]) renderer.mountDiscussion(true);
  }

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
      } catch {}
    }
    if (renderer?.discussionCleanup?.open) {
      renderer.discussionCleanup.open({ scroll: true });
      return true;
    }
    return this.openDecision(id, { discussion: true });
  }

  openDecision(id, options = {}) {
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    new (dialogs().DecisionModal)(this, notes().blockId(JSON.stringify({ id })), { discussion: options?.discussion === true, ballot: options?.ballot === true, commentId: options?.commentId || "" }).open();
    return true;
  }

  async copy(text) {
    if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable. Select and copy the reference manually.");
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  }

  async guard(action, feedback = null) {
    if (feedback) ui().report(feedback, "");
    try { return await action(); } catch (error) {
      this.logger?.warn?.("decisions.action-failed", { code: typeof error?.code === "string" ? error.code : "", error: error?.message || String(error) });
      if (feedback && feedback.isConnected !== false) ui().report(feedback, errorMessage(error), "error");
      else notifyError(error);
      return false;
    }
  }

  request(request) {
    return mixRequests().prototype.request.call(this, request);
  }

  onunload() {
    this.active = false;
    this.lifetime?.abort();
    void this.logger?.dispose().catch(() => {});
    this.api = undefined;
    this.homes?.dispose();
    quickModule?.openQuickVote()?.close();
    for (const modal of [...this.modals]) modal.close();
    for (const renderer of [...this.renderers]) renderer.unload();
    try { require("../../orbit-core/ui/overlay").closeOverlays?.(this); }
    catch (error) { this.logger?.warn?.("decisions.overlays-close-failed", { error: error?.message || "Error" }); }
    releaseKitStyles(this);
  }
}

function mixRequests() {
  const { DecisionRequests } = require("./agent");
  if (requestsMixed) return DecisionRequests;
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(DecisionRequests.prototype))) {
    if (name !== "constructor" && !Object.hasOwn(OrbitDecisionsPlugin.prototype, name)) Object.defineProperty(OrbitDecisionsPlugin.prototype, name, descriptor);
  }
  requestsMixed = true;
  return DecisionRequests;
}

module.exports = OrbitDecisionsPlugin;
