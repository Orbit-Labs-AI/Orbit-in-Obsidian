import assert from "node:assert/strict";
import test from "node:test";
import { anchorModule, passages } from "../../../src/contracts/anchor.ts";
import {
  commentModule, comments, createComment, deleteComment, deleteThread, getThread, itemRules,
  replyTo, resolveThread, threads, updateComment,
  type CommentKey, type ItemRule, type ItemTalk, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { documentModule, ensureFile, registeredFiles, type FileKey } from "../../../src/contracts/document.ts";
import { identityModule, identitySeed, thisDevice } from "../../../src/contracts/identity.ts";
import { createTask, deleteTask, taskModule, tasks } from "../../../src/contracts/task.ts";
import {
  agentEntry, contract, files, filesChanged, give, implement, offer, resolveConflict,
  type AgentEntry, type By, type Key, type Module, type Operation, type Options, type Setup,
} from "../../../src/kernel/index.ts";
import { createCommentModule, type CommentOptions } from "../../../src/modules/comment/index.ts";
import { wireCommentModule } from "../../../src/modules/comment/wire.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";

const NOTE: Key<"file"> = "file:k7m2q9xd4p";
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

  constructor(
    world: World,
    modules: readonly Module[],
    person: string,
    options: {
      readonly workspace?: Setup["workspace"];
      readonly services?: Setup["services"];
      readonly language?: "zh" | "en";
      readonly carrier?: ReturnType<typeof carrier>;
    } = {},
  ) {
    super(world, modules, person, options.carrier ? { carrier: options.carrier } : {});
    this.#workspace = options.workspace ?? { kind: person === "me" ? "solo" : "team", name: "Harbour" };
    this.#extraServices = options.services;
    this.#language = options.language ?? "en";
  }

  override setup(): Setup {
    return {
      ...super.setup(),
      workspace: this.#workspace,
      language: this.#language,
      ...(this.#extraServices ? { services: this.#extraServices } : {}),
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
    readonly extraModules?: readonly Module[];
    readonly carrier?: ReturnType<typeof carrier>;
  } = {},
) {
  const world = new World(17);
  const hub = new Hub(world);
  const all = await Promise.all(people.map(async person => {
    const commentMod: Module = {
      of: commentModule,
      load: async () => ({ default: createCommentModule({ privacy: defaultPrivacy, ...options.commentOptions }) }),
    };
    const mods = [commentMod, ...(options.extraModules ?? [])];
    const device = new ReadDevice(world, mods, person, {
      workspace: options.workspace,
      language: options.language,
      carrier: options.carrier,
    });
    await device.open();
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

test("comment.get reads comments, reply links, deleted placeholders without words, and paginates with strict cursor refusal", { tags: ["comment.agent-read"] }, async () => {
  const { all: [one] } = await startSimple(["me"]);
  const { out: first } = await one!.call(createComment, { on: { item: NOTE }, text: "First secret line" });
  const { out: second } = await one!.call(replyTo, { thread: first.thread, after: first.comment, text: "Second reply" });
  const { out: third } = await one!.call(replyTo, { thread: first.thread, text: "Third reply" });

  await one!.call(deleteComment, { comment: first.comment }, {
    expect: [one!.device.orbit.me.get(comments, first.comment)!.$.revision, one!.device.orbit.me.get(threads, first.thread)!.$.revision],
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
  const msgRule: ItemRule = {
    of(item: Key): ItemTalk {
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
  await assert.rejects(one!.call(getThread, { thread: hidden.out.thread }), { code: "missing" });
  assert.equal(started, true);

  const open = await one!.call(createComment, { on: { item: OPEN_MSG }, text: "Allowed here" });
  assert.equal((await one!.call(getThread, { thread: open.out.thread })).out.comments[0]!.text, "Allowed here");

  const goneItem = await one!.call(createComment, { on: { item: DELETED_MSG }, text: "Item gone" });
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

  const unknownKind = await one!.call(createComment, { on: { item: "mystery:abc123456" as Key }, text: "No rule" });
  await assert.rejects(one!.call(getThread, { thread: unknownKind.out.thread }), { code: "missing" });
  await one!.device.close();
});

test("comment.get reads passages with Anchors.report: original quote, headings, found, changed, and gone", { tags: ["comment.agent-read"] }, async () => {
  const world = new World(29);
  const waitOnWorld = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const cancel = world.later(ms, () => { signal?.removeEventListener("abort", onAbort); resolve(); });
    const onAbort = () => { cancel(); resolve(); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const services = createTestServices({
    clock: { now: () => world.now, wait: waitOnWorld, woke: () => {}, frame: () => waitOnWorld(0), idle: () => waitOnWorld(0) },
  });
  const path = "Notes/Harbour.md";
  const body = "# Harbour\n\n## Fees\n\nThe fee is 40 crowns per boat.\n";
  services.files.put(path, body);
  services.files.flush();

  const modules: Module[] = [
    ...services.modules,
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: commentModule, load: async () => ({ default: wireCommentModule }) },
  ];
  const device = new ReadDevice(world, modules, "me", {
    workspace: { kind: "solo", name: "Harbour" },
    services: services.entries,
  });
  await device.open();
  await services.attach(device.orbit);
  for (const id of ["document", "anchor", "comment"]) await world.finish(device.orbit.part(id).start());
  const { me } = device.orbit;

  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const raw = await services.files.service.read(path);
  const stopStay = new AbortController();
  let anchorCode: any;
  const stopItems = device.orbit.stay(me, stopStay.signal).items(anchorModule.points[0]!, items => {
    if (items[0]?.code) anchorCode = items[0].code;
  });
  stopItems();
  stopStay.abort();
  assert.ok(anchorCode);
  const { version: v0 } = anchorCode.see(file, raw);
  const from = raw.indexOf("40 crowns");
  const { out } = await world.finish(me.call(createComment, {
    on: { passages: [{ at: file, since: v0, span: { from, to: from + "40 crowns".length } }] },
    text: "Check the amount",
  }));

  const read1 = (await world.finish(me.call(getThread, { thread: out.thread }))).out;
  assert.equal(read1.title, "Harbour");
  assert.equal(read1.path, path);
  assert.equal(read1.is, "here");
  assert.equal(read1.passages.length, 1);
  assert.equal(read1.passages[0]!.was?.text, "40 crowns");
  assert.deepEqual(read1.passages[0]!.was?.headings, ["Harbour", "Fees"]);
  assert.equal(read1.passages[0]!.now.is, "here");
  if (read1.passages[0]!.now.is === "here") assert.equal(read1.passages[0]!.now.words, "same");

  services.files.put(path, "# Harbour\n\n## Fees\n\nThe fee is 55 crowns per boat.\n");
  services.files.flush();
  await world.run();
  const read2 = (await world.finish(me.call(getThread, { thread: out.thread }))).out;
  assert.equal(read2.passages[0]!.was?.text, "40 crowns");
  assert.equal(read2.passages[0]!.now.is, "here");
  if (read2.passages[0]!.now.is === "here") assert.equal(read2.passages[0]!.now.words, "changed");

  services.files.put(path, "# Harbour\n\nCompletely unrelated page.\n");
  services.files.flush();
  await world.run();
  const read3 = (await world.finish(me.call(getThread, { thread: out.thread }))).out;
  assert.equal(read3.passages[0]!.was?.text, "40 crowns");
  assert.equal(read3.passages[0]!.now.is, "gone");
  await services.dispose();
  await device.close();
});
