import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Task } from "../gallery/ugly.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Row = { readonly id: string; readonly lane: string; readonly of?: string };
type Held = { rows: { value: readonly Row[]; peek(): readonly Row[] }; log: string[]; drawn: string[] };
declare const held: Held;

/** Four columns; nothing may go to "shut", and going to "b" means something. */
const board = (rows: readonly Row[], style = "height:600px;width:1000px;overflow:auto", more: { few?: true } = {}) => {
  const list = orbit.state(rows), log: string[] = [], drawn: string[] = [], id = (row: Row) => row.id, of = (row: Row) => row.of ?? null, lane = (row: Row) => row.lane;
  const facts = [{ id: "who", name: ["谁", "Who"] as const, width: 90, draw: (row: Row) => { drawn.push(row.id); return "沈以宁"; } }, { id: "due", name: ["截止", "Due"] as const, width: 90, draw: () => "1月9日" }];
  const means = (_: Row, to: string) => to === "shut" ? { refused: ["它的笔记读不出来", "Its note cannot be read"] as const } : to === "b" ? ["提交，请人验收", "Hands it in"] as const : ["改到这一列", "Changes the column"] as const;
  const onMove = (row: Row, to: string, event: Event) => { log.push(`${row.id} to ${to}${event.isTrusted ? "" : " by nobody"}`); list.value = list.peek().map(one => one.id === row.id ? { ...one, lane: to } : one); };
  orbit.stand("board", () => [
    orbit.createElement("button", { class: "orbit before", type: "button" }, "before"),
    orbit.columns<Row>({ label: ["看板", "Board"], place: "board", empty: ["没有", "None"], rows: list.value, id, name: id, parent: of, facts, lane, lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, ...more.few ? [] : [{ id: "shut", name: ["丙", "C"] as const }], { id: "done", name: ["完", "Done"], folded: true }], means, onMove, onOpen: row => { log.push(`open ${row.id}`); } }),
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
  { name: "the hard workspace: every one of its 200 tasks can be reached, nothing lies outside, and each column says how far it goes", async run({ screen }) {
    await screen.size(1500, 900);
    const wrong = await screen.run(async () => {
      const wrong: string[] = [], tasks = orbit.ugly().tasks, rest = (ms = 30) => new Promise(done => setTimeout(done, ms));
      orbit.stand("board", () => orbit.columns<Task>(orbit.uglyColumns("hard")), "width:1440px;height:800px;overflow:auto");
      const box = document.querySelector<HTMLElement>("#board")!;
      for (const width of [1440, 1100, 760, 360]) {
        box.style.width = `${width}px`;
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
            await new Promise(done => requestAnimationFrame(() => setTimeout(() => requestAnimationFrame(done))));
            if (Math.abs(at.scrollTop - before) < 1) break;
          }
          if (foot() !== `一共 ${count} 项，到底了`) wrong.push(`${width} ${lane}: the foot says "${foot()}" at the end of ${count}`);
        }
        const missing = tasks.filter(task => !seen.has(task.id)).map(task => task.id);
        if (missing.length) wrong.push(`${width}: ${missing.length} missing, such as ${missing.slice(0, 5)}`);
      }
      return wrong.slice(0, 12);
    });
    assert.deepEqual(wrong, []);
  } },
  { name: "several parts whose whole stands in another column share a card under the path to it, and only they are counted, carried and have actions", async run({ screen }) {
    await start(screen, [{ id: "top", lane: "b" }, { id: "whole", lane: "b", of: "top" }, { id: "p1", lane: "a", of: "whole" }, { id: "p2", lane: "a", of: "whole" }, { id: "p3", lane: "a", of: "whole" }, { id: "alone", lane: "a" }]);
    const seen = await screen.run(() => {
      const lane = document.querySelector('.orbit-columns-lane[data-lane="a"]')!, card = lane.querySelector('[data-id="p1"]')!.closest("[data-card]")!;
      return { count: lane.querySelector(".orbit-columns-count")!.textContent, rows: [...card.querySelectorAll<HTMLElement>("[data-id]")].map(row => row.dataset.id), path: [...card.querySelectorAll(".orbit-path-step")].map(step => `${step.getAttribute("role")} ${step.textContent}`), actions: card.querySelectorAll(".orbit-unfolding-action").length };
    });
    assert.deepEqual(seen, { count: "4", rows: ["p1", "p2", "p3"], path: ["link top", "link whole"], actions: 3 });
    await screen.click(await screen.at(".orbit-path-step", 1));
    assert.deepEqual(await screen.run(log), ["open whole"]);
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
    assert.deepEqual([await screen.run(log), await screen.run(said)], [["a1 to done"], "已移到“完”"]);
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
];
