import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import type { App } from "obsidian";
import { createDom } from "../../../orbit-testkit/dom.mjs";
import { installObsidianStub } from "./rich-field/obsidian-stub.ts";

installObsidianStub();

const { Platform } = await import("obsidian");
const { obsidianHost } = await import("../../src/ui/obsidian.ts");
const { openLayer } = await import("../../src/ui/layers.ts");
const { Life } = await import("../../src/ui/life.ts");
const { fakeClock, fakeKeep } = await import("./fakes.ts");
import type { Ground } from "../../src/ui/component.ts";
import type { Host } from "../../src/ui/host.ts";
import type { Win } from "../../src/ui/life.ts";

function setupDom() {
  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const clock = fakeClock(), keep = fakeKeep(), language = signal<"zh" | "en">("en");
  const errors: unknown[] = [];
  const around = { win: signal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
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
