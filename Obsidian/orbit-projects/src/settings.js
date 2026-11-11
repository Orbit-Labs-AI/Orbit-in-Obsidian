"use strict";
const { t } = require("../../orbit-collab-core/i18n");
const { DEFAULT_BASE, normalizeBase } = require("./github");
// data.json: { apiBase, source, openIn, lastProject }. apiBase is the only team setting (TeamHub's sync.json keeps
// source, openIn and lastProject local); `source` is how this device connects ("token", "gh", "git" or "" before the
// first connection), never the token itself.
const DEFAULT_SETTINGS = Object.freeze({ apiBase: DEFAULT_BASE, source: "", openIn: "tab", lastProject: "" });
const SOURCES = ["", "token", "gh", "git"], OPEN_IN = ["tab", "right"];
// Each missing or invalid value falls back to its default; unknown keys are dropped.
function settingsFrom(data) {
  const source = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  return {
    apiBase: normalizeBase(source.apiBase) || DEFAULT_SETTINGS.apiBase,
    source: SOURCES.includes(source.source) ? source.source : DEFAULT_SETTINGS.source,
    openIn: OPEN_IN.includes(source.openIn) ? source.openIn : DEFAULT_SETTINGS.openIn,
    lastProject: typeof source.lastProject === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(source.lastProject) ? source.lastProject : DEFAULT_SETTINGS.lastProject,
  };
}
// Orbit Sync's view of this plugin's team settings ({ managed, editable, maintainers, local }), or null without it.
function teamSettings(app) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.("orbit-projects"); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}
const SOURCE_LABELS = { token: "a pasted token", gh: "the GitHub CLI", git: "the Git credential" };

function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting, Notice } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  // The tab's buttons are the UI kit's (ui-kit.js), placed in each setting's control area.
  const kit = require("../../orbit-collab-core/ui-kit");
  const action = (setting, options) => kit.button(setting.controlEl, options);
  class ProjectsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, settings = plugin.settings;
      el.replaceChildren(); el.classList.add("orbit-projects-settings");
      const team = teamSettings(plugin.app), locked = Boolean(team?.managed && !team.editable);
      // Connection: this device's own choice.
      const state = plugin.connection.state(), problem = plugin.connection.problem();
      const connection = new Setting(el).setName(t("GitHub connection"));
      if (state.connected) connection.setDesc(t("Connected as @{login} through {source}.", { login: state.login, source: t(SOURCE_LABELS[state.source]) }));
      else if (settings.source) connection.setDesc(problem?.message || t("Connects through {source} when the projects view opens.", { source: t(SOURCE_LABELS[settings.source]) }));
      else connection.setDesc(t("Not connected. Nothing is read from GitHub until you connect."));
      if (settings.source) action(connection, { label: t("Disconnect"), onClick: async () => { await plugin.disconnect(); this.display(); } });
      action(connection, { label: t("Connect GitHub…"), variant: "primary", onClick: () => plugin.openConnect() });
      // The team's API address: the maintainers' value applies to every member.
      new Setting(el).setName(t("GitHub API address"))
        .setDesc(t("{base} for github.com. A GitHub Enterprise server needs its own address and a pasted token.", { base: DEFAULT_BASE }))
        .addText(text => {
          text.setValue(settings.apiBase).setDisabled(locked); text.inputEl.dataset.field = "apiBase";
          text.inputEl.addEventListener("change", () => {
            const base = normalizeBase(text.getValue());
            if (base) void plugin.updateSettings({ apiBase: base }); else { text.setValue(plugin.settings.apiBase); new Notice(t("The GitHub API address is not valid.")); }
          });
        });
      if (locked) el.createEl("p", { cls: "setting-item-description", text: t("Team settings · managed by {maintainers}", { maintainers: (team.maintainers || []).map(login => `@${login}`).join(", ") || "—" }) });
      new Setting(el).setName(t("Open the projects view in"))
        .addDropdown(dropdown => dropdown.addOption("tab", t("A tab")).addOption("right", t("The right sidebar")).setValue(settings.openIn).onChange(value => { void plugin.updateSettings({ openIn: value }); }));
      action(new Setting(el).setName(t("Clear the GitHub cache")).setDesc(t("Lists and items from GitHub are kept on this device only. Clearing them loads everything again.")),
        { label: t("Clear"), onClick: async () => { await plugin.clearCache(); new Notice(t("The GitHub cache is cleared.")); } });
      this.projectsSection(el);
    }
    // The bindings: everyone sees them; maintainers add and remove them.
    projectsSection(el) {
      new Setting(el).setName(t("Projects")).setHeading();
      const maintainer = plugin.isMaintainer(), projects = plugin.projects();
      if (plugin.bindingsProblem) el.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": "error" }, text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
      if (!projects.length) el.createEl("p", { cls: "setting-item-description", text: t("No project folder is bound to a repository yet.") });
      for (const project of projects) {
        const row = new Setting(el).setName(project.name).setDesc(`${project.folder} → ${project.repo}${project.docs ? ` · ${project.docs}` : ""}${project.broken ? ` · ${t("The folder does not exist.")}` : ""}`);
        if (project.broken) row.settingEl.classList.add("is-broken");
        if (maintainer) action(row, { icon: "trash-2", variant: "quiet danger", tooltip: t("Remove"), onClick: () => this.save(projects.filter(item => item.id !== project.id)) });
      }
      if (!maintainer) { el.createEl("p", { cls: "setting-item-description", text: t("Only maintainers bind project folders.") }); return; }
      const draft = { id: "", name: "", folder: "", repo: "", docs: "" };
      const add = new Setting(el).setName(t("Bind a folder")).setDesc(t("Id (lowercase letters, digits and hyphens), name, vault folder, repository as owner/name, and optionally the repository folder for published pages."));
      // An empty folder for published pages means docs/human/<language>/ by each page's language.
      for (const [key, placeholder] of [["id", "orbit"], ["name", t("Name")], ["folder", t("Vault folder")], ["repo", "owner/name"], ["docs", t("docs/human/<language>")]]) add.addText(text => { text.inputEl.dataset.field = key; text.setPlaceholder(placeholder).onChange(value => { draft[key] = value.trim(); }); });
      action(add, { label: t("Add"), onClick: () => this.save([...projects, { ...draft, docs: draft.docs || undefined }]) });
    }
    async save(list) {
      const projects = {};
      for (const { id, name, folder, repo, docs } of list) projects[id] = { name, folder, repo, ...(docs ? { docs } : {}) };
      try { await plugin.setProjects(projects); this.display(); }
      catch (error) { new Notice(error?.message || String(error)); }
    }
  }
  const tab = new ProjectsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}

module.exports = { DEFAULT_SETTINGS, settingsFrom, teamSettings, addSettingsTab };
