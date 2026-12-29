import assert from "node:assert/strict";
import { test } from "node:test";
import { signal as preactSignal } from "@preact/signals";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import { checkBlocks, getBlock, orbitFence, toText, type NotePlace } from "../../../src/contracts/component.ts";
import { archivedPath } from "../../../src/contracts/document.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, finishTask, getTask, oldTaskWriter } from "../../../src/contracts/task.ts";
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

test("tasks block lists tasks via board.list, shows query and hidden done count, ticks to finish with undo, and freezes to Markdown", { tags: ["component.kinds"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    const proj = (await bench.call(createProject, { name: "Shorebird Guide" })).out.project;
    const openKey = (await bench.call(createTask, { title: "Check map legend", project: proj, priority: "high" })).out.tasks[0]!;
    const doneKey = (await bench.call(createTask, { title: "Select paper stock", project: proj })).out.tasks[0]!;
    const doneRev = (await bench.call(getTask, { task: doneKey })).out.revision;
    await bench.call(finishTask, { tasks: [doneKey] }, { expect: doneRev });
    await settle(bench.world, bench.ui.flushFrames);

    const body = "tasks: Shorebird open\nproject: Shorebird Guide\ngroup: status";
    const notePath = "Notes/Guide.md";
    bench.pages.files.set(notePath, `# Guide\n\n\`\`\`orbit\n${body}\n\`\`\`\n`);

    const block = await bench.mountOrbit(body, notePath);
    const text = block.el.textContent ?? "";
    assert.match(text, /Check map legend/);
    assert.doesNotMatch(text, /Select paper stock/);
    assert.match(text, /1 more is done/);
    assert.match(text, /project Shorebird Guide/i);

    const tick = block.el.querySelector<HTMLButtonElement>("button[role=checkbox]");
    assert.ok(tick, "expected tick checkbox in tasks block");
    tick.click();
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal((await bench.call(getTask, { task: openKey })).out.fields!.status, "done");

    const undoBtn = bench.ui.win.document.querySelector<HTMLButtonElement>(".orbit-toast button");
    assert.ok(undoBtn, "expected Undo button after ticking row in tasks block");
    undoBtn.click();
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal((await bench.call(getTask, { task: openKey })).out.fields!.status, "todo");

    const checked = (await bench.call(checkBlocks, { file: notePath })).out;
    const frozen = (await bench.call(getBlock, { file: notePath, at: checked.blocks[0]!.at! })).out;
    assert.match(frozen.markdown, /Check map legend/);
    assert.match(frozen.markdown, /另有 1 项已完成|1 more is done/);

    const redundant = (await bench.call(checkBlocks, { text: "tasks: Bad\nstatus: done\ndone: 5" })).out;
    assert.ok(redundant.blocks[0]!.findings.some(f => f.level === "wrong" && f.repair), "redundant done with status yields repairable finding");

    block.unmount();
  } finally {
    bench.ui.dispose();
    await bench.world.finish(bench.orbit.close());
  }
});

test("tasks block in solo workspace omits colleagues and uses Agent wording", { tags: ["component.kinds"] }, async () => {
  const solo = await openBench("solo", "en");
  try {
    await solo.call(createTask, { title: "Draft chapter one" });
    await settle(solo.world, solo.ui.flushFrames);
    const body = "tasks: Solo work\nassignee: me";
    const notePath = "Notes/Solo.md";
    solo.pages.files.set(notePath, `\`\`\`orbit\n${body}\n\`\`\`\n`);

    const block = await solo.mountOrbit(body, notePath);
    const text = block.el.textContent ?? "";
    assert.match(text, /Draft chapter one/);
    assert.match(text, /without an agent/i);
    assert.doesNotMatch(text, /Assignee/i);
    block.unmount();
  } finally {
    solo.ui.dispose();
    await solo.world.finish(solo.orbit.close());
  }
});

test("tasks block excludes owner-private tasks from shared notes and to-text while showing them in private notes", { tags: ["component.kinds"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    bench.orbit.setRole("maintainer");
    await bench.call(createTask, { title: "Shared milestone" });
    await bench.call(oldTaskWriter.team, {
      key: "task:secret-board-1",
      private: true,
      record: {
        from: "old-team",
        place: "Private/Mine.md",
        at: "2026-12-20T00:00:00Z",
        by: { person: "ada" },
        values: {
          title: "Hidden private task", status: "todo", priority: "none", tags: [],
          description: "", assignees: [], names: {}, files: [], related: [], prerequisites: [],
          editors: [], archived: false, accepted: false, parent: null, project: null, due: null,
          start: null, estimate: null, rank: "m", askedBy: null, acceptor: null, editing: null,
          repeat: null, repeatedFrom: null,
        },
      },
    }, { press: bench.orbit.press() });
    await settle(bench.world, bench.ui.flushFrames);

    const sharedNote = "Notes/TeamPlan.md";
    bench.pages.files.set(sharedNote, "```orbit\ntasks: Open\n```\n");
    const checked = (await bench.call(checkBlocks, { file: sharedNote })).out;
    const frozen = (await bench.call(getBlock, { file: sharedNote, at: checked.blocks[0]!.at! })).out;
    assert.match(frozen.markdown, /Shared milestone/);
    assert.doesNotMatch(frozen.markdown, /Hidden private task/);

    const converted = (await bench.call(toText, { file: sharedNote, at: checked.blocks[0]!.at! })).out;
    assert.match(converted.markdown, /Shared milestone/);
    assert.doesNotMatch(converted.markdown, /Hidden private task/);

    const privateNote = "Private/Mine.md";
    bench.pages.files.set(privateNote, "```orbit\ntasks: Open\n```\n");
    const privChecked = (await bench.call(checkBlocks, { file: privateNote })).out;
    const privFrozen = (await bench.call(getBlock, { file: privateNote, at: privChecked.blocks[0]!.at! })).out;
    assert.match(privFrozen.markdown, /Hidden private task/);
  } finally {
    bench.ui.dispose();
    await bench.world.finish(bench.orbit.close());
  }
});
