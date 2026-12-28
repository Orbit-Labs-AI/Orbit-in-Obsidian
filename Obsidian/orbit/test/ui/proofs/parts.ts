import assert from "node:assert/strict";
import { remains, unfolds } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import { openIt, view } from "./dialog.ts";

declare const orbit: Bench;

export const parts: readonly Proof[] = [
  { name: "the Close label leaves the Move control reachable", async run({ screen }) {
    await screen.run(view);
    await screen.run(() => orbit.speak("en"));
    await openIt(screen);
    assert.deepEqual(await unfolds(screen, ".orbit-dialog-head", "> button:last-child", "> button:last-child .orbit-icon-button-words"), []);
  } },
  { name: "a broken component leaves its siblings in the same mount usable", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("siblings", () => [
        orbit.h(orbit.IconButton, { icon: "link", label: ["链接", "Link"], onPress: () => {} }),
        orbit.h(orbit.broken.throwing, {}),
      ]);
    });
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["broken while drawing"]);
    assert.equal(await screen.run(() => document.querySelector("#siblings .orbit-icon-button")?.textContent), "链接");
  } },
  { name: "typed words in a sibling field survive a part that breaks in setup or render and then recovers on retry", async run({ screen }) {
    await screen.run(() => {
      const text = orbit.state(""), failRender = orbit.state(false);
      let failSetup = true;
      const FlakySetup = orbit.component({ id: "flaky-setup", name: ["坏", "Flaky"], purpose: ["坏", "Flaky"], role: "group", props: {}, words: { ok: ["好了", "Ready"] }, keys: [], states: {} }, ui => {
        if (failSetup) throw new Error("setup failed");
        return () => orbit.createElement("span", { class: "orbit recovered-setup" }, ui.say("ok"));
      });
      const FlakyRender = orbit.component({ id: "flaky-render", name: ["坏", "Flaky"], purpose: ["坏", "Flaky"], role: "group", props: {}, words: { ok: ["正常", "Healthy"] }, keys: [], states: {} }, ui => () => {
        if (failRender.value) throw new Error("render failed");
        return orbit.createElement("span", { class: "orbit recovered-render" }, ui.say("ok"));
      });
      Object.assign(window, { flaky: { setFailSetup(v: boolean) { failSetup = v; }, failRender } });
      orbit.stand("typed-siblings", () => [
        orbit.h(orbit.TextField, { label: ["标题", "Title"], value: text }),
        orbit.h(FlakySetup, {}),
        orbit.h(FlakyRender, {}),
      ]);
    });
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["setup failed"]);
    await screen.click(await screen.at("#typed-siblings input"));
    await screen.type("Keep these words");
    await screen.run(() => { (window as unknown as { flaky: { failRender: { value: boolean } } }).flaky.failRender.value = true; });
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["render failed"]);
    assert.equal(await screen.run(() => document.querySelector<HTMLInputElement>("#typed-siblings input")!.value), "Keep these words");
    assert.equal(await screen.run(() => document.querySelectorAll("#typed-siblings .orbit-broken").length), 2);
    await screen.run(() => { const f = (window as unknown as { flaky: { setFailSetup(v: boolean): void; failRender: { value: boolean } } }).flaky; f.setFailSetup(false); f.failRender.value = false; });
    await screen.click(await screen.at("#typed-siblings .orbit-broken-again", 0));
    await screen.click(await screen.at("#typed-siblings .orbit-broken-again", 0));
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => [
      document.querySelector<HTMLInputElement>("#typed-siblings input")!.value,
      document.querySelector("#typed-siblings .recovered-setup")?.textContent,
      document.querySelector("#typed-siblings .recovered-render")?.textContent,
      document.querySelectorAll("#typed-siblings .orbit-broken").length,
    ]), ["Keep these words", "好了", "正常", 0]);
    await screen.run(() => { delete (window as unknown as { flaky?: unknown }).flaky; });
  } },
  { name: "words unfold without moving a neighbour, cover no control, and a press on them is a press on their button", async run({ screen }) {
    await screen.run(() => { orbit.stand("column", (ground, life) => orbit.stock[0]!.examples[0]!.draw(ground, life), "width:400px;padding:20px"); });
    for (const index of [1, 2, 3]) assert.deepEqual(await unfolds(screen, "#column", `.orbit-icon-button:nth-of-type(${index})`, `.orbit-icon-button:nth-of-type(${index}) .orbit-icon-button-words`), []);
  } },
  { name: "a button does its work once however often it is pressed, says that it is busy, and tells why it cannot be used", async run({ screen }) {
    await screen.run(() => {
      Object.assign(window, { pressed: 0 });
      orbit.stand("once", () => [
        orbit.createElement(orbit.IconButton, { icon: "check", label: ["保存", "Save"], words: "shown", onPress: () => { (window as unknown as { pressed: number }).pressed += 1; return new Promise<void>(done => { Object.assign(window, { done }); }); } }),
        orbit.createElement(orbit.IconButton, { icon: "archive", label: ["归档", "Archive"], words: "shown", blocked: ["还有任务没有完成", "Tasks are open"], onPress: () => { (window as unknown as { pressed: number }).pressed += 100; } }),
      ], "padding:40px");
    });
    const at = await screen.at(".orbit-icon-button");
    await screen.click(at); await screen.click(at); await screen.click(at);
    assert.deepEqual(await screen.run(() => [(window as unknown as { pressed: number }).pressed, document.querySelector(".orbit-icon-button")!.getAttribute("aria-busy")]), [1, "true"]);
    await screen.run(() => { (window as unknown as { done(): void }).done(); });
    await screen.rest(30);
    await screen.click(at);
    assert.equal(await screen.run(() => (window as unknown as { pressed: number }).pressed), 2);
    await screen.run(() => { (window as unknown as { done(): void }).done(); });
    await screen.click(await screen.at(".orbit-icon-button", 1));
    await screen.move({ x: 2, y: 2 }); await screen.move(await screen.at(".orbit-icon-button", 1));
    await screen.rest(550);
    assert.deepEqual(await screen.run(() => [(window as unknown as { pressed: number }).pressed, document.querySelector(".orbit-layer[data-kind=hint]")?.textContent]), [2, "还有任务没有完成"]);
  } },
  { name: "a part that breaks leaves the others, and the language changes everywhere at once", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("whole", () => orbit.createElement(orbit.IconButton, { icon: "link", label: ["链接", "Link"], words: "shown", onPress: () => {} }));
      orbit.stand("half", () => orbit.createElement(orbit.broken.throwing, {}));
    });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [document.querySelector("#whole")!.textContent, document.querySelector("#half")!.textContent, orbit.errors.splice(0)]), ["链接", "这一部分没有显示出来。再试一次", ["broken while drawing"]]);
    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [document.querySelector("#whole")!.textContent, document.querySelector("#half")!.textContent]), ["Link", "This part could not be shown.Try again"]);
  } },
  { name: "runtime empty words or icon fails only that component and reports the mistake", async run({ screen }) {
    await screen.run(() => {
      const blank: string = "   ";
      orbit.stand("empty-runtime", () => [
        orbit.h(orbit.IconButton, { icon: "link", label: ["链接", "Link"], onPress: () => {} }),
        orbit.h(orbit.IconButton, { icon: "x", label: [blank, blank], onPress: () => {} }),
        orbit.h(orbit.IconButton, { icon: "x", label: ["删除", "Delete"], blocked: [blank, blank], onPress: () => {} }),
        orbit.h(orbit.IconButton, { icon: blank, label: ["删除", "Delete"], onPress: () => {} }),
      ]);
    });
    await screen.rest(40);
    const seen = await screen.run(() => ({
      errors: orbit.errors.splice(0),
      working: document.querySelector("#empty-runtime .orbit-icon-button")?.textContent,
      broken: document.querySelectorAll("#empty-runtime .orbit-broken").length,
    }));
    assert.equal(seen.working, "链接");
    assert.equal(seen.broken, 3);
    assert.equal(seen.errors.length, 3);
    assert.ok(seen.errors.every(msg => /must not be empty/.test(msg)), JSON.stringify(seen.errors));
  } },
  { name: "every example in stock renders non-empty accessible names, non-empty disabled reasons, and changes text with language", async run({ screen }) {
    const check = await screen.run(async () => {
      const problems: string[] = [];
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done, 20)));
      const accessibleName = (el: Element): string => {
        const labelled = el.getAttribute("aria-labelledby");
        if (labelled) return labelled.split(/\s+/).map(id => el.ownerDocument.getElementById(id)?.textContent ?? "").join(" ").trim();
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          const forLabel = el.id ? el.ownerDocument.querySelector(`label[for="${el.id}"]`)?.textContent : "";
          return (forLabel ?? "").trim();
        }
        return (el.textContent ?? "").trim();
      };
      const audit = (tag: string, root: Element) => {
        if (root.querySelector("[aria-label]")) problems.push(`${tag}: uses forbidden aria-label`);
        for (const el of root.querySelectorAll('button, input, [role="treegrid"], [role="dialog"]')) {
          if (el.closest("[hidden]")) continue;
          const name = accessibleName(el);
          if (!name) problems.push(`${tag}: unnamed ${el.className || el.tagName}`);
        }
        for (const el of root.querySelectorAll('[aria-disabled="true"]')) {
          const by = el.getAttribute("aria-describedby") ?? "";
          const why = by.split(/\s+/).map(id => el.ownerDocument.getElementById(id)?.textContent ?? "").join(" ").trim();
          if (!why) problems.push(`${tag}: disabled control without reason`);
        }
      };
      const snapshot = (root: Element) => {
        const names = [...root.querySelectorAll('button, label, h2, [role="columnheader"], .orbit-tree-table-empty, .orbit-text-field-problem, .orbit-dialog-news')].map(el => (el.textContent ?? "").trim()).filter(Boolean);
        return names.join("|");
      };
      for (const { declaration, examples } of orbit.stock) {
        let changedForPart = false;
        for (let index = 0; index < examples.length; index += 1) {
          const example = examples[index]!;
          orbit.speak("zh");
          const mounted = orbit.stand(`audit-${declaration.id}-${index}`, (ground, life) => example.draw(ground, life), "width:600px;height:400px");
          await frame();
          const box = document.querySelector(`#audit-${declaration.id}-${index}`)!;
          if (example.press) { box.querySelector("button")?.click(); await frame(); }
          const scope = example.press ? (document.querySelector(".orbit-layer") ?? box) : box;
          audit(`${declaration.id}#${index}(zh)`, scope);
          const zh = snapshot(scope);
          orbit.speak("en");
          await frame();
          const scopeEn = example.press ? (document.querySelector(".orbit-layer") ?? box) : box;
          audit(`${declaration.id}#${index}(en)`, scopeEn);
          const en = snapshot(scopeEn);
          if (zh && en && zh !== en) changedForPart = true;
          mounted.end();
          box.remove();
          await frame();
        }
        if (!changedForPart) problems.push(`${declaration.id}: switching language did not change rendered text`);
      }
      orbit.speak("zh");
      return problems;
    });
    assert.deepEqual(check, []);
  } },
  { name: "mount takes kernel (screen, stay) for views, dialogs and settings parts, updates by subscription, and ends with its module", async run({ screen }) {
    const result = await screen.run(async () => {
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done, 20)));
      const makeSurfaceHost = (id: string) => {
        const el = orbit.box(id, "width:600px;height:320px");
        const screenStop = new AbortController(), moduleStop = new AbortController();
        const staySignal = AbortSignal.any([screenStop.signal, moduleStop.signal]);
        const titles: string[] = [];
        let activeSubs = 0, allowed = true, settingValue = false;
        const rowListeners = new Set<(rows: readonly { id: string; parent: null; title: string }[]) => void>();
        const settingListeners = new Set<() => void>();
        const rightsListeners = new Set<() => void>();
        const leavingCbs: (() => void)[] = [];
        const screenObj = {
          el, signal: screenStop.signal, input: { id }, host: orbit.host,
          title: (words: string) => { titles.push(words); },
          close: () => { screenStop.abort(); },
          pressed: () => undefined,
        };
        const stayObj = {
          signal: staySignal,
          leaving: (cb: () => void | Promise<void>) => { leavingCbs.push(() => { void cb(); }); },
          setting: <T>(of: { readonly normal: T }) => (typeof of.normal === "boolean" ? settingValue : of.normal) as T,
          live: <R>(_of: unknown, _q: unknown, show: (rows: readonly R[], change: unknown) => void) => {
            activeSubs += 1;
            const push = (rows: readonly { id: string; parent: null; title: string }[]) => show(rows as readonly R[], {});
            rowListeners.add(push);
            return () => { activeSubs -= 1; rowListeners.delete(push); };
          },
          settings: (_of: readonly unknown[], show: () => void) => {
            activeSubs += 1;
            settingListeners.add(show);
            return () => { activeSubs -= 1; settingListeners.delete(show); };
          },
          rights: (show: () => void) => {
            activeSubs += 1;
            rightsListeners.add(show);
            return () => { activeSubs -= 1; rightsListeners.delete(show); };
          },
          items: <Item>(_of: unknown, show: (items: readonly Item[]) => void) => {
            activeSubs += 1;
            show([] as readonly Item[]);
            return () => { activeSubs -= 1; };
          },
          may: (_op: string, _input?: unknown) => allowed ? { yes: true as const } : { yes: false as const, says: ["需要权限", "Permission needed"] as const },
        };
        return {
          el, screenObj, stayObj, screenStop, moduleStop, titles,
          activeSubs: () => activeSubs,
          pushRows: (rows: readonly { id: string; parent: null; title: string }[]) => { for (const fn of rowListeners) fn(rows); },
          setSetting: (v: boolean) => { settingValue = v; for (const fn of settingListeners) fn(); },
          setAllowed: (v: boolean) => { allowed = v; for (const fn of rightsListeners) fn(); },
          stopModule: () => { for (const cb of leavingCbs.splice(0)) cb(); moduleStop.abort(); },
        };
      };

      const drawn: string[] = [];
      const view = makeSurfaceHost("kernel-view");
      const showRead = { id: "later.show-read", normal: false };
      orbit.mount(view.screenObj, view.stayObj, surface => {
        surface.title(["稍后阅读", "Read later"]);
        const rows = surface.live<{ id: string; parent: null; title: string }>("entries", {});
        const showAll = surface.setting(showRead);
        const columns = [{ id: "title", name: ["标题", "Title"] as const, width: 240, draw: (r: { id: string; title: string }) => { drawn.push(r.id); return r.title; } }];
        return () => orbit.treeTable({
          label: ["清单", "List"], empty: ["空", "Empty"], place: "kernel-view",
          rows: rows.value.filter(r => showAll.value || r.id !== "r2"),
          id: r => r.id, parent: r => r.parent, columns,
        });
      });
      const r1 = { id: "r1", parent: null, title: "Alpha" }, r2 = { id: "r2", parent: null, title: "Beta" }, r2Next = { id: "r2", parent: null, title: "Beta 2" };
      view.pushRows([r1, r2]);
      await frame();
      const firstRows = [...view.el.querySelectorAll<HTMLElement>("[data-id]")].map(n => n.dataset.id);
      drawn.length = 0;
      view.pushRows([r1, r2Next]);
      view.setSetting(true);
      await frame();
      const afterSetting = [...view.el.querySelectorAll<HTMLElement>("[data-id]")].map(n => n.dataset.id);
      drawn.length = 0;
      view.pushRows([{ id: "r1", parent: null, title: "Alpha 2" }, r2Next]);
      await frame();
      const drawnOnEdit = [...drawn];
      orbit.speak("en");
      await frame();
      const titles = [...view.titles];
      view.stopModule();
      const afterViewStop = [view.el.querySelectorAll(".orbit, orbit-root").length, view.activeSubs()];

      const dialog = makeSurfaceHost("kernel-dialog");
      orbit.mount(orbit.host, dialog.screenObj, dialog.stayObj, surface => () => {
        const perm = surface.may("act") as { yes: boolean; says?: readonly [string, string] };
        return orbit.h(orbit.IconButton, { icon: "check", label: ["提交", "Submit"], words: "shown", blocked: perm.yes ? undefined : perm.says, onPress: () => {} });
      });
      await frame();
      const beforeDeny = dialog.el.querySelector("button")!.getAttribute("aria-disabled");
      dialog.setAllowed(false);
      await frame();
      const afterDeny = dialog.el.querySelector("button")!.getAttribute("aria-disabled");
      dialog.screenStop.abort();
      const afterDialogClose = [dialog.el.querySelectorAll(".orbit, orbit-root").length, dialog.activeSubs()];

      const settings = makeSurfaceHost("kernel-settings");
      const mode = { id: "later.mode", normal: false };
      orbit.mount(orbit.host, settings.screenObj, settings.stayObj, surface => {
        const enabled = surface.setting(mode);
        const parts = surface.items<{ id: string }>("settings.extra");
        return () => orbit.h(orbit.IconButton, { icon: "check", label: enabled.value ? ["已启用", "Enabled"] : ["未启用", "Disabled"], words: "shown", pressed: enabled.value, onPress: () => { parts.peek(); } });
      });
      await frame();
      const beforeSetting = settings.el.querySelector("button")!.textContent;
      settings.setSetting(true);
      await frame();
      const afterSettingsToggle = settings.el.querySelector("button")!.textContent;
      settings.stopModule();
      const afterSettingsStop = [settings.el.querySelectorAll(".orbit, orbit-root").length, settings.activeSubs()];

      const aborted = makeSurfaceHost("kernel-aborted");
      aborted.moduleStop.abort();
      let ran = 0;
      orbit.mount(aborted.screenObj, aborted.stayObj, () => { ran += 1; return null; });
      const abortedState = [ran, aborted.el.childElementCount, aborted.activeSubs()];

      orbit.speak("zh");
      return { firstRows, afterSetting, drawnOnEdit, titles, afterViewStop, beforeDeny, afterDeny, afterDialogClose, beforeSetting, afterSettingsToggle, afterSettingsStop, abortedState };
    });
    assert.deepEqual(result.firstRows, ["r1"]);
    assert.deepEqual(result.afterSetting, ["r1", "r2"]);
    assert.deepEqual(result.drawnOnEdit, ["r1"]);
    assert.deepEqual(result.titles, ["稍后阅读", "Read later"]);
    assert.deepEqual(result.afterViewStop, [0, 0]);
    assert.deepEqual([result.beforeDeny, result.afterDeny], [null, "true"]);
    assert.deepEqual(result.afterDialogClose, [0, 0]);
    assert.deepEqual([result.beforeSetting, result.afterSettingsToggle], ["Disabled", "Enabled"]);
    assert.deepEqual(result.afterSettingsStop, [0, 0]);
    assert.deepEqual(result.abortedState, [0, 0, 0]);
  } },
  { name: "on a system that is too old one plain sentence stands there, nothing is drawn and nothing is written", async run({ screen }) {
    const shown = await screen.run(async () => {
      const real = CSS.supports, drawn = { times: 0 }, rest = () => new Promise(done => setTimeout(done));
      CSS.supports = ((...asked: string[]) => !asked.join().includes("color-mix") && real.call(CSS, ...asked as [string])) as typeof CSS.supports;
      try {
        orbit.stand("old", () => { drawn.times += 1; return null; });
        const root = document.querySelector("#old orbit-root")!, first = root.textContent;
        orbit.speak("en");
        await rest();
        return { first, second: root.textContent, inside: root.childElementCount, times: drawn.times, kept: orbit.kept.has("draft:old") };
      } finally { CSS.supports = real; }
    });
    assert.deepEqual([shown.inside, shown.times, shown.kept], [0, 0, false]);
    assert.match(shown.first!, /^这台设备的系统太旧.*iOS 16\.2.*没有任何改动。$/);
    assert.match(shown.second!, /^The system of this device is too old.*iOS 16\.2.*not been touched\.$/);
  } },
  { name: "after fifty times open and closed the engine holds nothing more, for every example", async run({ screen }) {
    const once = () => screen.run(async () => {
      const gallery = orbit.openGallery(orbit.host, orbit.box("all", "width:800px"));
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      await frame();
      for (const shelf of gallery.shelves) if (shelf.example.press && shelf.part === "dialog") { shelf.element.querySelector("button")!.click(); await frame(); document.querySelector<HTMLElement>(".orbit-dialog-head .orbit-icon-button:last-of-type")!.click(); await frame(); }
      gallery.end();
      orbit.clear();
    });
    assert.deepEqual(await remains(screen, once), []);
  } },
];
