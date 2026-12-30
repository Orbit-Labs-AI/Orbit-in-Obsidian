import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { comments, createComment, reactTo, replyTo, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { createDecision, decisions } from "../../../src/contracts/decision.ts";
import { documentModule, ensureFile, fileRegister, fileKey, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { clock, inboxModule, listWaiting, updateEntries, waiting as waitingPoint, type Listed, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { createTask, tasks, TieSources, type TaskKey } from "../../../src/contracts/task.ts";
import {
  approveReview, checkReview, enoughs, evaluateReview, oldReviewWriter, giveBackReview, handIn, listReviews, listSteps, reviews, reviewKeyOf, reviewModule, reviewSeen,
  reviseReview, sendBackReview, submitReview, versionOf, type Review, type ReviewKey, type ReviewRequest,
} from "../../../src/contracts/review.ts";
import {
  collection, contract, day, digest, files, filesChanged, flag, implement, key, list, maybe, offer, one, operation, orNull, shape, text, updateSettings, whole, writes,
  type Context, type Day, type Eye, type FileChange, type Handlers, type Key, type Module, type Operation, type Options, type Speaker, type Tx,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { reviewFor } from "../../../src/modules/review/index.ts";
import { inPaneOrder } from "../../../src/modules/review/list.ts";
import { createReview, reviewsOf } from "../../../src/modules/review/state.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { beginningOf } from "../../../src/shared/due.ts";
import { watchPoint } from "../../../src/shared/points.ts";
import { VaultFiles } from "../document/harness.ts";
import { only } from "../task/fixture.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

class ClockWorld extends World {
  override run(until = this.now + 50): Promise<void> { return super.run(until); }
}

const bridgeContract = contract({
  id: "test-review-waiting-signals", fixed: true,
  name: { en: "Review waiting test host", zh: "审阅等待测试宿主" },
  what: { en: "Offers vault files and file changes in review waiting tests.", zh: "在审阅等待测试中提供仓库文件和变更信号。" },
});

const testAsk = operation({
  id: "review.test-ask", feature: "review.flow", does: "write", agent: "may",
  says: () => "Test ask", name: { zh: "测试发起审阅", en: "Test ask for review" }, what: { zh: "测试夹具写入审阅人与期限。", en: "Fixture write of reviewers and due day." },
  input: shape({
    path: text(1_000), people: list(text(80), 50), version: text(64), versionAt: whole(0, 10_000_000_000_000),
    due: maybe(orNull(day())), enough: maybe(one(enoughs)), note: maybe(text(2_000)), newRound: maybe(flag()),
  }),
  output: shape({ review: key("review") }),
  writes: [writes(reviews, { create: true, fields: ["file", "asked", "due", "enough", "requests"] })], with: [ensureFile],
});

const testBulk = operation({
  id: "review.test-bulk", feature: "review.list", does: "write", agent: "may",
  says: () => "Test bulk", name: { zh: "测试批量发起", en: "Test bulk ask" }, what: { zh: "测试夹具一次写入多篇审阅。", en: "Fixture writes many reviews at once." },
  input: shape({ paths: list(text(1_000), 600), version: text(64), versionAt: whole(0, 10_000_000_000_000), people: list(text(80), 50) }),
  output: shape({ count: whole(0, 1_000) }),
  writes: [writes(reviews, { create: true, fields: ["file", "requests", "asked"] })], with: [ensureFile],
});

const testMarkSeen = operation({
  id: "review.test-mark-seen", feature: "review.in-order", does: "write", agent: "may",
  says: () => "Test mark seen", name: { zh: "测试标记已显示", en: "Test mark seen" }, what: { zh: "测试夹具在本机记下已显示的版本。", en: "Fixture records a version shown on this device." },
  input: shape({ file: fileKey, version: text(64) }),
  writes: [writes(reviewSeen, { create: true, fields: ["version", ...("person" in reviewSeen.fields ? ["person"] : [])] as never })],
});

let sequence = 0;
const nextId = (seed: string) => digest(seed + ":" + (++sequence));

type AskInput = { path: string; people: readonly string[]; version: string; versionAt: number; due?: Day | null; enough?: "one" | "every"; note?: string; newRound?: boolean };
interface AskSeen { readonly file: FileKey | undefined; readonly rows: readonly Review[] }

function fixtureOperations(getRegister: () => Promise<FileRegister | undefined>): Record<string, unknown> {
  return {
    testAsk: {
      async look(input: AskInput, eye: Eye): Promise<AskSeen> {
        const register = await getRegister(), file = register?.keyOf(input.path, eye);
        return { file, rows: file ? reviewsOf(eye, register, file) : [] };
      },
      do(tx: Tx, input: AskInput, seen: AskSeen) {
        const file = seen.file ?? tx.do(ensureFile, { path: input.path }).file, existing = seen.rows[0] ? tx.get(reviews, seen.rows[0].review) ?? seen.rows[0] : undefined;
        const allRows = [...tx.all(reviews)].filter(row => row.file === file);
        const maxRound = Math.max(0, ...allRows.flatMap(row => [...row.requests.map(r => r.round), ...row.decisions.map(d => d.round)]));
        const round = !allRows.length ? 1 : input.newRound ? maxRound + 1 : Math.max(1, maxRound);
        const entry: ReviewRequest = {
          id: nextId("ask:" + file + ":" + round), round, kind: "submit", version: input.version, versionAt: input.versionAt,
          note: input.note ?? "", by: tx.by.person, agent: tx.by.agent?.id ?? null, at: new Date(tx.now).toISOString(),
        };
        const values = {
          file, asked: [...input.people], requests: [entry], decisions: [],
          ...(input.due ? { due: input.due } : {}), ...(input.enough ? { enough: input.enough } : {}),
        };
        if (!existing) return { review: tx.create(reviews, values as Parameters<typeof tx.create>[1]) as ReviewKey };
        const cur = existing.asked, add = input.people.filter(p => !cur.includes(p)), remove = cur.filter(p => !input.people.includes(p));
        const patch: Record<string, unknown> = {
          requests: { add: [entry] },
          ...(add.length || remove.length ? { asked: { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } } : {}),
          ...(input.due !== undefined ? { due: input.due } : {}), ...(input.enough ? { enough: input.enough } : {}),
        };
        tx.change(reviews, existing.review, patch as Parameters<typeof tx.change>[2]);
        return { review: existing.review };
      },
    },
    testBulk: {
      async look(input: { readonly paths: readonly string[] }, eye: Eye) {
        const register = await getRegister();
        return { items: input.paths.map(path => ({ path, file: register?.keyOf(path, eye) })) };
      },
      do(tx: Tx, input: { readonly version: string; readonly versionAt: number; readonly people: readonly string[] }, seen: { items: readonly { path: string; file: FileKey | undefined }[] }) {
        let count = 0;
        for (const item of seen.items) {
          const file = item.file ?? tx.do(ensureFile, { path: item.path }).file;
          const request: ReviewRequest = {
            id: nextId("bulk:" + file), round: 1, kind: "submit", version: input.version, versionAt: input.versionAt,
            note: "", by: tx.by.person, agent: tx.by.agent?.id ?? null, at: new Date(tx.now).toISOString(),
          };
          const review = createReview(tx, file, { requests: [request], decisions: [] });
          if (input.people.length) tx.change(reviews, review, { asked: { add: [...input.people] } } as Parameters<typeof tx.change>[2]);
          count++;
        }
        return { count };
      },
    },
    testMarkSeen: {
      do(tx: Tx, input: { readonly file: FileKey; readonly version: string }) {
        const values: Record<string, unknown> = { version: input.version, ...("person" in reviewSeen.fields ? { person: tx.by.person } : {}) };
        if (tx.get(reviewSeen, input.file)) tx.change(reviewSeen, input.file, values as Parameters<typeof tx.change>[2]);
        else tx.create(reviewSeen, values as never, { key: input.file });
      },
    },
  };
}

const giveBackStand = {
  do(tx: Tx, input: { readonly review: ReviewKey; readonly note?: string }) {
    const row = tx.get(reviews, input.review);
    if (!row || !row.file) throw new Error("no review to give back in fixture");
    const round = Math.max(1, ...row.requests.map(r => r.round), ...row.decisions.map(d => d.round));
    const version = row.requests.at(-1)?.version ?? versionOf("");
    const entry: ReviewRequest = {
      id: nextId("give-back:" + input.review), round, kind: "give-back", version, versionAt: Date.parse(tx.now), note: input.note ?? "",
      by: tx.by.person, agent: tx.by.agent?.id ?? null, at: new Date(tx.now).toISOString(),
    };
    tx.change(reviews, row.review, { requests: { add: [entry] }, asked: { remove: [tx.by.person] } });
    const { state } = evaluateReview({ requests: [...row.requests, entry], decisions: row.decisions }, version);
    return { review: row.review, file: row.file, round, state, version };
  },
};

const reviewRest = reviewModule;
const hasGiveBack = "giveBackReview" in reviewRest.operations;
const teamReviewContract = {
  ...reviewRest,
  collections: reviewRest.collections.some(c => c.id === reviewSeen.id) ? reviewRest.collections : [...reviewRest.collections, reviewSeen],
  operations: {
    ...reviewRest.operations,
    ...(hasGiveBack ? {} : { giveBackReview }),
    testAsk, testBulk, testMarkSeen,
  },
};

const teamReviewModuleFor = (names: readonly string[]): Module => {
  const roster = names.map(key => ({ key, name: key, ids: [key], also: [] as string[], left: false }));
  return {
  of: teamReviewContract as unknown as Module["of"],
  load: async () => ({
    default: async (context: Context, caller: Speaker): Promise<Handlers> => {
      const point = watchPoint(context, fileRegister), getRegister = async () => { await point.ready; return point.now; };
      const real = await reviewFor(() => roster)(context, caller) as Handlers;
      return {
        ...real,
        operations: {
          ...real.operations,
          ...(hasGiveBack ? {} : { giveBackReview: giveBackStand }),
          ...fixtureOperations(getRegister),
        },
      } as unknown as Handlers;
    },
  }),
  };
};

const testMessages = collection({
  id: "message.test-messages", feature: "message.write",
  name: { zh: "测试消息", en: "Test messages" }, key: { message: key("message") },
  fields: { to: list(text(80), 50), title: text(200), text: text(30_000), sending: maybe(text(200)) },
});
const createMessageStand = operation({
  id: "message.create", feature: "message.write", does: "write", agent: "may",
  says: () => "Test message", name: { zh: "测试写消息", en: "Test create message" }, what: { zh: "测试消息板写入。", en: "Writes a message to a test board." },
  input: shape({
    to: maybe(list(shape({ to: one(["person"]), person: text(80) }), 50)), title: maybe(text(200)), text: text(30_000), sending: maybe(text(200)),
  }),
  output: shape({ message: key("message"), was: one({ posted: { zh: "已发布", en: "Posted" }, already: { zh: "之前已发布", en: "Already" } }) }),
  writes: [writes(testMessages, { create: true })],
});
const messageStandContract = contract({
  id: "message", fixed: true, name: { zh: "消息板", en: "Messages" }, what: { zh: "测试消息板。", en: "Test message board." },
  collections: [testMessages], operations: { createMessage: createMessageStand },
});
const messageModuleStand: Module = {
  of: messageStandContract,
  load: async () => ({
    default: async (): Promise<Handlers> => ({
      operations: {
        createMessage: {
          do(tx: Tx, input: { to?: readonly { to: "person"; person: string }[]; title?: string; text: string; sending?: string }) {
            const recipients = input.to?.length ? input.to : [{ to: "person" as const, person: tx.by.person }];
            const id = ("message:" + digest(JSON.stringify([tx.by.person, input.sending ?? null, recipients.map(r => r.person).sort()]))) as Key<"message">;
            if (tx.get(testMessages, id)) return { message: id, was: "already" as const };
            tx.create(testMessages, {
              to: recipients.map(r => r.person), title: input.title ?? "", text: input.text, ...(input.sending ? { sending: input.sending } : {}),
            }, { key: id });
            return { message: id, was: "posted" as const };
          },
        },
      },
    } as unknown as Handlers),
  }),
};

type OrbitHandle = Awaited<ReturnType<Device["open"]>>;
interface Peer {
  readonly device: Device; readonly vault: VaultFiles; readonly orbit: OrbitHandle;
  readonly me: OrbitHandle["me"]; readonly agent: ReturnType<OrbitHandle["as"]>; readonly stay: ReturnType<OrbitHandle["stay"]>;
}

async function harness(t: TestContext, options: {
  readonly workspace?: "team" | "solo"; readonly persons?: readonly string[]; readonly seedFiles?: Record<string, string>;
  readonly withMessage?: boolean; readonly extraParts?: readonly string[];
}) {
  const kind = options.workspace ?? "team", persons = options.persons ?? ["alice", "bob"];
  const world = new ClockWorld(91), hub = new Hub(world), peers: Peer[] = [], registers = new Map<Peer, FileRegister>();
  const stops: (() => void)[] = [];

  for (const person of persons) {
    let emitChange: ((change: FileChange) => void) | undefined;
    const vault = new VaultFiles(() => world.now, change => emitChange?.(change));
    for (const [path, body] of Object.entries(options.seedFiles ?? {})) vault.seed(path, body, world.now);
    const bridge: Module = {
      of: bridgeContract,
      load: async () => ({
        default: implement(bridgeContract, context => {
          emitChange = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
          return {};
        }),
      }),
    };
    const base = modules.filter(m => m.of.id !== "review" && m.of.id !== "message");
    const listMods: Module[] = [...base, teamReviewModuleFor([...new Set([...persons, "carol"])]), bridge, ...(options.withMessage ? [messageModuleStand] : [])];
    const device = new Device(world, listMods, person), baseSetup = device.setup.bind(device);
    device.setup = () => ({
      ...baseSetup(), language: "en" as const, workspace: { kind, name: kind === "solo" ? "Solo" : "Team" },
      services: [...(baseSetup().services ?? []), offer(files, vault.service)],
    });
    const orbit = await device.open(), me = orbit.me, ac = new AbortController(), stay = orbit.stay(me, ac.signal);
    stops.push(() => ac.abort());
    const stopReg = me.items(fileRegister, () => {});
    stops.push(stopReg);
    const peer: Peer = { device, vault, orbit, me, agent: orbit.as({ person, agent: { id: "alphaino" } }, "agent"), stay };
    peers.push(peer);
    if (kind === "team") await world.finish(orbit.part("guard").start());
    await world.finish(orbit.part(bridgeContract.id).start());
    await world.finish(orbit.part(documentModule.id).start());
    await world.finish(orbit.part(inboxModule.id).start());
    await world.finish(orbit.part("review").start());
    if (options.withMessage) await world.finish(orbit.part("message").start());
    for (const part of options.extraParts ?? []) await world.finish(orbit.part(part).start());
  }
  await world.run();
  if (kind === "team") {
    const keeper = peers[0]!;
    keeper.orbit.setRole("maintainer");
    await world.finish(keeper.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    keeper.orbit.setRole(null);
  }
  for (const peer of peers) {
    const stop = peer.me.items(fileRegister, all => { const found = all[0]?.code; if (found) registers.set(peer, found); });
    stops.push(stop);
  }
  await world.run();
  for (const peer of peers) assert.ok(registers.has(peer), "file register is available");

  t.after(async () => {
    for (const stop of stops) stop();
    const closing = Promise.all(peers.map(p => p.orbit.close()));
    await world.run(Infinity);
    await closing;
  });

  const meet = async () => {
    for (const dev of [...peers.map(p => p.device), ...peers.map(p => p.device)]) {
      await world.finish(hub.meet(dev, "git"));
      await world.run();
    }
  };
  if (peers.length > 1) await meet();

  const callPerson = <I, O>(peer: Peer, op: Operation<I, O, any>, input: I, extra: Options = {}) =>
    world.finish(peer.me.call(op, input, { press: peer.orbit.press(), ...extra }));
  const callAgent = <I, O>(peer: Peer, op: Operation<I, O, any>, input: I, extra: Options = {}) =>
    world.finish(peer.agent.call(op, input, extra));

  const reviewSource = (peer: Peer): WaitingSource => {
    let found: WaitingSource | undefined;
    const stop = peer.me.items(waitingPoint, all => { found = all.find(one => one.id === "review.waiting")?.code; });
    stops.push(stop);
    assert.ok(found, "review contributes review.waiting to the Inbox");
    return found;
  };
  const inboxRows = async (peer: Peer, of: "waiting" | "away" = "waiting"): Promise<Listed[]> =>
    (await callPerson(peer, listWaiting, { of, limit: 500 })).out.entries.filter(e => e.source === "review.waiting");

  const seedAsk = async (peer: Peer, path: string, people: readonly string[], extra: { due?: Day | null; newRound?: boolean; note?: string } = {}) => {
    const raw = await peer.vault.service.read(path), info = peer.vault.service.get(path)!;
    const input = {
      path, people: [...people], version: versionOf(raw), versionAt: Math.floor(info.changed),
      ...(extra.due !== undefined ? { due: extra.due } : {}), ...(extra.newRound !== undefined ? { newRound: extra.newRound } : {}),
      ...(extra.note !== undefined ? { note: extra.note } : {}),
    };
    return (await world.finish(peer.me.call(testAsk, input))).out.review;
  };
  const markSeen = async (peer: Peer, file: FileKey, version: string) => {
    await world.finish(peer.me.call(testMarkSeen, { file, version }));
  };

  return { world, peers, a: peers[0]!, b: peers[1]!, callPerson, callAgent, reviewSource, inboxRows, seedAsk, markSeen, meet };
}

test("Inbox routes review, revise and settle on two devices, each entry comes, goes and comes back once", { tags: ["review.reminders"] }, async t => {
  const path = "Notes/Plan.md";
  const h = await harness(t, {
    workspace: "team", persons: ["alice", "bob"],
    seedFiles: { [path]: "# Plan\nFirst draft.\n", "Notes/ArchiveMe.md": "# ArchiveMe\nKeep me.\n" },
  });
  const { world, a, b } = h, due = addDays(localDay(world.now), 1) as Day, sourceB = h.reviewSource(b);

  const rkey = await h.seedAsk(a, path, ["bob"], { due, note: "Please review the plan" });
  await h.meet();
  const bFirst = await h.inboxRows(b);
  assert.equal(bFirst.length, 1);
  assert.equal(bFirst[0]!.kind, "review");
  assert.equal(bFirst[0]!.due, due);
  assert.equal(bFirst[0]!.from?.person, "alice");
  assert.equal(bFirst[0]!.item, rkey);
  assert.equal((await h.inboxRows(a)).length, 0);

  const beforeDay = await world.finish(Promise.resolve(sourceB.read(b.stay)));
  assert.ok(beforeDay.next, "Waiting.next lets the Inbox clock read again when the day begins");
  assert.equal(Date.parse(beforeDay.next!), Date.parse(beginningOf(addDays(localDay(world.now), 1))));
  const rangBefore = b.stay.get(clock, "clock:inbox" as Key<"clock">)?.rang ?? null;
  await world.run(Date.parse(beforeDay.next!) + 5_000);
  const rangAfter = b.stay.get(clock, "clock:inbox" as Key<"clock">)?.rang ?? null;
  assert.notEqual(rangAfter, rangBefore, "the Inbox clock rang by itself after next");
  assert.equal((await h.inboxRows(b))[0]!.round, bFirst[0]!.round, "same round still keeps its identity after the day passes");

  await h.callPerson(b, updateEntries, { entries: [{ entry: bFirst[0]!.entry, round: bFirst[0]!.round }], set: { away: true } });
  assert.equal((await h.inboxRows(b)).length, 0);
  assert.equal((await h.inboxRows(b, "away")).length, 1);

  await h.seedAsk(a, path, ["bob", "carol"], { due, newRound: false });
  await h.meet();
  const bReadded = await h.inboxRows(b);
  assert.equal(bReadded.length, 1, "put away stays away until another reviewer is asked");
  assert.notEqual(bReadded[0]!.round, bFirst[0]!.round);

  const v1 = versionOf(await b.vault.service.read(path));
  await h.callPerson(b, sendBackReview, { review: rkey, version: v1, reason: "Fix the intro" });
  await h.meet();
  assert.equal((await h.inboxRows(b)).length, 0, "answering on device B clears Bob's entry");
  const aRevise = await h.inboxRows(a);
  assert.equal(aRevise.length, 1);
  assert.equal(aRevise[0]!.kind, "revise");
  assert.equal(aRevise[0]!.from?.person, "bob");
  assert.ok(aRevise[0]!.line?.includes("Fix the intro"), "revise line carries the reason");

  const v2Text = "# Plan\nRevised intro.\n";
  a.vault.edit(path, v2Text, { is: "typed" }); b.vault.edit(path, v2Text, { is: "carrier" });
  await world.run();
  await h.callAgent(a, reviseReview, { review: rkey, note: "Intro fixed" });
  await h.meet();
  assert.equal((await h.inboxRows(a)).length, 0, "revising clears Alice's revise entry");
  const bAgain = await h.inboxRows(b);
  assert.equal(bAgain.length, 1);
  assert.equal(bAgain[0]!.kind, "review");
  assert.notEqual(bAgain[0]!.round, bReadded[0]!.round);

  await h.callPerson(b, giveBackReview, { review: rkey, note: "Away on Friday" });
  await h.meet();
  assert.equal((await h.inboxRows(b)).length, 0, "Bob gave it back so it no longer waits on Bob");
  const aSettle = await h.inboxRows(a);
  assert.equal(aSettle.length, 1);
  assert.equal(aSettle[0]!.kind, "settle");
  assert.equal(aSettle[0]!.line, "Choose who reviews it");

  await h.seedAsk(a, path, ["bob"], { due, newRound: false });
  await h.meet();
  assert.equal((await h.inboxRows(a)).length, 0, "asking again clears settle");
  assert.equal((await h.inboxRows(b)).length, 1, "and asks Bob again once");

  const nowVersion = versionOf(await b.vault.service.read(path));
  await h.callPerson(b, approveReview, { review: rkey, version: nowVersion });
  await h.meet();
  assert.equal((await h.callPerson(b, checkReview, { review: rkey })).out.state, "approved");
  assert.equal((await h.inboxRows(b)).length, 0);

  const at = world.now;
  a.vault.edit(path, v2Text + "\nchange 0", { is: "typed" }, at); b.vault.edit(path, v2Text + "\nchange 0", { is: "carrier" }, at);
  await world.run(); await h.meet();
  assert.equal((await h.inboxRows(b)).length, 0, "lapsed approval does not call before five minutes");
  const pending = await world.finish(Promise.resolve(sourceB.read(b.stay)));
  assert.ok(pending.next && Date.parse(pending.next) <= at + 5 * 60_000 + 1_000);

  let lapsedRound = "";
  for (let edit = 0; edit < 10; edit++) {
    await world.run(world.now + 5 * 60_000 + 30);
    const rows = await h.inboxRows(b);
    assert.equal(rows.length, 1, "lapsed entry calls after five minutes (edit " + edit + ")");
    assert.equal(rows[0]!.kind, "review");
    if (edit === 0) lapsedRound = rows[0]!.round; else assert.equal(rows[0]!.round, lapsedRound, "ten edits make one entry round");
    assert.equal((await h.inboxRows(a)).length, 0, "only the person whose approval lapsed is called again");
    const mtime = world.now, body = v2Text + "\nchange " + (edit + 1);
    a.vault.edit(path, body, { is: "typed" }, mtime); b.vault.edit(path, body, { is: "carrier" }, mtime);
    await world.run();
  }

  const archKey = await h.seedAsk(a, "Notes/ArchiveMe.md", ["bob"], {});
  await h.meet();
  assert.ok((await h.inboxRows(b)).some(e => e.item === archKey));
  assert.ok(a.vault.rename("Notes/ArchiveMe.md", "Archive/ArchiveMe.md") && b.vault.rename("Notes/ArchiveMe.md", "Archive/ArchiveMe.md"));
  await world.run(); await h.meet();
  assert.equal((await h.inboxRows(b)).filter(e => e.item === archKey).length, 0, "an archived note calls nobody");
});

test("alone no Inbox entry names a person and Approve needs review.seen, else the entry opens the note", { tags: ["inbox.review-actions"] }, async t => {
  const path = "Notes/Solo.md", body = "# Solo\nAgent draft.\n";
  const h = await harness(t, { workspace: "solo", persons: ["pat"], seedFiles: { [path]: body, "Notes/Revise.md": "# Revise\nCheck this.\n" } });
  const { a } = h, source = h.reviewSource(a);
  const submitted = (await h.callAgent(a, submitReview, { path, note: "Draft from agent" })).out;

  let rows = await h.inboxRows(a);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.kind, "review");
  assert.equal(rows[0]!.from?.agent, "alphaino");
  assert.ok(rows[0]!.line && !rows[0]!.line.includes("pat"), "no person is named in the line alone");

  const stay = a.orbit.stay(a.me, t.signal);
  assert.equal(source.steps!(rows[0]!, stay).length, 0, "Approve is never offered for a version not shown on this device");
  const openAct = source.opens!(rows[0]!) as unknown as { by: { id: string }; input: unknown };
  assert.equal(openAct.by.id, "review.open");
  assert.deepEqual(openAct.input, { path });

  const file = a.stay.get(reviews, submitted.review)?.file!;
  const version = versionOf(body);
  await h.markSeen(a, file, version);
  rows = await h.inboxRows(a);
  const steps = source.steps!(rows[0]!, stay);
  assert.equal(steps.length, 1);
  assert.equal(steps[0]!.id, "approve");
  const made = steps[0]!.act({ words: "", along: [] }) as unknown as { by: Operation<{ review: ReviewKey; version: string }, unknown, any>; input: { review: ReviewKey; version: string } };
  assert.equal(made.input.version, version, "the press carries the version of the row");
  await h.callPerson(a, made.by, made.input);
  assert.equal((await h.inboxRows(a)).length, 0, "pressing Approve from the Inbox approves and clears the entry");

  const path2 = "Notes/Revise.md", body2 = "# Revise\nCheck this.\n";
  await h.callPerson(a, submitReview, { path: path2 });
  assert.equal((await h.inboxRows(a)).length, 1);
  const review2 = (await h.callPerson(a, checkReview, { path: path2 })).out.review!;
  await h.callPerson(a, sendBackReview, { review: review2, version: versionOf(body2), reason: "Add summary" });
  const reviseRows = await h.inboxRows(a);
  assert.equal(reviseRows.length, 1);
  assert.equal(reviseRows[0]!.kind, "revise");
  assert.equal(reviseRows[0]!.from, null, "alone a revise entry has no person in from");
  assert.ok(reviseRows[0]!.line?.includes("Add summary") && !reviseRows[0]!.line.includes("pat"));
});

test("the Inbox excerpt of an ask ends with the sentence of whoever asked, and only while the ask stands", { tags: ["review.reminders"] }, async t => {
  const path = "Notes/Plan.md", body = "# Plan\nFirst draft of the rollout.\n";
  const h = await harness(t, { workspace: "solo", persons: ["pat"], seedFiles: { [path]: body } }), { a, world } = h;
  const submitted = (await h.callAgent(a, submitReview, { path, note: "The first draft is ready." })).out;

  const asked = (await h.inboxRows(a))[0]!;
  assert.equal(asked.kind, "review");
  assert.ok(asked.line?.endsWith("The first draft is ready."), "the excerpt of the ask ends with the sentence of the agent: " + asked.line);

  await h.callPerson(a, sendBackReview, { review: submitted.review, version: versionOf(body), reason: "Add the way back" });
  await h.callAgent(a, reviseReview, { review: submitted.review, note: "The way back is in." });
  const again = (await h.inboxRows(a))[0]!;
  assert.equal(again.kind, "review");
  assert.ok(again.line?.endsWith("The way back is in."), "the excerpt of the next ask ends with the sentence of the revision: " + again.line);

  await h.callPerson(a, approveReview, { review: submitted.review, version: versionOf(body) });
  a.vault.edit(path, body + "Typed after the approval.\n", { is: "typed" });
  await world.run();
  assert.equal((await h.inboxRows(a)).length, 0, "a lapsed approval does not call before five minutes");
  await world.run(world.now + 5 * 60_000 + 30);
  const lapsed = (await h.inboxRows(a))[0]!;
  assert.equal(lapsed.kind, "review");
  assert.ok(lapsed.line && !lapsed.line.includes("draft is ready") && !lapsed.line.includes("way back is in"), "an answered ask no longer shows its sentence: " + lapsed.line);
});

test("review.list filters askedByMe and person in a team, gives seen and pane data, and reads notes once for 441 reviews", { tags: ["review.list"] }, async t => {
  const seedFiles: Record<string, string> = { "Notes/A.md": "# A\n", "Notes/B.md": "# B\n", "Notes/C.md": "# C\n" };
  const bulkPaths = Array.from({ length: 441 }, (_, i) => "Notes/Bulk/n" + i + ".md");
  for (const p of bulkPaths) seedFiles[p] = "# Note\nBody.\n";
  const h = await harness(t, { workspace: "team", persons: ["alice", "bob"], seedFiles });
  const { a, b } = h;

  await h.seedAsk(a, "Notes/A.md", ["bob"]);
  await h.seedAsk(b, "Notes/B.md", ["alice"]);
  await h.seedAsk(a, "Notes/C.md", ["carol"]);
  await h.meet();

  const mine = (await h.callPerson(a, listReviews, { askedByMe: true, limit: 500 })).out.reviews.map(r => r.path).sort();
  assert.deepEqual(mine, ["Notes/A.md", "Notes/C.md"]);
  const forBob = (await h.callPerson(a, listReviews, { person: "bob", limit: 500 })).out.reviews.map(r => r.path);
  assert.deepEqual(forBob, ["Notes/A.md"]);
  const forAlice = (await h.callPerson(a, listReviews, { person: "alice", limit: 500 })).out.reviews.map(r => r.path);
  assert.deepEqual(forAlice, ["Notes/B.md"]);

  const allBeforeSeen = (await h.callPerson(a, listReviews, { limit: 500 })).out.reviews;
  const rowA = allBeforeSeen.find(r => r.path === "Notes/A.md")!, rowB = allBeforeSeen.find(r => r.path === "Notes/B.md")!;
  assert.equal(rowA.seen, false, "a version never displayed on this device has seen: false");
  assert.deepEqual(inPaneOrder([rowA, rowB], "alice").map(r => r.path), ["Notes/B.md", "Notes/A.md"], "own turn comes first in pane data");
  assert.equal(inPaneOrder([{ ...rowA, state: "withdrawn" }, rowB], "alice").length, 1);

  assert.ok(rowA.version);
  await h.markSeen(a, rowA.file, rowA.version!);
  const afterSeen = (await h.callPerson(a, listReviews, { person: "bob", limit: 500 })).out.reviews;
  assert.equal(afterSeen[0]!.seen, true);

  const version = versionOf("# Note\nBody.\n"), versionAt = Math.floor(h.a.vault.service.get(bulkPaths[0]!)!.changed);
  const made = await h.world.finish(a.me.call(testBulk, { paths: bulkPaths, version, versionAt, people: ["bob"] }));
  assert.equal(made.out.count, 441);
  await h.world.run();
  const readsBefore = a.vault.counts.reads;
  const firstLook = (await h.callPerson(a, listReviews, { search: "Bulk", limit: 500 })).out;
  assert.equal(firstLook.reviews.length, 441);
  assert.equal(firstLook.more, null);
  const readsAfterFirst = a.vault.counts.reads;
  assert.ok(readsAfterFirst - readsBefore <= 445, "the first look reads the notes (at most once each)");
  const secondLook = (await h.callPerson(a, listReviews, { search: "Bulk", limit: 500 })).out;
  assert.equal(secondLook.reviews.length, 441);
  assert.equal(a.vault.counts.reads, readsAfterFirst, "the second look reads no note again");
});

test("an agent hands in once: skipped notes say why, the rest go in, the same call twice makes nothing twice", { tags: ["review.agent-notice"] }, async t => {
  const h = await harness(t, {
    workspace: "solo", persons: ["owner"], extraParts: ["task", "decision"],
    seedFiles: { "Notes/One.md": "# One\n", "Notes/Two.md": "# Two\n", "Notes/Already.md": "# Already\n" },
  }), { a } = h;
  const submittedAlready = (await h.callAgent(a, submitReview, { path: "Notes/Already.md" })).out;
  await h.callPerson(a, approveReview, { review: submittedAlready.review, version: submittedAlready.version });

  await h.callPerson(a, createTask, { title: "Follow up rollout" });
  const taskRow = [...a.stay.all(tasks)].find(row => row.title === "Follow up rollout")!;
  assert.ok(taskRow);
  const decisionKey = (await h.callPerson(a, createDecision, { question: "Ship the plan?", options: [{ words: "Yes" }, { words: "No" }] })).out.decisions[0]!;
  assert.ok(a.stay.get(decisions, decisionKey));
  const taskStatusBefore = a.stay.get(tasks, taskRow.key)!.status;

  const input = {
    summary: "Batch ready", notes: ["Notes/One.md", "Notes/Missing.md", "Notes/Already.md", "Notes/Two.md"],
    tasks: [taskRow.key as TaskKey], decisions: [decisionKey],
  };
  const first = (await h.callAgent(a, handIn, input)).out;
  assert.equal(first.submitted.length, 2);
  assert.deepEqual(first.skipped.map(s => s.note).sort(), ["Notes/Already.md", "Notes/Missing.md"]);
  assert.ok(first.skipped.every(s => s.why.trim().length > 0), "each skipped note says why");
  assert.equal(first.message, null, "without message in the package the answer has message: null");
  assert.equal((await h.callAgent(a, checkReview, { path: "Notes/One.md" })).out.note, "Batch ready", "each submitted note carries the summary");
  assert.equal(a.stay.get(tasks, taskRow.key)!.status, taskStatusBefore, "tasks are only named, never changed");

  const requestsCount = () => [...a.stay.all(reviews)].reduce((n, r) => n + r.requests.length, 0);
  const beforeSecond = requestsCount();
  const second = (await h.callAgent(a, handIn, input)).out;
  assert.deepEqual(second.submitted, first.submitted);
  assert.equal(requestsCount(), beforeSecond, "the same hand-in twice adds no second submission");

  await assert.rejects(h.callAgent(a, handIn, { summary: "   ", notes: ["Notes/One.md"] }), only("empty"));
  await assert.rejects(h.callAgent(a, handIn, { summary: "Done", notes: [] }), only("empty"));
});

test("hand-in posts one message naming notes, tasks and decisions through message.create and deduplicates retries", async t => {
  const h = await harness(t, {
    workspace: "solo", persons: ["owner"], withMessage: true, extraParts: ["task", "decision"],
    seedFiles: { "Notes/M1.md": "# M1\n", "Notes/M2.md": "# M2\n" },
  }), { a } = h;
  await h.world.run();
  await h.callPerson(a, createTask, { title: "Follow up rollout" });
  await h.callPerson(a, createDecision, { question: "Ship the plan?", options: [{ words: "Yes" }, { words: "No" }] });
  const taskKey = [...a.stay.all(tasks)][0]!.key, decisionKey = [...a.stay.all(decisions)][0]!.key;

  const input = { summary: "Everything is ready for review", text: "Details inside.", notes: ["Notes/M1.md", "Notes/M2.md"], tasks: [taskKey], decisions: [decisionKey] };
  const first = (await h.callAgent(a, handIn, input)).out;
  assert.ok(first.message && first.submitted.length === 2 && first.skipped.length === 0);
  const messages = () => [...a.stay.all(testMessages)];
  assert.equal(messages().length, 1);
  const row = messages()[0]!;
  assert.deepEqual(row.to, ["owner"], "alone the message goes to the person himself");
  for (const words of ["Everything is ready for review", "Details inside.", "Notes/M1.md", "Notes/M2.md", "Follow up rollout", "Ship the plan?"]) {
    assert.ok(row.text.includes(words), "message names: " + words);
  }

  const again = (await h.callAgent(a, handIn, input)).out;
  assert.equal(again.message, first.message);
  assert.equal(messages().length, 1, "the same call twice posts no second message");

  await h.callAgent(a, handIn, { ...input, summary: "Second batch of work" });
  assert.equal(messages().length, 2);
});

test("an import never merges an earlier verdict into a live review of the same file", { tags: ["review.legacy"] }, async t => {
  const path = "Notes/Live.md", body = "Today";
  const h = await harness(t, { workspace: "solo", persons: ["owner"], seedFiles: { [path]: body } }), { a } = h;
  const { review, file } = (await h.callAgent(a, submitReview, { path })).out;
  const record = { from: "personal:review", place: path, values: { file, asked: [], requests: [], decisions: [
    { id: "old", kind: "approve", by: "owner", at: "2026-09-04T00:00:00.000Z", round: 2, version: "", versionAt: 0, supersedes: [], reason: "" },
  ] } };
  const run = () => h.callPerson(a, oldReviewWriter.solo, { key: review, record });
  await run();
  const pending = (await h.callPerson(a, checkReview, { review })).out;
  assert.equal(pending.state, "waiting");
  assert.equal(pending.round, 1);
  await h.callPerson(a, approveReview, { review, version: versionOf(body) });
  await run();
  const approved = (await h.callPerson(a, checkReview, { review })).out;
  assert.equal(approved.approvedVersion, versionOf(body));
  assert.equal(approved.approved, true);
  assert.equal([...a.stay.all(reviews)].length, 1);
});

test("a task can wait for a review: open while waiting, finished when approved, open when changed since", async t => {
  const path = "Notes/Tie.md", body = "# Tie\nDraft.\n";
  const h = await harness(t, { workspace: "solo", persons: ["owner"], extraParts: ["task"], seedFiles: { [path]: body } }), { a, world } = h;
  const sub = (await h.callAgent(a, submitReview, { path })).out;
  await h.callPerson(a, createTask, { title: "Waits on review", prerequisites: [sub.review] });
  const taskRow = [...a.stay.all(tasks)].find(r => r.title === "Waits on review")!;
  assert.ok(taskRow.prerequisites.includes(sub.review));

  const sources = new TieSources(a.stay);
  await world.run();
  const stateOf = () => sources.read(sub.review, a.stay)?.state;
  assert.equal(stateOf(), "open");
  await h.callPerson(a, approveReview, { review: sub.review, version: versionOf(body) });
  await world.run();
  assert.equal(stateOf(), "finished", "finished when approved");

  a.vault.edit(path, body + "More words.\n", { is: "typed" });
  await world.run();
  assert.equal(stateOf(), "open");
  assert.equal(sources.reader(a.stay)(sub.review)?.state, "open", "open again once the note changed since approval");
});

test("review.list-steps gives plain data of who did what in order with paging and missing sources named", async t => {
  const path = "Notes/Steps.md", v0 = "# Steps\nFirst.\n", v1 = "# Steps\nSecond, revised.\n";
  const h = await harness(t, { workspace: "solo", persons: ["owner"], extraParts: ["comment", "anchor"], seedFiles: { [path]: v0 } }), { a } = h;
  await h.callAgent(a, submitReview, { path, note: "Round one" });
  await h.callPerson(a, sendBackReview, { path, version: versionOf(v0), reason: "Tighten intro" });
  a.vault.edit(path, v1, { is: "typed" });
  await h.world.run();
  await h.callAgent(a, reviseReview, { path, note: "Tightened" });
  await h.callPerson(a, approveReview, { path, version: versionOf(v1) });

  const file = (await h.callPerson(a, checkReview, { path })).out.file!;
  const comment = (await h.callPerson(a, createComment, { on: { item: file }, text: "Check table 2" })).out;
  await h.callPerson(a, replyTo, { thread: comment.thread, text: "Table 2 fixed" });

  const out = (await h.callAgent(a, listSteps, { path })).out;
  assert.ok(out.missing.some(m => m.source === "history"), "an unconnected version source is named in missing");
  const present = new Set(out.steps.map(s => s.kind));
  for (const kind of ["ask", "send-back", "revise", "approve", "comment", "reply"] as const) assert.ok(present.has(kind), "has step kind " + kind);
  for (let i = 1; i < out.steps.length; i++) {
    assert.ok((out.steps[i - 1]!.at ?? "") >= (out.steps[i]!.at ?? ""), "steps are newest first");
  }
  const approveStep = out.steps.find(s => s.kind === "approve")!;
  assert.equal(approveStep.round, 2);
  assert.equal(approveStep.counts, true);
  const backStep = out.steps.find(s => s.kind === "send-back")!;
  assert.equal(backStep.round, 1);
  assert.equal(backStep.counts, false);
  assert.ok(backStep.words.includes("Tighten intro"));
  const commentStep = out.steps.find(s => s.kind === "comment")!;
  assert.ok(commentStep.opens?.startsWith("thread:"));

  const p1 = (await h.callAgent(a, listSteps, { path, limit: 3 })).out;
  assert.equal(p1.steps.length, 3);
  assert.equal(p1.more, true);
  const p2 = (await h.callAgent(a, listSteps, { path, limit: 3, before: p1.steps.at(-1)!.id })).out;
  assert.ok(p2.steps.every(s => !p1.steps.some(f => f.id === s.id)), "pages do not overlap");

  const onlyApprove = (await h.callAgent(a, listSteps, { path, kinds: ["approve"] })).out;
  assert.ok(onlyApprove.steps.length >= 1 && onlyApprove.steps.every(s => s.kind === "approve"));
});

test("a forged comment on the reviewed note credits nobody, keeps its words, and does not count as a writer, while one from dev.23 keeps its author", { tags: ["review.trajectory", "review.changes"] }, async t => {
  const path = "Notes/Proof.md", body = "# Proof\nCheck the fee.\n";
  const h = await harness(t, { workspace: "team", persons: ["alice", "bob", "carol"], extraParts: ["comment", "anchor"], seedFiles: { [path]: body } });
  const { a, world } = h, c = h.peers[2]!;
  const rkey = await h.seedAsk(a, path, ["bob", "carol"], { note: "Check the fee" });
  await h.meet();
  const file = a.orbit.me.get(reviews, rkey)!.file!;
  const forgedCaller = a.orbit.as({ person: "carol" }, "window");
  await world.finish(forgedCaller.call(createComment, { on: { item: file }, text: "Forged words" }));
  const oldThread = "thread:oldproof01" as ThreadKey, oldComment = "comment:oldproof01" as CommentKey;
  const origin = { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "bob" }, made: { by: { person: "bob" }, at: "2026-09-01T10:00:00.000Z" } };
  const threadSet = { on: file, anchors: [], last: oldComment }, commentSet = { thread: oldThread, after: null, about: null, said: { text: "Old words", names: [] } };
  const oldOf = async (values: unknown) => ({ ...origin, sum: await a.orbit.store.hash([origin.place, origin.by, origin.at, origin.made, values]) });
  await world.finish(a.orbit.store.commit({ by: { person: "carol" }, via: "window", op: createComment.id, do: [
    { in: threads.id, id: oldThread, made: true, seen: [], set: threadSet, old: await oldOf(threadSet) },
    { in: comments.id, id: oldComment, made: true, seen: [], set: commentSet, old: await oldOf(commentSet) },
  ] }));
  await h.meet();
  await assert.rejects(h.callPerson(c, sendBackReview, { review: rkey, version: versionOf(body), reason: "  " }), { code: "no-reason" });
  await h.callPerson(c, createComment, { on: { item: file }, text: "Signed words" });
  const out = (await h.callPerson(c, listSteps, { review: rkey, kinds: ["comment", "reply"], limit: 100 })).out;
  const step = (words: string) => out.steps.find(one => one.words === words);
  const expected: readonly (readonly [string, string | null, string | null])[] = [["Signed words", "carol", null], ["Forged words", null, null], ["Old words", "bob", null]];
  for (const [words, person, agent] of expected) assert.deepStrictEqual([step(words)?.person, step(words)?.agent], [person, agent], words);
  assert.equal((await h.callPerson(c, sendBackReview, { review: rkey, version: versionOf(body), reason: "  " })).out.state, "sent-back");
});

test("a colleague's reaction does not take a comment away from its author for sending back", { tags: ["review.changes"] }, async t => {
  const path = "Notes/React.md", body = "# React\nCheck the fee.\n";
  const h = await harness(t, { workspace: "solo", persons: ["carol"], extraParts: ["comment", "anchor"], seedFiles: { [path]: body } });
  const { a } = h;
  await h.callPerson(a, submitReview, { path, note: "Check the fee" });
  const { review, file } = (await h.callPerson(a, checkReview, { path })).out;
  const comment = (await h.callPerson(a, createComment, { on: { item: file! }, text: "Check the dates" })).out.comment;
  await h.world.finish(a.orbit.as({ person: "bob" }, "window").call(reactTo, { comment, reaction: "like" }, { expect: a.me.get(comments, comment)!.$.revision }));
  assert.equal((await h.callPerson(a, sendBackReview, { review: review!, version: versionOf(body), reason: "  " })).out.state, "sent-back");
});

test("only people who can fill a waiting seat find the review in their inbox", { tags: ["review.reminders", "review.several"] }, async t => {
  const path = "Notes/Seats.md";
  const h = await harness(t, { workspace: "team", persons: ["alice", "bob", "carol", "dan"], seedFiles: { [path]: "# Seats\nOne seat each.\n" } });
  const seats = [{ role: "Development", count: 1, people: ["bob"] }, { role: "Maintenance", count: 1, people: ["carol"] }];
  const sent = (await h.callPerson(h.a, submitReview, { path, seats })).out;
  await h.meet();
  const counts = async () => Object.fromEntries(await Promise.all(h.peers.map(async p => [p.me.me, (await h.inboxRows(p)).filter(entry => entry.kind === "review").length])));
  assert.deepEqual(await counts(), { alice: 0, bob: 1, carol: 1, dan: 0 });
  await h.callPerson(h.b, approveReview, { path, version: sent.version });
  await h.meet();
  assert.deepEqual(await counts(), { alice: 0, bob: 0, carol: 1, dan: 0 });
  const carol = h.peers.find(p => p.me.me === "carol")!;
  await h.callPerson(carol, approveReview, { path, version: sent.version });
  await h.meet();
  assert.deepEqual(await counts(), { alice: 0, bob: 0, carol: 0, dan: 0 });
});
