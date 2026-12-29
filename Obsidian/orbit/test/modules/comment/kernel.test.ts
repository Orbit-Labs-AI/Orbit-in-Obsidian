import assert from "node:assert/strict";
import test from "node:test";
import {
  commentModule, commentOf, comments, commentWindowDialog, createComment, deleteComment, deleteThread,
  deleted as commentDeletedEvent, listWordings, openNew, openThread, reactTo, reopenThread, replyTo, resolveThread, restoreComment,
  restoreThread, restored as commentRestoredEvent, threadOf, threads, visibleComment, visibleThread,
  type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { inboxModule, listWaiting, updateEntries } from "../../../src/contracts/inbox.ts";
import { createCommentModule, default as defaultCommentModule, type CommentOptions, type CommentWindow } from "../../../src/modules/comment/index.ts";
import { linesOf, readable, readThread, standingOf, type CommentRead } from "../../../src/modules/comment/rules.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { agentEntry, contract, implement, key, operation, questions, resolveConflict, shape, undo, writes, type Act, type AgentEntry, type By, type Key, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { Order, stampOf } from "../../../src/kernel/store/seen.ts";
import { modules as registered } from "../../../src/modules/index.ts";
import { Table } from "../../../src/kernel/store/table.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";

const NOTE_A: Key<"file"> = "file:k7m2q9xd4p";
const NOTE_B: Key<"file"> = "file:p9x4m2q7kd";
const PRIVATE_NOTE: Key<"file"> = "file:secret9999";
const UNRESOLVED_NOTE: Key<"file"> = "file:pending001";
const owners = registered.filter(m => ["task", "project", "detail", "editor"].includes(m.of.id));
const AGENT: By = { person: "gh-ann", agent: { id: "alphaino" } };

const defaultPrivacy = (target: Key) =>
  target === PRIVATE_NOTE ? "private" as const : target === UNRESOLVED_NOTE ? "unknown" as const : "shared" as const;

class CommentDevice extends BaseDevice {
  override setup() {
    return {
      ...super.setup(),
      workspace: { kind: this.person === "me" ? "solo" as const : "team" as const, name: "Harbour" },
    };
  }
}

interface StartOptions {
  readonly carrier?: ReturnType<typeof carrier>;
  readonly moduleOptions?: CommentOptions | ((index: number) => CommentOptions);
  readonly useDefault?: boolean | ((index: number) => boolean);
  readonly extraModules?: readonly Module[];
}

async function start(people: readonly string[], options: StartOptions = {}) {
  const world = new World(11);
  const hub = new Hub(world);
  const all = await Promise.all(people.map(async (person, index) => {
    const useDefault = typeof options.useDefault === "function" ? options.useDefault(index) : Boolean(options.useDefault);
    const modOpts = typeof options.moduleOptions === "function" ? options.moduleOptions(index) : options.moduleOptions;
    const commentMod: Module = {
      of: registered.find(m => m.of.id === commentModule.id)!.of,
      load: async () => ({
        default: useDefault
          ? defaultCommentModule
          : createCommentModule({ privacy: defaultPrivacy, ...!modOpts?.privacy && { currentPrivacy: defaultPrivacy }, ...modOpts }),
      }),
    };
    const modules = [...registered.filter(m => m.of.id === "access"), commentMod, ...(options.extraModules ?? [])];
    const device = new CommentDevice(world, modules, person, options.carrier ? { carrier: options.carrier } : {});
    const open = async () => {
      await device.open();
      for (const mod of modules) await world.finish(device.orbit.part(mod.of.id).start());
    };
    await open();
    const call = <I, O>(operation: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
      world.finish(device.orbit.me.call(operation, input, callOptions));
    const as = (by: By) => <I, O>(operation: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
      world.finish(device.orbit.as(by, "agent").call(operation, input, callOptions));
    return {
      device,
      open,
      call,
      as,
      thread: (key: ThreadKey) => device.orbit.me.get(threads, key),
      comment: (key: CommentKey) => device.orbit.me.get(comments, key),
      allThreads: () => [...device.orbit.me.all(threads)],
      allComments: () => [...device.orbit.me.all(comments)],
    };
  }));
  const meet = async () => {
    for (let round = 0; round < 2; round++) {
      for (const { device } of all) {
        await world.finish(hub.meet(device, "git"));
        await world.run();
      }
    }
  };
  return { world, hub, all, meet, one: all[0]!, two: all[1]! };
}

const refused = (code: string) => (error: unknown) => {
  assert.ok(error instanceof Error && "code" in error);
  assert.equal((error as { code: string }).code, code);
  return true;
};

const committedActs = (device: CommentDevice) =>
  device.disk.names()
    .flatMap(name => String(device.disk.peek(name)).split("\n"))
    .filter(line => line.includes('"op"'))
    .map(line => JSON.parse(line) as {
      act: string;
      at: string;
      by: By;
      op: string;
      do: readonly { in: string; id: string; set: Record<string, unknown> }[];
    });

test("whole-note comment lifecycle persists across restart with real kernel stamps and exact Markdown", { tags: ["comment.reply", "comment.authorship"] }, async () => {
  const { one } = await start(["me"]);
  const sendingKey = "sending-root-1";
  const markdown = "Check *every* line:\n\n- [ ] fee\n- `40 crowns`";
  const created = await one.call(
    createComment,
    { on: { item: NOTE_A }, text: markdown, comment: commentOf(sendingKey) },
    { key: sendingKey },
  );
  assert.equal(created.out.comment, commentOf(sendingKey));
  assert.equal(created.out.thread, threadOf(created.out.comment));
  const initialThread = one.thread(created.out.thread)!;
  assert.equal(initialThread.on, NOTE_A);
  assert.equal(initialThread.anchors.length, 0);
  assert.equal(initialThread.last, created.out.comment);
  assert.equal(initialThread.resolved, null);
  assert.equal(initialThread.$.made.by?.person, "me");
  assert.ok(Date.parse(initialThread.$.made.at ?? "") > 0);

  const firstReply = await one.call(
    replyTo,
    { thread: created.out.thread, after: created.out.comment, text: "First reply." },
  );
  const secondReply = await one.call(
    replyTo,
    { thread: created.out.thread, after: firstReply.out.comment, text: "Second reply." },
  );
  await assert.rejects(one.call(resolveThread, { thread: created.out.thread }), refused("unseen"));
  await one.call(resolveThread, { thread: created.out.thread }, { expect: one.thread(created.out.thread)!.$.revision });
  assert.equal(one.thread(created.out.thread)!.resolved, true);
  assert.deepEqual(standingOf(one.thread(created.out.thread)!), { is: "resolved" });

  await one.call(reopenThread, { thread: created.out.thread });
  assert.equal(one.thread(created.out.thread)!.resolved, null);
  assert.deepEqual(standingOf(one.thread(created.out.thread)!), { is: "open" });

  await one.device.close();
  await one.open();

  const reloadedThread = one.thread(created.out.thread)!;
  assert.equal(reloadedThread.on, NOTE_A);
  assert.equal(reloadedThread.anchors.length, 0);
  assert.equal(reloadedThread.resolved, null);
  assert.equal(reloadedThread.last, secondReply.out.comment);
  assert.deepEqual(
    one.allComments().map(row => [row.comment, row.thread, row.after, row.said.text, row.$.made.by?.person]),
    [
      [created.out.comment, created.out.thread, null, markdown, "me"],
      [firstReply.out.comment, created.out.thread, created.out.comment, "First reply.", "me"],
      [secondReply.out.comment, created.out.thread, firstReply.out.comment, "Second reply.", "me"],
    ],
  );

  const acts = committedActs(one.device);
  assert.deepEqual(
    acts.map(line => [line.op, line.do.map(change => change.in)]),
    [
      ["comment.create", ["comment.threads", "comment.comments"]],
      ["comment.reply", ["comment.comments", "comment.threads"]],
      ["comment.reply", ["comment.comments", "comment.threads"]],
      ["comment.resolve", ["comment.threads"]],
      ["comment.reopen", ["comment.threads"]],
    ],
  );
  assert.equal(acts[0]!.act, created.act);
  assert.equal(acts[0]!.by.person, "me");
  assert.equal(acts[0]!.do[0]!.set["on"], NOTE_A);
  assert.deepEqual(acts[0]!.do[1]!.set["said"], { text: markdown, names: [] });
  assert.equal(acts[3]!.do[0]!.set["resolved"], true);
  assert.equal(acts[4]!.do[0]!.set["resolved"], null);
  assert.equal(one.device.disk.names().some(name => name.endsWith(".md")), false);
});

test("duplicate clicks and crash retries produce one record while key reuse with different text or note is refused", async () => {
  const { one } = await start(["me"]);
  const key = "sending-2";
  const input = { on: { item: NOTE_A }, text: "Order the labels first", comment: commentOf(key) };
  const [first, duplicate] = await Promise.all([
    one.call(createComment, input, { key }),
    one.call(createComment, input, { key }),
  ]);
  assert.deepEqual(duplicate.out, first.out);

  one.device.cut("killed");
  await one.open();

  assert.deepEqual((await one.call(createComment, input, { key })).out, first.out);
  assert.deepEqual((await one.call(createComment, input)).out, first.out);
  await assert.rejects(one.call(createComment, { ...input, text: "Other words" }), refused("taken"));
  await assert.rejects(one.call(createComment, { ...input, text: "Other words" }, { key }), refused("reused"));
  await assert.rejects(one.call(createComment, { ...input, on: { item: NOTE_B } }), refused("taken"));
  await assert.rejects(one.call(createComment, { ...input, on: { item: NOTE_B } }, { key }), refused("reused"));
  await assert.rejects(one.call(createComment, { ...input, on: { item: NOTE_B } }, { key: "different-send-key" }), refused("taken"));
  assert.equal(one.allComments().length, 1);
  assert.equal(one.allThreads().length, 1);
  assert.equal(one.thread(first.out.thread)!.on, NOTE_A);

  const replyKey = "sending-reply-2";
  const replyInput = { thread: first.out.thread, text: "Done", comment: commentOf(replyKey) };
  const reply = await one.call(replyTo, replyInput, { key: replyKey, expect: one.thread(first.out.thread)!.$.revision });
  assert.deepEqual((await one.call(replyTo, replyInput, { key: replyKey, expect: one.thread(first.out.thread)!.$.revision })).out, reply.out);
  assert.deepEqual((await one.call(replyTo, replyInput, { expect: one.thread(first.out.thread)!.$.revision })).out, reply.out);
  await assert.rejects(
    one.call(replyTo, { ...replyInput, text: "Changed reply" }, { expect: one.thread(first.out.thread)!.$.revision }),
    refused("taken"),
  );
  await assert.rejects(
    one.call(replyTo, { ...replyInput, text: "Changed reply" }, { key: replyKey, expect: one.thread(first.out.thread)!.$.revision }),
    refused("reused"),
  );
  assert.equal(one.allComments().length, 2);
});

test("selection and passage inputs refuse instead of widening to whole note, and raw file paths are rejected", { tags: ["comment.follow-note"] }, async () => {
  const { one } = await start(["me"]);
  await assert.rejects(
    one.call(createComment, { on: { selection: "selection:a1" }, text: "Selected passage" }),
    refused("off"),
  );
  await assert.rejects(
    one.call(createComment, { on: { passages: [{ at: "p:0/0:5", since: "v1" }] }, text: "Anchored passage" }),
    refused("off"),
  );
  await assert.rejects(
    one.call(createComment, { on: { item: "Notes/Harbour.md" as Key }, text: "Path key" }),
    refused("invalid"),
  );
  await assert.rejects(
    one.call(createComment, { on: { item: "file:Notes/Harbour.md" as Key }, text: "Path inside file key" }),
    refused("invalid"),
  );
  await assert.rejects(
    one.call(createComment, { on: { item: NOTE_A }, text: "   \n\t  " }),
    refused("empty"),
  );
  await assert.rejects(
    one.call(createComment, { on: { item: NOTE_A }, text: "🐋 hi", names: [{ from: 1, to: 3, target: null }] }),
    refused("invalid"),
  );
  assert.equal(one.allThreads().length, 0);
  assert.equal(one.allComments().length, 0);
});

test("private roots, receipts, replies and state changes survive a restart without a shared word, key or act", { tags: ["comment.write", "comment.reply", "comment.resolve", "comment.send-once"] }, async () => {
  const { one } = await start(["me"]);
  const common = await one.call(createComment, { on: { item: NOTE_A }, text: "Shared plans" });
  const { disk } = one.device;
  const log = (prefix: string) => disk.names(prefix).map(file => disk.peek(file)).join("");
  const before = log("log/");
  assert.ok(before.includes("Shared plans"));
  const input = { on: { item: PRIVATE_NOTE }, text: "私密日程 🌊", comment: commentOf("private-root") };
  const { out: root, act } = await one.call(createComment, input, { key: "private-root" });
  const { thread } = root;
  const first = await one.call(replyTo, { thread, after: root.comment, text: "Only on this device" });
  const current = () => ({ expect: one.thread(thread)!.$.revision });
  const done = await one.call(resolveThread, { thread }, current());
  assert.equal(one.thread(thread)?.resolved, true);
  await one.call(undo, { act: done.act! }, current());
  assert.equal(one.thread(thread)?.resolved, null);
  await one.call(resolveThread, { thread }, current());
  await one.call(reopenThread, { thread });
  assert.equal(one.thread(thread)?.resolved, null);
  await one.call(resolveThread, { thread }, current());
  const reply = { thread, after: first.out.comment, text: "Private follow-up", comment: commentOf("private-reply") };
  const sent = await one.call(replyTo, reply);
  assert.equal(one.thread(thread)?.resolved, null);
  assert.equal((await one.call(replyTo, reply)).out.comment, sent.out.comment);
  await assert.rejects(one.call(replyTo, { ...reply, text: "Different" }), refused("taken"));
  const another = await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Another private thread" });
  one.device.cut("killed");
  await one.open();
  const retry = await one.call(createComment, input, { key: "private-root" });
  assert.equal(retry.act, act);
  assert.ok(retry.again);
  assert.equal(one.thread(thread)?.$.private, true);
  assert.equal(one.thread(another.out.thread)?.$.private, true);
  assert.equal(one.thread(thread)?.last, sent.out.comment);
  assert.equal(one.comment(sent.out.comment)?.after, first.out.comment);
  assert.equal(one.comment(root.comment)?.said.text, input.text);
  assert.deepEqual(one.allComments().filter(row => row.$.private).map(row => row.said.text).sort(), [input.text, "Only on this device", reply.text, "Another private thread"].sort());
  const { me } = one.device.orbit;
  assert.deepEqual([...me.all(threads, "shared")].map(row => row.thread), [common.out.thread]);
  assert.deepEqual([...me.all(comments, "shared")].map(row => row.comment), [common.out.comment]);
  assert.equal(log("log/"), before);
  for (const token of [PRIVATE_NOTE, input.text, reply.text, thread, root.comment, sent.out.comment, done.act!]) assert.ok(log("private/log/").includes(token));
});

test("a shared answer sees neither private discussion keys nor words, including on direct lookup and in a live list", { tags: ["comment.agent-read", "comment.task-copy"] }, async t => {
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry], reads: [threads, comments] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  const { one, world } = await start(["me"], { extraModules: [client, ...owners] });
  const { orbit } = one.device, { me } = orbit;
  const item = (await one.call(createTask, { title: "Harbour" })).out.tasks[0]!;
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await one.device.close(); });
  const first = (await one.call(createComment, { on: { item }, text: "Harbour fees" })).out;
  const secret = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Private journal" }, { key: "personal-note" })).out;
  const second = (await one.call(replyTo, { thread: first.thread, text: "Due today" })).out;
  const copy = readable(one.allComments().map(row => ({ name: "Ada", day: row.$.made.at!, text: row.said.text, private: row.$.private })));
  assert.ok(copy.includes("Harbour fees") && copy.includes("Due today"));
  assert.ok(!copy.includes("Private journal"));
  const open = (at?: Key) => entry.open({
    from: me, agent: { id: "reader" }, signal: stop.signal, bounds: () => ({ yes: true }), ...at ? { answer: { at } } : {},
  });
  for (const at of [undefined, first.thread, first.comment, item]) {
    const run = open(at), view = orbit.stay(run, stop.signal);
    assert.deepEqual([...view.all(threads)].map(row => row.thread), [first.thread]);
    assert.deepEqual([...view.all(comments)].map(row => row.comment).sort(), [first.comment, second.comment].sort());
    assert.equal(view.fate(comments, secret.comment), "unknown");
    assert.equal(entry.get(run, comments, secret.comment)?.said.text, undefined);
    assert.equal(entry.get(run, threads, secret.thread)?.on, undefined);
    assert.equal(entry.get(run, comments, first.comment)?.said.text, "Harbour fees");
    const visible: string[][] = [];
    const unwatch = view.live(comments, {}, rows => { visible.push(rows.map(row => row.said.text).sort()); });
    await world.finish(orbit.still());
    unwatch();
    assert.deepEqual(visible, [["Due today", "Harbour fees"]]);
    assert.equal((await world.finish(run.became(createComment, "personal-note"))).is, "never");
    assert.equal(entry.drew(run), false);
  }
  const local = open(secret.thread);
  assert.equal(entry.get(local, comments, secret.comment)?.said.text, "Private journal");
  assert.equal(entry.drew(local), true);
});

test("a private agent reply stands in the inbox as private and its mark stays out of the common log", { tags: ["comment.reply", "inbox.comment-relevance"] }, async t => {
  const inbox: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry], reads: [threads, comments] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => { entry = context.use(agentEntry); return {}; }) }) };
  let moved = false;
  const { one, world } = await start(["me"], { extraModules: [inbox, client], moduleOptions: {
    privacy: on => on === PRIVATE_NOTE || moved && on === NOTE_B ? "private" : "shared",
    nameOf: on => on === NOTE_A ? "Harbour" : "Private diary",
  } });
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await one.device.close(); });
  const writer = one.as({ person: "me", agent: { id: "writer" } });
  const made = new Map<Key, { readonly thread: ThreadKey; readonly reply: CommentKey }>();
  for (const item of [PRIVATE_NOTE, NOTE_B, NOTE_A]) {
    const { out: { thread } } = await one.call(createComment, { on: { item }, text: "Please check" });
    const text = item === NOTE_A ? "Common answer" : item === NOTE_B ? "Moved note answer" : "Personal answer";
    const { out: { comment: reply } } = await writer(replyTo, { thread, text });
    made.set(item, { thread, reply });
  }
  moved = true;
  const { disk } = one.device;
  const log = (prefix: string) => disk.names(prefix).map(file => disk.peek(file)).join("");
  const list = async () => (await one.call(listWaiting, { of: "waiting" })).out.entries;
  const entries = await list();
  assert.deepEqual(
    entries.map(({ title, where, private: isPrivate }) => [title, where, isPrivate]).sort(),
    [["Common answer", "Harbour", false], ["Personal answer", "Private diary", true]],
  );
  const sharedEntries = entries.filter(row => !row.private);
  const privateEntries = entries.filter(row => row.private);
  await one.call(updateEntries, { entries: sharedEntries.map(({ entry, round }) => ({ entry, round })), set: { read: true } }, { press: one.device.orbit.press() });
  const sharedAfterPublicMark = log("log/");
  await one.call(updateEntries, { entries: privateEntries.map(({ entry, round }) => ({ entry, round })), set: { read: true }, private: true }, { press: one.device.orbit.press() });
  assert.equal(log("log/"), sharedAfterPublicMark);
  const priv = made.get(PRIVATE_NOTE)!;
  for (const token of [PRIVATE_NOTE, priv.thread, priv.reply, "Personal answer", "Private diary"]) {
    assert.ok(!log("log/").includes(token), "common log must not contain " + token);
  }
  assert.ok(log("private/log/").includes(priv.reply));
  assert.deepEqual((await list()).map(row => row.read), [true, true]);
  const sharedRun = entry.open({ from: one.device.orbit.me, agent: { id: "reader" }, signal: stop.signal, bounds: () => ({ yes: true }), answer: { at: NOTE_A } });
  const sharedSeen = (await world.finish(sharedRun.call(listWaiting, { of: "waiting" }))).out.entries;
  assert.deepEqual(sharedSeen.map(({ title, where, private: isPrivate }) => [title, where, isPrivate]), [["Common answer", "Harbour", false]]);
  assert.equal(entry.drew(sharedRun), false);
  assert.equal(one.allComments().length, 6);
});

test("private comment and thread deletion, restoration and undo stay in their own log after restart", { tags: ["comment.delete"] }, async () => {
  const { one } = await start(["me"]);
  const { disk } = one.device;
  const log = (folder: string) => disk.names(folder).map(path => disk.peek(path)).join("");
  const common = await one.call(createComment, { on: { item: NOTE_A }, text: "Shared" });
  const before = log("log/");
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "私密的话" });
  const removed = await hide(one, thread, comment);
  await restart(one);
  assert.equal(one.comment(comment), undefined);
  await one.call(undo, { act: removed.act! });
  assert.equal(one.comment(comment)?.said.text, "私密的话");
  const deleted = await hide(one, thread, comment);
  const hidden = await hideThread(one, thread);
  await restart(one);
  const restored = await bringBack(one, comment);
  assert.ok(viewOf(one, thread).deletedThread);
  const shown = await bringBackThread(one, thread);
  assert.equal(viewOf(one, thread).visible[0]?.said.text, "私密的话");
  assert.equal(log("log/"), before);
  const privateLog = log("private/log/");
  for (const act of [removed, deleted, hidden, restored, shown]) assert.ok(privateLog.includes(act.act!));
  await hideThread(one, common.out.thread);
  assert.ok(viewOf(one, common.out.thread).deletedThread);
  assert.equal(log("private/log/"), privateLog);
  for (const token of ["私密的话", comment, thread]) assert.ok(!log("log/").includes(token));
});

test("neither a receipt nor an undo can cross a change of visibility in either direction", { tags: ["comment.send-once", "comment.resolve"] }, async () => {
  for (const initial of ["private", "shared"] as const) {
    let scope: "private" | "shared" = initial;
    const { one } = await start(["me"], { moduleOptions: { privacy: () => scope } });
    const input = { on: { item: NOTE_A }, text: "Keep these words", comment: commentOf("first") };
    const { out: { thread } } = await one.call(createComment, input);
    const closed = await one.call(resolveThread, { thread }, { expect: one.thread(thread)!.$.revision });
    const before = committedActs(one.device).map(line => line.act);
    scope = initial === "shared" ? "private" : "shared";
    await assert.rejects(one.call(createComment, input), refused("private"));
    await assert.rejects(one.call(replyTo, { thread, text: "Do not cross" }), refused("private"));
    await assert.rejects(one.call(reopenThread, { thread }), refused("private"));
    await assert.rejects(one.call(undo, { act: closed.act! }), refused("private"));
    if (initial === "private") {
      await assert.rejects(hide(one, thread, input.comment), refused("private"));
      await assert.rejects(hideThread(one, thread), refused("private"));
    }
    assert.deepEqual(committedActs(one.device).map(line => line.act), before);
    assert.equal(one.comment(input.comment)?.said.text, input.text);
    assert.equal(one.thread(thread)?.resolved, true);
    scope = initial;
    await one.call(reopenThread, { thread });
    assert.equal(one.thread(thread)?.resolved, null);
    const removed = await hide(one, thread, input.comment);
    const hidden = await hideThread(one, thread);
    scope = initial === "shared" ? "private" : "shared";
    if (initial === "shared") {
      await bringBack(one, input.comment);
      await bringBackThread(one, thread);
      assert.equal(viewOf(one, thread).visible[0]?.said.text, input.text);
      continue;
    }
    await assert.rejects(bringBack(one, input.comment), refused("private"));
    await assert.rejects(bringBackThread(one, thread), refused("private"));
    await assert.rejects(one.call(undo, { act: removed.act! }), refused("private"));
    await assert.rejects(one.call(undo, { act: hidden.act! }), refused("private"));
  }
});

test("a private-page lookup cannot authorize an earlier shared deletion once the live answer becomes unknown", { tags: ["comment.delete"] }, async () => {
  let moved = false;
  const { one } = await start(["me"], { moduleOptions: {
    privacy: () => moved ? "private" : "shared",
    currentPrivacy: () => moved ? "unknown" : "shared",
  } });
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Original" });
  moved = true;
  await assert.rejects(hide(one, thread, comment), refused("private"));
  await assert.rejects(hideThread(one, thread), refused("private"));
  assert.equal(viewOf(one, thread).visible[0]?.said.text, "Original");
});

test("unresolved targets and the default unclassified module fail closed without writing", async () => {
  const { one } = await start(["me"]);
  await assert.rejects(
    one.call(createComment, { on: { item: UNRESOLVED_NOTE }, text: "Unresolved note remark" }),
    refused("private"),
  );
  assert.equal(one.allThreads().length, 0);
  assert.equal(one.allComments().length, 0);

  const unclassified = await start(["me"], { useDefault: true });
  await assert.rejects(
    unclassified.one.call(createComment, { on: { item: NOTE_A }, text: "Must not default into shared log" }),
    refused("private"),
  );
  assert.equal(unclassified.one.allThreads().length, 0);
});

test("a reply is refused without a trace once its note is private or can't be classified", { tags: ["comment.reply"] }, async () => {
  for (const now of ["private", "unknown"] as const) {
    let privacy: "shared" | "private" | "unknown" = "shared";
    const { one } = await start(["me"], { moduleOptions: { privacy: () => privacy } });
    const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Written while shared" });
    privacy = now;
    await assert.rejects(one.call(replyTo, { thread, text: "Only for this device" }), refused("private"));
    await one.device.close();
    await one.open();
    assert.deepEqual(one.allComments().map(row => row.said.text), ["Written while shared"]);
    assert.deepEqual(committedActs(one.device).map(line => line.op), ["comment.create"]);
  }
});

test("reply, resolve, reopen and retries recheck thread privacy on private, unknown and unclassified scopes without writing or syncing", { tags: ["comment.reply"] }, async () => {
  for (const now of ["private", "unknown"] as const) {
    let scope: "shared" | "private" | "unknown" = "shared";
    const checked: Key[] = [];
    const { one, two, meet } = await start(["gh-ann", "gh-bo"], {
      moduleOptions: index => index === 0
        ? { privacy: target => { checked.push(target); return scope; } }
        : { privacy: () => "shared" },
    });
    const openRoot = await one.call(createComment, { on: { item: NOTE_A }, text: "Open root", comment: commentOf("open-root") }, { key: "open-root" });
    const closedRoot = await one.call(createComment, { on: { item: NOTE_A }, text: "Closed root", comment: commentOf("closed-root") }, { key: "closed-root" });
    const priorReply = await one.call(replyTo, { thread: openRoot.out.thread, text: "Earlier reply", comment: commentOf("prior-reply") }, { key: "prior-reply" });
    await one.call(resolveThread, { thread: closedRoot.out.thread }, { expect: one.thread(closedRoot.out.thread)!.$.revision });
    await meet();

    scope = now;
    checked.length = 0;
    const opsBefore = committedActs(one.device).map(line => line.op);

    if (now === "unknown") {
      for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(one.call(createComment, { on: { item: NOTE_A }, text: "Secret root", comment: commentOf("sec-root") }, { key: "sec-root" }), refused("private"));
      }
    }
    await assert.rejects(one.call(createComment, { on: { item: NOTE_A }, text: "Open root", comment: openRoot.out.comment }), refused("private"));
    await assert.rejects(
      one.call(replyTo, { thread: openRoot.out.thread, text: "Secret reply", comment: commentOf("sec-reply") }, { key: "sec-reply", expect: one.thread(openRoot.out.thread)!.$.revision }),
      refused("private"),
    );
    await assert.rejects(
      one.call(replyTo, { thread: openRoot.out.thread, text: "Secret reply", comment: commentOf("sec-reply") }, { key: "sec-reply", expect: one.thread(openRoot.out.thread)!.$.revision }),
      refused("private"),
    );
    await assert.rejects(
      one.call(replyTo, { thread: openRoot.out.thread, text: "Earlier reply", comment: priorReply.out.comment }),
      refused("private"),
    );
    await assert.rejects(
      one.call(replyTo, { thread: openRoot.out.thread, text: "Earlier reply", comment: priorReply.out.comment }, { key: "distinct-retry-key" }),
      refused("private"),
    );
    await assert.rejects(
      one.call(resolveThread, { thread: openRoot.out.thread }, { expect: one.thread(openRoot.out.thread)!.$.revision }),
      refused("private"),
    );
    await assert.rejects(
      one.call(resolveThread, { thread: openRoot.out.thread }),
      refused("private"),
    );
    await assert.rejects(
      one.call(reopenThread, { thread: closedRoot.out.thread }, { expect: one.thread(closedRoot.out.thread)!.$.revision }),
      refused("private"),
    );
    await assert.rejects(
      one.call(reopenThread, { thread: closedRoot.out.thread }),
      refused("private"),
    );

    assert.equal(checked.length, now === "unknown" ? 11 : 9);
    assert.ok(checked.every(target => target === NOTE_A));
    one.device.cut("killed");
    await one.open();
    await meet();
    assert.deepEqual(committedActs(one.device).map(line => line.op), opsBefore);
    assert.equal(one.thread(openRoot.out.thread)!.resolved, null);
    assert.equal(one.thread(closedRoot.out.thread)!.resolved, true);
    assert.deepEqual(two.allComments().map(row => row.said.text).sort(), ["Closed root", "Earlier reply", "Open root"]);
    assert.equal(two.thread(openRoot.out.thread)!.resolved, null);
    assert.equal(two.thread(closedRoot.out.thread)!.resolved, true);
  }

  const mixed = await start(["gh-ann", "gh-bo"], { useDefault: index => index === 1 });
  const shared = await mixed.one.call(createComment, { on: { item: NOTE_A }, text: "Shared from peer" });
  await mixed.meet();
  await assert.rejects(mixed.two.call(replyTo, { thread: shared.out.thread, text: "Unclassified reply" }), refused("private"));
  await assert.rejects(mixed.two.call(resolveThread, { thread: shared.out.thread }, { expect: mixed.two.thread(shared.out.thread)!.$.revision }), refused("private"));
  await assert.rejects(mixed.two.call(reopenThread, { thread: shared.out.thread }), refused("private"));
  assert.deepEqual(committedActs(mixed.two.device).map(line => [line.op, line.by.person]), [["comment.create", "gh-ann"]]);
});

test("a known destination takes a reply during partial arrival, but resolution still needs a complete thread", { tags: ["comment.reply", "comment.resolve"] }, async () => {
  const { one, two, all, world, meet } = await start(["gh-ann", "gh-bo", "gh-cy"]);
  const third = all[2]!;
  const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Seen by all" });
  await meet();
  await one.call(replyTo, { thread, text: "Arriving last" });
  const sent = one.device.disk.names("log/");
  for (const file of sent) two.device.disk.put(file, one.device.disk.peek(file)!);
  await world.run();
  await two.call(replyTo, { thread, text: "Already delivered" });
  for (const file of two.device.disk.names("log/")) if (!sent.includes(file)) third.device.disk.put(file, two.device.disk.peek(file)!);
  await world.run();
  assert.ok(third.thread(thread)?.$.open.some(issue => issue.is === "incomplete"));
  await third.call(replyTo, { thread, text: "While waiting" });
  await third.call(reopenThread, { thread });
  await assert.rejects(third.call(resolveThread, { thread }, { expect: third.thread(thread)!.$.revision }), refused("incomplete"));
  await meet();
  assert.deepEqual(third.allComments().map(row => row.said.text).sort(), ["Already delivered", "Arriving last", "Seen by all", "While waiting"]);
});

test("disputed thread destinations and target changes during async privacy lookup refuse without writing", { tags: ["comment.reply"] }, async () => {
  let holdPrivacy: Promise<"shared"> | undefined;
  let releasePrivacy: ((value: "shared") => void) | undefined;
  let enteredPrivacy: (() => void) | undefined;
  const privacyEntered = new Promise<void>(resolve => { enteredPrivacy = resolve; });
  const { one, two, hub, world } = await start(["me", "me"], {
    moduleOptions: index => index === 0
      ? {
          privacy: async (target, eye) => {
            if (holdPrivacy) {
              const gate = holdPrivacy;
              holdPrivacy = undefined;
              enteredPrivacy?.();
              return gate;
            }
            return defaultPrivacy(target);
          },
        }
      : { privacy: defaultPrivacy },
  });
  const conflictId = commentOf("disputed-on-write");
  const created = await one.call(createComment, { on: { item: NOTE_A }, text: "Shared words", comment: conflictId }, { key: "disputed-on-write" });
  await two.call(createComment, { on: { item: NOTE_B }, text: "Shared words", comment: conflictId }, { key: "disputed-on-write" });

  holdPrivacy = new Promise<"shared">(resolve => { releasePrivacy = resolve; });
  const raced = one.device.orbit.me.call(replyTo, { thread: created.out.thread, text: "Raced reply" });
  await privacyEntered;
  await hub.meet(two.device, "git");
  await hub.meet(one.device, "git");
  await world.run(world.now + 100);
  releasePrivacy!("shared");
  await assert.rejects(world.finish(raced), refused("private"));

  assert.equal(one.thread(created.out.thread)!.$.open.some(item => item.is === "other-value" && item.field === "on"), true);
  await assert.rejects(one.call(replyTo, { thread: created.out.thread, text: "After dispute" }), refused("private"));
  await assert.rejects(
    one.call(resolveThread, { thread: created.out.thread }, { expect: one.thread(created.out.thread)!.$.revision }),
    refused("private"),
  );
  await assert.rejects(one.call(reopenThread, { thread: created.out.thread }), refused("private"));
  assert.equal(one.allComments().length, 1);
});

test("receipts refuse disputed destinations or wordings, root-as-reply, reply-as-root, dead threads and changed reply parents", { tags: ["comment.reply"] }, async () => {
  const { one, two, meet } = await start(["me", "me"]);
  const offlineKey = "offline-two-notes";
  const offlineComment = commentOf(offlineKey);
  await one.call(createComment, { on: { item: NOTE_A }, text: "Same words", comment: offlineComment }, { key: offlineKey });
  await two.call(createComment, { on: { item: NOTE_B }, text: "Same words", comment: offlineComment }, { key: offlineKey });
  await meet();
  for (const who of [one, two]) {
    for (const item of [NOTE_A, NOTE_B]) {
      await assert.rejects(who.call(createComment, { on: { item }, text: "Same words", comment: offlineComment }), refused("taken"));
      await assert.rejects(who.call(createComment, { on: { item }, text: "Same words", comment: offlineComment }, { key: "fresh-dispute-key" }), refused("taken"));
    }
  }
  assert.equal(one.thread(threadOf(offlineComment))!.$.open.some(item => item.is === "other-value" && item.field === "on"), true);

  const keyedRoot = await one.call(createComment, { on: { item: NOTE_A }, text: "OK", comment: commentOf("orig-root") }, { key: "orig-root" });
  const unkeyedRoot = await one.call(createComment, { on: { item: NOTE_A }, text: "Auto root" });
  const firstReply = await one.call(replyTo, { thread: keyedRoot.out.thread, after: keyedRoot.out.comment, text: "Child reply", comment: commentOf("child-reply") }, { key: "child-reply" });
  const secondReply = await one.call(replyTo, { thread: keyedRoot.out.thread, text: "Sibling reply", comment: commentOf("sibling-reply") }, { key: "sibling-reply" });
  await one.device.close();
  await one.open();

  const actsBefore = committedActs(one.device).length;
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, text: "OK", comment: keyedRoot.out.comment }), refused("taken"));
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, text: "OK", comment: keyedRoot.out.comment }, { key: "distinct-key" }), refused("taken"));
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, text: "OK", comment: keyedRoot.out.comment }, { key: "orig-root" }), refused("reused"));
  await assert.rejects(one.call(replyTo, { thread: unkeyedRoot.out.thread, text: "Auto root", comment: unkeyedRoot.out.comment }), refused("taken"));
  await assert.rejects(one.call(createComment, { on: { item: NOTE_A }, text: "Child reply", comment: firstReply.out.comment }), refused("taken"));

  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, text: "Child reply", comment: firstReply.out.comment }), refused("taken"));
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, after: secondReply.out.comment, text: "Child reply", comment: firstReply.out.comment }), refused("taken"));
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, after: secondReply.out.comment, text: "Child reply", comment: firstReply.out.comment }, { key: "child-reply" }), refused("reused"));
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, after: keyedRoot.out.comment, text: "Sibling reply", comment: secondReply.out.comment }), refused("taken"));
  await assert.rejects(one.call(replyTo, { thread: "thread:dead999", after: keyedRoot.out.comment, text: "Child reply", comment: firstReply.out.comment }), refused("taken"));
  assert.deepEqual((await one.call(replyTo, { thread: keyedRoot.out.thread, after: keyedRoot.out.comment, text: "Child reply", comment: firstReply.out.comment })).out, firstReply.out);
  assert.equal(committedActs(one.device).length, actsBefore);

  await meet();
  const splitReplyKey = "split-reply-said";
  const splitReplyId = commentOf(splitReplyKey);
  await one.call(replyTo, { thread: keyedRoot.out.thread, text: "41 boxes.", comment: splitReplyId }, { key: splitReplyKey });
  await two.call(replyTo, { thread: keyedRoot.out.thread, text: "43 boxes.", comment: splitReplyId }, { key: splitReplyKey });
  await meet();
  const shownText = one.comment(splitReplyId)!.said.text;
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, text: shownText, comment: splitReplyId }), refused("taken"));
  await assert.rejects(one.call(replyTo, { thread: keyedRoot.out.thread, text: shownText, comment: splitReplyId }, { key: "fresh-said-key" }), refused("taken"));

  const aliasNote: Key<"file"> = "file:aliasnote1";
  const aliased = await start(["me"], {
    moduleOptions: { same: (a, b) => a === b || (a === NOTE_A && b === aliasNote) || (a === aliasNote && b === NOTE_A) },
  });
  const aliasInput = { on: { item: NOTE_A }, text: "Renamed note", comment: commentOf("alias-1") };
  const aliasMade = await aliased.one.call(createComment, aliasInput, { key: "alias-1" });
  assert.deepEqual(
    (await aliased.one.call(createComment, { ...aliasInput, on: { item: aliasNote } })).out,
    aliasMade.out,
  );
  await assert.rejects(
    aliased.one.call(createComment, { ...aliasInput, on: { item: NOTE_B } }),
    refused("taken"),
  );
});

test("kernel guard denials block unauthorized comment writes and reads", { tags: ["comment.reply"] }, async () => {
  let allowWrite = true;
  let allowRead = true;
  const guardContract = contract({
    id: "guard",
    name: { zh: "权限测试", en: "Guard test" },
    what: { zh: "测试权限拒绝", en: "Tests guard denial" },
    guards: true,
  });
  const guardModule: Module = {
    of: guardContract,
    load: async () => ({
      default: implement(guardContract, () => ({
        guard: {
          may: asked => allowWrite || asked.operation.does === "read"
            ? { yes: true }
            : { yes: false, code: "not-allowed", says: { en: "Denied", zh: "无权限" } },
          sees: () => allowRead,
        },
      })),
    }),
  };

  const { one } = await start(["gh-ann"], { extraModules: [guardModule] });
  const { out } = await one.call(createComment, { on: { item: NOTE_A }, text: "Visible while allowed" });
  assert.equal(one.thread(out.thread)?.on, NOTE_A);

  allowWrite = false;
  await assert.rejects(
    one.call(replyTo, { thread: out.thread, text: "Blocked reply" }, { expect: one.thread(out.thread)!.$.revision }),
    refused("not-allowed"),
  );
  assert.equal(one.allComments().length, 1);

  allowRead = false;
  assert.equal(one.thread(out.thread), undefined);
  assert.equal(one.allThreads().length, 0);
});

test("threads stay isolated by note and reject cross-thread replies or missing threads", { tags: ["comment.reply", "comment.follow-note"] }, async () => {
  const { one } = await start(["me"]);
  const a = await one.call(createComment, { on: { item: NOTE_A }, text: "Only on note A" });
  const b = await one.call(createComment, { on: { item: NOTE_B }, text: "Only on note B" });

  assert.deepEqual(
    one.allThreads().filter(t => t.on === NOTE_A).map(t => t.thread),
    [a.out.thread],
  );
  assert.deepEqual(
    one.allThreads().filter(t => t.on === NOTE_B).map(t => t.thread),
    [b.out.thread],
  );
  await assert.rejects(
    one.call(replyTo, { thread: a.out.thread, after: b.out.comment, text: "Wrong thread" }, { expect: one.thread(a.out.thread)!.$.revision }),
    refused("other-thread"),
  );
  await assert.rejects(
    one.call(replyTo, { thread: "thread:missing123", text: "Ghost" }, { expect: one.thread(a.out.thread)!.$.revision }),
    refused("missing"),
  );
});

test("concurrent resolve and unseen reply preserve the reply and keep the thread open on every device", { tags: ["comment.reply"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Which printer?" });
  await meet();

  await one.call(resolveThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await two.call(replyTo, { thread, text: "The one in Lund is closed." }, { expect: two.thread(thread)!.$.revision });
  await meet();

  for (const who of [one, two]) {
    const current = who.thread(thread)!;
    assert.equal(current.resolved, null);
    const standing = standingOf(current);
    assert.equal(standing.is, "resolved-unseen");
    if (standing.is === "resolved-unseen") assert.equal(standing.by?.person, "gh-ann");
    assert.equal(who.allComments().some(c => c.said.text === "The one in Lund is closed."), true);
  }

  await one.call(resolveThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await meet();
  for (const who of [one, two]) {
    assert.equal(who.thread(thread)!.resolved, true);
    assert.deepEqual(who.thread(thread)!.$.open, []);
  }

  await two.call(replyTo, { thread, text: "One more thing." }, { expect: two.thread(thread)!.$.revision });
  assert.equal(two.thread(thread)!.resolved, null);
  assert.deepEqual(two.thread(thread)!.$.open, []);

  await meet();
  await one.call(resolveThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await two.call(replyTo, { thread, text: "Follow-up after reopen." }, { expect: two.thread(thread)!.$.revision });
  await meet();
  for (const who of [one, two]) {
    assert.equal(who.thread(thread)!.resolved, null);
    assert.equal(standingOf(who.thread(thread)!).is, "resolved-unseen");
    assert.equal(who.allComments().some(c => c.said.text === "Follow-up after reopen."), true);
  }
});

test("concurrent replies written apart are both preserved in identical order without conflict", { tags: ["comment.reply"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"], { extraModules: owners });
  const item = (await one.call(createTask, { title: "Print" })).out.tasks[0]!;
  const { out: { thread } } = await one.call(createComment, { on: { item }, text: "Which printer?" });
  await meet();

  await Promise.all([
    one.call(replyTo, { thread, text: "Lund" }, { expect: one.thread(thread)!.$.revision }),
    two.call(replyTo, { thread, text: "Malmö" }, { expect: two.thread(thread)!.$.revision }),
  ]);
  await meet();

  for (const who of [one, two]) {
    assert.deepEqual(who.allComments().map(row => row.said.text).sort(), ["Lund", "Malmö", "Which printer?"]);
    assert.deepEqual(who.thread(thread)!.$.open, []);
  }
  assert.deepEqual(one.allComments().map(row => row.comment), two.allComments().map(row => row.comment));
});

test("writing @ mentions in comment text creates only the comment record and triggers no implicit request", { tags: ["comment.reply"] }, async () => {
  const { one } = await start(["me"]);
  const text = "@AlphainO please summarize this note";
  const names = [{ from: 0, to: 9, target: { to: "agent", person: "me", agent: "alphaino" } }];
  const created = await one.call(createComment, { on: { item: NOTE_A }, text, names });
  const acts = committedActs(one.device);
  assert.equal(acts.length, 1);
  assert.equal(acts[0]!.op, "comment.create");
  assert.deepEqual(acts[0]!.do.map(c => c.in), ["comment.threads", "comment.comments"]);

  await one.device.close();
  await one.open();
  const saved = one.comment(created.out.comment)!;
  assert.equal(saved.said.text, text);
  assert.deepEqual(saved.said.names, names);
});

test("agent reply key compatibility deduplicates retries across devices and surfaces divergent wording", { tags: ["comment.agent-write"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-ann"], {
    moduleOptions: { identity: { author: stamp => stamp.by?.person ?? null } },
    extraModules: owners,
  });
  const item = (await one.call(createTask, { title: "Boxes" })).out.tasks[0]!;
  const { out: { thread } } = await one.call(createComment, { on: { item }, text: "@AlphainO how many boxes?" });
  await meet();

  const sameKey = "request:7c1e/reply";
  const sameId = commentOf(sameKey);
  const answer = { thread, text: "41 boxes, by the list of 3 December.", comment: sameId };
  const first = await one.as(AGENT)(replyTo, answer, { key: sameKey, expect: one.thread(thread)!.$.revision });
  assert.deepEqual(
    (await one.as(AGENT)(replyTo, answer, { key: sameKey, expect: one.thread(thread)!.$.revision })).out,
    first.out,
  );
  await two.as(AGENT)(replyTo, answer, { key: sameKey, expect: two.thread(thread)!.$.revision });
  await meet();

  for (const who of [one, two]) {
    assert.equal(who.allComments().length, 2);
    assert.deepEqual(who.comment(sameId)!.$.open, []);
    assert.equal(who.comment(sameId)!.$.made.by?.agent?.id, "alphaino");
  }

  const diffKey = "request:7c1f/reply";
  const diffId = commentOf(diffKey);
  await one.as(AGENT)(replyTo, { thread, text: "41 boxes.", comment: diffId }, { key: diffKey, expect: one.thread(thread)!.$.revision });
  await two.as(AGENT)(replyTo, { thread, text: "43 boxes.", comment: diffId }, { key: diffKey, expect: two.thread(thread)!.$.revision });
  await meet();

  const shown = [one, two].map(who => {
    const row = who.comment(diffId)!;
    return [row.said.text, ...row.$.open.map(it => it.is === "other-value" ? (it.value as { text: string }).text : "")];
  });
  assert.deepEqual(shown[0], shown[1]);
  assert.deepEqual([...shown[0]!].sort(), ["41 boxes.", "43 boxes."]);
  await assert.rejects(
    one.as(AGENT)(replyTo, { thread, text: "44 boxes.", comment: diffId }, { key: diffKey, expect: one.thread(thread)!.$.revision }),
    refused("reused"),
  );
  await one.call(
    resolveConflict,
    { of: comments.id, key: diffId, field: "said", take: "shown" },
    { expect: one.comment(diffId)!.$.revision },
  );
  await meet();
  for (const who of [one, two]) {
    assert.deepEqual(who.comment(diffId)!.$.open, []);
    assert.equal(who.comment(diffId)!.said.text, shown[0]![0]);
  }
});

test("crashing at every disk write step across create, reply, resolve and reopen recovers to one exact act on retry", { tags: ["comment.reply"] }, async () => {
  const kinds = ["create", "reply", "resolve", "reopen"] as const;
  for (const how of ["killed", "power"] as const) {
    for (const kind of kinds) {
      const key = "sending-fuse-" + how + "-" + kind;
      let finished = false;
      for (let step = 0; step < 32; step++) {
        const { one, world } = await start(["me"]);
        let thread: ThreadKey | undefined;
        let rev: ReturnType<NonNullable<ReturnType<typeof one.thread>>["$"]["revision"]["slice"]> | undefined;
        if (kind !== "create") {
          thread = (await one.call(createComment, { on: { item: NOTE_A }, text: "Root", comment: commentOf("fuse-root") }, { key: "fuse-root" })).out.thread;
          if (kind === "reopen") {
            await one.call(resolveThread, { thread }, { expect: one.thread(thread)!.$.revision });
          }
          rev = one.thread(thread)!.$.revision;
        }
        const createInput = { on: { item: NOTE_A }, text: "🪶".repeat(10_000), comment: commentOf(key) };
        const go = (): PromiseLike<unknown> => kind === "create"
          ? one.device.orbit.me.call(createComment, createInput, { key })
          : kind === "reply"
            ? one.device.orbit.me.call(replyTo, { thread: thread!, text: "Answer", comment: commentOf(key) }, { key, expect: rev as never })
            : one.device.orbit.me.call(kind === "resolve" ? resolveThread : reopenThread, { thread: thread! }, { key, expect: rev as never });

        one.device.fuse.left = step;
        let acked = false;
        void go().then(() => { acked = true; }, () => undefined);
        await world.run();
        const died = one.device.fuse.dead;
        one.device.cut(how);
        await one.open();

        if (acked) {
          assert.equal(committedActs(one.device).filter(line => line.op === "comment." + kind).length, 1);
        }
        await world.finish(go());
        await one.device.close();
        await one.open();

        assert.equal(committedActs(one.device).filter(line => line.op === "comment." + kind).length, 1);
        assert.equal(one.allThreads().length, 1);
        assert.equal(one.allComments().length, kind === "reply" ? 2 : 1);
        if (kind === "create") {
          const made = one.comment(createInput.comment)!;
          assert.equal(made.said.text.length, 20_000);
          assert.equal(one.thread(threadOf(createInput.comment))!.on, NOTE_A);
        } else if (kind === "resolve") {
          assert.equal(one.thread(thread!)!.resolved, true);
        } else if (kind === "reopen") {
          assert.equal(one.thread(thread!)!.resolved, null);
        }
        if (!died) {
          finished = true;
          break;
        }
      }
      assert.equal(finished, true, how + ":" + kind);
    }
  }
});

test("undo of a guarded comment deletion reviews the deleted row", { tags: ["comment.delete"] }, async () => {
  const name = comments.name!, id = commentOf("review deletion");
  const base = { name, what: name, feature: "comment.delete", does: "write", agent: "may", says: () => "Change", input: shape({ comment: key("comment") }) } as const;
  const add = operation({ ...base, id: "comment.add", writes: [writes(comments, { create: true })] });
  const change = operation({ ...base, id: "comment.change", writes: [writes(comments, { delete: true })] });
  const of = contract({ id: "comment", name, operations: { add, change }, collections: [comments] });
  const world = new World(992);
  const device = new BaseDevice(world, [{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    add(tx, { comment }) { tx.create(comments, { thread: null, after: null, said: { text: "Keep this", names: [] } }, { key: comment }); },
    change: {
      async look({ comment }, eye) { return eye.get(comments, comment) ?? eye.deleted(comments, comment); },
      do(tx, { comment }) { tx.delete(comments, comment); },
    },
  } })) }) }], "ann");
  const orbit = await device.open();
  await world.finish(orbit.me.call(add, { comment: id }));
  const removed = await world.finish(orbit.me.call(change, { comment: id }, { expect: orbit.me.get(comments, id)!.$.revision }));
  assert.equal(orbit.me.get(comments, id), undefined);
  await world.finish(orbit.me.call(undo, { act: removed.act! }));
  assert.equal(orbit.me.get(comments, id)?.said?.text, "Keep this");
  await device.close();
});

test("undo rechecks the thread before taking back a reply or a new discussion", { tags: ["comment.reply"] }, async () => {
  let shared = true;
  const scope = () => shared ? "shared" as const : "private" as const;
  const { one } = await start(["me"], { moduleOptions: { privacy: scope, currentPrivacy: scope } });
  const root = await one.call(createComment, { on: { item: NOTE_A }, text: "Question" });
  const reply = await one.call(replyTo, { thread: root.out.thread, text: "Answer" });
  const other = await one.call(createComment, { on: { item: NOTE_A }, text: "A different question" });
  for (const act of [reply.act!, other.act!]) {
    shared = false;
    await assert.rejects(one.call(undo, { act }), refused("private"));
    shared = true;
    await one.call(undo, { act });
  }
  assert.equal(one.comment(reply.out.comment), undefined);
  assert.equal(one.thread(other.out.thread), undefined);
});

test("undo of a comment-only deletion or restore checks the privacy of the note behind the thread", { tags: ["comment.delete"] }, async () => {
  let visible = true;
  const { one } = await start(["me"], { moduleOptions: { privacy: () => visible ? "shared" : "unknown" } });
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Mine" });
  const removed = await hide(one, thread, comment);
  visible = false;
  await assert.rejects(one.call(undo, { act: removed.act! }), refused("private"));
  visible = true;
  const restored = await bringBack(one, comment);
  visible = false;
  await assert.rejects(one.call(undo, { act: restored.act! }), refused("private"));
  assert.equal(one.comment(comment)?.said.text, "Mine");
});

test("undoing a resolve restores the open thread state", async () => {
  const { one } = await start(["me"]);
  const { out } = await one.call(createComment, { on: { item: NOTE_A }, text: "Check undo of resolve" });
  const resolved = await one.call(resolveThread, { thread: out.thread }, { expect: one.thread(out.thread)!.$.revision });
  assert.equal(one.thread(out.thread)!.resolved, true);
  await one.call(undo, { act: resolved.act! }, { expect: one.thread(out.thread)!.$.revision });
  assert.equal(one.thread(out.thread)!.resolved, null);
  assert.deepEqual(standingOf(one.thread(out.thread)!), { is: "open" });
});

test("window integration hook validates inputs, refuses when unbound, and delegates when wired", { tags: ["comment.jump"] }, async () => {
  const headless = await start(["me"]);
  const { out } = await headless.one.call(createComment, { on: { item: NOTE_A }, text: "Headless" });
  await assert.rejects(headless.one.call(openNew, { on: NOTE_A }), refused("off"));
  await assert.rejects(headless.one.call(openNew, { on: "Notes/bad.md" as Key }), refused("invalid"));
  await assert.rejects(headless.one.call(openThread, { thread: out.thread }), refused("off"));
  await assert.rejects(headless.one.call(openThread, { thread: "thread:missing999" }), refused("missing"));

  const seenCalls: string[] = [];
  let drawn = 0;
  let boundWindow: CommentWindow | undefined;
  const wired = await start(["me"], {
    moduleOptions: {
      window: () => boundWindow,
      draw: () => { drawn++; },
    },
  });
  const created = await wired.one.call(createComment, { on: { item: NOTE_A }, text: "Wired root" });
  const second = await wired.one.call(createComment, { on: { item: NOTE_B }, text: "Other thread root" });
  boundWindow = {
    openNew: input => {
      seenCalls.push(`new:${input.on ?? "active"}`);
      return { shown: "here" };
    },
    openThread: input => {
      seenCalls.push(`thread:${input.thread}:${input.comment ?? ""}`);
      return { shown: "here" };
    },
  };

  assert.deepEqual((await wired.one.call(openNew, { on: NOTE_A })).out, { shown: "here" });
  assert.deepEqual((await wired.one.call(openNew, {})).out, { shown: "here" });
  assert.deepEqual((await wired.one.call(openThread, { thread: created.out.thread, comment: created.out.comment })).out, { shown: "here" });
  await assert.rejects(
    wired.one.call(openThread, { thread: created.out.thread, comment: second.out.comment }),
    refused("other-thread"),
  );
  assert.deepEqual(seenCalls, [
    `new:${NOTE_A}`,
    "new:active",
    `thread:${created.out.thread}:${created.out.comment}`,
  ]);

  const stop = new AbortController();
  await wired.one.device.orbit.show(commentWindowDialog, {
    el: {} as HTMLElement,
    signal: stop.signal,
    input: { on: NOTE_A },
    title() {},
    close() {},
    pressed() { return undefined; },
  });
  assert.equal(drawn, 1);
});

test("no comment operation requests external services and live views inspect only changed arrivals", { tags: ["comment.reply"] }, async () => {
  for (const op of Object.values(commentModule.operations)) {
    assert.equal(op.uses, undefined, op.id);
  }
  const { one, two, meet, world } = await start(["gh-ann", "gh-bo"]);
  const made: ThreadKey[] = [];
  for (let n = 0; n < 40; n++) {
    const target: Key = n % 4 === 0 ? NOTE_A : `file:note${n}`;
    made.push((await two.call(createComment, { on: { item: target }, text: `Remark ${n}` })).out.thread);
  }
  await meet();

  let looked = 0;
  let drawn = 0;
  let shown = 0;
  const stop = one.device.orbit.me.live(
    comments,
    {
      where: row => {
        looked++;
        return row.thread !== null && one.device.orbit.me.get(threads, row.thread)?.on === NOTE_A;
      },
    },
    rows => {
      drawn++;
      shown = rows.length;
    },
  );
  await world.run();
  assert.deepEqual([looked, drawn, shown], [40, 1, 10]);

  looked = 0;
  drawn = 0;
  for (let n = 0; n < 5; n++) {
    const thread = made[n * 4]!;
    await two.call(replyTo, { thread, text: `Reply ${n}` }, { expect: two.thread(thread)!.$.revision });
  }
  await meet();
  stop();
  assert.equal(shown, 15);
  assert.ok(looked <= 5 && drawn <= 5);
});

test("delete and restore comment and thread keep replies under a deleted placeholder and emit deleted and restored events", { tags: ["comment.delete", "comment.agent-write"] }, async () => {
  const seenEvents: string[] = [];
  const watcher = contract({
    id: "comment-delete-watch",
    name: { zh: "观察", en: "Watch" },
    follows: {
      onDeleted: { event: commentDeletedEvent, runs: "once", feature: "comment.delete" },
      onRestored: { event: commentRestoredEvent, runs: "once", feature: "comment.delete" },
    },
  });
  const watchMod: Module = {
    of: watcher,
    load: async () => ({
      default: implement(watcher, () => ({
        follows: {
          onDeleted: happened => { seenEvents.push("deleted:" + happened.record); },
          onRestored: happened => { seenEvents.push("restored:" + happened.record); },
        },
      })),
    }),
  };

  const { one, two, meet, world } = await start(["gh-ann", "gh-bo"], {
    extraModules: [watchMod],
    moduleOptions: index => index === 0 ? { identity: { author: wrote => wrote.by?.person ?? null, mine: () => ["gh-ann", "legacy-ann"] } } : {},
  });

  const first = await one.call(createComment, { on: { item: NOTE_A }, text: "First comment" });
  const thread = first.out.thread;
  const reply = await one.as(AGENT)(
    replyTo,
    { thread, after: first.out.comment, text: "Agent answer" },
    { expect: one.thread(thread)!.$.revision },
  );
  await meet();

  await one.call(
    deleteComment,
    { comment: first.out.comment },
    { expect: [one.comment(first.out.comment)!.$.revision, one.thread(thread)!.$.revision] },
  );
  await world.run();
  await meet();

  for (const who of [one, two]) {
    assert.equal(who.comment(first.out.comment), undefined);
    assert.equal(who.device.orbit.me.fate(comments, first.out.comment), "deleted");
    assert.equal(who.comment(reply.out.comment)?.said.text, "Agent answer");
    const lines = linesOf(
      who.allComments().filter(row => row.thread === thread),
      key => who.device.orbit.me.fate(comments, key),
    );
    assert.deepEqual(lines, [
      { comment: first.out.comment, is: "deleted", to: null },
      { comment: reply.out.comment, is: "here", to: null },
    ]);
  }
  assert.ok(seenEvents.includes("deleted:" + first.out.comment));
  const trashed = one.device.orbit.store.lookUp.deleted(comments, first.out.comment)!;
  assert.equal(trashed.said.text, "First comment");
  assert.deepEqual([...one.device.orbit.store.lookUp.deletedOf(comments)].map(row => row.comment), [first.out.comment]);

  await one.call(restoreComment, { comment: first.out.comment }, { expect: trashed.$.revision });
  await world.run();
  await meet();

  for (const who of [one, two]) {
    assert.equal(who.comment(first.out.comment)?.said.text, "First comment");
    assert.equal(who.allComments().length, 2);
  }
  assert.ok(seenEvents.includes("restored:" + first.out.comment));

  await one.call(
    deleteComment,
    { comment: reply.out.comment },
    { expect: [one.comment(reply.out.comment)!.$.revision, one.thread(thread)!.$.revision] },
  );
  assert.equal(one.comment(reply.out.comment), undefined);
  const afterDelete = readThread(one.device.orbit.store.lookUp, thread);
  assert.equal(afterDelete.last, first.out.comment);
  assert.equal(afterDelete.thread?.last, first.out.comment);
  const trashedAgentReply = one.device.orbit.store.lookUp.deleted(comments, reply.out.comment)!;
  await one.call(restoreComment, { comment: reply.out.comment }, { expect: trashedAgentReply.$.revision });
  assert.equal(one.comment(reply.out.comment)?.said.text, "Agent answer");
  assert.equal(readThread(one.device.orbit.store.lookUp, thread).last, reply.out.comment);

  await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await meet();
  for (const who of [one, two]) {
    assert.ok(viewOf(who, thread).deletedThread);
    assert.equal(viewOf(who, thread).thread, undefined);
  }
  await bringBackThread(one, thread);
  await meet();
  for (const who of [one, two]) {
    assert.equal(who.thread(thread)?.on, NOTE_A);
    assert.equal(who.allComments().length, 2);
  }
});

test("delete and restore enforce author, agent rights without asking, unknown authors, private notes and stale revisions", { tags: ["comment.delete", "comment.agent-write", "comment.authorship"] }, async () => {
  let visibility: "shared" | "private" | "unknown" = "shared";
  const { one, two, meet, world } = await start(["gh-ann", "gh-bo"], {
    moduleOptions: () => ({ privacy: () => visibility }),
  });

  const first = await one.call(createComment, { on: { item: NOTE_A }, text: "Ann words" });
  const thread = first.out.thread;
  const agentReply = await one.as(AGENT)(
    replyTo,
    { thread, text: "AlphainO words" },
    { expect: one.thread(thread)!.$.revision },
  );
  await meet();

  const pairOf = (who: typeof one, id: CommentKey) => [who.comment(id)!.$.revision, who.thread(thread)!.$.revision] as const;

  const beforeMissing = committedActs(one.device).length;
  await assert.rejects(one.call(deleteComment, { comment: first.out.comment }), refused("unseen"));
  await assert.rejects(one.call(deleteComment, { comment: first.out.comment }, { expect: one.comment(first.out.comment)!.$.revision }), refused("unseen"));
  await assert.rejects(one.call(deleteComment, { comment: first.out.comment }, { expect: one.thread(thread)!.$.revision }), refused("unseen"));
  await assert.rejects(one.call(deleteThread, { thread }), refused("unseen"));
  await assert.rejects(one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { dry: true, expect: one.comment(agentReply.out.comment)!.$.revision }), refused("unseen"));
  assert.equal(committedActs(one.device).length, beforeMissing);

  const before = committedActs(two.device).length;
  await assert.rejects(two.call(deleteComment, { comment: first.out.comment }, { expect: pairOf(two, first.out.comment) }), refused("not-yours"));
  await assert.rejects(two.call(deleteComment, { comment: agentReply.out.comment }, { expect: pairOf(two, agentReply.out.comment) }), refused("not-yours"));
  await assert.rejects(two.call(deleteThread, { thread }, { expect: two.thread(thread)!.$.revision }), refused("not-yours"));
  assert.equal(committedActs(two.device).length, before);

  await assert.rejects(one.as(AGENT)(deleteComment, { comment: first.out.comment }, { expect: pairOf(one, first.out.comment) }), refused("not-yours"));
  await assert.rejects(
    one.as({ person: "gh-ann", agent: { id: "codex" } })(deleteComment, { comment: agentReply.out.comment }, { expect: pairOf(one, agentReply.out.comment) }),
    refused("not-yours"),
  );
  const agentDeleteInput = { comment: agentReply.out.comment };
  const agentExpect = [one.comment(agentReply.out.comment)!.$.revision, one.thread(thread)!.$.revision];
  const agentDeleted = await one.as(AGENT)(deleteComment, agentDeleteInput, { key: "agent-del-1", expect: agentExpect });
  assert.equal(one.comment(agentReply.out.comment), undefined);
  assert.equal([...one.device.orbit.me.all(questions)].length, 0);
  assert.ok(agentDeleted.act);

  await meet();
  const deletedAgentRow = one.device.orbit.store.lookUp.deleted(comments, agentReply.out.comment)!;
  await assert.rejects(
    two.call(restoreComment, { comment: agentReply.out.comment }, { expect: deletedAgentRow.$.revision }),
    refused("not-yours"),
  );
  await one.call(restoreComment, { comment: agentReply.out.comment }, { expect: deletedAgentRow.$.revision });
  assert.equal(one.comment(agentReply.out.comment)?.said.text, "AlphainO words");

  const staleCommentRev = one.comment(first.out.comment)!.$.revision;
  const staleThreadRev = one.thread(thread)!.$.revision;
  const agentFollowUp = await one.as(AGENT)(replyTo, { thread, after: first.out.comment, text: "Wait, read this first!" });

  await assert.rejects(
    one.call(deleteComment, { comment: first.out.comment }, { expect: [staleCommentRev, staleThreadRev] }),
    (error: unknown) => {
      assert.ok(error instanceof Error && "code" in error && (error as { code: string }).code === "changed");
      const detail = (error as { detail?: { fields?: { field: string; now: unknown }[] } }).detail;
      assert.ok(detail?.fields?.some(f => f.field === "last" && f.now === agentFollowUp.out.comment));
      return true;
    },
  );
  await assert.rejects(
    one.call(deleteThread, { thread }, { expect: staleThreadRev }),
    (error: unknown) => {
      assert.ok(error instanceof Error && "code" in error && (error as { code: string }).code === "changed");
      const detail = (error as { detail?: { in?: string; id?: string } }).detail;
      assert.equal(detail?.in, threads.id);
      assert.equal(detail?.id, thread);
      return true;
    },
  );
  assert.ok(one.comment(first.out.comment));
  assert.ok(one.thread(thread));

  const beforeBoThreadRev = one.thread(thread)!.$.revision;
  const boReply = await two.call(replyTo, { thread, after: first.out.comment, text: "Colleague reply" });
  await meet();
  await assert.rejects(
    one.call(deleteComment, { comment: first.out.comment }, { expect: [one.comment(first.out.comment)!.$.revision, beforeBoThreadRev] }),
    (error: unknown) => {
      assert.ok(error instanceof Error && "code" in error && (error as { code: string }).code === "changed");
      const detail = (error as { detail?: { fields?: { field: string; now: unknown }[] } }).detail;
      assert.ok(detail?.fields?.some(f => f.field === "last" && f.now === boReply.out.comment));
      return true;
    },
  );
  await assert.rejects(
    one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision }),
    refused("not-yours"),
  );

  const revBeforeEdit = one.comment(first.out.comment)!.$.revision;
  const currentFirst = one.comment(first.out.comment)!;
  await world.finish(one.device.orbit.store.commit({
    by: { person: "gh-ann" },
    via: "window",
    op: "comment.update",
    do: [{
      in: comments.id,
      id: first.out.comment,
      seen: [currentFirst.$.last.act],
      over: { said: [currentFirst.$.made.act] },
      set: { said: { text: "Updated wording", names: [] } },
    }],
  }));
  await assert.rejects(
    one.call(deleteComment, { comment: first.out.comment }, { expect: [revBeforeEdit, one.thread(thread)!.$.revision] }),
    refused("changed"),
  );

  const mysteryId = commentOf("mystery-author");
  await world.finish(one.device.orbit.store.commit({
    by: { person: "unknown" },
    via: "window",
    op: createComment.id,
    do: [{
      in: comments.id,
      id: mysteryId,
      made: true,
      seen: [],
      set: { thread, after: null, said: { text: "No known author", names: [] }, reactions: {} },
    }],
  }));
  await assert.rejects(
    one.call(deleteComment, { comment: mysteryId }, { expect: pairOf(one, mysteryId) }),
    refused("unknown-author"),
  );

  visibility = "private";
  await assert.rejects(hide(two, thread, first.out.comment), refused("not-yours"));
  await assert.rejects(hideThread(two, thread), refused("not-yours"));
  visibility = "unknown";
  {
    const actsBefore = committedActs(one.device).length;
    await assert.rejects(
      one.call(deleteComment, { comment: first.out.comment }, { expect: pairOf(one, first.out.comment) }),
      refused("private"),
    );
    await assert.rejects(
      one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision }),
      refused("private"),
    );
    assert.equal(committedActs(one.device).length, actsBefore);
  }
  visibility = "shared";
  await one.call(deleteComment, { comment: first.out.comment }, { expect: pairOf(one, first.out.comment) });
  const deletedFirst = one.device.orbit.store.lookUp.deleted(comments, first.out.comment)!;
  visibility = "unknown";
  await assert.rejects(
    one.call(restoreComment, { comment: first.out.comment }, { expect: deletedFirst.$.revision }),
    refused("private"),
  );
});

test("seen-or-refused holds for an agent allowed once and for missing or stale thread revisions", { tags: ["comment.delete", "comment.agent-write"] }, async () => {
  const holder = contract({ id: "agent", name: { zh: "代理", en: "Agent" }, uses: [agentEntry] });
  let entry: { open: (spec: any) => any } | undefined;
  const holderMod: Module = {
    of: holder,
    load: async () => ({ default: implement(holder, ctx => { entry = ctx.use(agentEntry); return {}; }) }),
  };
  const { one, world } = await start(["gh-ann"], { extraModules: [holderMod] });
  const first = await one.call(createComment, { on: { item: NOTE_A }, text: "Root" });
  const thread = first.out.thread;
  const agentReply = await one.as(AGENT)(replyTo, { thread, text: "Agent note" }, { expect: one.thread(thread)!.$.revision });

  const run = entry!.open({
    agent: AGENT.agent!,
    from: one.device.orbit.me,
    signal: new AbortController().signal,
    bounds: ({ operation }: { operation: Operation }) =>
      operation === deleteComment ? { yes: true } : { yes: false, code: "not-allowed", says: holder.name },
  });
  const actsBefore = committedActs(one.device).length;
  await assert.rejects(
    world.finish(run.call(deleteComment, { comment: agentReply.out.comment }, { expect: one.comment(agentReply.out.comment)!.$.revision })),
    refused("unseen"),
  );
  assert.equal(committedActs(one.device).length, actsBefore);

  const stalePair = [one.comment(agentReply.out.comment)!.$.revision, one.thread(thread)!.$.revision] as const;
  await one.call(replyTo, { thread, text: "New reply after reading" });
  const actsAfterReply = committedActs(one.device).length;
  await assert.rejects(
    one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { key: "ag-del-stale", expect: stalePair }),
    refused("changed"),
  );
  await assert.rejects(
    one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { key: "ag-del-stale", expect: stalePair[0] }),
    refused("unseen"),
  );
  assert.equal(committedActs(one.device).length, actsAfterReply);
});

const wording = (who: Peer, key: CommentKey) => who.call(resolveConflict,
  { of: comments.id, key, field: "said", take: "shown" }, { expect: who.comment(key)!.$.revision, press: who.device.orbit.press() });

test("choosing even the shown words requires the author's device credit", { tags: ["comment.authorship"] }, async () => {
  for (const people of [["gh-ann", "gh-bo"], ["me", "me"]]) {
    const { one, two, meet } = await start(people);
    const { out: { comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Signed" });
    await meet();
    const count = committedActs(two.device).length;
    await assert.rejects(wording(two, comment), refused("not-yours"));
    assert.equal(committedActs(two.device).length, count);
    await wording(one, comment);
  }
});

test("choosing keep cannot restore another person's deletion or cross today's note scope", { tags: ["comment.delete"] }, async () => {
  let scope: "private" | "shared" | "unknown" = "shared";
  const { one, two, meet } = await start(["gh-ann", "gh-bo"], { moduleOptions: { privacy: () => scope, currentPrivacy: () => scope } });
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Signed" });
  await hide(one, thread, comment);
  await meet();
  const choose = (who: Peer) => who.call(resolveConflict, { of: comments.id, key: comment, take: "keep" }, {
    expect: who.device.orbit.store.lookUp.deleted(comments, comment)!.$.revision, press: who.device.orbit.press(),
  });
  await assert.rejects(choose(two), refused("not-yours"));
  scope = "unknown";
  await assert.rejects(choose(one), refused("private"));
  assert.equal(one.comment(comment), undefined);
  scope = "private";
  await assert.rejects(choose(two), refused("not-yours"));
  const kept = await choose(one);
  await assert.rejects(wording(one, comment), refused("private"));
  scope = "shared";
  await meet();
  await assert.rejects(two.call(undo, { act: kept.act! }, { expect: two.comment(comment)!.$.revision, press: two.device.orbit.press() }), refused("not-yours"));
  assert.equal(two.comment(comment)?.said.text, "Signed");

  let soloScope: "private" | "shared" = "private";
  const solo = await start(["me"], { moduleOptions: { privacy: () => soloScope, currentPrivacy: () => soloScope } });
  const secret = await solo.one.call(createComment, { on: { item: NOTE_A }, text: "Private" });
  await hide(solo.one, secret.out.thread, secret.out.comment);
  soloScope = "shared";
  await assert.rejects(solo.one.call(resolveConflict, { of: comments.id, key: secret.out.comment, take: "keep" }, {
    expect: solo.one.device.orbit.store.lookUp.deleted(comments, secret.out.comment)!.$.revision, press: solo.one.device.orbit.press(),
  }), refused("private"));
  assert.equal(solo.one.comment(secret.out.comment), undefined);
});

test("a person alone can hide, undo and redo a discussion from another device without taking credit", { tags: ["comment.delete"] }, async () => {
  const { one, two, meet } = await start(["me", "me"]);
  const { act, out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Earlier" });
  await meet();
  const hidden = await two.call(undo, { act: act! });
  assert.equal(two.thread(thread), undefined);
  await two.call(undo, { act: hidden.act! });
  assert.equal(two.comment(comment)?.said.text, "Earlier");
  assert.equal(two.comment(comment)?.$.made.device, one.device.orbit.store.device);
  await hideThread(two, thread);
  await bringBackThread(two, thread);
  await hide(two, thread, comment);
  await bringBack(two, comment);
  await assert.rejects(wording(two, comment), refused("not-yours"));
});

test("a person alone can hide and restore an imported comment but nobody may reword it", { tags: ["comment.delete"] }, async () => {
  const { one, world } = await start(["me"]);
  const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "First" });
  const key = commentOf("old"), set = { thread, after: null, said: { text: "Taken over", names: [] } };
  const old = { from: "dev23", place: "old.md", by: { person: "me" } };
  const store = one.device.orbit.store;
  const sum = await store.hash([old.place, old.by, null, null, set]);
  await world.finish(store.commit({ by: old.by, via: "window", op: createComment.id, do: [
    { in: comments.id, id: key, made: true, seen: [], set, old: { ...old, sum } },
  ] }));
  assert.ok(one.comment(key)!.$.made.old);
  await hide(one, thread, key);
  await bringBack(one, key);
  await assert.rejects(wording(one, key), refused("old-record"));
  assert.equal(one.comment(key)?.said.text, "Taken over");
});

test("revoking device credit takes away the right to reword, not the solo owner's right to hide", { tags: ["comment.delete", "comment.authorship"] }, async () => {
  let revokedDevice: string | null = null;
  const credited = await start(["me", "me"], {
    moduleOptions: () => ({
      identity: {
        author: wrote => (wrote.device && wrote.device !== revokedDevice && wrote.by?.person === "me" ? "gh-ann" : null),
        mine: () => ["gh-ann"],
      },
    }),
  });
  const shared = await credited.one.call(createComment, { on: { item: NOTE_A }, text: "Credited across devices" });
  await credited.meet();
  await credited.two.call(deleteComment, { comment: shared.out.comment }, { expect: [credited.two.comment(shared.out.comment)!.$.revision, credited.two.thread(shared.out.thread)!.$.revision] });
  await credited.meet();
  assert.equal(credited.one.comment(shared.out.comment), undefined);
  await credited.one.call(restoreComment, { comment: shared.out.comment }, { expect: credited.one.device.orbit.store.lookUp.deleted(comments, shared.out.comment)!.$.revision });
  await credited.meet();

  await hide(credited.two, shared.out.thread, shared.out.comment);
  revokedDevice = credited.one.device.orbit.store.device;
  await bringBack(credited.two, shared.out.comment);
  assert.equal(credited.two.comment(shared.out.comment)?.said.text, "Credited across devices");
  await assert.rejects(wording(credited.two, shared.out.comment), refused("not-yours"));
  await hide(credited.two, shared.out.thread, shared.out.comment);
});

type Peer = Awaited<ReturnType<typeof start>>["one"];
const viewOf = (who: Peer, id: ThreadKey) => readThread(who.device.orbit.store.lookUp, id);
const hide = (who: Peer, thread: ThreadKey, comment: CommentKey) =>
  who.call(deleteComment, { comment }, { expect: [who.comment(comment)!.$.revision, who.thread(thread)!.$.revision] });
const bringBack = (who: Peer, comment: CommentKey) =>
  who.call(restoreComment, { comment }, { expect: who.device.orbit.store.lookUp.deleted(comments, comment)!.$.revision });
const hideThread = (who: Peer, thread: ThreadKey) => who.call(deleteThread, { thread }, { expect: who.thread(thread)!.$.revision });
const bringBackThread = (who: Peer, thread: ThreadKey) => who.call(restoreThread, { thread }, { expect: viewOf(who, thread).deletedThread!.$.revision });
async function restart(who: Peer) { await who.device.close(); await who.open(); }

test("a maintainer moderates a thread under their own name without taking the writer’s words or reactions", { tags: ["access.admin-threads"] }, async t => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  t.after(async () => { await one.device.close(); await two.device.close(); });
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Signed" });
  await one.call(reactTo, { comment, reaction: "like" });
  await meet();
  two.device.orbit.setRole("maintainer");
  await assert.rejects(wording(two, comment), refused("not-yours"));
  await two.call(resolveThread, { thread }, { expect: two.thread(thread)!.$.revision });
  assert.equal(two.thread(thread)!.$.last.by?.person, "gh-bo");
  await hide(two, thread, comment);
  await bringBack(two, comment);
  assert.equal(two.comment(comment)!.$.made.by?.person, "gh-ann");
  assert.equal(two.comment(comment)!.said.text, "Signed");
  assert.equal(two.comment(comment)!.reactions["gh-ann"], "like");
});

test("undo observes the rights of the reverse comment action in a team", { tags: ["comment.delete", "comment.authorship"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const root = await one.call(createComment, { on: { item: NOTE_A }, text: "First" });
  const { thread, comment } = root.out;
  await meet();
  const denied = async (act: string) => {
    const before = committedActs(two.device).length;
    await assert.rejects(two.call(undo, { act }), refused("not-yours"));
    assert.equal(committedActs(two.device).length, before);
  };
  await denied(root.act!);
  const answer = await one.call(replyTo, { thread, text: "Second" });
  await meet();
  await denied(answer.act!);
  const removed = await hide(one, thread, comment);
  await meet();
  await denied(removed.act!);
  const restored = await bringBack(one, comment);
  await meet();
  await denied(restored.act!);
  const hidden = await hideThread(one, thread);
  await meet();
  const opened = await two.call(undo, { act: hidden.act! });
  assert.ok(viewOf(two, thread).thread);
  await denied(opened.act!);
  await meet();
  await hideThread(one, thread);
  await meet();
  const allowed = await bringBackThread(two, thread);
  await denied(allowed.act!);
  await meet();
  assert.deepEqual(viewOf(one, thread).visible.map(row => row.said.text), ["First", "Second"]);
});

test("a writer cannot undo a thread restore over a new reply from somebody else", { tags: ["comment.delete"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "First" });
  await hideThread(one, thread);
  const opened = await bringBackThread(one, thread);
  await meet();
  const { out: { comment } } = await two.call(replyTo, { thread, text: "Keep this" });
  await meet();
  await assert.rejects(one.call(undo, { act: opened.act! }), refused("not-yours"));
  await hide(two, thread, comment);
  await meet();
  assert.ok(viewOf(one, thread).thread);
  assert.equal(viewOf(one, thread).deletedBeforeReply, null);
});

test("an empty coverage list announces no deletion when a first comment arrives", { tags: ["comment.delete"] }, async () => {
  const { one, world } = await start(["gh-ann"]);
  const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "First" });
  const row = one.thread(thread)!;
  await world.finish(one.device.orbit.store.commit({
    by: { person: "gh-ann" }, via: "window", op: deleteThread.id,
    do: [{ in: threads.id, id: thread, seen: [row.$.made.act], set: { "covered/device": [] } }],
  }));
  assert.ok(viewOf(one, thread).thread);
  assert.equal(viewOf(one, thread).deletedBeforeReply, null);
});

test("individual deletions survive offline and later replies; resolve alone cannot reopen deleted threads", { tags: ["comment.delete"] }, async () => {
  for (const action of ["resolve", "delete", "answer", "hide-answer", "hide-root"]) {
    const { one, two, all, meet } = await start(["gh-ann", "gh-ann", "gh-bo"]);
    const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Root" });
    await meet();
    if (action === "hide-root") await hide(one, thread, comment);
    else await hideThread(one, thread);
    if (action === "resolve") await two.call(resolveThread, { thread }, { expect: two.thread(thread)!.$.revision });
    else if (action === "delete") await hide(two, thread, comment);
    else {
      two.device.skew = -3_600_000;
      const answer = await two.call(replyTo, { thread, after: comment, text: "Offline" });
      if (action === "hide-answer") await hide(two, thread, answer.out.comment);
    }
    await meet();
    for (const who of all) {
      await restart(who);
      const view = viewOf(who, thread);
      assert.equal(!!view.thread, action === "answer" || action === "hide-root", action);
      assert.equal(!!view.deletedBeforeReply, action === "answer", action);
      if (action === "answer") {
        assert.deepEqual(view.visible.map(c => c.said.text), ["Root", "Offline"]);
        assert.equal(view.last, who.thread(thread)!.last);
      }
      if (action === "hide-root") {
        assert.deepEqual(view.deleted.map(c => c.comment), [comment]);
        assert.equal(view.last, who.thread(thread)!.last);
        await assert.rejects(who.call(openThread, { thread, comment }), refused("missing"));
        await assert.rejects(who.call(replyTo, { thread, after: comment, text: "Not this one" }), refused("missing"));
      }
    }
    if (action === "hide-root") {
      await two.call(replyTo, { thread, text: "Tuesday" });
      await meet();
      assert.deepEqual(viewOf(one, thread).deleted.map(c => c.comment), [comment]);
    } else if (action === "answer") {
      await hideThread(one, thread);
      await meet();
      assert.ok(all.every(who => viewOf(who, thread).deletedThread));
    }
  }
});

test("restoring a covered reply opens nothing; any writer can restore a thread on solo and team devices", { tags: ["comment.delete"] }, async () => {
  for (const people of [["me", "me", "me"], ["gh-ann", "gh-bo", "gh-cy"]]) {
    const { one, two, all, meet } = await start(people);
    const { out: { thread } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Root" });
    await meet();
    const { out: { comment } } = await two.call(replyTo, { thread, text: "Hidden reply" });
    await hide(two, thread, comment);
    await meet();
    await hideThread(one, thread);
    await bringBack(two, comment);
    await meet();
    for (const who of all) {
      await restart(who);
      assert.ok(viewOf(who, thread).deletedThread);
      assert.equal(visibleThread(who.device.orbit.me, thread), undefined);
      assert.equal(visibleComment(who.device.orbit.me, comment), undefined);
      await assert.rejects(who.call(openThread, { thread }), refused("missing"));
      await assert.rejects(who.call(replyTo, { thread, text: "Still hidden" }), refused("missing"));
    }
    await bringBackThread(all[2]!, thread);
    await meet();
    for (const who of all) {
      assert.equal(viewOf(who, thread).visible.length, 2);
      assert.equal(visibleComment(who.device.orbit.me, comment)?.said.text, "Hidden reply");
    }
  }
});

test("deletion requires the current revision of this comment and this thread, not another row of either collection", { tags: ["comment.delete"] }, async () => {
  const { one } = await start(["gh-ann"]);
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Root" });
  const other = await one.call(createComment, { on: { item: NOTE_B }, text: "Elsewhere" });
  const otherThread = one.thread(other.out.thread)!.$.revision;
  const stale = one.comment(comment)!.$.revision;
  await hide(one, thread, comment);
  await bringBack(one, comment);
  const latest = one.thread(thread)!.$.revision, current = one.comment(comment)!.$.revision;
  const before = committedActs(one.device).length;
  await assert.rejects(one.call(deleteComment, { comment }, { expect: [stale, latest] }), refused("changed"));
  await assert.rejects(one.call(deleteComment, { comment }, { expect: [one.comment(other.out.comment)!.$.revision, latest] }), refused("unseen"));
  await assert.rejects(one.call(deleteComment, { comment }, { expect: [current, otherThread] }), refused("unseen"));
  await assert.rejects(one.call(deleteThread, { thread }, { expect: otherThread }), refused("unseen"));
  assert.equal(committedActs(one.device).length, before);
  await hide(one, thread, comment);
  assert.equal(one.comment(comment), undefined);
});

test("the exact carrier byte limit fits every ID including hidden comments; one byte more refuses without a write", { tags: ["comment.delete"] }, async () => {
  async function prepare(extra: string) {
    let limit = carrier(() => true).most;
    const { one } = await start(["gh-ann"], { carrier: { ...carrier(() => true), get most() { return limit; } } });
    const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "First" });
    const names = [comment];
    for (let i = 0; i < 201; i++) {
      const id = `comment:prior-${i}${i === 0 ? extra : ""}` as CommentKey;
      await one.call(replyTo, { thread, comment: id, text: "Reply" });
      names.push(id);
    }
    await hide(one, thread, names[1]!);
    return { one, thread, names, cap(bytes: number) { limit = bytes; } };
  }
  const size = (who: Peer) => {
    const log = who.device.disk.names().map(path => who.device.disk.peek(path)).find(line => line?.includes('"op":"comment.delete-thread"'));
    return Buffer.byteLength(log!);
  };
  const sample = await prepare("");
  await hideThread(sample.one, sample.thread);
  const limit = size(sample.one);
  await sample.one.device.close();
  const exact = await prepare("");
  exact.cap(limit);
  await hideThread(exact.one, exact.thread);
  assert.equal(size(exact.one), limit);
  await restart(exact.one);
  const gone = viewOf(exact.one, exact.thread).deletedThread!;
  assert.deepEqual(Object.values(gone.covered).flat().sort(), exact.names.sort());
  await exact.one.device.close();
  const over = await prepare("x");
  over.cap(limit);
  const before = over.one.device.disk.names();
  await assert.rejects(hideThread(over.one, over.thread), refused("too-large"));
  assert.deepEqual(over.one.device.disk.names(), before);
  assert.ok(viewOf(over.one, over.thread).thread);
  over.cap(limit + 1);
  await hideThread(over.one, over.thread);
  assert.equal(size(over.one), limit + 1);
  await over.one.device.close();
});

test("an answer to a thread with 201 individually deleted comments brings none of them back", { tags: ["comment.delete"] }, async () => {
  const { one } = await start(["gh-ann"]);
  const { out: { thread, comment } } = await one.call(createComment, { on: { item: NOTE_A }, text: "First" });
  await hide(one, thread, comment);
  for (let i = 1; i <= 200; i++) {
    const { out } = await one.call(replyTo, { thread, text: `Hidden ${i}` });
    await hide(one, thread, out.comment);
    if (i >= 198) assert.equal(viewOf(one, thread).visible.length, 0);
  }
  const { out } = await one.call(replyTo, { thread, text: "Deliberate reply" });
  await restart(one);
  assert.deepEqual(viewOf(one, thread).visible.map(row => row.comment), [out.comment]);
  assert.equal(viewOf(one, thread).deleted.length, 201);
});

function replay(ordered: readonly Act[]): CommentRead {
  const order = new Order();
  const tTable = new Table(threads, order);
  const cTable = new Table(comments, order);
  for (const incoming of ordered) {
    for (const { act: line, twin } of order.take(incoming)) {
      for (const change of line.do) {
        if (change.in === threads.id) tTable.fold(stampOf(line), change, twin);
        else if (change.in === comments.id) cTable.fold(stampOf(line), change, twin);
      }
    }
  }
  const look: CommentRead = {
    get: (of, key) => (of === threads ? tTable.get(key) : cTable.get(key)) as any,
    all: of => (of === threads ? tTable.all() : cTable.all()) as any,
    deletedOf: of => (of === threads ? tTable.deletedOf() : cTable.deletedOf()) as any,
    wrote: (of, key, field, member) => {
      const tbl = of === threads ? tTable : cTable;
      return tbl.heads(key, member ? field + "/" + member : field)[0]?.stamp ?? null;
    },
  };
  return look;
}

function deletionModel() {
  const written = new Set<CommentKey>(), deleted = new Set<CommentKey>(), covered = new Set<CommentKey>();
  return { written, deleted, covered, read() {
    const visible = [...written].filter(id => !deleted.has(id)).sort();
    const hidden = covered.size > 0 && visible.every(id => covered.has(id));
    return { hidden, returned: covered.size > 0 && !hidden, visible, deleted: [...deleted].sort() };
  } };
}

test("3,000 shuffled deliveries of offline changes on three devices match the coverage model after restarts, for one and two people", { tags: ["comment.delete"] }, async () => {
  const random = new World(817);
  for (let scenario = 0; scenario < 30; scenario++) {
    const model = deletionModel();
    const { one, all, meet } = await start(["gh-ann", "gh-ann", scenario % 2 ? "gh-bo" : "gh-ann"]);
    const { out: { thread, comment: root } } = await one.call(createComment, { on: { item: NOTE_A }, text: "Root" });
    model.written.add(root);
    await meet();
    for (const [i, who] of all.entries()) {
      const known = [root];
      for (let j = random.below(3); j >= 0; j--) {
        const { out: { comment } } = await who.call(replyTo, { thread, after: random.pick(known.filter(id => !model.deleted.has(id))), text: `Answer ${i}/${j}` });
        known.push(comment);
        model.written.add(comment);
        if (random.below(2)) {
          await hide(who, thread, comment);
          model.deleted.add(comment);
          if (random.below(2)) {
            await bringBack(who, comment);
            model.deleted.delete(comment);
          }
        }
      }
      if (random.below(2)) {
        await who.call(resolveThread, { thread }, { expect: who.thread(thread)!.$.revision });
        if (random.below(2)) await who.call(reopenThread, { thread });
      }
      if (i === 0 || (who.device.person === "gh-ann" && random.below(2))) {
        await hideThread(who, thread);
        if (random.below(4) === 0) {
          await restart(who);
          await bringBackThread(who, thread);
        } else for (const id of known) model.covered.add(id);
      }
    }
    await meet();
    const expected = model.read();
    const snapshot = (look: CommentRead) => {
      const view = readThread(look, thread);
      return {
        hidden: !view.thread, returned: !!view.deletedBeforeReply,
        visible: view.visible.map(c => c.comment).sort(), deleted: view.deleted.map(c => c.comment).sort(),
      };
    };
    const byAct = new Map<string, Act>();
    for (const who of all) {
      await restart(who);
      assert.deepEqual(snapshot(who.device.orbit.store.lookUp), expected, `disk scenario ${scenario}`);
      for (const act of committedActs(who.device) as unknown as readonly Act[]) byAct.set(act.act, act);
      await who.device.close();
    }
    const shuffled = [...byAct.values()];
    for (let i = 0; i < 100; i++) {
      for (let j = shuffled.length - 1; j > 0; j--) {
        const k = random.below(j + 1);
        [shuffled[j], shuffled[k]] = [shuffled[k]!, shuffled[j]!];
      }
      assert.deepEqual(snapshot(replay(shuffled)), expected, `scenario ${scenario}, order ${i}`);
    }
  }
});

test("ops.undo on comment.create, comment.reply (person and agent), delete and delete-thread works across restarts", { tags: ["comment.delete", "comment.agent-write"] }, async () => {
  const { one } = await start(["gh-ann"]);
  const press = () => one.device.orbit.press();

  const created = await one.call(createComment, { on: { item: NOTE_A }, text: "Solo create to undo" });
  const undoneCreate = await one.call(
    undo,
    { act: created.act! },
    { press: press(), expect: [one.comment(created.out.comment)!.$.revision, one.thread(created.out.thread)!.$.revision] },
  );
  assert.equal(undoneCreate.out.undone, 2);
  assert.equal(one.comment(created.out.comment), undefined);
  assert.equal(one.thread(created.out.thread), undefined);

  const kept = await one.call(createComment, { on: { item: NOTE_A }, text: "Keep this thread" });
  const thread = kept.out.thread;
  const personReply = await one.call(replyTo, { thread, text: "My own reply" }, { expect: one.thread(thread)!.$.revision });
  const undonePersonReply = await one.call(
    undo,
    { act: personReply.act! },
    { press: press(), expect: [one.comment(personReply.out.comment)!.$.revision, one.thread(thread)!.$.revision] },
  );
  assert.ok(undonePersonReply.out.undone >= 2);
  assert.equal(one.comment(personReply.out.comment), undefined);
  assert.equal(one.thread(thread)!.last, kept.out.comment);

  const agentReply = await one.as(AGENT)(replyTo, { thread, text: "Agent reply to undo after restart" }, { expect: one.thread(thread)!.$.revision });
  await one.device.close();
  await one.open();

  const undoneAgentReply = await one.call(
    undo,
    { act: agentReply.act! },
    { press: press(), expect: [one.comment(agentReply.out.comment)!.$.revision, one.thread(thread)!.$.revision] },
  );
  assert.ok(undoneAgentReply.out.undone >= 2);
  assert.equal(one.comment(agentReply.out.comment), undefined);
  assert.equal(one.thread(thread)!.last, kept.out.comment);

  const delComment = await one.call(
    deleteComment,
    { comment: kept.out.comment },
    { expect: [one.comment(kept.out.comment)!.$.revision, one.thread(thread)!.$.revision] },
  );
  await one.device.close();
  await one.open();
  assert.equal(one.comment(kept.out.comment), undefined);

  const trashedAfterRestart = one.device.orbit.store.lookUp.deleted(comments, kept.out.comment)!;
  const undoneDelete = await one.call(
    undo,
    { act: delComment.act! },
    { press: press(), expect: [trashedAfterRestart.$.revision, one.thread(thread)!.$.revision] },
  );
  assert.ok(undoneDelete.out.undone >= 1);
  assert.equal(one.comment(kept.out.comment)?.said.text, "Keep this thread");
  assert.equal(one.thread(thread)!.last, kept.out.comment);

  const delThread = await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await one.device.close();
  await one.open();
  assert.equal(viewOf(one, thread).thread, undefined);

  const trashedThread = viewOf(one, thread).deletedThread!;
  const undoneDeleteThread = await one.call(
    undo,
    { act: delThread.act! },
    { press: press(), expect: trashedThread.$.revision },
  );
  assert.equal(undoneDeleteThread.out.undone, 1);
  assert.equal(one.thread(thread)?.on, NOTE_A);
});

test("agent deletes and restores own comments and threads without asking, person Undo restores every word, and unauthorized agents are still refused", { tags: ["comment.delete", "comment.agent-write", "comment.react"] }, async () => {
  assert.equal(reactTo.agent, "may");
  assert.equal(listWordings.agent, "may");
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const press = () => one.device.orbit.press();
  const otherAgent: By = { person: "gh-ann", agent: { id: "codex" } };
  const boAgent: By = { person: "gh-bo", agent: { id: "alphaino" } };

  const personThread = await one.call(createComment, { on: { item: NOTE_A }, text: "Person root" });
  const agentThread = await one.as(AGENT)(createComment, { on: { item: NOTE_A }, text: "Agent root words" });
  const agentReply = await one.as(AGENT)(
    replyTo,
    { thread: agentThread.out.thread, after: agentThread.out.comment, text: "Agent reply words" },
    { expect: one.thread(agentThread.out.thread)!.$.revision },
  );
  await meet();

  const pairOf = (id: CommentKey, th: ThreadKey) => [one.comment(id)!.$.revision, one.thread(th)!.$.revision] as const;

  const delComment = await one.as(AGENT)(
    deleteComment,
    { comment: agentReply.out.comment },
    { expect: pairOf(agentReply.out.comment, agentThread.out.thread) },
  );
  assert.equal(one.comment(agentReply.out.comment), undefined);
  assert.equal([...one.device.orbit.me.all(questions)].length, 0);

  const trashedReply = one.device.orbit.store.lookUp.deleted(comments, agentReply.out.comment)!;
  await one.call(
    undo,
    { act: delComment.act! },
    { press: press(), expect: [trashedReply.$.revision, one.thread(agentThread.out.thread)!.$.revision] },
  );
  assert.equal(one.comment(agentReply.out.comment)?.said.text, "Agent reply words");

  await one.as(AGENT)(
    deleteComment,
    { comment: agentReply.out.comment },
    { expect: pairOf(agentReply.out.comment, agentThread.out.thread) },
  );
  const trashedReplyAgain = one.device.orbit.store.lookUp.deleted(comments, agentReply.out.comment)!;
  await assert.rejects(
    one.as(otherAgent)(restoreComment, { comment: agentReply.out.comment }, { expect: trashedReplyAgain.$.revision }),
    refused("not-yours"),
  );
  await one.as(AGENT)(restoreComment, { comment: agentReply.out.comment }, { expect: trashedReplyAgain.$.revision });
  assert.equal(one.comment(agentReply.out.comment)?.said.text, "Agent reply words");
  assert.equal([...one.device.orbit.me.all(questions)].length, 0);

  const delThread = await one.as(AGENT)(
    deleteThread,
    { thread: agentThread.out.thread },
    { expect: one.thread(agentThread.out.thread)!.$.revision },
  );
  assert.equal(viewOf(one, agentThread.out.thread).thread, undefined);
  assert.equal([...one.device.orbit.me.all(questions)].length, 0);

  const trashedThread = viewOf(one, agentThread.out.thread).deletedThread!;
  await one.call(undo, { act: delThread.act! }, { press: press(), expect: trashedThread.$.revision });
  assert.equal(one.comment(agentThread.out.comment)?.said.text, "Agent root words");
  assert.equal(one.comment(agentReply.out.comment)?.said.text, "Agent reply words");

  await one.as(AGENT)(
    deleteThread,
    { thread: agentThread.out.thread },
    { expect: one.thread(agentThread.out.thread)!.$.revision },
  );
  const trashedThreadAgain = viewOf(one, agentThread.out.thread).deletedThread!;
  await one.as(AGENT)(restoreThread, { thread: agentThread.out.thread }, { expect: trashedThreadAgain.$.revision });
  assert.equal(one.comment(agentThread.out.comment)?.said.text, "Agent root words");
  assert.equal(one.comment(agentReply.out.comment)?.said.text, "Agent reply words");

  await assert.rejects(
    one.as(AGENT)(deleteComment, { comment: personThread.out.comment }, { expect: pairOf(personThread.out.comment, personThread.out.thread) }),
    refused("not-yours"),
  );
  await assert.rejects(
    one.as(otherAgent)(deleteThread, { thread: agentThread.out.thread }, { expect: one.thread(agentThread.out.thread)!.$.revision }),
    refused("not-yours"),
  );
  await assert.rejects(
    two.as(boAgent)(deleteThread, { thread: agentThread.out.thread }, { expect: two.thread(agentThread.out.thread)!.$.revision }),
    refused("not-yours"),
  );
});
