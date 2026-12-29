import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { State } from "../../../src/ui/component.ts";
import { domHost } from "../dom-host.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "orbit-test://margin-obsidian", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "orbit-test://margin-obsidian") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class TFile { constructor(path) { this.path = path; } }
          export class FileView { file = null; containerEl = null; contentEl = null; }
          export class MarkdownView extends FileView { editor = null; getMode() { return "source"; } getViewData() { return ""; } setEphemeralState() {} }
          export const Platform = { isMobile: false };
        `,
      };
    }
    return next(url, context);
  },
});

const { MarkdownView } = await import("obsidian");
const { state } = await import("../../../src/ui/component.ts");
const { Margins } = await import("../../../src/ui/shell/margin.ts");
test("the strip beside a note in another window measures and reads the focus there, not in the window that runs the plugin", async t => {
  const env = domHost();
  t.after(env.dispose);
  const mainElement = (env.win as unknown as { Element: unknown }).Element;
  const hadElement = Object.getOwnPropertyDescriptor(globalThis, "Element");
  Object.defineProperty(globalThis, "Element", { configurable: true, writable: true, value: mainElement });
  t.after(() => { if (hadElement) Object.defineProperty(globalThis, "Element", hadElement); else Reflect.deleteProperty(globalThis, "Element"); });
  const dom = env.dom as unknown as { openWindow(size: { width: number; height: number }): Window & Record<string, unknown>; clock: { frameSync(): number } };
  const popout = dom.openWindow({ width: 1000, height: 800 });
  const registry = new Map<string, unknown>();
  Object.defineProperty(popout, "customElements", { configurable: true, value: { get: (name: string) => registry.get(name), define: (name: string, value: unknown) => { registry.set(name, value); } } });
  let mainFrames = 0, popoutFrames = 0;
  const mainRaf = env.win.requestAnimationFrame;
  env.win.requestAnimationFrame = (run: FrameRequestCallback) => { mainFrames += 1; return mainRaf.call(env.win, run); };
  const popoutRaf = popout.requestAnimationFrame;
  popout.requestAnimationFrame = (run: FrameRequestCallback) => { popoutFrames += 1; return popoutRaf.call(popout, run); };

  const doc = popout.document;
  const contentEl = doc.createElement("div");
  doc.body.append(contentEl);
  const reading = doc.createElement("div"); reading.className = "markdown-reading-view"; contentEl.append(reading);
  const scroller = doc.createElement("div"); scroller.className = "markdown-preview-view"; reading.append(scroller);
  const sizer = doc.createElement("div"); sizer.className = "markdown-preview-sizer"; scroller.append(sizer);
  const para = doc.createElement("p"); sizer.append(para);
  env.dom.place(scroller, { left: 0, top: 0, width: 1000, height: 800 });
  env.dom.place(sizer, { left: 150, top: 0, width: 700, height: 400 });
  env.dom.place(para, { left: 150, top: 40, width: 700, height: 20 });

  const view = Object.assign(Object.create(MarkdownView.prototype), {
    file: { path: "Long.md" }, contentEl, editor: {} as { readonly cm?: undefined },
    getMode: () => "preview", getViewData: () => "Mark0. Counted twice.",
    previewMode: { renderer: { sections: [{ el: para, height: 20, shown: true, start: { line: 0 }, end: { line: 5 } }] } },
  });
  const ref = { name: "layout-change" };
  const app = {
    workspace: {
      on: () => ref, offref() {}, onLayoutReady: (run: () => void) => run(),
      iterateAllLeaves: (run: (leaf: { readonly view: unknown }) => void) => run({ view }),
    },
    vault: { on: () => ref, offref() {} },
  };
  const sections = { lineOf: () => 1, rowOf: () => 40 };
  const margins = new Margins(app as never, env.host, sections as never);
  const content = state({
    cards: [{ id: "0", at: 1, mark: { text: "2", name: ["卡片 0", "Card 0"] as const }, brief: { text: "Count the birds." }, draw: () => null }],
    open: null, width: 280, collapsed: false,
  });
  let inUse: State<boolean> | null = null;
  const end = margins.keep(margin => { inUse = margin.inUse as State<boolean>; return { content, onOpen() {}, onWidth() {} }; });
  t.after(end);
  const strip = scroller.querySelector(".orbit-margin");
  assert.ok(strip, "the strip stands beside the text in the other window");
  assert.equal(strip.querySelectorAll("[data-card]").length, 0, "cards wait for a frame of their own window");
  assert.ok(popoutFrames > 0, "the frame is asked of the window the note is in");
  assert.equal(mainFrames, 0, "the window that runs the plugin is not asked for it");
  dom.clock.frameSync();
  await Promise.resolve();
  assert.equal(scroller.querySelectorAll(".orbit-margin [data-card]").length, 1, "after that frame the card stands in the window of the note");
  inUse!.value = true;
  const menu = doc.createElement("div"); menu.className = "orbit-menu"; doc.body.append(menu);
  menu.dispatchEvent(new (popout as unknown as { FocusEvent: typeof FocusEvent }).FocusEvent("focusin", { bubbles: true }));
  await Promise.resolve();
  assert.equal(inUse!.value, true, "a layer of that window does not count as leaving the strip");
  sizer.dispatchEvent(new (popout as unknown as { FocusEvent: typeof FocusEvent }).FocusEvent("focusin", { bubbles: true }));
  await Promise.resolve();
  assert.equal(inUse!.value, false, "the note beside the strip takes the use away");
});
