import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { accessModule } from "../../../../src/contracts/access.ts";
import { ensureFile, registeredFiles } from "../../../../src/contracts/document.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../../src/contracts/guard.ts";
import { transport, type Transport } from "../../../../src/contracts/sync.ts";
import { agentEntry, contract, implement, offer, Refusal, resolveConflict, undo, updateSettings, type AgentEntry, type Eye, type Key, type Module, type Setup } from "../../../../src/kernel/index.ts";
import { Hub } from "../../../kit/world/carriers.ts";
import { World } from "../../../kit/world/world.ts";
import { proofStandIn } from "../../../../src/shared/record-proof.ts";
import { VaultDevice } from "../../document/harness.ts";
import { proofSeat } from "../../task/fixture.ts";
import { conflictRule, receiptKey, records } from "../../../../src/modules/sync/conflict/records.ts";
import { choices } from "../../../../src/modules/sync/conflict/choice.ts";
import {
  conflictAuthority, conflictCollections, conflictHelp, conflictReceipts, conflicts, keepConflictReceipt, listConflicts, oldConflictWriter, readConflict, recordConflict,
  type ConflictChoice, type ConflictIssue, type ConflictLedger,
} from "../../../../src/contracts/conflict.ts";

test("only the exact in-flight request can name a proposal, not a second call with the same ID", { tags: ["sync.conflict-records"] }, () => {
  for (const op of [recordConflict, keepConflictReceipt]) {
    const key = Object.freeze({ conflict: "conflict:one", step: op === recordConflict ? "open" : "prepared" });
    assert.ok(op.input.check(key, "") === key);
    assert.ok(op.input.check({ ...key }, "") !== key);
    assert.equal(op.input.check({ ...key, choice: { take: "first" } }).ok, false);
  }
});

test("an import declares that a choice cannot come from the old folder", { tags: ["sync.conflict-records"] }, () => {
  assert.deepEqual(conflicts.oldRights?.choice, []);
});

const path = "Plan.md", conflict = "conflict:one";
const sample = (file: Key<"file"> | null = null): ConflictIssue => ({
  file, kind: "text", base: "Mon",
  anchor: { reason: "changed", quote: "Tue", prefix: "", suffix: "", line: 0, from: 0, to: 3 },
  first: { words: "Tue", sum: "A", copy: null, by: { person: "ada", device: "phone", at: null } },
  second: { words: "Wed", sum: "B", copy: null, by: { person: "bob", device: "desk", at: null } },
});
const choice = { take: "first", selected: "A" } as const;
const intent = (selected: ConflictChoice) => ({ review: "exact", before: "A", after: selected.selected, choice: selected });
const of = contract({
  id: "sync", name: { en: "Sync", zh: "同步" }, needs: [accessModule, guardModule],
  collections: conflictCollections, gives: [conflictAuthority],
  operations: { listConflicts, recordConflict, keepConflictReceipt, importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo },
});
const revocation = contract({ id: "visibility", name: { en: "Visibility", zh: "可见性" }, guards: true });

async function open(t: TestContext, world = new World(), person = "ada", team = false, extra: Setup["services"] = [], identity?: Module) {
  let ledger!: ConflictLedger, reads = 0, visible = true;
  const local: string[] = [];
  const modules: Module[] = [
    { of: accessModule, load: () => import("../../../../src/modules/access/index.ts") },
    { of: guardModule, load: () => import("../../../../src/modules/guard/index.ts") },
    { of: revocation, load: async () => ({ default: implement(revocation, () => ({ guard: {
      may: () => ({ yes: true }), sees: (_, table) => visible || table !== registeredFiles,
    } })) }) },
    { of, load: async () => ({ default: implement(of, context => {
      const part = records(context, { async local() { reads++; return local; } });
      ledger = part.ledger;
      return { operations: part.operations, gives: { "sync.conflicts": conflictRule } };
    }) }) },
  ];
  if (identity) modules.push(identity);
  const device = new VaultDevice(world, modules, person);
  if (team) {
    const setup = device.setup.bind(device), host = device.host.bind(device);
    device.host = () => ({ ...host(), privacy: { tell() {} } });
    device.setup = () => {
      const base = setup();
      return { ...base, workspace: { kind: "team", name: "Team" }, environment: { role: "maintainer" }, services: [...base.services ?? [], ...extra ?? []] };
    };
  } else if (extra?.length) {
    const setup = device.setup.bind(device);
    device.setup = () => { const base = setup(); return { ...base, services: [...base.services ?? [], ...extra] }; };
  }
  device.vault.seed(path, "Tue");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("sync").start());
  if (team) await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  await world.finish(orbit.still());
  const me = orbit.me, wait = world.finish.bind(world);
  const list = async (filter?: string) => (await wait(me.call(listConflicts, filter ? { path: filter } : {}))).out;
  const create = (issue = sample()) => wait(ledger.save({ conflict, path, issue }, me));
  const prepare = (c: ConflictChoice = choice) => wait(ledger.keep(conflict, { stage: "prepared", intent: intent(c) }, me));
  const saved = (c: ConflictChoice = choice) => wait(ledger.keep(conflict, { stage: "saved", intent: intent(c) }, me));
  const choose = async (c: ConflictChoice) => {
    const { revision } = await wait(ledger.find(conflict, me));
    assert.ok(revision);
    await prepare(c);
    await saved(c);
    await wait(ledger.save({ conflict, revision, choice: c }, me));
  };
  return { device, orbit, me, ledger, local, reads: () => reads, revoke: () => { visible = false; }, list, wait, create, prepare, saved, choose };
}

test("a new private question and its decision never appear in the team log", { tags: ["sync.conflict-records"] }, async t => {
  const { ledger, wait, me, device, list, choose } = await open(t, new World(), "ada", true);
  const target = "Private/Draft.md";
  await wait(ledger.save({ conflict, path: target, issue: sample(), private: true }, me));
  assert.equal((await list()).entries[0]?.path, target);
  assert.equal(me.get(conflicts, conflict)?.$.private, true);
  await choose(choice);
  assert.ok(device.local.names("private/log/").some(name => device.local.peek(name)?.includes(target)));
  assert.ok(!device.disk.names("log/").some(name => device.disk.peek(name)?.includes(conflict)));
});

test("receipt steps and ledger decisions have distinct inputs for retries", { tags: ["sync.conflict-records"] }, () => {
  assert.ok(recordConflict.input.check({ conflict, step: "open" }).ok);
  assert.ok(recordConflict.input.check({ conflict, step: "choose" }).ok);
  assert.ok(keepConflictReceipt.input.check({ conflict, step: "prepared" }).ok);
  assert.ok(keepConflictReceipt.input.check({ conflict, step: "saved" }).ok);
});

test("a replay keeps one immutable question, while different evidence or a forged or out-of-order save fails", { tags: ["sync.conflict-records"] }, async t => {
  const { me, ledger, wait, list, create, prepare, saved } = await open(t);
  const first = create();
  const fake = wait(me.call(recordConflict, Object.freeze({ conflict, step: "open" as const })));
  await assert.rejects(fake, { code: "denied" });
  await first;
  const { revision } = await wait(ledger.find(conflict, me));
  assert.ok(revision);
  await create();
  await assert.rejects(create({ ...sample(), base: "different" }), { code: "stale" });
  assert.equal(me.get(conflicts, conflict)?.$.revision, revision);
  assert.equal((await list()).total, 1);
  await assert.rejects(wait(me.call(keepConflictReceipt, { conflict, step: "prepared" })), { code: "person-only" });
  await assert.rejects(saved(), { code: "stale" });
  await assert.rejects(wait(ledger.save({ conflict, revision, choice }, me)), { code: "stale" });
  await prepare();
  await assert.rejects(saved({ take: "second", selected: "B" }), { code: "stale" });
  assert.equal((await list()).entries[0]?.state, "retry");
  await saved();
  await wait(ledger.save({ conflict, revision, choice }, me));
  assert.equal((await list()).total, 0);
  const picked = me.get(conflicts, conflict)!;
  await assert.rejects(wait(me.call(undo, { act: picked.$.last.act })));
  assert.deepEqual(me.get(conflicts, conflict)?.choice, choice);
  await create();
  assert.equal((await list()).total, 0);
});

test("the question follows a rename, never the replacement; a revoked reader sees neither words nor count", { tags: ["sync.conflict-follows-note", "sync.conflict-records"] }, async t => {
  const { device, orbit, ledger, me, wait, list, create, revoke } = await open(t);
  const { out: { file } } = await wait(me.call(ensureFile, { path }));
  await wait(orbit.still());
  await create(sample(file));
  assert.equal((await list(path)).total, 1);
  device.vault.rename(path, "Archive/New.md");
  await wait(orbit.still());
  device.vault.create(path, "a different note");
  await wait(orbit.still());
  assert.equal((await list(path)).total, 0);
  assert.equal((await list("Archive/New.md")).entries[0]?.conflict, conflict);
  assert.equal((await wait(ledger.find(conflict, me))).entry.path, "Archive/New.md");
  assert.equal(me.get(conflicts, conflict)?.path, path);
  revoke();
  assert.equal((await list()).total, 0);
  await assert.rejects(wait(ledger.find(conflict, me)), { code: "denied" });
});

test("a key that has not arrived or a partial log stays waiting; no guessed path or premature choice", { tags: ["sync.conflict-records", "sync.conflict-follows-note"] }, async t => {
  const { me, device, orbit, ledger, wait, list, create, prepare } = await open(t);
  await assert.rejects(create(sample("file:late")), { code: "denied" });
  assert.equal((await list()).total, 0);
  const { out: { file } } = await wait(me.call(ensureFile, { path }));
  await wait(orbit.still());
  await create(sample(file));
  device.vault.removeSilent(path);
  assert.equal((await list()).entries[0]?.state, "waiting");
  await assert.rejects(prepare());
  const row = me.get(conflicts, conflict)!;
  const partial = { ...row, issue: sample(), choice, $: { ...row.$, open: [{ is: "incomplete", waiting: 1, since: "a", from: [] }] } };
  const eye = { ...me, all: () => [partial], get: (table: unknown) => table === conflicts ? partial : undefined } as unknown as Eye;
  assert.equal((await wait(ledger.list({}, eye, false))).entries[0]?.state, "waiting");
});

test("local Pages evidence never reaches a teammate, an agent or the shared log, even as a preview", { tags: ["sync.conflict-records"] }, async t => {
  const { me, device, orbit, ledger, wait, list, local, reads } = await open(t);
  local.push(JSON.stringify({
    schema: 1, id: "01234567-89ab-4def-8123-456789abcdef", path: "Private/Draft.md", kind: "text", at: 1234, base: "",
    ours: "unsent", theirs: "later", quote: "unsent", prefix: "", suffix: "", from: 0, to: 6, line: 0, copyPath: "",
  }));
  assert.equal(reads(), 0);
  for (const by of [{ person: "eve" }, { person: "ada", agent: { id: "tool" } }]) {
    const page = await wait(orbit.as(by, "window").call(listConflicts, {}));
    assert.equal(page.out.total, 0);
  }
  assert.equal(reads(), 0);
  const entry = (await list()).entries[0]!;
  assert.match(entry.conflict, /^local-conflict:/);
  assert.equal((await wait(ledger.find(entry.conflict, me))).issue.first.words, "unsent");
  await assert.rejects(wait(ledger.save({ conflict, path: entry.path, issue: sample() }, me)));
  await assert.rejects(wait(ledger.save({ conflict, path, issue: { ...sample(), first: { ...sample().first, copy: { path: "Private/copy.md", sum: "A" } } } }, me)));
  for (const stage of ["prepared", "saved"] as const) await wait(ledger.keep(entry.conflict, { intent: intent(choice), stage }, me));
  assert.equal((await list()).total, 0);
  assert.equal(me.get(conflictReceipts, receiptKey(entry.conflict))?.stage, "saved");
  assert.equal([...me.all(conflicts)].length, 0);
  assert.ok(!device.disk.names().some(name => device.disk.peek(name)?.includes("unsent")));
  local[0] = local[0]!.replace("later", "newer");
  assert.equal((await list()).total, 1);
});

for (const team of [false, true]) test(`opposite offline choices reopen once; only a fresh review of both can settle even the displayed value (${team ? "team" : "solo"})`, { tags: ["sync.conflict-records"] }, async t => {
  const world = new World(), hub = new Hub(world);
  let credited = true;
  const identity = proofSeat("ada", proofStandIn(stamp => stamp.by?.person === "ada" && credited
    ? { state: "proven", person: "gh-ada" } : "unproven"));
  const a = await open(t, world, "ada", team, [], identity), b = await open(t, world, "bob", team);
  const exchange = async () => {
    for (const { device, orbit } of [a, b, a]) {
      await world.finish(hub.meet(device, "sync"));
      await world.finish(orbit.caughtUp());
    }
  };
  await a.create();
  await exchange();
  const before = a.me.get(conflicts, conflict)!.$.revision;
  await a.choose(choice);
  await b.choose({ take: "second", selected: "B" });
  await exchange();
  const { entry, picks, revision } = await a.wait(a.ledger.find(conflict, a.me));
  assert.equal(entry.state, "competing");
  assert.deepEqual(picks.map(p => p.choice.selected).sort(), ["A", "B"]);
  assert.equal(picks.find(p => p.choice.selected === "A")?.by.person, team ? "gh-ada" : null);
  assert.equal(picks.find(p => p.choice.selected === "B")?.by.person, null);
  credited = false;
  const reread = await a.wait(a.ledger.find(conflict, a.me));
  assert.deepEqual(reread.picks.map(p => p.by.person), [null, null]);
  assert.deepEqual(reread.picks.map(p => [p.by.at, p.by.device]), picks.map(p => [p.by.at, p.by.device]));
  assert.ok(revision);
  await assert.rejects(a.wait(a.ledger.save({ conflict, revision: before, choice }, a.me)));
  await assert.rejects(a.wait(a.me.call(resolveConflict, { of: conflicts.id, key: conflict, field: "choice", take: "shown" }, { expect: revision })));
  const shown = a.me.get(conflicts, conflict)!.choice!;
  await a.choose(shown);
  await exchange();
  assert.equal((await a.list()).total, 0);
  assert.equal((await b.list()).total, 0);
});


test("old and new coexist: re-import cannot replace a decision or share a private question", { tags: ["sync.conflict-records"] }, async t => {
  const { create, list, me, ledger, wait, orbit, device } = await open(t);
  await create();
  const id = "01234567-89ab-4def-8123-456789abcdef", key = `conflict:old-${id}` as const;
  const transfer = (path: string, personal = false) => wait(me.call(oldConflictWriter.solo, {
    key, private: personal, record: {
      from: "sync.old-conflicts:" + id, place: `Collaboration/state/conflicts/${id}.json`,
      edition: "team", values: { path, issue: sample() },
    },
  }, { press: orbit.press() }));
  await assert.rejects(transfer("Private/Draft.md"));
  await transfer(path);
  await transfer(path);
  assert.equal((await list()).total, 2);
  const { revision } = await wait(ledger.find(key, me));
  assert.ok(revision);
  for (const stage of ["prepared", "saved"] as const) await wait(ledger.keep(key, { intent: intent(choice), stage }, me));
  await wait(ledger.save({ conflict: key, revision, choice }, me));
  await transfer(path);
  assert.deepEqual((await list()).entries.map(entry => entry.conflict), [conflict]);
  await transfer("Private/Draft.md", true);
  assert.equal((await list()).total, 2);
  const containsDraft = (name: string) => device.disk.peek(name)?.includes("Private/Draft.md");
  assert.ok(device.disk.names("private/log/").some(containsDraft));
  assert.ok(!device.disk.names("log/").some(containsDraft));
});

test("a prepared receipt is bound to this actor, target and revision and cannot be completed after a move", { tags: ["sync.conflict-records", "sync.conflict-follows-note"] }, async t => {
  const { me, device, orbit, wait, create, ledger, prepare, saved } = await open(t);
  const { out: { file } } = await wait(me.call(ensureFile, { path }));
  await wait(orbit.still());
  await create(sample(file));
  await prepare();
  await assert.rejects(wait(ledger.keep(conflict, { intent: intent(choice), stage: "saved" }, orbit.as({ person: "eve" }, "window"))));
  device.vault.rename(path, "Archive/Plan.md");
  await wait(orbit.still());
  await assert.rejects(saved(), { code: "stale" });
  assert.equal(me.get(conflictReceipts, receiptKey(conflict))?.stage, "prepared");
});

test("the saved step survives quitting before the choice without exposing the receipt in the shared log", { tags: ["sync.conflict-records"] }, async t => {
  const { device, create, prepare, saved, wait } = await open(t);
  await create();
  await prepare();
  await saved();
  await device.close();
  const again = await device.open();
  await wait(again.part("sync").start());
  await wait(again.still());
  const { entries } = (await wait(again.me.call(listConflicts, {}))).out;
  assert.equal(entries[0]?.state, "retry");
  assert.equal(again.me.get(conflictReceipts, receiptKey(conflict))?.stage, "saved");
  assert.ok(!device.disk.names("log/").some(name => device.disk.peek(name)?.includes("exact")));
});

test("the inbox filters by person before paging; listing never cuts the saved evidence", { tags: ["sync.conflict-records"] }, async t => {
  const { create, ledger, wait, me } = await open(t, new World(), "ada", true);
  const issue = sample();
  const quote = "甲".repeat(405);
  await create({ ...issue, anchor: { ...issue.anchor!, quote } });
  const row = me.get(conflicts, conflict)!;
  const others = Array.from({ length: 201 }, (_, n) => ({
    ...row, key: `conflict:0-${n}`,
    issue: { ...issue, first: { ...issue.first, by: { ...issue.first.by, person: "eve" } } },
  }));
  const eye = { ...me, all: () => [...others, row] } as unknown as Eye;
  const page = await wait(ledger.list({}, eye, false));
  assert.equal(page.total, 202);
  assert.equal(page.entries.length, 200);
  assert.equal((await wait(ledger.list({ offset: 200 }, eye, false))).entries.length, 2);
  const mine = await wait(ledger.list({}, eye, true));
  assert.equal(mine.total, 1);
  assert.equal(mine.entries[0]?.conflict, conflict);
  assert.equal(mine.entries[0]?.preview.length, 400);
  assert.equal((await wait(ledger.find(conflict, me))).issue.anchor?.quote, quote);
});

test("a conflict on an unscanned path appears after Git's live answer, never on an ignored path, and refuses with try-again words", { tags: ["sync.conflict-records"] }, async t => {
  const world = new World(169);
  const asked: string[] = [];
  let reply: (path: string) => Promise<boolean | null> = async () => null;
  const road = { ignored: (path: string) => { asked.push(path); return reply(path); } } as unknown as Transport;
  const s = await open(t, world, "ada", true, [offer(transport, road)]);
  let guard: Guard | undefined;
  s.orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(s.orbit.still());
  assert.ok(guard);
  guard.ignoresChanged(() => null);
  const target = "Notes/New.md";
  reply = async () => false;
  await s.wait(s.ledger.save({ conflict, path: target, issue: sample() }, s.me));
  assert.ok(asked.includes(target));
  assert.equal((await s.list()).entries[0]?.path, target);

  guard.ignoresChanged(() => null);
  asked.length = 0;
  const pending = Promise.withResolvers<boolean>();
  reply = () => pending.promise;
  const log = () => s.device.disk.names("log/").map(name => s.device.disk.peek(name)).join("");
  const before = log();
  const listing = s.me.call(listConflicts, {});
  for (let i = 0; i < 20 && !asked.includes(target); i++) await world.run(world.now + 50);
  assert.ok(asked.includes(target));
  assert.equal(log(), before);
  pending.resolve(false);
  assert.equal((await world.finish(listing)).out.entries[0]?.path, target);

  guard.ignoresChanged(() => null);
  const ignored = "Secret/Chart.md";
  reply = async () => true;
  await assert.rejects(s.wait(s.ledger.save({ conflict: "conflict:ignored", path: ignored, issue: sample() }, s.me)), { code: "denied" });
  assert.equal(s.me.get(conflicts, "conflict:ignored"), undefined);
  assert.ok(!log().includes(ignored));

  guard.ignoresChanged(() => null);
  reply = () => new Promise<boolean | null>(() => {});
  const slow = "Notes/Slow.md";
  const began = world.now;
  await assert.rejects(s.wait(s.ledger.save({ conflict: "conflict:slow", path: slow, issue: sample() }, s.me)), (error: unknown) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.code, "denied");
    assert.match(error.says.en, /try again/i);
    assert.match(error.says.zh, /再试|重试/);
    return true;
  });
  assert.ok(world.now >= began + 2_000, `waited ${world.now - began} ms`);
  assert.equal(s.me.get(conflicts, "conflict:slow"), undefined);
});

test("read-conflict refuses forbidden private, hidden, and resolved conflicts with one instant denial and no git question", { tags: ["sync.conflict-records"] }, async t => {
  const world = new World(169);
  const hiddenFileIds = new Set<string>();
  let hangGit = false, gitAsks = 0;
  const road = {
    ignored: (path: string) => {
      gitAsks++;
      return hangGit ? new Promise<boolean | null>(() => {}) : Promise.resolve(path.startsWith("Secret/"));
    },
  } as unknown as Transport;
  let entry!: AgentEntry;
  const agentContract = contract({ id: "agent", name: { en: "Reader", zh: "阅读" }, uses: [agentEntry] });
  const spec = contract({
    id: "sync", name: { en: "Sync", zh: "同步" }, needs: [accessModule, guardModule],
    collections: conflictCollections, gives: [conflictAuthority],
    operations: {
      readConflict, listConflicts, recordConflict, keepConflictReceipt,
      importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo,
    },
  });
  let ledger!: ConflictLedger;
  const modules: Module[] = [
    { of: accessModule, load: () => import("../../../../src/modules/access/index.ts") },
    { of: guardModule, load: () => import("../../../../src/modules/guard/index.ts") },
    { of: revocation, load: async () => ({ default: implement(revocation, () => ({ guard: {
      may: () => ({ yes: true }),
      sees: (by: { agent?: unknown }, of: unknown, id: string) => !(by.agent && of === registeredFiles && hiddenFileIds.has(String(id))),
    } })) }) },
    { of: agentContract, load: async () => ({ default: implement(agentContract, context => {
      entry = context.use(agentEntry);
      return {};
    }) }) },
    { of: spec, load: async () => ({ default: implement(spec, context => {
      const part = records(context, undefined);
      ledger = part.ledger;
      const review = choices(context, ledger, undefined);
      return {
        operations: { ...part.operations, readConflict: review.operations.readConflict },
        gives: { "sync.conflicts": conflictRule },
      };
    }) }) },
  ];
  const device = new VaultDevice(world, modules, "ada");
  const setup = device.setup.bind(device), host = device.host.bind(device);
  device.host = () => ({ ...host(), privacy: { tell() {} } });
  device.setup = () => {
    const base = setup();
    return { ...base, workspace: { kind: "team", name: "Team" }, environment: { role: "maintainer" }, services: [...base.services ?? [], offer(transport, road)] };
  };
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.part("agent").start());
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  await world.finish(orbit.still());
  const me = orbit.me;
  let guard: Guard | undefined;
  const stopItems = me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  stopItems();
  assert.ok(guard);

  guard.ignoresChanged(path => path.startsWith("Secret/"));
  device.vault.seed("Notes/TeamNote.md", "team body");
  const fileKey = (await world.finish(me.call(ensureFile, { path: "Notes/TeamNote.md" }))).out.file;
  assert.equal(me.get(registeredFiles, fileKey)?.$.private, false);

  await world.finish(ledger.save({ conflict: "conflict:priv", path: "Secret/PrivateDraft.md", issue: sample(), private: true }, me));
  await world.finish(ledger.save({ conflict: "conflict:pubHidden", path: "Notes/TeamNote.md", issue: sample(fileKey) }, me));
  await world.finish(ledger.save({ conflict: "conflict:resolved", path: "Notes/ResolvedScan.md", issue: sample() }, me));
  const chooseKey = async (key: Key<"conflict">) => {
    const { revision } = await world.finish(ledger.find(key, me));
    assert.ok(revision);
    await world.finish(ledger.keep(key, { stage: "prepared", intent: intent(choice) }, me));
    await world.finish(ledger.keep(key, { stage: "saved", intent: intent(choice) }, me));
    await world.finish(ledger.save({ conflict: key, revision, choice }, me));
  };
  await chooseKey("conflict:resolved");
  await world.finish(ledger.save({ conflict: "conflict:eligible", path: "Notes/EligibleScan.md", issue: sample() }, me));

  hiddenFileIds.add(fileKey);
  guard.ignoresChanged(() => null);
  hangGit = true;

  const stop = new AbortController();
  t.after(() => stop.abort());
  const ownAgent = entry.open({ from: me, agent: { id: "own-reader" }, signal: stop.signal, answer: { at: "own-chat" }, bounds: () => ({ yes: true }) });
  const sharedAgent = entry.open({ from: me, agent: { id: "team-reader" }, signal: stop.signal, bounds: () => ({ yes: true }) });

  const expectPlainDenied = async (agent: typeof ownAgent, key: Key<"conflict">) => {
    const beforeAsks = gitAsks, began = world.now;
    let caught: unknown;
    await assert.rejects(world.finish(agent.call(readConflict, { conflict: key })), (error: unknown) => {
      caught = error;
      assert.ok(error instanceof Refusal);
      assert.equal(error.code, "denied");
      return true;
    });
    const elapsed = world.now - began;
    const refusal = caught as Refusal;
    assert.equal(elapsed, 0, key + " must be refused without waiting (waited " + elapsed + " ms)");
    assert.equal(refusal.says.en, conflictHelp.denied.en, "no try-again suffix for forbidden conflict");
    assert.equal(refusal.says.zh, conflictHelp.denied.zh);
    assert.equal(gitAsks, beforeAsks, "no git question asked about a forbidden conflict");
  };

  await expectPlainDenied(ownAgent, "conflict:absent");
  await expectPlainDenied(ownAgent, "conflict:priv");
  await expectPlainDenied(sharedAgent, "conflict:pubHidden");
  await expectPlainDenied(sharedAgent, "conflict:resolved");
  await expectPlainDenied(ownAgent, "conflict:resolved");

  const beganEligible = world.now;
  await assert.rejects(world.finish(ownAgent.call(readConflict, { conflict: "conflict:eligible" })), (error: unknown) => {
    assert.ok(error instanceof Refusal);
    assert.match(error.says.en, /try again/i);
    return true;
  });
  assert.ok(world.now >= beganEligible + 2_000, "an eligible unscanned conflict still gets the try-again answer after the live timeout");
});

test("conflict live ignore checks also ask the current registered path after a rename", { tags: ["sync.conflict-records"] }, async t => {
  const world = new World(169);
  const asked: string[] = [];
  const road = { ignored: (path: string) => { asked.push(path); return Promise.resolve(false); } } as unknown as Transport;
  const s = await open(t, world, "ada", true, [offer(transport, road)]);
  let guard: Guard | undefined;
  s.orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(s.orbit.still());
  assert.ok(guard);

  guard.ignoresChanged(() => false);
  const currentPath = "Notes/RenamedCurrent.md", oldPath = "Notes/OldName.md";
  s.device.vault.seed(currentPath, "current body");
  const fileKey = (await world.finish(s.me.call(ensureFile, { path: currentPath }))).out.file;
  await s.wait(s.ledger.save({ conflict: "conflict:renamed", path: oldPath, issue: sample(fileKey) }, s.me));

  guard.ignoresChanged(() => null);
  asked.length = 0;
  await s.list();
  assert.ok(asked.includes(oldPath), "old conflict path asked");
  assert.ok(asked.includes(currentPath), "current registered path after rename asked: " + JSON.stringify(asked));
});
