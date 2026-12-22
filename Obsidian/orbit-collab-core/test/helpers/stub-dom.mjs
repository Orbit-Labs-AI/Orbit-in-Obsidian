import { describeDocument, describeElement, printsAs } from "../../../orbit-testkit/print.mjs";
export const STUB_VIEWPORT_WIDTH_PX = 1280;
export const STUB_VIEWPORT_HEIGHT_PX = 800;

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const DOCUMENT_NODE = 9;
const FRAGMENT_NODE = 11;

export class StubEvent {
  constructor(type, init = {}) {
    for (const [name, value] of Object.entries(init)) this[name] = value;
    this.type = String(type);
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
    this.detail = init.detail ?? null;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.propagationStopped = false;
    this.immediatePropagationStopped = false;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
    this.immediatePropagationStopped = true;
  }
  composedPath() {
    const pathNodes = [];
    for (let node = this.target; node; node = node.parentNode ?? null) pathNodes.push(node);
    return pathNodes;
  }
}

function listenerCapture(options) {
  return typeof options === "boolean" ? options : Boolean(options?.capture);
}

export class StubEventTarget {
  constructor(registry) {
    this.listenerRegistry = registry;
    this.listenersByType = new Map();
    registry.targets.add(this);
  }
  addEventListener(type, listener, options) {
    if (!listener) return;
    const capture = listenerCapture(options);
    const list = this.listenersByType.get(type) ?? [];
    if (list.some(entry => entry.listener === listener && entry.capture === capture)) return;
    list.push({ listener, capture, once: Boolean(options?.once) });
    this.listenersByType.set(type, list);
    const signal = typeof options === "object" ? options?.signal : null;
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", () => this.removeEventListener(type, listener, options), { once: true });
    }
  }
  removeEventListener(type, listener, options) {
    const capture = listenerCapture(options);
    const list = this.listenersByType.get(type);
    if (!list) return;
    const index = list.findIndex(entry => entry.listener === listener && entry.capture === capture);
    if (index >= 0) list.splice(index, 1);
    if (!list.length) this.listenersByType.delete(type);
  }
  listenerCount() {
    let count = 0;
    for (const list of this.listenersByType.values()) count += list.length;
    return count;
  }
  listenerTypes() {
    return [...this.listenersByType.keys()];
  }
  invokeListeners(event, phase) {
    const list = this.listenersByType.get(event.type);
    if (!list) return;
    for (const entry of [...list]) {
      if (event.immediatePropagationStopped) return;
      if (phase === "capture" && !entry.capture) continue;
      if (phase === "bubble" && entry.capture) continue;
      if (entry.once) this.removeEventListener(event.type, entry.listener, entry.capture);
      event.currentTarget = this;
      try {
        if (typeof entry.listener === "function") entry.listener.call(this, event);
        else entry.listener.handleEvent(event);
      } catch (error) {
        this.listenerRegistry.errors.push(error);
      }
    }
  }
  dispatchEvent(event) {
    event.target ??= this;
    const ancestors = [];
    for (let node = this.eventParent?.(); node; node = node.eventParent?.()) ancestors.push(node);
    for (const node of [...ancestors].reverse()) {
      if (event.propagationStopped) break;
      node.invokeListeners(event, "capture");
    }
    if (!event.propagationStopped) {
      this.invokeListeners(event, "capture");
      this.invokeListeners(event, "bubble");
    }
    if (event.bubbles) {
      for (const node of ancestors) {
        if (event.propagationStopped) break;
        node.invokeListeners(event, "bubble");
      }
    }
    return !event.defaultPrevented;
  }
}

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

const selectorCache = new Map();

function parseCompound(text) {
  const compound = { tag: null, id: null, classes: [], attributes: [], negations: [], scope: false, never: false };
  let rest = text;
  const tag = /^([a-zA-Z][\w-]*|\*)/.exec(rest);
  if (tag) {
    if (tag[1] !== "*") compound.tag = tag[1].toUpperCase();
    rest = rest.slice(tag[0].length);
  }
  while (rest.length) {
    let match = /^\.([\w-]+)/.exec(rest);
    if (match) {
      compound.classes.push(match[1]);
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^#([\w-]+)/.exec(rest);
    if (match) {
      compound.id = match[1];
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^\[\s*([\w:-]+)\s*(?:([~^$*|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]/.exec(rest);
    if (match) {
      compound.attributes.push({ name: match[1].toLowerCase(), operator: match[2] ?? null, value: match[3] ?? match[4] ?? match[5] ?? null });
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^:not\(([^()]*)\)/.exec(rest);
    if (match) {
      compound.negations.push(parseSelector(match[1]));
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^:scope/.exec(rest);
    if (match) {
      compound.scope = true;
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^::?[\w-]+(?:\([^()]*\))?/.exec(rest);
    if (match) {
      compound.never = true;
      rest = rest.slice(match[0].length);
      continue;
    }
    compound.never = true;
    break;
  }
  return compound;
}

function parseComplex(text) {
  const steps = [];
  let combinator = null;
  let buffer = "";
  let depth = 0;
  let quote = "";
  const flush = () => {
    if (!buffer) return;
    steps.push({ combinator, compound: parseCompound(buffer) });
    buffer = "";
    combinator = " ";
  };
  for (const char of text) {
    if (quote) {
      buffer += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === "\"" || char === "'") quote = char;
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (depth === 0 && (char === " " || char === ">" || char === "+" || char === "~")) {
      flush();
      if (char !== " ") combinator = char;
      continue;
    }
    buffer += char;
  }
  flush();
  return steps;
}

function parseSelector(selector) {
  const text = String(selector);
  if (!selectorCache.has(text)) selectorCache.set(text, splitTopLevel(text, ",").map(parseComplex));
  return selectorCache.get(text);
}

function attributeMatches(element, { name, operator, value }) {
  const actual = element.getAttribute(name);
  if (actual === null) return false;
  if (operator === null) return true;
  if (operator === "=") return actual === value;
  if (operator === "~=") return actual.split(/\s+/).includes(value);
  if (operator === "^=") return actual.startsWith(value);
  if (operator === "$=") return actual.endsWith(value);
  if (operator === "*=") return actual.includes(value);
  if (operator === "|=") return actual === value || actual.startsWith(`${value}-`);
  return false;
}

function compoundMatches(element, compound, scope) {
  if (compound.never) return false;
  if (compound.scope && element !== scope) return false;
  if (compound.tag && element.tagName !== compound.tag) return false;
  if (compound.id !== null && element.getAttribute("id") !== compound.id) return false;
  for (const name of compound.classes) if (!element.classList.contains(name)) return false;
  for (const attribute of compound.attributes) if (!attributeMatches(element, attribute)) return false;
  for (const negation of compound.negations) if (selectorMatches(element, negation, scope)) return false;
  return true;
}

function complexMatches(element, steps, scope) {
  let index = steps.length - 1;
  if (!compoundMatches(element, steps[index].compound, scope)) return false;
  let current = element;
  while (index > 0) {
    const combinator = steps[index].combinator;
    index -= 1;
    const wanted = steps[index].compound;
    if (combinator === ">") {
      current = current.parentNode;
      if (!current || current.nodeType !== ELEMENT_NODE || !compoundMatches(current, wanted, scope)) return false;
      continue;
    }
    if (combinator === "+" || combinator === "~") return false;
    current = current.parentNode;
    while (current && current.nodeType === ELEMENT_NODE && !compoundMatches(current, wanted, scope)) current = current.parentNode;
    if (!current || current.nodeType !== ELEMENT_NODE) return false;
  }
  return true;
}

function selectorMatches(element, groups, scope) {
  return groups.some(steps => complexMatches(element, steps, scope));
}

function dataAttributeName(property) {
  return `data-${String(property).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
}

function dataPropertyName(attribute) {
  return attribute.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function rootOf(node) {
  let current = node;
  while (current.parentNode) current = current.parentNode;
  return current;
}

export class StubNode extends StubEventTarget {
  constructor(registry, doc, nodeType) {
    super(registry);
    this.nodeType = nodeType;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.childNodes = [];
  }
  eventParent() {
    return this.parentNode ?? null;
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === ELEMENT_NODE ? this.parentNode : null;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes;
    return siblings ? siblings[siblings.indexOf(this) + 1] ?? null : null;
  }
  get previousSibling() {
    const siblings = this.parentNode?.childNodes;
    return siblings ? siblings[siblings.indexOf(this) - 1] ?? null : null;
  }
  get isConnected() {
    return this.ownerDocument !== null && rootOf(this) === this.ownerDocument;
  }
  get textContent() {
    return this.childNodes.map(node => node.textContent).join("");
  }
  set textContent(value) {
    this.replaceChildren();
    const text = String(value ?? "");
    if (text) this.appendChild(this.ownerDocument.createTextNode(text));
  }
  hasChildNodes() {
    return this.childNodes.length > 0;
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  getRootNode() {
    return rootOf(this);
  }
  appendChild(node) {
    return this.insertBefore(node, null);
  }
  insertBefore(node, reference) {
    if (node.nodeType === FRAGMENT_NODE) {
      for (const child of [...node.childNodes]) this.insertBefore(child, reference);
      return node;
    }
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = reference ? this.childNodes.indexOf(reference) : -1;
    if (index < 0) this.childNodes.push(node);
    else this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }
  replaceChild(fresh, old) {
    this.insertBefore(fresh, old);
    this.removeChild(old);
    return old;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node);
  }
  prepend(...nodes) {
    const reference = this.firstChild;
    for (const node of nodes) this.insertBefore(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node, reference);
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    this.append(...nodes);
  }
  before(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    for (const node of nodes) parent.insertBefore(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node, this);
  }
  after(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    const reference = this.nextSibling;
    for (const node of nodes) parent.insertBefore(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node, reference);
  }
  replaceWith(...nodes) {
    if (!this.parentNode) return;
    this.before(...nodes);
    this.remove();
  }
  cloneNode(deep = false) {
    const copy = this.shallowCopy();
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  detach() {
    this.remove();
  }
  get doc() {
    return this.ownerDocument;
  }
  get win() {
    return this.ownerDocument?.defaultView ?? null;
  }
  instanceOf(type) {
    return this instanceof type;
  }
  indexOf(child) {
    return this.childNodes.indexOf(child);
  }
}
printsAs(StubNode, describeElement);

export class StubText extends StubNode {
  constructor(registry, doc, text, nodeType = TEXT_NODE) {
    super(registry, doc, nodeType);
    this.data = String(text ?? "");
  }
  get nodeValue() {
    return this.data;
  }
  get textContent() {
    return this.data;
  }
  set textContent(value) {
    this.data = String(value ?? "");
  }
  get wholeText() {
    return this.data;
  }
  shallowCopy() {
    return new StubText(this.listenerRegistry, this.ownerDocument, this.data, this.nodeType);
  }
}

function makeStyle() {
  const values = new Map();
  const target = {
    setProperty(name, value) {
      values.set(String(name), String(value ?? ""));
    },
    getPropertyValue(name) {
      return values.get(String(name)) ?? "";
    },
    removeProperty(name) {
      const previous = values.get(String(name)) ?? "";
      values.delete(String(name));
      return previous;
    },
    get cssText() {
      return [...values].map(([name, value]) => `${name}: ${value};`).join(" ");
    },
    set cssText(text) {
      values.clear();
      for (const declaration of String(text ?? "").split(";")) {
        const colon = declaration.indexOf(":");
        if (colon > 0) values.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
      }
    },
  };
  return new Proxy(target, {
    get(object, property) {
      if (property in object) return object[property];
      if (typeof property !== "string") return undefined;
      return values.get(property) ?? "";
    },
    set(object, property, value) {
      if (property === "cssText") object.cssText = value;
      else values.set(String(property), String(value ?? ""));
      return true;
    },
  });
}

function applyElementOptions(element, options) {
  if (typeof options === "string") {
    element.className = options;
    return;
  }
  if (!options) return;
  if (options.cls) element.addClass(...[options.cls].flat().filter(Boolean));
  if (options.text !== undefined) {
    if (typeof options.text === "string") element.textContent = options.text;
    else element.appendChild(options.text);
  }
  if (options.attr) for (const [name, value] of Object.entries(options.attr)) if (value !== null && value !== undefined && value !== false) element.setAttribute(name, value === true ? "" : value);
  if (options.title !== undefined) element.setAttribute("title", options.title);
  if (options.value !== undefined) element.value = options.value;
  if (options.type !== undefined) element.setAttribute("type", options.type);
  if (options.placeholder !== undefined) element.setAttribute("placeholder", options.placeholder);
  if (options.href !== undefined) element.setAttribute("href", options.href);
}

export function createDetachedElement(doc, tag, options, callback) {
  const element = doc.createElement(tag);
  applyElementOptions(element, options);
  if (options && typeof options === "object" && options.parent) {
    if (options.prepend) options.parent.prepend(element);
    else options.parent.appendChild(element);
  }
  callback?.(element);
  return element;
}

export class StubElement extends StubNode {
  constructor(registry, doc, tagName, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(registry, doc, ELEMENT_NODE);
    this.tagName = String(tagName).toUpperCase();
    this.localName = String(tagName).toLowerCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.attributeMap = new Map();
    this.style = makeStyle();
    this.scrollTopPx = 0;
    this.scrollLeftPx = 0;
    this.value = "";
    this.checked = false;
    const element = this;
    this.dataset = new Proxy({}, {
      get(_, property) {
        if (typeof property !== "string") return undefined;
        return element.getAttribute(dataAttributeName(property)) ?? undefined;
      },
      set(_, property, value) {
        element.setAttribute(dataAttributeName(property), value);
        return true;
      },
      deleteProperty(_, property) {
        element.removeAttribute(dataAttributeName(property));
        return true;
      },
      has(_, property) {
        return element.hasAttribute(dataAttributeName(property));
      },
      ownKeys() {
        return [...element.attributeMap.keys()].filter(name => name.startsWith("data-")).map(dataPropertyName);
      },
      getOwnPropertyDescriptor(_, property) {
        const value = element.getAttribute(dataAttributeName(property));
        return value === null ? undefined : { value, enumerable: true, configurable: true, writable: true };
      },
    });
    this.classList = {
      contains: name => element.className.split(/\s+/).includes(name),
      add: (...names) => {
        const set = new Set(element.className.split(/\s+/).filter(Boolean));
        for (const name of names) set.add(name);
        element.className = [...set].join(" ");
      },
      remove: (...names) => {
        const set = new Set(element.className.split(/\s+/).filter(Boolean));
        for (const name of names) set.delete(name);
        element.className = [...set].join(" ");
      },
      toggle: (name, force) => {
        const on = force === undefined ? !element.classList.contains(name) : Boolean(force);
        if (on) element.classList.add(name);
        else element.classList.remove(name);
        return on;
      },
      replace: (previous, next) => {
        if (!element.classList.contains(previous)) return false;
        element.classList.remove(previous);
        element.classList.add(next);
        return true;
      },
      get length() {
        return element.className.split(/\s+/).filter(Boolean).length;
      },
      [Symbol.iterator]: () => element.className.split(/\s+/).filter(Boolean)[Symbol.iterator](),
    };
  }
  get id() {
    return this.getAttribute("id") ?? "";
  }
  set id(value) {
    this.setAttribute("id", value);
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value) {
    this.setAttribute("class", value);
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  set hidden(value) {
    if (value) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }
  get disabled() {
    return this.hasAttribute("disabled");
  }
  set disabled(value) {
    if (value) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }
  get title() {
    return this.getAttribute("title") ?? "";
  }
  set title(value) {
    this.setAttribute("title", value);
  }
  get children() {
    return this.childNodes.filter(node => node.nodeType === ELEMENT_NODE);
  }
  get childElementCount() {
    return this.children.length;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get lastElementChild() {
    const children = this.children;
    return children[children.length - 1] ?? null;
  }
  get nextElementSibling() {
    let current = this.nextSibling;
    while (current && current.nodeType !== ELEMENT_NODE) current = current.nextSibling;
    return current;
  }
  get previousElementSibling() {
    let current = this.previousSibling;
    while (current && current.nodeType !== ELEMENT_NODE) current = current.previousSibling;
    return current;
  }
  get attributes() {
    return [...this.attributeMap].map(([name, value]) => ({ name, value }));
  }
  get innerHTML() {
    return this.textContent;
  }
  set innerHTML(value) {
    this.textContent = String(value ?? "").replace(/<[^>]*>/g, "");
  }
  get innerText() {
    return this.textContent;
  }
  set innerText(value) {
    this.textContent = value;
  }
  get outerHTML() {
    return `<${this.localName}>${this.textContent}</${this.localName}>`;
  }
  get offsetWidth() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get offsetHeight() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get offsetTop() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get offsetLeft() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get offsetParent() {
    this.listenerRegistry.layoutReads += 1;
    return this.parentElement;
  }
  get scrollTop() {
    this.listenerRegistry.layoutReads += 1;
    return this.scrollTopPx;
  }
  set scrollTop(value) {
    this.listenerRegistry.layoutReads += 1;
    this.scrollTopPx = Number(value) || 0;
  }
  get scrollLeft() {
    this.listenerRegistry.layoutReads += 1;
    return this.scrollLeftPx;
  }
  set scrollLeft(value) {
    this.listenerRegistry.layoutReads += 1;
    this.scrollLeftPx = Number(value) || 0;
  }
  get clientWidth() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get clientHeight() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get scrollWidth() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  get scrollHeight() {
    this.listenerRegistry.layoutReads += 1;
    return 0;
  }
  getAttribute(name) {
    const value = this.attributeMap.get(String(name).toLowerCase());
    return value === undefined ? null : value;
  }
  setAttribute(name, value) {
    this.attributeMap.set(String(name).toLowerCase(), String(value));
  }
  removeAttribute(name) {
    this.attributeMap.delete(String(name).toLowerCase());
  }
  hasAttribute(name) {
    return this.attributeMap.has(String(name).toLowerCase());
  }
  toggleAttribute(name, force) {
    const on = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    if (on) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return on;
  }
  getAttributeNames() {
    return [...this.attributeMap.keys()];
  }
  matches(selector) {
    return selectorMatches(this, parseSelector(selector), this);
  }
  closest(selector) {
    const groups = parseSelector(selector);
    for (let current = this; current && current.nodeType === ELEMENT_NODE; current = current.parentNode) {
      if (selectorMatches(current, groups, current)) return current;
    }
    return null;
  }
  querySelectorAll(selector) {
    const groups = parseSelector(selector);
    const found = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== ELEMENT_NODE) continue;
        if (selectorMatches(child, groups, this)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getElementsByClassName(name) {
    return this.querySelectorAll(`.${name}`);
  }
  getElementsByTagName(name) {
    return this.querySelectorAll(name);
  }
  insertAdjacentElement(position, element) {
    if (position === "beforebegin") this.before(element);
    else if (position === "afterbegin") this.prepend(element);
    else if (position === "beforeend") this.append(element);
    else if (position === "afterend") this.after(element);
    return element;
  }
  insertAdjacentText(position, text) {
    this.insertAdjacentElement(position, this.ownerDocument.createTextNode(text));
  }
  insertAdjacentHTML(position, html) {
    this.insertAdjacentText(position, String(html ?? "").replace(/<[^>]*>/g, ""));
  }
  getBoundingClientRect() {
    this.listenerRegistry.layoutReads += 1;
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }
  getClientRects() {
    this.listenerRegistry.layoutReads += 1;
    return [];
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  blur() {
    if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  }
  click() {
    this.dispatchEvent(new StubEvent("click", { bubbles: true, cancelable: true }));
  }
  scrollIntoView() {}
  scrollTo() {}
  scrollBy() {}
  animate() {
    return { cancel() {}, finish() {}, addEventListener() {}, onfinish: null, finished: Promise.resolve() };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture() {
    return false;
  }
  attachShadow() {
    return this;
  }
  shallowCopy() {
    const copy = new StubElement(this.listenerRegistry, this.ownerDocument, this.localName, this.namespaceURI);
    for (const [name, value] of this.attributeMap) copy.attributeMap.set(name, value);
    return copy;
  }
  createEl(tag, options, callback) {
    const element = this.ownerDocument.createElement(tag);
    applyElementOptions(element, options);
    if (options && typeof options === "object" && options.prepend) this.prepend(element);
    else this.appendChild(element);
    callback?.(element);
    return element;
  }
  createDiv(options, callback) {
    return this.createEl("div", options, callback);
  }
  createSpan(options, callback) {
    return this.createEl("span", options, callback);
  }
  createSvg(tag, options, callback) {
    const element = this.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
    applyElementOptions(element, options);
    this.appendChild(element);
    callback?.(element);
    return element;
  }
  empty() {
    this.replaceChildren();
  }
  setText(text) {
    this.textContent = typeof text === "string" ? text : "";
    if (text && typeof text === "object") this.appendChild(text);
  }
  appendText(text) {
    this.appendChild(this.ownerDocument.createTextNode(text));
  }
  addClass(...names) {
    this.classList.add(...names.flat().filter(Boolean));
  }
  addClasses(names) {
    this.addClass(...names);
  }
  removeClass(...names) {
    this.classList.remove(...names.flat());
  }
  removeClasses(names) {
    this.removeClass(...names);
  }
  toggleClass(names, value) {
    for (const name of [names].flat()) this.classList.toggle(name, value);
  }
  hasClass(name) {
    return this.classList.contains(name);
  }
  setAttr(name, value) {
    if (value === null || value === undefined) this.removeAttribute(name);
    else this.setAttribute(name, value);
  }
  setAttrs(entries) {
    for (const [name, value] of Object.entries(entries)) this.setAttr(name, value);
  }
  getAttr(name) {
    return this.getAttribute(name);
  }
  show() {
    this.style.display = "";
  }
  hide() {
    this.style.display = "none";
  }
  toggle(visible) {
    if (visible) this.show();
    else this.hide();
  }
  toggleVisibility(visible) {
    this.toggle(visible);
  }
  isShown() {
    return this.isConnected && this.style.display !== "none";
  }
  find(selector) {
    return this.querySelector(selector);
  }
  findAll(selector) {
    return this.querySelectorAll(selector);
  }
  findAllSelf(selector) {
    return [...(this.matches(selector) ? [this] : []), ...this.querySelectorAll(selector)];
  }
  matchParent(selector, last) {
    for (let current = this; current && current !== last; current = current.parentElement) if (current.matches?.(selector)) return current;
    return null;
  }
  setCssStyles(styles) {
    for (const [name, value] of Object.entries(styles)) this.style[name] = value;
  }
  setCssProps(properties) {
    for (const [name, value] of Object.entries(properties)) this.style.setProperty(name, value);
  }
  getCssPropertyValue(name) {
    return this.style.getPropertyValue(name);
  }
  isActiveElement() {
    return this.ownerDocument?.activeElement === this;
  }
  on(type, selector, listener, options) {
    const delegate = event => {
      const match = event.target?.closest?.(selector);
      if (match && this.contains(match)) listener.call(match, event, match);
    };
    listener.delegatedListener = delegate;
    this.addEventListener(type, delegate, options);
  }
  off(type, selector, listener, options) {
    if (listener?.delegatedListener) this.removeEventListener(type, listener.delegatedListener, options);
  }
  onClickEvent(listener, options) {
    this.addEventListener("click", listener, options);
    this.addEventListener("auxclick", listener, options);
  }
  onNodeInserted() {
    return () => {};
  }
  onWindowMigrated() {
    return () => {};
  }
  insertAfter(node, reference) {
    this.insertBefore(node, reference ? reference.nextSibling : this.firstChild);
    return node;
  }
}

class StubFragment extends StubNode {
  constructor(registry, doc) {
    super(registry, doc, FRAGMENT_NODE);
  }
  shallowCopy() {
    return new StubFragment(this.listenerRegistry, this.ownerDocument);
  }
  querySelectorAll(selector) {
    return this.childNodes.flatMap(child => child.nodeType === ELEMENT_NODE ? [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)] : []);
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

for (const name of ["createEl", "createDiv", "createSpan", "createSvg", "empty", "setText", "appendText"]) {
  StubFragment.prototype[name] = StubElement.prototype[name];
}

export class StubDocument extends StubNode {
  constructor(registry) {
    super(registry, null, DOCUMENT_NODE);
    this.defaultView = null;
    this.hidden = false;
    this.readyState = "complete";
    this.title = "Obsidian";
    this.cookie = "";
    this.styleSheets = [];
    this.documentElement = this.createElement("html");
    this.childNodes = [this.documentElement];
    this.documentElement.parentNode = this;
    this.head = this.createElement("head");
    this.body = this.createElement("body");
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
    this.fonts = { ready: Promise.resolve(), addEventListener() {}, removeEventListener() {}, check: () => true };
  }
  eventParent() {
    return this.defaultView;
  }
  get visibilityState() {
    return this.hidden ? "hidden" : "visible";
  }
  get isConnected() {
    return true;
  }
  createElement(tag) {
    this.listenerRegistry.elementsCreated += 1;
    return new StubElement(this.listenerRegistry, this, tag);
  }
  createElementNS(namespaceURI, tag) {
    this.listenerRegistry.elementsCreated += 1;
    return new StubElement(this.listenerRegistry, this, tag, namespaceURI);
  }
  createTextNode(text) {
    return new StubText(this.listenerRegistry, this, text);
  }
  createComment(text) {
    return new StubText(this.listenerRegistry, this, text, COMMENT_NODE);
  }
  createDocumentFragment() {
    return new StubFragment(this.listenerRegistry, this);
  }
  createRange() {
    return { selectNodeContents() {}, setStart() {}, setEnd() {}, collapse() {}, getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }), getClientRects: () => [], cloneContents: () => this.createDocumentFragment() };
  }
  getSelection() {
    return { rangeCount: 0, isCollapsed: true, removeAllRanges() {}, addRange() {}, getRangeAt: () => null, toString: () => "" };
  }
  getElementById(id) {
    return this.documentElement.querySelector(`#${id}`);
  }
  getElementsByClassName(name) {
    return this.documentElement.getElementsByClassName(name);
  }
  getElementsByTagName(name) {
    return this.documentElement.getElementsByTagName(name);
  }
  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }
  elementFromPoint() {
    return null;
  }
  hasFocus() {
    return true;
  }
  execCommand() {
    return false;
  }
  adoptNode(node) {
    return node;
  }
  importNode(node, deep) {
    return node.cloneNode(deep);
  }
}
printsAs(StubDocument, describeDocument);

export function createStubDocument(registry) {
  return new StubDocument(registry);
}

export function createListenerRegistry() {
  return { targets: new Set(), errors: [], layoutReads: 0, elementsCreated: 0 };
}

export function connectedListenerCount(registry, { window, document }) {
  let count = 0;
  for (const target of registry.targets) {
    if (target !== window && target !== document && target.isConnected !== true) continue;
    count += target.listenerCount();
  }
  return count;
}

export function nodesUnder(root) {
  let count = 0;
  const walk = node => {
    for (const child of node.childNodes) {
      count += 1;
      walk(child);
    }
  };
  walk(root);
  return count;
}
