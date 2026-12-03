"use strict";

const { Modal, Component } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { place } = require("../../../core/store-layout");
const { element, errorText } = require("./ui");

const VARIANTS = ["primary", "soft", "quiet", "danger", "link"];
function kitButton(parent, label, onClick, { icon = "", mods = [], title = "" } = {}) {
  const node = kit.button(parent, { label: label ? t(label) : "", icon: icon || undefined, variant: mods.filter(mod => VARIANTS.includes(mod)).join(" "),
    size: mods.includes("small") ? "small" : mods.includes("large") ? "large" : undefined, onClick: onClick || undefined, tooltip: title ? t(title) : undefined });
  if (mods.includes("flush")) node.classList.add("mod-flush");
  return node;
}

function kitField(parent, label, build, { wide = false, help = "", className = "", field = "" } = {}) {
  const wrap = element(parent, "label", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  element(wrap, "span", "orbit-ui-field-label", label);
  const control = build(wrap);
  if (help) element(wrap, "span", "orbit-ui-field-help", help);
  return control;
}

let dialogSerial = 0;
class BoardModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.disposed = false;
    this.renderOwner = new Component(); this.renderOwner.load();
  }

  mount(title, size = "") {
    this.disposed = false;
    this.modalEl.classList.add("orbit-ui-modal", "orbit-board-dialog");
    if (size) this.modalEl.classList.add(`mod-${size}`);
    this.contentEl.classList.add("orbit-board-modal");
    this.hero = element(this.contentEl, "header", "orbit-ui-modal-hero");
    this.heading = element(this.hero, "h2", "orbit-board-dialog-title", title);
    this.heading.id = `orbit-board-dialog-title-${++dialogSerial}`;
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", this.heading.id);
    this.plugin.modals.add(this);
    this.bindPrimaryKey();
  }

  bindPrimaryKey() {
    if (this.primaryKeyBound) return;
    this.primaryKeyBound = true;
    const run = () => {
      if (this.primary && !this.primary.disabled && this.contentEl.contains(this.primary)) this.primary.click();
      return true;
    };
    if (typeof this.scope?.register === "function") this.scope.register(['Mod'], 'Enter', () => { run(); return false; });
    else this.modalEl.addEventListener?.("keydown", event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.defaultPrevented && run()) event.preventDefault();
    });
  }

  footer(parent = this.contentEl) {
    const bar = element(parent, "footer", "orbit-ui-modal-footer orbit-board-dialog-footer");
    const start = element(bar, "div", "orbit-board-dialog-actions");
    element(bar, "span", "orbit-ui-spacer");
    const end = element(bar, "div", "orbit-board-dialog-actions");
    return { bar, start, end };
  }

  statusLine(parent = this.contentEl) {
    const node = element(parent, "div", "orbit-ui-banner orbit-board-dialog-status");
    node.setAttribute("role", "status");
    node.hidden = true;
    return node;
  }

  setStatus(node, message, tone = "warning") {
    if (!node) return;
    node.textContent = message ? t(message) : "";
    node.dataset.tone = tone;
    node.hidden = !message;
  }

  attempt(label, action, control) {
    return this.plugin.run(label, async () => {
      this.error = "";
      try { await action(); }
      catch (error) { this.error = t("{field}: {value}", { field: t(label), value: errorText(error) }); }
      if (!this.disposed) this.showError?.(this.error);
    }, control);
  }

  watch(callback) {
    this.unsubscribe?.();
    this.unsubscribe = this.plugin.subscribe(() => {
      if (!this.disposed) callback();
    });
  }

  onClose() {
    this.disposed = true;
    this.unsubscribe?.();
    this.plugin.modals.delete(this);
    this.renderOwner.unload();
    this.contentEl.replaceChildren();
  }
}

class ScopeModal extends BoardModal {
  onOpen() {
    this.mount("Scan scope", "narrow");
    const service = this.plugin.provider()?.workspace;
    element(this.hero, "p", "orbit-board-dialog-lead", t("Orbit reads the checkboxes of the notes in these folders. Your task list is always read; the {folder} folder, hidden folders and Obsidian's excluded files are always skipped.", { folder: place("root") }));
    this.banner = this.statusLine();
    if (!service) { this.setStatus(this.banner, "Enable Orbit in Obsidian Personal first.", "error"); return; }
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    const area = (label, help, value, rows, placeholder, field) => kitField(form, label, wrap => {
      const node = element(wrap, "textarea", "orbit-board-folder-list");
      node.rows = rows; node.value = value.join("\n"); node.spellcheck = false;
      node.placeholder = t(placeholder);
      return node;
    }, { help, field });
    const whole = service.scope.watchedFolders.includes("");
    const watched = area("Include folders", "One vault-relative folder per line; no wildcards. Leave empty to scan the whole vault.",
      whole ? [] : service.scope.watchedFolders, 6, "Whole vault. Or one folder per line, for example Projects/Launch", "include");
    const excluded = area("Exclude folders", "Subfolders to skip inside the included folders.", service.scope.excludedFolders, 3, "One folder per line, for example Projects/Launch", "exclude");
    this.showError = message => this.setStatus(this.banner, message, "error");
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    const save = this.primary = kitButton(end, "Save and scan", null, { mods: ["primary"] });
    save.type = "submit";
    const lines = node => node.value.split("\n").map(path => path.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
    form.addEventListener("submit", event => {
      event.preventDefault();
      void this.attempt("Save and scan", async () => {
        const api = this.plugin.provider(), folders = lines(watched);
        if (!this.plugin.active || !api) throw new Error("Enable Orbit in Obsidian Personal first.");
        await api.request({ operation: "scope.set", watchedFolders: folders.length ? folders : [""], excludedFolders: lines(excluded) });
        this.close();
      }, save);
    });
    watched.focus();
  }
}

module.exports = { BoardModal, ScopeModal, kitButton, kitField };
