"use strict";

// BoardModal base class (the shared kit dialog skeleton) and the small Board dialogs: saved view and scan scope.
const { Modal, Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { newId } = require("../../orbit-core/runtime/ids");
const { place } = require("../../orbit-collab-core/store-layout");
const { element, input, conflicted, copy, changedFields, assertUnchanged, errorText } = require("./ui");

// The kit's button (orbit-collab-core/ui-kit.js) with a translated label; `mods` are its variants (primary, soft, quiet,
// danger, link) and size (small, large), and flush hangs a quiet button's padding at the start of a line.
const VARIANTS = ["primary", "soft", "quiet", "danger", "link"];
function kitButton(parent, label, onClick, { icon = "", mods = [], title = "" } = {}) {
  const node = kit.button(parent, { label: label ? t(label) : "", icon: icon || undefined, variant: mods.filter(mod => VARIANTS.includes(mod)).join(" "),
    size: mods.includes("small") ? "small" : mods.includes("large") ? "large" : undefined, onClick: onClick || undefined, tooltip: title ? t(title) : undefined });
  if (mods.includes("flush")) node.classList.add("mod-flush");
  return node;
}

// Kit form field: a muted label above the control that `build` appends, then optional help.
function kitField(parent, label, build, { wide = false, help = "", className = "", field = "" } = {}) {
  const wrap = element(parent, "label", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  // `field` names the field for scripts and the members' guide (data-field), whatever the interface language.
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

  // Kit skeleton: size "wide" | "narrow" | "" (760px). The hero carries the title; sections follow; a sticky footer ends the body.
  mount(title, size = "") {
    this.disposed = false;
    this.modalEl.classList.add("orbit-ui-modal", "orbit-board-dialog");
    if (size) this.modalEl.classList.add(`mod-${size}`);
    this.contentEl.classList.add("orbit-board-modal");
    this.hero = element(this.contentEl, "header", "orbit-ui-modal-hero");
    this.heading = element(this.hero, "h2", "orbit-board-dialog-title", title);
    // Named by its visible heading: Obsidian shows an aria-label on the dialog as a hover tooltip.
    this.heading.id = `orbit-board-dialog-title-${++dialogSerial}`;
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", this.heading.id);
    this.plugin.modals.add(this);
    this.bindPrimaryKey();
  }

  // Cmd/Ctrl+Enter runs the footer's primary action. A focused comment composer keeps the shortcut for posting.
  bindPrimaryKey() {
    if (this.primaryKeyBound) return;
    this.primaryKeyBound = true;
    const run = () => {
      const active = this.contentEl.ownerDocument?.activeElement;
      if (active?.closest?.(".orbit-discussion")) return false;
      if (this.primary && !this.primary.disabled && this.contentEl.contains(this.primary)) this.primary.click();
      return true;
    };
    // Key names are identifiers, not UI text, so they stay out of the translation catalogs (single quotes).
    if (typeof this.scope?.register === "function") this.scope.register(['Mod'], 'Enter', () => { run(); return false; });
    else this.modalEl.addEventListener?.("keydown", event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.defaultPrevented && run()) event.preventDefault();
    });
  }

  // Footer: secondary and destructive actions start, cancel and one primary action end.
  footer(parent = this.contentEl) {
    const bar = element(parent, "footer", "orbit-ui-modal-footer orbit-board-dialog-footer");
    const start = element(bar, "div", "orbit-board-dialog-actions");
    element(bar, "span", "orbit-ui-spacer");
    const end = element(bar, "div", "orbit-board-dialog-actions");
    return { bar, start, end };
  }

  // One status line per dialog: errors from explicit actions and read-only reasons, never a toast.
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

  // Explicit actions report errors in the dialog's status line; `plugin.run` keeps the busy state.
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

class SaveViewModal extends BoardModal {
  constructor(plugin, view) {
    super(plugin);
    this.view = view;
    this.state = copy(view.state);
    this.previous = plugin.snapshot().views.find((record) => record.id === view.selectedViewId);
    if (this.previous) this.previous = copy(this.previous);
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
    // Updating applies only while a saved view is selected.
    row.hidden = !this.previous;
    this.overwrite = input(row, "checkbox", false);
    const text = element(row, "span", "orbit-board-check-text");
    element(text, "span", "", "Update the selected view");
    element(text, "span", "orbit-ui-field-help", own ? "Only its owner can update it. Leave unchecked to save a copy." : "You can't update this view, so a copy will be saved.");
    this.overwrite.disabled = !own;
    element(form, "p", "orbit-ui-field-help", "Shared views are visible to all collaborators; names and filters are not private.");
    // Filters a shared view cannot carry for every build (several values in one field, members, due dates) stay here.
    if (this.view.unshared?.length) kit.el(form, "p", "orbit-ui-field-help orbit-board-save-local",
      t("These filters stay on this device and are not saved in the shared view: {fields}.", { fields: this.view.unshared.join(language() === "en" ? ", " : "、") }));
    this.banner = this.statusLine(form);
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, "Save view", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", event => {
      event.preventDefault();
      void this.attempt("Save view", () => this.submit(), this.save);
    });
    const update = () => {
      const snapshot = this.plugin.snapshot();
      if (!this.error) this.setStatus(this.banner, snapshot.canWrite ? "" : snapshot.reason);
      this.save.disabled = !snapshot.canWrite || this.save.dataset.busy === "true";
    };
    this.showError = message => message ? this.setStatus(this.banner, message, "error") : update();
    this.watch(update);
    update();
    this.name.focus();
  }

  async submit() {
    const api = await this.plugin.readyProvider(true);
    const name = this.name.value.trim();
    if (!name) throw new Error("Enter a view name.");
    const draft = { name, filters: this.state.filters, groupBy: this.state.groupBy, sortBy: this.state.sortBy };
    let id = newId();
    let patch = draft;
    if (this.overwrite.checked) {
      if (!this.previous) throw new Error("Choose a view to update first.");
      id = this.previous.id;
      const current = api.get("view", id);
      if (!current || current.values.owner !== api.getActor() || conflicted(current)) throw new Error("This view is unavailable, conflicted or belongs to another member. Save a copy instead.");
      patch = changedFields(this.previous.values, draft);
      assertUnchanged(this.previous.values, current.values, Object.keys(patch));
    }
    if (Object.keys(patch).length) await api.mutate("view", id, patch);
    // No toast: the saved view becomes the selected view in the Board header.
    this.view.selectedViewId = id;
    this.plugin.notify();
    this.close();
  }
}

// Scan scope (watched folders): one vault-relative folder per line.
class ScopeModal extends BoardModal {
  onOpen() {
    this.mount("Scan scope", "narrow");
    const service = this.plugin.provider()?.workspace;
    element(this.hero, "p", "orbit-board-dialog-lead", t("The Board and notifications read only these folders. {path} is always included; hidden, private and archive folders are always skipped.", { path: place("tasks") }));
    this.banner = this.statusLine();
    if (!service) { this.setStatus(this.banner, "Update and enable Orbit Identity first.", "error"); return; }
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    const area = (label, help, value, rows, placeholder, field) => kitField(form, label, wrap => {
      const node = element(wrap, "textarea", "orbit-board-folder-list");
      node.rows = rows; node.value = value.join("\n"); node.spellcheck = false;
      node.placeholder = t(placeholder);
      return node;
    }, { help, field });
    // The empty folder ("") is the whole vault; it shows as an empty list, and an empty list saves as the whole vault.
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
        const api = await this.plugin.readyProvider(true), folders = lines(watched);
        await api.workspace.configure({ version: 1, watchedFolders: folders.length ? folders : [""], excludedFolders: lines(excluded) });
        this.close();
      }, save);
    });
    watched.focus();
  }
}

module.exports = { BoardModal, SaveViewModal, ScopeModal, kitButton, kitField };
