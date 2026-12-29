import assert from "node:assert/strict";
import { test } from "node:test";
import { listChanges, type ItemCode, type ItemNow } from "../../../src/contracts/detail.ts";
import { archiveProject, createProject, projects, updateProject } from "../../../src/contracts/project.ts";
import { archiveTask, assignTask, cancelTask, createTask, deletedPlaces, deleteTask, editDescription, finishTask, getDescription, getTask, listDeleted, listTasks, moveTask, reopenTask, restoreTask, setAcceptor, setPermission, splitTask, submitTask, taskModule, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { agentEntry, contract, implement, Orbit, type AgentEntry, type Key, type Speaker } from "../../../src/kernel/index.ts";
import { commentModule, comments, createComment, replyTo, threads } from "../../../src/contracts/comment.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { World } from "../../kit/world/world.ts";
import { Device, taskModules } from "./fixture.ts";

test("only the words of the act that still sets this field are visible, and only with access to the whole act", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const bob = orbit.stay(agent, new AbortController().signal);
  const ids = await world.finish(Promise.all(Array.from({ length: 20 }, (_, n) => orbit.me.call(createTask, { title: "Proof " + n }).then(done => done.out.tasks[0]!))));
  const key = ids[0]!, last = ids.at(-1)!;
  const read = () => world.finish(bob.said(tasks, key, "status"));
  assert.equal(await read(), null);
  const { act } = await world.finish(orbit.me.call(submitTask, { tasks: ids, report: "All pages are numbered." }));
  await world.finish(orbit.me.call(updateTask, { tasks: [key], set: { title: "First page" }, reason: "Renamed" }));
  const report = await read();
  assert.deepEqual([report?.act, report?.did, report?.by.person, report?.words], [act, "task.submit", "ada", "All pages are numbered."]);
  const pending = bob.said(tasks, key, "status");
  for (const id of ids.slice(1)) hidden.add(id);
  assert.equal(await world.finish(pending), null);
  assert.equal(await read(), null);
  assert.equal((await world.finish(orbit.me.said(tasks, key, "status")))?.words, report?.words);
  const changes = await world.finish(bob.past({ records: [key], most: 10 }));
  const visible = changes.acts.find(one => one.act.act === act);
  assert.deepEqual(visible?.act.do.map(target => target.id), [key]);
  assert.deepEqual([visible?.act.out, visible?.act.words], [undefined, undefined]);
  assert.equal(visible?.happened.filter(({ event }) => event.id === "task.submitted").length, 1);
  assert.ok(!JSON.stringify(changes).includes(last));
  assert.doesNotMatch(JSON.stringify(changes), /All pages are numbered/);
  assert.deepEqual((await world.finish(bob.past({ most: 1, records: [last], acts: [act!] }))).acts, []);
  assert.equal((await world.finish(agent.call(getTask, { task: key }))).out.said, null);
  const history = (await world.finish(agent.call(listChanges, { item: key }))).out;
  assert.equal(history.changes.find(one => one.act === act)?.reason, "");
  assert.doesNotMatch(JSON.stringify(history), /All pages are numbered/);
  hidden.clear();
  const all = await world.finish(bob.past({ records: [key], most: 10 }));
  const submitted = all.acts.find(one => one.act.act === act);
  assert.equal(submitted?.happened.filter(({ event }) => event.id === "task.submitted").length, 20);
  await world.finish(orbit.me.call(updateTask, { tasks: [key], status: "in-progress" }));
  assert.equal(await read(), null);
  await device.close();
});

test("a guarded history opens the guard's inputs before it decides whether a cold task is visible", async () => {
  const world = new World(), rights = contract({ id: "access", guards: true, words: { zh: "权限", en: "Access" } });
  const guard = { of: rights, load: async () => ({ default: implement(rights, context => ({ guard: {
    reads: of => of === tasks ? [projects] : [],
    sees: (by, of, id) => {
      if (of !== tasks || by.person === "ada") return true;
      const project = context.get(tasks, id as TaskKey)?.project;
      return !!project && context.get(projects, project)?.name === "Public";
    },
    may: () => ({ yes: true }),
  } })) }) };
  const device = new Device(world, [...taskModules.filter(m => m.of.id !== "access"), guard], "ada");
  const a = await device.open();
  const { project } = (await world.finish(a.me.call(createProject, { name: "Public" }))).out;
  const [key] = (await world.finish(a.me.call(createTask, { title: "Open", project }))).out.tasks;
  await world.finish(a.me.call(createTask, { title: "Not published" }));
  await device.close();
  const { follows: _follows, ...coldTaskContract } = taskModule;
  const coldTask = { ...taskModules.find(m => m.of.id === "task")!, of: coldTaskContract };
  const b = await world.finish(Orbit.open(device.host(), [...taskModules.filter(m => m.of.id !== "access" && m.of.id !== "task"), coldTask, guard], device.setup()));
  const bob = b.stay(b.as({ person: "bob" }, "window"), new AbortController().signal);
  assert.equal(b.store.has(tasks), false);
  const seen = await world.finish(bob.past({ most: 10 }));
  assert.deepEqual(seen.acts.flatMap(({ act }) => act.do.filter(one => one.in === tasks.id).map(one => one.id)), [key]);
  await world.finish(b.close());
});

test("approval words are no longer current after an edit to the title they covered", async () => {
  const { orbit, world, device } = await guarded();
  const key = (await world.finish(orbit.me.call(createTask, { title: "One" }))).out.tasks[0]!;
  await world.finish(orbit.store.commit({ op: "task.finish", via: "window", by: orbit.me.by, words: "Approved", do: [
    orbit.store.table(tasks).change(key, { status: "done", accepted: true }),
  ] }));
  await world.finish(orbit.me.call(updateTask, { tasks: [key], set: { title: "Two" } }));
  assert.equal(orbit.me.get(tasks, key)?.accepted, null);
  assert.equal(await world.finish(orbit.me.said(tasks, key, "accepted")), null);
  await device.close();
});

async function guarded() {
  const world = new World(), hidden = new Set<string>();
  let denyRestore = false;
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true });
  const guard = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, _, key) => by.person !== "bob" || !hidden.has(key),
    may: ({ operation }) => denyRestore && operation === restoreTask ? { yes: false, code: "forbidden", says: { en: "Read only", zh: "只读" } } : { yes: true },
  } })) }) };
  const device = new Device(world, [...taskModules.filter(m => m.of.id !== "access"), guard], "ada");
  const orbit = await device.open();
  const agent = orbit.as({ person: "bob", agent: { id: "alpha" } }, "agent");
  return { orbit, device, world, hidden, agent, setDenyRestore: (on: boolean) => { denyRestore = on; orbit.rightsChanged(); } };
}

test("the same task question in a shared comment and my own chat gives only the shared answer to the thread", { tags: ["task.query", "comment.reply", "ops.check-access"] }, async t => {
  const world = new World(42);
  let entry!: AgentEntry;
  const of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  const agent = { of, load: async () => ({ default: implement(of, context => { entry = context.use(agentEntry); return {}; }) }) };
  const comment = { of: commentModule, load: async () => ({ default: createCommentModule({
    privacy: (key, eye) => eye.get(tasks, key as TaskKey)?.$.private === false ? "shared" : "unknown",
  }) }) };
  const device = new Device(world, [...taskModules, comment, agent], "ada", { privacy: { tell() {} } });
  const orbit = await device.open(), { me } = orbit;
  t.after(() => device.close());
  await world.finish(orbit.part("agent").start());
  const publicTask = (await world.finish(me.call(createTask, { title: "Print the guide" }))).out.tasks[0]!;
  const question = "Which tasks are open?";
  const { out: { thread, comment: asked } } = await world.finish(me.call(createComment, { on: { item: publicTask }, text: question }));
  const saved = async (title: string) => (await world.finish(me.call(createTask, { title, private: true }))).out.tasks[0]!;
  const mine = await saved("Call the doctor"), gone = await saved("Cancelled appointment");
  await world.finish(me.call(deleteTask, { tasks: [gone] }, { expect: me.get(tasks, gone)!.$.revision, press: orbit.press() }));
  assert.equal(me.get(tasks, mine)?.$.private, true);
  assert.equal(me.fate(tasks, gone), "deleted");
  const notices: string[] = [];
  const open = (at: "own-chat" | Key, asked: string[] = []) => entry.open({
    from: me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: () => ({ yes: true }),
    answer: { at, asked, omitted: why => { notices.push(why.en); } },
  });
  const answer = async (caller: Speaker) => {
    const { out: { tasks, more } } = await world.finish(caller.call(listTasks, {}));
    assert.equal(more, null);
    return tasks.map(task => task.title).sort().join("; ");
  };
  const shared = open(asked);
  assert.equal(await answer(shared), "Print the guide");
  assert.deepEqual((await world.finish(shared.call(listTasks, { search: "doctor" }))).out.tasks, []);
  assert.deepEqual((await world.finish(shared.call(listDeleted, {}))).out.tasks, []);
  assert.deepEqual((await world.finish(shared.call(deletedPlaces, {}))).out, { all: 0, places: [] });
  for (const task of [mine, "task:nosuchitem" as const]) {
    await assert.rejects(world.finish(shared.call(getTask, { task })), { code: "missing" });
    await assert.rejects(world.finish(shared.call(getDescription, { task })), { code: "missing" });
  }
  assert.deepEqual(notices, []);
  const reply = (caller: Speaker, text: string) => world.finish(caller.call(replyTo, { thread, after: asked, text }, { expect: me.get(threads, thread)!.$.revision }));
  const { out } = await reply(shared, await answer(shared));
  assert.equal(me.get(comments, out.comment)?.said.text, "Print the guide");
  const chat = open("own-chat");
  const privateText = await answer(chat);
  assert.equal(privateText, "Call the doctor; Print the guide");
  assert.equal((await world.finish(chat.call(deletedPlaces, {}))).out.all, 1);
  await assert.rejects(reply(chat, privateText), { code: "private" });
  const linked = open(asked, [mine]);
  assert.equal(await answer(linked), "Print the guide");
  assert.equal(await answer(linked), "Print the guide");
  assert.equal(notices.length, 1);
  const log = device.disk.names("log/").map(path => device.disk.peek(path)).join("");
  for (const word of [mine, gone, "doctor", "appointment", notices[0]!]) assert.ok(!log.includes(word), word);
});

test("a hidden child cannot be identified in an open-below refusal, a page, a count or a filter", async () => {
  const { orbit, world, device, hidden } = await guarded();
  const bob = orbit.as({ person: "bob" }, "window");
  const { out } = await world.finish(orbit.me.call(createTask, { title: "Book", subtasks: [{ title: "Confidential child" }] }));
  const parent = out.tasks[0]!, child = out.tasks[1]!;
  hidden.add(child);
  const page = await world.finish(orbit.stay(bob, new AbortController().signal).past({ records: [parent], most: 10 }));
  assert.deepEqual(page.acts[0]?.act.do.map(change => change.id), [parent]);
  assert.doesNotMatch(JSON.stringify(page), /Confidential child/);
  await assert.rejects(world.finish(bob.call(updateTask, { tasks: [child], set: { title: "Leaked" } })), { code: "missing" });
  assert.equal(orbit.me.get(tasks, child)?.title, "Confidential child");
  const read = async () => (await world.finish(bob.call(getTask, { task: parent }))).out;
  const before = await read();
  assert.deepEqual([before.partial, before.subtasks.rows, before.facts?.ready, before.facts?.next], [false, [], true, true]);
  for (const task of [child, "task:absent"] as const) await assert.rejects(
    world.finish(bob.call(getTask, { task })), { code: "missing", message: "Task not found" },
  );
  await assert.rejects(world.finish(bob.call(finishTask, { tasks: [parent] }, { expect: before.revision, press: orbit.press() })),
    { code: "open-below", detail: null });
  assert.equal(orbit.me.get(tasks, parent)?.status, "todo");
  await world.finish(orbit.me.call(updateTask, { tasks: [parent], set: { related: { add: [child] } } }));
  const after = await read();
  assert.deepEqual([after.partial, after.related.rows], [true, []]);
  assert.ok(!JSON.stringify(after).includes(child));
  const answer = await world.finish(bob.call(listTasks, { filters: { related: [child] } }));
  assert.deepEqual(answer.out.tasks, []);
  await device.close();
});

test("a child cannot inherit hidden assignments or move under a hidden parent", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const parent = (await world.finish(orbit.me.call(createTask, {
    title: "Confidential", priority: "urgent", assignees: [{ to: "person", person: "gh-ada" }],
  }))).out.tasks[0]!;
  const child = (await world.finish(orbit.me.call(createTask, { title: "Book" }))).out.tasks[0]!;
  hidden.add(parent);
  await assert.rejects(world.finish(agent.call(createTask, { title: "Part", parent })), { code: "missing" });
  await assert.rejects(world.finish(agent.call(moveTask, { tasks: [child], parent }, { expect: orbit.me.get(tasks, child)!.$.revision })), { code: "missing" });
  await device.close();
});

test("a hidden completed prerequisite does not let an agent start when its profile still waits", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Confidential", status: "done" }))).out.tasks[0]!;
  const task = (await world.finish(orbit.me.call(createTask, { title: "Guide", prerequisites: [secret] }))).out.tasks[0]!;
  hidden.add(secret);
  const { out } = await world.finish(agent.call(getTask, { task }));
  assert.equal(out.facts?.ready, false);
  await assert.rejects(world.finish(agent.call(updateTask, { tasks: [task], status: "in-progress" }, { expect: out.revision })), { code: "waiting" });
  await device.close();
});

test("a hidden end never prevents removing the visible end of a relation or appears in stillRelated", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Confidential" }))).out.tasks[0]!;
  const key = (await world.finish(orbit.me.call(createTask, { title: "Guide", related: [secret] }))).out.tasks[0]!;
  await world.finish(orbit.me.call(updateTask, { tasks: [secret], set: { related: { add: [key] } } }));
  hidden.add(secret);
  const { out } = await world.finish(agent.call(updateTask, { tasks: [key], set: { related: { remove: [secret] } } }, { expect: orbit.me.get(tasks, key)!.$.revision }));
  assert.equal(out.stillRelated, undefined);
  assert.deepEqual(orbit.me.get(tasks, key)?.related, []);
  await device.close();
});

test("a restore refusal cannot reveal the title of an invisible parent", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const owner = orbit.as({ person: "bob" }, "window");
  const { out } = await world.finish(owner.call(createTask, { title: "Confidential", subtasks: [{ title: "Public" }] }));
  const [root, child] = out.tasks;
  await world.finish(owner.call(deleteTask, { tasks: [child!] }, { expect: orbit.me.get(tasks, child!)!.$.revision }));
  await world.finish(owner.call(finishTask, { tasks: [root!] }, { expect: orbit.me.get(tasks, root!)!.$.revision, press: orbit.press() }));
  hidden.add(root!);
  await assert.rejects(world.finish(agent.call(restoreTask, { tasks: [child!] }, { expect: orbit.store.table(tasks).revision(child!), dry: true })),
    error => error instanceof Error && !error.message.includes("Confidential"));
  await device.close();
});

test("a private project name cannot be discovered by trying to create a public project", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const { out } = await world.finish(orbit.me.call(createProject, { name: "Confidential" }));
  hidden.add(out.project);
  const preview = await world.finish(agent.call(createProject, { name: "Confidential" }, { dry: true }));
  assert.notEqual(preview.out.project, out.project);
  const bob = orbit.as({ person: "bob" }, "window");
  await assert.rejects(world.finish(bob.call(updateProject, { project: out.project, set: { name: "Probe" } })), { code: "missing" });
  await assert.rejects(world.finish(bob.call(archiveProject, { project: out.project })), { code: "missing" });
  await device.close();
});

test("#3891: restoring a subtask below a hidden finished or archived parent refuses as missing without revealing title or state", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const owner = orbit.as({ person: "bob" }, "window");
  for (const op of [finishTask, archiveTask]) {
    const { out } = await world.finish(owner.call(createTask, { title: "Title private from Bob", subtasks: [{ title: "Public" }] }));
    const [parent, child] = out.tasks;
    await world.finish(owner.call(deleteTask, { tasks: [child!] }, { expect: orbit.me.get(tasks, child!)!.$.revision }));
    await world.finish(owner.call(op, { tasks: [parent!] }, { expect: orbit.me.get(tasks, parent!)!.$.revision, press: orbit.press() }));
    hidden.add(parent!);
    for (const who of [agent, owner]) {
      const { out: listed } = await world.finish(who.call(listDeleted, {}));
      const one = listed.tasks.find(x => x.key === child)!;
      await assert.rejects(
        world.finish(who.call(restoreTask, { tasks: [child!] }, { expect: one.revision, dry: true })),
        { code: "missing", message: "Task not found" },
      );
    }
  }
  await device.close();
});

test("#3986: Restore is not offered in the dialog when stay.may refuses task.restore", async () => {
  const { orbit, world, device, setDenyRestore } = await guarded();
  const owner = orbit.as({ person: "bob" }, "window");
  const single = (await world.finish(owner.call(createTask, { title: "Visible task" }))).out.tasks[0]!;
  await world.finish(owner.call(deleteTask, { tasks: [single] }, { expect: orbit.me.get(tasks, single)!.$.revision }));
  setDenyRestore(true);
  await world.run();
  const stay = orbit.stay(owner, new AbortController().signal);
  assert.equal(stay.may(restoreTask, { tasks: [single] }).yes, false);
  const code = orbit.part("task").living!.handlers.gives!["task.item"] as ItemCode;
  let shown: ItemNow | undefined;
  const stop = code.watch(single, stay, next => { shown = next; });
  await world.run();
  assert.equal(shown?.fate, "deleted");
  assert.deepEqual("steps" in shown! ? shown.steps.map(step => step.id) : [], []);
  const row = (await world.finish(stay.call(listDeleted, {}))).out.tasks.find(r => r.key === single)!;
  await assert.rejects(world.finish(stay.call(restoreTask, { tasks: [single] }, { expect: row.revision })), { code: "forbidden" });
  stop();
  await device.close();
});

test("moving a visible task out of a hidden parent or hidden project never inherits the hidden project", async () => {
  const { orbit, world, device, hidden } = await guarded();
  const bob = orbit.as({ person: "bob" }, "window");
  const { out: { project } } = await world.finish(orbit.me.call(createProject, { name: "Secret Project" }));
  const { out } = await world.finish(orbit.me.call(createTask, { title: "Secret Parent", project, subtasks: [{ title: "Visible Child" }] }));
  const [parent, child] = out.tasks;
  hidden.add(parent!);
  hidden.add(project);
  await world.finish(bob.call(moveTask, { tasks: [child!], parent: null }));
  assert.equal(orbit.me.get(tasks, child!)?.parent, null);
  assert.equal(orbit.me.get(tasks, child!)?.project, null);
  await device.close();
});

test("deletedPlaces strips hidden parent, project and beforeMove while keeping visible references", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const bob = orbit.as({ person: "bob" }, "window");
  const secretProject = (await world.finish(orbit.me.call(createProject, { name: "Secret P" }))).out.project;
  const openProject = (await world.finish(orbit.me.call(createProject, { name: "Open P" }))).out.project;
  const secretParent = (await world.finish(orbit.me.call(createTask, { title: "Secret Parent", project: secretProject }))).out.tasks[0]!;
  const visibleParent = (await world.finish(orbit.me.call(createTask, { title: "Open Parent", project: openProject }))).out.tasks[0]!;
  const hiddenRefs = (await world.finish(orbit.me.call(createTask, { title: "Child of hidden", parent: secretParent, project: secretProject }))).out.tasks[0]!;
  const visibleRefs = (await world.finish(orbit.me.call(createTask, { title: "Child of open", parent: visibleParent, project: openProject }))).out.tasks[0]!;
  await world.finish(orbit.me.call(createTask, { title: "Watcher A", parent: hiddenRefs }));
  await world.finish(orbit.me.call(createTask, { title: "Watcher B", parent: visibleRefs }));
  await world.finish(orbit.store.commit({
    by: { person: "ada" }, via: "window", op: "task.update",
    do: [
      orbit.store.table(tasks).change(hiddenRefs, { beforeMove: secretProject }),
      orbit.store.table(tasks).change(visibleRefs, { beforeMove: openProject }),
    ],
  }));
  await world.finish(orbit.me.call(deleteTask, { tasks: [hiddenRefs, visibleRefs] }, {
    expect: [orbit.me.get(tasks, hiddenRefs)!.$.revision, orbit.me.get(tasks, visibleRefs)!.$.revision],
  }));
  hidden.add(secretParent);
  hidden.add(secretProject);
  for (const caller of [bob, agent]) {
    const { out } = await world.finish(caller.call(deletedPlaces, {}));
    const secretPlace = out.places.find(place => place.key === hiddenRefs)!;
    const openPlace = out.places.find(place => place.key === visibleRefs)!;
    assert.deepEqual(
      { parent: secretPlace.parent, project: secretPlace.project, beforeMove: secretPlace.beforeMove },
      { parent: null, project: null, beforeMove: null },
    );
    assert.deepEqual(
      { parent: openPlace.parent, project: openPlace.project, beforeMove: openPlace.beforeMove },
      { parent: visibleParent, project: openProject, beforeMove: openProject },
    );
  }
  await device.close();
});

test("every task write and description read answers identically for a hidden task or project and an absent one", async () => {
  const absent = "task:zzzzzzzzzzzzzzzz" as TaskKey;
  const noProject = "project:zzzzzzzzzzzzzzzz";
  const plainly = (value: unknown, names: Record<string, string>) => {
    let text = JSON.stringify(value, (name, one) => name === "seal" || name === "revision" ? "opaque" : one) ?? "undefined";
    for (const [key, name] of Object.entries(names)) text = text.replaceAll(key, name);
    return text;
  };
  const fail = (error: unknown) => {
    const refused = error as { code?: string; message?: string; says?: unknown; detail?: unknown };
    return { refused: refused.code, message: refused.message, says: refused.says, detail: refused.detail ?? null };
  };
  type Call = readonly [any, any, Record<string, unknown>?];
  const table: readonly (readonly [string, (v: TaskKey, x: TaskKey, p: string, rev: (key: TaskKey) => string) => Call])[] = [
    ["create below X", (_, x) => [createTask, { title: "n", parent: x }]],
    ["create in PX", (_, __, p) => [createTask, { title: "n", project: p }]],
    ["create subtask in PX", (_, __, p) => [createTask, { title: "n", subtasks: [{ title: "s", project: p }] }]],
    ["create after X", (_, x) => [createTask, { title: "n", prerequisites: [x] }]],
    ["create related X", (_, x) => [createTask, { title: "n", related: [x] }]],
    ["split X", (_, x) => [splitTask, { task: x, into: [{ title: "a" }] }]],
    ["split X by a step", (_, x) => [splitTask, { task: x, into: [{ title: "a", step: "- [ ] one step" }] }]],
    ["split V into PX", (v, _, p, rev) => [splitTask, { task: v, into: [{ title: "a", project: p }] }, { expect: [rev(v)] }]],
    ["split V after X", (v, x, _, rev) => [splitTask, { task: v, into: [{ title: "a", prerequisites: [x] }] }, { expect: [rev(v)] }]],
    ["update X", (_, x) => [updateTask, { tasks: [x], set: { title: "x" } }]],
    ["update V and X", (v, x, _, rev) => [updateTask, { tasks: [v, x], set: { title: "x" } }, { expect: [rev(v)] }]],
    ["tie V after X", (v, x, _, rev) => [updateTask, { tasks: [v], set: { prerequisites: { add: [x] } } }, { expect: [rev(v)] }]],
    ["tie V related X", (v, x, _, rev) => [updateTask, { tasks: [v], set: { related: { add: [x] } } }, { expect: [rev(v)] }]],
    ["move V below X", (v, x, _, rev) => [moveTask, { tasks: [v], parent: x }, { expect: [rev(v)] }]],
    ["move V to PX", (v, _, p, rev) => [moveTask, { tasks: [v], project: p }, { expect: [rev(v)] }]],
    ["move X to top", (_, x) => [moveTask, { tasks: [x], parent: null }]],
    ["assign X", (_, x) => [assignTask, { tasks: [x], add: [{ to: "person", person: "bob" }] }]],
    ["submit X", (_, x) => [submitTask, { tasks: [x], report: "r" }]],
    ["finish X", (_, x) => [finishTask, { tasks: [x] }]],
    ["cancel X", (_, x) => [cancelTask, { tasks: [x] }]],
    ["reopen X", (_, x) => [reopenTask, { tasks: [x] }]],
    ["archive X", (_, x) => [archiveTask, { tasks: [x] }]],
    ["delete X", (_, x) => [deleteTask, { tasks: [x] }]],
    ["restore X", (_, x) => [restoreTask, { tasks: [x] }]],
    ["setPermission X", (_, x) => [setPermission, { tasks: [x], editing: "asker" }]],
    ["setAcceptor X", (_, x) => [setAcceptor, { tasks: [x], acceptor: "bob" }]],
    ["getTask X", (_, x) => [getTask, { task: x }]],
    ["getDescription X", (_, x) => [getDescription, { task: x }]],
    ["editDescription X", (_, x) => [editDescription, { task: x, edits: [{ do: "add-step", text: "nope" }] }]],
  ];

  const states = ["open", "done", "archived", "deleted"] as const;
  let step = 0;
  for (const state of states) {
    const { orbit, world, device, hidden, agent } = await guarded();
    const bob = orbit.as({ person: "bob" }, "window");
    const secretProject = (await world.finish(orbit.me.call(createProject, { name: "SECRET-P" }))).out.project;
    const secretTask = (await world.finish(orbit.me.call(createTask, {
      title: "SECRET-H", description: "- [ ] one step", project: secretProject,
    }))).out.tasks[0]!;
    const visibleTask = (await world.finish(orbit.me.call(createTask, {
      title: "Visible", description: "- [ ] one step",
    }))).out.tasks[0]!;
    const rev = (key: TaskKey) => orbit.store.table(tasks).revision(key);
    if (state === "done") await world.finish(orbit.me.call(finishTask, { tasks: [secretTask] }, { expect: [rev(secretTask)], press: orbit.press() }));
    else if (state === "archived") await world.finish(orbit.me.call(archiveTask, { tasks: [secretTask] }, { expect: [rev(secretTask)] }));
    else if (state === "deleted") await world.finish(orbit.me.call(deleteTask, { tasks: [secretTask] }, { expect: [rev(secretTask)] }));
    hidden.add(secretProject);
    hidden.add(secretTask);

    for (const [name, build] of table) {
      for (const caller of [bob, agent]) {
        for (const dry of [true, false]) {
          const answers: string[] = [];
          for (const isHidden of [true, false]) {
            const x = isHidden ? secretTask : absent;
            const p = isHidden ? secretProject : noProject;
            const before = rev(secretTask);
            const [op, input, extra] = build(visibleTask, x, p, rev);
            let answer: unknown;
            try {
              answer = await world.finish(caller.call(op, input, {
                ...extra,
                ...(op.agent === "never" ? { press: orbit.press() } : {}),
                ...(dry && { dry: true }),
                ...(caller === agent && !dry && { key: "k-" + (++step) }),
              }));
            } catch (error) {
              answer = fail(error);
            }
            assert.equal(rev(secretTask), before, state + " " + name + " changed hidden task");
            answers.push(plainly(answer, { [x]: "X", [p]: "PX" }));
          }
          assert.equal(answers[0], answers[1], state + " " + name + " (" + (caller === bob ? "person" : "agent") + ", " + (dry ? "dry" : "real") + ")");
          assert.ok(!answers[0]!.includes("SECRET"), state + " " + name + " leaked secret");
        }
      }
    }
    await device.close();
  }
});
