import { test } from "node:test";
import assert from "node:assert/strict";
import type { Task, TaskKey } from "../../../src/contracts/task.ts";
import {
  archiveTask, assignTask, cancelTask, createTask, deleteTask, finishSeen, finishTask, getTask, moveTask, reopenTask,
  restoreTask, setAcceptor, setPermission, splitTask, submitTask, tasks, updateTask,
} from "../../../src/contracts/task.ts";
import { createProject, deleteProject, projects } from "../../../src/contracts/project.ts";
import { rankKey } from "../../../src/shared/rank.ts";
import { createAnchor, passages as anchorPassages, type AnchorKey, type FileKey } from "../../../src/contracts/anchor.ts";
import { undo, type Of } from "../../../src/kernel/index.ts";
import { taskModule, type Origin } from "../../../src/contracts/task.ts";
import { createTaskModule } from "../../../src/modules/task/index.ts";
import { anchorStand, NOTE, read as standRead, SINCE } from "../comment/anchor-stand.ts";
import { Device, detail, editor, helper, judged, only, people, project, taskModules, two } from "./fixture.ts";
import { modules } from "../../../src/modules/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";

const one = (key: TaskKey) => ({ tasks: [key] });
const saw = (who: any, key: TaskKey) => ({ expect: who.get(key).$.revision });
test("team: children, splits and undo keep a private root off shared storage, also after restart", { tags: ["task.create", "task.split"] }, async t => {
  const world = new World(36), warnings: string[] = [];
  const device = new Device(world, [...taskModules], "gh-alice", { privacy: { tell: words => warnings.push(words.en) } });
  const orbit = await device.open(), { me } = orbit;
  t.after(() => device.close());
  const create = (input: Of<typeof createTask.input>) => world.finish(me.call(createTask, input));
  const common = (await create({ title: "Shared" })).out.tasks[0]!;
  const secret = { title: "Private appointment", private: true };
  const made = await create({ ...secret, related: [common], subtasks: [{ title: "Private reminder" }] });
  const [parent, first] = made.out.tasks;
  const second = (await create({ title: "Private preparation", parent: parent!, private: false })).out.tasks[0]!;
  const split = await world.finish(me.call(splitTask, { task: parent!, into: [{ title: "Private follow-up" }] }));
  const child = split.out.tasks[0]!;
  for (const key of [parent!, first!, second, child]) assert.equal(me.get(tasks, key)!.$.private, true);
  assert.deepEqual([...me.all(tasks, "shared")].map(row => row.key), [common]);
  const partner = orbit.as({ person: "gh-bob" }, "window");
  await assert.rejects(world.finish(partner.call(getTask, { task: parent! })), { code: "missing" });
  for (const field of ["related", "prerequisites"] as const) {
    await assert.rejects(world.finish(me.call(updateTask, { tasks: [common], set: { [field]: { add: [parent!] } } })), { code: "missing" });
  }
  await assert.rejects(world.finish(me.call(moveTask, { tasks: [common], parent: parent! })), { code: "missing" });
  await assert.rejects(create({ title: "Mixed", subtasks: [secret] }), { code: "private" });
  await assert.rejects(world.finish(me.call(splitTask, { task: common, into: [{ title: "Other" }, secret] })), { code: "private" });
  assert.equal([...me.all(tasks)].length, 5);
  await world.finish(me.call(undo, { act: split.act! }));
  assert.equal(me.get(tasks, child), undefined);
  await world.finish(me.call(deleteTask, { tasks: [second] }, { expect: me.get(tasks, second)!.$.revision }));
  await world.finish(me.call(restoreTask, { tasks: [second] }, { expect: orbit.store.table(tasks).revision(second) }));
  assert.equal(warnings.length, 1);
  await device.close();
  const restarted = await device.open();
  await world.finish(restarted.part("task").start());
  for (const id of [parent!, first!, second]) assert.equal(restarted.me.get(tasks, id)!.$.private, true);
  const shared = device.disk.names("log/").map(p => device.disk.peek(p)).join("");
  assert.match(shared, /Shared/);
  for (const term of ["Private", "Mixed", "Other", parent!, first!, second, child]) assert.ok(!shared.includes(term));
});

test("2a.6 2b.3: move and creation need edit at the destination, detach needs only this task; neither an accepted nor a locked parent takes children", async () => {
  const { alice, bob, key: locked, meet } = await two({ editing: "asker", subtasks: [{ title: "Part", editing: "team" }] });
  const part = [...bob.orbit.me.all(tasks)].find(task => task.parent === locked).key;
  await bob.me(moveTask, { ...one(part), parent: null });
  assert.deepEqual([bob.get(part).parent, bob.get(part).editing], [null, null]);
  await assert.rejects(bob.me(moveTask, { ...one(part), parent: locked }), only("not-allowed"));
  await assert.rejects(bob.me(createTask, { title: "New", parent: locked }), only("not-allowed"));
  await assert.rejects(bob.me(splitTask, { task: locked, into: [{ title: "New" }] }), only("not-allowed"));
  await meet(); await alice.me(submitTask, one(locked)); await alice.finish([locked]); await meet();
  for (const who of [alice, bob]) {
    await assert.rejects(who.me(moveTask, { ...one(part), parent: locked }), only("closed"));
    await assert.rejects(who.me(splitTask, { task: locked, into: [{ title: "Another" }] }), only("closed"));
    assert.equal(judged(who, locked), "accepted");
  }
});

test("2b.3: a parent's deletion never writes a colleague's child; archived may reopen, deleted fails closed", async () => {
  const { alice, bob, key: parent, meet } = await two({ project: "Guide" });
  const { out: { tasks: [child] } } = await bob.me(createTask, { title: "Locked", parent, editing: "asker" });
  await meet();
  const childRevision = alice.get(child).$.revision;
  await bob.me(archiveTask, one(parent)); await bob.me(restoreTask, one(parent), saw(bob, parent));
  assert.equal(bob.get(parent).archived, false);
  await meet();
  const options = saw(alice, parent);
  await alice.me(deleteTask, one(parent), options);
  await meet();
  assert.deepEqual([bob.get(parent), bob.get(child).parent, bob.get(child).$.revision], [undefined, parent, childRevision]);
  await assert.rejects(bob.me(restoreTask, one(parent), { expect: bob.orbit.store.table(tasks).revision(parent) }), only("not-allowed"));
});

test("2a.6 2b.3: remove the editable end of a dual tie; report exactly the remaining end", { tags: ["task.related"] }, async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker" });
  const { out: { tasks: [mine] } } = await bob.me(createTask, { title: "Mine", editing: "asker" });
  await meet();
  const tie = (who: any, from: TaskKey, to: TaskKey, how: string) => who.me(updateTask, { ...one(from), set: { related: { [how]: [to] } } });
  await tie(alice, key, mine, "add"); await tie(bob, mine, key, "add"); await meet();
  const { out } = await tie(bob, mine, key, "remove"); await meet();
  assert.deepEqual([out.stillRelated, alice.get(key).related, alice.get(mine).related], [[key], [mine], []]);
});

test("an agent takes a link off the task it has read and names the end that still holds it; a person clears both ends", { tags: ["task.related"] }, async () => {
  const { alice, key, meet } = await two();
  const { out: { tasks: [other] } } = await alice.me(createTask, { title: "Other", related: [key] });
  await alice.me(updateTask, { ...one(key), set: { related: { add: [other] } } });
  await meet();
  const set = { related: { remove: [other] } };
  const { out } = await alice.agent(updateTask, { ...one(key), set }, saw(alice, key));
  assert.deepEqual([out.stillRelated, alice.get(key).related, alice.get(other).related], [[other], [], [key]]);
  assert.equal((await alice.me(updateTask, { ...one(key), set })).out.stillRelated, undefined);
  assert.deepEqual(alice.get(other).related, []);
  await alice.me(updateTask, { ...one(key), set: { related: { add: [other] } } });
  await alice.me(updateTask, { ...one(other), set: { related: { add: [key] } } });
  const both = await alice.agent(updateTask, { tasks: [key, other], set: { related: { remove: [key, other] } } }, { expect: [key, other].map(id => alice.get(id).$.revision) });
  assert.deepEqual([both.out.stillRelated, alice.get(key).related, alice.get(other).related], [undefined, [], []]);
});

test("a rank that isn't ours stops nobody from making a task, stays as it is and is refused when it is written new", { tags: ["task.record", "task.create"] }, async () => {
  const { alice, key, world } = await two();
  const project = (await alice.me(createProject, { name: "Guide" })).out.project;
  const { out: { tasks: [bad] } } = await alice.me(createTask, { title: "Old", project });
  const { store } = alice.orbit, table = store.table(tasks);
  await world.finish(store.commit({ by: { person: "gh-alice" }, via: "window", op: "task.move", do: [table.change(bad, { rank: "z-1" })] }));
  const { out: { tasks: [next] } } = await alice.me(createTask, { title: "New", project });
  assert.equal(alice.get(bad).rank, "z-1");
  assert.ok(rankKey(alice.get(bad).rank, bad) < rankKey(alice.get(next).rank, next));
  for (const rank of ["z-1", "", "z".repeat(150)]) await assert.rejects(alice.me(moveTask, { ...one(key), rank }), only("invalid"));
  await assert.rejects(alice.me(createTask, { title: "Bad", rank: "z-1" }), only("invalid"));
});

test("every identity is stored as who it means, so all devices read the same; an empty one is refused and nothing is written", { tags: ["task.record", "task.people"] }, async () => {
  const { all: [alice, bob, phone], meet } = await people("gh-alice", "gh-bob", "gh-alice");
  const mine = { title: "Print", editing: "participants", editors: ["me", "gh-alice"] };
  const { out: { tasks: [key] } } = await alice!.me(createTask, mine);
  const { out: { tasks: [part] } } = await alice!.me(splitTask, { task: key, into: [mine] });
  assert.deepEqual([alice!.get(key).editors, alice!.get(part).editors], [["gh-alice"], ["gh-alice"]]);
  await alice!.me(setAcceptor, { ...one(key), acceptor: "me" });
  await alice!.me(setPermission, { ...one(key), add: ["me", "gh-bob"] });
  await meet();
  for (const who of [alice!, bob!, phone!]) assert.deepEqual([who.get(key).acceptor, who.get(key).editors.toSorted()], ["gh-alice", ["gh-alice", "gh-bob"]]);
  await phone!.me(setPermission, { ...one(key), remove: ["me"] });
  assert.deepEqual(phone!.get(key).editors, ["gh-bob"]);
  const before = alice!.get(key).$.revision;
  for (const [operation, input] of [
    [setAcceptor, { ...one(key), acceptor: " " }], [setPermission, { ...one(key), add: [""] }], [createTask, { title: "No", editors: [" "] }],
    [splitTask, { task: key, into: [{ title: "No", editors: [""] }] }], [createTask, { title: "No", assignees: [{ to: "person", person: " " }] }],
  ] as const) await assert.rejects(alice!.me(operation, input), only("unknown-person"));
  assert.deepEqual([alice!.get(key).$.revision, [...alice!.orbit.me.all(tasks)].length], [before, 2]);
  await alice!.me(setAcceptor, { ...one(key), acceptor: null });
  assert.equal(alice!.get(key).acceptor, null);
});

test("an agent can't make a task as running that it couldn't start; a person can", { tags: ["task.prerequisites", "task.start"] }, async () => {
  const { alice, key } = await two();
  const { out: { tasks: [waits] } } = await alice.me(createTask, { title: "Waits", prerequisites: [key] });
  for (const more of [{ prerequisites: [key] }, { start: "2099-01-01" }]) {
    const input = { title: "Bind", status: "in-progress", ...more };
    await assert.rejects(alice.agent(createTask, input), only("waiting"));
    await assert.rejects(alice.agent(createTask, { title: "Whole", subtasks: [input] }), only("waiting"));
    await assert.rejects(alice.agent(splitTask, { task: key, into: [input] }), only("waiting"));
    await alice.me(createTask, input);
  }
  await assert.rejects(alice.agent(splitTask, { task: waits, into: [{ title: "Part", status: "in-progress" }] }), only("waiting"));
  const { out: { tasks: [free] } } = await alice.agent(createTask, { title: "Free", status: "in-progress" });
  assert.equal(alice.get(free).status, "in-progress");
});

test("a wrong state is called one, and a missing right is called one", async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker" });
  await assert.rejects(alice.me(reopenTask, one(key), saw(alice, key)), only("unavailable"));
  await alice.me(archiveTask, one(key));
  for (const [operation, input] of [[archiveTask, {}], [updateTask, { set: { title: "New" } }], [updateTask, { status: "in-progress" }],
    [moveTask, { parent: null }], [assignTask, { add: [helper("gh-alice")] }]] as const) {
    await assert.rejects(alice.me(operation, { ...one(key), ...input }), (error: any) => only("unavailable")(error) && !/permission|cannot change/i.test(error.message));
  }
  const { mayNot } = (await alice.me(getTask, { task: key })).out;
  assert.deepEqual(["task.create" in mayNot, "task.archive" in mayNot], [false, true]);
  await meet();
  await assert.rejects(bob.me(updateTask, { ...one(key), set: { title: "New" } }), only("not-allowed"));
});

test("a second report while the task awaits acceptance is kept with new files, and else refused rather than lost", { tags: ["task.acceptance"] }, async () => {
  const { alice, key } = await two();
  const names = () => alice.device.disk.names().map((name: string) => alice.device.disk.peek(name)).join("");
  await alice.agent(submitTask, { ...one(key), report: "First" }, saw(alice, key));
  await assert.rejects(alice.agent(submitTask, { ...one(key), report: "The second" }, saw(alice, key)), only("already-submitted"));
  await alice.agent(submitTask, { ...one(key), report: "The third", files: ["file:tables"] }, saw(alice, key));
  assert.ok(names().includes("The third"));
  await alice.agent(updateTask, { ...one(key), status: "in-progress" }, saw(alice, key));
  await alice.agent(submitTask, { ...one(key), report: "The fourth" }, saw(alice, key));
  assert.ok(names().includes("The fourth"));
});

test("a newly named task or project that isn't there is missing, in the same words as a deleted one; what was stored stays", async () => {
  const { alice, key } = await two();
  const { out: { tasks: [gone] } } = await alice.me(createTask, { title: "Gone" });
  const { out: { project } } = await alice.me(createProject, { name: "Over" });
  await alice.me(updateTask, { ...one(key), set: { related: { add: [gone] } } });
  await alice.me(deleteTask, one(gone), saw(alice, gone));
  await alice.me(deleteProject, { project }, { expect: alice.orbit.me.get(projects, project).$.revision });
  const said = new Set<string>();
  const refused = (call: Promise<unknown>) => assert.rejects(call, (error: any) => { said.add(error.message); return only("missing")(error); });
  for (const other of ["task:aaaaaaaaaaaaaaaa", gone]) {
    for (const field of ["prerequisites", "related"]) {
      if (field !== "related" || other !== gone) await refused(alice.me(updateTask, { ...one(key), set: { [field]: { add: [other] } } }));
      await refused(alice.agent(createTask, { title: "New", [field]: [other] }));
      await refused(alice.me(splitTask, { task: key, into: [{ title: "New", [field]: [other] }] }));
    }
    await refused(alice.me(moveTask, { ...one(key), parent: other }));
  }
  assert.equal(said.size, 1);
  for (const other of ["project:aaaaaaaaaaaaaaaa", project]) {
    await refused(alice.me(moveTask, { ...one(key), project: other }));
    await refused(alice.me(createTask, { title: "New", project: other }));
  }
  assert.equal(said.size, 2);
  await alice.me(updateTask, { ...one(key), set: { title: "Still here", related: { add: [gone] } } });
  assert.deepEqual(alice.get(key).related, [gone]);
});

test("a description that changes between the look and the split is reviewed again: no line is lost and no step stands twice", { tags: ["task.description"] }, async () => {
  const answers = new Set<string>();
  for (const mode of ["between-look-and-do", "while-write-held", "after-write"] as const) {
    const { alice: { device }, key, world } = await two({ description: "- [ ] cover" });
    await device.close();
    const orbit = await device.open(), { me } = orbit;
    await world.finish(orbit.part("task").start());
    const said = (call: Promise<unknown>) => call.then(() => "done", (error: any) => error.code);
    const edit = () => said(me.call(updateTask, { ...one(key), set: { description: "- [ ] cover\n- [ ] pages" } }));
    const split = () => said(me.call(splitTask, { task: key, into: [{ title: "Cover", step: "- [ ] cover" }] }));
    let first: string, answer: string;
    if (mode === "between-look-and-do") {
      const read = device.disk.read.bind(device.disk);
      let held = false, pendingUpdate: Promise<string> | undefined;
      device.disk.read = async (path: string) => {
        if (!held && path.startsWith("log/")) {
          held = true;
          pendingUpdate = edit();
          await pendingUpdate;
        }
        return read(path);
      };
      answer = await world.finish(split());
      first = await pendingUpdate!;
      assert.equal(answer, "changed");
    } else if (mode === "while-write-held") {
      const write = device.disk.write.bind(device.disk), read = device.disk.read.bind(device.disk);
      const looked = Promise.withResolvers<void>();
      let heldWrite = false, logReads = 0, pendingSplit: Promise<string> | undefined;
      device.disk.read = async (path: string) => {
        const result = await read(path);
        if (path.startsWith("log/") && ++logReads === 1) looked.resolve();
        return result;
      };
      device.disk.write = async (path: string, text: string) => {
        if (!heldWrite && path.startsWith("log/")) {
          heldWrite = true;
          pendingSplit = split();
          await looked.promise;
        }
        return write(path, text);
      };
      first = await world.finish(edit());
      answer = await world.finish(pendingSplit!);
      assert.equal(logReads, 2);
      assert.equal(answer, "done");
    } else {
      first = await world.finish(edit());
      answer = await world.finish(split());
      assert.equal(answer, "done");
    }
    const { text } = await world.finish(me.text(tasks, key, "description")) as { text: string };
    const all = [...me.all(tasks)].length;
    assert.deepEqual([first, text, all], answer === "done" ? ["done", "- [ ] pages", 2] : ["done", "- [ ] cover\n- [ ] pages", 1], `${mode}: ${answer}`);
    answers.add(answer);
    await device.close();
  }
  assert.deepEqual([...answers].toSorted(), ["changed", "done"]);
});

test("2a.6 2b.3: no privilege escalation through a status change, and an agent removes only itself", { tags: ["task.status"] }, async () => {
  const member = { to: "person", person: "gh-bob" }, other = { ...helper("gh-alice"), agent: "other" };
  const { alice, bob, key } = await two({ editing: "asker", assignees: [member, helper("gh-alice"), other] });
  for (const who of [member, other]) await assert.rejects(alice.agent(assignTask, { ...one(key), remove: [who] }, saw(alice, key)), only("not-allowed"));
  await alice.agent(assignTask, { ...one(key), remove: [helper("gh-alice")] }, saw(alice, key));
  assert.deepEqual(alice.get(key).assignees, [member, other]);
  await assert.rejects(bob.me(updateTask, { ...one(key), status: "backlog" }), only("not-allowed"));
  await assert.rejects(bob.me(updateTask, { ...one(key), status: "in-progress", set: { title: "New" } }), only("not-allowed"));
  await bob.me(updateTask, { ...one(key), status: "in-progress" });
  await bob.me(assignTask, { ...one(key), remove: [member] });
  assert.equal(bob.get(key).assignees.some((item: any) => item.person === member.person), false);
});

test("2b.8: the exact checklist line is removed with its new task, missing or duplicate lines change neither", async () => {
  const step = "- [ ] cover", done = "- [X] pages", { alice, key, world } = await two({ description: [step, step, done, "- [ ] pages"].join("\n") });
  const split = (line: string) => alice.me(splitTask, { task: key, into: [{ title: "Print", step: line }] });
  for (const line of [step, "- [ ] missing", done]) await assert.rejects(split(line), only("step-changed"));
  assert.equal([...alice.orbit.me.all(tasks)].length, 1);
  const { act, out } = await split("- [ ] pages");
  assert.equal(alice.get(out.tasks[0]).$.made.act, act);
  assert.equal((await world.finish(alice.orbit.me.text(tasks, key, "description")) as any).text, [step, step, done].join("\n"));
});

test("2b.6: a synced descendant doesn't change the parent's revision; direct and planned judgement both name the unseen work", async () => {
  for (const start of ["todo", "in-review"]) {
    const { alice, bob, key, meet } = await two({ subtasks: [{ title: "Seen" }] });
    if (start === "in-review") { await alice.me(submitTask, one(key)); await meet(); }
    const old = [...alice.orbit.me.all(tasks)] as Task[], seen = finishSeen(old);
    const { plan } = await alice.me(finishTask, seen.input, { ...seen.options, dry: true });
    const child = old.find(item => item.parent === key)!.key;
    const { out: { tasks: [hidden] } } = await bob.agent(splitTask, { task: child, into: [{ title: "Unseen" }] }, saw(bob, child));
    await meet();
    assert.deepEqual(finishSeen(old.map(row => alice.get(row.key))).options, seen.options);
    for (const options of [seen.options, { ...seen.options, plan: plan.seal }]) {
      await assert.rejects(alice.me(finishTask, seen.input, options), (error: any) => {
        assert.equal(error.code, "open-below"); assert.deepEqual(error.detail.tasks, [{ key: hidden, title: "Unseen" }]); return true;
      });
    }
    assert.deepEqual([alice.get(key).status, alice.get(child).status, alice.get(hidden).status], [start, "todo", "todo"]);
    await alice.finish([key, child, hidden]);
    assert.equal(alice.get(key).accepted, start === "todo" ? null : true);
  }
});

test("2b.6: changing just a named child's due day makes its displayed revision stale", async () => {
  const { alice, bob, key, meet } = await two({ subtasks: [{ title: "Seen" }] });
  const rows = [...alice.orbit.me.all(tasks)] as Task[], seen = finishSeen(rows);
  const child = rows.find(row => row.parent === key)!.key;
  await bob.me(updateTask, { ...one(child), set: { due: "2027-03-02" } }); await meet();
  await assert.rejects(alice.me(finishTask, seen.input, seen.options), only("stale|changed"));
  assert.equal(alice.get(key).status, "todo");
});

test("2a.7 2b.8: reopen clears a judgement; editing and ticking later does not resurrect it", async () => {
  const { alice, key } = await two();
  await alice.me(submitTask, one(key)); await alice.finish([key]);
  assert.equal(judged(alice, key), "accepted");
  await assert.rejects(alice.me(cancelTask, one(key), saw(alice, key)), only("closed"));
  await alice.me(reopenTask, one(key), saw(alice, key));
  await alice.me(updateTask, { ...one(key), set: { title: "Another title" } });
  assert.deepEqual([alice.get(key).accepted, alice.open(key)], [null, []]);
  await alice.finish([key]); assert.equal(judged(alice, key), null);
});

async function passagePeople(asked: Map<string, string | null>, ...names: string[]) {
  const world = new World(names.length * 13), hub = new Hub(world);
  const access = modules.find(m => m.of.id === "access")!;
  const taskMod = {
    of: taskModule,
    load: async () => ({
      default: createTaskModule({
        askers: () => ({ who: async (origin: Origin) => asked.get(typeof origin === "string" ? origin : origin.place) ?? null }),
        fileKnown: (file: FileKey) => file === NOTE,
      }),
    }),
  };
  const devices: Device[] = [];
  for (const name of names) {
    const device = new Device(world, [project, detail, editor, access, anchorStand, taskMod], name);
    await device.open();
    await world.finish(device.orbit.part("anchor").start());
    await world.finish(device.orbit.part("task").start());
    devices.push(device);
  }
  const all = devices.map(device => ({
    device,
    orbit: device.orbit,
    me: (operation: any, input: any, options: any = {}): Promise<any> => world.finish(device.orbit.me.call(operation, input, options)),
    get: (key: TaskKey): any => device.orbit.me.get(tasks, key),
  }));
  const meet = async () => {
    for (let round = 0; round < 2; round++) for (const device of devices) { await world.finish(hub.meet(device, "git")); await world.run(); }
  };
  return { world, all, meet };
}

test("Creating from a proven passage credits the first writer, even with an unknown first origin", async () => {
  const asked = new Map<string, string | null>([["anchor:known", "gh-bob"]]);
  const { all: [alice, bob], meet } = await passagePeople(asked, "gh-alice", "gh-bob");
  const firstKnown = (await alice!.me(createAnchor, { file: NOTE, read: standRead("First proven") })).out.anchor;
  const secondKnown = (await alice!.me(createAnchor, { file: NOTE, read: standRead("Second proven", 20) })).out.anchor;
  asked.set(firstKnown, "gh-bob");
  asked.set(secondKnown, "gh-chen");

  const credited = await alice!.me(createTask, {
    title: "Credited to first",
    passages: [{ anchor: firstKnown, words: "First proven" }, { anchor: secondKnown, words: "Second proven" }],
  });
  await meet();
  assert.equal(bob!.get(credited.out.tasks[0]).askedBy, "gh-bob");
  assert.equal(alice!.get(credited.out.tasks[0]).acceptor, null);

  const unknownFirst = await alice!.me(createTask, {
    title: "Unknown first",
    passages: [{ at: `${NOTE}/p/abc`, since: SINCE, span: { from: 0, to: 5 } }, { anchor: secondKnown, words: "Second proven" }],
  });
  await meet();
  assert.equal(bob!.get(unknownFirst.out.tasks[0]).askedBy, null);
  assert.equal(bob!.get(unknownFirst.out.tasks[0]).$.made.by.person, "gh-alice");
});

test("An anchor can be created in the same act as a task", async () => {
  const { all: [alice, bob], meet } = await passagePeople(new Map(), "gh-alice", "gh-bob");
  const input = { title: "Find the map", passages: [{ at: `${NOTE}/p/abc`, since: SINCE, span: { from: 0, to: 7 } }] };
  const first = await alice!.me(createTask, input), second = await alice!.me(createTask, input);
  await meet();
  const taskKey = first.out.tasks[0] as TaskKey;
  const firstAnchor = bob!.get(taskKey).passages[0].anchor as AnchorKey;
  const secondAnchor = alice!.get(second.out.tasks[0]).passages[0].anchor as AnchorKey;
  assert.notEqual(firstAnchor, secondAnchor);
  assert.equal(bob!.orbit.me.get(anchorPassages, firstAnchor)?.$.made.act, first.act);

  await alice!.me(undo, { act: first.act! }, { press: alice!.orbit.press() });
  assert.equal(alice!.get(taskKey), undefined);
  assert.equal(alice!.orbit.me.get(anchorPassages, firstAnchor), undefined);
});

test("Two devices converting one mention create one task and union their passages", async () => {
  const { all: [mac, phone], meet } = await passagePeople(new Map(), "gh-alice", "gh-alice");
  const mention = (await mac!.me(createAnchor, { file: NOTE, read: standRead("@AlphainO check this") })).out.anchor;
  const extraMac = (await mac!.me(createAnchor, { file: NOTE, read: standRead("Context on mac", 30) })).out.anchor;
  const extraPhone = (await phone!.me(createAnchor, { file: NOTE, read: standRead("Context on phone", 60) })).out.anchor;
  await meet();

  await Promise.all([
    mac!.me(createTask, {
      title: "Check this",
      mention,
      passages: [{ anchor: mention, words: "@AlphainO check this" }, { anchor: extraMac, words: "Context on mac" }],
    }),
    phone!.me(createTask, {
      title: "Check this",
      mention,
      passages: [{ anchor: mention, words: "@AlphainO check this" }, { anchor: extraPhone, words: "Context on phone" }],
    }),
  ]);
  await meet();

  for (const one of [mac!, phone!]) {
    const allTasks = [...one.orbit.me.all(tasks)];
    assert.equal(allTasks.length, 1);
    assert.deepEqual(
      allTasks[0]!.passages.map(p => p.anchor).sort(),
      [mention, extraMac, extraPhone].sort(),
    );
  }
});

test("a deleted open child waits for its parent to reopen before restoration", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Deleted" }] });
  const child = [...alice.orbit.me.all(tasks)].find(row => row.parent === key)!.key;
  await alice.me(deleteTask, one(child), saw(alice, child));
  await alice.finish([key]);
  const restore = () => alice.me(restoreTask, one(child), { expect: alice.orbit.store.table(tasks).revision(child) });
  await assert.rejects(restore(), only("parent-closed"));
  assert.equal(alice.get(child), undefined);
  await alice.me(reopenTask, one(key), saw(alice, key));
  await restore();
  assert.equal(alice.get(child).parent, key);
});

test("a deleted prerequisite, unlike an unknown one, releases the wait", async () => {
  const { alice, key } = await two();
  const { out: { tasks: [child] } } = await alice.me(createTask, { title: "Blocked", prerequisites: [key] });
  await alice.me(deleteTask, one(key), saw(alice, key));
  await alice.agent(updateTask, { ...one(child), status: "in-progress" }, saw(alice, child));
  assert.equal(alice.get(child).status, "in-progress");
});

test("a batch cannot silently restore an open child below a closed parent in either order", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Pending" }] });
  const child = [...alice.orbit.me.all(tasks)].find(row => row.parent === key)!.key;
  await alice.me(deleteTask, one(child), saw(alice, child));
  await alice.finish([key]);
  await alice.me(deleteTask, one(key), saw(alice, key));
  for (const keys of [[key, child], [child, key]]) {
    const expect = keys.map(id => alice.orbit.store.table(tasks).revision(id));
    await assert.rejects(alice.me(restoreTask, { tasks: keys }, { expect }), only("parent-closed"));
    assert.equal(alice.get(key), undefined);
    assert.equal(alice.get(child), undefined);
  }
});

test("splitting a checklist step preserves the rest of a Windows description", { tags: ["task.description"] }, async () => {
  const step = "- [ ] Proof", { alice, key, world } = await two({ description: `Intro\r\n${step}\r\nEnd\r\n` });
  await alice.me(splitTask, { task: key, into: [{ title: "Proof", step }] });
  const text = await world.finish(alice.orbit.me.text(tasks, key, "description")) as { text: string };
  assert.equal(text.text, "Intro\r\nEnd\r\n");
});

test("a restored child also checks the nearest live grandparent through a deleted level", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Parent" }] });
  const parent = [...alice.orbit.me.all(tasks)].find(row => row.parent === key)!.key;
  const [child] = (await alice.me(createTask, { title: "Part", parent })).out.tasks;
  await alice.me(deleteTask, { tasks: [parent, child] }, { expect: [parent, child].map(id => alice.get(id).$.revision) });
  await alice.finish([key]);
  await assert.rejects(alice.me(restoreTask, one(child), { expect: alice.orbit.store.table(tasks).revision(child) }), only("parent-closed"));
});
