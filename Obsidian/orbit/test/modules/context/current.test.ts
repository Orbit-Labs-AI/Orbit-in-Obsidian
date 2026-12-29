import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { createComment, deleteComment, comments, replyTo, threads } from "../../../src/contracts/comment.ts";
import { packer, privacy, type ContextPacket, type Packer, type PrivacyClassifier } from "../../../src/contracts/context.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { createProject, projects, updateProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { collection, contract, give, implement, key, operation, shape, text, writes, type Module, type Tx } from "../../../src/kernel/index.ts";
import { about, harbour, here, NOTE, type Harbour } from "../alphaino/harbour.ts";

const REST = "The rest is typed later.";
const packerOf = (lab: Harbour): Promise<Packer> => new Promise(done => { lab.orbit.me.items(packer, ([one]) => { if (one) void one.load().then(done); }); });
const rows = collection({ id: "access.rules", feature: "access.rules", key: { rule: key("rule") }, fields: { text: text(80) } });
const addRule = operation({
  id: "access.add", feature: "access.rules", does: "write", agent: "asks", name: { zh: "加规则", en: "Add a rule" }, what: { zh: "加一条规则。", en: "Adds a rule." },
  input: shape({}), writes: [writes(rows, { create: true })], says: () => "rule",
});
const rules = contract({ id: "access", guards: true, collections: [rows], operations: { addRule } });
const access: Module = { of: rules, load: async () => ({ default: implement(rules, () => ({
  guard: { may: () => ({ yes: true }), sees: () => true }, operations: { addRule(tx: Tx) { tx.create(rows, { text: "nobody" }); } },
})) }) };

async function packed(more: readonly Module[] = []) {
  const lab = await harbour(more), { me } = lab.orbit, pane = lab.notes.open(NOTE);
  const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const { project } = (await lab.soon(me.call(createProject, { name: "Quay" }))).out;
  const [task] = (await lab.soon(me.call(createTask, { title: "Paint the quay", project }))).out.tasks as [TaskKey];
  const [part] = (await lab.soon(me.call(createTask, { title: "Buy the brushes", parent: task }))).out.tasks as [TaskKey];
  const { thread, comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: "The old paint peels." }))).out;
  const chosen = (one: Handle): Handle => ({ ...one, why: "chosen" });
  const { ask } = lab.request({ about: [about(thread), chosen(here({ to: "file", file })), chosen(about(task)), chosen(about(project))] });
  const code = await lab.soon(packerOf(lab)), pack = (ms = 2_000): Promise<ContextPacket> => lab.soon(code.pack(me, ask, 60_000), ms);
  return { lab, me, pane, file, project, task, part, thread, comment, code, pack, ask };
}
type Packed = Awaited<ReturnType<typeof packed>>;
const textOf = ({ sources }: ContextPacket): string => sources.map(({ text }) => text).join("\n");

const changes: Record<string, (at: Packed) => unknown> = {
  "a line is deleted": ({ lab, me, comment }) => lab.soon(me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, me.get(comments, comment)!.thread!)!.$.revision] })),
  "the note is typed into": ({ pane }) => pane.type({ from: 0, to: 0, insert: "Now. " }),
  "the note is closed and changed by another device": ({ lab, pane }) => { lab.notes.close(pane); lab.notes.files.set(NOTE, "# Harbour, rewritten elsewhere\n"); },
  "the task gets another name": ({ lab, me, task }) => lab.soon(me.call(updateTask, { tasks: [task], set: { title: "Paint the pier" } }, { expect: me.get(tasks, task)!.$.revision })),
  "a part of the task gets another name": ({ lab, me, part }) => lab.soon(me.call(updateTask, { tasks: [part], set: { title: "Borrow the brushes" } }, { expect: me.get(tasks, part)!.$.revision })),
  "a part of the task is deleted": ({ lab, me, part }) => lab.soon(me.call(deleteTask, { tasks: [part] } as never, { expect: me.get(tasks, part)!.$.revision })),
  "a rule about who may see what is added": async ({ lab, me }) => { await lab.soon(me.call(addRule, {}, { press: lab.orbit.press() })); await lab.pass(50); },
  "the project gets another name": ({ lab, me, project }) => lab.soon(me.call(updateProject, { project, set: { name: "Pier" } } as never, { expect: me.get(projects, project)!.$.revision })),
};
for (const [what, change] of Object.entries(changes)) test(`a packet is no longer current as soon as ${what}`, { tags: ["context.freshness"] }, async () => {
  const at = await packed([access]), packet = await at.pack();
  match(textOf(packet), /The old paint peels[^]*typed later[^]*Paint the quay[^]*Buy the brushes[^]*Project: Quay/);
  strictEqual(at.code.isCurrent(packet), true);
  await change(at);
  strictEqual(at.code.isCurrent(packet), false);
  strictEqual(at.code.isCurrent(await at.pack()), true);
});

test("a packet stays current while only things change that it doesn't rest on", { tags: ["context.freshness"] }, async () => {
  const at = await packed(), { lab, me, thread } = at, packet = await at.pack();
  lab.notes.files.set("Notes/Tide.md", "Low at noon.\n");
  await lab.soon(me.call(ensureFile, { path: "Notes/Tide.md" }));
  await lab.soon(me.call(createTask, { title: "Something else" }));
  strictEqual(at.code.isCurrent(packet), true);
  await lab.soon(me.call(replyTo, { thread, text: "Newer." }));
  strictEqual(at.code.isCurrent({ ...packet }), false, "a packet that the packer didn't give out");
});

test("what changes while a packet is composed is read again, so that all of it stood at one moment", { tags: ["context.freshness"] }, async () => {
  const at = await packed(), { lab, me, pane, comment } = at, turns = lab.notes.origins.length;
  pane.composing = true;
  const work = at.code.pack(me, at.ask, 60_000);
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
