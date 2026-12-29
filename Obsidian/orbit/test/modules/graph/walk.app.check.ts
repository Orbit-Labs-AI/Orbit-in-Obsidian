import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);
const session = await openOrbitApp({ name: "walk-graph", deadlineMs: 90_000, seedFiles: { "Guide.md": "# Spring Guide\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, "zh-"), 9000);
const fin = new Hand(send, shots && join(shots, ""));
const ESCAPE = ["Escape", "Escape", 27] as const;
const ready = () => hand.until("the kernel runs with graph.open", () => !!(window as any).app.plugins.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:graph.open"]);
const call = (id: string, input: object) => hand.run(async (id: string, input: object) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);
const size = async (width: number, height: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 200));
};
const MAP = ".orbit-dependency-graph";
const choose = (id: string) => hand.reach("choose " + id, (id: string) => document.querySelector(".orbit-dependency-graph [data-map] [data-id='" + id + "'] .orbit-dependency-graph-sign"), id);
const into = (id: string) => hand.reach("into " + id, (id: string) => document.querySelector(".orbit-dependency-graph [data-id='" + id + "'] [data-into]"), id);
const press = (scope: string, words: string, exact = true) => hand.reach("press " + words, (scope: string, words: string, exact: boolean) => {
  const all = [...document.querySelectorAll<HTMLElement>(scope + " button, " + scope + " [role=button], " + scope + " .orbit-disclosure")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
  return all.filter(one => exact ? one.innerText.trim() === words : one.innerText.includes(words)).at(-1) ?? null;
}, scope, words, exact);

let project = "", goal1 = "", goal2 = "", parentTask = "", scan = "", colors = "", data = "", writing = "", pressRun = "", conflict = "";

await walk(session, hand, "walk-graph", ready, [
  ["seed goals, a parent with parts, a deciding chain, one contradiction and a loose task", async () => {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch();
    await ready();
    await size(1100, 800);
    await hand.run(() => { (window as any).app.workspace.leftSplit.collapse(); });
    ({ project } = await call("project.create", { name: "春季指南" }) as { project: string });
    const g1 = await call("task.create", { title: "发布春季鸟类指南", project, due: "2027-01-30" }) as { tasks: string[] };
    goal1 = g1.tasks[0]!;
    const p = await call("task.create", { title: "整理插图与图版", parent: goal1, due: "2027-01-14" }) as { tasks: string[] };
    parentTask = p.tasks[0]!;
    const p1 = await call("task.create", { title: "扫描水彩原稿", parent: parentTask, status: "in-progress", estimate: 2, due: "2027-01-06" }) as { tasks: string[] };
    scan = p1.tasks[0]!;
    const p2 = await call("task.create", { title: "校对色卡与版式", parent: parentTask, estimate: 3, due: "2027-01-12" }) as { tasks: string[] };
    colors = p2.tasks[0]!;
    await call("task.update", { tasks: [colors], set: { prerequisites: { add: [scan] } } });
    const s1 = await call("task.create", { title: "核对迁徙路线数据", parent: goal1, estimate: 2, due: "2027-01-05" }) as { tasks: string[] };
    data = s1.tasks[0]!;
    const s2 = await call("task.create", { title: "撰写湿地观鸟章节", parent: goal1, estimate: 4, due: "2027-01-15" }) as { tasks: string[] };
    writing = s2.tasks[0]!;
    await call("task.update", { tasks: [writing], set: { prerequisites: { add: [data] } } });
    const s3 = await call("task.create", { title: "送印前总校对", parent: goal1, estimate: 2, due: "2027-01-25" }) as { tasks: string[] };
    pressRun = s3.tasks[0]!;
    await call("task.update", { tasks: [pressRun], set: { prerequisites: { add: [writing, parentTask] } } });
    const c = await call("task.create", { title: "送印前确认色样", parent: goal1, due: "2027-01-03" }) as { tasks: string[] };
    conflict = c.tasks[0]!;
    await call("task.update", { tasks: [conflict], set: { prerequisites: { add: [colors] } } });
    const g2 = await call("task.create", { title: "准备印刷纸样", project, due: "2027-01-10" }) as { tasks: string[] };
    goal2 = g2.tasks[0]!;
    await call("task.create", { title: "联系纸厂寄样", parent: goal2, due: "2027-01-04", estimate: 1 });
    await call("task.create", { title: "零散备忘任务", project });
  }],
  ["the dependency graph of the goal, its deciding chain, and one reading for the agent", async () => {
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:graph.open"));
    await hand.until("the dependency graph stands", () => Boolean(document.querySelector(".orbit-dependency-graph [data-map]")));
    await hand.until("the first due goal stands", shows, "准备印刷纸样");
    await hand.reach("goal switcher", () => document.querySelector(".orbit-dependency-graph-change"));
    await hand.until("other goal listed", shows, "发布春季鸟类指南");
    await hand.reach("pick spring guide goal", () => {
      const items = [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=option], .orbit-layer button, .orbit-layer [data-id]")];
      return items.find(el => el.innerText.includes("发布春季鸟类指南")) ?? null;
    });
    await hand.until("spring guide goal stands", () => document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("发布春季鸟类指南"));
    await hand.until("lines are drawn", () => document.querySelectorAll(".orbit-dependency-graph svg path").length > 0);
    await hand.until("a deciding line stands", () => document.querySelectorAll(".orbit-dependency-graph .orbit-dependency-graph-line[data-deciding]").length > 0);
    await hand.until("the contradiction is named under the goal", () => (document.querySelector(".orbit-dependency-graph-head")?.textContent ?? "").includes("处日期互相矛盾"));
    await hand.picture("map");
    const chain = await call("graph.list-steps", { to: goal1 }) as { steps: { title: string }[]; days: number | null };
    assert.equal(chain.steps.some(one => one.title === "送印前总校对"), true);
    const next = await call("graph.list-next", { project }) as { tasks: { title: string; reasons: string[] }[] };
    assert.equal(next.tasks.some(one => one.title === "核对迁徙路线数据" && one.reasons.length > 0), true);
    const check = await call("graph.check", { project }) as { faults: unknown[]; all: number };
    assert.equal(check.all, 1);
    assert.equal(await hand.run((id: string) => Boolean(document.querySelector(".orbit-dependency-graph [data-map] [data-id='" + id + "'] [aria-colindex='1']")), data), true);
    await hand.picture("engine");
  }],
  ["the chosen task explains what comes before and after it", async () => {
    await choose(writing);
    await hand.until("explanation opens beside the map", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
    await hand.until("explanation names its prerequisite", () => document.querySelector(".orbit-dependency-graph-explains")?.textContent?.includes("核对迁徙路线数据"));
    await hand.until("explanation says it decides the end", () => document.querySelector(".orbit-dependency-graph-explains")?.textContent?.includes("它决定终点的完成时间"));
    const explained = await call("graph.explain", { task: writing }) as { ready: boolean; waits: { title: string }[]; chain: string | null; dependents: { title: string }[] };
    assert.deepEqual([explained.ready, explained.waits.map(one => one.title), explained.chain !== null, explained.dependents.some(one => one.title === "送印前总校对")], [false, ["核对迁徙路线数据"], true, true]);
    await hand.picture("explain");
    await hand.key(...ESCAPE);
    await hand.until("explanation closes", () => !document.querySelector(".orbit-dependency-graph-explains"));
  }],
  ["what can be done now is told with its reason", async () => {
    await choose(data);
    await hand.until("explanation opens", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
    await hand.until("the now task stands at the first column", (id: string) => Boolean(document.querySelector(".orbit-dependency-graph [data-map] [data-id='" + id + "'][aria-colindex='1']")), data);
    await hand.picture("next");
    await hand.press("close the explanation", "关闭说明");
    await hand.until("explanation closes", () => !document.querySelector(".orbit-dependency-graph-explains"));
  }],
  ["a parent stands as one card with its open parts and opens into its own level", async () => {
    await hand.until("the parent card has its open parts", (id: string) => Boolean(document.querySelector(".orbit-dependency-graph [data-map] [data-id='" + id + "'] [data-into]")), parentTask);
    await into(parentTask);
    await hand.until("parent becomes the title", () => document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("整理插图与图版"));
    await hand.until("back link stands", () => Boolean(document.querySelector("[data-leads='back']")));
    await hand.picture("collapse");
    await hand.reach("go back to goal", () => document.querySelector("[data-leads='back']"));
    await hand.until("goal returns", () => document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("发布春季鸟类指南"));
  }],
  ["a narrow place reads the way as step rows", async () => {
    await size(390, 844);
    await hand.until("step rows stand", () => Boolean(document.querySelector(".orbit-step-rows")));
    await hand.until("step rows name the way", () => (document.querySelector(".orbit-step-rows")?.textContent ?? "").includes("送印前总校对"));
    await hand.picture("path-rows");
    await size(1100, 800);
  }],
  ["a contradiction is named at the task and its relation is removed by a button", async () => {
    await hand.until("goal map returns", () => Boolean(document.querySelector(".orbit-dependency-graph [data-map]")));
    await hand.reach("pick the contradicted card", () => document.querySelector("[data-leads='wrong']"));
    await hand.until("the contradiction is explained", () => (document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? "").includes("截止日期比它等待的"));
    await hand.until("the contradiction names the prerequisite", () => (document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? "").includes("校对色卡与版式"));
    await hand.picture("contradiction");
    await press(".orbit-dependency-graph-explains", "不再等“校对色卡与版式”");
    await hand.until("the warning is gone", () => !(document.querySelector(".orbit-dependency-graph-head")?.textContent ?? "").includes("处日期互相矛盾"));
    await hand.until("Undo is offered", () => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length && one.innerText.trim() === "撤销"));
    const after = await call("graph.check", { project }) as { faults: unknown[]; all: number };
    assert.equal(after.all, 0);
    await hand.picture("remove-line");
    await hand.reach("undo the cut", () => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length && one.innerText.trim() === "撤销").at(-1) ?? null);
    await hand.until("the contradiction is back", () => (document.querySelector(".orbit-dependency-graph-head")?.textContent ?? "").includes("处日期互相矛盾"));
  }],
  ["arrow keys walk along the causes and the screen reader hears the grid", async () => {
    await hand.press("close the explanation", "关闭说明");
    await hand.until("explanation closes", () => !document.querySelector(".orbit-dependency-graph-explains"));
    await hand.run((map: string, id: string) => { document.querySelector<HTMLElement>(map + " [data-map] [data-id='" + id + "']")?.focus(); }, MAP, data);
    await hand.until("the now task has the focus", (id: string) => (document.activeElement as HTMLElement | null)?.dataset["id"] === id, data);
    await hand.key("ArrowRight", "ArrowRight", 39);
    await hand.until("the follower has the focus", (was: string) => {
      const now = (document.activeElement as HTMLElement | null)?.dataset["id"] ?? "";
      return now !== "" && now !== was;
    }, data);
    await hand.key(" ", "Space", 32);
    await hand.until("the chosen one is explained", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
    const roles = await hand.run((map: string) => ({
      grid: document.querySelectorAll(map + " [data-map][role='grid']").length,
      rows: document.querySelectorAll(map + " [data-map] [data-id][role='row']").length,
      selected: document.querySelectorAll(map + " [data-map] [data-id][aria-selected='true']").length,
    }), MAP);
    assert.ok(roles.grid > 0 && roles.rows > 0 && roles.selected > 0);
    await hand.key("ArrowLeft", "ArrowLeft", 37);
    await hand.until("the prerequisite has the focus", () => {
      const now = (document.activeElement as HTMLElement | null)?.dataset["id"] ?? "";
      return now !== "" && document.querySelector(".orbit-dependency-graph [data-map] [data-id='" + CSS.escape(now) + "'][aria-selected='true']") !== null;
    });
    await hand.picture("walk");
    await hand.key(...ESCAPE);
  }],
  ["the graph in English, dark, at 390 by 844", async () => {
    await hand.run(() => localStorage.setItem("language", "en"));
    await session.relaunch();
    await ready();
    await hand.run(() => (window as any).app.changeTheme("obsidian"));
    await hand.until("dark", () => document.body.classList.contains("theme-dark"));
    await size(390, 844);
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:graph.open"));
    await hand.until("step rows in English", () => (document.body.innerText ?? "").includes("Step 1"));
    await new Promise(done => setTimeout(done, 350));
    await fin.picture("graph-en-dark-390");
  }],
]);
