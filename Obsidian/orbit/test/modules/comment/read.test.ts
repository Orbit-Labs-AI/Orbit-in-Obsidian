import assert from "node:assert/strict";
import test from "node:test";
import { anchorModule, passages, seen, type AnchorKey } from "../../../src/contracts/anchor.ts";
import { itemRules, type ItemRule, type ItemTalk } from "../../../src/contracts/comment-items.ts";
import {
  commentModule, commentOf, comments, createComment, deleteComment, deleteThread, getThread,
  listThreads, replyTo, resolveThread, threads,
  type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { documentModule, ensureFile, fileRegister, registeredFiles, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { identityModule, known } from "../../../src/contracts/identity.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, taskModule, tasks } from "../../../src/contracts/task.ts";
import {
  agentEntry, contract, give, implement, resolveConflict,
  type AgentEntry, type By, type Key, type Module, type Operation, type Options, type Setup,
} from "../../../src/kernel/index.ts";
import { createCommentModule, type CommentOptions } from "../../../src/modules/comment/index.ts";
import { readOneThread } from "../../../src/modules/comment/read/get.ts";
import { readThreadList } from "../../../src/modules/comment/read/list.ts";
import { wireCommentModule } from "../../../src/modules/comment/wire.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";
import { sharedRegister } from "../document/harness.ts";

const NOTE: Key<"file"> = "file:k7m2q9xd4p";
const NOTE_B: Key<"file"> = "file:m8n3r0ye5q";
const PRIVATE_NOTE: Key<"file"> = "file:privnote01";
const SECRET_MSG = "message:hidden00001" as Key;
const OPEN_MSG = "message:open0000001" as Key;
const CLOSED_MSG = "message:closed00001" as Key;
const DELETED_MSG = "message:gone0000001" as Key;
const PRIVATE_MSG = "message:priv0000001" as Key;

class ReadDevice extends BaseDevice {
  readonly #workspace: Setup["workspace"];
  readonly #extraServices: Setup["services"];
  readonly #language: "zh" | "en";
  readonly #teamPrivate: boolean;

  constructor(
    world: World,
    modules: readonly Module[],
    person: string,
    options: {
      readonly workspace?: Setup["workspace"] | undefined;
      readonly services?: Setup["services"] | undefined;
      readonly language?: "zh" | "en" | undefined;
      readonly carrier?: ReturnType<typeof carrier> | undefined;
      readonly teamPrivate?: boolean | undefined;
    } = {},
  ) {
    super(world, modules, person, options.carrier ? { carrier: options.carrier } : {});
    this.#workspace = options.workspace ?? { kind: person === "me" ? "solo" : "team", name: "Harbour" };
    this.#extraServices = options.services;
    this.#language = options.language ?? "en";
    this.#teamPrivate = Boolean(options.teamPrivate);
  }

  override host() {
    const base = super.host();
    return this.#teamPrivate ? { ...base, privacy: { sharedSync: true, tell: () => {} } } : base;
  }

  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      workspace: this.#workspace,
      language: this.#language,
      ...(this.#extraServices ? { services: [...this.#extraServices, ...(base.services ?? [])] } : {}),
    };
  }
}

const defaultPrivacy: NonNullable<CommentOptions["privacy"]> = target =>
  target === PRIVATE_NOTE || target === PRIVATE_MSG ? "private" : "shared";

async function startSimple(
  people: readonly string[],
  options: {
    readonly workspace?: Setup["workspace"];
    readonly language?: "zh" | "en";
    readonly commentOptions?: CommentOptions;
    readonly sharedNotes?: boolean;
    readonly extraModules?: readonly Module[];
    readonly carrier?: ReturnType<typeof carrier>;
    readonly teamPrivate?: boolean;
  } = {},
) {
  const world = new World(17);
  const hub = new Hub(world);
  const all = await Promise.all(people.map(async person => {
    const commentMod: Module = {
      of: commentModule,
      load: async () => ({ default: createCommentModule({ privacy: defaultPrivacy, ...options.commentOptions }) }),
    };
    const mods = [commentMod, ...(options.sharedNotes ? [sharedRegister] : []), ...(options.extraModules ?? [])];
    const device = new ReadDevice(world, mods, person, {
      workspace: options.workspace,
      language: options.language,
      carrier: options.carrier,
      teamPrivate: options.teamPrivate,
    });
    await device.open();
    if (options.sharedNotes) {
      await world.finish(device.orbit.part("document").start());
      await world.finish(device.orbit.store.commit({
        by: device.orbit.me.by, via: "test", op: "document.register",
        do: [NOTE, NOTE_B].map((id, index) => ({
          in: registeredFiles.id, id, made: true, set: { path: `Notes/Shared-${index}.md`, gone: false, sameAs: null, sharedKeys: [] }, seen: [],
        })),
      }, device.orbit.me.signal));
    }
    await world.finish(device.orbit.part("comment").start());
    const call = <I, O>(op: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
      world.finish(device.orbit.me.call(op, input, callOptions));
    const as = (by: By) => <I, O>(op: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
      world.finish(device.orbit.as(by, "agent").call(op, input, callOptions));
    return { device, call, as };
  }));
  const meet = async () => {
    for (let round = 0; round < 2; round++) {
      for (const { device } of all) {
        await world.finish(hub.meet(device, "git"));
        await world.run();
      }
    }
  };
  return { world, all, meet };
}

async function startWired(
  seed: number,
  options: {
    readonly person?: string;
    readonly workspace?: Setup["workspace"];
    readonly language?: "zh" | "en";
    readonly withTasks?: boolean;
    readonly teamPrivate?: boolean;
    readonly comment?: Module;
    readonly carrier?: ReturnType<typeof carrier>;
    readonly world?: World;
    readonly extraModules?: readonly Module[];
  } = {},
) {
  const world = options.world ?? new World(seed);
  const waitOnWorld = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const cancel = world.later(ms, () => { signal?.removeEventListener("abort", onAbort); resolve(); });
    const onAbort = () => { cancel(); resolve(); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const services = createTestServices({
    clock: { now: () => world.now, wait: waitOnWorld, woke: () => {}, frame: () => waitOnWorld(0), idle: () => waitOnWorld(0) },
    person: options.person ?? "me",
  });
  const modules: Module[] = [
    ...services.modules,
    ...(options.extraModules ?? []),
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    ...(options.withTasks ? [
      { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
      { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
      { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
      { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    ] : []),
    options.comment ?? { of: commentModule, load: async () => ({ default: wireCommentModule }) },
  ];
  const device = new ReadDevice(world, modules, options.person ?? "me", {
    workspace: options.workspace ?? { kind: "solo", name: "Harbour" },
    language: options.language ?? "en",
    services: services.entries,
    carrier: options.carrier,
    teamPrivate: options.teamPrivate,
  });
  let opened = false;
  const open = async () => {
    await device.open();
    opened = true;
    await world.finish(services.attach(device.orbit));
    for (const id of ["document", "anchor", ...(options.withTasks ? ["editor", "detail", "project", "task"] : []), "comment"]) {
      await world.finish(device.orbit.part(id).start());
    }
    await world.run();
  };
  const anchorApi = () => {
    const stop = new AbortController();
    let code: any;
    const unsub = device.orbit.stay(device.orbit.me, stop.signal).items(anchorModule.points[0]!, items => {
      if (items[0]?.code) code = items[0].code;
    });
    unsub();
    stop.abort();
    return code;
  };
  const close = async () => {
    await services.dispose();
    if (opened) await device.close();
  };
  return { world, services, device, open, anchorApi, close };
}

test("comment.get reads comments, reply links, deleted placeholders without words, and paginates with strict cursor refusal", { tags: ["comment.agent-read"] }, async () => {
  const { all: [one] } = await startSimple(["me"]);
  const { out: first } = await one!.call(createComment, { on: { item: NOTE }, text: "First secret line" });
  const { out: second } = await one!.call(replyTo, { thread: first.thread, after: first.comment, text: "Second reply" });
  const { out: third } = await one!.call(replyTo, { thread: first.thread, text: "Third reply" });

  await one!.call(deleteComment, { comment: first.comment }, {
    expect: [one!.device.orbit.me.get(comments, first.comment)!.$ .revision, one!.device.orbit.me.get(threads, first.thread)!.$.revision],
  });

  const full = (await one!.call(getThread, { thread: first.thread })).out;
  assert.equal(full.thread, first.thread);
  assert.equal(full.on, NOTE);
  assert.equal(full.state, "open");
  assert.equal(full.all, 3);
  assert.equal(full.more, null);
  assert.deepEqual(
    full.comments.map(c => [c.comment, c.is, c.text, c.after]),
    [
      [first.comment, "deleted", null, null],
      [second.comment, "here", "Second reply", first.comment],
      [third.comment, "here", "Third reply", null],
    ],
  );
  assert.ok(!JSON.stringify(full).includes("First secret line"));

  const page1 = (await one!.call(getThread, { thread: first.thread, most: 2 })).out;
  assert.equal(page1.comments.length, 2);
  assert.equal(page1.all, 3);
  assert.equal(page1.more, second.comment);

  const page2 = (await one!.call(getThread, { thread: first.thread, after: page1.more!, most: 2 })).out;
  assert.deepEqual(page2.comments.map(c => c.comment), [third.comment]);
  assert.equal(page2.more, null);

  await assert.rejects(one!.call(getThread, { thread: first.thread, after: "comment:notpresent1" }), { code: "stale" });
  await one!.device.close();
});

test("comment.get returns missing for deleted threads, private notes, hidden items, and another person's agent", { tags: ["comment.agent-read"] }, async () => {
  const words = (en: string) => ({ en, zh: en });
  let started = false;
  const msgContract = contract({
    id: "messages",
    name: words("Messages"),
    what: words("Messages"),
    gives: [give(itemRules, { id: "messages.talk", feature: "comment.in-item", data: { kind: "message" } })],
  });
  const available = new Set<Key>([SECRET_MSG, DELETED_MSG, CLOSED_MSG]);
  const seen: string[] = [];
  const msgRule: ItemRule = {
    of(item, look): ItemTalk {
      assert.ok(!("visible" in look));
      seen.push(item);
      if (look.by.agent && item === OPEN_MSG) return { is: "missing" };
      if (available.has(item)) return { is: "open", private: false };
      if (item === SECRET_MSG) return { is: "missing" };
      if (item === DELETED_MSG) return { is: "deleted" };
      if (item === CLOSED_MSG) return { is: "closed", private: false, says: words("Closed") };
      if (item === PRIVATE_MSG) return { is: "open", private: true };
      return { is: "open", private: false };
    },
  };
  const msgMod: Module = {
    of: msgContract,
    load: async () => ({ default: implement(msgContract, () => { started = true; return { gives: { "messages.talk": msgRule } }; }) }),
  };

  const { all: [one] } = await startSimple(["me"], { extraModules: [msgMod] });
  assert.equal(started, false);

  const hidden = await one!.call(createComment, { on: { item: SECRET_MSG }, text: "Not for you" });
  available.delete(SECRET_MSG);
  await assert.rejects(one!.call(createComment, { on: { item: SECRET_MSG }, text: "Hidden" }), { code: "missing" });
  await assert.rejects(one!.call(getThread, { thread: hidden.out.thread }), { code: "missing" });
  assert.equal(started, true);

  const open = await one!.call(createComment, { on: { item: OPEN_MSG }, text: "Allowed here" });
  assert.equal((await one!.call(getThread, { thread: open.out.thread })).out.comments[0]!.text, "Allowed here");

  const agent = one!.as({ person: "me", agent: { id: "alphaino" } });
  await assert.rejects(agent(getThread, { thread: open.out.thread }), { code: "missing" });
  await assert.rejects(agent(replyTo, { thread: open.out.thread, text: "I cannot see this" }), { code: "missing" });
  const personal = await one!.call(createComment, { on: { item: PRIVATE_MSG }, text: "Private message" });
  assert.ok(one!.device.orbit.me.get(threads, personal.out.thread)?.$.private);
  assert.ok(one!.device.orbit.me.get(comments, personal.out.comment)?.$.private);
  await assert.rejects(agent(createComment, { on: { item: PRIVATE_MSG }, text: "No" }), { code: "missing" });
  seen.length = 0;
  assert.equal((await one!.call(listThreads, { on: [OPEN_MSG] })).out.all, 1);
  assert.deepEqual(seen, [OPEN_MSG]);

  const goneItem = await one!.call(createComment, { on: { item: DELETED_MSG }, text: "Item gone" });
  available.delete(DELETED_MSG);
  await assert.rejects(one!.call(createComment, { on: { item: DELETED_MSG }, text: "Too late" }), { code: "deleted" });
  const before = await one!.call(createComment, { on: { item: CLOSED_MSG }, text: "Readable" });
  available.delete(CLOSED_MSG);
  assert.equal((await one!.call(getThread, { thread: before.out.thread })).out.comments[0]!.text, "Readable");
  await assert.rejects(one!.call(createComment, { on: { item: CLOSED_MSG }, text: "Too late" }), { code: "closed", message: "Closed" });
  const goneRead = (await one!.call(getThread, { thread: goneItem.out.thread })).out;
  assert.equal(goneRead.is, "deleted");
  assert.equal(goneRead.comments[0]!.text, "Item gone");

  const deletedTh = await one!.call(createComment, { on: { item: NOTE }, text: "Delete this thread" });
  await one!.call(deleteThread, { thread: deletedTh.out.thread }, { expect: one!.device.orbit.me.get(threads, deletedTh.out.thread)!.$.revision });
  await assert.rejects(one!.call(getThread, { thread: deletedTh.out.thread }), { code: "missing" });

  const priv = await one!.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Private diary words" });
  assert.equal((await one!.call(getThread, { thread: priv.out.thread })).out.comments[0]!.text, "Private diary words");
  await assert.rejects(one!.as({ person: "bob", agent: { id: "alphaino" } })(getThread, { thread: priv.out.thread }), { code: "missing" });
  await assert.rejects(one!.as({ person: "me", agent: { id: "alphaino" } })(getThread, { thread: priv.out.thread }), { code: "missing" });

  await assert.rejects(one!.call(createComment, { on: { item: "mystery:abc123456" as Key }, text: "No rule" }), { code: "missing" });
  await one!.device.close();
});

test("comment.get reads passages with Anchors.report: original quote, headings, found, changed, and gone", { tags: ["comment.agent-read"] }, async () => {
  const h = await startWired(29);
  const path = "Notes/Harbour.md";
  const body = "# Harbour\n\n## Fees\n\nThe annual harbour mooring fee is 40 crowns per visiting boat in summer.\n";
  h.services.files.put(path, body);
  h.services.files.flush();

  try {
    await h.open();
    const { me } = h.device.orbit;
    const { out: { file } } = await h.world.finish(me.call(ensureFile, { path }));
    const raw = await h.world.finish(h.services.files.service.read(path));
    const anchorCode = h.anchorApi();
    assert.ok(anchorCode);
    const { version: v0 } = anchorCode.see(file, raw);
    const quote = "40 crowns";
    const from = raw.indexOf(quote);
    const { out } = await h.world.finish(me.call(createComment, {
      on: { passages: [{ at: file, since: v0, span: { from, to: from + quote.length } }] },
      text: "Check the amount",
    }));

    const read1 = (await h.world.finish(me.call(getThread, { thread: out.thread }))).out;
    assert.equal(read1.title, "Harbour");
    assert.equal(read1.path, path);
    assert.equal(read1.is, "here");
    assert.equal(read1.passages.length, 1);
    assert.equal(read1.passages[0]!.was?.text, quote);
    assert.deepEqual(read1.passages[0]!.was?.headings, ["Harbour", "Fees"]);
    assert.equal(read1.passages[0]!.now.is, "here");
    if (read1.passages[0]!.now.is === "here") {
      assert.equal(read1.passages[0]!.now.words, "same");
      assert.equal(read1.passages[0]!.now.around, "same");
    }

    const edited = body.replace("40 crowns", "55 crowns");
    const shift = { mapPos: (at: number) => at, get invertedDesc() { return shift; } };
    anchorCode.see(file, body);
    anchorCode.see(file, edited, [shift]);
    h.services.files.put(path, edited);
    h.services.files.flush();
    await h.world.run();
    const read2 = (await h.world.finish(me.call(getThread, { thread: out.thread }))).out;
    assert.equal(read2.passages[0]!.was?.text, quote);
    assert.equal(read2.passages[0]!.now.is, "here");
    if (read2.passages[0]!.now.is === "here") {
      assert.equal(read2.passages[0]!.now.words, "changed");
      assert.equal(read2.passages[0]!.now.text, "55 crowns");
    }

    h.services.files.put(path, "# Harbour\n\nCompletely unrelated page.\n");
    h.services.files.flush();
    await h.world.run();
    const read3 = (await h.world.finish(me.call(getThread, { thread: out.thread }))).out;
    assert.equal(read3.passages[0]!.was?.text, quote);
    assert.equal(read3.passages[0]!.now.is, "gone");
  } finally {
    await h.close();
  }
});

test("comment.list and comment.get examples, filters, ordering, former paths, lost passages, and strict cursor refusal", { tags: ["comment.agent-read", "comment.find", "comment.all-threads"] }, async () => {
  for (const op of [listThreads, getThread]) {
    assert.equal(op.input.check(op.example!.input).ok, true, op.id);
  }

  const h = await startWired(31, { workspace: { kind: "solo", name: "Harbour" }, withTasks: true });
  const oldPath = "Notes/Harbour.md";
  const newPath = "Notes/Harbour Renamed.md";
  const otherPath = "Notes/Tide.md";
  const bodyA = "# Harbour\n\n## Tariff\n\nThe fee is 40 crowns for every mooring.\n";
  const bodyB = "# Tide\n\nHigh water at noon.\n";
  h.services.files.put(oldPath, bodyA);
  h.services.files.put(otherPath, bodyB);
  h.services.files.flush();

  try {
    await h.open();
    const { me } = h.device.orbit;
    const { out: { file: fileA } } = await h.world.finish(me.call(ensureFile, { path: oldPath }));
    const { out: { file: fileB } } = await h.world.finish(me.call(ensureFile, { path: otherPath }));
    const taskRes = await h.world.finish(me.call(createTask, { title: "Repair slipway" }));
    const taskKey = taskRes.out.tasks[0]!;

    const anchorCode = h.anchorApi();
    const { version: vA } = anchorCode.see(fileA, bodyA);
    const quoteFrom = bodyA.indexOf("40 crowns");
    const t1 = (await h.world.finish(me.call(createComment, {
      on: { passages: [{ at: fileA, since: vA, span: { from: quoteFrom, to: quoteFrom + "40 crowns".length } }] },
      text: "Check the tariff number",
    }))).out;
    const anchor1 = me.get(threads, t1.thread)!.anchors[0]!;

    h.world.now += 5_000;
    const t2 = (await h.world.finish(me.call(createComment, { on: { item: fileB }, text: "Check noon tide" }))).out;

    h.world.now += 5_000;
    const agentCaller = h.device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
    await h.world.finish(agentCaller.call(replyTo, { thread: t2.thread, text: "Agent checked tide table" }));

    h.world.now += 5_000;
    const t3 = { thread: "thread:taskslipway1" as ThreadKey, comment: "comment:taskslipway1" as CommentKey };
    await h.world.finish(h.device.orbit.store.commit({
      by: { person: "me" },
      via: "test",
      op: "comment.create",
      do: [
        { in: threads.id, id: t3.thread, made: true, set: { on: taskKey, anchors: [], last: t3.comment, resolved: true }, seen: [] },
        { in: comments.id, id: t3.comment, made: true, set: { thread: t3.thread, after: null, about: null, said: { text: "Slipway timber ordered", names: [] } }, seen: [] },
      ],
    }, me.signal));

    h.world.now += 5_000;
    const sincePoint = new Date(h.world.now - 1_000).toISOString();
    await h.world.finish(me.call(replyTo, { thread: t1.thread, text: "Latest reply bumps t1 to top" }));

    const delOnly = (await h.world.finish(me.call(createComment, { on: { item: fileB }, text: "Soon deleted sole comment" }))).out;
    await h.world.finish(me.call(deleteComment, { comment: delOnly.comment }, {
      expect: [me.get(comments, delOnly.comment)!.$.revision, me.get(threads, delOnly.thread)!.$.revision],
    }));

    h.services.files.rename(oldPath, newPath, { is: "other" });
    h.services.files.flush();
    await h.world.run();

    await h.world.finish(h.device.orbit.store.commit({
      by: { person: "me" },
      via: "test",
      op: "anchor.set-seen",
      do: [{ in: seen.id, id: anchor1, made: true, set: { is: "gone" }, seen: [] }],
    }, me.signal));

    const openAll = (await h.world.finish(me.call(listThreads, {}))).out;
    assert.deepEqual(openAll.threads.map(t => t.thread), [t1.thread, t2.thread]);
    assert.equal(openAll.all, 2);
    assert.equal(openAll.more, null);
    assert.equal(openAll.threads[0]!.title, "Harbour Renamed");
    assert.equal(openAll.threads[0]!.path, newPath);
    assert.equal(openAll.threads[0]!.comments, 2);
    assert.equal(openAll.threads[0]!.first?.start, "Check the tariff number");
    assert.equal(openAll.threads[0]!.last?.start, "Latest reply bumps t1 to top");
    assert.deepEqual(openAll.threads[0]!.passages, [{ anchor: anchor1, text: "40 crowns", lost: true }]);
    assert.equal(openAll.threads[0]!.first?.by?.name, "Me");

    const byOldPath = (await h.world.finish(me.call(listThreads, { on: [oldPath] }))).out;
    assert.deepEqual(byOldPath.threads.map(t => t.thread), [t1.thread]);

    const byNewPathBackslash = (await h.world.finish(me.call(listThreads, { on: ["Notes\\Harbour Renamed.md"] }))).out;
    assert.deepEqual(byNewPathBackslash.threads.map(t => t.thread), [t1.thread]);

    const byTaskResolved = (await h.world.finish(me.call(listThreads, { on: [taskKey], state: "resolved" }))).out;
    assert.deepEqual(byTaskResolved.threads.map(t => t.thread), [t3.thread]);
    assert.equal(byTaskResolved.threads[0]!.title, "Repair slipway");

    const byEmptyOn = (await h.world.finish(me.call(listThreads, { on: [] }))).out;
    assert.equal(byEmptyOn.all, 0);
    assert.deepEqual(byEmptyOn.threads, []);

    const byAgents = (await h.world.finish(me.call(listThreads, { with: "agents", state: "all" }))).out;
    assert.deepEqual(byAgents.threads.map(t => t.thread), [t2.thread]);
    assert.equal(byAgents.threads[0]!.last?.by?.name, "AlphainO");

    const byMe = (await h.world.finish(me.call(listThreads, { with: "me", state: "all" }))).out;
    assert.equal(byMe.all, 3);

    const byColleagueInSolo = (await h.world.finish(me.call(listThreads, { person: "gh-bob", state: "all" }))).out;
    assert.equal(byColleagueInSolo.all, 0);

    const byLost = (await h.world.finish(me.call(listThreads, { lost: true, state: "all" }))).out;
    assert.deepEqual(byLost.threads.map(t => t.thread), [t1.thread]);

    const bySince = (await h.world.finish(me.call(listThreads, { since: sincePoint, state: "all" }))).out;
    assert.deepEqual(bySince.threads.map(t => t.thread), [t1.thread]);

    const byPassageHeading = (await h.world.finish(me.call(listThreads, { words: "tariff", state: "all" }))).out;
    assert.deepEqual(byPassageHeading.threads.map(t => t.thread), [t1.thread]);

    const byPassageQuote = (await h.world.finish(me.call(listThreads, { words: "40 CROWNS", state: "all" }))).out;
    assert.deepEqual(byPassageQuote.threads.map(t => t.thread), [t1.thread]);

    const byDeletedWords = (await h.world.finish(me.call(listThreads, { words: "Soon deleted", state: "all" }))).out;
    assert.equal(byDeletedWords.all, 0);

    const p1 = (await h.world.finish(me.call(listThreads, { state: "all", most: 2 }))).out;
    assert.equal(p1.threads.length, 2);
    assert.equal(p1.all, 3);
    assert.equal(p1.more, p1.threads[1]!.thread);

    const p2 = (await h.world.finish(me.call(listThreads, { state: "all", most: 2, after: p1.more! }))).out;
    assert.equal(p2.threads.length, 1);
    assert.equal(p2.more, null);
    assert.equal(new Set([...p1.threads, ...p2.threads].map(t => t.thread)).size, 3);

    await assert.rejects(h.world.finish(me.call(listThreads, { state: "open", after: t3.thread })), { code: "stale" });
    await assert.rejects(h.world.finish(me.call(listThreads, { state: "all", after: delOnly.thread })), { code: "stale" });
    await assert.rejects(h.world.finish(me.call(listThreads, { state: "all", after: "thread:missing0001" })), { code: "stale" });
  } finally {
    await h.close();
  }
});

test("Mine and person filters use the identity shown on each device, never a bare me stamp", { tags: ["comment.agent-read", "comment.find"] }, async t => {
  for (const withIdentity of [true, false]) {
    const { world, all, meet } = await startSimple(["me", "me"], {
      sharedNotes: true, carrier: carrier(() => true),
      extraModules: withIdentity ? [{ of: identityModule, load: () => import("../../../src/modules/identity/index.ts") }] : [],
    });
    const here = all[0]!, there = all[1]!;
    t.after(async () => { await here.device.close(); await there.device.close(); });
    const device = there.device.orbit.store.device;
    assert.notEqual(here.device.orbit.store.device, device);
    const remote = (await there.call(createComment, { on: { item: NOTE }, text: "From the tablet" })).out;
    await meet();
    const local = (await here.call(createComment, { on: { item: NOTE_B }, text: "From this device" })).out;
    const read = here.as({ person: "me", agent: { id: "alphaino" } });
    const personOf = async (thread: ThreadKey) => (await read(getThread, { thread })).out.comments[0]!.by?.person;
    const check = async (expected: ThreadKey[]) => {
      for (const input of [{ with: "me" }, { person: "me" }] as const) {
        const list = (await read(listThreads, input)).out;
        assert.deepEqual(list.threads.map(row => row.thread).sort(), [...expected].sort());
        assert.equal(list.all, expected.length);
      }
    };
    assert.equal(await personOf(local.thread), "me");
    assert.equal(await personOf(remote.thread), null);
    await check([local.thread]);
    if (!withIdentity) continue;
    const key = "unsigned:" + device;
    await world.finish(here.device.orbit.store.commit({
      by: { person: "me" }, via: "test", op: "identity.trust-device",
      do: [{ in: known.id, id: key, made: true, seen: [], set: {
        self: false, answer: "yes", whose: "me", gone: false, conflict: false,
        card: { n: 1, key, device, person: "me", name: "Tablet", form: "tablet", called: "", agents: [], knows: [], gone: [] },
      } }],
    }, here.device.orbit.me.signal));
    assert.equal(await personOf(remote.thread), "me");
    await check([local.thread, remote.thread]);
  }
});

test("comment.list follows intermediate paths but a new file at the same path owns that name", { tags: ["comment.agent-read", "comment.find"] }, async t => {
  const h = await startWired(51);
  t.after(() => h.close());
  const a = "Notes/A.md", b = "Notes/B.md", c = "Notes/C.md";
  const { files } = h.services;
  files.put(a, "A");
  files.flush();
  await h.open();
  const { me } = h.device.orbit;
  const agent = h.device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
  const post = async (path: string) => {
    const { out: { file } } = await h.world.finish(me.call(ensureFile, { path }));
    return (await h.world.finish(me.call(createComment, { on: { item: file }, text: path }))).out.thread;
  };
  const list = async (...on: string[]) => (await h.world.finish(agent.call(listThreads, { on }))).out.threads.map(row => row.thread);
  const first = await post(a);
  for (const [from, to] of [[a, b], [b, c]] as const) {
    files.rename(from, to, { is: "other" });
    files.flush();
    await h.world.run();
  }
  for (const path of [a, b, c]) assert.deepEqual(await list(path), [first], path);
  files.put(b, "B");
  files.flush();
  await h.world.run();
  const second = await post(b);
  assert.deepEqual(await list(b), [second]);
  assert.deepEqual(await list(b, b), [second]);
  assert.deepEqual(await list(c, b), [second, first]);
});

test("imported comments credited as old keep their author in with-me, person and getThread, while forged ones appear in none", { tags: ["comment.agent-read", "comment.find"] }, async () => {
  const forgedActs = new Set<string>();
  const proof = proofStandIn((wrote) => {
    if (wrote.old) return { state: "unproven", why: "old" };
    if (wrote.act && forgedActs.has(wrote.act)) return { state: "unproven", why: "unsigned" };
    return "proven";
  });
  const { world, all } = await startSimple(["gh-ann"], {
    workspace: { kind: "team", name: "Harbour" },
    commentOptions: {
      identity: {
        author: wrote => wrote.by?.person ?? null,
        byline: wrote => {
          const person = wrote.by?.person ?? null;
          return { you: false, name: person === "gh-ann" ? "Ann" : person === "gh-bo" ? "Bo" : "", person, agent: null, sure: "known" };
        },
        mine: () => ["gh-ann"],
        proof: proof as any,
      },
    },
  });
  const ann = all[0]!;
  const store = ann.device.orbit.store;
  const put = async (tag: string, person: string, text: string, old: boolean) => {
    const thread = ("thread:" + tag) as ThreadKey, comment = commentOf(tag);
    const cset = { thread, after: null, said: { text, names: [] } };
    const tset = { on: NOTE, anchors: [] };
    const at = "2026-12-28T00:00:00.000Z";
    const ob = { from: "dev23", place: "old.md", by: { person }, at, made: { by: { person }, at } };
    const tb = { from: "dev23", place: "old-thread.md", by: { person }, at, made: { by: { person }, at } };
    const cchange: any = { in: comments.id, id: comment, made: true, seen: [], set: cset, ...(old && { old: { ...ob, sum: await store.hash([ob.place, ob.by, at, ob.made, cset]) } }) };
    const tchange: any = { in: threads.id, id: thread, made: true, seen: [], set: tset, ...(old && { old: { ...tb, sum: await store.hash([tb.place, tb.by, at, tb.made, tset]) } }) };
    await world.finish(store.commit({ by: { person }, via: "window", op: createComment.id, do: [tchange, cchange] }));
    return { thread, comment, threadAct: ann.device.orbit.me.get(threads, thread)!.$.made.act!, commentAct: ann.device.orbit.me.get(comments, comment)!.$.made.act! };
  };
  const oldAnn = await put("old-ann", "gh-ann", "Old Ann words", true);
  const signedAnn = await put("signed-ann", "gh-ann", "Signed Ann words", false);
  const oldBo = await put("old-bo", "gh-bo", "Old Bo words", true);
  const signedBo = await put("signed-bo", "gh-bo", "Signed Bo words", false);
  const forged = await put("forged-ann", "gh-ann", "Forged Ann words", false);
  forgedActs.add(forged.threadAct).add(forged.commentAct);
  const list = async (input: Record<string, unknown>) => (await ann.call(listThreads, input)).out.threads.map(row => row.thread).sort();
  assert.deepEqual(await list({ with: "me" }), [oldAnn.thread, signedAnn.thread].sort(), "with me keeps old Ann words and drops forged Ann words");
  assert.deepEqual(await list({ person: "gh-bo" }), [oldBo.thread, signedBo.thread].sort(), "person filter keeps old Bo words and drops forged Ann words");
  const byPerson = async (thread: ThreadKey) => (await ann.call(getThread, { thread })).out.comments.find(row => row.is === "here")!.by?.person ?? null;
  assert.equal(await byPerson(oldAnn.thread), await byPerson(signedAnn.thread), "old Ann comment keeps the same by.person as signed Ann");
  assert.equal(await byPerson(oldBo.thread), await byPerson(signedBo.thread), "old Bo comment keeps the same by.person as signed Bo");
  assert.equal(await byPerson(oldAnn.thread), "gh-ann");
  assert.equal(await byPerson(oldBo.thread), "gh-bo");
  assert.equal(await byPerson(forged.thread), null, "forged comment names nobody");
  await ann.device.close();
});

test("two devices: rival wordings, resolved-unseen, on-its-way, unreadable, solo/team authorship without IDs, and foreign caller bylines", { tags: ["comment.agent-read", "comment.authorship", "comment.unreadable"] }, async () => {
  const { all, meet, world } = await startSimple(["gh-ann", "gh-bo"], {
    sharedNotes: true, workspace: { kind: "team", name: "Harbour" },
    carrier: carrier(() => true),
    commentOptions: {
      identity: {
        author: wrote => wrote.by?.person ?? null,
        byline: wrote => {
          const p = wrote.by?.person ?? null;
          const name = p === "gh-ann" ? "Ann" : p === "gh-bo" ? "Bo" : "";
          const agent = wrote.by?.agent
            ? { name: wrote.by.agent.id === "alphaino" ? "AlphainO" : wrote.by.agent.id, model: wrote.by.agent.model ?? null, mine: p === "gh-ann" }
            : null;
          return { you: !wrote.by?.agent && p === "gh-ann", name, person: p, agent };
        },
        mine: () => ["gh-ann"],
        proof: proofStandIn("proven"),
      },
    },
  });
  const [ann, bo] = all as [typeof all[number], typeof all[number]];

  try {
    const made = (await ann.call(createComment, { on: { item: NOTE }, text: "Initial wording" })).out;
    await meet();

    const madeAct = ann.device.orbit.me.get(comments, made.comment)!.$.made.act;
    await world.finish(ann.device.orbit.store.commit({
      by: { person: "gh-ann" },
      via: "test",
      op: "comment.update",
      do: [{ in: comments.id, id: made.comment, set: { said: { text: "Ann wording", names: [] } }, over: { said: [madeAct] }, seen: [madeAct] }],
    }, ann.device.orbit.me.signal));
    await world.finish(bo.device.orbit.store.commit({
      by: { person: "gh-bo" },
      via: "test",
      op: "comment.update",
      do: [{ in: comments.id, id: made.comment, set: { said: { text: "Bo wording", names: [] } }, over: { said: [madeAct] }, seen: [madeAct] }],
    }, bo.device.orbit.me.signal));

    const revAnn = ann.device.orbit.me.get(threads, made.thread)!.$.revision;
    await ann.call(resolveThread, { thread: made.thread }, { expect: revAnn });
    await bo.as({ person: "gh-bo", agent: { id: "alphaino" } })(replyTo, { thread: made.thread, text: "Unseen agent reply" });
    await meet();

    const readTeam = (await ann.call(getThread, { thread: made.thread })).out;
    assert.equal(readTeam.state, "resolved-unseen");
    assert.equal(readTeam.resolved?.by?.name, "Ann");
    const firstEntry = readTeam.comments[0]!;
    assert.deepEqual([firstEntry.text, ...firstEntry.others.map(o => o.text)].sort(), ["Ann wording", "Bo wording"]);
    assert.ok(firstEntry.changed !== null);
    assert.equal(readTeam.comments[1]!.by?.name, "Bo’s AlphainO");
    assert.ok(!JSON.stringify(readTeam.comments.map(c => c.by?.name)).includes("gh-ann"));
    assert.ok(!JSON.stringify(readTeam.comments.map(c => c.by?.name)).includes("gh-bo"));

    const boView = (await ann.as({ person: "gh-bo" })(getThread, { thread: made.thread })).out;
    assert.notEqual(boView.comments[0]!.by?.name, "Me");

    const openList = (await ann.call(listThreads, { state: "open" })).out;
    assert.deepEqual(openList.threads.map(t => t.thread), [made.thread]);
    assert.equal(openList.threads[0]!.state, "resolved-unseen");
    assert.equal((await ann.call(listThreads, { state: "resolved" })).out.all, 0);
    assert.equal((await ann.call(listThreads, { words: "Bo wording" })).out.all, 1);
    assert.equal((await ann.call(listThreads, { person: "gh-bo" })).out.all, 1);

    const row = ann.device.orbit.me.get(comments, made.comment)!;
    const rival = row.$.open.find(issue => issue.is === "other-value" && issue.field === "said")!;
    await ann.call(resolveConflict, { of: comments.id, key: made.comment, field: "said", take: (rival as any).wrote.act } as any, { expect: row.$.revision });
    await meet();
    assert.equal((await bo.call(getThread, { thread: made.thread })).out.comments[0]!.others.length, 0);

    const missingParent = "comment:notarrived1" as CommentKey;
    const missingLast = "comment:notarrived2" as CommentKey;
    const unreadableId = "comment:newerorbit1" as CommentKey;
    await world.finish(ann.device.orbit.store.commit({
      by: { person: "gh-ann" },
      via: "test",
      op: "comment.reply",
      do: [
        { in: comments.id, id: "comment:orphanrep01", made: true, set: { thread: made.thread, after: missingParent, about: null, said: { text: "Reply to unseen parent", names: [] } }, seen: [] },
        { in: comments.id, id: unreadableId, made: true, set: { thread: made.thread, after: null, about: null, said: { badShape: true } as any }, seen: [] },
        { in: threads.id, id: made.thread, set: { last: missingLast }, seen: [] },
      ],
    }, ann.device.orbit.me.signal));

    const special = (await ann.call(getThread, { thread: made.thread })).out;
    const stubParent = special.comments.find(c => c.comment === missingParent);
    assert.equal(stubParent?.is, "on-its-way");
    assert.equal(stubParent?.text, null);
    const stubLast = special.comments.find(c => c.comment === missingLast);
    assert.equal(stubLast?.is, "on-its-way");
    assert.equal(stubLast?.text, null);
    const badEntry = special.comments.find(c => c.comment === unreadableId);
    assert.equal(badEntry?.is, "unreadable");
    assert.equal(badEntry?.text, null);

    const listSpecial = (await ann.call(listThreads, {})).out;
    assert.ok(listSpecial.threads[0]!.last!.start.length > 0);
  } finally {
    await ann.device.close();
    await bo.device.close();
  }

  const soloPair = await startSimple(["me", "other-dev-id"], { workspace: { kind: "solo", name: "Solo" }, carrier: carrier(() => true) });
  const [soloA, soloB] = soloPair.all as [typeof soloPair.all[number], typeof soloPair.all[number]];
  try {
    const tA = (await soloA.call(createComment, { on: { item: NOTE }, text: "First solo note" })).out;
    await soloPair.meet();
    const rB = (await soloB.call(replyTo, { thread: tA.thread, text: "From second device" })).out;
    await soloPair.world.finish(soloB.device.orbit.store.commit({
      by: { person: "other-dev-id" },
      via: "test",
      op: "comment.react",
      do: [{ in: comments.id, id: tA.comment, set: { "reactions/other-dev-id": "like" }, seen: [] }],
    }, soloB.device.orbit.me.signal));
    await soloPair.world.finish(soloA.device.orbit.store.commit({
      by: { person: "me" },
      via: "test",
      op: "comment.react",
      do: [{ in: comments.id, id: tA.comment, set: { "reactions/me": "like" }, seen: [] }],
    }, soloA.device.orbit.me.signal));
    await soloPair.meet();

    const soloRead = (await soloA.call(getThread, { thread: tA.thread })).out;
    assert.equal(soloRead.comments[0]!.by?.name, "Me");
    assert.equal(soloRead.comments[1]!.by?.name, "Me, on another device");
    assert.ok(!JSON.stringify(soloRead.comments.map(c => c.by?.name)).includes("other-dev-id"));
    assert.deepEqual(soloRead.comments[0]!.reactions, [{ person: "me", is: "like" }]);

    soloPair.world.now += 5_000;
    const tB = (await soloA.call(createComment, { on: { item: NOTE_B }, text: "Older thread" })).out;
    soloPair.world.now += 5_000;
    const bump = (await soloA.call(replyTo, { thread: tA.thread, text: "Temporary latest reply" })).out;
    assert.deepEqual((await soloA.call(listThreads, {})).out.threads.map(t => t.thread), [tA.thread, tB.thread]);
    await soloA.call(deleteComment, { comment: bump.comment }, {
      expect: [soloA.device.orbit.me.get(comments, bump.comment)!.$.revision, soloA.device.orbit.me.get(threads, tA.thread)!.$.revision],
    });
    assert.deepEqual((await soloA.call(listThreads, {})).out.threads.map(t => t.thread), [tB.thread, tA.thread]);
    assert.equal(rB.comment.length > 0, true);
  } finally {
    await soloA.device.close();
    await soloB.device.close();
  }
});

function reader() {
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  return { client, open: (from: Parameters<AgentEntry["open"]>[0]["from"], at: Key) =>
    entry.open({ from, agent: { id: "reader" }, signal: from.signal, bounds: () => ({ yes: true }), answer: { at } }), drew: (run: Parameters<AgentEntry["drew"]>[0]) => entry.drew(run) };
}

test("a shared answer cannot list or read a thread on an undecided path or a hidden file row", { tags: ["comment.agent-read", "comment.find"] }, async t => {
  const agent = reader();
  const { device, world, services, open, close } = await startWired(9103, {
    person: "gh-alice", workspace: { kind: "team", name: "Harbour" }, teamPrivate: true,
    comment: { of: commentModule, load: () => import("../../../src/modules/comment/index.ts") },
    extraModules: [agent.client, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }],
  });
  t.after(close);
  services.files.seed("SecretDept/layoffs.md", "Plan");
  services.files.seed("Private/diary.md", "Diary");
  await open();
  const orbit = device.orbit;
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("agent").start());
  const unknownFile = "file:unknownnote1" as FileKey;
  const privFile = "file:privnote0001" as FileKey;
  const tUnknown = "thread:unkthread001" as ThreadKey;
  const cUnknown = "comment:unkcomm00001" as CommentKey;
  const tPriv = "thread:privthread01" as ThreadKey;
  const cPriv = "comment:privcomm0001" as CommentKey;
  const tAnchor = "thread:sharedanchor" as ThreadKey;
  const cAnchor = "comment:sharedanch01" as CommentKey;

  await world.finish(orbit.store.commit({
    by: { person: "gh-alice" },
    via: "test",
    op: "document.register",
    do: [
      { in: registeredFiles.id, id: unknownFile, made: true, set: { path: "SecretDept/layoffs.md", gone: false, sameAs: null, sharedKeys: [] }, seen: [] },
      { in: threads.id, id: tUnknown, made: true, set: { on: unknownFile, anchors: [], last: cUnknown }, seen: [] },
      { in: comments.id, id: cUnknown, made: true, set: { thread: tUnknown, after: null, about: null, said: { text: "Discuss undecided folder note", names: [] } }, seen: [] },
      { in: threads.id, id: tPriv, made: true, set: { on: privFile, anchors: [], last: cPriv }, seen: [] },
      { in: comments.id, id: cPriv, made: true, set: { thread: tPriv, after: null, about: null, said: { text: "Shared thread pointing at private file row", names: [] } }, seen: [] },
      { in: threads.id, id: tAnchor, made: true, set: { on: "task:anchor000001", anchors: [], last: cAnchor }, seen: [] },
      { in: comments.id, id: cAnchor, made: true, set: { thread: tAnchor, after: null, about: null, said: { text: "Anchor", names: [] } }, seen: [] },
    ],
  }, orbit.me.signal));
  await world.finish(orbit.store.commit({
    by: orbit.me.by, via: "test", op: "document.register",
    do: [{ in: registeredFiles.id, id: privFile, made: true, set: { path: "Private/diary.md", gone: false, sameAs: null, sharedKeys: [] }, seen: [] }],
  }, orbit.me.signal, undefined, true));
  assert.equal(orbit.me.get(registeredFiles, privFile)?.$.private, true);
  await world.finish(orbit.still());

  let reg!: FileRegister;
  const stop = orbit.me.items(fileRegister, items => { reg = items[0]!.code!; });
  await world.run();
  stop();
  assert.equal(reg.privacy("SecretDept/layoffs.md", orbit.me), "unknown");
  const run = agent.open(orbit.me, tAnchor);
  const listed = (await world.finish(run.call(listThreads, {}))).out;
  assert.deepEqual(listed.threads.filter(row => row.thread === tUnknown || row.thread === tPriv).map(row => row.thread), []);
  for (const [thread, file] of [[tUnknown, unknownFile], [tPriv, privFile]] as const) {
    await assert.rejects(world.finish(run.call(getThread, { thread })), { code: "missing" });
    assert.equal((await world.finish(run.call(listThreads, { on: [file] }))).out.all, 0);
  }
});

test("a person still reads their own discussions after deletion and before the note arrives", { tags: ["comment.agent-read", "comment.all-threads"] }, async t => {
  const { device, world, open, close } = await startWired(9105);
  t.after(close);
  await open();
  const { orbit } = device;
  const gone = "thread:deletednote1" as ThreadKey, missing = "thread:pendingnote1" as ThreadKey;
  await world.finish(orbit.store.commit({
    by: orbit.me.by, via: "test", op: "document.register", do: [
      { in: registeredFiles.id, id: NOTE, made: true, set: { path: "Notes/Former.md", gone: true, sameAs: null, sharedKeys: [] }, seen: [] },
      { in: threads.id, id: gone, made: true, set: { on: NOTE, anchors: [], last: "comment:deletednote1" }, seen: [] },
      { in: comments.id, id: "comment:deletednote1", made: true, set: { thread: gone, after: null, about: null, said: { text: "Still here", names: [] } }, seen: [] },
      { in: threads.id, id: missing, made: true, set: { on: NOTE_B, anchors: [], last: "comment:pendingnote1" }, seen: [] },
      { in: comments.id, id: "comment:pendingnote1", made: true, set: { thread: missing, after: null, about: null, said: { text: "On the way", names: [] } }, seen: [] },
    ],
  }, orbit.me.signal));
  await world.finish(orbit.still());
  assert.equal((await world.finish(orbit.me.call(listThreads, {}))).out.all, 2);
  for (const [thread, words] of [[gone, "Still here"], [missing, "On the way"]] as const)
    assert.equal((await world.finish(orbit.me.call(getThread, { thread }))).out.comments[0]?.text, words);
});

test("protected isolation: private notes, move into Private/, private tasks, hidden items, two devices, and lazy readPrivate probe", { tags: ["comment.agent-read"] }, async () => {
  const world = new World(41);
  const hub = new Hub(world);
  const entry = reader(), client = entry.client;
  const d1 = await startWired(41, { world, extraModules: [client], person: "me", workspace: { kind: "solo", name: "Harbour" }, withTasks: true, carrier: carrier(() => true) });
  const d2 = await startWired(42, { world, person: "me", workspace: { kind: "solo", name: "Harbour" }, withTasks: true, carrier: carrier(() => true) });

  const sharedPath = "Notes/Harbour.md";
  const movedPrivPath = "Private/Harbour.md";
  const privOnlyPath = "Private/Diary.md";
  const bodyShared = "# Harbour\n\n## Budget\n\nThe mooring fee is 40 crowns.\n";
  const bodySecret = "# Harbour\n\n## Budget\n\nTOP SECRET SALARY 999999 crowns.\n";
  d1.services.files.put(sharedPath, bodyShared);
  d1.services.files.put(privOnlyPath, "# Diary\n\nPersonal diary secret.\n");
  d1.services.files.flush();

  try {
    await d1.open();
    await d2.open();
    const me1 = d1.device.orbit.me;
    const bobAgent1 = d1.device.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent");
    const myAgent1 = d1.device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");

    const { out: { file: sharedFile } } = await world.finish(me1.call(ensureFile, { path: sharedPath }));
    const { out: { file: privOnlyFile } } = await world.finish(me1.call(ensureFile, { path: privOnlyPath }));

    const anchorCode = d1.anchorApi();
    const { version: v0 } = anchorCode.see(sharedFile, bodyShared);
    const qFrom = bodyShared.indexOf("40 crowns");
    const tSharedBeforeMove = (await world.finish(me1.call(createComment, {
      on: { passages: [{ at: sharedFile, since: v0, span: { from: qFrom, to: qFrom + "40 crowns".length } }] },
      text: "Shared before move",
    }))).out;

    const tPrivDiary = (await world.finish(me1.call(createComment, {
      on: { item: privOnlyFile },
      text: "Diary private thought",
    }))).out;
    const formerPrivPath = "Private/Transit.md";
    for (const [from, to] of [[privOnlyPath, formerPrivPath], [formerPrivPath, privOnlyPath]] as const) {
      d1.services.files.rename(from, to, { is: "other" });
      d1.services.files.flush();
      await world.run();
    }
    const formerlyPrivate = (await world.finish(me1.call(listThreads, { on: [formerPrivPath] }))).out;
    assert.deepEqual(formerlyPrivate.threads.map(row => row.thread), [tPrivDiary.thread]);

    const sharedTask = (await world.finish(me1.call(createTask, { title: "Public task" }))).out.tasks[0]!;
    const tSharedTask = { thread: "thread:pubtask00001" as ThreadKey, comment: "comment:pubtask00001" as CommentKey };
    await world.finish(d1.device.orbit.store.commit({
      by: { person: "me" },
      via: "test",
      op: "comment.create",
      do: [
        { in: threads.id, id: tSharedTask.thread, made: true, set: { on: sharedTask, anchors: [], last: tSharedTask.comment }, seen: [] },
        { in: comments.id, id: tSharedTask.comment, made: true, set: { thread: tSharedTask.thread, after: null, about: null, said: { text: "Public task talk", names: [] } }, seen: [] },
      ],
    }, me1.signal));

    const privTask = "task:privtask0001" as Key<"task">;
    const tPrivTask = { thread: "thread:privtask0001" as ThreadKey, comment: "comment:privtask0001" as CommentKey };
    await world.finish(d1.device.orbit.store.commit({
      by: { person: "me" },
      via: "test",
      op: "comment.create",
      do: [
        { in: tasks.id, id: privTask, made: true, set: { title: "Secret personal task", status: "todo", description: "" }, seen: [] },
        { in: threads.id, id: tPrivTask.thread, made: true, set: { on: privTask, anchors: [], last: tPrivTask.comment }, seen: [] },
        { in: comments.id, id: tPrivTask.comment, made: true, set: { thread: tPrivTask.thread, after: null, about: null, said: { text: "Secret task discussion", names: [] } }, seen: [] },
      ],
    }, me1.signal, undefined, true));

    const goneTask = (await world.finish(me1.call(createTask, { title: "Removed task" }))).out.tasks[0]!;
    const tGoneTask = { thread: "thread:gonetask0001" as ThreadKey, comment: "comment:gonetask0001" as CommentKey };
    await world.finish(d1.device.orbit.store.commit({
      by: { person: "me" },
      via: "test",
      op: "comment.create",
      do: [
        { in: threads.id, id: tGoneTask.thread, made: true, set: { on: goneTask, anchors: [], last: tGoneTask.comment }, seen: [] },
        { in: comments.id, id: tGoneTask.comment, made: true, set: { thread: tGoneTask.thread, after: null, about: null, said: { text: "Task later deleted", names: [] } }, seen: [] },
      ],
    }, me1.signal));
    await world.finish(me1.call(deleteTask, { tasks: [goneTask] }, { expect: [me1.get(tasks, goneTask)!.$.revision] }));

    d1.services.files.rename(sharedPath, movedPrivPath, { is: "other" });
    d1.services.files.put(movedPrivPath, bodySecret);
    d1.services.files.flush();
    await world.run();
    const { out: { file: movedPrivFile } } = await world.finish(me1.call(ensureFile, { path: movedPrivPath }));
    assert.notEqual(movedPrivFile, sharedFile);

    const tPrivAfterMove = (await world.finish(me1.call(createComment, {
      on: { item: movedPrivFile },
      text: "Post-move private note comment",
    }))).out;

    for (let r = 0; r < 2; r++) {
      await world.finish(hub.meet(d1.device, "git"));
      await world.finish(hub.meet(d2.device, "git"));
      await world.run();
    }

    const ownerList = (await world.finish(me1.call(listThreads, {}))).out;
    assert.equal(ownerList.all, 6);
    const ownerMoved = (await world.finish(me1.call(listThreads, { on: [movedPrivPath] }))).out;
    assert.deepEqual(ownerMoved.threads.map(t => t.thread).sort(), [tSharedBeforeMove.thread, tPrivAfterMove.thread].sort());
    const ownerGetMoved = (await world.finish(me1.call(getThread, { thread: tSharedBeforeMove.thread }))).out;
    assert.equal(ownerGetMoved.path, movedPrivPath);
    assert.equal(ownerGetMoved.is, "here");

    await world.finish(d1.device.orbit.part("agent").start());
    const run = (at: Key) => entry.open(me1, at);
    const shared = run(tSharedBeforeMove.thread);
    const personal = run(tPrivDiary.thread);
    const visible = (await world.finish(personal.call(listThreads, { on: [sharedTask] }))).out;
    assert.deepEqual(visible.threads.map(row => row.thread), [tSharedTask.thread]);
    assert.equal(entry.drew(personal), false);
    assert.equal((await world.finish(personal.call(getThread, { thread: tPrivDiary.thread }))).out.path, privOnlyPath);
    assert.equal(entry.drew(personal), true);
    assert.equal((await world.finish(personal.call(listThreads, { on: [movedPrivFile] }))).out.all, 2);

    for (const restricted of [myAgent1, bobAgent1, shared]) {
      await assert.rejects(world.finish(restricted.call(getThread, { thread: tPrivDiary.thread })), { code: "missing" });
      await assert.rejects(world.finish(restricted.call(getThread, { thread: tPrivAfterMove.thread })), { code: "missing" });
      await assert.rejects(world.finish(restricted.call(getThread, { thread: tPrivTask.thread })), { code: "missing" });

      const listed = (await world.finish(restricted.call(listThreads, {}))).out;
      assert.equal(listed.all, 3);
      assert.deepEqual(listed.threads.map(t => t.thread).sort(), [tSharedBeforeMove.thread, tSharedTask.thread, tGoneTask.thread].sort());
      const dumped = JSON.stringify(listed);
      assert.ok(!dumped.includes("Private/"));
      assert.ok(!dumped.includes("Diary"));
      assert.ok(!dumped.includes("Post-move private"));
      assert.ok(!dumped.includes("TOP SECRET"));
      assert.ok(!dumped.includes("Secret personal task"));
      assert.ok(!dumped.includes("Secret task discussion"));
      assert.ok(!dumped.includes(movedPrivFile));
      assert.ok(!dumped.includes(privOnlyFile));

      assert.equal((await world.finish(restricted.call(listThreads, { on: [movedPrivPath] }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { on: [movedPrivFile] }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { on: [privOnlyPath] }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { on: [formerPrivPath] }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { on: [privTask] }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { words: "TOP SECRET" }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { words: "Secret personal task" }))).out.all, 0);
      assert.equal((await world.finish(restricted.call(listThreads, { words: "Private" }))).out.all, 0);
      await assert.rejects(world.finish(restricted.call(listThreads, { after: tPrivAfterMove.thread })), { code: "stale" });
      await assert.rejects(world.finish(restricted.call(listThreads, { after: tPrivDiary.thread })), { code: "stale" });
      await assert.rejects(world.finish(restricted.call(listThreads, { after: tPrivTask.thread })), { code: "stale" });

      const preMove = (await world.finish(restricted.call(getThread, { thread: tSharedBeforeMove.thread }))).out;
      assert.equal(preMove.is, "deleted");
      assert.equal(preMove.path, sharedPath);
      assert.equal(preMove.passages[0]!.now.is, "deleted");
      assert.ok(!JSON.stringify(preMove).includes("Private/"));
      assert.ok(!JSON.stringify(preMove).includes("TOP SECRET"));
      assert.ok(!JSON.stringify(preMove).includes(movedPrivFile));
    }

    assert.equal(entry.drew(shared), false);
    const d2OwnerList = (await world.finish(d2.device.orbit.me.call(listThreads, {}))).out;
    assert.equal(d2OwnerList.all, 6);
    const d2Agent = d2.device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
    const d2AgentList = (await world.finish(d2Agent.call(listThreads, {}))).out;
    assert.equal(d2AgentList.all, 3);
    assert.ok(!JSON.stringify(d2AgentList).includes("Private/"));
    assert.ok(!JSON.stringify(d2AgentList).includes("Diary"));
    assert.ok(!JSON.stringify(d2AgentList).includes("Secret personal task"));
    await assert.rejects(world.finish(d2Agent.call(getThread, { thread: tPrivDiary.thread })), { code: "missing" });
    await assert.rejects(world.finish(d2Agent.call(getThread, { thread: tPrivAfterMove.thread })), { code: "missing" });
    const d2PreMove = (await world.finish(d2Agent.call(getThread, { thread: tSharedBeforeMove.thread }))).out;
    assert.equal(d2PreMove.is, "deleted");
    assert.equal(d2PreMove.path, sharedPath);

    const teamPair = await startSimple(["gh-ann", "gh-bo"], { workspace: { kind: "team", name: "Harbour" }, carrier: carrier(() => true), teamPrivate: true });
    const [teamAnn, teamBo] = teamPair.all as [typeof teamPair.all[number], typeof teamPair.all[number]];
    try {
      const pub = (await teamAnn.call(createComment, { on: { item: NOTE }, text: "Team shared note" })).out;
      const priv = (await teamAnn.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Ann private diary" })).out;
      await teamPair.meet();
      assert.equal((await teamAnn.call(listThreads, {})).out.all, 2);
      const boList = (await teamBo.call(listThreads, {})).out;
      assert.deepEqual(boList.threads.map(t => t.thread), [pub.thread]);
      assert.equal(boList.all, 1);
      assert.ok(!JSON.stringify(boList).includes("Ann private diary"));
      await assert.rejects(teamBo.call(getThread, { thread: priv.thread }), { code: "missing" });
      await assert.rejects(teamBo.as({ person: "gh-bo", agent: { id: "alphaino" } })(getThread, { thread: priv.thread }), { code: "missing" });
      await assert.rejects(teamBo.call(listThreads, { after: priv.thread }), { code: "stale" });
    } finally {
      await teamAnn.device.close();
      await teamBo.device.close();
    }

    let probeCalls = 0;
    const sharedEye = {
      ...d1.device.orbit.me,
      by: { person: "me", agent: { id: "alphaino" } },
      readPrivate: () => { probeCalls++; return false; },
    } as any;
    const env = {
      former: new Map<string, FileKey>(),
      context: { me: "me", device: d1.device.orbit.store.device, workspace: { kind: "solo" as const, name: "Harbour" }, say: (w: { en: string; zh: string }) => w.en } as any,
      same: (a: Key, b: Key) => a === b,
      identity: async () => undefined,
      register: async () => undefined,
      anchors: async () => undefined,
      item: async (on: Key) => {
        assert.equal(on, sharedTask);
        return { is: "open" as const, private: false };
      },
    };
    const sharedRead = await readOneThread({ thread: tSharedTask.thread }, sharedEye, env);
    assert.equal(sharedRead.comments[0]!.text, "Public task talk");
    assert.equal(probeCalls, 0);

    const sharedOnList = await readThreadList({ on: [sharedFile] }, sharedEye, env);
    assert.equal(sharedOnList.all, 1);
    assert.equal(probeCalls, 0);

    await assert.rejects(readOneThread({ thread: tPrivDiary.thread }, sharedEye, env), { code: "missing" });
    assert.equal(probeCalls, 1);
  } finally {
    await d1.close();
    await d2.close();
  }
});

test("comment.list benchmark: 2,400 comments (<30 ms, 1 comment read) and 10,000 comments on the real kernel", { tags: ["comment.agent-read"] }, async () => {
  const reads = { comments: 0 };
  const world = new World(7);
  const commentMod: Module = {
    of: commentModule,
    load: async () => ({
      default: async (context: any, caller: any) => {
        const mod = await createCommentModule({ privacy: () => "shared" })(context, caller) as any;
        return {
          ...mod,
          operations: {
            ...mod.operations,
            listThreads(input: any, eye: any) {
              const wrapped = {
                ...eye,
                all(of: any, scope: any) {
                  if (of === comments) reads.comments++;
                  return eye.all(of, scope);
                },
              };
              return mod.operations.listThreads(input, wrapped);
            },
          },
        };
      },
    }),
  };
  const device = new ReadDevice(world, [commentMod], "me", { workspace: { kind: "solo", name: "Harbour" } });

  try {
    await device.open();
    await world.finish(device.orbit.part("comment").start());
    const { me, store } = device.orbit;

    const seedBatch = async (fromThread: number, threadCount: number, each: number) => {
      const BATCH = 50;
      for (let base = 0; base < threadCount; base += BATCH) {
        const end = Math.min(threadCount, base + BATCH);
        const ops: any[] = [];
        for (let i = base; i < end; i++) {
          const idx = fromThread + i;
          const tId = `thread:bench${String(idx).padStart(6, "0")}` as ThreadKey;
          const note = `file:note${String(idx % 50).padStart(4, "0")}x0` as Key;
          let lastC = "" as CommentKey;
          for (let r = 0; r < each; r++) {
            const cId = `comment:b${String(idx).padStart(5, "0")}r${r}` as CommentKey;
            lastC = cId;
            ops.push({
              in: comments.id,
              id: cId,
              made: true,
              set: { thread: tId, after: null, about: null, said: { text: r === 0 ? `Question ${idx} about the fee table` : `Answer ${r} to ${idx}: checked against sheet`, names: [] } },
              seen: [],
            });
          }
          ops.push({
            in: threads.id,
            id: tId,
            made: true,
            set: { on: note, anchors: [], last: lastC },
            seen: [],
          });
        }
        world.now += 10;
        await world.finish(store.commit({ by: { person: "me" }, via: "test", op: "comment.create", do: ops }, me.signal));
      }
    };

    const measure = async (input: any, times: number) => {
      const samples: number[] = [];
      let total = 0;
      for (let i = 0; i < times; i++) {
        reads.comments = 0;
        const start = performance.now();
        const { out } = await world.finish(me.call(listThreads, input));
        samples.push(performance.now() - start);
        assert.equal(reads.comments, 1, "comment.list must read comments collection once");
        total = out.all;
        assert.ok(out.threads.length <= (input.most ?? 50));
      }
      samples.sort((a, b) => a - b);
      return { median: samples[samples.length >> 1]!, slowest: samples.at(-1)!, total };
    };

    await seedBatch(0, 600, 4);
    assert.equal([...me.all(comments)].length, 2_400);
    await measure({}, 3);
    const m2400 = await measure({}, 15);
    const m2400Words = await measure({ words: "to 5" }, 10);
    assert.equal(m2400.total, 600);
    assert.ok(m2400.median < 30, `2,400-comment median ${m2400.median.toFixed(1)} ms exceeded 30 ms`);

    const stopStay = new AbortController();
    const stay = device.orbit.stay(me, stopStay.signal);
    let shown = 0;
    stay.answer(listThreads, {}, () => { shown++; });
    await world.run();
    const shownBefore = shown;
    await world.finish(me.call(replyTo, { thread: "thread:bench000000" as ThreadKey, text: "Live update check" }));
    await world.run();
    assert.ok(shown > shownBefore);
    stopStay.abort();

    await seedBatch(600, 1_900, 4);
    assert.equal([...me.all(comments)].length, 10_001);
    await measure({}, 2);
    const m10k = await measure({}, 10);
    const m10kWords = await measure({ words: "to 24" }, 5);
    const m10kOn = await measure({ on: ["file:note0007x0"] }, 5);
    assert.equal(m10k.total, 2_500);
    assert.equal(m10kOn.total, 50);

    const p1 = (await world.finish(me.call(listThreads, { most: 50 }))).out;
    assert.equal(p1.threads.length, 50);
    assert.ok(p1.more);
    const p2 = (await world.finish(me.call(listThreads, { most: 50, after: p1.more! }))).out;
    assert.equal(p2.threads.length, 50);
    assert.notEqual(p1.threads[49]!.thread, p2.threads[0]!.thread);

    console.log(
      `[comment.list bench] 2400 comments: median ${m2400.median.toFixed(1)} ms (words: ${m2400Words.median.toFixed(1)} ms); `
      + `10001 comments: median ${m10k.median.toFixed(1)} ms (words: ${m10kWords.median.toFixed(1)} ms, single note: ${m10kOn.median.toFixed(1)} ms)`,
    );
  } finally {
    await device.close();
  }
});
