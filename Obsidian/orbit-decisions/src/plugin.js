"use strict";

const { Plugin, MarkdownView, Notice, EditorSuggest, TFile, setIcon } = require("obsidian");
const { t, configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
// Admins (Identity 0.0.9) pass the bundle's edit checks; builds of the core before 0.0.9 have no resolver to configure.
const permissions = require("../../orbit-core/collab/permissions");
const { manages } = require("./admin");
const { safePath, archivedPath } = require("../../orbit-core/collab/markdown");
const { place, followLayout } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
// Review decisions: the page each one reviews.
const { reviewsByDecision } = require("../../orbit-core/collab/trajectory");

const DECISION_LOCALES = [
  require("../../orbit-core/locales/shared/common"),
  require("../../orbit-core/locales/shared/board"),
  require("../../orbit-core/locales/shared/notify"),
  require("../../orbit-core/locales/shared/ui-dialogs"),
  require("../../orbit-core/locales/shared/ui-widgets"),
  require("../../orbit-core/locales/collab/common"),
  require("../../orbit-core/locales/collab/decisions"),
  require("../../orbit-core/locales/collab/board"),
  require("../../orbit-core/locales/collab/board-tasks"),
  require("../../orbit-core/locales/collab/discussion"),
  require("../../orbit-core/locales/collab/identity"),
  require("../../orbit-core/locales/collab/notify"),
  require("../../orbit-core/locales/collab/reviews"),
  require("../../orbit-core/locales/collab/ui-dialogs"),
  require("../../orbit-core/locales/collab/ui-widgets"),
  Object.freeze({
    "Choose the required number of options.": "请选择规定数量的选项。",
    "Decision editing is not switched on for this team yet.": "团队尚未开启决策编辑。",
    "Document deleted": "文档已删除",
    "Loading…": "正在加载…",
    "Open task source note": "打开任务原笔记",
    "Show {count} older decisions": "显示更早的 {count} 项决策",
    "This decision is archived. Restore it before changing it, voting or commenting.": "该决策已归档。请先恢复，再修改、投票或评论。",
    "This identity is not eligible for this decision.": "你不在这项决策的可投票成员中。",
    "Unknown ballot option.": "未知的投票选项。",
  }),
];
registerCatalogs(DECISION_LOCALES);
// Ending a vote (results.js), lists as options (lists.js), where a block may go (placement.js) and the quick vote (quick.js).
const { endPlan, tieBreakerOf, REPAIRABLE, repairable } = require("./results");
const { parseListSelection, listItem } = require("./lists");
const { blockedAtLine } = require("./placement");
// One fence parser for decision blocks: indented, quoted (callouts) and ~~~ fences too (homes.js, locate, references).
const { decisionBlocks, splitLinePrefix } = require("./fences");
const { QuickVote, openQuickVote } = require("./quick");
// Deleted pages (Orbit Collab 0.1.0): a document-bound decision of a deleted page is archived by derivation (homes.js
// remembers where each block lives; notifications.js holds the rule every plugin shares).
const { DecisionHomes } = require("./homes");
// The rest of the plugin (0.1.0-dev.5): DOM builders (ui.js), errors, the vote as views read it (vote-view.js), the other
// plugins (providers.js), decision blocks in notes (blocks.js), the card in a note, the dialogs, the decision dialog
// (dialog/) and the agent requests (agent.js).
const { element, report, kitButton } = require("./ui");
const { errorMessage, coded, endRefusal, notifyError } = require("./errors");
const { priorityOf, hasConflicts, teamOf, voteState, coldDecision, effective, pageDeleted, sameHeads } = require("./vote-view");
const { provider, COMMENTS_MISSING, commentsApi, retireComments, requireIdentity, freshIdentity } = require("./providers");
const { blockId, referenceId, decisionBlock, REFERENCE_HEADING, generatedReference, renderArchivedBlock, lineInsertPrefix, captureSource, commandSource, insertBlock, removePlacement, restoreEditor, cursorRect } = require("./blocks");
const { DecisionCardChild } = require("./card");
const { OpenDecisionModal, CreateDecisionModal, CreatedModal } = require("./modals");
const { DecisionModal } = require("./dialog/shell");

// The slash menu at the start of a line: /投票 or /vote starts a quick vote in place, /决策 or /decision opens the full
// dialog; a bare "/" offers both.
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
    if (typeof raw !== "string" || raw.length > 4096) return null;
    const before = raw.slice(0, cursor.ch);
    if (!before.includes("/")) return null;
    const parts = splitLinePrefix(before);
    if (!parts.body.startsWith("/")) return null;
    const query = parts.body.slice(1);
    if (query.length > 12 || /[\s/]/.test(query)) return null;
    if (!slashMatches(query).length) return null;
    // The block takes this line: never inside front matter, a code block or a comment (HTML or %%).
    if (blockedAtLine(editor, cursor.line, cursor.ch)) return null;
    return { start: { line: cursor.line, ch: before.length - parts.body.length }, end: cursor, query };
  }
  getSuggestions(context) { return slashMatches(context?.query); }
  renderSuggestion(command, el) {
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
      else new CreateDecisionModal(this.plugin, source, api.getActor()).open();
    });
  }
}
// Why a selected list cannot become a vote (parseListSelection codes), for the disabled menu item.
const LIST_REASONS = Object.freeze({ few: "it needs at least two items", nesting: "the list levels are unclear", outside: "other text is selected" });

function resolveUiLanguage(app) {
  const fromIdentity = app?.plugins?.plugins?.["orbit-identity"]?.settings?.language;
  if (fromIdentity) return fromIdentity;
  try {
    const fromVault = app?.vault?.getConfig?.("language");
    if (fromVault) return fromVault;
  } catch { /* ignore */ }
  try {
    const fromStorage = globalThis.localStorage?.getItem?.("language");
    if (fromStorage) return fromStorage;
  } catch { /* ignore */ }
  try {
    const fromMoment = globalThis.moment?.locale?.();
    if (fromMoment) return fromMoment;
  } catch { /* ignore */ }
  return "zh-CN";
}

class OrbitDecisionsPlugin extends Plugin {
  onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-decisions", build: this.manifest?.version });
    if (typeof permissions.configurePermissions === "function") permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    registerCatalogs(DECISION_LOCALES);
    configureI18n(() => resolveUiLanguage(this.app));
    this.active = true;
    // Decision reference notes live in the store layout's decisions folder.
    void followLayout(this);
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
      // One-click ballot outside the dialog (Notify's To-do): vote(id, choices) resolves { decisionId, choices }.
      vote: (id, choices) => this.vote(id, choices),
      // A decision whose every block placement was in notes that are deleted now and that has no other home: {path, at,
      // by, commit} of the newest deletion, else null (0.1.0; synchronous, never throws). Board, Notify and the reminder
      // service archive such a decision by derivation (notifications.js boundDecision).
      documentBound: id => { try { return this.homes?.bound(id) || null; } catch { return null; } },
      query: () => provider(this.app)?.list("decision") || [],
      request: request => this.request(request),
    };
    // A ready or unloading Comments instance replaces every rendered decision thread.
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.watchHomes();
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
    // The commands place a vote like the slash menu does (commandSource): never in front matter, a code block or a
    // comment, never inside a line and never over a selection.
    this.addCommand({
      id: "insert-decision",
      name: t("Insert a new decision"),
      editorCallback: (editor, context) => this.guard(() => {
        const api = requireIdentity(this.app);
        const source = commandSource(this.app, editor, context);
        new CreateDecisionModal(this, source, api.getActor()).open();
      }),
    });
    // Quick creation: the vote popover at the cursor, and a selected Markdown list turned into a vote (editor menu, or
    // this command over a selected list: the popover then says that the list becomes the vote).
    this.addCommand({
      id: "start-vote",
      name: t("Start a vote at the cursor"),
      editorCallback: (editor, context) => this.guard(() => {
        requireIdentity(this.app);
        const offer = this.listOffer(editor, context);
        if (offer?.parsed.ok) { this.listToVote(editor, context, offer); return; }
        this.quickVote(commandSource(this.app, editor, context));
      }),
    });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => this.offerListVote(menu, editor, info)));
    // The quick vote belongs to its note: switching away closes it (nothing was written yet).
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => openQuickVote()?.close()));
    // Nothing is written when a deadline passes: every view computes the vote from the records (decisionState), and the
    // dialog and the cards refresh at a vote's effective deadline.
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

  // Where decision blocks live (homes.js): built at layout ready, kept current by edits and renames; a deleted note keeps
  // its entry. A lifecycle change reads notes deleted before this device indexed them from Git, once each, and the views
  // follow; other plugins hear of new placements through orbit-collab:changed.
  watchHomes() {
    this.homes = new DecisionHomes(this);
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { void this.homes?.index(file).then(changed => { if (changed) this.refreshViews(); }); }));
    if (typeof vault?.on === "function") this.registerEvent(vault.on("rename", (file, previous) => this.homes?.rename(file, previous)));
    const learn = () => {
      void this.homes?.fromGit().then(learned => { if (!this.active) return; if (learned) this.app.workspace.trigger("orbit-collab:changed"); this.refreshViews(); });
    };
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", learn));
    this.app.workspace.onLayoutReady?.(() => { if (this.active) void this.homes?.scan().then(learn, learn); });
  }

  // One write at a time from this plugin, so two actions on the same device never race.
  enqueue(action) {
    const run = (this.writes || Promise.resolve()).then(action);
    this.writes = run.catch(() => {});
    return run;
  }

  // Every open card and dialog, once in their next frame (cards redraw only when what they show changed).
  refreshViews() { for (const renderer of [...(this.renderers || [])]) (renderer.refreshSoon || renderer.refresh)?.call(renderer); }

  // A dialog this plugin opened from a shared module (the change history): it closes with the plugin.
  track(modal) {
    if (!modal || typeof modal.onClose !== "function") return modal;
    this.modals.add(modal);
    const close = modal.onClose.bind(modal);
    modal.onClose = () => { this.modals.delete(modal); close(); };
    return modal;
  }

  // A packed (cold) decision loads for this session; views re-render from Identity's change event. A failure shows on
  // the view and is tried again a minute later, so a missing pack is not read again on every render.
  warmDecision(id) {
    const api = provider(this.app);
    if (!api || typeof api.thaw !== "function" || (this.warmErrors?.has(id) && Date.now() - (this.warmFailedAt?.get(id) || 0) < 60000)) return null;
    this.warming ||= new Map();
    if (this.warming.has(id)) return this.warming.get(id);
    const run = Promise.resolve().then(() => api.thaw({ keys: [`decision/${id}`] })).then(() => { this.warming.delete(id); this.warmErrors?.delete(id); },
      error => { this.warming.delete(id); (this.warmErrors ||= new Map()).set(id, errorMessage(error)); (this.warmFailedAt ||= new Map()).set(id, Date.now()); this.refreshViews(); });
    this.warming.set(id, run);
    return run;
  }
  // A ballot cast outside the dialog (Notify's To-do option buttons) for the current actor: the dialog's checks (a fresh
  // identity without diagnostics, a conflict-free decision that is voting now and not archived, an eligible voter, the
  // current options and mode, a conflict-free own ballot; Other needs the dialog's written answer and a review decision
  // its page's verdict), then the journal's (deadline, also under decision format 2). Errors are translated.
  async vote(id, choices) {
    try {
      const actor = provider(this.app)?.getActor?.() || "";
      const api = await freshIdentity(this.app, actor);
      if (!this.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      if (typeof id === "string" && id) await this.thawDecision(api, id);
      const decision = typeof id === "string" && id ? api.get("decision", id) : null;
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      if (decision.archived || pageDeleted(this.app, decision)) throw new Error("This decision is archived. Unarchive it to vote again.");
      if (reviewsByDecision(this.app).has(id)) throw new Error("Answer a review on its page: approve it or request changes.");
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
      await api.mutate("ballot", `${id}--${actor}`, { decisionId: id, choices: list, otherText: "", withdrawn: false }, own ? { expectedHeads: own.heads } : {});
      this.refreshViews();
      return { decisionId: id, choices: list };
    } catch (error) { throw new Error(errorMessage(error)); }
  }

  // Request operations load a packed decision before they read it.
  async thawDecision(api, id) {
    if (coldDecision(api, id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] });
  }

  // Ends a vote under the decided rules (results.js) for the dialog and decision.end, from its computed state at the
  // moment of writing: before its effective deadline the owner's close (a running tie that someone else breaks stops
  // voting now under decision format 2, and waits for their choice); after it only the owner who breaks a tie closes it
  // with `choice`. Nothing else is written for a deadline. expectedHeads guards the decision; `choice` is refused when
  // the votes no longer tie.
  endVote(id, { expectedHeads, choice = "", actor } = {}) {
    return this.enqueue(async () => {
      const api = await freshIdentity(this.app, actor);
      await this.thawDecision(api, id);
      const decision = api.get("decision", id), me = api.getActor();
      if (!decision) throw coded("not-found", "Decision unavailable.");
      if (!manages(api, decision, me)) throw coded("not-owner", "Only the decision owner can end the vote.");
      if (!sameHeads(expectedHeads, decision.heads)) throw coded("stale", "The decision changed during this action. Review the refreshed record and try again.");
      const now = Date.now();
      const plan = endPlan(effective(this.app, decision), voteState(api, decision, now), { actor: me, tieBreaker: tieBreakerOf(api), choice, review: reviewsByDecision(this.app).has(id),
        stopTie: teamOf(api).decisionFormat >= 2, admin: decision.values.owner !== me, now });
      if (!plan.ok) throw endRefusal(plan, api);
      if (choice && !plan.choice) throw coded("stale", "The votes changed while you chose. Review them and end the vote again.");
      return api.mutate("decision", id, plan.patch, { expectedHeads: decision.heads });
    });
  }

  // Resolves a conflict that two of the owner's devices left in a vote's status, outcome or deadline (the dialog's
  // Resolve conflicts step; nothing repairs one by itself): one write that names every conflicting field (resolve),
  // against the heads the choice was made on. The kept state must be one a vote can have: a closed single-choice vote
  // with a result among its options, an open one without a result.
  repairVote(id, { expectedHeads, actor, patch } = {}) {
    return this.enqueue(async () => {
      const api = await freshIdentity(this.app, actor);
      await this.thawDecision(api, id);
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

  // The quick vote at the cursor, or over a selected list (source.replace): Start voting creates and opens the vote and
  // puts its block in place with one editor change; More settings… continues in the full dialog; Escape returns to the
  // editor unchanged.
  quickVote(source, { title = "", options = [] } = {}) {
    const actor = requireIdentity(this.app).getActor();
    return new QuickVote(this.app, {
      title, options, replace: source.replace, anchor: () => cursorRect(source.editor, source.from),
      onSubmit: values => this.createInPlace(source, actor, values),
      onMore: values => new CreateDecisionModal(this, source, actor, { title: values.title, options: values.labels, closesAt: values.closesAt, expand: true }).open(),
      onCancel: () => restoreEditor(source),
    }).open();
  }

  async createInPlace(source, actor, values) {
    if (values.closesAt && Date.parse(values.closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    source.assertCurrent();
    const api = await freshIdentity(this.app, actor);
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    source.assertCurrent();
    const id = newId();
    await this.enqueue(() => api.mutate("decision", id, { title: values.title, options: values.labels.map((label, index) => ({ id: `option-${index + 1}`, label })),
      mode: "single", allowOther: true, eligible: [], quorum: 1, closesAt: values.closesAt || "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team" }));
    // Created: the block goes in and a notice offers Undo, or the dialog shows the reference to copy (never a second
    // decision).
    let placement = null;
    try { placement = insertBlock(source, id); } catch (error) { new CreatedModal(this, id, error).open(); }
    if (placement) this.offerStartUndo(id, placement);
  }

  // After a quick vote or a list turned into a vote: one notice, "Vote started · Undo". Undo deletes the vote (with any
  // ballots and discussion; Identity keeps a receipt) and takes its block out of the note, restoring a list that became
  // the vote. The editor's own undo only takes the block out: the vote stays (Browse decisions finds it).
  offerStartUndo(id, placement) {
    const doc = globalThis.activeDocument || globalThis.document;
    if (!doc?.createDocumentFragment) { new Notice(t("Vote started")); return; }
    const fragment = doc.createDocumentFragment(), line = doc.createElement("span");
    line.className = "orbit-decisions-undo-notice";
    line.append(doc.createTextNode(`${t("Vote started")} · `));
    const undo = kitButton(line, "Undo", null, { mods: ["small"] });
    undo.classList.add("orbit-decisions-undo");
    undo.setAttribute("aria-label", t("Undo: delete this vote and take it out of the note"));
    fragment.append(line);
    const notice = new Notice(fragment, 10000);
    undo.addEventListener("click", event => {
      event.stopPropagation(); undo.disabled = true;
      void this.guard(async () => { notice.hide?.(); await this.undoStart(id, placement); });
    });
    return notice;
  }

  async undoStart(id, placement) {
    const api = requireIdentity(this.app), decision = api.get("decision", id);
    if (!decision) throw new Error("This vote is no longer available.");
    await this.enqueue(() => this.deleteDecision(id, decision.heads, { notice: false }));
    try { await removePlacement(this.app, placement); new Notice(t("Vote removed.")); }
    catch (error) { new Notice(t("The vote was deleted, but its block could not be taken out of the note: {message}", { message: errorMessage(error) })); }
  }

  // "Turn into a vote" in the editor menu when the selection holds a Markdown list; disabled, with the reason, when the
  // list cannot become options as selected.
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
    // A selection that ends at the start of a line does not take that line.
    const last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line, lines = [];
    for (let line = from.line; line <= last; line++) lines.push(editor.getLine(line));
    if (!lines.some(line => listItem(line))) return null;
    if (blockedAtLine(editor, from.line)) return null;
    const parsed = parseListSelection(lines, from.line > 0 ? editor.getLine(from.line - 1) : "");
    return parsed.code === "no-list" ? null : { parsed, start: from.line };
  }
  listToVote(editor, info, { parsed, start }) {
    requireIdentity(this.app);
    const last = start + parsed.to;
    const range = { from: { line: start + parsed.from, ch: 0 }, to: { line: last, ch: editor.getLine(last).length } };
    this.quickVote(captureSource(this.app, editor, info, { range, replace: true, prefix: parsed.prefix || "" }), { title: parsed.question, options: parsed.options });
  }

  async saveReference(id) {
    const api = requireIdentity(this.app); await api.workspace.ensureStore();
    const path = `${place("decisions")}/${id}.md`;
    if (await this.app.vault.adapter.exists(path)) return path;
    await api.workspace.createDocument(path, `---\nworkspace: agent\n---\n\n${REFERENCE_HEADING}\n\n${decisionBlock(id)}\n`);
    return path;
  }

  async create(defaults = {}) {
    const api = await freshIdentity(this.app);
    new CreateDecisionModal(this, null, api.getActor(), defaults).open();
  }

  // A review decision's page; else the decision's generated reference note, else the first note outside archives that
  // holds its block (the line of its fence): the notes the homes index names first, then the open editors (a block not
  // saved yet), and every note with code blocks only until the index finished its first scan.
  async locate(id) {
    const review = reviewsByDecision(this.app).get(id);
    if (review && this.app.vault.getAbstractFileByPath(review.path) instanceof TFile) return { path: review.path, line: 0 };
    const reference = `${place("decisions")}/${id}.md`;
    const key = String(id || "").toLowerCase(), blockIn = text => decisionBlocks(text).find(block => block.id === key);
    const usable = file => file instanceof TFile && file.extension === "md" && safePath(file.path) && !archivedPath(file.path, this.app);
    const inFile = async file => {
      let text = "";
      try { text = await this.app.vault.cachedRead(file); } catch (_) { return null; }
      const block = blockIn(text);
      return block ? { path: file.path, line: block.line } : null;
    };
    for (const path of this.homes?.ids().get(key) || []) {
      if (path === reference) continue;
      const file = this.app.vault.getAbstractFileByPath(path), found = usable(file) ? await inFile(file) : null;
      if (found) return found;
    }
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const file = leaf.view?.file;
      if (file?.path === reference) continue;
      const block = usable(file) ? blockIn(leaf.view.editor?.getValue?.() ?? "") : null;
      if (block) return { path: file.path, line: block.line };
    }
    if (!this.homes?.scanned) {
      for (const file of this.app.vault.getMarkdownFiles()) {
        if (file.path === reference || !usable(file)) continue;
        // Only notes with code blocks can hold a decision block; the metadata cache spares reading the rest.
        const sections = this.app.metadataCache.getFileCache(file)?.sections;
        if (sections && !sections.some(section => section.type === "code")) continue;
        const found = await inFile(file);
        if (found) return found;
      }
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

  // Deletes the actor's own decision with its ballots and discussion from every view (Identity purge hides them; the
  // events stay), then its generated reference note goes to the trash. A user note that merely embeds the block is never
  // touched. One notice offers to undo it (agents get the receipt instead: notice false).
  async deleteDecision(id, expectedHeads, { notice = true } = {}) {
    const api = requireIdentity(this.app);
    if (typeof api.purge !== "function") throw new Error("Update Orbit Identity to delete decisions.");
    const keys = await api.purge("decision", id, { expectedHeads });
    const file = this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`);
    if (file instanceof TFile) {
      try { if (generatedReference(await this.app.vault.read(file), id)) await this.app.fileManager.trashFile(file); }
      catch (error) { if (notice) new Notice(t("The decision was deleted, but its note could not be moved to the trash: {message}", { message: errorMessage(error) })); }
    }
    if (notice) this.offerUndo(id);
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
    const undo = kitButton(line, "Undo", null, { mods: ["small"] });
    undo.classList.add("orbit-decisions-undo");
    fragment.append(line);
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
    new DecisionModal(this, blockId(JSON.stringify({ id })), { discussion: options?.discussion === true, ballot: options?.ballot === true, commentId: options?.commentId || "" }).open();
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
    void this.logger?.dispose().catch(() => {});
    this.api = undefined;
    this.homes?.dispose();
    openQuickVote()?.close();
    for (const modal of [...this.modals]) modal.close();
    for (const renderer of [...this.renderers]) renderer.unload();
    releaseKitStyles(this);
  }
}

// The agent request operations (agent.js) are methods of the plugin too.
function mix(target, ...parts) {
  for (const part of parts) for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(part.prototype))) if (name !== "constructor") Object.defineProperty(target.prototype, name, descriptor);
}
mix(OrbitDecisionsPlugin, require("./agent").DecisionRequests);

module.exports = OrbitDecisionsPlugin;
