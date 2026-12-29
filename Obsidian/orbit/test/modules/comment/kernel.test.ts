import assert from "node:assert/strict";
import test from "node:test";
import {
  commentModule, commentOf, comments, commentWindowDialog, createComment, openNew, openThread,
  reopenThread, replyTo, resolveThread, threadOf, threads,
  type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { createCommentModule, default as defaultCommentModule, type CommentOptions, type CommentWindow } from "../../../src/modules/comment/index.ts";
import { readable, standingOf } from "../../../src/modules/comment/rules.ts";
import { agentEntry, contract, implement, key, operation, resolveConflict, shape, undo, writes, type AgentEntry, type By, type Key, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";

const NOTE_A: Key<"file"> = "file:k7m2q9xd4p";
const NOTE_B: Key<"file"> = "file:p9x4m2q7kd";
const PRIVATE_NOTE: Key<"file"> = "file:secret9999";
const UNRESOLVED_NOTE: Key<"file"> = "file:pending001";
const TASK_A: Key<"task"> = "task:it12bhwxblp5xmmv";
const AGENT: By = { person: "gh-ann", agent: { id: "alphaino" } };

const defaultPrivacy: NonNullable<CommentOptions["privacy"]> = target =>
  target === PRIVATE_NOTE ? "private" : target === UNRESOLVED_NOTE ? "unknown" : "shared";

class CommentDevice extends BaseDevice {
  override setup() {
    return {
      ...super.setup(),
      workspace: { kind: this.person === "me" ? "solo" as const : "team" as const, name: "Harbour" },
    };
  }
}

interface StartOptions {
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
      of: commentModule,
      load: async () => ({
        default: useDefault
          ? defaultCommentModule
          : createCommentModule({ privacy: defaultPrivacy, ...modOpts }),
      }),
    };
    const modules = [commentMod, ...(options.extraModules ?? [])];
    const device = new CommentDevice(world, modules, person);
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

test("whole-note comment lifecycle persists across restart with real kernel stamps and exact Markdown", { tags: ["comment.write", "comment.reply", "comment.resolve", "comment.authorship"] }, async () => {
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

test("duplicate clicks and crash retries produce one record while key reuse with different text or note is refused", { tags: ["comment.send-once", "comment.write"] }, async () => {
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

test("selection and passage inputs refuse instead of widening to whole note, and raw file paths are rejected", { tags: ["comment.write", "comment.follow-note"] }, async () => {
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
  const { one, world } = await start(["me"], { extraModules: [client] });
  const { orbit } = one.device, { me } = orbit;
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await one.device.close(); });
  const first = (await one.call(createComment, { on: { item: TASK_A }, text: "Harbour fees" })).out;
  const secret = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Private journal" }, { key: "personal-note" })).out;
  const second = (await one.call(replyTo, { thread: first.thread, text: "Due today" })).out;
  const copy = readable(one.allComments().map(row => ({ name: "Ada", day: row.$.made.at!, text: row.said.text, private: row.$.private })));
  assert.ok(copy.includes("Harbour fees") && copy.includes("Due today"));
  assert.ok(!copy.includes("Private journal"));
  const open = (at?: Key) => entry.open({
    from: me, agent: { id: "reader" }, signal: stop.signal, bounds: () => ({ yes: true }), ...at ? { answer: { at } } : {},
  });
  for (const at of [undefined, first.thread, first.comment, TASK_A]) {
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
    assert.deepEqual(committedActs(one.device).map(line => line.act), before);
    assert.equal(one.comment(input.comment)?.said.text, input.text);
    assert.equal(one.thread(thread)?.resolved, true);
    scope = initial;
    await one.call(reopenThread, { thread });
    assert.equal(one.thread(thread)?.resolved, null);
  }
});

test("unresolved targets and the default unclassified module fail closed without writing", { tags: ["comment.write"] }, async () => {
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

test("reply, resolve, reopen and retries recheck thread privacy on private, unknown and unclassified scopes without writing or syncing", { tags: ["comment.write", "comment.reply", "comment.resolve", "comment.send-once"] }, async () => {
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

test("disputed thread destinations and target changes during async privacy lookup refuse without writing", { tags: ["comment.write", "comment.reply", "comment.resolve"] }, async () => {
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
            return defaultPrivacy(target, eye);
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

test("receipts refuse disputed destinations or wordings, root-as-reply, reply-as-root, dead threads and changed reply parents", { tags: ["comment.send-once", "comment.write", "comment.reply"] }, async () => {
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

test("kernel guard denials block unauthorized comment writes and reads", { tags: ["comment.write", "comment.reply"] }, async () => {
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

test("threads stay isolated by note and reject cross-thread replies or missing threads", { tags: ["comment.write", "comment.reply", "comment.follow-note"] }, async () => {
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

test("concurrent resolve and unseen reply preserve the reply and keep the thread open on every device", { tags: ["comment.resolve", "comment.reply"] }, async () => {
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
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const { out: { thread } } = await one.call(createComment, { on: { item: TASK_A }, text: "Which printer?" });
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

test("writing @ mentions in comment text creates only the comment record and triggers no implicit request", { tags: ["comment.write", "comment.reply"] }, async () => {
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

test("agent reply key compatibility deduplicates retries across devices and surfaces divergent wording", { tags: ["comment.send-once", "comment.agent-write"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-ann"]);
  const { out: { thread } } = await one.call(createComment, { on: { item: TASK_A }, text: "@AlphainO how many boxes?" });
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

test("crashing at every disk write step across create, reply, resolve and reopen recovers to one exact act on retry", { tags: ["comment.send-once", "comment.write", "comment.reply", "comment.resolve"] }, async () => {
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

test("undo rechecks the thread before taking back a reply or a new discussion", { tags: ["comment.write", "comment.reply"] }, async () => {
  let shared = true;
  const { one } = await start(["me"], { moduleOptions: { privacy: () => shared ? "shared" : "private" } });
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

test("undoing a resolve restores the open thread state", { tags: ["comment.resolve"] }, async () => {
  const { one } = await start(["me"]);
  const { out } = await one.call(createComment, { on: { item: NOTE_A }, text: "Check undo of resolve" });
  const resolved = await one.call(resolveThread, { thread: out.thread }, { expect: one.thread(out.thread)!.$.revision });
  assert.equal(one.thread(out.thread)!.resolved, true);
  await one.call(undo, { act: resolved.act! }, { expect: one.thread(out.thread)!.$.revision });
  assert.equal(one.thread(out.thread)!.resolved, null);
  assert.deepEqual(standingOf(one.thread(out.thread)!), { is: "open" });
});

test("window integration hook validates inputs, refuses when unbound, and delegates when wired", { tags: ["comment.write", "comment.jump"] }, async () => {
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

test("no comment operation requests external services and live views inspect only changed arrivals", { tags: ["comment.write", "comment.reply"] }, async () => {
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
