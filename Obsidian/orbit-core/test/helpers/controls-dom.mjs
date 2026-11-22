import fs from "node:fs";
import path from "node:path";
import { createEnvironment, loadOrbitModule, FakeEvent, ORBIT_CORE_ROOT } from "./kit-dom.mjs";

export { FakeEvent, ORBIT_CORE_ROOT };

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const kebab = name => String(name).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
const camel = name => String(name).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

function datasetOf(node, datasets) {
  if (datasets.has(node)) return datasets.get(node);
  const attribute = key => `data-${kebab(key)}`;
  const view = new Proxy({}, {
    get: (_, key) => (typeof key === "string" && node.hasAttribute(attribute(key)) ? node.getAttribute(attribute(key)) : undefined),
    set: (_, key, value) => { node.setAttribute(attribute(key), String(value)); return true; },
    deleteProperty: (_, key) => { node.removeAttribute(attribute(key)); return true; },
    has: (_, key) => typeof key === "string" && node.hasAttribute(attribute(key)),
    ownKeys: () => [...node.attributeMap.keys()].filter(name => name.startsWith("data-")).map(name => camel(name.slice(5))),
    getOwnPropertyDescriptor: (_, key) => (typeof key === "string" && node.hasAttribute(attribute(key))
      ? { enumerable: true, configurable: true, writable: true, value: node.getAttribute(attribute(key)) } : undefined),
  });
  datasets.set(node, view);
  return view;
}

function extendNodes(env) {
  const proto = Object.getPrototypeOf(env.doc.body);
  if (Object.hasOwn(proto, "orbitControlsExtended")) return;
  const datasets = new WeakMap();
  Object.defineProperty(proto, "orbitControlsExtended", { value: true });
  if (!("dataset" in proto)) Object.defineProperty(proto, "dataset", { configurable: true, get() { return datasetOf(this, datasets); } });
  if (!("childElementCount" in proto)) Object.defineProperty(proto, "childElementCount", { configurable: true, get() { return this.children.length; } });
  if (!("replaceChildren" in proto)) {
    proto.replaceChildren = function replaceChildren(...nodes) {
      for (const child of [...this.childNodes]) this.removeChild(child);
      for (const node of nodes) this.appendChild(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node);
    };
  }
  if (!("cloneNode" in proto)) {
    proto.cloneNode = function cloneNode(deep = false) {
      const copy = this.nodeType === 3 ? this.ownerDocument.createTextNode(this.text) : this.ownerDocument.createElement(this.localName);
      if (this.nodeType === 1) for (const [name, value] of this.attributeMap) copy.attributeMap.set(name, value);
      if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
      return copy;
    };
  }
  if (!("scrollIntoView" in proto)) proto.scrollIntoView = function scrollIntoView() { env.scrolled.push(this); };
}

function workingIntervals(env) {
  const { win, counters } = env;
  const intervals = new Map();
  let serial = 1e6;
  win.setInterval = (callback, delay = 0) => {
    const id = ++serial;
    const period = Math.max(1, Number(delay) || 0);
    const schedule = () => {
      intervals.set(id, win.setTimeout(() => {
        if (!intervals.has(id)) return;
        schedule();
        callback();
      }, period));
    };
    schedule();
    counters.intervals++;
    env.intervalStarts++;
    return id;
  };
  win.clearInterval = id => {
    if (!intervals.has(id)) return;
    win.clearTimeout(intervals.get(id));
    intervals.delete(id);
    counters.intervals--;
  };
  env.liveIntervals = () => intervals.size;
}

export function createControlsEnvironment(options = {}) {
  const env = createEnvironment(options);
  env.scrolled = [];
  env.intervalStarts = 0;
  extendNodes(env);
  workingIntervals(env);
  if (options.dark) env.doc.body.classList.add("theme-dark");
  env.svgIcon = (holder, name) => {
    const svg = env.doc.createElementNS(SVG_NAMESPACE, "svg");
    svg.setAttribute("data-icon", name);
    holder.appendChild(svg);
  };
  env.all = (root = env.doc) => {
    const found = [];
    const walk = node => { for (const child of node.children) { found.push(child); walk(child); } };
    walk(root);
    return found;
  };
  env.byClass = (className, root = env.doc) => env.all(root).filter(node => node.classList.contains(className));
  env.styleLayers = () => env.doc.head.children.filter(node => node.tagName === "STYLE" && node.hasAttribute("data-orbit-kit")).map(node => node.getAttribute("data-orbit-kit"));
  return env;
}

export function readCatalog(relPath) {
  return loadOrbitModule(relPath);
}

export function loadControls(env, { language = "zh-CN", platform = { isMacOS: true }, iconCalls = null, catalogs = null } = {}) {
  const i18n = loadOrbitModule("runtime/i18n.js");
  i18n.configureI18n({
    language,
    catalogs: catalogs || [loadOrbitModule("locales/shared/controls.js"), loadOrbitModule("locales/shared/common.js")],
  });
  const setIcon = (holder, name) => {
    iconCalls?.push(name);
    env.svgIcon(holder, name);
  };
  const controls = loadOrbitModule("ui/controls.js", { obsidian: { setIcon, Platform: platform }, modules: { "../runtime/i18n": i18n } });
  return { controls, i18n };
}

export function moduleExists(relPath) {
  return fs.existsSync(path.join(ORBIT_CORE_ROOT, relPath));
}
