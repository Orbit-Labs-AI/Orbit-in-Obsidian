import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import * as kernel from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";
import { base, drive, given, id, words } from "./review/desk.ts";

const { agentEntry, contract, files, operation, pages } = kernel;
const feature = "docmodel.patch", secret = "paper:secret", places = ["private", "shared", "unknown"] as const;

const papers = kernel.collection({ id: "docmodel.papers", feature, key: { id }, fields: { text: kernel.text(200) } });
const kept = kernel.event({ id: "docmodel.kept", feature, name: words("kept"), of: papers, is: "created" });
const what = { does: "reach", agent: "may", says: () => "put", input: kernel.shape({ into: kernel.one(places), reads: kernel.maybe(id), fails: kernel.maybe(kernel.flag()) }) } as const;
const keep = operation({ ...base("keep"), id: "docmodel.keep", does: "write", agent: "may", says: () => "keep", input: given, writes: [kernel.writes(papers, { create: true })] });
const put = operation({ ...base("put"), id: "docmodel.put", ...what, uses: [pages] });
const mail = operation({ ...base("mail"), id: "docmodel.mail", ...what, uses: [pages, files] });
const send = operation({ ...base("send"), id: "docmodel.send", ...what });
const checkMay = operation({ ...base("check-may"), id: "docmodel.check-may", does: "read", agent: "may", input: kernel.shape({}), output: kernel.shape({ send: kernel.json(), mail: kernel.json(), put: kernel.json(), keep: kernel.json() }) });
type Input = kernel.Of<typeof put.input>;

class Desk extends Device {
  override setup() { const base = super.setup(); return { ...base, services: [...base.services!, kernel.offer(pages, {} as kernel.Pages), kernel.offer(files, {} as kernel.Files)] }; }
}
const codeOf = (work: PromiseLike<unknown>) => Promise.resolve(work).then(() => "written", (error: kernel.Refusal) => error.code);

/** A module that writes into notes as docmodel does: it reads what it is told to, asks the kernel, and writes. */
async function start(t: TestContext) {
  let context!: kernel.Context;
  const written: string[] = [], heard: string[] = [];
  const write = { async run({ into, reads, fails }: Input, turn: kernel.Caller & kernel.Look) {
    if (reads) assert.equal(turn.get(papers, reads)?.text, reads);
    await Promise.resolve();
    assert.equal(turn.signal.aborted, false);
    if (fails) throw new kernel.Refusal("changed", words("The note has changed."));
    context.look(turn).confine(into);
    written.push(into);
  } };
  const notes = drive(contract({
    id: "docmodel", name: words("docmodel"), collections: [papers], operations: { keep, put, mail, send, checkMay }, follows: { kept: { event: kept, runs: "everywhere", feature } },
  }), given => {
    context = given;
    return {
      operations: {
        keep: (tx: kernel.Tx, { id }: { id: string }) => { tx.create(papers, { text: id }, { key: id, private: !id.startsWith("open") }); },
        put: write, mail: write, send: write,
        checkMay: (_input: unknown, eye: kernel.Eye) => ({ send: eye.may(send), mail: eye.may(mail), put: eye.may(put), keep: eye.may(keep) }),
      },
      follows: { async kept({ record }: { record: string }, caller: kernel.Caller) {
        if (record !== secret) for (const [by, into] of [...places.map(into => [put, into] as const), [send, "private"] as const]) heard.push(await codeOf(caller.call(by, { into })));
      } },
    };
  });
  let entry!: kernel.AgentEntry;
  const host = drive(contract({ id: "agent", name: words("agent"), uses: [agentEntry] }), given => { entry = given.use(agentEntry); return {}; });
  const world = new World(), one = new Desk(world, [notes, host], "ada"), { me } = await one.open();
  t.after(() => one.close());
  for (const part of ["docmodel", "agent"]) await world.finish(one.orbit.part(part).start());
  await world.finish(me.call(keep, { id: secret }));
  const open = (at: "own-chat" | kernel.Key) => {
    const stop = new AbortController();
    return { stop, run: entry.open({ from: me, agent: { id: "ao" }, signal: stop.signal, bounds: () => ({ yes: true }), answer: { at } }) };
  };
  const go = (work: PromiseLike<unknown>) => world.finish(codeOf(work));
  const shared = () => one.disk.names("log/").map(name => name + one.disk.peek(name)).join("");
  return { world, one, me, entry, context, open, go, written, heard, shared };
}

for (const at of ["own-chat", secret] as const) test(`after a private read a run for ${at === "own-chat" ? "the person's own chat" : "a private note"} writes into private notes and nowhere else`, { tags: ["ops.check-access"] }, async t => {
  const { entry, open, go, written } = await start(t), { run } = open(at);
  for (const into of places) assert.equal(await go(run.call(put, { into })), "written");
  assert.equal(entry.drew(run), false, "a write alone tells it nothing");
  assert.equal(await go(run.call(put, { into: "private", reads: secret })), "written", "looking up its own private note doesn't end the write");
  assert.equal(entry.drew(run), true);
  assert.deepEqual([await go(run.call(put, { into: "private" })), await go(run.call(put, { into: "shared" })), await go(run.call(put, { into: "unknown" }))], ["written", "private", "private"]);
  assert.equal(await go(run.call(put, { into: "private", fails: true })), "changed", "what docmodel refuses is said in its own words");
  const more = open(at).run;
  assert.equal(await go(more.call(put, { into: "shared", reads: secret })), "private", "one operation that reads in private and writes for others");
  assert.deepEqual(written, [...places, "private", "private"]);
});

test("a reach that has more than pages, or nothing that says where it goes, carries nothing private, wherever it would write", { tags: ["ops.check-access"] }, async t => {
  const { entry, open, go, written } = await start(t);
  for (const by of [mail, send]) {
    const { run } = open("own-chat");
    assert.equal(await go(run.call(by, { into: "shared" })), "written");
    assert.equal(await go(run.call(by, { into: "private", reads: secret })), "private");
    assert.equal(entry.drew(run), true);
    assert.equal(await go(run.call(by, { into: "private" })), "private");
  }
  assert.deepEqual(written, ["shared", "shared"]);
});

test("the question is answered by what the speaker has read until now, also when he has ended meanwhile", { tags: ["ops.check-access"] }, async t => {
  const { one, me, entry, context, open } = await start(t), { run, stop } = open("own-chat"), team = context.look(open("comment:shared").run), own = context.look(run), denied = { code: "private" };
  const tool = one.orbit.as({ person: "ada", agent: { id: "ao" } } as never, "tool");
  assert.deepEqual([me, run, tool].map(speaker => context.look(speaker).sharedAnswer).concat(team.sharedAnswer), [false, false, true, true], "where an answer goes that nobody has said counts as shared");
  for (const into of places) { own.confine(into); context.look(me).confine(into); }
  assert.equal(entry.get(run, papers, secret)?.text, secret);
  const asked = () => {
    own.confine("private");
    for (const into of ["shared", "unknown"] as const) assert.throws(() => own.confine(into), denied);
  };
  asked();
  stop.abort();
  asked();
  for (const into of places) context.look(me).confine(into);
  team.confine("shared");
  assert.throws(() => team.confine("private"), denied, "and nothing that others will read goes the other way");
});

for (const at of ["own-chat", "comment:shared"] as const) test(`a module finds what it has kept for itself while a run for ${at} is at work, and the run learns nothing by it`, { tags: ["ops.check-access"] }, async t => {
  const receipts = kernel.collection({ id: "docmodel.receipts", feature, place: "device", key: { id }, fields: { text: kernel.text(200) } });
  const note = operation({ ...base("note"), id: "docmodel.note", does: "write", silent: true, agent: "never", input: given, writes: [kernel.writes(receipts, { create: true })] });
  const work = operation({ ...base("work"), id: "docmodel.work", does: "reach", agent: "may", says: () => "work", input: kernel.shape({}) });
  const found: (string | undefined)[] = [];
  let context!: kernel.Context, entry!: kernel.AgentEntry;
  const keeper = drive(contract({ id: "docmodel", name: words("docmodel"), guards: "shared", collections: [receipts], operations: { note, work } }), given => {
    context = given;
    return {
      guard: { may: () => ({ yes: true }), sees: () => false },
      operations: { note: (tx: kernel.Tx, { id }: { id: string }) => { tx.create(receipts, { text: id }, { key: id }); }, work: { async run() {
        await given.work.run({ lane: "now", from: given.own }, turn => turn.call(note, { id: "kept" }));
        found.push(given.own.get(receipts, "kept")?.text, [...given.own.all(receipts)][0]?.text);
      } } },
    };
  });
  const host = drive(contract({ id: "agent", name: words("agent"), uses: [agentEntry] }), given => { entry = given.use(agentEntry); return {}; });
  const world = new World(), one = new Desk(world, [keeper, host], "ada"), { me } = await one.open();
  t.after(() => one.close());
  for (const part of ["docmodel", "agent"]) await world.finish(one.orbit.part(part).start());
  const run = entry.open({ from: me, agent: { id: "ao" }, signal: new AbortController().signal, bounds: () => ({ yes: true }), answer: { at } });
  assert.equal(await world.finish(codeOf(run.call(work, {}))), "written");
  assert.deepEqual([found, entry.drew(run)], [["kept", "kept"], false]);
  assert.equal(context.look(run).get(receipts, "kept")?.text, at === "own-chat" ? "kept" : undefined);
  assert.equal(entry.drew(run), at === "own-chat", "what it reads itself counts");
});

test("what follows a private act by itself reaches private notes and nothing else", { tags: ["ops.check-access"] }, async t => {
  const { world, me, heard, go } = await start(t);
  for (const [paper, codes] of [["paper:other", ["written", "private", "private", "private"]], ["open:other", ["written", "written", "written", "written"]]] as const) {
    heard.length = 0;
    assert.equal(await go(me.call(keep, { id: paper })), "written");
    await world.run();
    assert.deepEqual(heard, codes, paper);
  }
});

for (const reads of [secret, undefined]) test(`a colleague's device gets no trace of a write into a private note${reads ? "" : " before which nothing private was read"}, and the same call is still made once`, { tags: ["ops.check-access"] }, async t => {
  const { world, me, open, go, written, shared } = await start(t), before = shared(), { run } = open("own-chat");
  for (const [speaker, key] of [[run, "of the agent"], [me, "of the person"]] as const) {
    const call = () => go(speaker.call(put, { into: "private", ...(reads && { reads }) }, { key }));
    assert.deepEqual([await call(), await call()], ["written", "written"]);
  }
  assert.deepEqual(written, ["private", "private"], "each key has written once");
  const known = async (speaker: kernel.Caller) => (await world.finish(speaker.became(put, "of the agent"))).is;
  assert.deepEqual([await known(run), await known(open("comment:shared").run)], ["done", "never"], "and an answer for others isn't told of it");
  assert.equal(shared(), before);
  assert.equal(await go(me.call(put, { into: "shared" }, { key: "for all" })), "written");
  assert.notEqual(shared(), before);
});

test("after a private read, may() and Eye.may() refuse operations that leave the device with privateRun words", { tags: ["ops.check-access"] }, async t => {
  const { world, entry, open, go } = await start(t), { run } = open("own-chat");
  const refused = {
    yes: false,
    code: "private",
    says: {
      en: "This run read a private record and cannot share its contents.",
      zh: "本次运行读取了私密记录，不能分享其中的内容。",
    },
  };
  assert.equal(run.may(send).yes, true);
  assert.equal(run.may(mail).yes, true);
  assert.equal(run.may(put).yes, true);
  assert.equal(run.may(keep).yes, true);
  const before = (await world.finish(run.call(checkMay, {}))).out;
  assert.deepEqual(before, { send: { yes: true }, mail: { yes: true }, put: { yes: true }, keep: { yes: true } });
  assert.equal(await go(run.call(send, { into: "shared" }, { key: "before-private" })), "written");
  assert.equal(entry.get(run, papers, secret)?.text, secret);
  assert.equal(entry.drew(run), true);
  assert.deepEqual(run.may(send), refused);
  assert.deepEqual(run.may(send, { into: "private" }), refused);
  assert.deepEqual(run.may(send, { into: "private" }, "permission"), { yes: true });
  assert.equal(await go(run.call(send, { into: "private" }, { key: "still-external" })), "private");
  assert.deepEqual(run.may(mail), refused);
  assert.equal(run.may(put).yes, true);
  assert.equal(run.may(keep).yes, true);
  const after = (await world.finish(run.call(checkMay, {}))).out;
  assert.deepEqual(after, { send: refused, mail: refused, put: { yes: true }, keep: { yes: true } });
  assert.equal((await world.finish(run.became(send, "before-private"))).is, "done");
});
