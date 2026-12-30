import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Task } from "../gallery/ugly.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";
import { LEAST, TRACK } from "../../../src/ui/parts/columns/layout.ts";

declare const orbit: Bench;
type Row = { readonly id: string; readonly lane: string; readonly of?: string };
type Held = { rows: { value: readonly Row[]; peek(): readonly Row[] }; log: string[]; drawn: string[] };
declare const held: Held;

/** Four columns; nothing may go to "shut", and going to "b" means something. */
const board = (rows: readonly Row[], style = "height:600px;width:1000px;overflow:auto", more: { few?: true; swim?: boolean } = {}) => {
  const list = orbit.state(rows), log: string[] = [], drawn: string[] = [], id = (row: Row) => row.id, of = (row: Row) => row.of ?? null, lane = (row: Row) => row.lane;
  const facts = [{ id: "who", name: ["谁", "Who"] as const, width: 90, draw: (row: Row) => { drawn.push(row.id); return "沈以宁"; } }, { id: "due", name: ["截止", "Due"] as const, width: 90, draw: () => "1月9日" }];
  const means = (_: Row, to: string) => to === "shut" ? { refused: ["它的笔记读不出来", "Its note cannot be read"] as const } : to === "b" ? ["提交，请人验收", "Hands it in"] as const : ["改到这一列", "Changes the column"] as const;
  const onMove = (row: Row, to: string, event: Event) => { log.push(`${row.id} to ${to}${event.isTrusted ? "" : " by nobody"}`); list.value = list.peek().map(one => one.id === row.id ? { ...one, lane: to } : one); };
  orbit.stand("board", () => [
    orbit.createElement("button", { class: "orbit before", type: "button" }, "before"),
    orbit.columns<Row>({ label: ["看板", "Board"], place: "board", empty: ["没有", "None"], rows: list.value, id, name: id, parent: of, facts, lane, ...more.swim && { bands: [{ id: "high", name: ["高", "High"] as const }], band: () => "high" }, lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, ...more.few ? [] : [{ id: "shut", name: ["丙", "C"] as const }], { id: "done", name: ["完", "Done"], folded: true }], means, onMove, onOpen: row => { log.push(`open ${row.id}`); } }),
    orbit.createElement("button", { class: "orbit after", type: "button" }, "after"),
  ], style);
  Object.assign(window, { held: { rows: list, log, drawn } });
};
const rows: readonly Row[] = [{ id: "a1", lane: "a" }, { id: "a2", lane: "a" }, { id: "a3", lane: "a", of: "a2" }, { id: "b1", lane: "b" }, { id: "b2", lane: "b" }, { id: "c1", lane: "shut" }, { id: "d1", lane: "done" }];
const many: readonly Row[] = Array.from({ length: 3000 }, (_, index) => ({ id: `n${index}`, lane: "ab"[index % 2]! }));
const focus = () => (document.activeElement as HTMLElement).dataset.id ?? document.activeElement!.className.replaceAll("orbit ", "").trim();
const said = () => document.querySelector(".orbit-columns-said")!.textContent;
const ghost = () => document.querySelector(".orbit-columns-ghost-says")?.textContent ?? null;
const log = () => held.log;
const laneOf = (id: string) => document.querySelector(`[data-id="${id}"]`)?.closest<HTMLElement>("[data-lane]")?.dataset.lane ?? null;
const middle = (selector: string) => { const box = document.querySelector(selector)!.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + Math.min(box.height / 2, 120) }; };
const start = async (screen: Screen, ...given: Parameters<typeof board>) => { await screen.run(board, ...given); await screen.rest(80); };

export const columns: readonly Proof[] = [
  { name: "a cut card fact or path gives its words on hover, focus and hold without taking the menu", async run({ screen }) {
    const note = "Species-page-style-guide-for-the-second-printing", who = "AlphainO 长江口海岸候鸟手册校对助手", path = "Spring count and ringing records for the entire Yangtze Estuary";
    const mount = (note: string, who: string, path: string, movesOnly = false) => {
      orbit.clear();
      orbit.speak("en");
      Object.assign(window, { held: { log: [] } });
      orbit.stand("clipped", () => orbit.columns<string>({
        label: ["卡片", "Cards"], empty: ["空", "Empty"], place: "clipped", rows: ["facts", "path"], id: id => id, name: id => id,
        lanes: [{ id: "todo", name: ["待处理", "Todo"] }], lane: () => "todo", onOpen: id => held.log.push(id),
        ...movesOnly ? { moves: { means: () => ["移动", "Move"] as const, onMove: () => held.log.push("moved") } } : { onMove() {} },
        group: () => "group", groups: [{ id: "group", name: [path, path] }],
        facts: [
          { id: "note", name: ["笔记", "Note"], width: 200, draw: id => id === "facts" && orbit.h(orbit.ItemLink, { to: "note", title: note, onOpen: () => held.log.push("note") }) },
          { id: "person", name: ["负责人", "Assignee"], width: 150, draw: id => id === "facts" && orbit.h(orbit.PersonMark, { name: who, kind: "person" }) },
          { id: "day", name: ["日期", "Day"], width: 80, end: true, draw: id => id === "facts" ? "Today" : null },
        ],
      }), "width:300px;height:540px;margin:0 16px");
    };
    const item = '#clipped [data-id="facts"]', parent = '#clipped [data-id="path"] .orbit-path-step';
    const facts = [item + " .orbit-columns-fact", item + " .orbit-columns-fact:nth-child(2)", parent];
    const hint = () => [...document.querySelectorAll('.orbit-layer[data-kind="hint"]')].map(el => el.textContent!);
    await screen.size(760, 720, false);
    await screen.run(mount, note, who, path);
    await screen.rest(80);
    const signGap = () => {
      const link = document.querySelector<HTMLElement>("#clipped .orbit-item-link")!;
      const icon = link.querySelector(".orbit-item-link-sign .orbit-icon")!.getBoundingClientRect();
      const text = link.querySelector(".orbit-item-link-title")!.firstChild!, first = document.createRange();
      first.setStart(text, 0); first.setEnd(text, 1);
      return first.getBoundingClientRect().left - icon.right;
    };
    const pointerGap = await screen.run(signGap);
    const available = await screen.run((title: string) => {
      const live = document.querySelector<HTMLElement>("#clipped .orbit-columns")!;
      const copy = live.cloneNode(true) as HTMLElement;
      live.after(copy);
      const edge = document.querySelector("#clipped")!.getBoundingClientRect();
      const opts = { edge, page: getComputedStyle(document.body).getPropertyValue("--background-primary") };
      const el = copy.querySelector<HTMLElement>(".orbit-item-link-title")!;
      const registered = orbit.orbitFullTextOf(live.querySelector(".orbit-item-link-title")!)?.includes(title);
      const unregistered = orbit.orbitFullTextOf(el);
      const cut = orbit.faults(copy, opts).wrong.some(issue => issue.includes("cut off") && issue.includes("orbit-item-link-title"));
      const missing = orbit.inspect(copy, orbit.orbitInspectOptions({ checks: ["unreachable-clipping"] })).some(hit => hit.code === "truncated-without-reveal");
      copy.remove();
      const link = live.querySelector<HTMLElement>(".orbit-item-link")!;
      link.style.transform = "translateX(100vw)";
      const beyond = orbit.faults(live, opts).wrong.some(issue => issue.includes("runs over") && issue.includes("orbit-item-link"));
      link.style.removeProperty("transform");
      return { registered, unregistered, cut, missing, beyond };
    }, note);
    assert.deepEqual(available, { registered: true, unregistered: null, cut: true, missing: true, beyond: true });
    for (const [i, word] of [note, who, path].entries()) {
      const sel = facts[i]!;
      assert.ok(await screen.run(sel => { const field = document.querySelector<HTMLElement>(sel)!, el = field.querySelector<HTMLElement>(".orbit-item-link-title, .orbit-person-mark-name") ?? field; return el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1; }, sel), sel);
      await screen.move(await screen.at(sel));
      await screen.rest(520);
      const shown = await screen.run(hint);
      assert.ok(shown.length === 1 && shown[0]!.includes(word), JSON.stringify({ word, shown }));
    }
    await screen.move({ x: 600, y: 600 });
    await screen.key("Tab");
    await screen.run(sel => document.querySelector<HTMLElement>(sel)!.focus(), item);
    await screen.rest();
    const full = await screen.run(hint);
    assert.ok(full.length === 1 && full[0]!.includes(note) && full[0]!.includes(who), JSON.stringify(full));
    await screen.run(() => document.querySelector<HTMLElement>('#clipped [data-id="path"]')!.focus());
    await screen.rest();
    assert.deepEqual(await screen.run(hint), [path]);
    await screen.run(sel => document.querySelector<HTMLElement>(sel)!.focus(), item + " .orbit-item-link");
    await screen.key("Enter");
    assert.deepEqual(await screen.run(log), ["note"]);
    await screen.size(360, 740, true);
    await screen.run(mount, note, who, path);
    await screen.rest(80);
    for (const [selector, words] of [[facts[1]!, [note, who]], [parent, [path]]] as const) {
      await screen.touch("touchStart", await screen.at(selector));
      await screen.rest(510);
      await screen.touch("touchEnd");
      await screen.rest(65);
      const menu = await screen.run(() => document.querySelector('.orbit-layer[data-kind="popover"]')?.textContent ?? "");
      assert.ok(menu.includes("Move") && words.every(word => menu.includes(word)), menu);
      assert.deepEqual(await screen.run(hint), []);
      await screen.key("Escape");
      await screen.rest(80);
    }
    assert.deepEqual(await screen.run(log), []);
    const link = item + " .orbit-item-link";
    const target = await screen.run(sel => {
      const el = document.querySelector<HTMLElement>(sel)!, box = el.getBoundingClientRect(), owner = el.closest(".orbit-columns-fact")!.getBoundingClientRect();
      return { width: box.width, height: box.height, right: box.right - owner.right };
    }, link);
    assert.ok(target.width >= 44 && target.height >= 44 && target.right <= 1, JSON.stringify(target));
    const touchGap = await screen.run(signGap);
    await screen.touch("touchStart", await screen.at(link)); await screen.touch("touchEnd"); await screen.rest(80);
    assert.deepEqual(await screen.run(log), ["note"]);
    await screen.run(mount, note, who, path, true);
    await screen.rest(80);
    await screen.touch("touchStart", await screen.at(facts[1]!));
    await screen.rest(510);
    await screen.touch("touchEnd");
    await screen.rest(65);
    const stationary = await screen.run(() => document.querySelector('.orbit-layer[data-kind="popover"]')?.textContent ?? "");
    assert.ok(pointerGap > 0 && touchGap > 0 && stationary.includes(note) && stationary.includes(who), JSON.stringify({ pointerGap, touchGap, stationary }));
    assert.deepEqual(await screen.run(log), []);
  } },
  { name: "a long swimlane counts every subtask without mounting all the cards; each family and the last item remain reachable", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(() => {
      const rows = Array.from({ length: 404 }, (_, i) => ({ id: String(i), parent: i % 101 ? String(i - i % 101) : null }));
      orbit.stand("families", () => orbit.columns({ label: ["分列", "Columns"], place: "families", empty: ["空", "Empty"], rows, id: row => row.id, name: row => "Check the winter plumage on page " + row.id, parent: row => row.parent, facts: [],
        lane: () => "one", lanes: [{ id: "one", name: ["待处理", "Todo"] }], bands: [{ id: "normal", name: ["普通", "Normal"] }], band: () => "normal",
      }), "width:440px;height:600px;overflow:auto");
    });
    await screen.rest(80);
    const seen = await screen.run(() => {
      const bottom = document.querySelector("#families")!.getBoundingClientRect().bottom, entries = [...document.querySelectorAll(".orbit-columns-band .orbit-columns-entry")];
      return { count: document.querySelector(".orbit-columns-band-head .orbit-columns-count")!.textContent, shown: entries.length, visible: entries.filter(row => row.getBoundingClientRect().top < bottom).length };
    });
    assert.equal(seen.count, "404");
    assert.ok(seen.visible > 0 && seen.shown <= 2 * seen.visible, JSON.stringify(seen));
    await screen.run(() => document.querySelector<HTMLElement>('.orbit-columns-band [data-id="0"]')!.focus());
    await screen.key("End"); await screen.rest(60);
    await screen.key("Enter"); await screen.rest(80);
    await screen.key("End"); await screen.rest(60);
    assert.equal(await screen.run(focus), "403");
  } },
  ...[1440, 1100, 760, 360].map((width): Proof => ({ name: `the hard workspace at ${width} px: every one of its 200 tasks can be reached, nothing lies outside, and each column says how far it goes`, async run({ screen }) {
    await screen.size(Math.max(width + 60, 420), 900);
    const wrong = await screen.run(async (width: number) => {
      const wrong: string[] = [], tasks = orbit.ugly().tasks, rest = (ms = 30) => new Promise(done => setTimeout(done, ms));
      orbit.stand("board", () => orbit.columns<Task>(orbit.uglyColumns("hard")), `width:${width}px;height:800px;overflow:auto`);
      const box = document.querySelector<HTMLElement>("#board")!;
      await rest(80);
      const seen = new Set<string>(), root = box.querySelector(".orbit-columns")!, edge = box.getBoundingClientRect().right;
      for (const lane of ["backlog", "todo", "in-progress", "in-review", "done", "canceled"]) {
        const shut = box.querySelector<HTMLElement>(`.orbit-columns-strip[data-lane="${lane}"], .orbit-columns-tab[data-lane="${lane}"]`);
        if (shut && shut.getAttribute("aria-selected") !== "true") { shut.click(); await rest(80); }
        const body = () => box.querySelector<HTMLElement>(`.orbit-columns-lane[data-lane="${lane}"] .orbit-columns-body`)!, scroller = () => width === 360 ? box : body(), foot = () => box.querySelector(`.orbit-columns-lane[data-lane="${lane}"] .orbit-columns-foot`)?.textContent ?? "";
        const count = tasks.filter(task => task.status === lane).length;
        scroller().scrollTop = 0;
        await rest();
        for (let turn = 0; turn < 400; turn += 1) {
          for (const more of body().querySelectorAll<HTMLElement>('[data-kind="more"]')) { const at = scroller().scrollTop; more.click(); await rest(20); scroller().scrollTop = at; await rest(20); }
          for (const row of body().querySelectorAll<HTMLElement>('[data-kind="row"]')) seen.add(row.dataset.id!);
          for (const part of root.querySelectorAll(".orbit-columns-entry, .orbit-columns-strip, .orbit-columns-lane")) if (part.getBoundingClientRect().right > edge + 1) { wrong.push(`${width} ${lane}: ${part.className} lies outside`); break; }
          const at = scroller(), before = at.scrollTop;
          at.scrollTop += at.clientHeight * 0.8;
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          if (Math.abs(at.scrollTop - before) < 1) break;
        }
        if (foot() !== "") wrong.push(`${width} ${lane}: the foot says "${foot()}" at the end of ${count}`);
      }
      const missing = tasks.filter(task => !seen.has(task.id)).map(task => task.id);
      if (missing.length) wrong.push(`${width}: ${missing.length} missing, such as ${missing.slice(0, 5)}`);
      return wrong.slice(0, 12);
    }, width);
    assert.deepEqual(wrong, []);
  } })),
  ...[false, true].map((swim): Proof => ({ tags: ["ui.components"], name: (swim ? "swimlanes: " : "columns: ") + "several parts whose whole stands in another column share a card under the path to it, and only they are counted, carried and have actions", async run({ screen }) {
    await start(screen, [{ id: "top", lane: "b" }, { id: "whole", lane: "b", of: "top" }, { id: "p1", lane: "a", of: "whole" }, { id: "p2", lane: "a", of: "whole" }, { id: "p3", lane: "a", of: "whole" }, { id: "alone", lane: "a" }], undefined, { swim });
    const seen = await screen.run((swim: boolean) => {
      const lane = document.querySelector(swim ? '.orbit-columns-top[data-lane="a"]' : '.orbit-columns-lane[data-lane="a"]')!, card = document.querySelector('[data-lane="a"] [data-id="p1"]')!.closest("[data-card]")!;
      return { count: lane.querySelector(".orbit-columns-count")!.textContent, rows: [...card.querySelectorAll<HTMLElement>("[data-id]")].map(row => row.dataset.id), path: [...card.querySelectorAll(".orbit-path-step")].map(step => `${step.getAttribute("role")} ${step.textContent}`), actions: card.querySelectorAll(".orbit-unfolding-action").length };
    }, swim);
    assert.deepEqual(seen, { count: "4", rows: ["p1", "p2", "p3"], path: ["link top", "link whole"], actions: 3 });
    await screen.click(await screen.at(".orbit-path-step", 1));
    assert.deepEqual(await screen.run(log), ["open whole"]);
  } })),
  { name: "a card keeps the project and parent together on one line with an ellipsis; on a phone only the chosen column has a line", async run({ screen }) {
    const stand = (width: number) => {
      orbit.clear();
      const rows = [{ id: "root", lane: "c", of: undefined }, { id: "top", lane: "b", of: "root" }, { id: "part", lane: "a", of: "top" }, { id: "alone", lane: "a", of: undefined }];
      orbit.stand("cards", () => orbit.columns({
        label: ["看板", "Board"], place: "cards", empty: ["空", "Empty"], rows, id: row => row.id, name: row => row.id === "top" ? "交付《长江口海岸候鸟手册》第一版给印厂" : "定稿第三章", parent: row => row.of ?? null, lane: row => row.lane, onOpen: () => {}, onMove: () => {},
        group: () => "guide", groups: [{ id: "guide", name: ["长江口海岸候鸟手册的全部附录", "Guide to migratory birds"] }], more: () => ["等“封面用哪种纸？”完成", "Waits for the paper"],
        facts: [{ id: "due", name: ["截止日期", "Due"], width: 90, draw: () => orbit.createElement(orbit.EditableWord, { name: ["截止日期", "Due"], value: ["今天", "Today"], change: { turn: () => {} } }) }],
        lanes: [{ id: "a", name: ["待处理", "Todo"] }, { id: "b", name: ["进行中", "In progress"] }, { id: "c", name: ["已完成", "Done"] }, { id: "d", name: ["已取消", "Canceled"] }],
      }), `width:${width}px;height:600px`);
    };
    await screen.size(1000, 800);
    await screen.run(stand, 560);
    await screen.rest(80);
    const wide = await screen.run(() => {
      const card = document.querySelector<HTMLElement>('[data-id="part"]')!, steps = [...card.querySelectorAll<HTMLElement>(".orbit-path-step")], [first, second] = steps;
      return { steps: steps.length, on: Math.abs(second!.getBoundingClientRect().top - first!.getBoundingClientRect().top) < 2, ellipsis: steps.some(step => step.scrollWidth > step.clientWidth && getComputedStyle(step).textOverflow === "ellipsis"), lines: second!.getClientRects().length, high: getComputedStyle(first!).lineHeight === getComputedStyle(card.querySelector(".orbit-columns-main")!).lineHeight && getComputedStyle(card.querySelector(".orbit-columns-quiet")!).lineHeight === getComputedStyle(card.querySelector(".orbit-columns-main")!).lineHeight };
    });
    assert.ok(wide.steps === 2 && wide.on && wide.ellipsis && wide.lines === 1 && wide.high, JSON.stringify(wide));
    await screen.click(await screen.at('[data-id="part"] .orbit-path-more'));
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelectorAll('[data-id="part"] .orbit-path-step').length), 3);
    await screen.size(390, 800, true);
    await screen.run(stand, 334);
    await screen.rest(80);
    const narrow = await screen.run(() => ({ more: document.querySelectorAll(".orbit-columns-line > .orbit-unfolding-action").length, high: Math.round(document.querySelector('[data-id="alone"]')!.getBoundingClientRect().height), bar: getComputedStyle(document.querySelector(".orbit-columns-tabs")!).scrollbarWidth }));
    assert.ok(narrow.more === 0 && narrow.bar === "none" && narrow.high < 100, JSON.stringify(narrow));
  } },
  { name: "the progress tooltip keeps its touch target without pushing the facts below the title", async run({ screen }) {
    await screen.size(390, 800, true);
    await screen.run(() => {
      const label = ["已完成一项子任务", "One subtask complete"] as const;
      orbit.stand("progress", () => orbit.columns<string>({
        label: ["分列", "Columns"], place: "progress", empty: ["没有", "None"], rows: ["book", "page"],
        id: id => id, name: id => id === "book" ? "Deliver the first edition of the shorebird handbook to the printer" : "Check the scale",
        lane: () => "todo", lanes: [{ id: "todo", name: ["待处理", "Todo"] }],
        facts: [{ id: "due", name: ["截止", "Due"], width: 100, end: true, draw: () => "9 Jan" }],
        after: id => id === "book" && orbit.h(orbit.Tooltip, { says: label }, orbit.h(orbit.Chip, { label, count: 1, of: 3, words: "hidden" })),
      }), "width:334px;height:600px");
    });
    await screen.rest(80);
    const seen = await screen.run(() => {
      const box = (id: string, selector: string) => document.querySelector(`[data-id="${id}"] ${selector}`)!.getBoundingClientRect();
      const gap = (id: string) => box(id, ".orbit-columns-fact").top - box(id, ".orbit-columns-name").bottom;
      const target = box("book", ".orbit-tooltip");
      return { extra: gap("book") - gap("page"), target: Math.min(target.width, target.height), progress: box("book", ".orbit-chip-count").top - box("book", ".orbit-columns-fact").top };
    });
    assert.ok(Math.abs(seen.extra) <= 1 && Math.abs(seen.progress) <= 3 && seen.target >= 44, JSON.stringify(seen));
  } },
  { name: "swimlanes share the strips of columns; one line gives up the person before the day, and a finger opens a card or its menu, never both", async run({ screen }) {
    const show = (width: number, swim: boolean) => {
      orbit.clear();
      const rows = ["Alexander Hoffmann-Lindqvist", "AlphainO 长江口海岸候鸟手册校对助手"].map((who, i) => ({ id: String(i), who })), log: string[] = [];
      Object.assign(window, { held: { log } });
      orbit.stand("lanes", () => orbit.columns({
        label: ["看板", "Board"], place: "lanes", empty: ["空", "Empty"], rows, id: r => r.id, lane: () => "1",
        name: r => r.id === "0" ? "Check the winter plumage and the tide and time of every photograph in the shorebird guide before sending the proofs" : "Pneumonoultramicroscopicsilicovolcanoconiosis",
        lanes: Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: ["状态", "Status"] as const })),
        ...swim && { bands: [{ id: "high", name: ["高", "High"] as const }], band: () => "high" },
        after: () => orbit.h(orbit.Chip, { icon: "list-checks", label: ["子任务", "Subtasks"], count: 0, of: 1, words: "hidden" }),
        facts: [
          { id: "who", name: ["人", "Who"], width: 132, draw: r => orbit.h(orbit.EditableWord, { name: ["人", "Who"], value: [r.who, r.who], change: { turn() {} } }) },
          { id: "priority", name: ["优先级", "Priority"], width: 84, end: true, draw: () => "High" },
          { id: "due", name: ["截止", "Due"], width: 90, end: true, draw: () => orbit.h(orbit.EditableWord, { name: ["截止", "Due"], value: ["1 day overdue", "1 day overdue"], change: { turn() {} } }) },
        ], onMove() {}, onOpen: r => { log.push(r.id); },
      }), `width:${width}px;height:600px;overflow:auto`);
    };
    const read = () => {
      const root = document.querySelector<HTMLElement>(".orbit-columns")!, band = root.querySelector(".orbit-columns-band-head"), first = root.querySelector(".orbit-columns-name")!.getBoundingClientRect();
      return {
        strips: root.querySelectorAll(".orbit-columns-strip").length, fits: root.scrollWidth <= root.clientWidth && [...root.querySelectorAll(".orbit-columns-strip")].every(s => s.getBoundingClientRect().right <= root.getBoundingClientRect().right + 1),
        ends: !band || root.querySelector(".orbit-columns-band")!.getBoundingClientRect().right <= root.querySelector(".orbit-columns-band-cell")!.getBoundingClientRect().right + 1,
        clear: !band || band.getBoundingClientRect().bottom <= first.top && root.scrollTop === 0,
        dots: root.querySelectorAll(".orbit-columns-line .orbit-unfolding-action").length,
        facts: [...root.querySelectorAll<HTMLElement>(".orbit-columns-main")].map(line => {
          const cells = [...line.querySelectorAll<HTMLElement>(".orbit-columns-fact")], who = cells[0]!, day = cells[2]!, progress = cells[3]!;
          const range = document.createRange();
          range.selectNodeContents(day.querySelector(".orbit-editable-word")!);
          const painted = range.getBoundingClientRect(), box = day.getBoundingClientRect();
          return { progress: progress.scrollWidth <= progress.clientWidth && progress.getBoundingClientRect().right <= line.getBoundingClientRect().right + 1, height: line.clientHeight, ellipsis: who.scrollWidth > who.clientWidth && getComputedStyle(who).textOverflow === "ellipsis", day: painted.left >= box.left - 1 && painted.right <= box.right + 1 && day.scrollWidth <= day.clientWidth && box.right <= line.getBoundingClientRect().right + 1 };
        }),
      };
    };
    const seen = [];
    for (const [width, swim] of [[590, false], [590, true], [334, true]] as const) {
      await screen.size(width + 56, 800, width === 334);
      await screen.run(show, width, swim);
      await screen.rest(80);
      seen.push(await screen.run(read));
    }
    const at = await screen.run(middle, '[data-id="0"] .orbit-columns-name');
    await screen.touch("touchStart", at); await screen.touch("touchEnd"); await screen.rest(40);
    assert.deepEqual(await screen.run(log), ["0"]);
    await screen.touch("touchStart", at); await screen.rest(450); await screen.touch("touchEnd"); await screen.rest(50);
    assert.ok(await screen.run(() => document.querySelector(".orbit-layer[data-kind=popover]")?.textContent?.includes("移到…")));
    await screen.key("Escape");
    assert.deepEqual(await screen.run(log), ["0"]);
    assert.deepEqual(seen.map(one => one.strips), [5, 5, 0]);
    assert.ok(seen[2]!.dots === 0 && seen.every(one => one.clear && one.fits && one.ends && one.facts.length === 2 && one.facts.every(f => f.progress && f.height < 28 && f.ellipsis && f.day)), JSON.stringify(seen));
  } },
  { name: "while a card is carried, what the drop means is said at the pointer; a refused one changes nothing, a strip takes it too, Escape puts it back", async run({ screen }) {
    await start(screen, rows);
    const from = await screen.run(middle, '[data-id="a1"] .orbit-columns-name');
    await screen.drag(from, await screen.run(middle, '.orbit-columns-lane[data-lane="b"]'), { drop: false });
    assert.deepEqual([await screen.run(ghost), await screen.run(() => document.querySelector('[data-lane="b"]')!.getAttribute("data-target"))], ["提交，请人验收", "yes"]);
    const shut = await screen.run(middle, '[data-lane="shut"]');
    await screen.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...shut, button: "left", buttons: 1 });
    await screen.rest(20);
    assert.deepEqual([await screen.run(ghost), await screen.run(() => document.querySelector('[data-lane="shut"]')!.getAttribute("data-target"))], ["它的笔记读不出来", "no"]);
    await screen.mouse("mouseReleased", shut);
    await screen.rest(30);
    assert.deepEqual([await screen.run(log), await screen.run(said), await screen.run(ghost)], [[], "它的笔记读不出来", null]);
    await screen.drag(from, await screen.run(middle, '[data-lane="b"]'), { drop: false });
    await screen.key("Escape");
    await screen.mouse("mouseReleased", from);
    await screen.rest(20);
    assert.deepEqual([await screen.run(log), await screen.run(ghost)], [[], null], "and the click that is left opens nothing");
    await screen.drag(from, await screen.run(middle, '.orbit-columns-strip[data-lane="done"]'));
    await screen.rest(40);
    assert.deepEqual([await screen.run(log), await screen.run(said)], [["a1 to done"], ""]);
  } },
  { name: "with the keys alone one goes through all columns, picks a row up, hears what each column means, and stays on it where it lands", async run({ screen }) {
    await start(screen, rows);
    await screen.run(() => document.querySelector<HTMLElement>(".before")!.focus());
    await screen.key("Tab");
    assert.equal(await screen.run(focus), "lane\na");
    await screen.key("ArrowDown"); await screen.key("ArrowDown"); await screen.key("ArrowDown");
    assert.equal(await screen.run(focus), "a3");
    await screen.key("ArrowRight");
    assert.equal(await screen.run(() => (document.activeElement as HTMLElement).closest<HTMLElement>("[data-lane]")!.dataset.lane), "b");
    await screen.key("ArrowLeft"); await screen.key("Home"); await screen.key("ArrowDown");
    assert.equal(await screen.run(focus), "a1");
    await screen.key(" ");
    assert.match(await screen.run(said) ?? "", /^拿起“a1”/);
    await screen.key("ArrowRight");
    await screen.rest(20);
    assert.deepEqual([await screen.run(said), await screen.run(ghost)], ["提交，请人验收", "提交，请人验收"]);
    await screen.key("ArrowRight");
    assert.equal(await screen.run(said), "它的笔记读不出来");
    await screen.key("ArrowLeft"); await screen.key(" ");
    await screen.rest(60);
    assert.deepEqual([await screen.run(log), await screen.run(focus), await screen.run(laneOf, "a1")], [["a1 to b"], "a1", "b"]);
    await screen.key(" "); await screen.key("ArrowLeft"); await screen.key("Escape");
    await screen.rest(20);
    assert.deepEqual([await screen.run(log), await screen.run(focus), await screen.run(ghost)], [["a1 to b"], "a1", null]);
    await screen.key("Enter");
    assert.deepEqual(await screen.run(log), ["a1 to b", "open a1"]);
    await screen.key("Tab"); await screen.key("Tab");
    assert.equal(await screen.run(focus), "after");
  } },
  { name: "columns open and collapse by press and by key, and the one used longest ago gives way", async run({ screen }) {
    await start(screen, rows, "height:600px;width:700px;overflow:auto");
    const open = () => [...document.querySelectorAll<HTMLElement>(".orbit-columns-lane")].map(lane => lane.dataset.lane);
    assert.deepEqual(await screen.run(open), ["a", "b"]);
    await screen.click(await screen.run(middle, '.orbit-columns-strip[data-lane="shut"]'));
    await screen.rest(60);
    const second = await screen.run(open);
    assert.ok(second.length === 2 && second.includes("shut"), second.join());
    await screen.click(await screen.run(middle, '.orbit-columns-strip[data-lane="done"]'));
    await screen.rest(60);
    assert.deepEqual(await screen.run(open), ["shut", "done"]);
    await screen.key("c");
    await screen.rest(60);
    assert.equal((await screen.run(open)).includes("done"), false);
  } },
  { name: "Move to lists every column with what it means, and why one is shut", async run({ screen }) {
    await start(screen, rows);
    await screen.click(await screen.at('[data-id="a1"] .orbit-unfolding-action'));
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(300);
    const choices = await screen.run(() => [...document.querySelectorAll(".orbit-layer[data-kind=popover] [role=radio]")].map(choice => [(choice as HTMLElement).innerText.replace(/\s+/g, " ").trim(), choice.getAttribute("aria-disabled")]));
    assert.equal(choices.length, 4);
    assert.ok(choices[1]![0]!.includes("提交，请人验收") && choices[2]![0]!.includes("它的笔记读不出来") && choices[2]![1] === "true", JSON.stringify(choices));
    await screen.click(await screen.at(".orbit-layer[data-kind=popover] [role=radio]", 1));
    await screen.rest(60);
    assert.deepEqual(await screen.run(log), ["a1 to b"]);
  } },
  { name: "on a phone a finger that rests carries a card onto the name of a column, one that rests and stays opens what can be done, a tap opens it, and one that goes on scrolls", async run({ screen }) {
    await screen.size(360, 760, true);
    await start(screen, rows, "height:700px;width:340px;overflow:auto");
    const at = await screen.run(middle, '[data-id="a1"] .orbit-columns-name');
    await screen.touch("touchStart", at); await screen.touch("touchEnd");
    await screen.rest(40);
    assert.deepEqual(await screen.run(log), ["open a1"]);
    await screen.touch("touchStart", at); await screen.rest(450);
    const tab = await screen.run(middle, '.orbit-columns-tab[data-lane="b"]');
    await screen.touch("touchMove", { x: at.x, y: at.y - 20 }); await screen.touch("touchMove", tab);
    await screen.rest(30);
    assert.equal(await screen.run(ghost), "提交，请人验收");
    await screen.touch("touchEnd");
    await screen.rest(60);
    assert.deepEqual(await screen.run(log), ["open a1", "a1 to b"]);
    const next = await screen.run(middle, '[data-id="a2"] .orbit-columns-name');
    await screen.touch("touchStart", next); await screen.rest(450); await screen.touch("touchEnd");
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=popover]")?.textContent?.includes("移到…")), true);
    await screen.key("Escape");
    await screen.rest(300);
    const small = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-columns-tab, .orbit-columns-entry, .orbit-columns button")].map(one => [one.className.replaceAll("orbit ", ""), Math.round(one.getBoundingClientRect().height)] as const).filter(([, high]) => high < 44));
    assert.deepEqual(small, []);
  } },
  { name: "of three thousand items few are in the page, one that changes draws one, scrolling draws none again, and End reaches the last", async run({ screen }) {
    await start(screen, many);
    assert.ok(await screen.run(() => document.querySelectorAll(".orbit-columns-entry").length) < 60);
    const drawn = await screen.run(async () => {
      const rest = () => new Promise(done => setTimeout(done, 80)), there = () => new Set([...document.querySelectorAll<HTMLElement>(".orbit-columns-entry")].map(row => row.dataset.id!));
      held.drawn.length = 0;
      held.rows.value = held.rows.peek().map(row => row.id === "n2" ? { ...row } : row);
      await rest();
      const one = held.drawn.splice(0), was = there();
      document.querySelector(".orbit-columns-body")!.scrollTop = 300;
      await rest();
      return [one, held.drawn.splice(0).filter(id => was.has(id))];
    });
    assert.deepEqual(drawn, [["n2"], []]);
    await screen.run(() => document.querySelector<HTMLElement>('[data-lane="a"] .orbit-columns-entry')!.focus());
    await screen.key("End");
    await screen.rest(80);
    const seen = await screen.run(() => { const row = document.activeElement as HTMLElement, body = row.closest(".orbit-columns-body")!.getBoundingClientRect(), box = row.getBoundingClientRect(); return { last: Number(row.dataset.id!.slice(1)) > 2990, above: Math.max(0, Math.round(body.top - box.top)), below: Math.max(0, Math.round(box.bottom - body.bottom)) }; });
    assert.deepEqual(seen, { last: true, above: 0, below: 0 });
  } },
  { name: "what a press must not do: open while text is marked, or when the press was for something on the card", async run({ screen }) {
    await start(screen, rows);
    await screen.click(await screen.at('[data-id="a1"] .orbit-unfolding-action'));
    await screen.rest(40);
    assert.deepEqual(await screen.run(log), []);
    await screen.key("Escape");
    await screen.rest(300);
    const opened = await screen.run(() => { const row = document.querySelector<HTMLElement>('[data-id="a1"]')!; row.focus(); for (const init of [{ key: "Enter", isComposing: true }, { key: " ", keyCode: 229 }]) row.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); return [held.log, document.querySelector(".orbit-columns")!.hasAttribute("data-moving")]; });
    assert.deepEqual(opened, [[], false]);
  } },
  { name: "a board that moves into a second window while a card is carried lets go of it, and moving works there", async run({ screen, popout }) {
    const other = await popout();
    await start(screen, rows, "height:560px;width:680px;overflow:auto", { few: true });
    const from = await screen.run(middle, '[data-id="a1"] .orbit-columns-name');
    await screen.drag(from, await screen.run(middle, '[data-lane="b"]'), { drop: false });
    await screen.run(() => { const { other } = window as unknown as { other: Window }; orbit.stage(other.document).append(document.querySelector("#board")!); });
    await screen.mouse("mouseReleased", from);
    await other.rest(80);
    assert.deepEqual([await other.run(ghost), await screen.run(log)], [null, []]);
    await other.drag(await other.run(middle, '[data-id="a1"] .orbit-columns-name'), await other.run(middle, '.orbit-columns-lane[data-lane="b"]'));
    await other.rest(60);
    assert.deepEqual(await screen.run(log), ["a1 to b"]);
    await other.run(() => { document.querySelector("#board")!.remove(); });
  } },
  { name: "a move re-checks the row and target by ID at drop time, survives deletion, says when it failed, and leaves the outcome to whoever runs it", async run({ screen }) {
    await screen.run(() => {
      type Item = { readonly id: string; readonly title: string; readonly lane: string; readonly locked?: boolean };
      const list = orbit.state<readonly Item[]>([{ id: "1", title: "First", lane: "a" }, { id: "2", title: "Second", lane: "b" }]);
      const cols = orbit.state([{ id: "a", name: ["甲", "A"] as const }, { id: "b", name: ["乙", "B"] as const }]);
      const log: string[] = [];
      let mode: "ok" | "throw" | "reject" | "no" = "ok";
      orbit.stand("board", () => orbit.columns<Item>({
        label: ["看板", "Board"], place: "fresh", empty: ["空", "Empty"], rows: list.value, lanes: cols.value,
        id: r => r.id, name: r => r.title, facts: [], lane: r => r.lane,
        means: (r, to) => r.locked ? { refused: ["已锁定", "Locked"] as const } : [`移到${to}`, `Move to ${to}`] as const,
        onMove: (r, to) => {
          log.push(`${r.id}:${r.title}:${to}`);
          if (mode === "throw") throw new Error("blocked");
          if (mode === "reject") return Promise.reject(new Error("async blocked"));
          if (mode === "no") return Promise.resolve(false);
        },
      }), "height:420px;width:720px;overflow:auto");
      Object.assign(window, { held: { rows: list, cols, log, setMode: (next: typeof mode) => { mode = next; } } });
    });
    await screen.rest(80);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="1"]')!.focus());
    await screen.key(" "); await screen.key("ArrowRight");
    await screen.run(() => { held.rows.value = [{ id: "1", title: "Now locked", lane: "a", locked: true } as unknown as Row, held.rows.peek()[1]!]; });
    await screen.rest(50);
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await screen.run(log), await screen.run(said)], [[], "已锁定"]);

    await screen.run(() => { held.rows.value = [{ id: "1", title: "First", lane: "a" } as unknown as Row, { id: "2", title: "Second", lane: "b" } as unknown as Row]; (held as unknown as { setMode(m: string): void }).setMode("throw"); });
    await screen.rest(50);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="1"]')!.focus());
    await screen.key(" "); await screen.key("ArrowRight"); await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await screen.run(said), await screen.run(() => orbit.errors.splice(0).length)], ["没有移动", 1]);

    await screen.run(() => { (held as unknown as { setMode(m: string): void }).setMode("reject"); });
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="1"]')!.focus());
    await screen.key(" "); await screen.key("ArrowRight"); await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([await screen.run(said), await screen.run(() => orbit.errors.splice(0).length)], ["没有移动", 1]);

    await screen.run(() => { (held as unknown as { setMode(m: string): void }).setMode("no"); held.log.length = 0; });
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="1"]')!.focus());
    await screen.key(" "); await screen.key("ArrowRight"); await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([(await screen.run(log)).length, await screen.run(laneOf, "1"), await screen.run(said)], [1, "a", ""], "whoever runs the move says what came of it");

    await screen.run(() => { (held as unknown as { setMode(m: string): void }).setMode("ok"); held.log.length = 0; });
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="1"]')!.focus());
    await screen.key(" "); await screen.key("ArrowRight");
    await screen.run(() => { held.rows.value = []; (held as unknown as { cols: { value: readonly unknown[] } }).cols.value = []; });
    await screen.rest(50);
    await screen.key("ArrowRight"); await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await screen.run(log), await screen.run(said), await screen.run(() => orbit.errors.slice())], [[], "没有移动", []]);
  } },
  { name: "the line after a column gives it the width that a person wants: by pointer, by key, kept by its owner, and never outside of the place", async run({ screen }) {
    await screen.size(1100, 700);
    await screen.run(() => {
      const names = ["校对", "Recalculate the autumn body-condition index for five affected shorebird species", "核对二零二六年秋季环志数据里缺少环号的记录，能从照片认出的补上"], widths = orbit.state<Readonly<Record<string, number>>>({});
      const list = Array.from({ length: 24 }, (_, index) => ({ id: `t${index}`, title: names[index % 3]!, lane: "abc"[index % 3]! }));
      orbit.stand("board", () => orbit.columns({ label: ["看板", "Board"], place: "wide", empty: ["空", "Empty"], rows: list, id: r => r.id, name: r => r.title, facts: [], lane: r => r.lane, widths, lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "Awaiting acknowledgement"], sign: orbit.h(orbit.StateMark, { state: "in-review", words: "none" }) }, { id: "c", name: ["丙", "C"] }, { id: "done", name: ["完", "Done"], folded: true }] }), "height:500px;width:910px;overflow:auto");
      Object.assign(window, { held: { widths } });
    });
    await screen.rest(90);
    const seen = () => { const box = document.querySelector("#board")!, wide = (lane: string) => Math.round(document.querySelector(`.orbit-columns-lane[data-lane="${lane}"]`)?.getBoundingClientRect().width ?? 0); return { a: wide("a"), b: wide("b"), c: wide("c"), outside: box.scrollWidth > box.clientWidth, kept: Object.keys((held as unknown as { widths: { value: object } }).widths.value).sort().join() }; };
    const line = (lane: string) => screen.at(`.orbit-columns-edge[data-line="${lane}"]`), first = await screen.run(seen);
    assert.ok(Math.abs(first.a - first.b) <= 1 && Math.abs(first.b - first.c) <= 1 && first.kept === "" && !first.outside, JSON.stringify(first));

    const edge = await line("a");
    await screen.drag(edge, { x: edge.x + 60, y: edge.y });
    await screen.rest(60);
    const pulled = await screen.run(seen);
    assert.ok(Math.abs(pulled.a - first.a - 60) <= 1 && Math.abs(first.b - pulled.b - 60) <= 1 && Math.abs(pulled.c - first.c) <= 1 && !pulled.outside, JSON.stringify([first, pulled]));
    assert.equal(pulled.kept, "a,b");

    const there = await line("a");
    await screen.drag(there, { x: there.x - 90, y: there.y }, { drop: false });
    await screen.key("Escape");
    await screen.mouse("mouseReleased", there);
    await screen.rest(60);
    assert.deepEqual(await screen.run(seen), pulled, "Escape puts it back");

    await screen.run(() => document.querySelector<HTMLElement>('.orbit-columns-lane[data-lane="c"] .orbit-columns-head')!.focus());
    await screen.key("Shift+ArrowRight"); await screen.key("Shift+ArrowRight");
    await screen.rest(40);
    const keyed = await screen.run(seen);
    assert.ok(Math.abs(keyed.c - pulled.c - 32) <= 2 && Math.abs(keyed.a - pulled.a) <= 34 && !keyed.outside, `the last column takes from the one before it: ${JSON.stringify([pulled, keyed])}`);
    assert.match(await screen.run(said) ?? "", /^“丙”宽 \d+ 个字$/);

    const em = await screen.run(() => parseFloat(getComputedStyle(document.querySelector(".orbit-columns")!).fontSize));
    const far = await line("a");
    await screen.drag(far, { x: far.x + keyed.b + keyed.c - (2 * LEAST - LEAST / 2) * em + 3, y: far.y });
    await screen.rest(80);
    const shut = await screen.run(seen);
    assert.ok(shut.b === 0 && shut.c > 0 && shut.a > keyed.a + 100 && !shut.outside, `pulled over it, a column is a strip: ${JSON.stringify(shut)}`);
    await screen.click(await screen.at('.orbit-columns-strip[data-lane="b"]'));
    await screen.rest(80);
    assert.ok((await screen.run(seen)).b >= TRACK * em - 1, "and comes back at a click");

    for (const lane of ["a", "b"]) { await screen.run((lane: string) => { document.querySelector(`.orbit-columns-edge[data-line="${lane}"]`)!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); }, lane); await screen.rest(50); }
    const even = await screen.run(seen);
    assert.ok(Math.abs(even.a - first.a) <= 1 && Math.abs(even.b - first.b) <= 1 && even.kept === "", JSON.stringify(even));

    for (const width of [12, 14, 17]) {
      await screen.run((width: number) => { orbit.speak("en"); (held as unknown as { widths: { value: unknown } }).widths.value = { a: 24, b: width }; }, width);
      await screen.rest(60);
      const over = await screen.run(() => { const lane = document.querySelector('.orbit-columns-lane[data-lane="b"]')!, edge = lane.getBoundingClientRect().right; return [...lane.querySelectorAll(".orbit-columns-top *")].filter(one => one.getBoundingClientRect().right > edge + 1).map(one => one.className); });
      assert.deepEqual(over, [], `the head of a column of ${width} letters`);
    }
    await screen.run(() => { orbit.speak("zh"); (held as unknown as { widths: { value: unknown } }).widths.value = { a: 40 }; });
    for (const width of [1040, 820, 620, 420]) {
      await screen.run((width: number) => { document.querySelector<HTMLElement>("#board")!.style.width = `${width}px`; }, width);
      await screen.rest(80);
      const now = await screen.run(seen);
      assert.ok(!now.outside, `${width}: ${JSON.stringify(now)}`);
      if (width === 420) assert.equal(await screen.run(() => document.querySelector(".orbit-columns-edge")), null, "nothing to size where one column is shown");
    }
  } },
  { name: "an explicit empty-ID lane still includes rows whose lane is unknown so total counts match rows", async run({ screen }) {
    await screen.run(() => {
      const items = [{ id: "1", lane: "a" }, { id: "2", lane: "b" }, { id: "3", lane: "lost" }];
      orbit.stand("board", () => orbit.columns({
        label: ["看板", "Board"], place: "orphans", empty: ["空", "Empty"], rows: items,
        id: r => r.id, name: r => r.id, facts: [], lane: r => r.lane,
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, { id: "", name: ["未分配", "Unassigned"] }],
      }), "height:420px;width:820px;overflow:auto");
    });
    await screen.rest(60);
    const counts = await screen.run(() => [...document.querySelectorAll(".orbit-columns-count")].map(el => Number(el.textContent)));
    assert.deepEqual(counts, [1, 1, 1]);
  } },
  { name: "on a phone or with many lanes, tabs stay bounded in one row and keyboard focus stays clear of sticky tabs and foot", async run({ screen }) {
    await screen.size(760, 640);
    await screen.run(() => {
      const keys = Array.from({ length: 14 }, (_, index) => `Project-${index}`);
      orbit.stand("board", () => orbit.columns({
        label: ["看板", "Board"], place: "many-lanes", empty: ["空", "Empty"],
        rows: keys.map((lane, index) => ({ id: `p${index}`, lane })),
        id: r => r.id, name: r => r.id, facts: [], lane: r => r.lane,
        lanes: keys.map(id => ({ id, name: [id, id] as const })),
      }), "height:520px;width:740px;overflow:auto");
    });
    await screen.rest(90);
    const wideMany = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#board")!, lane = box.querySelector<HTMLElement>(".orbit-columns-lane")!, tabs = box.querySelector<HTMLElement>(".orbit-columns-tabs")!;
      return { spill: box.scrollWidth > box.clientWidth, laneWidth: lane.offsetWidth, tabsHeight: Math.round(tabs.getBoundingClientRect().height) };
    });
    assert.ok(!wideMany.spill && wideMany.laneWidth >= 700 && wideMany.tabsHeight <= 72, JSON.stringify(wideMany));

    await screen.size(360, 640, true);
    await screen.run(() => {
      (orbit as unknown as { wear(theme: string, size: string): void }).wear("orbit-light", "20");
      orbit.clear();
      const items: readonly Row[] = [
        { id: "p0", lane: "a" },
        ...Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, lane: "a", of: "p0" })),
        ...Array.from({ length: 54 }, (_, i) => ({ id: `t${i}`, lane: "a" })),
      ];
      const keys = Array.from({ length: 14 }, (_, i) => `Shorebird guide ${i}`);
      orbit.stand("board", () => orbit.columns({
        label: ["看板", "Board"], place: "phone-focus", empty: ["空", "Empty"], rows: items,
        id: r => r.id, name: r => `Order proofs ${r.id}`, parent: r => r.of ?? null, facts: [], lane: r => r.lane,
        lanes: [{ id: "a", name: ["甲", "Shorebird guide A"] }, ...keys.map(id => ({ id, name: [id, id] as const }))],
      }), "height:550px;width:340px;overflow:auto");
    });
    await screen.rest(130);
    const phoneTabs = await screen.run(() => Math.round(document.querySelector(".orbit-columns-tabs")!.getBoundingClientRect().height));
    assert.ok(phoneTabs <= 72, `tabs height ${phoneTabs}`);
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-columns-entry")!.focus());
    const occluded: string[] = [];
    for (let step = 0; step < 20; step += 1) {
      await screen.key("ArrowDown");
      await screen.rest(25);
      const bad = await screen.run(() => {
        const el = document.activeElement as HTMLElement, r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + 30, r.top + Math.min(20, r.height / 2));
        return hit && el.contains(hit) ? null : `down ${el.dataset.id} hit ${hit?.className}`;
      });
      if (bad) occluded.push(bad);
    }
    for (let step = 0; step < 12; step += 1) {
      await screen.key("ArrowUp");
      await screen.rest(25);
      const bad = await screen.run(() => {
        const el = document.activeElement as HTMLElement, r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + 30, r.top + Math.min(20, r.height / 2));
        return hit && el.contains(hit) ? null : `up ${el.dataset.id} hit ${hit?.className}`;
      });
      if (bad) occluded.push(bad);
    }
    await screen.run(() => {
      orbit.clear();
      type Item = { readonly id: string; readonly title: string; readonly lane: string; readonly locked?: boolean };
      const list = orbit.state<readonly Item[]>([{ id: "1", title: "First", lane: "a" }, { id: "2", title: "Second", lane: "b" }]);
      const log: string[] = [];
      orbit.stand("board", () => orbit.columns<Item>({
        label: ["看板", "Board"], place: "touch-lock", empty: ["空", "Empty"], rows: list.value,
        id: r => r.id, name: r => r.title, facts: [], lane: r => r.lane,
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }],
        means: (r, to) => r.locked ? { refused: ["已锁定", "Locked"] as const } : [`移到${to}`, `Move to ${to}`] as const,
        onMove: (r, to) => { log.push(`${r.id}:${to}`); },
      }), "height:550px;width:340px;overflow:auto");
      Object.assign(window, { held: { rows: list, log } });
    });
    await screen.rest(90);
    const start = await screen.run(middle, '[data-id="1"] .orbit-columns-name'), tabB = await screen.run(middle, '.orbit-columns-tab[data-lane="b"]');
    await screen.touch("touchStart", start); await screen.rest(450);
    await screen.touch("touchMove", tabB); await screen.rest(50);
    await screen.run(() => { held.rows.value = [{ id: "1", title: "Now locked", lane: "a", locked: true } as unknown as Row, held.rows.peek()[1]!]; });
    await screen.rest(50);
    await screen.touch("touchEnd"); await screen.rest(70);
    const touchRes = await screen.run(() => [held.log, document.querySelector(".orbit-columns-said")!.textContent]);
    await screen.run(() => { (orbit as unknown as { wear(theme: string, size: string): void }).wear("default-light", "16"); });
    assert.deepEqual(occluded, []);
    assert.deepEqual(touchRes, [[], "已锁定"]);
  } },
  { name: "the last open column narrows with Shift+ArrowLeft when spare room exists and shows no right resize edge when folded strips follow with no spare", async run({ screen }) {
    await screen.size(1480, 700);
    await screen.run(() => {
      const widths = orbit.state<Readonly<Record<string, number>>>({});
      const list = [{ id: "a1", lane: "a" }, { id: "b1", lane: "b" }, { id: "d1", lane: "done" }, { id: "x1", lane: "canceled" }];
      orbit.stand("board", () => orbit.columns({
        label: ["看板", "Board"], place: "last-open-spare", empty: ["空", "Empty"], rows: list,
        id: r => r.id, name: r => r.id, facts: [], lane: r => r.lane, widths,
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, { id: "done", name: ["完", "Done"], folded: true }, { id: "canceled", name: ["取消", "Canceled"], folded: true }],
      }), "height:420px;width:1400px;overflow:auto");
      Object.assign(window, { held: { widths } });
    });
    await screen.rest(90);
    const before = await screen.run(() => ({
      a: Math.round(document.querySelector('.orbit-columns-lane[data-lane="a"]')!.getBoundingClientRect().width),
      b: Math.round(document.querySelector('.orbit-columns-lane[data-lane="b"]')!.getBoundingClientRect().width),
      bEdge: document.querySelector('.orbit-columns-edge[data-line="b"]') !== null,
    }));
    assert.equal(before.bEdge, true, "last open column with spare room has a right edge");
    await screen.run(() => document.querySelector<HTMLElement>('.orbit-columns-lane[data-lane="b"] .orbit-columns-head')!.focus());
    await screen.key("Shift+ArrowLeft");
    await screen.rest(50);
    const after = await screen.run(() => ({
      a: Math.round(document.querySelector('.orbit-columns-lane[data-lane="a"]')!.getBoundingClientRect().width),
      b: Math.round(document.querySelector('.orbit-columns-lane[data-lane="b"]')!.getBoundingClientRect().width),
      said: document.querySelector(".orbit-columns-said")!.textContent,
    }));
    assert.ok(after.b < before.b - 10, `last open column must narrow on Shift+ArrowLeft with spare room: before=${JSON.stringify(before)}, after=${JSON.stringify(after)}`);
    assert.equal(after.a, before.a, `preceding column stays unchanged when narrowing into spare: before=${JSON.stringify(before)}, after=${JSON.stringify(after)}`);
    assert.match(after.said ?? "", /^“乙”宽 \d+ 个字$/);

    await screen.run(() => {
      orbit.clear();
      const widths = orbit.state<Readonly<Record<string, number>>>({});
      const list = [{ id: "a1", lane: "a" }, { id: "b1", lane: "b" }, { id: "c1", lane: "c" }, { id: "d1", lane: "done" }, { id: "x1", lane: "canceled" }];
      orbit.stand("board", () => orbit.columns({
        label: ["看板", "Board"], place: "last-open-full", empty: ["空", "Empty"], rows: list,
        id: r => r.id, name: r => r.id, facts: [], lane: r => r.lane, widths,
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, { id: "c", name: ["丙", "C"] }, { id: "done", name: ["完", "Done"], folded: true }, { id: "canceled", name: ["取消", "Canceled"], folded: true }],
      }), "height:420px;width:1000px;overflow:auto");
    });
    await screen.rest(90);
    const full = await screen.run(() => ({
      edges: [...document.querySelectorAll<HTMLElement>(".orbit-columns-edge")].map(el => el.dataset.line),
      b: Math.round(document.querySelector('.orbit-columns-lane[data-lane="b"]')!.getBoundingClientRect().width),
      c: Math.round(document.querySelector('.orbit-columns-lane[data-lane="c"]')!.getBoundingClientRect().width),
    }));
    assert.deepEqual(full.edges, ["a", "b"], "last open column has no right edge when folded strips follow and spare is zero");
    await screen.run(() => document.querySelector<HTMLElement>('.orbit-columns-lane[data-lane="c"] .orbit-columns-head')!.focus());
    await screen.key("Shift+ArrowLeft");
    await screen.rest(50);
    const fullAfter = await screen.run(() => ({
      b: Math.round(document.querySelector('.orbit-columns-lane[data-lane="b"]')!.getBoundingClientRect().width),
      c: Math.round(document.querySelector('.orbit-columns-lane[data-lane="c"]')!.getBoundingClientRect().width),
    }));
    assert.ok(fullAfter.c < full.c - 10 && fullAfter.b > full.b + 10, `Shift+ArrowLeft with zero spare narrows c into b: ${JSON.stringify([full, fullAfter])}`);
  } },
  { name: "Enter or Space after another device relocates a lifted card ends the interrupted drop instead of opening detail", async run({ screen }) {
    await screen.run(() => {
      const list = orbit.state<readonly Row[]>([{ id: "1", lane: "a" }, { id: "2", lane: "b" }]);
      const log: string[] = [];
      orbit.stand("board", () => orbit.columns<Row>({
        label: ["看板", "Board"], place: "relocated-drop", empty: ["空", "Empty"], rows: list.value,
        id: r => r.id, name: r => r.id, facts: [], lane: r => r.lane,
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, { id: "c", name: ["丙", "C"] }],
        onMove: (r, to) => { log.push(`move ${r.id} to ${to}`); },
        onOpen: r => { log.push(`open ${r.id}`); },
      }), "height:420px;width:900px;overflow:auto");
      Object.assign(window, { held: { rows: list, log } });
    });
    await screen.rest(80);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="1"]')!.focus());
    await screen.key(" ");
    await screen.key("ArrowRight");
    await screen.run(() => { held.rows.value = [{ id: "1", lane: "c" }, { id: "2", lane: "b" }]; });
    await screen.rest(60);
    await screen.key("Enter");
    await screen.rest(50);
    assert.deepEqual([await screen.run(log), await screen.run(said), await screen.run(laneOf, "1")], [[], "没有移动", "c"], "interrupted drop Enter must not open detail");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await screen.run(log), ["open 1"], "a subsequent intentional Enter still opens detail");
  } },
  { name: "on a tablet a card shows no more-sign at rest, and a held card opens its menu with every act and a move", async run({ screen }) {
    await screen.size(768, 1000, true);
    await screen.run(() => {
      orbit.clear();
      const log: string[] = [], rows = [{ id: "a1", lane: "a" }, { id: "b1", lane: "b" }];
      orbit.stand("tablet-cards", () => orbit.columns({
        label: ["看板", "Board"], place: "tablet-cards", empty: ["空", "Empty"], rows, id: row => row.id, name: row => row.id, lane: row => row.lane,
        facts: [{ id: "due", name: ["截止", "Due"] as const, width: 90, draw: () => "1月4日" }],
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }], onMove: (row, to) => { log.push(`move ${row.id} to ${to}`); }, onOpen: row => { log.push(`open ${row.id}`); },
        actions: row => [{ id: "accept", icon: "check", label: ["通过", "Accept"], onPress: () => { log.push(`accept ${row.id}`); } }],
      }), "height:560px;width:720px;overflow:auto");
      Object.assign(window, { held: { rows, log } });
    });
    await screen.rest(80);
    assert.equal(await screen.run(() => document.querySelectorAll(".orbit-columns-line > .orbit-unfolding-action").length), 0, "no act sign at rest");
    const at = await screen.run(() => { const box = document.querySelector<HTMLElement>('#tablet-cards [data-id="a1"] .orbit-columns-name')!.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
    await screen.touch("touchStart", at); await screen.rest(700); await screen.touch("touchEnd");
    await screen.rest(80);
    const menu = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind=popover] button")].map(one => one.textContent?.trim()));
    assert.deepEqual(menu, ["移到…", "通过"]);
    assert.deepEqual(await screen.run(log), []);
  } },
];
