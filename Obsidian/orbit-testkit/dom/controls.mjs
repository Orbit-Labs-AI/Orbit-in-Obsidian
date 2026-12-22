import { KEY, inside } from "./nodes.mjs";
import { ACTIVATION } from "./events.mjs";
import { HTML } from "./markup.mjs";

const INPUT_TYPES = new Set(["hidden", "text", "search", "tel", "url", "email", "password", "date", "month", "week", "time", "datetime-local", "number", "range", "color", "checkbox", "radio", "file", "submit", "image", "reset", "button"]);
const CHECKED_TYPES = new Set(["checkbox", "radio"]);
const PLAIN_TYPES = new Set(["submit", "image", "reset", "button", "hidden"]);
const CARET_TYPES = new Set(["text", "search", "tel", "url", "password"]);
const ONE_LINE_TYPES = new Set([...CARET_TYPES, "email"]);
const DISABLEABLE = "button, input, select, textarea, fieldset, option, optgroup";
const NUMBER = /^-?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/i;
const TAGS = {
  HTMLDivElement: "div", HTMLSpanElement: "span", HTMLParagraphElement: "p", HTMLAnchorElement: "a", HTMLButtonElement: "button", HTMLInputElement: "input", HTMLTextAreaElement: "textarea", HTMLSelectElement: "select", HTMLOptionElement: "option", HTMLOptGroupElement: "optgroup",
  HTMLLabelElement: "label", HTMLFormElement: "form", HTMLFieldSetElement: "fieldset", HTMLDetailsElement: "details", HTMLImageElement: "img", HTMLCanvasElement: "canvas", HTMLStyleElement: "style", HTMLLinkElement: "link", HTMLScriptElement: "script", HTMLIFrameElement: "iframe",
  HTMLUListElement: "ul", HTMLOListElement: "ol", HTMLLIElement: "li", HTMLPreElement: "pre", HTMLHeadingElement: "h1 h2 h3 h4 h5 h6", HTMLTableElement: "table", HTMLTableRowElement: "tr", HTMLTableCellElement: "td th", HTMLTableSectionElement: "tbody thead tfoot", HTMLHRElement: "hr", HTMLBRElement: "br",
  HTMLProgressElement: "progress", HTMLMeterElement: "meter", HTMLDialogElement: "dialog", HTMLBodyElement: "body", HTMLHtmlElement: "html", HTMLHeadElement: "head", HTMLTitleElement: "title", HTMLMetaElement: "meta", HTMLBaseElement: "base", HTMLVideoElement: "video", HTMLAudioElement: "audio", HTMLQuoteElement: "blockquote q", HTMLTimeElement: "time", HTMLTemplateElement: "template", HTMLDataListElement: "datalist", HTMLModElement: "ins del", HTMLSourceElement: "source", HTMLPictureElement: "picture", HTMLDListElement: "dl", HTMLOutputElement: "output",
};
const PLAIN_TAGS = new Set("abbr address article aside b bdi bdo cite code dd dfn dt em figcaption figure footer header hgroup i kbd main mark nav noscript rp rt ruby s samp section small strong sub summary sup u var wbr search center".split(" "));

const oneLine = text => text.replace(/[\r\n]/g, "");
const normalLines = text => text.replace(/\r\n?/g, "\n");
const validDate = text => /^\d{4}-\d{2}-\d{2}$/.test(text) && new Date(text + "T00:00:00Z").toISOString().slice(0, 10) === text;
const isDate = text => { try { return validDate(text); } catch { return false; } };

export function createControlClasses(realm, { HTMLElement, tools }) {
  const { failure, events } = realm;
  const { reflect, elementList, elementsBelow, documentOf, rootOf } = tools;
  const classes = {};
  for (const name of Object.keys(TAGS)) classes[name] = { [name]: class extends HTMLElement {} }[name];
  classes.HTMLUnknownElement = class HTMLUnknownElement extends HTMLElement {};
  const byTag = new Map(Object.entries(TAGS).flatMap(([name, tags]) => tags.split(" ").map(tag => [tag, classes[name]])));
  const classFor = tag => byTag.get(tag) ?? (PLAIN_TAGS.has(tag) || tag.includes("-") ? HTMLElement : classes.HTMLUnknownElement);

  const { HTMLAnchorElement, HTMLButtonElement, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, HTMLOptionElement, HTMLLabelElement, HTMLFormElement, HTMLDetailsElement, HTMLImageElement, HTMLCanvasElement, HTMLDialogElement, HTMLProgressElement, HTMLIFrameElement } = classes;
  const extend = (Class, members) => Object.defineProperties(Class.prototype, Object.getOwnPropertyDescriptors(members));
  const isDisabled = element => element.matches(DISABLEABLE) && (element.hasAttribute("disabled") || Boolean(element.closest("fieldset[disabled]") && !element.closest("legend")));
  const formOf = element => (element.getAttribute("form") ? documentOf(element).getElementById(element.getAttribute("form")) : element.closest("form"));
  const fire = (target, type, init = { bubbles: true }, trusted = true) => realm.dispatch(target, new events.Event(type, init), trusted);

  reflect(HTMLAnchorElement, { target: "target", rel: "rel", download: "download", hreflang: "hreflang", type: "type" });
  extend(HTMLAnchorElement, {
    get href() {
      const value = this.getAttribute("href");
      if (value === null) return "";
      return URL.canParse(value, "app://obsidian.md/index.html") ? new URL(value, "app://obsidian.md/index.html").href : value;
    },
    set href(value) { this.setAttribute("href", value); },
    get text() { return this.textContent; },
    set text(value) { this.textContent = value; },
    get takesTab() { return true; },
    get dragsByItself() { return this.hasAttribute("href"); },
    [ACTIVATION]() { return this.hasAttribute("href") ? { after: event => realm.followLink(this, event) } : null; },
  });
  for (const part of ["protocol", "hostname", "host", "pathname", "search", "hash", "origin", "port"]) Object.defineProperty(HTMLAnchorElement.prototype, part, { get() { return URL.canParse(this.href) ? new URL(this.href)[part] : ""; } });

  const control = {
    get form() { return formOf(this); },
    get labels() { return tools.nodeList(() => [...elementsBelow(rootOf(this))].filter(element => element.localName === "label" && element.control === this)); },
    get willValidate() { return !isDisabled(this); },
    get validationMessage() { return inside(this).problem ?? (this.required && !this.value ? "Please fill out this field." : ""); },
    get validity() { const valid = !this.validationMessage; return { valid, valueMissing: Boolean(this.required) && !this.value, customError: Boolean(inside(this).problem) }; },
    setCustomValidity(text) { inside(this).problem = text ? String(text) : null; },
    checkValidity() {
      if (this.validity.valid) return true;
      fire(this, "invalid", { cancelable: true });
      return false;
    },
    reportValidity() { return this.checkValidity(); },
  };
  for (const Class of [HTMLButtonElement, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement]) {
    reflect(Class, { name: "name" }, { disabled: "disabled", required: "required" });
    extend(Class, { get takesTab() { return true; } });
    extend(Class, control);
  }
  for (const Class of [HTMLOptionElement, classes.HTMLFieldSetElement, classes.HTMLOptGroupElement]) reflect(Class, {}, { disabled: "disabled" });

  reflect(HTMLButtonElement, { value: "value" });
  extend(HTMLButtonElement, {
    get type() { const type = (this.getAttribute("type") ?? "").toLowerCase(); return ["button", "reset", "submit"].includes(type) ? type : "submit"; },
    set type(value) { this.setAttribute("type", value); },
    [ACTIVATION]() { return isDisabled(this) ? null : { after: () => actInForm(this) }; },
  });
  const actInForm = element => {
    const form = formOf(element);
    if (!form || !form.isConnected) return;
    if (element.type === "submit" || element.type === "image") form.requestSubmit(element);
    if (element.type === "reset") form.reset();
  };

  const caret = {
    get selectionStart() { return this.hasCaret ? stateOf(this).start : null; },
    set selectionStart(value) { this.setSelectionRange(value, Math.max(Number(value), stateOf(this).end), this.selectionDirection); },
    get selectionEnd() { return this.hasCaret ? stateOf(this).end : null; },
    set selectionEnd(value) { this.setSelectionRange(Math.min(stateOf(this).start, Number(value)), value, this.selectionDirection); },
    get selectionDirection() { return this.hasCaret ? stateOf(this).direction : null; },
    set selectionDirection(value) { stateOf(this).direction = value; },
    setSelectionRange(start, end, direction = "none") {
      if (!this.hasCaret) throw failure("InvalidStateError", "The input element's type ('" + this.type + "') does not support selection.");
      const last = Math.min(Math.max(0, Number(end) || 0), this.value.length);
      Object.assign(stateOf(this), { start: Math.min(Math.max(0, Number(start) || 0), last), end: last, direction });
    },
    setRangeText(text, start = this.selectionStart, end = this.selectionEnd, mode = "preserve") {
      const { value } = this;
      const own = stateOf(this);
      const before = { start: own.start, end: own.end };
      const [from, to] = [Math.min(start, value.length), Math.min(end, value.length)];
      const change = text.length - (to - from);
      own.value = value.slice(0, from) + text + value.slice(to);
      own.dirty = true;
      const moved = at => (at > to ? at + change : at > from ? from + (at === before.end ? text.length : 0) : at);
      const [first, last] = { select: [from, from + text.length], start: [from, from], end: [from + text.length, from + text.length], preserve: [moved(before.start), moved(before.end)] }[mode];
      this.setSelectionRange(first, last);
      realm.changed(documentOf(this), this, null);
    },
    select() {
      if (!this.hasCaret) return;
      Object.assign(stateOf(this), { start: 0, end: this.value.length, direction: "none" });
      realm.later(() => fire(this, "select"));
    },
  };
  const stateOf = element => (inside(element).control ??= { value: null, dirty: false, checked: null, start: 0, end: 0, direction: "none", indeterminate: false, files: [] });
  const setText = (element, text) => {
    const own = stateOf(element);
    const before = element.value;
    Object.assign(own, { value: text, dirty: true });
    if (text !== before) Object.assign(own, { start: text.length, end: text.length, direction: "none" });
    realm.changed(documentOf(element), element, null);
  };

  reflect(HTMLInputElement, { placeholder: "placeholder", min: "min", max: "max", step: "step", accept: "accept", pattern: "pattern", autocomplete: "autocomplete", alt: "alt", src: "src" }, { readOnly: "readonly", multiple: "multiple", defaultChecked: "checked" }, { maxLength: ["maxlength", -1], minLength: ["minlength", -1], size: ["size", 20] });
  extend(HTMLInputElement, caret);
  extend(HTMLInputElement, {
    get type() { const type = (this.getAttribute("type") ?? "text").toLowerCase(); return INPUT_TYPES.has(type) ? type : "text"; },
    set type(value) { this.setAttribute("type", value); },
    get hasCaret() { return CARET_TYPES.has(this.type); },
    get defaultValue() { return this.getAttribute("value") ?? ""; },
    set defaultValue(value) { this.setAttribute("value", value); },
    get value() {
      const { type } = this;
      if (type === "file") return stateOf(this).files.length ? "C:\\fakepath\\" + stateOf(this).files[0].name : "";
      if (CHECKED_TYPES.has(type)) return this.getAttribute("value") ?? "on";
      if (PLAIN_TYPES.has(type)) return this.getAttribute("value") ?? "";
      const own = stateOf(this);
      return cleaned(type, own.dirty ? own.value : this.defaultValue, this);
    },
    set value(value) {
      const text = value === null ? "" : String(value);
      if (this.type === "file") {
        if (text) throw failure("InvalidStateError", "This input element accepts a filename, which may only be programmatically set to the empty string.");
        stateOf(this).files = [];
      } else if (CHECKED_TYPES.has(this.type) || PLAIN_TYPES.has(this.type)) this.setAttribute("value", text);
      else setText(this, cleaned(this.type, text, this));
    },
    get checked() { return stateOf(this).checked ?? this.hasAttribute("checked"); },
    set checked(value) {
      stateOf(this).checked = Boolean(value);
      if (value && this.type === "radio") for (const other of radioGroup(this)) if (other !== this) stateOf(other).checked = false;
      realm.changed(documentOf(this), this, null);
    },
    get indeterminate() { return stateOf(this).indeterminate; },
    set indeterminate(value) { stateOf(this).indeterminate = Boolean(value); },
    get valueAsNumber() { return ["number", "range"].includes(this.type) && this.value !== "" ? Number(this.value) : this.type === "date" && this.value ? Date.parse(this.value) : Number.NaN; },
    set valueAsNumber(value) { this.value = this.type === "date" ? new Date(value).toISOString().slice(0, 10) : String(value); },
    get valueAsDate() { return this.type === "date" && this.value ? new Date(this.value) : null; },
    get files() { return this.type === "file" ? stateOf(this).files : null; },
    set files(list) { stateOf(this).files = [...list]; },
    get list() { return this.getAttribute("list") ? documentOf(this).getElementById(this.getAttribute("list")) : null; },
    showPicker() { realm.pickers.push(this); },
    stepUp(count = 1) { this.value = String((Number(this.value) || 0) + count * (Number(this.step) || 1)); },
    stepDown(count = 1) { this.stepUp(-count); },
    copyState(copy) {
      const own = inside(this).control;
      if (own) inside(copy).control = { ...own };
    },
    attributeChanged(name, before, value) {
      if (name !== "type") return;
      const keepsState = type => !CHECKED_TYPES.has(type) && !PLAIN_TYPES.has(type) && type !== "file";
      const own = inside(this).control;
      if (own?.dirty && own.value && keepsState((before ?? "text").toLowerCase()) && !keepsState((value ?? "text").toLowerCase())) this.setAttribute("value", own.value);
    },
    [ACTIVATION]() {
      if (isDisabled(this)) return null;
      if (!CHECKED_TYPES.has(this.type)) return PLAIN_TYPES.has(this.type) ? { after: () => actInForm(this) } : null;
      return {
        before: () => {
          const own = stateOf(this);
          const group = this.type === "radio" ? radioGroup(this).map(radio => [radio, radio.checked]) : [];
          const before = { checked: own.checked, indeterminate: own.indeterminate };
          const was = this.checked;
          this.checked = this.type === "radio" || !was;
          own.indeterminate = false;
          own.changedByClick = was !== this.checked;
          return () => {
            Object.assign(own, before);
            for (const [radio, checked] of group) stateOf(radio).checked = checked;
          };
        },
        after: () => {
          if (!stateOf(this).changedByClick || !this.isConnected) return;
          fire(this, "input");
          fire(this, "change");
        },
      };
    },
  });
  const cleaned = (type, value, input) => {
    if (ONE_LINE_TYPES.has(type)) return oneLine(value);
    if (type === "number") return NUMBER.test(value) ? value : "";
    if (type === "date") return isDate(value) ? value : "";
    if (type === "time") return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?$/.test(value) ? value : "";
    if (type === "color") return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "#000000";
    if (type === "range") {
      const [low, high] = [Number(input.min || 0), Number(input.max || 100)];
      return String(NUMBER.test(value) ? Math.min(Math.max(Number(value), low), high) : low + (high - low) / 2);
    }
    return value;
  };
  const radioGroup = radio => [...elementsBelow(formOf(radio) ?? rootOf(radio))].filter(element => element.localName === "input" && element.type === "radio" && element.name && element.name === radio.name && formOf(element) === formOf(radio));

  reflect(HTMLTextAreaElement, { placeholder: "placeholder", wrap: "wrap", autocomplete: "autocomplete" }, { readOnly: "readonly" }, { rows: ["rows", 2], cols: ["cols", 20], maxLength: ["maxlength", -1], minLength: ["minlength", -1] });
  extend(HTMLTextAreaElement, caret);
  extend(HTMLTextAreaElement, {
    get type() { return "textarea"; },
    get hasCaret() { return true; },
    get textLength() { return this.value.length; },
    get defaultValue() { return this.textContent; },
    set defaultValue(value) { this.textContent = value; },
    get value() { const own = stateOf(this); return own.dirty ? own.value : normalLines(this.textContent); },
    set value(value) { setText(this, normalLines(value === null ? "" : String(value))); },
    copyState(copy) { if (stateOf(this).dirty) inside(copy).control = { ...inside(this).control }; },
  });

  extend(HTMLOptionElement, {
    get value() { return this.getAttribute("value") ?? this.text; },
    set value(value) { this.setAttribute("value", value); },
    get text() { return this.textContent.trim().replace(/\s+/g, " "); },
    set text(value) { this.textContent = value; },
    get label() { return this.getAttribute("label") ?? this.text; },
    set label(value) { this.setAttribute("label", value); },
    get index() { return Math.max(0, [...(this.closest("select")?.options ?? [])].indexOf(this)); },
    get selected() { const select = this.closest("select"); return select ? chosen(select).includes(this) : stateOf(this).checked ?? this.hasAttribute("selected"); },
    set selected(value) {
      const select = this.closest("select");
      if (select && !select.multiple) for (const option of select.options) stateOf(option).checked = false;
      stateOf(this).checked = Boolean(value);
      realm.changed(documentOf(this), this, null);
    },
  });
  const chosen = select => {
    const options = [...select.options];
    const marked = options.filter(option => stateOf(option).checked ?? option.hasAttribute("selected"));
    if (select.multiple) return marked;
    if (marked.length) return marked.slice(-1);
    return stateOf(select).none ? [] : options.filter(option => !option.disabled).slice(0, 1);
  };
  reflect(HTMLSelectElement, {}, { multiple: "multiple" }, { size: ["size", 0] });
  extend(HTMLSelectElement, {
    get type() { return this.multiple ? "select-multiple" : "select-one"; },
    get options() { return elementList(() => [...elementsBelow(this)].filter(element => element.localName === "option")); },
    get length() { return this.options.length; },
    get selectedOptions() { return elementList(() => chosen(this)); },
    get selectedIndex() { return [...this.options].indexOf(chosen(this)[0]); },
    set selectedIndex(index) { choose(this, this.options[index] ?? null); },
    get value() { return chosen(this)[0]?.value ?? ""; },
    set value(value) { choose(this, [...this.options].find(option => option.value === String(value)) ?? null); },
    add(option, before = null) { this.insertBefore(option, typeof before === "number" ? this.options[before] ?? null : before); },
    item(index) { return this.options[index] ?? null; },
    showPicker() { realm.pickers.push(this); },
  });
  const choose = (select, option) => {
    for (const other of select.options) stateOf(other).checked = other === option;
    stateOf(select).none = !option;
    realm.changed(documentOf(select), select, null);
  };

  reflect(HTMLLabelElement, { htmlFor: "for" });
  extend(HTMLLabelElement, {
    get control() {
      if (this.hasAttribute("for")) return rootOf(this).getElementById?.(this.htmlFor) ?? null;
      return this.querySelector("button, input:not([type=hidden]), select, textarea, meter, progress, output");
    },
    [ACTIVATION](event) {
      const { control: wanted } = this;
      if (!wanted || wanted.contains(event.target) || event.target.closest?.("a[href], button, input, select, textarea, label") !== this) return null;
      return { after: () => {
        if (isDisabled(wanted)) return;
        wanted.focus();
        realm.dispatch(wanted, new events.PointerEvent("click", { bubbles: true, cancelable: true, composed: true, view: realm.window, metaKey: event.metaKey, shiftKey: event.shiftKey }), event.isTrusted);
      } };
    },
  });

  reflect(HTMLFormElement, { action: "action", method: "method", name: "name", target: "target" }, { noValidate: "novalidate" });
  extend(HTMLFormElement, {
    get elements() {
      const list = elementList(() => [...elementsBelow(rootOf(this))].filter(element => element.matches("button, input:not([type=image]), select, textarea, fieldset, output") && formOf(element) === this));
      return new Proxy(list, { get: (target, name) => {
        if (typeof name !== "string" || name in target) {
          const value = Reflect.get(target, name, target);
          return typeof value === "function" ? value.bind(target) : value;
        }
        const named = [...target].filter(element => element.name === name || element.id === name);
        return named.length > 1 ? Object.assign(tools.nodeList(() => named), { value: named.find(element => element.checked)?.value ?? "" }) : named[0];
      } });
    },
    get length() { return this.elements.length; },
    requestSubmit(submitter = null) {
      if (submitter && formOf(submitter) !== this) throw failure("NotFoundError", "The specified element is not owned by this form element.");
      if (!this.noValidate && [...this.elements].some(element => element.checkValidity?.() === false)) return;
      const goesOn = realm.dispatch(this, new events.SubmitEvent("submit", { bubbles: true, cancelable: true, submitter }), true);
      if (goesOn) realm.navigations.push({ kind: "submit", form: this });
    },
    submit() { realm.navigations.push({ kind: "submit", form: this }); },
    reset() {
      if (!fire(this, "reset", { bubbles: true, cancelable: true })) return;
      for (const element of this.elements) {
        inside(element).control = undefined;
        for (const option of element.options ?? []) inside(option).control = undefined;
      }
    },
    checkValidity() { return [...this.elements].every(element => element.checkValidity?.() ?? true); },
    reportValidity() { return this.checkValidity(); },
  });

  reflect(HTMLDetailsElement, { name: "name" }, { open: "open" });
  extend(HTMLDetailsElement, {
    attributeChanged(name, before, value) {
      if (name !== "open" || (before === null) === (value === null)) return;
      const own = inside(this);
      if (own.toggling) return;
      own.toggling = { oldState: before === null ? "closed" : "open" };
      realm.later(() => {
        const { oldState } = own.toggling;
        own.toggling = null;
        realm.dispatch(this, new events.ToggleEvent("toggle", { oldState, newState: this.open ? "open" : "closed" }), true);
      });
    },
  });

  reflect(HTMLDialogElement, {}, { open: "open" });
  extend(HTMLDialogElement, {
    get returnValue() { return inside(this).returnValue ?? ""; },
    set returnValue(value) { inside(this).returnValue = String(value); },
    show() { this.open = true; },
    showModal() {
      if (this.open) throw failure("InvalidStateError", "Failed to execute 'showModal' on 'HTMLDialogElement': The dialog is already open.");
      if (!this.isConnected) throw failure("InvalidStateError", "Failed to execute 'showModal' on 'HTMLDialogElement': The element is not in a Document.");
      this.open = true;
      inside(this).before = documentOf(this).activeElement;
      (this.querySelector("[autofocus]") ?? this.querySelector("button, input, select, textarea, a[href], [tabindex]"))?.focus();
    },
    close(value) {
      if (!this.open) return;
      this.open = false;
      if (value !== undefined) this.returnValue = value;
      inside(this).before?.focus?.();
      realm.later(() => fire(this, "close", {}));
    },
  });

  reflect(HTMLImageElement, { alt: "alt", srcset: "srcset", loading: "loading", decoding: "decoding", crossOrigin: "crossorigin", referrerPolicy: "referrerpolicy" });
  extend(HTMLImageElement, {
    get src() { const value = this.getAttribute("src"); return value === null ? "" : URL.canParse(value, "app://obsidian.md/index.html") ? new URL(value, "app://obsidian.md/index.html").href : value; },
    set src(value) { this.setAttribute("src", value); },
    get dragsByItself() { return true; },
    get complete() { return !this.hasAttribute("src") || inside(this).image !== undefined; },
    get naturalWidth() { return inside(this).image?.width ?? 0; },
    get naturalHeight() { return inside(this).image?.height ?? 0; },
    get width() { return Number.parseInt(this.getAttribute("width") ?? "", 10) || this.offsetWidth || this.naturalWidth; },
    set width(value) { this.setAttribute("width", value); },
    get height() { return Number.parseInt(this.getAttribute("height") ?? "", 10) || this.offsetHeight || this.naturalHeight; },
    set height(value) { this.setAttribute("height", value); },
    attributeChanged(name, before, value) {
      if (name !== "src") return;
      inside(this).image = undefined;
      if (value !== null) realm.imageWanted(this);
    },
    decode() { return inside(this).image ? Promise.resolve() : Promise.reject(failure("EncodingError", "The source image cannot be decoded.")); },
  });

  reflect(HTMLCanvasElement, {}, {}, { width: ["width", 300], height: ["height", 150] });
  extend(HTMLCanvasElement, {
    getContext(kind) {
      if (kind !== "2d") return null;
      return (inside(this).context ??= realm.createContext(this));
    },
    toDataURL(type = "image/png") { return "data:" + type + ";base64,"; },
    toBlob(done, type = "image/png") { realm.later(() => done(new Blob([], { type }))); },
  });
  extend(HTMLProgressElement, {
    get max() { return Number(this.getAttribute("max")) || 1; },
    set max(value) { this.setAttribute("max", value); },
    get value() { return Math.min(Number(this.getAttribute("value")) || 0, this.max); },
    set value(value) { this.setAttribute("value", value); },
    get position() { return this.hasAttribute("value") ? this.value / this.max : -1; },
  });
  reflect(classes.HTMLTableCellElement, {}, {}, { colSpan: ["colspan", 1], rowSpan: ["rowspan", 1] });
  reflect(classes.HTMLLinkElement, { rel: "rel", href: "href", type: "type", media: "media" });
  reflect(classes.HTMLStyleElement, { media: "media", type: "type" });
  reflect(classes.HTMLScriptElement, { src: "src", type: "type" }, { async: "async", defer: "defer" });
  reflect(HTMLIFrameElement, { src: "src", srcdoc: "srcdoc", allow: "allow", name: "name", loading: "loading" });
  extend(HTMLIFrameElement, { get sandbox() { return this.getAttribute("sandbox") ?? ""; }, set sandbox(value) { this.setAttribute("sandbox", value); }, get contentWindow() { return null; }, get contentDocument() { return null; } });
  reflect(classes.HTMLOListElement, {}, {}, { start: ["start", 1] });
  for (const Class of [classes.HTMLVideoElement, classes.HTMLAudioElement]) {
    reflect(Class, { src: "src", poster: "poster", preload: "preload" }, { controls: "controls", loop: "loop", autoplay: "autoplay" });
    extend(Class, { get paused() { return !inside(this).playing; }, play() { inside(this).playing = true; return Promise.resolve(); }, pause() { inside(this).playing = false; }, load() {} });
  }

  const summaryOf = details => [...details.children].find(child => child.localName === "summary");
  Object.defineProperty(HTMLElement.prototype, ACTIVATION, {
    configurable: true,
    writable: true,
    value() {
      const details = this.localName === "summary" ? this.parentElement : null;
      return details?.localName === "details" && summaryOf(details) === this ? { after: () => { details.open = !details.open; } } : null;
    },
  });
  const inheritedTab = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "takesTab").get;
  Object.defineProperty(HTMLElement.prototype, "takesTab", {
    configurable: true,
    get() {
      const details = this.localName === "summary" ? this.parentElement : null;
      return (details?.localName === "details" && summaryOf(details) === this) || this.localName === "iframe" || inheritedTab.call(this);
    },
  });

  class FormData {
    #entries = [];
    constructor(form = undefined, submitter = null) {
      for (const element of form?.elements ?? []) {
        if (!element.name || isDisabled(element)) continue;
        if (element.localName === "button" || ["submit", "image", "reset", "button"].includes(element.type)) {
          if (element === submitter) this.append(element.name, element.value);
        } else if (CHECKED_TYPES.has(element.type)) { if (element.checked) this.append(element.name, element.value); } else if (element.localName === "select") for (const option of element.selectedOptions) this.append(element.name, option.value);
        else if (element.type === "file") for (const file of element.files) this.append(element.name, file);
        else this.append(element.name, element.value);
      }
    }
    append(name, value) { this.#entries.push([String(name), typeof value === "object" ? value : String(value)]); }
    set(name, value) { this.delete(name); this.append(name, value); }
    delete(name) { this.#entries = this.#entries.filter(([key]) => key !== String(name)); }
    get(name) { return this.#entries.find(([key]) => key === String(name))?.[1] ?? null; }
    getAll(name) { return this.#entries.filter(([key]) => key === String(name)).map(([, value]) => value); }
    has(name) { return this.#entries.some(([key]) => key === String(name)); }
    entries() { return this.#entries.values(); }
    keys() { return this.#entries.map(([key]) => key).values(); }
    values() { return this.#entries.map(([, value]) => value).values(); }
    forEach(work) { for (const [key, value] of this.#entries) work(value, key, this); }
    [Symbol.iterator]() { return this.entries(); }
  }

  return { classes, FormData, isDisabled, formOf, stateOf, make: (doc, tag) => new (classFor(tag))(KEY, doc, tag, HTML) };
}
