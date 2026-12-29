import assert from "node:assert/strict";
import type { Language, State } from "../../../src/ui/index.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Stand } from "../gallery/causes.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench & { readonly settings: { readonly size: State<string>; readonly language: State<Language> } };
type Held = ReturnType<Bench["causes"]["causes"]>;
declare const stand: Held;
type Given = Omit<Stand, "map" | "ties" | "calls"> & { readonly map?: "few" | "looped" | "nothing"; readonly crowd?: number; readonly ties?: boolean };
const root = ".orbit-dependency-graph", item = (id: string) => `[data-id="${id}"]`, name = (id: string) => `${item(id)} ${root}-name`;

/** Puts the map into a place of this size, with a caller that notes what it is asked for. */
const open = async (screen: Screen, width: number, given: Given = {}, height = 800) => {
  await screen.size(Math.max(width, 400), height);
  await screen.run((given: Given, width: number) => {
    const { causes: build, crowd, tied, ...maps } = orbit.causes, { map, ties, crowd: many, ...rest } = given, calls: unknown[][] = [], big = many ? crowd(many) : null;
    const held = build("proof", { ...rest, calls, ...map && { map: maps[map] }, ...big, ...ties && { ties: tied(calls) } });
    Object.assign(window, { stand: held });
    orbit.stand("graph", () => orbit.dependencyGraph(held.props()), `position:absolute;inset:0 auto 0 0;width:${width}px;overflow:auto`);
  }, given, width);
  await screen.rest(120);
};
const calls = (screen: Screen) => screen.run(() => stand.calls);
const chosen = (screen: Screen) => screen.run(() => stand.chosen.value);
/** Which steps stand open, and whether a name can be read there where it stands. */
const steps = (screen: Screen) => screen.run(root => [...document.querySelectorAll(`${root}-step[data-open]`)].map(one => Number((one as HTMLElement).dataset.id!.split(" ")[1])), root);
const read = (screen: Screen, id: string) => screen.run((name, root) => {
  const at = document.querySelector(name), frame = document.querySelector(`${root}-scroller`)!.getBoundingClientRect(), box = at?.getBoundingClientRect();
  return Boolean(box && box.width > 20 && box.top >= frame.top - 1 && box.top < frame.bottom);
}, name(id), root);
const focus = (screen: Screen) => screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);

/** Goes through the whole map and names everything that is cut, covered or crossed, measured on the page itself. */
const faults = (screen: Screen) => screen.run(async (root: string) => {
  const found = new Set<string>(), scroller = document.querySelector<HTMLElement>(`${root}-scroller`), said = (at: Element) => (at.closest<HTMLElement>("[data-id], [data-goal]")?.innerText ?? at.textContent ?? "").replace(/\s+/g, " ").slice(0, 40);
  if (!scroller) return ["no map"];
  const texts = (at: Element) => { const range = document.createRange(); range.selectNodeContents(at); return [...range.getClientRects()].filter(box => box.width > 1 && box.height > 1); };
  const look = () => {
    for (const at of document.querySelectorAll<HTMLElement>(`${root}-name, ${root}-step-name, ${root}-project-name, ${root}-goal-says, ${root}-fact`)) {
      const all = at.closest("[data-id]")?.querySelector(`${root}-whole`), cell = at.closest<HTMLElement>(`${root}-cell, ${root}-step, ${root}-project, ${root}-goal`)!.getBoundingClientRect();
      if (at.scrollWidth > at.clientWidth + 1 && getComputedStyle(at).display !== "inline" || at.scrollHeight > at.clientHeight + 1 && getComputedStyle(at).display !== "inline" && !all) found.add(`cut: ${said(at)}`);
      for (const box of texts(at)) if (!all && (box.right > cell.right + 1 || box.left < cell.left - 1)) found.add(`beyond its place: ${said(at)}`);
    }
    const cells = [...document.querySelectorAll(`${root}-cell, ${root}-project, ${root}-band, ${root}-ended-count, ${root}-goal`)].map(at => ({ at, box: at.getBoundingClientRect() })).filter(({ box }) => box.width > 0);
    cells.forEach(({ at, box }, index) => { for (const other of cells.slice(index + 1)) if (Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 1.5 && Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top) > 1.5) found.add(`${said(at)} lies on ${said(other.at)}`); });
    const solid = [...document.querySelectorAll(`${root}-item[data-look="card"] > ${root}-cell`)].map(at => ({ at, box: at.getBoundingClientRect() })), words = [...document.querySelectorAll(`${root}-item[data-look="head"] ${root}-cell, ${root}-project, ${root}-band, ${root}-goal-says, ${root}-item[data-look="named"], ${root}-item[data-look="before"], ${root}-item[data-look="after"]`)].flatMap(at => texts(at).map(box => ({ at, box })));
    for (const path of document.querySelectorAll<SVGPathElement>(`${root}-way`)) {
      const matrix = path.getScreenCTM()!, long = path.getTotalLength();
      for (let along = 0; along <= long; along += 4) { const { x, y } = path.getPointAtLength(along).matrixTransform(matrix); for (const { at, box } of [...solid, ...words]) if (x > box.left + 2 && x < box.right - 2 && y > box.top + 1 && y < box.bottom - 1) found.add(`a line crosses ${said(at)}`); }
    }
    for (const tip of document.querySelectorAll(`${root}-tip, ${root}-wrong`)) { const box = tip.getBoundingClientRect(); for (const { at, box: card } of solid) if (Math.min(box.right, card.right) - Math.max(box.left, card.left) > 2 && Math.min(box.bottom, card.bottom) - Math.max(box.top, card.top) > 2) found.add(`an arrow or a sign lies on ${said(at)}`); }
  };
  const rest = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))));
  for (let y = 0; ; y += scroller.clientHeight * 0.8) { scroller.scrollTop = y; await rest(); look(); if (y + scroller.clientHeight >= scroller.scrollHeight) break; }
  scroller.scrollTop = 0;
  await rest();
  return [...found].slice(0, 6);
}, root);

const sound = (width: number): Proof => ({ name: `nothing is cut, covered or crossed at ${width} px, at every depth, in both languages and with larger text`, async run({ screen }) {
  await open(screen, width, {}, 900);
  for (const size of ["16", "20"]) for (const language of ["zh", "en"] as const) for (const [depth, picked] of [[3, null], [3, "U-008"], [2, null], [1, null], [0, null]] as const) {
    await screen.run((size, language, depth, picked) => { orbit.settings.size.value = size; orbit.settings.language.value = language; stand.language.value = language === "en" ? 1 : 0; stand.depth.value = depth; stand.chosen.value = picked; }, size, language, depth, picked);
    await screen.rest(80);
    if (await screen.run(root => document.querySelector(`${root}[data-narrow]`) !== null, root)) { assert.ok(width / Number(size) < 32.5); continue; }
    assert.deepEqual(await faults(screen), [], `${width} px, text ${size}, ${language}, depth ${depth}, ${picked ?? "nothing"} chosen`);
  }
} });

export const dependencyGraph: readonly Proof[] = [
  sound(1440), sound(1100), sound(760), sound(520),
  { name: "a click on a card chooses it and explains it beside the map, a click on its name opens it", async run({ screen }) {
    await open(screen, 1300);
    const card = await screen.at(`${item("U-007")} ${root}-facts`);
    await screen.click(card);
    await screen.rest(120);
    assert.equal(await chosen(screen), "U-007");
    const lies = await screen.run(root => { const map = document.querySelector(`${root}-map`)!.getBoundingClientRect(), says = document.querySelector(`${root}-explains`)!.getBoundingClientRect(); return says.left >= map.right && says.width > 300; }, root);
    assert.ok(lies);
    assert.deepEqual(await calls(screen), []);
    await screen.click(await screen.at(name("U-007")));
    assert.deepEqual(await calls(screen), [["open", "U-007", false]]);
    assert.equal(await chosen(screen), "U-007");
  } },
  { name: "below 1100 px the explanation takes at most 40 % of the height at the lower edge, and the chosen card stays in sight", async run({ screen }) {
    await open(screen, 760);
    await screen.click(await screen.at(`${item("U-006")} ${root}-facts`));
    await screen.rest(150);
    const see = (id: string) => screen.run((item, root) => { const card = document.querySelector(item)!.getBoundingClientRect(), frame = document.querySelector(`${root}-scroller`)!.getBoundingClientRect(), says = document.querySelector(`${root}-explains`)!.getBoundingClientRect(), all = document.querySelector(root)!.getBoundingClientRect(); return { seen: card.top >= frame.top - 1 && card.bottom <= frame.bottom + 1, below: says.top >= frame.bottom - 1, share: says.height / all.height, whole: says.bottom <= innerHeight + 1 }; }, item(id), root);
    const first = await see("U-006");
    assert.ok(first.seen && first.below && first.whole && first.share <= 0.401, JSON.stringify(first));
    await screen.run(() => { stand.chosen.value = "U-131"; });
    await screen.rest(150);
    const last = await see("U-131");
    assert.ok(last.seen && last.below, "chosen from elsewhere, a card far down comes into sight");
    await screen.size(900, 560);
    await screen.rest(150);
    assert.ok((await see("U-131")).seen, "also after the place was turned");
  } },
  { name: "the explanation of the chosen one is in sight in a map of 40 tasks", async run({ screen }) {
    await open(screen, 900, { crowd: 40 });
    await screen.click(await screen.at(`${item("C-0")} ${root}-facts`));
    await screen.rest(150);
    assert.ok(await screen.run(root => { const box = document.querySelector(`${root}-explains`)!.getBoundingClientRect(); return box.top < innerHeight && box.bottom <= innerHeight + 1 && box.height > 40; }, root));
  } },
  { name: "Now and the goals can be reached while a task is chosen", async run({ screen }) {
    await open(screen, 760, { crowd: 37 });
    await screen.run(() => { stand.chosen.value = "C-0"; });
    await screen.rest(120);
    await screen.click(await screen.at(`${root}-step[data-ends]`));
    await screen.rest(150);
    assert.ok(await read(screen, "C-36"));
    assert.equal(await chosen(screen), "C-0");
    await screen.click(await screen.at(item("step 1")));
    await screen.rest(150);
    assert.ok(await read(screen, "C-0"));
    await screen.click(await screen.at(item("step 20")));
    await screen.rest(150);
    assert.ok(await read(screen, "C-19"));
  } },
  { name: "names stand at every width for what can be done now, for the goals, the chosen one and those joined to it", async run({ screen }) {
    for (const width of [1440, 1100, 760, 520]) {
      await open(screen, width);
      const now = await screen.run(root => { const names = new Set([...document.querySelectorAll<HTMLElement>(`${root}-name`)].map(at => at.closest<HTMLElement>("[data-id], [data-goal]")!).map(at => at.dataset.id ?? at.dataset.goal)); return ["U-111", "U-006", "U-109", "U-001"].filter(id => !names.has(id)); }, root);
      assert.deepEqual(now, [], `${width} px`);
      await screen.run(() => { stand.chosen.value = "U-011"; });
      await screen.rest(150);
      assert.ok(await read(screen, "U-011"), `the chosen one at ${width} px`);
      const near = await screen.run(() => ["U-010", "U-012"].filter(id => !document.querySelector(`[data-id="${id}"] .orbit-dependency-graph-name`) && !document.querySelector(".orbit-dependency-graph-explains")!.textContent!.includes(orbit.ugly().tasks.find(task => task.id === id)!.title)));
      assert.deepEqual(near, [], `beside the chosen one at ${width} px`);
      await screen.run(() => { orbit.clear(); });
    }
  } },
  { name: "below 520 px at a text of 16, and sooner with larger text, rows stand in place of the map", async run({ screen }) {
    const narrow = () => screen.run(root => document.querySelector(`${root}[data-narrow]`) !== null && document.querySelector(`${root}-map`) === null, root);
    await open(screen, 519);
    assert.equal(await narrow(), true);
    await screen.run(() => { orbit.clear(); });
    await open(screen, 600);
    assert.equal(await narrow(), false);
    await screen.run(() => { orbit.settings.size.value = "20"; });
    await screen.rest(150);
    assert.equal(await narrow(), true);
  } },
  { name: "arrows go along the lines, up and down in a step and to the ends; Tab comes in once and goes out", async run({ screen }) {
    await open(screen, 1300);
    await screen.run(() => { const after = document.createElement("button"); after.id = "after"; after.className = "bench"; document.body.append(after); });
    const go = async (key: string) => { await screen.key(key); await screen.rest(60); return focus(screen); };
    assert.equal(await go("Tab"), "U-111");
    assert.equal(await go("ArrowRight"), "U-112", "the deciding line comes first");
    assert.equal(await go("ArrowDown"), "U-113");
    assert.equal(await go("ArrowRight"), "U-114");
    assert.equal(await go("ArrowLeft"), "U-112");
    assert.equal(await go("ArrowUp"), "U-109");
    assert.equal(await go("ArrowUp"), "step 1");
    assert.equal(await go("Home"), "U-111");
    for (let at = 0; at < 4; at += 1) await go("ArrowDown");
    assert.equal(await go("End"), "U-001");
    await go("Home");
    assert.equal(await go(" "), "U-111");
    assert.equal(await chosen(screen), "U-111");
    assert.equal(await go("ArrowRight"), "U-112");
    assert.equal(await chosen(screen), "U-112", "an open explanation goes along");
    assert.equal(await go("Escape"), "U-112");
    assert.equal(await chosen(screen), null);
    await go("Enter");
    assert.deepEqual(await calls(screen), [["open", "U-112", false]]);
    await screen.key("Tab");
    assert.equal(await screen.run(() => document.activeElement?.id), "after");
  } },
  { name: "a step that is closed opens as the arrows come to it, and the picture follows a line to its end", async run({ screen }) {
    await open(screen, 760);
    await screen.key("Tab");
    await screen.key("ArrowDown");
    for (let at = 0; at < 12 && await focus(screen) !== "U-006"; at += 1) { await screen.key("ArrowDown"); await screen.rest(40); }
    for (const id of ["U-007", "U-008", "U-009", "U-010"]) { await screen.key("ArrowRight"); await screen.rest(150); assert.equal(await focus(screen), id); assert.ok(await read(screen, id), `${id} can be read`); }
  } },
  { name: "a mark says its name when it has the focus or a finger rests on it", async run({ screen }) {
    await open(screen, 900);
    const mark = await screen.run(root => document.querySelector<HTMLElement>(`${root}-item[data-look="mark"]`)!.dataset.id!, root), title = await screen.run(id => orbit.ugly().tasks.find(task => task.id === id)!.title, mark), said = () => screen.run(() => [...document.querySelectorAll(".orbit-layer")].map(at => at.textContent).join());
    await screen.size(900, 800, true);
    await screen.touch("touchStart", await screen.at(item(mark)));
    await screen.rest(600);
    assert.ok((await said()).includes(title));
    await screen.touch("touchEnd");
  } },
  { name: "a frame collapses at its sign, what has ended is asked for at its number, and a collapsed parent lets no line run back", async run({ screen }) {
    await open(screen, 1300);
    await screen.click(await screen.at('[data-fold="U-109"]'));
    await screen.rest(150);
    assert.deepEqual(await calls(screen), [["collapse", "U-109", true]]);
    assert.equal(await screen.run(item => document.querySelector(item)!.getAttribute("aria-expanded"), item("U-109")), "false");
    assert.ok(await read(screen, "U-111"), "what can be done now keeps its name in a collapsed parent");
    assert.deepEqual(await faults(screen), []);
    await screen.click(await screen.at(`${root}-ended-count`));
    await screen.click(await screen.at('[data-closed="U-015"]'));
    assert.deepEqual((await calls(screen)).slice(1), [["closed", "U-109"], ["closed", "U-015"]]);
  } },
  { name: "a loop is spelled out on top with what repairs it, and what lies outside of the view is a signpost with its name", async run({ screen }) {
    await open(screen, 1300, { map: "looped", ties: true });
    const says = await screen.run(root => ({ top: document.querySelector<HTMLElement>(`${root}-fault`)!.innerText.replace(/\s+/g, " "), post: document.querySelector<HTMLElement>(`${root}-item[data-look="before"]`)?.innerText }), root);
    assert.match(says.top, /互相等待，谁都无法开始.*Ship TideLog.*等待.*属于.*等待.*“Ship TideLog/);
    assert.match(says.post ?? "", /Digitize main tidal creeks.*不在这个视图里/s);
    assert.deepEqual(await faults(screen), []);
    await screen.click(await screen.at(`${root}-fault .orbit-button`));
    assert.deepEqual(await calls(screen), [["remove", { kind: "blocks", from: "U-131", to: "U-051" }]]);
  } },
  { name: "with ties every card has a port, and a line names the one that is waited for before the one that waits", async run({ screen }) {
    await open(screen, 1300, { ties: true });
    const found = await screen.run(() => ({ port: document.querySelector('[data-id="U-111"] [data-port="U-111"]') !== null, line: [...document.querySelectorAll<SVGElement>("[data-line]")].some(at => at.dataset.from === "U-111" && at.dataset.to === "U-112"), hit: getComputedStyle(document.querySelector('[data-line] [class*="-hit"]')!).strokeWidth }));
    assert.deepEqual(found, { port: true, line: true, hit: "24px" });
    await screen.run(() => { orbit.clear(); });
    await open(screen, 1300);
    assert.equal(await screen.run(() => document.querySelectorAll("[data-port], [data-line]").length), 0);
  } },
  { name: "two fingers and the wheel with the command key say more or less, and what lay under them stays there", async run({ screen }) {
    await open(screen, 1300);
    await screen.run(root => { document.querySelector(`${root}-scroller`)!.scrollTop = 420; }, root);
    await screen.rest(100);
    const top = () => screen.run(item => document.querySelector(item)!.getBoundingClientRect().top, item("U-006")), before = await top(), size = await screen.run(name => getComputedStyle(document.querySelector(name)!).fontSize, name("U-006"));
    for (let at = 0; at < 3; at += 1) await screen.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 180, y: before + 12, deltaX: 0, deltaY: 20, modifiers: 4 });
    await screen.rest(200);
    assert.deepEqual(await calls(screen), [["depth", -1]]);
    assert.ok(Math.abs(await top() - before) < 30, `it lay at ${before} and lies at ${await top()}`);
    assert.equal(await screen.run(name => getComputedStyle(document.querySelector(name)!).fontSize, name("U-006")), size);
    await screen.size(1300, 800, true);
    const touch = (type: string, apart: number) => screen.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 400 - apart, y: 400, id: 1 }, { x: 400 + apart, y: 400, id: 2 }] });
    await touch("touchStart", 40);
    for (const apart of [46, 54, 60]) await touch("touchMove", apart);
    await touch("touchEnd", 0);
    await screen.rest(150);
    assert.deepEqual((await calls(screen)).slice(1), [["depth", 1]]);
  } },
  { name: "one finger to the side opens the next steps and back again, and what can be done now stays", async run({ screen }) {
    await open(screen, 900);
    const was = await steps(screen);
    await screen.size(900, 800, true);
    const swipe = async (from: number, to: number) => { await screen.touch("touchStart", { x: from, y: 300 }); for (let at = 1; at <= 6; at += 1) await screen.touch("touchMove", { x: from + (to - from) * at / 6, y: 302 }); await screen.touch("touchEnd"); await screen.rest(150); };
    await swipe(600, 300);
    const now = await steps(screen);
    assert.ok(now.includes(1) && Math.max(...now) > Math.max(...was), `from ${was} to ${now}`);
    await swipe(300, 600);
    assert.ok(Math.max(...await steps(screen)) < Math.max(...now));
  } },
  { name: "one changed task redraws its card and nothing of any other, after one look at the layout", async run({ screen }) {
    await open(screen, 1300);
    await screen.send("Performance.enable");
    const layouts = async () => ((await screen.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).find(one => one.name === "LayoutCount")!.value, before = await layouts();
    const touched = await screen.run(async () => {
      const seen = new Set<string>(), watch = new MutationObserver(all => { for (const { target } of all) { const at = target.nodeType === 1 ? target as Element : target.parentElement!; seen.add(at.closest<HTMLElement>("[data-id]")?.dataset.id ?? at.getAttribute("class") ?? at.tagName); } });
      watch.observe(document.querySelector(".orbit-dependency-graph")!, { subtree: true, childList: true, attributes: true, characterData: true });
      stand.rows.value = stand.rows.value.map(task => task.id === "U-112" ? { ...task, title: task.title.replace("Overlay", "Overlie") } : task);
      await new Promise(done => setTimeout(done, 200));
      watch.disconnect();
      return [...seen];
    });
    assert.deepEqual(touched, ["U-112"]);
    const looks = await layouts() - before;
    assert.ok(looks <= 2, `${looks} layouts`);
  } },
  { name: "829 open tasks in 37 steps take fewer than 4,000 elements, open at once and scroll without a stop", async run({ screen }) {
    const counts: number[] = [];
    await screen.size(1440, 900);
    const took = await screen.run(async () => {
      const { map, rows } = orbit.causes.crowd(829), held = orbit.causes.causes("crowd", { map, rows }), start = performance.now();
      Object.assign(window, { stand: held });
      orbit.stand("graph", () => orbit.dependencyGraph(held.props()), "position:absolute;inset:0;overflow:auto");
      await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))));
      return performance.now() - start;
    });
    const frames = await screen.run(async root => {
      const scroller = document.querySelector<HTMLElement>(`${root}-scroller`)!, times: number[] = [], most: number[] = [];
      for (let at = 0; at < 40; at += 1) { const start = performance.now(); scroller.scrollTop += 60; await new Promise<void>(done => requestAnimationFrame(() => setTimeout(done))); times.push(performance.now() - start); most.push(document.querySelectorAll(`${root} *`).length); }
      return { worst: Math.max(...times), median: times.sort((a, b) => a - b)[20]!, most: Math.max(...most) };
    }, root);
    counts.push(frames.most);
    console.log(`829 open tasks: open after ${Math.round(took)} ms, a frame ${Math.round(frames.median)} ms and at most ${Math.round(frames.worst)} ms, at most ${frames.most} elements`);
    assert.ok(frames.most < 4000, `${frames.most} elements`);
    assert.ok(took < 500, `open after ${took} ms`);
  } },
  { name: "with no task there are words and a way out, and no axis", async run({ screen }) {
    await open(screen, 900, { map: "nothing", rows: [] });
    assert.deepEqual(await screen.run(root => [document.querySelector(root)!.textContent!.includes("还没有任务。"), document.querySelector(`${root}-axis`)], root), [true, null]);
  } },
];
