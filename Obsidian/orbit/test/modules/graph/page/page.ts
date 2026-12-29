import { boardModule, type BoardView } from "../../../../src/contracts/board.ts";
import { detailModule } from "../../../../src/contracts/detail.ts";
import { editorModule, fields, type FieldsService } from "../../../../src/contracts/editor.ts";
import { graphModule } from "../../../../src/contracts/graph.ts";
import { createProject, projectModule } from "../../../../src/contracts/project.ts";
import { anchorModule } from "../../../../src/contracts/anchor.ts";
import {
  cancelTask, createTask, finishTask, submitTask, taskModule, tasks, updateTask,
  type Task, type TaskKey,
} from "../../../../src/contracts/task.ts";
import { offer, Orbit, views, type Disk, type Draw, type Host as Kernel, type Json, type Module } from "../../../../src/kernel/index.ts";
import { screens } from "../../../../src/ui/host.ts";
import { retry } from "../../../../src/ui/shell/absence.ts";
import type { Host } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };
import ugly from "../../../ui/gallery/ugly.json" with { type: "json" };
import { standIn } from "../../detail/page/fields.ts";
import solo from "../../board/solo.json" with { type: "json" };
interface SeedRaw {
  readonly id: string;
  readonly kind?: string;
  readonly title: string;
  readonly status: string;
  readonly priority?: string;
  readonly labels?: readonly string[];
  readonly start?: string;
  readonly due?: string;
  readonly estimate?: number;
  readonly project?: string;
  readonly parent?: string;
  readonly owner?: string;
  readonly blockedBy?: readonly string[];
}

interface SeedData {
  readonly today: string;
  readonly workspace: { readonly me: string; readonly name?: string; readonly solo?: boolean };
  readonly people: readonly { readonly id: string; readonly name: string }[];
  readonly agents: readonly { readonly id: string; readonly name: string; readonly of: string }[];
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  readonly tasks: readonly SeedRaw[];
}

const AT_ONCE = 200;

const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../../src/modules/project/index.ts") },
  { of: anchorModule, load: () => import("../../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") },
  { of: boardModule, load: () => import("../../../../src/modules/board/index.ts") },
  { of: graphModule, load: () => import("../../../../src/modules/graph/index.ts") },
];

function memory(): Disk {
  const files = new Map<string, string>();
  return {
    async list(folder) { return [...files.keys()].filter(name => name.startsWith(folder)).sort(); },
    async read(path) { return files.get(path); },
    async write(path, text) { files.set(path, text); },
    async flush() {},
    async rename(from, to) { files.set(to, files.get(from)!); files.delete(from); },
    async remove(path) { files.delete(path); },
    watch() {},
  };
}

const kernel = (): Kernel => ({
  disk: memory(),
  local: memory(),
  clock: {
    now: () => Date.UTC(2026, 11, 29, 4, 0, 0),
    wait: (ms, signal) => new Promise(done => {
      const id = setTimeout(done, ms);
      signal.addEventListener("abort", () => { clearTimeout(id); done(); }, { once: true });
    }),
    woke() {},
    frame: () => new Promise(done => requestAnimationFrame(() => done())),
    idle: () => new Promise(done => setTimeout(done, 0)),
  },
  random: length => Array.from(crypto.getRandomValues(new Uint8Array(length)), one => "abcdefghijklmnopqrstuvwxyz0123456789"[one % 36]).join(""),
  hash: async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), one => one.toString(16).padStart(2, "0")).join(""),
});

function wear(name: string, size: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", `${size}px`);
}

function makeLoose(): SeedData {
  return {
    today: "2026-12-29",
    workspace: { name: "Loose", me: "me", solo: true },
    people: [{ id: "me", name: "Me" }],
    agents: [],
    projects: [{ id: "p1", name: "Notes" }],
    tasks: [
      { id: "L-1", title: "Loose task one", status: "todo", project: "p1" },
      { id: "L-2", title: "Loose task two", status: "todo", project: "p1" },
      { id: "L-3", title: "Loose task three", status: "in-progress", project: "p1" },
    ],
  };
}

function makeContradictions(): SeedData {
  return {
    today: "2026-12-29",
    workspace: { name: "Contradictions", me: "me", solo: true },
    people: [{ id: "me", name: "Me" }],
    agents: [],
    projects: [{ id: "p1", name: "Launch" }],
    tasks: [
      { id: "G-1", title: "Ship release", status: "todo", project: "p1", due: "2027-02-01", estimate: 2 },
      { id: "P-1", title: "Audit data", status: "in-progress", project: "p1", parent: "G-1", due: "2027-01-25", estimate: 3 },
      { id: "P-2", title: "Verify schema", status: "todo", project: "p1", parent: "G-1", due: "2027-01-28", estimate: 2 },
      { id: "T-1", title: "Publish notes", status: "todo", project: "p1", parent: "G-1", due: "2027-01-10", estimate: 2, blockedBy: ["P-1", "P-2"] },
    ],
  };
}

function makeMany(count: number): SeedData {
  const projects = Array.from({ length: 8 }, (_, i) => ({ id: `p-${i}`, name: `Project ${i + 1}` }));
  const taskList: SeedRaw[] = [];
  let seq = 0;
  const goals = Math.floor((count - 80) / 12);
  for (let g = 0; g < goals; g += 1) {
    const gid = `M-${String(++seq).padStart(4, "0")}`;
    const due = `2027-${String(1 + (g % 9)).padStart(2, "0")}-${String(1 + (g % 25)).padStart(2, "0")}`;
    const project = `p-${g % 8}`;
    taskList.push({ id: gid, title: `Goal ${g + 1}`, status: "todo", project, due, estimate: 2 });
    const kids: string[] = [];
    for (let k = 0; k < 11; k += 1) {
      const id = `M-${String(++seq).padStart(4, "0")}`;
      const done = k < 2;
      const blockedBy = !done && k >= 3 && k <= 6 ? [kids[k - 1]!] : [];
      taskList.push({
        id,
        title: `Step ${g + 1}.${k + 1}`,
        status: done ? "done" : "todo",
        project,
        parent: gid,
        due,
        estimate: 2,
        ...blockedBy.length ? { blockedBy } : {},
      });
      kids.push(id);
    }
  }
  while (taskList.length < count) {
    const id = `M-${String(++seq).padStart(4, "0")}`;
    taskList.push({ id, title: `Standalone ${seq}`, status: "todo", project: `p-${seq % 8}` });
  }
  return {
    today: "2026-12-29",
    workspace: { name: "Scale", me: "me", solo: true },
    people: [{ id: "me", name: "Me" }],
    agents: [],
    projects,
    tasks: taskList,
  };
}

/** One goal behind forty tasks with long names, several of which wait for the same two and are waited for by the same two. */
function makeDense(): SeedData {
  const names = ["核对潮汐表与实地记录的时间差", "把 28 个物种页的照片按换羽先后排好", "Confirm the printing schedule with the workshop in Nantong before the holidays", "整理勺嘴鹬和红颈滨鹬的环志编号", "补拍第三章缺少的飞行姿态"], steps = [6, 9, 9, 8, 7];
  const id = (step: number, at: number) => `D-${step}${at}`, list: SeedRaw[] = [{ id: "D-goal", title: "长江口海岸候鸟手册第二版付印", status: "todo", project: "p1", due: "2027-03-01", estimate: 1, blockedBy: Array.from({ length: 7 }, (_, at) => id(4, at)) }];
  steps.forEach((many, step) => {
    for (let at = 0; at < many; at += 1) list.push({
      id: id(step, at), title: `${names[(step + at) % names.length]}（${step + 1}-${at + 1}）`, status: step === 0 && at < 2 ? "in-progress" : "todo", project: "p1", estimate: 2,
      ...step > 0 && { blockedBy: [...new Set([at % steps[step - 1]!, (at * 3 + 1) % steps[step - 1]!, ...at % 4 === 0 ? [(at + 4) % steps[step - 1]!] : []])].map(one => id(step - 1, one)) },
    });
  });
  return { today: "2026-12-29", workspace: { name: "Dense", me: "me", solo: true }, people: [{ id: "me", name: "Me" }], agents: [], projects: [{ id: "p1", name: "候鸟手册" }], tasks: list };
}

async function seed(orbit: Orbit, data: SeedData, me: string): Promise<Map<string, TaskKey>> {
  const { me: caller } = orbit;
  const keys = new Map<string, TaskKey>();
  const projects = new Map<string, string>();
  const agents = new Map(data.agents.map(one => [one.id, one]));
  const people = new Map(data.people.map(one => [one.id, one.id === data.workspace.me ? me : one.name]));
  for (const one of data.projects) {
    projects.set(one.id, (await caller.call(createProject, { name: one.name })).out.project);
  }
  const usable = data.tasks.filter(one => (one.kind ?? "task") === "task");
  const known = new Set(usable.map(one => one.id));
  const closed = (one: SeedRaw) => one.status === "done" || one.status === "canceled";
  const make = async (one: SeedRaw) => {
    const agent = one.owner ? agents.get(one.owner) : undefined;
    const assignees = !one.owner
      ? []
      : agent
        ? [{ to: "agent", person: people.get(agent.of) ?? me, agent: agent.name }]
        : [{ to: "person", person: people.get(one.owner) ?? one.owner }];
    const { out } = await caller.call(createTask, {
      title: one.title,
      status: one.status === "in-review" || closed(one) ? "todo" : one.status,
      assignees,
      ...one.priority && { priority: one.priority },
      ...one.labels && { tags: one.labels },
      ...one.start && { start: one.start },
      ...one.due && { due: one.due },
      ...one.estimate !== undefined && { estimate: one.estimate },
      ...one.project && { project: projects.get(one.project) },
      ...one.parent && keys.has(one.parent) && { parent: keys.get(one.parent) },
    } as never);
    keys.set(one.id, out.tasks[0]!);
  };
  for (let left = usable; left.length;) {
    const now = left.filter(one => !one.parent || !known.has(one.parent) || keys.has(one.parent));
    for (let at = 0; at < now.length; at += AT_ONCE) {
      await Promise.all(now.slice(at, at + AT_ONCE).map(make));
    }
    left = left.filter(one => !now.includes(one));
  }
  const edges = usable.filter(one => (one.blockedBy?.length ?? 0) > 0 && !closed(one));
  for (let at = 0; at < edges.length; at += AT_ONCE) {
    await Promise.all(edges.slice(at, at + AT_ONCE).map(async one => {
      const key = keys.get(one.id)!;
      const before = (one.blockedBy ?? []).flatMap(id => keys.get(id) ?? []);
      if (before.length) await caller.call(updateTask, { tasks: [key], set: { prerequisites: { add: before } } });
    }));
  }
  for (const one of usable) {
    if (one.status === "in-review") await caller.call(submitTask, { tasks: [keys.get(one.id)!] });
  }
  for (const [status, by] of [["canceled", cancelTask], ["done", finishTask]] as const) {
    const all = usable.filter(one => one.status === status).map(one => keys.get(one.id)!).reverse();
    for (let at = 0; at < all.length; at += AT_ONCE) {
      const some = all.slice(at, at + AT_ONCE);
      const expect = some.map(key => caller.get(tasks, key)!.$.revision);
      await caller.call(by, { tasks: some }, { expect, ...by === finishTask && { press: orbit.press() } });
    }
  }
  return keys;
}

export async function start() {
  const asked = new URLSearchParams(location.search);
  const around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en");
  const host: Host = around.host;
  const team = asked.has("team");
  const me = team ? "林澈" : "me";
  wear(asked.get("theme") ?? "orbit-light", asked.get("size") ?? "16");

  let orbit!: Orbit;
  const place = document.querySelector<HTMLElement>("#place")!;
  let shown: AbortController | undefined;
  let pressCount = 0;
  const pressed = (event: unknown) => {
    if (!(event as Event | undefined)?.isTrusted) return undefined;
    pressCount += 1;
    return orbit.press();
  };
  const show = async (input: unknown = {}) => {
    shown?.abort();
    const { signal } = shown = new AbortController();
    place.replaceChildren();
    const code = await new Promise<Draw>((done, fail) => {
      const stop = orbit.me.items(views, all => {
        const found = all.find(one => one.id === "board.main");
        if (found) {
          void (found.load() as Promise<Draw>).then(done, fail);
          queueMicrotask(() => stop());
        }
      });
    });
    await code({ el: place, signal, input, title() {}, close() {}, pressed, host } as never, orbit.stay(orbit.me, signal));
  };

  orbit = await Orbit.open(kernel(), modules, {
    person: me,
    language: around.host.language.value,
    workspace: { kind: team ? "team" : "solo", name: team ? "Spring guide" : "Personal field" },
    services: [
      offer(screens, {
        host,
        here: host.home,
        stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
        again: (module: string) => { retry(orbit, module); },
        pressed,
        lines: () => [],
        open: async (_: unknown, input?: Json) => { await show(input); },
      } as never),
      offer(fields, standIn as unknown as FieldsService),
    ],
  });
  await orbit.caughtUp();

  const kind = asked.get("data") ?? "ugly";
  const data = kind === "dense"
    ? makeDense()
    : kind === "loose"
    ? makeLoose()
    : kind === "contradictions"
      ? makeContradictions()
      : /^\d+$/.test(kind)
        ? makeMany(Number(kind))
        : (kind === "solo" ? solo : ugly) as unknown as SeedData;

  const keys = await seed(orbit, data, me);
  const viewRaw = asked.get("view");
  const initialInput: Record<string, unknown> = {
    view: viewRaw ? JSON.parse(viewRaw) as BoardView : { layout: "graph" },
  };
  await show(initialInput);

  Object.assign(window, {
    graphPage: {
      orbit,
      host,
      keys,
      errors: around.errors,
      wear,
      show,
      pressCount: () => pressCount,
      get: (id: string) => {
        const row = orbit.me.get(tasks, keys.get(id)!) as Task | undefined;
        return row && {
          key: row.key,
          title: row.title,
          status: row.status,
          due: row.due,
          parent: row.parent,
          prerequisites: [...row.prerequisites],
        };
      },
      change: (id: string, set: object) => orbit.me.call(updateTask, { tasks: [keys.get(id)!], set } as never).then(() => null),
      end: () => { shown?.abort(); place.replaceChildren(); },
    },
  });
}
