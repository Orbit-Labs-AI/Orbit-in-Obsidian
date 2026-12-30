import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Task } from "../gallery/ugly.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
type Row = { readonly id: string; readonly name: string; readonly of?: string; readonly under?: string; readonly done?: true };
type Held = { rows: { value: readonly Row[]; peek(): readonly Row[] }; opened: string[]; chosen: { value: ReadonlySet<string> }; locked: { value: ReadonlySet<string> }; drawn: string[]; end(): void };
declare const held: Held;

/** Rows of our own whose drawing is counted, below a heading of 200 px in a place that scrolls. */
const long = (count: number, more: { picks?: true; groups?: true; actions?: true; style?: string } = {}) => {
  const rows = orbit.state<readonly Row[]>(Array.from({ length: count }, (_, index) => ({ id: `r${index}`, name: `Row ${index}`, under: index % 2 ? "odd" : "even", ...index % 5 ? { of: `r${index - index % 5}` } : {} })));
  const opened: string[] = [], drawn: string[] = [], chosen = orbit.state<ReadonlySet<string>>(new Set()), locked = orbit.state<ReadonlySet<string>>(new Set()), { createElement, Button } = orbit;
  const facts = [{ id: "act", name: ["操作", "Act"] as const, width: 90, draw: (row: Row) => { drawn.push(row.id); return createElement(Button, { label: ["改", "Change"], onPress: () => { opened.push(`change ${row.id}`); } }); } }, { id: "id", name: ["编号", "Number"] as const, width: 60, draw: (row: Row) => row.id }];
  const id = (row: Row) => row.id, name = (row: Row) => row.name, of = (row: Row) => row.of ?? null, under = (row: Row) => row.under ?? null, done = (row: Row) => row.done === true;
  const act = (row: Row) => [{ id: "a", icon: "check", label: ["通过", "Accept"] as const, ...locked.value.has(row.id) ? { blocked: ["已锁定", "Locked"] as const } : {}, onPress: () => { opened.push(`accept ${row.id} ${row.name}`); } }, { id: "b", icon: "archive", label: ["归档", "Archive"] as const, onPress: () => { opened.push(`archive ${row.id} ${row.name}`); } }];
  const groups = [{ id: "even", name: ["双", "Even"] as const }, { id: "odd", name: ["单", "Odd"] as const }];
  const mounted = orbit.stand("list", () => [
    createElement("div", { class: "orbit", style: "height:200px" }, createElement("button", { class: "orbit before", type: "button" }, "before")),
    orbit.list<Row>({ label: ["行", "Rows"], empty: ["没有", "None"], place: "proof", rows: rows.value, id, name, facts, done, onOpen: (row, beside) => { opened.push(`${row.id}${beside ? " beside" : ""}`); }, ...more.groups ? { group: under, groups } : { parent: of }, ...more.picks ? { chosen } : {}, ...more.actions ? { actions: act } : {} }),
    createElement("button", { class: "orbit after", type: "button" }, "after"),
  ], more.style ?? "height:400px;width:700px;padding-inline-start:24px;overflow:auto");
  Object.assign(window, { held: { rows, opened, chosen, locked, drawn, end: () => { mounted.end(); document.querySelector("#list")!.remove(); } } });
};
const ids = () => [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].map(row => row.dataset.id!);
const focus = () => (document.activeElement as HTMLElement).dataset.id ?? document.activeElement!.className.replaceAll("orbit ", "").trim();
/** The height of the view that no row covers, below the top of the list. */
const holes = () => {
  const root = document.querySelector("#list")!, view = root.getBoundingClientRect(), body = document.querySelector(".orbit-list-body")!.getBoundingClientRect();
  let y = Math.max(view.top, body.top), open = 0;
  for (const row of [...root.querySelectorAll(".orbit-list-line:not([data-away])")].map(row => row.getBoundingClientRect()).sort((a, b) => a.top - b.top)) { if (row.top > y + 1) open += Math.min(row.top, view.bottom) - y; y = Math.max(y, row.bottom); }
  return Math.round(open + Math.max(0, Math.min(view.bottom, body.bottom) - y));
};
const visible = (id: string) => { const row = document.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect(), view = document.querySelector("#list")!.getBoundingClientRect(); return row !== undefined && row.top >= view.top - 1 && row.bottom <= view.bottom + 1; };
const scroll = async (screen: Screen, top: number) => { await screen.run((top: number) => { document.querySelector("#list")!.scrollTop = top; }, top); await screen.rest(20); };

export const list: readonly Proof[] = [
  { name: "page lists keep the title edge and a reachable selection box at every pointer width", async run({ screen }) {
    for (const width of [280, 410, 700]) {
      await screen.size(width, 380);
      await screen.run(() => {
        orbit.clear();
        orbit.speak("en");
        const chosen = orbit.state<ReadonlySet<string>>(new Set());
        orbit.stand("memory", () => orbit.h(orbit.Page, { title: ["记忆", "Memory"] }, orbit.list<string>({
          label: ["记忆", "Memory"], empty: ["空", "Empty"], place: "memory.list", chosen,
          rows: ["Spring low tide 0.3 m", "Report due 27 November", "Whelks not the main cause", "Replace electrode past 0.2", "Recount past 5% difference"],
          id: row => row, name: row => row, sign: () => null, belongs: () => ["秋季调查", "Autumn survey"], facts: [],
        })), "width:100vw;height:360px");
      });
      await screen.rest(100);
      const row = "#memory .orbit-list-line", pick = row + " .orbit-stem-pick";
      const placement = () => screen.run(() => {
        const title = document.querySelector("#memory .orbit-page-title")!.getBoundingClientRect();
        const row = document.querySelector("#memory .orbit-list-line")!;
        const name = row.querySelector(".orbit-list-words")!.getBoundingClientRect();
        const pick = row.querySelector(".orbit-stem-pick")!, box = pick.getBoundingClientRect();
        return { start: Math.round(name.left - title.left), inside: box.left >= 0 && box.right <= title.left,
          visible: getComputedStyle(pick).opacity === "1", selected: row.getAttribute("aria-selected") === "true",
          hit: pick.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) };
      });
      await screen.move({ x: width - 2, y: 2 });
      await screen.rest(180);
      const rest = await placement();
      assert.equal(rest.start, 0, width + ": " + JSON.stringify(rest));
      assert.equal(rest.visible, false);
      await screen.move(await screen.at(row));
      await screen.rest(180);
      const ready = { start: 0, inside: true, visible: true, selected: false, hit: true };
      assert.deepEqual(await placement(), ready);
      await screen.move({ x: width - 2, y: 2 });
      await screen.run(() => document.querySelector<HTMLElement>("#memory .orbit-list-line")!.focus());
      await screen.rest(180);
      assert.deepEqual(await placement(), ready);
      await screen.click(await screen.at(pick));
      await screen.move({ x: width - 2, y: 2 });
      await screen.run(() => (document.activeElement as HTMLElement).blur());
      await screen.rest(180);
      assert.deepEqual(await placement(), { ...ready, selected: true });
    }
  } },
  { name: "a message preview keeps the title in place and a long recipient stays on one line", async run({ screen }) {
    for (const width of [1100, 390]) {
      await screen.size(width, 780, width === 390);
      await screen.run((width: number) => {
        orbit.clear();
        orbit.speak("en");
        orbit.stand("letters", () => orbit.list<string>({
          label: ["消息", "Messages"], empty: ["空", "Empty"], place: "letters", rows: ["plain", "preview", "next"], id: id => id, name: () => "Plates",
          preview: true, more: id => id === "preview" ? "Northern shorebird survey. ".repeat(30) : null,
          facts: [{ id: "to", name: ["收件人", "Recipient"], width: 148, draw: () => orbit.sentence(["给{to}", "To {to}"], { to: orbit.asWritten("Alexander Hoffmann-Lindqvist") }) }],
        }), "width:" + (width - 48) + "px");
      }, width);
      await screen.rest(70);
      const layout = await screen.run(() => {
        const lines = [...document.querySelectorAll("#letters .orbit-list-line")].map(row => {
          const top = row.querySelector(".orbit-list-words")!.getBoundingClientRect().top - row.getBoundingClientRect().top;
          const recipient = row.querySelector(".orbit-sentence-pattern")!.getBoundingClientRect();
          return { top, height: recipient.height };
        });
        const start = document.querySelector<HTMLElement>("#letters .orbit-list-more > span")!;
        const prior = document.querySelector('#letters [data-id="preview"] .orbit-list-under') ?? document.querySelector('#letters [data-id="preview"] .orbit-list-words')!;
        const next = document.querySelector('#letters [data-id="next"] .orbit-list-words')!;
        const opening = start.getBoundingClientRect(), first = prior.getBoundingClientRect(), last = next.getBoundingClientRect();
        const one = parseFloat(getComputedStyle(start).lineHeight);
        return { lines, height: start.clientHeight, one, width: start.clientWidth,
          above: opening.top + one / 2 - first.top - first.height / 2, below: last.top + last.height / 2 - opening.bottom + one / 2 };
      });
      assert.ok(layout.lines.every(one => one.height <= 22 && one.top === layout.lines[0]!.top), JSON.stringify(layout));
      assert.ok(layout.width <= 720 && Math.abs(layout.height - layout.one * 2) <= 1, JSON.stringify(layout));
      assert.ok(Math.abs(layout.above - 20) <= 2 && layout.below >= 32, JSON.stringify(layout));
      if (width === 1100) {
        await screen.move(await screen.at("#letters .orbit-list-cell"));
        await screen.rest(520);
        assert.match(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent ?? ""), /Alexander Hoffmann-Lindqvist/);
      }
    }
  } },
  { name: "the request or event stays whole when a long actor or title gives way", async run({ screen }) {
    for (const [width, touch] of [[1100, false], [390, true], [280, false]] as const) {
      await screen.size(width, 660, touch);
      await screen.run((width: number) => {
        orbit.clear();
        orbit.speak("en");
        orbit.stand("events", () => orbit.list<string>({
          label: ["动态", "Activity"], empty: ["空", "Empty"], place: "events", rows: ["ask", "event", "solo", "reply"], id: id => id,
          name: () => "Survey methods of the Chongming Dongtan wetlands for the next edition of the handbook".repeat(3),
          after: id => {
            const who = orbit.asWritten("AlphainO Shorebird Handbook Proofreader"), what = orbit.asWritten("New task");
            if (id === "reply") return orbit.sentence(["{who} 等你回复{where}", "{who} waits for your reply{where}"], { who, where: ["，手册", " in the Shorebird Handbook"] }, "side");
            return id === "ask" ? orbit.sentence(["{who} 请你审阅", "{who} asks for your review"], { who }, "side")
              : id === "event" ? orbit.sentence(["{who}：{what}", "{who}: {what}"], { who, what }, "side")
              : orbit.sentence(["{what}", "{what}"], { what }, "side");
          },
          facts: [{ id: "time", name: ["时间", "Time"], width: 104, end: true, draw: () => "Just now" }],
          actions: () => [{ id: "archive", icon: "archive", label: ["收起", "Put away"], onPress: () => {} }], onOpen: () => {},
        }), "width:" + (width - 48) + "px");
      }, width);
      await screen.rest(60);
      const seen = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#events .orbit-list-line")].map(row => {
        row.focus();
        const after = row.querySelector<HTMLElement>(".orbit-list-after")!, sentence = after.firstElementChild!;
        const range = document.createRange();
        if (row.dataset.id === "reply") {
          const actor = sentence.firstElementChild!;
          range.setStart(actor.firstChild!, 0);
          range.setEnd(actor.firstChild!, 6);
          if (range.getBoundingClientRect().width + 8 > actor.clientWidth) return false;
          range.selectNodeContents(actor.nextSibling!);
        } else range.selectNodeContents(row.dataset.id === "ask" ? sentence.lastChild! : sentence.lastElementChild!);
        const box = range.getBoundingClientRect(), frame = after.getBoundingClientRect();
        const actions = row.querySelector(".orbit-list-actions")?.getBoundingClientRect();
        const clear = !actions || actions.bottom <= box.top + 1 || actions.left >= box.right - 1;
        return clear && box.right <= frame.right + 1 && box.left >= frame.left - 1 && box.width > 40 && box.height <= 22 && frame.right <= row.getBoundingClientRect().right + 1;
      }));
      assert.deepEqual(seen, [true, true, true, true], "at " + width);
    }
  } },
  { name: "only drawn signs and facts take space and a name reaches the first fact in its row", async run({ screen }) {
    await screen.run(() => {
      const rows = orbit.state(["bare", "signed"]);
      Object.assign(window, { rows });
      orbit.stand("sparse", () => orbit.list<string>({
        label: ["笔记", "Notes"], empty: ["空", "Empty"], place: "sparse", heads: true, rows: rows.value, id: id => id,
        name: () => "The printer needs the cover paper confirmed before the handbook can go to press",
        sign: id => id === "signed" && orbit.h(orbit.StateMark, { state: "in-progress", words: "none" }),
        facts: [
          { id: "where", name: ["位置", "Place"], width: 160, draw: id => id === "signed" && "Handbook" },
          { id: "who", name: ["作者", "Author"], width: 200, draw: () => "" },
          { id: "day", name: ["日期", "Day"], width: 108, end: true, draw: () => "Monday" },
        ],
      }), "width:700px");
    });
    for (const signed of [true, false, true]) {
      await screen.run((signed: boolean) => { (window as unknown as { rows: { value: string[] } }).rows.value = signed ? ["bare", "signed"] : ["bare"]; }, signed);
      await screen.rest(70);
      const layout = await screen.run(() => [...document.querySelectorAll("#sparse .orbit-list-line")].map(row => {
        const box = (selector: string) => row.querySelector(selector)!.getBoundingClientRect();
        const name = box(".orbit-list-name"), day = box('[data-fact="day"]');
        const first = row.getAttribute("data-id") === "signed" ? box('[data-fact="where"]') : day;
        return [Math.round(box(".orbit-list-words").left - name.left), Math.round(first.left - name.right), Math.round(row.getBoundingClientRect().right - day.right), document.querySelectorAll("#sparse [role=columnheader]").length];
      }));
      assert.deepEqual(layout, signed ? [[24, 16, 0, 3], [24, 16, 0, 3]] : [[0, 16, 0, 2]]);
    }
  } },
  { name: "a column follows the font at the same text size and reveals a note that exceeds its cap", async run({ screen }) {
    await screen.size(1100, 740);
    const title = "Pneumonoultramicroscopicsilicovolcanoconiosis";
    await screen.run((title: string) => {
      orbit.speak("en");
      orbit.stand("fonts", () => orbit.list<string>({
        label: ["笔记", "Notes"], empty: ["空", "Empty"], place: "font-change", rows: ["a"], id: id => id, name: id => id,
        facts: [
          { id: "word", name: ["标签", "Tag"], width: 240, draw: () => "WWWWWWWWWW" },
          { id: "note", name: ["笔记", "Note"], width: 170, draw: () => orbit.h(orbit.ItemLink, { title, to: "note", onOpen: () => {} }) },
        ],
      }), "width:1000px");
    }, title);
    await screen.rest(70);
    const font = (family: string) => { document.querySelector<HTMLElement>('#fonts [data-fact="word"]')!.style.fontFamily = family; orbit.bumpCss(); };
    const read = () => {
      const el = document.querySelector<HTMLElement>('#fonts [data-fact="word"]')!;
      return { width: el.clientWidth, ink: el.scrollWidth, em: getComputedStyle(el).fontSize };
    };
    await screen.run(font, "monospace");
    await screen.rest(80);
    const before = await screen.run(read);
    await screen.run(font, "serif");
    await screen.rest(80);
    const after = await screen.run(read);
    assert.ok(before.em === after.em && after.width > before.width && after.ink <= after.width + 1, JSON.stringify({ before, after }));
    const note = '#fonts [data-fact="note"]';
    const edges = await screen.run(sel => {
      const cell = document.querySelector<HTMLElement>(sel)!, link = cell.querySelector<HTMLElement>(".orbit-item-link")!;
      const text = link.getBoundingClientRect(), box = cell.getBoundingClientRect();
      return [text.top + 1, text.bottom - 1].map(y => link.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    }, note);
    assert.deepEqual(edges, [true, true]);
    await screen.move(await screen.at(note));
    await screen.rest(520);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll('.orbit-layer[data-kind="hint"]')].map(el => el.textContent)), [title]);
  } },
  { name: "in a side pane a chosen box and a closed group fit before the words and take a click", async run({ screen }) {
    for (const width of [280, 390, 500]) {
      await screen.size(width, 740, false);
      await screen.run((width: number) => {
        orbit.clear();
        const chosen = orbit.state<ReadonlySet<string>>(new Set(["a"]));
        orbit.stand("side", () => orbit.h(orbit.Page, { title: ["任务", "Tasks"] }, orbit.list<string>({
          label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "pane-" + width, rows: ["a", "b", "c"], id: row => row,
          group: row => row === "c" ? "later" : "now", groups: [{ id: "now", name: ["今天", "Today"] }, { id: "later", name: ["以后", "Later"], folded: true }],
          name: row => row + " Check the pages before sending to the printer", sign: () => orbit.h(orbit.StateMark, { state: "todo", words: "hidden" }),
          chosen, parent: row => row === "b" ? "a" : null, facts: [],
        })), "width:100vw;height:640px");
      }, width);
      await screen.rest(70);
      const pick = '#side [data-id="a"] .orbit-stem-pick', fold = '#side [data-kind="group"][aria-expanded="false"] .orbit-stem-fold';
      const positions = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#side .orbit-stem-pick, #side .orbit-stem-fold")].map(mark => {
        const box = mark.getBoundingClientRect(), row = mark.closest(".orbit-list-name")!;
        const first = row.querySelector(".orbit-stem-sign, .orbit-list-words, .orbit-list-heading")!.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { left: box.left, gap: first.left - box.right, hit: mark.contains(hit) };
      }));
      assert.ok(positions.length >= 4 && positions.every(p => p.left >= 0 && p.gap >= 0 && p.hit), width + ": " + JSON.stringify(positions));
      await screen.click(await screen.at(pick));
      await screen.rest();
      assert.equal(await screen.run(() => document.querySelector('#side [data-id="a"]')?.getAttribute("aria-selected")), "false");
      await screen.click(await screen.at(fold));
      await screen.rest();
      assert.equal(await screen.run(() => document.querySelector('#side [data-id="c"] .orbit-list-words')?.textContent?.startsWith("c ")), true);
    }
  } },
  { name: "a task keeps its facts a line below its title and a long person on one line", async run({ screen }) {
    for (const [width, touch] of [[768, true], [700, false], [1100, false]] as const) {
      await screen.size(width, 800, touch);
      await screen.run((width: number) => {
        orbit.clear();
        orbit.speak("en");
        const { createElement: h, EditableWord, state } = orbit, chosen = state<ReadonlySet<string>>(new Set());
        const person = ["负责人", "Assignee"] as const, day = ["截止日期", "Due"] as const;
        const names = ["Alexander Hoffmann-Lindqvist", "AlphainO 长江口海岸候鸟手册校对助手"];
        const value = (name: typeof person | typeof day, text: string) => h(EditableWord, { name, value: [text, text], change: { turn: () => { document.body.dataset.act = "edit"; } } });
        orbit.stand("task-lines", () => h(orbit.Page, { title: ["任务", "Tasks"] }, orbit.list<string>({
          place: "task-lines", label: ["任务", "Tasks"], empty: ["空", "Empty"], rows: ["a", "b", "c"], id: row => row,
          name: row => row === "a" ? "Check the winter plumage of each species on the three maps and send the revised captions to the printer" : "Pneumonoultramicroscopicsilicovolcanoconiosis",
          chosen, sign: () => h(orbit.StateMark, { state: "in-progress", words: "none" }),
          group: () => "ready", groups: [{ id: "ready", name: ["可开始", "Ready"], more: h(orbit.Button, { label: ["查看全部", "See all"], onPress: () => {} }) }],
          parent: row => row === "b" ? "a" : null,
          belongs: row => row === "a" && h(orbit.Path, { line: true, steps: ["Guide", "Maps", "Chapter"].map(id => ({ id, name: [id, id] as const })) }),
          facts: [
            { id: "status", name: ["状态", "Status"], width: 180, draw: row => row === "c" ? null : ["进行中", "In progress"] },
            { id: "who", name: person, width: 154, draw: row => row === "c" ? null : value(person, names[row === "a" ? 0 : 1]!) },
            { id: "due", name: day, width: 140, end: true, draw: () => value(day, "1 day overdue") },
          ], onOpen: () => { document.body.dataset.act = "open"; },
        })), "width:" + (width === 700 ? 650 : width) + "px;height:740px");
      }, width);
      await screen.rest(60);
      const rows = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#task-lines .orbit-list-line")].map(row => {
        const box = (sel: string) => row.querySelector<HTMLElement>(".orbit-" + sel)?.getBoundingClientRect();
        const name = box("list-words") ?? box("list-heading")!, under = box("list-under"), sign = box("stem-sign"), fold = box("stem-fold");
        const center = (rect: DOMRect) => rect.top + rect.height / 2;
        return {
          high: Math.round(row.getBoundingClientRect().height), x: Math.round((sign ?? name).left),
          off: [sign, fold].map(mark => mark && Math.round(center(mark) - center(name))),
          gap: under && Math.round(center(under) - center(name)),
          lines: [...row.querySelectorAll(".orbit-editable-word")].map(word => {
            const range = document.createRange(); range.selectNodeContents(word.lastElementChild!);
            return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
          }),
        };
      }));
      const [heading, parent, child, single] = rows, seen = width + ": " + JSON.stringify(rows);
      assert.equal(rows.length, 4, seen);
      assert.ok(rows.every(row => row.lines.every(count => count === 1)), seen);
      assert.equal(heading!.x, parent!.x, seen);
      assert.equal(heading!.x, await screen.run(() => Math.round(document.querySelector(".orbit-page-title")!.getBoundingClientRect().left)), seen);
      assert.ok(rows.every(row => row.off.every(d => !d || Math.abs(d) <= 1)), seen);
      if (width < 1100) {
        assert.ok([parent, child].every(row => Math.abs(row!.gap! - 20) <= 2 && row!.high >= 52 && row!.high <= 61), seen);
        if (touch) assert.deepEqual([parent!.high, child!.high, single!.high], [60, 60, 44], seen);
      }
      if (width === 1100) {
        await screen.move(await screen.at("#task-lines .orbit-list-line[data-id=a] [data-fact=who]"));
        await screen.rest(550);
        assert.match(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent ?? ""), /Alexander Hoffmann-Lindqvist/);
      }
      const where = await screen.at("#task-lines .orbit-list-line[data-id=a] .orbit-editable-word");
      if (touch) { await screen.touch("touchStart", where); await screen.touch("touchEnd"); }
      else await screen.click(where);
      await screen.rest();
      assert.equal(await screen.run(() => document.body.dataset.act), touch ? "open" : "edit", seen);
    }
  } },
  { name: "deep rows stop at five steps or three on a phone and the fold misses the sign's touch target", async run({ screen }) {
    for (const [width, touch, depth] of [[1100, false, 5], [390, true, 3]] as const) {
      await screen.size(width, 800, touch);
      await screen.run(() => {
        const rows = Array.from({ length: 8 }, (_, i) => String(i));
        orbit.stand("nested", () => orbit.list<string>({
          place: "nested", label: ["层级", "Levels"], empty: ["空", "Empty"], rows, facts: [],
          id: row => row, name: row => row, sign: () => orbit.createElement("span", {}, "•"), parent: row => row === "0" ? null : String(Number(row) - 1),
        }), "height:750px;overflow:auto");
      });
      await screen.rest(60);
      const layout = await screen.run(() => {
        const rows = [...document.querySelectorAll<HTMLElement>("#nested .orbit-list-line[data-kind=row]")];
        const widths = rows.map(one => Math.round(one.querySelector(".orbit-list-words")!.getBoundingClientRect().left));
        const sign = rows[0]!.querySelector(".orbit-stem-sign")!.getBoundingClientRect(), fold = rows[0]!.querySelector(".orbit-list-under > .orbit-stem-fold:first-child")?.getBoundingClientRect();
        return { count: widths.length, steps: new Set(widths).size - 1, gap: fold && fold.left - (sign.left + sign.width / 2 + 22) };
      });
      assert.deepEqual([layout.count, layout.steps], [8, depth]);
      if (touch) assert.ok(layout.gap !== undefined && layout.gap >= 0, JSON.stringify(layout));
      await screen.run(() => { orbit.clear(); });
    }
  } },
  { name: "a path and a short status have separate full touch targets on a phone", async run({ screen }) {
    for (const language of ["zh", "en"] as const) for (const width of [360, 390]) {
      await screen.size(width, 740, true);
      await screen.run((language: "zh" | "en") => {
        orbit.clear();
        orbit.speak(language);
        const name = ["状态", "Status"] as const;
        orbit.stand("list", () => orbit.list({ label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "path-status", rows: ["Handbook"], id: row => row, name: row => row, facts: [],
          more: () => orbit.createElement(orbit.EditableWord, { name, value: ["低", "I"], change: { turn: () => {} } }),
          belongs: () => orbit.createElement(orbit.Path, { steps: [{ id: "guide", name: ["候鸟手册修订项目的交付清单与时间表，提交印厂前核对", "Handbook update deliverables and schedule for final production"], onOpen: () => {} }] }),
        }), "width:calc(100vw - 32px)");
      }, language);
      await screen.rest();
      const { gap, size } = await screen.run(() => {
        const path = document.querySelector("#list .orbit-path-step")!.getBoundingClientRect();
        const word = document.querySelector("#list .orbit-editable-word")!.getBoundingClientRect();
        return { gap: word.top - path.bottom, size: Math.min(word.width, word.height) };
      });
      assert.ok(gap >= 0 && size >= 44, `${language} at ${width}: ${gap}px gap, ${size}px target`);
    }
  } },
  { name: "wrapped editable facts in a list neither cover one another nor steal the first tap", async run({ screen }) {
    await screen.size(360, 740, true);
    await screen.run(() => {
      const names = [["状态", "Status"], ["负责人", "Agent"]] as const;
      const more = () => orbit.createElement("span", {}, ...names.map((name, index) => orbit.createElement(orbit.EditableWord, {
        name, value: index ? ["负责候鸟手册修订项目的智能体小林", "Handbook revision assistant Lin"] : ["等待候鸟手册修订项目的最终审核通过", "Awaiting final handbook review"],
        change: { slip: () => orbit.createElement("span", { id: "chosen" }, name[1]) },
      })));
      orbit.stand("list", () => orbit.list({ label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "wrapped", rows: ["修订手册"], id: row => row, name: row => row, facts: [], more }), "width:328px;--font-text-size:20px");
    });
    await screen.rest();
    const words = "#list .orbit-list-more .orbit-editable-word";
    const gap = await screen.run((selector: string) => {
      const [first, second] = [...document.querySelectorAll(selector)].map(word => word.getBoundingClientRect());
      return second!.top - first!.bottom;
    }, words);
    assert.ok(gap >= 0, `vertical gap between editable facts: ${gap}px`);
    await screen.touch("touchStart", await screen.at(words));
    await screen.touch("touchEnd");
    await screen.rest(320);
    assert.equal(await screen.run(() => document.querySelector("#chosen")?.textContent), "Status");
  } },
  { tags: ["ui.chunked-lists"], name: "of ten thousand rows only the seen ones are in the page, in the scroll bar of the place around it, and the last one can be reached", async run({ screen }) {
    await screen.run(long, 10_000);
    await screen.rest(60);
    for (const top of [0, 100, 333, 7000, 121_111, 1e9, 212, 0]) {
      await scroll(screen, top);
      const drawn = await screen.run(ids);
      assert.ok(drawn.length > 5 && drawn.length <= 28, `${drawn.length} rows at ${top}`);
      assert.equal(await screen.run(holes), 0, `at ${top}`);
      if (top === 1e9) assert.equal(drawn.at(-1), "r9999");
    }
    assert.equal(await screen.run(() => [...document.querySelectorAll("#list *")].filter(element => element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)).length), 0, "it has no scroll bar of its own");
  } },
  { name: "one row that changes draws one row, and none is drawn again by scrolling or by the keys", async run({ screen }) {
    await screen.run(long, 10_000);
    await screen.rest(60);
    const drawn = await screen.run(async () => {
      const rest = () => new Promise(done => setTimeout(done, 60));
      held.drawn.length = 0;
      held.rows.value = held.rows.peek().map(row => row.id === "r3" ? { ...row, name: "changed" } : row);
      await rest();
      const one = held.drawn.splice(0), there = new Set([...document.querySelectorAll<HTMLElement>(".orbit-list-line")].map(row => row.dataset.id!));
      document.querySelector("#list")!.scrollTop = 160;
      await rest();
      return [one, held.drawn.splice(0).filter(id => there.has(id)), document.querySelector('[data-id="r3"]')!.textContent!.includes("changed")];
    });
    assert.deepEqual(drawn, [["r3"], [], true]);
    await screen.run(() => { document.querySelector<HTMLElement>('[data-id="r2"]')!.focus(); held.drawn.length = 0; });
    await screen.key("ArrowDown"); await screen.key("ArrowDown");
    await screen.rest(40);
    assert.deepEqual([await screen.run(focus), await screen.run(() => held.drawn.length)], ["r4", 0]);
  } },
  { name: "Tab comes to the row where one was, goes through what stands in it and then past ten thousand rows", async run({ screen }) {
    await screen.run(long, 10_000);
    await screen.rest(60);
    await screen.run(() => document.querySelector<HTMLElement>(".before")!.focus());
    await screen.key("Tab");
    assert.equal(await screen.run(focus), "r0");
    for (let step = 0; step < 3; step += 1) await screen.key("ArrowDown");
    await screen.key("Tab");
    assert.equal(await screen.run(() => document.activeElement!.closest<HTMLElement>("[data-id]")!.dataset.id + " " + document.activeElement!.tagName), "r3 BUTTON");
    await screen.key("Tab");
    assert.equal(await screen.run(focus), "after");
    await screen.key("Shift+Tab");
    await screen.rest(30);
    assert.equal(await screen.run(focus), "r3");
    await screen.key("Shift+Tab");
    assert.equal(await screen.run(focus), "before");
    await scroll(screen, 90_000);
    await screen.run(() => document.querySelector<HTMLElement>(".before")!.focus({ preventScroll: true }));
    await screen.key("Tab");
    await screen.rest(40);
    assert.deepEqual([await screen.run(focus), await screen.run(visible, "r3")], ["r3", true], "a row that was scrolled away comes back");
  } },
  { tags: ["ui.chunked-lists"], name: "keys go through all rows and keep the focused one in sight, also far away", async run({ screen }) {
    await screen.run(long, 10_000);
    await screen.rest(60);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r0"]')!.focus());
    for (const [key, id] of [["End", "r9999"], ["ArrowUp", "r9998"], ["Home", "r0"], ["PageDown", null], ["PageUp", null], ["ArrowDown", null]] as const) {
      await screen.key(key);
      await screen.rest(60);
      const now = await screen.run(focus);
      if (id) assert.equal(now, id, key);
      assert.equal(await screen.run(visible, now), true, `${key}: ${now} can be seen`);
      assert.equal(await screen.run(holes), 0, key);
    }
    await scroll(screen, 200_000);
    const kept = await screen.run(focus);
    await screen.key("ArrowDown");
    await screen.rest(40);
    assert.notEqual(await screen.run(focus), kept);
    assert.equal(await screen.run(visible, await screen.run(focus)), true, "the view comes back to the focus");
  } },
  { name: "news that arrive above keep what one reads in its place, and say how many they are", async run({ screen }) {
    await screen.run(long, 500);
    await screen.rest(60);
    await scroll(screen, 3000);
    const where = () => { const row = [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].find(row => row.getBoundingClientRect().top > document.querySelector("#list")!.getBoundingClientRect().top + 60)!; return [row.dataset.id!, Math.round(row.getBoundingClientRect().top)] as const; };
    const [id, y] = await screen.run(where);
    await screen.run(() => { held.rows.value = [...Array.from({ length: 7 }, (_, index) => ({ id: `new${index}`, name: `New ${index}` })), ...held.rows.peek()]; });
    await screen.rest(60);
    const now = await screen.run((id: string) => Math.round(document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect().top), id);
    assert.ok(Math.abs(now - y) <= 1, `${id} moved from ${y} to ${now}`);
    const newsCheck = await screen.run(() => { const button = document.querySelector(".orbit-whereabouts-news")!; return { text: button.textContent, hidden: button.closest('[aria-hidden="true"]') !== null, tag: button.tagName, status: document.querySelector('.orbit-list-path [role="status"]')?.textContent }; });
    assert.deepEqual(newsCheck, { text: "上面有 7 条新的", hidden: false, tag: "BUTTON", status: "上面有 7 条新的" });
    await screen.click(await screen.run(() => { const box = document.querySelector(".orbit-whereabouts-news")!.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }));
    await screen.rest(60);
    assert.deepEqual([await screen.run(visible, "new0"), await screen.run(() => document.querySelector(".orbit-whereabouts-news"))], [true, null]);
  } },
  { name: "the focus goes to the row that takes the place of one that is gone, and stays on one that moves", async run({ screen }) {
    await screen.run(long, 60);
    await screen.rest(60);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r5"]')!.focus());
    await screen.key("ArrowDown");
    await screen.run(() => { held.rows.value = [...held.rows.peek()].reverse().map(({ of: _, ...row }) => row); });
    await screen.rest(60);
    assert.equal(await screen.run(focus), "r6");
    await screen.run(() => { held.rows.value = held.rows.peek().filter(row => row.id !== "r6"); });
    await screen.rest(60);
    assert.equal(await screen.run(focus), "r5");
    await screen.key("ArrowDown");
    assert.equal(await screen.run(focus), "r4");
  } },
  { name: "headings and levels open and collapse by key and by press, and what was collapsed is remembered", async run({ screen }) {
    await screen.run(long, 40);
    await screen.rest(40);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r0"]')!.focus());
    await screen.key("ArrowLeft");
    await screen.rest(20);
    assert.deepEqual([(await screen.run(ids)).slice(0, 2), await screen.run(focus), await screen.run(() => document.activeElement!.getAttribute("aria-expanded"))], [["r0", "r5"], "r0", "false"]);
    await screen.click(await screen.at('[data-id="r5"] .orbit-stem-fold'));
    await screen.rest(20);
    assert.deepEqual([(await screen.run(ids)).slice(0, 3), await screen.run(focus), await screen.run(() => held.opened)], [["r0", "r5", "r10"], "r5", []]);
    await screen.run(() => held.end());
    await screen.run(long, 40);
    await screen.rest(40);
    assert.deepEqual((await screen.run(ids)).slice(0, 3), ["r0", "r5", "r10"]);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r0"]')!.focus());
    await screen.key("ArrowRight"); await screen.key("ArrowRight");
    await screen.rest(20);
    assert.equal(await screen.run(focus), "r1");
    await screen.key("ArrowLeft");
    await screen.rest(20);
    assert.equal(await screen.run(focus), "r0");
  } },
  { name: "while a heading or a whole is out of sight its name stands above, and a press on it goes there", async run({ screen }) {
    await screen.run(() => { orbit.stand("list", () => orbit.list<Task>(orbit.uglyEntries("path")), "height:400px;width:900px;overflow:auto"); });
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelector(".orbit-whereabouts")), null);
    await screen.run(() => { const row = document.querySelector('[data-id="U-005"]')!; document.querySelector("#list")!.scrollTop += row.getBoundingClientRect().top - document.querySelector("#list")!.getBoundingClientRect().top - 31; });
    await screen.rest(60);
    const path = await screen.run(() => [...document.querySelectorAll(".orbit-whereabouts-step")].map(step => step.textContent));
    assert.equal(path[0], "候鸟手册");
    assert.ok(path.length >= 4, path.join(" > "));
    await screen.click(await screen.run(() => { const box = document.querySelector(".orbit-whereabouts-step")!.getBoundingClientRect(); return { x: box.left + 5, y: box.top + 5 }; }));
    await screen.rest(60);
    assert.equal(await screen.run(focus), "group\nguide");
  } },
  { name: "a whereabouts step uses the room it has without cutting off, and when shortened opens in full via its hint", async run({ screen }) {
    await screen.run(() => {
      orbit.speak("en");
      const rows = Array.from({ length: 24 }, (_, i) => ({ id: `t${i}`, name: i === 0 ? "Deliver the first edition of the migratory bird handbook to press" : `Task ${i}`, ...(i === 1 ? { of: "t0" } : i === 2 ? { of: "t1" } : i >= 3 ? { of: "t2" } : {}) }));
      orbit.stand("list", () => orbit.list({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "path-hint", rows,
        id: r => r.id, name: r => r.name, facts: [], parent: r => r.of ?? null,
        group: () => "guide", groups: [{ id: "guide", name: ["候鸟手册", "Guide to migratory birds"] }],
      }), "height:320px;width:360px;overflow:auto");
    });
    await screen.rest(60);
    await screen.run(() => { const row = document.querySelector<HTMLElement>('[data-id="t0"]')!; document.querySelector("#list")!.scrollTop = row.offsetTop + 1; });
    await screen.rest(60);
    const lone = await screen.run(() => { const step = document.querySelector<HTMLElement>(".orbit-whereabouts-step")!; return { count: document.querySelectorAll(".orbit-whereabouts-step").length, text: step.textContent, cut: step.scrollWidth > step.clientWidth + 1 }; });
    assert.deepEqual(lone, { count: 1, text: "Guide to migratory birds", cut: false });
    await screen.run(() => { const row = document.querySelector<HTMLElement>('[data-id="t8"]')!; document.querySelector("#list")!.scrollTop = row.offsetTop; });
    await screen.rest(60);
    const target = await screen.run(() => {
      const steps = [...document.querySelectorAll<HTMLElement>(".orbit-whereabouts-step")];
      const cut = steps.find(step => step.scrollWidth > step.clientWidth + 1);
      if (!cut) return null;
      const box = cut.getBoundingClientRect();
      return { text: cut.textContent, x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    assert.ok(target, "expected at least one deep whereabouts step to shorten at 360 px");
    await screen.move(target);
    await screen.rest(520);
    assert.equal(await screen.run(() => document.querySelector('.orbit-layer[data-kind="hint"]')?.textContent ?? null), target.text);
  } },
  { name: "a press opens the row, but not one on something in it, on its sign to collapse, or while text is being marked", async run({ screen }) {
    await screen.run(long, 40);
    await screen.rest(40);
    await screen.click(await screen.at('[data-id="r1"] .orbit-list-words'));
    await screen.click(await screen.at('[data-id="r2"] .orbit-button'));
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r3"]')!.focus());
    await screen.key("Enter"); await screen.key("Meta+Enter");
    const box = await screen.run(() => { const at = document.querySelector('[data-id="r4"] .orbit-list-words')!.getBoundingClientRect(); return { x: at.left + 2, y: at.top + at.height / 2, end: at.right - 12 }; });
    await screen.drag(box, { x: box.end, y: box.y });
    assert.deepEqual(await screen.run(() => [held.opened, getSelection()!.toString().length > 2]), [["r1", "change r2", "r3", "r3 beside"], true]);
  } },
  { name: "the Enter that ends a composition opens no row", async run({ screen }) {
    await screen.run(long, 10);
    await screen.rest(40);
    const opened = await screen.run(() => {
      const row = document.querySelector<HTMLElement>('[data-id="r1"]')!;
      row.focus();
      for (const init of [{ key: "Enter", isComposing: true }, { key: "Enter", keyCode: 229 }, { key: "ArrowDown", keyCode: 229 }]) row.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      return [held.opened, (document.activeElement as HTMLElement).dataset.id];
    });
    assert.deepEqual(opened, [[], "r1"]);
  } },
  { name: "rows are chosen by the ring, by Space, as a range with Shift, and all at once", async run({ screen }) {
    await screen.run(long, 40, { picks: true });
    await screen.rest(40);
    const chosen = () => [...held.chosen.value].sort();
    await screen.click(await screen.at('[data-id="r1"] .orbit-stem-pick'));
    assert.deepEqual([await screen.run(chosen), await screen.run(() => held.opened)], [["r1"], []]);
    await screen.run(() => document.querySelector<HTMLElement>('[data-id="r1"]')!.focus());
    await screen.key("Shift+ArrowDown"); await screen.key("Shift+ArrowDown");
    await screen.rest(20);
    assert.deepEqual([await screen.run(chosen), await screen.run(focus)], [["r1", "r2", "r3"], "r3"]);
    await screen.key(" ");
    await screen.rest(20);
    assert.deepEqual([await screen.run(chosen), await screen.run(() => document.activeElement!.getAttribute("aria-selected"))], [["r1", "r2"], "false"]);
    await screen.key("Meta+a");
    assert.equal(await screen.run(() => held.chosen.value.size), 40);
  } },
  { name: "in a page headings and signs begin at its edge, signs stand in the middle of their names, and the box to choose comes with the pointer", async run({ screen }) {
    await screen.size(1100, 700);
    await screen.run(() => {
      type Task = { readonly id: string; readonly of?: string };
      const { createElement, h, state } = orbit, rows: Task[] = [{ id: "a" }, { id: "b", of: "a" }, { id: "c", of: "b" }, { id: "d" }], chosen = state<ReadonlySet<string>>(new Set());
      orbit.stand("page", () => h(orbit.Page, { title: ["任务", "Tasks"] }, orbit.list<Task>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "edges", rows, id: row => row.id, name: row => "Row " + row.id, parent: row => row.of ?? null, facts: [],
        group: () => "tide", groups: [{ id: "tide", name: ["潮汐", "Tide log"] }], sign: () => createElement(orbit.StateMark, { state: "todo", words: "none" }), chosen,
      })), "width:1100px;height:600px");
      Object.assign(window, { held: { chosen } });
    });
    await screen.rest(60);
    const look = () => {
      const all = (selector: string) => [...document.querySelectorAll<HTMLElement>("#page " + selector)], mid = (one: HTMLElement) => { const { top, height } = one.getBoundingClientRect(); return top + height / 2; };
      const edge = all(".orbit-page-title")[0]!.getBoundingClientRect().left;
      return {
        heading: all(".orbit-list-heading")[0]!.getBoundingClientRect().left - edge,
        signs: all(".orbit-stem-sign > *").map(one => Math.round(one.getBoundingClientRect().left - edge)),
        level: all('.orbit-list-line[data-kind="row"]').map(row => Math.round(Math.abs(mid(row.querySelector<HTMLElement>(".orbit-stem-sign > *")!) - mid(row.querySelector<HTMLElement>(".orbit-list-words")!)) * 10) / 10),
        boxes: all(".orbit-stem-pick").map(one => getComputedStyle(one).opacity), left: Math.min(...all(".orbit-stem-pick").map(one => one.getBoundingClientRect().left)),
      };
    };
    const rest = await screen.run(look);
    assert.ok([rest.heading, rest.signs[0]!, rest.signs[3]!].every(off => Math.abs(off) <= 1), JSON.stringify(rest));
    assert.ok(Math.abs(rest.signs[2]! - 2 * rest.signs[1]! + rest.signs[0]!) <= 1, "every level goes in by one step");
    assert.ok(rest.level.every(off => off <= 0.5), JSON.stringify(rest.level));
    assert.deepEqual(rest.boxes, ["0", "0", "0", "0"]);
    assert.ok(rest.left >= 0, "the box stays inside the pane");
    await screen.move(await screen.at('#page [data-id="b"]'));
    await screen.rest(250);
    assert.deepEqual((await screen.run(look)).boxes, ["0", "1", "0", "0"]);
    await screen.run(() => { held.chosen.value = new Set(["d"]); });
    await screen.rest(250);
    assert.deepEqual((await screen.run(look)).boxes, ["1", "1", "1", "1"]);
  } },
  { name: "the facts of a row end at the edge of the list, its acts come before them, clear of its name and its middle, and nothing moves when they come", async run({ screen }) {
    for (const width of [1100, 700, 380]) {
      await screen.size(width, 700);
      await screen.run((width: number) => {
        orbit.clear();
        const pressed: string[] = [], act = (id: string) => ({ id, icon: "trash-2", label: ["删除", "Delete"] as const, onPress: () => { pressed.push(id); } });
        orbit.stand("acts", () => orbit.list<number>({
          label: ["草稿", "Drafts"], empty: ["空", "Empty"], place: "acts", rows: [1, 2, 3], id: row => String(row), name: row => "A draft with a name that is far longer than the room of its row could ever hold " + row,
          facts: [{ id: "when", name: ["时间", "When"], width: 90, end: true, draw: () => "today" }], actions: row => Array.from({ length: row }, (_, index) => act(row + "-" + index)), onOpen: row => { pressed.push("open " + row); },
        }), "width:" + (width - 40) + "px");
        Object.assign(window, { held: { pressed } });
      }, width);
      await screen.rest(60);
      const boxes = () => [...document.querySelectorAll<HTMLElement>("#acts .orbit-list-line")].map(row => {
        const at = (selector: string) => row.querySelector(selector)!.getBoundingClientRect(), line = row.getBoundingClientRect(), acts = at(".orbit-list-actions button"), words = at(".orbit-list-words"), range = document.createRange();
        range.selectNodeContents(row.querySelector(".orbit-list-fact")?.lastChild ?? row.querySelector(".orbit-list-cell")!);
        const fact = range.getBoundingClientRect(), last = [...row.querySelectorAll(".orbit-list-actions button")].at(-1)!.getBoundingClientRect();
        return { words: [Math.round(words.left), Math.round(words.right)], fact: [Math.round(fact.left), Math.round(fact.right)], acts: [Math.round(acts.left), Math.round(last.right)], end: Math.round(line.right), middle: line.left + line.width / 2 };
      });
      const rest = await screen.run(boxes);
      for (const row of rest) assert.ok(Math.abs(row.fact[1]! - row.end) <= 1 && row.acts[0]! >= row.words[1]! && row.acts[1]! <= row.fact[0]! && row.acts[0]! > row.middle, width + ": " + JSON.stringify(row));
      for (const index of [0, 1, 2]) await screen.click(await screen.at("#acts .orbit-list-line", index));
      assert.deepEqual(await screen.run(boxes), rest);
      assert.deepEqual(await screen.run(() => (window as unknown as { held: { pressed: string[] } }).held.pressed), ["open 1", "open 2", "open 3"]);
    }
  } },
  { name: "in a narrow place one line of facts stands below a name: the day whole and first, then what the row is, and the project gives way", async run({ screen }) {
    for (const [width, touch] of [[300, false], [360, true]] as const) for (const language of ["zh", "en"] as const) {
      await screen.size(width, 700, touch);
      await screen.run(({ width, language }: { width: number; language: "zh" | "en" }) => {
        orbit.clear();
        orbit.speak(language);
        orbit.stand("inbox", () => orbit.list<string>({
          label: ["收件箱", "Inbox"], empty: ["空", "Empty"], place: "inbox", rows: ["a", "b", "c"], id: row => row, name: row => row === "c" ? "Finish chapter three: 28 species pages, checked one by one" : "Draw the tide chart again",
          after: () => ["任务", "Task"], belongs: row => row === "b" ? null : ["交付《长江口海岸候鸟手册》第一版给印厂", "Hand the first edition of the guide to the printer"],
          facts: [{ id: "when", name: ["时间", "When"], width: 104, end: true, draw: row => orbit.createElement(orbit.EditableWord, { name: ["截止日期", "Due"], value: row === "b" ? ["今天", "Today"] : ["逾期 1 天", "1 day overdue"], change: { turn: () => {} } }) }],
          actions: () => [{ id: "a", icon: "check", label: ["通过", "Accept"], onPress: () => {} }, { id: "b", icon: "archive", label: ["归档", "Archive"], onPress: () => {} }], onOpen: () => {},
        }), "width:" + (width - 32) + "px");
      }, { width, language });
      await screen.rest(80);
      const seen = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#inbox .orbit-list-line")].map(row => {
        const under = row.querySelector<HTMLElement>(".orbit-list-under")!, parts = [...under.children].map(one => one.getBoundingClientRect()), day = under.querySelector<HTMLElement>("[data-end]")!;
        return { high: Math.round(row.getBoundingClientRect().height), first: under.firstElementChild === day, whole: day.scrollWidth <= Math.ceil(day.getBoundingClientRect().width), line: parts.every(one => one.height < 24), apart: parts.slice(1).every((one, at) => one.left - parts[at]!.right <= 12.5 && one.left >= parts[at]!.right), inside: parts.at(-1)!.right <= row.getBoundingClientRect().right + 0.5 };
      }));
      assert.deepEqual(seen.map(({ high: _, ...rest }) => rest), Array(3).fill({ first: true, whole: true, line: true, apart: true, inside: true }), `${language} at ${width}: ${JSON.stringify(seen)}`);
      assert.ok(seen.every(({ high }) => Math.abs(high - 60) <= 4 && high === seen[0]!.high), JSON.stringify(seen));
    }
  } },
  { name: "on a phone a row is its sign, its name and one line: no box and no more-sign at rest, 44 px or 60 px high, and a path never lies over itself", async run({ screen }) {
    await screen.size(390, 800, true);
    await screen.run(() => {
      const { state, createElement } = orbit, chosen = state<ReadonlySet<string>>(new Set()), word = (value: readonly [string, string]) => createElement(orbit.EditableWord, { name: ["截止日期", "Due"], value, change: { turn: () => {} } });
      const steps = [{ id: "p", name: ["长江口海岸候鸟手册", "Spring bird guide"] as const }, { id: "1", name: ["交付《长江口海岸候鸟手册》第一版给印厂", "Hand over the first edition"] as const }, { id: "2", name: ["定稿第三章：鸻鹬类 28 个物种页", "Finish chapter three"] as const }];
      const act = [{ id: "a", icon: "check", label: ["通过", "Accept"] as const, onPress: () => {} }];
      orbit.stand("rows", () => orbit.list<string>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "phone", rows: ["bare", "day", "path", "both"], id: row => row, name: row => "Row " + row, sign: () => createElement(orbit.StateMark, { state: "todo", words: "none" }), chosen,
        after: row => row === "both" ? createElement(orbit.Tooltip, { says: ["3 个子任务", "3 subtasks"] }, "1/3") : null,
        belongs: row => row === "path" || row === "both" ? createElement(orbit.Path, { steps, most: row === "both" ? 1 : 3, line: true }) : null,
        facts: [{ id: "due", name: ["截止日期", "Due"], width: 90, end: true, draw: row => row === "day" ? word(["今天", "Today"]) : row === "both" ? word(["1月4日周一", "Mon 4 Jan"]) : null }], actions: () => act, onOpen: () => {},
      }), "width:334px");
      Object.assign(window, { held: { chosen } });
    });
    await screen.rest(80);
    const look = () => [...document.querySelectorAll<HTMLElement>("#rows .orbit-list-line")].map(row => {
      const shown = (selector: string) => [...row.querySelectorAll<HTMLElement>(selector)].filter(one => one.checkVisibility()).length, steps = [...row.querySelectorAll<HTMLElement>(".orbit-path-step")].map(one => one.getBoundingClientRect());
      return { high: Math.round(row.getBoundingClientRect().height), boxes: shown(".orbit-stem-pick"), more: shown(".orbit-list-actions"), buttons: shown(".orbit-path [role=button]"), over: steps.slice(1).some((one, at) => one.left < steps[at]!.right) };
    });
    const rest = await screen.run(look), still = { boxes: 0, more: 0, buttons: 0, over: false };
    assert.deepEqual(rest.map(({ high: _, ...row }) => row), [still, still, still, still]);
    assert.ok(rest[0]!.high === 44 && rest[1]!.high === 44 && Math.abs(rest[2]!.high - 60) <= 4 && rest[3]!.high === rest[2]!.high, JSON.stringify(rest));
    await screen.run(() => { held.chosen.value = new Set(["day"]); });
    await screen.rest(40);
    assert.deepEqual((await screen.run(look)).map(row => row.boxes), [1, 1, 1, 1], "with the first choice every row shows its box");
  } },
  { name: "checkboxes of notes keep the edge of a list whose rows can be chosen", async run({ screen }) {
    await screen.run(() => {
      const { createElement, Checkbox, state } = orbit, rows = ["a", "b"], chosen = state<ReadonlySet<string>>(new Set()), checked = state(false);
      const one = (sign: (row: string) => unknown, chosenRows?: typeof chosen) => orbit.list<string>({ label: ["行", "Rows"], empty: ["没有", "None"], place: "proof", rows, id: row => row, name: row => row, facts: [], sign: sign as never, ...chosenRows ? { chosen: chosenRows } : {} });
      orbit.stand("list", () => createElement("div", { class: "orbit", style: "display:grid;gap:24px" },
        one(row => createElement("svg", { width: 16, height: 16 }, createElement("circle", { cx: 8, cy: 8, r: 6 })), chosen),
        one(() => createElement(Checkbox, { label: ["框", "Box"], words: "hidden", checked })),
      ), "height:200px;width:500px;overflow:auto");
    });
    await screen.rest(60);
    const columns = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-stems")].map(list => {
      const line = list.querySelector<HTMLElement>(".orbit-list-line")!, sign = line.querySelector<HTMLElement>(".orbit-stem-sign")!.getBoundingClientRect(), words = line.querySelector<HTMLElement>(".orbit-list-words")!.getBoundingClientRect();
      return { mark: Math.round(sign.left + sign.width / 2), words: Math.round(words.left) };
    }));
    assert.deepEqual(columns[1], columns[0]);
  } },
  { name: "what one can do with a row stands there as signs, opens by the right button and by key, and the focus returns", async run({ screen }) {
    await screen.run(long, 40, { actions: true });
    await screen.rest(40);
    const asked = async (id: string) => { await screen.run((id: string) => { const row = document.querySelector<HTMLElement>(`[data-id="${id}"]`)!; row.focus(); row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }, id); await screen.rest(30); };
    await screen.move(await screen.at('[data-id="r1"] .orbit-list-words'));
    await screen.rest(30);
    await screen.click(await screen.at('[data-id="r1"] .orbit-list-actions .orbit-icon'));
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [held.opened, document.querySelector(".orbit-layer[data-kind=popover]") === null]), [["accept r1 Row 1"], true]);
    await asked("r2");
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-layer button")].filter(button => getComputedStyle(button).visibility === "visible").map(button => button.textContent)), ["通过", "归档"]);
    assert.equal(await screen.run(() => document.activeElement!.closest(".orbit-layer") !== null), true);
    await screen.key("Escape");
    await screen.rest(300);
    assert.equal(await screen.run(() => document.activeElement!.closest<HTMLElement>("[data-id]")?.dataset.id), "r2");
    await asked("r1");
    await screen.run(() => { held.opened.length = 0; held.rows.value = held.rows.peek().map(row => row.id === "r1" ? { ...row, name: "New name" } : row); held.locked.value = new Set(["r1"]); });
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-layer button")].filter(button => getComputedStyle(button).visibility === "visible").map(button => button.getAttribute("aria-disabled") === "true")), [true, false], "the open menu follows the row: Accept is locked now");
    await screen.click(await screen.run(() => { const box = [...document.querySelectorAll<HTMLElement>(".orbit-layer button")].find(button => getComputedStyle(button).visibility === "visible" && button.textContent?.includes("归档"))!.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }));
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => held.opened), ["archive r1 New name"], "the press runs the action of the row as it is now");
    await asked("r1");
    await screen.run(() => { held.rows.value = held.rows.peek().filter(row => row.id !== "r1"); });
    await screen.rest(50);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=popover]")), null, "deleting a row closes its open actions menu");
  } },
  { name: "a slip that an action of a row opens stands at the row once the menu has closed, and ends with the list", async run({ screen }) {
    await screen.run(() => {
      const { createElement, popover } = orbit;
      const mounted = orbit.stand("slips", () => orbit.list<Row>({
        label: ["行", "Rows"], empty: ["没有", "None"], place: "proof:slips", rows: [{ id: "one", name: "One" }, { id: "two", name: "Two" }], id: row => row.id, name: row => row.name, facts: [],
        actions: row => [
          { id: "rename", icon: "pencil", label: ["改名", "Rename"], onPress: popover({ title: ["新名字", "New name"], draw: () => createElement("input", { class: "orbit slip", value: row.name }) }) },
          { id: "archive", icon: "archive", label: ["归档", "Archive"], onPress: () => {} },
        ],
      }), "height:200px;width:700px");
      Object.assign(window, { slips: mounted });
    });
    await screen.rest(40);
    await screen.click(await screen.at('#slips [data-id="two"] .orbit-list-actions .orbit-icon'));
    await screen.rest(30);
    await screen.key("Enter");
    await screen.rest(300);
    const stood = await screen.run(() => {
      const slip = document.querySelector<HTMLInputElement>(".orbit-layer .slip"), row = document.querySelector('#slips [data-id="two"]')!.getBoundingClientRect(), at = slip?.closest(".orbit-layer")!.getBoundingClientRect();
      return { value: slip?.value, near: !!at && Math.min(Math.abs(at.top - row.bottom), Math.abs(row.top - at.bottom)) < 24 };
    });
    assert.deepEqual(stood, { value: "Two", near: true });
    await screen.run(() => { (window as unknown as { slips: { end(): void } }).slips.end(); document.querySelector("#slips")!.remove(); });
    await screen.rest(300);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer .slip")), null);
  } },
  { name: "the hard workspace loses no task and never runs sideways, from 1440 px down to a sidebar, and no fact as long as there are columns", async run({ screen }) {
    await screen.size(1500, 900);
    const wrong = await screen.run(async () => {
      const tasks = orbit.ugly().tasks, wrong: string[] = [], people = new Map([...orbit.ugly().people, ...orbit.ugly().agents].map(one => [one.id, one.name]));
      orbit.stand("list", () => orbit.list<Task>({ ...orbit.uglyEntries("everything"), done: undefined, heads: true }), "width:1440px");
      const box = document.querySelector<HTMLElement>("#list")!;
      for (const width of [1440, 1100, 760, 509, 360, 272]) {
        box.style.width = `${width}px`;
        const seen = new Map<string, string>();
        for (let y = 0; ; y += 500) {
          scrollTo(0, y);
          await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
          for (const row of box.querySelectorAll<HTMLElement>(".orbit-list-line")) seen.set(row.dataset.id!, row.textContent ?? "");
          if (box.scrollWidth > width) wrong.push(`${width}: ${box.scrollWidth} px wide`);
          if (y > document.documentElement.scrollHeight) break;
        }
        for (const task of tasks) {
          const text = seen.get(task.id);
          if (!text) wrong.push(`${width}: ${task.id} is missing`);
          else for (const fact of width > 510 ? [task.title, people.get(task.owner!)!] : [task.title]) if (!text.replace(/\s+/g, "").includes(fact.replace(/\s+/g, ""))) wrong.push(`${width}: ${task.id} lacks ${fact}`);
        }
      }
      return wrong.slice(0, 10);
    });
    assert.deepEqual(wrong, []);
  } },
  { name: "nothing in a row lies over another part of it, at any width, for pointer and finger, in both languages", async run({ screen }) {
    for (const [width, touch] of [[1100, false], [760, false], [360, true]] as const) {
      await screen.size(width, 900, touch);
      const covered = await screen.run(async () => {
        const wrong: string[] = [], act = () => [{ id: "a", icon: "check", label: ["通过", "Accept"] as const, onPress: () => {} }, { id: "b", icon: "archive", label: ["归档", "Archive"] as const, onPress: () => {} }];
        /** Every row is chosen, and so shows its signs as if one pointed at it. */
        const all = orbit.state<ReadonlySet<string>>(new Set(orbit.ugly().tasks.map(task => task.id)));
        const mounted = orbit.stand("list", () => orbit.list<Task>({ ...orbit.uglyEntries("covered"), actions: act, chosen: all, heads: true }));
        for (const language of ["zh", "en"] as const) {
          orbit.speak(language);
          await new Promise(done => setTimeout(done, 80));
          for (const part of document.querySelectorAll<HTMLElement>(".orbit-list-line .orbit-list-words, .orbit-list-cell, .orbit-list-fact, .orbit-list-actions .orbit-icon")) for (const box of part.classList.contains("orbit-list-cell") ? [...part.querySelectorAll("*"), part].slice(0, 1).flatMap(one => { const range = document.createRange(); range.selectNodeContents(one); return [...range.getClientRects()]; }) : part.getClientRects()) {
            if (box.top < 60 || box.bottom > innerHeight || box.width < 6) continue;
            for (const x of [box.left + 2, box.left + box.width / 2, box.right - 2]) { const hit = document.elementFromPoint(x, box.top + box.height / 2); if (!hit || !part.contains(hit) && !hit.contains(part)) wrong.push(`${language}: ${part.className.replaceAll("orbit ", "")} "${part.textContent!.slice(0, 20)}" under ${hit?.className}`); }
          }
        }
        orbit.speak("zh");
        mounted.end();
        document.querySelector("#list")!.remove();
        return wrong.slice(0, 6);
      });
      assert.deepEqual(covered, [], `${width} px`);
    }
  } },
  { name: "a fact stays inside its column after the size of the text changes while the list stands", async run({ screen }) {
    await screen.size(1100, 900, false);
    await screen.run(() => {
      orbit.speak("en");
      orbit.wear("default-light", "20");
      orbit.stand("live", () => orbit.list<Task>({ ...orbit.uglyEntries("live"), heads: true }));
    });
    await screen.rest(80);
    await screen.run(() => { orbit.wear("default-light", "16"); });
    await screen.rest(120);
    const spills = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#live .orbit-list-cell")].flatMap(cell => {
      const time = cell.querySelector<HTMLElement>(".orbit-time");
      return time ? [Math.round((time.getBoundingClientRect().right - cell.getBoundingClientRect().right) * 10) / 10] : [];
    }).filter(over => over > 0.5));
    assert.deepEqual(spills, []);
  } },
  { name: "a list goes on in a second window: it follows the scroll bar there, and its keys", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(long, 3000);
    await screen.rest(40);
    await screen.run(() => { const { other } = window as unknown as { other: Window }; orbit.stage(other.document).append(document.querySelector("#list")!); });
    await other.rest(60);
    await other.run(() => { document.querySelector("#list")!.scrollTop = 40_000; });
    await other.rest(60);
    assert.ok((await other.run(ids)).some(id => Number(id.slice(1)) > 900));
    await other.run(() => { const row = [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].find(row => row.getBoundingClientRect().top > document.querySelector("#list")!.getBoundingClientRect().top + 60)!; row.focus({ preventScroll: true }); });
    const before = await other.run(focus);
    await other.key("ArrowDown");
    await other.rest(40);
    assert.equal(await other.run(focus), `r${Number(before.slice(1)) + 1}`);
    await other.run(() => { document.querySelector("#list")!.remove(); });
  } },
  { name: "a finger opens a row with a tap, and everything it can hit is large enough", async run({ screen }) {
    await screen.size(360, 800, true);
    await screen.run(long, 40, { actions: true, style: "height:600px;width:340px;overflow:auto" });
    await screen.rest(60);
    const at = await screen.at('[data-id="r1"] .orbit-list-words');
    await screen.touch("touchStart", at); await screen.touch("touchEnd");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => held.opened), ["r1"]);
    const small = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-list-line, .orbit-list-line button, .orbit-stem-fold")].map(one => [one.className.replaceAll("orbit ", ""), Math.round(one.getBoundingClientRect().height)] as const).filter(([, height]) => height < 44));
    assert.deepEqual(small, []);
  } },
  { name: "in a sidebar what is cut off below a name can be read in full, and what stands there whole needs no hint", async run({ screen }) {
    const long = "AlphainO, in Salinity and turbidity at the estuary, December 2026";
    await screen.run((long: string) => {
      type Item = { readonly id: string; readonly from: string };
      const rows: readonly Item[] = [{ id: "Shall I fill it in?", from: long }, { id: "Order the paper", from: "AlphainO" }];
      orbit.stand("cut-check", () => orbit.list<Item>({
        label: ["收件箱", "Inbox"], empty: ["没有", "None"], place: "proof:cut", rows, id: row => row.id, name: row => row.id, after: row => [row.from, row.from],
        facts: [{ id: "at", name: ["时间", "When"], width: 104, end: true, draw: () => ["12月20日", "20 Dec"] }],
      }), "width:260px;padding:20px");
    }, long);
    await screen.rest(60);
    const told = async (which: number) => {
      await screen.move(await screen.at("#cut-check .orbit-list-under > .orbit-list-after", which));
      await screen.rest(550);
      return screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent ?? null);
    };
    const cut = await told(0);
    /** The words that the hint covers are told only after one has left it. */
    await screen.move({ x: 700, y: 500 });
    await screen.rest(300);
    assert.deepEqual([cut, await told(1)], [long, null]);
  } },
  { name: "a blank fact draws nothing and neither blank nor filled facts have leader dots", async run({ screen }) {
    await screen.size(1100, 760, false);
    await screen.run(() => {
      type Item = { readonly id: string; readonly name: string; readonly under: string | null };
      const rows: readonly Item[] = [
        { id: "empty", name: "Order the paper", under: null },
        { id: "blank-words", name: "Blank words", under: "" },
        { id: "filled", name: "Print the plates", under: "Due tomorrow" },
      ];
      orbit.stand("dots-check", () => orbit.list<Item>({
        label: ["后续任务", "Dependent tasks"],
        place: "proof:dots",
        rows,
        id: row => row.id,
        name: row => row.name,
        empty: ["还没有", "Nothing yet"],
        facts: [{ id: "under", name: ["信息", "Facts"], width: 168, end: true, draw: row => row.id === "blank-words" ? ["", ""] : row.under }],
        actions: () => [{ id: "remove", icon: "x", label: ["移除", "Remove link"], onPress: () => {} }],
      }), "width:640px;padding:20px");
    });
    await screen.rest(60);
    const state = await screen.run(() => {
      const of = (id: string) => {
        const line = document.querySelector<HTMLElement>(`#dots-check [data-id="${id}"]`)!;
        const name = line.querySelector<HTMLElement>(".orbit-list-name")!;
        const cell = line.querySelector<HTMLElement>(".orbit-list-cell")!;
        const dots = getComputedStyle(name, "::before").content;
        return { dots: dots !== "none" && dots !== "", cellText: cell.textContent ?? "" };
      };
      return { empty: of("empty"), blank: of("blank-words"), filled: of("filled") };
    });
    assert.deepEqual(state.empty, { dots: false, cellText: "" }, JSON.stringify(state));
    assert.deepEqual(state.blank, { dots: false, cellText: "" }, JSON.stringify(state));
    assert.deepEqual(state.filled, { dots: false, cellText: "Due tomorrow" }, JSON.stringify(state));
  } },
  { name: "under a finger from 600 px on a row is one line of 44 px with its facts and date at the right edge, no box and no signs, and a held row opens every act", async run({ screen }) {
    await screen.size(768, 1024, true);
    await screen.run(() => {
      orbit.clear();
      const { state, createElement } = orbit, chosen = state<ReadonlySet<string>>(new Set());
      const actions = () => [
        { id: "open", icon: "external-link", label: ["打开", "Open"] as const, onPress: () => {} },
        { id: "move", icon: "arrow-right", label: ["移到…", "Move to…"] as const, onPress: () => {} },
        { id: "done", icon: "check", label: ["完成", "Done"] as const, onPress: () => {} },
        { id: "choose", icon: "check-check", label: ["选择多项", "Choose several"] as const, onPress: () => { chosen.value = new Set(["a"]); } },
      ];
      orbit.stand("tablet-rows", () => orbit.list<string>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "tablet-rows", rows: ["a", "b"], id: row => row, name: row => row === "a" ? "核对十二月的盐度表" : "重画潮汐图",
        sign: () => createElement(orbit.StateMark, { state: "todo", words: "none" }),
        facts: [
          { id: "status", name: ["状态", "Status"] as const, width: 150, below: () => "omit" as const, draw: () => ["待处理", "To do"] as const },
          { id: "due", name: ["截止日期", "Due"] as const, width: 136, end: true, draw: () => ["1月4日周一", "Mon 4 Jan"] as const },
        ],
        actions, chosen, onOpen: () => {},
      }), "width:720px");
      Object.assign(window, { held: { chosen } });
    });
    await screen.rest(80);
    const look = () => [...document.querySelectorAll<HTMLElement>("#tablet-rows .orbit-list-line")].map(row => {
      const box = row.getBoundingClientRect(), name = row.querySelector<HTMLElement>(".orbit-list-words")!.getBoundingClientRect();
      const facts = [...row.querySelectorAll<HTMLElement>(".orbit-list-cell")].map(one => one.getBoundingClientRect());
      const middle = box.top + box.height / 2;
      return {
        high: Math.round(box.height),
        signs: [...row.querySelectorAll<HTMLElement>(".orbit-list-actions button")].filter(one => one.checkVisibility()).length,
        boxes: [...row.querySelectorAll<HTMLElement>(".orbit-stem-pick")].filter(one => one.checkVisibility()).length,
        line: facts.length === 2 && facts.every(one => Math.abs(one.top + one.height / 2 - middle) < 8) && Math.abs(name.top + name.height / 2 - middle) < 8,
        edge: facts.length ? Math.round(Math.max(...facts.map(one => one.right)) - box.right) : null,
        said: row.textContent?.includes("待处理") && row.textContent?.includes("1月4日周一"),
      };
    });
    const rest = await screen.run(look);
    assert.deepEqual(rest.map(({ high: _, ...row }) => row), Array(2).fill({ signs: 0, boxes: 0, line: true, edge: 0, said: true }));
    assert.ok(rest.every(({ high }) => high === 44), JSON.stringify(rest));
    await screen.run(() => { document.querySelector<HTMLElement>('#tablet-rows [data-id="a"] .orbit-list-words')!.dispatchEvent(new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch" })); });
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind=popover] button")].map(one => one.textContent?.trim())), ["打开", "移到…", "完成", "选择多项"]);
    await screen.click(await screen.at(".orbit-layer[data-kind=popover] button", 3));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => [...((window as unknown as { held: { chosen: { value: ReadonlySet<string> } } }).held.chosen.value)]), ["a"]);
    assert.ok(await screen.run(() => [...document.querySelectorAll<HTMLElement>("#tablet-rows .orbit-stem-pick")].filter(one => one.checkVisibility()).length) > 0, "the boxes come with the first choice");
  } },
  { name: "at 768 px a pointer still sees the acts of a row when it points at it, and the box comes with it", async run({ screen }) {
    await screen.size(768, 1024, false);
    await screen.run(() => {
      orbit.clear();
      const chosen = orbit.state<ReadonlySet<string>>(new Set());
      orbit.stand("pointer-row", () => orbit.list<string>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "pointer-row", rows: ["a", "b"], id: row => row, name: row => row,
        facts: [{ id: "due", name: ["截止日期", "Due"] as const, width: 120, end: true, draw: () => "1月4日" }],
        actions: () => [{ id: "open", icon: "external-link", label: ["打开", "Open"] as const, onPress: () => {} }, { id: "move", icon: "arrow-right", label: ["移到…", "Move to…"] as const, onPress: () => {} }],
        chosen, onOpen: () => {},
      }), "width:720px");
    });
    await screen.rest(80);
    const visibility = (id: string) => screen.run((id: string) => {
      const stand = document.querySelector<HTMLElement>("#pointer-row"), row = stand?.querySelector<HTMLElement>(`[data-id="${id}"]`);
      if (!stand || !row) return { missing: (stand ?? document.body).innerHTML.slice(0, 500) };
      const acts = row.querySelector<HTMLElement>(".orbit-list-actions"), box = row.querySelector<HTMLElement>(".orbit-stem-pick");
      return { acts: acts ? getComputedStyle(acts).visibility : "none", box: box ? getComputedStyle(box).opacity : "none" };
    }, id);
    assert.deepEqual(await visibility("a"), { acts: "hidden", box: "0" });
    await screen.move(await screen.at('#pointer-row [data-id="a"] .orbit-list-words'));
    await screen.rest(250);
    assert.deepEqual(await visibility("a"), { acts: "visible", box: "1" });
  } },
  { name: "on a phone the first heading of a group stands as close to its rows as the others", async run({ screen }) {
    await screen.size(390, 800, true);
    await screen.run(() => {
      orbit.clear();
      orbit.stand("group-gap", () => orbit.list<string>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "group-gap", rows: ["a", "b"], id: row => row, name: row => row, facts: [],
        group: row => row === "a" ? "one" : "two", groups: [{ id: "one", name: ["第一组", "First"] as const }, { id: "two", name: ["第二组", "Second"] as const }],
      }), "width:358px");
    });
    await screen.rest(60);
    const gaps = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#group-gap .orbit-list-line[data-kind=group]")].map(heading => {
      const range = document.createRange(), words = heading.querySelector<HTMLElement>(".orbit-list-heading")!, next = heading.nextElementSibling as HTMLElement | null;
      range.selectNodeContents(words);
      return Math.round(next!.getBoundingClientRect().top - range.getBoundingClientRect().bottom);
    }));
    assert.equal(gaps.length, 2);
    assert.ok(Math.abs(gaps[0]! - gaps[1]!) <= 1, JSON.stringify(gaps));
  } },
  { name: "in a narrow list the name gives way with an ellipsis while a state and a date stay whole", async run({ screen }) {
    await screen.size(1100, 800, false);
    await screen.run(() => {
      orbit.clear();
      orbit.stand("narrow-name", () => orbit.list<string>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "narrow-name", rows: ["a"], id: row => row,
        name: () => "定稿第三章：鸻鹬类 28 个物种页，逐页核对冬羽照片的日期、地点和潮位",
        after: () => orbit.createElement(orbit.StateMark, { state: "in-progress", words: "shown" }),
        facts: [{ id: "under", name: ["信息", "Facts"] as const, width: 168, end: true, draw: () => "1月2日周六截止" }],
        onOpen: () => {},
      }), "width:520px");
    });
    await screen.rest(80);
    const seen = await screen.run(() => {
      const row = document.querySelector<HTMLElement>("#narrow-name .orbit-list-line")!;
      const name = row.querySelector<HTMLElement>(".orbit-list-words")!, after = row.querySelector<HTMLElement>(".orbit-list-after")!, fact = row.querySelector<HTMLElement>(".orbit-list-cell")!;
      return {
        nameCut: name.scrollWidth > name.clientWidth + 1,
        afterWhole: after.scrollWidth <= after.clientWidth + 1 && Math.round(after.getBoundingClientRect().width) > 40,
        afterText: after.textContent?.trim(),
        factWhole: fact.scrollWidth <= fact.clientWidth + 1,
      };
    });
    assert.deepEqual(seen, { nameCut: true, afterWhole: true, afterText: "进行中", factWhole: true });
  } },
  { name: "a narrow discussion list keeps the count and time whole, and leaves equal space after the last words", async run({ screen }) {
    await screen.size(1100, 800, false);
    await screen.run(() => {
      const title = "黑腹滨鹬迁徙调查记录与照片核对".repeat(4);
      orbit.stand("discussions", () => orbit.list<number>({
        label: ["评论", "Comments"], empty: ["空", "Empty"], place: "discussion-proof",
        rows: [1, 2, 3, 4], id: String, name: row => "核对候鸟手册 " + row,
        group: () => "note", groups: [{ id: "note", name: [title, title] }],
        more: row => row === 2 ? "等冬羽照片" : null,
        facts: [
          { id: "replies", name: ["回复", "Replies"], width: 72, end: true, draw: () => "29 条回复" },
          { id: "last", name: ["最近", "Last"], width: 184, end: true, draw: () =>
            orbit.sentence(["{who}，{at}", "{who}, {at}"], {
              who: ["AlphainO 长江口海岸候鸟手册校对助手", "AlphainO Shorebird Handbook Editorial Assistant"],
              at: orbit.h(orbit.Time, { at: "2026-12-28T16:20:00+08:00" }),
            }) },
        ],
      }), "width:244px");
    });
    await screen.rest(80);
    const shape = await screen.run(() => {
      const host = document.querySelector("#discussions")!;
      const count = host.querySelector<HTMLElement>(".orbit-list-counts")!;
      const rows = [...host.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")];
      const gaps = rows.slice(1).map((row, i) => {
        const above = rows[i]!, end = above.querySelector(".orbit-list-more > *") ?? above.querySelector(".orbit-list-under")!;
        return Math.round(row.querySelector(".orbit-list-words")!.getBoundingClientRect().top - end.getBoundingClientRect().bottom);
      });
      const line = rows[0]!.querySelector<HTMLElement>(".orbit-list-under")!;
      const name = line.querySelector<HTMLElement>(".orbit-sentence-pattern-place")!;
      const time = line.querySelector("time")!.getBoundingClientRect();
      const replies = line.lastElementChild!;
      return {
        count: count.scrollWidth <= count.clientWidth + 1, gaps, oneLine: line.clientHeight < 28,
        cutsName: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === "ellipsis",
        whole: replies.scrollWidth <= replies.clientWidth + 1 && time.right <= replies.getBoundingClientRect().left + 1,
      };
    });
    assert.ok(shape.count && shape.oneLine && shape.cutsName && shape.whole && shape.gaps.length === 3 &&
      Math.max(...shape.gaps) - Math.min(...shape.gaps) <= 1, JSON.stringify(shape));
    await screen.move(await screen.at("#discussions .orbit-sentence-pattern-place"));
    await screen.rest(550);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent ?? ""), /手册校对助手|Editorial Assistant/);
  } },
  { name: "in a narrow list with actions a long end moves below the name, and a day still ends the first line", async run({ screen }) {
    await screen.size(1100, 800, false);
    await screen.run(() => {
      orbit.clear();
      type Row = { readonly id: string; readonly name: string; readonly end: string };
      const rows: readonly Row[] = [
        { id: "en", name: "Please check the budget before Friday", end: "Alexander Hoffmann, 25 minutes ago" },
        { id: "zh", name: "请在周五前核对预算", end: "尚未认识的人，刚刚" },
      ];
      const act = (id: string) => ({ id, icon: "trash-2", label: ["删除", "Delete"] as const, onPress: () => {} });
      const draw = (place: string, width: number, given: readonly Row[]) => orbit.stand(place, () => orbit.list<Row>({
        label: ["任务", "Tasks"], empty: ["空", "Empty"], place, rows: given, id: row => row.id, name: row => row.name,
        facts: [{ id: "when", name: ["时间", "When"] as const, width, end: true, draw: row => row.end }],
        actions: () => [act("a"), act("b")], onOpen: () => {},
      }), "width:245px");
      draw("narrow-end-a", 184, rows);
      draw("narrow-end-b", 104, [{ id: "day", name: "重画潮汐图", end: "1月4日周一" }]);
    });
    await screen.rest(80);
    const seen = await screen.run(() => {
      const parts = (place: string) => [...document.querySelectorAll<HTMLElement>(`#${place} .orbit-list-line`)].map(row => {
        const line = row.getBoundingClientRect(), words = row.querySelector<HTMLElement>(".orbit-list-words")!.getBoundingClientRect();
        const under = row.querySelector<HTMLElement>(".orbit-list-under"), end = row.querySelector<HTMLElement>(".orbit-list-fact[data-end]")!, box = end.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(end.lastChild!);
        const text = [...range.getClientRects()].filter(one => one.width > 0 && one.height > 0);
        return {
          id: row.dataset.id!, row: Math.round(line.width * 10) / 10, high: Math.round(line.height * 10) / 10, edge: Math.round(line.right),
          name: [Math.round(words.left), Math.round(words.top), Math.round(words.right), Math.round(words.bottom)] as const,
          end: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)] as const,
          lines: new Set(text.map(one => Math.round(one.top))).size, under: under !== null,
        };
      });
      return { a: parts("narrow-end-a"), b: parts("narrow-end-b") };
    });
    assert.equal(seen.a.length, 2, JSON.stringify(seen));
    for (const row of seen.a) {
      assert.ok(row.under && row.name[2] - row.name[0] > row.row / 2, `the name of ${row.id} has ${row.name[2] - row.name[0]} of ${row.row}: ${JSON.stringify(seen)}`);
      assert.ok(row.name[1] < row.end[1] && row.name[3] <= row.end[1] + 1, `the end of ${row.id} does not stand below the name: ${JSON.stringify(seen)}`);
      assert.ok(Math.abs(row.end[0] - row.name[0]) <= 1, `the end of ${row.id} does not begin below the first letter: ${JSON.stringify(seen)}`);
    }
    const day = seen.b[0]!;
    assert.ok(!day.under && day.lines === 1, `the day leaves its first line: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs(day.end[2] - day.edge) <= 1, `the day ends at ${day.end[2]}, the row at ${day.edge}: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs((day.end[1] + day.end[3]) / 2 - (day.name[1] + day.name[3]) / 2) <= 2, `the day stands on the name's line: ${JSON.stringify(seen)}`);
  } },
  { name: "a name stays whole before its path is cut, and in a narrow row a name and a name that waits keep six letters", async run({ screen }) {
    for (const width of [960, 520] as const) {
      await screen.size(1100, 800, false);
      await screen.run((width: number) => {
        const { createElement } = orbit, steps = [
          { id: "p", name: ["长江口海岸候鸟手册", "Spring bird guide"] as const },
          { id: "1", name: ["交付《长江口海岸候鸟手册》第一版给印厂", "Hand the first edition of the guide to the printer"] as const },
          { id: "2", name: ["定稿第三章：鸻鹬类 28 个物种页，逐页核对冬羽照片的日期、地点和潮位", "Finish chapter three: 28 species pages, checked one by one"] as const },
        ];
        orbit.clear();
        orbit.stand("path-name", () => orbit.list<string>({
          label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "path-name", rows: ["a", "w"], id: row => row,
          name: row => row === "a" ? "写勺嘴鹬的图注" : "定稿第三章：鸻鹬类 28 个物种页，逐页核对冬羽照片的日期、地点和潮位",
          after: row => row === "a" ? createElement(orbit.StateMark, { state: "in-progress", words: "shown" }) : createElement(orbit.StateMark, { state: "waiting", label: ["等“定稿第三章：鸻鹬类 28 个物种页，逐页核对冬羽照片的日期、地点和潮位”完成", "Waits for chapter three to be finished"] }),
          belongs: () => createElement(orbit.Path, { steps }),
          facts: [{ id: "due", name: ["截止日期", "Due"] as const, width: 168, end: true, draw: () => "1月2日周六截止" }],
          onOpen: () => {},
        }), `width:${width}px`);
      }, width);
      await screen.rest(80);
      const seen = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#path-name .orbit-list-line")].map(row => {
        const name = row.querySelector<HTMLElement>(".orbit-list-words")!, after = row.querySelector<HTMLElement>(".orbit-list-after")!, belongs = row.querySelector<HTMLElement>(".orbit-list-belongs")!;
        const size = parseFloat(getComputedStyle(name).fontSize);
        return { id: row.dataset.id!, nameEm: Math.round(name.getBoundingClientRect().width / size * 100) / 100, nameWhole: name.scrollWidth <= name.clientWidth + 1, afterWhole: after.scrollWidth <= after.clientWidth + 1, pathCut: belongs.scrollWidth > belongs.clientWidth + 1 };
      }));
      const named = seen.find(row => row.id === "a")!, waits = seen.find(row => row.id === "w")!;
      assert.ok(named.nameEm >= 6, `at ${width} px the name has ${named.nameEm}em: ${JSON.stringify(seen)}`);
      assert.ok(waits.nameEm >= 6, `at ${width} px the waiting row's name has ${waits.nameEm}em: ${JSON.stringify(seen)}`);
      assert.ok(named.afterWhole, `at ${width} px the state is cut: ${JSON.stringify(named)}`);
      if (width === 960) assert.deepEqual({ nameWhole: named.nameWhole, pathCut: named.pathCut }, { nameWhole: true, pathCut: true }, JSON.stringify(named));
    }
  } },
];
