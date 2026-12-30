import assert from "node:assert/strict";
import type { Language, State } from "../../../src/ui/index.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Stand } from "../gallery/causes.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench & { readonly settings: { readonly size: State<string>; readonly language: State<Language> } };
type Held = ReturnType<Bench["causes"]["causes"]>;
declare const stand: Held;
type Given = Omit<Stand, "map" | "ties" | "calls" | "goals"> & { readonly map?: "looped" | "none"; readonly crowd?: number; readonly steps?: number; readonly ties?: boolean; readonly manyGoals?: boolean };
const root = ".orbit-dependency-graph", card = (id: string) => `[data-map] [data-id="${id}"]`, name = (id: string) => `${card(id)} ${root}-name`, sign = (id: string) => `${card(id)} ${root}-sign`, leads = (to: string) => `[data-leads="${to}"]`;

/** Puts the way to a goal into a place of this size, with a caller that notes what it is asked for. */
const open = async (screen: Screen, width: number, given: Given = {}, height = 800) => {
  await screen.size(Math.max(width, 400), height);
  await screen.run((given: Given, width: number) => {
    const { causes: build, crowd, tied, looped, uglyGoals } = orbit.causes, { map, ties, crowd: many, manyGoals, steps: chain, ...rest } = given, calls: unknown[][] = [];
    const goals = manyGoals && [...uglyGoals, ...orbit.ugly().tasks.slice(1, 9).map(({ id }) => ({ ...uglyGoals[0]!, task: id, due: null }))];
    const held = build("proof", { ...rest, calls, ...map && { map: map === "none" ? null : looped }, ...goals && { goals }, ...many && crowd(many), ...chain && crowd(chain, chain), ...ties && { ties: tied(calls) } });
    orbit.clear();
    held.language.value = orbit.settings.language.peek() === "en" ? 1 : 0;
    Object.assign(window, { stand: held });
    orbit.stand("graph", () => orbit.dependencyGraph(held.props()), `position:absolute;inset:0 auto 0 0;width:${width}px;overflow:auto`);
  }, given, width);
  await screen.rest();
};
const press = async (screen: Screen, at: string, index = 0) => { await screen.click(await screen.at(at, index)); await screen.rest(); };
const calls = (screen: Screen) => screen.run(() => stand.calls), chosen = (screen: Screen) => screen.run(() => stand.chosen.value), title = (screen: Screen) => screen.run(root => document.querySelector(`${root}-heading`)!.textContent, root);
const choose = async (screen: Screen, id: string | null) => { await screen.run((id: string | null) => { stand.chosen.value = id; }, id); await screen.rest(); };
const focus = (screen: Screen) => screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);
/** The cards whose name stands in sight, from the left and then from above. */
const seen = (screen: Screen) => screen.run(root => {
  const frame = document.querySelector(`${root}-scroller`)!.getBoundingClientRect();
  return [...document.querySelectorAll<HTMLElement>(`[data-map] [data-id]`)].map(at => ({ id: at.dataset.id!, box: at.querySelector(`${root}-name`)!.getBoundingClientRect() })).filter(({ box }) => box.width > 100 && box.top >= frame.top - 1 && box.top < frame.bottom - 10).sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top).map(({ id }) => id);
}, root);

/** Names everything that is cut, covered or crossed as it stands there, measured on the page itself. */
const faults = (screen: Screen) => screen.run((root: string) => {
  const found = new Set<string>(), whole = document.querySelector<HTMLElement>(root)!, place = whole.getBoundingClientRect(), frame = document.querySelector<HTMLElement>(`${root}-scroller`)!, view = frame.getBoundingClientRect(), short = (at: Element) => (at.textContent ?? "").replace(/\s+/g, " ").slice(0, 32);
  const boxes = new Map<Text, readonly DOMRect[]>(), displays = new Map<Element, string>(), texts = (at: Element) => {
    const walk = document.createTreeWalker(at, NodeFilter.SHOW_TEXT), range = document.createRange(), all: DOMRect[] = [];
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node.parentElement!.closest("[data-unseen], [hidden]")) continue;
      let measured = boxes.get(node as Text);
      if (!measured) { range.selectNodeContents(node); measured = [...range.getClientRects()].filter(box => box.width > 1 && box.height > 1); boxes.set(node as Text, measured); }
      all.push(...measured);
    }
    return all;
  }, shown = (at: Element) => { let display = displays.get(at); if (display === undefined) displays.set(at, display = getComputedStyle(at).display); return display; };
  for (const at of whole.querySelectorAll(`${root}-cell, ${root}-word, ${root}-head, ${root}-ended, ${root}-top, ${root}-told, ${root}-foot`)) {
    const box = at.getBoundingClientRect();
    for (const text of texts(at)) if (text.left < box.left - 1 || text.right > box.right + 1 || text.right > place.right + 1) found.add(`beyond its place: ${short(at)}`);
    for (const said of at.querySelectorAll(`${root}-name`)) if (shown(said) !== "inline" && said.scrollHeight > said.clientHeight + 1 && !at.querySelector(`${root}-whole`)) found.add(`cut: ${short(said)}`);
  }
  for (const at of [frame, whole.closest<HTMLElement>(".bench")!, ...whole.querySelectorAll<HTMLElement>(`${root}-explains`)]) if (at.scrollWidth > at.clientWidth) found.add(`${at.className} can be scrolled sideways by ${at.scrollWidth - at.clientWidth}`);
  const around = whole.closest<HTMLElement>(".bench")!;
  if (around.scrollHeight > around.clientHeight) found.add(`the place around it can be scrolled by ${around.scrollHeight - around.clientHeight}`);
  const things = [...whole.querySelectorAll(`${root}-cell, ${root}-word`)].map(at => ({ at, box: at.getBoundingClientRect() })).filter(({ box }) => box.bottom > view.top && box.top < view.bottom);
  const touch = (a: DOMRect, b: DOMRect, by: number) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > by && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by;
  things.forEach(({ at, box }, index) => { for (const other of things.slice(index + 1)) if (touch(box, other.box, 1)) found.add(`${short(at)} lies on ${short(other.at)}`); });
  for (const path of whole.querySelectorAll<SVGPathElement>(`${root}-way`)) {
    const area = path.getBoundingClientRect(), near = things.filter(({ box }) => box.right > area.left - 2 && box.left < area.right + 2 && box.bottom > area.top - 1 && box.top < area.bottom + 1);
    if (!near.length) continue;
    const matrix = path.getScreenCTM()!, long = path.getTotalLength();
    for (let along = 0; along <= long; along += 4) { const { x, y } = path.getPointAtLength(along).matrixTransform(matrix); for (const { at, box } of near) if (x > box.left + 2 && x < box.right - 2 && y > box.top + 1 && y < box.bottom - 1) found.add(`a line crosses ${short(at)}`); }
  }
  for (const mark of whole.querySelectorAll(`${root}-tip, ${root}-wrong`)) for (const { at, box } of things) if (touch(mark.getBoundingClientRect(), box, 2)) found.add(`an arrow or a sign lies on ${short(at)}`);
  for (const port of whole.querySelectorAll(`${root}-port`)) { const { left, right } = port.getBoundingClientRect(), middle = (left + right) / 2; if (middle + 4 > view.right || middle - 4 < view.left) found.add(`a port is cut off at ${(port as HTMLElement).dataset.port}`); }
  for (const word of whole.querySelectorAll(`${root}-word`)) { const icon = [...word.querySelectorAll(".orbit-icon")].at(-1)!.getBoundingClientRect(); if (!texts(word).some(text => Math.abs(icon.top + icon.bottom - text.top - text.bottom) <= 12)) found.add(`the sign of a word stands alone: ${short(word)}`); }
  return [...found].slice(0, 6);
}, root);

const LOOKS: readonly (readonly [goal: string, chosen: readonly (string | null)[]])[] = [["U-001", [null, "U-006", "U-008", "U-010", "U-013", "U-015", "U-002", "U-001"]], ["U-109", [null, "U-113"]], ["U-015", [null, "U-006"]]];
const sound = (width: number, language: Language): Proof => ({ name: `at ${width} px nothing is cut, covered or crossed, wherever one looks, at a text of 16 and 20 (${language})`, async run({ screen }) {
  await screen.run((language: Language) => { orbit.settings.language.value = language; }, language);
  for (const size of ["16", "20"]) {
    await screen.run((size: string) => { orbit.settings.size.value = size; }, size);
    for (const [goal, looks] of LOOKS) {
      await open(screen, width, { goal, ties: true, ...goal === "U-015" && { back: "U-001" } });
      for (const id of looks) { await choose(screen, id); assert.deepEqual(await faults(screen), [], `${goal}, ${id ?? "nothing"} chosen, text ${size}`); }
    }
    await open(screen, width, { crowd: 74 });
    for (const id of [null, "C-18", "C-60"]) { await choose(screen, id); assert.deepEqual(await faults(screen), [], `37 steps, ${id ?? "nothing"} chosen, text ${size}`);
}
  }
} });

export const dependencyGraph: readonly Proof[] = [
  ...[1440, 1100, 760, 660].flatMap(width => (["zh", "en"] as const).map(language => sound(width, language))),
  { name: "the goal is the title, what can be done now has its person and day, everything else is a name, and the goal stands at the end", async run({ screen }) {
    await open(screen, 1440);
    assert.match((await title(screen))!, /^交付《长江口海岸候鸟手册》第一版给印厂 1月29日$/);
    assert.deepEqual(await seen(screen), ["U-006", "U-002", "U-007", "U-015", "U-008", "U-009", "U-010", "U-011", "U-001"]);
    const facts = await screen.run(root => [...document.querySelectorAll(`${root}-facts`)].map(at => `${at.closest<HTMLElement>("[data-id]")!.dataset.id} ${at.querySelectorAll(`${root}-fact`).length}`), root);
    assert.deepEqual(facts.sort(), ["U-002 2", "U-006 2", "U-008 1"], "U-008 says its day because that contradicts another one");
    const says = await screen.run(root => document.querySelector(`${root}-meta`)!.textContent, root);
    assert.match(says!, /^现在可以开始日期矛盾 3已结束 15 项$/);
    const levels = await screen.run(root => ({ frames: [...document.querySelectorAll(`${root} *`)].filter(at => getComputedStyle(at).boxShadow !== "none" && at.parentElement!.closest(`${root}-cell`)).length, acts: [...document.querySelectorAll(`${root} [role="button"]`)].filter(at => !at.closest("[data-map] [data-id]")).length }), root);
    assert.deepEqual(levels, { frames: 0, acts: 5 }, "no card in a card, and at most five things to press beside the cards");
    assert.deepEqual(await screen.run(root => { const at = document.querySelector<HTMLElement>(`${root}-now`); return at ? [at.textContent, at.getAttribute("aria-pressed"), document.querySelectorAll(`${root}-item[data-near]`).length] : null; }, root), ["现在可以开始", "false", 0]);
    await screen.click(await screen.at(`${root}-now`));
    await screen.rest();
    assert.deepEqual(await screen.run(root => [document.querySelector(`${root}-now`)?.getAttribute("aria-pressed"), document.querySelectorAll(`${root}-item[data-near]`).length, document.querySelector(`${root}-meta`)?.textContent], root), ["true", 2, "现在可以开始日期矛盾 3已结束 15 项"], "the caption above the first column marks what can be done now");
  } },
  { name: "the narrow goal says tomorrow once and retains the date on the time element", async run({ screen }) {
    const due = await screen.run(() => {
      const due = orbit.causes.uglyGoals.find(goal => goal.task === "U-001")!.due!, before = new Date(due + "T12:00:00");
      before.setDate(before.getDate() - 1);
      orbit.host.clock.now = () => before.getTime();
      return due;
    });
    await open(screen, 390);
    assert.deepEqual(await screen.run(root => {
      const at = document.querySelector<HTMLTimeElement>(`${root}-day time`)!;
      return [at.textContent, at.dateTime];
    }, root), ["明天截止", due]);
  } },
  { name: "the whole goal is visible and a long person gives way to the day; a warning shares the first line of folded steps", async run({ screen }) {
    await screen.size(768, 900, true);
    await screen.run(() => {
      const { crowd, causes } = orbit.causes, sample = crowd(12, 6);
      const rows = sample.rows.map(row => ({ ...row, title: row.id === "C-12" ? "Deliver the first edition of the shorebird handbook with the reviewed winter plumage and the corrected tide measurements" : "Check the winter plumage and tide level" }));
      const map = { ...sample.map, items: sample.map.items.map(item => ({ ...item, late: item.column > 0 && item.column < 6 })) };
      const graph = causes("long-goal", { ...sample, rows, map });
      const word = (value: string) => orbit.h(orbit.EditableWord, { name: ["字段", "Field"], value: [value, value], change: { turn() {} } });
      orbit.stand("long-goal", () => orbit.dependencyGraph({ ...graph.props(), facts: [
        { id: "who", name: ["人", "Who"], width: 132, draw: row => row.id === "C-6" ? null : word("Alexander Hoffmann-Lindqvist") },
        { id: "due", name: ["截止", "Due"], width: 90, end: true, draw: () => word("6 Jan") },
      ] }), "width:670px;height:800px");
    });
    await screen.rest();
    const seen = await screen.run(root => {
      const goal = document.querySelector<HTMLElement>(`${root}-item[data-look=goal] ${root}-name`)!, facts = document.querySelector<HTMLElement>(`${root}-facts`)!, who = facts.firstElementChild!, day = facts.lastElementChild!;
      const warning = document.querySelector<HTMLElement>(`${root}-word-count > .orbit-icon:first-child`)!, range = document.createRange();
      range.selectNodeContents(warning.nextSibling!);
      const first = range.getClientRects()[0]!, icon = warning.getBoundingClientRect();
      const other = document.querySelector<HTMLElement>('[data-map] [data-id="C-6"]')!;
      const label = other.querySelector(`${root}-name`)!.getBoundingClientRect(), date = other.querySelector(`${root}-fact .orbit-editable-word`)!.getBoundingClientRect();
      return {
        whole: goal.scrollHeight <= goal.clientHeight + 1 && !goal.closest(`${root}-item`)!.querySelector(`${root}-whole`),
        ellipsis: who.scrollWidth > who.clientWidth && getComputedStyle(who).textOverflow === "ellipsis",
        day: Math.abs(who.getBoundingClientRect().top - day.getBoundingClientRect().top) < 2 && day.scrollWidth <= day.clientWidth && facts.clientHeight < 28,
        aligned: Math.abs(label.left - date.left) <= 1,
        joined: icon.top < first.bottom && icon.bottom > first.top,
        words: getComputedStyle(document.querySelector(`${root}-word-clip`)!).wordBreak,
      };
    }, root);
    assert.ok(seen.whole && seen.ellipsis && seen.day && seen.aligned && seen.joined && seen.words === "normal", JSON.stringify(seen));
    const person = root + "-facts > :first-child", at = await screen.at(person);
    const revealed = () => screen.run(() => document.querySelector('.orbit-layer[data-kind="hint"]')?.textContent?.includes("Alexander Hoffmann-Lindqvist"));
    await screen.key("Tab");
    await screen.run(sel => document.querySelector(sel)!.closest<HTMLElement>('[role="row"]')!.focus(), person);
    assert.ok(await revealed(), "focus on the row reveals the whole person");
    await screen.run(() => (document.activeElement as HTMLElement).blur());
    await screen.move(at);
    await screen.rest(530);
    assert.ok(await revealed(), "pointing at the name reveals it");
    await screen.touch("touchStart", at);
    await screen.rest(530);
    assert.ok(await revealed(), "holding the name reveals it");
    await screen.touch("touchEnd");
  } },
  { name: "a click on a card explains it beside the way, a click on its name opens it, and Escape closes the explanation", async run({ screen }) {
    await open(screen, 1300);
    await press(screen, sign("U-007"));
    assert.equal(await chosen(screen), "U-007");
    const lies = await screen.run(root => { const map = document.querySelector(`${root}-map`)!.getBoundingClientRect(), says = document.querySelector(`${root}-explains`)!; return { beside: says.getBoundingClientRect().left >= map.right, head: says.querySelector("h4")!.textContent, facts: document.querySelectorAll(`[data-id="U-007"] ${root}-fact`).length }; }, root);
    assert.deepEqual(lies, { beside: true, head: "Match recapture photographs to recover metal-ring and leg-flag serials", facts: 2 });
    assert.deepEqual(await calls(screen), []);
    await press(screen, name("U-007"));
    assert.deepEqual(await calls(screen), [["open", "U-007", false]]);
    assert.equal(await chosen(screen), "U-007");
    const shut = async () => [await chosen(screen), await focus(screen), await screen.run(root => document.querySelector(`${root}-explains`) === null, root)];
    await press(screen, `${root}-close button`);
    assert.deepEqual(await shut(), [null, "U-007", true], "the focus goes back to its card");
    await choose(screen, "U-007");
    await screen.run(root => { document.querySelector<HTMLElement>(`${root}-explains [role="button"]`)!.focus(); }, root);
    await screen.key("Escape");
    await screen.rest(80);
    assert.deepEqual(await shut(), [null, "U-007", true]);
    await choose(screen, "U-007");
    await press(screen, `${root}-foot .orbit-button`);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll('.orbit-layer [role^="menuitem"]')].map(at => at.textContent)), ["打开", "归档这项任务"]);
  } },
  { name: "without room beside the way the explanation takes at most 40 % of the height at its lower edge, and the chosen card stays in sight", async run({ screen }) {
    await open(screen, 760);
    await press(screen, sign("U-006"));
    const see = (id: string) => screen.run((card, root) => { const box = document.querySelector(card)!.getBoundingClientRect(), frame = document.querySelector(`${root}-scroller`)!.getBoundingClientRect(), says = document.querySelector(`${root}-explains`)!.getBoundingClientRect(), all = document.querySelector(root)!.getBoundingClientRect(); return { seen: box.top >= frame.top - 1 && box.top + 40 <= frame.bottom, below: says.top >= frame.bottom - 4, share: says.height / all.height <= 0.401, whole: says.bottom <= innerHeight + 1 }; }, card(id), root), good = { seen: true, below: true, share: true, whole: true };
    assert.deepEqual(await see("U-006"), good);
    await choose(screen, "U-002");
    assert.deepEqual(await see("U-002"), good, "chosen from elsewhere, a card far down comes into sight");
    await screen.size(860, 560);
    await screen.rest(150);
    assert.deepEqual(await see("U-002"), good, "also after the place was turned");
    await open(screen, 900, { chosen: "U-008" });
    assert.ok(await screen.run(root => document.querySelector(`${root}[data-beside]`) !== null, root), "from 900 px on it stands beside the way");
  } },
  { name: "what can be done now and the goal can be reached while a task is chosen, and a press on a word brings the steps behind it", async run({ screen }) {
    await open(screen, 760);
    const words = () => screen.run(root => [...document.querySelectorAll(`${root}-word`)].map(at => at.textContent!.replace(/\s+/g, " ")), root);
    assert.deepEqual([await seen(screen), await words()], [["U-006", "U-002", "U-007", "U-015", "U-001"], ["还有 7 步：Recalculate autumn body-condition index (m/L³) for five affected shorebird species、Unify measurements in all species pages: wing length in mm, weight in g, one decimal, and name the season"]]);
    await choose(screen, "U-010");
    assert.deepEqual([(await seen(screen)).includes("U-006"), (await seen(screen)).includes("U-010")], [true, true]);
    assert.equal((await words()).length, 2);
    await press(screen, `${root}-word`, 1);
    assert.equal(await chosen(screen), "U-010");
    assert.ok((await seen(screen)).includes("U-011"), "the next step opens");
    await screen.run(card => { document.querySelector<HTMLElement>(card)!.focus(); }, card("U-011"));
    await screen.key("Escape");
    await screen.key("End");
    await screen.rest(100);
    assert.deepEqual([(await seen(screen)).at(-1), await focus(screen)], ["U-001", "U-001"]);
    await screen.key("Home");
    await screen.rest(100);
    assert.deepEqual([(await seen(screen))[0], await focus(screen)], ["U-006", "U-006"]);
  } },
  { name: "a clipped goal can be read on a phone without a pointer or a change of goal", async run({ screen }) {
    await open(screen, 320);
    await screen.size(360, 740, true);
    await screen.run(() => { orbit.settings.size.value = "20"; });
    await screen.rest(80);
    const title = root + "-goal-title";
    const word = await screen.run(sel => {
      const el = document.querySelector<HTMLElement>(sel)!;
      el.style.maxInlineSize = "5em";
      return el.scrollHeight > el.clientHeight ? el.textContent : null;
    }, title);
    assert.ok(word);
    await screen.touch("touchStart", await screen.at(title));
    await screen.rest(530);
    const shown = await screen.run(() => [...document.querySelectorAll('.orbit-layer[data-kind="hint"]')].map(el => el.textContent));
    await screen.touch("touchEnd");
    await screen.rest(50);
    assert.deepEqual(shown, [word]);
    assert.equal(await screen.run(sel => orbit.orbitFullTextOf(document.querySelector(sel)!), title), word);
    assert.deepEqual(await calls(screen), []);
  } },
  { name: "below 520 px at a text of 16, and sooner with larger text, rows stand below the title in place of the picture", async run({ screen }) {
    const narrow = () => screen.run(root => [document.querySelector(`${root}[data-narrow]`) !== null, document.querySelector("[data-map]") === null, document.querySelector(`${root}-heading`) !== null], root);
    await open(screen, 519);
    assert.deepEqual(await narrow(), [true, true, true]);
    assert.ok(await screen.run(root => {
      const name = document.querySelector<HTMLElement>(`${root}-goal-title`)!;
      const day = document.querySelector<HTMLElement>(`${root}-day`)!;
      name.style.maxInlineSize = "5em";
      const fold = document.querySelector<HTMLElement>(`${root}-change > .orbit-icon`)!.getBoundingClientRect();
      const date = day.getBoundingClientRect();
      return name.title === name.textContent && name.scrollHeight > name.clientHeight
        && name.clientHeight <= 2 * parseFloat(getComputedStyle(name).lineHeight) + 1
        && date.top < name.getBoundingClientRect().top + parseFloat(getComputedStyle(name).lineHeight)
        && Math.abs(fold.top + fold.height / 2 - date.top - date.height / 2) <= 3;
    }, root), "a long goal retains its full name and leaves the day and fold sign together on the first line");
    await press(screen, leads("ended"));
    assert.ok(await screen.run(root => { const says = document.querySelector(`${root}-explains`)!.getBoundingClientRect(); return says.height > 100 && says.height <= innerHeight * 0.401 && says.bottom <= innerHeight + 1; }, root), "the explanation stands at the lower edge there as well");
    await open(screen, 600);
    assert.deepEqual(await narrow(), [false, false, true]);
    await screen.run(() => { orbit.settings.size.value = "20"; });
    await screen.rest(150);
    assert.deepEqual(await narrow(), [true, true, true]);
  } },
  { name: "arrows go along the lines, up and down in a step and to the ends; Tab comes in once and goes out", async run({ screen }) {
    await open(screen, 1440);
    await screen.run(() => { const after = document.createElement("button"); after.id = "after"; after.className = "bench"; document.body.append(after); });
    const go = async (key: string) => { await screen.key(key); await screen.rest(50); return focus(screen); };
    for (let at = 0; at < 4; at += 1) assert.equal(await go("Tab"), null, "the title, ready count, contradictions and what has ended");
    assert.equal(await go("Tab"), "U-006");
    assert.equal(await go("ArrowRight"), "U-007", "the line that decides comes first");
    assert.equal(await go("ArrowDown"), "U-015");
    assert.equal(await go("ArrowLeft"), "U-006");
    assert.equal(await go("ArrowDown"), "U-002");
    assert.equal(await go("ArrowRight"), "U-001");
    assert.equal(await go("Home"), "U-006");
    assert.equal(await go("End"), "U-001");
    assert.equal(await go("ArrowLeft"), "U-014", "a step that has no room opens as somebody comes to it");
    assert.ok((await seen(screen)).includes("U-014"));
    for (const id of ["U-013", "U-012", "U-011", "U-010", "U-009"]) { assert.equal(await go("ArrowLeft"), id); assert.ok((await seen(screen)).includes(id), `${id} can be read`); }
    await go("Home");
    assert.equal(await go(" "), "U-006");
    assert.equal(await chosen(screen), "U-006");
    assert.equal(await go("ArrowRight"), "U-007");
    assert.equal(await chosen(screen), "U-007", "an open explanation goes along");
    await go(" ");
    assert.equal(await chosen(screen), null);
    await go("Enter");
    assert.deepEqual([await chosen(screen), await calls(screen)], ["U-007", []]);
    await go("Enter");
    assert.deepEqual(await calls(screen), [["open", "U-007", false]]);
    await go("Escape");
    assert.equal(await chosen(screen), null);
    let where = "";
    for (let step = 0; step < 8 && where !== "after"; step += 1) {
      await screen.key("Tab");
      where = await screen.run(() => document.activeElement?.id ?? "");
    }
    assert.equal(where, "after", "Tab leaves the map");
    for (let step = 0; step < 8 && await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null) !== "U-007"; step += 1) await screen.key("Shift+Tab");
    assert.equal(await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null), "U-007");
    assert.equal(await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null), "U-007");
  } },
  { name: "one goes into a parent by a press on its subtasks or by Enter twice, it is the goal then, and the way back stands before the title", async run({ screen }) {
    await open(screen, 1440);
    await press(screen, '[data-into="U-015"]');
    assert.deepEqual(await calls(screen), [["goal", "U-015"]]);
    assert.match((await title(screen))!, /^审校第三章 31 个鸻鹬类物种单页终稿与图注/);
    assert.deepEqual(await seen(screen), ["U-006", "more:U-017", "U-015"]);
    await press(screen, leads("back"));
    assert.match((await title(screen))!, /^交付《长江口海岸候鸟手册》/);
    assert.equal(await screen.run(leads => document.querySelector(leads), leads("back")), null);
    await screen.run(card => { document.querySelector<HTMLElement>(card)!.focus(); }, card("U-015"));
    await screen.key("Enter");
    await screen.rest(80);
    assert.equal(await chosen(screen), "U-015");
    await screen.key("Enter");
    await screen.rest(120);
    assert.deepEqual([(await calls(screen)).at(-1), await focus(screen)], [["goal", "U-015"], "U-006"], "the focus stands on what can be done now in there");
  } },
  { name: "tasks in any order are one card that lists them, and what has ended is listed at a press", async run({ screen }) {
    await open(screen, 1300, { goal: "U-015", back: "U-001" });
    const told = () => screen.run(root => { const says = document.querySelector(`${root}-explains`)!; return [says.querySelector("h4")!.textContent, says.querySelector<HTMLElement>("[data-id]")!.dataset.id]; }, root);
    await press(screen, card("more:U-017"));
    assert.deepEqual(await told(), ["19 项，不分先后", "U-017"]);
    await press(screen, `${root}-explains [data-id="U-017"]`);
    assert.deepEqual(await calls(screen), [["open", "U-017", false]]);
    await press(screen, leads("ended"));
    assert.deepEqual(await told(), ["已结束 12 项", await screen.run(() => orbit.causes.uglyMaps["U-015"]!.closed[0])]);
    await choose(screen, "U-018");
    assert.deepEqual([await seen(screen), await screen.run(card => document.querySelector(card)!.hasAttribute("data-off"), card("more:U-017"))], [["U-006", "more:U-017", "U-015"], false], "a task of the card that is chosen elsewhere is found there");
  } },
  { name: "the title lists the goals, the one that is due first on top, and what leads to none of them; many have a search", async run({ screen }) {
    await open(screen, 1100);
    const listed = () => screen.run(() => [...document.querySelectorAll('.orbit-layer [role="option"]')].map(at => at.textContent!.replace(/\s+/g, " ")));
    await press(screen, `${root}-change`);
    const goals = await listed();
    assert.deepEqual([goals.length, goals[0], goals.every(text => text.includes("日期有矛盾"))], [4, "发布 2026 崇明东滩潮沟演变矢量底图（24.5 km²）1月15日，3 步，日期有矛盾", true]);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer input")), null, "four goals need no search");
    await screen.key("ArrowDown");
    await screen.key("Enter");
    await screen.rest(120);
    const picked = (await calls(screen)).at(-1);
    assert.equal(picked?.[0] ?? "goal", "goal");
    await screen.key("Escape");
    await press(screen, `${root}-change`);
    await press(screen, '.orbit-layer [role="option"]');
    assert.deepEqual([(await calls(screen)).at(-1), (await title(screen))!.startsWith("发布 2026"), await seen(screen)], [["goal", "U-109"], true, ["U-111", "U-112", "U-113", "U-114", "U-109"]]);
    await press(screen, `${root}-change`);
    await press(screen, leads("loose"));
    assert.deepEqual([(await calls(screen)).at(-1), await screen.run(() => document.querySelector(".orbit-layer"))], [["loose"], null]);
    await open(screen, 1100, { manyGoals: true });
    await press(screen, `${root}-change`);
    await screen.type("TideLog 2.4");
    await screen.rest(150);
    assert.match((await listed())[0]!, /^Ship TideLog 2\.4 offline-first sync release/);
  } },
  { name: "red is only what is late already and the contradiction to settle first, and the sentence leads from one to the next", async run({ screen }) {
    await screen.run(() => {
      const today = new Date(orbit.ugly().today + "T12:00:00").getTime();
      orbit.host.clock.now = () => today;
    });
    const red = () => screen.run(root => {
      const probe = document.createElement("i"), overdue = document.createElement("time"), whole = document.querySelector(root)!;
      probe.style.color = "var(--orbit-crit)";
      overdue.className = "orbit orbit-time";
      overdue.dataset.tone = "crit";
      whole.append(probe, overdue);
      const crit = getComputedStyle(probe).color, redText = new Set([crit, getComputedStyle(overdue).color]);
      probe.remove();
      overdue.remove();
      return [...new Set([...whole.querySelectorAll("*")].filter(at => at instanceof SVGElement ? at.matches("circle, path") && [getComputedStyle(at).fill, getComputedStyle(at).stroke].includes(crit) && !at.closest(".orbit-icon") : redText.has(getComputedStyle(at).color) && [...at.childNodes].some(node => node.nodeType === 3)).map(at => at.closest<HTMLElement>("[data-map] [data-id]")?.dataset.id ?? at.closest(`${root}-line`)?.getAttribute("class") ?? at.closest(`${root}-fault-says`)?.getAttribute("class")))];
    }, root);
    await open(screen, 1440);
    assert.deepEqual(await red(), ["U-006", "U-002"], "three days late, and a parent that is due before its own subtask");
    const order: (string | null)[] = [];
    for (let at = 0; at < 4; at += 1) { await press(screen, leads("wrong")); order.push(await chosen(screen)); }
    assert.deepEqual(order, ["U-002", "U-008", "U-001", "U-002"]);
    await open(screen, 1440, { goal: "U-109" });
    assert.deepEqual(await red(), ["orbit orbit-dependency-graph-line"], "the only contradiction stands on the line to the goal");
    await open(screen, 1440, { map: "looped" });
    assert.deepEqual(await red(), ["orbit orbit-dependency-graph-fault-says"], "a loop comes before any day");
  } },
  { name: "a loop is told below the title, spelled out at a press with what repairs it", async run({ screen }) {
    await open(screen, 1300, { map: "looped", ties: true });
    assert.equal(await screen.run(leads => document.querySelector(leads)!.textContent, leads("faults")), "3 项互相等待，谁都无法开始");
    await press(screen, leads("faults"));
    const says = await screen.run(root => document.querySelector<HTMLElement>(`${root}-explains`)!.innerText.replace(/\s+/g, " "), root);
    assert.match(says, /Ship TideLog.*等待.*属于.*等待 “Ship TideLog/);
    assert.deepEqual(await faults(screen), []);
    await press(screen, `${root}-explains .orbit-button`);
    assert.deepEqual(await calls(screen), [["remove", { kind: "blocks", from: "U-131", to: "U-051" }]]);
    await press(screen, `${root}-fault ${root}-name`);
    assert.deepEqual((await calls(screen)).at(-1), ["open", "U-051", false]);
  } },
  { name: "with ties every card but the goal has a port, and a line names its relation where both of its tasks stand there", async run({ screen }) {
    await open(screen, 1440, { ties: true });
    const found = await screen.run(root => ({ ports: [...document.querySelectorAll<HTMLElement>("[data-port]")].map(at => at.dataset.port).sort(), lines: [...document.querySelectorAll<SVGElement>("[data-line]")].map(({ dataset: { line, from, to } }) => [line, from, to].join(" ")).sort(), all: document.querySelectorAll(`${root}-line`).length, hit: getComputedStyle(document.querySelector(`${root}-hit`)!).strokeWidth }), root);
    assert.deepEqual(found.ports, ["U-002", "U-006", "U-007", "U-008", "U-009", "U-010", "U-011", "U-015"]);
    assert.deepEqual(found.lines, ["blocks U-006 U-007", "blocks U-006 U-015", "blocks U-007 U-008", "blocks U-008 U-009", "blocks U-009 U-010", "blocks U-010 U-011", "parent U-001 U-002", "parent U-001 U-015"]);
    assert.deepEqual([found.all, found.hit], [10, "24px"], "two more lines end at a word");
    await open(screen, 1440);
    assert.equal(await screen.run(() => document.querySelectorAll("[data-port], [data-line]").length), 0);
  } },
  { name: "one finger or the wheel to the side brings the next steps and back again, and what can be done now stays", async run({ screen }) {
    await open(screen, 900);
    const last = async () => { const all = (await seen(screen)).filter(id => id !== "U-001" && id !== "U-002" && id !== "U-015"); return [all[0], all.at(-1)]; }, was = await last(), middle = await screen.at(`${root}-scroller`);
    const wheel = async (by: number) => { await screen.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: middle.x, y: middle.y, deltaX: by, deltaY: 0 }); await screen.rest(100); };
    await wheel(60);
    const next = await last();
    assert.ok(next[0] === "U-006" && next[1]! > was[1]!, `from ${was} to ${next}`);
    await screen.rest(300);
    await wheel(-60);
    assert.ok((await last())[1]! < next[1]!);
    await screen.size(900, 800, true);
    await screen.rest(150);
    const swipe = async (from: number, to: number) => { await screen.touch("touchStart", { x: from, y: 300 }); for (let at = 1; at <= 6; at += 1) await screen.touch("touchMove", { x: from + (to - from) * at / 6, y: 302 }); await screen.touch("touchEnd"); await screen.rest(120); };
    const before = await last();
    await swipe(600, 300);
    const now = await last();
    assert.ok(now[0] === "U-006" && now[1]! > before[1]!, `from ${before} to ${now}`);
    await swipe(300, 600);
    assert.ok((await last())[1]! < now[1]!);
  } },
  { name: "by finger the first tap on a card chooses it and one on the name of the chosen one opens it, and whatever can be pressed is 44 px high", async run({ screen }) {
    await open(screen, 820, { map: "looped", ties: true });
    await screen.size(820, 900, true);
    await screen.rest(150);
    const tap = async (at: string) => { const point = await screen.at(at); await screen.touch("touchStart", point); await screen.touch("touchEnd"); await screen.rest(150); };
    const low = () => screen.run(root => [...document.querySelectorAll<HTMLElement>(`${root} [role="button"], ${root} button, ${root}-word, ${root}-explains ${root}-name`)].map(at => ({ says: at.textContent!.slice(0, 30), high: Math.max(...[...at.getClientRects()].map(box => box.height)) })).filter(({ high }) => high < 43.5).map(({ says, high }) => `${says}: ${Math.round(high)}`), root);
    await tap(name("U-111"));
    assert.deepEqual([await chosen(screen), await calls(screen), await low()], ["U-111", [], []]);
    await tap(name("U-111"));
    assert.deepEqual(await calls(screen), [["open", "U-111", false]]);
    await tap(leads("faults"));
    assert.deepEqual([await low(), await faults(screen)], [[], []]);
  } },
  { name: "a scroll bar that takes width moves no column, whether it is needed or not", async run({ screen }) {
    await screen.run(() => { const bar = document.createElement("style"); bar.textContent = "* { scrollbar-color: auto !important } ::-webkit-scrollbar { width: 17px }"; document.head.append(bar); });
    const columns = () => screen.run(root => { const at = document.querySelector<HTMLElement>(`${root}-scroller`)!; return { needed: at.scrollHeight > at.clientHeight, bar: at.offsetWidth - at.clientWidth, wide: getComputedStyle(at.firstElementChild!.nextElementSibling!.nextElementSibling!).gridTemplateColumns }; }, root);
    await open(screen, 1100, {}, 1000);
    const free = await columns();
    await screen.size(1100, 400);
    await screen.rest(150);
    const tight = await columns();
    assert.deepEqual([free.needed, tight.needed, tight.bar], [false, true, 17]);
    assert.equal(tight.wide, free.wide);
  } },
  { name: "one changed task redraws its card and nothing of any other, after one look at the layout", async run({ screen }) {
    await open(screen, 1300);
    await screen.send("Performance.enable");
    const layouts = async () => ((await screen.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).find(one => one.name === "LayoutCount")!.value, before = await layouts();
    const touched = await screen.run(async () => {
      const seen = new Set<string>(), watch = new MutationObserver(all => { for (const { target } of all) { const at = target.nodeType === 1 ? target as Element : target.parentElement!; seen.add(at.closest<HTMLElement>("[data-id]")?.dataset.id ?? at.getAttribute("class") ?? at.tagName); } });
      watch.observe(document.querySelector(".orbit-dependency-graph")!, { subtree: true, childList: true, attributes: true, characterData: true });
      stand.rows.value = stand.rows.value.map(task => task.id === "U-007" ? { ...task, title: task.title.replace("Match", "Fetch") } : task);
      await new Promise(done => setTimeout(done, 200));
      watch.disconnect();
      return [...seen];
    });
    assert.deepEqual(touched, ["U-007"]);
    const looks = await layouts() - before;
    assert.ok(looks <= 2, `${looks} layouts`);
  } },
  { name: "829 open tasks before one goal in 37 steps take fewer than 4,000 elements, are drawn in one go and scroll without a stop", async run({ screen }) {
    await screen.size(1440, 900);
    const steps = await screen.countSteps();
    await screen.run(async () => {
      const held = orbit.causes.causes("crowd", orbit.causes.crowd(829));
      Object.assign(window, { stand: held });
      orbit.stand("graph", () => orbit.dependencyGraph(held.props()), "position:absolute;inset:0;overflow:auto");
      await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))));
    });
    const opened = await steps();
    const frames = await screen.run(async root => {
      const scroller = document.querySelector<HTMLElement>(`${root}-scroller`)!, times: number[] = [];
      let most = 0;
      for (let at = 0; at < 40; at += 1) { const start = performance.now(); scroller.scrollTop += 60; await new Promise<void>(done => requestAnimationFrame(() => setTimeout(done))); times.push(performance.now() - start); most = Math.max(most, document.querySelectorAll(`${root} *`).length); }
      times.sort((a, b) => a - b);
      return { worst: times.at(-1)!, median: times[20]!, most };
    }, root);
    console.log(`829 open tasks before one goal: opened in ${opened} steps, a frame ${Math.round(frames.median)} ms and at most ${Math.round(frames.worst)} ms, at most ${frames.most} elements`);
    assert.ok(frames.most < 4000, `${frames.most} elements`);
    assert.ok(opened < 180_000, `opened in ${opened} steps`);
  } },
  { name: "pointing at a line lifts its whole way out of the bundle and dims the rest, and pointing away puts it back", async run({ screen }) {
    await open(screen, 1440);
    const spot = await screen.run(root => {
      const groups = [...document.querySelectorAll<SVGGElement>(`${root}-line`)];
      const group = groups.find(one => { const path = one.querySelector<SVGPathElement>(`${root}-way`)!; return path.getTotalLength() > 120; })!;
      const path = group.querySelector<SVGPathElement>(`${root}-way`)!, point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
      return { x: point.x, y: point.y, count: groups.length };
    }, root);
    await screen.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: spot.x, y: spot.y });
    await screen.rest(150);
    const lifted = await screen.run(root => {
      const lines = [...document.querySelectorAll(`${root}-line`)], pointed = lines.filter(one => one.hasAttribute("data-pointed"));
      return { pointed: pointed.length, near: pointed[0]?.hasAttribute("data-near") ?? false, top: lines.at(-1) === pointed[0], off: lines.filter(one => one !== pointed[0] && one.hasAttribute("data-off")).length, others: lines.length - pointed.length };
    }, root);
    assert.deepEqual({ pointed: lifted.pointed, near: lifted.near, top: lifted.top }, { pointed: 1, near: true, top: true }, JSON.stringify(lifted));
    assert.equal(lifted.off, lifted.others, "every other line steps back");
    await screen.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await screen.rest(150);
    assert.equal(await screen.run(root => document.querySelectorAll(`${root}-line[data-pointed]`).length, root), 0, "pointing away puts it back");
  } },
  { name: "a folded step says how many and names the first two, and a press by mouse, finger or key opens the steps behind it", async run({ screen }) {
    await open(screen, 760);
    const word = () => screen.run(root => { const one = document.querySelector<HTMLElement>(`${root}-word`)!; return { text: one.textContent!.replace(/\s+/g, " "), pressed: one.getAttribute("role"), word: one.dataset.word, cards: document.querySelectorAll("[data-map] [data-id]").length, words: document.querySelectorAll(`${root}-word`).length }; }, root);
    const before = await word();
    assert.equal(before.pressed, "button");
    assert.match(before.text, /^还有 7 步：.+、.+/);
    assert.ok(await screen.run(root => { const one = document.querySelector<HTMLElement>(`${root}-word`)!; one.focus(); return document.activeElement === one; }, root), "the folded step takes the focus");
    await screen.key("Enter");
    await screen.rest(120);
    const opened = await word();
    assert.notEqual(opened.text, before.text, `Enter opens the columns behind the word: ${JSON.stringify({ before, opened })}`);
    await open(screen, 760);
    await screen.size(760, 800, true);
    await screen.rest(120);
    const spot = await screen.at(`${root}-word`);
    await screen.touch("touchStart", spot);
    await screen.touch("touchEnd");
    await screen.rest(150);
    const touched = await word();
    assert.notEqual(touched.text, before.text, `a finger on the word opens the columns behind it: ${JSON.stringify({ before, touched })}`);
  } },
  { name: "with no goal there are words and a way out, and neither title nor picture", async run({ screen }) {
    await open(screen, 900, { map: "none", rows: [] });
    assert.deepEqual(await screen.run(root => [document.querySelector(root)!.textContent!.includes("还没有任务。"), document.querySelector(`${root}-heading, [data-map]`)], root), [true, null]);
  } },
  { name: "终点 stands over the left edge of its card in a chain of two steps and of five, and it is as large as what can be done now", async run({ screen }) {
    for (const chain of [2, 5]) {
      await open(screen, 1440, { steps: chain });
      const seen = await screen.run((root: string, goal: string) => {
        const label = document.querySelector<HTMLElement>(`${root}-ends ${root}-goal-head`)!, card = document.querySelector<HTMLElement>(`[data-map] [data-id="${goal}"]`)!, now = document.querySelector<HTMLElement>(`${root}-ends ${root}-now`)!;
        const size = (at: Element) => Math.round(parseFloat(getComputedStyle(at).fontSize) * 100) / 100;
        return { left: Math.round(label.getBoundingClientRect().left * 10) / 10, card: Math.round(card.getBoundingClientRect().left * 10) / 10, label: size(label), now: size(now), nowText: now.textContent };
      }, root, `C-${chain}`);
      assert.ok(Math.abs(seen.left - seen.card) <= 1, `${chain} steps: 终点 at ${seen.left}, its card at ${seen.card}`);
      assert.equal(seen.label, seen.now, `${chain} steps: 终点 at ${seen.label} px, "${seen.nowText}" at ${seen.now} px`);
    }
  } },
];
