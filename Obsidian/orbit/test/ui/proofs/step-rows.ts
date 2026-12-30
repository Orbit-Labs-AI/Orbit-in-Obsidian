import assert from "node:assert/strict";
import type { StepRow } from "../../../src/shared/graph/map.ts";
import type { Beside, Ties } from "../../../src/ui/causes.ts";
import { remains } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Task } from "../gallery/ugly.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
declare const held: {
  opened: string[];
  removed: Array<{ from: string; to: string; kind: string }>;
  chosen: ReturnType<Bench["state"]>;
  links: ReturnType<Bench["state"]>;
};

export const stepRowsProofs: readonly Proof[] = [
  { name: "a phone gives the task the width below its step, then the whole day and one line for the person", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.run(() => {
      const tasks: Task[] = [{ id: "a", title: "校对冬羽照片与潮位", status: "todo" }], chosen = orbit.state<string | null>(null);
      const fact = (text: string) => orbit.h(orbit.EditableWord, { name: [text, text], value: [text, text], change: { turn() {} } });
      orbit.stand("step-phone", () => orbit.stepRows<Task>({
        ...orbit.uglyEntries("step-phone", tasks), chosen, other: id => ({ name: id }), onOpen: () => {},
        steps: [{ step: 1, tasks: ["a"], side: "here", meets: false }],
        facts: [
          { id: "who", name: ["负责人", "Assignee"], width: 140, draw: () => fact("AlphainO 长江口海岸候鸟手册校对助手") },
          { id: "due", name: ["截止日期", "Due"], width: 120, end: true, draw: () => fact("逾期 1 天") },
        ],
      }), "width:318px;margin-inline:36px");
    });
    await screen.rest(60);
    const seen = await screen.run(() => {
      const box = (part: string) => document.querySelector<HTMLElement>("#step-phone .orbit-step-rows-" + part)!;
      const head = box("step-head").getBoundingClientRect(), item = box("item").getBoundingClientRect();
      const name = box("title").getBoundingClientRect(), who = box("fact").getBoundingClientRect();
      const day = box("fact:last-child"), when = day.getBoundingClientRect();
      return { below: item.top >= head.bottom, indent: name.left - head.left, width: name.width,
        high: item.height, people: who.height, end: who.right - item.right, day: when.left - name.left,
        whole: day.scrollWidth <= day.clientWidth + 1, gap: who.left - when.right, aligned: Math.abs(when.top - who.top) };
    });
    assert.ok(seen.below && seen.indent <= 25 && seen.width >= 290, JSON.stringify(seen));
    assert.ok(Math.abs(seen.high - 60) <= 4 && seen.people <= 22 && seen.end <= 1, JSON.stringify(seen));
    assert.ok(Math.abs(seen.day) <= 1 && seen.whole && seen.gap >= 8 && seen.aligned <= 1, JSON.stringify(seen));
  } },
  { name: "a phone keeps the project and source below a long task without narrowing its title", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.run(() => {
      const tasks: Task[] = [{ id: "print", title: "Confirm the printing schedule with the workshop in Nantong before the winter holidays begin", status: "todo" }];
      const chosen = orbit.state<string | null>(null);
      orbit.stand("paper", () => orbit.stepRows<Task>({
        ...orbit.uglyEntries("paper", tasks), chosen, other: id => ({ name: id }),
        steps: [{ step: 1, tasks: ["print"], side: "here", meets: false }],
        facts: [
          { id: "project", name: ["项目", "Project"], width: 120, draw: () => orbit.h(orbit.EditableWord, { name: ["项目", "Project"], value: ["Project Beta", "Project Beta"], change: { turn() {} } }) },
          { id: "files", name: ["笔记", "Note"], width: 120, draw: () => "Spec" },
        ],
      }), "width:334px");
    });
    await screen.rest(60);
    const seen = await screen.run(() => {
      const box = (part: string) => document.querySelector<HTMLElement>("#paper .orbit-step-rows-" + part)!;
      const item = box("item").getBoundingClientRect(), name = box("title").getBoundingClientRect();
      const project = box("fact").getBoundingClientRect(), note = box("fact:last-child").getBoundingClientRect();
      return { right: item.right - name.right, below: Math.min(project.top, note.top) - name.bottom,
        indent: project.left - name.left, gap: note.left - project.right, fits: note.right <= item.right + 1,
        words: box("facts").innerText.replace(/\s+/g, " ") };
    });
    assert.ok(Math.abs(seen.right) <= 1 && seen.below >= -1 && Math.abs(seen.indent) <= 1, JSON.stringify(seen));
    assert.ok(seen.gap > 0 && seen.fits && seen.words.includes("Project Beta") && seen.words.includes("Spec"), JSON.stringify(seen));
  } },
  {
    name: "ugly.json U-006..U-014 renders nine steps with U-015 beside step 2, side by side at 760 px and stacked without overflow at 360 px",
    async run({ screen }) {
      await screen.size(760, 900, false);
      await screen.run(() => {
        const data = orbit.ugly();
        const byId = new Map(data.tasks.map(t => [t.id, t]));
        const chosen = orbit.state<string | null>("U-006");
        const opened: string[] = [];
        Object.assign(window, { held: { opened, removed: [], chosen, links: orbit.state([]) } });
        const other = (id: string): Beside => ({ name: byId.get(id)?.title ?? id });
        const steps: readonly StepRow[] = [
          { step: 1, tasks: ["U-006"], side: "here", meets: false },
          { step: 2, tasks: ["U-007", "U-015"], side: "after", meets: false },
          { step: 3, tasks: ["U-008"], side: "after", meets: false },
          { step: 4, tasks: ["U-009"], side: "after", meets: false },
          { step: 5, tasks: ["U-010"], side: "after", meets: false },
          { step: 6, tasks: ["U-011"], side: "after", meets: false },
          { step: 7, tasks: ["U-012"], side: "after", meets: false },
          { step: 8, tasks: ["U-013"], side: "after", meets: false },
          { step: 9, tasks: ["U-014"], side: "after", meets: false },
        ];
        orbit.stand("way", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-way"),
          onOpen: (task, beside) => opened.push(`${task.id}${beside ? " beside" : ""}`),
          steps,
          other,
          chosen,
        }), "width:720px;padding:12px");
      });
      await screen.rest(60);
      const wide = await screen.run(() => {
        const stepEls = [...document.querySelectorAll<HTMLElement>("#way .orbit-step-rows-step")];
        const u7 = document.querySelector<HTMLElement>('#way [data-id="U-007"]')!.getBoundingClientRect();
        const u15 = document.querySelector<HTMLElement>('#way [data-id="U-015"]')!.getBoundingClientRect();
        const step2Head = stepEls[1]!.querySelector(".orbit-step-rows-step-head")!.textContent ?? "";
        return {
          count: stepEls.length,
          step2Parallel: step2Head.includes("可同时进行"),
          sideBySide: u15.left > u7.left + 100 && Math.abs(u15.top - u7.top) < 10,
          meetsCount: document.querySelectorAll("#way .orbit-step-rows-meets").length,
          u15Title: document.querySelector('#way [data-id="U-015"] .orbit-step-rows-open')!.textContent,
        };
      });
      assert.equal(wide.count, 9);
      assert.equal(wide.step2Parallel, true);
      assert.equal(wide.sideBySide, true);
      assert.equal(wide.meetsCount, 0);
      assert.ok(wide.u15Title!.includes("31 个鸻鹬类"));

      await screen.size(360, 800, true);
      await screen.run(() => {
        orbit.wear("default-light", "20");
        document.querySelector<HTMLElement>("#way")!.style.width = "360px";
      });
      await screen.rest(60);
      const narrow = await screen.run(() => {
        const box = document.querySelector<HTMLElement>("#way")!;
        const u7 = document.querySelector<HTMLElement>('#way [data-id="U-007"]')!.getBoundingClientRect();
        const u15 = document.querySelector<HTMLElement>('#way [data-id="U-015"]')!.getBoundingClientRect();
        const openEl = document.querySelector<HTMLElement>('#way [data-id="U-015"] .orbit-step-rows-open')!;
        const range = document.createRange();
        range.selectNodeContents(openEl);
        const lineTops = new Set([...range.getClientRects()].filter(r => r.width > 1).map(r => Math.round(r.top / 4)));
        return {
          step: box.querySelector('[data-step="2"] .orbit-step-rows-number')!.textContent,
          overflow: box.scrollWidth > box.clientWidth + 1,
          stacked: u15.top >= u7.bottom - 1,
          u15Lines: lineTops.size,
          clipped: openEl.scrollWidth > openEl.clientWidth + 1 || openEl.scrollHeight > openEl.clientHeight + 1,
        };
      });
      assert.equal(narrow.overflow, false);
      assert.equal(narrow.step, "第 2 步");
      assert.equal(narrow.stacked, true);
      assert.ok(narrow.u15Lines >= 2, `expected >= 2 wrapped lines at 360px/20px, got ${narrow.u15Lines}`);
      assert.equal(narrow.clipped, false, JSON.stringify(narrow));
    },
  },
  {
    name: "adjacent one-digit editable step facts have separate 44 px touch targets",
    async run({ screen }) {
      await screen.size(375, 800, true);
      await screen.run(() => {
        const chosen = orbit.state<string | null>("U-006");
        orbit.stand("short-facts", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("short-facts"),
          steps: [{ step: 1, tasks: ["U-006"], side: "here", meets: false }],
          other: id => ({ name: id }), chosen,
          facts: ["1", "2"].map(id => ({
            id, name: [id, id], width: 44,
            draw: () => orbit.h(orbit.EditableWord, { name: [id, id], value: [id, id], change: { turn() {} } }),
          })),
        }), "width:100%");
      });
      await screen.rest();
      const boxes = await screen.run(() => [...document.querySelectorAll("#short-facts .orbit-step-rows-fact > .orbit-editable-word")].map(el => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      }));
      assert.equal(boxes.length, 2);
      assert.ok(boxes.every(box => box.width >= 44 && box.height >= 44), JSON.stringify(boxes));
      assert.ok(boxes[0]!.right <= boxes[1]!.left || boxes[0]!.bottom <= boxes[1]!.top);
    },
  },
  {
    name: "diamonds announce where two, three, or more siblings meet in both languages",
    async run({ screen }) {
      await screen.size(760, 800, false);
      await screen.run(() => {
        const chosen = orbit.state<string | null>("end");
        const tasks: Task[] = [
          { id: "r", title: "Root task", status: "in-progress" },
          { id: "a", title: "Branch A", status: "todo" },
          { id: "b", title: "Branch B", status: "todo" },
          { id: "c", title: "Branch C", status: "todo" },
          { id: "d", title: "Branch D", status: "todo" },
          { id: "end", title: "Join four", status: "backlog" },
        ];
        const steps: readonly StepRow[] = [
          { step: 1, tasks: ["r"], side: "before", meets: false },
          { step: 2, tasks: ["a", "b"], side: "before", meets: true },
          { step: 3, tasks: ["a", "b", "c"], side: "before", meets: true },
          { step: 4, tasks: ["a", "b", "c", "d"], side: "before", meets: true },
          { step: 5, tasks: ["end"], side: "here", meets: false },
        ];
        orbit.stand("diamond", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-diamond", tasks),
          steps,
          other: id => ({ name: id }),
          chosen,
        }), "width:700px");
      });
      await screen.rest(60);
      const zh = await screen.run(() => [...document.querySelectorAll("#diamond .orbit-step-rows-meets-words")].map(el => el.textContent));
      assert.deepEqual(zh, ["这两项都要先完成", "这三项都要先完成", "这 4 项都要先完成"]);
      await screen.run(() => orbit.speak("en"));
      await screen.rest(60);
      const en = await screen.run(() => [...document.querySelectorAll("#diamond .orbit-step-rows-meets-words")].map(el => el.textContent));
      assert.deepEqual(en, ["Both have to be finished first", "All three have to be finished first", "All 4 have to be finished first"]);
    },
  },
  {
    name: "more than four siblings fold behind 19 more and expand on press",
    async run({ screen }) {
      await screen.size(760, 900, false);
      await screen.run(() => {
        const chosen = orbit.state<string | null>(null);
        const tasks: Task[] = [
          { id: "root", title: "Start", status: "in-progress" },
          ...Array.from({ length: 23 }, (_, i): Task => ({ id: `s-${i + 1}`, title: `Sibling task ${i + 1}`, status: "todo" })),
        ];
        const steps: readonly StepRow[] = [
          { step: 1, tasks: ["root"], side: "here", meets: false },
          { step: 2, tasks: tasks.slice(1).map(t => t.id), side: "after", meets: false },
        ];
        orbit.stand("many", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-many", tasks),
          steps,
          other: id => ({ name: id }),
          chosen,
        }), "width:700px");
      });
      await screen.rest(60);
      const foldedZh = await screen.run(() => ({
        visible: document.querySelectorAll('#many [data-step="2"] .orbit-step-rows-item').length,
        button: document.querySelector('#many [data-step="2"] .orbit-step-rows-overflow button')?.textContent ?? "",
      }));
      assert.deepEqual(foldedZh, { visible: 4, button: "还有 19 项" });

      await screen.run(() => orbit.speak("en"));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector('#many [data-step="2"] .orbit-step-rows-overflow button')?.textContent), "19 more");

      await screen.click(await screen.at('#many [data-step="2"] .orbit-step-rows-overflow button'));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelectorAll('#many [data-step="2"] .orbit-step-rows-item').length), 23);

      await screen.click(await screen.at('#many [data-step="2"] .orbit-step-rows-overflow button'));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelectorAll('#many [data-step="2"] .orbit-step-rows-item').length), 4);
    },
  },
  {
    name: "pressing a name opens the task, pressing the row chooses, keyboard walks rows, and beside items open",
    async run({ screen }) {
      await screen.size(760, 800, false);
      await screen.run(() => {
        const data = orbit.ugly();
        const byId = new Map(data.tasks.map(t => [t.id, t]));
        const chosen = orbit.state<string | null>(null);
        const opened: string[] = [];
        Object.assign(window, { held: { opened, removed: [], chosen, links: orbit.state([]) } });
        const other = (id: string): Beside => {
          const found = byId.get(id);
          return found
            ? { name: found.title, sign: orbit.createElement(orbit.StateMark, { state: found.status, words: "none" }), onOpen: beside => opened.push(`beside:${id}${beside ? " beside" : ""}`) }
            : { name: `External ${id}`, onOpen: beside => opened.push(`beside:${id}${beside ? " beside" : ""}`) };
        };
        const steps: readonly StepRow[] = [
          { step: 1, tasks: ["U-090"], side: "before", meets: false },
          { step: 2, tasks: ["U-091", "external-dec"], side: "before", meets: true },
          { step: 3, tasks: ["U-093"], side: "here", meets: false },
        ];
        orbit.stand("interact", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-interact"),
          onOpen: (task, beside) => opened.push(`${task.id}${beside ? " beside" : ""}`),
          steps,
          other,
          chosen,
        }), "width:700px");
      });
      await screen.rest(60);

      const rowSpot = await screen.run(() => {
        const item = document.querySelector<HTMLElement>('#interact [data-id="U-091"]')!;
        const rect = item.getBoundingClientRect();
        return { x: rect.right - 8, y: rect.bottom - 8 };
      });
      await screen.click(rowSpot);
      await screen.rest(30);
      assert.deepEqual(await screen.run(() => ({
        chosen: held.chosen.value,
        opened: [...held.opened],
        marked: document.querySelector('#interact [data-id="U-091"]')?.hasAttribute("data-chosen"),
      })), {
        chosen: "U-091",
        opened: [],
        marked: true,
      });

      await screen.click(await screen.at('#interact [data-id="U-093"] .orbit-step-rows-open'));
      await screen.rest(30);
      assert.deepEqual(await screen.run(() => [...held.opened]), ["U-093"]);

      await screen.click(await screen.at('#interact [data-id="external-dec"] .orbit-step-rows-open'));
      await screen.rest(30);
      assert.deepEqual(await screen.run(() => [...held.opened]), ["U-093", "beside:external-dec"]);

      await screen.run(() => document.querySelector<HTMLElement>('#interact [data-id="U-090"]')!.focus());
      await screen.key("ArrowDown");
      await screen.rest(20);
      assert.equal(await screen.run(() => (document.activeElement as HTMLElement)?.dataset.id), "U-091");
      await screen.key(" ");
      await screen.rest(20);
      assert.equal(await screen.run(() => held.chosen.value), null);
      await screen.key("End");
      await screen.rest(20);
      assert.equal(await screen.run(() => (document.activeElement as HTMLElement)?.dataset.id), "U-093");
      await screen.key("Enter");
      await screen.rest(20);
      assert.deepEqual(await screen.run(() => [...held.opened]), ["U-093", "beside:external-dec", "U-093"]);
      await screen.key(" ");
      await screen.rest(20);
      assert.equal(await screen.run(() => held.chosen.value), "U-093");
      await screen.key("Escape");
      await screen.rest(20);
      assert.equal(await screen.run(() => held.chosen.value), null);
    },
  },
  {
    name: "with ties, Wait for opens choose(id) at the chosen task and No longer wait removes direct causes only",
    async run({ screen }) {
      await screen.size(760, 800, false);
      await screen.run(() => {
        const data = orbit.ugly();
        const byId = new Map(data.tasks.map(t => [t.id, t]));
        const chosen = orbit.state<string | null>("U-093");
        const links = orbit.state<readonly { readonly from: string; readonly to: string }[]>([
          { from: "U-090", to: "U-091" },
          { from: "U-090", to: "U-092" },
          { from: "U-091", to: "U-093" },
          { from: "U-092", to: "U-093" },
        ]);
        const removed: Array<{ from: string; to: string; kind: string }> = [];
        Object.assign(window, { held: { opened: [], removed, chosen, links } });
        const other = (id: string): Beside => ({ name: byId.get(id)?.title ?? id });
        const ties: Ties = {
          kinds: [{ kind: "blocks", label: ["先完成它", "Finish this first"], icon: "arrow-right" }],
          may: () => true,
          mayRemove: tie => links.value.some(e => e.from === tie.from && e.to === tie.to)
            ? true
            : ["没有这条关系", "No such link"],
          choose: to => orbit.menu(() => ["U-006", "U-090"].map(id => ({
            id: `pick-${id}`,
            label: [byId.get(id)!.title, byId.get(id)!.title] as const,
            onPress: () => {
              links.value = [...links.peek(), { from: id, to }];
            },
          })), { label: ["选择前置", "Choose prerequisite"] }),
          draw: async () => true,
          remove: async tie => {
            removed.push(tie);
            links.value = links.peek().filter(e => !(e.from === tie.from && e.to === tie.to));
            return true;
          },
        };
        const steps: readonly StepRow[] = [
          { step: 1, tasks: ["U-090"], side: "before", meets: false },
          { step: 2, tasks: ["U-091", "U-092"], side: "before", meets: true },
          { step: 3, tasks: ["U-093"], side: "here", meets: false },
        ];
        orbit.stand("ties", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-ties"),
          steps,
          other,
          chosen,
          ties,
        }), "width:700px;padding:12px");
      });
      await screen.rest(60);

      const buttons = await screen.run(() => ({
        u90: [...document.querySelectorAll('#ties [data-id="U-090"] .orbit-step-rows-ties button')].map(b => b.textContent),
        u91: [...document.querySelectorAll('#ties [data-id="U-091"] .orbit-step-rows-ties button')].map(b => b.textContent),
        u92: [...document.querySelectorAll('#ties [data-id="U-092"] .orbit-step-rows-ties button')].map(b => b.textContent),
        u93: [...document.querySelectorAll('#ties [data-id="U-093"] .orbit-step-rows-ties button')].map(b => b.textContent),
      }));
      assert.deepEqual(buttons, { u90: [], u91: ["不再等待"], u92: ["不再等待"], u93: ["等待…"] });

      await screen.click(await screen.at('#ties [data-id="U-093"] .orbit-step-rows-ties button'));
      await screen.rest(50);
      assert.equal(await screen.run(() => document.querySelector('.orbit-layer[data-kind="menu"]') !== null), true);
      await screen.key("Escape");
      await screen.rest(100);

      await screen.click(await screen.at('#ties [data-id="U-091"] .orbit-step-rows-ties button'));
      await screen.rest(60);
      assert.deepEqual(await screen.run(() => ({
        chosen: held.chosen.value,
        removed: [...held.removed],
        u91Buttons: document.querySelectorAll('#ties [data-id="U-091"] .orbit-step-rows-ties button').length,
      })), {
        chosen: "U-093",
        removed: [{ kind: "blocks", from: "U-091", to: "U-093" }],
        u91Buttons: 0,
      });
    },
  },
  {
    name: "a loop renders no rows and announces its empty explanation, while each populated row announces step, state, and causes to screen readers",
    async run({ screen }) {
      await screen.size(760, 800, false);
      await screen.run(() => {
        const chosen = orbit.state<string | null>(null);
        orbit.stand("loop-empty", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-loop", []),
          steps: [],
          other: id => ({ name: id }),
          chosen,
          empty: ["存在循环，无法排成步骤。", "Loop detected; no step rows."],
        }), "width:500px");
        const steps: readonly StepRow[] = [
          { step: 1, tasks: ["U-090"], side: "before", meets: false },
          { step: 2, tasks: ["U-091", "U-092"], side: "before", meets: true },
          { step: 3, tasks: ["U-093"], side: "here", meets: false },
        ];
        orbit.stand("sr-a11y", () => orbit.stepRows<Task>({
          ...orbit.uglyEntries("sr-a11y"),
          steps,
          other: id => ({ name: id }),
          chosen,
        }), "width:600px");
      });
      await screen.rest(60);
      const readDesc = () => screen.run(() => {
        const loopEmpty = {
          rows: document.querySelectorAll("#loop-empty .orbit-step-rows-step").length,
          status: document.querySelector('#loop-empty [role="status"]')?.textContent ?? "",
        };
        const items = ["U-090", "U-091", "U-093"].map(id => {
          const el = document.querySelector<HTMLElement>(`#sr-a11y [data-id="${id}"]`)!;
          const labelId = el.getAttribute("aria-labelledby")!;
          const descId = el.getAttribute("aria-describedby")!;
          return {
            id,
            label: document.getElementById(labelId)?.textContent ?? "",
            desc: document.getElementById(descId)?.textContent ?? "",
          };
        });
        return { loopEmpty, items };
      });

      const zh = await readDesc();
      assert.deepEqual(zh.loopEmpty, { rows: 0, status: "存在循环，无法排成步骤。" });
      assert.ok(zh.items[0]!.desc.includes("第 1 步") && zh.items[0]!.desc.includes("进行中") && zh.items[0]!.desc.includes("现在可以开始"), zh.items[0]!.desc);
      assert.ok(zh.items[1]!.desc.includes("第 2 步") && zh.items[1]!.desc.includes("待处理") && zh.items[1]!.desc.includes("等第 1 步"), zh.items[1]!.desc);
      assert.ok(zh.items[2]!.desc.includes("第 3 步") && zh.items[2]!.desc.includes("待规划") && zh.items[2]!.desc.includes("等第 2 步全部完成"), zh.items[2]!.desc);

      await screen.run(() => orbit.speak("en"));
      await screen.rest(50);
      const en = await readDesc();
      assert.equal(en.loopEmpty.status, "Loop detected; no step rows.");
      assert.ok(en.items[0]!.desc.includes("Step 1") && en.items[0]!.desc.includes("In progress") && en.items[0]!.desc.includes("Can start now"), en.items[0]!.desc);
      assert.ok(en.items[2]!.desc.includes("Step 3") && en.items[2]!.desc.includes("Backlog") && en.items[2]!.desc.includes("Waits for all of step 2"), en.items[2]!.desc);
    },
  },
  {
    name: "every stock example holds at 360, 520 and 760 px, font 16 and 20, both languages, light and dark, with 44 px touch targets and no leaks",
    async run({ screen }) {
      const matrix = [
        [360, true],
        [520, false],
        [760, false],
      ] as const;
      for (const [width, touch] of matrix) {
        await screen.size(width, 900, touch);
        const result = await screen.run(async (width: number, touch: boolean) => {
          const entry = orbit.stock.find(one => one.declaration.id === "step-rows")!;
          const inner = width - 24;
          const mounted = orbit.stand("matrix", () => entry.examples.map((example, idx) =>
            orbit.createElement("div", { key: idx, class: "orbit", "data-example": idx },
              orbit.createElement(orbit.component({ id: `sr-ex-${idx}`, name: ["例", "Ex"], purpose: ["例", "Ex"], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => () => example.draw(ui.ground, ui.life)), {}))
          ), `width:${inner}px;margin:0 12px`);
          const box = document.querySelector<HTMLElement>("#matrix")!;
          const wrong: string[] = [];
          for (const language of ["zh", "en"] as const) {
            orbit.speak(language);
            for (const size of ["16", "20"] as const) {
              for (const theme of ["default-light", "default-dark"] as const) {
                orbit.wear(theme, size);
                await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
                if (box.scrollWidth > box.clientWidth + 1) wrong.push(`${width}/${size}/${language}/${theme}: horizontal overflow ${box.scrollWidth} > ${box.clientWidth}`);
                const edge = box.getBoundingClientRect();
                const page = getComputedStyle(document.body).getPropertyValue("--background-primary");
                const found = orbit.faults(box, { edge: { left: edge.left - 12, right: edge.right + 12 }, page });
                for (const issue of found.wrong) wrong.push(`${width}/${size}/${language}/${theme}: ${issue}`);
                if (touch) {
                  for (const target of box.querySelectorAll<HTMLElement>(".orbit-step-rows-item, .orbit-step-rows button")) {
                    const h = target.getBoundingClientRect().height;
                    if (h > 0 && h < 43.5) wrong.push(`${width}/${size}/${language}/${theme}: small touch target ${Math.round(h)}px ${target.className}`);
                  }
                }
              }
            }
          }
          orbit.speak("zh");
          orbit.wear("default-light", "16");
          mounted.end();
          box.remove();
          return wrong.slice(0, 12);
        }, width, touch);
        assert.deepEqual(result, [], `matrix failures at ${width}px`);
      }

      const leaked = await remains(screen, async () => {
        await screen.run(() => {
          const chosen = orbit.state<string | null>("U-093");
          const steps: readonly StepRow[] = [
            { step: 1, tasks: ["U-090"], side: "before", meets: false },
            { step: 2, tasks: ["U-091", "U-092"], side: "before", meets: true },
            { step: 3, tasks: ["U-093"], side: "here", meets: false },
          ];
          orbit.stand("leak", () => orbit.stepRows<Task>({
            ...orbit.uglyEntries("sr-leak"),
            steps,
            other: id => ({ name: id }),
            chosen,
          }), "width:400px");
          orbit.clear();
        });
      }, 24);
      assert.deepEqual(leaked, []);
    },
  },
  { name: "on a finger a step row with its day is one line of 60 px, the day beside the name and still a 44 px target", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.run(() => {
      orbit.clear();
      const tasks: Task[] = [{ id: "t1", title: "向印厂要纸样", status: "todo" }], chosen = orbit.state<string | null>("t1");
      orbit.stand("day", () => orbit.stepRows<Task>({
        ...orbit.uglyEntries("sr-day", tasks),
        chosen, other: id => ({ name: id }), onOpen: () => {},
        steps: [{ step: 1, tasks: ["t1"], side: "here", meets: false }],
        facts: [{ id: "due", name: ["截止", "Due"], width: 90, draw: () => orbit.h(orbit.EditableWord, { name: ["截止", "Due"], value: ["今天", "Today"], change: { turn() {} } }) }],
      }), "width:358px");
    });
    await screen.rest(80);
    const seen = await screen.run(() => {
      const stand = document.querySelector<HTMLElement>("#day"), item = stand?.querySelector<HTMLElement>(".orbit-step-rows-item");
      if (!stand || !item) return { missing: (stand ?? document.body).innerHTML.slice(0, 500) };
      const box = item.getBoundingClientRect();
      const name = item.querySelector<HTMLElement>(".orbit-step-rows-open")!.getBoundingClientRect();
      const fact = item.querySelector<HTMLElement>(".orbit-step-rows-fact .orbit-editable-word")!.getBoundingClientRect();
      return { high: Math.round(box.height), sameLine: Math.abs((name.top + name.height / 2) - (fact.top + fact.height / 2)) < 8 && fact.left >= name.right - 1, target: fact.width >= 44 && fact.height >= 44 };
    });
    if ("missing" in seen) throw new Error(seen.missing);
    assert.ok(Math.abs(seen.high - 60) <= 4, JSON.stringify(seen));
    assert.deepEqual({ sameLine: seen.sameLine, target: seen.target }, { sameLine: true, target: true }, JSON.stringify(seen));
  } },
];
