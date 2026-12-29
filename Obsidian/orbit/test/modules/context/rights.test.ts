import assert from "node:assert/strict";
import { test } from "node:test";
import { comments, createComment, replyTo, threads } from "../../../src/contracts/comment.ts";
import { readDiscussion } from "../../../src/contracts/context.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { getFile } from "../../../src/contracts/document.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { createProject, getProject } from "../../../src/contracts/project.ts";
import { createTask, getTask, ties, type FileKey, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, Refusal, type Guard, type Key } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { makeAsk, openHarness } from "./harness.ts";

const privacy = { tags: ["context.privacy", "context.pack"] };
const budget = { tags: ["context.budget", "context.pack"] };
const item = (key: Key): Handle => ({ on: { to: "item", item: key }, why: "here", seen: null, words: null });
const note = (file: FileKey): Handle => ({ ...item(file), on: { to: "file", file } });
const guardFor = (deny: Set<string>, hidden = new Set<string>()): Guard => ({
  may: ({ by, operation }) => by.agent && deny.has(operation.id)
    ? { yes: false, code: "not-allowed", says: { zh: "不能读", en: "Cannot read" } } : { yes: true },
  sees: (by, _of, key) => !by.agent || !hidden.has(key),
});

for (const op of [getFile, getTask, getProject]) {
  test(`the same agent refused ${op.id} directly gets no text through a packet`, privacy, async t => {
    const env = await openHarness({ classify: () => "shared", guard: guardFor(new Set([op.id])) });
    t.after(env.close);
    const file = await env.addNote("Hidden.md", "Sensitive text.");
    const task = (await env.call(createTask, { title: "Hidden task" })).out.tasks[0]!;
    const { project } = (await env.call(createProject, { name: "Hidden project" })).out;
    const handle = op === getTask ? item(task) : op === getFile ? note(file) : item(project);
    const read = () => op === getTask ? env.bot.call(getTask, { task }) : op === getFile ? env.bot.call(getFile, { file }) : env.bot.call(getProject, { project });
    await assert.rejects(env.world.finish<unknown>(read()), (e: unknown) => e instanceof Refusal && e.code === "not-allowed");
    const packet = await env.pack(makeAsk("?", [handle]));
    assert.equal(packet.sources.length, 0);
    assert.equal(packet.omitted[0]?.why, "not-allowed");
    assert.doesNotMatch(JSON.stringify(packet), /Hidden|Sensitive/);
  });
}

test("a missing note and one hidden from the agent have identical answers", privacy, async t => {
  const hidden = new Set<string>(), env = await openHarness({ guard: guardFor(new Set(), hidden) });
  t.after(env.close);
  const file = await env.addNote("Secret.md", "Hidden"), missing = "file:missing";
  hidden.add(file);
  const check = async (id: FileKey) => {
    const { out } = await env.world.finish(env.bot.call(getFile, { file: id }));
    const packet = await env.pack(makeAsk("?", [note(id)]));
    assert.equal(packet.sources.length, 0);
    return [out.is, { ...packet.omitted[0], address: "" }];
  };
  assert.deepEqual(await check(file), await check(missing));
});

test("the packet follows task.get through hidden parents, dates, decisions, files, projects and related tasks", privacy, async t => {
  const hidden = new Set<string>();
  const of = contract({ id: "decision", name: { zh: "决策", en: "Decisions" }, gives: [
    give(ties, { id: "decision.tie", feature: "task.prerequisites", data: { kind: "decision" } }),
  ] });
  const env = await openHarness({
    guard: guardFor(new Set(), hidden), classify: () => "shared",
    extra: [{ of, load: async () => ({ default: implement(of, () => ({ gives: { "decision.tie": {
      read: (key, look) => look.by.agent && hidden.has(key) ? undefined : { title: "Secret decision", state: "open" },
    } } })) }) }],
  });
  t.after(env.close);
  const grand = (await env.call(createTask, { title: "Secret grandparent" })).out.tasks[0]!;
  const parent = (await env.call(createTask, { title: "Secret parent", parent: grand, start: "2031-05-06" })).out.tasks[0]!;
  const other = (await env.call(createTask, { title: "Secret relation" })).out.tasks[0]!;
  const { project } = (await env.call(createProject, { name: "Secret project" })).out;
  const file = await env.addNote("Secret.md", "Secret body");
  const task = (await env.call(createTask, { title: "Visible", parent, project, files: [file], related: [other, "decision:d2"], prerequisites: [other, "decision:d1"] })).out.tasks[0]!;
  const sub = (await env.call(createTask, { title: "Secret subtask", parent: task })).out.tasks[0]!;
  const dep = (await env.call(createTask, { title: "Secret dependent", prerequisites: [task] })).out.tasks[0]!;
  for (const key of [parent, other, project, file, sub, dep, "decision:d1", "decision:d2"]) hidden.add(key);
  const { out } = await env.world.finish(env.bot.call(getTask, { task }));
  const packet = await env.pack(makeAsk("?", [item(task)]));
  for (const value of [out, packet]) {
    assert.match(JSON.stringify(value), /Visible/);
    assert.doesNotMatch(JSON.stringify(value), /Secret|2031-05-06/);
  }
});

for (const [what, body, pick, earlier] of [
  ["list", "- Servers: 1,200\n- People: 40,000\n- Total: 45,000", [2], "Servers"],
  ["table", "| A | B |\n| --- | --- |\n| Rent | 10 |\n| Pay | 20 |\n| Sum | 40 |", [3, 1], "Rent"],
  ["quote", "> Before.\n>\n> Here.\n>\n> After.", [1], "Before"],
  ["callout", "> [!note]\n> Before.\n>\n> Here.\n>\n> After.", [1], "Before"],
] as const) {
  test(`${what}: siblings precede neighbours outside the container`, budget, async t => {
    const env = await openHarness();
    t.after(env.close);
    const md = "Outside.\n\n" + body + "\n\nTrailing.", tree = parse(md), file = await env.addNote("A.md", md);
    let block = tree.roots[1]!;
    for (const i of pick) block = block.children[i]!;
    const place = placeOf(tree, file, spotOf([block]));
    const packet = await env.pack(makeAsk("?", [{ ...note(file), on: { to: "place", place } }]));
    const words = packet.sources.map(s => s.text).join("\n");
    assert.ok(words.includes(earlier) && words.includes("Outside.") && words.indexOf(earlier) < words.indexOf("Outside."), words);
  });
}

test("one note with two picks shares its neighbourhood", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const md = "First chosen.\n\nOnce.\n\nSecond chosen.", tree = parse(md), file = await env.addNote("A.md", md);
  const pick = (i: number): Handle => ({ ...note(file), on: { to: "place", place: placeOf(tree, file, spotOf([tree.roots[i]!])) } });
  const packet = await env.pack(makeAsk("?", [pick(0), pick(2)]));
  assert.equal(packet.sources.filter(s => s.text.includes("Once.")).length, 1);
  assert.equal(packet.sources.filter(s => s.text.includes("chosen.")).length, 2);
});

test("the eleventh subtask, file, relation and thread are read or named as omitted", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const files: FileKey[] = [], related: TaskKey[] = [];
  for (let i = 0; i < 12; i++) {
    files.push(await env.addNote(`N${i}.md`, `File ${i}.`));
    related.push((await env.call(createTask, { title: `Relation ${i}.` })).out.tasks[0]!);
  }
  const task = (await env.call(createTask, { title: "Parent", files, related })).out.tasks[0]!;
  for (let i = 0; i < 12; i++) {
    await env.call(createTask, { title: `Child ${i}.`, parent: task });
    await env.call(createComment, { on: { item: task }, text: `Thread ${i}.` });
  }
  const ask = makeAsk("?", [item(task)]), packet = await env.pack(ask, 100_000);
  const words = packet.sources.map(s => s.text).join("\n");
  for (const [part, title] of [["subtasks", "Child"], ["related", "Relation"], ["files", "File"], ["threads", "Thread"]] as const) {
    assert.ok(Array.from({ length: 12 }, (_, i) => words.includes(`${title} ${i}.`)).every(Boolean) || packet.omitted.some(o => o.detail.includes(part)), part);
  }
});

test("private names never occur in a shared source, including a shared task summary", privacy, async t => {
  const priv = new Set<string>(), env = await openHarness({ classify: key => priv.has(key) ? "private" : "shared" });
  t.after(env.close);
  const parent = (await env.call(createTask, { title: "Private parent" })).out.tasks[0]!;
  const other = (await env.call(createTask, { title: "Private relation" })).out.tasks[0]!;
  const file = await env.addNote("Private path.md", "Private words.");
  const { project } = (await env.call(createProject, { name: "Private project" })).out;
  const task = (await env.call(createTask, { title: "Public", parent, project, files: [file], related: [other] })).out.tasks[0]!;
  for (const key of [parent, project, file, other]) priv.add(key);
  const packet = await env.pack(makeAsk("?", [item(task)]));
  assert.ok(packet.sources.some(s => s.title.includes("Public") && !s.private));
  assert.ok(packet.sources.some(s => s.private && s.text.includes("Private")));
  for (const s of packet.sources.filter(s => !s.private)) assert.doesNotMatch(s.title + s.text, /Private/);
});

test("a PDF and image are identified before reading any bytes", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const files = [await env.addNote("Scan.pdf", "%PDF bytes."), await env.addNote("Copy.PNG", "PNG bytes.")];
  const task = (await env.call(createTask, { title: "Review", files })).out.tasks[0]!;
  const before = env.vault.counts.reads;
  const packet = await env.pack(makeAsk("?", [item(task), note(files[0]!)]));
  assert.equal(env.vault.counts.reads, before);
  for (const name of ["Scan.pdf", "Copy.PNG"]) {
    const omitted = packet.omitted.find(o => o.title === name);
    assert.ok(omitted && omitted.detail.includes(name.split(".")[1]!.toLowerCase()));
  }
  assert.doesNotMatch(JSON.stringify(packet), /bytes\./);
});

test("one character limit includes titles, citations, escaping and every omission", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const task = (await env.call(createTask, { title: 'A "quoted" title' })).out.tasks[0]!;
  for (let i = 0; i < 150; i++) await env.call(createComment, { on: { item: task }, text: "Reply " + i });
  const packet = await env.pack(makeAsk("?", [item(task)]), 1_000);
  assert.ok(packet.sources.some(s => s.address === task));
  assert.ok(packet.omitted.length);
  assert.equal(packet.used, JSON.stringify(packet).length);
  assert.ok(packet.used <= packet.limit);
});

test("a team task and discussion are shared when their records say so", privacy, async t => {
  const env = await openHarness({ workspace: "team" });
  t.after(env.close);
  const task = (await env.call(createTask, { title: "Shared" })).out.tasks[0]!;
  await env.call(createComment, { on: { item: task }, text: "Also shared" });
  const packet = await env.pack(makeAsk("?", [item(task)], { asker: "bob", toPerson: "me" }));
  assert.deepEqual(packet.sources.map(s => [s.kind, s.private]), [["task", false], ["thread", false]]);
});

for (const who of ["asker", "recipient", "classifier"] as const) {
  test(`private notes stay local when the ${who} is not trusted`, privacy, async t => {
    const env = await openHarness({ workspace: "team", classify: () => {
      if (who === "classifier") throw new Error("offline");
      return "private";
    } });
    t.after(env.close);
    const file = await env.addNote("Diary.md", "My salary.");
    const packet = await env.pack(makeAsk("?", [note(file)], { asker: who === "recipient" ? "me" : "bob", toPerson: who === "recipient" ? "bob" : "me" }));
    assert.equal(packet.sources.length, 0);
    assert.equal(packet.omitted[0]?.why, "not-allowed");
    assert.doesNotMatch(JSON.stringify(packet), /Diary|salary/);
  });
}

test("an unreadable description is named, not silently cut at 4,000 characters", budget, async t => {
  const deny = new Set<string>(), env = await openHarness({ guard: guardFor(deny) });
  t.after(env.close);
  const description = "A sentence in the description. ".repeat(250) + "Finished.";
  const task = (await env.call(createTask, { title: "Read", description })).out.tasks[0]!;
  const ask = makeAsk("?", [item(task)]);
  assert.ok((await env.pack(ask, 20_000)).sources[0]?.text.includes(description));
  deny.add("task.get-description");
  const packet = await env.pack(ask, 20_000);
  assert.ok(packet.omitted.some(o => /description/i.test(o.detail)));
  assert.doesNotMatch(packet.sources[0]!.text, /A sentence/);
});

test("an unchanged comment and its thread accept the revision the caller saw", { tags: ["context.freshness"] }, async t => {
  const env = await openHarness();
  t.after(env.close);
  const task = (await env.call(createTask, { title: "Target" })).out.tasks[0]!;
  const { comment, thread } = (await env.call(createComment, { on: { item: task }, text: "Current" })).out;
  for (const [id, seen] of [[comment, env.orbit.me.get(comments, comment)!.$.revision], [thread, env.orbit.me.get(threads, thread)!.$.revision]] as const) {
    const packet = await env.pack(makeAsk("?", [{ ...item(id), seen }]));
    assert.equal(packet.sources[0]?.changed, false);
  }
});

test("a private task, thread or reply cannot enter another person's request", privacy, async t => {
  const privateKeys = new Set<string>();
  const env = await openHarness({ workspace: "team", classify: key => privateKeys.has(key) ? "private" : "shared" });
  t.after(env.close);
  const task = (await env.call(createTask, { title: "Sensitive task" })).out.tasks[0]!;
  const { thread } = (await env.call(createComment, { on: { item: task }, text: "Sensitive discussion" })).out;
  const { comment } = (await env.call(replyTo, { thread, text: "Sensitive reply" })).out;
  for (const key of [task, thread, comment]) {
    privateKeys.clear();
    privateKeys.add(key);
    const allowed = await env.pack(makeAsk("?", [item(thread)]));
    assert.ok(allowed.sources.some(s => s.private && s.text.includes("Sensitive reply")));
    const other = await env.pack(makeAsk("?", [item(thread)], { asker: "bob", toPerson: "me" }));
    assert.equal(other.sources.length, 0);
    assert.doesNotMatch(JSON.stringify(other), /Sensitive/);
  }
});

test("the packet and discussion read have the same answer for each hidden reply and thread", privacy, async t => {
  const hidden = new Set<string>(), deny = new Set<string>();
  const env = await openHarness({ guard: guardFor(deny, hidden), classify: () => "shared" });
  t.after(env.close);
  const task = (await env.call(createTask, { title: "Target" })).out.tasks[0]!;
  const { thread } = (await env.call(createComment, { on: { item: task }, text: "Root visible" })).out;
  const { comment } = (await env.call(replyTo, { thread, text: "Secret reply" })).out;
  const ask = makeAsk("?", [item(thread)]);
  const direct = () => env.world.finish(env.bot.call(readDiscussion, { on: thread }));
  hidden.add(comment);
  for (const result of [(await direct()).out, await env.pack(ask)]) {
    assert.match(JSON.stringify(result), /Root visible/);
    assert.doesNotMatch(JSON.stringify(result), /Secret reply/);
  }
  hidden.add(thread);
  assert.equal((await direct()).out.length, 0);
  assert.equal((await env.pack(ask)).sources.length, 0);
  hidden.clear();
  deny.add(readDiscussion.id);
  await assert.rejects(direct(), e => e instanceof Refusal && e.code === "not-allowed");
  assert.equal((await env.pack(ask)).omitted[0]?.why, "not-allowed");
});

test("when citations barely fit, the first whole passage survives an overflow of neighbours", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const body = "# Budget\n\nHere.\n\nOutside.\n\n" + "More.\n\n".repeat(1_000);
  const tree = parse(body), file = await env.addNote("A.md", body);
  const place = placeOf(tree, file, spotOf([tree.roots[1]!]));
  const ask = makeAsk("?", [{ ...note(file), on: { to: "place", place } }]);
  for (const limit of [650, 750, 950, 1_100, 1_500, 2_000]) {
    const packet = await env.pack(ask, limit);
    assert.equal(packet.used, JSON.stringify(packet).length);
    assert.ok(packet.used <= limit);
    assert.equal(packet.sources[0]?.text, "Here.", String(limit));
    assert.ok(packet.omitted.length > 0);
  }
});

test("the page, revision and short address come from the same unsaved editor state", { tags: ["context.freshness", "context.pack"] }, async t => {
  const env = await openHarness();
  t.after(env.close);
  const file = await env.addNote("Dock.md", "# Dock\n\nNine boats.");
  const pane = env.notes.open("Dock.md");
  pane.type({ from: pane.text.indexOf("Nine"), to: pane.text.length, insert: "Ten boats." });
  const { out } = await env.world.finish(env.bot.call(getBlocks, { file }));
  const place = file + out.blocks.at(-1)!.at;
  const packet = await env.pack(makeAsk("?", [{ ...note(file), on: { to: "place", place }, seen: out.version, words: "Ten boats." }]));
  assert.equal(packet.sources[0]?.text, "Ten boats.");
  assert.equal(packet.sources[0]?.revision, out.version);
  assert.equal(packet.sources[0]?.changed, false);
  assert.doesNotMatch(JSON.stringify(packet), /Nine boats/);
});

test("a docmodel refusal never falls back to the saved file", privacy, async t => {
  const env = await openHarness({ guard: guardFor(new Set([getBlocks.id])) });
  t.after(env.close);
  const file = await env.addNote("Blocked.md", "Only the disk knows.");
  const before = env.vault.counts.reads;
  await assert.rejects(env.world.finish(env.bot.call(getBlocks, { file })), e => e instanceof Refusal && e.code === "not-allowed");
  const packet = await env.pack(makeAsk("?", [note(file)]));
  assert.equal(packet.sources.length, 0);
  assert.equal(packet.omitted[0]?.why, "not-allowed");
  assert.equal(env.vault.counts.reads, before);
});
