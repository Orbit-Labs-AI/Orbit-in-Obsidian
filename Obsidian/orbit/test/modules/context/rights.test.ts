import assert from "node:assert/strict";
import { test } from "node:test";
import { comments, createComment, deleteComment, deleteThread, replyTo, restoreComment, restoreThread, threads } from "../../../src/contracts/comment.ts";
import { checkSources, readDiscussion, recordPrivacy } from "../../../src/contracts/context.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { getFile } from "../../../src/contracts/document.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { createMessage, getMessage, messageModule } from "../../../src/contracts/message.ts";
import { createProject, getProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, getTask, tasks, ties, type FileKey, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, Refusal, updateSettings, type Guard, type Key } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { makeAsk, openHarness, proofIdentity } from "./harness.ts";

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

test("a colleague's message is read only by the addressed agent and loses standing when access changes", privacy, async t => {
  const deny = new Set<string>();
  const env = await openHarness({
    workspace: "team", shared: true, guard: guardFor(deny),
    extra: [
      proofIdentity("me", proofStandIn("proven")),
      { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
      { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
    ],
  });
  t.after(env.close);
  const bob = env.orbit.as({ person: "bob" }, "window");
  const text = "Which harbour?\n北港还是南港？", title = "Dock plan";
  const { out: { message } } = await env.world.finish(bob.call(createMessage, {
    title, text, to: [{ to: "agent", person: "me", agent: "alphaino" }],
  }));
  const ask = makeAsk(text, [item(message)], { asker: "bob", toPerson: "me" });
  const packet = await env.pack(ask);
  assert.deepEqual(packet.sources.map(s => [s.address, s.kind, s.title, s.text, s.private]), [[message, "message", title, text, false]]);
  const sources = packet.sources.map(({ address, revision }) => ({ address, revision }));
  const standing = (as = env.bot) => env.world.finish(as.call(checkSources, { sources })).then(({ out }) => out.sources[0]);
  assert.deepEqual(await standing(), { title, state: "same" });
  const other = env.orbit.as({ person: "me", agent: { id: "scout" } }, "agent");
  const hidden = await env.pack(makeAsk("?", [item(message)], { agent: "scout" }), 8_000, other);
  assert.equal(hidden.sources.length, 0);
  assert.doesNotMatch(JSON.stringify(hidden), /Dock plan|北港/);
  assert.deepEqual(await standing(other), { title: null, state: "not-allowed" });
  assert.equal(env.isCurrent(packet), true);
  deny.add(getMessage.id);
  assert.equal(env.isCurrent(packet, "publishing"), false);
  assert.equal((await env.pack(ask)).sources.length, 0);
});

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
  test(`${what}: siblings are chosen before outside neighbours under a tight limit, and written in note order`, budget, async t => {
    const env = await openHarness();
    t.after(env.close);
    const outside = "Outside. " + "padding ".repeat(35) + "end.";
    const trailing = "Trailing. " + "padding ".repeat(35) + "end.";
    const md = outside + "\n\n" + body + "\n\n" + trailing, tree = parse(md), file = await env.addNote("A.md", md);
    let block = tree.roots[1]!;
    for (const i of pick) block = block.children[i]!;
    const place = placeOf(tree, file, spotOf([block]));
    const ask = makeAsk("?", [{ ...note(file), on: { to: "place", place } }]);
    const roomy = await env.pack(ask, 8_000);
    const beforeSrc = roomy.sources.find(s => s.kind === "around" && s.text.includes(earlier));
    assert.ok(beforeSrc && beforeSrc.text.includes("Outside."), JSON.stringify(roomy.sources));
    assert.ok(beforeSrc.text.indexOf("Outside.") < beforeSrc.text.indexOf(earlier), beforeSrc.text);
    const tightLimit = roomy.used - outside.length - 40;
    const tight = await env.pack(ask, tightLimit);
    const tightWords = tight.sources.map(s => s.text).join("\n");
    assert.ok(tightWords.includes(earlier), tightWords);
    assert.ok(!tightWords.includes("Outside."), tightWords);
    assert.ok(tight.omitted.some(o => o.why === "too-long"));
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

test("a colleague’s question follows the live file scope, even when a shared note becomes private or undecided", privacy, async t => {
  const env = await openHarness({
    workspace: "team",
    extra: [{ of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }],
  });
  t.after(env.close);
  const choose = (folder: string | null) => env.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } });
  await choose("");
  const file = await env.addNote("Plans/Launch.md", "Keep this wording.");
  const ask = makeAsk("?", [note(file)], { asker: "bob", toPerson: "me" });
  for (const scope of ["Plans", null]) {
    const before = await env.pack(ask);
    assert.equal(before.sources.length, 1, JSON.stringify(before.omitted));
    assert.equal(before.hasPrivate, false);
    assert.match(before.sources[0]!.text, /Keep this wording/);
    assert.equal(env.isCurrent(before), true);
    if (scope === null) await unconfirmedList(env.world, env.orbit);
    await choose(scope);
    assert.equal(env.isCurrent(before), false);
    const after = await env.pack(ask);
    assert.equal(after.sources.length, 0);
    assert.doesNotMatch(JSON.stringify(after), /Launch|wording/);
    await choose("");
  }
});

for (const who of ["asker", "recipient", "classifier", "scope"] as const) {
  test(`private notes stay local when the ${who} is not trusted`, privacy, async t => {
    const env = await openHarness({ workspace: "team", shared: true, classify: () => {
      if (who === "classifier") throw new Error("offline");
      return who === "scope" ? "unknown" : "private";
    } });
    t.after(env.close);
    const file = await env.addNote("Diary.md", "My salary.");
    const packet = await env.pack(makeAsk("?", [note(file)], { asker: who === "recipient" ? "me" : "bob", toPerson: who === "recipient" ? "bob" : "me" }));
    assert.equal(packet.sources.length, 0);
    assert.equal(packet.omitted[0]?.why, "not-allowed");
    assert.doesNotMatch(JSON.stringify(packet), /Diary|salary/);
  });
}

test("a note in a team gets no key while nobody can say who sees it, so no question can name it", privacy, async t => {
  const env = await openHarness({ workspace: "team", classify: () => "shared" });
  t.after(env.close);
  await assert.rejects(env.addNote("New.md", "Whose is this?"), (e: unknown) => e instanceof Refusal && e.code === "private");
  assert.equal((await env.world.finish(env.bot.call(getFile, { path: "New.md" }))).out.is, "unknown");
});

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

test("a task, thread or comment key cannot bring deleted words into an agent packet", privacy, async t => {
  const env = await openHarness();
  t.after(env.close);
  const { me } = env.orbit;
  const task = (await env.call(createTask, { title: "Quay" })).out.tasks[0]!;
  const { thread, comment } = (await env.call(createComment, { on: { item: task }, text: "Hidden root" })).out;
  const reply = (await env.call(replyTo, { thread, after: comment, text: "Separate answer" })).out.comment;
  const packet = async (key: Key) => (await env.pack(makeAsk("?", [item(key)]))).sources.map(source => source.text).join("\n");
  const revision = () => me.get(threads, thread)!.$.revision;
  assert.match(await packet(task), /Hidden root/);
  assert.ok((await packet(thread)).includes("reply to " + comment));
  await env.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, revision()] });
  for (const key of [task, thread, comment, reply]) assert.doesNotMatch(await packet(key), /Hidden root/);
  assert.match(await packet(thread), /Separate answer/);
  assert.ok(!(await packet(thread)).includes(comment), "the deleted parent's key must not reach the model");
  await env.call(deleteThread, { thread }, { expect: revision() });
  for (const key of [task, thread, comment, reply]) assert.doesNotMatch(await packet(key), /Hidden root|Separate answer/);
  await env.call(restoreComment, { comment }, { expect: env.orbit.store.lookUp.deleted(comments, comment)!.$.revision });
  assert.doesNotMatch(await packet(task), /Hidden root|Separate answer/);
  await env.call(restoreThread, { thread }, { expect: revision() });
  for (const key of [task, thread, comment, reply]) assert.match(await packet(key), /Hidden root[^]*Separate answer/);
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

test("surrounding blocks stay in note order, split before and after the passage, each under its own heading", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const md = [
    "# 预算",
    "",
    "## 2025 年",
    "",
    "收入 300 万元。",
    "",
    "支出 280 万元。",
    "",
    "## 2026 年",
    "",
    "收入 450 万元。",
    "",
    "支出 390 万元。",
    "",
    "结余 60 万元。",
    "",
    "## 2027 年",
    "",
    "收入 520 万元。",
    "",
    "支出 610 万元。",
    "",
    "## 风险",
    "",
    "汇率变化。",
  ].join("\n");
  const file = await env.addNote("预算.md", md), tree = parse(md);
  const target = tree.roots.find(b => tree.source(b).includes("结余"))!;
  const place = placeOf(tree, file, spotOf([target]));
  const ask = makeAsk("@AlphainO 2025 年和 2027 年的结余各是多少？", [{ ...note(file), on: { to: "place", place }, words: "结余 60 万元。" }]);
  const packet = await env.pack(ask, 60_000);
  assert.equal(packet.used, JSON.stringify(packet).length);
  const around = packet.sources.filter(s => s.kind === "around");
  assert.equal(around.length, 2, JSON.stringify(around));
  const [before, after] = around;
  const beforeMarks = ["## 2025 年", "收入 300 万元。", "支出 280 万元。", "## 2026 年", "收入 450 万元。", "支出 390 万元。"];
  for (let i = 0; i < beforeMarks.length; i++) {
    assert.ok(before!.text.includes(beforeMarks[i]!), before!.text);
    if (i > 0) assert.ok(before!.text.indexOf(beforeMarks[i - 1]!) < before!.text.indexOf(beforeMarks[i]!), before!.text);
  }
  assert.doesNotMatch(before!.text, /2027|风险/);
  const afterMarks = ["## 2027 年", "收入 520 万元。", "支出 610 万元。", "## 风险", "汇率变化。"];
  for (let i = 0; i < afterMarks.length; i++) {
    assert.ok(after!.text.includes(afterMarks[i]!), after!.text);
    if (i > 0) assert.ok(after!.text.indexOf(afterMarks[i - 1]!) < after!.text.indexOf(afterMarks[i]!), after!.text);
  }
  assert.doesNotMatch(after!.text, /2025|2026/);

  const listMd = [
    "# Release",
    "",
    "## Install",
    "",
    "1. Stop the server.",
    "2. Copy the database.",
    "3. Run the migration.",
    "4. Start the server.",
    "5. Check the log.",
    "",
    "## Roll back",
    "",
    "Restore the copy.",
  ].join("\n");
  const listFile = await env.addNote("Release.md", listMd), listTree = parse(listMd);
  const list = listTree.roots.find(b => b.kind === "list")!;
  const step3 = placeOf(listTree, listFile, spotOf([list.children[2]!]));
  const listPacket = await env.pack(makeAsk("Is the order right?", [{ ...note(listFile), on: { to: "place", place: step3 } }]), 60_000);
  const listAround = listPacket.sources.filter(s => s.kind === "around");
  assert.equal(listAround.length, 2, JSON.stringify(listAround));
  assert.ok(listAround[0]!.text.indexOf("1. Stop") < listAround[0]!.text.indexOf("2. Copy"), listAround[0]!.text);
  assert.ok(listAround[1]!.text.indexOf("4. Start") < listAround[1]!.text.indexOf("5. Check"), listAround[1]!.text);
  assert.ok(listAround[1]!.text.indexOf("5. Check") < listAround[1]!.text.indexOf("## Roll back"), listAround[1]!.text);
});

test("a block over 200,000 characters leaves out only itself by name, not the rest of the note", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const huge = "```json\n" + "x".repeat(201_000) + "\n```";
  const md = "# T\n\nIs this right?\n\n" + huge + "\n\nEnd.";
  const file = await env.addNote("Huge.md", md), tree = parse(md);
  const para = tree.roots.find(b => tree.source(b) === "Is this right?")!;
  const code = tree.roots.find(b => b.kind === "code")!;
  const place = placeOf(tree, file, spotOf([para]));
  const packet = await env.pack(makeAsk("Check?", [{ ...note(file), on: { to: "place", place } }]), 60_000);
  assert.equal(packet.used, JSON.stringify(packet).length);
  assert.equal(packet.sources[0]?.kind, "passage");
  assert.equal(packet.sources[0]?.text, "Is this right?");
  assert.ok(packet.sources.some(s => s.kind === "headings" && s.text.includes("# T")));
  assert.ok(packet.sources.some(s => s.kind === "around" && s.text.includes("End.")));
  assert.ok(packet.omitted.some(o => o.why === "too-long" && o.address.startsWith(file + "/") && /code/i.test(o.detail)), JSON.stringify(packet.omitted));

  const codePlace = placeOf(tree, file, spotOf([code]));
  const direct = await env.pack(makeAsk("Check code?", [{ ...note(file), on: { to: "place", place: codePlace } }]), 60_000);
  assert.equal(direct.sources.length, 0);
  assert.equal(direct.omitted[0]?.why, "too-long");
});

test("a table over 200,000 characters rejoins neighbouring rows so a question on one row finds it", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const row = (i: number) => `| Item ${i} name | ${i * 7} | ${"some words ".repeat(5)} |`;
  const md = "# T\n\nAsk here.\n\n| a | b | c |\n| - | - | - |\n" + Array.from({ length: 3_200 }, (_, i) => row(i)).join("\n") + "\n\nEnd.";
  assert.ok(md.length > 200_000);
  const file = await env.addNote("BigTable.md", md), tree = parse(md);
  const table = tree.roots.find(b => b.kind === "table")!;
  const targetRow = table.children[500]!;
  const place = placeOf(tree, file, spotOf([targetRow]));
  const seen = await env.version(file);
  const packet = await env.pack(makeAsk("Is row 499 right?", [{ ...note(file), on: { to: "place", place }, seen }]), 60_000);
  assert.equal(packet.used, JSON.stringify(packet).length);
  const tableSrc = packet.sources.find(s => s.kind === "table");
  assert.ok(tableSrc, JSON.stringify(packet));
  assert.match(tableSrc.text, /\| a \| b \| c \|/);
  assert.match(tableSrc.text, /Item 499 name/);
});

test("thread replies are chosen newest first, written in time order, and name how many replies are missing", budget, async t => {
  const env = await openHarness();
  t.after(env.close);
  const task = (await env.call(createTask, { title: "Timeline" })).out.tasks[0]!;
  const root = (await env.call(createComment, { on: { item: task }, text: "Root question." })).out;
  let focal = root.comment;
  for (let i = 1; i <= 8; i++) {
    const r = (await env.call(replyTo, { thread: root.thread, text: `Reply ${i}: ${"detail ".repeat(30)}end-${i}.` })).out;
    if (i === 3) focal = r.comment;
  }
  const full = await env.pack(makeAsk("Order?", [item(focal)]), 60_000);
  const fullThread = full.sources.find(s => s.kind === "thread")!;
  assert.ok(fullThread.text.indexOf("Root question.") < fullThread.text.indexOf("Reply 1:"), fullThread.text);
  assert.ok(fullThread.text.indexOf("Reply 2:") < fullThread.text.indexOf("[focus]"), fullThread.text);
  assert.ok(fullThread.text.indexOf("[focus]") < fullThread.text.indexOf("Reply 4:"), fullThread.text);
  assert.ok(fullThread.text.indexOf("Reply 7:") < fullThread.text.indexOf("Reply 8:"), fullThread.text);

  const cut = await env.pack(makeAsk("Tight?", [item(focal)]), 1_750);
  assert.equal(cut.used, JSON.stringify(cut).length);
  const cutThread = cut.sources.find(s => s.kind === "thread")!;
  assert.match(cutThread.text, /Root question\./);
  assert.match(cutThread.text, /\[focus\]/);
  assert.match(cutThread.text, /Reply 8:/);
  assert.doesNotMatch(cutThread.text, /Reply 1:/);
  assert.ok(cutThread.text.indexOf("Root question.") < cutThread.text.indexOf("[focus]"), cutThread.text);
  assert.ok(cutThread.text.indexOf("[focus]") < cutThread.text.indexOf("Reply 8:"), cutThread.text);
  if (cutThread.text.includes("Reply 7:")) {
    assert.ok(cutThread.text.indexOf("Reply 7:") < cutThread.text.indexOf("Reply 8:"), cutThread.text);
  }
  const shown = cutThread.text.split("\n\n").length;
  const missing = 9 - shown;
  assert.ok(missing > 0);
  const omitted = cut.omitted.find(o => o.kind === "thread" && o.why === "too-long");
  assert.ok(omitted && omitted.detail.includes(`${missing} ${missing === 1 ? "reply" : "replies"} missing`), JSON.stringify(cut.omitted));

  const bigTask = (await env.call(createTask, { title: "Many replies" })).out.tasks[0]!;
  const bigRoot = (await env.call(createComment, { on: { item: bigTask }, text: "Start." })).out;
  for (let i = 0; i < 60; i++) await env.call(replyTo, { thread: bigRoot.thread, text: `Note ${i}: ${"word ".repeat(20)}` });
  const summary = await env.pack(makeAsk("Summarize?", [item(bigRoot.thread)]), 1_000);
  assert.equal(summary.used, JSON.stringify(summary).length);
  assert.ok(summary.used <= 1_000);
  const summaryShown = summary.sources[0]?.kind === "thread" ? summary.sources[0].text.split("\n\n").length : 0;
  const summaryMissing = 61 - summaryShown;
  assert.ok(summary.omitted.some(o => o.detail.includes(`${summaryMissing} replies missing`)), JSON.stringify(summary.omitted));
});

test("trashed tasks and odd addresses are omitted cleanly without leaking deleted titles", privacy, async t => {
  const env = await openHarness();
  t.after(env.close);
  const gone = (await env.call(createTask, { title: "GONETASK" })).out.tasks[0]!;
  const linked = (await env.call(createTask, { title: "LINKED", related: [gone], prerequisites: [gone] })).out.tasks[0]!;
  await env.call(deleteTask, { tasks: [gone] }, { expect: [env.orbit.me.get(tasks, gone)!.$.revision] });

  const gonePacket = await env.pack(makeAsk("?", [item(gone)]));
  assert.equal(gonePacket.sources.length, 0);
  assert.equal(gonePacket.omitted[0]?.why, "gone");
  assert.doesNotMatch(JSON.stringify(gonePacket), /GONETASK/);

  const linkedPacket = await env.pack(makeAsk("?", [item(linked)]));
  assert.ok(linkedPacket.sources.some(s => s.title === "LINKED"));
  assert.doesNotMatch(JSON.stringify(linkedPacket), /GONETASK/);

  for (const [address, expected] of [
    ["task:BAD KEY!", "gone"],
    ["decision:x", "unsupported"],
    ["project:nope", "gone"],
    ["comment:nope", "gone"],
    ["thread:nope", "gone"],
    ["message:x", "not-allowed"],
  ] as const) {
    const packet = await env.pack(makeAsk("?", [item(address as Key)]));
    assert.equal(packet.sources.length, 0, address);
    assert.equal(packet.omitted[0]?.why, expected, address);
  }
  await assert.rejects(env.pack(makeAsk("?", [item("file:" as Key)])), (e: unknown) => e instanceof Refusal && e.code === "invalid");
});

test("private task, project, binary attachment and thread on a private note never leak to another asker or another agent", privacy, async t => {
  const priv = new Set<string>(), hidden = new Set<string>();
  const env = await openHarness({ workspace: "team", shared: true, classify: k => priv.has(k) ? "private" : "shared", guard: guardFor(new Set(), hidden) });
  t.after(env.close);
  const task = (await env.call(createTask, { title: "PRIVTASK", description: "PRIVDESC" })).out.tasks[0]!;
  const { project } = (await env.call(createProject, { name: "PRIVPROJ" })).out;
  const pdf = await env.addNote("PRIVFILE.pdf", "%PDF");
  const host = await env.addNote("PRIVHOST.md", "Host body.");
  const thread = (await env.call(createComment, { on: { item: host }, text: "PRIVTHREAD" })).out.thread;
  for (const k of [task, project, pdf, host]) priv.add(k);

  for (const [label, handle, expectOwnPrivate] of [
    ["task", item(task), true],
    ["project", item(project), true],
    ["pdf", note(pdf), false],
    ["thread on private note", item(thread), true],
  ] as const) {
    const bob = await env.pack(makeAsk("?", [handle], { asker: "bob", toPerson: "me" }));
    assert.equal(bob.sources.length, 0, label);
    assert.equal(bob.omitted[0]?.why, "not-allowed", label);
    assert.equal(bob.omitted[0]?.title, null, label);
    assert.doesNotMatch(JSON.stringify(bob), /PRIV/, label);

    const mine = await env.pack(makeAsk("?", [handle]));
    assert.equal(mine.hasPrivate, expectOwnPrivate, label);
    if (label === "pdf") {
      assert.equal(mine.sources.length, 0);
      assert.equal(mine.omitted[0]?.why, "unsupported");
      assert.equal(mine.omitted[0]?.title, null);
      assert.doesNotMatch(JSON.stringify(mine), /PRIVFILE/);
    } else {
      assert.ok(mine.sources.length > 0 && mine.sources.every(s => s.private), label);
    }
  }

  const otherAgent = env.orbit.as({ person: "me", agent: { id: "other" } }, "agent");
  const wrongAgent = await env.pack(makeAsk("?", [item(task)]), 8_000, otherAgent);
  assert.equal(wrongAgent.sources.length, 0);
  assert.equal(wrongAgent.omitted[0]?.why, "not-allowed");
  assert.doesNotMatch(JSON.stringify(wrongAgent), /PRIV/);

  const wrongPerson = env.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent");
  const wrongSpeaker = await env.pack(makeAsk("?", [item(task)]), 8_000, wrongPerson);
  assert.equal(wrongSpeaker.sources.length, 0);
  assert.equal(wrongSpeaker.omitted[0]?.why, "not-allowed");
  assert.doesNotMatch(JSON.stringify(wrongSpeaker), /PRIV/);

  hidden.add(host);
  const privacyFlags = (await env.world.finish(env.bot.call(recordPrivacy, { keys: [host, "file:missing"] }))).out;
  assert.deepEqual(privacyFlags, [null, null]);
  const hiddenHostThread = await env.pack(makeAsk("?", [item(thread)]));
  assert.equal(hiddenHostThread.sources.length, 0);
  assert.doesNotMatch(JSON.stringify(hiddenHostThread), /PRIV/);
});
