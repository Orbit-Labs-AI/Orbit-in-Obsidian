import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signal } from "@preact/signals";
import { command, contract, implement, offer, operation, Orbit, Refusal, shape, view, way, ways as waysPoint, type Module } from "../../src/kernel/index.ts";
import { screens, type Screens } from "../../src/ui/host.ts";
import { createElement } from "preact";
import { h, state } from "../../src/ui/component.ts";
import { mount } from "../../src/ui/mount.ts";
import { EmptyState } from "../../src/ui/parts/empty-state/empty-state.ts";
import { IconRow } from "../../src/ui/parts/icon-row/icon-row.ts";
import { Page } from "../../src/ui/parts/page/page.ts";
import { SettingListEditor } from "../../src/ui/settings-row/settings-row.ts";
import { absence, explain } from "../../src/ui/shell/absence.ts";
import { registerLinks } from "../../src/ui/shell/links.ts";
import { stage, type Kernel, type Seat } from "../../src/ui/shell/stage.ts";
import { goes, type AnyWay, type Offers } from "../../src/ui/shell/ways.ts";
import { drawSearch, search } from "../../src/modules/config/search.ts";
import { replaceBuiltinPdf } from "../../src/contracts/export.ts";
import { Device, World } from "../kit/world/world.ts";
import { domHost } from "./dom-host.ts";

describe("frame-elsewhere", () => {
  it("answers saved tabs, commands, links, kernel operations and settings search on a phone with worksOn and platformException detail", async t => {
    const env = domHost();
    t.after(() => env.dispose());

    const runPdf = operation({
      id: "desk.pdf",
      feature: "export.pdf-engine",
      name: { zh: "导出 PDF", en: "Export PDF" },
      what: { zh: "导出为 PDF。", en: "Export to PDF." },
      does: "read",
      agent: "may",
      when: { device: "computer" },
      input: shape({}),
      output: shape({}),
    });
    const pdfView = view({
      id: "desk.view",
      feature: "export.pdf-engine",
      name: { zh: "PDF 视图", en: "PDF view" },
      icon: "file-down",
      place: "main",
      when: { device: "computer" },
    });
    const pdfCmd = command(runPdf, { id: "desk.cmd", name: { zh: "导出 PDF", en: "Export PDF" }, input: {}, when: { device: "computer" } });
    const pdfLink = way("link", runPdf, { id: "desk.link", name: { zh: "导出 PDF", en: "Export PDF" }, when: { device: "computer" } });
    const desk = contract({ id: "desk", name: { zh: "导出", en: "Export" }, operations: { runPdf }, gives: [pdfView, pdfCmd, pdfLink] });
    const mod: Module = { of: desk, load: async () => ({ default: implement(desk, () => ({ operations: { runPdf: () => ({}) }, gives: { "desk.view": () => {} } })) }) };

    const world = new World(7), phone = new Device(world, [mod]);
    const orbit = await world.finish(Orbit.open(phone.host(), [mod], { ...phone.setup(), environment: { device: "phone" }, services: [offer(screens, {} as Screens)] }));
    t.after(() => world.finish(orbit.close()));

    const missing = absence(orbit, "desk", pdfView.when);
    assert.deepEqual(missing, { is: "elsewhere", unmet: "device", on: "computer" });
    const explained = explain(orbit, missing!, ["PDF 视图", "PDF view"], () => undefined, pdfView.feature);
    assert.equal(explained.kind, "elsewhere");
    assert.equal(explained.icon, "monitor");
    assert.deepEqual(explained.text, ["“PDF 视图”要在电脑上使用。", "PDF view works on a computer."]);
    assert.ok(explained.detail && explained.detail[1].includes("Obsidian 1.16 or newer"));

    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const controller = new AbortController();
    t.after(() => controller.abort());
    const kernel: Kernel = {
      orbit: signal(orbit),
      given: signal<ReadonlySet<string>>(new Set()),
      broken: signal(new Set<string>()),
      turn: signal(0),
      belongs: () => true,
      front: () => undefined,
      async go() {},
    };
    const seat: Seat = { input: undefined, signal: controller.signal, title() {}, close() {}, draw: (code, screen, stay) => code(screen, stay) };
    stage(env.host, kernel, () => undefined, place, { module: "desk", what: pdfView }, seat);
    const empty = place.querySelector<HTMLElement>(".orbit-empty-state");
    assert.equal(empty?.dataset.kind, "elsewhere");
    assert.match(place.textContent ?? "", /PDF view works on a computer./);
    assert.match(place.textContent ?? "", /Obsidian 1\.16 or newer/);

    const opMay = orbit.me.may(runPdf, {});
    assert.equal(opMay.yes, false);
    assert.equal(opMay.says.en, "Export PDF works on a computer.");
    assert.equal(opMay.says.zh, "“导出 PDF”要在电脑上使用。");

    const offers: Offers = { orbit, dialogs: [], open: async () => {} };
    const wayItem = { id: pdfCmd.id, module: "desk", data: pdfCmd.data } as unknown as AnyWay;
    const refused = goes(offers, wayItem);
    assert.ok(refused instanceof Refusal);
    assert.match(refused.says.en, /Export PDF works on a computer./);
    assert.match(refused.says.en, /Obsidian 1\.16 or newer/);

    const told: unknown[] = [];
    const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
    registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); } }, [desk], () => orbit, msg => told.push(msg));
    await world.finish(handlers.get("orbit")!({ open: "desk" }));
    assert.equal(told.length, 1);
    const [zhNotice, enNotice] = told[0] as [string, string];
    assert.match(enNotice, /Export PDF works on a computer./);
    assert.match(zhNotice, /“导出 PDF”要在电脑上使用。/);

    const searchHost = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(searchHost);
    const sState = search();
    sState.query.value = "PDF";
    assert.equal(replaceBuiltinPdf.when?.device, undefined);
    const desktopPdf = { ...replaceBuiltinPdf, name: { zh: "PDF 书签", en: "PDF bookmarks" }, when: { device: "computer" as const } };
    const stopSearch = drawSearch(env.host, {
      stay: {} as never,
      tab: { open: async () => {}, close() {}, settle() {}, fill() {}, refresh() {}, device: { form: "phone", carrier: null } },
      now: sState,
      mod: "Ctrl",
      env: () => ({ workspace: { kind: "solo" }, form: "phone" }),
      modules: () => [{ id: "export", name: { zh: "导出", en: "Export" }, what: { zh: "", en: "" }, state: "running", takes: [], needs: [], settings: [desktopPdf] }],
      pages: () => new Map([["writing", "writing"]]),
      commands: () => [],
      unfold: () => {},
    })(searchHost);
    t.after(stopSearch);
    assert.match(searchHost.textContent ?? "", /PDF bookmarks works on a computer\./);
    assert.match(searchHost.textContent ?? "", /Obsidian 1\.16 or newer/);
    assert.doesNotMatch(searchHost.textContent ?? "", /only on a computer/);

    const stateEl = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(stateEl);
    const mounted = mount(env.host, stateEl, () => h(EmptyState, { kind: "elsewhere", reason: ["在电脑上用", "On computer"] }));
    t.after(() => mounted.end());
    assert.equal(stateEl.querySelector<HTMLElement>(".orbit-empty-state")?.dataset.kind, "elsewhere");
  });
});

describe("frame-sight", () => {
  it("sets reactive lang on orbit-root and keeps a focused field above a 336 px keyboard, restoring scroll and padding afterward", async t => {
    const env = domHost();
    t.after(() => env.dispose());

    let vpHeight = 800;
    const vpListeners = new Map<string, Set<() => void>>();
    Object.defineProperty(env.win, "innerHeight", { configurable: true, value: 800 });
    Object.defineProperty(env.win, "innerWidth", { configurable: true, value: 390 });
    Object.defineProperty(env.win, "visualViewport", {
      configurable: true,
      value: {
        offsetLeft: 0,
        offsetTop: 0,
        width: 390,
        get height() { return vpHeight; },
        addEventListener(type: string, fn: () => void) { (vpListeners.get(type) ?? vpListeners.set(type, new Set()).get(type)!).add(fn); },
        removeEventListener(type: string, fn: () => void) { vpListeners.get(type)?.delete(fn); },
      },
    });

    const scroller = env.dom.document.createElement("div");
    scroller.style.overflowY = "auto";
    scroller.style.paddingBottom = "16px";
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1200 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 800 });
    let scrollTopVal = 400;
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => { scrollTopVal = Math.max(0, v); },
    });
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 390, bottom: 800, width: 390, height: 800, x: 0, y: 0, toJSON() {} });
    env.dom.document.body.appendChild(scroller);

    const hostEl = env.dom.document.createElement("div");
    scroller.appendChild(hostEl);

    let inputEl: HTMLInputElement | null = null;
    const mounted = mount(env.host, hostEl, () => createElement("input", { type: "text", ref: (el: HTMLInputElement | null) => { inputEl = el; } }));
    t.after(() => mounted.end());

    assert.equal(mounted.element.lang, "en");
    (env.host.language as { value: "zh" | "en" }).value = "zh";
    assert.equal(mounted.element.lang, "zh-CN");

    assert.ok(inputEl);
    const input = inputEl as HTMLInputElement;
    input.getBoundingClientRect = () => {
      const top = 740 - (scroller.scrollTop - 400);
      return { left: 16, top, right: 350, bottom: top + 36, width: 334, height: 36, x: 16, y: top, toJSON() {} };
    };
    input.focus();

    vpHeight = 800 - 336;
    for (const fn of vpListeners.get("resize") ?? []) fn();
    env.flushFrames();

    assert.ok(scroller.scrollTop > 400, `expected scrollTop > 400, got ${scroller.scrollTop}`);
    assert.equal(scroller.style.paddingBottom, "352px");
    assert.ok(input.getBoundingClientRect().bottom <= 464, `expected field bottom <= 464, got ${input.getBoundingClientRect().bottom}`);

    vpHeight = 800;
    for (const fn of vpListeners.get("resize") ?? []) fn();
    env.flushFrames();

    assert.equal(scroller.scrollTop, 400);
    assert.equal(scroller.style.paddingBottom, "16px");
  });

  it("SettingListEditor remove focuses the field for physical keys and the container for screen keyboard according to host.hands", t => {
    const env = domHost();
    t.after(() => env.dispose());
    const box = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(box);
    const items = state(["one", "two"]);
    const entry = state("");
    const hands = env.host.hands as unknown as { value: { form: "computer" | "tablet" | "phone"; keyboard: "keys" | "screen" } };

    hands.value = { form: "phone", keyboard: "screen" };
    const mounted = mount(env.host, box, () => h(SettingListEditor, {
      label: ["规则", "Rules"],
      items: items.value,
      entry,
      onAdd: async () => true,
      onRemove: at => { items.value = items.value.filter((_, i) => i !== at); },
    }));
    t.after(() => mounted.end());

    const firstRemove = box.querySelector<HTMLButtonElement>(".orbit-setting-list-editor-entry button")!;
    firstRemove.click();
    const list = box.querySelector(".orbit-setting-list-editor");
    assert.ok(list && env.dom.document.activeElement === list, "a screen keyboard keeps focus on the list");

    hands.value = { form: "tablet", keyboard: "keys" };
    const nextRemove = box.querySelector<HTMLButtonElement>(".orbit-setting-list-editor-entry button")!;
    nextRemove.click();
    const entryField = box.querySelector("input[data-first]");
    assert.ok(entryField, "the add field is marked as the keyboard focus target");
    assert.ok(env.dom.document.activeElement === entryField, "physical keys return to the add field");
  });

  it("Page clears cached toolbar measurements and re-folds when host.css changes at the same width", t => {
    const env = domHost();
    t.after(() => env.dispose());
    const box = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(box);
    const css = signal(0);
    const view = state("all");
    const mounted = mount({ ...env.host, css }, box, () => h(Page, {
      title: ["任务", "Tasks"],
      views: {
        label: ["视图", "Views"],
        value: view,
        options: [
          { id: "all", label: ["全部任务", "All tasks"], icon: "list" },
          { id: "mine", label: ["我的任务", "My tasks"], icon: "user" },
        ],
      },
      tools: [{ id: "filter", label: ["筛选", "Filter"], icon: "filter", onPress: () => {} }],
    }));
    t.after(() => mounted.end());

    const top = box.querySelector<HTMLElement>(".orbit-page-top")!;
    const bar = box.querySelector<HTMLElement>(".orbit-page-bar")!;
    const second = box.querySelector<HTMLElement>(".orbit-page-second")!;
    let enlarged = false;
    Object.defineProperty(bar, "clientWidth", { configurable: true, get: () => 600 });
    Object.defineProperty(bar, "scrollWidth", {
      configurable: true,
      get: () => (enlarged && Number(top.dataset.fold ?? 0) < 1 ? 680 : 560),
    });
    Object.defineProperty(second, "clientWidth", { configurable: true, get: () => 600 });
    Object.defineProperty(second, "scrollWidth", {
      configurable: true,
      get: () => (enlarged && Number(top.dataset.turn ?? 0) < 1 ? 660 : 540),
    });

    css.value += 1;
    assert.equal(top.dataset.fold, "0");
    assert.equal(top.dataset.turn, "0");

    enlarged = true;
    (env.host.hands as unknown as { value: { form: "computer"; keyboard: "keys" } }).value = { form: "computer", keyboard: "keys" };
    assert.equal(top.dataset.fold, "0");
    assert.equal(top.dataset.turn, "0");

    css.value += 1;
    assert.equal(top.dataset.fold, "1");
    assert.equal(top.dataset.turn, "1");
  });

  it("IconRow shows a tooltip for the chosen item when its label is hidden via display:none", t => {
    const env = domHost();
    t.after(() => env.dispose());
    const box = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(box);
    const mounted = mount(env.host, box, () => h(IconRow, {
      label: ["文件夹", "Folders"],
      choices: [
        { id: "Notes", label: ["笔记", "Notes"], icon: "folder" },
        { id: "Archive", label: ["归档", "Archive"], icon: "archive" },
      ],
      chosen: "Notes",
      onChoose: () => {},
    }));
    t.after(() => mounted.end());

    const chosen = box.querySelector<HTMLElement>('[data-choice="Notes"]')!;
    const words = chosen.lastElementChild as HTMLElement;
    let hidden = true;
    Object.defineProperty(words, "scrollWidth", { configurable: true, get: () => (hidden ? 0 : 40) });
    Object.defineProperty(words, "clientWidth", { configurable: true, get: () => (hidden ? 0 : 40) });
    words.getClientRects = (() => (hidden ? [] : [{ width: 40, height: 16 }])) as unknown as typeof words.getClientRects;

    const pointer = (type: string) => {
      const event = new env.win.Event(type, { bubbles: true }) as Event & { pointerType: string };
      event.pointerType = "mouse";
      return event;
    };

    chosen.dispatchEvent(pointer("pointerover"));
    env.clock.pass(500);
    const hintLayer = env.dom.document.querySelector<HTMLElement>('.orbit-layer[data-kind="hint"]');
    assert.ok(hintLayer, "expected tooltip layer when chosen label is hidden");
    assert.equal(hintLayer.textContent?.trim(), "Notes");

    chosen.dispatchEvent(pointer("pointerleave"));
    hidden = false;
    chosen.dispatchEvent(pointer("pointerover"));
    env.clock.pass(500);
    assert.equal(env.dom.document.querySelector('.orbit-layer[data-kind="hint"]'), null);
  });
});
