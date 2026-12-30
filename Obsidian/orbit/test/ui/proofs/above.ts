import assert from "node:assert/strict";
import { composes, moves } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
type Did = { did: string[] };
const did = (screen: Screen) => screen.run(() => (window as unknown as Did).did.splice(0));
const open = (screen: Screen, selector: string) => screen.run((selector: string) => document.querySelectorAll(`${selector}:not([data-leaving])`).length, selector);
const on = (screen: Screen) => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer:not([data-leaving]) .orbit-menu-line[data-on]")].map(line => line.dataset.line));
const holder = (screen: Screen) => screen.run(() => { const at = document.activeElement as HTMLElement; return at.closest(".orbit-menu") ? "menu" : at.id || at.textContent; });

/** A button with a menu that has a switched-off line, a menu beside and what destroys, and a second button after it. */
const stand = () => {
  const did: string[] = [], does = (what: string) => (from: { at: Element; event: Event }) => { did.push(`${what} at ${from.at.textContent}`); if (!from.event.isTrusted) did.push("not pressed by a person"); };
  Object.assign(window, { did });
  const { createElement: e, Button, menu } = orbit;
  orbit.stand("menus", () => [
    e(Button, { label: ["更多", "More"], onPress: menu([
      { id: "a.open", label: ["打开", "Open"], section: "open", onPress: does("open") },
      { id: "a.copy", label: ["复制", "Copy"], section: "change", blocked: ["没有可以复制的", "Nothing to copy"], onPress: does("copy") },
      { id: "a.export", label: ["导出", "Export"], section: "share", onPress: menu([{ id: "pdf", label: ["版面", "PDF"], onPress: does("pdf") }, { id: "word", label: ["文档", "Word"], onPress: does("word") }]) },
      { id: "a.rename", label: ["改名", "Rename"], onPress: does("rename") },
      { id: "a.drop", label: ["删除", "Delete"], section: "danger", onPress: does("drop") },
    ]) }),
    e(Button, { label: ["后面", "After"], onPress: () => { did.push("after"); } }),
  ], "padding:20px;display:flex;gap:8px;width:300px");
};
const first = "#menus button";

/** The parts whose examples open a layer. */
const ABOVE = { slip: ["menu", "popover", "tooltip"], message: ["toast"], dialog: ["confirm", "dialog"] };
const THEMES = ["default", "minimal", "blue-topaz", "orbit"].flatMap(name => [`${name}-light`, `${name}-dark`]);

/** The strips by which a dialog is stretched reach 4 px over its edge. The dark half of a look has the same fonts and sizes as the light one, so only its first half waits until the layer has found its place again. */
const everywhere = [1440, 1100, 760, 360].flatMap(width => Object.entries(ABOVE).map(([kind, parts]): Proof => ({ name: `every ${kind} is whole, inside the window and easy to read at ${width} px, while the look, the language and the size of the text change around it`, async run({ screen }) {
  await screen.size(width, 700, width === 360);
  const shows = await screen.run((parts: string[]) => orbit.stock.filter(one => parts.includes(one.declaration.id)).flatMap(one => one.examples.map((_, index) => [one.declaration.id, index] as const)), parts);
  const wrong: string[] = [];
  let looked = 0;
  for (const [id, index] of shows) {
    await screen.run((id: string, index: number) => {
      orbit.wear("default-light", "16");
      const example = orbit.stock.find(one => one.declaration.id === id)!.examples[index]!;
      orbit.stand("one", (ground, life) => example.draw(ground, life), "padding:20px");
    }, id, index);
    await screen.run(() => document.querySelector<HTMLElement>("#one button, #one [role=button], #one [role=note]")!.click());
    await screen.rest(200);
    const found = await screen.run(async (THEMES: string[], at: string) => {
      const GRAB = 4, wrong = new Set<string>(), layers = [...document.querySelectorAll<HTMLElement>(".orbit-layer")];
      let looked = 0;
      document.querySelector(".orbit-toast")?.dispatchEvent(new PointerEvent("pointerenter"));
      if (!layers.length) wrong.add("nothing has opened");
      for (const language of ["zh", "en"] as const) for (const size of ["16", "20"]) for (const theme of THEMES) {
        orbit.speak(language);
        orbit.wear(theme, size);
        if (theme.endsWith("light")) await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))));
        for (const layer of layers) {
          const frame = layer.querySelector<HTMLElement>(".orbit-dialog, .orbit-confirm, .orbit-toast") ?? layer, { left, right, top, bottom } = frame.getBoundingClientRect(), say = (what: string) => wrong.add(`${at} ${theme} ${language} ${size}: ${what}`);
          if (!layer.isConnected) { say("it has closed"); continue; }
          if (left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1) say(`outside of the window: ${[left, top, right, bottom].map(Math.round)}`);
          const seen = orbit.faults(frame, { edge: { left: left - GRAB, right: right + GRAB }, page: getComputedStyle(document.body).getPropertyValue("--background-primary"), few: true });
          looked += seen.looked;
          for (const one of seen.wrong) say(one);
        }
        if (document.documentElement.scrollWidth > innerWidth) wrong.add(`${at} ${theme}: the page can be scrolled sideways`);
      }
      orbit.speak("zh");
      return { wrong: [...wrong], looked };
    }, THEMES, `${id} ${index}`);
    wrong.push(...found.wrong);
    looked += found.looked;
    await screen.run(() => { orbit.clear(); });
  }
  assert.deepEqual(wrong.slice(0, 20), []);
  assert.ok(looked > 500);
} })));

export const above: readonly Proof[] = [
  ...everywhere,
  { name: "a menu goes by keyboard: it opens on its first line, wraps, skips to a letter, does the chosen thing once and gives the focus back", async run({ screen }) {
    await screen.run(stand);
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await on(screen), await holder(screen)], [["a.open"], "menu"]);
    const seen: unknown[] = [];
    for (const key of ["ArrowUp", "ArrowDown", "End", "Home", "ArrowDown", "r"]) { await screen.key(key); seen.push((await on(screen))[0]); }
    assert.deepEqual(seen, ["a.drop", "a.open", "a.drop", "a.open", "a.copy", "a.rename"]);
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await did(screen), await open(screen, ".orbit-layer"), await holder(screen)], [["rename at 更多"], 0, "更多"]);
    await screen.key("ArrowDown");
    await screen.rest(40);
    assert.deepEqual(await on(screen), ["a.open"], "the arrow down opens it too");
    await screen.key("Escape");
  } },
  { name: "no layer moves while it opens for people who asked for no movement, and each does without that wish", async run({ screen }) {
    const found: unknown[] = [];
    for (const [id, index] of [["menu", 0], ["popover", 0], ["tooltip", 0], ["toast", 1]] as const) {
      await screen.run((id: string, index: number) => { const example = orbit.stock.find(one => one.declaration.id === id)!.examples[index]!; orbit.stand("one", (ground, life) => example.draw(ground, life), "padding:20px"); }, id, index);
      const press = () => screen.run(() => { document.querySelector<HTMLElement>("#one button, #one [role=note]")!.click(); }), layers = () => screen.run(() => document.getAnimations().filter(animation => (animation as CSSAnimation).animationName === "orbit-come").length);
      const still = await moves(screen, press);
      await screen.run(() => { orbit.clear(); });
      await screen.run((id: string, index: number) => { const example = orbit.stock.find(one => one.declaration.id === id)!.examples[index]!; orbit.stand("one", (ground, life) => example.draw(ground, life), "padding:20px"); }, id, index);
      await press();
      found.push([id, still, await layers() > 0]);
      await screen.run(() => { orbit.clear(); });
    }
    assert.deepEqual(found, ["menu", "popover", "tooltip", "toast"].map(id => [id, [], true]));
  } },
  { name: "a menu beside a line ends with what the line offers: blocked, gone or replaced, however the menu hears of it", async run({ screen }) {
    type Offer = { offer: { value: string }; plain: string; ran: string[] };
    await screen.run(() => {
      const offer = orbit.state("both"), ran: string[] = [], { createElement: e, Button, menu } = orbit;
      const own = Object.assign(window, { offer, plain: "both", ran }) as unknown as Offer;
      const deep = (now: () => string) => menu(() => now() === "gone" ? [] : [{ id: "edit", label: ["编辑", "Edit"], blocked: now() === "blocked" ? ["只读", "Read-only"] : undefined, onPress: menu([{ id: "more", label: ["更多", "More"], onPress: menu([{ id: now() === "other" ? "other" : "change", label: ["改", "Change"], onPress: () => { ran.push(now()); } }]) }]) }]);
      orbit.stand("view", () => [e(Button, { key: "live", label: ["会通知", "Tells"], onPress: deep(() => offer.value) }), e(Button, { key: "plain", label: ["不通知", "Silent"], onPress: deep(() => own.plain) })], "padding:20px");
      orbit.stand("shut", () => e(Button, { label: ["选项", "Choices"], blocked: offer.value === "blocked" ? ["只读", "Read-only"] : undefined, onPress: menu([{ id: "change", label: ["改", "Change"], onPress: () => { ran.push("shut"); } }]) }), "padding:20px");
    });
    const menus = () => screen.run(() => document.querySelectorAll(".orbit-layer[data-kind=menu]").length), ran = () => screen.run(() => (window as unknown as Offer).ran.splice(0));
    const turn = (kind: "live" | "plain", to: string) => screen.run((kind: string, to: string) => { const own = window as unknown as Offer; if (kind === "live") own.offer.value = to; else own.plain = to; }, kind, to);
    for (const [index, kind] of (["live", "plain"] as const).entries()) for (const to of ["blocked", "gone", "other"]) {
      await turn(kind, "both");
      await screen.run((index: number) => { document.querySelectorAll<HTMLElement>("#view button")[index]!.focus(); }, index);
      for (const key of ["Enter", "ArrowRight", "ArrowRight"]) { await screen.key(key); await screen.rest(30); }
      assert.equal(await menus(), 3);
      await turn(kind, to);
      await screen.rest(30);
      if (kind === "live") assert.equal(await menus(), to === "other" ? 3 : 1, to);
      await screen.key("Enter");
      await screen.rest(30);
      assert.deepEqual(await ran(), [], `${kind}, ${to}`);
      if (to === "blocked") assert.deepEqual([await menus(), await screen.run(() => document.querySelector(".orbit-menu-note")?.textContent)], [1, "只读"], "the line says why");
      while (await menus()) await screen.key("Escape");
    }
    await turn("live", "both");
    await screen.click(await screen.at("#shut button"));
    await turn("live", "blocked");
    await screen.rest(30);
    assert.equal(await menus(), 0, "the menu of a button that is blocked meanwhile");
  } },
  { name: "an open menu shows and runs only what its button offers now, by key, mouse and finger, and closes when the button offers none", async run({ screen }) {
    type Offer = { offer: { value: string }; ran: string[] };
    type Press = Extract<Parameters<typeof orbit.menu>[0], readonly unknown[]>[number]["onPress"];
    const lines = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind=menu]:not([data-leaving])")].map(menu => [...menu.querySelectorAll<HTMLElement>("[data-line]")].map(line => line.dataset.line)));
    const turn = async (to: string) => { await screen.run((to: string) => { (window as unknown as Offer).offer.value = to; }, to); await screen.rest(40); }, ran = () => screen.run(() => (window as unknown as Offer).ran.splice(0));
    for (const how of ["key", "mouse", "finger"] as const) {
      await screen.size(how === "finger" ? 360 : 1100, 740, how === "finger");
      await screen.run(() => {
        orbit.clear();
        const offer = orbit.state("edit"), ran: string[] = [], { createElement: e, Button, menu } = orbit, act = (id: string, label: string) => ({ id, label: [label, id] as const, onPress: () => { ran.push(id); } });
        Object.assign(window, { offer, ran });
        const offers: Record<string, () => Press> = {
          edit: () => menu(() => [act("rename", "改名"), { id: "more", label: ["更多", "More"], onPress: menu([act("archive", "归档")]) }]),
          read: () => menu([act("copy", "复制")], { label: ["只读的命令", "Read-only commands"] }),
          look: () => menu([act("copy", "复制"), { id: "more", label: ["更多", "More"], onPress: menu([act("print", "打印")]) }]),
          act: () => () => { ran.push("act"); },
        };
        orbit.stand("view", () => offer.value === "gone" ? null : e(Button, { label: ["选项", "Choices"], blocked: offer.value === "blocked" ? ["只读", "Read-only"] : undefined, onPress: (offers[offer.value] ?? offers.edit!)() }), "padding:20px");
      });
      const press = async (selector: string) => {
        if (how === "key") await screen.key("Enter");
        else if (how === "mouse") await screen.click(await screen.at(selector));
        else { await screen.touch("touchStart", await screen.at(selector)); await screen.touch("touchEnd"); }
        await screen.rest(60);
      };
      const open = async () => {
        await turn("edit");
        if (how === "key") await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); });
        await press("#view button");
        if (how === "key") await screen.key("ArrowDown");
        await press("[data-line=more]");
        assert.deepEqual(await lines(), [["rename", "more"], ["archive"]], how);
      };
      await open();
      await turn("read");
      assert.deepEqual([await lines(), await screen.run(() => { const list = document.querySelector(".orbit-menu-list")!; return document.getElementById(list.getAttribute("aria-labelledby")!)!.textContent; })], [[["copy"]], "只读的命令"], how);
      if (how === "key") await screen.key("ArrowDown");
      await press("[data-line=copy]");
      assert.deepEqual([await ran(), await lines()], [["copy"], []], how);
      await open();
      await turn("look");
      assert.deepEqual(await lines(), [["copy", "more"], ["print"]], how);
      if (how === "key") await screen.key("ArrowDown");
      await press("[data-line=print]");
      assert.deepEqual([await ran(), await lines()], [["print"], []], how);
      for (const to of ["act", "blocked", "gone"]) { await open(); await turn(to); assert.deepEqual([await lines(), await ran()], [[], []], `${how}, ${to}`); }
    }
  } },
  { name: "a line that cannot be used says why in the menu and leaves it open", async run({ screen }) {
    await screen.run(stand);
    await screen.click(await screen.at(first));
    assert.deepEqual(await on(screen), [], "a pointer has chosen nothing yet");
    const line = "[data-line='a.copy']";
    await screen.click(await screen.at(line));
    await screen.key("Enter");
    assert.deepEqual([await did(screen), await open(screen, ".orbit-menu"), await screen.run((line: string) => document.querySelector(line)!.textContent, line)], [[], 1, "复制没有可以复制的"]);
    await screen.key("Escape");
  } },
  { name: "a menu beside a line opens and closes with the arrows, Escape takes one at a time, a choice closes them all", async run({ screen }) {
    await screen.run(stand);
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.key("e");
    await screen.key("ArrowRight");
    await screen.rest(40);
    assert.deepEqual([await open(screen, ".orbit-menu"), await on(screen)], [2, ["a.export", "pdf"]]);
    await screen.key("ArrowLeft");
    assert.deepEqual([await open(screen, ".orbit-menu"), await on(screen), await holder(screen)], [1, ["a.export"], "menu"]);
    await screen.key("Enter");
    await screen.key("Escape");
    assert.equal(await open(screen, ".orbit-menu"), 1);
    await screen.key("ArrowRight");
    await screen.key("ArrowDown");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await did(screen), await open(screen, ".orbit-menu"), await holder(screen)], [["word at 更多"], 0, "更多"]);
  } },
  { name: "a pointer may cross other lines on its way into the menu beside, and one that rests on another line closes it", async run({ screen }) {
    await screen.run(stand);
    await screen.click(await screen.at(first));
    const exporting = await screen.at("[data-line='a.export']"), rename = await screen.at("[data-line='a.rename']");
    await screen.move(exporting);
    await screen.rest(320);
    assert.equal(await open(screen, ".orbit-menu"), 2, "resting on the line has opened it");
    await screen.move(rename);
    await screen.move(await screen.at("[data-line=word]"));
    await screen.rest(320);
    assert.deepEqual([await open(screen, ".orbit-menu"), await on(screen)], [2, ["a.export", "word"]]);
    await screen.move(rename);
    await screen.rest(320);
    assert.deepEqual([await open(screen, ".orbit-menu"), await on(screen)], [1, ["a.rename"]]);
    await screen.key("Escape");
  } },
  { name: "Tab leaves a menu for what comes after its button, and a second press on the button closes it", async run({ screen }) {
    await screen.run(stand);
    const state = () => screen.run((first: string) => { const at = document.querySelector(first)!; return [at.getAttribute("aria-haspopup"), at.getAttribute("aria-expanded")]; }, first);
    assert.deepEqual(await state(), ["menu", "false"]);
    await screen.click(await screen.at(first));
    assert.deepEqual(await state(), ["menu", "true"]);
    await screen.key("Tab");
    await screen.rest(40);
    assert.deepEqual([await open(screen, ".orbit-menu"), await holder(screen), await state()], [0, "后面", ["menu", "false"]]);
    await screen.click(await screen.at(first));
    await screen.click(await screen.at(first));
    await screen.rest(40);
    assert.equal(await open(screen, ".orbit-menu"), 0);
  } },
  { name: "what is chosen keeps its sign and has its check at the end, and the arrows go through the two columns of the other pages by what one sees", async run({ screen }) {
    await screen.run(() => {
      const chosen = orbit.state("today"), view = (id: string, icon: string) => ({ id: `v.${id}`, icon, label: [id, id] as const, section: "open" as const, current: chosen.value === id, onPress: () => { chosen.value = id; } });
      const place = (id: string, icon: string) => ({ id: `p.${id}`, icon, label: [id, id] as const, section: "places" as const, onPress: () => {} });
      orbit.stand("chosen", () => orbit.createElement(orbit.Button, { label: ["看板", "Board"], onPress: orbit.menu(() => [view("today", "sun"), view("all", "layers"), ...["calendar", "decisions", "messages", "activity", "sync"].map(id => place(id, "calendar"))]) }), "padding:20px");
    });
    const look = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].slice(0, 2).map(line => {
      const { left, right } = line.getBoundingClientRect(), check = line.querySelector(".orbit-menu-check .orbit-icon")?.getBoundingClientRect();
      return [Boolean(line.querySelector(".orbit-menu-sign .orbit-icon")), line.getAttribute("aria-current"), check ? check.right > right - 12 && check.left > left + 60 : false];
    }));
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await look(), [[true, "page", true], [true, null, false]]);
    const walked: unknown[] = [];
    for (const key of ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp"]) { await screen.key(key); walked.push((await on(screen))[0]); }
    assert.deepEqual(walked, ["v.all", "p.calendar", "p.decisions", "p.activity", "p.sync", "p.messages", "p.sync", "v.today", "p.sync", "p.messages", "p.calendar", "v.all", "v.today"]);
    await screen.key("ArrowLeft");
    assert.deepEqual(await on(screen), ["v.today"], "one column has nothing at its side");
    await screen.key("Escape");
  } },
  { name: "a menu of switches stays open and shows at once what has changed", async run({ screen }) {
    await screen.run(() => { const shown = orbit.state(false); orbit.stand("switches", () => orbit.createElement(orbit.Button, { label: ["列", "Columns"], onPress: orbit.menu(() => [{ id: "due", label: ["截止", "Due"], checked: shown.value, onPress: () => { shown.value = !shown.peek(); } }]) }), "padding:20px"); });
    await screen.click(await screen.at("#switches button"));
    const checked = () => screen.run(() => document.querySelector(".orbit-menu-line")!.getAttribute("aria-checked"));
    const before = await checked();
    await screen.click(await screen.at(".orbit-menu-line"));
    await screen.rest(30);
    assert.deepEqual([before, await checked()], ["false", "true"]);
    await screen.key("Escape");
  } },
  { name: "a long menu is searched while an input method composes, keeps its place and size, and says when nothing is found", async run({ screen }) {
    await screen.run(() => {
      const did: string[] = [];
      Object.assign(window, { did });
      orbit.stand("many", () => orbit.createElement(orbit.Button, { label: ["打开项目", "Open a project"], onPress: orbit.menu(["崇明东滩", "潮沟地图", "志愿者手册", "年度计数", "观鸟小屋", "湿地学校", "环志站", "数据整理", "展览"].map((name, index) => ({ id: `p${index}`, label: [name, `Project ${index}`] as const, onPress: () => { did.push(name); } }))) }), "padding:20px");
    });
    await screen.click(await screen.at("#many button"));
    const size = () => screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-layer")!.getBoundingClientRect(); return [left, top, width, height].map(Math.round); });
    const before = await size();
    await screen.type("shidi");
    await screen.rest(40);
    assert.deepEqual([await open(screen, ".orbit-menu-line"), await screen.run(() => document.querySelector(".orbit-menu-nothing")?.textContent), await size()], [0, "没有匹配的命令", before]);
    await screen.run(() => { document.querySelector<HTMLInputElement>(".orbit-menu-search")!.select(); });
    await screen.type("学校");
    await screen.rest(40);
    assert.deepEqual([await on(screen), await size()], [["p5"], before], "the first that is found is the one that Enter takes");
    await screen.key("Home");
    assert.deepEqual([await on(screen), await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-menu-search")!.selectionStart)], [["p5"], 0], "Home belongs to the text");
    await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 });
    assert.deepEqual([await did(screen), await open(screen, ".orbit-menu")], [[], 1], "the Enter of the input method takes nothing");
    assert.deepEqual(await composes(screen, ".orbit-menu-search", ".orbit-menu"), []);
  } },
  { name: "a popover begins in its first field, is called by its title, and Tab past its last stop goes on in the page", async run({ screen }) {
    await screen.run(() => {
      const text = orbit.state(""), { createElement: e, Button, TextField, popover } = orbit;
      orbit.stand("pops", () => [
        e(Button, { label: ["筛选", "Filter"], onPress: popover({ title: ["筛选任务", "Filter the tasks"], draw: close => [e(TextField, { label: ["标题", "Title"], value: text }), e(Button, { label: ["用上", "Apply"], onPress: close })] }) }),
        e(Button, { label: ["后面", "After"], onPress: () => {} }),
      ], "padding:20px;display:flex;gap:8px");
    });
    const button = "#pops button", focused = () => screen.run(() => { const at = document.activeElement as HTMLElement; return at.closest(".orbit-popover") ? `in it: ${at.tagName}` : at.textContent; });
    await screen.click(await screen.at(button));
    await screen.rest(40);
    assert.deepEqual([await focused(), await screen.run(() => { const layer = document.querySelector(".orbit-layer")!; return [layer.getAttribute("role"), document.getElementById(layer.getAttribute("aria-labelledby")!)!.textContent]; })], ["in it: INPUT", ["dialog", "筛选任务"]]);
    await screen.key("Tab");
    await screen.key("Tab");
    assert.equal(await focused(), "in it: BUTTON", "the way to close it is its last stop");
    await screen.key("Tab");
    await screen.rest(40);
    assert.deepEqual([await open(screen, ".orbit-popover"), await focused()], [0, "后面"]);
    await screen.click(await screen.at(button));
    await screen.key("Shift+Tab");
    await screen.rest(40);
    assert.deepEqual([await open(screen, ".orbit-popover"), await focused()], [0, "筛选"]);
    await screen.click(await screen.at(button));
    await screen.click(await screen.at(".orbit-popover .orbit-button"));
    await screen.rest(40);
    assert.equal(await open(screen, ".orbit-popover"), 0, "the drawing can close it");
  } },
  { name: "a popover does not call the keyboard of a phone by itself", async run({ screen }) {
    await screen.size(390, 700, true);
    await screen.run(() => { const text = orbit.state(""); orbit.stand("pops", () => orbit.createElement(orbit.Button, { label: ["筛选", "Filter"], onPress: orbit.popover({ title: ["筛选任务", "Filter the tasks"], draw: () => orbit.createElement(orbit.TextField, { label: ["标题", "Title"], value: text }) }) }), "padding:20px"); });
    const at = await screen.at("#pops button");
    await screen.touch("touchStart", at);
    await screen.touch("touchEnd");
    await screen.rest(80);
    assert.deepEqual([await open(screen, ".orbit-popover"), await screen.run(() => document.activeElement!.tagName)], [1, "DIV"]);
    await screen.key("Escape");
  } },
  { name: "a hint stays while the pointer is on it, takes no press from what lies below, and Escape hides it but not the popover around", async run({ screen }) {
    await screen.run(() => {
      const did: string[] = [], { createElement: e, Button, Chip, Tooltip, popover } = orbit;
      Object.assign(window, { did });
      const words = () => [e(Tooltip, { says: ["有 3 项任务还没有预计用时，没有算进来。", "3 tasks have no estimate yet."] }, e(Chip, { label: ["约 46 小时", "about 46 hours"] })), e(Button, { label: ["下面的按钮", "Below"], onPress: () => { did.push("below"); } })];
      orbit.stand("hints", () => e(Button, { label: ["用时", "Hours"], onPress: popover({ title: ["用时", "Hours"], draw: words }) }), "padding:20px");
    });
    await screen.click(await screen.at("#hints button"));
    await screen.rest(200);
    const at = await screen.at(".orbit-tooltip"), below = await screen.at(".orbit-popover .orbit-button"), hint = "[data-kind=hint]";
    await screen.move(at);
    await screen.rest(500);
    assert.equal(await open(screen, hint), 1);
    const clear = await screen.run(() => { const own = document.querySelector(".orbit-tooltip")!.getBoundingClientRect(), its = document.querySelector("[data-kind=hint]")!.getBoundingClientRect(); return its.top >= own.bottom || its.bottom <= own.top; });
    assert.equal(clear, true, "it never covers what it explains");
    await screen.move({ x: at.x, y: at.y + 18 });
    await screen.move(below);
    await screen.rest(300);
    assert.equal(await open(screen, hint), 1, "the pointer is on the hint");
    await screen.click(below);
    assert.deepEqual(await did(screen), ["below"]);
    await screen.move({ x: 700, y: 500 });
    await screen.rest(200);
    assert.equal(await open(screen, hint), 0);
    await screen.key("Shift+Tab");
    await screen.rest(60);
    assert.equal(await open(screen, hint), 1, "the keyboard shows it at once");
    await screen.key("Escape");
    await screen.rest(200);
    assert.deepEqual([await open(screen, hint), await open(screen, ".orbit-popover")], [0, 1]);
    await screen.key("Escape");
  } },
  { name: "a finger learns why something cannot be used: a tap shows the reason, and it stays until the next one", async run({ screen }) {
    await screen.size(390, 700, true);
    await screen.run(() => { const { createElement: e, Button, Chip, Tooltip } = orbit; orbit.stand("taps", () => [e(Button, { label: ["全部归档", "Archive all"], blocked: ["还有 3 个任务没有完成", "3 tasks are not done yet"], onPress: () => {} }), e(Tooltip, { says: ["没有算进来", "Not counted"] }, e(Chip, { label: ["约 46 小时", "about 46 hours"] }))], "padding:20px;display:grid;gap:120px;justify-items:start"); });
    const tap = async (at: { x: number; y: number }) => { await screen.touch("touchStart", at); await screen.touch("touchEnd"); await screen.rest(600); };
    const says = () => screen.run(() => document.querySelector("[data-kind=hint]:not([data-leaving])")?.textContent ?? null), seen: unknown[] = [];
    for (const at of [await screen.at("#taps button"), await screen.at(".orbit-tooltip"), { x: 200, y: 600 }]) { await tap(at); seen.push(await says()); }
    assert.deepEqual(seen, ["还有 3 个任务没有完成", "没有算进来", null]);
  } },
  { name: "a menu inside a popover inside a dialog: Escape closes the uppermost, and the focus goes back each time to what opened it", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Button, menu, popover } = orbit;
      orbit.stand("deep", (ground, life) => e(Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "deep:1", title: ["深处", "Deep"], start: {}, draw: () => e(Button, { label: ["浮卡", "Popover"], onPress: popover({ title: ["筛选", "Filter"], draw: () => e(Button, { label: ["菜单", "Menu"], onPress: menu([{ id: "one", label: ["第一行", "First"], onPress: () => {} }]) }) }) }) }); } }), "padding:20px");
    });
    await screen.key("Tab");
    for (let step = 0; step < 3; step += 1) { await screen.key("Enter"); await screen.rest(60); }
    const now = async () => [await open(screen, ".orbit-dialog"), await open(screen, ".orbit-popover"), await open(screen, ".orbit-menu"), await holder(screen)];
    assert.deepEqual(await now(), [1, 1, 1, "menu"]);
    const seen: unknown[] = [];
    for (let step = 0; step < 3; step += 1) { await screen.key("Escape"); await screen.rest(300); seen.push(await now()); }
    assert.deepEqual(seen, [[1, 1, 0, "菜单"], [1, 0, 0, "浮卡"], [0, 0, 0, "弹窗"]]);
  } },
  { name: "a guide card in a small dialog never covers its target or the next act, and stands at the foot of the window where there is no room", async run({ screen }) {
    await screen.size(1280, 800);
    await screen.run(() => { orbit.stand("guide", () => orbit.createElement("button", { label: ["起点", "Start"], onPress: () => {} }), "padding:20px"); });
    const dialogWith = (id: string, top: number, height: number) => screen.run((id: string, top: number, height: number) => {
      const layer = document.createElement("div");
      layer.className = "orbit orbit-layer";
      layer.dataset.kind = "dialog";
      layer.style.cssText = "inset:0;pointer-events:none";
      layer.id = id;
      const dialog = document.createElement("section");
      dialog.className = "orbit-dialog";
      dialog.style.cssText = `position:absolute;left:320px;top:${top}px;width:640px;height:${height}px;background:white;border:1px solid #ccc;pointer-events:auto`;
      const add = (name: string, text: string, css: string) => { const button = document.createElement("button"); button.id = name; button.textContent = text; button.style.cssText = css; dialog.append(button); };
      add(id + "-target", "整理秋季观鸟记录", "position:absolute;left:24px;top:20px;width:220px;height:32px");
      add(id + "-act", "待处理", top === 210 ? "position:absolute;left:24px;top:64px;width:180px;height:36px" : "position:absolute;left:420px;top:20px;width:120px;height:32px");
      if (id === "small") add(id + "-comments", "评论", "position:absolute;left:24px;top:214px;width:592px;height:36px");
      add(id + "-close", "关闭", "position:absolute;right:12px;top:12px;width:32px;height:32px");
      layer.append(dialog);
      document.body.append(layer);
    }, id, top, height);
    const guideAt = (id: string) => screen.run((id: string) => {
      const ground = orbit.grounds.get("guide")!;
      const handle = orbit.popover({ title: ["标题", "Title"], stays: true, quiet: true, side: "below", align: "start", draw: () => [orbit.createElement("div", { style: { width: "360px", height: "48px" } }, "说明"), orbit.createElement(orbit.Button, { label: ["下一步", "Next"], tone: "main", onPress: () => {} })] })({ at: document.getElementById(id + "-target")!, ground, life: ground.host.life });
      (window as unknown as { __guide: { close(): void } | null }).__guide = handle;
    }, id);
    const measure = (id: string) => screen.run((id: string) => {
      const card = document.querySelector<HTMLElement>('.orbit-layer[data-kind="popover"]')!.getBoundingClientRect();
      const ids = [id + "-target", id + "-act", id + "-comments", id + "-close"];
      return {
        card: { left: card.left, top: card.top, right: card.right, bottom: card.bottom },
        clear: ids.every(name => { const element = document.getElementById(name); if (!element) return true; const rect = element.getBoundingClientRect(); return !(card.left < rect.right && card.right > rect.left && card.top < rect.bottom && card.bottom > rect.top); }),
        docked: Math.abs(card.bottom - (innerHeight - 8)) <= 2,
        target: document.getElementById(id + "-target")!.getBoundingClientRect().bottom,
      };
    }, id);
    await dialogWith("small", 210, 274);
    await guideAt("small");
    await screen.rest(120);
    const small = await measure("small");
    assert.equal(small.clear, true, `the card in a small dialog covers nothing it explains or the next act: ${JSON.stringify(small)}`);
    assert.equal(small.docked, true, `with no room inside the dialog it stands at the foot of the window: ${JSON.stringify(small)}`);
    await screen.run(() => { (window as unknown as { __guide: { close(): void } | null }).__guide?.close(); document.getElementById("small")!.remove(); });
    await screen.rest(120);
    await dialogWith("roomy", 180, 400);
    await guideAt("roomy");
    await screen.rest(120);
    const roomy = await measure("roomy");
    assert.equal(roomy.clear, true, `the card in a roomy dialog covers nothing it explains: ${JSON.stringify(roomy)}`);
    assert.equal(roomy.docked, false, `with room beside or below the target it stays there: ${JSON.stringify(roomy)}`);
    assert.ok(Math.abs(roomy.card.top - (roomy.target + 4)) <= 2, `it stands below its target: ${JSON.stringify(roomy)}`);
    await screen.run(() => { (window as unknown as { __guide: { close(): void } | null }).__guide?.close(); document.getElementById("roomy")!.remove(); });
    await screen.rest(80);
  } },
];
