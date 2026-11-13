"use strict";
// Identity's settings tab (moved out of plugin.js unchanged).
const { PluginSettingTab, Setting } = require("obsidian");
const { LEGACY_ROOT, rootOf, place } = require("../../../core/store-layout");
const { pickMember } = require("../../../core/people");
const { t } = require("../../../core/i18n");
const { DEFAULT_LAYOUT } = require("../../../core/member-folders");
const textWidth = require("../../../core/text-width");
const { teamSettings, messageOf, button, chip, banner, personTag } = require("./ui");

class IdentitySettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.hide();
    const container = this.containerEl;
    container.empty();
    container.addClass("orbit-personal-settings");
    this.stateEl = container.createDiv({ cls: "orbit-personal-settings-state", attr: { "aria-live": "polite" } });
    this.stateRevision = null;
    this.unsubscribe = this.plugin.subscribe(() => { this.renderState(); this.renderTeam(); });
    this.renderState();
    const draft = { ...this.plugin.settings, excludedFolders: [...this.plugin.settings.excludedFolders] };
    let exclusions = draft.excludedFolders.join("\n");
    let statusEl = null;
    this.dirty = false;
    // Edits stay a draft until saved; say so next to the save button.
    const edited = () => { this.dirty = true; if (statusEl) { statusEl.setText(t("Unsaved changes.")); statusEl.dataset.state = "pending"; } };
    const heading = (name) => new Setting(container).setName(name).setHeading();
    // A member under team settings: the shared preferences are read-only here (their local keys stay editable).
    const team = teamSettings(this.app, "orbit-personal"), locked = Boolean(team?.managed && !team.editable);
    const localKeys = new Set(Array.isArray(team?.local) ? team.local : []), lockedKey = key => locked && !localKeys.has(key);
    const lock = (key, control) => { if (lockedKey(key)) control.setDisabled?.(true); return control; };
    if (locked) {
      const maintainers = (Array.isArray(team.maintainers) ? team.maintainers : []).map(login => `@${login}`).join(", ");
      banner(container, "info", t("Team settings · managed by {maintainers}", { maintainers: maintainers || "—" }));
    }

    heading(t("Identity"));
    // The settings' buttons are kit buttons in the control column (ui.js button()), as in every Orbit settings tab.
    const identity = new Setting(container).setName(t("GitHub identity")).setDesc(t("Read from the GitHub noreply address in this vault's Git user.email. There is no manual login, role or token."));
    button(identity.controlEl, t("Refresh identity"), () => { void this.plugin.refreshFromCommand(); });
    button(identity.controlEl, t("Identity and members"), () => this.plugin.openOverview());
    const alias = new Setting(container).setName(t("My alias")).setDesc(t("The name teammates see and @-mention. Changing it keeps your Git login and earlier mentions."));
    button(alias.controlEl, t("Edit my alias"), () => this.plugin.openMemberCard());
    new Setting(container).setName(t("Language")).setDesc(t("Language of the Orbit collaboration plugins and Orbit Split View. Member aliases and note content are not translated."))
      .addDropdown(control => lock("language", control.addOption("zh-CN", t("Simplified Chinese")).addOption("en", t("English")).setValue(draft.language).onChange(value => { draft.language = value; edited(); })));

    heading(t("New notes"));
    new Setting(container).setName(t("Automatically record document authors"))
      .setDesc(t("Notes you create on this device in the Human section record you as author at once. When you change a note's text in the Human section, you join its authors and its update date becomes today, without interrupting your typing; if you undo the change, both go back. In the Agent section only the dates follow your edits. Notes from Git and imports are never relabeled."))
      .addToggle(toggle => lock("autoAttributeNewNotes", toggle.setValue(draft.autoAttributeNewNotes).onChange(value => { draft.autoAttributeNewNotes = value; edited(); })));
    new Setting(container).setName(t("Attribute new notes from the folder menu"))
      .setDesc(t("Adds “New attributed Markdown note” to the folder context menu."))
      .addToggle(toggle => lock("enableFolderAttribution", toggle.setValue(draft.enableFolderAttribution).onChange(value => { draft.enableFolderAttribution = value; edited(); })));
    new Setting(container).setName(t("Default new-note folder"))
      .setDesc(t("Where “Create attributed Markdown note” starts. An existing folder, without a trailing /; empty means the vault root."))
      .addText(text => lock("defaultFolder", text.setValue(draft.defaultFolder).setPlaceholder(t("Notes")).onChange(value => { draft.defaultFolder = value; edited(); })));

    heading(t("Reminders"));
    new Setting(container).setName(t("Enable local reminders"))
      .setDesc(t("Show reminders from the collaboration records on this device. Acknowledging a reminder archives it on all your devices; it confirms delivery to no one."))
      .addToggle(toggle => lock("remindersEnabled", toggle.setValue(draft.remindersEnabled).onChange(value => { draft.remindersEnabled = value; edited(); })));

    // Text width: team settings; each device's own width stays in its local storage (orbit-collab-core/text-width.js).
    heading(t("Text width"));
    new Setting(container).setName(t("Show the text width slider"))
      .setDesc(t("A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the team default."))
      .addToggle(toggle => lock("textWidthSlider", toggle.setValue(draft.textWidthSlider).onChange(value => { draft.textWidthSlider = value; edited(); })));
    new Setting(container).setName(t("Team default width"))
      .setDesc(t("The width of devices that have not chosen their own: 0 is Obsidian's 700 px, each step adds 10 px, 100 is 1700 px."))
      .addSlider(slider => lock("textWidthDefault", slider.setLimits(textWidth.MIN, textWidth.MAX, 1).setValue(draft.textWidthDefault).setDynamicTooltip()
        .onChange(value => { draft.textWidthDefault = value; edited(); })));
    new Setting(container).setName(t("Slider length"))
      .setDesc(t("Length of the status-bar slider in pixels (60–240)."))
      .addSlider(slider => lock("textWidthSliderLength", slider.setLimits(textWidth.SLIDER_LENGTH.min, textWidth.SLIDER_LENGTH.max, 1).setValue(draft.textWidthSliderLength).setDynamicTooltip()
        .onChange(value => { draft.textWidthSliderLength = value; edited(); })));
    container.createEl("p", { cls: "orbit-personal-settings-note", text: t("The width applies only while Obsidian's “Readable line length” is on (Settings → Editor). A note can set its own width with the property editor-width (0–100).") });

    heading(t("Member folders"));
    new Setting(container).setName(t("Member root"))
      .setDesc(t("Where a member's folder is created: <member root>/<alias> (@<login>). Folders that already exist are found by their bindings wherever they are moved. Default: 团队/成员与分工."))
      .addText(text => lock("memberRoot", text.setValue(draft.memberRoot).setPlaceholder(DEFAULT_LAYOUT.memberRoot).onChange(value => { draft.memberRoot = value.trim(); edited(); })));
    new Setting(container).setName(t("Weekly folder"))
      .setDesc(t("Where a member's weekly folder is created: {member} is the member folder, {name} is “<alias> (@<login>)”. Default: 团队/进展汇报/周报/{name}; for a weekly folder inside the member folder: {member}/周报."))
      .addText(text => lock("weeklyFolder", text.setValue(draft.weeklyFolder).setPlaceholder(DEFAULT_LAYOUT.weeklyFolder).onChange(value => { draft.weeklyFolder = value.trim(); edited(); })));

    heading(t("New members"));
    new Setting(container).setName(t("Full guide page"))
      .setDesc(t("The vault note that “Full guide” in the getting started guide opens, for example 知识与指南/使用说明.md. Empty: no link."))
      .addText(text => lock("guidePage", text.setValue(draft.guidePage || "").setPlaceholder("知识与指南/使用说明.md").onChange(value => { draft.guidePage = value.trim(); edited(); })));

    heading(t("Privacy"));
    new Setting(container).setName(t("Additional excluded folders"))
      .setDesc(t("One vault-relative folder per line, not case-sensitive. Orbit Identity never creates, attributes or relabels notes in these folders or below them. Obsidian's excluded files are honored too."))
      .addTextArea((text) => {
        text.setValue(exclusions).setPlaceholder(t("Personal\nResearch/Restricted")).onChange((value) => { exclusions = value; edited(); });
        text.inputEl.rows = 4;
        lock("excludedFolders", text);
      });

    const save = new Setting(container).setName(t("Save settings"))
      .setDesc(t("Saved in this plugin's data.json, never in the collaboration journal. Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own."));
    const allLocked = ["language", "autoAttributeNewNotes", "enableFolderAttribution", "defaultFolder", "remindersEnabled", "excludedFolders", "memberRoot", "weeklyFolder", "guidePage", ...textWidth.KEYS].every(lockedKey);
    const saveButton = button(save.controlEl, t("Save"), async () => {
      saveButton.disabled = true; saveButton.classList.add("is-loading"); saveButton.setAttribute("aria-busy", "true");
      statusEl.setText(""); delete statusEl.dataset.state;
      try {
        draft.excludedFolders = exclusions.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        await this.plugin.savePreferences(draft);
        if (!this.plugin.disposed) { this.saved = true; this.display(); }
      } catch (error) {
        statusEl.setText(messageOf(error)); statusEl.dataset.state = "error";
      } finally { saveButton.disabled = false; saveButton.classList.remove("is-loading"); saveButton.removeAttribute("aria-busy"); }
    }, { primary: true, hook: "save" });
    saveButton.disabled = allLocked;
    // Inline confirmation survives the re-render after saving; no toast.
    statusEl = save.infoEl.createDiv({ cls: "orbit-personal-settings-status", attr: { role: "status", "aria-live": "polite" } });
    this.saveStatusEl = statusEl;
    if (this.saved) { statusEl.setText(t("Settings saved.")); statusEl.dataset.state = "saved"; this.saved = false; }

    // The team's decision settings are shared by every member (the store's team.json), not this device's: they
    // save at once. ("Team settings" is Orbit Sync's shared Obsidian configuration.)
    heading(t("Team decisions")).setDesc(t(this.plugin.getActor() ? "Shared with every member through {path}, and saved at once."
      : "Shared with every member through {path}. Refresh your GitHub identity to change them.", { path: place("team") }));
    this.teamEl = container.createDiv({ cls: "orbit-personal-team" });
    this.teamRevision = null;
    this.teamConfirm = 0;
    this.teamRef = this.app.workspace.on("orbit-team:changed", () => this.renderTeam());
    this.renderTeam();
    // Where the shared records live (store layout 1 or 2), who is ready for layout 2, and the tie-breaker's move.
    heading(t("Store layout")).setDesc(t("Where Orbit keeps the team's shared records. Shared with every member through the vault."));
    this.storeEl = container.createDiv({ cls: "orbit-personal-store" });
    this.storeRevision = null; this.storeConfirm = false;
    this.storeRef = this.app.workspace.on("orbit-store:changed", () => this.renderStore());
    this.storeTeamRef = this.app.workspace.on("orbit-team:changed", () => this.renderStore());
    this.renderStore();
    // Folder owners and edit permissions (access.js): the rules are shared through <Tools>/obsidian/access.json and only
    // maintainers change them; enforcing them is one switch.
    heading(t("Owners and permissions")).setDesc(t("Who is in charge of which folders, from {path}. A guard in the interface, not confidentiality: every member's device holds the whole vault.", { path: this.plugin.access?.file || "access.json" }));
    const maintainer = this.plugin.isAdmin(this.plugin.getActor()), rules = Object.keys(this.plugin.access?.rules?.() || {}).length;
    new Setting(container).setName(t("Enforce the rules"))
      .setDesc(t("Off: notes show who is in charge and a notice, nothing is locked. On: members who may not edit a note get it read-only, Orbit Split View refuses to create, move, rename or delete there, Orbit Sync holds such a change on their device instead of sharing it, and such a page cannot be published to a repository. {count} rule(s) are set.", { count: rules }))
      .addToggle(toggle => toggle.setValue(Boolean(this.plugin.access?.enforce?.())).setDisabled(!maintainer).onChange(value => {
        void this.plugin.access.setEnforce(value).catch(error => { this.plugin.notifyError(error); toggle.setValue(!value); });
      }));
    require("./settings-trim").trim(container);
    if (false) container.createEl("p", { cls: "orbit-personal-settings-footnote", text: t("The journal refreshes when its store files change and when Git updates; a check every minute covers the rest and pauses while the window is hidden. Window focus rereads only the Git identity. Orbit never commits, pulls or pushes. Board's folder control sets which folders are scanned.") });
  }

  // The settings changed outside this tab (the team settings arrived): an open tab without edits shows them at once; one
  // with unsaved edits keeps the draft and says so.
  settingsChanged() {
    if (!this.containerEl?.isConnected || !this.saveStatusEl) return;
    if (!this.dirty) { this.display(); return; }
    this.saveStatusEl.setText(t("The team settings changed meanwhile. Reopen the settings to see them, or save to keep your draft."));
    this.saveStatusEl.dataset.state = "pending";
  }

  // The team's tie-breaker, and decision format 2 (editing and links) with each member's recorded devices. Once a
  // tie-breaker is named only they change these settings (setTeam refuses anyone else), so for everyone else the section
  // says so and stays read-only. Turning format 2 on asks once; when a member still waits for an update it names them
  // and asks a second time before going ahead without them (setTeam's force). The last step says what happens to devices
  // still on an older build and asks the maintainer to confirm that members who use several devices updated each of them
  // (devices on older builds never record themselves). Once on it only says who switched it on and when.
  renderTeam() {
    const plugin = this.plugin, box = this.teamEl;
    if (!box || plugin.disposed) return;
    let readiness = { ready: [], waiting: [], devices: [], members: [] };
    try { readiness = plugin.readiness(); } catch { /* Identity is unloading. */ }
    const team = plugin.team(), problem = plugin.teamState?.problem || "", actor = plugin.getActor(), members = plugin.getMembers(), locale = plugin.settings.language === "en" ? "en-US" : "zh-CN";
    const admins = plugin.admins();
    if (team.decisionFormat >= 2 || !this.teamConfirm) { this.teamConfirm = 0; this.teamChecked = false; }
    const revision = JSON.stringify([team, problem, actor, readiness, members.map(member => [member.id, member.label]), this.teamConfirm, this.teamChecked, this.teamBusy, this.teamError, this.teamNotice, locale, admins]);
    if (this.teamRevision === revision) return;
    this.teamRevision = revision;
    box.empty();
    const label = login => members.find(member => member.id === login)?.label || login;
    // "Bob and Carol" / "Bob 和 Carol": the locale's list, with a space between Chinese and Latin words as the catalogs write.
    const people = logins => {
      let list = logins.map(label).join(", ");
      try { list = new Intl.ListFormat(locale, { type: "conjunction" }).format(logins.map(label)); } catch { /* Keep the plain list. */ }
      return list.replace(/([一-鿿])([A-Za-z0-9@])/g, "$1 $2").replace(/([A-Za-z0-9])([一-鿿])/g, "$1 $2");
    };
    const when = iso => { const date = new Date(iso || ""); return Number.isFinite(date.getTime()) ? date.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""; };
    // Once team.json names a tie-breaker, only they change it.
    const guard = !problem && team.tieBreaker && actor && actor !== team.tieBreaker ? team.tieBreaker : "";
    const locked = !actor || Boolean(problem) || Boolean(this.teamBusy) || Boolean(guard);
    if (problem) {
      banner(box, "warning", team.tieBreaker
        ? t("The team settings in {path} are invalid, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is repaired: {error}", { path: place("team"), login: team.tieBreaker, error: problem })
        : t("The team settings in {path} are invalid, so Orbit uses the defaults (no tie-breaker, decision editing off): {error}", { path: place("team"), error: problem }), t("Repair or remove the file, then change the settings here."));
    } else if (guard) box.createDiv({ cls: "orbit-personal-team-guard", text: t("Only the tie-breaker @{login} can change the team settings.", { login: guard }) });
    // The admins (the maintainers in Orbit Sync's team file). Their changes to others' items need no member update.
    const adminSetting = new Setting(box).setName(t("Admins")).setDesc(admins.length
      ? t("{members} may resolve, delete and restore others' comments (never change their words) and change others' tasks, documents and decisions.", { members: people(admins) })
      : t("Nobody: Orbit Sync's team file names no maintainers."));
    adminSetting.settingEl.addClass("orbit-personal-team-admins");
    // Each member with their recorded devices (Identity's readiness records), ready members first.
    const roster = Array.isArray(readiness.members) ? readiness.members : [...readiness.ready, ...readiness.waiting].map(login => ({ login, ready: readiness.ready.includes(login),
      devices: readiness.devices.filter(device => device.login === login).map(device => ({ ...device, recordedAt: device.at })) }));
    const readyDevices = member => (member.devices || []).filter(device => device.decisionFormat >= 2);

    // Only the current tie-breaker's choices count (Identity reads tie-breaks by team.json's tie-breaker), so changing it
    // says what happens to the ties already broken.
    const breaker = new Setting(box).setName(t("Tie-breaker"))
      .setDesc(t("Breaks ties in single-choice votes, also on other members' votes. With nobody chosen, each vote's owner breaks its ties."));
    breaker.settingEl.addClass("orbit-personal-team-breaker");
    breaker.descEl.createDiv({ cls: "orbit-personal-team-warning", text: t("When you change the tie-breaker, the ties the previous tie-breaker broke no longer count: the new tie-breaker breaks them again.") });
    const current = breaker.controlEl.createDiv({ cls: "orbit-personal-team-current" });
    if (team.tieBreaker) personTag(current, team.tieBreaker, members, { remove: locked ? null : () => { void this.saveTeam({ tieBreaker: "" }).catch(() => {}); } });
    else current.createSpan({ cls: "orbit-personal-team-none", text: t("Not chosen") });
    button(breaker.controlEl, t(team.tieBreaker ? "Change tie-breaker" : "Choose tie-breaker"), () => pickMember(this.app, login => this.saveTeam({ tieBreaker: login }))).disabled = locked;

    const format = new Setting(box).setName(t("Decision format 2 (editing and links)"));
    format.settingEl.addClass("orbit-personal-team-format");
    if (team.decisionFormat >= 2) {
      format.setDesc(t("On since {date}, switched on by {name}. Owners edit their votes in place, decisions link tasks, pages and other decisions, and the tie-breaker breaks ties on other members' votes.",
        { date: when(team.decisionFormatAt), name: label(team.decisionFormatBy) }));
      chip(format.controlEl, t("On"), "green", "check");
    } else {
      format.setDesc(t("Lets owners edit their votes in place (question, options, rules, voters and deadline) and link decisions to tasks, pages and other decisions, and lets the tie-breaker break ties on other members' votes. Once on, it stays on."));
      // Switching needs known members: without them nobody is known to be ready (setTeam refuses it too). It opens the
      // confirmation below, so it says whether that is open (the kit's open look).
      const turnOn = button(format.controlEl, t("Turn on"), () => {
        Object.assign(this, { teamConfirm: 1, teamChecked: false, teamError: "", teamNotice: "", teamFocus: true }); this.renderTeam();
      });
      turnOn.disabled = locked || !roster.length || this.teamConfirm > 0;
      turnOn.setAttribute("aria-expanded", String(this.teamConfirm > 0));
    }

    // Before switching: each member's devices that record a build reading format 2 (when each recorded itself with that
    // build), and who still waits for an update.
    const list = box.createDiv({ cls: "orbit-personal-readiness" });
    list.createDiv({ cls: "orbit-personal-readiness-title", text: t("Members' Orbit builds") });
    for (const member of [...roster.filter(item => item.ready), ...roster.filter(item => !item.ready)]) {
      const row = list.createDiv({ cls: "orbit-personal-readiness-row", attr: { "data-ready": String(Boolean(member.ready)) } });
      const head = row.createDiv({ cls: "orbit-personal-readiness-head" });
      personTag(head, member.login, members);
      chip(head, t(member.ready ? "Ready" : "Needs an update"), member.ready ? "green" : "orange");
      const devices = readyDevices(member);
      if (!devices.length) row.createDiv({ cls: "orbit-personal-readiness-meta", text: t("No device runs a build that reads format 2 yet.") });
      for (const device of devices) row.createDiv({ cls: "orbit-personal-readiness-meta", text: `${device.build} · ${t("Recorded with this build")} ${when(device.recordedAt)}`.trim() });
    }
    if (!roster.length) list.createDiv({ cls: "orbit-personal-readiness-meta", text: t("No members yet. Teammates appear here after they join and sync.") });

    if (this.teamConfirm && team.decisionFormat < 2) {
      const panel = box.createDiv({ cls: "orbit-personal-team-confirm" }), waiting = people(readiness.waiting);
      // Step 1 names who still waits; step 2 confirms going ahead without them. The last step says what happens to
      // devices on older builds and needs the maintainer's check, with every member, of all their devices.
      let label = "Turn on", run = () => { void this.saveTeam({ decisionFormat: 2 }).catch(() => {}); }, tone = "primary", last = true;
      if (this.teamConfirm === 1 && readiness.waiting.length) {
        banner(panel, "warning", t("{members} still run an older Orbit build. Until they update, their Orbit stops syncing the shared log: it shows an error and cannot comment, vote or change tasks and decisions.", { members: waiting }),
          t("Ask them to update Orbit first; each name leaves this list once its device runs the new build."));
        label = "Turn on anyway"; tone = ""; last = false;
        run = () => { this.teamConfirm = 2; this.teamFocus = true; this.renderTeam(); };
      } else if (this.teamConfirm === 1) {
        banner(panel, "info", t("Every member has at least one device on a build that reads decision format 2. Any other device still on an older build stops syncing the shared log until it updates. Once on, it cannot be switched off."));
      } else {
        banner(panel, "error", t("Turn on decision format 2 before {members} update? Their Orbit stops syncing the shared log until they do.", { members: waiting }));
        label = "Turn on now"; tone = "danger";
        run = () => { void this.saveTeam({ decisionFormat: 2, force: true }).catch(() => {}); };
      }
      let go = null, tick = null;
      if (last) {
        // Orbit sees only devices that recorded a new build (older builds never record themselves): the maintainer checks
        // every member's devices.
        panel.createDiv({ cls: "orbit-personal-team-several", text: t("Check with every member that each device they use Orbit on runs the new build: {members}.", { members: people(roster.map(member => member.login)) }) });
        const check = panel.createEl("label", { cls: "orbit-personal-team-check" });
        tick = check.createEl("input", { type: "checkbox" });
        tick.checked = Boolean(this.teamChecked);
        tick.disabled = locked;
        check.createSpan({ text: t("I checked with every member that each of their devices runs the new build.") });
        tick.addEventListener("change", () => { this.teamChecked = tick.checked; if (go) go.disabled = locked || !tick.checked; });
      }
      const actions = panel.createDiv({ cls: "orbit-personal-team-actions" });
      button(actions, t("Cancel"), () => { this.teamConfirm = 0; this.renderTeam(); }, { quiet: true }).disabled = Boolean(this.teamBusy);
      // The step that cannot be undone is a red fill (the kit's primary danger).
      go = button(actions, t(label), run, { primary: tone === "primary" || tone === "danger", danger: tone === "danger" });
      go.disabled = locked || (last && !this.teamChecked);
      (tick || go).dataset.teamFocus = "true";
    }
    const status = box.createDiv({ cls: "orbit-personal-settings-status", attr: { role: "status", "aria-live": "polite" } });
    if (this.teamError) { status.setText(this.teamError); status.dataset.state = "error"; }
    else if (this.teamNotice) { status.setText(this.teamNotice); status.dataset.state = "saved"; }
    if (this.teamFocus) { this.teamFocus = false; box.querySelector("[data-team-focus]")?.focus(); }
  }

  // Writes the team settings; the outcome shows under the section (and a refusal also in the member picker).
  // The store layout: layout 1 (Agent/collaboration/) or layout 2 (collaboration/), each member's readiness for layout 2,
  // and for the tie-breaker the move, confirmed once more when members still wait for 0.0.6.
  renderStore() {
    const plugin = this.plugin, box = this.storeEl;
    if (!box || plugin.disposed) return;
    void plugin.storeStatus().then(status => {
      const members = plugin.getMembers(), actor = plugin.getActor(), locale = plugin.settings.language === "en" ? "en-US" : "zh-CN";
      const revision = JSON.stringify([status, actor, this.storeConfirm, this.storeBusy, locale]);
      if (!box.isConnected || this.storeRevision === revision) return;
      this.storeRevision = revision;
      box.empty();
      const when = iso => { const date = new Date(iso || ""); return Number.isFinite(date.getTime()) ? date.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""; };
      const label = login => members.find(member => member.id === login)?.label || login;
      const current = new Setting(box).setName(t("Store layout"));
      if (status.layout === 2) {
        current.setDesc(status.movedBy ? t("The shared records are in {path} at the vault root, grouped into team, records, log, state and reports. Moved by {name} on {date}.", { path: `${rootOf(2)}/`, name: label(status.movedBy), date: when(status.movedAt) })
          : t("The shared records are in {path} at the vault root, grouped into team, records, log, state and reports.", { path: `${rootOf(2)}/` }));
        chip(current.controlEl, t("Layout 2"), "green", "check");
        if (status.legacy) banner(box, "info", t("{count} file(s) that older Orbit builds wrote are still in {path}.", { count: status.legacy, path: `${LEGACY_ROOT}/` }),
          t("Orbit moves them into place on its own; a file that differs from its copy stays for review."));
      } else {
        current.setDesc(t("The shared records are in {path}. Orbit Collab 0.0.6 can move them to {target} at the vault root, grouped by kind, once every member runs 0.0.6 or later. Older builds read only {path}.", { path: `${LEGACY_ROOT}/`, target: `${rootOf(2)}/` }));
        chip(current.controlEl, t("Layout 1"), "gray");
      }
      if (status.moving) banner(box, "info", status.progress?.total ? t("Moving Orbit's shared records: {done} of {total} files…", status.progress) : t("Pausing Orbit Sync before the move…"));
      if (status.unfinished && !status.moving) banner(box, "warning", t("A store move stopped before it finished, so Orbit Sync stays paused on the tie-breaker's device."), t("The tie-breaker moves the store again to finish it."));
      if (status.error && !status.moving) banner(box, "error", status.error);
      if (status.last?.kept?.length) {
        const body = banner(box, "warning", t("{count} file(s) kept both copies because of a name clash:", { count: status.last.kept.length }));
        for (const item of status.last.kept.slice(0, 10)) body.createDiv({ cls: "orbit-personal-banner-fix", text: `${item.path} → ${item.target}` });
      }
      if (status.last?.unresolved?.length) {
        const body = banner(box, "warning", t("{count} link(s) in moved notes point to no file and stay as they were:", { count: status.last.unresolved.length }));
        for (const item of status.last.unresolved.slice(0, 10)) body.createDiv({ cls: "orbit-personal-banner-fix", text: `${item.path}: ${item.link}` });
      }
      if (status.layout === 1) {
        const list = box.createDiv({ cls: "orbit-personal-readiness" });
        list.createDiv({ cls: "orbit-personal-readiness-title", text: t("Members ready for layout 2") });
        for (const member of [...status.members.filter(item => item.ready), ...status.members.filter(item => !item.ready)]) {
          const row = list.createDiv({ cls: "orbit-personal-readiness-row", attr: { "data-ready": String(member.ready) } });
          const head = row.createDiv({ cls: "orbit-personal-readiness-head" });
          personTag(head, member.login, members);
          chip(head, t(member.ready ? "Ready" : "Needs an update"), member.ready ? "green" : "orange");
          row.createDiv({ cls: "orbit-personal-readiness-meta", text: member.builds.length ? member.builds.join(" · ") : t("No device has recorded its build yet.") });
          for (const device of member.waiting || []) row.createDiv({ cls: "orbit-personal-readiness-meta", text: t("Device {device} still runs {build}.", { device: device.device, build: device.build }) });
        }
        if (!status.members.length) list.createDiv({ cls: "orbit-personal-readiness-meta", text: t("No members yet. Teammates appear here after they join and sync.") });
        const breaker = status.tieBreaker, allowed = actor && breaker && actor === breaker;
        const move = new Setting(box).setName(t("Move the store")).setDesc(!breaker ? t("Choose the team's tie-breaker first: only the tie-breaker moves the store.")
          : allowed ? t("Pauses Orbit Sync, moves every file into {target} as one commit, then resumes the sync. Every member's Orbit switches after their next sync.", { target: `${rootOf(2)}/` })
            : t("Only the tie-breaker @{login} can move the store.", { login: breaker }));
        const run = force => { this.storeBusy = true; this.storeConfirm = false; this.renderStore();
          void plugin.migrateStore(force ? { force: true } : {}).catch(() => {}).finally(() => { this.storeBusy = false; this.storeRevision = null; this.renderStore(); }); };
        if (this.storeConfirm && status.waiting.length) {
          banner(box, "warning", t("{members} still run an older Orbit build, which reads only {path}. Until they update, their Orbit shows none of the moved records and writes new ones into the old folder.", {
            members: status.waiting.map(label).join(", "), path: `${LEGACY_ROOT}/` }), t("Ask them to update Orbit first; each name turns ready once its device runs 0.0.6."));
          button(move.controlEl, t("Cancel"), () => { this.storeConfirm = false; this.renderStore(); }, { quiet: true });
          button(move.controlEl, t("Move anyway"), () => run(true), { primary: true, danger: true }).disabled = Boolean(this.storeBusy);
        } else {
          button(move.controlEl, t(status.unfinished ? "Finish the move" : "Move the store"), () => { if (status.waiting.length) { this.storeConfirm = true; this.renderStore(); } else run(false); },
            { primary: true }).disabled = !allowed || status.moving || Boolean(this.storeBusy);
        }
      }
    }).catch(() => { /* Identity is unloading. */ });
  }

  async saveTeam(patch) {
    this.teamBusy = true; this.teamError = ""; this.teamNotice = "";
    this.renderTeam();
    try {
      await this.plugin.setTeam(patch);
      this.teamConfirm = 0;
      this.teamNotice = t(Object.hasOwn(patch, "decisionFormat") ? "Decision format 2 is on for the team." : "Saved for the team.");
    } catch (error) { this.teamError = messageOf(error); throw error; }
    finally { this.teamBusy = false; this.renderTeam(); }
  }

  renderState() {
    const plugin = this.plugin, actor = plugin.getActor(), problems = plugin.problems();
    const label = plugin.getMembers().find(member => member.id === actor)?.label || actor;
    const revision = JSON.stringify([actor, label, problems]);
    if (!this.stateEl || this.stateRevision === revision) return;
    this.stateRevision = revision;
    this.stateEl.empty();
    if (problems.length) banner(this.stateEl, "error", t("Needs attention: {errors}", { errors: problems.join(" ") }), t("Open Identity and members to review the problem and refresh."));
    else if (actor) banner(this.stateEl, "success", t("Current identity: {name} · @{login}", { name: label, login: actor }));
    else banner(this.stateEl, "warning", t("No GitHub noreply identity yet."), t("Set this vault's Git user.email to your GitHub noreply address, then refresh."));
  }

  hide() {
    this.saveStatusEl = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.teamRef) this.app.workspace.offref(this.teamRef);
    this.teamRef = null;
    for (const ref of [this.storeRef, this.storeTeamRef]) if (ref) this.app.workspace.offref(ref);
    this.storeRef = this.storeTeamRef = null;
  }
}

module.exports = { IdentitySettingsTab };
