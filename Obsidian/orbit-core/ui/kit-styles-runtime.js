"use strict";

const KIT_LAYER_ORDER = Object.freeze([
  "tokens", "base", "loading", "overlay", "controls", "people", "structures",
  "charts", "stats", "dates", "pickers", "review", "lists", "diff", "timeline", "explorer", "flash",
]);
const KIT_EAGER_LAYERS = Object.freeze(["tokens", "base", "loading", "overlay", "controls"]);
const KIT_STYLE_ATTRIBUTE = "data-orbit-kit";
const KIT_BUILD_ATTRIBUTE = "data-build";
const KIT_STYLES_KEY = Symbol.for("orbit.kitStyles.v1");
const LEGACY_IDS = new Set([
  "orbit-ui-core-style", "orbit-pickers-style", "orbit-live-editor-style", "orbit-changes-style",
]);
const KIT_BUILD = typeof __ORBIT_SUITE_BUILD__ === "string" && __ORBIT_SUITE_BUILD__
  ? __ORBIT_SUITE_BUILD__ : "0.0.0+0";
const LAYER_RANK = new Map(KIT_LAYER_ORDER.map((layer, index) => [layer, index]));
const EMPTY_READERS = Object.freeze([]);
const bundleOwner = Object.freeze({ kitStylesBundle: KIT_BUILD });
const explicitOwners = new Set();
const layerReaders = new Map();
const layerTexts = new Map();
const ensuredLayers = new WeakMap();
const checkedElements = new WeakMap();
const BUILD_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

const KIT_LAYER_SOURCES = {};
for (const layer of KIT_LAYER_ORDER) {
  Object.defineProperty(KIT_LAYER_SOURCES, layer, {
    enumerable: true,
    get: () => layerReaders.get(layer) || EMPTY_READERS,
  });
}
Object.freeze(KIT_LAYER_SOURCES);

function cmpId(a, b) {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) {
    const av = BigInt(a);
    const bv = BigInt(b);
    return av === bv ? 0 : av < bv ? -1 : 1;
  }
  if (an !== bn) return an ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

function cmpList(a, b) {
  for (let i = 0, n = Math.min(a.length, b.length); i < n; i++) {
    const d = cmpId(a[i], b[i]);
    if (d) return d;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

function compareKitBuild(left, right) {
  const a = typeof left === "string" ? BUILD_RE.exec(left.trim()) : null;
  const b = typeof right === "string" ? BUILD_RE.exec(right.trim()) : null;
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  const rel = cmpList([a[1], a[2], a[3]], [b[1], b[2], b[3]]);
  if (rel) return rel;
  const ap = a[4] ? a[4].split(".") : [];
  const bp = b[4] ? b[4].split(".") : [];
  if (ap.length !== bp.length && (!ap.length || !bp.length)) return ap.length ? -1 : 1;
  return cmpList(ap, bp) || cmpList(a[5] ? a[5].split(".") : [], b[5] ? b[5].split(".") : []);
}

const prefersText = (a, b) => Boolean(a) && a !== b && (!b || a.length > b.length || (a.length === b.length && a > b));

function kitRegistry() {
  const cur = globalThis[KIT_STYLES_KEY];
  if (cur && cur.owners instanceof Set && cur.documents instanceof Set) return cur;
  return (globalThis[KIT_STYLES_KEY] = { owners: new Set(), documents: new Set() });
}

const docOf = target => (!target || typeof target !== "object"
  ? null : target.nodeType === 9 ? target : target.ownerDocument || null);
const kids = head => [...(head.children || head.childNodes || [])];
const isStyle = node => node?.nodeType === 1 && String(node.tagName || "").toUpperCase() === "STYLE";
const owns = node => node?.[KIT_STYLES_KEY] === true;
const dropNode = node => (typeof node.remove === "function"
  ? node.remove() : node.parentNode?.removeChild?.(node));

function layerOf(node) {
  const layer = isStyle(node) ? node.getAttribute?.(KIT_STYLE_ATTRIBUTE) || "" : "";
  return LAYER_RANK.has(layer) ? layer : "";
}

function trackedDocuments(registry) {
  const docs = [];
  for (const ref of [...registry.documents]) {
    const doc = typeof ref?.deref === "function" ? ref.deref() : ref;
    if (!doc || doc.defaultView === null || doc.defaultView?.closed) registry.documents.delete(ref);
    else docs.push(doc);
  }
  return docs;
}

function registerKitLayer(layer, readers) {
  if (!LAYER_RANK.has(layer)) throw new RangeError(`Unknown kit layer: ${String(layer)}`);
  const list = (Array.isArray(readers) ? readers : [readers]).filter(fn => typeof fn === "function");
  const frozen = Object.freeze(list);
  layerReaders.set(layer, frozen);
  layerTexts.delete(layer);
  const cur = globalThis[KIT_STYLES_KEY];
  if (cur && cur.documents instanceof Set) {
    for (const doc of trackedDocuments(cur)) {
      const known = ensuredLayers.get(doc);
      const el = known?.get(layer);
      if (el) {
        checkedElements.delete(el);
        known.delete(layer);
      }
    }
  }
  return frozen;
}

function kitLayerText(layer) {
  if (layerTexts.has(layer)) return layerTexts.get(layer);
  const parts = [];
  for (const read of layerReaders.get(layer) || EMPTY_READERS) {
    try {
      const text = read();
      if (typeof text === "string" && text) parts.push(text);
    } catch {}
  }
  const text = parts.join("\n");
  layerTexts.set(layer, text);
  return text;
}

function byLayer(head) {
  const map = new Map();
  for (const node of kids(head)) {
    const layer = layerOf(node);
    if (!layer) continue;
    let list = map.get(layer);
    if (!list) map.set(layer, (list = []));
    list.push(node);
  }
  return map;
}

function writeLayer(el, text) {
  if (el.textContent !== text) el.textContent = text;
  if (el.getAttribute(KIT_BUILD_ATTRIBUTE) !== KIT_BUILD) {
    el.setAttribute(KIT_BUILD_ATTRIBUTE, KIT_BUILD);
  }
}

function settleLayer(el, layer) {
  const build = el.getAttribute(KIT_BUILD_ATTRIBUTE);
  if (checkedElements.get(el) === build) return;
  const order = compareKitBuild(KIT_BUILD, build);
  if (order >= 0) {
    const text = kitLayerText(layer);
    if (order > 0 ? text : prefersText(text, el.textContent || "")) writeLayer(el, text);
  }
  checkedElements.set(el, el.getAttribute(KIT_BUILD_ATTRIBUTE));
}

function insertPoint(head, layer) {
  const rank = LAYER_RANK.get(layer);
  let after = null;
  for (const node of kids(head)) {
    if (!owns(node)) continue;
    const nodeRank = LAYER_RANK.get(layerOf(node));
    if (nodeRank === undefined) continue;
    if (nodeRank > rank) return node;
    after = node;
  }
  return after ? after.nextSibling || null : head.firstChild || null;
}

function createLayer(doc, head, layer) {
  const el = doc.createElement("style");
  el.setAttribute(KIT_STYLE_ATTRIBUTE, layer);
  el.setAttribute(KIT_BUILD_ATTRIBUTE, KIT_BUILD);
  el.textContent = kitLayerText(layer);
  Object.defineProperty(el, KIT_STYLES_KEY, { value: true, configurable: true });
  head.insertBefore(el, insertPoint(head, layer));
  checkedElements.set(el, KIT_BUILD);
  return el;
}

function dedupeRelayed(registry, origin, layer) {
  for (const doc of trackedDocuments(registry)) {
    if (doc === origin || !doc.head) continue;
    const list = byLayer(doc.head).get(layer) || [];
    const relayed = list.filter(node => !owns(node));
    if (!relayed.length) continue;
    const newest = relayed.reduce((a, b) => (
      compareKitBuild(b.getAttribute(KIT_BUILD_ATTRIBUTE), a.getAttribute(KIT_BUILD_ATTRIBUTE)) > 0
        ? b : a
    ));
    const newestBuild = newest.getAttribute(KIT_BUILD_ATTRIBUTE);
    for (const node of list) {
      if (owns(node) && compareKitBuild(newestBuild, node.getAttribute(KIT_BUILD_ATTRIBUTE)) >= 0) {
        dropNode(node);
      }
    }
  }
}

function ensureKitStyles(target, layer = "base", owner = bundleOwner) {
  if (!LAYER_RANK.has(layer)) throw new RangeError(`Unknown kit layer: ${String(layer)}`);
  const doc = docOf(target);
  if (!doc?.head || typeof doc.createElement !== "function") return null;
  const registry = kitRegistry();
  const holder = owner ?? bundleOwner;
  if (holder !== bundleOwner) {
    registry.owners.add(holder);
    explicitOwners.add(holder);
  } else if (!explicitOwners.size) {
    registry.owners.add(bundleOwner);
  }
  const cached = ensuredLayers.get(doc)?.get(layer);
  if (cached?.isConnected) return cached;
  const head = doc.head;
  if (!trackedDocuments(registry).includes(doc)) {
    registry.documents.add(typeof WeakRef === "function" ? new WeakRef(doc) : doc);
  }
  for (const node of kids(head)) if (isStyle(node) && LEGACY_IDS.has(node.id)) dropNode(node);
  let known = ensuredLayers.get(doc);
  if (!known) ensuredLayers.set(doc, (known = new Map()));
  const present = byLayer(head);
  for (const [name, list] of present) {
    const keeper = list.find(node => !owns(node)) || list[0];
    for (const node of list) if (node !== keeper && owns(node)) dropNode(node);
    settleLayer(keeper, name);
    known.set(name, keeper);
  }
  const created = [];
  const needed = KIT_EAGER_LAYERS.includes(layer) ? KIT_EAGER_LAYERS : [...KIT_EAGER_LAYERS, layer];
  for (const name of needed) {
    if (present.has(name)) continue;
    known.set(name, createLayer(doc, head, name));
    created.push(name);
  }
  if (created.length) {
    const sweep = () => {
      for (const name of created) dedupeRelayed(registry, doc, name);
    };
    Promise.resolve().then(sweep).then(sweep);
  }
  return known.get(layer) || null;
}

function releaseKitStyles(owner) {
  const registry = kitRegistry();
  if (owner !== undefined && owner !== null && owner !== bundleOwner) {
    registry.owners.delete(owner);
    explicitOwners.delete(owner);
  }
  if (!explicitOwners.size) registry.owners.delete(bundleOwner);
  if (registry.owners.size) return false;
  for (const doc of trackedDocuments(registry)) {
    if (doc.head) for (const node of kids(doc.head)) if (layerOf(node)) dropNode(node);
    ensuredLayers.delete(doc);
  }
  registry.documents.clear();
  return true;
}

registerKitLayer("tokens", [() => require("../styles/tokens.css")]);
registerKitLayer("base", [
  () => require("../styles/panel.css"),
  () => require("../styles/modals.css"),
  () => require("../styles/cards.css"),
  () => require("../styles/markdown.css"),
]);
registerKitLayer("loading", [() => require("../styles/loading.css")]);
registerKitLayer("overlay", [() => require("../styles/overlay.css")]);
registerKitLayer("controls", [() => require("../styles/controls.css")]);

module.exports = {
  KIT_LAYER_ORDER,
  KIT_EAGER_LAYERS,
  KIT_BUILD,
  KIT_STYLE_ATTRIBUTE,
  KIT_LAYER_SOURCES,
  compareKitBuild,
  kitLayerText,
  ensureKitStyles,
  releaseKitStyles,
  registerKitLayer,
};
