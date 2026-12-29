import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { generatedTasks } from "../../../src/contracts/store-pages.ts";
import { createTask, tasks, type Task, type TaskKey } from "../../../src/contracts/task.ts";
import { writePage } from "../../../src/contracts/task-notes.ts";
import { files, offer, Refusal, type Files } from "../../../src/kernel/index.ts";
import { firstPage, marked, pageChange, path, readable } from "../../../src/modules/task/readable.ts";
import { fileAccess } from "../../../src/platform/services/files.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { legacyOrbitFolder, taskPage } from "../../../src/shared/orbit-root.ts";
import { World } from "../../kit/world/world.ts";
import { Desk, desk, onEngine } from "../docmodel/desk.ts";
import { taskModules, two } from "./fixture.ts";

async function guardedDesk(t: TestContext, initial: ReadonlyMap<string, string> = new Map()) {
  const one = new Desk(new World(), undefined, true, taskModules);
  const { host } = onEngine(one);
  t.after(() => host.dispose());
  for (const [name, raw] of initial) host.seed(name, raw);
  const base = one.setup();
  const disk = base.services!.find(([service]) => service === files)![1] as { for(): Files };
  const { provider } = fileAccess({ signal: t.signal }, {
    ...disk.for(), get notes() { return host.files.size; },
    move: async () => assert.fail("Task pages never move files"),
    trash: async () => assert.fail("Task pages never delete files"),
  });
  one.setup = () => ({ ...base, services: [...base.services!.filter(([service]) => service !== files), offer(files, provider)] });
  await one.open();
  t.after(() => one.close());
  return one;
}

test("task.write-page creates the canonical task page through the guarded file service", { tags: ["task.readable-copy"] }, async t => {
  const one = await guardedDesk(t);
  await one.finish(one.orbit.me.call(createTask, { title: "Read this outside Orbit" }));
  await one.finish(one.orbit.me.call(writePage, {}));
  assert.deepEqual([...one.pages.files.keys()], [taskPage]);
  const page = one.pages.files.get(taskPage)!;
  assert.match(page, /Read this outside Orbit/);
  assert.ok(generatedTasks(page));
});

test("an unrelated legacy note and an occupied task page stay byte-identical on marker refusal", { tags: ["task.readable-copy", "task.minimal-rewrite"] }, async t => {
  const old = legacyOrbitFolder + "Tasks.md";
  const original = new Map([[old, "\ufeff# My tasks\r\n- [ ] 旧笔记\r\n"], [taskPage, "# Notes\r\n\r\n[[Keep this]] ^mine\r\n"]]);
  const one = await guardedDesk(t, original);
  await assert.rejects(one.finish(one.orbit.me.call(writePage, {})), (e: unknown) =>
    e instanceof Refusal && e.code === "edited" && e.says.en.includes(taskPage) && e.says.zh.includes(taskPage));
  assert.deepEqual(one.pages.files, original);
});

test("the readable page waits for a quiet minute, follows the editor, and saves manual changes below the refreshed section", { tags: ["task.readable-copy", "task.minimal-rewrite"] }, async () => {
  const one = await desk({}, true, taskModules);
  const { orbit, world, pages } = one;
  const start = world.now;
  const first = orbit.me.call(createTask, { title: "First" });
  await world.run(start + 40_000);
  await first;
  const second = orbit.me.call(createTask, { title: "Second" });
  await world.run(start + 80_000);
  await second;
  assert.equal(pages.files.has(path), false);
  await world.run(start + 101_000);
  assert.match(pages.files.get(path) ?? "", /First[^]*Second/);
  const pane = pages.open(path);
  pane.type({ from: 0, to: 0, insert: "Mine\n\n" });
  await one.finish(orbit.me.call(writePage, {}));
  assert.ok(pane.text.startsWith("Mine\n\n"));
  const at = pane.text.indexOf("First");
  pane.type({ from: at, to: at + 5, insert: "New title" });
  await one.finish(orbit.me.call(writePage, {}));
  assert.match(pane.text, /^Mine[^]*First[^]*orbit-readable:end -->\n+[^\n]*\d{4}-\d\d-\d\dT[^]*New title/);
  const restored = pane.text;
  await one.finish(orbit.me.call(writePage, {}));
  assert.equal(pane.text, restored);
  await one.close();
});

test("only standalone marks count, never a code sample, comment, quote or sentence", { tags: ["task.readable-copy", "task.minimal-rewrite"] }, async t => {
  const sample = firstPage("Sample");
  const before = "\ufeffa\r\n```md\r\n" + sample + "```\r\n\r\n%%\n" + sample + "%%\n\nExample <!-- orbit-readable:begin --> in prose\n> <!-- orbit-readable:end -->\n\n";
  const after = "Me\r\n";
  const raw = before + firstPage("Old").replaceAll("\n", "\r\n") + after;
  const change = pageChange(raw, "New\ntext");
  assert.equal(raw.slice(0, change.from) + change.insert + raw.slice(change.to), before + firstPage("New\ntext").replaceAll("\n", "\r\n") + after);
  for (const text of ["", "My words", before, raw + raw, raw.slice(0, -30)]) {
    assert.throws(() => pageChange(text, "New"), { code: "edited" });
  }
  assert.equal(marked(raw).length, 1);
  assert.equal(marked(before).length, 0);
  const one = await desk({ [path]: before }, true, taskModules);
  t.after(() => one.close());
  await assert.rejects(one.finish(one.orbit.me.call(writePage, {})), { code: "edited" });
  assert.equal(one.pages.files.get(path), before);
});

test("runnable fences, block IDs and marks in task texts are inert and cannot stop the next write", { tags: ["task.close-fence", "task.comments-copy"] }, async t => {
  const one = await desk({}, true, taskModules);
  t.after(() => one.close());
  const description = ["```dataview", "TABLE status", "```", "~~~tasks", "not done", "~~~", "> ```unknown", "> run", "> ```", "<!-- orbit-readable:end -->", "Text ^same", "Text ^same"].join("\n");
  const me = one.orbit.me;
  await one.finish(me.call(createTask, { title: "Head <!-- orbit-readable:begin -->", description }));
  await one.finish(me.call(writePage, {}));
  await one.finish(me.call(createTask, { title: "Later" }));
  await one.finish(me.call(writePage, {}));
  const copy = one.pages.files.get(path)!;
  const tree = parse(copy);
  assert.match(copy, /TABLE status[^]*not done/);
  assert.match(copy, /Later/);
  assert.equal(tree.named("same").length, 0);
  assert.deepEqual([...tree.blocks()].filter(b => b.kind === "code" && !["", "text", "plain"].includes(b.info)), []);
  assert.equal(marked(copy).length, 1);
});

test("checkboxes in task descriptions and comments do not become work in the readable copy", { tags: ["task.readable-copy", "task.comments-copy"] }, async () => {
  const description = "Ask @linwei\n\n- [ ] Inspect\n\t1. [x] Nested\n> + [/] Partial\n\n| Who | Status |\n| --- | --- |\n| @maya | #decision-needed |";
  const reply = "From @{林微}\n\n* [X] Review\n\n#待决策\n\n~~~\n- [ ] @bea";
  const { alice, world } = await two({ project: "@lin Project", title: "Ship @linwei #decision", description, assignees: [{ to: "person", person: "maya" }] });
  const text = firstPage(await world.finish(readable({
    rows: alice.orbit.me.all(tasks), eye: alice.orbit.me, today: "2026-12-29", say: name => name.en,
    comments: async keys => new Map(keys.map(key => [key, reply])),
  })));
  assert.match(text, /☐ Inspect/);
  assert.match(text, /☑ Nested/);
  assert.match(text, /林微/);
  assert.match(text, /maya/);
  assert.doesNotMatch(text, /@/);
});

test("a cut formula or comment cannot swallow the next task on the readable page", { tags: ["task.close-fence", "task.comments-copy"] }, async () => {
  const { alice, world, key } = await two({ description: "First line\n\n$$" });
  await alice.me(createTask, { title: "Still visible" });
  const text = await world.finish(readable({
    rows: alice.orbit.me.all(tasks), eye: alice.orbit.me, today: "2026-12-29", say: name => name.en,
    comments: async () => new Map([[key, "<!-- Hidden"]]),
  }));
  const tree = parse(text);
  assert.equal(tree.issues.some(issue => issue.kind.startsWith("unclosed")), false);
  assert.ok([...tree.blocks()].some(block => block.kind === "item" && tree.source(block).startsWith("- **Still visible**")));
  assert.match(text, /&#60;!-- Hidden\n +-->/);
});

test("a solo page never lists a former colleague or another person's agent", { tags: ["task.readable-copy"] }, async () => {
  const { alice, world } = await two({ assignees: [
    { to: "person", person: "gh-bob" }, { to: "agent", person: "gh-bob", agent: "other" },
    { to: "agent", person: "gh-alice", agent: "local" },
  ] });
  const page = await world.finish(readable({
    rows: alice.orbit.me.all(tasks), eye: alice.orbit.me, solo: "gh-alice",
    today: "2026-12-29", say: name => name.en, comments: async () => new Map(),
  }));
  assert.doesNotMatch(page, /gh-bob|\bother\b/);
  assert.match(page, /\blocal\b/);
});

test("recently finished work contributes only its title and ages out on day thirty", { tags: ["task.readable-copy"] }, async () => {
  const { alice, world, key } = await two({ description: "Not part of the title" });
  await alice.finish([key]);
  const copy = (today: string) => world.finish(readable({
    today, rows: alice.orbit.me.all(tasks), eye: alice.orbit.me, say: name => name.en,
    comments: async keys => { assert.equal(keys.length, 0); return new Map(); },
  }));
  const finished = localDay(alice.orbit.me.wrote(tasks, key, "status").at);
  const recent = await copy(addDays(finished, 29));
  assert.match(recent, /Print the book/);
  assert.doesNotMatch(recent, /Not part of the title/);
  assert.doesNotMatch(await copy(addDays(finished, 30)), /Print the book/);
});

test("open tasks are grouped by project and parent; closed fences keep the next task out of the code", { tags: ["task.readable-copy", "task.comments-copy", "task.close-fence"] }, async () => {
  const { alice, world, key } = await two({ project: "Red", description: "Read\n\n~~~~ts\n" + "a".repeat(1986) + "HIDDEN" });
  await alice.me(createTask, { title: "Chapter", parent: key, due: "2027-01-02" });
  const { out: { tasks: [archived] } } = await alice.me(createTask, { title: "Not for the page" });
  const rows = Array.from<Task>(alice.orbit.me.all(tasks)).map(row => row.key === archived ? { ...row, archived: true } : row);
  const page = () => readable({
    rows, eye: alice.orbit.me, today: "2026-12-29", say: name => name.en,
    comments: async keys => new Map(keys.map(one => [one, "Comment\n\n```\ncode"])),
  });
  const text = await world.finish(page());
  assert.match(text, /Red[^]*Print the book[^]*Comment[^]*Chapter[^]*2027-01-02/);
  assert.doesNotMatch(text, /Not for the page|HIDDEN|\[ \]/);
  assert.equal(parse(text).issues.filter(one => one.kind === "unclosed-fence").length, 0);
  const hidden = rows.map(row => ({ ...row, $: { ...row.$, private: true } }));
  const seen: TaskKey[] = [];
  const copy = await world.finish(readable({
    rows: hidden, eye: alice.orbit.me, today: "2026-12-29", say: name => name.en,
    comments: async keys => { seen.push(...keys); return new Map(); },
  }));
  assert.equal(seen.length, 0);
  assert.doesNotMatch(copy, /Print the book|Chapter|Red/);
});
