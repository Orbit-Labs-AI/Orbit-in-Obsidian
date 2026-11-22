"use strict";

const KIT_LAYER_ORDER = Object.freeze([
  "tokens",
  "base",
  "loading",
  "overlay",
  "controls",
  "people",
  "structures",
  "charts",
  "stats",
  "dates",
  "pickers",
  "review",
  "lists",
  "diff",
  "timeline",
  "explorer",
  "flash",
]);

const KIT_LAYER_SOURCES = Object.freeze({
  tokens: Object.freeze([() => require("../styles/tokens.css")]),
  base: Object.freeze([
    () => require("../styles/panel.css"),
    () => require("../styles/modals.css"),
    () => require("../styles/cards.css"),
    () => require("../styles/markdown.css"),
  ]),
  loading: Object.freeze([() => require("../styles/loading.css")]),
  overlay: Object.freeze([() => require("../styles/overlay.css")]),
  controls: Object.freeze([() => require("../styles/controls.css")]),
  people: Object.freeze([() => require("../styles/collab-people.css")]),
  structures: Object.freeze([() => require("../styles/structures.css")]),
  charts: Object.freeze([() => require("../styles/charts.css")]),
  stats: Object.freeze([() => require("../styles/stats.css")]),
  dates: Object.freeze([() => require("../styles/date-picker.css")]),
  pickers: Object.freeze([() => require("../styles/pickers.css")]),
  review: Object.freeze([() => require("../styles/trajectory.css")]),
  lists: Object.freeze([() => require("../styles/windowed-list.css")]),
  diff: Object.freeze([() => require("../styles/changes.css"), () => require("../styles/diff-view.css")]),
  timeline: Object.freeze([() => require("../styles/timeline.css")]),
  explorer: Object.freeze([() => require("../styles/split-explorer.css")]),
  flash: Object.freeze([() => require("../styles/flash.css")]),
});

const KIT_EAGER_LAYERS = Object.freeze(["tokens", "base", "loading", "overlay", "controls"]);
const KIT_STYLE_ATTRIBUTE = "data-orbit-kit";
const KIT_BUILD_ATTRIBUTE = "data-build";
const KIT_STYLES_KEY = Symbol.for("orbit.kitStyles.v1");
const KIT_LEGACY_STYLE_IDS = Object.freeze(["orbit-ui-core-style", "orbit-pickers-style", "orbit-live-editor-style", "orbit-changes-style"]);
const KIT_BUILD_UNKNOWN = "0.0.0+0";
const KIT_BUILD = typeof __ORBIT_SUITE_BUILD__ === "string" && __ORBIT_SUITE_BUILD__ ? __ORBIT_SUITE_BUILD__ : KIT_BUILD_UNKNOWN;

const KIT_LAYER_RANK = new Map(KIT_LAYER_ORDER.map((layer, index) => [layer, index]));
const bundleOwner = Object.freeze({ kitStylesBundle: KIT_BUILD });
const explicitOwners = new Set();
const layerTexts = new Map();
const ensuredLayers = new WeakMap();
const checkedElements = new WeakMap();

const BUILD_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

function parseKitBuild(stamp) {
  const match = typeof stamp === "string" ? BUILD_PATTERN.exec(stamp.trim()) : null;
  if (!match) return null;
  return {
    release: [match[1], match[2], match[3]],
    prerelease: match[4] ? match[4].split(".") : [],
    metadata: match[5] ? match[5].split(".") : [],
  };
}

function compareIdentifier(left, right) {
  const leftNumeric = /^\d+$/.test(left);
  const rightNumeric = /^\d+$/.test(right);
  if (leftNumeric && rightNumeric) {
    const leftValue = BigInt(left);
    const rightValue = BigInt(right);
    return leftValue === rightValue ? 0 : leftValue < rightValue ? -1 : 1;
  }
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return left === right ? 0 : left < right ? -1 : 1;
}

function compareIdentifierLists(left, right) {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const order = compareIdentifier(left[index], right[index]);
    if (order) return order;
  }
  return left.length === right.length ? 0 : left.length < right.length ? -1 : 1;
}

function compareKitBuild(left, right) {
  const a = parseKitBuild(left);
  const b = parseKitBuild(right);
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  const release = compareIdentifierLists(a.release, b.release);
  if (release) return release;
  if (a.prerelease.length !== b.prerelease.length && (!a.prerelease.length || !b.prerelease.length)) {
    return a.prerelease.length ? -1 : 1;
  }
  const prerelease = compareIdentifierLists(a.prerelease, b.prerelease);
  if (prerelease) return prerelease;
  return compareIdentifierLists(a.metadata, b.metadata);
}

function kitTextRank(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function prefersText(candidate, current) {
  if (candidate === current || !candidate) return false;
  if (!current) return true;
  const candidateRank = kitTextRank(candidate);
  const currentRank = kitTextRank(current);
  if (candidateRank !== currentRank) return candidateRank > currentRank;
  return candidate > current;
}

function readSource(read) {
  try {
    const text = read();
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

function kitLayerText(layer) {
  if (layerTexts.has(layer)) return layerTexts.get(layer);
  const parts = [];
  for (const read of KIT_LAYER_SOURCES[layer] || []) {
    const part = readSource(read);
    if (part) parts.push(part);
  }
  const text = parts.join("\n");
  layerTexts.set(layer, text);
  return text;
}

function kitRegistry() {
  const existing = globalThis[KIT_STYLES_KEY];
  if (existing && existing.owners instanceof Set && existing.documents instanceof Set) return existing;
  const registry = { owners: new Set(), documents: new Set() };
  globalThis[KIT_STYLES_KEY] = registry;
  return registry;
}

function documentOf(target) {
  if (!target || typeof target !== "object") return null;
  if (target.nodeType === 9) return target;
  return target.ownerDocument || null;
}

function documentClosed(doc) {
  const view = doc.defaultView;
  return view === null || Boolean(view?.closed);
}

function trackedDocuments(registry) {
  const documents = [];
  for (const reference of [...registry.documents]) {
    const doc = typeof reference?.deref === "function" ? reference.deref() : reference;
    if (!doc || documentClosed(doc)) registry.documents.delete(reference);
    else documents.push(doc);
  }
  return documents;
}

function trackDocument(registry, doc) {
  if (trackedDocuments(registry).includes(doc)) return;
  registry.documents.add(typeof WeakRef === "function" ? new WeakRef(doc) : doc);
}

function holdOwner(registry, owner) {
  registry.owners.add(owner);
  if (owner !== bundleOwner) explicitOwners.add(owner);
}

function isStyleElement(node) {
  return node?.nodeType === 1 && String(node.tagName || "").toUpperCase() === "STYLE";
}

function kitLayerOf(node) {
  if (!isStyleElement(node)) return "";
  const layer = node.getAttribute?.(KIT_STYLE_ATTRIBUTE) || "";
  return KIT_LAYER_RANK.has(layer) ? layer : "";
}

function ownsElement(node) {
  return node?.[KIT_STYLES_KEY] === true;
}

function headChildren(head) {
  return [...(head.children || head.childNodes || [])];
}

function kitElementsByLayer(head) {
  const byLayer = new Map();
  for (const node of headChildren(head)) {
    const layer = kitLayerOf(node);
    if (!layer) continue;
    if (!byLayer.has(layer)) byLayer.set(layer, []);
    byLayer.get(layer).push(node);
  }
  return byLayer;
}

function removeNode(node) {
  if (typeof node.remove === "function") node.remove();
  else node.parentNode?.removeChild?.(node);
}

function removeLegacyStyles(head) {
  for (const node of headChildren(head)) {
    if (isStyleElement(node) && KIT_LEGACY_STYLE_IDS.includes(node.id)) removeNode(node);
  }
}

function writeLayer(element, text) {
  if (element.textContent !== text) element.textContent = text;
  if (element.getAttribute(KIT_BUILD_ATTRIBUTE) !== KIT_BUILD) element.setAttribute(KIT_BUILD_ATTRIBUTE, KIT_BUILD);
}

function settleLayer(element, layer) {
  const build = element.getAttribute(KIT_BUILD_ATTRIBUTE);
  if (checkedElements.get(element) === build) return;
  const order = compareKitBuild(KIT_BUILD, build);
  if (order > 0) {
    const text = kitLayerText(layer);
    if (text) writeLayer(element, text);
  } else if (order === 0) {
    const text = kitLayerText(layer);
    if (prefersText(text, element.textContent || "")) writeLayer(element, text);
  }
  checkedElements.set(element, element.getAttribute(KIT_BUILD_ATTRIBUTE));
}

function keeperOf(elements) {
  return elements.find(node => !ownsElement(node)) || elements[0];
}

function dropOwnedDuplicates(elements, keeper) {
  for (const node of elements) if (node !== keeper && ownsElement(node)) removeNode(node);
}

function insertionPoint(head, layer) {
  const rank = KIT_LAYER_RANK.get(layer);
  let after = null;
  for (const node of headChildren(head)) {
    if (!ownsElement(node)) continue;
    const nodeRank = KIT_LAYER_RANK.get(kitLayerOf(node));
    if (nodeRank === undefined) continue;
    if (nodeRank > rank) return node;
    after = node;
  }
  if (after) return after.nextSibling || null;
  return head.firstChild || null;
}

function createLayer(doc, head, layer) {
  const element = doc.createElement("style");
  element.setAttribute(KIT_STYLE_ATTRIBUTE, layer);
  element.setAttribute(KIT_BUILD_ATTRIBUTE, KIT_BUILD);
  element.textContent = kitLayerText(layer);
  Object.defineProperty(element, KIT_STYLES_KEY, { value: true, configurable: true });
  head.insertBefore(element, insertionPoint(head, layer));
  checkedElements.set(element, KIT_BUILD);
  return element;
}

function dedupeRelayedLayer(registry, origin, layer) {
  for (const doc of trackedDocuments(registry)) {
    if (doc === origin || !doc.head) continue;
    const elements = kitElementsByLayer(doc.head).get(layer) || [];
    const relayed = elements.filter(node => !ownsElement(node));
    if (!relayed.length) continue;
    const newest = relayed.reduce((best, node) => (compareKitBuild(node.getAttribute(KIT_BUILD_ATTRIBUTE), best.getAttribute(KIT_BUILD_ATTRIBUTE)) > 0 ? node : best));
    for (const node of elements) {
      if (ownsElement(node) && compareKitBuild(newest.getAttribute(KIT_BUILD_ATTRIBUTE), node.getAttribute(KIT_BUILD_ATTRIBUTE)) >= 0) removeNode(node);
    }
  }
}

function layersFor(layer) {
  return KIT_EAGER_LAYERS.includes(layer) ? [...KIT_EAGER_LAYERS] : [...KIT_EAGER_LAYERS, layer];
}

function ensureInDocument(doc, layer, registry) {
  const head = doc.head;
  trackDocument(registry, doc);
  removeLegacyStyles(head);
  let known = ensuredLayers.get(doc);
  if (!known) {
    known = new Map();
    ensuredLayers.set(doc, known);
  }
  const present = kitElementsByLayer(head);
  for (const [name, elements] of present) {
    const keeper = keeperOf(elements);
    dropOwnedDuplicates(elements, keeper);
    settleLayer(keeper, name);
    known.set(name, keeper);
  }
  const created = [];
  for (const name of layersFor(layer)) {
    if (present.has(name)) continue;
    known.set(name, createLayer(doc, head, name));
    created.push(name);
  }
  if (created.length) {
    Promise.resolve().then(() => {
      for (const name of created) dedupeRelayedLayer(registry, doc, name);
    });
  }
  return known.get(layer) || null;
}

function ensureKitStyles(target, layer = "base", owner = bundleOwner) {
  if (!KIT_LAYER_RANK.has(layer)) throw new RangeError(`Unknown kit layer: ${String(layer)}`);
  const doc = documentOf(target);
  if (!doc?.head || typeof doc.createElement !== "function") return null;
  const registry = kitRegistry();
  holdOwner(registry, owner ?? bundleOwner);
  const cached = ensuredLayers.get(doc)?.get(layer);
  if (cached?.isConnected) return cached;
  return ensureInDocument(doc, layer, registry);
}

function removeKitStyles(registry) {
  for (const doc of trackedDocuments(registry)) {
    if (!doc.head) continue;
    for (const node of headChildren(doc.head)) if (kitLayerOf(node)) removeNode(node);
    ensuredLayers.delete(doc);
  }
  registry.documents.clear();
}

function releaseKitStyles(owner) {
  const registry = kitRegistry();
  if (owner !== undefined && owner !== null && owner !== bundleOwner) {
    registry.owners.delete(owner);
    explicitOwners.delete(owner);
  }
  if (!explicitOwners.size) registry.owners.delete(bundleOwner);
  if (registry.owners.size) return false;
  removeKitStyles(registry);
  return true;
}

module.exports = {
  KIT_LAYER_ORDER,
  KIT_EAGER_LAYERS,
  KIT_BUILD,
  KIT_STYLE_ATTRIBUTE,
  KIT_BUILD_ATTRIBUTE,
  ensureKitStyles,
  releaseKitStyles,
  compareKitBuild,
  kitLayerText,
};
