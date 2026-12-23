export function setTooltip(element, label) { element.setAttribute("aria-label", label); }
export function setIcon(element, name) {
  element.empty();
  element.createSvg("svg", { cls: ["svg-icon", "lucide-" + name.replace(/^lucide-/, "")], attr: { "aria-hidden": "true" } });
}

class Control {
  constructor(el) { this.el = el; }
  setDisabled(value) { this.el.disabled = value; return this; }
  setTooltip(label) { setTooltip(this.el, label); return this; }
  then(fn) { fn(this); return this; }
}

export class ButtonComponent extends Control {
  constructor(el) { super(el.createEl("button")); this.buttonEl = this.el; }
  setButtonText(text) { this.el.setText(text); return this; }
  setIcon(icon) { setIcon(this.el, icon); return this; }
  setCta() { this.el.addClass("mod-cta"); return this; }
  removeCta() { this.el.removeClass("mod-cta"); return this; }
  setWarning() { this.el.addClass("mod-warning"); return this; }
  setClass(cls) { this.el.addClass(cls); return this; }
  onClick(callback) { this.el.addEventListener("click", callback); return this; }
}

class Input extends Control {
  constructor(el, event) {
    super(el);
    el.addEventListener(event, () => this.changed?.(this.getValue()));
  }
  setValue(value) { this.el.value = value; return this; }
  getValue() { return this.el.value; }
  setPlaceholder(text) { this.el.placeholder = text; return this; }
  onChange(fn) { this.changed = fn; return this; }
}

class Dropdown extends Input {
  constructor(parent) { super(parent.createEl("select"), "change"); this.selectEl = this.el; }
  addOption(value, text) { this.el.createEl("option", { text, value }); return this; }
  addOptions(values) { for (const [key, label] of Object.entries(values)) this.addOption(key, label); return this; }
}

class Toggle extends Input {
  constructor(parent) {
    const container = parent.createDiv("checkbox-container");
    super(container.createEl("input", { type: "checkbox" }), "change");
    this.toggleEl = container;
    this.el.addEventListener("change", () => this.setValue(this.el.checked));
    container.addEventListener("click", event => { if (event.target === container) this.el.click(); });
  }
  setValue(value) { this.el.checked = value; this.toggleEl.toggleClass("is-enabled", value); return this; }
  getValue() { return this.el.checked; }
}

class Slider extends Input {
  constructor(parent) { super(parent.createEl("input", { type: "range" }), "input"); this.sliderEl = this.el; }
  setLimits(min, max, step) { Object.assign(this.el, { min, max, step }); return this; }
  getValue() { return Number(this.el.value); }
  setDynamicTooltip() { this.el.addEventListener("input", () => this.setTooltip(this.el.value)); return this; }
}

export class Setting {
  constructor(parent) {
    this.settingEl = parent.createDiv("setting-item");
    this.infoEl = this.settingEl.createDiv("setting-item-info");
    this.nameEl = this.infoEl.createDiv("setting-item-name");
    this.descEl = this.infoEl.createDiv("setting-item-description");
    this.controlEl = this.settingEl.createDiv("setting-item-control");
    this.components = [];
  }
  setName(text) { this.nameEl.setText(text); return this; }
  setDesc(text) { this.descEl.setText(text); return this; }
  setHeading() { return this.setClass("setting-item-heading"); }
  setClass(cls) { this.settingEl.addClass(cls); return this; }
  setDisabled(value) { for (const c of this.components) c.setDisabled(value); return this; }
  then(callback) { callback(this); return this; }
  #add(control, fn) { this.components.push(control); fn(control); return this; }
  #text(tag, fn) {
    const input = new Input(this.controlEl.createEl(tag), "input");
    input.inputEl = input.el;
    return this.#add(input, fn);
  }
  addText(fn) { return this.#text("input", fn); }
  addTextArea(fn) { return this.#text("textarea", fn); }
  addButton(fn) { return this.#add(new ButtonComponent(this.controlEl), fn); }
  addExtraButton(fn) {
    const button = new ButtonComponent(this.controlEl);
    button.extraSettingsEl = button.el;
    return this.#add(button, fn);
  }
  addToggle(fn) { return this.#add(new Toggle(this.controlEl), fn); }
  addDropdown(fn) { return this.#add(new Dropdown(this.controlEl), fn); }
  addSlider(fn) { return this.#add(new Slider(this.controlEl), fn); }
}

export class SettingGroup {
  constructor(parent) { this.containerEl = parent.createDiv("setting-group"); this.headingEl = this.containerEl.createDiv("setting-group-heading"); }
  setHeading(text) { this.headingEl.setText(text); return this; }
  addSetting(fn) { fn(new Setting(this.containerEl)); return this; }
}
