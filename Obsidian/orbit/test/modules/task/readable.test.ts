import test from "node:test";
import assert from "node:assert/strict";
import { createTask, tasks, type Task, type TaskKey } from "../../../src/contracts/task.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { firstPage, marked, pageChange, readable } from "../../../src/modules/task/readable.ts";
import { members, parseYaml, scanMarkdown } from "./old/old-build.ts";
import { taskParts, two } from "./fixture.ts";
import { desk } from "../docmodel/desk.ts";
import { writePage, replacePage } from "../../../src/contracts/task-notes.ts";
import { path } from "../../../src/modules/task/readable.ts";
import { Refusal } from "../../../src/kernel/index.ts";

test("the readable page waits for a quiet minute, follows the editor, and refuses stale confirmation", { tags: ["task.readable-copy", "task.minimal-rewrite"] }, async () => {
  const one = await desk({}, true, taskParts);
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
  const review = async () => {
    const error = await one.finish(orbit.me.call(writePage, {})).then(() => null, (e: unknown) => e);
    assert.ok(error instanceof Refusal && error.code === "edited", String(error));
    return (error.detail as { review: string }).review;
  };
  const was = await review();
  pane.type({ from: at, to: at, insert: "another " });
  await assert.rejects(one.finish(orbit.me.call(replacePage, { review: was }, { press: orbit.press() })), { code: "edited" });
  assert.ok(pane.text.includes("another New title"));
  await one.finish(orbit.me.call(replacePage, { review: await review() }, { press: orbit.press() }));
  assert.match(pane.text, /^Mine[^]*First/);
  await one.close();
});

test("only the marked part can change, not a BOM, a line break or words beside it", { tags: ["task.readable-copy", "task.minimal-rewrite"] }, () => {
  const raw = "\ufeffa\r\n" + firstPage("Old").replaceAll("\n", "\r\n") + "Me\r\n";
  const change = pageChange(raw, "New\ntext");
  assert.equal(raw.slice(0, change.from) + change.insert + raw.slice(change.to), raw.replace(firstPage("Old").replaceAll("\n", "\r\n"), firstPage("New\ntext").replaceAll("\n", "\r\n")));
  const edited = raw.replace("Old", "Mine");
  for (const text of ["", "My words", edited, raw + raw, raw.slice(0, -30)]) {
    assert.throws(() => pageChange(text, "New"), { code: "edited" });
  }
  assert.equal(marked(raw).length, 1);
  assert.throws(() => pageChange(raw, raw), { code: "reserved" });
});

test("dev.23 never takes a title, name, table, quoted list, description or comment in the readable copy for new work", { tags: ["task.readable-copy", "task.comments-copy"] }, async () => {
  const description = "Ask @linwei\n\n- [ ] Inspect\n\t1. [x] Nested\n> + [/] Partial\n\n| Who | Status |\n| --- | --- |\n| @maya | #decision-needed |";
  const reply = "From @{林微}\n\n* [X] Review\n\n#待决策\n\n~~~\n- [ ] @bea";
  const { alice, world } = await two({ project: "@lin Project", title: "Ship @linwei #decision", description, assignees: [{ to: "person", person: "maya" }] });
  const text = firstPage(await world.finish(readable({
    rows: alice.orbit.me.all(tasks), eye: alice.orbit.me, today: "2026-12-29", say: name => name.en,
    comments: async keys => new Map(keys.map(key => [key, reply])),
  })));
  assert.ok(scanMarkdown(path, description, parseYaml, members).length > 0);
  assert.equal(scanMarkdown(path, text, parseYaml, members).length, 0);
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
  assert.match(text, /<!-- Hidden\n +-->/);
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
