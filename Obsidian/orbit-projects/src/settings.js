"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
const { DEFAULT_BASE, normalizeBase, isGitHubCom, loopbackHttpAllowed } = require("./github");
const { confirmApiHost } = require("./auth");
const bindings = require("./bindings");

const API_BASE_STORAGE_KEY = "orbit-projects:apiBase";
const DEVICE_STORAGE_PREFIX = "orbit-projects:device:";
const DEFAULT_SETTINGS = Object.freeze({ apiBase: DEFAULT_BASE, source: "", openIn: "tab", lastProject: "" });
const SOURCES = ["", "auto", "token", "gh", "git"], OPEN_IN = ["tab", "right"];
const LOGIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const MAX_PROJECT_NAME_LENGTH = 60;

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
    if (typeof parsed.expectedLogin === "string") {
      const login = parsed.expectedLogin.trim().toLowerCase();
      if (login === "" || LOGIN_PATTERN.test(login)) out.expectedLogin = login;
    }
    if (typeof parsed.disconnected === "boolean") out.disconnected = parsed.disconnected;
    return out;
  } catch { return null; }
}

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

function otherProjects(plugin, exceptId = "") {
  const out = {};
  for (const { id, broken: _broken, ...rest } of plugin.projects()) if (id !== exceptId) out[id] = rest;
  return out;
}

function confirmRemoval(plugin, project, anchor) {
  const { askConfirm } = require("./confirm");
  return askConfirm(plugin.app, {
    anchor,
    owner: plugin,
    title: t("Remove the binding of {name}?", { name: project.name }),
    text: t("Members no longer see this project's pull requests and issues in Orbit Projects. The folder and its notes stay."),
    confirmLabel: t("Remove binding"),
    danger: true,
  });
}

async function removeBinding(plugin, project, anchor) {
  if (!(await confirmRemoval(plugin, project, anchor))) return false;
  await plugin.setProjects(otherProjects(plugin, project.id));
  return true;
}

function openBindDialog(plugin, { existing = null, folder = "", onSaved = null } = {}) {
  const { Notice, Setting } = require("obsidian");
  if (!plugin.isMaintainer()) {
    new Notice(t("Only maintainers bind project folders."));
    return null;
  }
  const { dialog } = require("../../orbit-core/ui/structures");
  const { runBusy } = require("../../orbit-core/ui/loading");
  const kit = require("../../orbit-core/collab/ui-kit");
  const exceptId = existing?.id || "";
  const openedWith = otherProjects(plugin, exceptId);
  const initialFolder = String(existing?.folder ?? folder ?? "").trim();
  const initialRepo = String(existing?.repo ?? "").trim();
  const draft = {
    folder: initialFolder,
    repo: initialRepo,
    name: String(existing?.name ?? (initialFolder ? initialFolder.split("/").pop() : "")).trim(),
    id: String(existing?.id ?? (initialFolder ? bindings.suggestId(initialFolder, openedWith, initialRepo) : "")).trim(),
    docs: String(existing?.docs ?? "").trim(),
  };
  let nameEdited = Boolean(existing?.name), idEdited = Boolean(existing?.id);
  let nameCtrl = null, idCtrl = null, handle = null;

  const clearStatus = () => handle?.status?.clear();
  const showError = text => { handle?.status?.set(text, { tone: "error" }); return false; };
  const syncDerived = () => {
    const cleanFolder = draft.folder.trim().replace(/^\/+|\/+$/g, "");
    const cleanRepo = bindings.normalizeRepoInput(draft.repo);
    if (!nameEdited && nameCtrl) {
      draft.name = (cleanFolder.split("/").filter(Boolean).pop() || cleanRepo.split("/").pop() || "").slice(0, MAX_PROJECT_NAME_LENGTH);
      nameCtrl.setValue(draft.name);
    }
    if (!idEdited && idCtrl) {
      draft.id = (cleanFolder || cleanRepo) ? bindings.suggestId(cleanFolder || draft.name, openedWith, cleanRepo) : "";
      idCtrl.setValue(draft.id);
    }
  };
  const textRow = (parent, { name, desc, field, placeholder, value, onChange, attach }) => new Setting(parent).setName(name).setDesc(desc).addText(text => {
    text.inputEl.dataset.field = field;
    text.setPlaceholder(placeholder).setValue(value).onChange(next => { onChange(next); clearStatus(); });
    attach?.(text);
  });

  async function save() {
    const id = draft.id.trim().toLowerCase();
    const cleanFolder = draft.folder.trim().replace(/^\/+|\/+$/g, "");
    const cleanRepo = bindings.normalizeRepoInput(draft.repo);
    const cleanDocs = draft.docs.trim().replace(/^\/+|\/+$/g, "");
    const others = otherProjects(plugin, exceptId);
    if (Object.hasOwn(others, id)) return showError(t("Another project already uses ID \"{id}\".", { id }));
    const next = { ...others, [id]: { name: draft.name.trim(), folder: cleanFolder, repo: cleanRepo, ...(cleanDocs ? { docs: cleanDocs } : {}) } };
    try { bindings.validate({ schema: bindings.SCHEMA, projects: next }); } catch (error) { return showError(error?.message || String(error)); }
    await plugin.setProjects(next);
    onSaved?.(id);
    new Notice(existing ? t("Project binding updated.") : t("Bound {folder} to {repo}.", { folder: cleanFolder, repo: cleanRepo }));
    return true;
  }

  function build(h) {
    const body = h.body;
    const folders = listSafeVaultFolders(plugin.app);
    const datalistId = "orbit-projects-folder-suggestions";
    if (folders.length) {
      const list = body.createEl("datalist", { attr: { id: datalistId } });
      for (const path of folders) list.createEl("option", { attr: { value: path } });
    }
    textRow(body, { name: t("Vault folder"), desc: t("Relative folder path in the vault (outside Archive and Collaboration)."), field: "folder", placeholder: "产品与研发/Orbit", value: draft.folder,
      onChange: value => { draft.folder = value; syncDerived(); }, attach: text => { if (folders.length) text.inputEl.setAttribute("list", datalistId); } });
    textRow(body, { name: t("GitHub repository"), desc: t("Repository as owner/name (or paste its GitHub URL)."), field: "repo", placeholder: "Orbit-Labs-AI/Orbit", value: draft.repo,
      onChange: value => { draft.repo = value; syncDerived(); } });
    textRow(body, { name: t("Name"), desc: t("Display name in the project switcher."), field: "name", placeholder: "Orbit", value: draft.name,
      onChange: value => { nameEdited = Boolean(value.trim()); draft.name = value; }, attach: text => { nameCtrl = text; } });
    textRow(body, { name: t("Project ID"), desc: t("1 to 40 lowercase letters, digits and hyphens."), field: "id", placeholder: "orbit", value: draft.id,
      onChange: value => { idEdited = Boolean(value.trim()); draft.id = value; }, attach: text => { idCtrl = text; } });
    textRow(body, { name: t("Published docs folder (optional)"), desc: t("Leave blank to use docs/human/zh-CN/ or docs/human/en-US/ automatically by page language."), field: "docs", placeholder: t("docs/human/<language>"), value: draft.docs,
      onChange: value => { draft.docs = value; } });
    h.status?.el?.classList?.add("orbit-projects-connect-status");
    if (existing && h.footer) {
      const remove = kit.button(h.footer.start, { label: t("Remove binding"), variant: "quiet danger" });
      remove.dataset.action = "delete";
      remove.addEventListener("click", () => {
        void runBusy(remove, async () => {
          if (!(await removeBinding(plugin, existing, remove))) return;
          onSaved?.(null);
          h.close();
          new Notice(t("Project binding removed."));
        }).catch(error => showError(error?.message || String(error)));
      });
    }
  }

  handle = dialog(plugin.app, {
    title: existing ? t("Edit repository binding") : t("Bind GitHub repository"),
    hero: t("Bind a vault folder to a GitHub repository so team members can review pull requests, track issues, and publish pages as pull requests."),
    size: "narrow",
    className: "orbit-projects-bind",
    cancel: true,
    primary: { label: existing ? t("Save") : t("Bind folder"), action: "save", run: () => save() },
    onOpen: build,
  });
  handle.open();
  return handle.modal;
}

function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting, Notice } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  const action = (setting, options) => require("../../orbit-core/collab/ui-kit").button(setting.controlEl, options);
  const busy = (button, task) => {
    const { runBusy } = require("../../orbit-core/ui/loading");
    return runBusy(button, task).catch(error => { new Notice(error?.message || String(error)); });
  };
  class ProjectsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, settings = plugin.settings;
      el.replaceChildren(); el.classList.add("orbit-projects-settings");
      const state = plugin.connection.state(), problem = plugin.connection.problem(), actor = plugin.actor();
      const connection = new Setting(el).setName(t("GitHub connection"));
      if (state.connected) {
        const via = sourceLabelOf(state.source, state.resolvedSource);
        require("../../orbit-core/ui/controls").chip(connection.controlEl, { text: `@${state.login}`, tone: "green", icon: "github", title: via }).dataset.role = "account";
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
        const disconnect = action(connection, { label: t("Disconnect") });
        disconnect.dataset.action = "disconnect";
        disconnect.addEventListener("click", () => { void busy(disconnect, async () => { await plugin.disconnect(); this.display(); }); });
      } else if (isGitHubCom(settings.apiBase) && actor) {
        const autoBtn = action(connection, { label: t("Connect @{actor}", { actor }), variant: "primary" });
        autoBtn.dataset.action = "connect-auto";
        autoBtn.addEventListener("click", () => { void busy(autoBtn, async () => { await plugin.connect({ source: "auto" }); this.display(); }); });
      }
      action(connection, {
        label: t("Connect GitHub…"),
        variant: (!settings.source && !state.connected && !(isGitHubCom(settings.apiBase) && actor)) ? "primary" : "",
        onClick: () => plugin.openConnect(),
      }).dataset.action = "connect";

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
      const clear = action(new Setting(el).setName(t("Clear the GitHub cache")).setDesc(t("Lists and items from GitHub are kept on this device only. Clearing them loads everything again.")), { label: t("Clear") });
      clear.dataset.action = "clear-cache";
      clear.addEventListener("click", () => { void busy(clear, async () => { await plugin.clearCache(); new Notice(t("The GitHub cache is cleared.")); }); });
      this.projectsSection(el);
    }

    projectsSection(el) {
      new Setting(el).setName(t("Projects")).setHeading();
      const pending = Boolean(plugin.identityPending());
      const maintainer = !pending && plugin.isMaintainer(), projects = plugin.projects();
      if (plugin.bindingsProblem) require("../../orbit-core/ui/controls").banner(el, { tone: "error", text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
      if (!projects.length) el.createEl("p", { cls: "setting-item-description", text: t("No project folder is bound to a repository yet.") });
      for (const project of projects) {
        const row = new Setting(el)
          .setName(project.name)
          .setDesc(`${project.folder} → ${project.repo}${project.docs ? ` · ${project.docs}` : ""}${project.broken ? ` · ${t("The folder does not exist.")}` : ""}`);
        row.settingEl.dataset.projectId = project.id;
        if (project.broken) row.settingEl.classList.add("is-broken");
        action(row, { icon: "folder-git-2", variant: "quiet", tooltip: t("Open project workspace"), onClick: () => { void plugin.run(() => plugin.open({ project: project.id })); } }).dataset.action = "open";
        if (maintainer) {
          action(row, { icon: "pencil", variant: "quiet", tooltip: t("Edit"), onClick: () => openBindDialog(plugin, { existing: project, onSaved: () => this.display() }) }).dataset.action = "edit";
          const remove = action(row, { icon: "trash-2", variant: "quiet danger", tooltip: t("Remove") });
          remove.dataset.action = "remove";
          remove.addEventListener("click", () => { void busy(remove, async () => { if (await removeBinding(plugin, project, remove)) this.display(); }); });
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
  }
  const tab = new ProjectsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}

module.exports = {
  API_BASE_STORAGE_KEY,
  DEFAULT_SETTINGS,
  SOURCES,
  deviceStorageKey,
  parseDevicePrefs,
  sourceLabelOf,
  settingsFrom,
  sharedSettingsOf,
  openBindDialog,
  addSettingsTab,
};
