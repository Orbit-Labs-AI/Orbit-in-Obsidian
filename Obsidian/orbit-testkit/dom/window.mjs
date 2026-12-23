import standard from "../standard-globals.cjs";
import { describeWindow, printsAs } from "../print.mjs";
import { createEventClasses, createEventTarget, listenersOf, onProperty } from "./events.mjs";
import { createControlClasses } from "./controls.mjs";
import { installObsidianHelpers } from "./helpers.mjs";
import { createLayout } from "./layout.mjs";
import { HTML, SVG, parseMarkup, serializeNode } from "./markup.mjs";
import { KEY, createNodeClasses, inside } from "./nodes.mjs";
import { createObserverClasses } from "./observers.mjs";
import { createRangeClasses } from "./ranges.mjs";
import { escapeSelector } from "./selectors.mjs";

const WINDOW_EVENTS = ["error", "resize", "focus", "blur", "scroll", "beforeunload", "unload", "pagehide", "pageshow", "online", "offline", "storage", "message", "unhandledrejection", "keydown", "keyup", "click"];
const FEATURE = /\(\s*([\w-]+)\s*(?::\s*([^)]+?)\s*)?\)/;

function mediaAnswer(query, { width, height, dark, reducedMotion, coarse }) {
  const alternatives = String(query).split(",");
  return alternatives.some(alternative => {
    const text = alternative.trim().toLowerCase();
    const negated = /^not\s/.test(text);
    const holds = text.replace(/^(?:not|only)\s+/, "").split(/\s+and\s+/).every(part => {
      if (part === "" || part === "all" || part === "screen") return true;
      const found = FEATURE.exec(part);
      if (!found) return false;
      const [, name, value = ""] = found;
      const number = Number.parseFloat(value) * (/em$/.test(value) ? 16 : 1);
      const answers = {
        "min-width": width >= number, "max-width": width <= number, "min-height": height >= number, "max-height": height <= number,
        "prefers-color-scheme": value === (dark ? "dark" : "light"), "prefers-reduced-motion": value === "" ? reducedMotion : value === (reducedMotion ? "reduce" : "no-preference"),
        hover: value === "" ? !coarse : value === (coarse ? "none" : "hover"), "any-hover": value === (coarse ? "none" : "hover"), pointer: value === (coarse ? "coarse" : "fine"), "any-pointer": value === (coarse ? "coarse" : "fine"),
        orientation: value === (width >= height ? "landscape" : "portrait"), "prefers-contrast": value === "no-preference", "forced-colors": value === "none",
      };
      if (!Object.hasOwn(answers, name)) throw new Error("The kit's DOM does not know the media feature " + name + "; add it to orbit-testkit/dom/window.mjs");
      return answers[name];
    });
    return holds !== negated;
  });
}

export function createWindowRealm(dom, { name = "main", width, height }) {
  const { clock } = dom;
  const failure = (kind, message) => new DOMException(message, kind);
  const events = createEventClasses(() => clock.monotonic());
  const realm = {
    name, dom, clock, events, failure,
    viewport: { width, height },
    counts: dom.counts,
    pickers: dom.pickers,
    navigations: dom.navigations,
    errors: dom.errors,
    styleElements: new Set(),
    adopted: [],
    context: new WeakMap(),
  };
  realm.report = (error, target) => {
    const event = new events.ErrorEvent("error", { message: "Uncaught " + (error?.name && error?.message !== undefined ? error.name + ": " + error.message : String(error)), error, cancelable: true });
    if (realm.window && target !== realm.window && !realm.dispatch(realm.window, event, true)) return;
    dom.errors.push(error);
  };
  const { EventTarget, dispatch } = createEventTarget({ report: realm.report, failure });
  Object.assign(realm, { EventTarget, dispatch });

  let version = 0;
  let checkedStyles = -1;
  let styleKey = "";
  let sheetVersion = 0;
  let waitsForFrame = false;
  const scrolled = new Set();
  const appearing = new Set();
  realm.version = () => version;
  realm.touch = () => { version += 1; };
  realm.wantFrame = () => { if (!waitsForFrame) { waitsForFrame = true; clock.wantFrame(); } };
  realm.later = work => clock.setTimeout(() => { try { work(); } catch (error) { realm.report(error, null); } }, 0);

  const nodes = createNodeClasses(realm);
  const { Node, Document, SVGElement, tools } = nodes;
  const controls = createControlClasses(realm, nodes);
  const svgClasses = new Map();
  const svgClass = tag => {
    if (!svgClasses.has(tag)) {
      const label = "SVG" + (tag === "svg" ? "SVG" : tag[0].toUpperCase() + tag.slice(1)) + "Element";
      svgClasses.set(tag, { [label]: class extends SVGElement {} }[label]);
    }
    return svgClasses.get(tag);
  };
  realm.makeElement = (doc, tag, namespace) => {
    dom.counts.created += 1;
    if (namespace !== HTML) return new (namespace === SVG ? svgClass(tag) : nodes.Element)(KEY, doc, tag, namespace);
    const element = controls.make(doc, tag);
    if (tag === "style") realm.styleElements.add(element);
    return element;
  };

  class Window extends EventTarget {}
  onProperty(Window.prototype, WINDOW_EVENTS);
  const window = new Window();
  realm.window = window;
  const makeDocument = (view, kind) => new Document(KEY, { view, kind });
  const document = makeDocument(window, "text/html");
  realm.document = document;

  const observers = createObserverClasses(realm);
  realm.observers = observers;
  realm.layout = createLayout(realm);
  const ranges = createRangeClasses(realm, nodes);
  const selection = new ranges.Selection(document);
  let selectionPlanned = false;
  realm.selectionChanged = () => {
    if (selectionPlanned) return;
    selectionPlanned = true;
    realm.later(() => {
      selectionPlanned = false;
      dispatch(document, new events.Event("selectionchange"), true);
    });
  };
  realm.selectionMoved = range => { if (selection.holds?.(range)) realm.selectionChanged(); };
  document.getSelection = () => selection;
  document.createRange = () => new ranges.Range(document);
  document.createTreeWalker = (root, whatToShow = 0xFFFFFFFF, filter = null) => new ranges.TreeWalker(root, whatToShow, filter);
  document.execCommand = command => { throw new Error("The kit's DOM does not run document.execCommand(" + JSON.stringify(command) + ")"); };
  document.fonts = Object.assign(new EventTarget(), { ready: Promise.resolve(), status: "loaded", check: () => true, load: async () => [], [Symbol.iterator]: () => [][Symbol.iterator]() });
  Object.defineProperty(document, "adoptedStyleSheets", { get: () => realm.adopted, set: sheets => { realm.adopted = [...sheets]; version += 1; } });
  Object.defineProperty(document, "styleSheets", { get: () => [...realm.styleElements].filter(element => element.isConnected).map(element => ({ ownerNode: element, disabled: false })) });

  realm.sheetVersion = () => {
    if (checkedStyles === version) return sheetVersion;
    checkedStyles = version;
    const key = [...realm.styleElements].map(element => (element.isConnected ? inside(element).serial + ":" + element.textContent.length + ":" + (element.firstChild ? inside(element.firstChild).serial : 0) : "")).join("|") + "#" + realm.adopted.map(sheet => sheet.serial + ":" + sheet.changes).join("|");
    if (key !== styleKey) {
      styleKey = key;
      sheetVersion += 1;
    }
    return sheetVersion;
  };
  realm.sheetTexts = () => {
    const connected = [...realm.styleElements].filter(element => element.isConnected).sort((left, right) => (left.compareDocumentPosition(right) & 4 ? -1 : 1));
    return [...connected.map(element => element.textContent), ...realm.adopted.filter(sheet => !sheet.disabled).map(sheet => sheet.text)];
  };
  realm.changed = (doc, node, record) => {
    version += 1;
    inside(doc).version += 1;
    if (record?.type === "childList") {
      dom.counts.inserted += record.addedNodes.length;
      dom.counts.removed += record.removedNodes.length;
    }
    observers.tell(node, record);
    if (doc === document && (observers.watches() || inside(document).focused || appearing.size)) realm.wantFrame();
  };
  realm.inserted = added => {
    for (const node of added) {
      if (node.nodeType !== 1 || !node.isConnected) continue;
      for (const element of [node, ...tools.elementsBelow(node)]) if (element.classList.contains("node-insert-event")) appearing.add(element);
    }
    if (appearing.size) realm.wantFrame();
  };
  realm.isHidden = () => clock.hidden;
  realm.hasFocus = doc => dom.activeWindow === window && !dom.away && doc === document;

  const isInert = element => { for (let at = element; at; at = at.parentElement) if (at.inert) return true; return false; };
  realm.canFocus = element => {
    if (!element.isConnected || element.ownerDocument !== document || !realm.layout.isShown(element) || realm.layout.styleOf(element, "visibility") !== "visible") return false;
    if (controls.isDisabled(element) || isInert(element)) return false;
    if (/^-?\d+$/.test(element.getAttribute("tabindex") ?? "")) return true;
    return Boolean(element.takesTab) && !(element.localName === "a" && !element.hasAttribute("href"));
  };
  const tellFocus = (element, types, relatedTarget) => {
    for (const type of types) dispatch(element, new events.FocusEvent(type, { bubbles: type.length > 5, composed: true, relatedTarget, view: window }), true);
  };
  const giveUpFocus = next => {
    const own = inside(document);
    const { focused } = own;
    if (!focused) return true;
    own.focused = null;
    dom.commitField(focused);
    tellFocus(focused, ["blur", "focusout"], next);
    return own.focused === null;
  };
  realm.focus = (element, { from = null, preventScroll = false } = {}) => {
    dom.counts.focusCalls += 1;
    if (element === null) {
      if (!from || inside(document).focused === from) giveUpFocus(null);
      return;
    }
    if (!realm.canFocus(element) || inside(document).focused === element) return;
    const before = inside(document).focused;
    if (!giveUpFocus(element) || !realm.canFocus(element)) return;
    inside(document).focused = element;
    dom.fieldEntered(element);
    if (!preventScroll) realm.scrollIntoView(element, { block: "nearest" });
    version += 1;
    tellFocus(element, ["focus", "focusin"], before);
  };
  realm.focusLeaves = node => {
    const { focused } = inside(node.nodeType === 9 ? node : node.ownerDocument);
    if (focused && node.contains(focused) && node.ownerDocument === document) giveUpFocus(null);
  };

  const scroll = (element, to) => {
    const target = element === document.body ? document.documentElement : element;
    if (!realm.layout.setScroll(target, to)) return;
    scrolled.add(target);
    realm.wantFrame();
  };
  realm.scroll = scroll;
  realm.scrollIntoView = (element, options = {}) => {
    const block = options === false ? "end" : typeof options === "object" ? options.block ?? "start" : "start";
    for (let at = element.parentElement; at; at = at.parentElement) {
      const [box, own] = [at === document.documentElement ? { top: 0, bottom: realm.viewport.height, height: realm.viewport.height } : realm.layout.quietRect(at), realm.layout.quietRect(element)];
      const [above, below] = [own.top - box.top, own.bottom - box.bottom];
      const change = { start: above, end: below, center: above - (box.height - own.height) / 2, nearest: above < 0 ? above : below > 0 ? Math.min(below, above) : 0 }[block];
      if (change) scroll(at, { top: realm.layout.scrollOf(at).top + change });
    }
  };

  const animations = new Map();
  realm.animate = (element, frames, options = {}) => {
    const settings = typeof options === "number" ? { duration: options } : options;
    const duration = realm.media().reducedMotion && settings.duration === undefined ? 0 : Number(settings.duration) || 0;
    let settle;
    const finished = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    finished.catch(() => {});
    const animation = Object.assign(new EventTarget(), {
      effect: { target: element, getKeyframes: () => frames, getTiming: () => settings }, playState: "running", currentTime: 0, onfinish: null, oncancel: null, finished, id: settings.id ?? "",
      end(state) {
        if (animation.playState === "finished" || animation.playState === "idle") return;
        clock.clearTimeout(timer);
        animation.playState = state;
        if (settings.fill !== "forwards" && settings.fill !== "both") animations.get(element)?.delete(animation);
        const type = state === "finished" ? "finish" : "cancel";
        if (type === "finish") settle.resolve(animation);
        else {
          animations.get(element)?.delete(animation);
          settle.reject(failure("AbortError", "The user aborted a request."));
        }
        const event = new events.Event(type);
        animation["on" + type]?.call(animation, event);
        dispatch(animation, event, true);
      },
      finish: () => animation.end("finished"),
      cancel: () => animation.end("idle"),
      pause() { clock.clearTimeout(timer); animation.playState = "paused"; },
      play() { if (animation.playState === "paused") { animation.playState = "running"; timer = clock.setTimeout(animation.finish, duration); } },
      reverse() {}, commitStyles() {}, persist() {}, updatePlaybackRate() {},
    });
    let timer = clock.setTimeout(animation.finish, duration + (Number(settings.delay) || 0));
    if (!animations.has(element)) animations.set(element, new Set());
    animations.get(element).add(animation);
    return animation;
  };
  realm.animationsOf = element => [...(animations.get(element) ?? [])];

  const captured = new Map();
  realm.capturePointer = (element, id) => {
    if (!dom.pointerDown) throw failure("NotFoundError", "No active pointer with the given id is found.");
    captured.set(id, element);
  };
  realm.releasePointer = (element, id) => { if (captured.get(id) === element) captured.delete(id); };
  realm.hasPointer = (element, id) => captured.get(id) === element;
  realm.pointerTarget = id => { const element = captured.get(id); return element?.isConnected ? element : null; };
  realm.dropPointers = () => captured.clear();

  realm.clickByCode = element => {
    if (controls.isDisabled(element)) return;
    dispatch(element, new events.PointerEvent("click", { bubbles: true, cancelable: true, composed: true, view: window, detail: 0, pointerId: -1 }), false);
  };
  realm.followLink = (link, event) => { dom.navigations.push({ kind: "link", href: link.getAttribute("href"), target: link.target, link, event }); };
  realm.imageWanted = image => { dom.images.add(image); };
  realm.createContext = canvas => {
    const calls = [];
    const own = { canvas, font: "10px sans-serif", calls, measureText: text => ({ width: String(text).length * (Number.parseFloat(own.font.match(/[\d.]+px/)?.[0] ?? "10") * 0.5), actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }), getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createLinearGradient: () => ({ addColorStop() {} }) };
    return new Proxy(own, { get: (target, name) => (name in target || typeof name === "symbol" ? target[name] : (...args) => { calls.push([name, ...args]); }), set: (target, name, value) => { target[name] = value; return true; } });
  };

  realm.media = () => ({ ...realm.viewport, ...dom.media });
  realm.matchesMedia = query => mediaAnswer(query, realm.media());
  const mediaLists = new Set();
  const matchMedia = query => {
    const list = Object.assign(new EventTarget(), { media: String(query), last: realm.matchesMedia(query), onchange: null, addListener(listener) { this.addEventListener("change", listener); }, removeListener(listener) { this.removeEventListener("change", listener); } });
    Object.defineProperty(list, "matches", { get: () => realm.matchesMedia(query) });
    mediaLists.add(list);
    return list;
  };
  realm.mediaChanged = () => {
    version += 1;
    for (const list of [...mediaLists]) {
      const { matches } = list;
      if (matches === list.last) continue;
      list.last = matches;
      const event = new events.MediaQueryListEvent("change", { media: list.media, matches });
      list.onchange?.(event);
      dispatch(list, event, true);
    }
    realm.wantFrame();
  };

  const beginFrame = () => {
    for (const element of [...scrolled]) {
      scrolled.delete(element);
      dispatch(element === document.documentElement ? document : element, new events.Event("scroll", { bubbles: element === document.documentElement }), true);
    }
  };
  const endFrame = () => {
    waitsForFrame = false;
    const { focused } = inside(document);
    if (focused && !realm.canFocus(focused)) giveUpFocus(null);
    for (const element of [...appearing]) {
      if (!element.isConnected) appearing.delete(element);
      if (!realm.layout.isShown(element) || !element.isConnected) continue;
      appearing.delete(element);
      dispatch(element, new events.AnimationEvent("animationstart", { bubbles: true, animationName: "node-inserted" }), true);
    }
    observers.tellSizes();
    observers.tellViews();
  };
  const offFrame = clock.onFrame({ before: beginFrame, after: endFrame });

  class CSSStyleSheet {
    static made = 0;
    constructor() { CSSStyleSheet.made += 1; Object.assign(this, { serial: CSSStyleSheet.made, changes: 0, text: "", disabled: false }); }
    replaceSync(text) { this.text = String(text); this.changes += 1; version += 1; }
    async replace(text) { this.replaceSync(text); return this; }
    insertRule(rule) { this.replaceSync(rule + "\n" + this.text); return 0; }
    get cssRules() { return []; }
  }
  class DOMParser {
    parseFromString(text, kind) {
      const parsed = makeDocument(null, kind);
      if (kind === "text/html") {
        const root = parsed.appendChild(parsed.createElement("html"));
        const head = root.appendChild(parsed.createElement("head"));
        const body = root.appendChild(parsed.createElement("body"));
        const bare = String(text).replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "");
        parseMarkup(bare, { document: parsed, root: body });
        void head;
        return parsed;
      }
      const holder = parsed.createDocumentFragment();
      const { problems } = parseMarkup(text, { document: parsed, root: holder, xml: true, namespace: null });
      if (problems.length || holder.childElementCount !== 1) {
        const root = parsed.appendChild(parsed.createElementNS(HTML, "html"));
        root.appendChild(parsed.createElementNS(HTML, "parsererror")).textContent = "This page contains the following errors: " + (problems[0] ?? "no single root");
        return parsed;
      }
      parsed.appendChild(holder.firstElementChild);
      return parsed;
    }
  }
  class Image {
    constructor(wide, high) {
      const image = document.createElement("img");
      if (wide !== undefined) image.width = wide;
      if (high !== undefined) image.height = high;
      return image;
    }
  }
  const history = { length: 1, state: null, back() {}, forward() {}, go() {}, pushState(state) { this.state = state; }, replaceState(state) { this.state = state; } };
  const visualViewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, scale: 1 });
  Object.defineProperties(visualViewport, { width: { get: () => realm.viewport.width }, height: { get: () => realm.viewport.height } });
  const constructors = {
    Window, Node, CharacterData: nodes.CharacterData, Text: nodes.Text, Comment: nodes.Comment, Element: nodes.Element, HTMLElement: nodes.HTMLElement, SVGElement, DocumentFragment: nodes.DocumentFragment, Document, HTMLDocument: Document, NodeList: nodes.NodeList, HTMLCollection: nodes.HTMLCollection, DOMTokenList: nodes.DOMTokenList,
    ...controls.classes, FormData: controls.FormData, ...events, EventTarget, ...observers.classes, Range: ranges.Range, Selection: ranges.Selection, TreeWalker: ranges.TreeWalker, NodeFilter: ranges.NodeFilter, CSSStyleSheet, DOMParser, Image, Option: class Option { constructor(text = "", value = undefined) { const option = document.createElement("option"); option.textContent = text; if (value !== undefined) option.value = value; return option; } },
    XMLSerializer: class XMLSerializer { serializeToString(node) { return serializeNode(node, { xml: true }); } }, DataTransfer: dom.DataTransfer,
  };
  const members = {
    ...clock.globals(), ...constructors,
    window, self: window, document, name: "", closed: false, opener: null, frameElement: null, frames: window, top: window, parent: window, length: 0, history, visualViewport, devicePixelRatio: 2, origin: "app://obsidian.md", isSecureContext: true,
    location: new URL("app://obsidian.md/index.html"), navigator: dom.navigator, localStorage: dom.localStorage, sessionStorage: dom.sessionStorage, CSS: { escape: escapeSelector, supports: () => true },
    getComputedStyle: element => new Proxy({}, {
      get: (_, key) => {
        if (key === "getPropertyValue") return wanted => (element.isConnected ? realm.layout.computedOf(element, wanted) : "");
        return typeof key === "string" && element.isConnected ? realm.layout.computedOf(element, key) : typeof key === "string" ? "" : undefined;
      },
    }),
    matchMedia, getSelection: () => selection,
    scrollTo: (first, second) => scroll(document.documentElement, typeof first === "object" ? first : { left: first, top: second }), scrollBy: (left, top) => scroll(document.documentElement, { left: window.scrollX + left, top: window.scrollY + top }),
    open: (href, target) => { dom.navigations.push({ kind: "open", href: String(href), target }); return null; }, close: () => { dom.closeWindow(window); }, focus: () => { dom.focusWindow(window); }, blur() {}, print: () => { dom.navigations.push({ kind: "print" }); }, stop() {}, postMessage: data => { realm.later(() => dispatch(window, new events.MessageEvent("message", { data }), true)); },
    alert: text => { throw new Error("window.alert is not allowed: " + text); }, confirm: text => { throw new Error("window.confirm is not allowed: " + text); }, prompt: text => { throw new Error("window.prompt is not allowed: " + text); },
    reportError: error => realm.report(error, null),
  };
  for (const key of standard.STANDARD_GLOBALS) if (!Object.hasOwn(members, key)) members[key] = globalThis[key];
  for (const [key, value] of Object.entries(members)) Object.defineProperty(window, key, { value, writable: true, configurable: true, enumerable: false });
  Object.defineProperties(window, {
    innerWidth: { get: () => realm.viewport.width, configurable: true }, innerHeight: { get: () => realm.viewport.height, configurable: true }, outerWidth: { get: () => realm.viewport.width, configurable: true }, outerHeight: { get: () => realm.viewport.height, configurable: true },
    scrollX: { get: () => realm.layout.scrollOf(document.documentElement).left, configurable: true }, scrollY: { get: () => realm.layout.scrollOf(document.documentElement).top, configurable: true },
    activeWindow: { get: () => dom.activeWindow, set: value => { dom.activeWindow = value; }, configurable: true }, activeDocument: { get: () => dom.activeWindow.document, configurable: true },
  });
  document.appendChild(document.createElement("html")).append(document.createElement("head"), document.createElement("body"));
  const helpers = installObsidianHelpers(realm, constructors);
  Object.defineProperties(window, Object.getOwnPropertyDescriptors(helpers));
  printsAs(window, describeWindow);

  realm.constructors = { ...constructors, ...helpers };
  realm.listeners = () => [
    ...listenersOf(window).map(entry => ({ where: "window", type: entry.type, listener: entry.listener })),
    ...listenersOf(document).map(entry => ({ where: "document", type: entry.type, listener: entry.listener })),
    ...[...mediaLists].flatMap(list => listenersOf(list).map(entry => ({ where: "media " + list.media, type: entry.type, listener: entry.listener }))),
    ...listenersOf(visualViewport).map(entry => ({ where: "visualViewport", type: entry.type, listener: entry.listener })),
    ...[document.documentElement, ...tools.elementsBelow(document.documentElement)].flatMap(element => listenersOf(element).map(entry => ({ where: "<" + element.localName + (element.className && typeof element.className === "string" ? "." + element.className.split(/\s+/).join(".") : "") + ">", type: entry.type, listener: entry.listener, element }))),
  ];
  realm.controls = controls;
  realm.tools = tools;
  realm.selection = selection;
  realm.dispose = () => {
    offFrame();
    observers.disconnectAll();
    appearing.clear();
    scrolled.clear();
  };
  Object.assign(dom.counts, { created: 0, inserted: 0, removed: 0 });
  return realm;
}
