"use strict";
// Identity's dialogs (moved out of plugin.js unchanged): the overview, the member card, a new attributed note, a
// member's profile and a document's priority and permission.
const { Modal, TFolder, AbstractInputSuggest, setIcon, parseYaml } = require("obsidian");
const { renderPerson, pickMembers, validateAlias, mentionToken, MAX_ALIAS_LENGTH } = require("../../orbit-collab-core/people");
const { t } = require("../../orbit-core/runtime/i18n");
const { splitFrontmatter, digest } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { PRIORITIES, PERMISSIONS, canEdit, canChangePolicy } = require("../../orbit-collab-core/permissions");
const { folderPaths } = require("../../orbit-collab-core/member-folders");
const { PRIORITY_LABELS, PERMISSION_LABELS, messageOf, hasConflicts, button, setLabel, chip, banner, personTag, arrowKeys, diagnosticText } = require("./ui");

class IdentityModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.busy = false;
    this.closed = false;
    this.revisions = {};
  }

  onOpen() {
    this.closed = false;
    this.plugin.dialogs.add(this);
    this.contentEl.addClass("orbit-identity-modal");
  }

  // Kit dialog skeleton: the title sits in Obsidian's header; a hero, sections and a sticky footer follow.
  frame(title, narrow = true) {
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog");
    if (narrow) this.modalEl.addClass("mod-narrow");
    this.titleEl.setText(title);
    // Cmd/Ctrl+Enter submits a form dialog; an IME composition never submits, nor does a form whose live check
    // already shows a problem.
    if (typeof this.submit === "function") this.contentEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); if (!this.problem) void this.submit(); }
    });
  }

  section(title = "", cls = "") {
    const section = this.contentEl.createDiv({ cls: `orbit-ui-modal-section${cls ? ` ${cls}` : ""}` });
    if (title) section.createEl("h3", { cls: "orbit-ui-modal-section-title", text: title });
    return section;
  }

  footer() { return this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" }); }

  // Obsidian focuses the first focusable element right after onOpen; a dialog that should start elsewhere
  // (its main action, not the first list row) moves focus once open() has returned.
  focusAfterOpen(element) { void Promise.resolve().then(() => { if (!this.closed) element?.focus?.(); }); }

  // The five-second poll re-renders open dialogs. Rebuild a region only when its data changed, so focus,
  // text selection and scroll position survive.
  changedSince(key, value) {
    const revision = JSON.stringify(value);
    if (this.revisions[key] === revision) return false;
    this.revisions[key] = revision;
    return true;
  }

  watch(callback) {
    this.unsubscribe = this.plugin.subscribe(() => { if (!this.closed) callback(); });
    callback();
  }

  errorArea() {
    return this.contentEl.createDiv({ cls: "orbit-ui-banner orbit-identity-error", attr: { "data-tone": "error", role: "alert", "aria-live": "polite" } });
  }

  // Errors of an open dialog stay inline; only a closed dialog falls back to a notice.
  showError(error) {
    if (!this.closed && this.errorEl) this.errorEl.setText(messageOf(error));
    else this.plugin.notifyError(error);
  }

  onClose() {
    this.closed = true;
    this.unsubscribe?.();
    this.plugin.dialogs.delete(this);
    this.contentEl.empty();
  }
}

// Large avatar, name and one meta line: the hero of the identity, member card and profile dialogs.
function personHero(hero, login, label, members) {
  hero.empty();
  if (login) renderPerson(hero, login, { label, members, size: "orbit-person-large" });
  else setIcon(hero.createSpan({ cls: "orbit-person orbit-person-large orbit-identity-placeholder", attr: { "aria-hidden": "true" } }), "user");
  const copy = hero.createDiv({ cls: "orbit-identity-hero-copy" });
  copy.createDiv({ cls: "orbit-identity-hero-title", text: login ? label || login : t("Identity not set up") });
  return copy.createDiv({ cls: "orbit-ui-meta" });
}

const SETUP_COMMAND = 'git config --local user.email "123456+your-login@users.noreply.github.com"';

class IdentityOverviewModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.frame(t("Identity and members"));
    this.hero = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-hero" });
    this.banners = this.contentEl.createDiv({ cls: "orbit-identity-banners", attr: { "aria-live": "polite" } });
    this.membersEl = this.section("", "orbit-identity-members-section");
    const setup = this.contentEl.createEl("details", { cls: "orbit-ui-modal-section orbit-identity-setup" });
    // Setup steps stay in view until an identity is found.
    setup.open = !this.plugin.getActor();
    setup.createEl("summary", { cls: "orbit-ui-modal-section-title", text: t("How identity works") });
    setup.createEl("p", { text: t("Orbit reads your GitHub login from user.email in this vault's Git configuration. Use the noreply address shown in your GitHub email settings.") });
    const code = setup.createDiv({ cls: "orbit-identity-code" });
    code.createEl("code", { text: SETUP_COMMAND });
    const copy = code.createEl("button", { cls: "orbit-ui-icon-btn mod-small", attr: { "aria-label": t("Copy command") } });
    copy.type = "button";
    setIcon(copy, "copy");
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(SETUP_COMMAND).then(() => {
        setIcon(copy, "check"); copy.setAttribute("aria-label", t("Copied"));
        window.setTimeout(() => { setIcon(copy, "copy"); copy.setAttribute("aria-label", t("Copy command")); }, 1600);
      });
    });
    setup.createEl("p", { text: t("Only the lowercase login is used. Orbit stores no email, sends nothing over the network and never commits, pulls or pushes. A noreply identity records who wrote what; it is not a sign-in or a role.") });
    const footer = this.footer();
    this.checkedEl = footer.createSpan({ cls: "orbit-identity-footnote" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    this.refreshButton = button(footer, t("Refresh identity"), () => { void this.refreshIdentity(); });
    this.cardButton = button(footer, t("Edit my alias"), () => { this.close(); this.plugin.openMemberCard(); }, { primary: true });
    this.watch(() => this.render());
    // Start on the main action instead of the first member row, which would read as a selection.
    this.focusAfterOpen(this.cardButton.hidden ? this.refreshButton : this.cardButton);
  }

  // Only a refresh asked for here shows progress; the five-second background check stays silent.
  async refreshIdentity() {
    if (this.refreshing) return;
    this.refreshing = true; this.render();
    try { await this.plugin.refreshFromCommand(); }
    finally { this.refreshing = false; if (!this.closed) this.render(); }
  }

  render() {
    const plugin = this.plugin, actor = plugin.getActor(), members = plugin.getMembers();
    const label = members.find(member => member.id === actor)?.label || actor;
    const member = actor ? plugin.journal.get("member", actor) : null;
    const state = member ? hasConflicts(member) ? "conflict" : "published" : actor ? "unpublished" : "none";
    if (this.changedSince("hero", [actor, label, members.map(item => item.id)])) {
      const meta = personHero(this.hero, actor, label, members);
      if (actor) meta.createSpan({ text: `@${actor}` });
      meta.createSpan({ text: t("Git email") });
      chip(meta, actor ? t("Recognized") : t("Not set up"), actor ? "green" : "orange", actor ? "check" : "alert-circle");
    }
    const diagnostics = plugin.journal.errors(), problems = plugin.problems();
    if (this.changedSince("banners", [state, problems, diagnostics.map(diagnosticText)])) this.renderBanners(state, problems, diagnostics);
    if (this.changedSince("members", [actor, members, plugin.admins()])) this.renderMembers(actor, members);
    this.checkedEl.setText(plugin.lastChecked
      ? t("Last checked {time}", { time: plugin.lastChecked.toLocaleTimeString(plugin.settings.language) }) : t("Waiting for the first journal check…"));
    this.refreshButton.disabled = !!this.refreshing;
    this.refreshButton.setAttribute("aria-busy", String(!!this.refreshing));
    this.refreshButton.classList?.toggle("is-loading", !!this.refreshing);
    setLabel(this.refreshButton, this.refreshing ? t("Refreshing…") : t("Refresh identity"));
    this.cardButton.hidden = !actor;
    setLabel(this.cardButton, state === "unpublished" ? t("Publish member card") : state === "conflict" ? t("Resolve card conflict") : t("Edit my alias"));
  }

  renderBanners(state, problems, diagnostics) {
    const plugin = this.plugin, setupFix = t("Set user.email as shown under How identity works, then refresh.");
    this.banners.empty();
    if (state === "none" && !plugin.identityError) banner(this.banners, "warning", t("No GitHub noreply identity was found in this vault's Git configuration."), setupFix);
    if (state === "unpublished") banner(this.banners, "info", t("Your member card is not published yet."), t("Publish it so teammates see your alias and can @-mention you."));
    if (state === "conflict") banner(this.banners, "warning", t("Your member card has conflicting changes."), t("Open your member card and keep one alias to resolve them."));
    // The diagnostics banner below already says what the journal error says.
    for (const problem of problems.filter(problem => !(diagnostics.length && problem === plugin.journalError))) {
      banner(this.banners, "error", problem, problem === plugin.identityError ? setupFix : "");
    }
    if (!diagnostics.length) return;
    const body = banner(this.banners, "error", t("{count} collaboration record(s) cannot be read.", { count: diagnostics.length }),
      t("Fix the original records outside Orbit, then refresh. Orbit never deletes or silently repairs history."));
    const list = body.createEl("ul", { cls: "orbit-identity-diagnostics" });
    for (const diagnostic of diagnostics.slice(0, 20)) list.createEl("li", { text: diagnosticText(diagnostic) });
  }

  renderMembers(actor, members) {
    const section = this.membersEl;
    section.empty();
    const header = section.createDiv({ cls: "orbit-identity-section-header" });
    header.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("Members") });
    header.createSpan({ cls: "orbit-ui-count", text: String(members.length) });
    if (!members.length) { section.createDiv({ cls: "orbit-identity-empty", text: t("No members yet. Teammates appear here after they join and sync.") }); return; }
    const list = section.createDiv({ cls: "orbit-identity-members" });
    for (const member of members) {
      const name = member.label || member.id;
      const row = list.createEl("button", { cls: "orbit-identity-member", attr: { "aria-label": t("Open profile of {name}", { name }) } });
      row.type = "button";
      renderPerson(row, member.id, { label: member.label, members });
      const copy = row.createSpan({ cls: "orbit-identity-member-copy" });
      copy.createSpan({ cls: "orbit-identity-member-name", text: name });
      copy.createSpan({ cls: "orbit-identity-member-login", text: `@${member.id}` });
      if (member.id === actor) chip(row, t("You"), "accent");
      else if (member.joined === false) chip(row, t("Not joined"), "gray");
      if (this.plugin.isAdmin(member.id)) chip(row, t("Admin"), "purple", "shield");
      row.addEventListener("click", () => { this.close(); this.plugin.openMemberProfile(member.id); });
    }
    arrowKeys(list, "button");
  }
}

class MemberCardModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.frame(t("My member card"));
    const actor = this.plugin.getActor();
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    this.label = typeof member?.values.label === "string" ? member.values.label : actor || "";
    this.resolve = false;
    this.preview = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-hero" });
    const field = this.contentEl.createDiv({ cls: "orbit-ui-field orbit-identity-field" });
    field.createEl("label", { cls: "orbit-ui-field-label", text: t("Alias"), attr: { for: "orbit-identity-alias" } });
    this.inputEl = field.createEl("input", { type: "text", attr: { id: "orbit-identity-alias", autocomplete: "off", spellcheck: "false", placeholder: t("Your public alias"), "aria-describedby": "orbit-identity-alias-hint", "data-field": "alias" } });
    this.inputEl.value = this.label;
    this.inputEl.maxLength = MAX_ALIAS_LENGTH;
    this.inputEl.addEventListener("input", () => { this.label = this.inputEl.value; this.render(); });
    // Enter saves; an IME composition (for example Chinese input) must not submit.
    this.inputEl.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); if (!this.problem) void this.submit(); } });
    // Live validation sits under the field instead of a toast.
    this.validationEl = field.createDiv({ cls: "orbit-identity-validation", attr: { id: "orbit-identity-alias-hint", "aria-live": "polite" } });
    field.createDiv({ cls: "orbit-ui-field-help", text: t("Teammates see this name and @-mention you with it. It is public in the journal and Git history; up to 60 characters. Your member and weekly-report folders are renamed with it, and links are updated.") });
    this.aliasesEl = this.contentEl.createDiv();
    this.conflictEl = this.contentEl.createDiv({ cls: "orbit-identity-banners" });
    this.noteEl = this.contentEl.createDiv({ cls: "orbit-ui-banner orbit-identity-note", attr: { "data-tone": "info", "aria-live": "polite" } });
    this.errorEl = this.errorArea();
    const footer = this.footer();
    button(footer, t("Identity and members"), () => { this.close(); this.plugin.openOverview(); }, { quiet: true, icon: "users" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Cancel"), () => this.close(), { quiet: true });
    this.saveButton = button(footer, t("Save"), () => { void this.submit(); }, { primary: true });
    this.watch(() => this.render());
    this.inputEl.focus?.(); this.inputEl.select?.();
  }

  render() {
    const actor = this.plugin.getActor(), members = this.plugin.getMembers();
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    const revision = JSON.stringify([actor, member?.heads || [], member?.conflicts || {}]);
    // New conflict history withdraws an earlier resolution consent.
    if (this.memberRevision !== undefined && this.memberRevision !== revision) this.resolve = false;
    if (this.memberRevision !== revision) { this.memberRevision = revision; this.renderAliases(member); this.renderConflicts(member); }
    const alias = this.label.trim();
    let problem = actor ? "" : t("Refresh your identity before editing your member card.");
    if (actor) { try { validateAlias(alias, actor, members); } catch (error) { problem = messageOf(error); } }
    this.problem = problem;
    if (this.changedSince("preview", [actor, alias, members.map(item => item.id)])) {
      const meta = personHero(this.preview, actor, alias || actor, members);
      if (actor) meta.createSpan({ text: t("@{login} · Mentioned as {token}", { login: actor, token: mentionToken({ id: actor, label: alias }, members) }) });
    }
    this.validationEl.setText(problem);
    this.validationEl.setAttribute("data-state", problem ? "error" : "ok");
    this.inputEl.setAttribute("aria-invalid", String(!!problem && !!actor));
    const conflicted = hasConflicts(member), changed = !member || conflicted || member.values.label !== alias;
    this.saveButton.disabled = this.busy || !!problem || !changed || (conflicted && !this.resolve);
    this.saveButton.setAttribute("aria-busy", String(this.busy));
    this.saveButton.classList?.toggle("is-loading", !!this.busy);
    setLabel(this.saveButton, this.busy ? t("Saving…") : t("Save"));
  }

  // Earlier aliases keep resolving to this member, so old @-mentions still work; they are shown, not removable.
  // The aliases' element is the section itself, so it keeps the section's spacing and divider below the alias field (as
  // the first child of a wrapper it lost both: the kit draws a first section without them).
  renderAliases(member) {
    this.aliasesEl.empty();
    const aliases = [...new Set(member?.values.aliases || [])].filter(alias => alias !== member?.values.label);
    this.aliasesEl.classList?.toggle("orbit-ui-modal-section", aliases.length > 0);
    if (!aliases.length) return;
    const section = this.aliasesEl;
    section.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("Historical aliases") });
    const chips = section.createDiv({ cls: "orbit-identity-chips" });
    for (const alias of aliases) chip(chips, alias, "gray");
    section.createDiv({ cls: "orbit-ui-field-help", text: t("Old aliases keep pointing to you, so earlier @-mentions still work. They cannot be removed.") });
  }

  renderConflicts(member) {
    this.conflictEl.empty();
    if (!hasConflicts(member)) return;
    const body = banner(this.conflictEl, "warning", t("Your member card has conflicting changes."));
    const list = body.createEl("ul", { cls: "orbit-identity-conflict-list" });
    for (const [field, values] of Object.entries(member.conflicts)) {
      for (const entry of values) {
        const at = new Date(entry.at), time = Number.isNaN(at.getTime()) ? String(entry.at) : at.toLocaleString(this.plugin.settings.language);
        list.createEl("li", { text: t("{field}: {value} · @{login} · {time}", { field: field === "label" ? t("Alias") : field === "aliases" ? t("Historical aliases") : field, value: Array.isArray(entry.value) ? entry.value.join(", ") : String(entry.value), login: entry.actor, time }) });
      }
    }
    const option = body.createEl("label", { cls: "orbit-identity-check" });
    const box = option.createEl("input", { type: "checkbox" });
    box.checked = this.resolve;
    box.addEventListener("change", () => { this.resolve = box.checked; this.render(); });
    option.createSpan({ text: t("Keep the alias above and resolve the conflict. All earlier aliases keep pointing to you.") });
  }

  async submit() {
    if (this.busy) return;
    const expectedActor = this.plugin.getActor();
    const expectedHeads = this.plugin.journal.get("member", expectedActor)?.heads || [];
    this.busy = true;
    this.errorEl.empty();
    this.render();
    try {
      const label = validateAlias(this.label.trim(), expectedActor, this.plugin.getMembers());
      await this.plugin.refresh({ identity: true });
      this.plugin.assertActive();
      if (this.closed) return;
      const actor = this.plugin.getActor();
      if (!actor || actor !== expectedActor) throw new Error(t("Your Git identity is unavailable or changed. Review the author and try again."));
      const member = this.plugin.journal.get("member", actor);
      if (JSON.stringify(member?.heads || []) !== JSON.stringify(expectedHeads)) throw new Error(t("Your member card changed. Review the current versions and confirm again."));
      if (hasConflicts(member) && !this.resolve) throw new Error(t("Review the conflicts and explicitly enable resolution before publishing."));
      if (hasConflicts(member) && Object.keys(member.conflicts).some((field) => !["label", "aliases"].includes(field))) {
        throw new Error(t("This member card has conflicts beyond its aliases. Review the journal before writing."));
      }
      if (hasConflicts(member) || member?.values.label !== label) {
        await this.plugin.mutate("member", actor, { label }, { resolve: hasConflicts(member) && this.resolve, expectedHeads });
        // Folder renames that must wait stay pending and retry; say so here instead of in a popup.
        if (this.plugin.folderError && !this.closed) { this.noteEl.setText(t("Alias saved. {status}", { status: this.plugin.folderError })); return; }
      }
      this.close();
    } catch (error) { this.showError(error); }
    finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
  }
}

// Folder suggestions for the new-note dialog (Obsidian 1.4.10+); absent in hosts without the API.
const FolderSuggest = typeof AbstractInputSuggest === "function" ? class extends AbstractInputSuggest {
  constructor(app, input, folders, choose) { super(app, input); this.folders = folders; this.choose = choose; this.limit = 50; }
  getSuggestions(query) {
    const needle = query.trim().toLowerCase();
    return this.folders().filter(path => path.toLowerCase() !== needle && path.toLowerCase().includes(needle)).slice(0, this.limit);
  }
  renderSuggestion(path, el) { el.setText(path); }
  selectSuggestion(path) { this.setValue(path); this.choose(path); this.close(); }
} : null;

class NewNoteModal extends IdentityModal {
  constructor(plugin, folder) {
    super(plugin);
    this.folder = folder || "";
    this.noteTitle = t("Untitled");
    // Co-authors besides the creator, who is always author and owner.
    this.authors = [];
  }

  // The vault-relative path of the note to create.
  get path() {
    const folder = this.folder.trim().replace(/^\/+|\/+$/g, ""), name = `${this.noteTitle.trim().replace(/\.md$/i, "")}.md`;
    return folder ? `${folder}/${name}` : name;
  }

  onOpen() {
    super.onOpen();
    this.frame(t("New attributed note"));
    this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-lead", text: t("Creates a new Markdown note that records you as its author and owner. Existing notes are never changed.") });
    const form = this.contentEl.createDiv({ cls: "orbit-identity-form" });
    const titleField = form.createDiv({ cls: "orbit-ui-field" });
    titleField.createEl("label", { cls: "orbit-ui-field-label", text: t("Title"), attr: { for: "orbit-identity-note-title" } });
    this.titleInput = titleField.createEl("input", { type: "text", attr: { id: "orbit-identity-note-title", autocomplete: "off", placeholder: t("Untitled"), "data-field": "title" } });
    this.titleInput.value = this.noteTitle;
    this.titleInput.addEventListener("input", () => { this.noteTitle = this.titleInput.value; this.render(); });
    this.titleInput.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); if (!this.problem) void this.submit(); } });
    const folderField = form.createDiv({ cls: "orbit-ui-field" });
    folderField.createEl("label", { cls: "orbit-ui-field-label", text: t("Folder"), attr: { for: "orbit-identity-note-folder" } });
    this.folderInput = folderField.createEl("input", { type: "text", attr: { id: "orbit-identity-note-folder", autocomplete: "off", spellcheck: "false", placeholder: t("Vault root"), "data-field": "folder" } });
    this.folderInput.value = this.folder;
    this.folderInput.addEventListener("input", () => { this.folder = this.folderInput.value; this.render(); });
    if (FolderSuggest) new FolderSuggest(this.app, this.folderInput, () => this.folders(), (folder) => { this.folder = folder; this.render(); });
    folderField.createDiv({ cls: "orbit-ui-field-help", text: t("An existing folder. Leave it empty for the vault root.") });
    const authorsField = form.createDiv({ cls: "orbit-ui-field" });
    authorsField.createDiv({ cls: "orbit-ui-field-label", text: t("Authors") });
    const people = authorsField.createDiv({ cls: "orbit-identity-people", attr: { "data-field": "authors" } });
    this.authorsEl = people.createDiv({ cls: "orbit-identity-people-list" });
    this.addButton = button(people, t("Add"), () => {
      pickMembers(this.app, this.authors, (selected) => { this.authors = selected.filter(login => login !== this.plugin.getActor()); this.render(); });
    }, { quiet: true, small: true, icon: "user-plus" });
    this.addButton.setAttribute("aria-label", t("Add authors"));
    this.pathEl = this.contentEl.createDiv({ cls: "orbit-identity-path-preview", attr: { "aria-live": "polite" } });
    this.errorEl = this.errorArea();
    const footer = this.footer();
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Cancel"), () => this.close(), { quiet: true });
    this.createButton = button(footer, t("Create"), () => { void this.submit(); }, { primary: true });
    this.watch(() => this.render());
    this.titleInput.focus?.(); this.titleInput.select?.();
  }

  // Existing folders where an attributed note may be created; hidden, private, archive and excluded ones never show.
  folders() {
    if (!this.folderList) {
      this.folderList = (this.app.vault.getAllFolders?.() || []).map(folder => folder.path).filter((path) => {
        if (!path || path === "/") return false;
        try { this.plugin.validateNotePath(`${path}/Untitled.md`); return true; } catch { return false; }
      }).sort((a, b) => a.localeCompare(b));
    }
    return this.folderList;
  }

  pathProblem() {
    const title = this.noteTitle.trim();
    if (!title) return t("Enter a title.");
    if (/[\\/]/.test(title)) return t("A title cannot contain / or \\.");
    const path = this.path;
    try { this.plugin.validateNotePath(path); } catch (error) { return messageOf(error); }
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !(this.app.vault.getAbstractFileByPath(parent) instanceof TFolder)) return t("The folder “{folder}” does not exist.", { folder: parent });
    if (this.app.vault.getAbstractFileByPath(path)) return t("This folder already has a note with this title.");
    const verdict = this.plugin.access?.can?.("create", path);
    if (verdict && !verdict.ok && (verdict.enforced || verdict.reason === "loading" || verdict.reason === "protected")) {
      return this.plugin.access.refusalText(verdict, "create", path);
    }
    return "";
  }

  render() {
    const actor = this.plugin.getActor(), members = this.plugin.getMembers();
    if (this.changedSince("authors", [actor, this.authors, members])) this.renderAuthors(actor, members);
    const problem = this.problem = actor ? this.pathProblem() : t("Refresh your identity before creating a note.");
    this.pathEl.empty();
    if (problem) this.pathEl.createDiv({ cls: "orbit-identity-validation", text: problem, attr: { "data-state": "error" } });
    else {
      this.pathEl.createSpan({ cls: "orbit-identity-path-label", text: t("Will create") });
      this.pathEl.createSpan({ cls: "orbit-identity-path-value", text: this.path });
    }
    this.createButton.disabled = this.busy || !!problem;
    this.createButton.setAttribute("aria-busy", String(this.busy));
    this.createButton.classList?.toggle("is-loading", !!this.busy);
    setLabel(this.createButton, this.busy ? t("Creating…") : t("Create"));
  }

  renderAuthors(actor, members) {
    this.authorsEl.empty();
    if (actor) personTag(this.authorsEl, actor, members, { note: t("You") });
    for (const login of this.authors) {
      personTag(this.authorsEl, login, members, { remove: () => { this.authors = this.authors.filter(item => item !== login); this.render(); this.addButton.focus(); } });
    }
  }

  async submit() {
    if (this.busy) return;
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor(), path = this.path, authors = [...this.authors];
    const problem = actor ? this.pathProblem() : "";
    if (problem) { this.errorEl.setText(problem); return; }
    try { this.plugin.access?.assert?.("create", path, { actor }); } catch (error) { this.showError(error); return; }
    this.busy = true;
    this.errorEl.empty();
    this.render();
    let file;
    try {
      file = await this.plugin.createAttributedNote(path, actor, () => !this.closed);
    } catch (error) {
      this.showError(error);
    } finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
    if (!file || this.plugin.disposed) return;
    const shouldOpen = !this.closed;
    this.close();
    // Co-authors are explicit additions after the single create, like the + in the note's Author property.
    for (const member of authors) {
      try { await this.plugin.request({ operation: "document.author", path: file.path, member }); }
      catch (error) { this.plugin.notifyError(new Error(t("The note was created, but {name} could not be added as an author: {error}", { name: member, error: messageOf(error) }))); break; }
    }
    // Opening the new note is the confirmation; no success toast.
    if (shouldOpen) {
      try { await this.app.workspace.getLeaf(false).openFile(file); }
      catch (error) { this.plugin.notifyError(new Error(t("The note was created, but could not be opened: {error}", { error: messageOf(error) }))); }
    }
  }
}

// Read-only member card: the fallback target of a mention click when Board is unavailable.
class MemberProfileModal extends IdentityModal {
  constructor(plugin, login) { super(plugin); this.login = login; }

  onOpen() {
    super.onOpen();
    this.frame(t("Member profile"));
    this.hero = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-hero" });
    this.aliasesEl = this.contentEl.createDiv();
    this.statsEl = this.section("", "orbit-identity-work");
    this.statsList = this.statsEl.createDiv({ cls: "orbit-identity-stats" });
    this.footerEl = this.footer();
    this.watch(() => this.render());
    this.focusAfterOpen(this.primaryButton);
  }

  // Open tasks and mentions assigned to this member, counted the way Board splits its tabs.
  counts() {
    try {
      let tasks = 0, mentions = 0;
      for (const record of this.plugin.api.list("task")) {
        const people = record.assignees || record.values.assignees || (record.values.assignee ? [record.values.assignee] : []);
        if (record.values.archived || ["done", "canceled"].includes(record.values.status) || !people.includes(this.login)) continue;
        if (["mention", "request"].includes(record.nativeKind)) mentions += 1; else tasks += 1;
      }
      return { tasks, mentions };
    } catch { return null; }
  }

  render() {
    const plugin = this.plugin, actor = plugin.getActor(), members = plugin.getMembers();
    const member = members.find(item => item.id === this.login), label = member?.label || this.login;
    const admin = plugin.isAdmin(this.login);
    if (this.changedSince("hero", [label, actor, member?.joined, !!member, member?.aliases || [], members.map(item => item.id), admin])) {
      const meta = personHero(this.hero, this.login, label, members);
      meta.createSpan({ text: `@${this.login}` });
      if (this.login === actor) chip(meta, t("You"), "accent");
      else if (!member) chip(meta, t("Not in the roster"), "gray");
      else if (member.joined === false) chip(meta, t("Not joined"), "gray");
      if (admin) chip(meta, t("Admin"), "purple", "shield");
      this.aliasesEl.empty();
      const aliases = (member?.aliases || []).filter(alias => alias !== label);
      if (aliases.length) {
        const row = this.aliasesEl.createDiv({ cls: "orbit-identity-aliases" });
        row.createSpan({ cls: "orbit-identity-aliases-label", text: t("Also known as") });
        for (const alias of aliases) chip(row, alias, "gray");
      }
    }
    const counts = this.counts();
    if (this.changedSince("stats", counts)) {
      this.statsList.empty();
      for (const [key, name] of [["tasks", t("Open tasks")], ["mentions", t("Mentions")]]) {
        const stat = this.statsList.createDiv({ cls: "orbit-identity-stat" });
        stat.createDiv({ cls: "orbit-identity-stat-value", text: counts ? String(counts[key]) : "–" });
        stat.createDiv({ cls: "orbit-identity-stat-label", text: name });
      }
    }
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    const tasks = this.plugin.memberTaskFile?.(this.login) ?? this.app.vault.getAbstractFileByPath(folderPaths(this.login, label, this.plugin.settings).tasksPath);
    if (this.changedSince("actions", [typeof board?.openForMember, tasks?.path || "", actor])) {
      this.footerEl.empty();
      if (tasks?.extension === "md") button(this.footerEl, t("Open task list"), () => { this.close(); void this.app.workspace.getLeaf(false).openFile(tasks).catch(error => this.plugin.notifyError(error)); }, { quiet: true, icon: "file-text" });
      if (this.login === actor) button(this.footerEl, t("Edit my alias"), () => { this.close(); this.plugin.openMemberCard(); }, { quiet: true });
      this.footerEl.createDiv({ cls: "orbit-ui-spacer" });
      this.primaryButton = null;
      if (typeof board?.openForMember === "function") {
        this.primaryButton = button(this.footerEl, t("View on the board"), () => { this.close(); Promise.resolve().then(() => board.openForMember(this.login)).catch(error => this.plugin.notifyError(error)); }, { primary: true, icon: "kanban-square" });
      }
    }
  }
}

const PERMISSION_HELP = Object.freeze({
  team: "Every member can edit.",
  participants: "Only the owner, assignees and the editors chosen below can edit.",
  owner: "Only the owner can edit.",
});

// Priority for everyone who may edit; permission and editors for the owner only. Writes use document.update.
class DocumentPolicyModal extends IdentityModal {
  constructor(plugin, file) { super(plugin); this.file = file; this.base = null; this.draft = null; }

  onOpen() {
    super.onOpen();
    this.frame(t("Document priority and permission"));
    const hero = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero" });
    const meta = hero.createDiv({ cls: "orbit-ui-meta orbit-identity-file" });
    setIcon(meta.createSpan({ cls: "orbit-identity-file-icon", attr: { "aria-hidden": "true" } }), "file-text");
    meta.createSpan({ cls: "orbit-ui-path orbit-ui-meta-plain", text: this.file.path, attr: { title: this.file.path } });
    this.notices = this.contentEl.createDiv({ cls: "orbit-identity-banners" });
    this.form = this.contentEl.createEl("dl", { cls: "orbit-ui-props orbit-identity-policy" });
    this.errorEl = this.errorArea();
    const footer = this.footer();
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Cancel"), () => this.close(), { quiet: true });
    this.saveButton = button(footer, t("Save"), () => { void this.submit(); }, { primary: true });
    this.saveButton.disabled = true;
    void this.load();
  }

  async read() {
    this.plugin.assertActive(); this.plugin.validateNotePath(this.file.path);
    const raw = await this.app.vault.read(this.file);
    return { raw, policy: documentPolicy(splitFrontmatter(raw, parseYaml).properties) };
  }

  async load() {
    try {
      await this.plugin.access?.ready?.();
      const { policy } = await this.read();
      if (this.closed) return;
      this.base = policy;
      this.draft = { priority: policy.values.priority, permission: policy.values.permission, editors: [...policy.values.editors] };
      this.render();
      this.priorityButtons.find(item => item.getAttribute("aria-pressed") === "true" && !item.disabled)?.focus();
    } catch (error) { this.showError(error); }
  }

  render() {
    if (!this.base || this.closed) return;
    const actor = this.plugin.getActor(), members = this.plugin.getMembers(), owner = this.base.values.owner;
    const accessDoc = { owner: owner || "", permission: this.base.values.permission || "team", editors: this.base.values.editors || [], assignees: [] };
    const accessVerdict = this.plugin.access?.can?.("edit", this.file.path, { actor, doc: accessDoc });
    const accessBlocked = accessVerdict && !accessVerdict.ok && (accessVerdict.enforced || accessVerdict.reason === "loading" || accessVerdict.reason === "protected");
    const editable = !accessBlocked && canEdit(this.base, actor), policy = !accessBlocked && canChangePolicy(this.base, actor);
    this.notices.empty();
    if (accessBlocked) banner(this.notices, "warning", this.plugin.access.refusalText(accessVerdict, "edit", this.file.path));
    else if (!owner) banner(this.notices, "info", t("This document has no recorded owner, so who may edit it cannot be restricted."));
    else if (!editable) banner(this.notices, "warning", t("You do not have permission to edit this document."));
    this.form.empty();
    const row = (label) => { this.form.createEl("dt", { text: label }); return this.form.createEl("dd"); };
    const ownerCell = row(t("Document owner"));
    if (owner) personTag(ownerCell, owner, members, { note: owner === actor ? t("You") : "" });
    else ownerCell.createSpan({ cls: "orbit-identity-muted", text: t("Not recorded") });

    const priorities = row(t("Priority")).createDiv({ cls: "orbit-ui-segmented orbit-identity-priority", attr: { role: "group", "aria-label": t("Priority"), "data-field": "priority" } });
    this.priorityButtons = PRIORITIES.map((priority) => {
      const option = priorities.createEl("button", { text: t(PRIORITY_LABELS[priority]), attr: { "data-priority": priority, "aria-pressed": String(this.draft.priority === priority) } });
      option.type = "button";
      option.disabled = !editable;
      option.addEventListener("click", () => {
        this.draft.priority = priority;
        for (const item of this.priorityButtons) item.setAttribute("aria-pressed", String(item === option));
        this.update();
      });
      return option;
    });

    const choices = row(t("Permissions")).createDiv({ cls: "orbit-identity-choices", attr: { role: "radiogroup", "aria-label": t("Permissions"), "data-field": "permission" } });
    for (const permission of PERMISSIONS) {
      const option = choices.createEl("label", { cls: "orbit-identity-choice" });
      const radio = option.createEl("input", { type: "radio", attr: { name: "orbit-identity-permission" } });
      radio.value = permission;
      radio.checked = this.draft.permission === permission;
      radio.disabled = !policy;
      radio.addEventListener("change", () => { if (!radio.checked) return; this.draft.permission = permission; this.renderEditors(policy, members); this.update(); });
      const copy = option.createDiv({ cls: "orbit-identity-choice-copy" });
      copy.createDiv({ cls: "orbit-identity-choice-title", text: t(PERMISSION_LABELS[permission]) });
      copy.createDiv({ cls: "orbit-identity-choice-help", text: t(PERMISSION_HELP[permission]) });
    }
    if (owner && editable && !policy) choices.createDiv({ cls: "orbit-ui-field-help", text: t("Only the owner can change who may edit.") });
    this.editorsLabel = this.form.createEl("dt", { text: t("Editors") });
    this.editorsCell = this.form.createEl("dd");
    const people = this.editorsCell.createDiv({ cls: "orbit-identity-people", attr: { "data-field": "editors" } });
    this.editorsList = people.createDiv({ cls: "orbit-identity-people-list" });
    this.chooseButton = policy ? button(people, t("Choose members"), () => pickMembers(this.app, this.draft.editors, (selected) => { this.draft.editors = selected; this.renderEditors(policy, members); this.update(); }), { quiet: true, small: true, icon: "user-plus" }) : null;
    this.renderEditors(policy, members);
    this.update();
  }

  // Editors matter only for "Participants only"; the row stays hidden otherwise.
  renderEditors(policy, members) {
    const hidden = this.draft.permission !== "participants";
    this.editorsLabel.hidden = hidden; this.editorsCell.hidden = hidden;
    this.editorsList.empty();
    for (const login of this.draft.editors) {
      const remove = policy ? () => { this.draft.editors = this.draft.editors.filter(item => item !== login); this.renderEditors(policy, members); this.update(); this.chooseButton?.focus(); } : null;
      personTag(this.editorsList, login, members, { remove });
    }
    if (!this.draft.editors.length) this.editorsList.createSpan({ cls: "orbit-identity-muted", text: t("No editors chosen") });
  }

  patch() {
    if (!this.base) return {};
    const values = this.base.values, patch = {};
    if (this.draft.priority !== values.priority) patch.priority = this.draft.priority;
    if (this.draft.permission !== values.permission) patch.permission = this.draft.permission;
    if (JSON.stringify([...this.draft.editors].sort()) !== JSON.stringify([...values.editors].sort())) patch.editors = [...this.draft.editors];
    return patch;
  }

  update() {
    if (!this.saveButton) return;
    this.saveButton.disabled = this.busy || !Object.keys(this.patch()).length;
    this.saveButton.setAttribute("aria-busy", String(this.busy)); this.saveButton.classList?.toggle("is-loading", !!this.busy);
  }

  async submit() {
    const patch = this.patch();
    if (this.busy || !Object.keys(patch).length) return;
    this.busy = true; this.errorEl.empty(); this.update();
    try {
      await this.plugin.access?.ready?.();
      const accessDoc = this.base ? { owner: this.base.values.owner || "", permission: this.base.values.permission || "team", editors: this.base.values.editors || [], assignees: [] } : null;
      this.plugin.access?.assert?.("edit", this.file.path, { actor: this.plugin.getActor(), doc: accessDoc });
      // Flush this note's pending editor text so the guarded write does not refuse an autosave gap.
      for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) if (leaf.view?.file === this.file && typeof leaf.view.save === "function") await leaf.view.save();
      // Unrelated edits (for example a Git sync) need no review; changed policy values do.
      const { raw, policy } = await this.read();
      if (JSON.stringify(policy.values) !== JSON.stringify(this.base.values)) {
        this.base = policy; this.render();
        throw new Error(t("This note's priority or permission changed meanwhile. Review the current values and save again."));
      }
      await this.plugin.request({ operation: "document.update", path: this.file.path, patch, expectedHash: digest(raw) });
      this.close();
    } catch (error) { this.showError(error); }
    finally { this.busy = false; if (!this.closed) this.update(); }
  }
}

module.exports = { IdentityModal, IdentityOverviewModal, MemberCardModal, NewNoteModal, MemberProfileModal, DocumentPolicyModal };
