import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  agentEntry, agree, collection, contract, event, flag, implement, key, maybe, operation, Orbit, questions, Refusal, shape, stopWaiting, text, undo, writes,
  type AgentEntry, type Host, type Look, type Module, type Speaker, type Words,
} from "../../../src/kernel/index.ts";
import { Disk, hash, random, Time, turn } from "./disk.ts";

const name = { en: "Note", zh: "笔记" }, feature = "note.write";
const notes = collection({ id: "note.notes", key: { id: key("note") }, fields: { title: text(200), parent: maybe(key("note")) }, shownAs: "title", feature });
const write = operation({ id: "note.write", name, what: name, feature, does: "write", agent: "may", says: input => input.title,
  input: shape({ title: text(200), secret: flag(), parent: maybe(key("note")), both: maybe(flag()), moved: maybe(flag()) }),
  output: key("note"), writes: [writes(notes, { create: true })] });
const rename = operation({ id: "note.rename", name, what: name, feature, does: "write", agent: "asks", says: input => input.title,
  input: shape({ id: key("note"), title: text(200) }), writes: [writes(notes, { fields: ["title"] })] });
const titles = operation({ id: "note.titles", name, what: name, feature, does: "read", agent: "may", input: shape({ act: maybe(text(100)), timeline: maybe(flag()) }), output: text(500) });
const resolve = operation({ id: "note.resolve", name, what: name, feature, does: "write", agent: "may", says: input => input.thread,
  input: shape({ thread: key("note"), reply: maybe(text(100)) }), writes: [writes(notes, { create: true, fields: ["title"] })] });
const send = operation({ id: "note.send", name, what: name, feature, does: "reach", agent: "may", says: () => "Send",
  input: shape({ title: text(200) }) });
const retire = operation({ id: "note.retire", name, what: name, feature, does: "write", agent: "may", says: () => "End this copy",
  input: shape({ id: key("note") }), writes: [writes(notes, { delete: true })] });
const move = operation({ id: "note.move", name, what: name, feature, does: "reach", agent: "never", says: input => input.title,
  input: shape({ from: key("note"), title: text(200), secret: flag() }), output: key("note") });
const copy = operation({ id: "note.copy", name, what: name, feature, does: "write", agent: "may", says: () => "Copy title",
  input: shape({ id: key("note") }), writes: [writes(notes, { create: true })] });
const count = operation({ id: "note.count", name, what: name, feature, does: "write", agent: "may", says: () => "Count",
  input: shape({ id: key("note") }), writes: [writes(notes, { create: true })] });
const created = event({ id: "note.created", name, feature, of: notes, is: "created" });
const of = contract({ id: "note", name, collections: [notes], operations: { write, rename, titles, resolve, send, retire, move, copy, count }, follows: { added: { event: created, runs: "everywhere", feature, past: true } } });

let seed = 10;
async function start(more: Partial<Host> = {}, team = false, person = "ann", extra: Module[] = []) {
  const disk = new Disk(), local = new Disk(), pick = random(++seed), notices: string[] = [];
  const policy = { shared: true, sent: 0, refused: "", followed: false };
  const module: Module = { of, load: async () => ({ default: implement(of, () => ({
    operations: {
      write(tx, { title, secret, parent, both, moved }) {
        if (both) tx.create(notes, { title }, { private: !secret });
        tx.say(moved ? "Moved here" : title);
        return tx.create(notes, { title, ...(parent && { parent }) }, { private: secret });
      },
      rename: (tx, { id, title }) => tx.change(notes, id, { title }),
      count: {
        async look({ id }, eye) {
          return [[...eye.all(notes)].length, eye.deleted(notes, id)?.title ?? "none", eye.get(notes, id)?.title ?? "none"];
        },
        do(tx, { id }, checked) {
          const counts = [...checked, [...tx.all(notes)].length, tx.deleted(notes, id)?.title ?? "none", tx.get(notes, id)?.title ?? "none"];
          tx.create(notes, { title: counts.join("/") });
        },
      },
      copy: {
        async look({ id }, eye) { return eye.get(notes, id)!.title; },
        do(tx, _, title) { tx.create(notes, { title }); },
      },
      retire(tx, { id }) { tx.say("Moved away"); tx.delete(notes, id); },
      move: { async run({ from, title, secret }, turn) {
        const source = turn.get(notes, from);
        if (!source || source.$.private === secret) throw new Refusal("changed", "Choose the other log");
        const { out } = await turn.call(write, { title, secret, moved: true }, { key: "move:new:" + from });
        await turn.call(retire, { id: from }, { expect: source.$.revision, key: "move:end:" + from });
        return out;
      } },
      resolve: {
        async look({ thread }, eye) {
          if (!policy.shared && eye.get(notes, thread)) throw new Refusal("private", "Page became private");
          return null;
        },
        do(tx, { thread, reply }) {
          if (reply) tx.create(notes, { title: reply, parent: thread });
          tx.change(notes, thread, { title: "Resolved" });
        },
      },
      send: { run: async () => { policy.sent++; } },
      titles: async ({ act, timeline }, eye) => timeline ? (await eye.past({ most: 10 })).acts.map(row => row.act.words).join() : act ? JSON.stringify(await eye.travel(act)) : [...eye.all(notes)].map(row => row.title + ":" + row.$.private).join(","),
    },
    follows: { async added({ act, private: mine, now }, speaker) {
      if (!mine) notices.push(JSON.stringify(act));
      if (now()?.title !== "Trigger") return;
      const { out } = await speaker.call(write, secret);
      policy.followed = !!out;
      try { await speaker.call(send, { title: secret.title }); }
      catch (error) { if (!(error instanceof Refusal)) throw error; policy.refused = error.code; }
    } },
  })) }) };
  const orbit = await Orbit.open({ disk, local, clock: new Time(), hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""), ...more,
  }, [module, ...extra], { person, workspace: { kind: team ? "team" : "solo", name: "" } });
  await orbit.caughtUp();
  await orbit.part("note").start();
  const { me } = orbit;
  return { orbit, me, disk, local, notices, policy, list: async () => (await me.call(titles, {})).out };
}
const secret = { title: "Unsent diagnosis", secret: true };

test("an agent never gets its owner's private words, and a private write never wakes a colleague's timeline", async () => {
  const { orbit, me } = await start({ privacy: { tell() {} } }, true);
  const stop = new AbortController();
  const agent = orbit.stay(orbit.as({ person: me.me, agent: { id: "helper" } }, "agent"), stop.signal);
  const bob = orbit.stay(orbit.as({ person: "bob" }, "window"), stop.signal);
  const draws: string[] = [];
  bob.answer(titles, { timeline: true }, (_, caller) => { draws.push(caller.by.person); });
  await orbit.still();
  const { out } = await me.call(write, secret);
  await orbit.still();
  await turn();
  assert.deepEqual(draws, ["bob"]);
  const words = await agent.said(notes, out, "title");
  await me.call(write, common);
  await orbit.still();
  await turn();
  stop.abort();
  await orbit.close();
  assert.deepEqual([words?.words ?? null, draws], [null, ["bob", "ann"]]);
});

test("shared agent history omits even the arrival marker of a private child, while its owner can read their own words", async () => {
  const { orbit, me } = await start({ privacy: { tell() {} } }, true);
  const shared = orbit.stay(orbit.as({ person: "bob", agent: { id: "helper" } }, "agent"), new AbortController().signal);
  await me.call(write, common);
  const before = await shared.past({ most: 10 });
  const child = await me.call(write, secret);
  assert.equal((await me.said(notes, child.out, "title"))?.words, secret.title);
  assert.equal(await shared.said(notes, child.out, "title"), null);
  const after = await shared.past({ most: 10 });
  assert.equal(after.arrived, before.arrived);
  assert.deepEqual(after.acts.map(one => one.act.words), [common.title]);
  assert.deepEqual((await shared.past({ most: 10, records: [child.out] })).acts, []);
  assert.equal((await me.past({ most: 10 })).acts.length, 2);
  await orbit.close();
});

const common = { title: "Public meeting", secret: false };
const contents = (disk: Disk, prefix = "") => [...disk.data].filter(([path]) => path.startsWith(prefix)).map(([, body]) => body).join("");

test("a private destination survives a cold restart until the loaded row shows deletion", { tags: ["ops.check-access"] }, async t => {
  const first = await start();
  const live = (await first.me.call(write, secret)).out;
  const gone = (await first.me.call(write, { ...secret, title: "Removed" })).out;
  await first.me.call(retire, { id: gone }, { expect: first.me.get(notes, gone)!.$.revision, press: first.orbit.press() });
  await first.orbit.close();
  const pick = random(++seed);
  const second = await Orbit.open({
    disk: first.disk, local: first.local, clock: new Time(), hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""),
  }, [], { person: "ann", workspace: { kind: "solo", name: "" } });
  t.after(() => second.close());
  await second.caughtUp();
  assert.equal(second.store.has(notes), false);
  assert.equal(second.store.privatePlace(live), true);
  assert.equal(second.store.privatePlace(gone), true);
  assert.equal(second.store.privatePlace("note:unknown"), false);
  await second.store.load(notes);
  assert.equal(second.store.privatePlace(live), true);
  assert.equal(second.store.privatePlace(gone), false);
});

test("a shared answer omits private records before reading, including deleted rows, receipts, context and children", { tags: ["ops.check-access"] }, async t => {
  const inspect = operation({ id: "agent.inspect", name, what: name, feature, does: "read", agent: "may", input: shape({ id: key("note") }), output: text(500) });
  const share = operation({ id: "agent.share", name, what: name, feature, does: "reach", agent: "may", input: shape({}), output: text(500), says: () => "Share" });
  const agentModule = contract({ id: "agent", name, uses: [agentEntry], reads: [notes], operations: { inspect, share } });
  let entry!: AgentEntry;
  const client: Module = { of: agentModule, load: async () => ({ default: implement(agentModule, context => {
    entry = context.use(agentEntry);
    const list = (view: Look) => [...view.all(notes)].map(row => row.title).join(",");
    return { operations: {
      inspect({ id }, eye) {
        assert.equal(context.newest(notes)?.act, context.newest(notes, "shared")?.act);
        assert.equal(context.newest(notes)?.read, undefined);
        return [list(eye), list(context), eye.nameOf(id), eye.fate(notes, id), context.get(notes, id)?.title ?? "missing"].join("/");
      },
      share: { async run(_, turn) { return list(turn) + "/" + list(context); } },
    } };
  }) }) };
  const { orbit, me, disk } = await start({}, false, "ann", [client]);
  t.after(() => orbit.close());
  await orbit.part("agent").start();
  const agent = { id: "helper", session: "own-chat", answer: { at: "own-chat" } };
  const open = (answer?: Parameters<AgentEntry["open"]>[0]["answer"], from: Speaker = me) =>
    entry.open({ from, agent, signal: new AbortController().signal, bounds: () => ({ yes: true }), ...(answer && { answer }) });
  const own = { at: "own-chat" } as const, chat = open(own);
  const shared = (await me.call(write, common)).out;
  const { out: id, act } = await chat.call(write, secret, { key: "secret" });
  const gone = (await me.call(write, { title: "Discarded draft", secret: true })).out;
  await me.call(retire, { id: gone }, { expect: me.get(notes, gone)!.$.revision, press: orbit.press() });
  const visible = common.title + ":false";
  const stay = orbit.stay(open(), new AbortController().signal);
  assert.deepEqual([...stay.all(notes)].map(row => row.title), [common.title]);
  for (const key of [id, gone, "note:never"] as const) {
    await assert.rejects(stay.text(notes, key, "title"), { code: "missing", message: "The record is not here." });
  }
  const pages: string[][] = [];
  const stop = stay.live(notes, {}, rows => { pages.push(rows.map(row => row.title)); });
  await orbit.still();
  stop();
  assert.deepEqual(pages, [[common.title]]);
  const read = async (run: Speaker) => (await run.call(titles, {})).out;
  const unknown = open();
  assert.equal(await read(unknown), visible);
  assert.equal(await read(open({ at: "file:absent" })), visible);
  assert.equal((await unknown.call(share, {})).out, common.title + "/" + common.title);
  assert.equal((await unknown.call(inspect, { id })).out, [common.title, common.title, id, "unknown", "missing"].join("/"));
  assert.deepEqual(await unknown.became(write, "secret"), { is: "never" });
  await assert.rejects(Promise.resolve(unknown.call(write, common, { key: "secret" })), { code: "missing" });
  await assert.rejects(Promise.resolve(unknown.call(write, secret, { key: "secret" })), { code: "missing" });
  assert.equal((await unknown.call(titles, { act: act! })).out, (await unknown.call(titles, { act: "unknown" })).out);
  assert.equal(entry.drew(unknown), false);
  const notices: Words[] = [];
  const answer = { at: shared, asked: [secret.title], omitted: (why: Words) => { notices.push(why); } };
  const run = open(answer);
  answer.at = id;
  answer.asked.length = 0;
  assert.equal(notices.length, 0);
  assert.equal(await read(open(own, run)), visible);
  assert.equal(await read(run), visible);
  assert.equal(notices.length, 1);
  assert.ok(notices[0]?.zh && notices[0].en && !JSON.stringify(notices).includes(secret.title));
  assert.doesNotMatch(notices[0].en, /shared|team/i);
  assert.doesNotMatch(notices[0].zh, /共享|团队/);
  assert.match(notices[0].en, /private note/);
  assert.match(notices[0].zh, /私密笔记/);
  assert.equal(entry.drew(run), false);
  const linked = open({ ...answer, at: shared, asked: [gone] });
  assert.equal(await read(linked), visible);
  assert.equal(notices.length, 1);
  await linked.call(count, { id: gone });
  assert.equal(notices.length, 2);
  assert.ok([...me.all(notes)].some(row => row.title === "1/none/none/1/none/none"));
  await run.call(write, { title: "Reply: " + visible, secret: false });
  assert.ok(!contents(disk, "log/").includes(secret.title));
  for (const privateRun of [chat, open({ at: id })]) {
    assert.ok((await read(privateRun)).includes(secret.title));
    assert.equal(entry.drew(privateRun), true);
    await assert.rejects(Promise.resolve(privateRun.call(write, common)), { code: "private" });
  }
  const added = await chat.call(write, { title: "Private follow-up", secret: true });
  assert.equal(me.get(notes, added.out)?.$.private, true);
  await assert.rejects(Promise.resolve(chat.call(rename, { id, title: "Revised diagnosis" }, {
    key: "rename", expect: me.get(notes, id)!.$.revision,
  })), { code: "ask-first" });
  assert.equal([...me.all(questions)].length, 1);
  assert.equal([...stay.all(questions)].length, 0);
  assert.ok(!contents(disk, "log/").includes("diagnosis"));
});

test("a private comment has its own replay, receipt, history and writer; no common event, search result or visible task", async () => {
  const { me, disk, local, orbit, notices, list } = await start();
  const paths: string[] = [];
  me.live(notes, { where: row => !row.$.private }, rows => { paths.push(...rows.map(r => r.title)); });
  const made = await me.call(write, secret, { key: "private request" });
  await me.call(write, common);
  await orbit.still();
  assert.deepEqual((await list()).split(",").sort(), [common.title + ":false", secret.title + ":true"]);
  assert.equal(me.get(notes, made.out)?.$.private, true);
  assert.equal(me.nameOf(made.out), secret.title);
  assert.deepEqual([...me.all(notes, "shared")].map(note => note.title), [common.title]);
  assert.deepEqual(paths, [common.title]);
  assert.equal(notices.length, 1);
  for (const text of [contents(disk, "log/"), JSON.stringify(notices), JSON.stringify(await orbit.health())]) {
    assert.ok(!text.includes(secret.title) && !text.includes(made.out) && !text.includes(made.act!));
  }
  assert.ok(contents(disk, "private/log/").includes(secret.title));
  await orbit.close();
  const again = await start({ disk, local });
  const saved = await again.me.call(write, secret, { key: "private request" });
  assert.equal(saved.again, true);
  assert.equal(saved.act, made.act);
  const prior = await again.me.asOf(notes, made.out, made.act!);
  assert.equal(prior?.$.private, true);
  assert.equal(prior?.title, secret.title);
  const edit = await again.me.call(rename, { id: made.out, title: "New diagnosis" });
  await again.me.call(undo, { act: edit.act! });
  assert.equal(again.me.get(notes, made.out)?.title, secret.title);
  assert.ok(!contents(disk, "log/").includes("diagnosis"));
  await again.orbit.close();
  const other = await start({ disk: disk.fork() });
  assert.equal(other.me.get(notes, made.out)?.$.private, true);
  assert.equal((await other.orbit.as({ person: "ben" }, "window").call(titles, {})).out, common.title + ":false");
  await other.orbit.close();
});

test("a device marker may reuse a private note ID but a shared marker may not", { tags: ["ops.check-access"] }, async t => {
  const spec = { key: { id: key("note") }, fields: { seen: flag() }, feature } as const;
  const local = collection({ ...spec, id: "marks.local", place: "device" });
  const shared = collection({ ...spec, id: "marks.shared" });
  const mark = operation({
    id: "marks.add", name, what: name, feature, does: "write", agent: "may", says: () => "Mark as seen",
    input: shape({ id: key("note"), device: flag() }), writes: [writes(local, { create: true }), writes(shared, { create: true })],
  });
  const marks = contract({ id: "marks", name, collections: [local, shared], operations: { mark } });
  const extra: Module = { of: marks, load: async () => ({ default: implement(marks, () => ({ operations: {
    mark(tx, { id, device }) { tx.create(device ? local : shared, { seen: true }, { key: id }); },
  } })) }) };
  const { me, disk, orbit } = await start({ privacy: { tell() {} } }, true, "ann", [extra]);
  t.after(() => orbit.close());
  const { out: id } = await me.call(write, secret);
  const before = contents(disk, "log/");
  await me.call(mark, { id, device: true });
  assert.equal(me.get(local, id)?.seen, true);
  await assert.rejects(Promise.resolve(me.call(mark, { id, device: false })), { code: "private", message: /separate/i });
  assert.equal(me.get(shared, id), undefined);
  assert.equal(contents(disk, "log/"), before);
  assert.ok(!before.includes(id));
});

test("a reply can name a teammate's task privately; no public parent, reply, or half of a mixed operation is written", async () => {
  const { me, disk, orbit } = await start();
  const shared = await me.call(write, common);
  const mine = await me.call(write, { ...secret, parent: shared.out });
  const before = disk.counts.write;
  for (const input of [{ ...common, parent: mine.out }, { ...common, both: true }, { ...secret, both: true }]) {
    await assert.rejects(Promise.resolve(me.call(write, input)), { code: "private", message: /separate/i });
  }
  assert.equal(disk.counts.write, before);
  await orbit.close();
  const copy = new Disk();
  for (const [path, value] of disk.data) if (!path.startsWith("private/")) copy.data.set(path, value);
  const colleague = await start({ disk: copy }, true, "ben");
  assert.equal(await colleague.list(), common.title + ":false");
  assert.equal(colleague.me.fate(notes, mine.out), "unknown");
  await colleague.orbit.close();
});

test("a page moves in one command with two separate acts; a cut between them never loses the original or duplicates the destination", async () => {
  const { me, disk, orbit } = await start();
  const source = await me.call(write, secret);
  const publish = () => me.call(move, { from: source.out, ...common }, { press: orbit.press() });
  disk.hook = (kind, path) => { if (kind === "write" && path.startsWith("private/")) throw new Error("disk full"); };
  await assert.rejects(Promise.resolve(publish()), { code: "failed" });
  assert.equal(me.get(notes, source.out)?.title, secret.title);
  delete disk.hook;
  const shared = await publish();
  assert.equal(me.fate(notes, source.out), "deleted");
  assert.equal(me.get(notes, shared.out)?.$.private, false);
  const back = await me.call(move, { from: shared.out, ...secret }, { press: orbit.press() });
  assert.notEqual(back.out, source.out);
  assert.equal(me.fate(notes, shared.out), "deleted");
  assert.equal(me.get(notes, back.out)?.$.private, true);
  assert.deepEqual((await orbit.store.history(notes, shared.out)).map(a => a.words), ["Moved here", "Moved away"]);
  const publicLog = contents(disk, "log/");
  assert.ok(![source.out, source.act!, back.out, secret.title].some(word => publicLog.includes(word)));
  await orbit.close();
});

test("a shared decision runs again without private rows in look and tx, even after deletion", async () => {
  const { me, disk, orbit } = await start();
  const { out: id } = await me.call(write, secret);
  await me.call(count, { id });
  await me.call(retire, { id }, { expect: me.get(notes, id)!.$.revision });
  await me.call(count, { id });
  assert.deepEqual([...me.all(notes, "shared")].map(r => r.title).sort(), ["0/none/none/0/none/none", "1/none/none/1/none/none"]);
  assert.ok(!contents(disk, "log/").includes(secret.title));
  await orbit.close();
});

test("a private plan keeps both the approval and the resulting change private", async () => {
  const { me, orbit, disk } = await start();
  const { out: id, act } = await me.call(write, secret);
  const agent = orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
  const input = { id, title: "Changed" }, options = { key: "edit", expect: me.get(notes, id)!.$.revision };
  await assert.rejects(Promise.resolve(agent.call(rename, input, options)), { code: "ask-first" });
  const question = [...me.all(questions)][0]!;
  await me.call(agree, { questions: [question.key] }, { press: orbit.press() });
  assert.equal(contents(disk, "log/"), "");
  await agent.call(rename, input, { ...options, plan: question.plan.seal });
  assert.equal(me.get(notes, id)?.title, input.title);
  const other = orbit.as({ person: "ben" }, "window");
  assert.equal((await other.call(titles, { act: act! })).out, (await other.call(titles, { act: "unknown.1" })).out);
  await orbit.close();
});

test("a write cannot put a private title from its asynchronous read into a shared record", async () => {
  const { me, orbit, disk } = await start();
  const { out: id } = await me.call(write, secret);
  await assert.rejects(Promise.resolve(me.call(copy, { id })), { code: "private" });
  assert.equal(contents(disk, "log/"), "");
  await orbit.close();
});

test("stopping a wait for a private parent keeps its missing ID out of the shared receipt and log", async () => {
  const first = await start(), second = await start();
  const parent = await first.me.call(write, secret);
  const edit = await first.me.call(rename, { id: parent.out, title: "Private update" });
  for (const [path, body] of first.disk.data) if (body.includes('"act":"' + edit.act + '"')) second.disk.data.set(path, body);
  await second.orbit.store.look();
  assert.ok(!JSON.stringify((await second.orbit.health()).missing).includes(parent.act!));
  const skip = await second.me.call(stopWaiting, { of: notes.id, key: parent.out }, { key: "skip" });
  assert.deepEqual(skip.out.without, [parent.act]);
  assert.equal(contents(second.disk, "log/"), "");
  assert.ok(second.orbit.store.privateAct(skip.act));
  await first.orbit.close();
  await second.orbit.close();
});

test("the newest change follows this table's reading order without raising the shared counter", async () => {
  const { me, orbit } = await start();
  await me.call(write, secret);
  const table = orbit.store.table(notes);
  const mine = await me.call(write, secret);
  assert.equal(table.last?.act, mine.act);
  const shared = await me.call(write, common);
  assert.equal(table.last?.act, shared.act);
  assert.equal(table.last?.n, 1);
  await me.call(write, secret);
  assert.equal(table.newest("shared")?.act, shared.act);
  await orbit.close();
});

test("undo of a shared copy does not need the original source", async () => {
  const { me, orbit } = await start();
  const { out: id } = await me.call(write, common);
  const copyAct = await me.call(copy, { id });
  await me.call(undo, { act: copyAct.act! });
  assert.deepEqual([...me.all(notes)].map(row => row.id), [id]);
  await orbit.close();
});

for (const reply of [undefined, "Reply"]) test(`undo repeats the thread check even with optional fields and a reply: ${reply ?? "no reply"}`, async () => {
  const { me, orbit, policy, disk } = await start();
  const { out: thread } = await me.call(write, common);
  const resolved = await me.call(resolve, { thread, reply });
  policy.shared = false;
  const before = disk.counts.write;
  await assert.rejects(Promise.resolve(me.call(resolve, { thread })), { code: "private" });
  await assert.rejects(Promise.resolve(me.call(undo, { act: resolved.act! })), { code: "private" });
  assert.equal(disk.counts.write, before);
  assert.equal(me.get(notes, thread)?.title, "Resolved");
  await orbit.close();
});

test("a private event may change private records but cannot reach another person", async () => {
  const { me, orbit, disk, policy } = await start();
  await me.call(write, { title: "Trigger", secret: true });
  await orbit.still();
  assert.equal(policy.followed, true);
  assert.equal(policy.sent, 0);
  assert.equal(policy.refused, "private");
  assert.equal(contents(disk, "log/"), "");
  assert.ok(contents(disk, "private/log/").includes(secret.title));
  await orbit.close();
});

const carrier = (kind: "git" | "obsidian-sync" | "folder" | "none", nudged = () => {}) => ({
  kind, most: 5_000_000, nudge: nudged, carries: () => ({ yes: true as const }), arrived: () => "yes" as const,
});

test("an open team asks again before every private write, including files, even if Sync starts during proof", async () => {
  const route = carrier("git"), told: string[] = [];
  let switched = false;
  const { me, orbit, disk, local } = await start({ carrier: route, privacy: {
    tell: message => told.push(message.en), git: async () => {
      if (switched) route.kind = "obsidian-sync";
      return "excluded";
    },
  } }, true);
  await me.call(write, secret);
  switched = true;
  await me.call(write, { ...secret, title: "On phone" });
  await orbit.store.privateFiles.write("files/photo.jpg", "photo");
  assert.ok(!contents(disk).includes("On phone"));
  assert.equal(local.data.get("private/files/photo.jpg"), "photo");
  assert.equal(told.length, 1);
  await orbit.close();
  const again = await start({ disk, local: new Disk(), carrier: route, privacy: { tell() {} } }, true);
  assert.equal(await again.list(), secret.title + ":true");
  await again.orbit.close();
});

test("a team folder without proof never writes private data to the vault, even with no active carrier", async () => {
  const route = carrier("none");
  const { me, orbit, disk, local } = await start({ carrier: route, privacy: { tell() {} } }, true);
  await me.call(write, secret);
  assert.ok(contents(local, "private/log/").includes(secret.title));
  assert.equal(disk.counts.write, 0);
  route.kind = "git";
  await assert.rejects(orbit.store.privateFiles.write("files/photo.jpg", "photo"), { code: "private", message: /not available/ });
  await orbit.close();
});

test("team Git must prove that private files and history are excluded before every write", async () => {
  let proof: "tracked" | "history" | "missing" | "excluded" = "tracked";
  const { disk, orbit, me } = await start({ carrier: carrier("git"), privacy: { git: async () => proof } }, true);
  for (const problem of ["tracked", "history", "missing"] as const) {
    proof = problem;
    await assert.rejects(Promise.resolve(me.call(write, secret)), { code: "private", message: /Orbit-Ob\/private\// });
    await assert.rejects(orbit.store.privateFiles.write("files/photo.jpg", "picture"), { code: "private" });
    await assert.rejects(orbit.store.privateFiles.write("conflicts/passage-1.json", "text"), { code: "private" });
  }
  assert.equal(disk.counts.write, 0);
  proof = "excluded";
  const made = await me.call(write, secret);
  await orbit.store.privateFiles.write("files/photo.jpg", "picture");
  assert.equal(disk.data.get("private/files/photo.jpg"), "picture");
  proof = "tracked";
  await assert.rejects(Promise.resolve(me.call(rename, { id: made.out, title: "STOP" })), { code: "private" });
  assert.equal(me.get(notes, made.out)?.title, secret.title);
  assert.equal((await me.travel(made.act!)).is, "only-here");
  await orbit.close();
});

test("team Git private-folder refusal explains the cause and way out for each proof result in both languages", async t => {
  let state: "missing" | "tracked" | "history" | "throw" = "missing";
  const { disk, orbit, me } = await start({
    carrier: carrier("git"),
    privacy: {
      git: async () => {
        if (state === "throw") throw new Error("secret-detail");
        return state;
      },
    },
  }, true);
  t.after(() => orbit.close());

  const refused = async (run: () => Promise<unknown>): Promise<Refusal> => {
    let caught: unknown;
    await assert.rejects(run, (error: unknown) => { caught = error; return error instanceof Refusal && error.code === "private"; });
    return caught as Refusal;
  };

  for (const next of ["missing", "tracked", "history", "throw"] as const) {
    state = next;
    const error = await refused(() => Promise.resolve(me.call(write, secret)));
    assert.equal(error.message, error.says.en);
    for (const folder of ["Orbit-Ob/private/", "Orbit/private/"]) {
      assert.ok(error.says.en.includes(folder), `${next} en should name ${folder}`);
      assert.ok(error.says.zh.includes(folder), `${next} zh should name ${folder}`);
    }
    assert.match(error.says.en, /Nothing private was written\./);
    assert.match(error.says.zh, /未写入私密内容。/);
    assert.ok(!error.says.en.includes("secret-detail") && !error.says.zh.includes("secret-detail"));

    if (next === "missing") {
      assert.match(error.says.en, /maintainer/i);
      assert.match(error.says.en, /Git backups/);
      assert.match(error.says.en, /Check Git setup/);
      assert.match(error.says.en, /Update Orbit \.gitignore rules/);
      assert.match(error.says.en, /next sync/);
      assert.match(error.says.en, /whole team/);
      assert.match(error.says.zh, /维护者/);
      assert.match(error.says.zh, /Git 备份/);
      assert.match(error.says.zh, /核对 Git 设置/);
      assert.match(error.says.zh, /更新 \.gitignore 中的 Orbit 规则/);
      assert.match(error.says.zh, /下次同步/);
      assert.match(error.says.zh, /整个团队/);
      const fileError = await refused(() => orbit.store.privateFiles.write("files/photo.jpg", "picture"));
      assert.deepEqual(fileError.says, error.says);
    } else if (next === "tracked") {
      assert.match(error.says.en, /already in team Git/i);
      assert.match(error.says.en, /maintainer/i);
      assert.match(error.says.en, /remove/i);
      assert.doesNotMatch(error.says.en, /Update Orbit \.gitignore rules/);
      assert.match(error.says.zh, /已有私密文件在团队 Git/);
      assert.match(error.says.zh, /维护者/);
      assert.match(error.says.zh, /移除/);
      assert.doesNotMatch(error.says.zh, /更新 \.gitignore 中的 Orbit 规则/);
    } else if (next === "history") {
      assert.match(error.says.en, /once in the history of team Git/i);
      assert.match(error.says.en, /only part of that history/i);
      assert.match(error.says.en, /fetch all of it first/i);
      assert.match(error.says.en, /maintainer/i);
      assert.match(error.says.en, /remove the files from the history/i);
      assert.doesNotMatch(error.says.en, /Update Orbit \.gitignore rules/);
      assert.match(error.says.zh, /曾进入团队 Git 历史/);
      assert.match(error.says.zh, /只有部分历史/);
      assert.match(error.says.zh, /先拉取完整历史/);
      assert.match(error.says.zh, /维护者/);
      assert.match(error.says.zh, /从历史中移除/);
      assert.doesNotMatch(error.says.zh, /更新 \.gitignore 中的 Orbit 规则/);
    } else {
      assert.match(error.says.en, /Orbit could not verify that Orbit-Ob\/private\/ and Orbit\/private\/ are excluded from team Git and its history\. Nothing private was written\./);
      assert.match(error.says.en, /Git backups/);
      assert.doesNotMatch(error.says.en, /Update Orbit \.gitignore rules/);
      assert.match(error.says.zh, /无法确认团队 Git 及其历史已排除 Orbit-Ob\/private\/ 和 Orbit\/private\/。未写入私密内容。/);
      assert.match(error.says.zh, /Git 备份/);
      assert.doesNotMatch(error.says.zh, /更新 \.gitignore 中的 Orbit 规则/);
    }
  }
  assert.equal(disk.counts.write, 0);
});

test("a concurrent common edit does not wait for Git proof; cancelling the private one while it waits leaves no file", async () => {
  const entered = Promise.withResolvers<void>(), proof = Promise.withResolvers<"excluded">();
  const { me, disk, orbit } = await start({ carrier: carrier("git"), privacy: { git: () => { entered.resolve(); return proof.promise; } } }, true);
  const call = me.call(write, secret), cancelled = Promise.resolve(call);
  await entered.promise;
  const other = await me.call(write, common);
  call.cancel();
  proof.resolve("excluded");
  await assert.rejects(cancelled, { code: "cancelled" });
  assert.equal(contents(disk, "private/log/"), "");
  assert.equal(me.get(notes, other.out)?.title, common.title);
  await orbit.close();
});

test("one approval batch keeps private and shared answers in their own logs", { tags: ["ops.dispatch"] }, async () => {
  const { me, orbit, disk } = await start();
  const agent = orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
  for (const input of [secret, common]) {
    const { out: id } = await me.call(write, input);
    await assert.rejects(Promise.resolve(agent.call(rename, { id, title: "reviewed" }, {
      key: id, expect: me.get(notes, id)!.$.revision,
    })), { code: "ask-first" });
  }
  const pending = [...me.all(questions)], input = { questions: pending.map(row => row.key) };
  assert.deepEqual(pending.map(row => !!row.plan.private).sort(), [false, true]);
  const { out } = await me.call(agree, input, { press: orbit.press(), key: "both" });
  assert.deepEqual(out.answers.map(answer => answer.status), ["approved", "approved"]);
  for (const [i, row] of pending.entries()) {
    const answer = out.answers[i]!, mine = !!row.plan.private;
    assert.ok(answer.act);
    assert.equal(orbit.store.privateAct(answer.act), mine);
    assert.equal(contents(disk, "private/log/").includes(row.plan.seal), mine);
    assert.equal(contents(disk, "log/").includes(row.plan.seal), !mine);
    assert.ok(!contents(disk, "log/").includes(row.key));
  }
  assert.deepEqual((await me.call(agree, input, { press: orbit.press(), key: "both" })).out, out);
  await orbit.close();
});

test("a question to the owner about a private edit, including its title, stays on the device", async () => {
  const { me, disk, local, orbit } = await start();
  const made = await me.call(write, secret);
  const agent = orbit.as({ person: me.by.person, agent: { id: "helper" } }, "tool");
  await assert.rejects(Promise.resolve(agent.call(rename, { id: made.out, title: "Plan only" }, {
    key: "please", expect: me.get(notes, made.out)!.$.revision,
  })), { code: "ask-first" });
  assert.ok(contents(local, "kernel/device.").includes("Plan only"));
  assert.ok(!contents(disk).includes("Plan only"));
  assert.equal(contents(disk, "log/"), "");
  assert.equal(me.get(notes, made.out)?.title, secret.title);
  await orbit.close();
});

test("joining and a new writer keep the two chains independent", async () => {
  const route = carrier("obsidian-sync");
  const { me, disk, local, orbit } = await start({ carrier: route });
  let shared = "", mine = "";
  for (let i = 0; i < 17; i++) {
    const [first, second] = await Promise.all([me.call(write, common), me.call(write, secret)]);
    shared = first.act!;
    mine = second.act!;
  }
  assert.notEqual(shared.split(".")[0], mine.split(".")[0]);
  await orbit.close();
  assert.ok([...disk.data.keys()].filter(name => name.includes("/joined.")).length >= 2);
  const again = await start({ disk, local, carrier: route });
  const next = await again.me.call(write, common), other = await again.me.call(write, secret);
  assert.equal((await again.orbit.store.log.find(next.act!))?.after, shared);
  assert.equal((await again.orbit.store.log.find(other.act!))?.after, mine);
  assert.equal([...again.me.all(notes, "shared")].length, 18);
  assert.equal([...again.me.all(notes)].length, 36);
  assert.ok(!contents(disk, "log/").includes(secret.title));
  assert.ok(!contents(disk, "private/log/").includes(common.title));
  await again.orbit.close();
});

test("a colliding retry from another device must never turn a private conflict into a shared title", async () => {
  const left = await start(), right = await start();
  const made = await left.me.call(write, secret, { key: "independent draft" });
  const shared = await right.me.call(write, common, { key: "independent draft" });
  assert.equal(made.out, shared.out);
  await right.me.call(rename, { id: shared.out, title: "Later public edit" });
  for (const [name, body] of right.disk.data) left.disk.data.set(name, body);
  await left.orbit.store.look();
  const projected = () => JSON.stringify([...left.me.all(notes, "shared")]);
  assert.ok(!projected().includes(secret.title));
  assert.equal(left.me.get(notes, made.out)?.$.private, true);
  await left.orbit.close();
  const cold = await start({ disk: left.disk.fork() });
  assert.ok(!JSON.stringify([...cold.me.all(notes, "shared")]).includes(secret.title));
  await cold.orbit.close();
  await right.orbit.close();
});

test("a second person opens an empty device and leaves the first person's work intact", async () => {
  const disk = new Disk(), local = new Disk(), told: string[] = [];
  const host = { disk, local, device: { id: "desk" }, privacy: { tell: (m: { en: string }) => told.push(m.en) } };
  const ann = await start(host, true, "ann");
  const { out } = await ann.me.call(write, secret);
  await ann.orbit.host.local.write("other/draft", secret.title);
  await ann.orbit.close();
  told.length = 0;
  const ben = await start(host, true, "ben");
  assert.deepEqual(told, []);
  assert.equal(await ben.orbit.host.local.read("other/draft"), undefined);
  assert.equal(ben.me.get(notes, out), undefined);
  await ben.orbit.close();
  const back = await start(host, true, "ann");
  assert.equal(await back.orbit.host.local.read("other/draft"), secret.title);
  assert.equal(back.me.get(notes, out)?.title, secret.title);
  await back.orbit.close();
});

for (const [anonymous, teamFirst] of [["me", false], ["a".repeat(32), true]] as const) test(`only the first named owner inherits ${anonymous} on this device`, async () => {
  const solo = await start({ privacy: { tell() {} } }, teamFirst, anonymous);
  const note = await solo.me.call(write, secret);
  await solo.orbit.close();
  const here = { disk: solo.disk, local: solo.local, device: { id: solo.orbit.store.device }, privacy: { tell: (words: { en: string }) => assert.doesNotMatch(words.en, /hidden/) } };
  for (const person of ["alice", "ben", "alice"]) {
    const team = await start(here, true, person);
    assert.equal(team.me.get(notes, note.out)?.title, person === "alice" ? secret.title : undefined);
    assert.deepEqual((await team.orbit.health()).aside, []);
    await team.orbit.close();
  }
});

test("an ownerless team upgrade keeps the root; a broken owner file cannot give that root away", async () => {
  const disk = new Disk(), local = new Disk(), host = { disk, local, device: { id: "desk" } };
  await local.write("kernel/old-device-data", "unsent");
  const ann = await start(host, true, "ann");
  assert.equal(await ann.orbit.host.local.read("kernel/old-device-data"), "unsent");
  await ann.orbit.close();
  const head = local.data.get("kernel/head.json")!;
  for (const lost of [false, true]) {
    local.data.set("owner.json", "{");
    if (lost) local.data.delete("kernel/head.json");
    const ben = await start(host, true, "ben");
    assert.equal(await ben.orbit.host.local.read("kernel/old-device-data"), undefined);
    await ben.orbit.close();
    assert.equal(local.data.get("kernel/head.json"), lost ? undefined : head);
    const back = await start(host, true, "ann");
    assert.equal(await back.orbit.host.local.read("kernel/old-device-data"), lost ? undefined : "unsent");
    await back.orbit.close();
    assert.equal(local.data.get("kernel/old-device-data"), "unsent");
  }
});

test("a named sign-in links the solo private log even before the first team edit", async () => {
  const alone = await start({}, false, "me");
  const { out } = await alone.me.call(write, secret);
  await alone.orbit.close();
  const host = { disk: alone.disk, device: { id: alone.orbit.store.device }, privacy: { git: async () => "excluded" as const } };
  const first = await start({ ...host, local: alone.local }, true, "alice");
  await first.orbit.close();
  assert.equal(contents(alone.disk, "log/"), "");
  const back = await start(host, true, "alice");
  assert.equal(back.me.get(notes, out)?.title, secret.title);
  await back.orbit.close();
});

test("two offline solo groups remain linked if the image is lost before signing in", async () => {
  const phone = await start({}, false, "1".repeat(32)), mac = await start({}, false, "2".repeat(32));
  const { out } = await phone.me.call(write, secret);
  await phone.orbit.close();
  await mac.me.call(write, { ...secret, title: "Offline" });
  for (const [name, text] of phone.disk.data) mac.disk.data.set(name, text);
  await mac.orbit.store.look();
  await mac.me.call(write, { ...secret, title: "Together" });
  await mac.orbit.close();
  mac.local.data.delete("kernel/head.json");
  const host = { disk: mac.disk, privacy: { git: async () => "excluded" as const } };
  const first = await start({ ...host, local: mac.local }, true, "ann");
  await first.orbit.close();
  const back = await start(host, true, "ann");
  assert.equal(back.me.get(notes, out)?.title, secret.title);
  await back.orbit.close();
});

test("solo devices witness each other only in private acts and an unknown profile gets no access", async () => {
  const phone = await start({}, false, "f".repeat(32));
  const note = await phone.me.call(write, secret);
  await phone.orbit.close();
  const disk = phone.disk.fork(), mac = await start({ disk }, false, "mac");
  await mac.me.call(write, { ...secret, title: "On the Mac" });
  await mac.me.call(write, common);
  await mac.orbit.close();
  const group = JSON.parse(contents(disk, "private/log/").split("\n")[0]!).solo;
  assert.equal(typeof group, "string");
  assert.ok(!contents(disk, "log/").includes(group));
  const known = await start({ disk }, true, "mac");
  assert.equal(known.me.get(notes, note.out)?.title, secret.title);
  await known.orbit.close();
  const told: string[] = [];
  const stranger = await start({ disk, privacy: { tell: words => told.push(words.en) } }, true, "ben");
  assert.equal(stranger.me.get(notes, note.out), undefined);
  assert.ok(told.some(words => words.includes("Orbit-Ob/private/")));
  await stranger.orbit.close();
});

for (const bad of [undefined, "{", "[3]"]) test(`a damaged private index (${bad}) rebuilds without changing devices or exposing records`, { tags: ["store.device-caches"] }, async () => {
  const { me, orbit, local, disk } = await start();
  const item = await me.call(write, secret);
  await orbit.close();
  const head = JSON.parse(local.data.get("kernel/head.json")!);
  if (bad === undefined) local.data.delete(head.personal.ids); else local.data.set(head.personal.ids, bad);
  const restored = await start({ disk, local });
  assert.equal(restored.orbit.store.device, head.device);
  assert.equal(restored.me.get(notes, item.out)?.$.private, true);
  await restored.orbit.close();
  assert.ok(local.data.has(JSON.parse(local.data.get("kernel/head.json")!).personal.ids));
});

test("a team machine does not index a foreign private folder, including after a profile changes hands", async () => {
  const source = await start();
  const { out: id } = await source.me.call(write, secret, { key: "diagnosis" });
  await source.orbit.close();
  for (const local of [new Disk(), source.local.fork()]) {
    const other = await start({ local, disk: source.disk.fork(), carrier: carrier("git"), privacy: { git: async () => "tracked" } }, true, "ben");
    assert.equal(other.me.fate(notes, id), "unknown");
    assert.equal(await other.list(), "");
    assert.equal((await other.me.became(write, "diagnosis")).is, "never");
    assert.equal((await other.me.past({ most: 10 })).since, null);
    assert.ok(!JSON.stringify(await other.orbit.health()).includes(secret.title));
    await other.orbit.close();
  }
});

test("diagnostics and errors reveal no file names or details from the private folder", async () => {
  const { disk, me, orbit } = await start({ carrier: carrier("git"), privacy: { git: async () => { throw new Error(secret.title); } } }, true);
  const path = "private/log/" + secret.title + ".jsonl";
  disk.data.set(path, "damaged");
  const health = await orbit.health();
  assert.ok(health.aside.length);
  assert.ok(!JSON.stringify(health).includes(secret.title));
  await assert.rejects(Promise.resolve(me.call(write, secret)), { code: "private", message: /Orbit-Ob\/private/ });
  await assert.rejects(orbit.store.privateFiles.write("files/photo.jpg", "mine"), { code: "private", message: /Orbit-Ob\/private/ });
  await orbit.close();
});

test("a shared record cannot send a link to private files, even before any private record exists", async () => {
  const { orbit, disk, me } = await start({ carrier: carrier("git") });
  await orbit.store.privateFiles.write("files/photo.jpg", "mine");
  assert.equal(orbit.store.privateFiles.carries("Orbit-Ob/private/files/photo.jpg", 4)?.yes, false);
  for (const title of ["![[Orbit-Ob/private/files/photo.jpg]]", "Look at private/files/photo.jpg", "private\\conflicts\\draft.json"]) {
    await assert.rejects(Promise.resolve(me.call(write, { ...common, title })), { code: "private" });
  }
  assert.equal(contents(disk, "log/"), "");
  await orbit.close();
});

test("a shared Sync vault writes to this device after a warning, never to the vault", async () => {
  const told: string[] = [];
  const { me, orbit, disk, local } = await start({ carrier: carrier("obsidian-sync"), privacy: { tell: message => { told.push(message.en); } } }, true);
  local.hook = (kind, path) => { if (kind === "write" && path.startsWith("private/")) assert.equal(told.length, 1); };
  const made = await me.call(write, secret);
  await me.call(rename, { id: made.out, title: "Second" });
  await orbit.store.privateFiles.write("files/photo.jpg", "picture");
  assert.equal(disk.counts.write, 0);
  assert.equal(told.length, 1);
  assert.match(told[0]!, /this device/);
  assert.ok(contents(local, "private/log/").includes(secret.title));
  assert.equal(local.data.get("private/files/photo.jpg"), "picture");
  await orbit.store.privateFiles.write("conflicts/passage-1.json", "private passage");
  assert.equal(local.data.get("private/conflicts/passage-1.json"), "private passage");
  assert.equal(disk.counts.write, 0);
  await assert.rejects(orbit.store.privateFiles.write("conflicts/../log/x.json", "unsafe"), { code: "invalid" });
  await orbit.close();
});

test("solo Sync takes private work; Git backup takes it only by explicit choice", async () => {
  for (const kind of ["git", "obsidian-sync"] as const) for (const includeInBackup of [true, false]) {
    let nudges = 0;
    const { orbit, me, disk } = await start({ carrier: carrier(kind, () => { nudges++; }), privacy: { includeInBackup } });
    const made = await me.call(write, secret);
    await orbit.still();
    const sent = kind !== "git" || includeInBackup;
    assert.equal(nudges, sent ? 1 : 0);
    assert.equal((await me.travel(made.act!)).is, sent ? "elsewhere" : "only-here");
    assert.ok(contents(disk, "private/log/").includes(secret.title));
    await orbit.close();
  }
});
