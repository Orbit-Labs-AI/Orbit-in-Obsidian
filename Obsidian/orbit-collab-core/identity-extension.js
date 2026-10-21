"use strict";
const { MarkdownView, parseYaml } = require("obsidian");
const { execFile } = require("node:child_process");
const { validLogin } = require("./core");
const { STORE, safePath, within, hiddenPath, splitFrontmatter, mentionSpans } = require("./markdown");
const { documentAuthors, documentOwner, canonicalAuthors } = require("./document-metadata");
const { renderPerson, pickMember, MentionSuggest, personColor, personTitle } = require("./people");
const { localDate } = require("./workspace");
const { MemberFolders, documentPermission } = require("./member-folders");
const { canEdit, assertCanEdit } = require("./permissions");
const { t, language } = require("./i18n");

const has = (fm, key) => Object.prototype.hasOwnProperty.call(fm, key);
const hasAttribution = fm => ["Author", "orbit_author", "author", "authors"].some(key => has(fm, key));
// Orbit-managed member files are Board data: creation attribution never adds people to them.
const managedKind = fm => ["personal-tasks", "personal-board"].includes(fm?.orbit_kind);
const authorRevision = fm => JSON.stringify(["Author", "orbit_author", "author", "authors", "orbit_owner"].map(key => [key, has(fm, key), fm[key]]));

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
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.known = new Set(); this.localCreates = new Map(); this.timers = new Map(); this.disposed = false; this.ready = false; this.memberFolders = new MemberFolders(plugin); }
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
    this.wrappedCreate = async function(path, ...args) {
      const intent = { actor: extension.plugin.getActor(), file: null };
      if (!extension.disposed && extension.allowed(path)) extension.localCreates.set(path, intent);
      try {
        const file = await extension.originalCreate.call(this, path, ...args);
        if (extension.localCreates.get(path) === intent && file.path === path && vault.getAbstractFileByPath(path) === file) {
          intent.file = file; extension.schedule(file);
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
      this.clearIntent(file.path);
      if (this.known.delete(file.path)) void this.saveBaseline().catch(e => this.quiet("baseline", e));
    }));
    // Offline/external creations are not attributed from a guessed local actor.
    await this.saveBaseline();
    if (this.disposed) return;
    this.plugin.registerEditorSuggest(new MentionSuggest(this.app));
    this.plugin.registerMarkdownPostProcessor((element, context) => this.renderMentions(element, context));
    const mentions = liveMentionExtension(this);
    if (mentions && typeof this.plugin.registerEditorExtension === "function") this.plugin.registerEditorExtension(mentions);
    this.plugin.registerEvent(this.app.workspace.on("layout-change", () => this.queueDecorate()));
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
      if (!hasAttribution(fm) && !managedKind(fm)) {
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
          after = { Author: [...properties.Author], orbit_owner: documentOwner(properties) };
        });
        if (after) await this.plugin.workspaceService.audit({ action: "new-note-attribution", actor, path, after });
      }
      if (current()) { this.known.add(path); await this.saveBaseline(); }
    } finally { if (!retry && this.localCreates.get(path) === intent) this.clearIntent(path); }
  }
  async setAuthor(path, login) {
    if (!validLogin(login) || !this.plugin.api.getMembers().some(member => member.id === login)) throw new Error(t("Select a registered member."));
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    const raw = await this.app.vault.read(file), properties = splitFrontmatter(raw, parseYaml).properties;
    const before = canonicalAuthors(properties), revision = authorRevision(properties), owner = documentOwner(properties);
    const authors = [...new Set([...before, login])];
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
      // document.author is an append operation, including for legacy callers.
      fm.Author = [...authors];
      // Preserve a legacy scalar owner's existing rights when Author becomes canonical.
      if (!has(fm, "orbit_owner") && owner) fm.orbit_owner = owner;
      fm.updated = localDate();
    });
    await this.plugin.workspaceService.audit({ action: "author-change-completed", actor, path, intent });
    this.queueDecorate();
    return { path, authors };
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
      const editable = canEdit(documentPermission(fm), this.plugin.getActor());
      const chooseAuthor = editable ? () => pickMember(this.app, selected => this.setAuthor(path, selected)) : undefined;
      const revision = JSON.stringify([path, people, editable, language(), members.map(member => member.id)]);
      const renderAuthors = parent => {
        for (const person of people) renderPerson(parent, person.login, { label: person.label, members });
        if (editable) renderPerson(parent, "", { onClick: chooseAuthor, emptyLabel: t("Add document author") });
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
    this.disposed = true; this.ready = false; clearTimeout(this.decorateTimer); clearTimeout(this.folderTimer); this.folderTimer = null; for (const timer of this.timers.values()) clearTimeout(timer);
    if (this.app.vault.create === this.wrappedCreate) this.app.vault.create = this.originalCreate;
    this.localCreates.clear(); this.observer?.disconnect(); this.refreshMentions?.(); this.mentionViews?.clear(); this.plugin.workspaceService.dispose();
    this.app.workspace.containerEl?.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
    this.app.workspace.containerEl?.querySelectorAll(".orbit-property-person").forEach(el => el.classList.remove("orbit-property-person"));
  }
}
module.exports = { IdentityExtension, untracked, liveMentionExtension };
