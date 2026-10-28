"use strict";
const { MarkdownView, parseYaml, stringifyYaml } = require("obsidian");
const { execFile } = require("node:child_process");
const { validLogin } = require("./core");
const { STORE, safePath, within, hiddenPath, archivedPath, protectedPath, splitFrontmatter, mentionSpans } = require("./markdown");
const { inStore } = require("./store-layout");
const { documentAuthors, documentOwner, canonicalAuthors, documentPolicy } = require("./document-metadata");
const { renderPerson, pickMembers, MentionSuggest, personColor, personTitle } = require("./people");
const props = require("./properties");
const { localDate } = require("./workspace");
const { MemberFolders, documentPermission } = require("./member-folders");
const { canEdit, assertCanEdit } = require("./permissions");
const { t, language } = require("./i18n");

const has = (fm, key) => Object.prototype.hasOwnProperty.call(fm, key);
const hasAttribution = fm => ["Author", "orbit_author", "author", "authors"].some(key => has(fm, key));
// Orbit-managed member files are Board data: creation attribution never adds people to them.
const managedKind = fm => ["personal-tasks", "personal-board"].includes(fm?.orbit_kind);
const authorRevision = fm => JSON.stringify(["Author", "orbit_author", "author", "authors", "orbit_owner"].map(key => [key, has(fm, key), fm[key]]));
const drawing = (path, fm) => /\.excalidraw\.md$/i.test(path || "") || (fm != null && has(fm, "excalidraw-plugin"));
const dateText = value => value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : String(value ?? "");
const loginOf = value => typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "";
const yamlOf = object => { const text = stringifyYaml(object); return text.endsWith("\n") ? text : `${text}\n`; };
// A pause in typing after which an edit counts: the member's login joins Author and `updated` becomes today.
const CONTRIBUTION_DELAY = 3000;
// An editing episode ends after this much quiet time: the next typed change starts a new one from the text it finds.
const EPISODE_QUIET = 30 * 60 * 1000;
const dayOf = time => { const d = new Date(time); return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// The front matter an edit by `actor` on `today` leads to, in canonical order, or null when nothing changes (already a
// contributor, already updated today) or when a person must look first (malformed or legacy-only contributor keys,
// Orbit-managed member files, drawings). `people: false` keeps the dates only (Agent-section files carry no people).
// `created` (the file's local creation date) fills a missing `added` when the note's kind requires one.
function contributedProperties(fm, actor, today, { people = true, created = "", section = null } = {}) {
  if (!fm || typeof fm !== "object" || Array.isArray(fm) || managedKind(fm) || drawing("", fm)) return null;
  const next = { ...fm }; let changed = false;
  if (people) {
    if (!has(fm, "Author") && ["author", "authors"].some(key => has(fm, key))) return null;
    let authors;
    try { authors = canonicalAuthors(fm); } catch { return null; }
    if (!authors.includes(actor)) {
      next.Author = [...authors, actor]; changed = true;
      // A legacy scalar owner keeps its rights once Author becomes canonical.
      const owner = documentOwner(fm);
      if (!has(fm, "orbit_owner") && owner) next.orbit_owner = owner;
    }
  }
  if (dateText(fm.updated) !== today) { next.updated = today; changed = true; }
  const kind = props.kindOf(fm, { section: people ? section : "agent" });
  if (created && !has(fm, "added") && props.KINDS[kind]?.required.includes("added")) { next.added = created; changed = true; }
  return changed ? props.ordered(next) : null;
}
// Front matter values as text, so a reparsed date compares equal to the string Orbit wrote.
const plainProperties = fm => JSON.stringify(Object.entries(fm || {}).map(([key, value]) => [key, value instanceof Date ? dateText(value) : value]));
// How to take an episode's contribution back from the current front matter `fm` (the text up to `end`, the end of its
// closing `---` line): { to, insert } replaces offsets 0..to, or null when nothing of the contribution is left. When the
// properties are still exactly what Orbit wrote, the original front matter text comes back byte for byte (or goes, when
// the note had none). Otherwise only what the episode added is taken back: the editor's Author entry (never one that was
// there before), `updated` while it still holds the date Orbit set, and an `added` or `orbit_owner` Orbit filled.
function revertedFrontmatter(fm, end, applied, actor, nextChar = "") {
  if (!end || !applied) return null;
  if (plainProperties(props.ordered(fm)) === plainProperties(applied.wrote)) {
    return applied.front ? { to: end, insert: applied.front } : { to: end + (nextChar === "\n" ? 1 : 0), insert: "" };
  }
  const before = applied.before, wrote = applied.wrote, next = { ...fm }; let touched = false;
  const listOf = value => Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
  const hadActor = listOf(before.Author).some(value => loginOf(value) === actor);
  if (!hadActor && listOf(wrote.Author).some(value => loginOf(value) === actor) && listOf(next.Author).some(value => loginOf(value) === actor)) {
    const rest = listOf(next.Author).filter(value => loginOf(value) !== actor);
    if (!rest.length && !has(before, "Author")) delete next.Author; else next.Author = rest;
    touched = true;
  }
  if (has(wrote, "updated") && dateText(wrote.updated) !== dateText(before.updated) && dateText(next.updated) === dateText(wrote.updated)) {
    if (has(before, "updated")) next.updated = dateText(before.updated); else delete next.updated;
    touched = true;
  }
  for (const key of ["added", "orbit_owner"]) {
    if (!has(before, key) && has(wrote, key) && has(next, key) && dateText(next[key]) === dateText(wrote[key])) { delete next[key]; touched = true; }
  }
  if (!touched) return null;
  if (!Object.keys(next).length && !applied.front) return { to: end + (nextChar === "\n" ? 1 : 0), insert: "" };
  return { to: end, insert: `---\n${yamlOf(props.ordered(next))}---` };
}
// The end offset of a CodeMirror document's YAML front matter (its closing `---` line), or 0 when there is none.
function frontmatterEnd(doc) {
  if (doc.lines < 2 || doc.line(1).text.replace(/^\uFEFF/, "") !== "---") return 0;
  for (let n = 2, last = Math.min(doc.lines, 2000); n <= last; n++) if (doc.line(n).text === "---") return doc.line(n).to;
  return 0;
}
// The same for a note's text (line breaks normalized to \n, as in the editor).
function textFrontmatterEnd(text) {
  const lines = text.split("\n");
  if (lines.length < 2 || lines[0].replace(/^\uFEFF/, "") !== "---") return 0;
  let offset = lines[0].length + 1;
  for (let n = 1, last = Math.min(lines.length, 2000); n < last; n++) {
    if (lines[n] === "---") return offset + 3;
    offset += lines[n].length + 1;
  }
  return 0;
}
// A note's body: the text after its front matter. The line break that closes the front matter belongs to it, so adding
// or removing a whole front matter block leaves the body as it was.
function bodyOf(text, end) { return end ? text.slice(end).replace(/^\n/, "") : text; }
const docBody = doc => bodyOf(doc.toString(), frontmatterEnd(doc));
// Watches the member's own typing in a note's body and keeps one editing episode per open note: the body before the
// member's first typed change, against which every later state counts as a net change or not. Sync reloads, other
// plugins' edits and property edits carry no input event, happen without focus, or touch only the front matter, so
// they never count; a body change from outside (a pull, another plugin) ends the episode.
function contributionExtension(extension) {
  let EditorView, editorInfoField;
  try { ({ EditorView } = require("@codemirror/view")); ({ editorInfoField } = require("obsidian")); } catch { return null; }
  if (!EditorView?.updateListener || !editorInfoField) return null;
  const typed = tr => ["input", "delete", "undo", "redo", "move"].some(event => tr.isUserEvent(event));
  const inBody = tr => {
    const end = frontmatterEnd(tr.startState.doc); let hit = false;
    tr.changes.iterChangedRanges(fromA => { if (!end || fromA > end) hit = true; });
    return hit;
  };
  return EditorView.updateListener.of(update => {
    if (!update.docChanged || extension.disposed) return;
    const file = update.state.field(editorInfoField, false)?.file;
    if (!file) return;
    let body = false;
    for (const tr of update.transactions) {
      if (!tr.docChanged || tr.isUserEvent("orbit.contributors") || !inBody(tr)) continue;
      if (!typed(tr)) extension.externalChange(file, tr.startState.doc);
      else if (update.view.hasFocus) { extension.typedChange(file, tr.startState.doc); body = true; }
    }
    if (body) extension.queueContribution(file);
  });
}

// Only @text that resolves to a roster member, or a broadcast (@all) while the roster is not empty, is highlighted;
// other @text stays plain.
function memberSpans(text, members) {
  const known = new Set(members.map(member => member.id));
  return mentionSpans(text, members).filter(span => span.all ? known.size > 0 : known.has(span.login));
}
function liveMentionExtension(extension) {
  // Obsidian supplies CodeMirror. Older hosts can keep reading-view decoration.
  let ViewPlugin, Decoration, WidgetType, StateEffect, syntaxTree, editorLivePreviewField, editorInfoField;
  try {
    ({ ViewPlugin, Decoration, WidgetType } = require("@codemirror/view"));
    ({ StateEffect } = require("@codemirror/state"));
    ({ syntaxTree } = require("@codemirror/language"));
    ({ editorLivePreviewField, editorInfoField } = require("obsidian"));
  } catch { return null; }
  if (!ViewPlugin || !Decoration || !StateEffect || !syntaxTree || !editorLivePreviewField || !editorInfoField) return null;
  const refresh = StateEffect.define(); extension.mentionViews = new Set();
  extension.refreshMentions = () => {
    // Rescan editors only when the roster or exclusions change, not on every decorated DOM mutation.
    const revision = JSON.stringify([extension.plugin.getMembers().map(member => [member.id, member.label, member.aliases]), extension.plugin.settings?.excludedFolders, extension.disposed, language()]);
    if (revision === extension.mentionRevision) return;
    extension.mentionRevision = revision;
    for (const view of extension.mentionViews) view.dispatch({ effects: refresh.of(null) });
  };
  // Live Preview shows an alias pill; Source mode and a mention under the cursor keep the highlighted raw token.
  const Pill = typeof WidgetType === "function" ? class extends WidgetType {
    constructor(login, label, hue) { super(); this.login = login; this.label = label; this.hue = hue; }
    eq(other) { return other.login === this.login && other.label === this.label && other.hue === this.hue; }
    toDOM(view) {
      const node = view.dom.ownerDocument.createElement("span");
      node.className = "orbit-mention-live orbit-mention-pill"; node.textContent = `@${this.label || this.login}`;
      node.style.setProperty("--orbit-person-hue", String(this.hue)); node.dataset.orbitLogin = this.login;
      node.setAttribute("role", "button"); node.setAttribute("aria-label", personTitle(this.login, this.label));
      // Keep the caret out of the pill so the click lands on it; arrow keys still reveal the raw token.
      node.addEventListener("mousedown", event => event.preventDefault());
      node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); extension.openMember(this.login); });
      return node;
    }
  } : null;
  // The broadcast pill reads @所有人 / @All in the accent color and names no single member.
  const AllPill = Pill && class extends WidgetType {
    constructor(label) { super(); this.label = label; }
    eq(other) { return other.label === this.label; }
    toDOM(view) {
      const node = view.dom.ownerDocument.createElement("span");
      node.className = "orbit-mention-live orbit-mention-pill orbit-mention-all"; node.textContent = this.label; node.dataset.orbitAll = "true";
      node.setAttribute("role", "button"); node.setAttribute("aria-label", t("Mention of all members"));
      node.addEventListener("mousedown", event => event.preventDefault());
      node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); extension.openBroadcast(); });
      return node;
    }
  };
  const build = (view, cache) => {
    const path = view.state.field(editorInfoField, false)?.file?.path;
    if (extension.disposed || !path || !extension.allowed(path) || view.state.doc.length > 1048576) return Decoration.none;
    const live = !!view.state.field(editorLivePreviewField, false), members = extension.plugin.getMembers();
    // Selection and viewport updates reuse the scan; document edits and roster refreshes reset it.
    if (!cache.spans) cache.spans = memberSpans(view.state.doc.toString(), members);
    const tree = syntaxTree(view.state), marks = [], selection = view.state.selection?.ranges || [];
    for (const span of cache.spans) {
      if (!view.visibleRanges.some(range => span.from >= range.from && span.to <= range.to)) continue;
      let literal = false;
      for (let node = tree.resolveInner(span.from, 1); node; node = node.parent) {
        if (/code|frontmatter|yaml|comment|link|url|math|html/i.test(node.name)) { literal = true; break; }
      }
      if (literal) continue;
      const editing = selection.some(range => range.from <= span.to && range.to >= span.from);
      if (span.all) {
        marks.push((live && AllPill && !editing ? Decoration.replace({ widget: new AllPill(t("@All")) })
          : Decoration.mark({ class: "orbit-mention-live orbit-mention-all", attributes: { title: t("Mention of all members"), "data-orbit-all": "true" } })).range(span.from, span.to));
        continue;
      }
      const label = members.find(member => member.id === span.login)?.label, hue = personColor(span.login, members);
      marks.push((live && Pill && !editing ? Decoration.replace({ widget: new Pill(span.login, label, hue) })
        : Decoration.mark({ class: "orbit-mention-live", attributes: { title: personTitle(span.login, label), style: `--orbit-person-hue:${hue}`, "data-orbit-login": span.login } })).range(span.from, span.to));
    }
    return Decoration.set(marks, true);
  };
  return ViewPlugin.fromClass(class {
    constructor(view) { extension.mentionViews.add(view); this.view = view; this.decorations = build(view, this); }
    update(update) {
      const refreshed = update.transactions.some(tx => tx.effects.some(effect => effect.is(refresh))), live = update.state.field(editorLivePreviewField, false);
      if (update.docChanged || refreshed) this.spans = null;
      if (update.docChanged || refreshed || update.viewportChanged || (live && update.selectionSet) || update.startState.field(editorLivePreviewField, false) !== live) this.decorations = build(update.view, this);
    }
    destroy() { extension.mentionViews.delete(this.view); }
  }, { decorations: value => value.decorations, eventHandlers: { mousedown(event) {
    // Raw-token marks stay editable on plain click; Cmd/Ctrl-click opens the member, like a link.
    const node = event.target?.closest?.(".orbit-mention-live[data-orbit-login], .orbit-mention-live[data-orbit-all]");
    if (!node || !(event.metaKey || event.ctrlKey)) return false;
    event.preventDefault(); if (node.dataset.orbitAll) extension.openBroadcast(); else extension.openMember(node.dataset.orbitLogin); return true;
  } } });
}
function untracked(base, path) {
  return new Promise((resolve, reject) => execFile("git", ["-C", base, "ls-files", "--error-unmatch", "--", path],
    { timeout: 5000, maxBuffer: 8192, windowsHide: true }, error => {
      if (!error) resolve(false); else if (error.code === 1) resolve(true); else reject(new Error(t("Cannot establish local-file provenance; attribution was not written.")));
    }));
}
class IdentityExtension {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.known = new Set(); this.localCreates = new Map(); this.timers = new Map(); this.contributions = new Map(); this.episodes = new Map(); this.disposed = false; this.ready = false; this.memberFolders = new MemberFolders(plugin); }
  ensureMemberFolders(login) { return this.memberFolders.ensure(login); }
  get baselinePath() { return `${this.app.vault.configDir}/plugins/orbit-identity/creation-baseline.json`; }
  allowed(path) { try { this.plugin.validateNotePath(path); return !within(path, STORE); } catch { return false; } }
  // Mention pills are display only: a render without a source path (decision threads) or a note in the collaboration
  // store (decision references) still gets them. Hidden, private, archived and excluded paths never do.
  pillPath(path) { if (!path) return true; try { this.plugin.validateNotePath(path); return true; } catch { return false; } }
  async start() {
    if (this.disposed) return;
    if (this.plugin.settingsTrusted === false) throw new Error(t("Repair local exclusion settings and reload Identity before automatic collaboration starts."));
    await this.plugin.refresh({ identity: true });
    if (this.disposed) return;
    await this.plugin.workspaceService.loadScope();
    if (this.disposed) return;
    await this.join();
    if (this.disposed) return;
    const paths = this.app.vault.getMarkdownFiles().map(file => file.path).filter(path => this.allowed(path));
    const exists = await this.app.vault.adapter.exists(this.baselinePath);
    if (this.disposed) return;
    if (exists) {
      const data = JSON.parse(await this.app.vault.adapter.read(this.baselinePath));
      if (this.disposed) return;
      if (data.schema !== 1 || !Array.isArray(data.paths) || data.paths.some(p => !safePath(p))) throw new Error(t("Invalid local creation baseline. Review it before enabling automatic attribution."));
      this.known = new Set(data.paths);
    } else this.known = new Set(paths); // First installation never backfills existing notes.
    this.ready = true;
    // A filesystem create event alone also covers imports and Git checkouts.
    // Capture actual Vault.create calls instead; agents can use document.create.
    const extension = this; const vault = this.app.vault;
    this.originalCreate = vault.create;
    this.wrappedCreate = async function(path, data, ...args) {
      const intent = { actor: extension.plugin.getActor(), file: null };
      if (!extension.disposed && extension.allowed(path)) extension.localCreates.set(path, intent);
      try {
        // A new note shows its properties at once: they are part of the created text when nothing else fills it.
        const contents = extension.localCreates.get(path) === intent ? await extension.withCreationProperties(path, data, intent) : data;
        const file = await extension.originalCreate.call(this, path, contents, ...args);
        if (extension.localCreates.get(path) === intent && file.path === path && vault.getAbstractFileByPath(path) === file) {
          intent.file = file;
          if (intent.injected) { extension.watchTemplate(file, intent); void extension.created(file, intent).catch(e => extension.quiet("attribution", e)); }
          else extension.schedule(file);
        } else if (extension.localCreates.get(path) === intent) extension.localCreates.delete(path);
        return file;
      } catch (error) { if (extension.localCreates.get(path) === intent) extension.localCreates.delete(path); throw error; }
    };
    vault.create = this.wrappedCreate;
    // Hidden (dot) paths are tool data; the baseline is rewritten only when a known path changed.
    this.plugin.registerEvent(this.app.vault.on("rename", (file, old) => {
      if (hiddenPath(old) && hiddenPath(file.path)) return;
      const intent = this.localCreates.get(old); this.clearIntent(old);
      if (intent?.file === file && this.allowed(file.path)) { this.localCreates.set(file.path, intent); this.schedule(file); }
      if (!this.known.delete(old)) return;
      if (this.allowed(file.path)) this.known.add(file.path);
      void this.saveBaseline().catch(e => this.quiet("baseline", e));
    }));
    this.plugin.registerEvent(this.app.vault.on("delete", file => {
      if (hiddenPath(file.path)) return;
      this.clearIntent(file.path); this.episodes.delete(file);
      if (this.known.delete(file.path)) void this.saveBaseline().catch(e => this.quiet("baseline", e));
    }));
    // Offline/external creations are not attributed from a guessed local actor.
    await this.saveBaseline();
    if (this.disposed) return;
    this.plugin.registerEditorSuggest(new MentionSuggest(this.app));
    this.plugin.registerMarkdownPostProcessor((element, context) => this.renderMentions(element, context));
    const mentions = liveMentionExtension(this);
    if (mentions && typeof this.plugin.registerEditorExtension === "function") this.plugin.registerEditorExtension(mentions);
    const contributions = contributionExtension(this);
    if (contributions && typeof this.plugin.registerEditorExtension === "function") this.plugin.registerEditorExtension(contributions);
    this.plugin.registerEvent(this.app.workspace.on("layout-change", () => { this.queueDecorate(); this.closeEpisodes(); }));
    this.plugin.registerEvent(this.app.metadataCache.on("changed", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.workspace.on("orbit-identity:changed", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.workspace.on("orbit-collab:changed", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.workspace.on("orbit-language:changed", () => this.queueDecorate()));
    this.observer = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 && !node.closest?.(".orbit-author-control, .orbit-person, .orbit-mention-live") && !node.classList?.contains("orbit-author-control")))) this.queueDecorate();
    });
    this.observer.observe(this.app.workspace.containerEl, { childList: true, subtree: true });
    this.queueDecorate();
    await this.plugin.workspaceService.start();
  }
  // Background failures become persistent status, never popups.
  quiet(key, error) {
    if (typeof this.plugin.setIssue === "function") this.plugin.setIssue(key, error); else this.plugin.notifyError(error);
  }
  async join() {
    const actor = this.plugin.getActor();
    if (actor && !this.plugin.journal.get("member", actor)) await this.plugin.mutate("member", actor, { label: actor });
    if (actor) {
      await this.syncFolders(actor);
      this.plugin.changed();
    }
  }
  labelOf(login) { return this.plugin.getMembers().find(member => member.id === login)?.label || login; }
  // Runs on startup, identity refresh and alias changes; blocked work stays pending and retries itself.
  async syncFolders(login) {
    clearTimeout(this.folderTimer); this.folderTimer = null;
    try {
      // Excluded member files would otherwise fail without saying why; this stays a status-bar problem, never a popup.
      const rule = this.excludedRule = this.memberFolders.exclusion?.(login, this.labelOf(login)) || "";
      if (rule) {
        this.memberFolders.renaming = false; // An exclusion is a problem to fix, not a pending rename.
        throw new Error(t("Your member task files are excluded by “{rule}”, so Orbit cannot create or update your task list and personal board. Remove that exclusion from the shared scope or Identity settings.", { rule }));
      }
      // Both managed files are created without user action: the personal board here, the task document right after.
      await this.ensureMemberFolders(login);
      await this.plugin.workspaceService.ensurePersonalTasks?.(login);
      this.plugin.folderError = ""; this.folderFailures = 0; this.folderLabel = this.labelOf(login);
    } catch (error) { this.folderBlocked(login, error); }
  }
  folderBlocked(login, error) {
    if (this.disposed) return;
    const message = t(error.message);
    this.plugin.folderError = this.memberFolders.renaming ? t("Folder rename pending: {error} Orbit retries automatically.", { error: message }) : message;
    this.folderFailures = (this.folderFailures || 0) + 1;
    clearTimeout(this.folderTimer);
    this.folderTimer = setTimeout(() => {
      this.folderTimer = null;
      if (this.disposed || this.plugin.disposed || this.plugin.getActor() !== login) return;
      void this.syncFolders(login).then(() => this.plugin.changed());
    }, error.retryAfter || Math.min(300000, 15000 * 2 ** Math.min(this.folderFailures - 1, 5)));
    this.folderTimer?.unref?.();
  }
  // True when the actor's alias changed elsewhere (for example a synced journal) since the last folder sync,
  // or when an exclusion that blocked the member's files was lifted, so the next 5 s poll creates them.
  foldersStale() {
    const actor = this.plugin.getActor();
    if (this.ready && actor && this.excludedRule && !this.memberFolders.exclusion?.(actor, this.labelOf(actor))) return true;
    return this.ready && !this.folderTimer && !!actor && this.folderLabel !== undefined && this.labelOf(actor) !== this.folderLabel;
  }
  openMember(login, panel) {
    if (this.disposed || this.plugin.disposed) return;
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api, card = () => this.plugin.openMemberProfile?.(login);
    if (typeof board?.openForMember !== "function") { card(); return; }
    Promise.resolve().then(() => panel ? board.openForMember(login, panel) : board.openForMember(login)).catch(card);
  }
  // A broadcast pill opens what the actor's own pill opens, on Board's Mentions list where Board accepts a list.
  openBroadcast() { const actor = this.plugin.getActor?.(); if (actor) this.openMember(actor, "mentions"); }
  async saveBaseline() {
    if (this.disposed || !this.ready) return;
    await this.app.vault.adapter.write(this.baselinePath, `${JSON.stringify({ schema: 1, paths: [...this.known].sort() }, null, 2)}\n`);
  }
  schedule(file) {
    if (!file || this.disposed) return;
    const path = file.path; clearTimeout(this.timers.get(path));
    this.timers.set(path, setTimeout(() => { this.timers.delete(path); void this.attribute(file).then(() => this.plugin.setIssue?.("attribution", null), e => this.quiet("attribution", e)); }, 1500));
  }
  clearIntent(path) { clearTimeout(this.timers.get(path)); this.timers.delete(path); this.localCreates.delete(path); }
  async attribute(file) {
    const path = file.path; const intent = this.localCreates.get(path); let retry = false;
    if (!intent) return;
    const current = () => !this.disposed && this.ready && this.plugin.settings.autoAttributeNewNotes
      && intent.file === file && this.localCreates.get(path) === intent && file.path === path
      && this.app.vault.getAbstractFileByPath(path) === file && this.allowed(path) && this.plugin.getActor() === intent.actor;
    try {
      if (!current()) return;
      const actor = intent.actor; if (!validLogin(actor)) throw new Error(t("New-note attribution requires an identified creator."));
      const adapter = this.app.vault.adapter;
      if (await adapter.exists(".git/index.lock")) { if (current()) { retry = true; this.schedule(file); } return; }
      if (!await untracked(adapter.getBasePath(), path) || !current()) return;
      const raw = await this.app.vault.read(file); const fm = splitFrontmatter(raw, parseYaml).properties;
      // Agent-section files carry dates only (kind agent-file): no people.
      const agent = this.sectionOf(path) === "agent";
      if (agent) {
        if (!managedKind(fm) && !drawing(path, fm) && (!has(fm, "added") || !has(fm, "updated")) && current()) {
          this.plugin.workspaceService.assertWrite();
          await this.app.fileManager.processFrontMatter(file, properties => {
            if (!current()) throw new Error(t("The created note or identity changed before attribution."));
            if (managedKind(properties)) return;
            const date = localDate();
            if (!properties.added) properties.added = date;
            if (!properties.updated) properties.updated = date;
            props.reorder(properties);
          });
        }
      } else if (!hasAttribution(fm) && !managedKind(fm)) {
        if (!current()) return;
        this.plugin.workspaceService.assertWrite(); let after = null;
        await this.app.fileManager.processFrontMatter(file, properties => {
          if (!current()) throw new Error(t("The created note or identity changed before attribution."));
          this.plugin.workspaceService.assertWrite();
          if (hasAttribution(properties) || managedKind(properties)) return;
          properties.Author = [actor];
          // Ownership follows captured creation intent, never contributor order.
          if (!has(properties, "orbit_owner")) properties.orbit_owner = actor;
          const date = localDate();
          if (!properties.added) properties.added = date;
          if (!properties.updated) properties.updated = date;
          props.reorder(properties);
          after = { Author: [...properties.Author], orbit_owner: documentOwner(properties) };
        });
        if (after) await this.plugin.workspaceService.audit({ action: "new-note-attribution", actor, path, after });
      }
      if (current()) { this.known.add(path); await this.saveBaseline(); }
    } finally { if (!retry && this.localCreates.get(path) === intent) this.clearIntent(path); }
  }
  // The front matter of a note that the member creates now: canonical properties in the created text itself, so the
  // note never shows without them. Only an empty or front-matter-less text that no Templater folder template will fill,
  // for a path Git does not track yet; anything else keeps the delayed path.
  async withCreationProperties(path, data, intent) {
    try {
      if (typeof data !== "string" || /^(?:﻿)?---\r?\n/.test(data) || !this.creationTarget(path, intent.actor)) return data;
      if (!data.trim() && this.templaterRuns(path)) return data;
      const adapter = this.app.vault.adapter, base = adapter.getBasePath?.();
      if (!base || await adapter.exists(".git/index.lock") || !await untracked(base, path) || !this.creationTarget(path, intent.actor)) return data;
      const date = localDate(), actor = intent.actor;
      // Agent-section files carry dates only (kind agent-file); Human notes also name their creator.
      const section = this.sectionOf(path);
      if (!section) return data; // Split Explorer is still loading: the delayed path decides.
      if (section === "agent") { intent.injected = { agent: true }; return `---\n${yamlOf({ added: date, updated: date })}---\n${data}`; }
      intent.injected = { Author: [actor], orbit_owner: actor };
      return `---\n${yamlOf(props.ordered({ added: date, updated: date, Author: [actor], orbit_owner: actor }))}---\n${data}`;
    } catch { return data; } // The delayed path still attributes the note.
  }
  creationTarget(path, actor) {
    return !this.disposed && this.ready && this.plugin.settings.autoAttributeNewNotes && validLogin(actor) && this.plugin.getActor() === actor
      && this.allowed(path) && !drawing(path) && !this.plugin.workspaceService.personalPaths?.has(path);
  }
  // Templater fills an empty new note from a folder or file template only when it triggers on creation.
  templaterRuns(path) {
    const settings = this.app.plugins?.plugins?.["templater-obsidian"]?.settings;
    if (!settings?.trigger_on_file_creation) return false;
    const folders = settings.enable_folder_templates !== false ? settings.folder_templates || [] : [];
    if (folders.some(entry => entry?.template && (!entry.folder || entry.folder === "/" || within(path, entry.folder)))) return true;
    const files = settings.enable_file_templates ? settings.file_templates || [] : [];
    return files.some(entry => { try { return Boolean(entry?.template) && new RegExp(entry.regex).test(path); } catch { return false; } });
  }
  // Templater's "new note from template" creates an empty note and then replaces its text: the first modify within a few
  // seconds that lost the injected properties gets them back once (dates only when missing).
  watchTemplate(file, intent) {
    this.templateWatches ||= new Map(); this.templateWatches.get(file.path)?.();
    let ref = null, timer = null;
    const stop = () => { if (ref) this.app.vault.offref?.(ref); ref = null; clearTimeout(timer); if (this.templateWatches.get(file.path) === stop) this.templateWatches.delete(file.path); };
    ref = this.app.vault.on?.("modify", changed => {
      if (changed !== file) return;
      stop(); void this.restoreCreation(file, intent).catch(e => this.quiet("attribution", e));
    });
    timer = setTimeout(stop, 5000); timer?.unref?.();
    this.templateWatches.set(file.path, stop);
  }
  async restoreCreation(file, intent) {
    const actor = intent.actor, agent = Boolean(intent.injected?.agent), path = file.path;
    const current = () => !this.disposed && this.plugin.getActor() === actor && file.path === path && this.app.vault.getAbstractFileByPath(path) === file && this.allowed(path);
    const lost = fm => !managedKind(fm) && (!has(fm, "added") || !has(fm, "updated") || (!agent && !hasAttribution(fm)));
    if (!current()) return;
    let fm;
    try { fm = splitFrontmatter(await this.app.vault.read(file), parseYaml).properties; } catch { return; } // Unreadable YAML waits for a person.
    if (!lost(fm) || !current()) return;
    this.plugin.workspaceService.assertWrite();
    await this.app.fileManager.processFrontMatter(file, properties => {
      if (!current() || !lost(properties)) return;
      const date = localDate();
      if (!agent && !hasAttribution(properties)) { properties.Author = [actor]; if (!has(properties, "orbit_owner")) properties.orbit_owner = actor; }
      if (!has(properties, "added")) properties.added = date;
      if (!has(properties, "updated")) properties.updated = date;
      props.reorder(properties);
    });
  }
  async created(file, intent) {
    const path = file.path;
    this.clearIntent(path); this.known.add(path); await this.saveBaseline();
    if (!intent.injected.agent) await this.plugin.workspaceService.audit({ action: "new-note-attribution", actor: intent.actor, path, after: intent.injected });
    this.plugin.setIssue?.("attribution", null);
  }
  // Split Explorer's section of a note; Human when Split Explorer is absent; null (unknown) while it is enabled but not
  // loaded yet, so startup never mistakes an Agent file for a Human note.
  sectionOf(path) {
    const plugins = this.app.plugins, split = plugins?.plugins?.["orbit-split-explorer"];
    if (plugins?.enabledPlugins?.has?.("orbit-split-explorer") && (!split || split._loaded === false)) return null;
    try {
      const section = typeof split?.api?.sectionOf === "function" ? split.api.sectionOf(path) : split?.sectionOfPath?.(path);
      if (section === "human" || section === "agent") return section;
    } catch { /* Fall back to Human. */ }
    return "human";
  }
  // What an edit of the member's changes: "people" (Author gains the editor, `updated` becomes today) in Human-section
  // notes, agent pages included; "dates" (only `updated`, and a missing `added`) in Agent-section notes and in notes the
  // shared scope leaves out; null never: templates, Archive, hidden, private, protected and locally excluded paths, the
  // collaboration store (both layouts), Orbit-managed member files, drawings, or while Split Explorer is still loading.
  contributionTarget(file, actor) {
    if (this.disposed || !this.ready || !this.plugin.settings.autoAttributeNewNotes || !validLogin(actor) || this.plugin.getActor() !== actor) return null;
    if (!file || file.extension !== "md" || this.app.vault.getAbstractFileByPath(file.path) !== file || !this.allowed(file.path)) return null;
    const path = file.path, lower = path.toLowerCase();
    if (inStore(path) || protectedPath(path) || drawing(path) || archivedPath(path, this.app) || this.plugin.workspaceService.personalPaths?.has(path) || this.templatePath(path)) return null;
    const section = this.sectionOf(path);
    if (!section) return null;
    if (section === "agent") return "dates";
    if ((this.plugin.workspaceService.scope?.excludedFolders || []).some(folder => lower === folder.toLowerCase() || lower.startsWith(`${folder.toLowerCase()}/`))) return "dates";
    return "people";
  }
  // Template notes keep their properties as written: the `templates` folders, Templater's template folder and the core
  // Templates plugin's folder.
  templatePath(path) {
    const folders = ["templates", "Agent/templates", ...(this.plugin.workspaceService.scope?.excludedFolders || []).filter(folder => /(?:^|\/)templates$/i.test(folder))];
    try { folders.push(this.app.plugins?.plugins?.["templater-obsidian"]?.settings?.templates_folder); } catch { /* No Templater. */ }
    try { const core = this.app.internalPlugins?.getPluginById?.("templates") || this.app.internalPlugins?.plugins?.templates; folders.push(core?.enabled === false ? "" : core?.instance?.options?.folder); } catch { /* No core Templates. */ }
    const lower = path.toLowerCase();
    return folders.some(folder => {
      const name = typeof folder === "string" ? folder.trim().replace(/^\/+|\/+$/g, "").toLowerCase() : "";
      return Boolean(name) && (lower === name || lower.startsWith(`${name}/`));
    });
  }
  // A typed body change: starts the note's editing episode (the body before it) unless one is running and not quiet
  // for 30 minutes.
  typedChange(file, startDoc) {
    const now = Date.now(), episode = this.episodes.get(file);
    if (episode && !episode.ended && (now - episode.last < EPISODE_QUIET || this.contributions.has(file.path))) { episode.last = now; return; }
    this.episodes.set(file, { baseline: docBody(startDoc), last: now, applied: null, ended: false });
  }
  // A body change from outside (a pull, another plugin): the episode ends. A contribution still waiting is decided by the
  // body just before that change; otherwise the episode just goes and the contribution, if any, stays.
  externalChange(file, startDoc) {
    const episode = this.episodes.get(file);
    if (!episode || episode.ended) return;
    if (!this.contributions.has(file.path)) { this.episodes.delete(file); return; }
    episode.ended = true; episode.changed = docBody(startDoc) !== episode.baseline;
  }
  // Closing a note ends its episode (one whose contribution is still waiting ends when that runs).
  closeEpisodes() {
    if (!this.episodes.size) return;
    const open = new Set((this.app.workspace.getLeavesOfType?.("markdown") || []).map(leaf => leaf.view?.file).filter(Boolean));
    for (const file of [...this.episodes.keys()]) if (!open.has(file) && !this.contributions.has(file.path)) this.episodes.delete(file);
  }
  queueContribution(file, delay = CONTRIBUTION_DELAY, attempt = 0) {
    if (this.disposed || !file) return;
    const path = file.path; clearTimeout(this.contributions.get(path));
    const timer = setTimeout(() => {
      this.contributions.delete(path);
      void this.contribute(file, attempt).then(() => this.plugin.setIssue?.("contributors", null), e => this.quiet("contributors", e));
    }, delay);
    timer?.unref?.(); this.contributions.set(path, timer);
  }
  editingProperties(file) {
    const active = this.app.workspace.containerEl?.ownerDocument?.activeElement;
    if (!active) return false;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view?.file !== file) continue;
      const panels = [...(view.containerEl?.querySelectorAll?.(".metadata-container") || [])];
      if (panels.some(panel => panel.contains(active))) return true;
    }
    // A suggestion popover of a property input keeps focus in the input; one that took focus counts too.
    return Boolean(active.closest?.(".suggestion-container, .metadata-property")) && this.app.workspace.getActiveFile?.() === file;
  }
  editorFor(file) {
    const views = (this.app.workspace.getLeavesOfType?.("markdown") || []).map(leaf => leaf.view).filter(view => view?.file === file && view.editor?.cm?.state && view.getMode?.() !== "preview");
    const active = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    return views.find(view => view === active) || views[0] || null;
  }
  // One silent write after a pause, by the episode's net change: while the body differs from the episode's baseline,
  // Author gains the editor and `updated` becomes today (a missing `added` gets the file's creation date); once the
  // member's edits restore the baseline, that contribution is taken back. In an open editor it is a front-matter-only
  // change outside the undo history that keeps the cursor and waits for IME composition to end; otherwise it goes
  // through the vault. Notes in a protected policy the editor may not edit are left alone.
  async contribute(file, attempt = 0) {
    const actor = this.plugin.getActor(), episode = this.episodes.get(file), mode = this.contributionTarget(file, actor);
    if (!episode) return;
    const finish = () => { if (episode.ended || !this.editorFor(file)) { if (this.episodes.get(file) === episode && !this.contributions.has(file.path)) this.episodes.delete(file); } };
    if (!mode || (episode.applied && episode.applied.actor !== actor)) { this.episodes.delete(file); return; }
    // Keyboard focus in this note's Properties panel (its inputs and their suggestions): try again later.
    if (this.editingProperties(file)) { if (attempt < 60) this.queueContribution(file, 2000, attempt + 1); else finish(); return; }
    const today = localDate(), created = dayOf(file.stat?.ctime), view = this.editorFor(file), cm = view?.editor?.cm;
    const options = { people: mode === "people", created, section: mode === "people" ? "human" : "agent" };
    // What the member's text says now: a net change, or the baseline again.
    const plan = (text, end, fm) => {
      const changed = episode.ended ? episode.changed : bodyOf(text, end) !== episode.baseline;
      if (!canEdit(documentPolicy(fm), actor)) return null;
      if (!changed) {
        const reverted = revertedFrontmatter(fm, end, episode.applied, actor, text[end] || "");
        return reverted ? { ...reverted, revert: true } : episode.applied ? { revert: true } : null;
      }
      // Agent-section notes without front matter stay as they are.
      if (mode === "dates" && !end) return null;
      const next = contributedProperties(fm, actor, today, options);
      if (!next) return null;
      return { to: end, insert: `---\n${yamlOf(next)}---${end ? "" : "\n"}`, next, front: text.slice(0, end), before: fm };
    };
    const record = step => {
      if (step.revert) { episode.applied = null; return; }
      episode.applied = episode.applied ? { ...episode.applied, wrote: step.next } : { actor, front: step.front, before: step.before, wrote: step.next };
    };
    if (cm) {
      let Transaction;
      try { ({ Transaction } = require("@codemirror/state")); } catch { return; }
      const doc = cm.state.doc, end = frontmatterEnd(doc);
      // Typing inside the front matter or an unfinished IME composition: try again shortly.
      if (cm.composing || cm.compositionStarted || cm.state.selection.ranges.some(range => end && range.from <= end)) {
        if (attempt < 20) this.queueContribution(file, 1000, attempt + 1);
        return;
      }
      let fm;
      try { fm = end ? splitFrontmatter(`${doc.sliceString(0, end)}\n`, parseYaml).properties : {}; } catch { return; }
      const step = plan(doc.toString(), end, fm);
      if (!step) { finish(); return; }
      if (step.insert !== undefined) {
        this.plugin.workspaceService.assertWrite();
        const changes = cm.state.changes({ from: 0, to: step.to, insert: step.insert });
        cm.dispatch({ changes, selection: cm.state.selection.map(changes, 1), scrollIntoView: false,
          annotations: [Transaction.addToHistory.of(false), Transaction.userEvent.of("orbit.contributors")] });
      }
      record(step); finish();
      return;
    }
    // The note is closed: the same decision on the saved text, in one atomic write (none when nothing changes).
    const decide = data => {
      if (this.contributionTarget(file, actor) !== mode) return null;
      const text = data.replace(/\r\n/g, "\n"), end = textFrontmatterEnd(text);
      let fm;
      try { fm = end ? splitFrontmatter(`${text.slice(0, end)}\n`, parseYaml).properties : {}; } catch { return null; }
      const step = plan(text, end, fm);
      if (!step || step.insert === undefined) return step && { step, data };
      const result = step.insert + text.slice(step.to);
      return { step, data: data.includes("\r\n") ? result.replace(/\n/g, "\r\n") : result };
    };
    try {
      const first = decide(await this.app.vault.read(file));
      if (!first) return;
      let done = first.step;
      if (first.data !== undefined && first.step.insert !== undefined) {
        this.plugin.workspaceService.assertWrite();
        await this.app.vault.process(file, data => { const again = decide(data); done = again?.step || null; return again ? again.data : data; });
      }
      if (done) record(done);
    } finally { finish(); }
  }
  // Saves an open editor's unsaved text so a deliberate property change starts from what the member sees.
  async settleEditors(file) {
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view?.file !== file || !view.editor?.getValue || typeof view.save !== "function") continue;
      if (view.editor.getValue().replace(/\r\n/g, "\n") !== (await this.app.vault.read(file)).replace(/\r\n/g, "\n")) await view.save();
    }
  }
  // document.author: appends one registered member (the + of the Author property in older builds).
  async setAuthor(path, login) {
    if (!validLogin(login) || !this.plugin.api.getMembers().some(member => member.id === login)) throw new Error(t("Select a registered member."));
    return this.setAuthors(path, { add: [login] });
  }
  // Adds, removes or sets a note's contributors. Anyone who may edit the note (its document policy, team by default)
  // may do so; ownership never changes here. New contributors must be registered members; existing ones may stay.
  async setAuthors(path, { add = [], remove = [], set } = {}) {
    const list = value => value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
    if (set !== undefined && !Array.isArray(set)) throw new Error(t("Contributors must be a list of GitHub logins."));
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    await this.settleEditors(file);
    const raw = await this.app.vault.read(file), properties = splitFrontmatter(raw, parseYaml).properties;
    const before = canonicalAuthors(properties), revision = authorRevision(properties), owner = documentOwner(properties);
    const members = new Set(this.plugin.api.getMembers().map(member => member.id)), dropped = new Set(list(remove).map(loginOf));
    const wanted = (set !== undefined ? set : [...before, ...list(add)]).map(value => {
      const id = loginOf(value);
      if (!validLogin(id) || (!before.includes(id) && !members.has(id))) throw new Error(t("Select a registered member."));
      return id;
    });
    const authors = [...new Set(wanted)].filter(id => !dropped.has(id));
    if (has(properties, "Author") && JSON.stringify(authors) === JSON.stringify(before)) return { path, authors };
    const current = () => {
      if (this.disposed || this.plugin.getActor() !== actor || file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(t("The note or identity changed before updating the author."));
      this.plugin.validateNotePath(path); this.plugin.workspaceService.assertWrite();
      if ((this.plugin.workspaceService.scope?.excludedFolders || []).some(folder => path.toLowerCase() === folder.toLowerCase() || path.toLowerCase().startsWith(`${folder.toLowerCase()}/`))) throw new Error(t("This document is excluded by the shared scope."));
      for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
        const view = leaf.view;
        if (view.file === file && view.editor?.getValue && view.editor.getValue().replace(/\r\n/g, "\n") !== raw.replace(/\r\n/g, "\n")) throw new Error(t("Save the document's unsaved text before changing its author."));
      }
    };
    current(); assertCanEdit(documentPermission(properties), actor);
    const intent = await this.plugin.workspaceService.audit({ action: "author-change-intent", actor, path, before: { Author: before, orbit_owner: owner }, after: { Author: authors, orbit_owner: owner } });
    await this.app.fileManager.processFrontMatter(file, fm => {
      current(); assertCanEdit(documentPermission(fm), actor);
      if (authorRevision(fm) !== revision) throw new Error(t("Author changed while choosing; review the property again."));
      fm.Author = [...authors];
      // Preserve a legacy scalar owner's existing rights when Author becomes canonical.
      if (!has(fm, "orbit_owner") && owner) fm.orbit_owner = owner;
      fm.updated = localDate();
      props.reorder(fm);
    });
    await this.plugin.workspaceService.audit({ action: "author-change-completed", actor, path, intent });
    this.queueDecorate();
    return { path, authors };
  }
  // Normalize document properties: folds legacy keys (properties.migrate), fills the required keys that can be known
  // (`updated` from `added`; `Author: []` on agent pages) and writes the canonical order. Never guesses dates or people.
  async normalizeDocument(path) {
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    if (drawing(path)) return { path, kind: null, changed: false, changes: [], kept: [], missing: [], skipped: "drawing" };
    const section = this.sectionOf(path);
    if (!section) throw new Error(t("Split Explorer is still loading. Try again in a moment."));
    await this.settleEditors(file);
    const plan = fm => {
      const kind = props.kindOf(fm, { section }), { frontmatter, changes, kept } = props.migrate(fm, { kind });
      if (!has(frontmatter, "updated") && has(frontmatter, "added")) { frontmatter.updated = frontmatter.added; changes.push("updated"); }
      if (kind === "agent-page" && !has(frontmatter, "Author")) { frontmatter.Author = []; changes.push("Author"); }
      const next = props.ordered(frontmatter), reordered = !changes.length && Object.keys(fm).join("\n") !== Object.keys(next).join("\n");
      return { kind, next, changes, kept, reordered, missing: props.missing(next, kind) };
    };
    const properties = splitFrontmatter(await this.app.vault.read(file), parseYaml).properties;
    // Excalidraw keeps its own properties (drawing data lives in them).
    if (drawing(path, properties)) return { path, kind: null, changed: false, changes: [], kept: [], missing: [], skipped: "drawing" };
    let result = plan(properties);
    if (result.changes.length || result.reordered) {
      assertCanEdit(documentPolicy(properties), actor);
      await this.app.fileManager.processFrontMatter(file, fm => {
        if (this.app.vault.getAbstractFileByPath(path) !== file || this.plugin.getActor() !== actor) throw new Error(t("The note or identity changed before updating the author."));
        assertCanEdit(documentPolicy(fm), actor);
        result = plan(fm);
        for (const key of Object.keys(fm)) delete fm[key];
        Object.assign(fm, result.next);
      });
    }
    return { path, kind: result.kind, changed: result.changes.length > 0 || result.reordered, changes: result.changes, kept: result.kept, missing: result.missing };
  }
  queueDecorate() { if (this.disposed) return; clearTimeout(this.decorateTimer); this.decorateTimer = setTimeout(() => this.decorate(), 100); }
  decorate() {
    if (this.disposed) return;
    this.refreshMentions?.();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file || !this.allowed(view.file.path)) {
        view.containerEl?.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
        view.containerEl?.querySelectorAll(".orbit-property-person").forEach(el => el.classList.remove("orbit-property-person"));
        continue;
      }
      const path = view.file.path; const fm = this.app.metadataCache.getFileCache(view.file)?.frontmatter || {};
      const authors = documentAuthors(fm), members = this.plugin.api.getMembers();
      const people = authors.map(login => ({ login, label: members.find(member => member.id === login)?.label }));
      // Anyone who may edit the note chooses its contributors: a chip's × removes one, + opens the multi-select picker.
      const editable = canEdit(documentPermission(fm), this.plugin.getActor());
      const failed = error => this.plugin.notifyError(error);
      const chooseAuthors = editable ? () => pickMembers(this.app, authors, selected => this.setAuthors(path, { set: selected })) : undefined;
      const revision = JSON.stringify([path, people, editable, language(), members.map(member => member.id)]);
      const renderAuthors = parent => {
        for (const person of people) {
          const chip = parent.ownerDocument.createElement("span"); chip.className = "orbit-author-chip"; parent.appendChild(chip);
          renderPerson(chip, person.login, { label: person.label, members });
          if (!editable) continue;
          const remove = parent.ownerDocument.createElement("button"); remove.type = "button"; remove.className = "orbit-author-remove"; remove.textContent = "×";
          remove.title = t("Remove {name} from the document authors", { name: person.label || person.login }); remove.setAttribute("aria-label", remove.title);
          remove.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); void this.setAuthors(path, { remove: [person.login] }).catch(failed); });
          chip.appendChild(remove);
        }
        if (editable) renderPerson(parent, "", { onClick: chooseAuthors, emptyLabel: t("Choose document authors") });
        else if (!people.length) parent.appendChild(parent.ownerDocument.createTextNode(t("No document authors")));
      };
      const root = view.containerEl;
      for (const wrap of root.querySelectorAll(".orbit-mention[data-orbit-login]")) this.renderMention(wrap, wrap.dataset.orbitLogin);
      for (const wrap of root.querySelectorAll(".orbit-mention[data-orbit-all]")) this.renderBroadcast(wrap);
      const rows = root.querySelectorAll(has(fm, "Author") ? '.metadata-property[data-property-key="Author" i]' : '.metadata-property[data-property-key="orbit_author"]');
      for (const row of root.querySelectorAll(".orbit-property-person")) {
        if ([...rows].includes(row)) continue;
        row.classList.remove("orbit-property-person");
        row.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
      }
      let found = false;
      for (const row of rows) {
        const value = row.querySelector(".metadata-property-value"); if (!value) continue;
        found = true; row.classList.add("orbit-property-person");
        let control = value.querySelector(":scope > .orbit-author-control");
        if (!control) { control = value.ownerDocument.createElement("span"); control.className = "orbit-author-control"; value.appendChild(control); }
        if (control.dataset.member !== revision) {
          control.replaceChildren(); control.dataset.member = revision;
          renderAuthors(control);
        }
      }
      // Properties DOM is not a public custom-property API. Keep a native-header fallback.
      const header = root.querySelector(".view-header-title-container"); if (!header) continue;
      let badge = header.querySelector(":scope > .orbit-author-control");
      if (!badge) { badge = header.ownerDocument.createElement("span"); badge.className = "orbit-author-control"; header.appendChild(badge); }
      badge.hidden = found;
      if (badge.dataset.member !== revision) {
        badge.replaceChildren(); badge.dataset.member = revision;
        renderAuthors(badge);
      }
    }
  }
  renderMention(wrap, login) {
    const members = this.plugin.getMembers(), label = members.find(member => member.id === login)?.label;
    const revision = `${login}:${label || ""}:${language()}:${members.map(member => member.id).join(",")}`;
    if (wrap.dataset.revision === revision) return;
    wrap.replaceChildren(); wrap.dataset.revision = revision; wrap.dataset.orbitLogin = login;
    // Opens the Board filtered to the member; the member card is the fallback.
    renderPerson(wrap, login, { label, mention: true, members, onClick: () => this.openMember(login) });
  }
  // Reading view's broadcast pill: the member pill's shape in the accent color, @所有人 / @All.
  renderBroadcast(wrap) {
    const revision = `all:${language()}`;
    if (wrap.dataset.revision === revision) return;
    wrap.replaceChildren(); wrap.dataset.revision = revision; wrap.dataset.orbitAll = "true";
    const node = wrap.ownerDocument.createElement("button"); node.type = "button";
    node.className = "orbit-person orbit-person-mention orbit-mention-all"; node.textContent = t("@All");
    node.title = t("Mention of all members"); node.setAttribute("aria-label", node.title);
    node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); this.openBroadcast(); });
    wrap.appendChild(node);
  }
  renderMentions(root, context) {
    if (this.disposed || this.plugin.disposed || !this.pillPath(context.sourcePath)) return;
    const doc = root.ownerDocument; const walker = doc.createTreeWalker(root, 4); const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement?.closest("a, pre, code, button, textarea, script, style, .math, mjx-container, .frontmatter, .orbit-person, .orbit-mention")) nodes.push(node);
    }
    const members = this.plugin.getMembers();
    for (const node of nodes) {
      const spans = memberSpans(node.textContent, members); if (!spans.length) continue;
      const fragment = doc.createDocumentFragment(); let offset = 0;
      for (const span of spans) {
        fragment.appendChild(doc.createTextNode(node.textContent.slice(offset, span.from)));
        const wrap = doc.createElement("span"); wrap.className = "orbit-mention";
        if (span.all) this.renderBroadcast(wrap); else this.renderMention(wrap, span.login);
        fragment.appendChild(wrap); offset = span.to;
      }
      fragment.appendChild(doc.createTextNode(node.textContent.slice(offset))); node.replaceWith(fragment);
    }
  }
  dispose() {
    this.disposed = true; this.ready = false; clearTimeout(this.decorateTimer); clearTimeout(this.folderTimer); this.folderTimer = null; for (const timer of [...this.timers.values(), ...this.contributions.values()]) clearTimeout(timer);
    this.contributions.clear(); for (const stop of [...(this.templateWatches?.values() || [])]) stop();
    if (this.app.vault.create === this.wrappedCreate) this.app.vault.create = this.originalCreate;
    this.localCreates.clear(); this.observer?.disconnect(); this.refreshMentions?.(); this.mentionViews?.clear(); this.plugin.workspaceService.dispose();
    this.app.workspace.containerEl?.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
    this.app.workspace.containerEl?.querySelectorAll(".orbit-property-person").forEach(el => el.classList.remove("orbit-property-person"));
  }
}
module.exports = { IdentityExtension, untracked, liveMentionExtension, contributedProperties, revertedFrontmatter, frontmatterEnd, textFrontmatterEnd, bodyOf };
