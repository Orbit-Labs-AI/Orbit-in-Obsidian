import assert from "node:assert/strict";
import { test } from "node:test";
import { stopRequest } from "../../../src/contracts/agent.ts";
import { openItem, openNote } from "../../../src/contracts/detail.ts";
import { waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import {
  approvals, asksBecause, createApproval, keepPlan, openPlan, planDialog, plans, staysBecause,
  steps as stepsPoint, toolModule, undoSteps,
  type Change, type Plan, type Proposal, type Step, type Steps,
} from "../../../src/contracts/tool.ts";
import {
  agentEntry, contract, implement, offer, operation, shape, text, type AnyOperation, type Context,
  type Draw, type Item, type Key, type Module, type Of, type Speaker,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import {
  agentLabel, canAllowNow, collectReasons, directDependencies, fieldsOfStep, GUARD_MS,
  hasAlwaysAskReason, questionFingerprint, reasonsLine, rewriteMark, summarizeSteps,
  targetOfStep, toggleSelection,
} from "../../../src/modules/tool/view/words.ts";
import { drawAskSteps } from "../../../src/modules/tool/view/shared.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { add, deskModule, notes, rename, stamp, words as kw } from "../../kernel/review/desk.ts";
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

    const moreBtn = findButton(view.el, "More options");
    assert.ok(moreBtn, "More options button present");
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
