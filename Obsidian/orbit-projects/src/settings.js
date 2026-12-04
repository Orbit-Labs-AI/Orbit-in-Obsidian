"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
const { DEFAULT_BASE, normalizeBase, isGitHubCom, loopbackHttpAllowed } = require("./github");
const { confirmApiHost } = require("./auth");
const bindings = require("./bindings");

const API_BASE_STORAGE_KEY = "orbit-projects:apiBase", DEVICE_STORAGE_PREFIX = "orbit-projects:device:";
const DEFAULT_SETTINGS = Object.freeze({ apiBase: DEFAULT_BASE, source: "", openIn: "tab", lastProject: "" });
const SOURCES = ["", "auto", "token", "gh", "git"], OPEN_IN = ["tab", "right"];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/, LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

const deviceStorageKey = (a = "") => `${DEVICE_STORAGE_PREFIX}${String(a || "").trim().toLowerCase() || "default"}`;

function parseDevicePrefs(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const p = JSON.parse(raw), out = {};
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    if (SOURCES.includes(p.source)) out.source = p.source;
    if (OPEN_IN.includes(p.openIn)) out.openIn = p.openIn;
    if (typeof p.lastProject === "string" && (!p.lastProject || ID_RE.test(p.lastProject))) out.lastProject = p.lastProject;
    if (typeof p.expectedLogin === "string") { const l = p.expectedLogin.trim().toLowerCase(); if (!l || LOGIN_RE.test(l)) out.expectedLogin = l; }
    if (typeof p.disconnected === "boolean") out.disconnected = p.disconnected;
    return out;
  } catch { return null; }
}

const sharedSettingsOf = s => ({
  source: SOURCES.includes(s?.source) ? s.source : "",
  openIn: OPEN_IN.includes(s?.openIn) ? s.openIn : "tab",
  lastProject: typeof s?.lastProject === "string" && ID_RE.test(s.lastProject) ? s.lastProject : "",
});
const settingsFrom = (data, base = "") => ({
  apiBase: normalizeBase(base, { allowLoopbackHttp: loopbackHttpAllowed() }) || DEFAULT_BASE,
  ...sharedSettingsOf(data && typeof data === "object" && !Array.isArray(data) ? data : {}),
});
const sourceLabelOf = (src, res = "") => (src === "auto"
  ? (res === "gh" ? t("automatic GitHub identity (GitHub CLI)") : res === "git" ? t("automatic GitHub identity (Git credential)") : res === "token" ? t("automatic GitHub identity (saved token)") : t("automatic GitHub identity"))
  : src === "gh" ? t("the GitHub CLI") : src === "git" ? t("the Git credential") : t("a pasted token"));

function listSafeVaultFolders(app) {
  try {
    const { TFolder } = require("obsidian"), root = app?.vault?.getRoot?.(), out = [];
    if (!(root instanceof TFolder)) return [];
    const walk = (f, d) => { if (d <= 3 && out.length < 200) for (const c of f.children || []) if (c instanceof TFolder && bindings.safeFolder(c.path)) { out.push(c.path); walk(c, d + 1); } };
    walk(root, 1);
    return out.sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

const otherProjects = (plugin, exceptId = "") => Object.fromEntries(plugin.projects().filter(p => p.id !== exceptId).map(({ id, broken: _b, ...rest }) => [id, rest]));

async function removeBinding(plugin, project, anchor) {
  const ok = await require("./confirm").askConfirm(plugin.app, {
    anchor, owner: plugin, title: t("Remove the binding of {name}?", { name: project.name }),
    text: t("Members no longer see this project's pull requests and issues in Orbit Projects. The folder and its notes stay."),
    confirmLabel: t("Remove binding"), danger: true,
  });
  if (!ok) return false;
  await plugin.setProjects(otherProjects(plugin, project.id));
  return true;
}

function openBindDialog(plugin, { existing = null, folder = "", repo = "", onSaved = null } = {}) {
  const { Notice, Setting } = require("obsidian");
  if (!plugin.isMaintainer()) { new Notice(t("Only maintainers bind project folders.")); return null; }
  const { dialog } = require("../../orbit-core/ui/structures"), { runBusy } = require("../../orbit-core/ui/loading"), kit = require("../../orbit-core/collab/ui-kit");
  const exceptId = existing?.id || "", openedWith = otherProjects(plugin, exceptId);
  const initF = String(existing?.folder ?? folder ?? "").trim(), initR = String(existing?.repo ?? repo ?? "").trim();
  const draft = { folder: initF, repo: initR, name: String(existing?.name ?? (initF ? initF.split("/").pop() : "")).trim(), id: String(existing?.id ?? (initF || initR ? bindings.suggestId(initF, openedWith, initR) : "")).trim(), docs: String(existing?.docs ?? "").trim() };
  let nameEdited = Boolean(existing?.name), idEdited = Boolean(existing?.id), handle = null;
  const ctrls = {};
  const showError = txt => { handle?.status?.set(txt, { tone: "error" }); return false; };
  const syncDerived = () => {
    const cf = draft.folder.trim().replace(/^\/+|\/+$/g, ""), cr = bindings.normalizeRepoInput(draft.repo);
    if (!nameEdited && ctrls.name) { draft.name = (cf.split("/").filter(Boolean).pop() || cr.split("/").pop() || "").slice(0, 60); ctrls.name.setValue(draft.name); }
    if (!idEdited && ctrls.id) { draft.id = cf || cr ? bindings.suggestId(cf || draft.name, openedWith, cr) : ""; ctrls.id.setValue(draft.id); }
  };

  handle = dialog(plugin.app, {
    title: existing ? t("Edit repository binding") : t("Bind GitHub repository"),
    hero: t("Bind a vault folder to a GitHub repository so team members can review pull requests, track issues, and publish pages as pull requests."),
    size: "narrow", className: "orbit-projects-bind", cancel: true,
    primary: { label: existing ? t("Save") : t("Bind folder"), action: "save", run: async () => {
      const id = draft.id.trim().toLowerCase(), cf = draft.folder.trim().replace(/^\/+|\/+$/g, ""), cr = bindings.normalizeRepoInput(draft.repo), cd = draft.docs.trim().replace(/^\/+|\/+$/g, "");
      const others = otherProjects(plugin, exceptId);
      if (Object.hasOwn(others, id)) return showError(t("Another project already uses ID \"{id}\".", { id }));
      const next = { ...others, [id]: { name: draft.name.trim(), folder: cf, repo: cr, ...(cd ? { docs: cd } : {}) } };
      try { bindings.validate({ schema: bindings.SCHEMA, projects: next }); } catch (e) { return showError(e?.message || String(e)); }
      await plugin.setProjects(next); onSaved?.(id);
      new Notice(existing ? t("Project binding updated.") : t("Bound {folder} to {repo}.", { folder: cf, repo: cr }));
      return true;
    } },
    onOpen: h => {
      const body = h.body, folders = listSafeVaultFolders(plugin.app), listId = "orbit-projects-folder-suggestions";
      if (folders.length) { const dl = body.createEl("datalist", { attr: { id: listId } }); for (const p of folders) dl.createEl("option", { attr: { value: p } }); }
      if (!existing) {
        const sug = kit.el(body, "div", "op-wrap");
        void bindings.suggestBindings(plugin.app, plugin.projectsMap).then(list => {
          if (sug.isConnected) for (const s of list.slice(0, 4)) kit.button(sug, { label: `${s.folder} \u2192 ${s.repo}`, size: "small", variant: "quiet", onClick: () => { draft.folder = s.folder; draft.repo = s.repo; ctrls.folder?.setValue(s.folder); ctrls.repo?.setValue(s.repo); syncDerived(); } });
        }).catch(() => null);
      }
      for (const [field, name, desc, ph, fn] of [
        ["folder", t("Vault folder"), t("Relative folder path in the vault (outside Archive and Collaboration)."), "\u4ea7\u54c1\u4e0e\u7814\u53d1/Orbit", v => { draft.folder = v; syncDerived(); }],
        ["repo", t("GitHub repository"), t("Repository as owner/name (or paste its GitHub URL)."), "Orbit-Labs-AI/Orbit", v => { draft.repo = v; syncDerived(); }],
        ["name", t("Name"), t("Display name in the project switcher."), "Orbit", v => { nameEdited = Boolean(v.trim()); draft.name = v; }],
        ["id", t("Project ID"), t("1 to 40 lowercase letters, digits and hyphens."), "orbit", v => { idEdited = Boolean(v.trim()); draft.id = v; }],
        ["docs", t("Published docs folder (optional)"), t("Leave blank to use docs/human/zh-CN/ or docs/human/en-US/ automatically by page language."), t("docs/human/<language>"), v => { draft.docs = v; }],
      ]) {
        new Setting(body).setName(name).setDesc(desc).addText(c => {
          ctrls[field] = c; c.inputEl.dataset.field = field;
          if (field === "folder" && folders.length) c.inputEl.setAttribute("list", listId);
          c.setPlaceholder(ph).setValue(draft[field]).onChange(v => { fn(v); handle?.status?.clear(); });
        });
      }
      h.status?.el?.classList?.add("orbit-projects-connect-status");
      if (existing && h.footer) {
        const rm = kit.button(h.footer.start, { label: t("Remove binding"), variant: "quiet danger" });
        rm.dataset.action = "delete";
        rm.addEventListener("click", () => { void runBusy(rm, async () => { if (await removeBinding(plugin, existing, rm)) { onSaved?.(null); h.close(); new Notice(t("Project binding removed.")); } }).catch(e => showError(e?.message || String(e))); });
      }
    },
  });
  handle.open();
  return handle.modal;
}

function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting, Notice } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  const btn = (s, act, opts, busyTask) => {
    const b = require("../../orbit-core/collab/ui-kit").button(s.controlEl, opts);
    b.dataset.action = act;
    if (busyTask) b.addEventListener("click", () => { void require("../../orbit-core/ui/loading").runBusy(b, () => busyTask(b)).catch(e => { new Notice(e?.message || String(e)); }); });
    return b;
  };
  class ProjectsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, s = plugin.settings, st = plugin.connection.state(), prob = plugin.connection.problem(), actor = plugin.actor();
      el.replaceChildren(); el.classList.add("orbit-projects-settings");
      const conn = new Setting(el).setName(t("GitHub connection"));
      if (st.connected) {
        const via = sourceLabelOf(st.source, st.resolvedSource);
        require("../../orbit-core/ui/controls").chip(conn.controlEl, { text: `@${st.login}`, tone: "green", icon: "github", title: via }).dataset.role = "account";
        conn.setDesc(actor && st.login && actor.toLowerCase() !== st.login.toLowerCase() ? t("Connected as @{login} through {source} (vault identity: @{actor}).", { login: st.login, source: via, actor }) : t("Connected as @{login} through {source}.", { login: st.login, source: via }));
      } else conn.setDesc(s.source ? (prob?.message || t("Connects through {source} when the projects view opens.", { source: sourceLabelOf(s.source) })) : t("Not connected. Nothing is read from GitHub until you connect."));
      if (s.source || st.connected) btn(conn, "disconnect", { label: t("Disconnect") }, async () => { await plugin.disconnect(); this.display(); });
      else if (isGitHubCom(s.apiBase) && actor) btn(conn, "connect-auto", { label: t("Connect @{actor}", { actor }), variant: "primary" }, async () => { await plugin.connect({ source: "auto" }); this.display(); });
      btn(conn, "connect", { label: t("Connect GitHub…"), variant: (!s.source && !st.connected && !(isGitHubCom(s.apiBase) && actor)) ? "primary" : "", onClick: () => plugin.openConnect() });
      new Setting(el).setName(t("GitHub API address")).setDesc(t("{base} for github.com. A GitHub Enterprise server needs its own address and a pasted token. Stored locally on this device.", { base: DEFAULT_BASE }))
        .addText(c => {
          c.setValue(s.apiBase); c.inputEl.dataset.field = "apiBase";
          c.inputEl.addEventListener("change", () => {
            void (async () => {
              const base = normalizeBase(c.getValue(), { allowLoopbackHttp: loopbackHttpAllowed() });
              if (!base) { c.setValue(plugin.settings.apiBase); new Notice(t("The GitHub API address is not valid.")); return; }
              if (base === plugin.settings.apiBase) { c.setValue(base); return; }
              if (!isGitHubCom(base) && !(await confirmApiHost(plugin.app, base))) { c.setValue(plugin.settings.apiBase); return; }
              await plugin.updateSettings({ apiBase: base }); this.display();
            })();
          });
        });
      new Setting(el).setName(t("Open the projects view in")).addDropdown(d => d.addOption("tab", t("A tab")).addOption("right", t("The right sidebar")).setValue(s.openIn).onChange(v => { void plugin.updateSettings({ openIn: v }); }));
      btn(new Setting(el).setName(t("Clear the GitHub cache")).setDesc(t("Lists and items from GitHub are kept on this device only. Clearing them loads everything again.")), "clear-cache", { label: t("Clear") }, async () => { await plugin.clearCache(); new Notice(t("The GitHub cache is cleared.")); });
      new Setting(el).setName(t("Projects")).setHeading();
      const pending = Boolean(plugin.identityPending()), maintainer = !pending && plugin.isMaintainer(), projects = plugin.projects();
      if (plugin.bindingsProblem) require("../../orbit-core/ui/controls").banner(el, { tone: "error", text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
      if (!projects.length) el.createEl("p", { cls: "setting-item-description", text: t("No project folder is bound to a repository yet.") });
      for (const p of projects) {
        const row = new Setting(el).setName(p.name).setDesc(`${p.folder} \u2192 ${p.repo}${p.docs ? ` · ${p.docs}` : ""}${p.broken ? ` · ${t("The folder does not exist.")}` : ""}`);
        row.settingEl.dataset.projectId = p.id;
        if (p.broken) row.settingEl.classList.add("is-broken");
        btn(row, "open", { icon: "folder-git-2", variant: "quiet", tooltip: t("Open project workspace"), onClick: () => { void plugin.run(() => plugin.open({ project: p.id })); } });
        if (maintainer) {
          btn(row, "edit", { icon: "pencil", variant: "quiet", tooltip: t("Edit"), onClick: () => openBindDialog(plugin, { existing: p, onSaved: () => this.display() }) });
          btn(row, "remove", { icon: "trash-2", variant: "quiet danger", tooltip: t("Remove") }, async b => { if (await removeBinding(plugin, p, b)) this.display(); });
        }
      }
      if (pending) { el.createEl("p", { cls: "setting-item-description", text: t("Waiting for Orbit Identity before editing team bindings.") }); return; }
      if (!maintainer) { el.createEl("p", { cls: "setting-item-description", text: t("Only maintainers bind project folders.") }); return; }
      btn(new Setting(el).setName(t("Bind a folder")).setDesc(t("Bind a vault folder to a GitHub repository so members can review pull requests, track issues, and publish pages.")), "bind", { label: t("Bind a folder…"), variant: "primary", onClick: () => openBindDialog(plugin, { onSaved: () => this.display() }) });
    }
  }
  const tab = new ProjectsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}

module.exports = { API_BASE_STORAGE_KEY, DEFAULT_SETTINGS, SOURCES, deviceStorageKey, parseDevicePrefs, sourceLabelOf, settingsFrom, sharedSettingsOf, openBindDialog, addSettingsTab };
