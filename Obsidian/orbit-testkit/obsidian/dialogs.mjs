import { ButtonComponent, setIcon } from "./controls.mjs";
import { focusFirst } from "./keymap.mjs";
import { printsAs } from "../print.mjs";

export { Scope } from "./keymap.mjs";

export function createDialogs(dom, { notices, messages, modals, menus }, { keymap, Scope }) {
  const { clock } = dom;
  class Modal {
    constructor(app) {
      this.app = app;
      this.win = null;
      this.hasInitialInputFocus = true;
      this.scope = new Scope();
      this.scope.register([], "Escape", event => this.onEscapeKey(event));
      this.onWindowClose = this.onWindowClose.bind(this);
      this.containerEl = dom.activeWindow.createDiv("modal-container");
      this.bgEl = this.containerEl.createDiv("modal-bg");
      this.modalEl = this.containerEl.createDiv("modal");
      this.titleEl = this.modalEl.createDiv("modal-title");
      this.contentEl = this.modalEl.createDiv("modal-content");
      this.scope.setTabFocusContainerEl(this.containerEl);
      this.bgEl.addEventListener("click", () => this.close());
      printsAs(this, () => "modal " + this.titleEl.textContent);
    }
    setTitle(text) { this.titleEl.setText(text); return this; }
    setContent(text) { this.contentEl.setText(text); return this; }
    onOpen() {}
    onClose() {}
    onWindowClose() { this.close(); }
    onEscapeKey(event) {
      if (event.defaultPrevented) return;
      event.preventDefault();
      this.close();
    }
    open() {
      if (modals.has(this)) return;
      modals.add(this);
      this.win = dom.activeWindow;
      const { document } = this.win;
      this.previousFocus = document.activeElement;
      this.previousFocus?.blur();
      keymap.pushScope(this.scope);
      document.body.appendChild(this.containerEl);
      this.onOpen();
      if (this.hasInitialInputFocus) focusFirst(this.modalEl);
      if (this.win && this.win !== dom.window) this.win.addEventListener("pagehide", this.onWindowClose);
    }
    close() {
      if (!modals.delete(this)) return;
      const { win } = this;
      keymap.popScope(this.scope);
      this.win = null;
      this.containerEl.remove();
      this.onClose();
      win.removeEventListener("pagehide", this.onWindowClose);
      this.previousFocus?.focus();
    }
  }

  class Notice {
    constructor(message, duration = 5000) {
      this.containerEl = dom.activeWindow.document.body.createDiv("notice");
      this.noticeEl = this.messageEl = this.containerEl.createDiv("notice-message");
      this.setMessage(message);
      notices.push(this);
      messages.push(this.messageEl.textContent);
      this.containerEl.addEventListener("click", () => this.hide());
      if (duration > 0) this.timer = clock.setTimeout(() => this.hide(), duration);
      printsAs(this, () => "notice " + this.messageEl.textContent);
    }
    setMessage(message) { this.messageEl.setText(message); return this; }
    addButton(text, handler) { new ButtonComponent(this.containerEl).setButtonText(text).onClick(handler); return this; }
    hide() {
      if (!notices.includes(this)) return;
      notices.splice(notices.indexOf(this), 1);
      clock.clearTimeout(this.timer);
      this.containerEl.remove();
    }
  }

  class MenuItem {
    constructor(menu) {
      this.dom = menu.dom.createDiv("menu-item");
      this.iconEl = this.dom.createDiv("menu-item-icon");
      this.titleEl = this.dom.createDiv("menu-item-title");
      this.dom.addEventListener("click", event => { if (!this.disabled) { menu.hide(); this.callback?.(event); } });
    }
    setTitle(title) { this.titleEl.setText(title); this.title = title; return this; }
    setIcon(icon) { setIcon(this.iconEl, icon); return this; }
    setSection(section) { this.section = section; return this; }
    setChecked(value) { this.dom.toggleClass("is-checked", value); return this; }
    setDisabled(value) { this.disabled = value; this.dom.toggleClass("is-disabled", value); return this; }
    setWarning(value = true) { this.dom.toggleClass("mod-warning", value); return this; }
    setSubmenu() { return this.submenu = new Menu(); }
    onClick(callback) { this.callback = callback; return this; }
  }

  class Menu {
    dom = dom.activeWindow.createDiv("menu");
    items = [];
    addItem(fn) { const item = new MenuItem(this); this.items.push(item); fn(item); return this; }
    addSeparator() { this.dom.createDiv("menu-separator"); return this; }
    showAtMouseEvent(event) { this.showAtPosition({ x: event.clientX, y: event.clientY }); }
    showAtPosition({ x, y }) {
      menus.add(this);
      dom.activeWindow.document.body.appendChild(this.dom);
      dom.place(this.dom, { left: x, top: y });
    }
    onHide(fn) { this.hidden = fn; return this; }
    hide() { if (menus.delete(this)) { this.dom.remove(); this.hidden?.(); } }
  }
  class PluginSettingTab {
    constructor(app, plugin) {
      Object.assign(this, { app, plugin, id: plugin.manifest.id, name: plugin.manifest.name, containerEl: dom.window.createDiv("vertical-tab-content") });
    }
    hide() { this.containerEl.remove(); }
  }
  class FuzzySuggestModal extends Modal {
    constructor(app) {
      super(app);
      this.inputEl = this.contentEl.createEl("input");
      this.resultContainerEl = this.contentEl.createDiv("suggestion-container");
      this.inputEl.addEventListener("input", () => this.updateSuggestions());
    }
    setPlaceholder(value) { this.inputEl.placeholder = value; }
    onOpen() { this.updateSuggestions(); this.inputEl.focus(); }
    updateSuggestions() {
      this.resultContainerEl.empty();
      for (const item of this.getItems()) {
        const label = this.getItemText(item);
        if (!label.toLowerCase().includes(this.inputEl.value.toLowerCase())) continue;
        const row = this.resultContainerEl.createDiv({ cls: "suggestion-item", text: label });
        row.addEventListener("click", event => { this.close(); this.onChooseItem(item, event); });
      }
    }
  }
  return { Modal, Notice, Menu, MenuItem, PluginSettingTab, FuzzySuggestModal };
}
