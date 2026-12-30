import assert from "node:assert/strict";
import { remains } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";
import type { Day, Line, ScheduleItem, ScheduleMove, ScheduleMoveOutcome } from "../../../src/ui/index.ts";

declare const orbit: Bench;

type HeldSchedule = {
  items: { value: readonly ScheduleItem[]; peek(): readonly ScheduleItem[] };
  today: { value: Day };
  weekStart: { value: 1 | 7 };
  showHolidays: { value: boolean };
  solo: { value: boolean };
  moves: { id: string; kind: string; to: Day; deltaDays: number; start?: Day | undefined; due?: Day | undefined; trusted: boolean }[];
  opens: { id: string; trusted: boolean; beside: boolean }[];
  adds: { day: Day; trusted: boolean }[];
  ranges: string[];
  overflow: { peek(): readonly Line[] };
  allowMove: boolean;
  setItems(next: readonly ScheduleItem[]): void;
};
declare const heldSched: HeldSchedule;

const mountSample = (opts: {
  mode?: "month" | "week" | "timeline";
  style?: string;
  weekStart?: 1 | 7;
  holidays?: boolean;
  solo?: boolean;
  useUgly?: boolean;
  stress?: boolean;
  allowMove?: boolean;
  place?: string;
} = {}) => {
  orbit.clear();
  const { mode = "month", style = "width:1060px;padding:16px", weekStart = 1, holidays = true, solo = false, useUgly = false, stress = false, allowMove = true, place } = opts;
  let initial: readonly ScheduleItem[];
  let groups: readonly { readonly id: string; readonly name: readonly [string, string] }[] | undefined;
  let startToday: Day = "2026-12-29";

  if (useUgly) {
    const u = orbit.uglySchedule();
    initial = u.items;
    groups = u.groups;
    startToday = u.today;
  } else if (stress) {
    const generated: ScheduleItem[] = [];
    for (let d = 0; d < 31; d += 1) {
      const day = `2027-01-${String(d + 1).padStart(2, "0")}`;
      for (let i = 0; i < 40; i += 1) {
        generated.push({ id: `s-${d}-${i}`, title: `条目 ${d + 1}-${i + 1}`, due: day, state: i % 5 === 0 ? "done" : "todo" });
      }
    }
    generated.push({ id: "span3", title: "跨季度长期调查", start: "2026-11-15", due: "2027-02-20", state: "in-progress" });
    initial = generated;
    startToday = "2027-01-15";
  } else {
    groups = [{ id: "guide", name: ["候鸟手册", "Guide"] }, { id: "tidelog", name: ["TideLog", "TideLog"] }];
    initial = [
      { id: "late1", title: "逾期环志核对", due: "2026-12-26", state: "in-progress", group: "guide", owner: { name: "周牧远", kind: "person" } },
      { id: "t1", title: "整理观测数据", start: "2026-12-29", due: "2027-01-01", state: "in-progress", group: "guide", owner: { name: "林澈", kind: "me" } },
      { id: "t2", title: "跨年三季度大项", start: "2026-11-15", due: "2027-02-20", state: "in-progress", group: "guide" },
      { id: "t3", title: "前置冲突任务", start: "2026-12-31", due: "2027-01-03", dependsOn: ["t1"], state: "todo", group: "tidelog", owner: { name: "AlphainO", kind: "agent" } },
      { id: "t4", title: "当天任务二", due: "2026-12-29", time: "09:00", state: "todo", group: "tidelog" },
      { id: "t5", title: "当天任务三", due: "2026-12-29", state: "todo", group: "tidelog", owner: { name: "周牧远", kind: "person" } },
      { id: "t6", title: "当天任务四（折叠在更多里）", due: "2026-12-29", state: "todo", group: "tidelog" },
      { id: "lock1", title: "已锁定里程碑", due: "2026-12-30", state: "todo", group: "guide", locked: ["无权限修改此日程", "No permission to reschedule"] },
      { id: "u1", title: "未排期的后续整理", day: null, state: "backlog", group: "guide" },
    ];
  }

  const items = orbit.state<readonly ScheduleItem[]>(initial);
  const today = orbit.state<Day>(startToday);
  const ws = orbit.state<1 | 7>(weekStart);
  const showHolidays = orbit.state<boolean>(holidays);
  const soloState = orbit.state<boolean>(solo);
  const moves: HeldSchedule["moves"] = [];
  const opens: HeldSchedule["opens"] = [];
  const adds: HeldSchedule["adds"] = [];
  const ranges: string[] = [];
  const overflow = orbit.state<readonly Line[]>([]);
  const stateObj: HeldSchedule = {
    items, today, weekStart: ws, showHolidays, solo: soloState, moves, opens, adds, ranges, overflow, allowMove,
    setItems(next) { items.value = next; },
  };

  orbit.stand("sched", () => orbit.h(orbit.Schedule, {
    label: ["日程", "Schedule"],
    place: place ?? `proof-${mode}-${Date.now()}`,
    items: items.value,
    groups,
    today: today.value,
    initialMode: mode, overflow,
    weekStart: ws.value,
    mark: showHolidays.value ? (day => orbit.CN_HOLIDAYS[day]) : undefined,
    solo: soloState.value,
    onRange: (from, to) => { ranges.push(`${from}..${to}`); },
    onOpen: (item, event, beside) => { opens.push({ id: item.id, trusted: Boolean(event?.isTrusted), beside }); },
    onAdd: (day, event) => { adds.push({ day, trusted: Boolean(event?.isTrusted) }); },
    canMove: (item, change) => {
      if (!stateObj.allowMove) return ["当前处于只读模式", "Read-only mode"];
      if (item.id === "t4" && change.to === "2026-12-31") return ["除夕封版不可移入", "Frozen day"];
      return true;
    },
    onMove: (item: ScheduleItem, change: ScheduleMove, event: Event): ScheduleMoveOutcome => {
      moves.push({ id: item.id, kind: change.kind, to: change.to, deltaDays: change.deltaDays, start: change.start, due: change.due, trusted: Boolean(event?.isTrusted) });
      if (!stateObj.allowMove) return ["后端拒绝改期", "Server refused move"];
      const prev = items.peek();
      items.value = prev.map(one => one.id !== item.id ? one : {
        ...one,
        ...(change.kind === "schedule" ? { due: change.due, at: change.at, day: undefined } : {}),
        ...(change.start !== undefined ? { start: change.start } : {}),
        ...(change.due !== undefined ? { due: change.due, day: undefined } : {}),
        ...(change.at !== undefined ? { at: change.at } : {}),
      });
      return { ok: true, undo: () => { items.value = prev; } };
    },
  }), style);
  Object.assign(window, { heldSched: stateObj });
};

export const schedule: readonly Proof[] = [
  {
    name: "a long week keeps its controls on one line, a square today and three title lines over one parent",
    async run({ screen }) {
      await screen.size(768, 1024, true);
      await screen.run(mountSample, { mode: "week", style: "width:584px" });
      await screen.run(() => {
        orbit.settings.language.value = "en";
        const under = "Alexander Hoffmann-Lindqvist › AlphainO 长江口海岸候鸟手册校对助手 › Winter bird survey";
        heldSched.setItems([
          { id: "word", title: "Pneumonoultramicroscopicsilicovolcanoconiosis", due: "2026-12-28", under },
          { id: "task", title: "Check the scale and dates on all 36 drawings with the editors", due: "2027-01-01", under },
        ]);
      });
      await screen.rest(80);
      const week = await screen.run(() => {
        const box = (selector: string) => document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
        const today = box(".orbit-schedule-day-btn[data-today] .orbit-schedule-day-num");
        const toolbar = document.querySelector<HTMLElement>(".orbit-schedule-toolbar")!;
        return {
          row: Math.abs(box(".orbit-schedule-controls").y - box(".orbit-schedule-nav").y),
          spill: toolbar.scrollWidth - toolbar.clientWidth,
          square: Math.abs(today.width - today.height),
          tasks: [...document.querySelectorAll<HTMLElement>(".orbit-schedule-chip")].map(chip => {
            const title = chip.querySelector<HTMLElement>(".orbit-schedule-chip-title")!, under = chip.querySelector<HTMLElement>(".orbit-schedule-under")!;
            const lines = (el: HTMLElement) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
            return [lines(title), lines(under), Math.round(title.getBoundingClientRect().left - under.getBoundingClientRect().left), getComputedStyle(under).textOverflow, under.scrollWidth > under.clientWidth];
          }),
        };
      });
      assert.deepEqual(week.tasks, [[3, 1, 0, "ellipsis", true], [3, 1, 0, "ellipsis", true]]);
      assert.ok(week.row <= 2 && week.spill <= 1 && week.square <= 1, JSON.stringify(week));
    },
  },
  {
    name: "schedule renders ugly.json real tasks with overdue first, undated disclosure, +N more popover movable, and onRange",
    async run({ screen }) {
      await screen.run(mountSample, { useUgly: true, mode: "month", place: "proof-overdue-persist" });
      await screen.rest(80);
      const summary = await screen.run(() => {
        const chip = document.querySelector(".orbit-schedule-toolbar .orbit-filter-chip"), grid = document.querySelector(".orbit-schedule-grid");
        return {
          overdueSays: chip?.querySelector(".orbit-filter-chip-words")?.textContent ?? null,
          overdueCount: Number(chip?.querySelector(".orbit-filter-chip-count")?.textContent ?? 0),
          chipBeforeGrid: Boolean(chip && grid && (chip.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING)),
          overduePressed: chip?.getAttribute("aria-pressed"),
          overdueShown: document.querySelectorAll(".orbit-schedule-overdue .orbit-schedule-agenda-item").length,
          hasFootLine: Boolean(document.querySelector(".orbit-foot-line")),
          undatedCollapsed: document.querySelector(".orbit-schedule-undated .orbit-disclosure-word")?.getAttribute("aria-expanded"),
          ranges: heldSched.ranges.length,
          hasGrid: document.querySelectorAll(".orbit-schedule-cell").length >= 28,
        };
      });
      assert.equal(summary.overdueSays, "逾期");
      assert.ok(summary.overdueCount > 0);
      assert.equal(summary.chipBeforeGrid, true);
      assert.equal(summary.overduePressed, "false");
      assert.equal(summary.overdueShown, 0);
      assert.equal(summary.hasFootLine, false);
      assert.equal(summary.undatedCollapsed, "false");
      assert.ok(summary.ranges >= 1);
      assert.equal(summary.hasGrid, true);

      await screen.click(await screen.at(".orbit-schedule-toolbar .orbit-filter-chip"));
      await screen.rest(60);
      assert.ok(await screen.run(() => document.querySelectorAll(".orbit-schedule-overdue .orbit-schedule-agenda-item").length > 0));
      await screen.run(mountSample, { useUgly: true, mode: "month", place: "proof-overdue-persist" });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector(".orbit-schedule-toolbar .orbit-filter-chip")?.getAttribute("aria-pressed")), "true");
      await screen.click(await screen.at(".orbit-schedule-toolbar .orbit-filter-chip"));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector(".orbit-schedule-toolbar .orbit-filter-chip")?.getAttribute("aria-pressed")), "false");

      await screen.click(await screen.at(".orbit-schedule-undated .orbit-disclosure-word"));
      await screen.rest(60);
      const undatedOpenCount = await screen.run(() => document.querySelectorAll(".orbit-schedule-undated .orbit-schedule-agenda-item").length);
      assert.ok(undatedOpenCount > 0, "undated disclosure should open and show undated tasks");

      await screen.run(mountSample, { mode: "month" });
      await screen.rest(60);
      await screen.click(await screen.at('.orbit-schedule-cell[data-day="2026-12-29"] .orbit-schedule-more-btn'));
      await screen.rest(60);
      const popCount = await screen.run(() => document.querySelectorAll(".orbit-layer .orbit-schedule-day-pop .orbit-schedule-agenda-item").length);
      assert.ok(popCount >= 4, "day popover should show all items on the overflowing day");
      await screen.click(await screen.at('.orbit-layer .orbit-schedule-day-pop [data-schedule-item="t6"] .orbit-unfolding-action'));
      await screen.rest(60);
      await screen.click(await screen.at('.orbit-layer [data-line="reschedule"]'));
      await screen.rest(80);
      await screen.click(await screen.at('.orbit-date-field-slip-day[data-day="2027-01-02"]'));
      await screen.rest(80);
      assert.equal(await screen.run(() => heldSched.moves.at(-1)?.id), "t6");
      assert.equal(await screen.run(() => heldSched.moves.at(-1)?.to), "2027-01-02");
      assert.equal(await screen.run(() => heldSched.moves.at(-1)?.trusted), true);
    },
  },
  {
    name: "schedule handles 31 days with 40 entries each, 3-month span, midnight rollover, turn of year, Sunday vs Monday, and holidays toggle",
    async run({ screen }) {
      await screen.run(mountSample, { stress: true, mode: "month" });
      await screen.rest(80);
      const stressState = await screen.run(() => {
        const jan1 = document.querySelector('.orbit-schedule-cell[data-day="2027-01-01"]')!;
        const jan31 = document.querySelector('.orbit-schedule-cell[data-day="2027-01-31"]')!;
        const spanBars = document.querySelectorAll('.orbit-schedule-span-bar[data-schedule-item="span3"]').length;
        const weekRows = document.querySelectorAll(".orbit-schedule-week-row").length;
        const spanInCells = document.querySelectorAll('.orbit-schedule-cell [data-schedule-item="span3"]').length;
        return {
          jan1Chips: jan1.querySelectorAll(".orbit-schedule-chip").length,
          jan1More: jan1.querySelector(".orbit-schedule-more-btn")?.textContent,
          jan31More: jan31.querySelector(".orbit-schedule-more-btn")?.textContent,
          spanBars,
          weekRows,
          spanInCells,
          firstHeaderMon: document.querySelector(".orbit-schedule-wd")?.textContent,
        };
      });
      assert.equal(stressState.jan1Chips, 2);
      assert.equal(stressState.spanBars, stressState.weekRows);
      assert.equal(stressState.spanInCells, 0);
      assert.equal(stressState.jan1More, "+38 项");
      assert.equal(stressState.jan31More, "+38 项");
      assert.equal(stressState.firstHeaderMon, "一");

      await screen.run(() => { heldSched.weekStart.value = 7; });
      await screen.rest(50);
      assert.equal(await screen.run(() => document.querySelector(".orbit-schedule-wd")?.textContent), "日");

      await screen.run(() => { heldSched.today.value = "2026-10-05"; });
      await screen.rest(50);
      await screen.run(mountSample, { mode: "month", holidays: true });
      await screen.run(() => { heldSched.today.value = "2026-10-05"; });
      await screen.rest(50);
      await screen.click(await screen.at(".orbit-schedule-nav .orbit-button"));
      await screen.rest(50);
      const holOn = await screen.run(() => document.querySelector('.orbit-schedule-cell[data-day="2026-10-01"] .orbit-schedule-day-mark')?.textContent);
      assert.equal(holOn, "休");
      await screen.run(() => { heldSched.showHolidays.value = false; });
      await screen.rest(50);
      const holOff = await screen.run(() => document.querySelector('.orbit-schedule-cell[data-day="2026-10-01"] .orbit-schedule-day-mark')?.textContent ?? null);
      assert.equal(holOff, null);

      await screen.run(mountSample, { mode: "month" });
      await screen.rest(50);
      const overdueCount = () => screen.run(() => document.querySelector(".orbit-schedule-toolbar .orbit-filter-chip .orbit-filter-chip-count")?.textContent ?? "");
      assert.equal(await overdueCount(), "1");
      await screen.run(() => { heldSched.today.value = "2026-12-30"; });
      await screen.rest(50);
      assert.equal(await overdueCount(), "4");
      await screen.click(await screen.at(".orbit-schedule-toolbar .orbit-filter-chip"));
      await screen.rest(50);
      const afterMidnight = await screen.run(() => document.querySelector(".orbit-schedule-overdue")?.textContent ?? "");
      assert.equal(afterMidnight.includes("当天任务二"), true);
    },
  },
  {
    name: "schedule draws one spanning bar per week for multi-week overlapping tasks across a month border with click, drag and keyboard",
    async run({ screen }) {
      await screen.run(() => {
        orbit.clear();
        const items = orbit.state<readonly ScheduleItem[]>([
          { id: "w3a", title: "跨三周跨月主任务", start: "2026-12-16", due: "2027-01-02", state: "in-progress", under: "候鸟手册", owner: { name: "林澈", kind: "me" } },
          { id: "w3b", title: "重叠跨两周审校", start: "2026-12-22", due: "2027-01-03", state: "todo", under: "TideLog", owner: { name: "周牧远", kind: "person" } },
          { id: "d29", title: "当天单日任务", due: "2026-12-29", state: "todo" },
        ]);
        const moves: { id: string; start?: Day | undefined; due?: Day | undefined; deltaDays: number; trusted: boolean }[] = [];
        const opens: string[] = [];
        orbit.stand("span-proof", () => orbit.h(orbit.Schedule, {
          label: ["日程", "Schedule"],
          place: "proof-span-bars",
          items: items.value,
          today: "2026-12-29",
          initialMode: "month",
          onOpen: item => { opens.push(item.id); },
          onMove: (item, change, event) => {
            moves.push({ id: item.id, start: change.start, due: change.due, deltaDays: change.deltaDays, trusted: Boolean(event?.isTrusted) });
            items.value = items.peek().map(one => one.id !== item.id ? one : { ...one, start: change.start ?? one.start, due: change.due ?? one.due });
            return true;
          },
        }), "width:1060px;padding:16px");
        Object.assign(window, { spanProof: { moves, opens } });
      });
      await screen.rest(80);
      const layout = await screen.run(() => {
        const rows = [...document.querySelectorAll(".orbit-schedule-week-row")];
        const aPerRow = rows.map(r => r.querySelectorAll('.orbit-schedule-span-bar[data-schedule-item="w3a"]').length);
        const bPerRow = rows.map(r => r.querySelectorAll('.orbit-schedule-span-bar[data-schedule-item="w3b"]').length);
        const inCells = document.querySelectorAll('.orbit-schedule-cell [data-schedule-item="w3a"], .orbit-schedule-cell [data-schedule-item="w3b"]').length;
        const lastRow = rows[4]!;
        const barA = lastRow.querySelector<HTMLElement>('.orbit-schedule-span-bar[data-schedule-item="w3a"]')!;
        const barB = lastRow.querySelector<HTMLElement>('.orbit-schedule-span-bar[data-schedule-item="w3b"]')!;
        const day29 = document.querySelector<HTMLElement>('.orbit-schedule-cell[data-day="2026-12-29"] .orbit-schedule-chip')!;
        return {
          aTotal: aPerRow.reduce((s, n) => s + n, 0),
          aMaxPerRow: Math.max(...aPerRow),
          bTotal: bPerRow.reduce((s, n) => s + n, 0),
          bMaxPerRow: Math.max(...bPerRow),
          inCells,
          distinctLanes: barA.dataset.spanLane !== barB.dataset.spanLane,
          barAHeight: Math.round(barA.getBoundingClientRect().height),
          dayBelowBars: day29.getBoundingClientRect().top >= Math.max(barA.getBoundingClientRect().bottom, barB.getBoundingClientRect().bottom) - 1,
        };
      });
      assert.equal(layout.aTotal, 3);
      assert.equal(layout.aMaxPerRow, 1);
      assert.equal(layout.bTotal, 2);
      assert.equal(layout.bMaxPerRow, 1);
      assert.equal(layout.inCells, 0);
      assert.equal(layout.distinctLanes, true);
      assert.ok(layout.barAHeight <= 34, `month span bar should be one line high, got ${layout.barAHeight}px`);
      assert.equal(layout.dayBelowBars, true);

      await screen.click(await screen.at('.orbit-schedule-span-bar[data-schedule-item="w3a"]'));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { spanProof: { opens: string[] } }).spanProof.opens[0]), "w3a");

      await screen.run(() => { document.querySelector<HTMLElement>('.orbit-schedule-span-bar[data-schedule-item="w3a"]')!.focus(); });
      await screen.key("Alt+ArrowRight");
      await screen.rest(60);
      assert.deepEqual(await screen.run(() => (window as unknown as { spanProof: { moves: unknown[] } }).spanProof.moves[0]), {
        id: "w3a", start: "2026-12-17", due: "2027-01-03", deltaDays: 1, trusted: true,
      });

      const fromBar = await screen.at('.orbit-schedule-span-bar[data-schedule-item="w3b"]');
      const toCell = await screen.at('.orbit-schedule-cell[data-day="2026-12-23"] .orbit-schedule-cell-body');
      await screen.drag(fromBar, toCell);
      await screen.rest(60);
      const afterDrag = await screen.run(() => (window as unknown as { spanProof: { moves: { id: string; trusted: boolean }[] } }).spanProof.moves.at(-1));
      assert.equal(afterDrag?.id, "w3b");
      assert.equal(afterDrag?.trusted, true);
    },
  },
  {
    tags: ["ui.components"], name: "schedule pointer drag moves across days, timeline resize lengthens bar, and external change mid-drag cancels cleanly",
    async run({ screen }) {
      await screen.run(mountSample, { mode: "month" });
      await screen.rest(60);
      const monthFill = await screen.run(() => getComputedStyle(document.querySelector('.orbit-schedule-span-bar[data-schedule-item="t1"]')!).backgroundColor);
      const from = await screen.at('.orbit-schedule-cell[data-day="2026-12-29"] [data-schedule-item="t4"]');
      const to = await screen.at('.orbit-schedule-cell[data-day="2026-12-30"] .orbit-schedule-cell-items');
      await screen.drag(from, to, { drop: false });
      await screen.rest(40);
      const preview = await screen.run(() => document.querySelector(".orbit-schedule-ghost")?.textContent ?? "");
      assert.match(preview, /12月30日/);
      await screen.mouse("mouseReleased", to);
      await screen.rest(80);
      assert.equal(await screen.run(() => heldSched.moves.length), 1);
      assert.deepEqual(await screen.run(() => heldSched.moves[0]), {
        id: "t4", kind: "move", to: "2026-12-30", deltaDays: 1, due: "2026-12-30", trusted: true,
      });

      const from2 = await screen.at('.orbit-schedule-cell[data-day="2026-12-30"] [data-schedule-item="t4"]');
      const to2 = await screen.at('.orbit-schedule-cell[data-day="2026-12-31"] .orbit-schedule-cell-items');
      await screen.drag(from2, to2, { drop: false });
      await screen.rest(30);
      await screen.run(() => {
        heldSched.setItems(heldSched.items.peek().map(one => one.id === "t4" ? { ...one, due: "2027-01-03" } : one));
      });
      await screen.rest(50);
      const afterExt = await screen.run(() => ({
        ghost: document.querySelector(".orbit-schedule-ghost"),
        said: document.querySelector(".orbit-schedule-said")?.textContent,
        moves: heldSched.moves.length,
      }));
      await screen.mouse("mouseReleased", to2);
      await screen.rest(50);
      assert.equal(afterExt.ghost, null);
      assert.match(afterExt.said ?? "", /变更|Changed/);
      assert.equal(await screen.run(() => heldSched.moves.length), 1);

      await screen.run(mountSample, { mode: "timeline" });
      await screen.rest(80);
      const bars = await screen.run(() => ["t6", "t2", "t3"].map(id => {
        const bar = document.querySelector(`.orbit-schedule-bar[data-schedule-item="${id}"]`)!;
        const { backgroundColor, borderWidth, boxShadow } = getComputedStyle(bar);
        return { backgroundColor, borderWidth, boxShadow };
      }));
      for (const bar of bars) {
        assert.equal(bar.borderWidth, "0px");
        assert.equal(bar.boxShadow, "none");
      }
      assert.equal(bars[0]!.backgroundColor, monthFill);
      assert.equal(bars[1]!.backgroundColor, monthFill);
      assert.notEqual(bars[2]!.backgroundColor, monthFill);
      const endHandle = await screen.at('.orbit-schedule-bar[data-schedule-item="t1"] .orbit-schedule-handle[data-side="end"]');
      await screen.drag(endHandle, { x: endHandle.x + 120, y: endHandle.y });
      await screen.rest(80);
      const resizeMove = await screen.run(() => heldSched.moves.at(-1));
      assert.equal(resizeMove?.id, "t1");
      assert.equal(resizeMove?.kind, "resize-end");
      assert.equal(resizeMove?.trusted, true);
      assert.ok((resizeMove?.deltaDays ?? 0) >= 1);

      const timelineText = await screen.run(() => {
        const shortBar = document.querySelector<HTMLElement>('.orbit-schedule-bar[data-schedule-item="t6"] .orbit-schedule-bar-title');
        const wideBar = document.querySelector<HTMLElement>('.orbit-schedule-bar[data-schedule-item="t2"] .orbit-schedule-bar-title');
        const treeW = document.querySelector<HTMLElement>(".orbit-schedule-tree-head")!.getBoundingClientRect().width;
        return { shortHidden: Boolean(shortBar?.hidden), wideHidden: Boolean(wideBar?.hidden), treeW: Math.round(treeW) };
      });
      assert.equal(timelineText.shortHidden, true);
      assert.equal(timelineText.wideHidden, false);

      const splitter = await screen.at(".orbit-schedule-splitter");
      await screen.drag(splitter, { x: splitter.x + 120, y: splitter.y });
      await screen.rest(60);
      const widerTree = await screen.run(() => Math.round(document.querySelector<HTMLElement>(".orbit-schedule-tree-head")!.getBoundingClientRect().width));
      assert.ok(widerTree >= timelineText.treeW + 80, `splitter drag should widen name column (${timelineText.treeW} -> ${widerTree})`);
    },
  },
  {
    name: "schedule refuses locked and caller-refused moves, hides colleagues when solo, and switches languages",
    async run({ screen }) {
      await screen.run(mountSample, { mode: "week", solo: false });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.body.textContent!.includes("周牧远")), true);
      await screen.run(() => { heldSched.solo.value = true; });
      await screen.rest(50);
      assert.equal(await screen.run(() => document.body.textContent!.includes("周牧远")), false);
      assert.equal(await screen.run(() => document.body.textContent!.includes("AlphainO")), true);

      await screen.run(() => {
        document.querySelector<HTMLElement>('.orbit-schedule-cell[data-day="2026-12-30"] [data-schedule-item="lock1"]')!.focus();
      });
      await screen.key("Alt+ArrowRight");
      await screen.rest(50);
      assert.equal(await screen.run(() => heldSched.moves.length), 0);
      assert.match(await screen.run(() => document.querySelector(".orbit-schedule-said")?.textContent ?? ""), /无权限/);

      await screen.run(() => { orbit.speak("en"); });
      await screen.rest(50);
      const enText = await screen.run(() => ({
        range: document.querySelector(".orbit-schedule-range")?.textContent ?? "",
        todayBtn: document.querySelector(".orbit-schedule-nav .orbit-button")?.textContent ?? "",
      }));
      assert.match(enText.range, /Dec|Jan/);
      assert.equal(enText.todayBtn, "Today");
    },
  },
  {
    name: "schedule works completely by keyboard with trusted events including Alt+Arrows, Space lift, Enter open/add and DateSlip reschedule",
    async run({ screen }) {
      await screen.run(mountSample, { mode: "month" });
      await screen.rest(60);

      await screen.run(() => {
        document.querySelector<HTMLElement>('.orbit-schedule-cell[data-day="2026-12-29"] [data-schedule-item="t4"]')!.focus();
      });
      await screen.key("Enter");
      await screen.rest(40);
      assert.deepEqual(await screen.run(() => heldSched.opens[0]), { id: "t4", trusted: true, beside: false });

      await screen.key("Alt+ArrowRight");
      await screen.rest(60);
      assert.equal(await screen.run(() => heldSched.moves[0]?.to), "2026-12-30");
      assert.equal(await screen.run(() => heldSched.moves[0]?.trusted), true);

      await screen.run(() => {
        document.querySelector<HTMLElement>('.orbit-schedule-cell[data-day="2026-12-30"] [data-schedule-item="t4"]')!.focus();
      });
      await screen.key(" ");
      await screen.rest(30);
      await screen.key("ArrowRight");
      await screen.rest(30);
      assert.match(await screen.run(() => document.querySelector(".orbit-schedule-ghost")?.textContent ?? ""), /封版/);
      await screen.key("Escape");
      await screen.rest(40);
      assert.equal(await screen.run(() => heldSched.moves.length), 1);

      await screen.run(() => {
        document.querySelector<HTMLElement>('.orbit-schedule-cell[data-day="2026-12-28"] [data-day-focus="2026-12-28"]')!.focus();
      });
      await screen.key("Enter");
      await screen.rest(40);
      assert.deepEqual(await screen.run(() => heldSched.adds[0]), { day: "2026-12-28", trusted: true });

      await screen.run(() => {
        document.querySelector<HTMLElement>('.orbit-schedule-cell[data-day="2026-12-30"] [data-schedule-item="t4"]')!.focus();
      });
      await screen.key("m");
      await screen.rest(60);
      const rescheduleBtn = await screen.at('.orbit-layer [data-line="reschedule"]');
      await screen.click(rescheduleBtn);
      await screen.rest(80);
      const pickJan2 = await screen.at('.orbit-date-field-slip-day[data-day="2027-01-02"]');
      await screen.click(pickJan2);
      await screen.rest(80);
      assert.equal(await screen.run(() => heldSched.moves.at(-1)?.to), "2027-01-02");
      assert.equal(await screen.run(() => heldSched.moves.at(-1)?.trusted), true);
    },
  },
  {
    name: "schedule on a phone at 360 px switches to 7-day strip and day agenda list with zero sideways scroll and 44 px touch targets",
    async run({ screen }) {
      await screen.size(360, 820, true);
      await screen.run(mountSample, { mode: "month", style: "width:320px;margin:0 20px" });
      await screen.rest(100);
      const check = await screen.run(() => {
        const stripDays = [...document.querySelectorAll<HTMLElement>(".orbit-schedule-strip-day")];
        const minW = Math.min(...stripDays.map(b => b.getBoundingClientRect().width));
        const minH = Math.min(...stripDays.map(b => b.getBoundingClientRect().height));
        return {
          apart: [...document.querySelectorAll(".orbit-schedule-strip .orbit-schedule-wd")].map((letter, at) => {
            const range = document.createRange(), middle = ({ left, width }: DOMRect) => left + width / 2;
            range.selectNodeContents(letter);
            return Math.abs(middle(range.getBoundingClientRect()) - middle(stripDays[at]!.querySelector(".orbit-schedule-strip-num")!.getBoundingClientRect()));
          }),
          numbers: new Set([...document.querySelectorAll(".orbit-schedule-strip-num")].map(one => Math.round(one.getBoundingClientRect().top))).size,
          narrowAttr: document.querySelector(".orbit-schedule")?.getAttribute("data-mode"),
          hasMonthGrid: Boolean(document.querySelector(".orbit-schedule-grid")),
          stripCount: stripDays.length,
          minW: Math.round(minW),
          minH: Math.round(minH),
          sideways: document.documentElement.scrollWidth > innerWidth,
          agendaCount: document.querySelectorAll(".orbit-schedule-agenda .orbit-schedule-agenda-item").length,
        };
      });
      assert.ok(Math.max(...check.apart) <= 1, `the letters of the weekdays stand beside their numbers: ${check.apart.join(", ")} px`);
      assert.equal(check.numbers, 1, "the seven numbers stand on one line");
      assert.equal(check.narrowAttr, "narrow");
      assert.equal(check.hasMonthGrid, false);
      assert.equal(check.stripCount, 7);
      assert.ok(check.minW >= 44, `strip day width ${check.minW} < 44`);
      assert.ok(check.minH >= 44, `strip day height ${check.minH} < 44`);
      assert.equal(check.sideways, false);
      assert.ok(check.agendaCount >= 4);
      assert.deepEqual(await screen.run(() => heldSched.overflow.peek().map(line => [line.id, line.label, line.count, line.checked])), [["schedule.overdue", ["逾期 1", "Overdue 1"], 1, false]]);
      await screen.run(() => {
        heldSched.setItems([{ id: "long", title: "Check the map", day: "2027-01-01", under: "Alexander Hoffmann-Lindqvist › AlphainO 长江口海岸候鸟手册校对助手 › Winter bird survey" }]);
      });
      await screen.click(await screen.at('.orbit-schedule-strip-day[data-day="2027-01-01"]'));
      await screen.rest(60);
      const day = await screen.run(() => {
        const holiday = document.querySelector<HTMLElement>('.orbit-schedule-strip-day[data-day="2027-01-01"]')!;
        const mark = holiday.querySelector(".orbit-schedule-strip-mark")!, dot = holiday.querySelector(".orbit-schedule-strip-dot")!;
        const parent = document.querySelector<HTMLElement>(".orbit-schedule-agenda .orbit-schedule-under")!;
        return {
          gap: dot.getBoundingClientRect().top - mark.getBoundingClientRect().bottom,
          repeat: !!document.querySelector(".orbit-schedule-agenda .orbit-time"),
          parent: [getComputedStyle(parent).textOverflow, parent.scrollWidth > parent.clientWidth],
        };
      });
      assert.ok(day.gap >= 2, `holiday and dot only ${day.gap}px apart`);
      assert.equal(day.repeat, false);
      assert.deepEqual(day.parent, ["ellipsis", true]);
    },
  },
  {
    name: "schedule moving into a popout window cancels an active drag cleanly and continues working there",
    async run({ screen, popout }) {
      const other = await popout();
      await screen.run(mountSample, { mode: "month", style: "width:700px;padding:12px" });
      await screen.rest(80);
      const from = await screen.at('.orbit-schedule-cell[data-day="2026-12-29"] [data-schedule-item="t4"]');
      const to = await screen.at('.orbit-schedule-cell[data-day="2026-12-30"] .orbit-schedule-cell-items');
      await screen.drag(from, to, { drop: false });
      await screen.rest(40);
      assert.ok(await screen.run(() => Boolean(document.querySelector(".orbit-schedule-ghost"))));
      await screen.run(() => {
        const { other } = window as unknown as { other: Window };
        orbit.stage(other.document).append(document.querySelector("#sched")!);
      });
      await screen.mouse("mouseReleased", from);
      await other.rest(80);
      assert.equal(await other.run(() => document.querySelector(".orbit-schedule-ghost")), null);
      assert.equal(await screen.run(() => heldSched.moves.length), 0);
      const fromOther = await other.at('.orbit-schedule-cell[data-day="2026-12-29"] [data-schedule-item="t4"]');
      const toOther = await other.at('.orbit-schedule-cell[data-day="2026-12-30"] .orbit-schedule-cell-items');
      await other.drag(fromOther, toOther);
      await other.rest(80);
      assert.equal(await screen.run(() => heldSched.moves.length), 1);
      assert.equal(await screen.run(() => heldSched.moves[0]?.to), "2026-12-30");
      await other.run(() => { document.querySelector("#sched")?.remove(); });
    },
  },
  {
    name: "schedule mounts and unmounts fifty times without leaking elements, listeners or observers",
    async run({ screen }) {
      let round = 0;
      const leaked = await remains(screen, async () => {
        const mode = round % 3 === 0 ? "month" : round % 3 === 1 ? "week" : "timeline";
        round += 1;
        await screen.run((m: "month" | "week" | "timeline") => {
          orbit.stand("leak", () => orbit.h(orbit.Schedule, {
            label: ["日程", "Schedule"],
            place: "leak",
            items: [{ id: "a", title: "任务", due: "2026-12-29", state: "todo" }],
            today: "2026-12-29",
            initialMode: m,
          }), "width:900px");
          orbit.clear();
        }, mode);
      }, 50);
      assert.deepEqual(leaked, []);
    },
  },
];
