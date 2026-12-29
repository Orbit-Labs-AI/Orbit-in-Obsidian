import assert from "node:assert/strict";
import test from "node:test";
import {
  commentModule, commentOf, comments, commentWindowDialog, createComment, deleteComment, deleteThread,
  deleted as commentDeletedEvent, openNew, openThread, reopenThread, replyTo, resolveThread, restoreComment,
  restoreThread, restored as commentRestoredEvent, threadOf, threads,
  type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { createCommentModule, default as defaultCommentModule, type CommentOptions, type CommentWindow } from "../../../src/modules/comment/index.ts";
import { hasDeletedUnseen, linesOf, readThread, standingOf, type CommentRead } from "../../../src/modules/comment/rules.ts";
import { agentEntry, agree, contract, implement, questions, resolveConflict, undo, type Act, type By, type Key, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { Order, stampOf } from "../../../src/kernel/store/seen.ts";
import { Table } from "../../../src/kernel/store/table.ts";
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
  assert.equal(initialThread.anchor, null);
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
  assert.equal(reloadedThread.anchor, null);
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
    refused("no-passage"),
  );
  await assert.rejects(
    one.call(createComment, { on: { at: "p:0/0:5", since: "v1" }, text: "Anchored passage" }),
    refused("no-passage"),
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

test("private notes, unresolved targets and default unclassified module fail closed without writing", { tags: ["comment.write"] }, async () => {
  const { one } = await start(["me"]);
  await assert.rejects(
    one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Private remark" }),
    refused("private"),
  );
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

    await assert.rejects(one.call(createComment, { on: { item: NOTE_A }, text: "Secret root", comment: commentOf("sec-root") }, { key: "sec-root" }), refused("private"));
    await assert.rejects(one.call(createComment, { on: { item: NOTE_A }, text: "Secret root", comment: commentOf("sec-root") }, { key: "sec-root" }), refused("private"));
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

    assert.equal(checked.length, 11);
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
    moduleOptions: index => index === 0 ? { myIds: by => [by.person, "legacy-ann"] } : {},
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
  assert.equal(readThread(one.device.orbit.store.lookUp, thread).last, first.out.comment);
  const trashedAgentReply = one.device.orbit.store.lookUp.deleted(comments, reply.out.comment)!;
  await one.call(restoreComment, { comment: reply.out.comment }, { expect: trashedAgentReply.$.revision });
  assert.equal(one.comment(reply.out.comment)?.said.text, "Agent answer");
  assert.equal(readThread(one.device.orbit.store.lookUp, thread).last, reply.out.comment);

  await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await meet();
  for (const who of [one, two]) {
    assert.equal(who.thread(thread), undefined);
    assert.equal(who.device.orbit.me.fate(threads, thread), "deleted");
  }
  const trashedThread = one.device.orbit.store.lookUp.deleted(threads, thread)!;
  await one.call(restoreThread, { thread }, { expect: trashedThread.$.revision });
  await meet();
  for (const who of [one, two]) {
    assert.equal(who.thread(thread)?.on, NOTE_A);
    assert.equal(who.allComments().length, 2);
  }
});

test("delete and restore enforce author, agent ask-first, unknown authors, private notes and stale revisions", { tags: ["comment.delete", "comment.agent-write", "comment.authorship"] }, async () => {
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
  await assert.rejects(one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { expect: pairOf(one, agentReply.out.comment) }), refused("ask-first"));

  const agentDeleteInput = { comment: agentReply.out.comment };
  const agentExpect = [one.comment(agentReply.out.comment)!.$.revision, one.thread(thread)!.$.revision];
  const dry = await one.as(AGENT)(deleteComment, agentDeleteInput, { dry: true, key: "agent-del-1", expect: agentExpect });
  assert.ok(dry.plan?.seal);
  await assert.rejects(
    one.as(AGENT)(deleteComment, agentDeleteInput, { key: "agent-del-1", plan: dry.plan!.seal, expect: agentExpect }),
    refused("ask-first"),
  );
  const question = [...one.device.orbit.me.all(questions)].find(q => q.plan.seal === dry.plan!.seal)!;
  assert.ok(question);
  await one.call(agree, { question: question.key }, { press: one.device.orbit.press() });
  await one.as(AGENT)(deleteComment, agentDeleteInput, { key: "agent-del-1", plan: dry.plan!.seal, expect: agentExpect });
  assert.equal(one.comment(agentReply.out.comment), undefined);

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

  for (visibility of ["private", "unknown"] as const) {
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
  visibility = "private";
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
  const dry = await one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { dry: true, key: "ag-del-stale", expect: stalePair });
  await assert.rejects(
    one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { key: "ag-del-stale", plan: dry.plan!.seal, expect: stalePair }),
    refused("ask-first"),
  );
  const q = [...one.device.orbit.me.all(questions)].find(item => item.plan.seal === dry.plan!.seal)!;
  await one.call(agree, { question: q.key }, { press: one.device.orbit.press() });
  await one.call(replyTo, { thread, text: "New reply after approval" });
  const actsAfterReply = committedActs(one.device).length;
  await assert.rejects(
    one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { key: "ag-del-stale", plan: dry.plan!.seal, expect: stalePair }),
    refused("changed"),
  );
  await assert.rejects(
    one.as(AGENT)(deleteComment, { comment: agentReply.out.comment }, { key: "ag-del-stale", plan: dry.plan!.seal, expect: stalePair[0] }),
    refused("unseen"),
  );
  assert.equal(committedActs(one.device).length, actsAfterReply);
});

test("authorship credit: uncredited me stays device-local, identity.author credits person+device and refuses revoked authors", { tags: ["comment.delete", "comment.authorship"] }, async () => {
  const uncredited = await start(["me", "me"]);
  const solo = await uncredited.one.call(createComment, { on: { item: NOTE_A }, text: "Device one only" });
  await uncredited.meet();
  await assert.rejects(
    uncredited.two.call(deleteComment, { comment: solo.out.comment }, { expect: [uncredited.two.comment(solo.out.comment)!.$.revision, uncredited.two.thread(solo.out.thread)!.$.revision] }),
    refused("not-yours"),
  );
  await assert.rejects(
    uncredited.two.call(deleteThread, { thread: solo.out.thread }, { expect: uncredited.two.thread(solo.out.thread)!.$.revision }),
    refused("not-yours"),
  );
  await uncredited.one.call(deleteComment, { comment: solo.out.comment }, { expect: [uncredited.one.comment(solo.out.comment)!.$.revision, uncredited.one.thread(solo.out.thread)!.$.revision] });
  assert.equal(uncredited.one.comment(solo.out.comment), undefined);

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

  revokedDevice = credited.one.device.orbit.store.device;
  await assert.rejects(
    credited.two.call(deleteComment, { comment: shared.out.comment }, { expect: [credited.two.comment(shared.out.comment)!.$.revision, credited.two.thread(shared.out.thread)!.$.revision] }),
    refused("not-yours"),
  );
});

test("deleted here, answered there: comment and thread stay visible in both arrival orders, survive restarts, respect Tuesday replies and converge across 3 devices", { tags: ["comment.delete"] }, async () => {
  for (const mode of ["comment-after", "comment-thread-reply", "thread"] as const) {
    for (const order of ["delete-first", "reply-first"] as const) {
      const { one, two, hub, world } = await start(["gh-ann", "gh-bo"]);
      const syncInOrder = async (devices: readonly (typeof one)[]) => {
        for (let round = 0; round < 2; round++) {
          for (const d of devices) { await world.finish(hub.meet(d.device, "git")); await world.run(); }
        }
      };
      const first = await one.call(createComment, { on: { item: NOTE_A }, text: "Original words" });
      const thread = first.out.thread, root = first.out.comment;
      await syncInOrder([one, two]);

      if (mode === "thread") {
        await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
      } else {
        await one.call(deleteComment, { comment: root }, { expect: [one.comment(root)!.$.revision, one.thread(thread)!.$.revision] });
      }
      const reply = await two.call(
        replyTo,
        { thread, ...(mode === "comment-after" ? { after: root } : {}), text: "Unseen reply" },
        { expect: two.thread(thread)!.$.revision },
      );

      await one.device.close();
      await one.open();
      await syncInOrder(order === "delete-first" ? [one, two] : [two, one]);

      for (const who of [one, two]) {
        const view = readThread(who.device.orbit.store.lookUp, thread);
        assert.ok(view.thread, `${mode}/${order}: thread visible`);
        assert.equal(who.thread(thread)!.last, reply.out.comment, `${mode}/${order}: threads.last never offline null`);
        assert.equal(view.last, reply.out.comment, `${mode}/${order}: readThread.last is reply`);
        assert.deepEqual(view.visible.map(v => v.comment.comment), [root, reply.out.comment]);
        if (mode === "thread") {
          assert.equal(view.deletedBeforeReply?.by?.person, "gh-ann");
          await assert.rejects(who.call(restoreThread, { thread }, { expect: who.thread(thread)!.$.revision }), refused("stale"));
        } else {
          assert.equal(view.visible[0]!.deletedBeforeReply?.by?.person, "gh-ann");
          assert.equal(view.deleted.length, 0);
        }
      }

      if (mode !== "thread") {
        const rootNow = readThread(one.device.orbit.store.lookUp, thread).visible[0]!.comment;
        await one.call(deleteComment, { comment: root }, { expect: [rootNow.$.revision, one.thread(thread)!.$.revision] });
        await syncInOrder([one, two]);
        for (const who of [one, two]) {
          const view = readThread(who.device.orbit.store.lookUp, thread);
          assert.deepEqual(view.visible.map(v => v.comment.comment), [reply.out.comment]);
          assert.deepEqual(view.deleted.map(c => c.comment), [root]);
          assert.equal(view.last, reply.out.comment);
        }
      }
    }
  }

  const samePerson = await start(["me", "me"], {
    moduleOptions: () => ({
      identity: { author: wrote => (wrote.device && wrote.by?.person === "me" ? "gh-ann" : null), mine: () => ["gh-ann"] },
    }),
  });
  const root2 = await samePerson.one.call(createComment, { on: { item: NOTE_A }, text: "Same person two devices" });
  await samePerson.meet();
  await samePerson.one.call(deleteThread, { thread: root2.out.thread }, { expect: samePerson.one.thread(root2.out.thread)!.$.revision });
  await samePerson.two.call(replyTo, { thread: root2.out.thread, text: "My other device replied" }, { expect: samePerson.two.thread(root2.out.thread)!.$.revision });
  await samePerson.meet();
  assert.equal(readThread(samePerson.one.device.orbit.store.lookUp, root2.out.thread).deletedBeforeReply?.by?.person, "me");
  await samePerson.one.call(deleteThread, { thread: root2.out.thread }, { expect: samePerson.one.thread(root2.out.thread)!.$.revision });
  await samePerson.meet();
  assert.equal(samePerson.one.thread(root2.out.thread), undefined);
  assert.equal(samePerson.two.thread(root2.out.thread), undefined);

  const three = await start(["gh-ann", "gh-bo", "gh-cy"]);
  const [ann, bo, cy] = three.all as [typeof three.one, typeof three.one, typeof three.one];
  const syncPair = async (pair: readonly (typeof ann)[]) => {
    for (let r = 0; r < 2; r++) for (const d of pair) { await three.world.finish(three.hub.meet(d.device, "git")); await three.world.run(); }
  };
  const c1 = await ann.call(createComment, { on: { item: NOTE_A }, text: "Root across three" });
  const t3 = c1.out.thread;
  await three.meet();

  await ann.call(deleteComment, { comment: c1.out.comment }, { expect: [ann.comment(c1.out.comment)!.$.revision, ann.thread(t3)!.$.revision] });
  const c2 = await bo.call(replyTo, { thread: t3, text: "Bo offline" }, { expect: bo.thread(t3)!.$.revision });
  const c3 = await cy.call(replyTo, { thread: t3, text: "Cy offline" }, { expect: cy.thread(t3)!.$.revision });

  await syncPair([ann, bo]);
  assert.deepEqual(readThread(ann.device.orbit.store.lookUp, t3).visible.map(v => v.comment.comment), [c1.out.comment, c2.out.comment]);
  const c1Resurfaced = readThread(ann.device.orbit.store.lookUp, t3).visible[0]!.comment;
  await ann.call(deleteComment, { comment: c1.out.comment }, { expect: [c1Resurfaced.$.revision, ann.thread(t3)!.$.revision] });
  await syncPair([ann, bo]);
  assert.deepEqual(readThread(bo.device.orbit.store.lookUp, t3).visible.map(v => v.comment.comment), [c2.out.comment]);

  await three.meet();
  for (const who of [ann, bo, cy]) {
    const view = readThread(who.device.orbit.store.lookUp, t3);
    assert.deepEqual(view.visible.map(v => v.comment.comment), [c1.out.comment, c2.out.comment, c3.out.comment]);
    assert.equal(view.visible[0]!.deletedBeforeReply?.by?.person, "gh-ann");
  }

  const c1Again = readThread(ann.device.orbit.store.lookUp, t3).visible[0]!.comment;
  await ann.call(deleteComment, { comment: c1.out.comment }, { expect: [c1Again.$.revision, ann.thread(t3)!.$.revision] });
  await three.meet();
  for (const who of [ann, bo, cy]) {
    const view = readThread(who.device.orbit.store.lookUp, t3);
    assert.deepEqual(view.visible.map(v => v.comment.comment), [c2.out.comment, c3.out.comment]);
    assert.deepEqual(view.deleted.map(c => c.comment), [c1.out.comment]);
  }

  const tuesday = await start(["gh-ann", "gh-bo", "gh-cy"]);
  const [a2, b2, cy2] = tuesday.all as [typeof tuesday.one, typeof tuesday.one, typeof tuesday.one];
  const sync2 = async (pair: readonly (typeof a2)[]) => {
    for (let r = 0; r < 2; r++) for (const d of pair) { await tuesday.world.finish(tuesday.hub.meet(d.device, "git")); await tuesday.world.run(); }
  };
  const m1 = await a2.call(createComment, { on: { item: NOTE_A }, text: "Monday" });
  await tuesday.meet();
  await a2.call(deleteComment, { comment: m1.out.comment }, { expect: [a2.comment(m1.out.comment)!.$.revision, a2.thread(m1.out.thread)!.$.revision] });
  await sync2([a2, b2]);
  const tueReply = await b2.call(replyTo, { thread: m1.out.thread, text: "Tuesday reply after delete" }, { expect: b2.thread(m1.out.thread)!.$.revision });
  await sync2([a2, b2]);
  assert.deepEqual(readThread(b2.device.orbit.store.lookUp, m1.out.thread).visible.map(v => v.comment.comment), [tueReply.out.comment]);
  const offCy = await cy2.call(replyTo, { thread: m1.out.thread, text: "Cy offline since Monday" }, { expect: cy2.thread(m1.out.thread)!.$.revision });
  await tuesday.meet();
  for (const who of [a2, b2, cy2]) {
    const view = readThread(who.device.orbit.store.lookUp, m1.out.thread);
    assert.deepEqual(view.visible.map(v => v.comment.comment), [m1.out.comment, tueReply.out.comment, offCy.out.comment]);
    assert.equal(view.visible[0]!.deletedBeforeReply?.by?.person, "gh-ann");
  }
});

test("2,000 random arrival orders across 3 devices converge to the exact same thread state", { tags: ["comment.delete"] }, async () => {
  const { all, hub, world, meet } = await start(["gh-ann", "gh-bo", "gh-cy"]);
  const [ann, bo, cy] = all as [typeof all[0], typeof all[0], typeof all[0]];
  const syncPair = async (pair: readonly (typeof ann)[]) => {
    for (let r = 0; r < 2; r++) for (const d of pair) { await world.finish(hub.meet(d.device, "git")); await world.run(); }
  };
  const r1 = await ann.call(createComment, { on: { item: NOTE_A }, text: "R1" });
  const t = r1.out.thread;
  const r2 = await ann.call(createComment, { on: { item: NOTE_B }, text: "T2 root" });
  const t2 = r2.out.thread;
  await meet();
  const c2 = await bo.call(replyTo, { thread: t, after: r1.out.comment, text: "R2" });
  await meet();

  await ann.call(deleteComment, { comment: r1.out.comment }, { expect: [ann.comment(r1.out.comment)!.$.revision, ann.thread(t)!.$.revision] });
  await ann.call(deleteThread, { thread: t2 }, { expect: ann.thread(t2)!.$.revision });
  const c3 = await bo.call(replyTo, { thread: t, text: "R3 offline" });
  const c4 = await cy.call(replyTo, { thread: t, after: c2.out.comment, text: "R4 offline" });
  await bo.call(replyTo, { thread: t2, text: "T2 reply offline" });
  await syncPair([ann, bo]);
  await bo.call(deleteComment, { comment: c2.out.comment }, { expect: [bo.comment(c2.out.comment)!.$.revision, bo.thread(t)!.$.revision] });
  await cy.call(replyTo, { thread: t, text: "R5 cy follow-up" });
  await cy.call(replyTo, { thread: t2, text: "T2 cy reply" });
  await meet();

  const snapshotOf = (look: CommentRead) => [t, t2].map(id => {
    const view = readThread(look, id);
    return {
      id,
      threadPresent: Boolean(view.thread),
      threadLast: view.thread?.last ?? null,
      threadDeletedBy: view.deletedBeforeReply?.act ?? null,
      visible: view.visible.map(v => [v.comment.comment, v.deletedBeforeReply?.act ?? null]),
      deleted: view.deleted.map(c => c.comment),
      last: view.last,
    };
  });
  const expected = snapshotOf(ann.device.orbit.store.lookUp);
  assert.deepEqual(snapshotOf(bo.device.orbit.store.lookUp), expected);
  assert.deepEqual(snapshotOf(cy.device.orbit.store.lookUp), expected);
  assert.ok(expected[0]!.visible.some(([id]) => id === c3.out.comment));
  assert.ok(expected[0]!.visible.some(([id]) => id === c4.out.comment));
  assert.ok(expected[1]!.threadPresent && expected[1]!.threadDeletedBy);

  const byAct = new Map<string, Act>();
  for (const who of [ann, bo, cy]) for (const act of committedActs(who.device) as unknown as readonly Act[]) byAct.set(act.act, act);
  const allActs = [...byAct.values()];
  assert.ok(allActs.length >= 8);

  let seed = 0x12345678;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const replayOnce = (ordered: readonly Act[]) => {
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
      deleted: (of, key) => (of === threads ? tTable.deleted(key) : cTable.deleted(key)) as any,
      all: of => (of === threads ? tTable.all() : cTable.all()) as any,
      deletedOf: of => (of === threads ? tTable.deletedOf() : cTable.deletedOf()) as any,
      wrote: (of, key, field, member) => {
        const tbl = of === threads ? tTable : cTable;
        return tbl.heads(key, member ? field + "/" + member : field)[0]?.stamp ?? null;
      },
      fate: (of, key) => {
        const f = (of === threads ? tTable : cTable).fate(key);
        return f === "travelling" ? "unknown" : f;
      },
    };
    return snapshotOf(look);
  };

  for (let i = 0; i < 2000; i++) {
    const shuffled = [...allActs];
    for (let j = shuffled.length - 1; j > 0; j--) {
      const k = Math.floor(nextRand() * (j + 1));
      [shuffled[j], shuffled[k]] = [shuffled[k]!, shuffled[j]!];
    }
    assert.deepEqual(replayOnce(shuffled), expected, `mismatch on random order #${i}`);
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
  assert.equal(one.thread(thread), undefined);

  const trashedThread = one.device.orbit.store.lookUp.deleted(threads, thread)!;
  const undoneDeleteThread = await one.call(
    undo,
    { act: delThread.act! },
    { press: press(), expect: trashedThread.$.revision },
  );
  assert.equal(undoneDeleteThread.out.undone, 1);
  assert.equal(one.thread(thread)?.on, NOTE_A);
});
