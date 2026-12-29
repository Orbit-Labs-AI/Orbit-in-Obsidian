import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN } from "../../../src/contracts/agent.ts";
import { createComment, deleteComment, deleteThread, comments, replyTo, threads } from "../../../src/contracts/comment.ts";
import { packer, privacy, type ContextPacket, type Packer, type PrivacyClassifier } from "../../../src/contracts/context.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { createProject, projects, updateProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { collection, contract, give, implement, key, operation, shape, text, writes, type Key, type Module, type Tx } from "../../../src/kernel/index.ts";
import { about, harbour, here, NOTE, type Harbour } from "../alphaino/harbour.ts";

const REST = "The rest is typed later.";
const packerOf = (lab: Harbour): Promise<Packer> => new Promise(done => { lab.orbit.me.items(packer, ([one]) => { if (one) void one.load().then(done); }); });
const rows = collection({ id: "access.rules", feature: "access.rules", key: { rule: key("rule") }, fields: { hides: text(400) } });
const addRule = operation({
  id: "access.add", feature: "access.rules", does: "write", agent: "asks", name: { zh: "加规则", en: "Add a rule" }, what: { zh: "不再让 Agent 看到一条记录。", en: "Hides a record from the agent." },
  input: shape({ hides: text(400) }), writes: [writes(rows, { create: true })], says: () => "rule",
});
const rules = contract({ id: "access", guards: true, collections: [rows], operations: { addRule } });
const access: Module = { of: rules, load: async () => ({ default: implement(rules, context => ({
  guard: { may: () => ({ yes: true }), sees: (by, _, id) => !by.agent || ![...context.all(rows)].some(({ hides }) => hides === id) }, operations: { addRule(tx: Tx, rule) { tx.create(rows, rule); } },
})) }) };
const hide = ({ lab, me }: Pick<Packed, "lab" | "me">, hides: Key) => lab.soon(me.call(addRule, { hides }, { press: lab.orbit.press() }), 50);

async function packed(more: readonly Module[] = []) {
  const lab = await harbour(more), { me } = lab.orbit, pane = lab.notes.open(NOTE);
  const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const { project } = (await lab.soon(me.call(createProject, { name: "Quay" }))).out;
  const [task] = (await lab.soon(me.call(createTask, { title: "Paint the quay", project }))).out.tasks as [TaskKey];
  const [part] = (await lab.soon(me.call(createTask, { title: "Buy the brushes", parent: task }))).out.tasks as [TaskKey];
  const [first] = (await lab.soon(me.call(createTask, { title: "Order the paint" }))).out.tasks as [TaskKey];
  await lab.soon(me.call(updateTask, { tasks: [task], set: { prerequisites: { add: [first] } } }, { expect: me.get(tasks, task)!.$.revision }));
  const { thread, comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: "The old paint peels." }))).out;
  const chosen = (one: Handle): Handle => ({ ...one, why: "chosen" });
  const { ask } = lab.request({ about: [about(thread), chosen(here({ to: "file", file })), chosen(about(task)), chosen(about(project))] });
  const code = await lab.soon(packerOf(lab)), agent = lab.orbit.stay(lab.orbit.as({ person: me.me, agent: { id: BUILT_IN } }, "agent"), me.signal), pack = (ms = 2_000): Promise<ContextPacket> => lab.soon(code.pack(agent, ask, 60_000), ms);
  return { lab, me, agent, pane, file, project, task, part, first, thread, comment, code, pack, ask };
}
type Packed = Awaited<ReturnType<typeof packed>>;
const textOf = ({ sources }: ContextPacket): string => sources.map(({ text }) => text).join("\n");

const changes: Record<string, (at: Packed) => unknown> = {
  "a line is deleted": ({ lab, me, comment }) => lab.soon(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, me.get(comments, comment)!.thread!)!.$.revision] })),
  "the thread is deleted": ({ lab, me, thread, comment }) => lab.soon(me.call(deleteThread, { thread }, { expect: [me.get(threads, thread)!.$.revision, me.get(comments, comment)!.$.revision] })),
  "the note is typed into": ({ pane }) => pane.type({ from: 0, to: 0, insert: "Now. " }),
  "the note is closed and changed by another device": ({ lab, pane }) => { lab.notes.close(pane); lab.notes.files.set(NOTE, "# Harbour, rewritten elsewhere\n"); },
  "the task gets another name": ({ lab, me, task }) => lab.soon(me.call(updateTask, { tasks: [task], set: { title: "Paint the pier" } }, { expect: me.get(tasks, task)!.$.revision })),
  "a part of the task gets another name": ({ lab, me, part }) => lab.soon(me.call(updateTask, { tasks: [part], set: { title: "Borrow the brushes" } }, { expect: me.get(tasks, part)!.$.revision })),
  "a part of the task is deleted": ({ lab, me, part }) => lab.soon(me.call(deleteTask, { tasks: [part] } as never, { expect: me.get(tasks, part)!.$.revision })),
  "a task that has to be finished first gets another name": ({ lab, me, first }) => lab.soon(me.call(updateTask, { tasks: [first], set: { title: "Fetch the paint" } }, { expect: me.get(tasks, first)!.$.revision })),
  "the agent can't see a line any more": at => hide(at, at.comment),
  "the agent can't see the thread any more": at => hide(at, at.thread),
  "the agent can't see the note any more": at => hide(at, at.file),
  "the agent can't see the task any more": at => hide(at, at.task),
  "the agent can't see a part of the task any more": at => hide(at, at.part),
  "the agent can't see a task that has to be finished first any more": at => hide(at, at.first),
  "the agent can't see the project any more": at => hide(at, at.project),
  "the project gets another name": ({ lab, me, project }) => lab.soon(me.call(updateProject, { project, set: { name: "Pier" } } as never, { expect: me.get(projects, project)!.$.revision })),
};
for (const [what, change] of Object.entries(changes)) test(`a packet is no longer current as soon as ${what}`, { tags: ["context.freshness"] }, async () => {
  const at = await packed([access]), packet = await at.pack();
  match(textOf(packet), /The old paint peels[^]*typed later[^]*Paint the quay[^]*Buy the brushes[^]*Order the paint[^]*Project: Quay/);
  strictEqual(at.code.isCurrent(packet), true);
  await change(at);
  strictEqual(at.code.isCurrent(packet), false);
  strictEqual(at.code.isCurrent(await at.pack()), true);
});

test("a packet stays current while only things change that it doesn't rest on", { tags: ["context.freshness"] }, async () => {
  const at = await packed([access]), { lab, me, thread } = at, packet = await at.pack();
  lab.notes.files.set("Notes/Tide.md", "Low at noon.\n");
  await lab.soon(me.call(ensureFile, { path: "Notes/Tide.md" }));
  const [other] = (await lab.soon(me.call(createTask, { title: "Something else" }))).out.tasks as [TaskKey];
  await hide(at, other);
  await lab.pass(50);
  strictEqual(at.code.isCurrent(packet), true);
  await lab.soon(me.call(replyTo, { thread, text: "Newer." }));
  strictEqual(at.code.isCurrent({ ...packet }), false, "a packet that the packer didn't give out");
});

test("what changes while a packet is composed is read again, so that all of it stood at one moment", { tags: ["context.freshness"] }, async () => {
  const at = await packed(), { lab, me, agent, pane, comment } = at, turns = lab.notes.origins.length;
  pane.composing = true;
  const work = at.code.pack(agent, at.ask, 60_000);
  try {
    await lab.until("the note is read", () => lab.notes.origins.length > turns);
    await lab.soon(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, me.get(comments, comment)!.thread!)!.$.revision] }), 50);
    pane.type({ from: pane.text.indexOf(REST), to: pane.text.indexOf(REST) + REST.length, insert: "Now it is typed." });
  } finally { pane.composing = false; }
  let packet!: ContextPacket;
  void work.then(done => { packet = done; });
  await lab.until("the packet", () => !!packet);
  match(textOf(packet), /Now it is typed/);
  doesNotMatch(textOf(packet), /typed later|old paint/);
  strictEqual(at.code.isCurrent(packet), true);
});

test("the very first packet after the start holds the note, and asks first whether it is private", { tags: ["context.privacy", "context.pack"] }, async () => {
  const asked: string[] = [], judge: PrivacyClassifier = { classify: (key, path) => { asked.push(path ?? key); return "private"; } };
  const of = contract({ id: "judge", gives: [give(privacy, { id: "judge.privacy", feature: "context.privacy", data: {} })] });
  const lab = await harbour([{ of, load: async () => ({ default: implement(of, () => ({ gives: { "judge.privacy": judge } })) }) }]), { file } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out;
  const start = lab.device.host.bind(lab.device);
  lab.device.host = () => { const host = start(); return { ...host, clock: { ...host.clock, frame: () => lab.world.pause(100) } }; };
  await lab.again();
  const { ask } = lab.request({ about: [here({ to: "file", file })] });
  const packet = await lab.soon(packerOf(lab).then(code => code.pack(lab.orbit.me, ask, 60_000)));
  match(textOf(packet), /typed later/);
  deepStrictEqual([packet.hasPrivate, asked.includes(NOTE)], [true, true]);
});
