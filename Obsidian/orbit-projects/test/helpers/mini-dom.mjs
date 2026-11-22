const PROPERTY_ATTRIBUTES = Object.freeze({ href: "href", className: "class", rel: "rel", target: "target", type: "type" });
const BOOLEAN_ATTRIBUTES = Object.freeze(["open", "disabled"]);

class MiniText {
  constructor(value) { this.nodeType = 3; this.nodeValue = String(value); this.parentNode = null; }
  get textContent() { return this.nodeValue; }
}

class MiniComment {
  constructor(value) { this.nodeType = 8; this.nodeValue = String(value); this.parentNode = null; }
  get textContent() { return ""; }
}

class MiniElement {
  constructor(tag, ownerDocument) {
    this.nodeType = 1;
    this.localName = tag;
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.checked = false;
    for (const [property, attribute] of Object.entries(PROPERTY_ATTRIBUTES)) {
      Object.defineProperty(this, property, {
        get: () => this.attributes.get(attribute) ?? "",
        set: value => { this.attributes.set(attribute, String(value)); },
      });
    }
    for (const attribute of BOOLEAN_ATTRIBUTES) {
      Object.defineProperty(this, attribute, {
        get: () => this.attributes.has(attribute),
        set: value => { if (value) this.attributes.set(attribute, ""); else this.attributes.delete(attribute); },
      });
    }
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  appendChild(node) {
    if (node.nodeType === 11) { for (const child of [...node.childNodes]) this.appendChild(child); node.childNodes = []; return node; }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) { this.childNodes = []; this.appendChild(new MiniText(value)); }
}

class MiniFragment {
  constructor() { this.nodeType = 11; this.childNodes = []; }
  appendChild(node) { if (node.nodeType === 11) { for (const child of node.childNodes) this.appendChild(child); return node; } node.parentNode = this; this.childNodes.push(node); return node; }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
}

class MiniDocument {
  constructor({ parse = null } = {}) {
    this.defaultView = parse ? { DOMParser: class { parseFromString(source) { return parse(source); } } } : {};
  }
  createElement(tag) { return new MiniElement(String(tag).toLowerCase(), this); }
  createTextNode(value) { return new MiniText(value); }
  createDocumentFragment() { return new MiniFragment(); }
}

function inertNode(doc, item) {
  if (typeof item === "string") return new MiniText(item);
  if (item && typeof item.comment === "string") return new MiniComment(item.comment);
  const element = new MiniElement(item.tag, doc);
  for (const [name, value] of Object.entries(item.attrs || {})) element.attributes.set(name, value);
  for (const child of item.children || []) element.appendChild(inertNode(doc, child));
  return element;
}

export function replayParser(fixtures) {
  const bySource = new Map(Object.values(fixtures).map(fixture => [fixture.html, fixture.body]));
  return source => {
    if (!bySource.has(source)) throw new Error("No recorded parse tree for this source.");
    const inert = new MiniDocument();
    const body = new MiniElement("body", inert);
    for (const item of bySource.get(source)) body.appendChild(inertNode(inert, item));
    return { body };
  };
}

export function miniDocument(options) { return new MiniDocument(options); }

export function elementsOf(node) {
  const out = [];
  const walk = current => { for (const child of current.childNodes || []) { if (child.nodeType === 1) { out.push(child); } walk(child); } };
  walk(node);
  return out;
}

export function textsOf(node) {
  const out = [];
  const walk = current => { for (const child of current.childNodes || []) { if (child.nodeType === 3) out.push(child.nodeValue); walk(child); } };
  walk(node);
  return out;
}

export function depthOf(node) {
  let deepest = 0;
  const walk = (current, depth) => { for (const child of current.childNodes || []) if (child.nodeType === 1) { deepest = Math.max(deepest, depth + 1); walk(child, depth + 1); } };
  walk(node, 0);
  return deepest;
}
