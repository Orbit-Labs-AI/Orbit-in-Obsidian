"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
const { DEFAULT_BASE, normalizeBase, isGitHubCom, loopbackHttpAllowed } = require("./github");
const { confirmApiHost } = require("./auth");
const bindings = require("./bindings");

// `apiBase` and per-member preferences (`source`, `openIn`, `lastProject`, `expectedLogin`, `disconnected`) are persisted
// locally per device/actor so synced or external data.json updates never redirect tokens or cross-contaminate accounts.
const API_BASE_STORAGE_KEY = "orbit-projects:apiBase";
const DEVICE_STORAGE_PREFIX = "orbit-projects:device:";
const DEFAULT_SETTINGS = Object.freeze({ apiBase: DEFAULT_BASE, source: "", openIn: "tab", lastProject: "" });
const SOURCES = ["", "auto", "token", "gh", "git"], OPEN_IN = ["tab", "right"];

function deviceStorageKey(actor = "") {
  const clean = String(actor || "").trim().toLowerCase();
  return `${DEVICE_STORAGE_PREFIX}${clean || "default"}`;
}

function parseDevicePrefs(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out = {};
    if (SOURCES.includes(parsed.source)) out.source = parsed.source;
    if (OPEN_IN.includes(parsed.openIn)) out.openIn = parsed.openIn;
    if (typeof parsed.lastProject === "string" && (parsed.lastProject === "" || /^[a-z0-9][a-z0-9-]{0,39}$/.test(parsed.lastProject))) {
      out.lastProject = parsed.lastProject;
    }
    if (typeof parsed.expectedLogin === "string") out.expectedLogin = parsed.expectedLogin.trim().toLowerCase();
    if (typeof parsed.disconnected === "boolean") out.disconnected = parsed.disconnected;
    return out;
  } catch { return null; }
}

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

function sourceLabelOf(source, resolvedSource = "") {
  if (source === "auto") {
    if (resolvedSource === "gh") return t("automatic GitHub identity (GitHub CLI)");
    if (resolvedSource === "git") return t("automatic GitHub identity (Git credential)");
    if (resolvedSource === "token") return t("automatic GitHub identity (saved token)");
    return t("automatic GitHub identity");
  }
  if (source === "gh") return t("the GitHub CLI");
  if (source === "git") return t("the Git credential");
  return t("a pasted token");
}

function listSafeVaultFolders(app) {
  try {
    const { TFolder } = require("obsidian");
    const root = app?.vault?.getRoot?.();
    if (!root || !(root instanceof TFolder)) return [];
    const out = [];
    const walk = (folder, depth) => {
      if (depth > 3 || out.length >= 200) return;
      for (const child of folder.children || []) {
        if (!(child instanceof TFolder)) continue;
        if (!bindings.safeFolder(child.path)) continue;
        out.push(child.path);
        walk(child, depth + 1);
      }
    };
    walk(root, 1);
    return out.sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

// Modal for creating, editing, or deleting a folder-to-repository binding (maintainers only).
function openBindDialog(plugin, { existing = null, folder = "", onSaved = null } = {}) {
  const { Modal, Notice, Setting } = require("obsidian");
  if (!plugin.isMaintainer()) {
    new Notice(t("Only maintainers bind project folders."));
    return null;
  }
  const kit = require("../../orbit-core/collab/ui-kit");
  const currentProjects = {};
  for (const item of plugin.projects()) {
    const { id, broken, ...rest } = item;
    if (!existing || id !== existing.id) currentProjects[id] = rest;
  }

  const initialFolder = String(existing?.folder ?? folder ?? "").trim();
  const initialRepo = String(existing?.repo ?? "").trim();
  const initialName = String(existing?.name ?? (initialFolder ? initialFolder.split("/").pop() : "")).trim();
  const initialId = String(existing?.id ?? (initialFolder ? bindings.suggestId(initialFolder, currentProjects, initialRepo) : "")).trim();
  const initialDocs = String(existing?.docs ?? "").trim();

  class BindProjectModal extends Modal {
    onOpen() {
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-bind");
      this.titleEl.setText(existing ? t("Edit repository binding") : t("Bind GitHub repository"));
      const el = this.contentEl;
      el.createEl("p", {
        cls: "setting-item-description",
        text: t("Bind a vault folder to a GitHub repository so team members can review pull requests, track issues, and publish pages as pull requests."),
      });

      const draft = {
        folder: initialFolder,
        repo: initialRepo,
        name: initialName,
        id: initialId,
        docs: initialDocs,
      };
      let nameEdited = Boolean(existing?.name);
      let idEdited = Boolean(existing?.id);
      let nameCtrl = null, idCtrl = null;
      const status = el.createDiv({ cls: "orbit-projects-connect-status" });
      const clearError = () => { status.textContent = ""; status.removeAttribute("data-tone"); };

      const syncDerived = () => {
        const cleanFolder = draft.folder.trim().replace(/^\/+|\/+$/g, "");
        const cleanRepo = bindings.normalizeRepoInput(draft.repo);
        if (!nameEdited && nameCtrl) {
          const derivedName = (cleanFolder.split("/").filter(Boolean).pop() || cleanRepo.split("/").pop() || "").slice(0, 60);
          draft.name = derivedName;
          nameCtrl.setValue(derivedName);
        }
        if (!idEdited && idCtrl) {
          const derivedId = (cleanFolder || cleanRepo) ? bindings.suggestId(cleanFolder || draft.name, currentProjects, cleanRepo) : "";
          draft.id = derivedId;
          idCtrl.setValue(derivedId);
        }
      };

      const folderFolders = listSafeVaultFolders(plugin.app);
      const datalistId = "orbit-projects-folder-suggestions";
      if (folderFolders.length) {
        const dl = el.createEl("datalist", { attr: { id: datalistId } });
        for (const p of folderFolders) dl.createEl("option", { attr: { value: p } });
      }

      new Setting(el)
        .setName(t("Vault folder"))
        .setDesc(t("Relative folder path in the vault (outside Archive and Collaboration)."))
        .addText(text => {
          text.inputEl.dataset.field = "folder";
          if (folderFolders.length) text.inputEl.setAttribute("list", datalistId);
          text.setPlaceholder("产品与研发/Orbit").setValue(draft.folder).onChange(value => {
            draft.folder = value;
            clearError();
            syncDerived();
          });
        });

      new Setting(el)
        .setName(t("GitHub repository"))
        .setDesc(t("Repository as owner/name (or paste its GitHub URL)."))
        .addText(text => {
          text.inputEl.dataset.field = "repo";
          text.setPlaceholder("Orbit-Labs-AI/Orbit").setValue(draft.repo).onChange(value => {
            draft.repo = value;
            clearError();
            syncDerived();
          });
        });

      new Setting(el)
        .setName(t("Name"))
        .setDesc(t("Display name in the project switcher."))
        .addText(text => {
          nameCtrl = text;
          text.inputEl.dataset.field = "name";
          text.setPlaceholder("Orbit").setValue(draft.name).onChange(value => {
            nameEdited = Boolean(value.trim());
            draft.name = value;
            clearError();
          });
        });

      new Setting(el)
        .setName(t("Project ID"))
        .setDesc(t("1 to 40 lowercase letters, digits and hyphens."))
        .addText(text => {
          idCtrl = text;
          text.inputEl.dataset.field = "id";
          text.setPlaceholder("orbit").setValue(draft.id).onChange(value => {
            idEdited = Boolean(value.trim());
            draft.id = value;
            clearError();
          });
        });

      new Setting(el)
        .setName(t("Published docs folder (optional)"))
        .setDesc(t("Leave blank to use docs/human/zh-CN/ or docs/human/en-US/ automatically by page language."))
        .addText(text => {
          text.inputEl.dataset.field = "docs";
          text.setPlaceholder(t("docs/human/<language>")).setValue(draft.docs).onChange(value => {
            draft.docs = value;
            clearError();
          });
        });

      const footer = el.createDiv({ cls: "orbit-ui-modal-footer" });
      if (existing) {
        const del = kit.button(footer, {
          label: t("Remove binding"),
          variant: "quiet danger",
          onClick: async () => {
            del.disabled = true;
            try {
              await plugin.setProjects(currentProjects);
              onSaved?.(null);
              this.close();
              new Notice(t("Project binding removed."));
            } catch (error) {
              status.textContent = error?.message || String(error);
              status.dataset.tone = "error";
              del.disabled = false;
            }
          },
        });
        del.dataset.action = "delete";
      }
      footer.createSpan({ cls: "orbit-ui-spacer" });
      kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() });
      const saveBtn = kit.button(footer, { label: existing ? t("Save") : t("Bind folder"), variant: "primary" });
      saveBtn.dataset.action = "save";
      const busy = on => {
        saveBtn.disabled = on;
        saveBtn.classList.toggle("is-loading", on);
        if (on) saveBtn.setAttribute("aria-busy", "true"); else saveBtn.removeAttribute("aria-busy");
      };
      saveBtn.addEventListener("click", async () => {
        const id = draft.id.trim().toLowerCase();
        const cleanFolder = draft.folder.trim().replace(/^\/+|\/+$/g, "");
        const cleanRepo = bindings.normalizeRepoInput(draft.repo);
        const cleanName = draft.name.trim();
        const cleanDocs = draft.docs.trim().replace(/^\/+|\/+$/g, "");
        if (Object.hasOwn(currentProjects, id)) {
          status.textContent = t("Another project already uses ID \"{id}\".", { id });
          status.dataset.tone = "error";
          return;
        }
        const nextProjects = {
          ...currentProjects,
          [id]: {
            name: cleanName,
            folder: cleanFolder,
            repo: cleanRepo,
            ...(cleanDocs ? { docs: cleanDocs } : {}),
          },
        };
        try {
          bindings.validate({ schema: bindings.SCHEMA, projects: nextProjects });
        } catch (error) {
          status.textContent = error?.message || String(error);
          status.dataset.tone = "error";
          return;
        }
        busy(true); clearError();
        try {
          await plugin.setProjects(nextProjects);
          onSaved?.(id);
          this.close();
          new Notice(existing ? t("Project binding updated.") : t("Bound {folder} to {repo}.", { folder: cleanFolder, repo: cleanRepo }));
        } catch (error) {
          status.textContent = error?.message || String(error);
          status.dataset.tone = "error";
          busy(false);
        }
      });
    }
    onClose() { this.contentEl.empty(); }
  }
  const modal = new BindProjectModal(plugin.app);
  modal.open();
  return modal;
}

function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting, Notice } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  const kit = require("../../orbit-core/collab/ui-kit");
  const action = (setting, options) => kit.button(setting.controlEl, options);
  class ProjectsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, settings = plugin.settings;
      el.replaceChildren(); el.classList.add("orbit-projects-settings");
      const state = plugin.connection.state(), problem = plugin.connection.problem(), actor = plugin.actor();
      const connection = new Setting(el).setName(t("GitHub connection"));
      if (state.connected) {
        const via = sourceLabelOf(state.source, state.resolvedSource);
        if (actor && state.login && actor.toLowerCase() !== state.login.toLowerCase()) {
          connection.setDesc(t("Connected as @{login} through {source} (vault identity: @{actor}).", { login: state.login, source: via, actor }));
        } else {
          connection.setDesc(t("Connected as @{login} through {source}.", { login: state.login, source: via }));
        }
      } else if (settings.source) {
        connection.setDesc(problem?.message || t("Connects through {source} when the projects view opens.", { source: sourceLabelOf(settings.source) }));
      } else {
        connection.setDesc(t("Not connected. Nothing is read from GitHub until you connect."));
      }
      if (settings.source || state.connected) {
        action(connection, { label: t("Disconnect"), onClick: async () => { await plugin.disconnect(); this.display(); } });
      } else if (isGitHubCom(settings.apiBase) && actor) {
        const autoBtn = action(connection, {
          label: t("Connect @{actor}", { actor }),
          variant: "primary",
          onClick: async () => {
            autoBtn.disabled = true;
            try { await plugin.connect({ source: "auto" }); this.display(); }
            catch (error) { new Notice(error?.message || String(error)); autoBtn.disabled = false; }
          },
        });
        autoBtn.dataset.action = "connect-auto";
      }
      action(connection, {
        label: t("Connect GitHub…"),
        variant: (!settings.source && !state.connected && !(isGitHubCom(settings.apiBase) && actor)) ? "primary" : "",
        onClick: () => plugin.openConnect(),
      });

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

    projectsSection(el) {
      new Setting(el).setName(t("Projects")).setHeading();
      const pending = Boolean(plugin.identityPending?.());
      const maintainer = !pending && plugin.isMaintainer(), projects = plugin.projects();
      if (plugin.bindingsProblem) el.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": "error" }, text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
      if (!projects.length) el.createEl("p", { cls: "setting-item-description", text: t("No project folder is bound to a repository yet.") });
      for (const project of projects) {
        const row = new Setting(el)
          .setName(project.name)
          .setDesc(`${project.folder} → ${project.repo}${project.docs ? ` · ${project.docs}` : ""}${project.broken ? ` · ${t("The folder does not exist.")}` : ""}`);
        row.settingEl.dataset.projectId = project.id;
        if (project.broken) row.settingEl.classList.add("is-broken");
        action(row, { icon: "git-pull-request", variant: "quiet", tooltip: t("Open project workspace"), onClick: () => { void plugin.run(() => plugin.open({ project: project.id })); } }).dataset.action = "open";
        if (maintainer) {
          action(row, { icon: "pencil", variant: "quiet", tooltip: t("Edit"), onClick: () => openBindDialog(plugin, { existing: project, onSaved: () => this.display() }) }).dataset.action = "edit";
          action(row, { icon: "trash-2", variant: "quiet danger", tooltip: t("Remove"), onClick: () => this.save(projects.filter(item => item.id !== project.id)) }).dataset.action = "remove";
        }
      }
      if (pending) { el.createEl("p", { cls: "setting-item-description", text: t("Waiting for Orbit Identity before editing team bindings.") }); return; }
      if (!maintainer) { el.createEl("p", { cls: "setting-item-description", text: t("Only maintainers bind project folders.") }); return; }
      const add = new Setting(el)
        .setName(t("Bind a folder"))
        .setDesc(t("Bind a vault folder to a GitHub repository so members can review pull requests, track issues, and publish pages."));
      const bindBtn = action(add, { label: t("Bind a folder…"), variant: "primary", onClick: () => openBindDialog(plugin, { onSaved: () => this.display() }) });
      bindBtn.dataset.action = "bind";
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

module.exports = {
  API_BASE_STORAGE_KEY,
  DEVICE_STORAGE_PREFIX,
  DEFAULT_SETTINGS,
  SOURCES,
  deviceStorageKey,
  parseDevicePrefs,
  sourceLabelOf,
  settingsFrom,
  sharedSettingsOf,
  teamSettings,
  openBindDialog,
  addSettingsTab,
};
