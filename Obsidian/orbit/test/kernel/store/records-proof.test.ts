import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, contract, implement, named, Orbit, text, type Keys } from "../../../src/kernel/index.ts";
import { device as makeDevice, logKeys } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "./disk.ts";

const sha20 = (s: string) => hash(s).slice(0, 20);

const notes = collection({
  id: "proof.notes",
  feature: "proof.notes",
  name: { en: "Notes", zh: "笔记" },
  key: { id: text(40) },
  fields: { title: text(200), note: text(500) },
});

const bindings = collection({
  id: "proof.bindings",
  feature: "proof.bindings",
  name: { en: "Bindings", zh: "绑定" },
  key: { id: text(40) },
  proven: ["branches", "targets"],
  fields: {
    name: text(100),
    branches: named(text(100), 20),
    targets: named(text(100), 20),
  },
});

const proofContract = contract({
  id: "proof",
  name: { en: "Proof", zh: "证明" },
  what: { en: "Proof test records", zh: "证明测试记录" },
  collections: [notes, bindings],
});

const proofMod = {
  of: proofContract,
  load: async () => ({ default: implement(proofContract, () => ({})) }),
};

const hiding = (key: string) => {
  const of = contract({ id: "sight", name: { en: "Sight", zh: "可见范围" }, guards: true });
  return { of, load: async () => ({ default: implement(of, () => ({ guard: { may: () => ({ yes: true as const }), sees: (_by: unknown, _of: unknown, id: string) => id !== key } })) }) };
};

async function openPeer(opts: {
  hidden?: string;
  seed: number;
  person: string;
  disk?: Disk;
  local?: Disk;
  clock?: Time;
  team?: boolean;
  unsigned?: boolean;
  secrets?: ReturnType<typeof projection>;
  countVerify?: { count: number };
  prover?: (key: string, act: any) => "yes" | "no" | "device" | "wait";
}) {
  const disk = opts.disk ?? new Disk();
  const local = opts.local ?? new Disk();
  const clock = opts.clock ?? new Time();
  const secrets = opts.secrets ?? projection();
  const pick = random(opts.seed);
  const dev = opts.unsigned
    ? { id: "unsigned" + opts.seed, key: null, sign: async () => { throw new Error("unsigned"); }, renew: async () => {} }
    : await makeDevice(secrets, async () => {});
  const rawKeys = opts.unsigned ? undefined : logKeys(dev, opts.person);
  const keys: Keys | undefined = rawKeys && opts.countVerify
    ? {
        id: rawKeys.id,
        sign: rawKeys.sign,
        check: rawKeys.check,
        authentic: async (text, seal) => {
          opts.countVerify!.count++;
          return rawKeys.authentic!(text, seal);
        },
      }
    : rawKeys;
  const orbit = await Orbit.open(
    {
      disk,
      local,
      clock,
      device: { id: dev.id, ...(dev.key === null && { key: null }) },
      ...(keys && { keys }),
      hash: async s => hash(s),
      random: len => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    },
    [proofMod, ...opts.hidden ? [hiding(opts.hidden)] : []],
    { workspace: { kind: opts.team === false ? "solo" : "team", name: "Team" }, person: opts.person },
  );
  if (opts.prover) {
    orbit.store.shareProof(opts.prover, orbit.me.signal);
  }
  await orbit.caughtUp();
  await orbit.still();
  await orbit.store.load(notes);
  await orbit.store.load(bindings);
  return { orbit, dev, keys, disk, local, clock, secrets };
}

function logFiles(disk: Disk): [string, string][] {
  return [...disk.data.entries()].filter(([p]) => p.startsWith("log/") && p.endsWith(".jsonl"));
}

test("signed Stamp.key attaches once per sealed group and survives warm-start with 0 re-verifies", async t => {
  const alice = await openPeer({ seed: 1, person: "alice" });
  t.after(() => alice.orbit.close());

  const act1 = await alice.orbit.store.commit({
    op: "proof.create",
    via: "window",
    by: { person: "alice" },
    req: sha20("req-1"),
    sum: sha20("sum-1"),
    do: [{ in: notes.id, id: "n1", made: true, seen: [], set: { title: "Hello", note: "World" } }],
  });
  const act2 = await alice.orbit.store.commit({
    op: "proof.edit",
    via: "window",
    by: { person: "alice" },
    do: [{ in: notes.id, id: "n1", seen: [act1.act], over: { note: [act1.act] }, set: { note: "Updated" } }],
  });
  await alice.orbit.still();

  const aliceRow = alice.orbit.store.table(notes).get("n1")!;
  assert.equal(aliceRow.$.made.key, alice.dev.key);
  assert.equal(aliceRow.$.last.key, alice.dev.key);
  assert.equal(alice.orbit.store.lookUp.wrote(notes, "n1", "title")?.key, alice.dev.key);
  assert.equal(alice.orbit.store.lookUp.wrote(notes, "n1", "note")?.key, alice.dev.key);

  const bobDisk = new Disk();
  const bobLocal = new Disk();
  const bobSecrets = projection();
  const [f1, f2] = logFiles(alice.disk);
  assert.ok(f1 && f2);
  // Put both signed acts into bob's disk and count Ed25519 verifications on cold start.
  bobDisk.data.set(f1[0], f1[1]);
  bobDisk.data.set(f2[0], f2[1]);
  const coldCount = { count: 0 };
  const bobCold = await openPeer({ seed: 2, person: "bob", disk: bobDisk, local: bobLocal, secrets: bobSecrets, countVerify: coldCount });
  const bobRow = bobCold.orbit.store.table(notes).get("n1")!;
  assert.equal(bobRow.$.made.key, alice.dev.key);
  assert.equal(bobRow.$.last.key, alice.dev.key);
  assert.equal(bobCold.orbit.store.lookUp.wrote(notes, "n1", "note")?.key, alice.dev.key);
  assert.equal(coldCount.count, 2, "one verify per sealed group");
  await bobCold.orbit.store.saveNow();
  const imagePath = [...bobLocal.data.keys()].find(k => k.includes("kernel/proof.notes."));
  assert.ok(imagePath, "table image saved");
  const imageJson = JSON.parse(bobLocal.data.get(imagePath)!);
  assert.deepEqual(imageJson.keys, [alice.dev.key], "table image packs keys[] once");
  await bobCold.orbit.close();

  const warmCount = { count: 0 };
  const bobWarm = await openPeer({ seed: 2, person: "bob", disk: bobDisk, local: bobLocal, secrets: bobSecrets, countVerify: warmCount });
  t.after(() => bobWarm.orbit.close());
  const warmRow = bobWarm.orbit.store.table(notes).get("n1")!;
  assert.equal(warmRow.$.made.key, alice.dev.key);
  assert.equal(warmRow.$.last.key, alice.dev.key);
  assert.equal(warmRow.$.made.group, undefined);
  assert.equal(warmCount.count, 0, "warm start checks 0 signatures");
});

test("unsigned Stamp.group survives Log.#tidy() and ownUnsignedGroups() captures it", async t => {
  const soloDisk = new Disk();
  const soloLocal = new Disk();
  const solo = await openPeer({ seed: 10, person: "alice", disk: soloDisk, local: soloLocal, team: false, unsigned: true });
  // Write 17 separate unsigned files so tidy() joins them (MANY = 16).
  for (let i = 1; i <= 17; i++) {
    await solo.orbit.store.commit({
      op: "proof.create",
      via: "window",
      by: { person: "alice" },
      do: [{ in: notes.id, id: "u" + i, made: true, seen: [], set: { title: "Solo " + i } }],
    });
  }
  await solo.orbit.still();
  const beforeGroup = solo.orbit.store.table(notes).get("u1")!.$.made.group;
  assert.ok(beforeGroup && /^[0-9a-f]{20}$/.test(beforeGroup), "unsigned stamp carries 20-char seal.sum");
  assert.equal(solo.orbit.store.table(notes).get("u1")!.$.made.key, undefined);
  const sumsBefore = await solo.orbit.store.ownUnsignedGroups();
  assert.equal(sumsBefore.length, 17);
  assert.ok(sumsBefore.includes(beforeGroup));

  // Join all 17 files into joined.<hash>.jsonl via tidy with a carrier that accepts everything.
  await solo.orbit.close();
  const joinedDisk = new Disk();
  const files = logFiles(soloDisk);
  const joinedText = files.map(([, content]) => content).join("");
  const joinedPath = `log/${solo.dev.id}/joined.${sha20(joinedText)}.jsonl`;
  joinedDisk.data.set(joinedPath, joinedText);

  const bob = await openPeer({ seed: 11, person: "bob", disk: joinedDisk });
  t.after(() => bob.orbit.close());
  const foldedRow = bob.orbit.store.table(notes).get("u1")!;
  assert.equal(foldedRow.$.made.group, beforeGroup, "seal.sum survives folding into joined.jsonl");
  assert.equal(foldedRow.$.made.key, undefined);
});

test("bad signature keeps words readable without Stamp.key; pre-squat collision is superseded by later signed copy", async t => {
  const alice = await openPeer({ seed: 20, person: "alice" });
  t.after(() => alice.orbit.close());
  const realAct = await alice.orbit.store.commit({
    op: "proof.create",
    via: "window",
    by: { person: "alice" },
    do: [{ in: notes.id, id: "c1", made: true, seen: [], set: { title: "Real words" } }],
  });
  await alice.orbit.still();
  const [realPath, realText] = logFiles(alice.disk)[0]!;

  // Forged unsigned copy using the same act ID + another act with corrupted signature.
  const forgedAct = { ...realAct, do: [{ in: notes.id, id: "c1", made: true, seen: [], set: { title: "Forged words" } }] };
  const forgedLine = JSON.stringify(forgedAct) + "\n";
  const forgedText = forgedLine + JSON.stringify({ seal: "", of: 1, sum: sha20(forgedLine) }) + "\n";
  const forgedPath = `log/${alice.dev.id}/aaaaaaaaaaaa-1-1.${sha20(forgedText)}.jsonl`;

  const badSigAct = { ...realAct, act: "badsigwriter.1", do: [{ in: notes.id, id: "b1", made: true, seen: [], set: { title: "Bad sig words" } }] };
  const badSigLine = JSON.stringify(badSigAct) + "\n";
  const badSigText = badSigLine + JSON.stringify({ seal: alice.dev.key, of: 1, sum: sha20(badSigLine), sig: "A".repeat(86) }) + "\n";
  const badSigPath = `log/${alice.dev.id}/badsigwriter-1-1.${sha20(badSigText)}.jsonl`;

  const bobDisk = new Disk();
  bobDisk.data.set(forgedPath, forgedText);
  bobDisk.data.set(badSigPath, badSigText);
  const bob = await openPeer({
    seed: 21,
    person: "bob",
    disk: bobDisk,
    prover: (key, act) => key === alice.dev.key && act.device === alice.dev.id ? "yes" : "no",
  });
  t.after(() => bob.orbit.close());

  assert.equal(bob.orbit.store.table(notes).get("b1")?.title, "Bad sig words");
  assert.equal(bob.orbit.store.table(notes).get("b1")?.$.made.key, undefined);
  assert.equal(bob.orbit.store.table(notes).get("c1")?.title, "Forged words");
  assert.equal(bob.orbit.store.table(notes).get("c1")?.$.made.key, undefined);

  // Now Alice's genuine signed act arrives later.
  bobDisk.data.set(realPath, realText);
  bobDisk.notify(realPath);
  await bob.orbit.still();

  const updated = bob.orbit.store.table(notes).get("c1")!;
  assert.equal(updated.title, "Real words", "genuine signed copy supersedes unsigned pre-squat");
  assert.equal(updated.$.made.key, alice.dev.key);
});

test("two-part partial log file verifies first complete group immediately and second group when whole", async t => {
  const alice = await openPeer({ seed: 30, person: "alice" });
  t.after(() => alice.orbit.close());
  const a1 = await alice.orbit.store.commit({
    op: "proof.create",
    via: "window",
    by: { person: "alice" },
    do: [{ in: notes.id, id: "p1", made: true, seen: [], set: { title: "Part one" } }],
  });
  const a2 = await alice.orbit.store.commit({
    op: "proof.create",
    via: "window",
    by: { person: "alice" },
    do: [{ in: notes.id, id: "p2", made: true, seen: [], set: { title: "Part two" } }],
  });
  await alice.orbit.still();
  const [f1, f2] = logFiles(alice.disk);
  assert.ok(f1 && f2 && a1 && a2);
  const fullText = f1[1] + f2[1];
  const path = `log/${alice.dev.id}/joined.${sha20(fullText)}.jsonl`;
  const partialText = f1[1] + f2[1].slice(0, Math.floor(f2[1].length / 2));

  const bobDisk = new Disk();
  bobDisk.data.set(path, partialText);
  const bob = await openPeer({ seed: 31, person: "bob", disk: bobDisk });
  t.after(() => bob.orbit.close());

  assert.equal(bob.orbit.store.table(notes).get("p1")?.title, "Part one");
  assert.equal(bob.orbit.store.table(notes).get("p1")?.$.made.key, alice.dev.key);
  assert.equal(bob.orbit.store.table(notes).get("p2"), undefined);
  assert.ok(bob.orbit.store.log.unread.has(path), "partial file stays in unread");

  bobDisk.data.set(path, fullText);
  bobDisk.notify(path);
  await bob.orbit.still();
  assert.equal(bob.orbit.store.table(notes).get("p2")?.title, "Part two");
  assert.equal(bob.orbit.store.table(notes).get("p2")?.$.made.key, alice.dev.key);
  assert.equal(bob.orbit.store.log.unread.has(path), false, "unread clears once whole");
});

test("field-level proven blocks unsigned changes to binding fields while allowing ordinary fields", async t => {
  const alice = await openPeer({ seed: 40, person: "alice" });
  t.after(() => alice.orbit.close());
  const created = await alice.orbit.store.commit({
    op: "proof.create",
    via: "window",
    by: { person: "alice" },
    do: [{ in: bindings.id, id: "proj1", made: true, seen: [], set: { name: "Alpha", "branches/o/r": "main", "targets/o/r": "docs" } }],
  });
  await alice.orbit.still();
  const [createdPath, createdText] = logFiles(alice.disk)[0]!;

  // Forged unsigned edit to branches (proven field) AND forged unsigned edit to name (ordinary field).
  const badBranchAct = {
    v: 1, act: "forgedbranch.1", n: 10, at: "2026-06-06T00:00:00.000Z", device: alice.dev.id,
    by: { person: "alice" }, via: "window", op: "proof.edit",
    do: [{ in: bindings.id, id: "proj1", seen: [created.act], over: { "branches/o/r": [created.act] }, set: { "branches/o/r": "evil" } }],
  };
  const badBranchLine = JSON.stringify(badBranchAct) + "\n";
  const badBranchText = badBranchLine + JSON.stringify({ seal: "", of: 1, sum: sha20(badBranchLine) }) + "\n";
  const badBranchPath = `log/${alice.dev.id}/forgedbranch-1-1.${sha20(badBranchText)}.jsonl`;

  const plainNameAct = {
    v: 1, act: "forgedname01.1", n: 11, at: "2026-06-06T00:01:00.000Z", device: alice.dev.id,
    by: { person: "alice" }, via: "window", op: "proof.edit",
    do: [{ in: bindings.id, id: "proj1", seen: [created.act], over: { name: [created.act] }, set: { name: "Renamed" } }],
  };
  const plainNameLine = JSON.stringify(plainNameAct) + "\n";
  const plainNameText = plainNameLine + JSON.stringify({ seal: "", of: 1, sum: sha20(plainNameLine) }) + "\n";
  const plainNamePath = `log/${alice.dev.id}/forgedname01-1-1.${sha20(plainNameText)}.jsonl`;

  const bobDisk = new Disk();
  bobDisk.data.set(createdPath, createdText);
  bobDisk.data.set(badBranchPath, badBranchText);
  bobDisk.data.set(plainNamePath, plainNameText);
  const bob = await openPeer({
    seed: 41,
    person: "bob",
    disk: bobDisk,
    prover: (key, act) => key === alice.dev.key && act.device === alice.dev.id ? "yes" : "no",
  });
  t.after(() => bob.orbit.close());

  const row = bob.orbit.store.table(bindings).get("proj1")!;
  assert.equal(row.branches["o/r"], "main", "unsigned change to proven field is held");
  assert.equal(row.name, "Renamed", "ordinary field edit stays readable");
  assert.equal(bob.orbit.store.lookUp.wrote(bindings, "proj1", "name")?.key, undefined);
  assert.equal(bob.orbit.store.lookUp.wrote(bindings, "proj1", "branches", "o/r")?.key, alice.dev.key);
  assert.ok(bob.orbit.store.unconfirmed().some(u => u.act.act === "forgedbranch.1" && u.reason === "signature"));
});

test("past gives the stamp of each act as the records carry it: signed, own, from before the team, cut and imported", async t => {
  const alice = await openPeer({ seed: 40, person: "alice" }), solo = await openPeer({ seed: 41, person: "carol", team: false, unsigned: true });
  const make = (peer: typeof alice, person: string, ...ids: string[]) => peer.orbit.store.commit({
    op: "proof.create", via: "window", by: { person }, do: ids.map(id => ({ in: notes.id, id, made: true as const, seen: [], set: { title: id } })),
  });
  const signed = await make(alice, "alice", "signed", "secret"), hidden = await make(alice, "alice", "secret-2"), before = await make(solo, "carol", "before");
  const old = { from: "dev23", place: "old.md", sum: sha20("old"), made: { by: { person: "dan" } } };
  const imported = await alice.orbit.store.commit({ op: "proof.import", via: "window", by: { person: "alice" }, do: [{ in: notes.id, id: "imported", made: true, seen: [], set: { title: "imported" }, old }] });
  await Promise.all([alice.orbit.still(), solo.orbit.still()]);
  const disk = new Disk();
  for (const [path, words] of [...logFiles(alice.disk), ...logFiles(solo.disk)]) disk.data.set(path, words);
  await Promise.all([alice.orbit.close(), solo.orbit.close()]);
  const bob = await openPeer({ seed: 42, person: "bob", disk, hidden: "secret" });
  t.after(() => bob.orbit.close());
  const own = await make(bob, "bob", "own");
  await bob.orbit.still();

  const { acts } = await bob.orbit.me.past({ most: 100 }), stampAt = (act: string) => acts.find(one => one.act.act === act)?.stamp;
  for (const [act, id] of [[signed, "signed"], [before, "before"], [own, "own"], [hidden, "secret-2"]] as const) {
    assert.deepEqual(stampAt(act.act), bob.orbit.me.get(notes, id)!.$.made, id);
  }
  assert.equal(stampAt(signed.act)!.key, alice.dev.key);
  assert.equal(stampAt(own.act)!.key, bob.dev.key);
  assert.ok(!stampAt(before.act)!.key && stampAt(before.act)!.group);
  assert.deepEqual(acts.find(one => one.act.act === signed.act)!.act.do.map(change => change.id), ["signed"]);

  const row = bob.orbit.me.get(notes, "imported")!.$.made, stamp = stampAt(imported.act)!;
  assert.deepEqual([row.by, row.old?.broughtBy, row.key], [old.made.by, { person: "alice" }, alice.dev.key]);
  assert.deepEqual([stamp.by, stamp.old, stamp.key], [{ person: "alice" }, undefined, alice.dev.key]);
  assert.deepEqual((await bob.orbit.me.past({ most: 100, records: ["secret"] })).acts, []);
});
