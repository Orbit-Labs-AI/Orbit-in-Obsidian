"use strict";

const { PluginSettingTab, Setting } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");

const layoutMod = () => require("../../orbit-collab-core/store-layout");
const peopleMod = () => require("../../orbit-collab-core/people");
const memberFoldersMod = () => require("../../orbit-collab-core/member-folders");
const textWidthMod = () => require("../../orbit-collab-core/text-width");
const uiMod = () => require("./ui");

const BASE_LOCKABLE = Object.freeze([
  "language", "autoAttributeNewNotes", "enableFolderAttribution", "defaultFolder",
  "remindersEnabled", "excludedFolders", "memberRoot", "weeklyFolder", "guidePage",
]);

function settingGroups() {
  const tw = textWidthMod(), def = memberFoldersMod().DEFAULT_LAYOUT;
  return [
    ["New notes", [
      ["toggle", "autoAttributeNewNotes", "Automatically record document authors",
        "Notes you create on this device in the Human section record you as author at once. When you change a note's text in the Human section, you join its authors and its update date becomes today, without interrupting your typing; if you undo the change, both go back. In the Agent section only the dates follow your edits. Notes from Git and imports are never relabeled."],
      ["toggle", "enableFolderAttribution", "Attribute new notes from the folder menu",
        "Adds “New attributed Markdown note” to the folder context menu."],
      ["text", "defaultFolder", "Default new-note folder",
        "Where “Create attributed Markdown note” starts. An existing folder, without a trailing /; empty means the vault root.", { placeholder: "Notes" }],
    ]],
    ["Reminders", [
      ["toggle", "remindersEnabled", "Enable local reminders",
        "Show reminders from the collaboration records on this device. Acknowledging a reminder archives it on all your devices; it confirms delivery to no one."],
    ]],
    ["Text width", [
      ["toggle", "textWidthSlider", "Show the text width slider",
        "A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the team default."],
      ["slider", "textWidthDefault", "Team default width",
        "The width of devices that have not chosen their own: 0 is Obsidian's 700 px, each step adds 10 px, 100 is 1700 px.", { min: tw.MIN, max: tw.MAX }],
      ["slider", "textWidthSliderLength", "Slider length",
        "Length of the status-bar slider in pixels (60–240).", { min: tw.SLIDER_LENGTH.min, max: tw.SLIDER_LENGTH.max }],
    ], "The width applies only while Obsidian's “Readable line length” is on (Settings → Editor). A note can set its own width with the property editor-width (0–100)."],
    ["Member folders", [
      ["text", "memberRoot", "Member root",
        "Where a member's folder is created: <member root>/<alias> (@<login>). Folders that already exist are found by their bindings wherever they are moved. Default: 团队/成员与分工.", { placeholder: def.memberRoot, raw: true, trim: true }],
      ["text", "weeklyFolder", "Weekly folder",
        "Where a member's weekly folder is created: {member} is the member folder, {name} is “<alias> (@<login>)”. Default: 团队/进展汇报/周报/{name}; for a weekly folder inside the member folder: {member}/周报.", { placeholder: def.weeklyFolder, raw: true, trim: true }],
    ]],
  ];
}

const TIME_OPTS = Object.freeze({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const rowSetting = (el, name, desc, vars) => new Setting(el).setName(t(name)).setDesc(desc ? t(desc, vars) : "");
const setStatus = (el, text, state) => { if (!el) return; el.setText(text); if (state) el.dataset.state = state; else delete el.dataset.state; };

function drawReadiness(box, title, items, members, drawMeta) {
  const { div, chip, personTag } = uiMod();
  const list = div(box, "orbit-identity-readiness");
  div(list, "orbit-identity-readiness-title", title);
  for (const m of [...items.filter(i => i.ready), ...items.filter(i => !i.ready)]) {
    const row = div(list, "orbit-identity-readiness-row", undefined, { "data-ready": String(Boolean(m.ready)) });
    const head = div(row, "orbit-identity-readiness-head");
    personTag(head, m.login, members);
    chip(head, t(m.ready ? "Ready" : "Needs an update"), m.ready ? "green" : "orange");
    drawMeta(row, m);
  }
  if (!items.length) div(list, "orbit-identity-readiness-meta", t("No members yet. Teammates appear here after they join and sync."));
}

class IdentitySettingsTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }

  display() {
    this.hide();
    const { div, runBusy, teamSettings, messageOf, button, banner } = uiMod();
    const { place } = layoutMod();
    const lockable = [...BASE_LOCKABLE, ...textWidthMod().KEYS];
    const el = this.containerEl;
    el.empty();
    el.addClass("orbit-identity-settings");
    this.stateEl = div(el, "orbit-identity-settings-state", undefined, { "aria-live": "polite" });
    this.stateRevision = null;
    this.unsubscribe = this.plugin.subscribe(() => { this.renderState(); this.renderTeam(); });
    this.renderState();

    const draft = { ...this.plugin.settings, excludedFolders: [...this.plugin.settings.excludedFolders] };
    let exclusions = draft.excludedFolders.join("\n"), statusEl = null;
    this.dirty = false;
    const edited = () => { this.dirty = true; setStatus(statusEl, t("Unsaved changes."), "pending"); };
    const head = (name, desc, vars) => rowSetting(el, name, desc, vars).setHeading();
    const team = teamSettings(this.app, "orbit-identity"), locked = Boolean(team?.managed && !team.editable);
    const localKeys = new Set(Array.isArray(team?.local) ? team.local : []), lockedKey = k => locked && !localKeys.has(k);
    const lock = (k, ctrl) => { if (lockedKey(k)) ctrl.setDisabled?.(true); return ctrl; };
    if (locked) banner(el, "info", t("Team settings · managed by {maintainers}", { maintainers: (Array.isArray(team.maintainers) ? team.maintainers : []).map(l => `@${l}`).join(", ") || "—" }));

    const addRow = ([kind, key, name, desc, cfg = {}]) => {
      const s = rowSetting(el, name, desc);
      if (kind === "toggle") s.addToggle(c => lock(key, c.setValue(draft[key]).onChange(v => { draft[key] = v; edited(); })));
      else if (kind === "text") s.addText(c => lock(key, c.setValue(draft[key] || "").setPlaceholder(cfg.raw ? cfg.placeholder : t(cfg.placeholder)).onChange(v => { draft[key] = cfg.trim ? v.trim() : v; edited(); })));
      else if (kind === "slider") s.addSlider(c => lock(key, c.setLimits(cfg.min, cfg.max, 1).setValue(draft[key]).setDynamicTooltip().onChange(v => { draft[key] = v; edited(); })));
    };

    head("Identity");
    const idRow = rowSetting(el, "GitHub identity", "Read from the GitHub noreply address in this vault's Git user.email. There is no manual login, role or token.");
    button(idRow.controlEl, t("Refresh identity"), () => void this.plugin.refreshFromCommand());
    button(idRow.controlEl, t("Identity and members"), () => this.plugin.openOverview());
    button(rowSetting(el, "My alias", "The name teammates see and @-mention. Changing it keeps your Git login and earlier mentions.").controlEl, t("Edit my alias"), () => this.plugin.openMemberCard());
    rowSetting(el, "Language", "Language of the Orbit in Obsidian Team plugins and Orbit Split View. Member aliases and note content are not translated.")
      .addDropdown(c => lock("language", c.addOption("zh-CN", t("Simplified Chinese")).addOption("en", t("English")).setValue(draft.language).onChange(v => { draft.language = v; edited(); })));

    for (const [title, rows, note] of settingGroups()) {
      head(title);
      for (const r of rows) addRow(r);
      if (note) el.createEl("p", { cls: "orbit-identity-settings-note", text: t(note) });
    }

    head("New members");
    const guide = rowSetting(el, "Getting started", "The guide and the tour that a new member sees on the first start; open them again here at any time.");
    button(guide.controlEl, t("Open the guide"), () => { this.app.setting?.close?.(); this.plugin.guide?.open(); }, { hook: "open-guide" });
    button(guide.controlEl, t("Show me around"), () => { this.app.setting?.close?.(); this.plugin.guide?.startTour(); }, { hook: "start-tour" });
    addRow([
      "text", "guidePage", "Full guide page",
      "The vault note that “Full guide” in the getting started guide opens, for example 知识与指南/使用说明.md. Empty: no link.",
      { placeholder: "知识与指南/使用说明.md", raw: true, trim: true },
    ]);

    head("Privacy");
    rowSetting(
      el, "Additional excluded folders",
      "One vault-relative folder per line, not case-sensitive. Orbit Identity never creates, attributes or relabels notes in these folders or below them. Obsidian's excluded files are honored too.",
    )
      .addTextArea(c => {
        c.setValue(exclusions).setPlaceholder(t("Personal\nResearch/Restricted")).onChange(v => { exclusions = v; edited(); });
        c.inputEl.rows = 4;
        lock("excludedFolders", c);
      });

    const save = rowSetting(
      el, "Save settings",
      "Saved in this plugin's data.json, never in the collaboration journal. Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own.",
    );
    const saveBtn = button(save.controlEl, t("Save"), () => {
      setStatus(statusEl, "");
      void runBusy(saveBtn, async () => {
        try {
          draft.excludedFolders = exclusions.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
          await this.plugin.savePreferences(draft);
          if (!this.plugin.disposed) { this.saved = true; this.display(); }
        } catch (err) {
          setStatus(statusEl, messageOf(err), "error");
        }
      });
    }, { primary: true, hook: "save" });
    saveBtn.disabled = lockable.every(lockedKey);
    statusEl = this.saveStatusEl = div(save.infoEl, "orbit-identity-settings-status", undefined, { role: "status", "aria-live": "polite" });
    if (this.saved) { setStatus(statusEl, t("Settings saved."), "saved"); this.saved = false; }

    head(
      "Team decisions",
      this.plugin.getActor()
        ? "Shared with every member through {path}, and saved at once."
        : "Shared with every member through {path}. Refresh your GitHub identity to change them.",
      { path: place("team") },
    );
    this.teamEl = div(el, "orbit-identity-team");
    this.teamRevision = null;
    this.teamConfirm = 0;
    this.teamRef = this.app.workspace.on("orbit-team:changed", () => this.renderTeam());
    this.renderTeam();

    head("Store layout", "Where Orbit keeps the team's shared records. Shared with every member through the vault.");
    this.storeEl = div(el, "orbit-identity-store");
    this.storeRevision = null;
    this.storeConfirm = false;
    this.storeRefs = ["orbit-store:changed", "orbit-team:changed"].map(ev => this.app.workspace.on(ev, () => this.renderStore()));
    this.renderStore();

    head(
      "Owners and permissions",
      "Who is in charge of which folders, from {path}. A guard in the interface, not confidentiality: every member's device holds the whole vault.",
      { path: this.plugin.access?.file || "access.json" },
    );
    const maintainer = this.plugin.isAdmin(this.plugin.getActor()), rules = Object.keys(this.plugin.access?.rules?.() || {}).length;
    rowSetting(
      el, "Enforce the rules",
      "Off: notes show who is in charge and a notice, nothing is locked. On: members who may not edit a note get it read-only, Orbit Split View refuses to create, move, rename or delete there, Orbit Sync holds such a change on their device instead of sharing it, and such a page cannot be published to a repository. {count} rule(s) are set.",
      { count: rules },
    )
      .addToggle(c => c.setValue(Boolean(this.plugin.access?.enforce?.())).setDisabled(!maintainer).onChange(v => void this.plugin.access.setEnforce(v).catch(err => { this.plugin.notifyError(err); c.setValue(!v); })));
    el.createEl("p", {
      cls: "orbit-identity-settings-footnote",
      text: t("The journal refreshes when its store files change, when Orbit Sync pulls and when Git updates; a full check every minute covers the rest and pauses while the window is hidden. A window focus rereads the Git identity only when its configuration changed. Orbit never commits, pulls or pushes. Board's folder control sets which folders are scanned."),
    });
  }

  settingsChanged() {
    if (!this.containerEl?.isConnected || !this.saveStatusEl) return;
    if (!this.dirty) { this.display(); return; }
    setStatus(this.saveStatusEl, t("The team settings changed meanwhile. Reopen the settings to see them, or save to keep your draft."), "pending");
  }

  renderTeam() {
    const { plugin } = this, box = this.teamEl;
    if (!box || plugin.disposed) return;
    const { div, span, fmtTime, memberLabel, button, chip, banner, personTag, checkRow } = uiMod();
    const { place } = layoutMod();
    const { pickMember } = peopleMod();
    let readiness = { ready: [], waiting: [], devices: [], members: [] };
    try { readiness = plugin.readiness(); } catch {}
    const team = plugin.team(), problem = plugin.teamState?.problem || "", actor = plugin.getActor(), members = plugin.getMembers();
    const lang = plugin.settings.language, locale = lang === "en" ? "en-US" : "zh-CN", admins = plugin.admins();
    if (team.decisionFormat >= 2 || !this.teamConfirm) { this.teamConfirm = 0; this.teamChecked = false; }
    const rev = JSON.stringify([team, problem, actor, readiness, members.map(m => [m.id, m.label]), this.teamConfirm, this.teamChecked, this.teamBusy, this.teamError, this.teamNotice, locale, admins]);
    if (this.teamRevision === rev) return;
    this.teamRevision = rev;
    box.empty();
    const people = logins => {
      const names = logins.map(l => memberLabel(members, l));
      let s = names.join(", ");
      try { s = new Intl.ListFormat(locale, { type: "conjunction" }).format(names); } catch {}
      return s.replace(/([一-鿿])([A-Za-z0-9@])/g, "$1 $2").replace(/([A-Za-z0-9])([一-鿿])/g, "$1 $2");
    };
    const guard = !problem && team.tieBreaker && actor && actor !== team.tieBreaker ? team.tieBreaker : "";
    const locked = !actor || Boolean(problem || this.teamBusy || guard);
    if (problem) {
      const msg = team.tieBreaker
        ? t("The team settings in {path} are invalid, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is repaired: {error}", { path: place("team"), login: team.tieBreaker, error: problem })
        : t("The team settings in {path} are invalid, so Orbit uses the defaults (no tie-breaker, decision editing off): {error}", { path: place("team"), error: problem });
      banner(box, "warning", msg, t("Repair or remove the file, then change the settings here."));
    } else if (guard) div(box, "orbit-identity-team-guard", t("Only the tie-breaker @{login} can change the team settings.", { login: guard }));
    rowSetting(
      box, "Admins",
      admins.length
        ? "{members} may resolve, delete and restore others' comments (never change their words) and change others' tasks, documents and decisions."
        : "Nobody: Orbit Sync's team file names no maintainers.",
      { members: people(admins) },
    ).settingEl.addClass("orbit-identity-team-admins");
    const roster = Array.isArray(readiness.members)
      ? readiness.members
      : [...readiness.ready, ...readiness.waiting].map(l => ({
        login: l, ready: readiness.ready.includes(l),
        devices: readiness.devices.filter(d => d.login === l).map(d => ({ ...d, recordedAt: d.at })),
      }));
    const breaker = rowSetting(box, "Tie-breaker", "Breaks ties in single-choice votes, also on other members' votes. With nobody chosen, each vote's owner breaks its ties.");
    breaker.settingEl.addClass("orbit-identity-team-breaker");
    div(breaker.descEl, "orbit-identity-team-warning", t("When you change the tie-breaker, the ties the previous tie-breaker broke no longer count: the new tie-breaker breaks them again."));
    const cur = div(breaker.controlEl, "orbit-identity-team-current");
    if (team.tieBreaker) personTag(cur, team.tieBreaker, members, { remove: locked ? null : () => void this.saveTeam({ tieBreaker: "" }).catch(() => {}) });
    else span(cur, "orbit-identity-team-none", t("Not chosen"));
    button(breaker.controlEl, t(team.tieBreaker ? "Change tie-breaker" : "Choose tie-breaker"), () => pickMember(this.app, l => this.saveTeam({ tieBreaker: l }))).disabled = locked;
    const format = new Setting(box).setName(t("Decision format 2 (editing and links)"));
    format.settingEl.addClass("orbit-identity-team-format");
    if (team.decisionFormat >= 2) {
      format.setDesc(t(
        "On since {date}, switched on by {name}. Owners edit their votes in place, decisions link tasks, pages and other decisions, and the tie-breaker breaks ties on other members' votes.",
        { date: fmtTime(team.decisionFormatAt, lang, TIME_OPTS), name: memberLabel(members, team.decisionFormatBy) },
      ));
      chip(format.controlEl, t("On"), "green", "check");
    } else {
      format.setDesc(t(
        "Lets owners edit their votes in place (question, options, rules, voters and deadline) and link decisions to tasks, pages and other decisions, and lets the tie-breaker break ties on other members' votes. Once on, it stays on.",
      ));
      const onBtn = button(format.controlEl, t("Turn on"), () => {
        Object.assign(this, { teamConfirm: 1, teamChecked: false, teamError: "", teamNotice: "", teamFocus: true });
        this.renderTeam();
      });
      onBtn.disabled = locked || !roster.length || this.teamConfirm > 0;
      onBtn.setAttribute("aria-expanded", String(this.teamConfirm > 0));
    }
    drawReadiness(box, t("Members' Orbit builds"), roster, members, (row, m) => {
      const devs = (m.devices || []).filter(d => d.decisionFormat >= 2);
      if (!devs.length) div(row, "orbit-identity-readiness-meta", t("No device runs a build that reads format 2 yet."));
      for (const d of devs) div(row, "orbit-identity-readiness-meta", `${d.build} · ${t("Recorded with this build")} ${fmtTime(d.recordedAt, lang, TIME_OPTS)}`.trim());
    });
    if (this.teamConfirm && team.decisionFormat < 2) {
      const panel = div(box, "orbit-identity-team-confirm"), waiting = people(readiness.waiting);
      let btnLabel = "Turn on", run = () => void this.saveTeam({ decisionFormat: 2 }).catch(() => {}), tone = "primary", last = true;
      if (this.teamConfirm === 1 && readiness.waiting.length) {
        banner(
          panel, "warning",
          t("{members} still run an older Orbit build. Until they update, their Orbit stops syncing the shared log: it shows an error and cannot comment, vote or change tasks and decisions.", { members: waiting }),
          t("Ask them to update Orbit first; each name leaves this list once its device runs the new build."),
        );
        btnLabel = "Turn on anyway"; tone = ""; last = false; run = () => { this.teamConfirm = 2; this.teamFocus = true; this.renderTeam(); };
      } else if (this.teamConfirm === 1) {
        banner(
          panel, "info",
          t("Every member has at least one device on a build that reads decision format 2. Any other device still on an older build stops syncing the shared log until it updates. Once on, it cannot be switched off."),
        );
      } else {
        banner(panel, "error", t("Turn on decision format 2 before {members} update? Their Orbit stops syncing the shared log until they do.", { members: waiting }));
        btnLabel = "Turn on now"; tone = "danger"; run = () => void this.saveTeam({ decisionFormat: 2, force: true }).catch(() => {});
      }
      let go = null, tick = null;
      if (last) {
        div(panel, "orbit-identity-team-several", t("Check with every member that each device they use Orbit on runs the new build: {members}.", { members: people(roster.map(m => m.login)) }));
        tick = checkRow(panel, t("I checked with every member that each of their devices runs the new build."), this.teamChecked, v => {
          this.teamChecked = v;
          if (go) go.disabled = locked || !v;
        }, { cls: "orbit-identity-team-check", disabled: locked });
      }
      const actions = div(panel, "orbit-identity-team-actions");
      button(actions, t("Cancel"), () => { this.teamConfirm = 0; this.renderTeam(); }, { quiet: true }).disabled = Boolean(this.teamBusy);
      go = button(actions, t(btnLabel), run, { primary: tone === "primary" || tone === "danger", danger: tone === "danger" });
      go.disabled = locked || (last && !this.teamChecked);
      (tick || go).dataset.teamFocus = "true";
    }
    const status = div(box, "orbit-identity-settings-status", undefined, { role: "status", "aria-live": "polite" });
    if (this.teamError) setStatus(status, this.teamError, "error");
    else if (this.teamNotice) setStatus(status, this.teamNotice, "saved");
    if (this.teamFocus) { this.teamFocus = false; box.querySelector("[data-team-focus]")?.focus(); }
  }

  renderStore() {
    const { plugin } = this, box = this.storeEl;
    if (!box || plugin.disposed) return;
    const { div, fmtTime, messageOf, memberLabel, button, chip, banner } = uiMod();
    const { LEGACY_ROOT, rootOf } = layoutMod();
    const gen = this.storeGeneration = (this.storeGeneration || 0) + 1;
    void plugin.storeStatus().then(st => {
      if (gen !== this.storeGeneration || !box.isConnected) return;
      const members = plugin.getMembers(), actor = plugin.getActor(), lang = plugin.settings.language;
      const rev = JSON.stringify([st, actor, this.storeConfirm, this.storeBusy, lang]);
      if (this.storeRevision === rev) return;
      this.storeRevision = rev;
      box.empty();
      const cur = new Setting(box).setName(t("Store layout"));
      if (st.layout === 2) {
        cur.setDesc(st.movedBy
          ? t(
            "The shared records are in {path} at the vault root, grouped into team, records, log, state and reports. Moved by {name} on {date}.",
            { path: `${rootOf(2)}/`, name: memberLabel(members, st.movedBy), date: fmtTime(st.movedAt, lang, TIME_OPTS) },
          )
          : t("The shared records are in {path} at the vault root, grouped into team, records, log, state and reports.", { path: `${rootOf(2)}/` }));
        chip(cur.controlEl, t("Layout 2"), "green", "check");
        if (st.legacy) {
          banner(
            box, "info",
            t("{count} file(s) that older Orbit builds wrote are still in {path}.", { count: st.legacy, path: `${LEGACY_ROOT}/` }),
            t("Orbit moves them into place on its own; a file that differs from its copy stays for review."),
          );
        }
      } else {
        cur.setDesc(t(
          "The shared records are in {path}. Orbit Collab 0.0.6 can move them to {target} at the vault root, grouped by kind, once every member runs 0.0.6 or later. Older builds read only {path}.",
          { path: `${LEGACY_ROOT}/`, target: `${rootOf(2)}/` },
        ));
        chip(cur.controlEl, t("Layout 1"), "gray");
      }
      if (st.moving) banner(box, "info", st.progress?.total ? t("Moving Orbit's shared records: {done} of {total} files…", st.progress) : t("Pausing Orbit Sync before the move…"));
      if (st.unfinished && !st.moving) {
        banner(
          box, "warning",
          t("A store move stopped before it finished, so Orbit Sync stays paused on the tie-breaker's device."),
          t("The tie-breaker moves the store again to finish it."),
        );
      }
      if (st.error && !st.moving) banner(box, "error", st.error);
      for (const [list, msg, fmt] of [
        [st.last?.kept, "{count} file(s) kept both copies because of a name clash:", i => `${i.path} → ${i.target}`],
        [st.last?.unresolved, "{count} link(s) in moved notes point to no file and stay as they were:", i => `${i.path}: ${i.link}`],
      ]) {
        if (!list?.length) continue;
        const body = banner(box, "warning", t(msg, { count: list.length }));
        for (const item of list.slice(0, 10)) div(body, "orbit-identity-banner-fix", fmt(item));
      }
      if (st.layout === 1) {
        drawReadiness(box, t("Members ready for layout 2"), st.members, members, (row, m) => {
          div(row, "orbit-identity-readiness-meta", m.builds.length ? m.builds.join(" · ") : t("No device has recorded its build yet."));
          for (const d of m.waiting || []) div(row, "orbit-identity-readiness-meta", t("Device {device} still runs {build}.", { device: d.device, build: d.build }));
        });
        const breaker = st.tieBreaker, allowed = actor && breaker && actor === breaker;
        const move = rowSetting(box, "Move the store", !breaker ? "Choose the team's tie-breaker first: only the tie-breaker moves the store."
          : allowed ? "Pauses Orbit Sync, moves every file into {target} as one commit, then resumes the sync. Every member's Orbit switches after their next sync."
            : "Only the tie-breaker @{login} can move the store.", { target: `${rootOf(2)}/`, login: breaker });
        const run = force => {
          this.storeBusy = true;
          this.storeConfirm = false;
          this.renderStore();
          void plugin.migrateStore(force ? { force: true } : {}).catch(() => {}).finally(() => {
            this.storeBusy = false;
            this.storeRevision = null;
            this.renderStore();
          });
        };
        if (this.storeConfirm && st.waiting.length) {
          banner(
            box, "warning",
            t("{members} still run an older Orbit build, which reads only {path}. Until they update, their Orbit shows none of the moved records and writes new ones into the old folder.", { members: st.waiting.map(l => memberLabel(members, l)).join(", "), path: `${LEGACY_ROOT}/` }),
            t("Ask them to update Orbit first; each name turns ready once its device runs 0.0.6."),
          );
          button(move.controlEl, t("Cancel"), () => { this.storeConfirm = false; this.renderStore(); }, { quiet: true });
          button(move.controlEl, t("Move anyway"), () => run(true), { primary: true, danger: true }).disabled = Boolean(this.storeBusy);
        } else {
          button(move.controlEl, t(st.unfinished ? "Finish the move" : "Move the store"), () => {
            if (st.waiting.length) { this.storeConfirm = true; this.renderStore(); } else run(false);
          }, { primary: true }).disabled = !allowed || st.moving || Boolean(this.storeBusy);
        }
      }
    }).catch(err => {
      if (plugin.disposed || gen !== this.storeGeneration || !box.isConnected) return;
      this.storeRevision = null;
      box.empty();
      banner(box, "error", messageOf(err));
    });
  }

  async saveTeam(patch) {
    Object.assign(this, { teamBusy: true, teamError: "", teamNotice: "" });
    this.renderTeam();
    try {
      await this.plugin.setTeam(patch);
      this.teamConfirm = 0;
      this.teamNotice = t(Object.hasOwn(patch, "decisionFormat") ? "Decision format 2 is on for the team." : "Saved for the team.");
    } catch (err) {
      this.teamError = uiMod().messageOf(err);
      throw err;
    } finally {
      this.teamBusy = false;
      this.renderTeam();
    }
  }

  renderState() {
    const { plugin } = this, actor = plugin.getActor(), problems = plugin.problems();
    const { memberLabel, banner } = uiMod();
    const label = memberLabel(plugin.getMembers(), actor), rev = JSON.stringify([actor, label, problems]);
    if (!this.stateEl || this.stateRevision === rev) return;
    this.stateRevision = rev;
    this.stateEl.empty();
    if (problems.length) banner(this.stateEl, "error", t("Needs attention: {errors}", { errors: problems.join(" ") }), t("Open Identity and members to review the problem and refresh."));
    else if (actor) banner(this.stateEl, "success", t("Current identity: {name} · @{login}", { name: label, login: actor }));
    else banner(this.stateEl, "warning", t("No GitHub noreply identity yet."), t("Set this vault's Git user.email to your GitHub noreply address, then refresh."));
  }

  hide() {
    this.saveStatusEl = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const ref of [this.teamRef, ...(this.storeRefs || [])]) if (ref) this.app.workspace.offref(ref);
    this.teamRef = null;
    this.storeRefs = [];
  }
}

module.exports = { IdentitySettingsTab };
