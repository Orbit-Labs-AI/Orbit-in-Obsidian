"use strict";

const { Plugin, MarkdownView, EditorSuggest, TFile, Notice } = require("obsidian");
const { t, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const permissions = require("../../orbit-core/collab/permissions");
const { safePath, archivedPath } = require("../../orbit-core/storage/vault-paths");
const { place, followLayout } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
const { DecisionHomes } = require("./homes");
const P = require("./providers");

const { provider, manages, requireIdentity, errorMessage, need, must } = P;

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
  () => require("../../orbit-core/locales/shared/drafts"),
]);

let modalsMod = null, requestsMixed = false;
const forms = () => (modalsMod ||= require("./modals"));
const dialogs = () => require("./dialog/shell");
const notes = () => require("./blocks");
const views = () => require("./vote-view");
const ui = () => require("./ui");
const gates = () => require("./owner-gate");
const repairs = () => require("./conflict-repair");
const blockedAtLine = (...a) => require("../../orbit-core/collab/placement").blockedAtLine(...a);
const reviewsOf = app => require("../../orbit-core/collab/trajectory").reviewsByDecision(app);

const SLASH = [
  { id: "vote", names: ["vote", "投票"], title: "Start a vote", note: "Question and options, right here", icon: "vote" },
  { id: "decision", names: ["decision", "决策"], title: "New decision…", note: "Every setting in one dialog", icon: "scale" },
];
const slashMatches = q => SLASH.filter(c => c.names.some(n => n.startsWith(String(q || "").toLowerCase())));
const LIST_REASONS = { few: "it needs at least two items", nesting: "the list levels are unclear", outside: "other text is selected" };

class DecisionSlashSuggest extends EditorSuggest {
  constructor(app, plugin) { super(app); this.plugin = plugin; }

  onTrigger(cursor, editor, file) {
    if (!file || !safePath(file.path) || archivedPath(file.path, this.app)) return null;
    const raw = editor.getLine(cursor.line);
    if (typeof raw !== "string" || raw.length > 4096) return null;
    const before = raw.slice(0, cursor.ch);
    if (!before.includes("/")) return null;
    const parts = notes().splitLinePrefix(before);
    if (!parts.body.startsWith("/")) return null;
    const query = parts.body.slice(1);
    if (query.length > 12 || /[\s/]/.test(query) || !slashMatches(query).length || blockedAtLine(editor, cursor.line, before)) return null;
    return { start: { line: cursor.line, ch: before.length - parts.body.length }, end: cursor, query };
  }

  getSuggestions(ctx) { return slashMatches(ctx?.query); }

  renderSuggestion(cmd, box) {
    const { el, ico } = ui();
    box.addClass?.("od-flex");
    ico(box, cmd.icon);
    const text = el(box, "div", "od-col");
    el(text, "div", "", t(cmd.title));
    el(text, "small", "od-sub", t(cmd.note));
  }

  selectSuggestion(cmd) {
    const ctx = this.context;
    if (!ctx) return;
    void this.plugin.guard(() => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      must(view && view.editor === ctx.editor, "Return to the original Markdown editor.");
      const api = requireIdentity(this.app), { splitLinePrefix, lineInsertPrefix, captureSource, checkPlacement, NOTE_CHANGED } = notes();
      const current = this.onTrigger(ctx.editor.getCursor(), ctx.editor, view.file);
      must(view.file === ctx.file && current && current.start.line === ctx.start.line && current.start.ch === ctx.start.ch && current.query === ctx.query, NOTE_CHANGED);
      checkPlacement(this.app, view.file.path, { exempt: true });
      ctx.editor.replaceRange("", current.start, current.end);
      ctx.editor.setCursor(ctx.start);
      const lineText = ctx.editor.getLine(ctx.start.line) || "", empty = !splitLinePrefix(lineText).body.trim();
      const range = empty ? { from: { line: ctx.start.line, ch: 0 }, to: { line: ctx.start.line, ch: lineText.length } } : { from: ctx.start, to: ctx.start };
      const source = captureSource(this.app, ctx.editor, view, { range, prefix: lineInsertPrefix(lineText, ctx.editor, ctx.start.line), replaceEmptyLine: empty });
      this.close();
      if (cmd?.id === "vote") this.plugin.quickVote(source);
      else new (forms().CreateDecisionModal)(this.plugin, source, api.getActor()).open();
    });
  }
}

class OrbitDecisionsPlugin extends Plugin {
  onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-decisions", build: this.manifest?.version });
    permissions.configurePermissions?.({ isAdmin: login => P.isAdmin(this.app, login) });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    Object.assign(this, { active: true, lifetime: new AbortController(), renderers: new Set(), modals: new Set(), commands: [] });
    try { this.startup = startupScheduler(this.app); }
    catch (e) { this.startup = null; this.logger?.warn?.("decisions.scheduler-missing", { error: e?.message || "Error" }); }
    void followLayout(this);
    const forward = ["mountDecisionDetail", "openDiscussion", "proposeFromTask", "create", "locate", "vote", "request"];
    this.api = {
      version: 1,
      openDecision: (id, o) => this.guard(() => this.openDecision(id, o)),
      ...Object.fromEntries(forward.map(k => [k, (...a) => this[k](...a)])),
      documentBound: id => { try { return this.homes?.bound(id) || null; } catch { return null; } },
      placements: () => { try { return Object.fromEntries([...(this.homes?.byPath || [])].map(([p, ids]) => [p, [...ids]])); } catch { return {}; } },
      query: () => provider(this.app)?.list("decision") || [],
    };
    const ws = this.app.workspace;
    for (const [ev, fn] of [
      ["orbit-comments:ready", () => this.commentsChanged(false)],
      ["orbit-comments:unload", () => this.commentsChanged(true)],
      ["editor-menu", (m, ed, info) => this.offerListVote(m, ed, info)],
      ["active-leaf-change", () => modalsMod?.openQuickVote()?.close()],
    ]) this.registerEvent(ws.on(ev, fn));
    this.watchHomes();
    this.watchViews();
    this.registerEditorSuggest(new DecisionSlashSuggest(this.app, this));
    this.registerMarkdownCodeBlockProcessor("orbit-decision", (src, box, ctx) => {
      try {
        const { blockId, renderArchivedBlock } = notes(), id = blockId(src);
        if (archivedPath(ctx.sourcePath, this.app)) { renderArchivedBlock(box, provider(this.app)?.get("decision", id)); return; }
        ctx.addChild(new (require("./card").DecisionCardChild)(box, this, id, ctx.sourcePath));
      } catch (e) { ui().el(box, "p", "orbit-decisions-missing", t("Invalid orbit-decision block: {message}", { message: errorMessage(e) })); }
    });
    const cmds = [
      ["insert-decision", "Insert a new decision", {
        editorCallback: (ed, ctx) => this.guard(() => new (forms().CreateDecisionModal)(this, notes().commandSource(this.app, ed, ctx), requireIdentity(this.app).getActor()).open()),
      }],
      ["start-vote", "Start a vote at the cursor", {
        editorCallback: (ed, ctx) => this.guard(() => {
          requireIdentity(this.app);
          const offer = this.listOffer(ed, ctx);
          if (offer?.parsed.ok) this.listToVote(ed, ctx, offer); else this.quickVote(notes().commandSource(this.app, ed, ctx));
        }),
      }],
      ["open-decision", "Browse decisions or open the selected reference", {
        callback: () => this.guard(() => {
          const sel = this.app.workspace.getActiveViewOfType(MarkdownView)?.editor.getSelection().trim() || "";
          if (sel) { try { this.openDecision(notes().referenceId(sel)); return; } catch {} }
          new (forms().OpenDecisionModal)(this, sel).open();
        }),
      }],
    ];
    for (const [id, key, spec] of cmds) this.commands.push({ cmd: this.addCommand({ id, name: t(key), ...spec }) || { id }, key });
    this.startup?.mark?.("decisions:onload-end");
  }

  relabelCommands() {
    const pre = `${this.manifest?.id || "orbit-decisions"}:`, reg = this.app.commands?.commands;
    for (const { cmd, key } of this.commands || []) {
      const name = t(key);
      cmd.name = name;
      if (reg?.[`${pre}${cmd.id}`]) reg[`${pre}${cmd.id}`].name = name;
    }
  }

  watchHomes() {
    this.homes = new DecisionHomes(this, ids => this.homesChanged(ids));
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", f => { void this.homes?.index(f); }));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("rename", (f, prev) => this.homes?.rename(f, prev)));
      this.registerEvent(vault.on("delete", f => { this.homes?.remove(f); }));
    }
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => { if (this.homes?.scanned) this.scheduleHomes("decisions:backfill", () => this.homes?.fromGit()); }));
    this.scheduleHomes("decisions:homes", async ({ signal }) => { await this.homes?.scan({ signal }); await this.homes?.fromGit(); });
  }

  scheduleHomes(label, task) {
    this.startup?.schedule(task, { priority: "idle", label, signal: this.lifetime?.signal }).catch(e => {
      if (e?.name !== "AbortError") this.logger?.warn?.("decisions.homes-task-failed", { label, error: e?.message || "Error" });
    });
  }

  homesChanged(ids) {
    if (!this.active) return;
    this.refreshViews();
    this.app.workspace.trigger("orbit-collab:changed", { keys: ids.map(id => `decision/${id}`), places: [] });
  }

  watchViews() {
    const ws = this.app.workspace;
    try {
      this.register(changeBus(this.app).subscribe(["store.records", "identity.actor"], (d, k) => {
        if (k === "store.records") this.recordsChanged(Array.isArray(d?.keys) ? d.keys : null); else this.cardsChanged();
      }));
    } catch (e) { this.logger?.warn?.("decisions.change-bus-missing", { error: e?.message || "Error" }); }
    this.registerEvent(ws.on("orbit-collab:changed", d => { if (!d || typeof d !== "object" || !Object.hasOwn(d, "keys")) this.recordsChanged(null); }));
    for (const ev of ["orbit-identity:changed", "orbit-identity:lifecycle", "orbit-references:changed"]) this.registerEvent(ws.on(ev, () => this.cardsChanged()));
    this.registerEvent(ws.on("orbit-language:changed", () => { this.relabelCommands(); this.cardsChanged(); }));
  }

  recordsChanged(keys) { for (const r of [...(this.renderers || [])]) r.recordsChanged?.(keys); }
  cardsChanged() { for (const r of [...(this.renderers || [])]) if (typeof r.recordsChanged === "function") r.refreshSoon?.(); }
  refreshViews() { for (const r of [...(this.renderers || [])]) (r.refreshSoon || r.refresh)?.call(r); }
  enqueue(fn) { const run = (this.writes || Promise.resolve()).then(fn); this.writes = run.catch(() => {}); return run; }

  track(modal) {
    if (!modal || typeof modal.onClose !== "function") return modal;
    this.modals.add(modal);
    const close = modal.onClose.bind(modal);
    modal.onClose = () => { this.modals.delete(modal); close(); };
    return modal;
  }

  journalReady(api) {
    const milestone = "identity:journal";
    if (this.startup?.reached?.(milestone)) return true;
    if (!this.startup?.when) return null;
    const waits = this.journalWaits ||= new WeakMap();
    if (!waits.has(api)) {
      waits.set(api, false);
      void this.startup.when(milestone, { signal: this.lifetime?.signal }).then(ready => {
        waits.set(api, ready || null);
        if (this.active) this.refreshViews();
      });
    }
    return waits.get(api);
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
      if (warm) { this.warmErrors?.delete(id); this.warmFailedAt?.delete(id); }
      else {
        (this.warmErrors ||= new Map()).set(id, err ? errorMessage(err) : t("The history files may not have synced yet."));
        (this.warmFailedAt ||= new Map()).set(id, Date.now());
        this.logger?.warn?.("decisions.warm-failed", { retry, error: err?.message || "still-cold" });
      }
      if (this.active) this.refreshViews();
      return warm;
    };
    let started;
    try {
      started = Promise.resolve(typeof api.warming === "function" && (!retry || typeof api.thaw !== "function") ? (api.get("decision", id), api.warming([key])) : api.thaw({ keys: [key] }));
    } catch (e) { started = Promise.reject(e); }
    const run = started.then(() => settle(null), e => settle(e || new Error("Unknown error")));
    this.warming.set(id, run);
    return run;
  }

  async vote(id, choices, { shown } = {}) {
    try {
      const actor = provider(this.app)?.getActor?.() || "", api = requireIdentity(this.app, actor);
      must(this.active, P.CLOSED_BALLOT);
      must(typeof id === "string" && id, P.MISSING_CONFLICT);
      const { hasConflicts, voteState, isReviewDecision, ballotWording } = views();
      const seen = shown || api.get("decision", id)?.values, wording = seen && ballotWording(seen);
      await this.thawDecision(api, id);
      const d = api.get("decision", id);
      must(d && !hasConflicts(d), P.MISSING_CONFLICT);
      const live = gates().ballotGate(this, api, id, actor, wording || ballotWording(d.values));
      live();
      must(!isReviewDecision(this.app, d), "Answer a review on its page: approve it or request changes.");
      const v = d.values, vote = voteState(api, d);
      must(vote?.phase === "voting", vote?.phase === "draft" ? "Voting has not started yet." : "Voting has ended.");
      must(!vote.counting, "The deadline has passed and the votes are being counted.");
      must(!v.eligible?.length || v.eligible.includes(actor), "This identity is not eligible for this decision.");
      const list = [...new Set(Array.isArray(choices) ? choices : [choices])], allowed = new Set((v.options || []).map(o => o.id));
      must(!list.includes("other"), "Type your Other response before saving.");
      must(list.length && list.every(c => typeof c === "string" && allowed.has(c)), "Unknown ballot option.");
      must(v.mode === "multiple" || list.length === 1, "Choose the required number of options.");
      const own = api.get("ballot", `${id}--${actor}`);
      must(!hasConflicts(own), "Your ballot has conflicts. Review More before saving.");
      await api.mutate("ballot", `${id}--${actor}`, { decisionId: id, choices: list, otherText: "", withdrawn: false }, { expectedHeads: own ? own.heads : [], beforeWrite: live });
      this.refreshViews();
      return { decisionId: id, choices: list };
    } catch (e) { throw require("../../orbit-core/runtime/error-text").worded(e, errorMessage); }
  }

  async thawDecision(api, id) {
    if (views().coldDecision(api, id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] });
    views().needReadable(api, id);
  }

  async loadOwned(id, expectedHeads, actor, { ownerErr }) {
    const api = requireIdentity(this.app, actor);
    await this.thawDecision(api, id);
    const d = api.get("decision", id), me = api.getActor();
    need(d, "not-found", "Decision unavailable.");
    need(manages(api, d, me), "not-owner", ownerErr);
    need(views().sameHeads(expectedHeads, d.heads), "stale", P.STALE_DECISION);
    return { api, d, me };
  }

  endVote(id, { expectedHeads, choice = "", actor } = {}) {
    return this.enqueue(async () => {
      const { api, d, me } = await this.loadOwned(id, expectedHeads, actor, { ownerErr: "Only the decision owner can end the vote." });
      const { effective, voteState, teamOf, endPlan, tieBreakerOf, stable } = views();
      const planned = () => {
        gates().needActor(this, api, me);
        const now = Date.now(), cur = api.get("decision", id), state = voteState(api, cur, now);
        const plan = endPlan(effective(this.app, cur), state, {
          actor: me, tieBreaker: tieBreakerOf(api), choice, review: reviewsOf(this.app).has(id),
          stopTie: teamOf(api).decisionFormat >= 2, admin: manages(api, cur, me), now,
        });
        if (!plan.ok) throw P.endRefusal(plan, api);
        need(!choice || plan.choice, "stale", P.VOTES_CHANGED);
        return { patch: plan.patch, cur, state, now };
      };
      const { patch } = planned();
      let pending;
      return api.mutate("decision", id, patch, {
        expectedHeads: d.heads,
        onPending: record => { pending = record; },
        beforeWrite: () => {
          const { patch: current, cur, state, now } = planned();
          need(current.status === patch.status && current.outcome === patch.outcome, "stale", P.VOTES_CHANGED);
          if (patch.status !== "closed") return;
          const closed = pending && voteState(api, { ...cur, ...pending }, now);
          need(closed && stable(state.tally.ballots) === stable(closed.tally.ballots), "stale", "Voting stays open because the closing time would change which ballots count. Check the device clocks and try again.");
        },
      });
    });
  }

  repairVote(id, { expectedHeads, actor, patch, proposal = null } = {}) {
    return this.enqueue(async () => {
      const notOwner = "Only the decision owner can resolve its conflict.", { api, d, me } = await this.loadOwned(id, expectedHeads, actor, { ownerErr: notOwner });
      const gate = gates().ownerGate(this, api, id, me, { conflicted: true, reviewed: true, notOwner }), check = () => repairs().checkRepair(api, gate(), patch, proposal);
      check();
      return api.mutate("decision", id, patch, { expectedHeads: d.heads, resolve: true, beforeWrite: check });
    });
  }

  quickVote(source, { title = "", options = [] } = {}) {
    const actor = requireIdentity(this.app).getActor(), { cursorRect, restoreEditor } = notes();
    const more = v => new (forms().CreateDecisionModal)(this, source, actor, { title: v.title, options: v.labels, closesAt: v.closesAt, expand: true, typed: !!(v.title || v.labels.length) }).open();
    return new (forms().QuickVote)(this.app, {
      title, options, replace: source.replace, anchor: () => cursorRect(source.editor, source.from), owner: this, actor,
      onSubmit: v => this.createInPlace(source, actor, v), onMore: more, onCancel: () => restoreEditor(source),
      onLeave: v => this.offerDraft(source.editor?.cm?.dom || globalThis.activeDocument || globalThis.document, [actor], () => more(v)),
    }).open();
  }

  async createInPlace(source, actor, values) {
    must(!values.closesAt || Date.parse(values.closesAt) > Date.now(), "Choose a deadline in the future.");
    const api = requireIdentity(this.app, actor);
    must(this.active, P.DISABLED_MSG);
    const id = newId(), rec = views().newDecisionValues({ title: values.title, options: values.labels.map((label, i) => ({ id: `option-${i + 1}`, label })), closesAt: values.closesAt || "" });
    await gates().writeNewDecision(this, api, actor, id, rec, source.assertCurrent);
    let placed = null;
    try { placed = notes().insertBlock(source, id); } catch (e) { new (forms().CreatedModal)(this, id, e).open(); }
    if (placed) this.offerStartUndo(id, placed);
  }

  offerStartUndo(id, placement) {
    return ui().undoToast(null, {
      text: t("Vote started"), undoName: t("Undo: delete this vote and take it out of the note"), owner: this,
      onUndo: () => this.guard(() => this.undoStart(id, placement)),
    });
  }

  notify(text, tone = "neutral") { return ui().showToast({ text, tone, owner: this }); }

  async undoStart(id, placement) {
    const api = requireIdentity(this.app), actor = api.getActor(), d = api.get("decision", id);
    must(d, "This vote is no longer available.");
    await this.enqueue(() => this.deleteDecision(id, d.heads, { api, actor, notice: false }));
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
      item.onClick(() => { void this.guard(() => {
        const current = this.listOffer(editor, info);
        must(current?.parsed.ok && current.file === offer.file && current.path === offer.path && current.lines === offer.lines
          && current.parsed.question === offer.parsed.question, notes().NOTE_CHANGED);
        this.listToVote(editor, info, current);
      }); });
    });
  }

  listOffer(editor, info) {
    const file = info?.file;
    if (!this.active || !file || file.extension !== "md" || !safePath(file.path) || archivedPath(file.path, this.app) || !editor?.somethingSelected?.()) return null;
    const from = editor.getCursor("from"), to = editor.getCursor("to"), last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line, lines = [];
    for (let l = from.line; l <= last; l++) lines.push(editor.getLine(l));
    const { listItem, parseListSelection } = notes();
    if (!lines.some(listItem) || blockedAtLine(editor, from.line)) return null;
    const parsed = parseListSelection(lines, from.line > 0 ? editor.getLine(from.line - 1) : "");
    return parsed.code === "no-list" ? null : { parsed, start: from.line, file, path: file.path, lines: lines.join("\n") };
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
    const { decisionBlocks } = require("../../orbit-core/collab/decisions-tally");
    const ref = `${place("decisions")}/${id}.md`, key = String(id || "").toLowerCase(), blockIn = s => decisionBlocks(s).find(b => b.id === key);
    const usable = f => f instanceof TFile && f.extension === "md" && safePath(f.path) && !archivedPath(f.path, this.app);
    const indexed = async () => {
      for (const p of this.homes?.ids().get(key) || []) {
        if (p === ref) continue;
        const f = this.app.vault.getAbstractFileByPath(p);
        if (usable(f)) { try { const b = blockIn(await this.app.vault.cachedRead(f)); if (b) return { path: f.path, line: b.line }; } catch {} }
      }
      return null;
    };
    const known = await indexed();
    if (known) return known;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const f = leaf.view?.file, b = f?.path !== ref && usable(f) ? blockIn(leaf.view.editor?.getValue?.() ?? "") : null;
      if (b) return { path: f.path, line: b.line };
    }
    if (this.homes && !this.homes.scanned && await this.homes.scan()) { const found = await indexed(); if (found) return found; }
    return this.app.vault.getAbstractFileByPath(ref) instanceof TFile ? { path: ref, line: 0 } : null;
  }

  async openFile(path, state) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile && file.extension === "md")) return false;
    await this.app.workspace.getLeaf(false).openFile(file, state);
    return true;
  }

  async openPage(path) { must(await this.openFile(path), "This page is not available for review."); }

  async openDocument(id) {
    const f = await this.locate(id);
    return !!f && this.openFile(f.path, f.line > 0 ? { eState: { line: f.line } } : {});
  }

  async deleteDecision(id, expectedHeads, { api, actor, notice = true }) {
    const gate = gates().ownerGate(this, api, id, actor, { conflicted: true, reviewed: true, notOwner: "Only the owner can delete this decision." });
    must(typeof api.purge === "function", "Update Orbit Identity to delete decisions.");
    gate();
    const keys = await api.purge("decision", id, { expectedHeads, beforeWrite: gate });
    const file = this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`);
    if (file instanceof TFile) {
      const { removeRecord } = require("../../orbit-core/collab/store-removals");
      try { if (notes().generatedReference(await this.app.vault.read(file), id)) await removeRecord(this.app, file.path, () => this.app.fileManager.trashFile(file)); }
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
    ui().undoToast(null, {
      text: t("Decision deleted."), owner: this,
      onUndo: () => this.guard(async () => { await api.restore(receipt); this.notify(t("Decision restored.")); }),
    });
  }

  unsavedVotes() { return [...this.renderers].filter(view => view.unsavedDrafts?.()).map(view => view.id); }

  offerVote(target, id, drafts, reopen = null) {
    return this.offerDraft(target, drafts.map(draft => draft.actor), async () => {
      if (!reopen || this.unsavedVotes().includes(id) || await reopen(drafts) === false) this.openDecision(id, { editDraft: drafts });
    });
  }

  offerDraft(target, authors, reopen, expired = null) {
    return require("../../orbit-core/collab/closed-draft").offerDraft(target, { owner: this, authors, reopen, expired, run: fn => this.guard(fn), actor: () => provider(this.app)?.getActor() });
  }

  async proposeFromTask(id) {
    const api = requireIdentity(this.app), { hasConflicts, priorityOf } = views();
    let task = api.get("task", id), note = "";
    must(task && !hasConflicts(task), "Refresh the source task or request before proposing a decision.");
    if ((task.nativeKind === "mention" || task.nativeKind === "request") && task.source && !task.source.managed && !task.source.stable && typeof api.workspace?.pinTask === "function") {
      try { task = await api.workspace.pinTask(id, { expectedHeads: task.heads }) || api.get("task", id) || task; }
      catch (e) { note = t("The source line was not pinned, so editing its text later may unlink this decision: {message}", { message: errorMessage(e) }); }
    }
    if (!this.active) return null;
    return new Promise(done => new (forms().CreateDecisionModal)(this, null, api.getActor(), {
      title: task.values.title, taskId: id, eligible: task.assignees || (task.values.assignee ? [task.values.assignee] : []),
      draft: true, priority: priorityOf(task.values), note,
    }, done).open());
  }

  commentsChanged(unloading) { if (unloading) P.retireComments(this.app); for (const r of [...this.renderers]) r.mountDiscussion(true); }

  get commentDrafts() {
    const { discussionDrafts, NOT_KEPT } = require("../../orbit-core/comments/draft-store");
    this.keptReplies ||= discussionDrafts(this.app, () => provider(this.app)?.getActor(), kept => {
      if (!kept && this.active) new Notice(t(NOT_KEPT), 10000);
    });
    return this.keptReplies.open("orbit-decisions");
  }

  hasUnsavedWork() {
    return Boolean(this.active && (this.keptReplies?.busy() || require("../../orbit-core/collab/closed-draft").waitsForUndo(this) || this.unsavedVotes().length || [...this.modals].some(modal => modal.unsaved)));
  }

  openDiscussion(id, { anchor = null } = {}) {
    const api = provider(this.app);
    views().needReadable(api, id);
    must(this.active && api?.get("decision", id), "Decision unavailable.");
    const comments = P.commentsApi(this.app);
    must(typeof comments?.openDiscussion === "function", t(P.COMMENTS_MISSING));
    const r = [...this.renderers].find(c => c.id === id && c.alive && c.root?.isConnected !== false && (typeof c.root?.isShown !== "function" || c.root.isShown()));
    if (anchor) {
      try { return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.commentDrafts, topicKind: "decision", topicId: id, sourcePath: r?.sourcePath || "" }); } catch {}
    }
    if (r?.discussionCleanup?.open) { r.discussionCleanup.open({ scroll: true }); return true; }
    return this.openDecision(id, { discussion: true });
  }

  mountDecisionDetail(box, id, options = {}) {
    must(this.active, P.DISABLED_MSG);
    return dialogs().mountDecisionDetail(box, this, notes().blockId(JSON.stringify({ id })), options);
  }

  openDecision(id, o = {}) {
    must(this.active, P.DISABLED_MSG);
    new (dialogs().DecisionModal)(this, notes().blockId(JSON.stringify({ id })), {
      discussion: o?.discussion === true, ballot: o?.ballot === true, commentId: o?.commentId || "", editDraft: o?.editDraft || null,
    }).open();
    return true;
  }

  async copy(text) {
    must(globalThis.navigator?.clipboard?.writeText, "Clipboard access is unavailable. Select and copy the reference manually.");
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  }

  async guard(action, feedback = null) {
    if (feedback) ui().report(feedback, "");
    try { return await action(); } catch (e) {
      this.logger?.warn?.("decisions.action-failed", { code: typeof e?.code === "string" ? e.code : "", error: (e?.cause || e)?.message || String(e) });
      if (feedback && feedback.isConnected !== false) ui().report(feedback, errorMessage(e), "error"); else P.notifyError(e);
      return false;
    }
  }

  request(req) {
    const { DecisionRequests } = require("./agent");
    if (!requestsMixed) {
      for (const [n, d] of Object.entries(Object.getOwnPropertyDescriptors(DecisionRequests.prototype))) {
        if (n !== "constructor" && !Object.hasOwn(OrbitDecisionsPlugin.prototype, n)) Object.defineProperty(OrbitDecisionsPlugin.prototype, n, d);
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
    modalsMod?.openQuickVote()?.close();
    for (const m of [...this.modals]) m.close();
    for (const r of [...this.renderers]) r.unload();
    this.keptReplies?.dispose();
    this.keptReplies = null;
    try { require("../../orbit-core/ui/overlay").closeOverlays?.(this); }
    catch (e) { this.logger?.warn?.("decisions.overlays-close-failed", { error: e?.message || "Error" }); }
    require("../../orbit-core/ui/kit-styles-runtime").releaseKitStyles(this);
  }
}

module.exports = OrbitDecisionsPlugin;
