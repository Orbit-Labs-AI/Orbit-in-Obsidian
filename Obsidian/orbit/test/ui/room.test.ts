import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import type { App } from "obsidian";
import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createDom } from "../../../orbit-testkit/dom.mjs";
import { installObsidianStub } from "./rich-field/obsidian-stub.ts";

installObsidianStub();

const { Platform, getIconIds } = await import("obsidian");
const { obsidianHost, vaultKeep } = await import("../../src/ui/obsidian.ts");
const layersMod = await import("../../src/ui/layers.ts");
const { closeDialogs, openLayer } = layersMod;
const { Life } = await import("../../src/ui/life.ts");
const { fakeClock, fakeKeep, fakeFrame } = await import("./fakes.ts");
import type { Ground } from "../../src/ui/component.ts";
import type { Host } from "../../src/ui/host.ts";
import type { Win } from "../../src/ui/life.ts";

function setupDom() {
  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const registry = new Map<string, unknown>();
    mutable["customElements"] = { get: (name: string) => registry.get(name), define: (name: string, ctor: unknown) => { registry.set(name, ctor); } };
  }
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const clock = fakeClock(), keep = fakeKeep(), language = signal<"zh" | "en">("en");
  const errors: unknown[] = [];
  const around = { win: signal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
    icon: () => null,
    keys: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...around, host, view: life };
  const dispose = () => { life.end(); dom.dispose?.(); };
  return { dom, win, ground, host, life, clock, errors, dispose };
}

test("a device keeps false, zero and empty text even though Obsidian's own storage drops falsy values", () => {
  const dom = createDom({ language: "en" });
  const storage = dom.window.localStorage;
  const app = {
    appId: "vault",
    workspace: { containerEl: dom.document.body },
    loadLocalStorage(key: string) {
      try { const raw = storage.getItem("vault-" + key); if (raw) return JSON.parse(raw); } catch {}
      return null;
    },
    saveLocalStorage(key: string, value: unknown) {
      try {
        if (value) storage.setItem("vault-" + key, JSON.stringify(value));
        else storage.removeItem("vault-" + key);
      } catch {}
    },
  } as unknown as App;
  const errors: unknown[] = [];
  const keep = vaultKeep(app, error => errors.push(error));
  try {
    assert.equal(keep.write("history.diff.hideProperties", false), true);
    assert.equal(keep.read("history.diff.hideProperties"), false);
    assert.equal(storage.getItem("vault-orbit-ui:history.diff.hideProperties"), "false");
    assert.equal(keep.write("zero", 0), true);
    assert.equal(keep.read("zero"), 0);
    assert.equal(keep.write("empty", ""), true);
    assert.equal(keep.read("empty"), "");
    assert.equal(keep.write("draft", { text: "kept" }), true);
    assert.equal(keep.write("draft", null), true);
    assert.equal(keep.read("draft"), null);
    assert.deepEqual(errors, []);
  } finally {
    dom.dispose?.();
  }
});

test("when a view opens, the dialogs in front of it close newest first and a message stays", () => {
  const env = setupDom();
  try {
    const order: string[] = [];
    const first = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "first", onClose: () => { order.push("first"); } })!;
    const second = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "second", onClose: () => { order.push("second"); } })!;
    const message = openLayer(env.ground, env.life, { kind: "message", draw: () => "stays" })!;
    closeDialogs(env.ground);
    assert.deepEqual([first.open, second.open, message.open], [false, false, true]);
    assert.deepEqual(order, ["second", "first"]);
  } finally {
    env.dispose();
  }
});

test("covering layers carry data-covers-native-chrome='true' until the last closes, while hints and messages do not", () => {
  const env = setupDom();
  try {
    const seenOnAppend: Array<{ kind: string | undefined; chrome: string | undefined }> = [];
    const origAppend = env.dom.document.body.append.bind(env.dom.document.body);
    env.dom.document.body.append = (...nodes: (Node | string)[]) => {
      for (const node of nodes) {
        if (typeof node !== "string" && "dataset" in node) {
          const el = node as HTMLElement;
          if (el.classList.contains("orbit-layer")) {
            seenOnAppend.push({ kind: el.dataset.kind, chrome: el.dataset.coversNativeChrome });
          }
        }
      }
      return origAppend(...nodes);
    };

    const anchor = env.dom.document.createElement("button");
    const anchor2 = env.dom.document.createElement("button");
    env.dom.document.body.append(anchor, anchor2);
    const dlg = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "dlg" })!;
    const pop = openLayer(env.ground, env.life, { kind: "popover", anchor, draw: () => "pop" })!;
    const mnu = openLayer(env.ground, env.life, { kind: "menu", anchor: anchor2, draw: () => "mnu" })!;
    const hnt = openLayer(env.ground, env.life, { kind: "hint", anchor, draw: () => "hnt" })!;
    const msg = openLayer(env.ground, env.life, { kind: "message", draw: () => "msg" })!;

    assert.deepEqual(seenOnAppend, [
      { kind: "dialog", chrome: "true" },
      { kind: "popover", chrome: "true" },
      { kind: "menu", chrome: "true" },
      { kind: "hint", chrome: undefined },
      { kind: "message", chrome: undefined },
    ]);
    assert.equal(dlg.element.getAttribute("data-covers-native-chrome"), "true");
    assert.equal(mnu.element.getAttribute("data-covers-native-chrome"), "true");
    assert.equal(hnt.element.hasAttribute("data-covers-native-chrome"), false);
    assert.equal(msg.element.hasAttribute("data-covers-native-chrome"), false);
    assert.equal(pop.open, false);

    mnu.close("closed");
    assert.equal(env.dom.document.body.querySelectorAll(":scope > [data-covers-native-chrome='true']").length, 1);

    let finishAnim!: () => void;
    const animPromise = new Promise<void>(resolve => { finishAnim = resolve; });
    dlg.element.getAnimations = () => [{ effect: { getComputedTiming: () => ({ iterations: 1 }) }, finished: animPromise } as unknown as Animation];
    dlg.close("closed");
    assert.equal(dlg.element.hasAttribute("data-covers-native-chrome"), false);
    assert.equal(dlg.element.classList.contains("is-closing"), true);
    assert.equal(env.dom.document.body.querySelectorAll(":scope > [data-covers-native-chrome='true']").length, 0);
    finishAnim();
  } finally {
    env.dispose();
  }
});

test("dialogs in a sidebar webview mount one inert empty .modal-container sibling until the last dialog closes", () => {
  const env = setupDom();
  try {
    env.dom.document.body.classList.add("is-sidebar-web-view");
    const anchor = env.dom.document.createElement("button");
    env.dom.document.body.append(anchor);

    const pop = openLayer(env.ground, env.life, { kind: "popover", anchor, draw: () => "pop" })!;
    assert.equal(env.dom.document.body.querySelectorAll(":scope > .modal-container").length, 0);
    pop.close("closed");

    const d1 = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "d1" })!;
    const containers1 = [...env.dom.document.body.querySelectorAll<HTMLElement>(":scope > .modal-container")];
    assert.equal(containers1.length, 1);
    assert.equal(containers1[0]!.childNodes.length, 0);
    assert.equal(containers1[0]!.getAttribute("aria-hidden"), "true");
    assert.equal(containers1[0]!.inert, true);
    assert.equal(containers1[0]!.style.display, "none");

    const d2 = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "d2" })!;
    assert.equal(env.dom.document.body.querySelectorAll(":scope > .modal-container").length, 1);

    d2.close("closed");
    assert.equal(env.dom.document.body.querySelectorAll(":scope > .modal-container").length, 1);

    d1.close("closed");
    assert.equal(env.dom.document.body.querySelectorAll(":scope > .modal-container").length, 0);
  } finally {
    env.dispose();
  }
});

test("opening a dialog on a phone collapses expanded sidebar drawers first without losing sidebar input, and leaves desktop/tablet and non-dialogs alone", () => {
  const env = setupDom();
  const prevIsPhone = Platform.isPhone;
  try {
    const order: string[] = [];
    const sidebarInput = env.dom.document.createElement("input");
    sidebarInput.value = "unsaved note draft";
    const rightSplit = { collapsed: false, collapse() { this.collapsed = true; order.push("collapse:right"); } };
    const leftSplit = { collapsed: true, collapse() { this.collapsed = true; order.push("collapse:left"); } };
    const containerEl = env.dom.document.createElement("div");
    env.dom.document.body.append(containerEl);
    const app = {
      workspace: { containerEl, leftSplit, rightSplit, on: () => ({}), offref: () => {} },
      scope: {},
      keymap: { pushScope() {}, popScope() {} },
      loadLocalStorage: () => null,
      saveLocalStorage() {},
    } as unknown as App;
    const prevActiveWindow = (globalThis as Record<string, unknown>)["activeWindow"];
    (globalThis as Record<string, unknown>)["activeWindow"] = env.win;

    const origAppend = env.dom.document.body.append.bind(env.dom.document.body);
    env.dom.document.body.append = (...nodes: (Node | string)[]) => {
      for (const node of nodes) {
        if (typeof node !== "string" && (node as HTMLElement).classList?.contains("orbit-layer")) {
          order.push(`append:${(node as HTMLElement).dataset.kind}`);
        }
      }
      return origAppend(...nodes);
    };

    const controller = new AbortController();
    const host = obsidianHost(app, {
      language: signal("en"),
      clock: env.clock,
      leaving: controller.signal,
      report: () => {},
    });
    const ground: Ground = { ...host.home };

    try {
      (Platform as { isPhone: boolean }).isPhone = false;
      const desktopDlg = openLayer(ground, host.life, { kind: "dialog", draw: () => "desk" })!;
      assert.equal(rightSplit.collapsed, false, "desktop dialog leaves sidebar expanded");
      desktopDlg.close("closed");

      (Platform as { isPhone: boolean }).isPhone = true;
      order.length = 0;
      const anchor = env.dom.document.createElement("button");
      env.dom.document.body.append(anchor);
      const pop = openLayer(ground, host.life, { kind: "popover", anchor, draw: () => "pop" })!;
      assert.equal(rightSplit.collapsed, false, "popover on phone leaves sidebar expanded");
      pop.close("closed");

      order.length = 0;
      const phoneDlg = openLayer(ground, host.life, { kind: "dialog", draw: () => "phone" })!;
      assert.equal(rightSplit.collapsed, true, "phone dialog collapses expanded right drawer");
      assert.deepEqual(order, ["collapse:right", "append:dialog"], "drawer collapses before dialog mounts");
      assert.equal(sidebarInput.value, "unsaved note draft", "typed sidebar content stays intact");
      phoneDlg.close("closed");

      rightSplit.collapsed = false;
      env.dom.document.body.classList.add("is-sidebar-web-view");
      const sideDlg = openLayer(ground, host.life, { kind: "dialog", draw: () => "side" })!;
      assert.equal(rightSplit.collapsed, false, "dialog inside sidebar webview does not collapse its own drawer");
      assert.equal(env.dom.document.body.querySelectorAll(":scope > .modal-container").length, 1);
      sideDlg.close("closed");
    } finally {
      controller.abort();
      (globalThis as Record<string, unknown>)["activeWindow"] = prevActiveWindow;
    }
  } finally {
    (Platform as { isPhone: boolean }).isPhone = prevIsPhone;
    env.dispose();
  }
});

test("touch toasts follow the navbar as it resizes, leaves and returns, only while the host lives", async () => {
  const clock = createClock(), dom = createDom({ clock }), leaving = new AbortController();
  const { body, documentElement } = dom.document, phone = Platform.isPhone;
  const containerEl = body.appendChild(dom.document.createElement("div"));
  containerEl.className = "app-container";
  const navbar = containerEl.appendChild(dom.document.createElement("div"));
  navbar.className = "mobile-navbar";
  navbar.style.height = "56px";
  const inset = () => documentElement.style.getPropertyValue("--orbit-navbar");
  try {
    (Platform as { isPhone: boolean }).isPhone = true;
    const app = { workspace: { containerEl, on: () => ({}), offref: () => {} } } as unknown as App;
    obsidianHost(app, { language: signal("en"), clock: fakeClock(), leaving: leaving.signal, report: error => { throw error; } });
    assert.equal(inset(), "56px");
    navbar.style.height = "88px";
    await clock.advance(32);
    assert.equal(inset(), "88px");
    navbar.remove();
    await clock.advance(32);
    assert.equal(inset(), "");
    const next = containerEl.appendChild(dom.document.createElement("div"));
    next.className = "mobile-navbar";
    next.style.height = "44px";
    await clock.advance(32);
    assert.equal(inset(), "44px");
    leaving.abort();
    next.style.height = "90px";
    await clock.advance(32);
    assert.equal(inset(), "");
  } finally {
    leaving.abort();
    (Platform as { isPhone: boolean }).isPhone = phone;
    dom.dispose?.();
    clock.dispose?.();
  }
});

test("the desktop tab strip height follows into --orbit-tabbar while the host lives", async () => {
  const clock = createClock(), dom = createDom({ clock }), leaving = new AbortController();
  const { body, documentElement } = dom.document;
  const containerEl = body.appendChild(dom.document.createElement("div"));
  containerEl.className = "app-container";
  const workspace = containerEl.appendChild(dom.document.createElement("div"));
  workspace.className = "workspace";
  const split = workspace.appendChild(dom.document.createElement("div"));
  split.className = "workspace-split mod-root";
  const tabs = split.appendChild(dom.document.createElement("div"));
  tabs.className = "workspace-tabs mod-top";
  const tabbar = tabs.appendChild(dom.document.createElement("div"));
  tabbar.className = "workspace-tab-header-container";
  tabbar.style.height = "40px";
  const inset = () => documentElement.style.getPropertyValue("--orbit-tabbar");
  try {
    const app = { workspace: { containerEl, on: () => ({}), offref: () => {} } } as unknown as App;
    obsidianHost(app, { language: signal("en"), clock: fakeClock(), leaving: leaving.signal, report: error => { throw error; } });
    assert.equal(inset(), "40px");
    tabbar.style.height = "52px";
    await clock.advance(32);
    assert.equal(inset(), "52px");
    tabbar.remove();
    await clock.advance(32);
    assert.equal(inset(), "");
    const next = tabs.appendChild(dom.document.createElement("div"));
    next.className = "workspace-tab-header-container";
    next.style.height = "44px";
    await clock.advance(32);
    assert.equal(inset(), "44px");
    leaving.abort();
    next.style.height = "60px";
    await clock.advance(32);
    assert.equal(inset(), "");
  } finally {
    leaving.abort();
    dom.dispose?.();
    clock.dispose?.();
  }
});

test("roomOf accounts for all four safe areas, window-inset-top, keyboard, visualViewport, and visible mobile-toolbar across phone/landscape/tablet sizes", () => {
  const { roomOf } = layersMod;
  const env = setupDom();
  try {
    const win = env.win as unknown as Record<string, unknown>;
    const docEl = env.dom.document.documentElement;
    const body = env.dom.document.body;
    const setSize = (w: number, h: number, vv?: { offsetLeft: number; offsetTop: number; width: number; height: number }) => {
      Object.defineProperty(win, "innerWidth", { configurable: true, value: w });
      Object.defineProperty(win, "innerHeight", { configurable: true, value: h });
      Object.defineProperty(win, "visualViewport", { configurable: true, value: vv ?? { offsetLeft: 0, offsetTop: 0, width: w, height: h, addEventListener() {}, removeEventListener() {} } });
    };
    const clearVars = () => {
      for (const el of [docEl, body]) {
        for (const p of ["--safe-area-inset-top", "--safe-area-inset-right", "--safe-area-inset-bottom", "--safe-area-inset-left", "--window-inset-top", "--keyboard-height", "--mobile-toolbar-height"]) {
          el.style.removeProperty(p);
        }
      }
      body.querySelector(".mobile-toolbar")?.remove();
    };

    // Portrait phone 390x844 with notch 59 and home indicator 34
    clearVars();
    setSize(390, 844);
    body.style.setProperty("--safe-area-inset-top", "59px");
    body.style.setProperty("--safe-area-inset-bottom", "34px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 59, width: 390, height: 751 });

    // Portrait phone with 336px keyboard: does not double-subtract 34px bottom safe area
    docEl.style.setProperty("--keyboard-height", "336px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 59, width: 390, height: 449 });

    // Portrait phone with visualViewport ALSO shrunk to 508px: tighter of the two, no double-subtraction
    setSize(390, 844, { offsetLeft: 0, offsetTop: 0, width: 390, height: 508 });
    assert.deepEqual(roomOf(env.win), { left: 0, top: 59, width: 390, height: 449 });

    // Visible .mobile-toolbar (44px) counts as keyboard; hidden one does not
    setSize(390, 844);
    const bar = env.dom.document.createElement("div");
    bar.className = "mobile-toolbar";
    bar.getBoundingClientRect = () => ({ left: 0, top: 464, right: 390, bottom: 508, width: 390, height: 44, x: 0, y: 464, toJSON() {} });
    body.append(bar);
    assert.deepEqual(roomOf(env.win), { left: 0, top: 59, width: 390, height: 405 });
    // When keyboard closes while .mobile-toolbar still holds a mid-transition rect.top, roomOf restores immediately
    docEl.style.removeProperty("--keyboard-height");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 59, width: 390, height: 741 });
    docEl.style.setProperty("--keyboard-height", "336px");
    bar.style.display = "none";
    assert.deepEqual(roomOf(env.win), { left: 0, top: 59, width: 390, height: 449 });
    bar.remove();

    // Landscape phone 844x390 with side notches 59/59 and bottom 21, with and without 200px keyboard
    clearVars();
    setSize(844, 390);
    body.style.setProperty("--safe-area-inset-left", "59px");
    body.style.setProperty("--safe-area-inset-right", "59px");
    body.style.setProperty("--safe-area-inset-bottom", "21px");
    assert.deepEqual(roomOf(env.win), { left: 59, top: 0, width: 726, height: 369 });
    docEl.style.setProperty("--keyboard-height", "200px");
    assert.deepEqual(roomOf(env.win), { left: 59, top: 0, width: 726, height: 190 });

    // Full tablet 820x1180 and half tablet 507x1180
    clearVars();
    setSize(820, 1180);
    body.style.setProperty("--safe-area-inset-top", "24px");
    body.style.setProperty("--safe-area-inset-bottom", "20px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 24, width: 820, height: 1136 });
    setSize(507, 1180);
    docEl.style.setProperty("--keyboard-height", "336px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 24, width: 507, height: 820 });

    // Android second window: --window-inset-top takes precedence over --safe-area-inset-top
    clearVars();
    setSize(393, 851);
    body.style.setProperty("--safe-area-inset-top", "48px");
    docEl.style.setProperty("--window-inset-top", "28px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 28, width: 393, height: 823 });
    docEl.style.setProperty("--window-inset-top", "0px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 0, width: 393, height: 851 });

    // Never returns negative dimensions when keyboard exceeds available height
    docEl.style.setProperty("--keyboard-height", "1200px");
    assert.deepEqual(roomOf(env.win), { left: 0, top: 0, width: 393, height: 0 });
  } finally {
    env.dispose();
  }
});

test("roomOf clears visible mobile-navbar and mobile-toolbar, hidden bars and keyboard changes, and falls back to --orbit-navbar", () => {
  const { roomOf } = layersMod;
  const env = setupDom();
  try {
    const win = env.win as unknown as Record<string, unknown>;
    const doc = env.dom.document;
    const frame = (height: number) => ({ offsetLeft: 0, offsetTop: 0, width: 390, height, addEventListener() {}, removeEventListener() {} });
    const boxAt = (top: number, height: number) => ({ left: 0, top, right: 390, bottom: top + height, width: 390, height, x: 0, y: top, toJSON() {} });
    Object.defineProperty(win, "innerWidth", { configurable: true, value: 390 });
    Object.defineProperty(win, "innerHeight", { configurable: true, value: 844 });
    Object.defineProperty(win, "visualViewport", { configurable: true, value: frame(844) });
    const setViewport = (height: number) => Object.defineProperty(win, "visualViewport", { configurable: true, value: frame(height) });
    const mount = (className: string, top: number, height: number) => {
      const element = doc.createElement("div");
      element.className = className;
      element.getBoundingClientRect = () => boxAt(top, height);
      doc.body.append(element);
      return element;
    };
    const height = () => roomOf(env.win).height;

    assert.equal(height(), 844);
    const navbar = mount("mobile-navbar", 792, 52);
    assert.equal(height(), 792);
    const toolbar = mount("mobile-toolbar", 748, 44);
    assert.equal(height(), 748);
    doc.body.style.setProperty("--layer-modal", "50");
    toolbar.style.zIndex = "65";
    assert.equal(roomOf(env.win, true).height, 748, "a layer keeps clear of a bar in front of it");
    toolbar.style.zIndex = "31";
    assert.equal(roomOf(env.win, true).height, 844, "a layer has the room of the bars that it covers");
    assert.equal(height(), 748, "a page keeps clear of them");
    toolbar.style.zIndex = "";
    doc.body.style.removeProperty("--layer-modal");
    toolbar.getBoundingClientRect = () => boxAt(792, 52);
    assert.equal(height(), 792, "overlapping bars clear once");
    toolbar.getBoundingClientRect = () => boxAt(748, 44);
    navbar.style.display = "none";
    assert.equal(height(), 800);
    navbar.style.display = "";
    navbar.style.visibility = "hidden";
    assert.equal(height(), 800);
    navbar.style.visibility = "";
    navbar.style.opacity = "0";
    assert.equal(height(), 800);
    navbar.style.opacity = "";
    assert.equal(height(), 748);

    doc.documentElement.style.setProperty("--keyboard-height", "336px");
    setViewport(508);
    assert.equal(height(), 508, "bars left behind the keyboard do not subtract twice");
    toolbar.getBoundingClientRect = () => boxAt(464, 44);
    assert.equal(height(), 464, "a bar raised above the keyboard clears it");
    toolbar.style.display = "none";
    assert.equal(height(), 508);
    toolbar.style.display = "";
    toolbar.remove();
    navbar.remove();
    doc.documentElement.style.removeProperty("--keyboard-height");
    setViewport(844);

    doc.documentElement.style.setProperty("--orbit-navbar", "52px");
    assert.equal(height(), 792, "the measured navbar variable clears when no element stands");
    const zero = mount("mobile-navbar", 0, 0);
    assert.equal(height(), 792, "an element standing in place of the fallback is not counted twice");
    zero.remove();
    const visible = mount("mobile-navbar", 792, 52);
    assert.equal(height(), 792);
    visible.style.display = "none";
    assert.equal(height(), 844, "a hidden element does not fall back to the variable");
    doc.documentElement.style.removeProperty("--orbit-navbar");
  } finally {
    env.dispose();
  }
});

test("roomOf clears floating and safe-area navbars, pinch-zoomed toolbars, and ignores off-screen or keyboard-covered bars", () => {
  const { roomOf } = layersMod;
  const env = setupDom();
  try {
    const win = env.win as unknown as Record<string, unknown>;
    const doc = env.dom.document;
    const boxAt = (top: number, height: number) => ({ left: 0, top, right: 1000, bottom: top + height, width: 1000, height, x: 0, y: top, toJSON() {} });
    const setSize = (width: number, height: number, vvHeight = height, scale = 1, offsetTop = 0) => {
      Object.defineProperty(win, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(win, "innerHeight", { configurable: true, value: height });
      Object.defineProperty(win, "visualViewport", { configurable: true, value: { offsetLeft: 0, offsetTop, width, height: vvHeight, scale, addEventListener() {}, removeEventListener() {} } });
    };
    const mount = (className: string, top: number, height: number) => {
      const element = doc.createElement("div");
      element.className = className;
      element.getBoundingClientRect = () => boxAt(top, height);
      doc.body.append(element);
      return element;
    };
    const height = () => roomOf(env.win).height;

    setSize(390, 844, 422, 2);
    doc.documentElement.style.setProperty("--keyboard-height", "336px");
    const toolbar = mount("mobile-toolbar", 464, 44);
    assert.equal(height(), 378, "a pinch-zoomed toolbar above the keyboard still clears");
    toolbar.remove();
    doc.documentElement.style.removeProperty("--keyboard-height");

    setSize(390, 844, 508);
    const navbar = mount("mobile-navbar", 792, 52);
    assert.equal(height(), 508, "a bar behind a visualViewport keyboard does not subtract twice");
    setSize(390, 844);
    navbar.getBoundingClientRect = () => boxAt(844, 52);
    assert.equal(height(), 844, "an off-screen bar adds nothing");
    setSize(393, 851);
    doc.body.style.setProperty("--safe-area-inset-bottom", "48px");
    navbar.getBoundingClientRect = () => boxAt(743, 52);
    assert.equal(height(), 743, "a floating navbar above a safe area clears to its top");
    navbar.getBoundingClientRect = () => boxAt(759, 44);
    assert.equal(height(), 759, "a flush navbar on a safe area clears to its top");
    doc.body.style.removeProperty("--safe-area-inset-bottom");
    setSize(360, 760);
    navbar.getBoundingClientRect = () => boxAt(630, 52);
    assert.equal(height(), 630, "a raised floating navbar clears to its top");
    navbar.remove();
    setSize(390, 844, 508);
    doc.documentElement.style.setProperty("--keyboard-height", "336px");
    doc.documentElement.style.setProperty("--orbit-navbar", "52px");
    assert.equal(height(), 508, "the navbar fallback never stacks onto a visualViewport keyboard");
    doc.documentElement.style.removeProperty("--orbit-navbar");
    doc.documentElement.style.removeProperty("--keyboard-height");
  } finally {
    env.dispose();
  }
});

type WatchDom = {
  readonly window: Window;
  readonly document: Document;
  css(selector: string, declarations: Record<string, string>): void;
  place(element: Element, box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }): void;
  dispose?(): void;
};
type WatchClock = { settle(): Promise<void>; frame(count?: number): Promise<unknown> };

test("watchRoom reports mobile-navbar and mobile-toolbar mounting, resizing, hiding, returning and leaving", async () => {
  const clock = createClock() as unknown as WatchClock, dom = createDom({ clock, language: "en" }) as unknown as WatchDom;
  const win = dom.window as unknown as Win;
  Object.defineProperty(win, "innerWidth", { configurable: true, value: 390 });
  Object.defineProperty(win, "innerHeight", { configurable: true, value: 844 });
  Object.defineProperty(win, "visualViewport", { configurable: true, value: { offsetLeft: 0, offsetTop: 0, width: 390, height: 844, addEventListener() {}, removeEventListener() {} } });
  const life = new Life({ win: signal(win), clock: fakeClock(), report: error => { throw error; } });
  let changes = 0;
  const stop = layersMod.watchRoom(win, life, () => { changes += 1; });
  try {
    dom.css(".hide-bar", { display: "none" });
    const navbar = dom.document.createElement("div");
    navbar.className = "mobile-navbar";
    dom.place(navbar, { left: 0, top: 792, width: 390, height: 52 });
    dom.document.body.append(navbar);
    await clock.settle();
    assert.equal(changes, 1, "mounting");
    dom.place(navbar, { left: 0, top: 760, width: 390, height: 84 });
    await clock.frame(2);
    assert.equal(changes, 2, "resizing");
    navbar.classList.add("hide-bar");
    await clock.settle();
    assert.equal(changes, 3, "hiding by class");
    navbar.classList.remove("hide-bar");
    await clock.settle();
    assert.equal(changes, 4, "showing by class");
    navbar.remove();
    await clock.settle();
    assert.equal(changes, 5, "removing");
    const toolbar = dom.document.createElement("div");
    toolbar.className = "mobile-toolbar";
    dom.place(toolbar, { left: 0, top: 800, width: 390, height: 44 });
    dom.document.body.append(toolbar);
    await clock.settle();
    assert.equal(changes, 6, "mounting the toolbar");
    toolbar.style.display = "none";
    await clock.settle();
    assert.equal(changes, 7, "hiding the toolbar by style");
    toolbar.style.display = "";
    await clock.settle();
    assert.equal(changes, 8, "showing the toolbar by style");
    toolbar.remove();
    await clock.settle();
    assert.equal(changes, 9, "removing the toolbar");
    dom.document.documentElement.style.setProperty("--orbit-navbar", "52px");
    await clock.settle();
    assert.equal(changes, 10, "changing the measured navbar variable");
    dom.document.documentElement.style.removeProperty("--orbit-navbar");
    await clock.settle();
    assert.equal(changes, 11, "clearing the measured navbar variable");
  } finally {
    stop();
    life.end();
    dom.dispose?.();
  }
});

test("layer keeps focused field in sight as keyboard opens and changes height, and restores prior scroll after keyboard closes", () => {
  const env = setupDom();
  try {
    const win = env.win as unknown as Record<string, unknown>;
    const frames: Array<() => void> = [];
    win["requestAnimationFrame"] = (fn: () => void) => { frames.push(fn); return frames.length; };
    win["cancelAnimationFrame"] = () => {};
    const flushFrames = () => { while (frames.length) frames.shift()!(); };
    Object.defineProperty(win, "innerWidth", { configurable: true, value: 390 });
    Object.defineProperty(win, "innerHeight", { configurable: true, value: 844 });
    Object.defineProperty(win, "visualViewport", { configurable: true, value: { offsetLeft: 0, offsetTop: 0, width: 390, height: 844, addEventListener() {}, removeEventListener() {} } });

    env.dom.document.body.style.setProperty("--safe-area-inset-top", "59px");
    env.dom.document.body.style.setProperty("--safe-area-inset-bottom", "34px");

    const dlg = openLayer(env.ground, env.life, { kind: "dialog", draw: () => null })!;
    const scroller = env.dom.document.createElement("div");
    scroller.style.overflowY = "auto";
    const input = env.dom.document.createElement("input");
    scroller.append(input);
    dlg.element.append(scroller);

    let scrollTop = 60;
    Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = Math.max(0, v); } });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1200 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 400 });
    const roomBottom = () => layersMod.roomOf(env.win).top + layersMod.roomOf(env.win).height;
    scroller.getBoundingClientRect = () => ({ left: 0, top: 110, right: 390, bottom: roomBottom() - 48, width: 390, height: Math.max(0, roomBottom() - 158), x: 0, y: 110, toJSON() {} });
    // Field sits at content y = 620..656 relative to scrollTop=0 -> viewport y = 110 + (620 - scrollTop)
    input.getBoundingClientRect = () => {
      const top = 110 + 620 - scrollTop;
      return { left: 20, top, right: 370, bottom: top + 36, width: 350, height: 36, x: 20, y: top, toJSON() {} };
    };
    input.focus();

    assert.equal(dlg.element.style.getPropertyValue("--orbit-room-top"), "59px");
    assert.equal(dlg.element.style.getPropertyValue("--orbit-room-bottom"), "34px");

    // Keyboard opens at 336px -> roomBottom becomes 508, scroller bottom 460; field must scroll into sight
    env.dom.document.documentElement.style.setProperty("--keyboard-height", "336px");
    env.win.dispatchEvent(new env.win.Event("keyboardDidShow"));
    flushFrames();
    assert.equal(dlg.element.style.getPropertyValue("--orbit-room-bottom"), "336px");
    assert.ok(input.getBoundingClientRect().bottom <= 460 - 10, `field stays above keyboard: bottom=${input.getBoundingClientRect().bottom}`);
    assert.ok(scrollTop > 60, `scrolled down from 60 to ${scrollTop}`);

    // Keyboard grows to 400px -> roomBottom becomes 444, scroller bottom 396; field stays in sight
    env.dom.document.documentElement.style.setProperty("--keyboard-height", "400px");
    env.win.dispatchEvent(new env.win.Event("keyboardDidShow"));
    flushFrames();
    assert.ok(input.getBoundingClientRect().bottom <= 396 - 10, `field stays above taller keyboard: bottom=${input.getBoundingClientRect().bottom}`);

    // Keyboard closes -> prior scrollTop (60) comes back
    env.dom.document.documentElement.style.removeProperty("--keyboard-height");
    env.win.dispatchEvent(new env.win.Event("keyboardDidHide"));
    flushFrames();
    assert.equal(dlg.element.style.getPropertyValue("--orbit-room-bottom"), "34px");
    assert.equal(scrollTop, 60, "scroll position before keyboard comes back after keyboard closes");

    dlg.close("closed");
  } finally {
    env.dispose();
  }
});

test("Host.mod supplies the platform key sign from one source to obsidianHost, KeyHint, PlainField copyFallback, and config settings tab", async () => {
  const { KeyHint } = await import("../../src/ui/parts/key-hint/key-hint.ts");
  const { PlainField } = await import("../../src/ui/parts/plain-field/plain-field.ts");
  const { mount } = await import("../../src/ui/mount.ts");
  const { buildTabGroups } = await import("../../src/modules/config/tab.ts");
  const { h } = await import("../../src/ui/component.ts");

  const prevMac = Platform.isMacOS;
  const prevIos = (Platform as { isIosApp?: boolean }).isIosApp;
  const env = setupDom();
  try {
    const containerEl = env.dom.document.createElement("div");
    env.dom.document.body.append(containerEl);
    const fakeApp = {
      workspace: { containerEl, on: () => ({}), offref: () => {} },
      scope: {},
      keymap: { pushScope() {}, popScope() {} },
      loadLocalStorage: () => null,
      saveLocalStorage() {},
    } as unknown as App;

    (Platform as { isMacOS: boolean }).isMacOS = false;
    (Platform as { isIosApp?: boolean }).isIosApp = false;
    const ctrlWin = new AbortController();
    const winHost = obsidianHost(fakeApp, { language: signal("en"), clock: env.clock, leaving: ctrlWin.signal, report: () => {} });
    assert.equal(winHost.mod, "Ctrl");

    (Platform as { isMacOS: boolean }).isMacOS = true;
    const ctrlMac = new AbortController();
    const macHost = obsidianHost(fakeApp, { language: signal("en"), clock: env.clock, leaving: ctrlMac.signal, report: () => {} });
    assert.equal(macHost.mod, "⌘");

    // KeyHint follows host.mod even without body.mod-macos
    const slotWin = env.dom.document.createElement("div");
    const slotMac = env.dom.document.createElement("div");
    env.dom.document.body.append(slotWin, slotMac);
    const mWin = mount(winHost, slotWin, () => h(KeyHint, { keys: "Mod+Enter" }));
    const mMac = mount(macHost, slotMac, () => h(KeyHint, { keys: "Mod+Enter" }));
    assert.equal(slotWin.textContent, "Ctrl+Enter");
    assert.equal(slotMac.textContent, "⌘↵");
    mWin.end();
    mMac.end();

    // PlainField copyFallback follows host.mod (no hardcoded Cmd/Ctrl)
    const pfSlot = env.dom.document.createElement("div");
    env.dom.document.body.append(pfSlot);
    const prevClip = env.win.navigator.clipboard;
    Object.defineProperty(env.win.navigator, "clipboard", { configurable: true, value: undefined });
    const mPf = mount(winHost, pfSlot, () => h(PlainField, { label: ["代码", "Code"], kind: "code", value: signal("abc") }));
    const copyBtn = [...pfSlot.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Copy" || b.textContent?.includes("Copy")) as HTMLButtonElement | undefined;
    assert.ok(copyBtn, "copy button rendered");
    copyBtn.click();
    const toastText = env.dom.document.body.querySelector(".orbit-toast-text")?.textContent ?? "";
    assert.match(toastText, /Ctrl\+C/);
    assert.doesNotMatch(toastText, /Cmd\/Ctrl/);
    mPf.end();
    Object.defineProperty(env.win.navigator, "clipboard", { configurable: true, value: prevClip });

    // Settings tab uses host.mod when caller does not pass mod explicitly
    const setting = {
      id: "demo.send",
      feature: "demo",
      for: "device",
      level: "main",
      at: "general/basics",
      order: 1,
      normal: "Enter",
      type: { kind: "text", max: 32, json: { type: "string" } },
      name: { zh: "发送快捷键", en: "Send shortcut" },
      short: { zh: "发送", en: "Send" },
      what: { zh: "说明", en: "Desc" },
      says: { some: { zh: "按 {<mod>+<text>} 发送。", en: "Press {<mod>+<text>} to send." } },
    };
    const { createStandinStay } = await import("../modules/config/standin.ts");
    const modState = { id: "demo", name: { zh: "演示", en: "Demo" }, what: { zh: "演示", en: "Demo" }, state: "running" as const, takes: [], settings: [setting as never] };
    const stand = createStandinStay({ workspace: { kind: "solo" }, modules: [modState], initial: { "demo.send": "Space" } });
    const fakeStay = stand.stay;
    const groups = buildTabGroups({
      host: winHost,
      stay: fakeStay as never,
      modules: [modState],
      language: "en",
    });
    const allRows = (gs: readonly { readonly rows: readonly unknown[] }[]): Array<{ id: string; draw?: (el: Element) => () => void }> => gs.flatMap(g => g.rows.flatMap(r => { const item = r as { id: string; draw?: (el: Element) => () => void; groups?: readonly { readonly rows: readonly unknown[] }[] }; return [item, ...(item.groups ? allRows(item.groups) : [])]; }));
    const row = allRows(groups).find(r => r.id === "demo.send");
    assert.ok(row, "setting row exists");
    const settingSlot = env.dom.document.createElement("div");
    env.dom.document.body.append(settingSlot);
    const stopRow = row.draw!(settingSlot);
    const reset = settingSlot.querySelector(".orbit-setting-row-head button");
    assert.match(reset?.textContent ?? "", /Ctrl\+Enter/);
    assert.doesNotMatch(reset?.textContent ?? "", /⌘/);
    stopRow();

    const registered = () => getIconIds().filter(name => name.startsWith("orbit-")).sort();
    const expected = ["orbit-agent", "orbit-heatmap", "orbit-link-card", "orbit-mark"];
    assert.deepEqual(registered(), expected);
    ctrlWin.abort();
    assert.deepEqual(registered(), expected);
    ctrlMac.abort();
    assert.deepEqual(registered(), []);
  } finally {
    (Platform as { isMacOS: boolean }).isMacOS = prevMac;
    (Platform as { isIosApp: boolean }).isIosApp = prevIos ?? false;
    env.dispose();
  }
});
