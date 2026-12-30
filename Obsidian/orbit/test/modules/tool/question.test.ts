import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stopRequest } from "../../../src/contracts/agent.ts";
import { openItem, openNote } from "../../../src/contracts/detail.ts";
import { waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import {
  approvals, asksBecause, createApproval, keepPlan, openPlan, planDialog, plans, staysBecause,
  steps as stepsPoint, toolModule, undoSteps,
  type Change, type Plan, type Proposal, type Step, type Steps,
} from "../../../src/contracts/tool.ts";
import {
  agentEntry, contract, day, flag, implement, key, maybe, offer, one, operation, shape, text, undo, whole,
  type AnyOperation, type Context, type Draw, type Item, type Json, type Key, type Module, type Of, type Speaker, type Type,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import {
  agentLabel, canAllowNow, collectReasons, directDependencies, fieldsOfStep, GUARD_MS,
  hasAlwaysAskReason, questionFingerprint, reasonsLine, rewriteMark, summarizeSteps,
  targetOfStep, toggleSelection,
} from "../../../src/modules/tool/view/words.ts";
import { drawAskSteps } from "../../../src/modules/tool/view/shared.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { add, deskModule, notes, rename, stamp, start, words as kw } from "../../kernel/review/desk.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const makeStep = (overrides: Partial<Step> = {}): Step => ({
  operation: "task.create",
  input: { title: "Ask the harbour office about the fee" },
  says: { zh: "新建任务“询问港口费用”", en: "Create task “Ask the harbour office about the fee”" },
  texts: null,
  because: [],
  question: null,
  shown: "digest-1",
  state: "next",
  why: null,
  act: null,
  out: null,
  ...overrides,
});

const makePlan = (overrides: Partial<Plan> = {}): Plan => ({
  plan: "plan:demo1",
  state: "waits",
  agent: { id: "alphaino", model: "claude-sonnet", session: "run:1" },
  steps: [makeStep()],
  session: "session-1",
  until: "2026-12-30T12:00:00.000Z",
  why: null,
  said: null,
  on: "request:req1",
  chosen: [1],
  asked: [1],
  question: "question:q1",
  $: {
    of: "tool.plans",
    open: [],
    made: { act: "act:1", at: "2026-12-29T12:00:00.000Z", by: { person: "me" }, device: "dev", n: 1 },
    last: { act: "act:1", at: "2026-12-29T12:00:00.000Z", by: { person: "me" }, device: "dev", n: 1 },
    revision: "rev:1",
    private: false,
  } as unknown as Plan["$"],
  ...overrides,
});

test("summarizeSteps uses each sentence up to two changes and groups by kind from three upward in both languages", { tags: ["tool.changes", "agent.approval"] }, () => {
  const createOp = operation({
    id: "task.create", feature: "task.create", does: "write", agent: "may",
    name: { zh: "新建任务", en: "Create a task" }, what: { zh: "新建任务", en: "Create a task" },
    input: shape({ title: text(200, { zh: "标题", en: "Title" }) }), writes: [],
    says: (_, lang) => lang === "zh" ? "新建任务" : "Create a task",
  });
  const commentOp = operation({
    id: "comment.create", feature: "comment.add", does: "write", agent: "may",
    name: { zh: "写评论", en: "Write a comment" }, what: { zh: "写评论", en: "Write a comment" },
    input: shape({ text: text(200) }), writes: [],
    says: (_, lang) => lang === "zh" ? "写评论" : "Write a comment",
  });
  const ops = new Map<string, AnyOperation>([[createOp.id, createOp], [commentOp.id, commentOp]]);

  const zero = summarizeSteps(agentLabel("alphaino"), [], ops);
  assert.deepEqual(zero, ["没有选中任何一项修改。", "No changes are selected."]);

  const one = summarizeSteps(agentLabel("alphaino"), [makeStep()], ops);
  assert.equal(one[0], "AlphainO想要新建任务“询问港口费用”。");
  assert.equal(one[1], "AlphainO wants to create task “Ask the harbour office about the fee”.");

  const two = summarizeSteps(agentLabel("alphaino"), [
    makeStep(),
    makeStep({ says: { zh: "修改笔记《Harbour study》", en: "Change the note “Harbour study”" } }),
  ], ops);
  assert.equal(two[0], "AlphainO想要新建任务“询问港口费用”，并修改笔记《Harbour study》。");
  assert.equal(two[1], "AlphainO wants to create task “Ask the harbour office about the fee” and change the note “Harbour study”.");

  const many = summarizeSteps(agentLabel("alphaino"), [
    ...Array.from({ length: 12 }, () => makeStep({ operation: "task.create" })),
    ...Array.from({ length: 3 }, () => makeStep({ operation: "comment.create" })),
  ], ops);
  assert.equal(many[0], "AlphainO想要新建任务（12）、写评论（3）。");
  assert.equal(many[1], "AlphainO wants to create a task (12), write a comment (3).");
});

test("toggleSelection cascades unchecking to dependents and re-checking to prerequisites", { tags: ["agent.approval"] }, () => {
  const steps: readonly Step[] = [
    makeStep({ input: { title: "First" } }),
    makeStep({ input: { parent: { $step: 1, get: "task" }, title: "Child" } }),
    makeStep({ input: { title: "Independent" } }),
    makeStep({ input: { parent: { $step: 2, get: "task" }, title: "Grandchild" } }),
  ];
  assert.deepEqual(directDependencies(steps).get(2), [1]);
  assert.deepEqual(directDependencies(steps).get(4), [2]);
  assert.deepEqual(toggleSelection(steps, [1, 2, 3, 4], 1, false), [3]);
  assert.deepEqual(toggleSelection(steps, [3], 4, true), [1, 2, 3, 4]);
});

test("canAllowNow enforces waiting state, non-empty selection, asked=chosen sync, deduplicated questions, and 500ms press guard", { tags: ["agent.approval"] }, () => {
  const base = makePlan({
    steps: [
      makeStep({ question: "question:s1" }),
      makeStep({ question: null }),
    ],
    chosen: [1, 2],
    asked: [1, 2],
    question: "question:plan",
  });
  assert.deepEqual(canAllowNow(base, 1000, 1000 + GUARD_MS), { ok: false, reason: "guard" });
  assert.deepEqual(canAllowNow(base, 1499, 1500), { ok: false, reason: "guard" });
  assert.deepEqual(canAllowNow(base, 1500, 1500), { ok: true, questions: ["question:plan", "question:s1"] });
  assert.deepEqual(canAllowNow({ ...base, chosen: [] }, 2000, 1500), { ok: false, reason: "empty" });
  assert.deepEqual(canAllowNow({ ...base, asked: [1] }, 2000, 1500), { ok: false, reason: "syncing" });
  assert.deepEqual(canAllowNow({ ...base, question: null }, 2000, 1500), { ok: false, reason: "syncing" });
  assert.deepEqual(canAllowNow({ ...base, state: "over" }, 2000, 1500), { ok: false, reason: "over" });
});

test("fieldsOfStep reads declared bilingual field labels, formats $step references, and skips raw note edits when diff is shown", { tags: ["tool.changes", "agent.approval"] }, () => {
  const op = operation({
    id: "task.create", feature: "task.create", does: "write", agent: "may",
    name: { zh: "新建任务", en: "Create a task" }, what: { zh: "新建任务", en: "Create a task" },
    input: shape({
      title: text(200, { zh: "标题", en: "Title" }),
      parent: text(200, { zh: "上级任务", en: "Parent task" }),
    }),
    writes: [],
    says: (_, lang) => lang === "zh" ? "新建任务" : "Create a task",
  });
  const ops = new Map<string, AnyOperation>([[op.id, op]]);
  const fields = fieldsOfStep(makeStep({
    operation: "task.create",
    input: { title: "Check tide table", parent: { $step: 1, get: "task" } },
  }), ops);
  assert.deepEqual(fields, [
    { id: "title", label: ["标题", "Title"], value: ["Check tide table", "Check tide table"] },
    { id: "parent", label: ["上级任务", "Parent task"], value: ["第 1 项返回的“task”", "“task” from step 1"] },
  ]);

  const withDiff = fieldsOfStep(makeStep({
    operation: "docmodel.patch",
    input: { file: "file:harbour", edits: [{ at: "p1", text: "new" }], since: "v1", key: "k1" },
    texts: { before: "old", after: "new" },
  }), ops);
  assert.deepEqual(withDiff.map(field => field.id), []);

  const namedFields = fieldsOfStep(makeStep({
    operation: "task.create",
    input: { parent: "task:harbour-1" },
  }), ops, key => key === "task:harbour-1" ? "Harbour overhaul" : key);
  assert.deepEqual(namedFields, [
    { id: "parent", label: ["上级任务", "Parent task"], value: ["Harbour overhaul", "Harbour overhaul"] },
  ]);
});

test("reasons, always-ask detection, rewrite mark, and target extraction work in both languages", { tags: ["tool.changes", "agent.approval", "tool.rewrite-warning"] }, () => {
  const revOp = operation({
    id: "task.create", feature: "task.create", does: "write", agent: "may",
    name: { zh: "新建任务", en: "Create a task" }, what: { zh: "新建任务", en: "Create a task" },
    input: shape({}), writes: [],
    says: (_, lang) => lang === "zh" ? "新建任务" : "Create a task",
  });
  const ops = new Map<string, AnyOperation>([[revOp.id, revOp]]);

  assert.equal(hasAlwaysAskReason([makeStep({ because: ["kind"] })], ops), false);
  assert.equal(hasAlwaysAskReason([makeStep({ because: ["deletes"] })], ops), true);
  assert.equal(hasAlwaysAskReason([makeStep({ because: ["private"] })], ops), true);

  const line = reasonsLine(collectReasons([makeStep({ because: ["kind", "deletes"] })]))!;
  assert.ok(line[0].includes(asksBecause.deletes.zh));
  assert.ok(line[1].includes(asksBecause.deletes.en));

  const rw = rewriteMark({ lost: 0.41, kept: 0.35 }, "Harbour study");
  assert.match(rw[0], /Harbour study.*41%/);
  assert.match(rw[1], /Harbour study.*41%/);

  const target = targetOfStep(makeStep({ out: { task: "task:t1" } }), key => key === "task:t1" ? "Ask harbour office" : key, "en");
  assert.deepEqual(target, { key: "task:t1", to: "task", openKind: "item", title: "Ask harbour office" });
});

async function openDesk() {
  const part = modules.find(({ of }) => of === toolModule);
  assert.ok(part);
  const opened: { readonly what: unknown; readonly input: unknown }[] = [];
  const stoppedRequests: string[] = [];
  const openedItems: unknown[] = [];
  const openedNotes: unknown[] = [];
  const dom = domHost();

  const fakeScreens: Screens = {
    host: dom.host,
    stay: () => { throw new Error("unused"); },
    pressed: () => device.orbit.press(),
    here: dom.ground,
    note: { value: null, peek: () => null } as never,
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => {} },
    open: async (what, input) => { opened.push({ what, input }); },
    again: () => {},
    lines: () => [],
  };

  let context!: Context;
  const testAgent = contract({
    id: "agent",
    name: kw("test agent"),
    uses: [agentEntry],
    operations: { stopRequest },
  });
  const testDetail = contract({
    id: "detail",
    name: kw("test detail"),
    operations: { openItem, openNote },
  });
  const mod = <C extends Parameters<typeof implement>[0]>(of: C, code: Parameters<typeof implement<C>>[1]): Module => ({
    of,
    load: async () => ({ default: implement(of, code) }),
  });

  const extra: Module[] = [
    part,
    mod(testAgent, ctx => {
      context = ctx;
      return {
        operations: {
          stopRequest: (_tx, { request }) => { stoppedRequests.push(request); },
        },
      };
    }),
    mod(testDetail, () => ({
      operations: {
        openItem: async input => { openedItems.push(input); return { shown: "dialog" as const }; },
        openNote: async input => { openedNotes.push(input); return { shown: "place" as const }; },
      },
    })),
  ];

  const world = new World();
  const device = new Device(world, [deskModule, ...extra], "ada");
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const setup = baseSetup();
    return { ...setup, services: [...(setup.services ?? []), offer(screens, fakeScreens)] };
  };
  const orbit = await device.open();
  await world.finish(orbit.part("desk").start());
  const { me } = orbit;
  await world.finish(orbit.part("agent").start());
  await world.finish(orbit.part("detail").start());
  await world.finish(orbit.part("tool").start());

  const findGive = async <T>(point: unknown, id: string): Promise<T> => {
    const res = Promise.withResolvers<T>();
    const off = me.items(point as never, (items: readonly Item<unknown, T>[]) => {
      const hit = items.find(item => item.id === id);
      if (hit) res.resolve(hit.load());
    });
    const out = await world.finish(res.promise);
    off();
    return out;
  };

  const entry = await findGive<Steps>(stepsPoint, "tool.steps-here");
  const waitingSource = await findGive<WaitingSource>(waiting, "tool.waiting");
  const belowDraw = (await findGive<{ readonly draw: Draw }>(
    toolModule.gives!.find(g => g.id === "tool.changes")!.to,
    "tool.changes",
  )).draw;
  const dialogDraw = await findGive<Draw>(planDialog.to, planDialog.id);

  const stop = new AbortController();
  const actor = (id = "alphaino"): Speaker => context.use(agentEntry).open({
    from: me, agent: { id, session: "run:test" }, signal: stop.signal, bounds: () => ({ yes: true }),
  });
  const makeNote = async (title = "Harbour study") => (await world.finish(me.call(add, { title }))).out.id;
  const pass = () => world.run(world.now + 500);
  const rows = () => [...me.all(plans)];

  const mountDialog = (planKey: Plan["plan"]) => {
    const el = dom.win.document.createElement("div");
    dom.win.document.body.append(el);
    const ac = new AbortController();
    const stay = orbit.stay(me, ac.signal);
    const titles: string[] = [];
    dialogDraw({
      el,
      signal: ac.signal,
      input: { plan: planKey },
      host: dom.host,
      title(next) { titles.push(next); },
      close() { ac.abort(); },
      pressed: () => orbit.press(),
    }, stay);
    dom.flushFrames();
    return { el, close: () => ac.abort(), getTitle: () => titles.at(-1) ?? "", titles };
  };

  const mountBelow = (request: Key<"request">) => {
    const el = dom.win.document.createElement("div");
    dom.win.document.body.append(el);
    const ac = new AbortController();
    const stay = orbit.stay(me, ac.signal);
    belowDraw({
      el,
      signal: ac.signal,
      input: { request },
      host: dom.host,
      title() {},
      close() { ac.abort(); },
      pressed: () => orbit.press(),
    }, stay);
    dom.flushFrames();
    return { el, close: () => ac.abort() };
  };

  return {
    dom, world, device, orbit, me, context, entry, waitingSource, opened, stoppedRequests,
    openedItems, openedNotes, actor, makeNote, pass, rows, mountDialog, mountBelow,
    dispose: () => { stop.abort(); dom.dispose(); },
  };
}

const boxesOf = (root: Element) => [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];

test("a change that deletes, leaves Orbit or moves a limit says so itself, unless every change waits for that same reason", { tags: ["agent.approval"] }, () => {
  const notesOf = (...because: Step["because"][]): readonly unknown[] => {
    const steps = because.map(one => makeStep({ state: "next", because: one }));
    const rows = drawAskSteps({
      plan: { steps, chosen: steps.map((_, index) => index + 1) } as unknown as Plan, said: reasonsLine(collectReasons(steps)), operations: new Map(),
      checkboxFor: () => state(true), onToggle() {}, busy: false,
    }) as readonly { readonly props: { readonly checked?: unknown; readonly note?: readonly string[] } }[];
    return rows.filter(row => row.props.checked).map(row => row.props.note?.[1] ?? null);
  };
  for (const danger of ["deletes", "leaves", "limits"] as const) {
    const says = reasonsLine([danger])![1];
    assert.deepEqual(notesOf([danger], []), [says, null], danger);
    assert.deepEqual(notesOf([danger], [danger]), [null, null], "what all share stands above them");
  }
});

const findButton = (root: Element, label: string): HTMLButtonElement | undefined =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find(btn => btn.textContent?.trim() === label);
const settle = async (flush: () => void) => {
  await Promise.resolve();
  await Promise.resolve();
  flush();
};

test("question dialog respects 500ms press guard, ticks checkboxes, approves once via ops.agree, and switches languages", { tags: ["agent.approval", "tool.changes"] }, async () => {
  const desk = await openDesk();
  try {
    const noteId = await desk.makeNote("Harbour study");
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const run = desk.actor();
    const running = desk.entry.run({
      run, key: "k-allow", on: "request:r1",
      steps: [
        { operation: add.id, input: { title: "Create fee task" } },
        { operation: stamp.id, input: { id: noteId } },
      ],
      why: "The note left two questions open.",
    }, new AbortController().signal);
    await desk.pass();

    const [waitingPlan] = desk.rows();
    assert.equal(waitingPlan?.state, "waits");
    const view = desk.mountDialog(waitingPlan.plan);
    await desk.pass();
    desk.dom.flushFrames();

    const headline = view.getTitle();
    assert.equal(view.el.querySelector(".orbit-tool-headline"), null, "what is asked is the title of the window and stands there once");
    assert.match(headline, /AlphainO wants to/i);
    assert.ok(findButton(view.el, "Allow"), "Allow button present");
    assert.ok(findButton(view.el, "Don’t"), "Don’t button present");

    const checkboxes = [...view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    assert.equal(checkboxes.length, 2, "always-ask stamp opens details from the start");
    for (const box of checkboxes) {
      const label = box.closest("label")?.textContent?.trim() ?? "";
      assert.ok(label.length > 0, "screen reader has a meaningful label for each tick");
    }

    (desk.dom.host.language as { value: "zh" | "en" }).value = "zh";
    await settle(desk.dom.flushFrames);
    assert.match(view.getTitle(), /AlphainO想要/);
    boxesOf(view.el)[0]!.click();
    await desk.pass();
    boxesOf(view.el)[0]!.click();
    await desk.pass();
    const before = view.titles.length;
    (desk.dom.host.language as { value: "zh" | "en" }).value = "en";
    await settle(desk.dom.flushFrames);
    assert.equal(view.titles.length - before, 1, "however often the choice changed, another language gives the title once");
    (desk.dom.host.language as { value: "zh" | "en" }).value = "zh";
    await settle(desk.dom.flushFrames);
    assert.ok(findButton(view.el, "允许"), "Chinese Allow button");
    (desk.dom.host.language as { value: "zh" | "en" }).value = "en";
    await settle(desk.dom.flushFrames);

    findButton(view.el, "Allow")!.click();
    await desk.pass();
    assert.equal(desk.rows()[0]?.state, "waits", "press within 500ms does not count");

    desk.dom.clock.pass(GUARD_MS);
    desk.dom.flushFrames();
    findButton(view.el, "Allow")!.click();
    await desk.pass();
    const became = await desk.world.finish(running);
    assert.equal(became.state, "done");
    assert.deepEqual(became.steps.map(s => s.state), ["done", "done"]);
    assert.equal(desk.dom.errors.length, 0, String(desk.dom.errors[0]));
    view.close();
  } finally {
    desk.dispose();
  }
});

test("unticking a step cascades to dependants and closing dialog decides nothing", { tags: ["agent.approval"] }, async () => {
  const desk = await openDesk();
  try {
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const run = desk.actor();
    const running = desk.entry.run({
      run, key: "k-untick", on: "request:r2",
      steps: [
        { operation: add.id, input: { title: "Parent" } },
        { operation: rename.id, input: { id: { $step: 1, get: "id" }, title: "Renamed" } },
        { operation: add.id, input: { title: "Kept" } },
      ],
    }, new AbortController().signal);
    await desk.pass();

    const [waitingPlan] = desk.rows();
    const view = desk.mountDialog(waitingPlan!.plan);
    await desk.pass();
    desk.dom.flushFrames();

    const toggle = [...view.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-expanded") === "false" && b.textContent?.includes("changes"));
    assert.ok(toggle, "reversible ask-first plan starts folded");
    toggle.click();
    await settle(desk.dom.flushFrames);

    const checkboxes = [...view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    assert.equal(checkboxes.length, 3);
    checkboxes[0]!.click();
    checkboxes[0]!.dispatchEvent(new desk.dom.win.Event("change", { bubbles: true }));
    await desk.pass();
    await settle(desk.dom.flushFrames);

    assert.deepEqual(desk.rows()[0]?.chosen, [3], "unchecking step 1 also omits dependent step 2");

    view.close();
    await desk.pass();
    assert.equal(desk.rows()[0]?.state, "waits", "closing the dialog decides nothing");

    const reopened = desk.mountDialog(waitingPlan!.plan);
    await desk.pass();
    desk.dom.clock.pass(GUARD_MS);
    desk.dom.flushFrames();
    findButton(reopened.el, "Allow")!.click();
    await desk.pass();
    const became = await desk.world.finish(running);
    assert.deepEqual(became.steps.map(s => s.state), ["left-out", "left-out", "done"]);
    reopened.close();
  } finally {
    desk.dispose();
  }
});

test("Don’t declines immediately, and below-answer never steals focus while typing", { tags: ["agent.approval", "tool.changes"] }, async () => {
  const desk = await openDesk();
  try {
    const typing = desk.dom.win.document.createElement("input");
    desk.dom.win.document.body.append(typing);
    typing.focus();
    assert.equal(desk.dom.win.document.activeElement, typing);

    const below = desk.mountBelow("request:typing");
    assert.equal(below.el.textContent?.trim(), "", "empty when request has no plans");

    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const run = desk.actor();
    const running = desk.entry.run({
      run, key: "k-decline", on: "request:typing",
      steps: [{ operation: add.id, input: { title: "Draft note" } }],
    }, new AbortController().signal);
    await desk.pass();
    desk.dom.flushFrames();

    assert.equal(desk.dom.win.document.activeElement, typing, "question never takes keyboard focus while typing");
    assert.ok(findButton(below.el, "Don’t"), "inline question renders below the request");

    findButton(below.el, "Don’t")!.click();
    await desk.pass();
    const became = await desk.world.finish(running);
    assert.equal(became.state, "declined");
    desk.dom.flushFrames();
    assert.match(below.el.textContent ?? "", /Declined 1 change/);
    below.close();
  } finally {
    desk.dispose();
  }
});

test("below-answer shows folded changes, rewrite mark, item links, and Take back / Bring back with stayed reasons", { tags: ["tool.changes", "alphaino.undo-run", "tool.rewrite-warning"] }, async () => {
  const desk = await openDesk();
  try {
    const run = desk.actor();
    const became = await desk.world.finish(desk.entry.run({
      run, key: "k-done", on: "request:done1",
      steps: [
        { operation: add.id, input: { title: "Harbour fees" } },
        { operation: add.id, input: { title: "Tide table" } },
      ],
    }, new AbortController().signal));
    assert.equal(became.state, "done");

    const tideRow = [...desk.me.all(notes)].find(row => row.title === "Tide table");
    assert.ok(tideRow);
    await desk.world.finish(desk.me.call(rename, { id: tideRow.id, title: "Tide table edited by person" }));

    const below = desk.mountBelow("request:done1");
    await desk.pass();
    desk.dom.flushFrames();

    const disclosureBtn = [...below.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-expanded") === "false");
    assert.ok(disclosureBtn, "below-answer starts as one folded line");
    assert.match(disclosureBtn.textContent ?? "", /2 changes/);

    disclosureBtn.click();
    await settle(desk.dom.flushFrames);

    const undoBtn = findButton(below.el, "Take back all 2");
    assert.ok(undoBtn, "Take back button appears when undoSteps is available");
    undoBtn.click();
    await desk.pass();
    desk.dom.flushFrames();

    assert.match(below.el.textContent ?? "", /Took back 1; 1 stayed as they are/);
    assert.equal([...desk.me.all(notes)].some(row => row.title === "Harbour fees"), false);
    assert.equal(desk.me.get(notes, tideRow.id)?.title, "Tide table edited by person");
    below.close();
  } finally {
    desk.dispose();
  }
});

async function answerWithEdits(t: TestContext) {
  const desk = await openDesk();
  t.after(async () => { desk.dispose(); await desk.device.close(); });
  const { me, world, orbit } = desk;
  const first = await desk.makeNote("Morning");
  const second = await desk.makeNote("Evening");
  const on = "request:history";
  const result = await world.finish(desk.entry.run({
    run: desk.actor(), key: "edit", on,
    steps: [first, second].map(id => {
      const note = me.get(notes, id)!;
      return { operation: rename.id, input: { id, title: note.title + " trip" }, expect: [note.$.revision] };
    }),
  }, new AbortController().signal));
  assert.equal(result.state, "done");
  const plan = result.plan;
  const act = me.get(plans, plan)!.steps[0]!.act!;
  const undoAll = () => world.finish(me.call(undoSteps, { plan }, { press: orbit.press() }));
  const refresh = async () => {
    await desk.pass();
    await settle(desk.dom.flushFrames);
  };
  const history = async () => {
    const act = me.get(notes, first)!.$.last.act;
    await world.finish(me.call(undo, { act }, { press: orbit.press() }));
    await refresh();
  };
  const { el, close } = desk.mountBelow(on);
  t.after(close);
  await refresh();
  el.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click();
  await settle(desk.dom.flushFrames);
  return { ...desk, first, second, plan, act, undoAll, history, refresh, el };
}

test("an open answer stops saying taken back when a person redoes one edit in history", { tags: ["alphaino.undo-run", "tool.changes"] }, async t => {
  const d = await answerWithEdits(t);
  const { el } = d;
  findButton(el, "Take back all 2")!.click();
  await d.refresh();
  assert.match(el.textContent!, /2 changes taken back/);
  const saved = d.me.get(plans, d.plan)!.$.revision;
  const dialog = d.mountDialog(d.plan);
  t.after(dialog.close);
  await d.makeNote("Unrelated");
  await d.refresh();
  assert.match(el.textContent!, /Took back all 2 changes/);
  await d.history();
  assert.equal(d.me.get(plans, d.plan)!.$.revision, saved);
  assert.equal(d.me.get(notes, d.first)?.title, "Morning trip");
  assert.equal(d.me.get(notes, d.second)?.title, "Evening");
  assert.doesNotMatch(el.textContent!, /2 changes taken back|Bring all 2 back|Took back all 2/);
  assert.match(el.textContent!, /1 of 2 changes made/);
  assert.equal(el.textContent!.match(/Taken back/g)?.length, 1);
  assert.ok(findButton(el, "Take back this change"));
  assert.ok(findButton(dialog.el, "Take back this change"));

  await d.history();
  assert.ok(findButton(el, "Bring all 2 back"));
  assert.doesNotMatch(el.textContent!, /Took back all 2/);
  (d.dom.host.language as { value: "zh" | "en" }).value = "zh";
  await d.history();
  assert.match(el.textContent!, /已完成 1 \/ 2 项修改/);
  findButton(el, "撤销这项修改")!.click();
  await d.refresh();
  assert.equal(d.me.get(notes, d.first)?.title, "Morning");
  assert.match(el.textContent!, /已撤销这项修改。/);
  assert.ok(findButton(el, "重新做回这 2 项"));
});

test("an open answer counts only the remaining edit after another device undoes the first", { tags: ["alphaino.undo-run", "tool.changes"] }, async t => {
  const d = await answerWithEdits(t);
  const other = await start([], "bea", d.world);
  t.after(() => other.device.close());
  const carry = async (from: Device, to: Device) => {
    for (const file of from.disk.names("log/")) to.disk.put(file, from.disk.peek(file)!);
    await d.refresh();
  };
  const { el } = d;
  assert.ok(findButton(el, "Take back all 2"));
  await carry(d.device, other.device);
  assert.equal(other.me.get(notes, d.first)?.title, "Morning trip");
  const undoOne = await d.world.finish(other.me.call(undo, { act: d.act }, { press: other.orbit.press() }));
  assert.equal(undoOne.out.undone, 1);
  await carry(other.device, d.device);
  assert.equal(d.me.get(notes, d.first)?.title, "Morning");
  assert.equal(d.me.get(plans, d.plan)!.steps[0]?.state, "done");
  const before = el.textContent!;
  assert.deepEqual((await d.undoAll()).out, { back: 1, stayed: [] });
  assert.deepEqual((await d.undoAll()).out, { back: 0, stayed: [] });
  assert.equal(d.me.get(notes, d.second)?.title, "Evening");
  assert.doesNotMatch(before, /Take back all 2/);
  assert.match(before, /1 of 2 changes made/);
  assert.match(before, /Take back this change/);
});

test("waiting source publishes kind decide with next expiry and opens planDialog via tool.open-plan", { tags: ["agent.approval"] }, async () => {
  const desk = await openDesk();
  try {
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const run = desk.actor();
    const ac = new AbortController();
    const running = desk.entry.run({
      run, key: "k-wait", on: null,
      steps: [{ operation: add.id, input: { title: "Outside change" } }],
      why: "Requested by Claude Code",
    }, ac.signal);
    await desk.pass();

    const result = await desk.waitingSource.read(desk.me as never);
    assert.equal(result.entries.length, 1);
    const entry = result.entries[0]!;
    assert.equal(entry.kind, "decide");
    assert.equal(entry.item, desk.rows()[0]!.plan);
    assert.ok(result.next, "next expiry is reported");
    assert.match(entry.title, /AlphainO想要/);

    const openAct = desk.waitingSource.opens!({ ...entry, source: "tool.waiting", read: false, until: null });
    assert.equal(openAct.by, openPlan);
    const { out } = await desk.world.finish(desk.me.call(openAct.by, openAct.input));
    assert.deepEqual(out, { shown: "dialog" });
    assert.equal(desk.opened.length, 1);
    assert.deepEqual(desk.opened[0], { what: planDialog, input: { plan: entry.item } });

    ac.abort();
    await desk.pass();
    await desk.world.finish(running);
  } finally {
    desk.dispose();
  }
});

test("50 waiting changes and a long note diff render cleanly with every tick labeled and zero errors", { tags: ["agent.approval", "tool.changes"] }, async () => {
  const desk = await openDesk();
  try {
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const run = desk.actor();
    const ac = new AbortController();
    const fifty: Change[] = Array.from({ length: 50 }, (_, i) => ({
      operation: add.id,
      input: { title: `Item ${i + 1} with a long title ${"harbour ".repeat(8)}` },
    }));
    const running = desk.entry.run({ run, key: "k-fifty", on: null, steps: fifty }, ac.signal);
    await desk.pass();

    const [plan] = desk.rows();
    assert.equal(plan?.steps.length, 50);
    const view = desk.mountDialog(plan!.plan);
    await desk.pass();
    desk.dom.flushFrames();

    assert.match(view.getTitle(), /50/);
    const toggle = [...view.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-expanded") === "false" && b.textContent?.includes("50 changes"));
    assert.ok(toggle);
    toggle.click();
    desk.dom.flushFrames();
    const reason = view.el.querySelector(".orbit-tool-reason")?.textContent ?? "";
    assert.ok(reason, "the reason stands above the changes");
    assert.equal(view.el.textContent!.split(reason).length - 1, 1, "a reason that all changes share is said once");
    await settle(desk.dom.flushFrames);

    const boxes = [...view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    assert.equal(boxes.length, 50);
    assert.ok((boxes[49]!.closest("label")?.textContent?.trim() ?? "").length > 0, "50th tick has accessible label");
    assert.ok(view.el.textContent?.includes("Item 50"), "50th step field details are readable to the end");
    assert.equal(desk.dom.errors.length, 0, String(desk.dom.errors[0]));

    view.close();
    ac.abort();
    await desk.pass();
    await desk.world.finish(running);
  } finally {
    desk.dispose();
  }
});

test("toggling ask-first preference on and off in below-answer deletes approval with its revision", { tags: ["tool.without-asking", "tool.changes"] }, async () => {
  const desk = await openDesk();
  try {
    const run = desk.actor();
    const became = await desk.world.finish(desk.entry.run({
      run, key: "k-pref-toggle", on: "request:pref1",
      steps: [{ operation: add.id, input: { title: "Check fenders" } }],
    }, new AbortController().signal));
    assert.equal(became.state, "done");

    const below = desk.mountBelow("request:pref1");
    await desk.pass();
    desk.dom.flushFrames();

    const disclosureBtn = [...below.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-expanded") === "false");
    assert.ok(disclosureBtn);
    disclosureBtn.click();
    await settle(desk.dom.flushFrames);

    const askFirstBtn = [...below.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Ask me first"));
    assert.ok(askFirstBtn, "Ask me first action present on reversible step");
    askFirstBtn.click();
    await desk.pass();
    desk.dom.flushFrames();
    assert.equal([...desk.me.all(approvals)].length, 1, "created ask approval");

    const withoutAskingBtn = [...below.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("without asking"));
    assert.ok(withoutAskingBtn, "Without asking action replaces Ask me first");
    withoutAskingBtn.click();
    await desk.pass();
    desk.dom.flushFrames();
    assert.equal([...desk.me.all(approvals)].length, 0, "deleted ask approval with its revision");
    assert.equal(below.el.querySelector(".orbit-alert-bar"), null, "no error alert bar");
    below.close();
  } finally {
    desk.dispose();
  }
});

test("question card never offers unavailable remembered rules for rights or limits, while offering ask-first removal", { tags: ["tool.without-asking", "agent.approval"] }, async () => {
  const desk = await openDesk();
  try {
    const noteId = await desk.makeNote("Rights check");
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const run = desk.actor();
    const ac = new AbortController();
    const running = desk.entry.run({
      run, key: "k-no-remember", on: "request:rem1",
      steps: [
        { operation: add.id, input: { title: "Reversible step" } },
        { operation: stamp.id, input: { id: noteId } },
      ],
    }, ac.signal);
    await desk.pass();

    const [waitingPlan] = desk.rows();
    const view = desk.mountDialog(waitingPlan!.plan);
    await desk.pass();
    desk.dom.flushFrames();

    const moreBtn = findButton(view.el, "More");
    assert.ok(moreBtn, "More button present");
    moreBtn.click();
    await settle(desk.dom.flushFrames);

    const menuItems = [...desk.dom.win.document.querySelectorAll('[role="menuitem"]')].map(el => el.textContent?.trim() ?? "");
    assert.ok(menuItems.some(text => text.includes("without asking")), "ask-first removal is offered");
    assert.equal(menuItems.some(text => /remember permission/i.test(text)), false, "unavailable rights/limits remembered rule is not offered");

    view.close();
    ac.abort();
    await desk.pass();
    await desk.world.finish(running);
  } finally {
    desk.dispose();
  }
});

const allDeclaredOperations = (): ReadonlyMap<string, AnyOperation> => {
  const map = new Map<string, AnyOperation>();
  for (const { of } of modules) {
    for (const op of Object.values(of.operations ?? {})) map.set(op.id, op);
  }
  return map;
};

const renderStepFor = (
  ops: ReadonlyMap<string, AnyOperation>,
  operationId: string,
  input: Record<string, unknown>,
  nameOf: (id: string) => string = id => id,
  saysOverride?: { readonly zh: string; readonly en: string },
): Step => {
  const op = ops.get(operationId);
  assert.ok(op && "says" in op && typeof op.says === "function", `missing op ${operationId}`);
  return makeStep({
    operation: operationId,
    input: input as Json,
    says: saysOverride ?? { zh: op.says(input, "zh", nameOf), en: op.says(input, "en", nameOf) },
  });
};

test("fieldsOfStep omits only the declared saysField when shown verbatim and keeps empty, blank, multiline, invisible, cut, duplicate, and #24621 fields", { tags: ["tool.changes", "agent.approval"] }, () => {
  const ops = allDeclaredOperations();
  const idsOf = (step: Step, nameOf?: (k: Key) => string) => fieldsOfStep(step, ops, nameOf).map(f => f.id);

  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "Ask the harbour office", due: "2026-12-31" })),
    ["due"],
    "task.create omits declared verbatim title and keeps remaining fields",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "询问港口费用（2027）" })),
    [],
    "task.create omits normal Chinese verbatim title",
  );

  const unsafeValues = [
    "",
    "   ",
    "   \t  ",
    " Harbour",
    "Harbour ",
    "Harbour  fee",
    "Line 1\nLine 2",
    "a\n\nb",
    "a\r\nb",
    "a\u2028b",
    "a\u2029b",
    "\u200B",
    "a\u200Bb",
    "a\u202Eb",
    "\uFEFFabc",
    "a\u00A0b",
    "a\u3000b",
    "\u2800",
    "a\uFE0Fb",
    "\u0301a",
    "a \u0301",
    "a\u3164b",
    "a\x00b",
    "A” and keep the original “B",
    "Say \"hello\"",
    "Harbour's fee",
    "\u201Elow\u201C",
    "\u2018single\u2019",
    "\u00ABguillemet\u00BB",
    "\u300Ccorner\u300D",
    "\u300Ewhite\u300F",
  ];
  for (const val of unsafeValues) {
    assert.deepEqual(
      idsOf(renderStepFor(ops, "task.create", { title: val })),
      ["title"],
      `task.create keeps unsafe value ${JSON.stringify(val)}`,
    );
  }
  assert.deepEqual(
    idsOf(renderStepFor(ops, "sync.choose", { path: "", version: "v1", action: "send" })),
    ["path", "version", "action"],
    "sync.choose keeps empty path (#24621)",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "sync.choose", { path: "Notes/Plan.md", version: "v1", action: "send" })),
    ["version", "action"],
    "sync.choose omits verbatim path while keeping version and action",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "board.update-view", { view: "view:v1", name: "   " })),
    ["view", "name"],
    "board.update-view keeps blank name (#24621)",
  );

  const resolveTask = (id: string) => id === "task:abc" ? "Existing task" : id;
  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "task:abc" }, resolveTask), resolveTask),
    ["title"],
    "record-key string is never omitted when nameOf resolves it",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "task:abc" })),
    ["title"],
    "record-key string is never omitted even without nameOf",
  );

  assert.deepEqual(
    idsOf(renderStepFor(ops, "comment.create", { on: "file:harbour", text: "Short comment" })),
    ["on"],
    "comment.create omits short verbatim text",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "comment.create", { on: "file:harbour", text: "x".repeat(100) })),
    ["on", "text"],
    "comment.create keeps text when says truncates beyond 80 characters",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "Ask the harbour office" }, undefined, {
      zh: "新建任务：Ask the harbour…",
      en: "Make a task: Ask the harbour…",
    })),
    ["title"],
    "manually cut sentence keeps declared field",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "Ask the harbour office" }, undefined, {
      zh: "新建任务：Ask the harbour office",
      en: "Make a task: Ask the harbour…",
    })),
    ["title"],
    "sentence cut in only one language keeps declared field",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "config.share-obsidian", { path: "Obsidian" }, undefined, {
      zh: "共享 Obsidian 设置文件",
      en: "Share Obsidian settings file",
    })),
    ["path"],
    "boilerplate substring coincidence never hides declared field",
  );

  assert.deepEqual(
    idsOf(renderStepFor(ops, "task.create", { title: "Harbour fee", description: "Harbour fee" })),
    ["description"],
    "two fields with same value omit only saysField and keep the other field",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "message.create", { to: [{ kind: "everyone" }], title: "Same", text: "Same" })),
    ["to", "text"],
    "message.create omits declared title and keeps body with same value",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "message.create", { to: [{ kind: "everyone" }], text: "Write" })),
    ["to", "text"],
    "message.create keeps body even when title is omitted and body appears in says",
  );

  const reviewNameOf = (id: string) => id === "file:harbour" ? "Harbour study" : id;
  assert.ok(
    idsOf(renderStepFor(ops, "review.submit", { file: "file:harbour", people: ["alice"], note: "Harbour study" }, reviewNameOf), reviewNameOf).includes("note"),
    "#24621: review.submit never hides note",
  );
  const decisionNameOf = (id: string) => id === "decision:d1" ? "Harbour fee" : id;
  assert.ok(
    idsOf(renderStepFor(ops, "decision.reword", { decision: "decision:d1", wording: "Next", question: "Harbour fee" }, decisionNameOf), decisionNameOf).includes("question"),
    "#24621: decision.reword never hides question",
  );
  const memoryNameOf = (id: string) => id === "memory:m1" ? "Harbour opens at 8" : id;
  assert.ok(
    idsOf(renderStepFor(ops, "memory.merge", { entries: ["memory:m1", "memory:m2"], text: "Harbour opens at 8" }, memoryNameOf), memoryNameOf).includes("text"),
    "#24621: memory.merge never hides text",
  );

  const undeclared = operation({
    id: "test.undeclared", feature: "test.demo", does: "write", agent: "may",
    name: { zh: "测试", en: "Test" }, what: { zh: "测试", en: "Test" },
    input: shape({ title: text(100, { zh: "标题", en: "Title" }) }),
    writes: [],
    says: ({ title }, lang) => lang === "zh" ? `测试：${title}` : `Test: ${title}`,
  });
  const customOps = new Map<string, AnyOperation>([[undeclared.id, undeclared]]);
  assert.deepEqual(
    fieldsOfStep(makeStep({
      operation: undeclared.id,
      input: { title: "Quoted without declaration" },
      says: { zh: "测试：Quoted without declaration", en: "Test: Quoted without declaration" },
    }), customOps).map(f => f.id),
    ["title"],
    "undeclared operation keeps every field even when says ends with it",
  );

  const typeCheckedOp = operation({
    id: "test.typed-says-field", feature: "test.demo", does: "write", agent: "may",
    name: { zh: "类型检查", en: "Type check" }, what: { zh: "类型检查", en: "Type check" },
    input: shape({
      title: text(100),
      note: maybe(text(100)),
      done: flag(),
      kind: one(["a", "b"]),
      task: key("task"),
      count: whole(0, 10),
      due: day(),
    }),
    writes: [],
    says: ({ title }, lang) => lang === "zh" ? `类型：${title}` : `Type: ${title}`,
    saysField: "title",
  });
  assert.equal("saysField" in typeCheckedOp ? typeCheckedOp.saysField : undefined, "title");

  const renderedSteps = drawAskSteps({
    plan: makePlan({
      steps: [
        renderStepFor(ops, "task.create", { title: "Ask the harbour office" }),
        renderStepFor(ops, "task.create", { title: "Check tide table", due: "2027-05-01" }),
      ],
      chosen: [1, 2],
    }),
    said: null,
    operations: ops,
    checkboxFor: () => state(true),
    onToggle() {},
    busy: false,
  }) as readonly { readonly props?: { readonly properties?: readonly { readonly id: string }[] } }[];
  const propLists = renderedSteps.filter(row => Array.isArray(row?.props?.properties));
  assert.equal(propLists.length, 1, "drawAskSteps omits PropertyList completely when the only field is verbatim in says");
  assert.deepEqual(propLists[0]!.props!.properties!.map(p => p.id), ["due"], "drawAskSteps renders only the remaining field");
  const _checkTypeRejections = () => {
    const meta = { feature: "t.f" as const, does: "write" as const, agent: "may" as const, name: { zh: "a", en: "a" }, what: { zh: "a", en: "a" }, writes: [] as const, says: () => "a" };
    // @ts-expect-error nonexistent field cannot be saysField
    operation({ ...meta, id: "t.bad1", input: shape({ title: text(100) }), saysField: "missing" });
    // @ts-expect-error boolean field cannot be saysField
    operation({ ...meta, id: "t.bad2", input: shape({ done: flag() }), saysField: "done" });
    // @ts-expect-error enum field cannot be saysField
    operation({ ...meta, id: "t.bad3", input: shape({ kind: one(["a", "b"]) }), saysField: "kind" });
    // @ts-expect-error record key field cannot be saysField
    operation({ ...meta, id: "t.bad4", input: shape({ task: key("task") }), saysField: "task" });
    // @ts-expect-error numeric field cannot be saysField
    operation({ ...meta, id: "t.bad5", input: shape({ count: whole(0, 10) }), saysField: "count" });
    // @ts-expect-error day field cannot be saysField
    operation({ ...meta, id: "t.bad6", input: shape({ due: day() }), saysField: "due" });
  };
  void _checkTypeRejections;
});

test("invariant: for every declared operation, says plus fieldsOfStep preserves every value sent by the agent", { tags: ["tool.changes", "agent.approval"] }, () => {
  const ops = allDeclaredOperations();
  const unwrap = (t: Type<unknown> | undefined): Type<unknown> | undefined => {
    let cur = t;
    while (cur?.of && !cur.fields && !cur.either) cur = cur.of;
    return cur;
  };
  const isPlainString = (t: Type<unknown> | undefined): boolean => {
    const u = unwrap(t);
    return !!u?.json && u.json.type === "string" && !u.options && !u.json.enum && !u.keys && !u.prefix && !u.json.format && !u.privateFile;
  };
  const sample = (t: Type<unknown> | undefined, fieldName: string): unknown => {
    const u = unwrap(t);
    if (!u) return undefined;
    if (u.either) return sample(u.either[0], fieldName);
    if (u.fields) {
      const out: Record<string, unknown> = {};
      for (const [k, f] of Object.entries(u.fields)) if (!f.optional) out[k] = sample(f, k);
      return out;
    }
    if (u.keys?.length) return `${u.keys[0]}:sample1`;
    if (Array.isArray(u.json?.enum) && u.json.enum.length) return u.json.enum[0];
    if (u.json?.type === "string") {
      if (u.json.format === "date") return "2026-12-31";
      if (u.json.format === "date-time") return "2026-12-31T08:00:00Z";
      if (u.privateFile) return "a".repeat(64);
      return `Value ${fieldName}`;
    }
    if (u.json?.type === "boolean") return true;
    if (u.json?.type === "integer" || u.json?.type === "number") return typeof u.json.minimum === "number" ? u.json.minimum : 1;
    if (u.json?.type === "array") return [];
    if (u.json?.type === "object") return {};
    return null;
  };
  const unsafeCheck = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800"'“”„‘’«»「」『』]|[^\S ]|(?:^| )\p{M}|^ | $| {2,}/u;
  const nameOf = (id: string) => id.includes(":") ? `Named(${id})` : id;
  let declaredCount = 0;

  for (const op of ops.values()) {
    if (!("says" in op) || typeof op.says !== "function") continue;
    const declaredField = "saysField" in op && typeof op.saysField === "string" ? op.saysField : undefined;
    const branches = op.input.fields ? [op.input.fields] : (op.input.either ?? []).map(b => b.fields).filter(Boolean) as readonly Readonly<Record<string, Type<unknown>>>[];
    if (declaredField) {
      declaredCount += 1;
      assert.ok(op.input.fields && Object.hasOwn(op.input.fields, declaredField), `${op.id}: saysField "${declaredField}" must be a top-level shape field`);
      assert.ok(isPlainString(op.input.fields[declaredField]), `${op.id}: saysField "${declaredField}" must be a plain string field`);
      const base: Record<string, unknown> = {};
      for (const [k, ft] of Object.entries(op.input.fields)) if (!ft.optional) base[k] = sample(ft, k);
      const sentinel = "Harbour sentinel 42";
      const input = { ...base, [declaredField]: sentinel };
      const says = { zh: op.says(input, "zh", nameOf), en: op.says(input, "en", nameOf) };
      assert.ok(says.zh.includes(sentinel) && says.en.includes(sentinel), `${op.id}: declared saysField "${declaredField}" must appear verbatim in both zh and en`);
      const shownIds = new Set(fieldsOfStep(makeStep({ operation: op.id, input: input as Json, says }), ops, nameOf as (k: Key) => string).map(f => f.id));
      assert.equal(shownIds.has(declaredField), false, `${op.id}: verbatim saysField "${declaredField}" should not repeat in fields`);
    }
    for (const fields of branches) {
      const base: Record<string, unknown> = {};
      const stringKeys: string[] = [];
      for (const [k, ft] of Object.entries(fields)) {
        if (isPlainString(ft)) stringKeys.push(k);
        if (!ft.optional) base[k] = sample(ft, k);
      }
      const variants: Record<string, unknown>[] = [base];
      if (stringKeys.length >= 2) {
        variants.push({ ...base, [stringKeys[0]!]: "Shared value", [stringKeys[1]!]: "Shared value" });
      }
      if (declaredField) {
        for (const probe of ["", "   ", "a  b", "a\nb", "\u200B", "a\u202Eb", "task:abc", "A” and keep the original “B", "\"quoted\"", "L".repeat(120)]) {
          variants.push({ ...base, [declaredField]: probe });
        }
      }
      for (const input of variants) {
        let says: { zh: string; en: string };
        try {
          says = { zh: op.says(input, "zh", nameOf), en: op.says(input, "en", nameOf) };
        } catch {
          continue;
        }
        for (const stepSays of [says, { zh: says.zh.slice(0, 4), en: says.en.slice(0, 4) }]) {
          const visibleIds: ReadonlySet<string> = new Set(fieldsOfStep(makeStep({ operation: op.id, input: input as Json, says: stepSays }), ops, nameOf as (k: Key) => string).map(f => f.id));
          for (const [k, v] of Object.entries(input)) {
            if (v === undefined) continue;
            if (visibleIds.has(k)) continue;
            assert.equal(k, declaredField, `${op.id}: only declared saysField may be omitted, but "${k}" was omitted`);
            assert.equal(typeof v, "string", `${op.id}: omitted field "${k}" must be string`);
            assert.ok((v as string).length > 0 && !unsafeCheck.test(v as string), `${op.id}: unsafe value ${JSON.stringify(v)} was omitted`);
            assert.ok(stepSays.zh.includes(v as string) && stepSays.en.includes(v as string), `${op.id}: omitted value ${JSON.stringify(v)} missing from step.says`);
          }
        }
      }
    }
  }
  assert.ok(declaredCount > 0, "expected operations declaring saysField");
});
