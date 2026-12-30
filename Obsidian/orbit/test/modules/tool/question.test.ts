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
import { nameOfField, questionTitle, readChange, type Operations } from "../../../src/modules/tool/view/fields.ts";
import {
  agentLabel, canAllowNow, collectReasons, directDependencies, GUARD_MS,
  questionFingerprint, reasonsAbove, reasonsLine, rewriteMark,
  targetOfStep, toggleSelection,
} from "../../../src/modules/tool/view/words.ts";
import { drawAskSteps, operationsMap } from "../../../src/modules/tool/view/shared.ts";
import { dateText, stampText } from "../../../src/shared/day.ts";
import { mount, screens, state, type Screens } from "../../../src/ui/index.ts";
import { add, deskModule, notes, rename, send, stamp, start, words as kw } from "../../kernel/review/desk.ts";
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

/** Writes a file into this vault and nothing else, as an export of references does. */
const saveList = operation({
  id: "detail.save-list", feature: "detail.open", does: "reach", agent: "may", stays: "file", name: kw("save the list"), what: kw("save the list"),
  input: shape({}), says: () => "save the list",
});
/** Changes a note where it stands, as a citation in a sentence does. */
const markNote = operation({
  id: "detail.mark-note", feature: "detail.open", does: "reach", agent: "may", stays: "here", name: kw("mark the note"), what: kw("mark the note"),
  input: shape({}), says: () => "mark the note",
});

const fieldsOfStep = (step: Step, operations: Operations, nameOf?: (key: Key) => string) => readChange(step, operations, { nameOf }).fields;

test("the title says the one change in its own words, and of several how many there are, without a full stop", { tags: ["tool.changes", "agent.approval"] }, () => {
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

  const agent = agentLabel("alphaino");
  assert.deepEqual(questionTitle(agent, [makeStep()], ops), ["AlphainO 想新建任务“询问港口费用”", "AlphainO wants to create task “Ask the harbour office about the fee”"]);
  const note = makeStep({ says: { zh: "修改笔记《Harbour study》", en: "Change the note “Harbour study”." } });
  assert.deepEqual(questionTitle(agent, [note], ops), ["AlphainO 想修改笔记《Harbour study》", "AlphainO wants to change the note “Harbour study”"]);
  assert.deepEqual(questionTitle(["校对助手", "Proofreader"], [note], ops)[0], "校对助手想修改笔记《Harbour study》", "a space stands only beside Latin letters");
  assert.deepEqual(questionTitle(agent, [makeStep(), note], ops), ["AlphainO 想做 2 项修改", "AlphainO wants to make 2 changes"]);
  assert.deepEqual(questionTitle(agent, Array.from({ length: 49 }, () => makeStep()), ops), ["AlphainO 想做 49 项修改", "AlphainO wants to make 49 changes"]);
  const long = makeStep({ says: { zh: "写评论：" + "很长".repeat(60), en: "Comment: " + "long ".repeat(60) } });
  assert.deepEqual(questionTitle(agent, [long], ops), ["AlphainO 想做 1 项修改", "AlphainO wants to make 1 change"], "a sentence of many lines stands below the title");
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
      parent: text(200, { zh: "它是哪项任务的一部分；不写就没有", en: "What it is a part of; omitted means none" }),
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
    { id: "parent", label: ["父任务", "Parent task"], value: ["来自前面的修改", "From an earlier change"] },
  ], "a field stands there with its name, never with its description for programs");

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
    { id: "parent", label: ["父任务", "Parent task"], value: ["Harbour overhaul", "Harbour overhaul"] },
  ]);
});

test("a person reads names and days, never an id, a description for programs or the same thing twice", { tags: ["tool.changes", "agent.approval"] }, () => {
  const ops = operationsMap(modules.map(({ of }) => ({ of }) as never)), named: Readonly<Record<string, string>> = { "reference:4fkqybubjm6xm96g0g3i": "Winter Moorings Atlas", "task:k7m2q9xd4pk7m2q9xd4p": "Check the tide table", "file:h8n3r0ye5qh8n3r0ye5q": "Notes/Harbour study.md" };
  const nameOf = (key: Key) => named[key] ?? key, read = (operation: string, input: Record<string, unknown>, team = false) => readChange(renderStepFor(ops, operation, input, nameOf as (id: string) => string), ops, { nameOf, team, person: id => id === "me" ? ["我", "You"] : ["陈思远", "Chen Siyuan"] });

  const reference = read("cite.delete-reference", { reference: "reference:4fkqybubjm6xm96g0g3i" });
  assert.deepEqual([reference.head[1], reference.fields], ['Delete the reference "Winter Moorings Atlas"', []], "what the sentence names isn't said again");
  const lost = read("cite.delete-reference", { reference: "reference:aaaaaaaaaaaaaaaaaaaa" });
  assert.deepEqual(lost.fields.map(({ label, value }) => [label[0], value]), [["文献", ["已删除或不在这台设备上的文献", "Reference, deleted or not on this device"]]]);

  const lamps = read("task.create", { title: "Order two spare lamps", due: "2027-03-01", priority: "high" });
  assert.deepEqual([lamps.head[1], lamps.fields.map(({ label }) => label[1])], ["Make a task: Order two spare lamps", ["Due date", "Priority"]], "all that the sentence only lists at its end stands below it, in whatever order it was sent");
  const task = read("task.create", { title: "Check the tide table of 2027", due: "2027-05-01", priority: "high", assignees: [{ to: "agent", person: "me", agent: "alphaino" }] });
  assert.equal(task.head[1], "Make a task: Check the tide table of 2027");
  assert.deepEqual(task.fields.map(({ label, value }) => [label[1], value[1]]), [["Due date", dateText("2027-05-01", "en")], ["Priority", "High"], ["Agent", "AlphainO"]]);
  assert.deepEqual(read("task.create", { title: "Print", assignees: [{ to: "person", person: "c2f29fb043962b0f9c6f44e9b34f30c3" }] }, true).fields.map(({ label, value }) => [label[0], value[0]]), [["负责人", "陈思远"]]);

  const change = read("task.update", { tasks: ["task:k7m2q9xd4pk7m2q9xd4p"], set: { due: null, title: "Check it again" }, reason: "The table is new", descriptionDigest: "9f86d081884c7d65" });
  assert.equal(change.head[1], "Change: Check the tide table");
  assert.deepEqual(change.fields.map(({ id, label, value }) => [id, label[1], value[1]]), [["set.due", "Due date", "None"], ["set.title", "Title", "Check it again"], ["reason", "Reason", "The table is new"], ["descriptionDigest", "Based on", "The version that was read"]]);
  assert.deepEqual(read("task.set-repeat", { tasks: ["task:k7m2q9xd4pk7m2q9xd4p"], repeat: { rule: { frequency: "weekly" }, from: "due" } }).fields.map(({ label }) => label[1]), ["Repeat"]);
  assert.deepEqual(read("sync.choose-device", { enabled: true }).fields, [], "the sentence is another one for each answer, so it says which one it is");

  assert.deepEqual(read("model.choose", { model: "anthropic/one", work: "answers" }).fields.map(({ id }) => id).includes("work"), true, "a usual value that the sentence passes over stands below it");

  const comment = read("comment.create", { on: { item: "file:h8n3r0ye5qh8n3r0ye5q" }, text: "Look \"here\"" });
  assert.deepEqual(comment.fields.map(({ label, value }) => [label[1], value[1]]), [["Place", "Notes/Harbour study.md"], ["Text", "Look \"here\""]]);
  assert.deepEqual(read("comment.delete", { comment: "comment:72a294ccff2e740bb22a" }).fields.map(({ value }) => value[1]), ["Comment without a name"], "a comment never has a name, so nothing says that it is gone");

  const cited = read("cite.add-citation", { file: "Notes/Harbour study.md", at: "b:9f86d081884c7d65", since: "9f86d081884c7d659a2feaa0c55ad015", references: ["reference:4fkqybubjm6xm96g0g3i"] });
  assert.deepEqual(cited.fields.map(({ label, value }) => [label[1], value[1]]), [["Note", "Notes/Harbour study.md"], ["Place", "The chosen place"], ["Based on", "The version that was read"]]);
  const noticed = read("flow.record-notice", { notice: "n", rule: "r", project: "p", at: "2026-12-30T07:48:00Z", text: "x", why: "y" }).fields.find(({ id }) => id === "at");
  assert.equal(noticed?.value[1], stampText("2026-12-30T07:48:00Z", "en"), "a time is a time, in the clock of the person");
  const filled = read("template.create-note", { template: "Meeting notes", title: "Friday", answers: { constructor: "Lin", title: " " } }).fields.find(({ id }) => id === "answers");
  assert.equal(filled?.value[1], "constructor: Lin; title: (empty)", "names that a person has given stay as they are, and nothing is shown as nothing");

});

test("what stands inside a field is told in words too: which records, what happens to them, and nothing that isn't so", { tags: ["tool.changes", "agent.approval"] }, () => {
  const ops = operationsMap(modules.map(({ of }) => ({ of }) as never)), named: Readonly<Record<string, string>> = { "task:k7m2q9xd4pk7m2q9xd4p": "Check the tide table", "decision:p2m2q9xd4pk7m2q9xd4p": "Which rope", "file:h8n3r0ye5qh8n3r0ye5q": "Notes/Harbour study.md", "review:r2m2q9xd4pk7m2q9xd4p": "file:h8n3r0ye5qh8n3r0ye5q" };
  const nameOf = (key: Key) => named[key] ?? key, read = (operation: string, input: Record<string, unknown>) => Object.fromEntries(readChange(renderStepFor(ops, operation, input, nameOf as (id: string) => string), ops, { nameOf, team: true, person: () => ["陈思远", "Chen Siyuan"] }).fields.map(({ id, value }) => [id, value[1]]));

  assert.equal(read("lifecycle.settle", { stamp: "9f86d081884c7d65", items: [{ id: "task:k7m2q9xd4pk7m2q9xd4p", choice: "delete" }, { id: "review:r2m2q9xd4pk7m2q9xd4p", choice: "keep" }, { id: "review:r3m2q9xd4pk7m2q9xd4p", choice: "archive" }, { id: "decision:p2m2q9xd4pk7m2q9xd4p", choice: "attach", to: "Notes/Other.md" }] })["items"],
    ["Task: Check the tide table; What happens: Delete", "Review: Notes/Harbour study.md; What happens: Keep as it is", "Review: Review without a name; What happens: Archive", "Decision: Which rope; What happens: Move to another note; To: Notes/Other.md"].join("\n"), "a person learns which records are deleted before he allows it");
  assert.equal(read("metrics.page-set", { page: "week", name: "Weekly", scope: "shared", items: [{ widget: "trend", metric: "task.done", version: 1, days: 30, col: 1, row: 0, span: 6 }] })["items"],
    "Shown as: trend; Metric: task.done; Metric version: 1; Days: 30; Column: 1; Row: 0; Width (columns): 6", "a number that is no place and no version of a note stands there as it is");
  assert.equal(read("decision.request", { path: "Notes/Harbour study.md", since: "9f86", at: 20, paragraph: "Which rope do we buy?" })["paragraph"], "Which rope do we buy?", "words that the agent sends are shown");
  const from = (at: string) => read("memory.create", { text: "Rope is short", since: "2027-01-04", sources: [{ at, title: "Harbour study" }] })["sources"];
  assert.deepEqual(["https://harbour.example/fees/2027a1b2c3", "Notes/Harbour study.md", "Notes/k3f9x2ab01.md", "file:h8n3r0ye5qh8n3r0ye5q", "task:k7m2q9xd4pk7m2q9xd4p", "file:h8n3r0ye5qh8n3r0ye5q/k3f9x2ab~2.3abcd12efgh34", "comment:72a294ccff2e740bb22a", "the harbour office", "Sprint2027/Delta"].map(from),
    ["https://harbour.example/fees/2027a1b2c3", "Notes/Harbour study.md", "Notes/k3f9x2ab01.md", "Notes/Harbour study.md", "Check the tide table", "The chosen place in “Notes/Harbour study.md”", "Comment without a name", "the harbour office", "Sprint2027/Delta"].map(place => `Place: ${place}; Title: Harbour study`), "where something comes from is said, whatever the field is called");
  assert.equal(from("/k3f9x2ab"), "Title: Harbour study; Place: The chosen place", "the mark of a block says nothing by itself, and stands behind what a person can judge");
  assert.deepEqual(["first draft of the fee note", "harbour-fee-2027", "k3f9x2ab01cd"].map(key => read("document.create", { path: "Notes/Fee.md", text: "x", key })["key"]), ["first draft of the fee note", "harbour-fee-2027", "Checked by Orbit"], "words that an agent writes are shown in every field");
  assert.equal(read("detail.copy-link", { item: "task:k7m2q9xd4pk7m2q9xd4p", at: "comments" })["at"], "comments");
  assert.equal(read("task.update-checkbox", { file: "file:h8n3r0ye5qh8n3r0ye5q", at: "abcdef12gh", ticked: true })["at"], "The chosen place", "the fingerprint of a line is a sign also where its digits stand together");
  const revision = JSON.stringify(["decision.decisions", "decision:p2m2q9xd4pk7m2q9xd4p", { state: 3 }, "k3f9x2ab01cdk3f9x2ab"]);
  assert.deepEqual([read("decision.start", { decision: "decision:p2m2q9xd4pk7m2q9xd4p", review: revision })["review"], read("template.insert", { file: "Notes/Harbour study.md", template: "Fees", since: "qwertzuiop" })["since"]], ["The version that was read", "The version that was read"]);
  assert.equal(read("access.approve-incoming", { entries: [{ commit: "9f86d081884c7d65", path: "Notes/A.md", after: "9f86d081884c7d659a2f", target: "Notes" }] })["entries"], "Path: Notes/A.md; Target: Notes; Internal reference: Checked by Orbit; Based on: The version that was read");
  assert.equal(read("cite.create-reference", { kind: "report", title: "Rope", authors: [{ whole: "World Harbour Office" }] })["authors"], "Full name: World Harbour Office");
  assert.equal(read("board.move-card", { task: "task:a2m2q9xd4pk7m2q9xd4p", to: { parent: "task:k7m2q9xd4pk7m2q9xd4p" } })["to"], "Parent task: Check the tide table", "the only field inside another one keeps its name where that says something");

  /** Books that AlphainO keeps for itself while it answers and counts; no person is asked about them. */
  const kept = new Set(["alphaino.keep-reading", "metrics.update-days"]), unnamed = new Set<string>(), untrue = new Set<string>();
  const strip = (type: Type<unknown> | undefined): Type<unknown> | undefined => type && type.of && ("maybe" in type || !type.fields && !type.either) ? strip(type.of) : type;
  const walk = (operation: AnyOperation, path: string, type: Type<unknown> | undefined): void => {
    const at = strip(type);
    for (const { fields } of at?.fields ? [at] : (at?.either ?? []).map(branch => strip(branch) ?? branch)) for (const [field, inside] of Object.entries(fields ?? {})) {
      const name = nameOfField(field, operation, true), where = `${operation.id}:${path}${field}`;
      if (name[0] === field) unnamed.add(where);
      if (name[1] === "Based on" && strip(inside)?.json["format"]) untrue.add(where);
      if (!["repeat", "names", "blocks"].includes(field)) walk(operation, `${path}${field}.`, inside);
    }
  };
  for (const operation of ops.values()) {
    if (operation.agent === "never" || operation.does === "read" || operation.does === "write" && operation.silent || operation.id.startsWith("tool.") || kept.has(operation.id)) continue;
    walk(operation, "", operation.input);
  }
  assert.deepEqual([[...unnamed], [...untrue]], [[], []], "every field that an agent can send has a name for people, in the labels of its module or in view/fields.ts, also inside another one");
});

test("reasons, rewrite mark, and target extraction work in both languages", { tags: ["tool.changes", "agent.approval", "tool.rewrite-warning"] }, () => {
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
    operations: { openItem, openNote, saveList, markNote },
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
        saveList: { run: async () => {} },
        markNote: { run: async () => {} },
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

/** The changes as they are drawn: the words that follow each box, or those of the only change, which has none. */
function drawn(steps: readonly Step[], options: { readonly all?: boolean } = {}) {
  const dom = domHost(), place = dom.win.document.createElement("div");
  dom.win.document.body.append(place);
  mount(dom.host, place, () => drawAskSteps({
    ground: dom.ground, plan: makePlan({ steps, chosen: steps.map((_, index) => index + 1) }), said: reasonsLine(reasonsAbove(steps)), operations: allDeclaredOperations(),
    checkboxFor: () => state(true), onToggle() {}, ...options,
  }));
  dom.flushFrames();
  const words: string[] = [];
  for (const row of place.querySelector("orbit-root")!.children) {
    if (row.classList.contains("orbit-checkbox")) words.push(row.textContent!);
    else words[Math.max(0, words.length - 1)] = [words.at(-1), row.textContent].filter(Boolean).join(" | ");
  }
  const boxes = place.querySelectorAll('input[type="checkbox"]').length, diff = place.querySelectorAll(".orbit-diff").length;
  dom.dispose();
  return { words, boxes, diff };
}

test("a change that deletes, leaves Orbit or moves a limit says so itself, unless every change waits for that same reason", { tags: ["agent.approval"] }, () => {
  for (const danger of ["deletes", "leaves", "file", "here", "limits"] as const) {
    const says = reasonsLine([danger])![1], tells = (...because: Step["because"][]) => drawn(because.map(one => makeStep({ because: one }))).words.map(line => line.includes(says));
    assert.deepEqual(tells([danger], []), [true, false], danger);
    assert.deepEqual([tells([danger], [danger]), tells(["kind", danger], [danger, "kind"])], [[false, false], [false, false]], "what all share stands above them, in whatever order it was found");
    assert.deepEqual([[["kind", danger], ["kind"]], [["kind", danger], [danger, "kind"]], [[danger], []]].map(all => reasonsAbove(all.map(because => makeStep({ because: because as Step["because"] })))), [["kind"], [danger, "kind"], []], "above them stands nothing that only one of them has, so nothing is said twice");
    assert.equal(drawn([makeStep({ because: [danger, "kind"] }), makeStep({ because: ["kind"] })]).words[1]!.includes(reasonsLine(["kind"])![1]), false, "the usual reason stands above once");
  }
});

test("each change says where it happens, before and after; only what goes outside leaves Orbit", { tags: ["agent.approval", "tool.changes", "alphaino.undo-run"] }, async () => {
  const desk = await openDesk();
  try {
    const noteId = await desk.makeNote(), signal = new AbortController().signal;
    const all = desk.entry.run({ run: desk.actor(), key: "k-where", on: "request:where", steps: [{ operation: saveList.id, input: {} }, { operation: markNote.id, input: {} }, { operation: send.id, input: { id: noteId } }] }, signal);
    await desk.pass();
    assert.deepEqual(desk.rows()[0]!.steps.map(step => step.because), [["file"], ["here"], ["leaves"]], "all are asked for, each for its own reason");
    const below = desk.mountBelow("request:where"), order = (says: Readonly<Record<string, { readonly en: string }>>) => ["file", "here", "leaves"].map(why => below.el.textContent!.indexOf(says[why]!.en));
    await desk.pass();
    desk.dom.clock.pass(GUARD_MS);
    desk.dom.flushFrames();
    const asked = order(asksBecause);
    assert.ok(asked[0]! > 0 && asked[0]! < asked[1]! && asked[1]! < asked[2]!, below.el.textContent!);
    assert.equal(findButton(below.el, "Allow")!.dataset["tone"], "danger");
    findButton(below.el, "Allow")!.click();
    await desk.pass();
    assert.equal((await desk.world.finish(all)).state, "done");
    await settle(desk.dom.flushFrames);
    [...below.el.querySelectorAll<HTMLButtonElement>("button")].find(button => button.getAttribute("aria-expanded") === "false")!.click();
    await settle(desk.dom.flushFrames);
    findButton(below.el, "Take back all 3")!.click();
    await desk.pass();
    await settle(desk.dom.flushFrames);
    const stayed = order(staysBecause);
    assert.ok(stayed[0]! > 0 && stayed[0]! < stayed[1]! && stayed[1]! < stayed[2]!, below.el.textContent!);
    assert.equal(below.el.textContent!.includes(staysBecause.changed.en), false, "nobody has changed them since");
    below.close();

    const alone = desk.entry.run({ run: desk.actor(), key: "k-file", on: null, steps: [{ operation: saveList.id, input: {} }] }, signal);
    await desk.pass();
    const view = desk.mountDialog(desk.rows().find(row => row.state === "waits")!.plan);
    await desk.pass();
    desk.dom.flushFrames();
    assert.equal(findButton(view.el, "Allow")!.dataset["tone"], "main", "a file in one's own vault is no danger");
    findButton(view.el, "Don’t allow")!.click();
    await desk.pass();
    assert.equal((await desk.world.finish(alone)).state, "declined");
    view.close();
  } finally {
    desk.dispose();
  }
});

test("whatever an agent may call says that it stays here, or it can reach outside", { tags: ["agent.approval"] }, () => {
  const outside = new Set(["net", "web", "processes", "transport", "secrets", "host.git-backup", "system.builds"]), silent: string[] = [];
  for (const one of allDeclaredOperations().values()) {
    if (one.does !== "reach" || one.agent === "never") continue;
    const services = (one.uses ?? []).map(({ id }) => id).filter(id => outside.has(id));
    if (one.stays) assert.deepEqual(services, [], one.id + " says that it stays here");
    else if (!services.length) silent.push(one.id);
  }
  assert.deepEqual(silent.sort(), ["alphaino.send-question", "board.refresh", "card.get", "guard.copy-invite", "mention.resend", "sync.release", "sync.settle", "tool.run-steps"], "of these a person reads that they leave Orbit: they ask a model, sync, fetch, invite, write to others or run other operations");
});

test("one change has no box and no second sentence; of many the first eight stand there, with whatever nobody can take back", { tags: ["agent.approval", "tool.changes"] }, () => {
  const texts = { before: "The fee rises.", after: "The fee rises with the tide." };
  const alone = drawn([makeStep({ operation: "docmodel.patch", input: { file: "file:harbour", edits: [] }, texts })]);
  assert.deepEqual([alone.boxes, alone.diff], [0, 1], "its comparison is open");
  assert.equal(alone.words.join().includes("Create task"), false, "the sentence is the title of the window");
  const two = drawn([makeStep({ texts }), makeStep()]);
  assert.deepEqual([two.boxes, two.diff], [2, 0], "among several a comparison opens at its line");
  assert.match(two.words[0]!, /See note changes/);

  const many = Array.from({ length: 49 }, (_, index) => makeStep({ input: { title: `Item ${index + 1}` }, because: index === 30 ? ["deletes"] : ["kind"] }));
  const some = drawn(many, { all: false }), all = drawn(many);
  assert.deepEqual([some.boxes, all.boxes], [9, 49]);
  assert.match(some.words[8]!, /deletes something permanently.*Item 31.*Show 40 more/);
  assert.equal(drawn(many.slice(0, 9), { all: false }).boxes, 9, "a button never stands for one change alone");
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
      why: "The note left two questions {open}.",
    }, new AbortController().signal);
    await desk.pass();

    const [waitingPlan] = desk.rows();
    assert.equal(waitingPlan?.state, "waits");
    const view = desk.mountDialog(waitingPlan.plan);
    await desk.pass();
    desk.dom.flushFrames();
    assert.match(view.el.textContent!, /Agent note: The note left two questions \{open\}\./, "what the agent has written stands there as it is");

    const headline = view.getTitle();
    assert.equal(view.el.querySelector(".orbit-tool-headline"), null, "what is asked is the title of the window and stands there once");
    assert.match(headline, /AlphainO wants to/i);
    assert.ok(findButton(view.el, "Allow"), "Allow button present");
    assert.ok(findButton(view.el, "Don’t allow"), "Don’t allow button present");

    const checkboxes = [...view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    assert.equal(checkboxes.length, 2, "what is asked stands open from the start");
    for (const box of checkboxes) {
      const label = box.closest("label")?.textContent?.trim() ?? "";
      assert.ok(label.length > 0, "screen reader has a meaningful label for each tick");
    }

    (desk.dom.host.language as { value: "zh" | "en" }).value = "zh";
    await settle(desk.dom.flushFrames);
    assert.match(view.getTitle(), /AlphainO 想/);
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

    const checkboxes = [...view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    assert.equal(checkboxes.length, 3);
    checkboxes[0]!.click();
    checkboxes[0]!.dispatchEvent(new desk.dom.win.Event("change", { bubbles: true }));
    await desk.pass();
    await settle(desk.dom.flushFrames);

    assert.deepEqual(desk.rows()[0]?.chosen, [3], "unchecking step 1 also omits dependent step 2");
    assert.deepEqual(boxesOf(view.el).map(box => box.checked), [false, false, true]);
    assert.ok(findButton(view.el, "Allow 1 change"), "the button says how many of them");
    assert.match(view.getTitle(), /wants to make 3 changes$/, "the title keeps the full number");

    view.close();
    await desk.pass();
    assert.equal(desk.rows()[0]?.state, "waits", "closing the dialog decides nothing");

    const reopened = desk.mountDialog(waitingPlan!.plan);
    await desk.pass();
    desk.dom.clock.pass(GUARD_MS);
    desk.dom.flushFrames();
    findButton(reopened.el, "Allow 1 change")!.click();
    await desk.pass();
    const became = await desk.world.finish(running);
    assert.deepEqual(became.steps.map(s => s.state), ["left-out", "left-out", "done"]);
    reopened.close();
  } finally {
    desk.dispose();
  }
});

test("ticks may follow each other quickly: the last one counts, and nothing is allowed before it is kept", { tags: ["agent.approval"] }, async () => {
  const desk = await openDesk();
  try {
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const running = desk.entry.run({
      run: desk.actor(), key: "k-quick", on: null,
      steps: ["First", "Second", "Third"].map(title => ({ operation: add.id, input: { title } })),
    }, new AbortController().signal);
    await desk.pass();
    const view = desk.mountDialog(desk.rows()[0]!.plan), checked = () => boxesOf(view.el).map(box => box.checked);
    await desk.pass();
    desk.dom.clock.pass(GUARD_MS);
    desk.dom.flushFrames();

    boxesOf(view.el)[0]!.click();
    boxesOf(view.el)[1]!.click();
    findButton(view.el, "Allow")!.click();
    await settle(desk.dom.flushFrames);
    assert.deepEqual(checked(), [false, false, true]);
    assert.match(view.el.textContent!, /Updating what you are allowing/);
    await desk.pass();
    await settle(desk.dom.flushFrames);
    assert.deepEqual([desk.rows()[0]?.state, desk.rows()[0]?.chosen], ["waits", [3]], "Allow didn’t take what the person had just taken out");
    assert.deepEqual(checked(), [false, false, true]);
    assert.doesNotMatch(view.el.textContent!, /Updating what you are allowing/, "what is over isn’t said any more");

    desk.dom.clock.pass(GUARD_MS);
    desk.dom.flushFrames();
    findButton(view.el, "Allow 1 change")!.click();
    await desk.pass();
    assert.deepEqual((await desk.world.finish(running)).steps.map(step => step.state), ["left-out", "left-out", "done"]);
    view.close();
  } finally {
    desk.dispose();
  }
});

test("a person can say what to do instead, and Cancel leaves the question as it was", { tags: ["agent.approval"] }, async () => {
  const desk = await openDesk();
  try {
    await desk.world.finish(desk.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: desk.orbit.press() }));
    const running = desk.entry.run({ run: desk.actor(), key: "k-instead", on: null, steps: [{ operation: add.id, input: { title: "Draft note" } }] }, new AbortController().signal);
    await desk.pass();
    const view = desk.mountDialog(desk.rows()[0]!.plan), acts = () => ["Allow", "Don’t allow", "Don’t allow, and send", "Cancel"].filter(label => findButton(view.el, label));
    await desk.pass();
    desk.dom.flushFrames();
    const instead = async () => {
      findButton(view.el, "More")!.click();
      await settle(desk.dom.flushFrames);
      [...desk.dom.win.document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes("say what to do instead"))!.click();
      await settle(desk.dom.flushFrames);
      desk.dom.flushFrames();
      const field = view.el.querySelector<HTMLTextAreaElement>(".orbit-writing-field textarea")!;
      assert.equal(desk.dom.win.document.activeElement === field, true, "one can write at once");
      assert.deepEqual(acts(), ["Don’t allow, and send", "Cancel"]);
      return field;
    };
    await instead();
    findButton(view.el, "Cancel")!.click();
    await settle(desk.dom.flushFrames);
    assert.deepEqual([acts(), desk.rows()[0]?.state], [["Allow", "Don’t allow"], "waits"]);

    const field = await instead();
    field.value = "Write it into {today}";
    field.dispatchEvent(new desk.dom.win.Event("input", { bubbles: true }));
    findButton(view.el, "Don’t allow, and send")!.click();
    await desk.pass();
    const became = await desk.world.finish(running);
    assert.deepEqual([became.state, became.said], ["declined", "Write it into {today}"]);
    desk.dom.flushFrames();
    assert.match(view.el.textContent!, /You said: Write it into \{today\}/);
    assert.equal(desk.dom.errors.length, 0, String(desk.dom.errors[0]));
    view.close();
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
    assert.ok(findButton(below.el, "Don’t allow"), "inline question renders below the request");

    findButton(below.el, "Don’t allow")!.click();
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
    assert.match(entry.title, /AlphainO 想/);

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

    assert.match(view.getTitle(), /wants to make 50 changes$/);
    assert.equal(boxesOf(view.el).length, 8, "the first eight stand open");
    const reason = asksBecause.kind.en;
    assert.equal(view.el.textContent!.split(reason).length - 1, 1, "a reason that all changes share is said once");
    findButton(view.el, "Show 42 more")!.click();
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
    ["path", "version"],
    "sync.choose keeps empty path (#24621); its sentence is another one for each action",
  );
  assert.deepEqual(
    idsOf(renderStepFor(ops, "sync.choose", { path: "Notes/Plan.md", version: "v1", action: "send" })),
    ["version"],
    "sync.choose omits verbatim path while keeping version",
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
    ground: undefined as never,
    said: null,
    operations: ops,
    checkboxFor: () => state(true),
    onToggle() {},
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
          const { head, fields: rows } = readChange(makeStep({ operation: op.id, input: input as Json, says: stepSays }), ops, { nameOf: nameOf as (k: Key) => string }), visibleIds = rows.map(f => f.id);
          assert.ok(stepSays.zh.startsWith(head[0]) && stepSays.en.startsWith(head[1]), `${op.id}: the sentence is only ever cut at its end`);
          for (const [k, v] of Object.entries(input)) {
            if (v === undefined) continue;
            if (visibleIds.some(id => id === k || id.startsWith(k + "."))) continue;
            const type = unwrap(fields[k]), records: readonly string[] = [v].flat().filter(one => typeof one === "string" && one.includes(":")) as string[];
            if (records.length && k !== declaredField) {
              for (const one of records) assert.ok(head.every(said => said.includes(nameOf(one))), `${op.id}: "${k}" was omitted although the sentence doesn't name ${one}`);
              continue;
            }
            const listed: unknown = type?.json["enum"], choices: readonly unknown[] = typeof v === "boolean" ? [true, false] : k !== declaredField && Array.isArray(listed) ? listed : [];
            if (choices.length > 1) {
              for (const language of ["zh", "en"] as const) assert.equal(new Set(choices.map((choice): string => op.says!({ ...input, [k]: choice }, language, nameOf))).size, choices.length, `${op.id}: "${k}" was omitted although the sentence doesn't tell its value`);
              continue;
            }
            assert.equal(k, declaredField, `${op.id}: only declared saysField may be omitted, but "${k}" was omitted`);
            assert.equal(typeof v, "string", `${op.id}: omitted field "${k}" must be string`);
            assert.ok((v as string).length > 0 && !unsafeCheck.test(v as string), `${op.id}: unsafe value ${JSON.stringify(v)} was omitted`);
            assert.ok(head.every(said => said.includes(v as string)), `${op.id}: omitted value ${JSON.stringify(v)} missing from the sentence`);
          }
        }
      }
    }
  }
  assert.ok(declaredCount > 0, "expected operations declaring saysField");
});
