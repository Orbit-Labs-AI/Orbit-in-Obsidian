"use strict";

const { TFolder, AbstractInputSuggest, setIcon, parseYaml } = require("obsidian");
const { renderPerson, pickMembers, validateAlias, mentionToken, MAX_ALIAS_LENGTH } = require("../../orbit-collab-core/people");
const { t } = require("../../orbit-core/runtime/i18n");
const { isAssigned } = require("../../orbit-core/collab/assignees");
const { tasksWithPages } = require("../../orbit-core/collab/notification-links");
const { splitFrontmatter } = require("../../orbit-collab-core/markdown");
const { readDocument, taskStoreOf, DOCUMENTS_CHANGED } = require("../../orbit-core/collab/document-store");
const { PRIORITIES, PERMISSIONS, WAITS_FOR_OWNER, canEdit, canChangePolicy, assertCanEdit } = require("../../orbit-collab-core/permissions");
const {
  PRIORITY_LABELS, PERMISSION_LABELS, OrbitModal, refuse, fail, div, span, pluginApi, openNote, fmtTime,
  messageOf, hasConflicts, memberLabel, button, iconBtn, setLabel, chip, bannerBox, banner,
  personTag, checkRow, arrowKeys, diagnosticText,
} = require("./ui");

const SETUP_COMMAND = 'git config --local user.email "123456+your-login@users.noreply.github.com"';
const PERMISSION_HELP = Object.freeze({
  team: "Every member can edit.",
  participants: "Only the owner, assignees and the editors chosen below can edit.",
  owner: "Only the owner can edit.",
});

function personHero(hero, login, label, members) {
  hero.empty();
  if (login) renderPerson(hero, login, { label, members, size: "orbit-person-large" });
  else setIcon(span(hero, "orbit-person orbit-person-large orbit-identity-placeholder", undefined, { "aria-hidden": "true" }), "user");
  const copy = div(hero, "orbit-identity-hero-copy");
  div(copy, "orbit-identity-hero-title", login ? label || login : t("Identity not set up"));
  return div(copy, "orbit-ui-meta");
}

function memberChips(parent, login, actor, member, plugin) {
  if (login === actor) chip(parent, t("You"), "accent");
  else if (!member) chip(parent, t("Not in the roster"), "gray");
  else if (member.joined === false) chip(parent, t("Not joined"), "gray");
  if (plugin.isAdmin(login)) chip(parent, t("Admin"), "purple", "shield");
}

const isBlocked = v => Boolean(v && !v.ok && (v.enforced || v.reason === "loading" || v.reason === "protected"));

const SET_ASIDE_REASONS = Object.freeze([
  [/metadata delimiter/i, "A task's hidden data line is damaged, usually because a link was written into the middle of it."],
  [/task region/i, "The markers that enclose the task list are missing or out of order."],
  [/status headings/i, "A status heading of the task list was changed, removed or moved."],
  [/duplicate|primary anchors/i, "Two tasks carry the same ID, often after a task was copied."],
  [/1 MiB/i, "The note is larger than 1 MiB."],
]);
function setAsideReason(entry) {
  const known = SET_ASIDE_REASONS.find(([pattern]) => pattern.test(entry.message || ""));
  const reason = known ? t(known[1]) : entry.stage === "reconcile" ? t("The note disagrees with the task records about a task.") : t(entry.message || "Unknown error.");
  return Number.isInteger(entry.line) ? t("Line {line}: {reason}", { line: entry.line, reason }) : reason;
}
function setAsideBanner(parent, entries, { plugin, close, busy }) {
  const body = banner(parent, "warning",
    t("{count} note(s) could not be read for tasks. Orbit keeps the tasks it read from them last and changes nothing in them.", { count: entries.length }),
    t("Open the note at the damaged line and put back what was lost, for example from its edit history, then choose Check again. Orbit reads a note again as soon as it changes."));
  const list = body.createEl("ul", { cls: "orbit-identity-set-aside" });
  for (const entry of entries.slice(0, 10)) {
    const item = list.createEl("li");
    div(item, "orbit-identity-set-aside-path", entry.path);
    div(item, "orbit-identity-set-aside-reason", setAsideReason(entry));
    const acts = div(item, "orbit-identity-set-aside-actions");
    button(acts, t("Open at the line"), () => {
      close();
      void require("../../orbit-core/collab/reveal").openPlace(plugin.app, { path: entry.path, ...(Number.isInteger(entry.line) ? { line: entry.line - 1 } : {}) }).catch(e => plugin.notifyError(e));
    }, { small: true, quiet: true, hook: "open-set-aside" });
    button(acts, t("Edit history"), () => {
      close();
      void Promise.resolve().then(() => require("../../orbit-core/collab/changes").openChanges(plugin.app, entry.path)).catch(e => plugin.notifyError(e));
    }, { small: true, quiet: true, hook: "history-set-aside" });
    if (entry.stage === "converted-twice" && entry.owner === plugin.getActor()) {
      const keep = button(acts, t("Keep both tasks"), () => void busy(keep, () => plugin.workspaceService.keepBothTasks(entry.path)), { small: true, hook: "keep-both-tasks" });
    }
  }
  const again = button(body, t("Check again"), () => void busy(again, () => plugin.workspaceService.recheck(entries.map(e => e.path))), { small: true, hook: "recheck-set-aside" });
}

class IdentityModal extends OrbitModal {
  onOpen() { super.onOpen(); this.contentEl.addClass("orbit-identity-modal"); }
  frame(title, narrow = true) { super.frame(title, { narrow }); }
}

class IdentityOverviewModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.frame(t("Identity and members"));
    this.hero = div(this.contentEl, "orbit-ui-modal-hero orbit-identity-hero");
    this.banners = div(this.contentEl, "orbit-identity-banners", undefined, { "aria-live": "polite" });
    this.membersEl = this.section("", "orbit-identity-members-section");
    const setup = this.contentEl.createEl("details", { cls: "orbit-ui-modal-section orbit-identity-setup" });
    setup.open = !this.plugin.getActor();
    setup.createEl("summary", { cls: "orbit-ui-modal-section-title", text: t("How identity works") });
    setup.createEl("p", { text: t("Orbit reads your GitHub login from user.email in this vault's Git configuration. Use the noreply address shown in your GitHub email settings.") });
    const code = div(setup, "orbit-identity-code");
    code.createEl("code", { text: SETUP_COMMAND });
    const copy = iconBtn(code, "copy", t("Copy command"), () => void navigator.clipboard?.writeText(SETUP_COMMAND).then(() => {
      setIcon(copy, "check");
      copy.setAttribute("aria-label", t("Copied"));
      window.setTimeout(() => {
        setIcon(copy, "copy");
        copy.setAttribute("aria-label", t("Copy command"));
      }, 1600);
    }));
    setup.createEl("p", {
      text: t("Only the lowercase login is used. Orbit stores no email, sends nothing over the network and never commits, pulls or pushes. A noreply identity records who wrote what; it is not a sign-in or a role."),
    });
    const f = this.footer();
    this.checkedEl = span(f, "orbit-identity-footnote");
    div(f, "orbit-ui-spacer");
    this.refreshButton = button(f, t("Refresh identity"), () => void this.runBusy(this.refreshButton, () => this.plugin.refreshFromCommand()));
    this.cardButton = button(f, t("Edit my alias"), () => { this.close(); this.plugin.openMemberCard(); }, { primary: true });
    this.watch(() => this.render());
    this.focusAfterOpen(this.cardButton.hidden ? this.refreshButton : this.cardButton);
  }
  render() {
    const { plugin } = this;
    const actor = plugin.getActor();
    const members = plugin.getMembers();
    const label = memberLabel(members, actor);
    const member = actor ? plugin.journal.get("member", actor) : null;
    const state = member ? (hasConflicts(member) ? "conflict" : "published") : actor ? "unpublished" : "none";
    if (this.changedSince("hero", [actor, label, members.map(m => m.id)])) {
      const meta = personHero(this.hero, actor, label, members);
      if (actor) span(meta, "", `@${actor}`);
      span(meta, "", t("Git email"));
      chip(meta, actor ? t("Recognized") : t("Not set up"), actor ? "green" : "orange", actor ? "check" : "alert-circle");
    }
    const diagnostics = plugin.journal.errors();
    const problems = plugin.problems();
    const setAside = typeof plugin.workspaceService?.setAside === "function" ? plugin.workspaceService.setAside() : [];
    if (this.changedSince("banners", [state, problems, diagnostics.map(diagnosticText), setAside.map(e => [e.path, e.owner, e.stage, e.message, e.line])])) {
      const fix = t("Set user.email as shown under How identity works, then refresh.");
      this.banners.empty();
      if (state === "none" && !plugin.identityError) banner(this.banners, "warning", t("No GitHub noreply identity was found in this vault's Git configuration."), fix);
      if (state === "unpublished") banner(this.banners, "info", t("Your member card is not published yet."), t("Publish it so teammates see your alias and can @-mention you."));
      if (state === "conflict") banner(this.banners, "warning", t("Your member card has conflicting changes."), t("Open your member card and keep one alias to resolve them."));
      if (setAside.length) setAsideBanner(this.banners, setAside, { plugin, close: () => this.close(), busy: (control, task) => this.runBusy(control, task) });
      for (const p of problems) {
        if ((diagnostics.length && p === plugin.journalError) || (setAside.length && p === plugin.issues?.quarantine)) continue;
        banner(this.banners, "error", p, p === plugin.identityError ? fix : "");
      }
      if (diagnostics.length) {
        const ul = banner(
          this.banners, "error",
          t("{count} collaboration record(s) cannot be read.", { count: diagnostics.length }),
          t("Fix the original records outside Orbit, then refresh. Orbit never deletes or silently repairs history.")
        ).createEl("ul", { cls: "orbit-identity-diagnostics" });
        for (const d of diagnostics.slice(0, 20)) ul.createEl("li", { text: diagnosticText(d) });
      }
    }
    if (this.changedSince("members", [actor, members, plugin.admins()])) {
      this.membersEl.empty();
      const head = div(this.membersEl, "orbit-identity-section-header");
      head.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("Members") });
      span(head, "orbit-ui-count", String(members.length));
      if (!members.length) div(this.membersEl, "orbit-identity-empty", t("No members yet. Teammates appear here after they join and sync."));
      else {
        const kit = require("../../orbit-core/ui/ui-kit");
        const list = kit.rows(this.membersEl, { cols: "auto minmax(0, 1fr) auto" });
        list.classList.add("orbit-identity-members");
        for (const m of members) {
          const row = kit.row(list, { onOpen: () => { this.close(); plugin.openMemberProfile(m.id); } });
          row.classList.add("orbit-identity-member");
          row.dataset.member = m.id;
          renderPerson(kit.cell(row, "mod-icon"), m.id, { label: m.label, members, decorative: true });
          const copy = kit.cell(row, "orbit-identity-member-copy");
          span(copy, "orbit-identity-member-name", m.label || m.id);
          span(copy, "orbit-identity-member-login", `@${m.id}`);
          memberChips(kit.cell(row, "mod-chips mod-end"), m.id, actor, m, plugin);
        }
        arrowKeys(list, ".orbit-identity-member");
      }
    }
    this.checkedEl.setText(plugin.lastChecked
      ? t("Last checked {time}", { time: plugin.lastChecked.toLocaleTimeString(plugin.settings.language) })
      : plugin.journalError ? t("The last journal check failed.") : t("Waiting for the first journal check…"));
    this.refreshButton.disabled = this.busy;
    this.cardButton.hidden = !actor;
    setLabel(this.cardButton, state === "unpublished" ? t("Publish member card") : state === "conflict" ? t("Resolve card conflict") : t("Edit my alias"));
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
    this.preview = div(this.contentEl, "orbit-ui-modal-hero orbit-identity-hero");
    const { box, inp } = this.textField(this.contentEl, {
      id: "orbit-identity-alias", label: t("Alias"), placeholder: t("Your public alias"),
      value: this.label, field: "alias", cls: "orbit-ui-field orbit-identity-field", enterSubmit: true,
      onInput: v => { this.label = v; },
      attr: { spellcheck: "false", "aria-describedby": "orbit-identity-alias-hint" },
    });
    this.inputEl = inp;
    inp.maxLength = MAX_ALIAS_LENGTH;
    this.validationEl = div(box, "orbit-identity-validation", undefined, { id: "orbit-identity-alias-hint", "aria-live": "polite" });
    this.help(
      box,
      t("Teammates see this name and @-mention you with it. It is public in the journal and Git history; up to 60 characters. Your member and weekly-report folders are renamed with it, and links are updated."),
    );
    this.aliasesEl = div(this.contentEl);
    this.conflictEl = div(this.contentEl, "orbit-identity-banners");
    this.noteEl = bannerBox(this.contentEl, "info", "orbit-identity-note", { "aria-live": "polite" });
    this.errorEl = this.errorArea();
    this.saveButton = this.cancelSave(t("Save"), f => button(f, t("Identity and members"), () => { this.close(); this.plugin.openOverview(); }, { quiet: true, icon: "users" }));
    this.watch(() => this.render());
    inp.focus?.();
    inp.select?.();
    this.showToAuthor();
  }
  render() {
    const actor = this.plugin.getActor();
    const members = this.plugin.getMembers();
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    const rev = JSON.stringify([actor, member?.heads || [], member?.conflicts || {}]);
    if (this.memberRevision !== undefined && this.memberRevision !== rev) this.resolve = false;
    if (this.memberRevision !== rev) {
      this.memberRevision = rev;
      this.renderAliases(member);
      this.conflictEl.empty();
      if (hasConflicts(member)) {
        const body = banner(this.conflictEl, "warning", t("Your member card has conflicting changes."));
        const ul = body.createEl("ul", { cls: "orbit-identity-conflict-list" });
        for (const [f, vals] of Object.entries(member.conflicts)) {
          for (const e of vals) {
            ul.createEl("li", {
              text: t("{field}: {value} · @{login} · {time}", {
                field: f === "label" ? t("Alias") : f === "aliases" ? t("Historical aliases") : f,
                value: Array.isArray(e.value) ? e.value.join(", ") : String(e.value),
                login: e.actor,
                time: fmtTime(e.at, this.plugin.settings.language, undefined, String(e.at)),
              }),
            });
          }
        }
        checkRow(body, t("Keep the alias above and resolve the conflict. All earlier aliases keep pointing to you."), this.resolve, v => { this.resolve = v; this.render(); });
      }
    }
    const alias = this.label.trim();
    let problem = actor ? "" : t("Refresh your identity before editing your member card.");
    if (actor) { try { validateAlias(alias, actor, members); } catch (e) { problem = messageOf(e); } }
    this.problem = problem;
    if (this.changedSince("preview", [actor, alias, members.map(m => m.id)])) {
      const meta = personHero(this.preview, actor, alias || actor, members);
      if (actor) span(meta, "", t("@{login} · Mentioned as {token}", { login: actor, token: mentionToken({ id: actor, label: alias }, members) }));
    }
    this.validationEl.setText(problem);
    this.validationEl.setAttribute("data-state", problem ? "error" : "ok");
    this.inputEl.setAttribute("aria-invalid", String(Boolean(problem && actor)));
    const conflicted = hasConflicts(member);
    const changed = !member || conflicted || member.values.label !== alias;
    this.saveButton.disabled = this.busy || Boolean(problem) || !changed || (conflicted && !this.resolve);
  }
  renderAliases(member) {
    this.aliasesEl.empty();
    const aliases = [...new Set(member?.values.aliases || [])].filter(a => a !== member?.values.label);
    this.aliasesEl.classList?.toggle("orbit-ui-modal-section", aliases.length > 0);
    if (!aliases.length) return;
    this.aliasesEl.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("Historical aliases") });
    const chips = div(this.aliasesEl, "orbit-identity-chips");
    for (const a of aliases) chip(chips, a, "gray");
    this.help(this.aliasesEl, t("Old aliases keep pointing to you, so earlier @-mentions still work. They cannot be removed."));
  }
  submit() {
    const { author: actor } = this.authorOnly;
    const heads = this.plugin.journal.get("member", actor)?.heads || [];
    return this.runBusy(this.saveButton, () => this.publish(actor, heads));
  }
  async publish(expectedActor, expectedHeads) {
    const label = validateAlias(this.label.trim(), expectedActor, this.plugin.getMembers());
    await this.plugin.refresh({ identity: true });
    this.plugin.assertActive();
    if (this.closed) return;
    const actor = this.plugin.getActor();
    if (!actor || actor !== expectedActor) fail("Your Git identity is unavailable or changed. Review the author and try again.");
    const member = this.plugin.journal.get("member", actor);
    if (JSON.stringify(member?.heads || []) !== JSON.stringify(expectedHeads)) fail("Your member card changed. Review the current versions and confirm again.");
    if (hasConflicts(member) && !this.resolve) fail("Review the conflicts and explicitly enable resolution before publishing.");
    if (hasConflicts(member) && Object.keys(member.conflicts).some(f => !["label", "aliases"].includes(f))) {
      fail("This member card has conflicts beyond its aliases. Review the journal before writing.");
    }
    if (hasConflicts(member) || member?.values.label !== label) {
      await this.plugin.mutate("member", actor, { label }, { resolve: hasConflicts(member) && this.resolve, expectedHeads });
      if (this.plugin.folderError && !this.closed) {
        this.noteEl.setText(t("Alias saved. {status}", { status: this.plugin.folderError }));
        return;
      }
    }
    this.close();
  }
}

const FolderSuggest = typeof AbstractInputSuggest === "function" ? class extends AbstractInputSuggest {
  constructor(app, input, folders, choose) { super(app, input); Object.assign(this, { folders, choose }); }
  getSuggestions(q) { const n = q.trim().toLowerCase(); return this.folders().filter(p => p.toLowerCase() !== n && p.toLowerCase().includes(n)).slice(0, 50); }
  renderSuggestion(p, el) { el.setText(p); }
  selectSuggestion(p) { this.setValue(p); this.choose(p); this.close(); }
} : null;

class NewNoteModal extends IdentityModal {
  constructor(plugin, folder) { super(plugin); Object.assign(this, { folder: folder || "", noteTitle: t("Untitled"), authors: [] }); }
  get path() {
    const f = this.folder.trim().replace(/^\/+|\/+$/g, "");
    const n = `${this.noteTitle.trim().replace(/\.md$/i, "")}.md`;
    return f ? `${f}/${n}` : n;
  }
  onOpen() {
    super.onOpen();
    this.frame(t("New attributed note"));
    div(this.contentEl, "orbit-ui-modal-hero orbit-identity-lead", t("Creates a new Markdown note that records you as its author and owner. Existing notes are never changed."));
    const form = div(this.contentEl, "orbit-identity-form");
    this.titleInput = this.textField(form, {
      id: "orbit-identity-note-title", label: t("Title"), placeholder: t("Untitled"),
      value: this.noteTitle, field: "title", enterSubmit: true, onInput: v => { this.noteTitle = v; },
    }).inp;
    this.folderInput = this.textField(form, {
      id: "orbit-identity-note-folder", label: t("Folder"), placeholder: t("Vault root"),
      value: this.folder, field: "folder", help: t("An existing folder. Leave it empty for the vault root."),
      onInput: v => { this.folder = v; },
    }).inp;
    if (FolderSuggest) new FolderSuggest(this.app, this.folderInput, () => this.folders(), f => { this.folder = f; this.render(); });
    const af = div(form, "orbit-ui-field");
    div(af, "orbit-ui-field-label", t("Authors"));
    const people = div(af, "orbit-identity-people", undefined, { "data-field": "authors" });
    this.authorsEl = div(people, "orbit-identity-people-list");
    this.addButton = button(people, t("Add"), () => pickMembers(this.app, this.authors, sel => {
      this.authors = sel.filter(l => l !== this.plugin.getActor());
      this.render();
    }), { quiet: true, small: true, icon: "user-plus" });
    this.addButton.setAttribute("aria-label", t("Add authors"));
    this.pathEl = div(this.contentEl, "orbit-identity-path-preview", undefined, { "aria-live": "polite" });
    this.errorEl = this.errorArea();
    this.createButton = this.cancelSave(t("Create"));
    this.watch(() => this.render());
    this.titleInput.focus?.();
    this.titleInput.select?.();
    this.showToAuthor();
  }
  folders() {
    if (!this.folderList) {
      this.folderList = (this.app.vault.getAllFolders?.() || [])
        .map(f => f.path)
        .filter(p => { if (!p || p === "/") return false; try { this.plugin.validateNotePath(`${p}/Untitled.md`); return true; } catch { return false; } })
        .sort((a, b) => a.localeCompare(b));
    }
    return this.folderList;
  }
  pathProblem() {
    const title = this.noteTitle.trim();
    if (!title) return t("Enter a title.");
    if (/[\\/]/.test(title)) return t("A title cannot contain / or \\.");
    const p = this.path;
    try { this.plugin.validateNotePath(p); } catch (e) { return messageOf(e); }
    const parent = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    if (parent && !(this.app.vault.getAbstractFileByPath(parent) instanceof TFolder)) return t("The folder “{folder}” does not exist.", { folder: parent });
    if (this.app.vault.getAbstractFileByPath(p)) return t("This folder already has a note with this title.");
    const v = this.plugin.access?.can?.("create", p);
    return isBlocked(v) ? this.plugin.access.refusalText(v, "create", p) : "";
  }
  render() {
    const actor = this.plugin.getActor();
    const members = this.plugin.getMembers();
    if (this.changedSince("authors", [actor, this.authors, members])) {
      this.authorsEl.empty();
      if (actor) personTag(this.authorsEl, actor, members, { note: t("You") });
      for (const l of this.authors) {
        personTag(this.authorsEl, l, members, {
          remove: () => {
            this.authors = this.authors.filter(x => x !== l);
            this.render();
            this.addButton.focus();
          },
        });
      }
    }
    const problem = this.problem = actor ? this.pathProblem() : t("Refresh your identity before creating a note.");
    this.pathEl.empty();
    if (problem) div(this.pathEl, "orbit-identity-validation", problem, { "data-state": "error" });
    else {
      span(this.pathEl, "orbit-identity-path-label", t("Will create"));
      span(this.pathEl, "orbit-identity-path-value", this.path);
    }
    this.createButton.disabled = this.busy || Boolean(problem);
  }
  async create() {
    await this.plugin.access?.ready?.();
    const actor = this.authorOnly.author;
    const p = this.path;
    const problem = actor ? this.pathProblem() : "";
    if (problem) { this.errorEl.setText(problem); return null; }
    try { this.plugin.access?.assert?.("create", p, { actor }); } catch (e) { this.showError(e); return null; }
    return this.plugin.createAttributedNote(p, actor, () => !this.closed);
  }
  async submit() {
    const authors = [...this.authors];
    const file = await this.runBusy(this.createButton, () => this.create());
    if (!file || this.plugin.disposed) return;
    const shouldOpen = !this.closed;
    this.close();
    for (const member of authors) {
      try { await this.plugin.request({ operation: "document.author", path: file.path, member }); }
      catch (err) {
        this.plugin.notifyError(new Error(t("The note was created, but {name} could not be added as an author: {error}", { name: member, error: messageOf(err) })));
        break;
      }
    }
    if (shouldOpen) {
      try { await this.app.workspace.getLeaf(false).openFile(file); }
      catch (err) { this.plugin.notifyError(new Error(t("The note was created, but could not be opened: {error}", { error: messageOf(err) }))); }
    }
  }
}

class MemberProfileModal extends IdentityModal {
  constructor(plugin, login) { super(plugin); this.login = login; }
  onOpen() {
    super.onOpen();
    this.frame(t("Member profile"));
    this.hero = div(this.contentEl, "orbit-ui-modal-hero orbit-identity-hero");
    this.aliasesEl = div(this.contentEl);
    this.statsList = div(this.section("", "orbit-identity-work"), "orbit-identity-stats");
    this.footerEl = this.footer();
    this.refs.push(this.app.workspace.on("orbit-references:changed", () => this.render()));
    this.watch(() => { this.render(); void this.findTasks(); });
    this.focusAfterOpen(this.primaryButton);
  }
  async findTasks() {
    const turn = this.taskLookup = (this.taskLookup || 0) + 1;
    try {
      const file = await this.plugin.memberTaskFile?.(this.login);
      if (this.closed || this.taskLookup !== turn) return;
      this.taskFile = file;
      this.render();
    } catch (error) { if (!this.closed && this.taskLookup === turn) this.showError(error); }
  }
  async openTasks() {
    try {
      const file = await this.plugin.memberTaskFile(this.login);
      if (this.closed) return;
      if (!file) fail("Document is missing or outside the allowed scope.");
      this.close();
      openNote(this.plugin, file);
    } catch (error) { if (!this.closed) this.showError(error); }
  }
  counts() {
    try {
      let tasks = 0, mentions = 0;
      for (const r of tasksWithPages(this.app, this.plugin.api.list("task"))) {
        if (r.values.archived || ["done", "canceled"].includes(r.values.status) || !isAssigned(r, this.login)) continue;
        if (["mention", "request"].includes(r.nativeKind)) mentions += 1;
        else tasks += 1;
      }
      return { tasks, mentions };
    } catch {
      return null;
    }
  }
  render() {
    const { plugin } = this;
    const actor = plugin.getActor();
    const members = plugin.getMembers();
    const member = members.find(m => m.id === this.login);
    const label = member?.label || this.login;
    const admin = plugin.isAdmin(this.login);
    if (this.changedSince("hero", [label, actor, member?.joined, Boolean(member), member?.aliases || [], members.map(m => m.id), admin])) {
      const meta = personHero(this.hero, this.login, label, members);
      span(meta, "", `@${this.login}`);
      memberChips(meta, this.login, actor, member, plugin);
      this.aliasesEl.empty();
      const aliases = (member?.aliases || []).filter(a => a !== label);
      if (aliases.length) {
        const row = div(this.aliasesEl, "orbit-identity-aliases");
        span(row, "orbit-identity-aliases-label", t("Also known as"));
        for (const a of aliases) chip(row, a, "gray");
      }
    }
    const counts = this.counts();
    if (this.changedSince("stats", counts)) {
      this.statsList.empty();
      for (const [k, name] of [["tasks", t("Open tasks")], ["mentions", t("Mentions")]]) {
        const s = div(this.statsList, "orbit-identity-stat");
        div(s, "orbit-identity-stat-value", counts ? String(counts[k]) : "–");
        div(s, "orbit-identity-stat-label", name);
      }
    }
    const board = pluginApi(this.app, "orbit-board");
    const tasks = this.taskFile;
    if (this.changedSince("actions", [typeof board?.openForMember, tasks?.path || "", actor])) {
      this.footerEl.empty();
      if (tasks?.extension === "md") button(this.footerEl, t("Open task list"), () => void this.openTasks(), { quiet: true, icon: "file-text" });
      if (this.login === actor) button(this.footerEl, t("Edit my alias"), () => { this.close(); plugin.openMemberCard(); }, { quiet: true });
      div(this.footerEl, "orbit-ui-spacer");
      this.primaryButton = typeof board?.openForMember === "function"
        ? button(this.footerEl, t("View on the board"), () => { this.close(); Promise.resolve().then(() => board.openForMember(this.login)).catch(e => plugin.notifyError(e)); }, { primary: true, icon: "kanban-square" })
        : null;
    }
  }
}

class DocumentPolicyModal extends IdentityModal {
  constructor(plugin, file) { super(plugin); Object.assign(this, { file, base: null, draft: null, answers: new Map() }); }
  onOpen() {
    super.onOpen();
    this.frame(t("Document priority and permission"));
    const meta = div(div(this.contentEl, "orbit-ui-modal-hero"), "orbit-ui-meta orbit-identity-file");
    setIcon(span(meta, "orbit-identity-file-icon", undefined, { "aria-hidden": "true" }), "file-text");
    span(meta, "orbit-ui-path orbit-ui-meta-plain", this.file.path, { title: this.file.path });
    this.notices = div(this.contentEl, "orbit-identity-banners");
    this.form = this.contentEl.createEl("dl", { cls: "orbit-ui-props orbit-identity-policy" });
    this.errorEl = this.errorArea();
    this.saveButton = this.cancelSave(t("Save"));
    this.saveButton.disabled = true;
    this.refs.push(this.app.workspace.on(DOCUMENTS_CHANGED, () => { if (!this.base && !this.closed) void this.load(); }));
    this.refs.push(this.app.workspace.on("orbit-access:changed", () => this.updateHint()));
    this.showToAuthor();
    void this.load();
  }
  async read() {
    this.plugin.assertActive();
    this.plugin.validateNotePath(this.file.path);
    const raw = await this.app.vault.read(this.file);
    let frontmatter;
    try { frontmatter = splitFrontmatter(raw, parseYaml).properties; }
    catch (error) {
      frontmatter = require("../../orbit-core/collab/note-policy").policyProperties(raw);
      if (!frontmatter) throw error;
    }
    const doc = readDocument(this.app, this.file.path, frontmatter);
    if (doc.state === "loading") throw refuse(t("Document permissions are still loading. Wait a moment and try again."), "NOT_READY");
    return { frontmatter, doc };
  }
  async load() {
    try {
      await this.plugin.access?.ready?.();
      const { doc } = await this.read();
      if (this.closed || this.base) return;
      this.refreshDraft(doc);
      this.errorEl.empty();
      this.render();
      this.priorityButtons.find(i => (i.getAttribute("aria-checked") === "true" || i.getAttribute("aria-pressed") === "true") && !i.disabled)?.focus();
    } catch (err) {
      this.showError(err);
    }
  }
  render() {
    if (!this.base || this.closed) return;
    const actor = this.authorOnly.author;
    const members = this.plugin.getMembers();
    const owner = this.base.owner;
    const verdict = this.plugin.access?.can?.("edit", this.file.path, { actor, doc: this.base });
    const blocked = isBlocked(verdict);
    const editable = !blocked && canEdit(this.base, actor);
    const policy = !blocked && canChangePolicy(this.base, actor);
    this.notices.empty();
    if (blocked) banner(this.notices, "warning", this.plugin.access.refusalText(verdict, "edit", this.file.path));
    else if (!owner) banner(this.notices, "info", t("This document has no recorded owner, so who may edit it cannot be restricted."));
    else if (!editable) banner(this.notices, "warning", t("You do not have permission to edit this document."));
    this.form.empty();
    const row = label => { this.form.createEl("dt", { text: label }); return this.form.createEl("dd"); };
    const ownerCell = row(t("Document owner"));
    if (owner) personTag(ownerCell, owner, members, { note: owner === actor ? t("You") : "" });
    else span(ownerCell, "orbit-identity-muted", t("Not recorded"));
    const prioCell = row(t("Priority"));
    const seg = require("../../orbit-core/ui/ui-kit").segmented(prioCell, {
      options: PRIORITIES.map(p => ({ id: p, label: t(PRIORITY_LABELS[p]) })),
      value: this.draft.priority,
      label: t("Priority"),
      onChange: p => { if (!editable) return; this.draft.priority = p; this.update(); },
    });
    seg.el.classList.add("orbit-identity-priority");
    seg.el.dataset.field = "priority";
    this.priorityButtons = [...(seg.el.querySelectorAll?.("button") || [])];
    this.priorityButtons.forEach((opt, idx) => {
      opt.dataset.priority = PRIORITIES[idx];
      opt.disabled = !editable;
    });
    this.ends.push({ disconnect: () => seg.destroy?.() });
    const choices = div(row(t("Permissions")), "orbit-identity-choices", undefined, { role: "radiogroup", "aria-label": t("Permissions"), "data-field": "permission" });
    for (const perm of PERMISSIONS) {
      const opt = choices.createEl("label", { cls: "orbit-identity-choice" });
      const radio = opt.createEl("input", { type: "radio", attr: { name: "orbit-identity-permission" } });
      radio.value = perm;
      radio.checked = this.draft.permission === perm;
      radio.disabled = !policy;
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        this.draft.permission = perm;
        this.renderEditors(policy, members);
        this.update();
      });
      const copy = div(opt, "orbit-identity-choice-copy");
      div(copy, "orbit-identity-choice-title", t(PERMISSION_LABELS[perm]));
      div(copy, "orbit-identity-choice-help", t(PERMISSION_HELP[perm]));
    }
    if (owner && editable && !policy) this.help(choices, t("Only the owner can change who may edit."));
    this.permissionHint = this.help(choices, "");
    this.editorsLabel = this.form.createEl("dt", { text: t("Editors") });
    this.editorsCell = this.form.createEl("dd");
    const people = div(this.editorsCell, "orbit-identity-people", undefined, { "data-field": "editors" });
    this.editorsList = div(people, "orbit-identity-people-list");
    this.chooseButton = policy
      ? button(people, t("Choose members"), () => pickMembers(this.app, this.draft.editors, sel => {
        this.draft.editors = sel;
        this.renderEditors(policy, members);
        this.update();
      }), { quiet: true, small: true, icon: "user-plus" })
      : null;
    this.waitingLabel = this.form.createEl("dt", { text: t("Waiting for the owner") });
    this.waitingCell = this.form.createEl("dd", { attr: { "data-field": "waiting" } });
    this.renderEditors(policy, members);
    this.update();
  }
  updateHint() {
    if (this.closed || !this.permissionHint) return;
    const show = this.draft.permission !== "team" && this.plugin.access?.enforce?.() === false;
    this.permissionHint.hidden = !show;
    this.permissionHint.setText(show ? t("Until the team enforces edit rules, other members see a notice but can still edit the text of this note.") : "");
  }
  renderEditors(policy, members) {
    this.updateHint();
    this.editorsLabel.hidden = this.editorsCell.hidden = this.draft.permission !== "participants";
    this.editorsList.empty();
    for (const l of this.draft.editors) {
      personTag(this.editorsList, l, members, {
        remove: policy ? () => {
          this.draft.editors = this.draft.editors.filter(x => x !== l);
          this.renderEditors(policy, members);
          this.update();
          this.chooseButton?.focus();
        } : null,
      });
    }
    if (!this.draft.editors.length) span(this.editorsList, "orbit-identity-muted", t("No editors chosen"));
    this.renderWaiting(policy, members);
  }
  renderWaiting(policy, members) {
    const left = (this.base.waiting || []).filter(login => this.answers.get(login) !== "remove");
    this.waitingLabel.hidden = this.waitingCell.hidden = this.draft.permission !== "participants" || !left.length;
    this.waitingCell.empty();
    const list = div(this.waitingCell, "orbit-identity-people-list");
    const answer = (login, value) => {
      this.answers.set(login, value);
      this.renderWaiting(policy, members);
      this.update();
      this.saveButton.focus();
    };
    for (const login of left) {
      const isConfirmed = this.answers.get(login) === "confirm";
      const tag = personTag(list, login, members, { note: isConfirmed ? t("Confirmed") : "", remove: policy ? () => answer(login, "remove") : null });
      if (policy && !isConfirmed) button(tag, t("Confirm"), () => answer(login, "confirm"), { quiet: true, small: true, hook: `confirm-${login}` });
    }
    this.help(this.waitingCell, t(WAITS_FOR_OWNER));
  }
  refreshDraft(doc) {
    const patch = this.patch(), editors = new Set(doc.editors);
    if (patch.editors) {
      const before = new Set(this.base.editors), chosen = new Set(patch.editors);
      for (const login of before) if (!chosen.has(login)) editors.delete(login);
      for (const login of chosen) if (!before.has(login)) editors.add(login);
    }
    this.draft = { priority: doc.priority, permission: doc.permission, ...patch, editors: [...editors] };
    this.base = doc;
  }
  patch() {
    if (!this.base) return {};
    const v = this.base, out = {};
    if (this.draft.priority !== v.priority) out.priority = this.draft.priority;
    if (this.draft.permission !== v.permission) out.permission = this.draft.permission;
    if (JSON.stringify([...this.draft.editors].sort()) !== JSON.stringify([...v.editors].sort())) out.editors = [...this.draft.editors];
    const answered = (v.waiting || []).filter(login => this.answers.has(login));
    if (answered.length) {
      out.waiting = v.waiting.filter(login => !this.answers.has(login));
      out.assignees = [...v.assignees, ...answered.filter(login => this.answers.get(login) === "confirm")];
    }
    return out;
  }
  update() { if (this.saveButton) this.saveButton.disabled = this.busy || !Object.keys(this.patch()).length; }
  submit() {
    const patch = this.patch();
    return Object.keys(patch).length ? this.runBusy(this.saveButton, () => this.save(patch), () => this.render()) : Promise.resolve();
  }
  async save(patch) {
    await this.plugin.access?.ready?.();
    const { frontmatter, doc } = await this.read(), { author: actor } = this.authorOnly, shown = JSON.stringify(this.base);
    if (this.plugin.getActor() !== actor) fail("Your Git identity changed. Review it and try again.");
    this.refreshDraft(doc);
    this.plugin.access?.assert?.("edit", this.file.path, { actor, doc });
    assertCanEdit(doc, actor, patch);
    if (JSON.stringify(doc) !== shown) fail("This note's priority or permission changed meanwhile. Review the current values and save again.");
    await taskStoreOf(this.app).saveDocument(this.file.path, patch, { revision: doc.revision, frontmatter });
    this.close();
  }
}

module.exports = { IdentityOverviewModal, MemberCardModal, NewNoteModal, MemberProfileModal, DocumentPolicyModal };
