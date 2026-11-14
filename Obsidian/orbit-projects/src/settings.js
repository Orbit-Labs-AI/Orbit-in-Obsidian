"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
const { DEFAULT_BASE, normalizeBase, isGitHubCom, loopbackHttpAllowed } = require("./github");
const { confirmApiHost } = require("./auth");
// Shared data.json keeps { source, openIn, lastProject } without `apiBase`. `apiBase` is strictly local to this device
// (saved via app.saveLocalStorage under API_BASE_STORAGE_KEY) so another member or synced data.json cannot redirect tokens (V3-21).
const API_BASE_STORAGE_KEY = "orbit-projects:apiBase";
const DEFAULT_SETTINGS = Object.freeze({ apiBase: DEFAULT_BASE, source: "", openIn: "tab", lastProject: "" });
const SOURCES = ["", "token", "gh", "git"], OPEN_IN = ["tab", "right"];
// Each missing or invalid value falls back to its default; unknown keys and external data.apiBase are dropped.
function settingsFrom(data, localApiBase = "") {
  const source = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const allowLoopbackHttp = loopbackHttpAllowed();
  return {
    apiBase: normalizeBase(localApiBase, { allowLoopbackHttp }) || DEFAULT_SETTINGS.apiBase,
    source: SOURCES.includes(source.source) ? source.source : DEFAULT_SETTINGS.source,
    openIn: OPEN_IN.includes(source.openIn) ? source.openIn : DEFAULT_SETTINGS.openIn,
    lastProject: typeof source.lastProject === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(source.lastProject) ? source.lastProject : DEFAULT_SETTINGS.lastProject,
  };
}
function sharedSettingsOf(settings) {
  return {
    source: SOURCES.includes(settings?.source) ? settings.source : DEFAULT_SETTINGS.source,
    openIn: OPEN_IN.includes(settings?.openIn) ? settings.openIn : DEFAULT_SETTINGS.openIn,
    lastProject: typeof settings?.lastProject === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(settings.lastProject) ? settings.lastProject : DEFAULT_SETTINGS.lastProject,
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
  const kit = require("../../orbit-core/collab/ui-kit");
  const action = (setting, options) => kit.button(setting.controlEl, options);
  class ProjectsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, settings = plugin.settings;
      el.replaceChildren(); el.classList.add("orbit-projects-settings");
      // Connection: this device's own choice.
      const state = plugin.connection.state(), problem = plugin.connection.problem();
      const connection = new Setting(el).setName(t("GitHub connection"));
      if (state.connected) connection.setDesc(t("Connected as @{login} through {source}.", { login: state.login, source: t(SOURCE_LABELS[state.source]) }));
      else if (settings.source) connection.setDesc(problem?.message || t("Connects through {source} when the projects view opens.", { source: t(SOURCE_LABELS[settings.source]) }));
      else connection.setDesc(t("Not connected. Nothing is read from GitHub until you connect."));
      if (settings.source) action(connection, { label: t("Disconnect"), onClick: async () => { await plugin.disconnect(); this.display(); } });
      action(connection, { label: t("Connect GitHub…"), variant: "primary", onClick: () => plugin.openConnect() });
      // Device-local GitHub API address (never pushed via team settings; custom hosts require explicit confirmation).
      new Setting(el).setName(t("GitHub API address"))
        .setDesc(t("{base} for github.com. A GitHub Enterprise server needs its own address and a pasted token. Stored locally on this device.", { base: DEFAULT_BASE }))
        .addText(text => {
          text.setValue(settings.apiBase); text.inputEl.dataset.field = "apiBase";
          text.inputEl.addEventListener("change", () => {
            void (async () => {
              const base = normalizeBase(text.getValue(), { allowLoopbackHttp: loopbackHttpAllowed() });
              if (!base) { text.setValue(plugin.settings.apiBase); new Notice(t("The GitHub API address is not valid.")); return; }
              if (base === plugin.settings.apiBase) { text.setValue(base); return; }
              if (!isGitHubCom(base) && !(await confirmApiHost(plugin.app, base))) {
                text.setValue(plugin.settings.apiBase);
                return;
              }
              await plugin.updateSettings({ apiBase: base });
              this.display();
            })();
          });
        });
      new Setting(el).setName(t("Open the projects view in"))
        .addDropdown(dropdown => dropdown.addOption("tab", t("A tab")).addOption("right", t("The right sidebar")).setValue(settings.openIn).onChange(value => { void plugin.updateSettings({ openIn: value }); }));
      action(new Setting(el).setName(t("Clear the GitHub cache")).setDesc(t("Lists and items from GitHub are kept on this device only. Clearing them loads everything again.")),
        { label: t("Clear"), onClick: async () => { await plugin.clearCache(); new Notice(t("The GitHub cache is cleared.")); } });
      this.projectsSection(el);
    }
    // The bindings: everyone sees them; maintainers (or standalone device owners) add and remove them.
    projectsSection(el) {
      new Setting(el).setName(t("Projects")).setHeading();
      const pending = Boolean(plugin.identityPending?.());
      const maintainer = !pending && plugin.isMaintainer(), projects = plugin.projects();
      if (plugin.bindingsProblem) el.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": "error" }, text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
      if (!projects.length) el.createEl("p", { cls: "setting-item-description", text: t("No project folder is bound to a repository yet.") });
      for (const project of projects) {
        const row = new Setting(el).setName(project.name).setDesc(`${project.folder} → ${project.repo}${project.docs ? ` · ${project.docs}` : ""}${project.broken ? ` · ${t("The folder does not exist.")}` : ""}`);
        if (project.broken) row.settingEl.classList.add("is-broken");
        if (maintainer) action(row, { icon: "trash-2", variant: "quiet danger", tooltip: t("Remove"), onClick: () => this.save(projects.filter(item => item.id !== project.id)) });
      }
      if (pending) { el.createEl("p", { cls: "setting-item-description", text: t("Waiting for Orbit Identity before editing team bindings.") }); return; }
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

module.exports = { API_BASE_STORAGE_KEY, DEFAULT_SETTINGS, settingsFrom, sharedSettingsOf, teamSettings, addSettingsTab };
