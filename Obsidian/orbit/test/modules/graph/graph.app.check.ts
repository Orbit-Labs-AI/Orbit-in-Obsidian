// Isolated real Obsidian walk for the dependency graph view: node test/modules/graph/graph.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "graph", deadlineMs: 170_000, seedFiles: { "Guide.md": "# Spring Guide\n" } });
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const hand = new Hand(send, shots && join(shots, "obsidian-graph-"));
const ESCAPE = ["Escape", "Escape", 27] as const;

const ready = () => hand.until(
  "the kernel runs with graph.open",
  () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:graph.open"],
);
const call = (name: string, input: unknown) => hand.run(
  async (name: string, input: unknown) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named(name), input)).out;
  },
  name,
  input,
);
const size = async (width: number, height: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 180));
};

let goal1 = "";
let goal2 = "";
let parentTask = "";
let stepStart = "";
let stepMid = "";
let stepLate = "";

step("seed two goals, a collapsible parent, a deciding chain, a late date, and standalone tasks", async () => {
  await size(1440, 900);
  await hand.run(() => { (window as any).app.workspace.leftSplit?.collapse(); });
  const proj = await call("project.create", { name: "春季指南" }) as { project: string };
  const g1 = await call("task.create", { title: "发布春季鸟类指南", project: proj.project, due: "2027-01-20" }) as { tasks: string[] };
  goal1 = g1.tasks[0]!;
  const p = await call("task.create", { title: "整理插图与图版", parent: goal1, due: "2027-01-14" }) as { tasks: string[] };
  parentTask = p.tasks[0]!;
  const p1 = await call("task.create", { title: "扫描水彩原稿", parent: parentTask, status: "in-progress", estimate: 2, due: "2027-01-06" }) as { tasks: string[] };
  const p2 = await call("task.create", { title: "校对色卡与版式", parent: parentTask, estimate: 3, due: "2027-01-12" }) as { tasks: string[] };
  await call("task.update", { tasks: [p2.tasks[0]!], set: { prerequisites: { add: [p1.tasks[0]!] } } });

  const s1 = await call("task.create", { title: "核对迁徙路线数据", parent: goal1, status: "todo", estimate: 2, due: "2027-01-05" }) as { tasks: string[] };
  stepStart = s1.tasks[0]!;
  const s2 = await call("task.create", { title: "撰写湿地观鸟章节", parent: goal1, estimate: 4, due: "2027-01-15" }) as { tasks: string[] };
  stepMid = s2.tasks[0]!;
  await call("task.update", { tasks: [stepMid], set: { prerequisites: { add: [stepStart] } } });

  const s3 = await call("task.create", { title: "送印前总校对", parent: goal1, estimate: 2, due: "2027-01-25" }) as { tasks: string[] };
  stepLate = s3.tasks[0]!;
  await call("task.update", { tasks: [stepLate], set: { prerequisites: { add: [stepMid, parentTask] } } });

  const doneTask = await call("task.create", { title: "确定目录结构", parent: goal1, status: "done" }) as { tasks: string[] };
  assert.ok(doneTask.tasks[0]);

  const g2 = await call("task.create", { title: "准备印刷纸样", project: proj.project, due: "2027-01-10" }) as { tasks: string[] };
  goal2 = g2.tasks[0]!;
  await call("task.create", { title: "联系纸厂寄样", parent: goal2, due: "2027-01-04", estimate: 1 });
  await call("task.create", { title: "零散备忘任务", project: proj.project });
});

step("orbit:graph.open opens the one-goal dependency graph due-first on the board", async () => {
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:graph.open"); });
  await hand.until("dependency graph stands on the board", () => Boolean(document.querySelector(".orbit-dependency-graph [data-map]")));
  await hand.until("first due goal stands as title", shows, "准备印刷纸样");
  await hand.picture("first-goal");
});

step("switching to the multi-step goal shows cards, lines, deciding chain, and opens explanation beside the map", async () => {
  await hand.reach("goal switcher", () => document.querySelector(".orbit-dependency-graph-change"));
  await hand.until("other goal listed", shows, "发布春季鸟类指南");
  await hand.reach("pick spring guide goal", () => {
    const items = [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=option], .orbit-layer button, .orbit-layer [data-id]")];
    return items.find(el => el.innerText.includes("发布春季鸟类指南")) ?? null;
  });
  await hand.until("spring guide goal stands", () => document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("发布春季鸟类指南"));
  await hand.until("lines are drawn", () => document.querySelectorAll(".orbit-dependency-graph svg path").length > 0);
  await hand.until("mid task stands open at 1440 px", (id: string) => Boolean(document.querySelector(`[data-map] [data-id="${id}"]`)), stepMid);
  await hand.picture("goal");

  await hand.reach("choose mid task", (id: string) => document.querySelector(`[data-map] [data-id="${id}"] .orbit-dependency-graph-sign`), stepMid);
  await hand.until("explanation opens beside the map", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
  await hand.until("explanation names prerequisites", () => document.querySelector(".orbit-dependency-graph-explains")?.textContent?.includes("核对迁徙路线数据"));
  await hand.picture("explain");
  await hand.key(...ESCAPE);
  await hand.until("explanation closes", () => !document.querySelector(".orbit-dependency-graph-explains"));
});

step("clicking a task name opens the real task dialog and Escape closes it", async () => {
  await hand.reach("open task from card name", (id: string) => document.querySelector(`[data-map] [data-id="${id}"] [data-open]`), stepStart);
  await hand.until("task dialog opens", () => Boolean(document.querySelector(".orbit-dialog")));
  await hand.until("dialog shows task title", () => document.querySelector(".orbit-dialog")?.textContent?.includes("核对迁徙路线数据"));
  await hand.picture("dialog");
  await hand.key(...ESCAPE);
  await hand.until("dialog closes", () => !document.querySelector(".orbit-dialog"));
});

step("going into a parent card walks one level deeper, back returns, and narrow width switches to step rows", async () => {
  await hand.reach("go into parent", (id: string) => document.querySelector(`[data-map] [data-into="${id}"]`), parentTask);
  await hand.until("parent becomes title", () => document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("整理插图与图版"));
  await hand.until("back link stands", () => Boolean(document.querySelector('[data-leads="back"]')));
  await hand.picture("parent");
  await hand.reach("go back to goal", () => document.querySelector('[data-leads="back"]'));
  await hand.until("goal returns", () => document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("发布春季鸟类指南"));

  await size(420, 820);
  await hand.until("narrow mode switches to step rows", () => Boolean(document.querySelector(".orbit-step-rows")));
  await hand.picture("narrow");
  await size(1440, 900);
});

await walk(session, hand, "graph", ready, steps);
