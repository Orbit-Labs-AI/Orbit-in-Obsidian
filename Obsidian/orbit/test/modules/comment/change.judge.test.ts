import assert from "node:assert/strict";
import test from "node:test";
import { comments, commentOf, createComment, deleteComment, getThread, listWordings, reactTo, replyTo, threads, updateComment, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { ensureFile, documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { agentEntry, contract, give, implement, resolveConflict, undo, type AgentEntry, type Module, type Operation, type Options, type Setup } from "../../../src/kernel/index.ts";
import { modules as registered } from "../../../src/modules/index.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { AGENT, NOTE_A, PRIVATE_NOTE, refused, start } from "./peers.ts";

const credited = { identity: { author: (wrote: { by?: { person: string } | undefined }) => wrote.by?.person ?? null } };
type Peer = Awaited<ReturnType<typeof start>>["one"];
const seen = (peer: Peer, comment: CommentKey) => ({ expect: peer.comment(comment)!.$.revision });
const pressed = (peer: Peer, comment: CommentKey) => ({ ...seen(peer, comment), press: peer.device.orbit.press() });
const rivals = (peer: Peer, comment: CommentKey) => peer.comment(comment)!.$.open.filter(one => one.is === "other-value" && one.field === "said").length;
const history = async (peer: Peer, comment: CommentKey) => (await peer.call(listWordings, { comment })).out.wordings.map(one => one.text);

test("JUDGE 1: no colleague edits, undoes, redoes or settles words of another; uncredited and imported words stay as they are", { tags: ["comment.edit"] }, async () => {
  const { one, two, all, meet } = await start(["gh-ann", "gh-bo", "gh-ann"], { moduleOptions: credited });
  const { comment, thread } = (await one.call(createComment, { on: { item: NOTE_A }, text: "Ann" })).out;
  await meet();
  const edit = await one.call(updateComment, { comment, text: "Ann two" }, seen(one, comment));
  await meet();
  await assert.rejects(two.call(updateComment, { comment, text: "Bo" }, seen(two, comment)), refused("not-yours"));
  await assert.rejects(two.call(undo, { act: edit.act! }, pressed(two, comment)), refused("not-yours"));
  const back = await one.call(undo, { act: edit.act! }, pressed(one, comment));
  await meet();
  assert.equal(two.comment(comment)!.said.text, "Ann");
  await assert.rejects(two.call(undo, { act: back.act! }, pressed(two, comment)), refused("not-yours"));
  await assert.rejects(one.as(AGENT)(undo, { act: edit.act! }, seen(one, comment)));
  await assert.rejects(one.as(AGENT)(undo, { act: back.act! }, seen(one, comment)));
  await one.call(undo, { act: back.act! }, pressed(one, comment));
  assert.equal(one.comment(comment)!.said.text, "Ann two");
  const store = one.device.orbit.store, key = commentOf("old"), set = { thread, after: null, said: { text: "Taken over", names: [] } };
  const old = { from: "dev23", place: "old.md", by: { person: "gh-ann" } };
  await one.device.world.finish(store.commit({ by: old.by, via: "window", op: createComment.id, do: [
    { in: comments.id, id: key, made: true, seen: [], set, old: { ...old, sum: await store.hash([old.place, old.by, null, null, set]) } },
  ] }));
  await assert.rejects(one.call(updateComment, { comment: key, text: "Mine" }, seen(one, key)), refused("old-record"));
  await assert.rejects(one.as(AGENT)(updateComment, { comment: key, text: "Mine" }, seen(one, key)), refused("old-record"));
  const told = (await one.call(listWordings, { comment: key })).out.wordings;
  assert.deepEqual(told.map(row => row.text), ["Taken over"]);
  assert.equal(all.length, 3);
});

test("JUDGE 2: an agent never replaces, undoes or outvotes words that a person wrote into its comment", { tags: ["comment.agent-write"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-ann"], { moduleOptions: credited });
  const { thread } = (await one.call(createComment, { on: { item: NOTE_A }, text: "Question" })).out;
  const { comment } = (await one.as(AGENT)(replyTo, { thread, text: "Agent" })).out;
  await meet();
  const own = await one.as(AGENT)(updateComment, { comment, text: "Agent two" }, seen(one, comment));
  await two.call(updateComment, { comment, text: "Person" }, seen(two, comment));
  await meet();
  assert.equal(one.comment(comment)!.said.text, "Person");
  assert.equal(rivals(one, comment), 1, "a person chooses between his words and those of his agent");
  await assert.rejects(one.as(AGENT)(updateComment, { comment, text: "Agent three" }, seen(one, comment)), refused("changed-by-person"));
  await assert.rejects(one.as(AGENT)(resolveConflict, { of: comments.id, key: comment, field: "said", take: own.act! }, seen(one, comment)), refused("changed-by-person"));
  await one.as(AGENT)(undo, { act: own.act! }, seen(one, comment)).catch(() => undefined);
  assert.equal(one.comment(comment)!.said.text, "Person");
  await one.call(resolveConflict, { of: comments.id, key: comment, field: "said", take: "shown" }, pressed(one, comment));
  await assert.rejects(one.as(AGENT)(updateComment, { comment, text: "Agent three" }, seen(one, comment)), refused("changed-by-person"));
  assert.equal(one.comment(comment)!.said.text, "Person");
});

test("JUDGE 3: undo brings back exactly the words and mentions and leaves author and time of the comment alone; a like in between does not stop an edit", { tags: ["comment.edit"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"], { moduleOptions: credited });
  const { comment } = (await one.call(createComment, { on: { item: NOTE_A }, text: "  First\n\nline  " })).out;
  await meet();
  const before = one.comment(comment)!, expect = before.$.revision;
  await two.call(reactTo, { comment, reaction: "like" }, seen(two, comment));
  await meet();
  const edit = await one.call(updateComment, { comment, text: "Second" }, { expect });
  await one.call(undo, { act: edit.act! }, pressed(one, comment));
  const after = one.comment(comment)!;
  assert.deepEqual(after.said, before.said);
  assert.deepEqual(after.$.made, before.$.made);
});

test("JUDGE 4: two devices of one person end with one wording also when somebody has liked the comment", { tags: ["comment.edit"] }, async () => {
  const { one, two, all, meet, world } = await start(["gh-ann", "gh-ann", "gh-bo"], { moduleOptions: credited });
  const { comment } = (await one.call(createComment, { on: { item: NOTE_A }, text: "Original" })).out;
  await meet();
  await all[2]!.call(reactTo, { comment, reaction: "like" }, seen(all[2]!, comment));
  await meet();
  await one.call(updateComment, { comment, text: "Earlier" }, seen(one, comment));
  world.now += 60_000;
  await two.call(updateComment, { comment, text: "Later" }, seen(two, comment));
  await meet();
  await meet();
  for (const peer of all) assert.equal(rivals(peer, comment), 0, JSON.stringify(peer.comment(comment)!.$.open));
});

test("JUDGE 5: private rivals settle without a word in the shared log, and history lists a wording once", { tags: ["comment.edit"] }, async () => {
  const { one, two, meet, world } = await start(["me", "me"], { moduleOptions: credited });
  const { comment } = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "SecretZero" })).out;
  await meet();
  await one.call(updateComment, { comment, text: "SecretOne" }, seen(one, comment));
  world.now += 60_000;
  await two.call(updateComment, { comment, text: "SecretTwo" }, seen(two, comment));
  await meet();
  await meet();
  for (const peer of [one, two]) {
    assert.equal(peer.comment(comment)!.said.text, "SecretTwo");
    assert.equal(rivals(peer, comment), 0);
    const disk = peer.device.disk;
    assert.equal(disk.names("log/").some(name => disk.peek(name)?.includes("Secret")), false);
    await assert.rejects(peer.as({ person: "me", agent: { id: "x" } })(listWordings, { comment }), refused("missing"));
  }
  assert.deepEqual(await history(one, comment), ["SecretTwo", "SecretOne", "SecretZero"]);
});

test("JUDGE 6: an edit made while another device deleted the comment is not lost; a deleted comment is silent until it is back", { tags: ["comment.edit"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-ann"], { moduleOptions: credited });
  const { comment, thread } = (await one.call(createComment, { on: { item: NOTE_A }, text: "Original" })).out;
  await one.call(replyTo, { thread, text: "Reply" });
  await meet();
  await one.call(updateComment, { comment, text: "Edited offline" }, seen(one, comment));
  await two.call(deleteComment, { comment }, { expect: [two.comment(comment)!.$.revision, two.thread(thread)!.$.revision] });
  await assert.rejects(two.call(listWordings, { comment }), refused("missing"));
  await meet();
  for (const peer of [one, two]) {
    assert.equal(peer.comment(comment)?.said.text, "Edited offline");
    assert.deepEqual(await history(peer, comment), ["Edited offline", "Original"]);
  }
});

test("JUDGE 7: an agent that may read a private discussion is not told that it has no wordings", { tags: ["comment.edit"] }, async () => {
  let entry!: AgentEntry;
  const agent = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry] });
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => { entry = context.use(agentEntry); return {}; }) }) };
  const { one, world } = await start(["me"], { moduleOptions: credited, extraModules: [client] });
  const { comment, thread } = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Before" })).out;
  await one.call(updateComment, { comment, text: "After" }, seen(one, comment));
  const me = one.device.orbit.me;
  const run = entry.open({ from: me, agent: { id: "reader" }, signal: me.signal, bounds: () => ({ yes: true }), answer: { at: thread } });
  assert.equal((await world.finish(run.call(getThread, { thread }))).out.comments[0]!.text, "After");
  const answer = await world.finish(run.call(listWordings, { comment })).then(done => done.out.wordings.map(one => one.text), (error: { code: string }) => error.code);
  assert.notDeepEqual(answer, []);
});

const reads: IdentityReads = {
  here: () => null, localAgents: () => [], owner: () => null,
  byline: (wrote: any) => ({ you: true, name: "Me", person: wrote.by?.person ?? null, agent: null, sure: "known" }),
  who: () => null, author: (wrote: any) => wrote.by?.person ?? null, mine: () => ["me"], places: () => [],
  verify: async () => ({ ok: true }), isHere: () => false, answers: () => false, mayAsk: async () => ({ ok: false }), vouches: () => false,
} as any;

class Wired extends Device {
  readonly kit;
  constructor(world: World) {
    const kit = createTestServices({ clock: { now: () => world.now, wait: () => Promise.resolve(), woke: () => {}, frame: () => Promise.resolve(), idle: () => Promise.resolve() }, person: "me" });
    const who = contract({ id: "fake-identity", gives: [give(identityReads, { id: "fake-identity.reads", feature: "identity.me", data: {} })] });
    super(world, [...kit.modules, { of: who, load: async () => ({ default: implement(who, () => ({ gives: { "fake-identity.reads": reads } })) }) },
      ...registered.filter(one => ["access", documentModule.id, editorModule.id, "comment"].includes(one.of.id))], "me");
    this.kit = kit;
  }
  override setup(): Setup {
    const base = super.setup(), extra = this.kit.setup({ workspace: { kind: "solo", name: "" } });
    return { ...base, ...extra, services: [...(extra.services ?? []), ...(base.services ?? [])] };
  }
  async launch(warm: boolean) {
    await this.open();
    await this.world.finish(this.kit.attach(this.orbit));
    if (warm) for (const id of ["fake-identity", documentModule.id, editorModule.id, "comment"]) await this.world.finish(this.orbit.part(id).start());
    await this.world.run();
  }
}

for (const warm of [true, false]) test("JUDGE 8: rivals that arrive " + (warm ? "while Orbit runs" : "while Orbit is closed on both devices") + " end with one wording", { tags: ["comment.edit"] }, async () => {
  const world = new World(51), hub = new Hub(world), one = new Wired(world), two = new Wired(world);
  for (const device of [one, two]) { device.kit.files.put("Notes/Harbour.md", "# Harbour\n"); device.kit.files.flush(); }
  const meet = async () => { for (let i = 0; i < 2; i++) for (const device of [one, two]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  const call = <I, O>(device: Wired, operation: Operation<I, O, any>, input: I, options: Options = {}) => world.finish(device.orbit.me.call(operation, input, options));
  try {
    await one.launch(true);
    const { file } = (await call(one, ensureFile, { path: "Notes/Harbour.md" })).out;
    const { comment } = (await call(one, createComment, { on: { item: file }, text: "Original" })).out;
    await two.launch(true);
    await meet();
    const edit = (device: Wired, text: string) => call(device, updateComment, { comment, text }, { expect: device.orbit.me.get(comments, comment)!.$.revision });
    await edit(one, "Earlier");
    world.now += 60_000;
    await edit(two, "Later");
    if (!warm) { await one.close(); await two.close(); }
    await meet();
    if (!warm) { await one.launch(false); await two.launch(false); }
    await meet();
    for (const device of [one, two]) {
      if (!warm) await world.finish(device.orbit.part("comment").start());
      await world.run();
      const row = device.orbit.me.get(comments, comment)!;
      assert.equal(row.said.text, "Later");
      assert.deepEqual(row.$.open.map(one => one.is), []);
    }
  } finally {
    for (const device of [one, two]) { await device.close().catch(() => undefined); await device.kit.dispose(); }
  }
});
