import assert from "node:assert/strict";
import { test } from "node:test";
import { signal as preactSignal } from "@preact/signals";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import { checkBlocks, getBlock, listKinds, orbitFence, toText, type NotePlace } from "../../../src/contracts/component.ts";
import { archivedPath } from "../../../src/contracts/document.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, finishTask, getTask, listTasks, oldTaskWriter, type TaskKey } from "../../../src/contracts/task.ts";
import { offer, type Module, type Operation, type Options, type Screen } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { screens, type Host, type Screens } from "../../../src/ui/host.ts";
import type { Ground } from "../../../src/ui/component.ts";
import { Life, type Win } from "../../../src/ui/life.ts";
import { fakeClock, fakeKeep } from "../../ui/fakes.ts";
import { Desk } from "../docmodel/desk.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Clock, hands } from "../decision/fixture.ts";

function domHost(lang: "zh" | "en" = "en") {
  const dom = createDom({ language: lang });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const reg = new Map<string, unknown>();
    mutable["customElements"] = { get: (n: string) => reg.get(n), define: (n: string, ctor: unknown) => { reg.set(n, ctor); } };
  }
  const frames = new Map<number, (t: number) => void>();
  let seq = 0;
  mutable["requestAnimationFrame"] = (fn: (t: number) => void) => { const id = ++seq; frames.set(id, fn); return id; };
  mutable["cancelAnimationFrame"] = (id: number) => { frames.delete(id); };
  if (!mutable["matchMedia"]) mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  if (!mutable["ResizeObserver"]) mutable["ResizeObserver"] = class { observe() {} unobserve() {} disconnect() {} };
  if (!mutable["IntersectionObserver"]) {
    mutable["IntersectionObserver"] = class {
      #cb: (entries: readonly { isIntersecting: boolean }[]) => void;
      constructor(cb: (entries: readonly { isIntersecting: boolean }[]) => void) { this.#cb = cb; }
      observe() { this.#cb([{ isIntersecting: true }]); }
      unobserve() {}
      disconnect() {}
    };
  }
  const flushFrames = () => {
    for (let i = 0; i < 12 && frames.size > 0; i += 1) {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn(0);
    }
  };
  const clock = fakeClock(), keep = fakeKeep(), language = preactSignal<"zh" | "en">(lang);
  const errors: unknown[] = [];
  const around = { win: preactSignal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
    get home() { return ground; },
    life, language, clock, keep,
    icon: () => null,
    hands: preactSignal({ form: "computer" as const, keyboard: "keys" as const }),
    keys: () => () => {},
    back: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...around, host, view: life };
  const dispose = () => { life.end(); dom.dispose?.(); };
  return { dom, win, ground, host, life, errors, language, flushFrames, dispose };
}

async function settle(world: Clock, flushFrames: () => void, rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await world.run(world.now + 50);
    for (let j = 0; j < 4; j += 1) await new Promise(resolve => setTimeout(resolve, 0));
    flushFrames();
  }
}

async function openBench(workspace: "solo" | "team", lang: "zh" | "en" = "en") {
  const world = new Clock(88);
  const ui = domHost(lang);
  const pages = new MemoryPages();
  const agent = hands();
  let runningOrbit: Awaited<ReturnType<Desk["open"]>> | null = null;
  const uiScreens: Screens = {
    host: ui.host, here: ui.ground, again() {}, lines: () => [], note: preactSignal(null),
    notes: { text: async path => pages.files.get(path) ?? null, picked: () => null, cursor: () => null, show: async () => {} },
    pressed: () => runningOrbit ? runningOrbit.press() : undefined,
    stay: signal => runningOrbit!.stay(runningOrbit!.me, signal),
    open: async () => {},
  };
  const extraModules: readonly Module[] = [
    ...modules.filter(m => m.of.id !== "docmodel" && m.of.id !== "document" && m.of.id !== agent.module.of.id),
    agent.module,
  ];
  class BenchDevice extends Desk {
    constructor() { super(world, pages, true, extraModules); }
    override host() { return { ...super.host(), privacy: { tell() {} } }; }
    override setup() {
      const base = super.setup();
      return {
        ...base,
        me: workspace === "team" ? { person: "ada" } : { person: "me" },
        workspace: workspace === "team" ? { kind: "team" as const, name: "Press" } : { kind: "solo" as const, name: "Mine" },
        services: [...(base.services ?? []), offer(screens, uiScreens)],
      };
    }
  }
  const orbit = await new BenchDevice().open();
  runningOrbit = orbit;
  for (const id of ["access", "document", "docmodel", "detail", "project", "task", "board", "component", "genui", "tool"]) {
    if (orbit.part(id)) await world.finish(orbit.part(id).start());
  }
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(orbit.me.call(op, input, { press: orbit.press(), ...options }));

  const mountOrbit = async (text: string, path: string) => {
    let item: { readonly id: string; readonly code?: (t: string, s: Screen, st: ReturnType<typeof orbit.stay>) => void; load(): Promise<(t: string, s: Screen, st: ReturnType<typeof orbit.stay>) => void> } | undefined;
    const stopItems = orbit.me.items(orbitFence.to, items => {
      const found = items.find(one => one.id === orbitFence.id);
      if (found) item = found as unknown as typeof item;
    });
    stopItems();
    const draw = item!.code ?? await item!.load();
    const el = ui.win.document.createElement("div");
    ui.win.document.body.append(el);
    const archivedFn = () => archivedPath(path);
    const stands: NotePlace = {
      path,
      around() {
        const raw = pages.files.get(path);
        return raw === undefined ? null : { text: raw, from: 0, to: raw.split("\n").length - 1 };
      },
      archived: archivedFn,
      pressed(event) {
        if (archivedFn() || !event) return undefined;
        return { by: orbit.as(orbit.me.by, "note"), press: orbit.press() };
      },
    };
    const ending = new AbortController();
    const stay = orbit.stay(orbit.me, ending.signal);
    const screen: Screen & { readonly host?: Host } = {
      el, input: undefined, host: ui.host, signal: ending.signal, stands, pressed: () => undefined, title() {}, close() {},
    };
    draw(text, screen, stay);
    await settle(world, ui.flushFrames);
    return { el, unmount() { ending.abort(); el.remove(); } };
  };

  return { world, ui, orbit, pages, call, mountOrbit };
}

test("task block ticks to finish with undo, reopens on second tick, and stays read-only in archived notes", { tags: ["component.kinds"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    const made = await bench.call(createTask, { title: "Proofread cover", due: "2026-12-31", tags: ["print"] });
    const key = made.out.tasks[0]!;
    const body = `task: Proofread cover\nid: ${key}`;
    const notePath = "Notes/Cover.md";
    bench.pages.files.set(notePath, `# Cover\n\n\`\`\`orbit\n${body}\n\`\`\`\n`);

    const block = await bench.mountOrbit(body, notePath);
    assert.match(block.el.textContent ?? "", /Proofread cover/);
    const tick = block.el.querySelector<HTMLButtonElement>("button[role=checkbox]");
    assert.ok(tick, "expected checkbox button for task block");
    assert.equal(tick.getAttribute("aria-checked"), "false");

    tick.click();
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal((await bench.call(getTask, { task: key })).out.fields!.status, "done");

    const undoBtn = bench.ui.win.document.querySelector<HTMLButtonElement>(".orbit-toast button");
    assert.ok(undoBtn, "expected Undo button after ticking task");
    undoBtn.click();
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal((await bench.call(getTask, { task: key })).out.fields!.status, "todo");

    const tickAgain = block.el.querySelector<HTMLButtonElement>("button[role=checkbox]")!;
    tickAgain.click();
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal((await bench.call(getTask, { task: key })).out.fields!.status, "done");

    const tickReopen = block.el.querySelector<HTMLButtonElement>("button[role=checkbox]")!;
    tickReopen.click();
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal((await bench.call(getTask, { task: key })).out.fields!.status, "todo");

    const archivedPathNote = "Archive/Cover.md";
    bench.pages.files.set(archivedPathNote, `# Cover\n\n\`\`\`orbit\n${body}\n\`\`\`\n`);
    const archivedBlock = await bench.mountOrbit(body, archivedPathNote);
    const archivedTick = archivedBlock.el.querySelector<HTMLButtonElement>("button[role=checkbox]");
    assert.equal(archivedTick, null, "archived note should not render an active task checkbox");

    const agent = bench.orbit.as({ person: "ada", agent: { id: "helper", model: "test" } }, "agent");
    await assert.rejects(
      bench.world.finish(agent.call(finishTask, { tasks: [key] })),
      (err: unknown) => err instanceof Error && /person/i.test(err.message),
    );
    block.unmount();
    archivedBlock.unmount();
  } finally {
    bench.ui.dispose();
    await bench.world.finish(bench.orbit.close());
  }
});

test("task.create note act resolves project names and tags, and refuses team assignee line in solo mode", { tags: ["component.kinds"] }, async () => {
  const team = await openBench("team", "zh");
  try {
    await team.call(createProject, { name: "候鸟手册" });
    await team.call(createTask, { title: "初稿", tags: ["校对"] });
    await settle(team.world, team.ui.flushFrames);

    const listed = (await team.call(listKinds, {})).out;
    assert.ok(listed.kinds.some(k => k.name === "task"), "task kind registered");
    assert.ok(listed.kinds.some(k => k.name === "tasks"), "tasks kind registered");
    assert.ok(listed.acts.some(a => a.does === "task.create"), "task.create act registered");

    const btnBody = "button: 新建\ndoes: task.create\ntitle: 印前检查\nproject: 候鸟手册\ntags: 校对";
    const checked = (await team.call(checkBlocks, { text: btnBody })).out;
    assert.deepEqual(checked.blocks[0]!.findings.filter(f => f.level === "wrong"), []);
    const btnPath = "Notes/MakeTask.md";
    team.pages.files.set(btnPath, `\`\`\`orbit\n${btnBody}\n\`\`\`\n`);
    const btnBlock = await team.mountOrbit(btnBody, btnPath);
    const btn = btnBlock.el.querySelector<HTMLButtonElement>("[data-orbit-button] button.orbit-button");
    assert.ok(btn, "expected button for task.create block");
    btn.click();
    await settle(team.world, team.ui.flushFrames);
    const createdList = (await team.call(listTasks, { search: "印前检查" })).out.tasks;
    assert.equal(createdList.length, 1, "button press should create task via task.create");
    assert.equal(createdList[0]!.title, "印前检查");
    btnBlock.unmount();

    const notePath = "Notes/TaskCheck.md";
    const taskId = (await team.call(createTask, { title: "样书核对" })).out.tasks[0]!;
    team.pages.files.set(notePath, `\`\`\`orbit\ntask: 样书核对\nid: ${taskId}\n\`\`\`\n`);
    const found = (await team.call(checkBlocks, { file: notePath })).out;
    const frozen = (await team.call(getBlock, { file: notePath, at: found.blocks[0]!.at! })).out;
    assert.match(frozen.markdown, /样书核对/);
  } finally {
    team.ui.dispose();
    await team.world.finish(team.orbit.close());
  }

  const solo = await openBench("solo", "zh");
  try {
    const checked = (await solo.call(checkBlocks, { text: "button: 新建\ndoes: task.create\ntitle: 独自完成\nassignee: 沈以宁" })).out;
    assert.ok(checked.blocks[0]!.findings.some(f => f.code === "alone"), "solo refuses team-only assignee line on task.create");
  } finally {
    solo.ui.dispose();
    await solo.world.finish(solo.orbit.close());
  }
});

test("private tasks stay hidden in shared task blocks, to-text output, and cached tag names", { tags: ["component.kinds"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    bench.orbit.setRole("maintainer");
    const secretId = "task:secret-owner-1" as TaskKey;
    await bench.call(oldTaskWriter.team, {
      key: secretId,
      private: true,
      record: {
        from: "old-team",
        place: "Private/Diary.md",
        at: "2026-12-20T00:00:00Z",
        by: { person: "ada" },
        values: {
          title: "Owner Secret Task", status: "todo", priority: "none", tags: ["SecretDiary"],
          description: "", assignees: [], names: {}, files: [], related: [], prerequisites: [],
          editors: [], archived: false, accepted: false, parent: null, project: null, due: null,
          start: null, estimate: null, rank: "m", askedBy: null, acceptor: null, editing: null,
          repeat: null, repeatedFrom: null,
        },
      },
    }, { press: bench.orbit.press() });
    await bench.call(createTask, { title: "Public Task", tags: ["PublicTag"] });
    await settle(bench.world, bench.ui.flushFrames);

    const sharedNote = "Notes/Shared.md";
    bench.pages.files.set(sharedNote, `\`\`\`orbit\ntask: Check\nid: ${secretId}\n\`\`\`\n`);
    const found = (await bench.call(checkBlocks, { file: sharedNote })).out;
    const frozen = (await bench.call(getBlock, { file: sharedNote, at: found.blocks[0]!.at! })).out;
    assert.doesNotMatch(frozen.markdown, /Owner Secret Task/);
    assert.doesNotMatch(frozen.says, /Owner Secret Task/);

    const converted = (await bench.call(toText, { file: sharedNote, at: found.blocks[0]!.at! })).out;
    assert.doesNotMatch(converted.markdown, /Owner Secret Task/);
    assert.doesNotMatch(bench.pages.files.get(sharedNote) ?? "", /Owner Secret Task/);

    const privateNote = "Private/Diary.md";
    bench.pages.files.set(privateNote, `\`\`\`orbit\ntask: Check\nid: ${secretId}\n\`\`\`\n`);
    const privFound = (await bench.call(checkBlocks, { file: privateNote })).out;
    const privFrozen = (await bench.call(getBlock, { file: privateNote, at: privFound.blocks[0]!.at! })).out;
    assert.match(privFrozen.markdown, /Owner Secret Task/);

    const agent = bench.orbit.as({ person: "bob", agent: { id: "helper", model: "test" } }, "agent");
    const checked = (await bench.world.finish(agent.call(checkBlocks, { text: "tasks: Check\ntags: Missing" }))).out;
    const allSays = checked.blocks[0]!.findings.map(f => f.says).join("\n");
    assert.doesNotMatch(allSays, /SecretDiary/);
    assert.match(allSays, /PublicTag/);
  } finally {
    bench.ui.dispose();
    await bench.world.finish(bench.orbit.close());
  }
});
