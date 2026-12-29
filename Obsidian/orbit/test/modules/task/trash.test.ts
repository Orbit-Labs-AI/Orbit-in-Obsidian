import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { archiveTask, cancelTask, createTask, deletedPlaces, deleteTask, getDescription, getTask, listDeleted, restoreTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { undo, type Refusal } from "../../../src/kernel/index.ts";
import { only, people, two } from "./fixture.ts";

type Person = Awaited<ReturnType<typeof two>>["alice"];
const saw = (one: Person, ...keys: TaskKey[]) => ({ expect: keys.map(key => one.get(key).$.revision) });
const trash = async (one: Person, input = {}) => (await one.me(listDeleted, input)).out as { tasks: { key: TaskKey; title: string; parent: TaskKey | null; revision: string; by: unknown; may: boolean; along: { key: TaskKey; revision: string }[]; stays?: { key: TaskKey; title: string }[] }[]; more: string | null };
const places = async (one: Person) => (await one.me(deletedPlaces, {})).out as { all: number; places: { key: TaskKey; title: string }[] };

test("the trash lists what was deleted on either device, the latest first, with who did it, and goes on where it stopped", async () => {
  const { alice, bob, key, meet } = await two();
  const { out: { tasks: [second] } } = await alice.me(createTask, { title: "Order the paper", assignees: [] });
  const { out: { tasks: [third] } } = await bob.me(createTask, { title: "Fold the pages" });
  await alice.me(deleteTask, { tasks: [key] }, saw(alice, key));
  await meet();
  await bob.me(deleteTask, { tasks: [third] }, saw(bob, third));
  await meet();
  for (const one of [alice, bob]) {
    const found = await trash(one);
    deepStrictEqual(found.tasks.map(row => [row.title, row.by]), [["Fold the pages", { person: "gh-bob", agent: null }], ["Print the book", { person: "gh-alice", agent: null }]]);
    strictEqual(found.more, null);
    strictEqual((await places(one)).all, 2);
  }
  deepStrictEqual((await trash(bob)).tasks.map(row => row.may), [true, false]);
  const first = await trash(alice, { limit: 1 }), rest = await trash(alice, { limit: 1, after: first.more });
  deepStrictEqual([first, rest].flatMap(page => page.tasks.map(row => row.title)), ["Fold the pages", "Print the book"]);
  ok(alice.get(second));
});

test("a task and the subtasks that were deleted with it come back together, others deleted before stay in the trash", { tags: ["task.delete"] }, async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Cover" }, { title: "Index" }] });
  const [cover, index] = ["Cover", "Index"].map(title => [...alice.orbit.me.all(tasks)].find(row => row.title === title)!.key) as [TaskKey, TaskKey];
  await alice.me(deleteTask, { tasks: [index] }, saw(alice, index));
  await alice.me(deleteTask, { tasks: [key, cover] }, saw(alice, key, cover));
  const row = (await trash(alice)).tasks.find(row => row.key === key)!;
  deepStrictEqual(row.along.map(one => one.key), [cover]);
  deepStrictEqual((await trash(alice)).tasks.map(one => [one.title, one.parent]).sort(), [["Cover", key], ["Index", null], ["Print the book", null]]);
  await alice.me(restoreTask, { tasks: [key, cover] }, { expect: [row.revision, row.along[0]!.revision] });
  strictEqual(alice.get(cover).parent, key);
  deepStrictEqual((await trash(alice)).tasks.map(one => one.key), [index]);
});

test("an open subtask that was deleted with its finished parent isn't offered along, because it can't come back below it", async () => {
  const { alice, bob, key, meet } = await two(), { out: { tasks: [late] } } = await alice.me(createTask, { title: "Late", parent: key });
  await bob.finish([key]);
  await meet();
  await alice.me(deleteTask, { tasks: [key, late] }, saw(alice, key, late));
  const row = (await trash(alice)).tasks.find(row => row.key === key)!;
  deepStrictEqual(row.along, []);
  await alice.me(restoreTask, { tasks: [key] }, { expect: row.revision });
  await rejects(alice.me(restoreTask, { tasks: [late] }, { expect: (await trash(alice)).tasks[0]!.revision }), only("parent-closed"));
});

test("the places name exactly the deleted tasks to which a remaining one still points, whole way up", async () => {
  const { alice, key } = await two(), make = async (title: string, more = {}) => (await alice.me(createTask, { title, ...more })).out.tasks[0] as TaskKey;
  const part = await make("Part", { parent: key }), leaf = await make("Leaf", { parent: part }), before = await make("Before"), waits = await make("Waits", { prerequisites: [before] }), alone = await make("Alone");
  await alice.me(deleteTask, { tasks: [key, part, before, alone] }, saw(alice, key, part, before, alone));
  const found = await places(alice);
  strictEqual(found.all, 4);
  deepStrictEqual(found.places.map(one => one.title).sort(), ["Before", "Part", "Print the book"]);
  const { out } = await alice.me(getTask, { task: leaf });
  deepStrictEqual([out.facts.ready, out.waiting.rows, out.parents], [true, [], []]);
  strictEqual((await alice.me(getTask, { task: waits })).out.facts.ready, true);
});

test("deleted here and changed there: the task stays in sight with the change, isn't in the trash, and Undo of the deletion settles it", { tags: ["task.delete", "task.edit", "task.description"] }, async () => {
  const { alice, bob, key, meet } = await two();
  const { act } = await alice.me(deleteTask, { tasks: [key] }, saw(alice, key));
  const description = "Two editions\n\n- [ ] 保留原稿";
  await bob.me(updateTask, { tasks: [key], set: { title: "Print the book twice", description } }, saw(bob, key));
  await meet();
  for (const one of [alice, bob]) {
    strictEqual(one.get(key).title, "Print the book twice");
    ok(one.open(key).some(open => open.is === "deleted-unseen"));
    deepStrictEqual((await trash(one)).tasks, []);
  }
  await alice.me(undo, { act }, { press: alice.orbit.press() });
  await meet();
  for (const one of [alice, bob]) {
    deepStrictEqual([one.get(key).title, one.open(key)], ["Print the book twice", []]);
    strictEqual((await one.me(getDescription, { task: key })).out.text, description);
  }
});

test("deleted on one device and finished on another before both met: the other sees it with the question, and a deletion after that holds on both", async () => {
  const { alice, bob, key, meet } = await two();
  await alice.me(deleteTask, { tasks: [key] }, saw(alice, key));
  await bob.finish([key]);
  await meet();
  strictEqual(bob.get(key).status, "done");
  await alice.me(deleteTask, { tasks: [key] }, saw(alice, key));
  await meet();
  for (const one of [alice, bob]) deepStrictEqual([one.get(key), (await trash(one)).tasks.map(row => row.key)], [undefined, [key]]);
});

test("an agent can move a task to the trash and restore it directly, but only with its person’s rights", { tags: ["task.delete"] }, async () => {
  const { all: [alice, bob], meet } = await people("gh-alice", "gh-bob"), { out: { tasks: [key] } } = await alice!.me(createTask, { title: "Print the book" });
  await meet();
  await rejects(bob!.agent(deleteTask, { tasks: [key] }, saw(bob!, key)), only("not-allowed"));
  await alice!.agent(deleteTask, { tasks: [key] }, saw(alice!, key));
  strictEqual(alice!.get(key), undefined);
  await meet();
  const { out } = await alice!.agent(listDeleted, {});
  deepStrictEqual(out.tasks.map((row: { key: string; by: unknown }) => [row.key, row.by]), [[key, { person: "gh-alice", agent: "alphaino" }]]);
  await rejects(bob!.agent(restoreTask, { tasks: [key] }, { expect: bob!.orbit.store.table(tasks).revision(key) }), only("not-allowed"));
  await alice!.agent(restoreTask, { tasks: [key] }, { expect: out.tasks[0].revision });
  await meet();
  for (const one of [alice!, bob!]) strictEqual(one.get(key).title, "Print the book");
});

test("a family that was deleted together stays together: a page ends between families, the parent comes first, and nothing is lost or shown twice", async () => {
  const { alice, key } = await two(), make = async (title: string, more = {}) => (await alice.me(createTask, { title, ...more })).out.tasks as TaskKey[];
  const families: TaskKey[][] = [[key]];
  for (let at = 0; at < 6; at++) families.push(await make(`Book ${at}`, { subtasks: [{ title: "Cover" }, { title: "Index" }] }));
  for (const family of families) await alice.me(deleteTask, { tasks: family }, saw(alice, ...family));
  const found: string[][] = [];
  for (let after: string | null | undefined; after !== null;) {
    const page = await trash(alice, { limit: 4, ...after && { after } }), keys = new Set<string>();
    ok(page.tasks.length <= 4);
    for (const row of page.tasks) { ok(row.parent === null || keys.has(row.parent), row.title); keys.add(row.key); }
    found.push([...keys].sort());
    after = page.more;
  }
  deepStrictEqual(found, [families[6]!, families[5]!, families[4]!, families[3]!, families[2]!, [...families[1]!, key]].map(keys => [...keys].sort()));
  strictEqual((await trash(alice, { limit: 1 })).tasks.length, 3);
});

test("below an archived parent the refusal to restore an open subtask says that the parent is archived", async () => {
  const { alice, key } = await two(), { out: { tasks: [page] } } = await alice.me(createTask, { title: "Page", parent: key });
  await alice.me(deleteTask, { tasks: [page] }, saw(alice, page));
  await alice.me(archiveTask, { tasks: [key] }, saw(alice, key));
  await rejects(alice.me(restoreTask, { tasks: [page] }, { expect: (await trash(alice)).tasks[0]!.revision }), (error: Refusal) => {
    strictEqual(error.code, "parent-archived");
    strictEqual((error.says as { en: string }).en, "The parent “Print the book” is archived. Take it out of the archive first, or ask someone with access to restore this subtask.");
    return true;
  });
});

test("when another device edited a middle subtask offline so it stays live, Restore of the top task still brings back what lay below it without touching the middle", async () => {
  const { alice, bob, key: root, meet } = await two();
  const { out: { tasks: [middle] } } = await alice.me(createTask, { title: "Middle", parent: root });
  await meet();
  const { out: { tasks: [leaf] } } = await alice.me(createTask, { title: "Alice leaf", parent: middle });
  await meet();
  await alice.me(deleteTask, { tasks: [root, middle, leaf] }, saw(alice, root, middle, leaf));
  await bob.me(updateTask, { tasks: [middle], set: { title: "Revised middle" } });
  await meet();
  const rows = (await trash(alice)).tasks;
  const top = rows.find(one => one.key === root)!, below = rows.find(one => one.key === leaf)!;
  deepStrictEqual([below.parent, top.along.map(one => one.key), top.stays], [root, [leaf], []]);
  await alice.me(restoreTask, { tasks: [root, ...top.along.map(one => one.key)] }, { expect: [top.revision, ...top.along.map(one => one.revision)] });
  await meet();
  for (const one of [alice, bob]) {
    deepStrictEqual([root, middle, leaf].map(key => one.orbit.me.fate(tasks, key)), ["here", "here", "here"]);
    strictEqual(one.get(middle).title, "Revised middle");
    ok(one.open(middle).some(open => open.is === "deleted-unseen"));
  }
});

test("when a middle task became closed or archived offline, Restore checks the real live parent, brings back other subtasks and names what stays in the trash", async () => {
  for (const kind of ["canceled", "archived"] as const) {
    const { alice, bob, key: root, meet } = await two();
    const { out: { tasks: [middle] } } = await alice.me(createTask, { title: "Middle", parent: root });
    const { out: { tasks: [sibling] } } = await alice.me(createTask, { title: "Sibling", parent: root });
    await meet();
    const { out: { tasks: [leaf] } } = await alice.me(createTask, { title: "Alice leaf", parent: middle });
    await meet();
    await alice.me(deleteTask, { tasks: [root, middle, leaf, sibling] }, saw(alice, root, middle, leaf, sibling));
    if (kind === "canceled") await bob.me(cancelTask, { tasks: [middle] }, saw(bob, middle));
    else await bob.me(archiveTask, { tasks: [middle] }, saw(bob, middle));
    await meet();
    const top = (await trash(alice)).tasks.find(one => one.key === root)!;
    deepStrictEqual(top.along.map(one => one.key), [sibling]);
    deepStrictEqual(top.stays, [{ key: leaf, title: "Alice leaf" }]);
    await alice.me(restoreTask, { tasks: [root, ...top.along.map(one => one.key)] }, { expect: [top.revision, ...top.along.map(one => one.revision)] });
    await meet();
    deepStrictEqual([root, middle, sibling, leaf].map(key => alice.orbit.me.fate(tasks, key)), ["here", "here", "here", "deleted"]);
  }
});
