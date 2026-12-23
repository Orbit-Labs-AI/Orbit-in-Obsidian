import assert from "node:assert/strict";

import { createClock } from "./clock.mjs";
import { describeElement, describeWindow, printsAs } from "./print.mjs";
import { inside } from "./dom/nodes.mjs";
import { createUser } from "./dom/user.mjs";
import { createWindowRealm } from "./dom/window.mjs";

export const WINDOW_SIZE = Object.freeze({ width: 1024, height: 768 });
const PLATFORMS = Object.freeze({
  darwin: { platform: "MacIntel", agent: "Macintosh; Intel Mac OS X 10_15_7" },
  win32: { platform: "Win32", agent: "Windows NT 10.0; Win64; x64" },
  linux: { platform: "Linux x86_64", agent: "X11; Linux x86_64" },
});
const EXCERPT_CHARS = 80;
const ACTIONS = Object.freeze(["click", "rightClick", "doubleClick", "hover", "moveAway", "press", "type", "compose", "paste", "copy", "choose", "drag", "dropFiles", "pressAndRelease", "scroll", "leaveWindow", "comeBack"]);

export function createStorage(entries = {}) {
  const items = new Map(Object.entries(entries).map(([key, value]) => [key, String(value)]));
  const methods = {
    getItem: key => items.get(String(key)) ?? null,
    setItem: (key, value) => { items.set(String(key), String(value)); },
    removeItem: key => { items.delete(String(key)); },
    clear: () => items.clear(),
    key: index => [...items.keys()][index] ?? null,
  };
  return new Proxy(methods, {
    get: (_, key) => (typeof key === "symbol" ? (key === Symbol.toStringTag ? "Storage" : undefined) : Object.hasOwn(methods, key) ? methods[key] : key === "length" ? items.size : items.get(key)),
    set: (_, key, value) => { items.set(String(key), String(value)); return true; },
    has: (_, key) => items.has(key) || Object.hasOwn(methods, key),
    deleteProperty: (_, key) => { items.delete(String(key)); return true; },
    ownKeys: () => [...items.keys()],
    getOwnPropertyDescriptor: (_, key) => (items.has(key) ? { value: items.get(key), enumerable: true, configurable: true, writable: true } : undefined),
  });
}

function createDataTransferClass() {
  return class DataTransfer {
    #data = new Map();
    constructor({ files = [] } = {}) { Object.assign(this, { files: [...files], dropEffect: "none", effectAllowed: "uninitialized", dragImage: null }); }
    get types() { return [...this.#data.keys(), ...(this.files.length ? ["Files"] : [])]; }
    get items() { return [...[...this.#data].map(([type, text]) => ({ kind: "string", type, getAsString: done => done(text), getAsFile: () => null })), ...this.files.map(file => ({ kind: "file", type: file.type ?? "", getAsFile: () => file, getAsString() {} }))]; }
    setData(type, text) { this.#data.set(type === "text" ? "text/plain" : String(type).toLowerCase(), String(text)); }
    getData(type) { return this.#data.get(type === "text" ? "text/plain" : String(type).toLowerCase()) ?? ""; }
    clearData(type) {
      if (type === undefined) this.#data.clear();
      else this.#data.delete(type);
    }
    setDragImage(element, x, y) { this.dragImage = { element, x, y }; }
  };
}

export function createDom({ clock = createClock(), width = WINDOW_SIZE.width, height = WINDOW_SIZE.height, dark = false, reducedMotion = false, language = "zh-CN", platform = clock.platform ?? "darwin", localStorage = createStorage(), online = true } = {}) {
  const { platform: system, agent } = PLATFORMS[platform];
  const realms = new Map();
  const windowHooks = new Set();
  let serial = 0;
  const navigator = Object.assign(Object.create(null), {
    platform: system, userAgent: "Mozilla/5.0 (" + agent + ") AppleWebKit/537.36 (KHTML, like Gecko) obsidian/1.15.1 Chrome/150.0.0.0 Electron/43.8.9 Safari/537.36", language, languages: [language, "en"], onLine: online, hardwareConcurrency: 8, maxTouchPoints: 0, vendor: "Google Inc.", vibrate: () => false,
    clipboard: {
      async writeText(text) { needFocus("write"); dom.clipboard.text = String(text); },
      async readText() { needFocus("read"); return dom.clipboard.text; },
      async write(items) { needFocus("write"); dom.clipboard.items = [...items]; },
      async read() { needFocus("read"); return dom.clipboard.items; },
    },
  });
  const needFocus = action => { if (dom.away) throw new DOMException("Failed to execute '" + action + "' on 'Clipboard': Document is not focused.", "NotAllowedError"); };

  const dom = {
    clock,
    platform,
    media: { dark, reducedMotion, coarse: false },
    counts: { created: 0, inserted: 0, removed: 0, layouts: 0, layoutReads: 0, focusCalls: 0 },
    errors: [],
    navigations: [],
    pickers: [],
    images: new Set(),
    clipboard: { text: "", items: [] },
    navigator,
    localStorage,
    sessionStorage: createStorage(),
    DataTransfer: createDataTransferClass(),
    away: false,
    pointerDown: false,
    activeWindow: null,
    window: null,
    document: null,
    fieldEntered: element => dom.user.fieldEntered(element),
    commitField: element => dom.user.commitField(element),
    realmOf: window => realms.get(window) ?? null,
    windows: () => [...realms.keys()],
    openWindow({ width: wide = 800, height: high = 600 } = {}) {
      serial += 1;
      const realm = createWindowRealm(dom, { name: serial === 1 ? "main" : "window " + serial, width: wide, height: high });
      realms.set(realm.window, realm);
      for (const hook of windowHooks) hook(realm.window);
      return realm.window;
    },
    onWindow(hook) {
      windowHooks.add(hook);
      return () => windowHooks.delete(hook);
    },
    closeWindow(window) {
      const realm = realms.get(window);
      if (!realm || window === dom.window) throw new Error("Only a window opened with openWindow() can be closed");
      for (const type of ["beforeunload", "pagehide", "unload"]) realm.dispatch(window, new realm.events.Event(type), true);
      realm.dispose();
      realms.delete(window);
      window.closed = true;
      if (dom.activeWindow === window) dom.focusWindow(dom.window);
    },
    focusWindow(window) {
      if (dom.activeWindow === window) return;
      const before = realms.get(dom.activeWindow);
      dom.activeWindow = window;
      if (before) before.dispatch(before.window, new before.events.FocusEvent("blur"), true);
      const realm = realms.get(window);
      realm.dispatch(window, new realm.events.FocusEvent("focus"), true);
    },
    css(selector, declarations) {
      for (const realm of realms.values()) {
        realm.layout.addRules(selector, declarations);
        realm.touch();
        realm.wantFrame();
      }
    },
    place(element, box) {
      const realm = realms.get(element.ownerDocument.defaultView);
      realm.layout.pin(element, box);
      realm.touch();
      realm.wantFrame();
    },
    resize(size, window = dom.window) {
      const realm = realms.get(window);
      Object.assign(realm.viewport, size);
      realm.mediaChanged();
      realm.dispatch(window, new realm.events.UIEvent("resize"), true);
    },
    setMedia(change) {
      Object.assign(dom.media, change);
      for (const realm of realms.values()) realm.mediaChanged();
    },
    setOnline(value) {
      navigator.onLine = Boolean(value);
      for (const realm of realms.values()) realm.dispatch(realm.window, new realm.events.Event(value ? "online" : "offline"), true);
    },
    loadImage(image, size = { width: 100, height: 100 }) { settleImage(image, size, "load"); },
    failImage(image) { settleImage(image, null, "error"); },
    hide: options => clock.hide(options),
    show: () => clock.show(),
    layoutOf: element => realms.get(element.ownerDocument.defaultView)?.layout.quietRect(element),
    isShown: element => realms.get(element.ownerDocument.defaultView)?.layout.isShown(element) ?? false,
    styleOf: (element, name) => realms.get(element.ownerDocument.defaultView)?.layout.styleOf(element, name) ?? "",
    takeErrors: () => dom.errors.splice(0),
    listeners: () => [...realms.values()].flatMap(realm => realm.listeners().map(entry => ({ window: realm.name, ...entry }))),
    observers: () => [...realms.values()].flatMap(realm => realm.observers.list().map(entry => ({ window: realm.name, ...entry }))),
    snapshot() {
      const { document } = dom;
      return { listeners: new Set(dom.listeners().map(entry => entry.listener)), observers: dom.observers().length, children: new Set([...document.head.children, ...document.body.children]), attributes: new Set([...document.body.attributes, ...document.documentElement.attributes].filter(entry => entry.value).map(entry => entry.name + "=" + entry.value)), windows: realms.size };
    },
    leftovers(before) {
      const { document } = dom;
      const excerpt = listener => String(listener.handleEvent ?? listener).replace(/\s+/g, " ").slice(0, EXCERPT_CHARS);
      const observers = dom.observers();
      return [
        ...dom.listeners().filter(entry => !before.listeners.has(entry.listener) && (!entry.element || [...before.children].some(child => child.contains(entry.element)) || entry.element === document.body || entry.element === document.documentElement)).map(entry => "listener for " + entry.type + " on " + entry.where + ": " + excerpt(entry.listener)),
        ...(observers.length > before.observers ? observers.map(entry => entry.kind + " of " + (entry.targets.map(describeElement).join(", ") || "nothing")) : []),
        ...[...document.head.children, ...document.body.children].filter(child => !before.children.has(child)).map(child => describeElement(child) + " in <" + child.parentElement.localName + ">"),
        ...[...document.body.attributes, ...document.documentElement.attributes].filter(entry => entry.value && !before.attributes.has(entry.name + "=" + entry.value)).map(entry => entry.name + "=\"" + entry.value + "\" on the page"),
        ...(realms.size > before.windows ? [realms.size - before.windows + " open windows"] : []),
      ];
    },
    globals() {
      const { window } = dom;
      const realm = realms.get(window);
      const names = {};
      for (const name of [...Object.keys(clock.globals()), ...Object.keys(realm.constructors), "window", "self", "document", "navigator", "location", "history", "localStorage", "sessionStorage", "CSS", "getComputedStyle", "matchMedia", "getSelection", "visualViewport", "devicePixelRatio", "reportError"]) names[name] = window[name];
      names.globalThis = window;
      return Object.defineProperties(names, { activeWindow: { get: () => dom.activeWindow, set: value => { dom.activeWindow = value; }, enumerable: true, configurable: true }, activeDocument: { get: () => dom.activeWindow.document, enumerable: true, configurable: true } });
    },
    assertNoErrors() { assert.deepEqual(dom.errors.map(error => String(error?.stack ?? error).split("\n").slice(0, 3).join("\n")), [], "Errors in listeners and observers, which a browser only writes to the console"); },
    dispose() {
      offVisibility();
      offErrors();
      for (const realm of realms.values()) realm.dispose();
    },
  };
  const settleImage = (image, size, type) => {
    const realm = realms.get(image.ownerDocument.defaultView) ?? realms.get(dom.window);
    dom.images.delete(image);
    inside(image).image = size;
    realm.touch();
    realm.dispatch(image, new realm.events.Event(type), true);
  };
  dom.user = createUser(dom);
  for (const action of ACTIONS) {
    dom[action] = (...args) => {
      const answer = dom.user[action](...args);
      const errors = dom.takeErrors();
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, errors.length + " listeners threw during " + action + "(); the first: " + (errors[0]?.message ?? errors[0]));
      return answer;
    };
  }
  dom.window = dom.openWindow({ width, height });
  dom.activeWindow = dom.window;
  dom.document = dom.window.document;
  const offVisibility = clock.onVisibility(() => { for (const realm of realms.values()) realm.dispatch(realm.document, new realm.events.Event("visibilitychange", { bubbles: true }), true); });
  const offErrors = clock.errorsFrom(dom.takeErrors);
  printsAs(dom, () => describeWindow() + " with " + dom.document.body.childElementCount + " elements in its body");
  return dom;
}
