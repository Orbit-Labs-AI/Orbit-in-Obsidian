import assert from "node:assert/strict";
import { approaches, remains, names } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import { openIt, view } from "./dialog.ts";

declare const orbit: Bench;

const large = ["list", "table", "columns", "page"];
const groups = 3;
const FIFTY: readonly { readonly name: string; readonly parts: readonly string[]; readonly half: 0 | 1 | null; readonly rest?: number | true }[] = [
  ...large.map(id => ({ name: `at rest, ${id}`, parts: [id], half: null, rest: true as const })),
  ...Array.from({ length: groups }, (_, rest) => ({ name: `at rest, other parts ${rest + 1} of ${groups}`, parts: [], half: null, rest })),
  { name: "dialogs, one half", parts: ["dialog"], half: 0 },
  { name: "dialogs, the other half", parts: ["dialog"], half: 1 },
  { name: "menus, one half", parts: ["menu"], half: 0 },
  { name: "menus, the other half", parts: ["menu"], half: 1 },
  { name: "slips", parts: ["popover", "tooltip", "button", "unfolding-action"], half: null },
  { name: "fields that open a list", parts: ["picker", "date-field"], half: null },
  { name: "choosing people and linking notes", parts: ["people", "notes"], half: null },
  { name: "questions and messages", parts: ["confirm", "toast", "foot-line"], half: null },
  { name: "states that offer a way on", parts: ["empty-state", "failed-state"], half: null },
];

export const parts: readonly Proof[] = [
  { name: "settings distinguish sections, regular row names and wrapping explanations", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("levels", () => orbit.createElement("div", { class: "orbit-settings orbit-settings-plain" },
        orbit.createElement("div", { class: "setting-item-heading" }, orbit.createElement("div", { class: "setting-item-name" }, "Agent")),
        orbit.h(orbit.SettingPart, { title: ["回答与费用", "Answers and spending"] }),
        orbit.h(orbit.SettingRow, {
          name: ["回答详略程度", "Answer length"],
          what: ["设置 AlphainO 回答问题时的默认篇幅。可以选择按需、简短或详细。提问时如果指定了回答长度，AlphainO 将按照本次提问的要求回答。", "Set the default length of AlphainO’s answers. A request for a specific length takes precedence."],
        })), "width:280px;--font-text-size:16px");
    });
    const levels = await screen.run(() => {
      const style = (part: string) => getComputedStyle(document.querySelector("#levels ." + part)!);
      const type = (part: string) => {
        const { fontSize, lineHeight, fontWeight } = style(part);
        return [Math.round(parseFloat(fontSize) * 2) / 2, Math.round(parseFloat(lineHeight)), Number(fontWeight)];
      };
      const space = (part: string) => [style(part).paddingTop, style(part).paddingBottom];
      return {
        heading: type("setting-item-name"), part: type("orbit-setting-part-title"), row: type("orbit-setting-row-name"), detail: type("orbit-setting-row-what"),
        native: space("setting-item-heading"), dynamic: space("orbit-setting-part"),
        quiet: style("orbit-setting-row-what").color !== style("orbit-setting-row-name").color,
        wraps: document.querySelector("#levels .orbit-setting-row-what")!.getBoundingClientRect().height > 19,
      };
    });
    assert.deepEqual(levels, {
      heading: [14, 20, 600], part: [14, 20, 600], row: [14, 20, 400], detail: [12.5, 19, 400],
      native: ["32px", "8px"], dynamic: ["32px", "8px"], quiet: true, wraps: true,
    });
  }},
  { name: "priority is legible by shape in forty rows and agent marks match the four registered brand drawings", async run({ screen }) {
    await screen.run(() => {
      const levels = ["none", "low", "medium", "high", "urgent"] as const;
      orbit.stand("priorities", () => Array.from({ length: 40 }, (_, index) =>
        orbit.createElement("div", { class: "sample" }, orbit.h(orbit.PriorityMark, { priority: levels[index % levels.length]!, words: "hidden" }), "Item " + index)));
      orbit.stand("signs", () => [
        orbit.h(orbit.PersonMark, { kind: "agent", name: "AlphainO" }),
        orbit.h(orbit.StateMark, { state: "running" }),
        ...["orbit-mark", "orbit-agent", "orbit-link-card", "orbit-heatmap"].map(name => orbit.h(orbit.Button, { label: [name, name], icon: name, onPress: () => {} })),
      ]);
    });
    await screen.rest(40);
    const seen = await screen.run(() => {
      const rows = [...document.querySelectorAll("#priorities .sample")];
      const drawings = [...document.querySelectorAll("#signs svg")].map(svg => svg.querySelector("g")?.outerHTML);
      return {
        shapes: rows.map(el => el.querySelector(".orbit-priority-mark") ? (el.querySelector("svg path")?.localName ?? el.querySelectorAll("svg rect").length) : null),
        words: rows.slice(1, 5).map(el => el.querySelector("[data-unseen]")?.textContent),
        colors: rows.slice(1, 5).map(el => getComputedStyle(el.querySelector(".orbit-priority-mark")!).color),
        icons: drawings.length, distinct: new Set(drawings.filter(Boolean)).size, agent: drawings[0] === drawings[3] && drawings[1] === drawings[3],
      };
    });
    assert.deepEqual(seen.shapes, Array.from({ length: 40 }, (_, i) => [null, 1, 2, 3, "path"][i % 5]));
    assert.deepEqual(seen.words, ["低", "中", "高", "紧急"]);
    assert.equal(new Set(seen.colors.slice(0, 3)).size, 1);
    assert.notEqual(seen.colors[2], seen.colors[3]);
    assert.deepEqual([seen.icons, seen.distinct, seen.agent], [6, 4, true]);
  } },
  { name: "the Close label leaves the Move control reachable", async run({ screen }) {
    await screen.run(view);
    await screen.run(() => orbit.speak("en"));
    await openIt(screen);
    assert.deepEqual((await approaches(screen, ".orbit-dialog-head")).filter(one => one.moved.length || one.covered.length || one.under.length || one.words !== one.name), []);
  } },
  { name: "in the head of a real dialog no name covers its title, short or long", async run({ screen }) {
    const found: unknown[] = [];
    for (const title of ["Unify measurements in all species pages", "Task"]) for (const width of [1100, 760]) {
      await screen.size(width, 700);
      await screen.run((title: string) => {
        orbit.speak("en");
        orbit.stand("title", () => null);
        orbit.openDialog(orbit.grounds.get("title")!, orbit.lives.get("title")!, { key: "test:title", title: [title, title], start: {}, draw: () => null });
      }, title);
      await screen.rest(120);
      for (const index of [0, 1]) {
        await screen.move(await screen.at(".orbit-dialog-head button", index));
        await screen.rest(560);
        const { names: shown, over } = await names(screen, ".orbit-dialog-head");
        if (over.length || shown.join() !== await screen.run((index: number) => document.querySelectorAll(".orbit-dialog-head .orbit-unfolding-action-words")[index]!.textContent, index)) found.push({ title, width, shown, over });
      }
      await screen.move({ x: 1, y: 1 });
      await screen.run(() => { orbit.clear(); });
      await screen.rest(300);
    }
    assert.deepEqual(found, []);
  } },
  { name: "a broken component leaves its siblings in the same mount usable", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("siblings", () => [
        orbit.h(orbit.UnfoldingAction, { icon: "link", label: ["链接", "Link"], onPress: () => {} }),
        orbit.h(orbit.broken.throwing, {}),
      ]);
    });
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["broken while drawing"]);
    assert.equal(await screen.run(() => document.querySelector("#siblings .orbit-unfolding-action")?.textContent), "链接");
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
  { name: "a button does its work once however often it is pressed, says that it is busy, and tells why it cannot be used", async run({ screen }) {
    await screen.run(() => {
      Object.assign(window, { pressed: 0 });
      orbit.stand("once", () => [
        orbit.createElement(orbit.UnfoldingAction, { icon: "check", label: ["保存", "Save"], words: "shown", onPress: () => { (window as unknown as { pressed: number }).pressed += 1; return new Promise<void>(done => { Object.assign(window, { done }); }); } }),
        orbit.createElement(orbit.UnfoldingAction, { icon: "archive", label: ["归档", "Archive"], words: "shown", blocked: ["还有任务没有完成", "Tasks are open"], onPress: () => { (window as unknown as { pressed: number }).pressed += 100; } }),
      ], "padding:40px");
    });
    const at = await screen.at(".orbit-unfolding-action");
    await screen.click(at); await screen.click(at); await screen.click(at);
    assert.deepEqual(await screen.run(() => [(window as unknown as { pressed: number }).pressed, document.querySelector(".orbit-unfolding-action")!.getAttribute("aria-busy")]), [1, "true"]);
    await screen.run(() => { (window as unknown as { done(): void }).done(); });
    await screen.rest(30);
    await screen.click(at);
    assert.equal(await screen.run(() => (window as unknown as { pressed: number }).pressed), 2);
    await screen.run(() => { (window as unknown as { done(): void }).done(); });
    await screen.click(await screen.at(".orbit-unfolding-action", 1));
    await screen.move({ x: 2, y: 2 }); await screen.move(await screen.at(".orbit-unfolding-action", 1));
    await screen.rest(550);
    assert.deepEqual(await screen.run(() => [(window as unknown as { pressed: number }).pressed, document.querySelector(".orbit-layer[data-kind=hint]")?.textContent]), [2, "还有任务没有完成"]);
  } },
  { name: "a part that breaks leaves the others, and the language changes everywhere at once", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("whole", () => orbit.createElement(orbit.UnfoldingAction, { icon: "link", label: ["链接", "Link"], words: "shown", onPress: () => {} }));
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
        orbit.h(orbit.UnfoldingAction, { icon: "link", label: ["链接", "Link"], onPress: () => {} }),
        orbit.h(orbit.UnfoldingAction, { icon: "x", label: [blank, blank], onPress: () => {} }),
        orbit.h(orbit.UnfoldingAction, { icon: "x", label: ["删除", "Delete"], blocked: [blank, blank], onPress: () => {} }),
        orbit.h(orbit.UnfoldingAction, { icon: blank, label: ["删除", "Delete"], onPress: () => {} }),
      ]);
    });
    await screen.rest(40);
    const seen = await screen.run(() => ({
      errors: orbit.errors.splice(0),
      working: document.querySelector("#empty-runtime .orbit-unfolding-action")?.textContent,
      broken: document.querySelectorAll("#empty-runtime .orbit-broken").length,
    }));
    assert.equal(seen.working, "链接");
    assert.equal(seen.broken, 3);
    assert.equal(seen.errors.length, 3);
    assert.ok(seen.errors.every(msg => /must not be empty/.test(msg)), JSON.stringify(seen.errors));
  } },
  ...[0, 1, 2, 3].map((part): Proof => ({ name: `every example in stock renders non-empty accessible names, non-empty disabled reasons, and changes text with language, part ${part + 1} of 4`, async run({ screen }) {
    const count = await screen.run(() => orbit.stock.length), check: string[] = [];
    for (let index = part; index < count; index += 4) check.push(...await screen.run(async (at: number) => {
      const problems: string[] = [];
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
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
      const snapshot = (root: Element) => (root.textContent ?? "").replace(/\s+/g, " ").trim();
      for (const { declaration, examples } of orbit.stock.slice(at, at + 1)) {
        let changedForPart = false;
        /** A picture has nothing to say: then it says nothing at all, also to a screen reader. */
        const isPicture = declaration.role === "presentation";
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
          if (isPicture && (zh || en || !box.querySelector(`.orbit-${declaration.id}[aria-hidden="true"]`))) problems.push(`${declaration.id}#${index}: a picture that isn't silent`);
          mounted.end();
          box.remove();
          await frame();
        }
        if (!isPicture && !changedForPart) problems.push(`${declaration.id}: switching language did not change rendered text`);
      }
      orbit.speak("zh");
      return problems;
    }, index));
    assert.deepEqual(check, []);
  } })),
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
        return orbit.h(orbit.UnfoldingAction, { icon: "check", label: ["提交", "Submit"], words: "shown", blocked: perm.yes ? undefined : perm.says, onPress: () => {} });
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
        return () => orbit.h(orbit.UnfoldingAction, { icon: "check", label: enabled.value ? ["已启用", "Enabled"] : ["未启用", "Disabled"], words: "shown", pressed: enabled.value, onPress: () => { parts.peek(); } });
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
  ...FIFTY.map(({ name, parts, half, rest = null }): Proof => ({ name: `after fifty times open and closed the engine holds nothing more, for every example: ${name}`, alone: true, async run({ screen }) {
    const selected = await screen.run((pressed: readonly string[], large: readonly string[], parts: readonly string[], rest: number | true | null, groups: number) => {
      const missing = orbit.stock.filter(({ declaration, examples }) => (declaration.id === "tooltip" || examples.some(({ press }) => press)) && !pressed.includes(declaration.id));
      if (missing.length) throw new Error(`no group opens ${missing.map(({ declaration }) => declaration.id)}`);
      if (typeof rest !== "number") return parts;
      return orbit.stock.map(({ declaration }) => declaration.id).filter(id => !large.includes(id)).filter((_, index) => index % groups === rest);
    }, FIFTY.flatMap(group => group.rest === undefined ? group.parts : []), large, parts, rest, groups);
    assert.ok(selected.length);
    const once = () => screen.run(async (selected: readonly string[], open: boolean, half: number | null) => {
      const gallery = orbit.openGallery(orbit.host, orbit.box("all", "width:800px"), selected);
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      await frame();
      for (const shelf of open ? gallery.shelves : []) if ((shelf.example.press || shelf.part === "tooltip") && (half === null || shelf.index % 2 === half)) {
        shelf.element.querySelector<HTMLElement>("button, [role=button], [role=note]")!.click();
        await frame();
        for (let turn = 0; turn < 3 && document.querySelector(".orbit-layer:not([data-kind=message])"); turn += 1) { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); await frame(); }
      }
      gallery.end();
      orbit.clear();
    }, selected, rest === null, half);
    assert.deepEqual(await remains(screen, once), []);
  } })),
  { name: "Tooltip meets the 44 px touch target on a touch screen without overlapping neighbors", async run({ screen }) {
    await screen.size(360, 760, true);
    await screen.run(() => {
      document.body.style.setProperty("--font-text-size", "20px");
      orbit.stand("tip-touch", () => orbit.createElement("div", { class: "orbit", style: { display: "flex", alignItems: "center", gap: "8px" } },
        orbit.createElement(orbit.Tooltip, { says: ["说明文字", "Explanation text"] }, orbit.createElement(orbit.Chip, { label: ["详情", "Details"] })),
        orbit.createElement(orbit.Chip, { label: ["相邻", "Neighbor"] }),
      ), "width:328px;padding:8px");
    });
    await screen.rest(50);
    const geo = await screen.run(() => {
      const tip = document.querySelector<HTMLElement>("#tip-touch .orbit-tooltip")!;
      const chips = document.querySelectorAll<HTMLElement>("#tip-touch .orbit-chip");
      const tr = tip.getBoundingClientRect(), nr = chips[1]!.getBoundingClientRect();
      return {
        w: Math.round(tr.width),
        h: Math.round(tr.height),
        overlapsNeighbor: tr.right > nr.left + 0.5,
      };
    });
    await screen.run(() => { document.body.style.removeProperty("--font-text-size"); });
    assert.ok(geo.h >= 44 && geo.w >= 44, `Tooltip touch target must be >= 44 px: ${JSON.stringify(geo)}`);
    assert.equal(geo.overlapsNeighbor, false, `Tooltip must not overlap neighbor: ${JSON.stringify(geo)}`);
  } },
  { name: "a card zoomed far out shows its name alone in a readable size instead of an unreadable box", async run({ screen }) {
    await screen.run(() => {
      type Card = { readonly id: string; readonly title: string };
      const positions = new Map([["a", { x: 24, y: 24 }], ["b", { x: 304, y: 24 }], ["c", { x: 24, y: 140 }]]);
      const rows: readonly Card[] = [
        { id: "a", title: "核对 36 张照片的比例尺" },
        { id: "b", title: "Pack the magnetron separately and photograph the serial number" },
        { id: "c", title: "写勺嘴鹬的图注" },
      ];
      const chosen = orbit.state<string | null>(null);
      orbit.stand("plane-far", () => orbit.plane<Card>({
        place: "plane-far", label: ["任务", "Tasks"], rows, facts: [{ id: "due", name: ["日期", "Due"], width: 80, draw: () => ["今天", "Today"] }],
        id: row => row.id, name: row => row.title,
        empty: ["暂无任务", "No tasks"], positions, lines: [], chosen,
        onMove: () => {}, onTidyPreview: () => positions, onTidyCommit: () => {},
      }), "position:relative;width:900px;height:500px;display:flex;flex-direction:column");
    });
    await screen.rest(80);
    const state = () => screen.run(() => {
      const scale = parseFloat(document.querySelector<HTMLElement>("#plane-far .orbit-plane-zoom")!.textContent!) / 100;
      return [...document.querySelectorAll<HTMLElement>("#plane-far .orbit-plane-card")].map(card => {
        const title = card.querySelector<HTMLElement>(".orbit-plane-card-title")!, cs = getComputedStyle(title), box = card.getBoundingClientRect();
        const line = cs.lineHeight === "normal" ? parseFloat(cs.fontSize) * 1.2 : parseFloat(cs.lineHeight);
        return { far: card.hasAttribute("data-far"), facts: card.querySelectorAll(".orbit-plane-card-facts").length, text: title.textContent ?? "", size: parseFloat(cs.fontSize) * scale, line: line * scale, width: box.width, height: box.height, overflow: cs.textOverflow };
      });
    });
    const near = await state();
    assert.ok(near.every(card => !card.far && card.facts === 1 && card.size >= 13), JSON.stringify(near));
    for (let step = 0; step < 6; step += 1) { await screen.click(await screen.at("#plane-far .orbit-plane-tools button", 0)); await screen.rest(40); }
    await screen.rest(120);
    const far = await state();
    assert.ok(far.every(card => card.far && card.facts === 0 && card.text.trim().length > 0 && card.width >= 40 && card.height >= 12), JSON.stringify(far));
    assert.ok(far.every(card => card.size >= 11 && card.line >= 11), "the name stays readable on the screen at the lowest zoom: " + JSON.stringify(far));
    assert.ok(far.some(card => card.overflow === "ellipsis"), "a name longer than its card truncates cleanly");
  } },
];
