import { describeDocument, describeElement, printsAs } from "../print.mjs";
import { ACTIVATION, EVENT_PARENT, onProperty } from "./events.mjs";
import { HTML, SVG, parseMarkup, serializeChildren, serializeNode } from "./markup.mjs";
import { SelectorError, matchesSelector, parseSelector } from "./selectors.mjs";
import { createStyle } from "./style.mjs";

export const NODE = Symbol("orbit.testkit.node");
export const KEY = Symbol("orbit.testkit.key");
const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;
const DOCUMENT = 9;
const FRAGMENT = 11;
const NODE_TYPES = Object.freeze({ ELEMENT_NODE: ELEMENT, TEXT_NODE: TEXT, COMMENT_NODE: COMMENT, DOCUMENT_NODE: DOCUMENT, DOCUMENT_FRAGMENT_NODE: FRAGMENT, DOCUMENT_POSITION_DISCONNECTED: 1, DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_CONTAINS: 8, DOCUMENT_POSITION_CONTAINED_BY: 16 });
const ATTRIBUTE_NAME = /^[^\s"'<>/=\u0000]+$/;
const TAG_NAME = /^[a-zA-Z][\w.:-]*$/;
const HANDLED_EVENTS = ["click", "dblclick", "mousedown", "mouseup", "mousemove", "mouseenter", "mouseleave", "mouseover", "mouseout", "contextmenu", "keydown", "keyup", "input", "change", "focus", "blur", "scroll", "load", "error", "submit", "toggle", "close", "drag", "dragstart", "dragend", "dragover", "dragenter", "dragleave", "drop", "pointerdown", "pointerup", "pointermove", "wheel", "paste", "copy", "cut", "animationend", "transitionend"];
let serial = 0;

export const inside = node => node[NODE];
const isElement = node => node?.nodeType === ELEMENT;
const isNode = value => typeof value === "object" && value !== null && NODE in value;

function indexed(target, sizeOf, at) {
  const position = name => (typeof name === "string" && /^\d+$/.test(name) ? Number(name) : -1);
  return new Proxy(target, {
    get(object, name, receiver) {
      const index = position(name);
      return index >= 0 ? at(index) : Reflect.get(object, name, receiver);
    },
    has: (object, name) => (position(name) >= 0 ? position(name) < sizeOf() : Reflect.has(object, name)),
    ownKeys: object => [...Array.from({ length: sizeOf() }, (_, index) => String(index)), ...Reflect.ownKeys(object)],
    getOwnPropertyDescriptor: (object, name) => (position(name) >= 0 && position(name) < sizeOf() ? { value: at(position(name)), enumerable: true, configurable: true } : Reflect.getOwnPropertyDescriptor(object, name)),
    set: (object, name, value, receiver) => (position(name) >= 0 ? false : Reflect.set(object, name, value, receiver)),
  });
}

export function createNodeClasses(realm) {
  const { EventTarget, failure } = realm;
  const need = (key, name) => { if (key !== KEY) throw new TypeError("Failed to construct '" + name + "': Illegal constructor"); };

  class NodeList {
    constructor(key, read) {
      need(key, "NodeList");
      return indexed(this, () => read().length, index => read()[index]);
    }
    get [Symbol.toStringTag]() { return "NodeList"; }
  }
  class HTMLCollection {
    constructor(key, read) {
      need(key, "HTMLCollection");
      return indexed(this, () => read().length, index => read()[index]);
    }
    get [Symbol.toStringTag]() { return "HTMLCollection"; }
  }
  const listMembers = (Class, readers) => {
    const reader = new WeakMap();
    const make = read => { const list = new Class(KEY, read); reader.set(list, read); return list; };
    const read = list => reader.get(list)();
    Object.defineProperties(Class.prototype, {
      length: { get() { return read(this).length; }, configurable: true },
      item: { value(index) { return read(this)[Number(index) || 0] ?? null; }, configurable: true },
      [Symbol.iterator]: { value: function* items() { for (let index = 0; index < read(this).length; index += 1) yield read(this)[index]; }, configurable: true },
      ...readers(read),
    });
    return make;
  };
  const nodeList = listMembers(NodeList, read => ({
    forEach: { value(work, self) { for (let index = 0; index < read(this).length; index += 1) work.call(self, read(this)[index], index, this); } },
    entries: { value() { return read(this).entries(); } },
    keys: { value() { return read(this).keys(); } },
    values: { value() { return read(this).values(); } },
  }));
  const elementList = listMembers(HTMLCollection, read => ({
    namedItem: { value(name) { return read(this).find(node => node.id === name || node.getAttribute("name") === name) ?? null; } },
  }));

  const documentOf = node => (node.nodeType === DOCUMENT ? node : inside(node).doc);
  const rootOf = node => {
    let at = node;
    while (inside(at).parent) at = inside(at).parent;
    return at;
  };
  const isConnected = node => rootOf(node).nodeType === DOCUMENT;
  const contains = (node, other) => {
    for (let at = other; at; at = inside(at).parent) if (at === node) return true;
    return false;
  };
  const eachBelow = function* below(node) {
    for (const kid of inside(node).kids) {
      yield kid;
      yield* below(kid);
    }
  };
  const elementsBelow = function* elements(node) { for (const kid of eachBelow(node)) if (kid.nodeType === ELEMENT) yield kid; };
  const changed = (node, record = null) => realm.changed(documentOf(node), node, record);
  const adopt = (node, doc) => {
    if (inside(node).doc === doc) return;
    inside(node).doc = doc;
    for (const kid of eachBelow(node)) inside(kid).doc = doc;
  };
  const nodesFrom = (items, doc) => {
    const nodes = items.map(item => (isNode(item) ? item : doc.createTextNode(String(item))));
    if (nodes.length === 1) return nodes[0];
    const fragment = doc.createDocumentFragment();
    for (const node of nodes) fragment.appendChild(node);
    return fragment;
  };

  function takeOut(node, { silent = false, moving = false } = {}) {
    const { parent } = inside(node);
    if (!parent) return;
    if (!moving) {
      realm.focusLeaves(node);
      if (inside(node).parent !== parent) throw failure("NotFoundError", "The node to be removed is no longer a child of this node. Perhaps it was moved in a 'blur' event handler?");
    }
    const { kids } = inside(parent);
    const index = kids.indexOf(node);
    const record = { type: "childList", addedNodes: [], removedNodes: [node], previousSibling: kids[index - 1] ?? null, nextSibling: kids[index + 1] ?? null };
    realm.rangesBeforeRemoval(node, parent, index);
    kids.splice(index, 1);
    inside(node).parent = null;
    if (!silent) changed(parent, record);
  }

  function checkPlace(parent, node, before) {
    if (!isNode(node)) throw new TypeError("Failed to execute 'insertBefore' on 'Node': parameter 1 is not of type 'Node'.");
    if (![ELEMENT, DOCUMENT, FRAGMENT].includes(parent.nodeType)) throw failure("HierarchyRequestError", "This node type does not support this method.");
    if (contains(node, parent)) throw failure("HierarchyRequestError", "The new child element contains the parent.");
    if (before && inside(before).parent !== parent) throw failure("NotFoundError", "The node before which the new node is to be inserted is not a child of this node.");
    if (node.nodeType === DOCUMENT) throw failure("HierarchyRequestError", "Nodes of type '#document' may not be inserted inside nodes of type '" + parent.nodeName + "'.");
    if (parent.nodeType === DOCUMENT) {
      const incoming = node.nodeType === FRAGMENT ? inside(node).kids : [node];
      const elements = [...inside(parent).kids.filter(kid => kid !== node), ...incoming].filter(isElement);
      if (elements.length > 1 || incoming.some(kid => kid.nodeType === TEXT)) throw failure("HierarchyRequestError", "Only one element on document allowed.");
    }
  }

  function insert(parent, node, before) {
    checkPlace(parent, node, before);
    let reference = before === node ? inside(parent).kids[inside(parent).kids.indexOf(node) + 1] ?? null : before;
    const nodes = node.nodeType === FRAGMENT ? [...inside(node).kids] : [node];
    if (!nodes.length) return node;
    for (const item of nodes) takeOut(item, { silent: node.nodeType === FRAGMENT });
    if (node.nodeType === FRAGMENT) changed(node, { type: "childList", addedNodes: [], removedNodes: nodes, previousSibling: null, nextSibling: null });
    if (reference && inside(reference).parent !== parent) reference = null;
    const doc = documentOf(parent);
    const { kids } = inside(parent);
    const index = reference ? kids.indexOf(reference) : kids.length;
    realm.rangesBeforeInsertion(parent, index, nodes.length);
    for (const item of nodes) {
      adopt(item, doc);
      inside(item).parent = parent;
    }
    kids.splice(index, 0, ...nodes);
    changed(parent, { type: "childList", addedNodes: nodes, removedNodes: [], previousSibling: kids[index - 1] ?? null, nextSibling: reference });
    realm.inserted(nodes, parent);
    return node;
  }

  function replaceAll(parent, node) {
    if (node) checkPlace(parent, node, null);
    const removed = [...inside(parent).kids];
    for (const kid of removed) if (inside(kid).parent === parent) takeOut(kid, { silent: true });
    const added = !node ? [] : node.nodeType === FRAGMENT ? [...inside(node).kids] : [node];
    if (node) {
      for (const item of added) takeOut(item, { silent: node.nodeType === FRAGMENT });
      for (const item of added) {
        adopt(item, documentOf(parent));
        inside(item).parent = parent;
      }
      inside(parent).kids.push(...added);
    }
    if (removed.length || added.length) changed(parent, { type: "childList", addedNodes: added, removedNodes: removed, previousSibling: null, nextSibling: null });
    if (added.length) realm.inserted(added, parent);
  }

  class Node extends EventTarget {
    constructor(key, doc, type) {
      need(key, "Node");
      super();
      serial += 1;
      Object.defineProperty(this, NODE, { enumerable: true, value: { serial, type, doc, parent: null, kids: [] } });
    }
    get nodeType() { return this[NODE].type; }
    get ownerDocument() { return this[NODE].doc; }
    get parentNode() { return this[NODE].parent; }
    get parentElement() { return isElement(this[NODE].parent) ? this[NODE].parent : null; }
    get childNodes() { return (this[NODE].nodes ??= nodeList(() => this[NODE].kids)); }
    get firstChild() { return this[NODE].kids[0] ?? null; }
    get lastChild() { return this[NODE].kids.at(-1) ?? null; }
    get nextSibling() { return sibling(this, 1); }
    get previousSibling() { return sibling(this, -1); }
    get isConnected() { return isConnected(this); }
    get baseURI() { return "app://obsidian.md/index.html"; }
    get nodeValue() { return null; }
    set nodeValue(value) {}
    get textContent() {
      let text = "";
      for (const kid of eachBelow(this)) if (kid.nodeType === TEXT) text += kid.data;
      return text;
    }
    set textContent(value) {
      const text = value === null || value === undefined ? "" : String(value);
      replaceAll(this, text ? documentOf(this).createTextNode(text) : null);
    }
    hasChildNodes() { return this[NODE].kids.length > 0; }
    getRootNode() { return rootOf(this); }
    contains(other) { return other ? contains(this, other) : false; }
    appendChild(node) { return insert(this, node, null); }
    insertBefore(node, before) { return insert(this, node, before ?? null); }
    removeChild(node) {
      if (!isNode(node)) throw new TypeError("Failed to execute 'removeChild' on 'Node': parameter 1 is not of type 'Node'.");
      if (inside(node).parent !== this) throw failure("NotFoundError", "The node to be removed is not a child of this node.");
      takeOut(node);
      return node;
    }
    replaceChild(node, old) {
      if (inside(old).parent !== this) throw failure("NotFoundError", "The node to be replaced is not a child of this node.");
      if (node === old) return old;
      checkPlace(this, node, old);
      const next = old.nextSibling === node ? node.nextSibling : old.nextSibling;
      takeOut(old);
      insert(this, node, next);
      return old;
    }
    cloneNode(deep = false) {
      const copy = this.shallowCopy(documentOf(this));
      if (deep) for (const kid of this[NODE].kids) copy.appendChild(kid.cloneNode(true));
      return copy;
    }
    normalize() {
      for (const node of [...eachBelow(this)]) {
        if (node.nodeType !== TEXT || !inside(node).parent) continue;
        if (!node.data) {
          takeOut(node);
          continue;
        }
        while (node.nextSibling?.nodeType === TEXT) {
          node.data += node.nextSibling.data;
          takeOut(node.nextSibling);
        }
      }
    }
    isSameNode(other) { return this === other; }
    isEqualNode(other) { return Boolean(other) && serializeNode(this) === serializeNode(other); }
    compareDocumentPosition(other) {
      if (this === other) return 0;
      if (contains(this, other)) return NODE_TYPES.DOCUMENT_POSITION_CONTAINED_BY | NODE_TYPES.DOCUMENT_POSITION_FOLLOWING;
      if (contains(other, this)) return NODE_TYPES.DOCUMENT_POSITION_CONTAINS | NODE_TYPES.DOCUMENT_POSITION_PRECEDING;
      if (rootOf(this) !== rootOf(other)) return NODE_TYPES.DOCUMENT_POSITION_DISCONNECTED | 32 | (inside(this).serial < inside(other).serial ? NODE_TYPES.DOCUMENT_POSITION_FOLLOWING : NODE_TYPES.DOCUMENT_POSITION_PRECEDING);
      return comesBefore(this, other) ? NODE_TYPES.DOCUMENT_POSITION_FOLLOWING : NODE_TYPES.DOCUMENT_POSITION_PRECEDING;
    }
    [EVENT_PARENT](state) {
      const { parent } = this[NODE];
      if (parent) return parent;
      return this.nodeType === DOCUMENT && state.type !== "load" ? this.defaultView : null;
    }
  }
  Object.assign(Node, NODE_TYPES);
  Object.assign(Node.prototype, NODE_TYPES);

  const sibling = (node, step) => {
    const { parent } = inside(node);
    if (!parent) return null;
    const { kids } = inside(parent);
    return kids[kids.indexOf(node) + step] ?? null;
  };
  const pathTo = node => {
    const path = [];
    for (let at = node; at; at = inside(at).parent) path.unshift(at);
    return path;
  };
  const comesBefore = (left, right) => {
    const [mine, theirs] = [pathTo(left), pathTo(right)];
    let depth = 0;
    while (mine[depth] === theirs[depth]) depth += 1;
    const { kids } = inside(mine[depth - 1]);
    return kids.indexOf(mine[depth]) < kids.indexOf(theirs[depth]);
  };

  class CharacterData extends Node {
    constructor(key, doc, type, data) {
      super(key, doc, type);
      this[NODE].data = String(data);
    }
    get data() { return this[NODE].data; }
    set data(value) { this.replaceData(0, this.length, value === null ? "" : String(value)); }
    get length() { return this[NODE].data.length; }
    get nodeValue() { return this[NODE].data; }
    set nodeValue(value) { this.data = value; }
    get textContent() { return this[NODE].data; }
    set textContent(value) { this.data = value; }
    get nextElementSibling() { return elementSibling(this, 1); }
    get previousElementSibling() { return elementSibling(this, -1); }
    substringData(offset, count) { return this.data.slice(offset, offset + count); }
    appendData(text) { this.replaceData(this.length, 0, text); }
    insertData(offset, text) { this.replaceData(offset, 0, text); }
    deleteData(offset, count) { this.replaceData(offset, count, ""); }
    replaceData(offset, count, text) {
      const { data } = this[NODE];
      if (offset > data.length) throw failure("IndexSizeError", "The offset " + offset + " is greater than the node's length (" + data.length + ").");
      const removed = Math.min(count, data.length - offset);
      this[NODE].data = data.slice(0, offset) + text + data.slice(offset + removed);
      realm.rangesAfterText(this, offset, removed, String(text).length);
      changed(this, { type: "characterData", oldValue: data });
    }
    shallowCopy(doc) { return new this.constructor(KEY, doc, this[NODE].type, this.data); }
  }
  class Text extends CharacterData {
    get nodeName() { return "#text"; }
    get wholeText() {
      let first = this;
      while (first.previousSibling?.nodeType === TEXT) first = first.previousSibling;
      let text = "";
      for (let at = first; at?.nodeType === TEXT; at = at.nextSibling) text += at.data;
      return text;
    }
    splitText(offset) {
      if (offset > this.length) throw failure("IndexSizeError", "The offset " + offset + " is larger than the Text node's length.");
      const tail = documentOf(this).createTextNode(this.data.slice(offset));
      const { parent } = this[NODE];
      if (parent) {
        insert(parent, tail, this.nextSibling);
        realm.rangesAfterSplit(this, tail, offset);
      }
      this.replaceData(offset, this.length - offset, "");
      return tail;
    }
  }
  class Comment extends CharacterData { get nodeName() { return "#comment"; } }

  const elementSibling = (node, step) => {
    let at = sibling(node, step);
    while (at && at.nodeType !== ELEMENT) at = sibling(at, step);
    return at;
  };
  const select = selector => {
    try {
      return parseSelector(selector);
    } catch (error) {
      if (error instanceof SelectorError) throw failure("SyntaxError", "Failed to execute 'querySelector': " + error.message);
      throw error;
    }
  };

  const parentMembers = {
    get children() { return (this[NODE].elements ??= elementList(() => this[NODE].kids.filter(isElement))); },
    get childElementCount() { return this[NODE].kids.filter(isElement).length; },
    get firstElementChild() { return this[NODE].kids.find(isElement) ?? null; },
    get lastElementChild() { return this[NODE].kids.findLast(isElement) ?? null; },
    append(...items) { if (items.length) insert(this, nodesFrom(items, documentOf(this)), null); },
    prepend(...items) { if (items.length) insert(this, nodesFrom(items, documentOf(this)), this.firstChild); },
    replaceChildren(...items) { replaceAll(this, items.length ? nodesFrom(items, documentOf(this)) : null); },
    querySelector(selector) {
      const groups = select(selector);
      for (const element of elementsBelow(this)) if (matchesSelector(element, groups, this)) return element;
      return null;
    },
    querySelectorAll(selector) {
      const groups = select(selector);
      const found = [...elementsBelow(this)].filter(element => matchesSelector(element, groups, this));
      return nodeList(() => found);
    },
    moveBefore(node, before) {
      if (!isNode(node)) throw new TypeError("Failed to execute 'moveBefore': parameter 1 is not of type 'Node'.");
      if (!isConnected(this) || !isConnected(node) || documentOf(this) !== documentOf(node)) throw failure("HierarchyRequestError", "State-preserving atomic move cannot be performed on nodes participating in an invalid hierarchy.");
      checkPlace(this, node, before);
      const reference = before === node ? node.nextSibling : before;
      takeOut(node, { moving: true });
      const { kids } = this[NODE];
      const index = reference ? kids.indexOf(reference) : kids.length;
      kids.splice(index, 0, node);
      inside(node).parent = this;
      changed(this, { type: "childList", addedNodes: [node], removedNodes: [], previousSibling: kids[index - 1] ?? null, nextSibling: reference ?? null });
    },
  };
  const childMembers = {
    get nextElementSibling() { return elementSibling(this, 1); },
    get previousElementSibling() { return elementSibling(this, -1); },
    remove() { if (this[NODE].parent) takeOut(this); },
    before(...items) { if (this[NODE].parent && items.length) insert(this[NODE].parent, nodesFrom(items, documentOf(this)), this); },
    after(...items) {
      if (!this[NODE].parent || !items.length) return;
      const next = this.nextSibling;
      insert(this[NODE].parent, nodesFrom(items, documentOf(this)), items.includes(next) ? null : next);
    },
    replaceWith(...items) {
      const { parent } = this[NODE];
      if (!parent) return;
      const next = this.nextSibling;
      const node = items.length ? nodesFrom(items, documentOf(this)) : null;
      if (inside(this).parent === parent) takeOut(this);
      if (node) insert(parent, node, next && inside(next).parent === parent ? next : null);
    },
  };
  const mix = (Class, members) => Object.defineProperties(Class.prototype, Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(members)).map(([name, descriptor]) => [name, { ...descriptor, enumerable: false }])));
  mix(CharacterData, childMembers);

  const owners = new WeakMap();
  const tokensOf = element => {
    const own = inside(element);
    const text = own.attributes.get("class") ?? "";
    if (own.classText !== text) Object.assign(own, { classText: text, classTokens: [...new Set(text.split(/\s+/).filter(Boolean))] });
    return own.classTokens ?? [];
  };
  const read = list => tokensOf(owners.get(list));
  const checkedTokens = names => names.map(name => {
    const text = String(name);
    if (!text) throw failure("SyntaxError", "The token provided must not be empty.");
    if (/\s/.test(text)) throw failure("InvalidCharacterError", "The token provided ('" + text + "') contains HTML space characters, which are not valid in tokens.");
    return text;
  });
  class DOMTokenList {
    constructor(key, element) {
      need(key, "DOMTokenList");
      const list = indexed(this, () => tokensOf(element).length, index => tokensOf(element)[index]);
      owners.set(list, element);
      return list;
    }
    get length() { return read(this).length; }
    get value() { return owners.get(this).getAttribute("class") ?? ""; }
    set value(text) { owners.get(this).setAttribute("class", text); }
    item(index) { return read(this)[index] ?? null; }
    contains(name) { return read(this).includes(String(name)); }
    add(...names) {
      const wanted = checkedTokens(names);
      this.value = [...new Set([...read(this), ...wanted])].join(" ");
    }
    remove(...names) {
      const gone = checkedTokens(names);
      if (owners.get(this).hasAttribute("class")) this.value = read(this).filter(name => !gone.includes(name)).join(" ");
    }
    toggle(name, force) {
      const [text] = checkedTokens([name]);
      const has = this.contains(text);
      const wanted = force === undefined ? !has : Boolean(force);
      if (wanted && !has) this.add(text);
      if (!wanted && has) this.remove(text);
      return wanted;
    }
    replace(name, other) {
      const [old, fresh] = checkedTokens([name, other]);
      if (!this.contains(old)) return false;
      this.value = [...new Set(read(this).map(token => (token === old ? fresh : token)))].join(" ");
      return true;
    }
    forEach(work, self) { read(this).forEach((token, index) => work.call(self, token, index, this)); }
    entries() { return read(this).entries(); }
    keys() { return read(this).keys(); }
    values() { return read(this).values(); }
    [Symbol.iterator]() { return read(this)[Symbol.iterator](); }
    toString() { return this.value; }
  }

  const dataAttribute = name => {
    if (/-[a-z]/.test(name)) throw failure("SyntaxError", "Failed to set a named property on 'DOMStringMap': '" + name + "' is not a valid property name.");
    return "data-" + name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
  };
  const dataName = attribute => attribute.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  const datasetOf = element => new Proxy({}, {
    get: (_, name) => (typeof name === "string" && !/-[a-z]/.test(name) ? element.getAttribute(dataAttribute(name)) ?? undefined : undefined),
    set: (_, name, value) => { element.setAttribute(dataAttribute(String(name)), value); return true; },
    has: (_, name) => typeof name === "string" && !/-[a-z]/.test(name) && element.hasAttribute(dataAttribute(name)),
    deleteProperty: (_, name) => { element.removeAttribute(dataAttribute(String(name))); return true; },
    ownKeys: () => element.getAttributeNames().filter(name => name.startsWith("data-")).map(dataName),
    getOwnPropertyDescriptor: (_, name) => (typeof name === "string" && !/-[a-z]/.test(name) && element.hasAttribute(dataAttribute(name)) ? { value: element.getAttribute(dataAttribute(name)), enumerable: true, configurable: true, writable: true } : undefined),
  });

  class Element extends Node {
    constructor(key, doc, name, namespace) {
      super(key, doc, ELEMENT);
      Object.assign(this[NODE], { name, namespace, attributes: new Map() });
    }
    get isHtml() { return this[NODE].namespace === HTML; }
    get localName() { return this[NODE].name; }
    get tagName() { return this.isHtml ? this[NODE].name.toUpperCase() : this[NODE].name; }
    get nodeName() { return this.tagName; }
    get namespaceURI() { return this[NODE].namespace; }
    get className() { return this.getAttribute("class") ?? ""; }
    set className(value) { this.setAttribute("class", value); }
    get classList() { return (this[NODE].tokens ??= new DOMTokenList(KEY, this)); }
    set classList(value) { this.setAttribute("class", value); }
    get attributes() {
      const entries = [...this[NODE].attributes].map(([name, value]) => ({ name, value, localName: name, nodeName: name, nodeValue: value, ownerElement: this }));
      return Object.assign(entries, { getNamedItem: name => entries.find(entry => entry.name === name) ?? null });
    }
    get innerHTML() { return serializeChildren(this); }
    set innerHTML(value) {
      const fragment = documentOf(this).createDocumentFragment();
      parseMarkup(value === null ? "" : value, { document: documentOf(this), root: fragment, namespace: this[NODE].namespace });
      replaceAll(this, fragment);
    }
    get outerHTML() { return serializeNode(this); }
    set outerHTML(value) {
      const fragment = documentOf(this).createDocumentFragment();
      parseMarkup(value, { document: documentOf(this), root: fragment });
      this.replaceWith(fragment);
    }
    getAttribute(name) { return this[NODE].attributes.get(this.isHtml ? String(name).toLowerCase() : String(name)) ?? null; }
    hasAttribute(name) { return this[NODE].attributes.has(this.isHtml ? String(name).toLowerCase() : String(name)); }
    hasAttributes() { return this[NODE].attributes.size > 0; }
    getAttributeNames() { return [...this[NODE].attributes.keys()]; }
    setAttribute(name, value) {
      if (!ATTRIBUTE_NAME.test(String(name))) throw failure("InvalidCharacterError", "'" + name + "' is not a valid attribute name.");
      const wanted = this.isHtml ? String(name).toLowerCase() : String(name);
      const text = String(value);
      const { attributes } = this[NODE];
      const oldValue = attributes.get(wanted) ?? null;
      attributes.set(wanted, text);
      if (wanted === "style") this[NODE].style?.read(text);
      else this[NODE].signature = undefined;
      this.attributeChanged(wanted, oldValue, text);
      changed(this, { type: "attributes", attributeName: wanted, oldValue });
    }
    removeAttribute(name) {
      const wanted = this.isHtml ? String(name).toLowerCase() : String(name);
      const oldValue = this[NODE].attributes.get(wanted);
      if (oldValue === undefined) return;
      this[NODE].attributes.delete(wanted);
      if (wanted === "style") this[NODE].style?.read("");
      else this[NODE].signature = undefined;
      this.attributeChanged(wanted, oldValue, null);
      changed(this, { type: "attributes", attributeName: wanted, oldValue });
    }
    toggleAttribute(name, force) {
      const wanted = force === undefined ? !this.hasAttribute(name) : Boolean(force);
      if (wanted && !this.hasAttribute(name)) this.setAttribute(name, "");
      if (!wanted) this.removeAttribute(name);
      return wanted;
    }
    getAttributeNS(_, name) { return this.getAttribute(name); }
    setAttributeNS(_, name, value) { this.setAttribute(name, value); }
    attributeChanged() {}
    matches(selector) { return matchesSelector(this, select(selector)); }
    closest(selector) {
      const groups = select(selector);
      for (let at = this; isElement(at); at = at.parentNode) if (matchesSelector(at, groups, this)) return at;
      return null;
    }
    getElementsByClassName(names) {
      const wanted = String(names).split(/\s+/).filter(Boolean);
      return elementList(() => [...elementsBelow(this)].filter(element => wanted.every(name => element.classList.contains(name))));
    }
    getElementsByTagName(name) { return elementList(() => [...elementsBelow(this)].filter(element => name === "*" || element.tagName.toLowerCase() === String(name).toLowerCase())); }
    insertAdjacentElement(where, element) {
      placeAt(this, where, element);
      return element;
    }
    insertAdjacentText(where, text) { placeAt(this, where, documentOf(this).createTextNode(String(text))); }
    insertAdjacentHTML(where, markup) {
      const fragment = documentOf(this).createDocumentFragment();
      parseMarkup(markup, { document: documentOf(this), root: fragment });
      placeAt(this, where, fragment);
    }
    get id() { return this.getAttribute("id") ?? ""; }
    set id(value) { this.setAttribute("id", value); }
    get clientWidth() { return realm.layout.of(this).clientWidth; }
    get clientHeight() { return realm.layout.of(this).clientHeight; }
    get clientLeft() { return realm.layout.of(this).clientLeft; }
    get clientTop() { return realm.layout.of(this).clientTop; }
    get scrollWidth() { return realm.layout.of(this).scrollWidth; }
    get scrollHeight() { return realm.layout.of(this).scrollHeight; }
    get scrollTop() { return realm.layout.scrollOf(this).top; }
    set scrollTop(value) { realm.scroll(this, { top: value }); }
    get scrollLeft() { return realm.layout.scrollOf(this).left; }
    set scrollLeft(value) { realm.scroll(this, { left: value }); }
    getBoundingClientRect() { return realm.layout.rectOf(this); }
    getClientRects() { return realm.layout.rectsOf(this); }
    checkVisibility(options = {}) { return realm.layout.isShown(this) && !(options.visibilityProperty && realm.layout.styleOf(this, "visibility") !== "visible") && !(options.opacityProperty && realm.layout.styleOf(this, "opacity") === "0"); }
    scrollTo(first, second) { realm.scroll(this, typeof first === "object" ? first : { left: first, top: second }); }
    scroll(first, second) { this.scrollTo(first, second); }
    scrollBy(first, second) {
      const { left = 0, top = 0 } = typeof first === "object" ? first : { left: first, top: second };
      this.scrollTo({ left: this.scrollLeft + left, top: this.scrollTop + top });
    }
    scrollIntoView(options) { realm.scrollIntoView(this, options); }
    animate(frames, options) { return realm.animate(this, frames, options); }
    getAnimations() { return realm.animationsOf(this); }
    setPointerCapture(id) { realm.capturePointer(this, id); }
    releasePointerCapture(id) { realm.releasePointer(this, id); }
    hasPointerCapture(id) { return realm.hasPointer(this, id); }
    attachShadow() { throw new Error("The kit's DOM has no shadow trees; add them to orbit-testkit/dom/nodes.mjs"); }
    shallowCopy(doc) {
      const copy = doc.createElementNS(this[NODE].namespace, this[NODE].name);
      for (const [name, value] of this[NODE].attributes) copy.setAttribute(name, value);
      this.copyState?.(copy);
      return copy;
    }
  }
  mix(Element, parentMembers);
  mix(Element, childMembers);

  const placeAt = (element, where, node) => {
    const place = String(where).toLowerCase();
    if (place === "beforebegin") element.before(node);
    else if (place === "afterbegin") element.prepend(node);
    else if (place === "beforeend") element.append(node);
    else if (place === "afterend") element.after(node);
    else throw failure("SyntaxError", "The value provided ('" + where + "') is not one of 'beforeBegin', 'afterBegin', 'beforeEnd', or 'afterEnd'.");
  };
  const reflect = (Class, texts = {}, flags = {}, numbers = {}) => {
    const add = (name, get, set) => Object.defineProperty(Class.prototype, name, { get, set, configurable: true, enumerable: true });
    for (const [name, attribute] of Object.entries(texts)) add(name, function get() { return this.getAttribute(attribute) ?? ""; }, function set(value) { this.setAttribute(attribute, value); });
    for (const [name, attribute] of Object.entries(flags)) add(name, function get() { return this.hasAttribute(attribute); }, function set(value) { this.toggleAttribute(attribute, Boolean(value)); });
    for (const [name, [attribute, fallback]] of Object.entries(numbers)) add(name, function get() { const value = Number.parseInt(this.getAttribute(attribute) ?? "", 10); return Number.isNaN(value) ? fallback : value; }, function set(value) { this.setAttribute(attribute, String(Math.trunc(Number(value) || 0))); });
  };
  const ARIA = ["Label", "Expanded", "Selected", "Checked", "Disabled", "Hidden", "Pressed", "Current", "Live", "Busy", "Modal", "HasPopup", "ValueNow", "ValueMin", "ValueMax", "ValueText", "Description", "Level", "Orientation", "Sort", "SetSize", "PosInSet", "Required", "Invalid", "Atomic", "AutoComplete", "MultiSelectable", "ReadOnly", "RoleDescription", "KeyShortcuts", "Placeholder"];
  for (const name of [...ARIA, "Role"]) {
    const attribute = name === "Role" ? "role" : "aria-" + name.toLowerCase();
    Object.defineProperty(Element.prototype, name === "Role" ? "role" : "aria" + name, {
      get() { return this.getAttribute(attribute); },
      set(value) { if (value === null || value === undefined) this.removeAttribute(attribute); else this.setAttribute(attribute, value); },
      configurable: true, enumerable: true,
    });
  }

  const styled = {
    get style() {
      const own = this[NODE];
      if (!own.style) {
        own.style = createStyle(text => {
          const oldValue = own.attributes.get("style") ?? null;
          own.attributes.set("style", text);
          changed(this, { type: "attributes", attributeName: "style", oldValue });
        });
        own.style.read(own.attributes.get("style") ?? "");
      }
      return own.style.style;
    },
    set style(text) { this.style.cssText = text; },
    get dataset() { return (this[NODE].dataset ??= datasetOf(this)); },
    get tabIndex() {
      const value = Number.parseInt(this.getAttribute("tabindex") ?? "", 10);
      return Number.isNaN(value) ? (this.takesTab ? 0 : -1) : value;
    },
    set tabIndex(value) { this.setAttribute("tabindex", String(Math.trunc(Number(value) || 0))); },
    focus(options) { realm.focus(this, options); },
    blur() { if (documentOf(this).activeElement === this) realm.focus(null, { from: this }); },
  };

  class HTMLElement extends Element {
    get takesTab() { return this.isContentEditable && this.getAttribute("contenteditable") !== null; }
    get hidden() { return this.hasAttribute("hidden"); }
    set hidden(value) { this.toggleAttribute("hidden", Boolean(value)); }
    get draggable() { return this.getAttribute("draggable") === "true" || (this.getAttribute("draggable") === null && this.dragsByItself === true); }
    set draggable(value) { this.setAttribute("draggable", String(Boolean(value))); }
    get spellcheck() { return this.getAttribute("spellcheck") !== "false"; }
    set spellcheck(value) { this.setAttribute("spellcheck", String(Boolean(value))); }
    get contentEditable() { return ["true", "false", "plaintext-only"].includes(this.getAttribute("contenteditable")) ? this.getAttribute("contenteditable") : this.getAttribute("contenteditable") === "" ? "true" : "inherit"; }
    set contentEditable(value) {
      const text = String(value).toLowerCase();
      if (!["true", "false", "plaintext-only", "inherit"].includes(text)) throw failure("SyntaxError", "The value provided ('" + value + "') is not one of 'true', 'false', 'plaintext-only', or 'inherit'.");
      if (text === "inherit") this.removeAttribute("contenteditable");
      else this.setAttribute("contenteditable", text);
    }
    get isContentEditable() {
      const own = this.contentEditable;
      if (own !== "inherit") return own !== "false";
      return this.parentElement?.isContentEditable ?? false;
    }
    get innerText() { return this.textContent; }
    set innerText(value) {
      const parts = String(value).split("\n").flatMap((line, index) => [...(index ? [documentOf(this).createElement("br")] : []), ...(line ? [line] : [])]);
      this.replaceChildren(...parts);
    }
    get offsetWidth() { return realm.layout.of(this).width; }
    get offsetHeight() { return realm.layout.of(this).height; }
    get offsetTop() { return realm.layout.offsetOf(this).top; }
    get offsetLeft() { return realm.layout.offsetOf(this).left; }
    get offsetParent() { return realm.layout.offsetParentOf(this); }
    click() { realm.clickByCode(this); }
  }
  mix(HTMLElement, styled);
  reflect(HTMLElement, { title: "title", lang: "lang", dir: "dir", accessKey: "accesskey", enterKeyHint: "enterkeyhint", autocapitalize: "autocapitalize", inputMode: "inputmode" }, { inert: "inert", autofocus: "autofocus" });
  onProperty(HTMLElement.prototype, HANDLED_EVENTS);

  class SVGElement extends Element {
    get takesTab() { return false; }
    get className() { return { baseVal: this.getAttribute("class") ?? "", animVal: this.getAttribute("class") ?? "" }; }
    set className(value) { throw new TypeError("Cannot set property className of an SVG element, which has only a getter; use setAttribute(\"class\", " + JSON.stringify(value) + ")"); }
    get ownerSVGElement() { return this.parentElement?.closest("svg") ?? null; }
    getBBox() { const { width, height } = realm.layout.rectOf(this); return { x: 0, y: 0, width, height }; }
    getTotalLength() { return 0; }
    getScreenCTM() { return null; }
  }
  mix(SVGElement, styled);
  onProperty(SVGElement.prototype, HANDLED_EVENTS);

  class DocumentFragment extends Node {
    get nodeName() { return "#document-fragment"; }
    getElementById(id) { return [...elementsBelow(this)].find(element => element.id === String(id)) ?? null; }
    shallowCopy(doc) { return doc.createDocumentFragment(); }
  }
  mix(DocumentFragment, parentMembers);

  class Document extends Node {
    constructor(key, { view = null, kind = "text/html" } = {}) {
      super(key, null, DOCUMENT);
      Object.assign(this[NODE], { view, kind, version: 0, focused: null, hovered: null });
    }
    get nodeName() { return "#document"; }
    get textContent() { return null; }
    set textContent(value) {}
    get contentType() { return this[NODE].kind; }
    get compatMode() { return "CSS1Compat"; }
    get characterSet() { return "UTF-8"; }
    get defaultView() { return this[NODE].view; }
    get documentElement() { return this[NODE].kids.find(isElement) ?? null; }
    get head() { return this.documentElement?.[NODE].kids.find(kid => kid.localName === "head") ?? null; }
    get body() { return this.documentElement?.[NODE].kids.find(kid => kid.localName === "body") ?? null; }
    get title() { return this.head?.querySelector("title")?.textContent ?? ""; }
    set title(value) { (this.head.querySelector("title") ?? this.head.appendChild(this.createElement("title"))).textContent = value; }
    get readyState() { return "complete"; }
    get activeElement() { const { focused } = this[NODE]; return focused && isConnected(focused) ? focused : this.body; }
    get hoveredElement() { return this[NODE].hovered; }
    get hidden() { return realm.isHidden(); }
    get visibilityState() { return this.hidden ? "hidden" : "visible"; }
    get scrollingElement() { return this.documentElement; }
    get location() { return this[NODE].view?.location ?? null; }
    hasFocus() { return realm.hasFocus(this); }
    createElement(tag) {
      const name = String(tag);
      if (!TAG_NAME.test(name)) throw failure("InvalidCharacterError", "The tag name provided ('" + name + "') is not a valid name.");
      return realm.makeElement(this, name.toLowerCase(), HTML);
    }
    createElementNS(namespace, name) { return realm.makeElement(this, String(name), namespace); }
    createTextNode(text) { return new Text(KEY, this, TEXT, text); }
    createComment(text) { return new Comment(KEY, this, COMMENT, text); }
    createDocumentFragment() { return new DocumentFragment(KEY, this, FRAGMENT); }
    createEvent() { return new realm.events.Event(""); }
    importNode(node, deep = false) {
      const copy = node.cloneNode(deep);
      adopt(copy, this);
      return copy;
    }
    adoptNode(node) {
      if (inside(node).parent) takeOut(node);
      adopt(node, this);
      return node;
    }
    getElementById(id) {
      for (const element of elementsBelow(this)) if (element.getAttribute("id") === String(id)) return element;
      return null;
    }
    getElementsByClassName(names) { return this.documentElement.getElementsByClassName(names); }
    getElementsByTagName(name) { return Element.prototype.getElementsByTagName.call(this, name); }
    elementFromPoint(x, y) { return realm.layout.elementsAt(this, x, y)[0] ?? null; }
    elementsFromPoint(x, y) { return realm.layout.elementsAt(this, x, y); }
    shallowCopy() { throw new Error("The kit's DOM does not clone a document"); }
  }
  mix(Document, parentMembers);
  onProperty(Document.prototype, [...HANDLED_EVENTS, "visibilitychange", "selectionchange"]);

  printsAs(Node, node => (node.nodeType === DOCUMENT ? describeDocument() : describeElement(node)));
  printsAs(NodeList, list => "list of " + list.length + " nodes");
  printsAs(HTMLCollection, list => "live list of " + list.length + " elements");
  return {
    Node, CharacterData, Text, Comment, Element, HTMLElement, SVGElement, DocumentFragment, Document, NodeList, HTMLCollection, DOMTokenList,
    tools: { ACTIVATION, SVG, reflect, contains, rootOf, documentOf, elementsBelow, eachBelow, comesBefore, isConnected, elementList, nodeList, takeOut, insert, onProperty, mix },
  };
}
