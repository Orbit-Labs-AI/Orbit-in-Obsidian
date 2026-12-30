import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Task } from "../gallery/ugly.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;
type Row = { readonly id: string; readonly name: string; readonly of?: string };
type Held = { rows: { value: readonly Row[]; peek(): readonly Row[] }; sort: { value: { id: string; down: boolean } | null }; opened: string[]; drawn: string[]; end(): void };
declare const held: Held;

const stand = (count: number, wide = 100, style = "height:500px;width:800px;overflow:auto") => {
  const rows = orbit.state<readonly Row[]>(Array.from({ length: count }, (_, index) => ({ id: `r${index}`, name: index === 1 ? "A name that is much longer than its column can be, whatever one does with the others beside it here" : `Row ${index}`, ...index % 5 ? { of: `r${index - index % 5}` } : {} })));
  const sort = orbit.state<Held["sort"]["value"]>(null), opened: string[] = [], drawn: string[] = [], id = (row: Row) => row.id, name = (row: Row) => row.name, of = (row: Row) => row.of ?? null;
  const facts = ["a", "b", "c", "d"].map(own => ({ id: own, name: [`列${own}`, `Column ${own}`] as const, width: wide, draw: (row: Row) => { if (own === "a") drawn.push(row.id); return `${own} ${"value ".repeat(own === "b" ? 6 : 1)}${row.id}`; } }));
  const mounted = orbit.stand("table", () => orbit.table<Row>({ label: ["行", "Rows"], empty: ["没有", "None"], place: "proof", rows: rows.value, id, name, parent: of, facts, sort, onOpen: row => { opened.push(row.id); } }), style);
  Object.assign(window, { held: { rows, sort, opened, drawn, end: () => { mounted.end(); document.querySelector("#table")!.remove(); } } });
};
const names = () => [...document.querySelectorAll(".orbit-table-name .orbit-table-words")].map(name => name.textContent);
const width = (index: number) => Math.round(document.querySelectorAll(".orbit-table-name")[index]!.getBoundingClientRect().width);
const focus = () => (document.activeElement as HTMLElement).dataset.id ?? (document.activeElement as HTMLElement).dataset.column ?? document.activeElement!.className;
const cuts = (index: number) => [...document.querySelectorAll('.orbit-table-line[data-kind="row"]')].filter(row => { const cell = row.children[index]!, words = cell.querySelector(".orbit-table-words") ?? cell; return words.scrollWidth > words.clientWidth + 1; }).length;

export const table: readonly Proof[] = [
  { name: "the hard workspace with eight columns that a person has made wide: the title stays in sight and readable, every row has one height, more is shown to be there, and no task or fact is lost", async run({ screen }) {
    await screen.size(1500, 900);
    const wrong = await screen.run(async () => {
      const wrong: string[] = [], tasks = orbit.ugly().tasks, rest = (ms = 40) => new Promise(done => setTimeout(() => requestAnimationFrame(() => setTimeout(done)), ms)), given = orbit.uglyEntries("hard"), facts = [...given.facts, { id: "number", name: ["编号", "Number"] as const, width: 90, draw: (task: Task) => task.id }];
      orbit.host.keep.write("table:hard", { widths: Object.fromEntries(facts.map(fact => [fact.id, 260])), order: [] });
      orbit.stand("table", () => orbit.table<Task>({ ...given, facts, done: undefined }), "height:800px;width:1440px;overflow:auto");
      const box = document.querySelector<HTMLElement>("#table")!;
      for (const width of [1440, 1100, 760, 500]) {
        box.style.width = `${width}px`;
        await rest(120);
        const seen = new Map<string, string>(), view = box.querySelector<HTMLElement>(".orbit-table-view"), scroller = view ?? box, line = view ? ".orbit-table-line" : ".orbit-list-line";
        if (Boolean(view) !== width > 510) wrong.push(`${width}: ${view ? "a table" : "a list"}`);
        const heights = new Set<number>();
        scroller.scrollTop = 0;
        await rest();
        for (let turn = 0; turn < 60; turn += 1) {
          for (const row of box.querySelectorAll<HTMLElement>(line)) { seen.set(row.dataset.id!, row.textContent!); if (row.dataset.kind === "row") heights.add(Math.round(row.getBoundingClientRect().height)); }
          const before = scroller.scrollTop;
          scroller.scrollTop += scroller.clientHeight * 0.8;
          await new Promise(done => requestAnimationFrame(() => setTimeout(() => requestAnimationFrame(done))));
          if (Math.abs(scroller.scrollTop - before) < 1) break;
        }
        const missing = tasks.filter(task => !seen.get(task.id)?.includes(task.title) || view && !seen.get(task.id)?.includes(task.id));
        if (missing.length) wrong.push(`${width}: ${missing.length} missing, such as ${missing[0]!.id}`);
        if (!view) continue;
        if (heights.size !== 1) wrong.push(`${width}: rows of ${[...heights]}`);
        if (!/end|both/.test(box.querySelector<HTMLElement>(".orbit-table")!.dataset.edges!)) wrong.push(`${width}: does not show that there is more`);
        view.scrollLeft = 1e6;
        await rest();
        const frame = view.getBoundingClientRect(), title = box.querySelector('[data-kind="row"] .orbit-table-title')!.getBoundingClientRect(), last = box.querySelector('[data-kind="row"] .orbit-table-cell:last-of-type')!.getBoundingClientRect();
        if (Math.abs(title.left - frame.left) > 1 || title.width < 255) wrong.push(`${width}: the title at ${title.left - frame.left}, ${title.width} wide`);
        if (last.right > frame.right + 1) wrong.push(`${width}: the last column ends ${last.right - frame.right} outside`);
        if (box.querySelector<HTMLElement>(".orbit-table")!.dataset.edges !== "start") wrong.push(`${width}: ${box.querySelector<HTMLElement>(".orbit-table")!.dataset.edges} at the end`);
        view.scrollLeft = 0;
      }
      return wrong;
    });
    assert.deepEqual(wrong, []);
  } },
  { name: "the title takes all that the other columns leave, and they take no more than they need", async run({ screen }) {
    await screen.run(stand, 20, 300);
    await screen.rest(80);
    const [title, other, view, all] = await screen.run(() => { const row = document.querySelector('[data-id="r2"]')!, wide = (cell: Element) => Math.round(cell.getBoundingClientRect().width); return [wide(row.children[0]!), wide(row.children[1]!), document.querySelector(".orbit-table-view")!.clientWidth, Math.round([...row.children].reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0))]; }) as [number, number, number, number];
    assert.ok(other < 120 && title >= 256, `${other} and ${title}`);
    assert.ok(all >= view - 2, `${view - all} px stand empty`);
  } },
  { name: "when it is first shown its columns share the place: from 1440 down to 760 px nothing scrolls, no date is cut and the title can be read", async run({ screen }) {
    await screen.size(1500, 900);
    const wrong = await screen.run(async () => {
      const wrong: string[] = [], given = orbit.uglyEntries("shared"), facts = given.facts.filter(fact => ["page", "state", "who", "due"].includes(fact.id)), actions = () => [{ id: "a", icon: "check", label: ["通过", "Accept"] as const, onPress: () => {} }];
      orbit.stand("table", () => orbit.table<Task>({ ...given, facts, actions }), "height:800px;width:1440px;overflow:auto");
      for (const language of ["zh", "en"] as const) for (const width of [1440, 1100, 760]) {
        orbit.speak(language);
        document.querySelector<HTMLElement>("#table")!.style.width = `${width}px`;
        await new Promise(done => setTimeout(() => requestAnimationFrame(() => setTimeout(done)), 120));
        const view = document.querySelector(".orbit-table-view")!, title = document.querySelector('[data-kind="row"] .orbit-table-title')!.getBoundingClientRect().width;
        if (view.scrollWidth > view.clientWidth) wrong.push(`${language} ${width}: scrolls by ${view.scrollWidth - view.clientWidth}`);
        if (title < 254) wrong.push(`${language} ${width}: the title has ${title}`);
        const cut = [...document.querySelectorAll('.orbit-table-cell[data-fact="due"], .orbit-table-cell[data-fact="state"]')].filter(cell => cell.scrollWidth > cell.clientWidth + 1);
        if (cut.length) wrong.push(`${language} ${width}: ${cut.length} cut, such as ${cut[0]!.textContent}`);
      }
      return wrong;
    });
    assert.deepEqual(wrong, []);
  } },
  { name: "the line after each column is its handle, the title's and the last one's too: it goes with the pointer both ways down to a least width, and every other column stays as it is", async run({ screen }) {
    await screen.run(stand, 20);
    await screen.rest(80);
    const all = () => [...document.querySelectorAll(".orbit-table-name")].map(name => Math.round(name.getBoundingClientRect().width)), edgeOf = (index: number) => { const box = document.querySelectorAll(".orbit-table-edge")[index]!.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; };
    const wrong: string[] = [], count = (await screen.run(all)).length;
    for (let index = 0; index < count; index += 1) for (const by of [40, -40, -30, 30, -600]) {
      await screen.run((index: number) => { const view = document.querySelector(".orbit-table-view")!; view.scrollLeft = index > 2 ? 1e6 : 0; }, index);
      await screen.rest(30);
      const before = await screen.run(all), edge = await screen.run(edgeOf, index), least = index ? 64 : 256, to = Math.max(least, before[index]! + by);
      await screen.drag(edge, { x: edge.x + by, y: edge.y }, { drop: false });
      const during = await screen.run(all), line = await screen.run(edgeOf, index);
      await screen.mouse("mouseReleased", { x: edge.x + by, y: edge.y });
      await screen.rest(30);
      const after = await screen.run(all), expected = before.map((width, at) => at === index ? to : width);
      if (after.some((width, at) => Math.abs(width - expected[at]!) > 1)) wrong.push(`${index} by ${by}: ${before} to ${after}`);
      if (Math.abs(line.x - edge.x - (during[index]! - before[index]!)) > 2) wrong.push(`${index} by ${by}: the line went ${line.x - edge.x}`);
    }
    assert.deepEqual(wrong, []);
    assert.equal(await screen.run(() => held.sort.value), null, "a line orders nothing");
  } },
  { name: "Escape gives the old width back, keys do the same as the pointer, a double click fits a column and the title, and all is remembered", async run({ screen }) {
    await screen.run(stand, 20);
    await screen.rest(80);
    const before = await screen.run(width, 2), edge = await screen.at(".orbit-table-edge", 2), focusName = (index: number) => { document.querySelectorAll<HTMLElement>(".orbit-table-name")[index]!.focus(); };
    await screen.drag(edge, { x: edge.x + 60, y: edge.y });
    assert.equal(await screen.run(width, 2) - before, 60);
    await screen.drag({ x: edge.x + 60, y: edge.y }, edge, { drop: false });
    assert.equal(await screen.run(width, 2) - before, 0);
    await screen.key("Escape");
    await screen.mouse("mouseReleased", edge);
    assert.equal(await screen.run(width, 2) - before, 60);
    assert.equal(await screen.run(() => held.sort.value), null, "nor does the click that is left of a gesture given up");
    await screen.run(focusName, 2);
    await screen.key("Shift+ArrowLeft");
    await screen.rest(20);
    assert.equal(await screen.run(width, 2) - before, 44);
    await screen.run(() => held.end());
    await screen.run(stand, 20);
    await screen.rest(80);
    assert.equal(await screen.run(width, 2) - before, 44, "remembered");
    await screen.key("Tab");
    for (const index of [2, 0]) {
      await screen.run(focusName, index);
      for (let step = 0; step < 40; step += 1) await screen.key("Shift+ArrowLeft");
      assert.ok(await screen.run(cuts, index) > 0, `${index} is cut`);
      const at = await screen.at(".orbit-table-edge", index);
      await screen.click(at);
      await screen.mouse("mousePressed", at, 2); await screen.mouse("mouseReleased", at, 2);
      await screen.rest(30);
      if (index) assert.equal(await screen.run(cuts, index), 0, "fitted, nothing is cut"); else assert.ok(await screen.run(width, 0) > 256, "the title is as wide as it may be here");
    }
  } },
  { name: "columns are put in order by pointer and keys, the title stays first, and the order is remembered", async run({ screen }) {
    await screen.run(stand, 20);
    await screen.rest(80);
    const from = await screen.at(".orbit-table-name", 1), to = await screen.at(".orbit-table-name", 3);
    await screen.drag(from, { x: to.x + 20, y: to.y });
    await screen.rest(20);
    assert.deepEqual(await screen.run(names), ["标题", "列b", "列c", "列a", "列d"]);
    assert.equal(await screen.run(() => held.sort.value), null, "moving a column does not order the rows");
    await screen.run(() => document.querySelectorAll<HTMLElement>(".orbit-table-name")[3]!.focus());
    await screen.key("Alt+ArrowLeft"); await screen.key("Alt+ArrowLeft"); await screen.key("Alt+ArrowLeft");
    await screen.rest(20);
    assert.deepEqual([await screen.run(names), await screen.run(focus)], [["标题", "列a", "列b", "列c", "列d"], "1"]);
    await screen.key("Alt+ArrowRight");
    await screen.run(() => held.end());
    await screen.run(stand, 20);
    await screen.rest(40);
    assert.deepEqual(await screen.run(names), ["标题", "列b", "列a", "列c", "列d"]);
  } },
  { name: "a press or Enter on a name orders by it, once more the other way, and a third time not at all", async run({ screen }) {
    await screen.run(stand, 20);
    await screen.rest(40);
    const at = await screen.at(".orbit-table-name", 2);
    await screen.click(at);
    const said = () => [held.sort.value, document.querySelectorAll(".orbit-table-name")[2]!.getAttribute("aria-sort")];
    assert.deepEqual(await screen.run(said), [{ id: "b", down: false }, "ascending"]);
    await screen.click(at);
    assert.deepEqual(await screen.run(said), [{ id: "b", down: true }, "descending"]);
    await screen.run(() => document.querySelectorAll<HTMLElement>(".orbit-table-name")[2]!.focus());
    await screen.key("Enter");
    assert.deepEqual(await screen.run(said), [null, null]);
  } },
  { name: "the keys go from the rows up to the names, along them into sight, and back to the row", async run({ screen }) {
    await screen.run(stand, 20, 260, "height:400px;width:640px;overflow:auto");
    await screen.rest(80);
    await screen.run(() => { for (const edge of document.querySelectorAll<HTMLElement>(".orbit-table-edge")) edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    await screen.rest(60);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r1"]')!.focus());
    await screen.key("ArrowUp"); await screen.key("ArrowUp");
    assert.equal(await screen.run(focus), "0");
    for (let step = 0; step < 4; step += 1) await screen.key("ArrowRight");
    await screen.rest(30);
    const [at, inside, scrolled] = await screen.run(() => { const name = document.activeElement as HTMLElement, box = name.getBoundingClientRect(), view = document.querySelector(".orbit-table-view")!; return [name.dataset.column, box.right <= view.getBoundingClientRect().right + 1, view.scrollLeft > 0]; });
    assert.deepEqual([at, inside, scrolled], ["4", true, true]);
    await screen.key("ArrowDown");
    assert.equal(await screen.run(focus), "r0");
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => held.opened), ["r0"]);
  } },
  { name: "a cell that is cut shows itself in full when a pointer rests on it, and a whole one says nothing", async run({ screen }) {
    await screen.run(stand, 20);
    await screen.rest(80);
    await screen.move(await screen.at('[data-id="r1"] .orbit-table-words'));
    await screen.rest(550);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent), await screen.run(() => held.rows.peek()[1]!.name));
    await screen.move(await screen.at('[data-id="r5"] .orbit-table-words'));
    await screen.rest(800);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")), null);
  } },
  { tags: ["ui.chunked-lists"], name: "of ten thousand rows few are in the page, one that changes draws one, and scrolling either way draws none again", async run({ screen }) {
    await screen.run(stand, 10_000);
    await screen.rest(100);
    const seen = await screen.run(async () => {
      const rest = () => new Promise(done => setTimeout(done, 80)), view = document.querySelector(".orbit-table-view")!, there = () => new Set([...document.querySelectorAll<HTMLElement>(".orbit-table-line")].map(row => row.dataset.id!)), count = there().size;
      held.drawn.length = 0;
      held.rows.value = held.rows.peek().map(row => row.id === "r3" ? { ...row, name: "changed" } : row);
      await rest();
      const one = held.drawn.splice(0), was = there();
      view.scrollLeft = 80; await rest(); view.scrollTop = 150; await rest();
      const again = held.drawn.splice(0).filter(id => was.has(id));
      view.scrollTop = 1e9; await rest();
      return { count: count <= 28, one, again, last: there().has("r9999") };
    });
    assert.deepEqual(seen, { count: true, one: ["r3"], again: [], last: true });
  } },
  { name: "a table that moves into a second window while a column is pulled lets go of it, and pulling works there", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(stand, 20, 100, "height:400px;width:680px;overflow:auto");
    await screen.rest(60);
    const edge = await screen.at(".orbit-table-edge", 2), before = await screen.run(width, 2);
    await screen.drag(edge, { x: edge.x + 70, y: edge.y }, { drop: false });
    await screen.run(() => { const { other } = window as unknown as { other: Window }; orbit.stage(other.document).append(document.querySelector("#table")!); });
    await screen.mouse("mouseReleased", edge);
    await other.rest(80);
    assert.ok(Math.abs(await other.run(width, 2) - before) <= 1, "it has its old width");
    const there = await other.at(".orbit-table-edge", 2);
    await other.drag(there, { x: there.x + 50, y: there.y });
    assert.ok(Math.abs(await other.run(width, 2) - before - 50) <= 1);
    await other.run(() => { document.querySelector("#table")!.remove(); });
  } },
  { name: "a title made wide in a wider place still leaves readable facts at any width, and keeps its width when widened again", async run({ screen }) {
    await screen.size(1100, 640);
    await screen.run(() => {
      const rows = [{ id: "1", name: "First" }, { id: "2", name: "Second" }];
      const facts = Array.from({ length: 8 }, (_, index) => ({ id: `f${index}`, name: [`列${index}`, `Field ${index}`] as const, width: 180, draw: () => `Value ${index}` }));
      orbit.stand("table", () => orbit.table({ label: ["表", "Table"], empty: ["空", "Empty"], place: "cap", rows, id: r => r.id, name: r => r.name, facts }), "height:420px;width:1060px;overflow:auto");
    });
    await screen.rest(90);
    const edge = await screen.at(".orbit-table-edge");
    await screen.drag(edge, { x: 1020, y: edge.y });
    await screen.rest(80);
    const wideTitle = await screen.run(width, 0);
    await screen.run(() => { document.querySelector<HTMLElement>("#table")!.style.width = "740px"; });
    await screen.rest(110);
    const narrowed = await screen.run(() => {
      const view = document.querySelector<HTMLElement>(".orbit-table-view")!;
      view.scrollLeft = 1e6;
      const frame = view.getBoundingClientRect(), title = document.querySelector(".orbit-table-title")!.getBoundingClientRect();
      const hit = document.elementFromPoint(frame.right - 80, title.top + title.height / 2);
      return { title: Math.round(title.width), visibleRest: Math.round(frame.right - title.right), hitFact: hit?.closest(".orbit-table-cell")?.textContent ?? null };
    });
    assert.ok(narrowed.visibleRest >= 240, `only ${narrowed.visibleRest} px left for facts`);
    assert.match(narrowed.hitFact ?? "", /^Value /);
    await screen.run(() => { document.querySelector<HTMLElement>("#table")!.style.width = "1060px"; });
    await screen.rest(110);
    assert.ok(Math.abs(await screen.run(width, 0) - wideTitle) <= 2, "restores the wider width");
  } },
  { name: "a filtered table shows what apart rows belong to beside their titles, on one-height rows", async run({ screen }) {
    await screen.run(() => {
      const rows = [{ id: "1", name: "Check text", of: "b1" }, { id: "2", name: "Check text", of: "b2" }];
      orbit.stand("table", () => orbit.table({ label: ["表", "Table"], empty: ["空", "Empty"], place: "apart", rows, id: r => r.id, name: r => r.name, parent: r => r.of, belongs: (r, apart) => apart ? `Parent: ${r.of}` : null, facts: [] }), "height:300px;width:720px;overflow:auto");
    });
    await screen.rest(60);
    const seen = await screen.run(() => {
      const lines = [...document.querySelectorAll<HTMLElement>('.orbit-table-line[data-kind="row"]')];
      return { texts: lines.map(line => line.textContent), heights: [...new Set(lines.map(line => Math.round(line.getBoundingClientRect().height)))] };
    });
    assert.deepEqual(seen.texts, ["Check textParent: b1", "Check textParent: b2"]);
    assert.equal(seen.heights.length, 1);
  } },
  { name: "switching between wide and narrow keeps End working on a thousand rows and leaks neither nodes nor listeners at any width", async run({ screen }) {
    await screen.run(stand, 1000, 120, "height:500px;width:900px;overflow:auto");
    await screen.rest(100);
    const resize = async (times: number) => {
      for (let turn = 0; turn < times; turn += 1) {
        await screen.run(() => { document.querySelector<HTMLElement>("#table")!.style.width = "360px"; });
        await screen.rest(45);
        await screen.run(() => { document.querySelector<HTMLElement>("#table")!.style.width = "760px"; });
        await screen.rest(45);
      }
      await screen.rest(100);
      return screen.held();
    };
    const once = await resize(1), ten = await resize(10);
    assert.ok(ten.nodes - once.nodes <= 4 && ten.listeners - once.listeners <= 4, `leaked: ${JSON.stringify([once, ten])}`);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r0"]')!.focus());
    await screen.key("End");
    await screen.rest(150);
    const end = await screen.run(() => {
      const view = document.querySelector<HTMLElement>(".orbit-table-view")!, row = document.activeElement as HTMLElement, frame = view.getBoundingClientRect(), box = row.getBoundingClientRect();
      return { id: row.dataset.id, scrolled: view.scrollTop > 20_000, visible: box.top >= frame.top && box.bottom <= frame.bottom + 1 };
    });
    assert.deepEqual(end, { id: "r999", scrolled: true, visible: true });
  } },
  { name: "focusing a row whose title is cut shows the full title at once", async run({ screen }) {
    await screen.run(stand, 10);
    await screen.rest(80);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r0"]')!.focus());
    await screen.key("ArrowDown");
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent), await screen.run(() => held.rows.peek()[1]!.name));
    await screen.key("ArrowDown");
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")), null);
  } },
  { name: "when column order is bound, moving columns preserves unknown stored ids, includes new columns, and follows external changes", async run({ screen }) {
    await screen.run(() => {
      const rows = [{ id: "r0", name: "First" }], order = orbit.state<readonly string[]>(["gone", "a", "later", "b"]);
      const facts = ["a", "b", "c"].map(id => ({ id, name: [`列${id}`, `Col ${id}`] as const, width: 100, draw: () => id }));
      orbit.stand("table", () => orbit.table({ label: ["表", "Table"], empty: ["空", "Empty"], place: "bound-order", rows, id: r => r.id, name: r => r.name, facts, order }), "height:300px;width:720px;overflow:auto");
      Object.assign(window, { boundOrder: order });
    });
    await screen.rest(60);
    assert.deepEqual(await screen.run(names), ["标题", "列a", "列b", "列c"]);
    await screen.run(() => document.querySelectorAll<HTMLElement>(".orbit-table-name")[1]!.focus());
    await screen.key("Alt+ArrowRight");
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => (window as unknown as { boundOrder: { value: readonly string[] } }).boundOrder.value), ["gone", "b", "later", "a", "c"]);
    assert.deepEqual(await screen.run(names), ["标题", "列b", "列a", "列c"]);
    await screen.run(() => { (window as unknown as { boundOrder: { value: readonly string[] } }).boundOrder.value = ["c", "gone", "b", "a"]; });
    await screen.rest(30);
    assert.deepEqual(await screen.run(names), ["标题", "列c", "列b", "列a"]);
  } },
  { name: "without a page margin the selection gutter stays inside the table and does not add a scroll", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(() => {
      orbit.stand("selected", (ground, life) => orbit.stock.find(part => part.declaration.id === "table")!.examples[2]!.draw(ground, life));
    });
    await screen.rest(100);
    const bounds = await screen.run(() => {
      const view = document.querySelector<HTMLElement>(".orbit-table-view")!;
      const frame = document.querySelector("#selected")!.getBoundingClientRect();
      return { left: view.getBoundingClientRect().left - frame.left, extra: view.scrollWidth - view.clientWidth };
    });
    assert.deepEqual(bounds, { left: 0, extra: 0 });
  } },
  { name: "the board table leaves the fold and selection in the margin and keeps title, status, person and day visible on a tablet", async run({ screen }) {
    const show = (width: number) => {
      orbit.clear();
      const rows = ["Alexander Hoffmann-Lindqvist", "AlphainO 长江口海岸候鸟手册校对助手"].map((who, i) => ({ id: String(i), who }));
      const chosen = orbit.state<ReadonlySet<string>>(new Set());
      const word = (value: string) => orbit.h(orbit.EditableWord, { name: ["值", "Value"], value: [value, value], change: { turn() {} } });
      orbit.stand("board-table", () => orbit.table({
        label: ["行", "Rows"], empty: ["没有", "None"], place: "board-table", rows, id: row => row.id, name: () => "Deliver the first edition of the shorebird handbook", parent: row => row.id === "0" ? null : "0",
        sign: () => orbit.h(orbit.StateMark, { state: "todo", words: "none" }), chosen,
        facts: [
          { id: "status", name: ["状态", "Status"], width: 150, draw: () => word("Todo") },
          { id: "who", name: ["负责人", "Assignee"], width: 132, draw: row => word(row.who) },
          { id: "due", name: ["截止", "Due date"], width: 136, end: true, draw: () => word("1 day overdue") },
          ...["priority", "project", "waits"].map(id => ({ id, name: ["其他", id] as const, width: 144, draw: () => word("Long enough to take up the column") })),
        ], onOpen() {},
      }), `width:${width}px;height:500px;margin-left:36px`);
    };
    await screen.size(700, 800);
    await screen.run(show, 624);
    await screen.rest(100);
    const margin = await screen.run(() => {
      const box = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error(`${selector} missing: ${orbit.errors.slice(0, 3).join("; ")}`);
        return el.getBoundingClientRect();
      };
      const pick = box(".orbit-table .orbit-stem-pick"), fold = box(".orbit-table .orbit-stem-fold"), sign = box(".orbit-table .orbit-stem-sign");
      return { gap: sign.left - fold.right, pick: pick.width >= 16 && fold.width >= 16 && pick.left >= box(".orbit-table-view").left && pick.right <= fold.left };
    });
    await screen.click(await screen.at(".orbit-table .orbit-stem-pick"));
    await screen.rest(30);
    assert.equal(await screen.run(() => document.querySelector('.orbit-table-line[data-id="0"]')?.getAttribute("aria-selected")), "true");
    await screen.click(await screen.at(".orbit-table .orbit-stem-fold"));
    await screen.rest(30);
    assert.equal(await screen.run(() => document.querySelector('.orbit-table-line[data-id="0"]')?.getAttribute("aria-expanded")), "false");
    await screen.size(768, 900, true);
    await screen.run(show, 696);
    await screen.rest(120);
    const finger = await screen.run(() => {
      const view = document.querySelector(".orbit-table-view")!.getBoundingClientRect(), due = document.querySelector<HTMLElement>('.orbit-table-cell[data-fact="due"]')!, person = document.querySelector<HTMLElement>('.orbit-table-cell[data-fact="who"]')!, word = person.querySelector<HTMLElement>(".orbit-editable-word")!;
      const row = person.closest(".orbit-table-line")!, bounds = row.getBoundingClientRect(), title = row.querySelector(".orbit-table-title")!.getBoundingClientRect();
      return {
        day: due.getBoundingClientRect().right <= view.right + 1 && due.scrollWidth <= due.clientWidth,
        status: document.querySelector('.orbit-table-cell[data-fact="status"]')!.getBoundingClientRect().width,
        ellipsis: word.scrollWidth > word.clientWidth && getComputedStyle(word).textOverflow === "ellipsis" && getComputedStyle(word).overflowX !== "visible",
        person: word.getBoundingClientRect().height,
        target: document.querySelector('.orbit-table-cell[data-fact="status"] .orbit-editable-word')!.getBoundingClientRect().width,
        over: Math.max(title.bottom, word.getBoundingClientRect().bottom) - bounds.bottom,
      };
    });
    assert.ok(margin.gap >= 0 && margin.gap <= 4 && margin.pick && finger.day && finger.status < 100 && finger.ellipsis && finger.person >= 44 && finger.target >= 44 && finger.over <= 1, JSON.stringify({ margin, finger }));
  } },
  { name: "on a tablet a finger sees no acts column at rest, a row is one line high, and a held row opens its acts", async run({ screen }) {
    await screen.size(768, 1000, true);
    await screen.run(() => {
      orbit.clear();
      const rows = [{ id: "r1", name: "Check the tide table" }, { id: "r2", name: "Redraw the chart" }];
      const act = (id: string, label: readonly [string, string]) => ({ id, icon: "check", label, onPress: () => {} });
      orbit.stand("finger-tablet", () => orbit.table({ label: ["行", "Rows"], empty: ["没有", "None"], place: "finger-tablet", rows, id: row => row.id, name: row => row.name,
        facts: [{ id: "due", name: ["截止", "Due"] as const, width: 120, end: true, draw: () => "1月4日" }],
        actions: () => [act("open", ["打开", "Open"]), act("archive", ["归档", "Archive"])], onOpen: () => {},
      }), "width:720px");
    });
    await screen.rest(80);
    const seen = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-table-line[data-kind=row]")].map(row => ({
      high: Math.round(row.getBoundingClientRect().height),
      acts: row.querySelectorAll(".orbit-table-actions").length,
      boxes: [...row.querySelectorAll<HTMLElement>(".orbit-stem-pick")].filter(one => one.checkVisibility()).length,
    })));
    assert.deepEqual(seen, [{ high: 44, acts: 0, boxes: 0 }, { high: 44, acts: 0, boxes: 0 }]);
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-table-line[data-kind=row] .orbit-table-words")!.dispatchEvent(new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch" })); });
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind=popover] button")].map(one => one.textContent?.trim())), ["打开", "归档"]);
  } },
];
