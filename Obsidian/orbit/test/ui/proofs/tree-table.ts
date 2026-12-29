import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Table = ReturnType<Bench["treeOf"]>;
declare const held: Table;
const long = () => { Object.assign(window, { held: orbit.treeOf("long", 2000) }); };
const short = () => { Object.assign(window, { held: orbit.treeOf("short", 24) }); };
const ids = () => [...document.querySelectorAll<HTMLElement>(".orbit-tree-table-row")].map(row => row.dataset.id);
const last = () => document.querySelector(".orbit-tree-table-row:last-of-type")!.getAttribute("aria-rowindex");
const focus = () => (document.activeElement as HTMLElement).dataset.id ?? document.activeElement!.tagName;
const order = () => held.rows.peek().map(row => `${row.id}<${row.parent ?? ""}`);
/** The height of the view that no row covers. */
const holes = () => {
  const root = document.querySelector(".orbit-tree-table")!, view = root.getBoundingClientRect(), head = root.querySelector(".orbit-tree-table-head")!.getBoundingClientRect().height;
  let y = view.top + head, open = 0;
  for (const row of [...root.querySelectorAll(".orbit-tree-table-row:not([data-away])")].map(row => row.getBoundingClientRect()).sort((a, b) => a.top - b.top)) { if (row.top > y + 1) open += Math.min(row.top, view.bottom) - y; y = Math.max(y, row.bottom); }
  return Math.round(open + Math.max(0, view.bottom - y));
};
const scroll = async (screen: Screen, top: number) => { await screen.run((top: number) => { document.querySelector(".orbit-tree-table")!.scrollTop = top; }, top); await screen.rest(20); };

export const treeTable: readonly Proof[] = [
  { name: "moving a table to another window cancels an active row drag and its frame loop", async run({ screen, popout }) {
    await screen.run(short);
    await screen.rest(40);
    const other = await popout();
    const at = await screen.at('[data-id="t2"] .orbit-tree-table-words');
    await screen.drag(at, { x: at.x, y: at.y - 20 }, { drop: false });
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelectorAll("[data-moving]").length), 1, "drag started");
    await screen.run(() => {
      const target = (window as unknown as { other: Window }).other.document;
      orbit.stage(target).append(document.querySelector("#short")!);
    });
    await other.rest(80);
    assert.deepEqual([
      await screen.run(() => document.querySelectorAll("[data-moving], .orbit-tree-table-line").length),
      await other.run(() => document.querySelectorAll("[data-moving], .orbit-tree-table-line").length),
    ], [0, 0], "drag cancelled synchronously on adoption");
    await screen.mouse("mouseReleased", { x: at.x, y: at.y - 20 });
  } },
  { name: "scrolling and focus movement do not redraw existing rows, while changing language does", async run({ screen }) {
    const result = await screen.run(async () => {
      const drawn: string[] = [];
      const { rows } = orbit.treeOf("scroll-draws", 2000, "height:400px;width:700px", {
        columns: [{ ...orbit.taskColumns[0]!, draw: row => { drawn.push(row.id); return orbit.host.language.value === "zh" ? row.title : "EN:" + row.title; } }],
      });
      await new Promise(done => setTimeout(done, 100));
      const before = [...document.querySelectorAll<HTMLElement>("[data-id]")].map(el => el.dataset.id!);
      drawn.length = 0;
      document.querySelector<HTMLElement>('[data-id="t0"]')!.focus();
      document.querySelector<HTMLElement>('[data-id="t0"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await new Promise(done => setTimeout(done, 50));
      const afterFocus = [...drawn];
      drawn.length = 0;
      document.querySelector(".orbit-tree-table")!.scrollTop = 99;
      await new Promise(done => setTimeout(done, 60));
      const redrawnExisting = before.filter(id => drawn.includes(id));
      drawn.length = 0;
      orbit.speak("en");
      await new Promise(done => setTimeout(done, 50));
      const enDrawn = drawn.length;
      const enShown = [...document.querySelectorAll<HTMLElement>("[data-id] .orbit-tree-table-words")].every(el => el.textContent!.startsWith("EN:"));
      rows.peek();
      return { afterFocus, redrawnExisting, enDrawn, enShown };
    });
    assert.deepEqual([result.afterFocus, result.redrawnExisting, result.enDrawn > 0, result.enShown], [[], [], true, true]);
  } },
  { name: "an input method confirmation key never opens the focused table row, whether signalled by isComposing or keyCode 229", async run({ screen }) {
    await screen.run(() => {
      const opened: string[] = [];
      Object.assign(window, { imeOpened: opened });
      orbit.treeOf("ime-table", 24, "height:400px;width:700px", { onOpen: row => { opened.push(row.id); } });
    });
    await screen.rest(40);
    await screen.run(() => { document.querySelector<HTMLElement>('[data-id="t0"]')!.focus(); });
    await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 });
    await screen.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await screen.run(() => {
      document.querySelector<HTMLElement>('[data-id="t0"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => (window as unknown as { imeOpened: string[] }).imeOpened), [], "IME Enter must not open row");
    await screen.key("Enter");
    await screen.rest(30);
    const opened = await screen.run(() => { const w = window as unknown as { imeOpened?: string[] }; const out = w.imeOpened ?? []; delete w.imeOpened; return out; });
    assert.deepEqual(opened, ["t0"], "plain Enter opens row");
  } },
  { name: "only foldable rows show a pointer cursor on their fold marker", async run({ screen }) {
    await screen.run(short);
    await screen.rest(40);
    const cursors = await screen.run(() => {
      const parent = document.querySelector<HTMLElement>('.orbit-tree-table-row[aria-expanded] .orbit-tree-table-fold')!;
      const leaf = document.querySelector<HTMLElement>('.orbit-tree-table-row:not([aria-expanded]) .orbit-tree-table-fold')!;
      return [getComputedStyle(parent).cursor, getComputedStyle(leaf).cursor];
    });
    assert.deepEqual(cursors, ["pointer", "auto"]);
  } },
  { name: "a single changed row calls only its own column drawing", async run({ screen }) {
    const calls = await screen.run(async () => {
      const drawn: string[] = [];
      const { rows } = orbit.treeOf("draws", 2000, "height:400px;width:700px", {
        columns: [{ ...orbit.taskColumns[0]!, draw: row => { drawn.push(row.id); return row.title; } }],
      });
      await new Promise(done => setTimeout(done, 100));
      drawn.length = 0;
      rows.value = rows.peek().map(row => row.id === "t3" ? { ...row, title: "changed" } : row);
      await new Promise(done => setTimeout(done, 50));
      return drawn;
    });
    assert.deepEqual(calls, ["t3"]);
  } },
  { name: "of two thousand rows only the seen ones are in the page, wherever one scrolls, and the last one can be reached", async run({ screen }) {
    await screen.run(long);
    await screen.rest(50);
    for (const top of [0, 333, 7000, 21111, 40000, 1e9, 12, 0]) {
      await scroll(screen, top);
      const drawn = (await screen.run(ids)).length;
      assert.ok(drawn > 10 && drawn <= 28, `${drawn} rows at ${top}`);
      if (top < 1e9) assert.equal(await screen.run(holes), 0, `at ${top}`);
      else assert.equal(await screen.run(last), "2001");
    }
  } },
  { name: "one row that changes draws one row, and none is drawn again by scrolling", async run({ screen }) {
    await screen.run(long);
    await screen.rest(50);
    const touched = await screen.run(async () => {
      const rows = new Set<string | undefined>(), watch = new MutationObserver(list => { for (const change of list) { const at = change.target.nodeType === 1 ? change.target as Element : change.target.parentElement!; const row = at.closest<HTMLElement>("[data-id]"); if (row) rows.add(row.dataset.id); } });
      watch.observe(document.querySelector(".orbit-tree-table-body")!, { subtree: true, childList: true, characterData: true, attributes: true });
      held.rows.value = held.rows.peek().map(row => row.id === "t3" ? { ...row, title: "changed" } : row);
      await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      const first = [...rows], there = [...document.querySelectorAll<HTMLElement>("[data-id]")].map(row => row.dataset.id);
      rows.clear();
      document.querySelector(".orbit-tree-table")!.scrollTop = 99;
      await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      watch.disconnect();
      return [first, there.filter(id => rows.has(id)), document.querySelector('[data-id="t3"]')!.textContent!.includes("changed")];
    });
    assert.deepEqual(touched, [["t3"], [], true]);
  } },
  { name: "the focused row keeps the focus when it is scrolled away, and the keys go on from there", async run({ screen }) {
    await screen.run(long);
    await screen.rest(50);
    await screen.click(await screen.at('[data-id="t0"] .orbit-tree-table-words'));
    await screen.key("ArrowDown"); await screen.key("ArrowDown");
    const second = await screen.run(focus);
    await scroll(screen, 30000);
    assert.equal(await screen.run(focus), second);
    await screen.key("ArrowDown");
    await screen.rest(30);
    assert.notEqual(await screen.run(focus), second);
    assert.ok(await screen.run(() => document.querySelector(".orbit-tree-table")!.scrollTop) < 200, "it comes back to where the focus is");
    await screen.key("End");
    await screen.rest(50);
    assert.equal(await screen.run(() => document.activeElement!.getAttribute("aria-rowindex")), "2001");
    assert.equal(await screen.run(() => { const row = document.activeElement!.getBoundingClientRect(), view = document.querySelector(".orbit-tree-table")!.getBoundingClientRect(); return row.bottom <= view.bottom + 1 && row.top >= view.top; }), true);
    await screen.key("Home");
    await screen.rest(30);
    assert.equal(await screen.run(focus), "t0");
  } },
  { name: "arrow keys open, fold and climb the tree, and what was folded is remembered", async run({ screen }) {
    await screen.run(short);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="t0"]')!.focus());
    const all = (await screen.run(ids)).length;
    await screen.key("ArrowLeft");
    await screen.rest(20);
    assert.deepEqual([(await screen.run(ids)).length < all, await screen.run(focus), await screen.run(() => document.activeElement!.getAttribute("aria-expanded"))], [true, "t0", "false"]);
    await screen.run(() => { held.mounted.end(); document.querySelector("#short")!.remove(); });
    await screen.run(short);
    await screen.rest(20);
    assert.ok((await screen.run(ids)).length < all);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="t0"]')!.focus());
    await screen.key("ArrowRight"); await screen.key("ArrowRight");
    await screen.rest(20);
    const child = await screen.run(focus);
    await screen.key("ArrowLeft"); await screen.key("ArrowLeft");
    await screen.rest(20);
    assert.deepEqual([child !== "t0", await screen.run(focus)], [true, "t0"]);
  } },
  { name: "a column takes the width it is given by pointer and by keys, Escape gives the old one back, and it is remembered", async run({ screen }) {
    await screen.run(short);
    const width = () => Math.round(document.querySelectorAll(".orbit-tree-table-name")[1]!.getBoundingClientRect().width);
    const edge = await screen.at(".orbit-tree-table-edge", 1);
    await screen.drag(edge, { x: edge.x + 60, y: edge.y });
    assert.equal(await screen.run(width), 156);
    await screen.drag({ x: edge.x + 60, y: edge.y }, { x: edge.x - 20, y: edge.y }, { drop: false });
    await screen.key("Escape");
    await screen.mouse("mouseReleased", edge);
    assert.equal(await screen.run(width), 156);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="t0"]')!.focus());
    await screen.key("ArrowUp"); await screen.key("ArrowLeft"); await screen.key("ArrowRight"); await screen.key("Shift+ArrowLeft");
    await screen.rest(20);
    assert.equal(await screen.run(width), 140);
    await screen.run(() => { held.mounted.end(); document.querySelector("#short")!.remove(); });
    await screen.run(short);
    assert.equal(await screen.run(width), 140);
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-tree-table-name")!.focus());
    await screen.key("Enter");
    await screen.rest(20);
    assert.equal(await screen.run(() => [...document.querySelectorAll(".orbit-tree-table-row .orbit-tree-table-words")].filter(words => words.scrollWidth > words.clientWidth + 1).length), 0, "fitted, nothing is cut");
  } },
  { name: "a text that is cut off can be read in full, by pointer and by keyboard", async run({ screen }) {
    await screen.run(short);
    const cut = await screen.run(() => {
      const words = [...document.querySelectorAll<HTMLElement>(".orbit-tree-table-row .orbit-tree-table-words")];
      const index = words.findIndex(one => one.scrollWidth > one.clientWidth + 1);
      return { index, id: words[index]?.closest<HTMLElement>(".orbit-tree-table-row")?.dataset.id ?? null, whole: words[index]?.textContent ?? null };
    });
    assert.ok(cut.index >= 0 && cut.id && cut.whole, "one title is too long for its column");
    const told = () => screen.run(() => {
      const layer = document.querySelector(".orbit-layer[data-kind=hint]:not([data-leaving])");
      return layer ? `tooltip: ${layer.textContent}` : null;
    });
    await screen.move(await screen.at(".orbit-tree-table-row .orbit-tree-table-words", cut.index));
    await screen.rest(550);
    assert.equal(await told(), `tooltip: ${cut.whole}`);
    await screen.key("Escape");
    assert.equal(await told(), null);
    await screen.key("Tab");
    await screen.run((id: string) => document.querySelector<HTMLElement>(`.orbit-tree-table-row[data-id="${id}"]`)!.focus(), cut.id);
    assert.equal(await told(), `tooltip: ${cut.whole}`);
    assert.equal(await screen.run(() => (document.activeElement as HTMLElement).dataset.id ?? null), cut.id);
    await screen.key("Escape");
    assert.equal(await told(), null);
    assert.equal(await screen.run(() => (document.activeElement as HTMLElement).dataset.id ?? null), cut.id);
  } },
  { name: "a row is moved by mouse, by keys and by a finger that rested first; a finger that does not rest scrolls", async run({ screen }) {
    await screen.run(short);
    await screen.rest(30);
    const places = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-id]")].map(row => { const at = row.getBoundingClientRect(); return [row.dataset.id!, { x: at.left + 60, top: at.top + 3, bottom: at.bottom - 3, middle: at.top + at.height / 2 }]; }));
    const before = await screen.run(order), at = await screen.run(places);
    const own = await screen.run(() => held.rows.peek().find(row => row.id === "t2")!.parent), last = (await screen.run(ids)).at(-1)!;
    await screen.drag({ x: at.t2!.x, y: at.t2!.middle }, { x: at.t2!.x, y: at.t1!.top });
    await screen.rest(30);
    const moved = await screen.run(order);
    assert.deepEqual([own, moved.indexOf("t2<t0") < moved.indexOf("t1<t0"), moved.length], ["t0", true, before.length]);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="t2"]')!.focus());
    await screen.key("Alt+ArrowDown");
    await screen.rest(30);
    const keyed = await screen.run(order);
    assert.deepEqual([keyed.indexOf("t2<t0") > keyed.indexOf("t1<t0"), await screen.run(focus)], [true, "t2"]);
    await screen.drag({ x: at.t2!.x, y: at.t2!.middle }, { x: at.t2!.x, y: at.t1!.top }, { drop: false });
    await screen.key("Escape");
    await screen.mouse("mouseReleased", { x: at.t2!.x, y: at.t1!.top });
    assert.deepEqual([await screen.run(order), await screen.run(() => document.querySelector(".orbit-tree-table-line"))], [keyed, null]);
    await screen.size(1100, 800, true);
    await screen.rest(60);
    const touch = await screen.run(places);
    await screen.touch("touchStart", { x: touch.t2!.x, y: touch.t2!.middle });
    await screen.touch("touchMove", { x: touch.t2!.x, y: touch.t2!.middle - 60 });
    await screen.touch("touchEnd");
    await screen.rest(450);
    assert.deepEqual(await screen.run(order), keyed, "a swipe moves nothing");
    const top = await screen.run(async () => {
      const at = document.querySelector(".orbit-tree-table")!, began = performance.now();
      for (let still = 0; still < 6 && performance.now() - began < 3000; still = at.scrollTop === 0 ? still + 1 : 0) { at.scrollTop = 0; await new Promise(done => requestAnimationFrame(done)); }
      return at.scrollTop;
    });
    assert.equal(top, 0, "the list glides on after a swipe and then rests at its top");
    const rested = await screen.run(places);
    await screen.touch("touchStart", { x: rested.t2!.x, y: rested.t2!.middle });
    const taken = await screen.run(async () => {
      const began = performance.now(), held = () => document.querySelector('[data-id="t2"][data-moving]') !== null;
      while (!held() && performance.now() - began < 3000) await new Promise(done => requestAnimationFrame(done));
      return held();
    });
    assert.equal(taken, true, "a finger that rests takes the row up");
    const target = await screen.run(places);
    await screen.touch("touchMove", { x: rested.t2!.x, y: rested.t2!.middle - 10 });
    await screen.touch("touchMove", { x: rested.t2!.x, y: target.t1!.top });
    await screen.touch("touchEnd");
    await screen.rest(40);
    const fingered = await screen.run(order);
    assert.ok(fingered.indexOf("t2<t0") < fingered.indexOf("t1<t0"), `${last}: ${fingered.slice(0, 5).join(" ")}`);
  } },
  { name: "in a narrow place every title is whole and no row leaves a hole although all heights differ", async run({ screen }) {
    await screen.run(() => { Object.assign(window, { held: orbit.treeOf("thin", 2000, "height:500px;width:280px") }); });
    await screen.rest(60);
    for (const top of [0, 5000, 60000, 300]) {
      await scroll(screen, top);
      await screen.rest(40);
      assert.equal(await screen.run(holes), 0, `at ${top}`);
      assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-tree-table-row:not([data-away]) :is(.orbit-tree-table-words, .orbit-tree-table-cell)")].filter(words => words.scrollWidth > words.clientWidth + 1).length), 0);
    }
  } },
  { name: "a view that moves into another window goes on: rows, sizes, keys, language, layers, and nothing stays behind", async run({ screen, popout }) {
    await screen.run(long);
    await screen.rest(50);
    await scroll(screen, 3200);
    const top = await screen.run(() => (Math.round(document.querySelector(".orbit-tree-table")!.scrollTop)));
    const other = await popout();
    await screen.run((top: number) => { const { other } = window as unknown as { other: Window }, box = document.querySelector<HTMLElement>("#long")!; orbit.stage(other.document).append(box); box.querySelector(".orbit-tree-table")!.scrollTop = top; }, top);
    await other.rest(80);
    const rows = (await other.run(ids)).length;
    assert.equal(await other.run(holes), 0);
    await other.run(() => { document.querySelector<HTMLElement>("#long")!.style.height = "560px"; });
    await other.rest(80);
    assert.ok((await other.run(ids)).length > rows, "a taller view shows more rows: its observer came along");
    assert.equal(await other.run(holes), 0);
    await other.click(await other.at(".orbit-tree-table-row:not([data-away]) .orbit-tree-table-words", 3));
    const at = await other.run(focus);
    await other.key("ArrowDown");
    await other.rest(30);
    assert.notEqual(await other.run(focus), at);
    await screen.run(() => { orbit.speak("en"); });
    await other.rest(30);
    assert.equal(await other.run(() => document.querySelector(".orbit-tree-table-name")!.textContent), "Title");
    assert.equal(await screen.run(() => [...(window as unknown as { other: Window }).other.document.querySelectorAll("*")].every(node => node.ownerDocument === (window as unknown as { other: Window }).other.document)), true);
    await screen.run(() => { held.mounted.end(); });
    assert.deepEqual(await other.run(() => document.querySelectorAll(".orbit, orbit-root").length), 0);
  } },
];
