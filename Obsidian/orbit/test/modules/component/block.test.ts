import assert from "node:assert/strict";
import test from "node:test";
import { signal as preactSignal } from "@preact/signals";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import {
  acts, componentModule, kinds, orbitFence,
  type KindCode, type KindData, type NotePlace, type NotePress, type PressAct, type PressOutcome, type Shown,
} from "../../../src/contracts/component.ts";
import {
  contract, filesChanged, give, implement, offer, operation, shape, signal, text,
  type Context, type FileChange, type Module, type Screen, type Stop,
} from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { words } from "../../../src/shared/block/words.ts";
import { source } from "../../../src/shared/block/sources.ts";
import type { Ground } from "../../../src/ui/component.ts";
import { screens, type Host } from "../../../src/ui/host.ts";
import { Life, type Win } from "../../../src/ui/life.ts";
import { Questions, type AskResult } from "../../../src/modules/component/ask.ts";
import { mountBlock, type BlockMountOptions, type WatchNear } from "../../../src/modules/component/block.ts";
import { archivedPath } from "../../../src/contracts/document.ts";
import { genuiModule } from "../../../src/contracts/genui.ts";
import {
  blockBody, BlockRegistry, calledTable, headingsOf, locateBlockInTree, orbitBlocksOf, tableBlock, tableTarget,
} from "../../../src/modules/component/world.ts";
import { fakeClock, fakeKeep, fakeFrame } from "../../ui/fakes.ts";
import { World } from "../../kit/world/world.ts";
import { Desk, desk } from "../docmodel/desk.ts";

const sampleRead = operation({
  id: "demo.sample",
  feature: "demo.sample",
  does: "read",
  agent: "may",
  name: words("Sample", "示例"),
  what: words("Sample read", "示例读取"),
  input: shape({ filter: text(40) }),
  output: shape({ n: text(40) }),
});
const turned = signal<null>({ id: "demo.turned", feature: "demo.sample", name: words("Turned", "已变更") });

function domHost() {
  const dom = createDom({ language: "en" });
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
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const sizeObservers = new Set<(size: { width: number; height: number }) => void>();
  mutable["ResizeObserver"] = class {
    #cb: (entries: readonly { target: Element; borderBoxSize: readonly { inlineSize: number; blockSize: number }[] }[]) => void;
    #els = new Set<Element>();
    constructor(cb: (entries: readonly { target: Element; borderBoxSize: readonly { inlineSize: number; blockSize: number }[] }[]) => void) { this.#cb = cb; }
    observe(el: Element) { this.#els.add(el); sizeObservers.add(size => { if (this.#els.has(el)) this.#cb([{ target: el, borderBoxSize: [{ inlineSize: size.width, blockSize: size.height }] }]); }); }
    unobserve(el: Element) { this.#els.delete(el); }
    disconnect() { this.#els.clear(); }
  };
  const flushFrames = () => {
    for (let i = 0; i < 10 && frames.size > 0; i += 1) {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn(0);
    }
  };
  const emitSize = (height: number, width = 700) => { for (const fn of sizeObservers) fn({ width, height }); };
  const clock = fakeClock(), keep = fakeKeep(), language = preactSignal<"zh" | "en">("en");
  const errors: unknown[] = [];
  const around = { win: preactSignal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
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
  return { dom, win, ground, host, life, errors, flushFrames, emitSize, dispose };
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise(resolve => setTimeout(resolve, 0));
}

test("Questions shares one subscription for equal wants, batches to one frame, renews on signal, and stops when the last leaves", { tags: ["component.block"] }, () => {
  const followed: string[] = [];
  const tells: ((result: AskResult) => void)[] = [];
  const frames: (() => void)[] = [];
  const signalListeners = new Set<() => void>();
  let stopped = 0;

  const questions = new Questions(
    (ask, tell) => {
      followed.push(`${ask.read.id}:${JSON.stringify(ask.with)}`);
      tells.push(tell);
      return () => { stopped += 1; };
    },
    run => { frames.push(run); },
    (_sig, hear) => {
      signalListeners.add(hear);
      return () => { signalListeners.delete(hear); };
    },
  );

  const gotA: AskResult[] = [];
  const gotB: AskResult[] = [];
  const stopA = questions.near({ read: sampleRead, with: { filter: "open" }, renews: turned }, r => gotA.push(r));
  const stopB = questions.near({ read: sampleRead, with: { filter: "open" }, renews: turned }, r => gotB.push(r));

  assert.equal(followed.length, 1);
  assert.equal(questions.open, 1);

  tells[0]!({ ok: true, answer: { n: "1" } });
  tells[0]!({ ok: true, answer: { n: "2" } });
  assert.equal(gotA.length, 0, "coalesced until frame");
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.deepEqual(gotA, [{ ok: true, answer: { n: "2" } }]);
  assert.deepEqual(gotB, [{ ok: true, answer: { n: "2" } }]);

  const gotC: AskResult[] = [];
  const stopC = questions.near({ read: sampleRead, with: { filter: "open" }, renews: turned }, r => gotC.push(r));
  assert.deepEqual(gotC, [{ ok: true, answer: { n: "2" } }], "late subscriber gets cached value immediately");

  for (const listener of [...signalListeners]) listener();
  assert.equal(stopped, 1, "renews stops the old subscription");
  assert.equal(followed.length, 2, "renews starts a fresh subscription");
  tells[1]!({ ok: true, answer: { n: "3" } });
  frames.shift()!();
  assert.deepEqual(gotA.at(-1), { ok: true, answer: { n: "3" } });

  stopA();
  stopB();
  assert.equal(questions.open, 1);
  stopC();
  assert.equal(questions.open, 0);
  assert.equal(stopped, 2);
  assert.equal(signalListeners.size, 0);
});

test("table resolution names tables under headings, distinguishes two tables in one note, and respects archived paths", { tags: ["component.block"] }, () => {
  const md = [
    "# 东滩",
    "",
    "| 物种 | 数量 |",
    "| --- | ---: |",
    "| 黑腹滨鹬 | 14 |",
    "",
    "```orbit",
    "form: 东滩记录",
    "```",
    "",
    "| 日期 | 备注 |",
    "| --- | --- |",
    "| 2026-12-29 | 晴 |",
    "",
    "```orbit",
    "form: 备注记录",
    "```",
  ].join("\n") + "\n";

  const tree = parse(md);
  const blocks = orbitBlocksOf(tree);
  assert.equal(blocks.length, 2);
  assert.equal(blockBody(tree, blocks[0]!), "form: 东滩记录");

  const first = locateBlockInTree(tree, "form: 东滩记录", null)!;
  const second = locateBlockInTree(tree, "form: 备注记录", null)!;
  const t1 = tableBlock(tree, tree.locate(first).from, { table: "above" })!;
  const t2 = tableBlock(tree, tree.locate(second).from, { table: "above" })!;
  assert.notEqual(t1, t2);

  const target1 = tableTarget(tree, "Birds.md", "v1", t1, "zh")!;
  const target2 = tableTarget(tree, "Birds.md", "v1", t2, "zh")!;
  assert.equal(target1.target!.called, "“东滩”下面的表");
  assert.equal(target2.target!.called, "“东滩”下面的第 2 张表");
  assert.equal(calledTable(tree, t2, target2.table.columns, "en"), "the table no. 2 under “东滩”");

  assert.deepEqual(headingsOf(tree), [{ text: "东滩", level: 1, line: 0 }]);
  assert.equal(archivedPath("Archive/2025/Notes.md"), true);
  assert.equal(archivedPath("项目/归档/旧笔记.md"), true);
  assert.equal(archivedPath("Projects/Active.md"), false);
});

const liveListKindData: KindData = {
  name: "live",
  words: words("Live", "实时列表"),
  when: words("Live test list.", "测试实时列表。"),
  icon: "list",
  examples: [words("live: Demo", "live: 示例")],
};

const tableEchoKindData: KindData = {
  name: "echo",
  words: words("Echo", "表格回显"),
  when: words("Reads table above.", "读取上方表格。"),
  icon: "table",
  examples: [words("echo: Summary", "echo: 汇总")],
};

const badShowsKindData: KindData = {
  name: "boom",
  words: words("Boom", "崩溃测试"),
  when: words("Throws during shows.", "渲染时抛出异常。"),
  icon: "alert-triangle",
  examples: [words("boom: Crash", "boom: 崩溃")],
};

const badWantsKindData: KindData = {
  name: "badwant",
  words: words("Bad want", "查询崩溃"),
  when: words("Throws during wants.", "查询时抛出异常。"),
  icon: "alert-triangle",
  examples: [words("badwant: Crash", "badwant: 崩溃")],
};

const todayKindData: KindData = {
  name: "dayview",
  words: words("Day", "今日"),
  when: words("Shows here.today.", "显示当前日期。"),
  icon: "calendar",
  examples: [words("dayview: Today", "dayview: 今天")],
};

const finishOp = operation({
  id: "demo.finish",
  feature: "demo.live",
  does: "reach",
  agent: "never",
  inNotes: true,
  name: words("Finish", "完成"),
  what: words("Marks a demo item done.", "标记测试条目完成。"),
  input: shape({ id: text(40) }),
  says: ({ id }, lang) => lang === "zh" ? `完成 ${id}` : `Finish ${id}`,
});

function createHarnessModules() {
  let hostCtx: Context | undefined;
  const finished: string[] = [];
  let emitFiles: ((change: FileChange) => void) | undefined;
  let askCount = 0;
  const seenDays: string[] = [];

  const liveCode: KindCode = {
    lines: {},
    wants: () => ({ ask: { read: sampleRead, with: { filter: "open" } } }),
    shows(_v, { answer }, _here, title): Shown {
      const n = (answer as { n: string } | undefined)?.n ?? "?";
      return {
        title,
        says: `Count ${n}`,
        parts: [{
          part: "list",
          head: "Item",
          facts: [],
          statusSaid: false,
          groups: [{
            name: null,
            count: 1,
            rows: [{
              id: "r1",
              text: `Row ${n}`,
              level: 0,
              state: "open",
              status: "open",
              facts: [],
              tick: { does: "demo.finish", with: { id: "r1" } },
            }],
          }],
        }],
      };
    },
  };

  const echoCode: KindCode = {
    lines: { from: { words: words("From", "来源"), takes: source() } },
    wants: values => ({ table: (values["from"] as { table: "above" | "below" } | undefined) ?? { table: "above" } }),
    shows(_v, { table }, _here, title): Shown {
      const firstVal = table?.rows[0]?.[1] ?? "none";
      return { title, says: firstVal, empty: `Table value: ${firstVal}`, parts: [] };
    },
  };

  const boomCode: KindCode = {
    lines: {},
    wants: () => ({}),
    shows() { throw new Error("shows exploded"); },
  };

  const badWantCode: KindCode = {
    lines: {},
    wants() { throw new Error("wants exploded"); },
    shows: (_v, _g, _h, title) => ({ title, says: title, parts: [] }),
  };

  const dayCode: KindCode = {
    lines: {},
    wants: () => ({}),
    shows(_v, _g, here, title): Shown {
      seenDays.push(here.today);
      return { title, says: here.today, empty: `Day ${here.today}`, parts: [] };
    },
  };

  const harnessContract = contract({
    id: "demo-harness",
    name: words("Demo harness", "测试支架"),
    what: words("Test kinds and file signal bridge.", "测试用块种类与文件信号桥。"),
    operations: { sampleRead, finishOp },
    gives: [
      give(kinds, { id: "demo.live", feature: "demo.live", data: liveListKindData }),
      give(kinds, { id: "demo.echo", feature: "demo.echo", data: tableEchoKindData }),
      give(kinds, { id: "demo.boom", feature: "demo.boom", data: badShowsKindData }),
      give(kinds, { id: "demo.badwant", feature: "demo.badwant", data: badWantsKindData }),
      give(kinds, { id: "demo.dayview", feature: "demo.dayview", data: todayKindData }),
    ],
  });

  const modules: readonly Module[] = [
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    {
      of: harnessContract,
      load: async () => ({
        default: implement(harnessContract, context => {
          hostCtx = context;
          emitFiles = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
          return {
            operations: {
              sampleRead: () => { askCount += 1; return { n: String(askCount) }; },
              finishOp: { async run({ id }) { finished.push(id); } },
            },
            gives: {
              "demo.live": liveCode,
              "demo.echo": echoCode,
              "demo.boom": boomCode,
              "demo.badwant": badWantCode,
              "demo.dayview": dayCode,
            },
          };
        }),
      }),
    },
  ];

  return {
    modules,
    get context() { return hostCtx!; },
    get askCount() { return askCount; },
    emitFiles(change: FileChange) { emitFiles!(change); },
    seenDays,
    finished,
  };
}

/** For blocks without a form; nobody presses in them unless the test says what happens then. */
const presses = (press: PressAct = async () => { throw new Error("nobody pressed"); }): BlockMountOptions["presses"] => ({ press, drafts: { at() { throw new Error("no form here"); }, heard: () => () => {} } as never });

test("mountBlock gates asks offscreen, holds last height, ignores prose edits on filesChanged, and redraws when its table changes", { tags: ["component.block"] }, async () => {
  const env = domHost();
  const harness = createHarnessModules();
  const initialNote = [
    "# Field",
    "",
    "| Species | Count |",
    "| --- | ---: |",
    "| Dunlin | 14 |",
    "",
    "```orbit",
    "echo: Count",
    "```",
    "",
    "Some prose below.",
  ].join("\n") + "\n";

  const one = await desk({ "Field.md": initialNote }, true, harness.modules);
  try {
    await one.world.finish(one.orbit.part("component").start());
    await one.world.finish(one.orbit.part("demo-harness").start());
    const registry = new BlockRegistry(harness.context);
    await registry.ready();
    assert.equal(registry.act("constructor"), null, "Map lookup never returns Object.prototype.constructor");
    assert.equal(registry.operation("__proto__"), null, "Map lookup never returns __proto__");

    let liveTell!: (near: boolean) => void;
    const liveWatch: WatchNear = (_el, _life, tell) => { liveTell = tell; return () => {}; };
    let liveDraws = 0;
    const liveEl = env.dom.document.createElement("div");
    env.dom.document.body.append(liveEl);
    const liveStop = new AbortController();
    const liveQuestions = new Questions(
      (ask, tell) => {
        const stop = harness.context.answer(ask.read, ask.with, answer => tell({ ok: true, answer }), error => tell({ ok: false, error }));
        return stop;
      },
      run => env.win.requestAnimationFrame(() => run()),
    );
    const liveScreen: Screen & { readonly host: Host } = {
      el: liveEl,
      signal: liveStop.signal,
      input: undefined,
      host: env.host,
      title() {},
      close() {},
      pressed: () => undefined,
    };

    mountBlock({
      text: "live: Offscreen test",
      screen: liveScreen,
      stay: one.orbit.stay(one.orbit.me, liveStop.signal),
      context: harness.context,
      registry,
      questions: liveQuestions,
      presses: presses(),
      watchNear: liveWatch,
      onDraw: () => { liveDraws += 1; },
    });
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(liveDraws, 0, "offscreen block does not draw");
    assert.equal(liveQuestions.open, 0, "offscreen block opens no subscription");
    assert.equal(harness.askCount, 0, "offscreen block runs no read");

    liveTell(true);
    await flushMicrotasks();
    await one.world.run();
    env.flushFrames();
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(liveDraws, 1, "entering viewport draws the block");
    assert.equal(liveQuestions.open, 1);
    assert.match(liveEl.textContent ?? "", /Row 1/);

    env.emitSize(184);
    liveTell(false);
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(liveQuestions.open, 0, "leaving viewport closes the subscription");
    assert.equal(liveEl.style.minBlockSize, "184px", "last height is held while offscreen");

    let noteText = initialNote;
    let echoDraws = 0;
    const echoEl = env.dom.document.createElement("div");
    env.dom.document.body.append(echoEl);
    const echoStop = new AbortController();
    let notePath = "Field.md";
    const stands: NotePlace = {
      get path() { return notePath; },
      around: () => ({ text: noteText, from: 6, to: 8 }),
      archived: () => false,
      pressed: () => undefined,
    };
    const echoScreen: Screen & { readonly stands: NotePlace; readonly host: Host } = {
      el: echoEl,
      signal: echoStop.signal,
      input: undefined,
      stands,
      host: env.host,
      title() {},
      close() {},
      pressed: () => undefined,
    };
    mountBlock({
      text: "echo: Count",
      screen: echoScreen,
      stay: one.orbit.stay(one.orbit.me, echoStop.signal),
      context: harness.context,
      registry,
      questions: liveQuestions,
      presses: presses(),
      watchNear: (_el, _life, tell) => { tell(true); return () => {}; },
      onDraw: () => { echoDraws += 1; },
    });
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(echoDraws, 1);
    assert.match(echoEl.textContent ?? "", /Table value: 14/);

    noteText = noteText + "a".repeat(68) + "\n";
    harness.emitFiles({ files: [{ path: "Field.md", is: "changed", origin: { is: "typed" } }], moved: [] });
    await one.world.run();
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(echoDraws, 1, "typing 68 letters elsewhere causes 0 redraws");

    noteText = noteText.replace("| Dunlin | 14 |", "| Dunlin | 29 |");
    harness.emitFiles({ files: [{ path: "Field.md", is: "changed", origin: { is: "typed" } }], moved: [] });
    await one.world.run();
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(echoDraws, 2, "editing the table above triggers redraw");
    assert.match(echoEl.textContent ?? "", /Table value: 29/);

    notePath = "Log/Field.md";
    harness.emitFiles({ files: [], moved: [{ from: "Field.md", to: "Log/Field.md", folder: false, origin: { is: "typed" } }] });
    await one.world.run();
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(echoDraws, 3, "a moved note is another place: what is pressed next goes there");

    liveStop.abort();
    echoStop.abort();
  } finally {
    env.dispose();
    await one.close();
  }
});

test("mountBlock refuses presses as stale when archived() flips after draw, and isolates shows/wants throws", { tags: ["component.block"] }, async () => {
  const env = domHost();
  const harness = createHarnessModules();
  const one = await desk({}, true, harness.modules);
  try {
    await one.world.finish(one.orbit.part("component").start());
    await one.world.finish(one.orbit.part("demo-harness").start());
    const registry = new BlockRegistry(harness.context);
    await registry.ready();
    const questions = new Questions(
      (ask, tell) => harness.context.answer(ask.read, ask.with, answer => tell({ ok: true, answer }), error => tell({ ok: false, error })),
      run => env.win.requestAnimationFrame(() => run()),
    );

    let archived = false;
    let pressActCalls = 0;
    const outcomes: PressOutcome[] = [];
    const el = env.dom.document.createElement("div");
    env.dom.document.body.append(el);
    const stop = new AbortController();
    const stands: NotePlace = {
      path: "Live.md",
      around: () => ({ text: "```orbit\nlive: Check\n```\n", from: 0, to: 2 }),
      archived: () => archived,
      pressed: () => ({ by: one.orbit.me, press: one.orbit.press() } as NotePress),
    };
    const screen: Screen & { readonly stands: NotePlace; readonly host: Host } = {
      el,
      signal: stop.signal,
      input: undefined,
      stands,
      host: env.host,
      title() {},
      close() {},
      pressed: () => one.orbit.press(),
    };
    mountBlock({
      text: "live: Check",
      screen,
      stay: one.orbit.stay(one.orbit.me, stop.signal),
      context: harness.context,
      registry,
      questions,
      presses: presses(async () => { pressActCalls += 1; return { done: true, says: "Done" }; }),
      watchNear: (_el, _life, tell) => { tell(true); return () => {}; },
    });
    await flushMicrotasks();
    await one.world.run();
    env.flushFrames();
    await flushMicrotasks();
    env.flushFrames();

    const tick = el.querySelector<HTMLButtonElement>(".orbit-component-tick");
    assert.ok(tick, "tick button rendered while live");

    archived = true;
    tick.click();
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(pressActCalls, 0, "flipped archived() blocks execution before pressAct");
    const toasts = [...env.dom.document.querySelectorAll(".orbit-toast-text")].map(n => n.textContent ?? "");
    assert.ok(toasts.some(t => /archived|归档/i.test(t)), `stale archive toast shown: ${JSON.stringify(toasts)}`);
    assert.equal(outcomes.length, 0);

    const boomEl = env.dom.document.createElement("div");
    const badWantEl = env.dom.document.createElement("div");
    const okEl = env.dom.document.createElement("div");
    env.dom.document.body.append(boomEl, badWantEl, okEl);
    for (const [targetEl, src] of [[boomEl, "boom: Crash"], [badWantEl, "badwant: Crash"], [okEl, "dayview: Still ok"]] as const) {
      mountBlock({
        text: src,
        screen: { el: targetEl, signal: stop.signal, input: undefined, host: env.host, title() {}, close() {}, pressed: () => undefined },
        stay: one.orbit.stay(one.orbit.me, stop.signal),
        context: harness.context,
        registry,
        questions,
        presses: presses(),
        watchNear: (_el, _life, tell) => { tell(true); return () => {}; },
      });
    }
    await flushMicrotasks();
    env.flushFrames();

    assert.equal(env.errors.length, 2, "both shows and wants throws reported to host");
    assert.match(boomEl.textContent ?? "", /could not be drawn|没能画出来/i);
    assert.match(badWantEl.textContent ?? "", /could not be drawn|没能画出来/i);
    assert.match(okEl.textContent ?? "", /Day 2026-12-29/, "sibling block survives throws");

    let canvasStandsResult: boolean | null = null;
    const canvasEl = env.dom.document.createElement("div");
    env.dom.document.body.append(canvasEl);
    const canvasStop = new AbortController();
    mountBlock({
      text: "live: Canvas card",
      screen: {
        el: canvasEl,
        signal: canvasStop.signal,
        input: undefined,
        stands: {
          path: "Board.canvas",
          around: () => null,
          archived: () => false,
          pressed: () => ({ by: one.orbit.me, press: one.orbit.press() } as NotePress),
        },
        host: env.host,
        title() {},
        close() {},
        pressed: () => one.orbit.press(),
      },
      stay: one.orbit.stay(one.orbit.me, canvasStop.signal),
      context: harness.context,
      registry,
      questions,
      presses: presses(async (act, _pressed, _form, hands) => {
        canvasStandsResult = await hands.stands(act.on);
        return { done: true, says: "Canvas ok" };
      }),
      watchNear: (_el, _life, tell) => { tell(true); return () => {}; },
    });
    await flushMicrotasks();
    await one.world.run();
    env.flushFrames();
    await flushMicrotasks();
    env.flushFrames();
    canvasEl.querySelector<HTMLButtonElement>(".orbit-component-tick")!.click();
    await flushMicrotasks();
    assert.equal(canvasStandsResult, true, "canvas card (around() === null) checks block text instead of rejecting as stale");
    canvasStop.abort();

    stop.abort();
  } finally {
    env.dispose();
    await one.close();
  }
});

test("a press aims at its table as the note stands now: prose elsewhere doesn't stop it, other heads do, and then the next press works", { tags: ["component.add-row"] }, async () => {
  const FORM = "```orbit\nform: Seen\n```\n", part = (name: string, bird: string) => `## ${name}\n\n| Species | Count |\n| --- | --- |\n| ${bird} | 1 |\n\n${FORM}`;
  const env = domHost(), harness = createHarnessModules(), PAGE = "Birds.md";
  const one = await desk({ [PAGE]: `# Birds\n\n${part("Red", "Godwit")}\n${part("Blue", "Knot")}\nEnd.\n` }, true, [...harness.modules, { of: genuiModule, load: () => import("../../../src/modules/genui/index.ts") }]);
  try {
    for (const id of ["component", "genui", "demo-harness"]) await one.world.finish(one.orbit.part(id).start());
    let draw!: (text: string, screen: Screen & { readonly host: Host }, stay: ReturnType<typeof one.orbit.stay>) => void;
    one.orbit.me.items(orbitFence.to, items => { const code = items.find(({ id }) => id === "component.orbit")?.code; if (code) draw = code as unknown as typeof draw; });
    await one.world.run();
    const text = () => one.pages.files.get(PAGE)!, stop = new AbortController();
    const settle = async () => { for (let turn = 0; turn < 4; turn += 1) { await one.world.run(one.world.now + 100); await flushMicrotasks(); env.flushFrames(); } };
    const forms = [0, 1].map(nth => {
      const el = env.dom.document.createElement("div");
      env.dom.document.body.append(el);
      const stands: NotePlace = {
        path: PAGE, archived: () => false, pressed: () => ({ by: one.orbit.as({ person: "ada" }, "note"), press: one.orbit.press() }),
        around: () => { const lines = text().split("\n"), from = lines.flatMap((line, at) => line === "```orbit" ? [at] : [])[nth]!; return { text: text(), from, to: from + 2 }; },
      };
      draw("form: Seen", { el, signal: stop.signal, input: undefined, host: env.host, stands, title() {}, close() {}, pressed: () => undefined }, one.orbit.stay(one.orbit.me, stop.signal));
      return el;
    });
    await settle();
    const send = async (nth: number, bird: string) => {
      const [species, count] = forms[nth]!.querySelectorAll<HTMLInputElement>("input");
      for (const [field, value] of [[species!, bird], [count!, "2"]] as const) { field.value = value; field.dispatchEvent(new (env.win as any).Event("input", { bubbles: true })); }
      await settle();
      forms[nth]!.querySelector<HTMLButtonElement>("[data-orbit-form-submit] .orbit-button")!.click();
      await settle();
    };
    one.pages.files.set(PAGE, text().replace("# Birds", "# Birds\n\nA paragraph about the tide.\n\nAnd one more.").replace("End.", "The end."));
    await send(1, "Dunlin");
    assert.match(text(), /\| Knot \| 1 \|\n\| Dunlin \| 2 \|\n/);
    assert.equal(text().split("Dunlin").length - 1, 1, "and no other table got it");
    one.pages.files.set(PAGE, text().replace("| Species | Count |", "| Species | Number |"));
    await send(0, "Curlew");
    assert.ok(!text().includes("Curlew"), "the heads of the first table are others now");
    await send(0, "Curlew");
    assert.match(text(), /\| Godwit \| 1 \|\n\| Curlew \| 2 \|\n/);
    stop.abort();
  } finally {
    env.dispose();
    await one.close();
  }
});

test("what reaches out of the vault is asked once, in its own words: no does nothing, yes does it once", { tags: ["component.block"] }, async () => {
  const env = domHost(), harness = createHarnessModules(), one = await desk({}, true, harness.modules), stop = new AbortController(), { document } = env.dom;
  try {
    for (const id of ["component", "demo-harness"]) await one.world.finish(one.orbit.part(id).start());
    let draw!: (text: string, screen: Screen & { readonly host: Host }, stay: ReturnType<typeof one.orbit.stay>) => void;
    one.orbit.me.items(orbitFence.to, items => { const code = items.find(({ id }) => id === "component.orbit")?.code; if (code) draw = code as unknown as typeof draw; });
    const settle = async () => { for (let turn = 0; turn < 4; turn += 1) { await one.world.run(one.world.now + 100); await flushMicrotasks(); env.flushFrames(); } };
    await settle();
    const el = document.createElement("div"), stands: NotePlace = { path: "Board.canvas", around: () => null, archived: () => false, pressed: () => ({ by: one.orbit.as({ person: "ada" }, "note"), press: one.orbit.press() }) };
    document.body.append(el);
    draw("live: Check", { el, signal: stop.signal, input: undefined, host: env.host, stands, title() {}, close() {}, pressed: () => undefined }, one.orbit.stay(one.orbit.me, stop.signal));
    await settle();
    for (const [answer, done] of [[0, []], [1, ["r1"]]] as const) {
      el.querySelector<HTMLButtonElement>(".orbit-component-tick")!.click();
      await settle();
      const asked = document.querySelector(".orbit-confirm");
      assert.match(asked?.textContent ?? "", /Finish r1/);
      assert.deepEqual(harness.finished, [], "nothing runs while it is asked");
      asked!.querySelectorAll<HTMLButtonElement>(".orbit-confirm-foot > button")[answer]!.click();
      await settle();
      assert.deepEqual([harness.finished, document.querySelector(".orbit-confirm")], [done, null]);
    }
    stop.abort();
  } finally {
    env.dispose();
    await one.close();
  }
});

test("a form in an embedded part of a note keeps apart from its twin in the rest of the note, and writes below its own table", { tags: ["component.add-row"] }, async () => {
  const FORM = "```orbit\nform: Seen\n```\n", part = (name: string, bird: string) => `## ${name}\n\n| Species | Count |\n| --- | --- |\n| ${bird} | 1 |\n\n${FORM}`, PAGE = "Birds.md";
  const env = domHost(), harness = createHarnessModules();
  class Shown extends Desk {
    override setup() {
      const base = super.setup();
      return { ...base, services: [...base.services!, offer(screens, { host: env.host, note: preactSignal(null), notes: { text: async (path: string) => this.pages.files.get(path) ?? null }, stay: (until: AbortSignal) => this.orbit.stay(this.orbit.me, until), pressed: () => undefined } as never)] };
    }
  }
  const one = new Shown(new World(), undefined, true, [...harness.modules, { of: genuiModule, load: () => import("../../../src/modules/genui/index.ts") }]);
  one.pages.files.set(PAGE, `---\ntags: [birds]\n---\n# Birds\n\n${part("Red", "Godwit")}\n${part("Blue", "Knot")}\nEnd.\n`);
  try {
    await one.open();
    for (const id of ["component", "genui", "demo-harness"]) await one.world.finish(one.orbit.part(id).start());
    let draw!: (text: string, screen: Screen & { readonly host: Host }, stay: ReturnType<typeof one.orbit.stay>) => void;
    one.orbit.me.items(orbitFence.to, items => { const code = items.find(({ id }) => id === "component.orbit")?.code; if (code) draw = code as unknown as typeof draw; });
    const text = () => one.pages.files.get(PAGE)!, stop = new AbortController();
    const settle = async () => { for (let turn = 0; turn < 5; turn += 1) { await one.world.run(one.world.now + 100); await flushMicrotasks(); env.flushFrames(); } };
    await settle();
    const show = (seen: () => string, nth: number) => {
      const el = env.dom.document.createElement("div");
      env.dom.document.body.append(el);
      const around = () => { const lines = seen().split("\n"), from = lines.flatMap((line, at) => line === "```orbit" ? [at] : [])[nth]!; return { text: seen(), from, to: from + 2 }; };
      const stands: NotePlace = { path: PAGE, archived: () => false, pressed: () => ({ by: one.orbit.as({ person: "ada" }, "note"), press: one.orbit.press() }), around };
      draw("form: Seen", { el, signal: stop.signal, input: undefined, host: env.host, stands, title() {}, close() {}, pressed: () => undefined }, one.orbit.stay(one.orbit.me, stop.signal));
      return el;
    };
    const fields = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>("input")], type = async (el: HTMLElement, words: readonly string[]) => {
      fields(el).forEach((field, at) => { field.value = words[at]!; for (const what of ["input", "change", "blur", "focusout"]) field.dispatchEvent(new (env.win as any).Event(what, { bubbles: what !== "blur" })); });
      await settle();
    };
    const whole = show(text, 0), embed = show(() => text().slice(text().indexOf("## Blue"), text().indexOf("End.")), 0);
    await settle();
    await type(whole, ["Ruff", "3"]);
    assert.deepEqual(fields(embed).map(({ value }) => value), ["", ""], "the words belong to the first form");
    await type(embed, ["Dunlin", "2"]);
    embed.querySelector<HTMLButtonElement>("[data-orbit-form-submit] .orbit-button")!.click();
    await settle();
    assert.match(text(), /\| Knot \| 1 \|\n\| Dunlin \| 2 \|\n/, env.dom.document.body.textContent ?? "");
    assert.deepEqual([text().split("Dunlin").length - 1, fields(whole).map(({ value }) => value), fields(embed).map(({ value }) => value)], [1, ["Ruff", "3"], ["", ""]]);
    stop.abort();
  } finally {
    env.dispose();
    await one.close();
  }
});

test("a block whose place is not yet in the page draws, so a second form of a note stands when it opens", { tags: ["component.block"] }, async () => {
  const env = domHost();
  const harness = createHarnessModules();
  const initialNote = "# Field\n\n| Species | Count |\n| --- | ---: |\n| Dunlin | 14 |\n\n```orbit\necho: Count\n```\n\nSome prose below.\n";
  const one = await desk({ "Field.md": initialNote }, true, harness.modules);
  try {
    await one.world.finish(one.orbit.part("component").start());
    await one.world.finish(one.orbit.part("demo-harness").start());
    const registry = new BlockRegistry(harness.context);
    await registry.ready();
    const stop = new AbortController();
    const el = env.dom.document.createElement("div");
    let draws = 0;
    const asks = new Questions(
      (ask, tell) => harness.context.answer(ask.read, ask.with, answer => tell({ ok: true, answer }), error => tell({ ok: false, error })),
      run => env.win.requestAnimationFrame(() => run()),
    );
    const stands: NotePlace = {
      path: "Field.md",
      around: () => ({ text: initialNote, from: 6, to: 8 }),
      archived: () => false,
      pressed: () => undefined,
    };
    const screen: Screen & { readonly stands: NotePlace; readonly host: Host } = {
      el, signal: stop.signal, input: undefined, stands, host: env.host, title() {}, close() {}, pressed: () => undefined,
    };
    assert.equal(el.isConnected, false, "the section is not yet in the page");
    mountBlock({
      text: "echo: Count",
      screen,
      stay: one.orbit.stay(one.orbit.me, stop.signal),
      context: harness.context,
      registry,
      questions: asks,
      presses: presses(),
      onDraw: () => { draws += 1; },
    });
    await flushMicrotasks();
    env.flushFrames();
    assert.equal(draws, 1, "an element with no place yet has nothing to measure, so its block draws instead of staying blank");
    assert.match(el.textContent ?? "", /Table value: 14/);
    env.dom.document.body.append(el);
    await flushMicrotasks();
    env.flushFrames();
    assert.match(el.textContent ?? "", /Table value: 14/, "the block stays drawn once its section stands in the page");
    stop.abort();
  } finally {
    env.dispose();
    await one.close();
  }
});

test("component.orbit shares one midnight alarm across mounted blocks, refreshes today on rollover, and leaves zero timers when unmounted", { tags: ["component.block"] }, async () => {
  const env = domHost();
  const harness = createHarnessModules();
  const one = await desk({}, true, harness.modules);
  try {
    await one.world.finish(one.orbit.part("component").start());
    await one.world.finish(one.orbit.part("demo-harness").start());
    assert.equal(one.orbit.count()["timers"], 0, "no midnight timer when 0 blocks are mounted");

    let drawFence!: (text: string, screen: Screen & { readonly host: Host }, stay: ReturnType<typeof one.orbit.stay>) => void;
    const stopItems = one.orbit.me.items(orbitFence.to, items => {
      const hit = items.find(i => i.id === "component.orbit");
      if (hit?.code) drawFence = hit.code as unknown as typeof drawFence;
    });
    await one.world.run();
    assert.ok(drawFence, "component.orbit fence registered");

    const stopA = new AbortController();
    const stopB = new AbortController();
    const elA = env.dom.document.createElement("div");
    const elB = env.dom.document.createElement("div");
    env.dom.document.body.append(elA, elB);

    drawFence("dayview: First", { el: elA, signal: stopA.signal, input: undefined, host: env.host, title() {}, close() {}, pressed: () => undefined }, one.orbit.stay(one.orbit.me, stopA.signal));
    drawFence("dayview: Second", { el: elB, signal: stopB.signal, input: undefined, host: env.host, title() {}, close() {}, pressed: () => undefined }, one.orbit.stay(one.orbit.me, stopB.signal));
    await one.world.run(one.world.now + 100);
    await flushMicrotasks();
    env.flushFrames();

    assert.equal(one.orbit.count()["timers"], 1, "two mounted blocks share one midnight alarm");
    assert.match(elA.textContent ?? "", /Day 2026-12-29/);

    await one.world.run(one.world.now + 24 * 3_600_000 + 2_000);
    await flushMicrotasks();
    env.flushFrames();
    assert.match(elA.textContent ?? "", /Day 2026-12-30/, "midnight alarm refreshes today on mounted blocks");
    assert.match(elB.textContent ?? "", /Day 2026-12-30/);

    stopA.abort();
    assert.equal(one.orbit.count()["timers"], 1, "alarm stays while second block is mounted");
    stopB.abort();
    assert.equal(one.orbit.count()["timers"], 0, "alarm is forgotten once last block unmounts");
    stopItems();
    await one.world.run();
  } finally {
    env.dispose();
    await one.close();
  }
});
