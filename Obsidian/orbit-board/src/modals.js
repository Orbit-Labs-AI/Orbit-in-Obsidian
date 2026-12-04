"use strict";

const { Modal, Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { newId } = require("../../orbit-core/runtime/ids");
const { place } = require("../../orbit-collab-core/store-layout");
const { element, input, conflicted, copy, changedFields, assertUnchanged, errorText } = require("./ui");

const VARIANTS = ["primary", "soft", "quiet", "danger", "link"];
let dialogSerial = 0;

function kitButton(parent, label, onClick, { icon = "", mods = [], title = "" } = {}) {
  const node = kit.button(parent, {
    label: label ? t(label) : "", icon: icon || undefined,
    variant: mods.filter(m => VARIANTS.includes(m)).join(" "),
    size: mods.includes("small") ? "small" : mods.includes("large") ? "large" : undefined,
    onClick: onClick || undefined, tooltip: title ? t(title) : undefined,
  });
  if (mods.includes("flush")) node.classList.add("mod-flush");
  return node;
}

function kitField(parent, label, build, { wide = false, help = "", className = "", field = "" } = {}) {
  const wrap = element(parent, "label", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  element(wrap, "span", "orbit-ui-field-label", label);
  const ctrl = build(wrap);
  if (help) element(wrap, "span", "orbit-ui-field-help", help);
  return ctrl;
}

function buildFooter(parent) {
  const bar = element(parent, "footer", "orbit-ui-modal-footer orbit-board-dialog-footer");
  const start = element(bar, "div", "orbit-board-dialog-actions");
  element(bar, "span", "orbit-ui-spacer");
  return { bar, start, end: element(bar, "div", "orbit-board-dialog-actions") };
}

function buildStatusLine(parent) {
  const node = element(parent, "div", "orbit-ui-banner orbit-board-dialog-status");
  node.setAttribute("role", "status");
  node.hidden = true;
  return node;
}

function applyStatus(node, message, tone = "warning") {
  if (!node) return;
  node.textContent = message ? t(message) : "";
  node.dataset.tone = tone;
  node.hidden = !message;
}

function runHostAttempt(host, plugin, label, action, control) {
  return plugin.run(label, async () => {
    host.error = "";
    try { await action(); }
    catch (err) { host.error = t("{field}: {value}", { field: t(label), value: errorText(err) }); }
    if (!host.disposed) host.showError?.(host.error);
  }, control);
}

function createDetailHost(plugin, container, { title = "", close, openTask, openDecision } = {}) {
  container.classList.add("orbit-board-modal");
  const hero = element(container, "header", "orbit-ui-modal-hero");
  const heading = element(hero, "h2", "orbit-board-dialog-title", title);
  const renderOwner = new Component();
  renderOwner.load();
  const host = {
    app: plugin.app, contentEl: container, hero, heading, renderOwner, disposed: false, error: "",
    statusLine: (p = container) => buildStatusLine(p),
    setStatus: applyStatus,
    footer: (p = container) => buildFooter(p),
    attempt: (label, action, ctrl) => runHostAttempt(host, plugin, label, action, ctrl),
    watch(cb) { host.unsubscribe?.(); host.unsubscribe = plugin.subscribe(() => { if (!host.disposed) cb(); }); },
    close: () => close?.(),
    openTask: id => (openTask ? openTask(id) : plugin.openTask(id)),
    openDecision: id => (openDecision ? openDecision(id) : plugin.openDecision(id)),
    dispose() {
      if (host.disposed) return;
      host.disposed = true;
      host.unsubscribe?.();
      renderOwner.unload();
    },
  };
  return host;
}

class BoardModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.disposed = false;
    this.renderOwner = new Component();
    this.renderOwner.load();
  }

  mount(title, size = "") {
    this.disposed = false;
    this.modalEl.classList.add("orbit-ui-modal", "orbit-board-dialog", ...(size ? [`mod-${size}`] : []));
    this.contentEl.classList.add("orbit-board-modal");
    this.hero = element(this.contentEl, "header", "orbit-ui-modal-hero");
    this.heading = element(this.hero, "h2", "orbit-board-dialog-title", title);
    this.heading.id = `orbit-board-dialog-title-${++dialogSerial}`;
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", this.heading.id);
    if (!this.modalEl.getAttribute("role")) this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    this.plugin.modals.add(this);
    if (!this.primaryKeyBound) {
      this.primaryKeyBound = true;
      const run = () => {
        if (this.contentEl.ownerDocument?.activeElement?.closest?.(".orbit-discussion")) return false;
        if (this.primary && !this.primary.disabled && this.contentEl.contains(this.primary)) this.primary.click();
        return true;
      };
      if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { run(); return false; });
      else this.modalEl.addEventListener?.("keydown", e => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.defaultPrevented && run()) e.preventDefault();
      });
    }
  }

  footer(parent = this.contentEl) { return buildFooter(parent); }
  statusLine(parent = this.contentEl) { return buildStatusLine(parent); }
  setStatus(node, msg, tone) { applyStatus(node, msg, tone); }
  attempt(label, action, ctrl) { return runHostAttempt(this, this.plugin, label, action, ctrl); }
  watch(cb) { this.unsubscribe?.(); this.unsubscribe = this.plugin.subscribe(() => { if (!this.disposed) cb(); }); }

  onClose() {
    this.disposed = true;
    this.unsubscribe?.();
    this.plugin.modals.delete(this);
    this.renderOwner.unload();
    this.contentEl.replaceChildren();
  }
}

class SaveViewModal extends BoardModal {
  constructor(plugin, view) {
    super(plugin);
    this.view = view;
    this.state = copy(view.state);
    const prev = plugin.snapshot().views.find(r => r.id === view.selectedViewId);
    this.previous = prev ? copy(prev) : null;
  }

  onOpen() {
    this.mount("Save a shared view", "narrow");
    element(this.hero, "p", "orbit-board-dialog-lead", "Saves the current filters, grouping and sort for the whole team; @me means each reader.");
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    this.name = kitField(form, "View name", wrap => input(wrap, "text", this.previous?.values.name || ""), { field: "name" });
    this.name.required = true;
    this.name.placeholder = t("For example: Open tasks this week");
    const own = this.previous && this.previous.values.owner === this.plugin.snapshot().actor && !conflicted(this.previous);
    const row = element(form, "label", "orbit-board-check-row");
    row.hidden = !this.previous;
    this.overwrite = input(row, "checkbox", false);
    this.overwrite.disabled = !own;
    const text = element(row, "span", "orbit-board-check-text");
    element(text, "span", "", "Update the selected view");
    element(text, "span", "orbit-ui-field-help", own ? "Only its owner can update it. Leave unchecked to save a copy." : "You can't update this view, so a copy will be saved.");
    element(form, "p", "orbit-ui-field-help", "Shared views are visible to all collaborators; names and filters are not private.");
    if (this.view.unshared?.length) {
      kit.el(form, "p", "orbit-ui-field-help orbit-board-save-local",
        t("These filters stay on this device and are not saved in the shared view: {fields}.", { fields: this.view.unshared.join(language() === "en" ? ", " : "、") }));
    }
    this.banner = this.statusLine(form);
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, "Save view", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", e => { e.preventDefault(); void this.attempt("Save view", () => this.submit(), this.save); });
    const update = () => {
      const snap = this.plugin.snapshot();
      if (!this.error) this.setStatus(this.banner, snap.canWrite ? "" : snap.reason);
      this.save.disabled = !snap.canWrite;
    };
    this.showError = msg => msg ? this.setStatus(this.banner, msg, "error") : update();
    this.watch(update);
    update();
    this.name.focus();
  }

  async submit() {
    const api = await this.plugin.readyProvider(true), name = this.name.value.trim();
    if (!name) throw new Error("Enter a view name.");
    const draft = { name, filters: this.state.filters, groupBy: this.state.groupBy, sortBy: this.state.sortBy };
    let id = newId(), patch = draft;
    if (this.overwrite.checked) {
      if (!this.previous) throw new Error("Choose a view to update first.");
      id = this.previous.id;
      const cur = api.get("view", id);
      if (!cur || cur.values.owner !== api.getActor() || conflicted(cur)) throw new Error("This view is unavailable, conflicted or belongs to another member. Save a copy instead.");
      patch = changedFields(this.previous.values, draft);
      assertUnchanged(this.previous.values, cur.values, Object.keys(patch));
    }
    if (Object.keys(patch).length) await api.mutate("view", id, patch);
    this.view.selectedViewId = id;
    this.plugin.notify();
    this.close();
  }
}

class ScopeModal extends BoardModal {
  onOpen() {
    this.mount("Scan scope", "narrow");
    const svc = this.plugin.provider()?.workspace;
    element(this.hero, "p", "orbit-board-dialog-lead", t("The Board and notifications read only these folders. {path} is always included; hidden, private and archive folders are always skipped.", { path: place("tasks") }));
    this.banner = this.statusLine();
    if (!svc) { this.setStatus(this.banner, "Update and enable Orbit Identity first.", "error"); return; }
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    const area = (label, help, val, rows, ph, field) => kitField(form, label, wrap => {
      const node = element(wrap, "textarea", "orbit-board-folder-list");
      node.rows = rows; node.value = val.join("\n"); node.spellcheck = false; node.placeholder = t(ph);
      return node;
    }, { help, field });
    const watched = area("Include folders", "One vault-relative folder per line; no wildcards. Leave empty to scan the whole vault.",
      svc.scope.watchedFolders.includes("") ? [] : svc.scope.watchedFolders, 6, "Whole vault. Or one folder per line, for example Projects/Launch", "include");
    const excluded = area("Exclude folders", "Subfolders to skip inside the included folders.", svc.scope.excludedFolders, 3, "One folder per line, for example Projects/Launch", "exclude");
    this.showError = msg => this.setStatus(this.banner, msg, "error");
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    const save = this.primary = kitButton(end, "Save and scan", null, { mods: ["primary"] });
    save.type = "submit";
    const lines = n => n.value.split("\n").map(p => p.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
    form.addEventListener("submit", e => {
      e.preventDefault();
      void this.attempt("Save and scan", async () => {
        const api = await this.plugin.readyProvider(true), folders = lines(watched);
        await api.workspace.configure({ version: 1, watchedFolders: folders.length ? folders : [""], excludedFolders: lines(excluded) });
        this.close();
      }, save);
    });
    watched.focus();
  }
}

module.exports = { BoardModal, SaveViewModal, ScopeModal, kitButton, kitField, createDetailHost };
