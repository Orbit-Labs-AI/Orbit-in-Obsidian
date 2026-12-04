"use strict";

const { Plugin, MarkdownView, EditorSuggest, TFile, setIcon } = require("obsidian");
const { t, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const permissions = require("../../orbit-core/collab/permissions");
const { safePath, archivedPath } = require("../../orbit-core/storage/vault-paths");
const { place, followLayout } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
const { splitLinePrefix, decisionBlocks } = require("./fences");
const { DecisionHomes } = require("./homes");
const { errorMessage, coded, endRefusal, notifyError } = require("./errors");
const { provider, manages, isAdmin, COMMENTS_MISSING, commentsApi, retireComments, requireIdentity } = require("./providers");

registerCatalogs([
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/keyed-list"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/decisions"),
  () => require("../../orbit-core/locales/collab/decision-refusals"),
  () => require("../../orbit-core/locales/collab/board"),
  () => require("../../orbit-core/locales/collab/board-tasks"),
  () => require("../../orbit-core/locales/collab/identity"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
]);

let quickModule = null, requestsMixed = false;
const quickVotes = () => (quickModule ||= require("./quick"));
const dialogs = () => require("./dialog/shell");
const forms = () => require("./modals");
const notes = () => require("./blocks");
const views = () => require("./vote-view");
const rules = () => require("./results");
const ui = () => require("./ui");
const blockedAtLine = (...a) => require("../../orbit-core/collab/placement").blockedAtLine(...a);
const reviewsOf = app => require("../../orbit-core/collab/trajectory").reviewsByDecision(app);

const SLASH_COMMANDS = [
  { id: "vote", names: ["vote", "投票"], title: "Start a vote", note: "Question and options, right here", icon: "vote" },
  { id: "decision", names: ["decision", "决策"], title: "New decision…", note: "Every setting in one dialog", icon: "scale" },
];
const slashMatches = q => SLASH_COMMANDS.filter(c => c.names.some(n => n.startsWith(String(q || "").toLowerCase())));
const LIST_REASONS = { few: "it needs at least two items", nesting: "the list levels are unclear", outside: "other text is selected" };

class DecisionSlashSuggest extends EditorSuggest {
  constructor(app, plugin) { super(app); this.plugin = plugin; }

  onTrigger(cursor, editor, file) {
    if (!file || !safePath(file.path) || archivedPath(file.path, this.app)) return null;
    const raw = editor.getLine(cursor.line);
    if (typeof raw !== "string" || raw.length > 4096) return null;
    const before = raw.slice(0, cursor.ch);
    if (!before.includes("/")) return null;
    const parts = splitLinePrefix(before);
    if (!parts.body.startsWith("/")) return null;
    const query = parts.body.slice(1);
    if (query.length > 12 || /[\s/]/.test(query) || !slashMatches(query).length || blockedAtLine(editor, cursor.line, before)) return null;
    return { start: { line: cursor.line, ch: before.length - parts.body.length }, end: cursor, query };
  }

  getSuggestions(context) { return slashMatches(context?.query); }

  renderSuggestion(command, box) {
    const { el } = ui();
    box.addClass?.("od-flex");
    const icon = el(box, "span", "od-ico");
    if (typeof setIcon === "function") setIcon(icon, command.icon);
    const text = el(box, "div", "od-col");
    el(text, "div", "", t(command.title));
    el(text, "small", "od-sub", t(command.note));
  }

  selectSuggestion(command) {
    const ctx = this.context;
    if (!ctx) return;
    void this.plugin.guard(() => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.editor !== ctx.editor) throw new Error("Return to the original Markdown editor.");
      const api = requireIdentity(this.app), { lineInsertPrefix, captureSource } = notes();
      ctx.editor.replaceRange("", ctx.start, ctx.end);
      ctx.editor.setCursor(ctx.start);
      const lineText = ctx.editor.getLine(ctx.start.line) || "", replaceEmptyLine = !splitLinePrefix(lineText).body.trim();
      const range = replaceEmptyLine ? { from: { line: ctx.start.line, ch: 0 }, to: { line: ctx.start.line, ch: lineText.length } } : { from: ctx.start, to: ctx.start };
      const source = captureSource(this.app, ctx.editor, view, { range, prefix: lineInsertPrefix(lineText, ctx.editor, ctx.start.line), replaceEmptyLine });
      this.close();
      if (command?.id === "vote") this.plugin.quickVote(source);
      else new (forms().CreateDecisionModal)(this.plugin, source, api.getActor()).open();
    });
  }
}

class OrbitDecisionsPlugin extends Plugin {
  onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-decisions", build: this.manifest?.version });
    permissions.configurePermissions?.({ isAdmin: login => isAdmin(this.app, login) });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.active = true;
    this.lifetime = new AbortController();
    try { this.startup = startupScheduler(this.app); } catch (e) { this.startup = null; this.logger?.warn?.("decisions.scheduler-missing", { error: e?.message || "Error" }); }
    void followLayout(this);
    this.renderers = new Set();
    this.modals = new Set();
    this.commands = [];
    this.api = {
      version: 1,
      openDecision: (id, opts) => this.guard(() => this.openDecision(id, opts)),
      mountDecisionDetail: (containerEl, id, opts) => this.mountDecisionDetail(containerEl, id, opts),
      openDiscussion: (id, opts) => this.openDiscussion(id, opts),
      proposeFromTask: id => this.proposeFromTask(id),
      create: defaults => this.create(defaults),
      locate: id => this.locate(id),
      vote: (id, choices) => this.vote(id, choices),
      documentBound: id => { try { return this.homes?.bound(id) || null; } catch { return null; } },
      placements: () => { try { return Object.fromEntries([...(this.homes?.byPath || [])].map(([p, ids]) => [p, [...ids]])); } catch { return {}; } },
      query: () => provider(this.app)?.list("decision") || [],
      request: req => this.request(req),
    };
    const ws = this.app.workspace;
    this.registerEvent(ws.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(ws.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.watchHomes();
    this.watchViews();
    this.registerEditorSuggest(new DecisionSlashSuggest(this.app, this));
    this.registerMarkdownCodeBlockProcessor("orbit-decision", (source, container, ctx) => {
      try {
        const { blockId, renderArchivedBlock } = notes(), id = blockId(source);
        if (archivedPath(ctx.sourcePath, this.app)) { renderArchivedBlock(container, provider(this.app)?.get("decision", id)); return; }
        ctx.addChild(new (require("./card").DecisionCardChild)(container, this, id, ctx.sourcePath));
      } catch (e) { ui().element(container, "p", t("Invalid orbit-decision block: {message}", { message: errorMessage(e) }), "orbit-decisions-missing"); }
    });
    this.addNamedCommand("insert-decision", "Insert a new decision", {
      editorCallback: (editor, ctx) => this.guard(() => new (forms().CreateDecisionModal)(this, notes().commandSource(this.app, editor, ctx), requireIdentity(this.app).getActor()).open()),
    });
    this.addNamedCommand("start-vote", "Start a vote at the cursor", {
      editorCallback: (editor, ctx) => this.guard(() => {
        requireIdentity(this.app);
        const offer = this.listOffer(editor, ctx);
        if (offer?.parsed.ok) this.listToVote(editor, ctx, offer); else this.quickVote(notes().commandSource(this.app, editor, ctx));
      }),
    });
    this.addNamedCommand("open-decision", "Browse decisions or open the selected reference", {
      callback: () => this.guard(() => {
        const sel = this.app.workspace.getActiveViewOfType(MarkdownView)?.editor.getSelection().trim() || "";
        if (sel) { try { this.openDecision(notes().referenceId(sel)); return; } catch {} }
        new (forms().OpenDecisionModal)(this, sel).open();
      }),
    });
    this.registerEvent(ws.on("editor-menu", (menu, editor, info) => this.offerListVote(menu, editor, info)));
    this.registerEvent(ws.on("active-leaf-change", () => quickModule?.openQuickVote()?.close()));
    this.startup?.mark?.("decisions:onload-end");
  }

  addNamedCommand(id, key, spec) { this.commands.push({ cmd: this.addCommand({ id, name: t(key), ...spec }) || { id }, key }); }

  relabelCommands() {
    const prefix = `${this.manifest?.id || "orbit-decisions"}:`, reg = this.app.commands?.commands;
    for (const { cmd, key } of this.commands || []) {
      const name = t(key);
      cmd.name = name;
      if (reg?.[`${prefix}${cmd.id}`]) reg[`${prefix}${cmd.id}`].name = name;
    }
  }

  watchHomes() {
    this.homes = new DecisionHomes(this);
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", f => { void this.homes?.index(f).then(c => { if (c) this.refreshViews(); }); }));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("rename", (f, prev) => this.homes?.rename(f, prev)));
      this.registerEvent(vault.on("delete", f => { if (this.homes?.remove(f)) this.refreshViews(); }));
    }
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => { if (this.homes?.scanned) this.scheduleHomes("decisions:backfill", () => this.learnPlacements()); }));
    this.scheduleHomes("decisions:homes", async ({ signal }) => { if (await this.homes?.scan({ signal }) && this.active) this.refreshViews(); await this.learnPlacements(); });
  }

  scheduleHomes(label, task) {
    this.startup?.schedule(task, { priority: "idle", label, signal: this.lifetime?.signal }).catch(e => {
      if (e?.name !== "AbortError") this.logger?.warn?.("decisions.homes-task-failed", { label, error: e?.message || "Error" });
    });
  }

  async learnPlacements() {
    if (!this.active || !this.homes || !await this.homes.fromGit() || !this.active) return false;
    this.app.workspace.trigger("orbit-collab:changed");
    this.refreshViews();
    return true;
  }

  watchViews() {
    const ws = this.app.workspace;
    try {
      this.register(changeBus(this.app).subscribe(["store.records", "identity.actor"], (detail, kind) => {
        if (kind === "store.records") this.recordsChanged(Array.isArray(detail?.keys) ? detail.keys : null); else this.cardsChanged();
      }));
    } catch (e) { this.logger?.warn?.("decisions.change-bus-missing", { error: e?.message || "Error" }); }
    this.registerEvent(ws.on("orbit-collab:changed", d => { if (!d || typeof d !== "object" || !Object.hasOwn(d, "keys")) this.recordsChanged(null); }));
    for (const ev of ["orbit-identity:changed", "orbit-identity:lifecycle"]) this.registerEvent(ws.on(ev, () => this.cardsChanged()));
    this.registerEvent(ws.on("orbit-language:changed", () => { this.relabelCommands(); this.cardsChanged(); }));
  }

  recordsChanged(keys) { for (const r of [...(this.renderers || [])]) r.recordsChanged?.(keys); }
  cardsChanged() { for (const r of [...(this.renderers || [])]) if (typeof r.recordsChanged === "function") r.refreshSoon?.(); }
  refreshViews() { for (const r of [...(this.renderers || [])]) (r.refreshSoon || r.refresh)?.call(r); }
  enqueue(action) { const run = (this.writes || Promise.resolve()).then(action); this.writes = run.catch(() => {}); return run; }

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
    if (!retry && this.warmErrors?.has(id) && Date.now() - (this.warmFailedAt?.get(id) || 0) < 60000) return null;
    this.warming ||= new Map();
    if (this.warming.has(id)) return this.warming.get(id);
    const key = `decision/${id}`;
    const settle = err => {
      this.warming.delete(id);
      const warm = !err && !views().coldDecision(api, id);
      if (warm) {
        this.warmErrors?.delete(id);
        this.warmFailedAt?.delete(id);
      } else {
        (this.warmErrors ||= new Map()).set(id, err ? errorMessage(err) : t("The history files may not have synced yet."));
        (this.warmFailedAt ||= new Map()).set(id, Date.now());
        this.logger?.warn?.("decisions.warm-failed", { retry, error: err?.message || "still-cold" });
      }
      if (this.active) this.refreshViews();
      return warm;
    };
    let started;
    try { started = Promise.resolve(typeof api.warming === "function" && (!retry || typeof api.thaw !== "function") ? (api.get("decision", id), api.warming([key])) : api.thaw({ keys: [key] })); } catch (e) { started = Promise.reject(e); }
    const run = started.then(() => settle(null), e => settle(e || new Error("Unknown error")));
    this.warming.set(id, run);
    return run;
  }

  async vote(id, choices) {
    try {
      const actor = provider(this.app)?.getActor?.() || "", api = requireIdentity(this.app, actor);
      if (!this.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      if (typeof id === "string" && id) await this.thawDecision(api, id);
      const { hasConflicts, pageDeleted, voteState, isReviewDecision } = views(), d = typeof id === "string" && id ? api.get("decision", id) : null;
      if (!d || hasConflicts(d)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      if (d.archived || pageDeleted(this.app, d)) throw new Error("This decision is archived. Unarchive it to vote again.");
      if (isReviewDecision(this.app, d)) throw new Error("Answer a review on its page: approve it or request changes.");
      const v = d.values, vote = voteState(api, d);
      if (vote?.phase !== "voting") throw new Error(vote?.phase === "draft" ? "Voting has not started yet." : "Voting has ended.");
      if (vote.counting) throw new Error("The deadline has passed and the votes are being counted.");
      if (v.eligible?.length && !v.eligible.includes(actor)) throw new Error("This identity is not eligible for this decision.");
      const list = [...new Set(Array.isArray(choices) ? choices : [choices])], allowed = new Set((v.options || []).map(o => o.id));
      if (list.includes("other")) throw new Error("Type your Other response before saving.");
      if (!list.length || !list.every(c => typeof c === "string" && allowed.has(c))) throw new Error("Unknown ballot option.");
      if (v.mode !== "multiple" && list.length !== 1) throw new Error("Choose the required number of options.");
      const own = api.get("ballot", `${id}--${actor}`);
      if (hasConflicts(own)) throw new Error("Your ballot has conflicts. Review More before saving.");
      await api.mutate("ballot", `${id}--${actor}`, { decisionId: id, choices: list, otherText: "", withdrawn: false }, { expectedHeads: own ? own.heads : [] });
      this.refreshViews();
      return { decisionId: id, choices: list };
    } catch (e) { throw new Error(errorMessage(e)); }
  }

  async thawDecision(api, id) { if (views().coldDecision(api, id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] }); }

  async loadOwned(id, expectedHeads, actor, { ownerOnly = false, ownerErr }) {
    const api = requireIdentity(this.app, actor);
    await this.thawDecision(api, id);
    const d = api.get("decision", id), me = api.getActor();
    if (!d) throw coded("not-found", "Decision unavailable.");
    if (ownerOnly ? d.values.owner !== me : !manages(api, d, me)) throw coded("not-owner", ownerErr);
    if (!views().sameHeads(expectedHeads, d.heads)) throw coded("stale", "The decision changed during this action. Review the refreshed record and try again.");
    return { api, d, me };
  }

  endVote(id, { expectedHeads, choice = "", actor } = {}) {
    return this.enqueue(async () => {
      const { api, d, me } = await this.loadOwned(id, expectedHeads, actor, { ownerErr: "Only the decision owner can end the vote." });
      const { effective, voteState, teamOf } = views(), { endPlan, tieBreakerOf } = rules(), now = Date.now();
      const plan = endPlan(effective(this.app, d), voteState(api, d, now), { actor: me, tieBreaker: tieBreakerOf(api), choice, review: reviewsOf(this.app).has(id), stopTie: teamOf(api).decisionFormat >= 2, admin: d.values.owner !== me, now });
      if (!plan.ok) throw endRefusal(plan, api);
      if (choice && !plan.choice) throw coded("stale", "The votes changed while you chose. Review them and end the vote again.");
      return api.mutate("decision", id, plan.patch, { expectedHeads: d.heads });
    });
  }

  repairVote(id, { expectedHeads, actor, patch } = {}) {
    return this.enqueue(async () => {
      const { api, d } = await this.loadOwned(id, expectedHeads, actor, { ownerOnly: true, ownerErr: "Only the decision owner can resolve its conflict." });
      const { repairable, REPAIRABLE } = rules();
      if (!repairable(d)) throw coded("conflict", "Only a conflict in the status, result or deadline can be resolved here.");
      const fields = Object.keys(patch || {});
      if (fields.some(f => !REPAIRABLE.includes(f)) || Object.keys(d.conflicts).some(f => !fields.includes(f))) throw coded("invalid", "Choose a value for every conflicting field: {fields}.", { fields: Object.keys(d.conflicts).join(", ") });
      const kept = { ...d.values, ...patch }, ids = [...(kept.options || []).map(o => o.id), ...(kept.allowOther ? ["other"] : [])];
      if (kept.status === "closed" && kept.mode !== "multiple" && !ids.includes(kept.outcome)) throw coded("invalid", "Choose a result for a closed vote.");
      if (kept.status !== "closed" && kept.outcome) throw coded("invalid", "An open vote has no result: choose Closed, or no result.");
      return api.mutate("decision", id, patch, { expectedHeads: d.heads, resolve: true });
    });
  }

  quickVote(source, { title = "", options = [] } = {}) {
    const actor = requireIdentity(this.app).getActor(), { cursorRect, restoreEditor } = notes();
    return new (quickVotes().QuickVote)(this.app, {
      title, options, replace: source.replace, anchor: () => cursorRect(source.editor, source.from), owner: this,
      onSubmit: v => this.createInPlace(source, actor, v),
      onMore: v => new (forms().CreateDecisionModal)(this, source, actor, { title: v.title, options: v.labels, closesAt: v.closesAt, expand: true }).open(),
      onCancel: () => restoreEditor(source),
    }).open();
  }

  async createInPlace(source, actor, values) {
    if (values.closesAt && Date.parse(values.closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    source.assertCurrent();
    const api = requireIdentity(this.app, actor);
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    source.assertCurrent();
    const id = newId();
    await this.enqueue(() => api.mutate("decision", id, { title: values.title, options: values.labels.map((label, i) => ({ id: `option-${i + 1}`, label })), mode: "single", allowOther: true, eligible: [], quorum: 1, closesAt: values.closesAt || "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team" }));
    let placement = null;
    try { placement = notes().insertBlock(source, id); } catch (e) { new (forms().CreatedModal)(this, id, e).open(); }
    if (placement) this.offerStartUndo(id, placement);
  }

  offerStartUndo(id, placement) {
    return ui().undoToast(globalThis.activeDocument || globalThis.document, { text: t("Vote started"), undoName: t("Undo: delete this vote and take it out of the note"), owner: this, onUndo: () => this.guard(() => this.undoStart(id, placement)) });
  }

  notify(text, tone = "neutral") { return require("../../orbit-core/ui/overlay").toast(globalThis.activeDocument || globalThis.document, { text, tone, owner: this }); }

  async undoStart(id, placement) {
    const d = requireIdentity(this.app).get("decision", id);
    if (!d) throw new Error("This vote is no longer available.");
    await this.enqueue(() => this.deleteDecision(id, d.heads, { notice: false }));
    try { await notes().removePlacement(this.app, placement); this.notify(t("Vote removed.")); }
    catch (e) { this.notify(t("The vote was deleted, but its block could not be taken out of the note: {message}", { message: errorMessage(e) }), "warning"); }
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
    const from = editor.getCursor("from"), to = editor.getCursor("to"), last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line, lines = [];
    for (let l = from.line; l <= last; l++) lines.push(editor.getLine(l));
    const { listItem, parseListSelection } = require("./lists");
    if (!lines.some(listItem) || blockedAtLine(editor, from.line)) return null;
    const parsed = parseListSelection(lines, from.line > 0 ? editor.getLine(from.line - 1) : "");
    return parsed.code === "no-list" ? null : { parsed, start: from.line };
  }

  listToVote(editor, info, { parsed, start }) {
    requireIdentity(this.app);
    const last = start + parsed.to, range = { from: { line: start + parsed.from, ch: 0 }, to: { line: last, ch: editor.getLine(last).length } };
    this.quickVote(notes().captureSource(this.app, editor, info, { range, replace: true, prefix: parsed.prefix || "" }), { title: parsed.question, options: parsed.options });
  }

  async saveReference(id) {
    const api = requireIdentity(this.app);
    await api.workspace.ensureStore();
    const path = `${place("decisions")}/${id}.md`;
    if (await this.app.vault.adapter.exists(path)) return path;
    const { REFERENCE_HEADING, decisionBlock } = notes();
    await api.workspace.createDocument(path, `---\nworkspace: agent\n---\n\n${REFERENCE_HEADING}\n\n${decisionBlock(id)}\n`);
    return path;
  }

  async create(defaults = {}) { new (forms().CreateDecisionModal)(this, null, requireIdentity(this.app).getActor(), defaults).open(); }

  async locate(id) {
    const review = reviewsOf(this.app).get(id);
    if (review && this.app.vault.getAbstractFileByPath(review.path) instanceof TFile) return { path: review.path, line: 0 };
    const reference = `${place("decisions")}/${id}.md`, key = String(id || "").toLowerCase(), blockIn = text => decisionBlocks(text).find(b => b.id === key);
    const usable = f => f instanceof TFile && f.extension === "md" && safePath(f.path) && !archivedPath(f.path, this.app);
    const indexed = async () => {
      for (const p of this.homes?.ids().get(key) || []) {
        if (p === reference) continue;
        const f = this.app.vault.getAbstractFileByPath(p);
        if (usable(f)) { try { const b = blockIn(await this.app.vault.cachedRead(f)); if (b) return { path: f.path, line: b.line }; } catch {} }
      }
      return null;
    };
    const known = await indexed();
    if (known) return known;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const f = leaf.view?.file, b = f?.path !== reference && usable(f) ? blockIn(leaf.view.editor?.getValue?.() ?? "") : null;
      if (b) return { path: f.path, line: b.line };
    }
    if (this.homes && !this.homes.scanned && await this.homes.scan()) { const found = await indexed(); if (found) return found; }
    return this.app.vault.getAbstractFileByPath(reference) instanceof TFile ? { path: reference, line: 0 } : null;
  }

  async openPage(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== "md") throw new Error("This page is not available for review.");
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  async openDocument(id) {
    const found = await this.locate(id), file = found && this.app.vault.getAbstractFileByPath(found.path);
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
      catch (e) { if (notice) this.notify(t("The decision was deleted, but its note could not be moved to the trash: {message}", { message: errorMessage(e) }), "warning"); }
    }
    if (notice) this.offerUndo(id);
    return keys;
  }

  offerUndo(id) {
    const api = provider(this.app);
    let receipt = "";
    try { receipt = api?.hidden?.("decision", id)?.receipt || ""; } catch {}
    if (!receipt || typeof api.restore !== "function") { this.notify(t("Decision deleted.")); return; }
    ui().undoToast(globalThis.activeDocument || globalThis.document, { text: t("Decision deleted."), owner: this, onUndo: () => this.guard(async () => { await api.restore(receipt); this.notify(t("Decision restored.")); }) });
  }

  async proposeFromTask(id) {
    const api = requireIdentity(this.app), { hasConflicts, priorityOf } = views();
    let task = api.get("task", id), note = "";
    if (!task || hasConflicts(task)) throw new Error("Refresh the source task or request before proposing a decision.");
    if ((task.nativeKind === "mention" || task.nativeKind === "request") && task.source && !task.source.managed && !task.source.stable && typeof api.workspace?.pinTask === "function") {
      try { task = await api.workspace.pinTask(id, { expectedHeads: task.heads }) || api.get("task", id) || task; }
      catch (e) { note = t("The source line was not pinned, so editing its text later may unlink this decision: {message}", { message: errorMessage(e) }); }
    }
    new (forms().CreateDecisionModal)(this, null, api.getActor(), { title: task.values.title, taskId: id, eligible: task.assignees || (task.values.assignee ? [task.values.assignee] : []), draft: true, priority: priorityOf(task.values), note }).open();
  }

  commentsChanged(unloading) { if (unloading) retireComments(this.app); for (const r of [...this.renderers]) r.mountDiscussion(true); }

  openDiscussion(id, { anchor = null } = {}) {
    if (!this.active || !provider(this.app)?.get("decision", id)) throw new Error("Decision unavailable.");
    const comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    const renderer = [...this.renderers].find(c => c.id === id && c.alive && c.root?.isConnected !== false && (typeof c.root?.isShown !== "function" || c.root.isShown()));
    if (anchor) {
      this.commentDrafts ||= new Map();
      try { return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.commentDrafts, topicKind: "decision", topicId: id, sourcePath: renderer?.sourcePath || "" }); } catch {}
    }
    if (renderer?.discussionCleanup?.open) { renderer.discussionCleanup.open({ scroll: true }); return true; }
    return this.openDecision(id, { discussion: true });
  }

  mountDecisionDetail(containerEl, id, options = {}) {
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    return dialogs().mountDecisionDetail(containerEl, this, notes().blockId(JSON.stringify({ id })), options);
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
    try { return await action(); } catch (e) {
      this.logger?.warn?.("decisions.action-failed", { code: typeof e?.code === "string" ? e.code : "", error: e?.message || String(e) });
      if (feedback && feedback.isConnected !== false) ui().report(feedback, errorMessage(e), "error"); else notifyError(e);
      return false;
    }
  }

  request(req) {
    const { DecisionRequests } = require("./agent");
    if (!requestsMixed) {
      for (const [name, desc] of Object.entries(Object.getOwnPropertyDescriptors(DecisionRequests.prototype))) {
        if (name !== "constructor" && !Object.hasOwn(OrbitDecisionsPlugin.prototype, name)) Object.defineProperty(OrbitDecisionsPlugin.prototype, name, desc);
      }
      requestsMixed = true;
    }
    return DecisionRequests.prototype.request.call(this, req);
  }

  onunload() {
    this.active = false;
    this.lifetime?.abort();
    void this.logger?.dispose().catch(() => {});
    this.api = undefined;
    this.homes?.dispose();
    quickModule?.openQuickVote()?.close();
    for (const m of [...this.modals]) m.close();
    for (const r of [...this.renderers]) r.unload();
    try { require("../../orbit-core/ui/overlay").closeOverlays?.(this); }
    catch (e) { this.logger?.warn?.("decisions.overlays-close-failed", { error: e?.message || "Error" }); }
    releaseKitStyles(this);
  }
}

module.exports = OrbitDecisionsPlugin;
