"use strict";

// BoardModal base class and generic Board dialogs.
const { Modal, Component } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { newId } = require("./core");
const { element, asyncButton, input, property, conflicted, copy, changedFields, assertUnchanged } = require("./ui");

class BoardModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.disposed = false;
    this.renderOwner = new Component(); this.renderOwner.load();
  }

  mount(title) {
    this.disposed = false;
    this.contentEl.classList.add("orbit-board-modal");
    this.modalEl.classList.add("orbit-board-modal-shell");
    this.modalEl.setAttribute("aria-label", t(title));
    this.heading = element(this.contentEl, "h2", "", title);
    this.plugin.modals.add(this);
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
    this.mount("Save a shared view");
    element(this.contentEl, "p", "orbit-board-help", "Shares the filters, grouping and sort captured when this dialog opened. Include archived is local and is not saved. @me means each reader's own identity.");
    this.name = input(property(this.contentEl, "View name"), "text", this.previous?.values.name || "");
    this.name.required = true;
    const own = this.previous && this.previous.values.owner === this.plugin.snapshot().actor && !conflicted(this.previous);
    this.overwrite = input(property(this.contentEl, "Update the selected view", own ? "Only its owner can update it. Leave unchecked to save a copy." : "This view is not editable by you; save a new copy."), "checkbox", false);
    this.overwrite.disabled = !own;
    this.banner = element(this.contentEl, "p", "orbit-board-banner");
    this.save = asyncButton(this.plugin, this.contentEl, "Save view", async () => {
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
    }, "mod-cta");
    const update = () => {
      const snapshot = this.plugin.snapshot();
      this.banner.textContent = t(snapshot.canWrite ? "Shared views are visible to all collaborators; names and filters are not private." : snapshot.reason);
      this.save.disabled = !snapshot.canWrite || this.save.dataset.busy === "true";
    };
    this.watch(update);
    update();
  }
}

class ScopeModal extends BoardModal {
  onOpen() {
    this.mount("Watched folders");
    const service = this.plugin.provider()?.workspace;
    if (!service) { element(this.contentEl, "p", "", "Update and enable Orbit Identity first."); return; }
    element(this.contentEl, "p", "orbit-board-help", "Only these folders are scanned. Agent/collaboration/tasks is always included. Hidden, private and archive paths are always excluded. One vault-relative folder per line; no wildcards.");
    const watched = element(property(this.contentEl, "Include folders"), "textarea"); watched.rows = 7; watched.value = service.scope.watchedFolders.join("\n");
    const excluded = element(property(this.contentEl, "Exclude folders"), "textarea"); excluded.rows = 4; excluded.value = service.scope.excludedFolders.join("\n");
    asyncButton(this.plugin, this.contentEl, "Save scope and scan", async () => {
      const api = await this.plugin.readyProvider(true);
      await api.workspace.configure({ version: 1, watchedFolders: watched.value.split("\n").map(p => p.trim()).filter(Boolean), excludedFolders: excluded.value.split("\n").map(p => p.trim()).filter(Boolean) });
      this.close();
    }, "mod-cta");
  }
}

module.exports = { BoardModal, SaveViewModal, ScopeModal };
