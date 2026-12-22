const SVG = "http://www.w3.org/2000/svg";
const optionsOf = options => (typeof options === "string" ? { cls: options } : options ?? {});

export function installObsidianHelpers(realm, classes) {
  const { Node, Element, HTMLElement, SVGElement, Document, DocumentFragment, UIEvent, Event } = classes;
  const { document } = realm;
  const add = (prototypes, members) => {
    for (const prototype of [prototypes].flat()) for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(members))) Object.defineProperty(prototype, name, { ...descriptor, enumerable: false, configurable: true });
  };
  const isKind = (value, view, type) => value instanceof type || (typeof view?.[type?.name] === "function" && value instanceof view[type.name]);
  const put = (element, { parent, prepend }) => { if (parent) parent.insertBefore(element, prepend ? parent.firstChild : null); };

  const createEl = (tag, options, callback) => {
    const element = document.createElement(tag);
    const { cls, text, attr, title, value, placeholder, type, href, ...rest } = optionsOf(options);
    if (cls) element.className = [cls].flat().join(" ");
    if (text) element.setText(text);
    if (attr) element.setAttrs(attr);
    if (title !== undefined) element.title = title;
    if (value !== undefined && ["input", "select", "option"].includes(element.localName)) element.value = value;
    if (type && ["input", "style"].includes(element.localName)) element.setAttribute("type", type);
    if (placeholder && element.localName === "input") element.placeholder = placeholder;
    if (href && ["a", "link", "base"].includes(element.localName)) element.setAttribute("href", href);
    callback?.(element);
    put(element, rest);
    for (const [name, listener] of Object.entries(rest)) if (name.startsWith("on") && typeof listener === "function") element.addEventListener(name.slice(2), listener);
    return element;
  };
  const createSvg = (tag, options, callback) => {
    const element = document.createElementNS(SVG, tag);
    const { cls, attr, ...rest } = optionsOf(options);
    if (cls) element.classList.add(...[cls].flat());
    if (attr) element.setAttrs(attr);
    callback?.(element);
    put(element, rest);
    return element;
  };
  const createFragment = callback => {
    const fragment = document.createDocumentFragment();
    callback?.(fragment);
    return fragment;
  };

  add(Node.prototype, {
    detach() { this.parentNode?.removeChild(this); },
    empty() { while (this.lastChild) this.removeChild(this.lastChild); },
    insertAfter(node, reference) {
      this.insertBefore(node, reference ? reference.nextSibling : this.firstChild);
      return node;
    },
    indexOf(node) { return [...this.childNodes].indexOf(node); },
    setChildrenInPlace(wanted) {
      const keep = new Set(wanted);
      let at = this.firstChild;
      for (const node of wanted) {
        while (at && !keep.has(at)) {
          const gone = at;
          at = at.nextSibling;
          this.removeChild(gone);
        }
        if (node === at) at = at.nextSibling;
        else this.insertBefore(node, at);
      }
      while (at) {
        const gone = at;
        at = at.nextSibling;
        this.removeChild(gone);
      }
    },
    appendText(text) { this.appendChild(document.createTextNode(text)); },
    instanceOf(type) { return this instanceof type || isKind(this, this.win, type) || isKind(this, realm.window, type); },
    get doc() { return this.ownerDocument ?? document; },
    get win() { return this.doc.defaultView ?? realm.window; },
    get constructorWin() { return realm.window; },
    createEl(tag, options, callback) { return createEl(tag, { ...optionsOf(options), parent: this }, callback); },
    createDiv(options, callback) { return this.createEl("div", options, callback); },
    createSpan(options, callback) { return this.createEl("span", options, callback); },
    createSvg(tag, options, callback) { return createSvg(tag, { ...optionsOf(options), parent: this }, callback); },
  });
  add([Element.prototype, DocumentFragment.prototype], {
    getText() { return this.textContent; },
    setText(value) {
      this.empty();
      if (value !== null && typeof value === "object" && value.nodeType) this.appendChild(value);
      else this.textContent = String(value);
    },
    find(selector) { return this.querySelector(selector); },
    findAll(selector) { return [...this.querySelectorAll(selector)]; },
  });
  add(Element.prototype, {
    addClass(...names) { this.addClasses(names); },
    addClasses(names) { for (const name of names ?? []) this.classList.add(name); },
    removeClass(...names) { this.removeClasses(names); },
    removeClasses(names) { for (const name of names ?? []) this.classList.remove(name); },
    toggleClass(names, on) {
      if (on) this.addClasses([names].flat());
      else this.removeClasses([names].flat());
    },
    hasClass(name) { return this.classList.contains(name); },
    setAttr(name, value) {
      if (value === null) this.removeAttribute(name);
      else this.setAttribute(name, String(value));
    },
    setAttrs(attributes) { for (const [name, value] of Object.entries(attributes)) this.setAttr(name, value); },
    getAttr(name) { return this.getAttribute(name); },
    matchParent(selector, last) {
      for (let at = this; at; at = at.parentElement) {
        if (at.matches(selector)) return at;
        if (at === last) return null;
      }
      return null;
    },
    getCssPropertyValue(name) { return this.win.getComputedStyle(this).getPropertyValue(name).trim(); },
    isActiveElement() { return this.doc.activeElement === this && this.win === realm.dom.activeWindow; },
    findAllSelf(selector) { return [...(this.matches(selector) ? [this] : []), ...this.querySelectorAll(selector)]; },
  });
  add([HTMLElement.prototype, SVGElement.prototype], {
    setCssStyles(styles) { Object.assign(this.style, styles); },
    setCssProps(properties) { for (const [name, value] of Object.entries(properties)) this.style.setProperty(name, value); },
  });

  const delegates = new WeakMap();
  const delegation = {
    on(type, selector, listener, options) {
      const heard = event => {
        const match = event.target.matchParent?.(selector, event.currentTarget);
        if (match) listener.call(this, event, match);
      };
      if (!delegates.has(this)) delegates.set(this, []);
      delegates.get(this).push({ type, selector, listener, options, heard });
      this.addEventListener(type, heard, options);
    },
    off(type, selector, listener, options) {
      const own = delegates.get(this) ?? [];
      for (const entry of own.filter(item => item.type === type && item.selector === selector && item.listener === listener && item.options === options)) {
        this.removeEventListener(type, entry.heard, options);
        own.splice(own.indexOf(entry), 1);
      }
    },
  };
  add([HTMLElement.prototype, Document.prototype], delegation);
  const insertions = new WeakMap();
  add(HTMLElement.prototype, {
    show() {
      if (this.style.display !== "none") return;
      this.style.display = this.getAttribute("data-display") ?? "";
      this.removeAttribute("data-display");
    },
    hide() {
      const { display } = this.style;
      if (display === "none") return;
      this.style.display = "none";
      if (display) this.setAttribute("data-display", display);
      else this.removeAttribute("data-display");
    },
    toggle(on) {
      if (on) this.show();
      else this.hide();
    },
    toggleVisibility(on) { this.style.visibility = on ? "" : "hidden"; },
    isShown() { return Boolean(this.offsetParent); },
    addEventListeners(listeners) { for (const [type, listener] of Object.entries(listeners)) if (typeof listener === "function") this.addEventListener(type, listener); },
    onClickEvent(listener, options) {
      this.addEventListener("click", listener, options);
      this.addEventListener("auxclick", listener, options);
    },
    trigger(type) { this.dispatchEvent(new Event(type, { bubbles: true })); },
    onNodeInserted(listener, once) {
      const heard = event => {
        if (!this.isShown() || event.animationName !== "node-inserted" || event.target !== this) return;
        if (once) stop();
        listener();
      };
      const stop = () => {
        this.removeEventListener("animationstart", heard);
        insertions.set(this, (insertions.get(this) ?? 1) - 1);
        if (!insertions.get(this)) this.removeClass("node-insert-event");
      };
      insertions.set(this, (insertions.get(this) ?? 0) + 1);
      this.addClass("node-insert-event");
      this.addEventListener("animationstart", heard);
      if (this.isConnected) realm.inserted([this]);
      return stop;
    },
    onWindowMigrated(listener) {
      let { win } = this;
      return this.onNodeInserted(() => {
        if (this.win === win) return;
        win = this.win;
        listener(win);
      });
    },
  });
  add(UIEvent.prototype, {
    get targetNode() { return this.target; },
    get win() { return this.view ?? realm.window; },
    get doc() { return this.win.document; },
    instanceOf(type) { return this instanceof type || isKind(this, this.view, type); },
  });
  return {
    createEl, createSvg, createFragment,
    createDiv: (options, callback) => createEl("div", options, callback),
    createSpan: (options, callback) => createEl("span", options, callback),
    fish: selector => document.querySelector(selector),
    fishAll: selector => [...document.querySelectorAll(selector)],
    ready: callback => callback(),
    nextFrame: () => new Promise(resolve => realm.clock.requestAnimationFrame(() => resolve())),
    isBoolean: value => typeof value === "boolean",
  };
}
