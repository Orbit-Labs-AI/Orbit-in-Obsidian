import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collection, contract, each, flag, implement, key, list, maybe, operation, Orbit, privateFile, setting, shape, text, updateSettings, whole, writes,
  type Act, type Host, type Module, type Revision,
} from "../../../src/kernel/index.ts";
import { readLine } from "../../../src/kernel/store/act.ts";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { decode, encode, keysOf, newKeys, open, type Device } from "./adapter.ts";
import { Disk, hash, random, Time } from "./disk.ts";

const secret = "SecretClientPhrase";
const siblingText = "KeepSiblingIntact";
const targetKey = "task:target";
const siblingKey = "task:sibling";
const target = { in: tasks.id, id: targetKey };

const seedMulti = async (d: Device, id = targetKey, title = secret, extraSibling = siblingKey) => {
  const table = d.store.table(tasks);
  return d.store.commit({
    by: { person: d.person }, op: "tasks.create", via: "window",
    req: "7".repeat(20), sum: "8".repeat(20), out: { title }, words: title,
    do: [
      table.change(id, { title, status: "open", ["people/" + title]: true }, true),
      table.change(extraSibling, { title: siblingText, status: "open" }, true),
    ],
  }, undefined, undefined, true);
};

const planFor = (d: Device, id = targetKey) => ({
  scope: "private" as const,
  by: { person: d.person },
  targets: [{ in: tasks.id, id }],
  revisions: new Map<string, Revision>([[tasks.id + "/" + id, d.store.table(tasks).revision(id)]]),
});

const rawHas = (disk: Disk, needle: string) =>
  [...disk.data.entries()].some(([, text]) => text.includes(needle));
const privateLogFiles = (d: Device) =>
  [...d.disk.data.entries()].filter(([p]) => p.startsWith("private/log/") && !p.includes("/.") && p.endsWith(".jsonl"));

const rawGroups = (content: string): { readonly raw: string; readonly acts: Act[]; readonly seal: { seal: string; of: number; sum?: string; sig?: string } }[] => {
  const lines = content.split("\n");
  const parsed = lines.map(readLine);
  const groups: { raw: string; acts: Act[]; seal: { seal: string; of: number; sum?: string; sig?: string } }[] = [];
  let start = 0;
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (typeof entry !== "object" || !("seal" in entry)) continue;
    const begin = i - entry.of;
    const acts = parsed.slice(begin, i).filter((x): x is Act => typeof x === "object" && "act" in x);
    groups.push({ raw: lines.slice(begin, i + 1).join("\n") + "\n", acts, seal: entry });
    start = i + 1;
  }
  assert.equal(start, lines.length - 1);
  return groups;
};

test("physical rewrite preserves untouched group bytes and Ed25519 proofs, re-signs touched groups, and waits for carrier confirmation before removing old files", { tags: ["store.erase-private"] }, async () => {
  const pair = await newKeys();
  const vouched = (id: string, act: Act) => id === pair.id && act.by.person === "ann" ? { open: pair.open } : undefined;
  const keys = keysOf(pair, vouched);
  let delivered = new Set<string>();
  const carrier: NonNullable<Host["carrier"]> = {
    kind: "obsidian-sync",
    most: 5_000_000,
    carries: () => ({ yes: true }),
    nudge() {},
    arrived: ({ path }) => delivered.has(path) ? "yes" : "not-yet",
  };

  const d = await open(201, { keys, carrier });
  try {
    const untouchedActs: Act[] = [];
    for (let i = 0; i < 16; i++) {
      const table = d.store.table(tasks);
      const act = await d.store.commit({
        by: { person: d.person }, op: "tasks.create", via: "window",
        do: [table.change("task:keep-" + i, { title: "Keep " + i, status: "open" }, true)],
      }, undefined, undefined, true);
      untouchedActs.push(act);
    }
    const targetAct = await seedMulti(d);
    for (const [path] of d.disk.data) delivered.add(path);
    await d.pack();
    const joinedBefore = [...d.disk.data.entries()].find(([p]) => p.startsWith("private/log/") && p.includes("/joined."));
    assert.ok(joinedBefore, "expected compacted joined private log");
    const [oldJoinedName, oldJoinedText] = joinedBefore!;
    delivered.add(oldJoinedName);
    await d.pack();
    assert.equal([...d.disk.data.keys()].filter(p => p.startsWith("private/log/")).length, 1);

    const beforeGroups = rawGroups(oldJoinedText);
    assert.ok(beforeGroups.length >= 2);
    const untouchedBefore = beforeGroups.filter(g => !g.acts.some(a => a.act === targetAct.act));
    assert.ok(untouchedBefore.length >= 1);

    const done = await d.store.erase(planFor(d));
    assert.ok(done.rewrittenFiles >= 1);
    assert.ok(done.pendingRemovals >= 1);
    assert.ok(d.disk.data.has(oldJoinedName), "must not remove carried old file before arrived() === yes");

    const newJoined = [...d.disk.data.entries()].find(([p]) => p.startsWith("private/log/") && p.includes("/joined.") && p !== oldJoinedName);
    assert.ok(newJoined, "expected rewritten joined file beside unconfirmed old file");
    const [newJoinedName, newJoinedText] = newJoined!;
    assert.ok(!newJoinedText.includes(secret), "rewritten file must contain zero erased words");

    const afterGroups = rawGroups(newJoinedText);
    assert.equal(afterGroups.length, beforeGroups.length);
    for (let i = 0; i < beforeGroups.length; i++) {
      const wasTouched = beforeGroups[i]!.acts.some(a => a.act === targetAct.act);
      if (!wasTouched) {
        assert.equal(afterGroups[i]!.raw, beforeGroups[i]!.raw, "untouched group bytes and seal must remain byte-for-byte identical");
      } else {
        assert.equal(afterGroups[i]!.seal.seal, pair.id, "touched group must be re-signed with host keys");
        assert.ok(afterGroups[i]!.seal.sig);
      }
    }

    const stillWaiting = await d.store.redactOwn();
    assert.equal(stillWaiting.removedFiles, 0);
    assert.ok(stillWaiting.pendingRemovals >= 1);
    assert.ok(d.disk.data.has(oldJoinedName));

    delivered.add(newJoinedName);
    const retired = await d.store.redactOwn();
    assert.equal(retired.removedFiles, 1);
    assert.equal(retired.pendingRemovals, 0);
    assert.ok(!d.disk.data.has(oldJoinedName));
    assert.ok(!rawHas(d.disk, secret), "zero erased bytes on disk after carrier confirmation");
    assert.ok(!rawHas(d.local, secret), "zero erased bytes in local store");

    assert.equal(await d.proven(untouchedActs[0]!.act), true);
    assert.equal(await d.proven(targetAct.act), true);
    assert.equal(d.task(siblingKey)?.title, siblingText);

    const cold = await open(202, { keys, disk: d.disk.fork() });
    try {
      assert.equal(cold.store.log.unread.size, 0);
      assert.equal(cold.task(targetKey), undefined);
      assert.equal(cold.task(siblingKey)?.title, siblingText);
      assert.equal(cold.task("task:keep-0")?.title, "Keep 0");
      assert.equal(await cold.proven(untouchedActs[0]!.act), true);
      assert.equal(await cold.proven(targetAct.act), true);
    } finally {
      await cold.close();
    }
  } finally {
    await d.close();
  }
});

test("unsigned fallback when keys are unavailable preserves untouched Ed25519 proofs with zero warnings", { tags: ["store.erase-private"] }, async () => {
  const pair = await newKeys();
  const vouched = (id: string) => id === pair.id ? { open: pair.open } : undefined;
  let delivered = new Set<string>();
  const carrier: NonNullable<Host["carrier"]> = {
    kind: "obsidian-sync",
    most: 5_000_000,
    carries: () => ({ yes: true }),
    nudge() {},
    arrived: ({ path }) => delivered.has(path) ? "yes" : "not-yet",
  };
  const d = await open(203, { keys: keysOf(pair, vouched), carrier });
  let untouchedAct!: Act;
  let crashedDisk!: Disk;
  let crashedLocal!: Disk;
  try {
    for (let i = 0; i < 16; i++) {
      const table = d.store.table(tasks);
      const act = await d.store.commit({
        by: { person: d.person }, op: "tasks.create", via: "window",
        do: [table.change("task:u-" + i, { title: "Untouched " + i, status: "open" }, true)],
      }, undefined, undefined, true);
      if (i === 0) untouchedAct = act;
    }
    await seedMulti(d);
    for (const [path] of d.disk.data) delivered.add(path);
    await d.pack();
    for (const [path] of d.disk.data) delivered.add(path);
    await d.pack();
    await d.save();
    let partWrites = 0;
    d.disk.hook = (kind, file) => {
      if (kind === "write" && file.includes(".part") && file.startsWith("private/log/")) {
        partWrites++;
        if (partWrites === 2) {
          crashedDisk = d.disk.fork();
          crashedLocal = d.local.fork();
          throw new Error("STOP_BEFORE_REWRITE");
        }
      }
    };
    await assert.rejects(d.store.erase(planFor(d)), /STOP_BEFORE_REWRITE/);
    delete d.disk.hook;
  } finally {
    delete d.disk.hook;
    await d.close();
  }

  const keyless = await open(204, { disk: crashedDisk, local: crashedLocal });
  try {
    assert.equal(keyless.store.log.unread.size, 0);
    assert.ok(!rawHas(keyless.disk, secret), "keyless rewrite completes unsigned without leaving erased words");
    assert.equal(keyless.task(targetKey), undefined);
    assert.equal(keyless.task(siblingKey)?.title, siblingText);
  } finally {
    await keyless.close();
  }

  const verify = await open(205, { keys: keysOf(await newKeys(), vouched), disk: keyless.disk.fork() });
  try {
    assert.equal(verify.store.log.unread.size, 0);
    assert.equal(await verify.proven(untouchedAct.act), true);
    assert.equal(verify.task(targetKey), undefined);
    assert.equal(verify.task(siblingKey)?.title, siblingText);
  } finally {
    await verify.close();
  }
});

test("kills at every rewrite step preserve siblings, prevent false copied lock, and scrub words on restart", { tags: ["store.erase-private"] }, async () => {
  const base = await open(206);
  const original = await seedMulti(base);
  await base.save();
  const baseDisk = base.disk.fork();
  const baseLocal = base.local.fork();
  await base.close();

  const steps: { label: string; hook: (disk: Disk, local: Disk) => { snap: () => { disk: Disk; local: Disk } | undefined } }[] = [
    {
      label: "during redactOwn .part write",
      hook(disk, local) {
        let partWrites = 0;
        let hit: { disk: Disk; local: Disk } | undefined;
        disk.hook = (kind, file) => {
          if (!hit && kind === "write" && file.includes(".part") && file.startsWith("private/log/")) {
            partWrites++;
            if (partWrites < 2) return;
            disk.data.set(file, "{\"partial\":");
            hit = { disk: disk.fork(), local: local.fork() };
            throw new Error("CRASH_PART_WRITE");
          }
        };
        return { snap: () => hit };
      },
    },
    {
      label: "after new redacted file written, before old removed",
      hook(disk, local) {
        let hit: { disk: Disk; local: Disk } | undefined;
        disk.hook = (kind, file) => {
          if (!hit && kind === "remove" && file.startsWith("private/log/")) {
            hit = { disk: disk.fork(), local: local.fork() };
            throw new Error("CRASH_BEFORE_REMOVE");
          }
        };
        return { snap: () => hit };
      },
    },
    {
      label: "after old removed, before head.json saved",
      hook(disk, local) {
        let removedOld = false;
        let hit: { disk: Disk; local: Disk } | undefined;
        disk.hook = (kind, file) => {
          if (kind === "remove" && file.startsWith("private/log/")) removedOld = true;
        };
        local.hook = (kind, file) => {
          if (!hit && removedOld && kind === "write" && file.includes("head.json")) {
            hit = { disk: disk.fork(), local: local.fork() };
            throw new Error("CRASH_BEFORE_HEAD");
          }
        };
        return { snap: () => hit };
      },
    },
  ];

  for (const step of steps) {
    const disk = baseDisk.fork();
    const local = baseLocal.fork();
    let renewed = false;
    const d = await open(207, { disk, local });
    try {
      const watch = step.hook(disk, local);
      await assert.rejects(d.store.erase(planFor(d)), /CRASH_/);
      const crashed = watch.snap();
      assert.ok(crashed, "expected crash hook to fire for " + step.label);
      delete disk.hook;
      delete local.hook;
      await d.close();

      const recovered = await open(208, { disk: crashed!.disk, local: crashed!.local });
      try {
        assert.equal(recovered.store.log.copied, false, step.label + " must not mark device copied");
        assert.equal(recovered.store.log.unread.size, 0, step.label + " must have zero unread warnings");
        assert.equal(recovered.task(targetKey), undefined, step.label);
        assert.equal(recovered.task(siblingKey)?.title, siblingText, step.label);
        assert.equal(await recovered.store.archive.asOf(tasks, targetKey, original.act), undefined, step.label);
        assert.ok(!rawHas(recovered.disk, secret), step.label + " disk must be clean after restart");
        assert.ok(!rawHas(recovered.local, secret), step.label + " local must be clean after restart");
        assert.ok(![...recovered.disk.data.keys()].some(p => p.endsWith(".part")), step.label + " .part files must be cleaned");
        assert.equal(renewed, false);
      } finally {
        await recovered.close();
      }
    } finally {
      delete disk.hook;
      delete local.hook;
    }
  }
});

test("a verified local-only rewrite removes old plaintext before returning even on app storage", { tags: ["store.erase-private"] }, async () => {
  const local = new Disk();
  Object.defineProperty(local, "keeps", { value: "app" });
  const disk = new Disk();
  const clock = new Time();
  const pick = random(209);
  const host: Host = {
    disk, local, clock,
    hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    carrier: { kind: "obsidian-sync", most: 5_000_000, carries: () => ({ yes: true }), arrived: () => "yes", nudge() {} },
    privacy: { sharedSync: true, tell() {} },
  };
  const orbit = await Orbit.open(host, [], { workspace: { kind: "team", name: "Team" }, person: "ann" });
  await orbit.caughtUp();
  await orbit.store.load(tasks);
  const table = orbit.store.table(tasks);
  await orbit.store.commit({
    by: { person: "ann" }, op: "tasks.create", via: "window",
    do: [table.change(targetKey, { title: secret, status: "open" }, true), table.change(siblingKey, { title: siblingText, status: "open" }, true)],
  }, undefined, undefined, true);
  assert.ok([...local.data.keys()].some(p => p.startsWith("private/log/")));
  assert.ok(![...disk.data.keys()].some(p => p.startsWith("private/log/")));

  const done = await orbit.store.erase({
    scope: "private", by: { person: "ann" }, targets: [target],
    revisions: new Map([[tasks.id + "/" + targetKey, table.revision(targetKey)]]),
  });
  assert.equal(done.rewrittenFiles, 1);
  assert.equal(done.pendingRemovals, 0);
  assert.ok(!rawHas(local, secret), "unredacted local bytes must not wait for sync");
  assert.equal(orbit.store.lookUp.get(tasks, siblingKey)?.title, siblingText);
  await orbit.close();

  const local2 = local.fork();
  Object.defineProperty(local2, "keeps", { value: "app" });
  const orbit2 = await Orbit.open({ ...host, disk: disk.fork(), local: local2 }, [], { workspace: { kind: "team", name: "Team" }, person: "ann" });
  try {
    await orbit2.caughtUp();
    await orbit2.store.load(tasks);
    assert.ok(!rawHas(local2, secret), "old local bytes stay gone after restart");
    assert.equal(orbit2.store.lookUp.get(tasks, targetKey), undefined);
    assert.equal(orbit2.store.lookUp.get(tasks, siblingKey)?.title, siblingText);
  } finally {
    await orbit2.close();
  }
});

test("30-day offline device redacts its concurrent private edit on reconnect and preserves peer originals", { tags: ["store.erase-private", "store.erase-status"] }, async () => {
  const a = await open(210);
  const b = await open(211);
  try {
    await seedMulti(a);
    await b.receive(privateLogFiles(a));
    assert.equal(b.task(targetKey)?.title, secret);

    b.clock.advance(30 * 86_400_000);
    await b.edit(targetKey, { title: "OfflineSecretMonthEdit" });
    assert.ok(rawHas(b.disk, "OfflineSecretMonthEdit"));

    await a.store.erase(planFor(a));
    assert.ok(!rawHas(a.disk, secret));

    const bFilesBefore = privateLogFiles(b);
    await a.receive(bFilesBefore);
    assert.ok(a.disk.data.has(bFilesBefore.find(([p]) => p.includes("/" + b.id + "/"))![0]), "device A must never delete device B's own file");
    assert.equal(a.task(targetKey), undefined);
    const pendingBefore = await a.store.eraseStatus();
    assert.equal(pendingBefore.pendingDevices.length, 1);
    assert.equal(pendingBefore.pendingDevices[0]!.device, b.id);

    const aRemoved = [...b.disk.data.keys()].filter(p => p.startsWith("private/log/" + a.id + "/") && !a.disk.data.has(p));
    await b.receive(privateLogFiles(a), aRemoved);
    assert.equal(b.task(targetKey), undefined);
    assert.equal(b.task(siblingKey)?.title, siblingText);
    assert.ok(!rawHas(b.disk, "OfflineSecretMonthEdit"), "offline device must rewrite its own concurrent edit on reconnect");
    assert.ok(!rawHas(b.disk, secret));
    assert.ok(!rawHas(b.local, "OfflineSecretMonthEdit"));

    const bRemoved = [...a.disk.data.keys()].filter(p => p.startsWith("private/log/" + b.id + "/") && !b.disk.data.has(p));
    await a.receive(privateLogFiles(b).filter(([p]) => p.includes("/" + b.id + "/")), bRemoved);
    const pendingAfter = await a.store.eraseStatus();
    assert.equal(pendingAfter.pendingDevices.length, 0);
  } finally {
    await a.close();
    await b.close();
  }
});

test("restored own backup is auto-removed while restored peer backup stays hidden and flagged", { tags: ["store.erase-private", "store.erase-status"] }, async () => {
  const a = await open(212);
  const b = await open(213);
  try {
    await seedMulti(a);
    const oldOwn = privateLogFiles(a).find(([p]) => p.includes("/" + a.id + "/"))!;
    await b.receive(privateLogFiles(a));
    await b.edit(targetKey, { title: "PeerSecretEdit" });
    const oldPeer = privateLogFiles(b).find(([p]) => p.includes("/" + b.id + "/"))!;

    await a.store.erase(planFor(a));
    await b.receive(privateLogFiles(a));
    const newPeer = privateLogFiles(b).filter(([p]) => p.includes("/" + b.id + "/"));

    await a.receive([oldOwn]);
    assert.ok(!a.disk.data.has(oldOwn[0]), "restored own old file must be auto-removed once replacement is confirmed");
    assert.ok(!rawHas(a.disk, secret));

    await a.receive([...newPeer, oldPeer]);
    assert.equal(a.task(targetKey), undefined);
    assert.ok(a.disk.data.has(oldPeer[0]), "peer file must not be deleted by this device");
    const status = await a.store.eraseStatus();
    assert.equal(status.restoredBackupFiles, 1);
  } finally {
    await a.close();
    await b.close();
  }
});

test("remote unsigned forged erase act is rejected when host.keys is active", { tags: ["store.erase-private"] }, async () => {
  const pair = await newKeys();
  const vouched = (id: string, act: Act) => id === pair.id && act.by.person === "ann" ? { open: pair.open } : undefined;
  const d = await open(214, { keys: keysOf(pair, vouched) });
  try {
    await seedMulti(d);
    const change = d.store.table(tasks).change(targetKey, { $gone: true });
    const forgedErase = {
      v: 1, device: "remote-evil", via: "window", act: "cccccccccccc.1", at: "2026-01-02T00:00:00.000Z", n: 9,
      by: { person: d.person }, op: "store.erase", erase: [target], do: [change],
    };
    await d.receive([encode([forgedErase], "private/log/remote-evil/joined")]);
    assert.equal(d.store.isErased(tasks.id, targetKey), false);
    assert.equal(d.task(targetKey)?.title, secret);
  } finally {
    await d.close();
  }
});

test("private attachment cleanup removes exclusive files, keeps live-referenced files, and aborts on incomplete reachability", { tags: ["store.erase-private"] }, async () => {
  const notes = collection({
    id: "priv.notes",
    feature: "store.erase-private",
    key: { id: key("note") },
    fields: { title: text(100), file: maybe(privateFile()), files: list(privateFile(), 10), refs: each(privateFile(), 10) },
    shownAs: "title",
  });
  const mod: Module = {
    of: contract({ id: "priv", name: { en: "Priv", zh: "私密" }, what: { en: "Priv", zh: "私密" }, collections: [notes] }),
    load: async () => ({ default: () => ({}) }),
  };
  const disk = new Disk(), local = new Disk(), clock = new Time(), pick = random(215);
  const host: Host = {
    disk, local, clock, hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
  };
  const orbit = await Orbit.open(host, [mod], { workspace: { kind: "solo", name: "Solo" }, person: "ann" });
  try {
    await orbit.caughtUp();
    await orbit.store.load(notes);
    const exclusive = await orbit.store.putPrivateFile(new TextEncoder().encode("only-for-erased"));
    const shared = await orbit.store.putPrivateFile(new TextEncoder().encode("shared-with-live"));
    const table = orbit.store.table(notes);
    await orbit.store.commit({
      by: { person: "ann" }, via: "window", op: "priv.create",
      do: [
        table.change("note:erase", { title: secret, file: exclusive, files: [shared] }, true),
        table.change("note:keep", { title: siblingText, file: shared }, true),
      ],
    }, undefined, undefined, true);

    const done = await orbit.store.erase({
      scope: "private", by: { person: "ann" }, targets: [{ in: notes.id, id: "note:erase" }],
      revisions: new Map([[notes.id + "/note:erase", table.revision("note:erase")]]),
    });
    assert.equal(done.removedAttachments, 1);
    assert.equal(await orbit.store.getPrivateFile(exclusive), undefined);
    assert.ok(await orbit.store.getPrivateFile(shared));

    const blockedFile = await orbit.store.putPrivateFile(new TextEncoder().encode("keep-when-incomplete"));
    await orbit.store.commit({
      by: { person: "ann" }, via: "window", op: "priv.create",
      do: [table.change("note:incomplete", { title: "Secret2", file: blockedFile }, true)],
    }, undefined, undefined, true);
    disk.data.set("private/log/other/broken-1-1." + "0".repeat(20) + ".jsonl", "corrupt line\n");
    await orbit.store.look();
    assert.ok(orbit.store.log.unread.size >= 1);

    const incompleteDone = await orbit.store.erase({
      scope: "private", by: { person: "ann" }, targets: [{ in: notes.id, id: "note:incomplete" }],
      revisions: new Map([[notes.id + "/note:incomplete", table.revision("note:incomplete")]]),
    });
    assert.equal(incompleteDone.removedAttachments, 0, "incomplete private reachability must abort attachment removal");
    assert.ok(await orbit.store.getPrivateFile(blockedFile));
  } finally {
    await orbit.close();
  }
});

test("folder carrier removes old files only when proven unconfigured and sync.git is off, waiting on unknown or damaged device settings", { tags: ["store.erase-private", "store.erase-status"] }, async () => {
  const folderCarrier = (configured?: boolean | "unknown"): NonNullable<Host["carrier"]> => ({
    kind: "folder",
    ...(configured !== undefined && { configured }),
    most: 5_000_000,
    carries: () => ({ yes: true }),
    arrived: () => "not-yet",
    nudge() {},
  });

  const unknownHost = await open(220, { carrier: folderCarrier(undefined) });
  try {
    await seedMulti(unknownHost);
    const done = await unknownHost.store.erase(planFor(unknownHost));
    assert.equal(done.pendingRemovals, 1, "folder carrier without configured proof must wait");
    assert.ok(rawHas(unknownHost.disk, secret));
  } finally {
    await unknownHost.close();
  }

  const offHost = await open(221, { carrier: folderCarrier(false) });
  try {
    await seedMulti(offHost);
    const done = await offHost.store.erase(planFor(offHost));
    assert.equal(done.rewrittenFiles, 1);
    assert.equal(done.pendingRemovals, 0, "unconfigured folder carrier removes old file after verification");
    assert.ok(!rawHas(offHost.disk, secret));
    assert.equal(offHost.task(siblingKey)?.title, siblingText);
  } finally {
    await offHost.close();
  }

  const syncFlag = setting({
    id: "sync.git", feature: "sync.method-choice", type: flag(), normal: false, for: "device", level: "main", agent: "asks",
    name: { en: "Git sync", zh: "Git 同步" }, what: { en: "Git sync", zh: "Git 同步" },
  });
  const syncMod: Module = {
    of: contract({ id: "sync", name: { en: "Sync", zh: "同步" }, what: { en: "Sync", zh: "同步" }, settings: [syncFlag] }),
    load: async () => ({ default: () => ({}) }),
  };
  const recMod: Module = {
    of: contract({ id: "rec", name: { en: "Rec", zh: "记录" }, what: { en: "Rec", zh: "记录" }, collections: [tasks] }),
    load: async () => ({ default: () => ({}) }),
  };
  const disk = new Disk(), local = new Disk(), clock = new Time(), pick = random(222);
  const makeHost = (d: Disk, l: Disk): Host => ({
    disk: d, local: l, clock, hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    carrier: folderCarrier(false),
  });
  const withGitOn = await Orbit.open(makeHost(disk, local), [syncMod, recMod], { workspace: { kind: "solo", name: "Vault" }, person: "ann" });
  try {
    await withGitOn.caughtUp();
    await withGitOn.me.call(updateSettings, { for: "device", set: { "sync.git": true } });
    await withGitOn.store.load(tasks);
    const table = withGitOn.store.table(tasks);
    await withGitOn.store.commit({
      by: { person: "ann" }, via: "window", op: "tasks.create",
      do: [
        table.change(targetKey, { title: secret, status: "open" }, true),
        table.change(siblingKey, { title: siblingText, status: "open" }, true),
      ],
    }, undefined, undefined, true);
    const done = await withGitOn.store.erase({
      scope: "private", by: { person: "ann" }, targets: [target],
      revisions: new Map([[tasks.id + "/" + targetKey, table.revision(targetKey)]]),
    });
    assert.equal(done.pendingRemovals, 1, "sync.git=true must wait even with unconfigured folder carrier");
    assert.ok(rawHas(disk, secret));
  } finally {
    await withGitOn.close();
  }

  const damagedLocal = new Disk();
  damagedLocal.data.set("kernel/device.config.device-settings", "{broken json");
  const damagedDisk = new Disk();
  const damaged = await Orbit.open(makeHost(damagedDisk, damagedLocal), [syncMod, recMod], { workspace: { kind: "solo", name: "Vault" }, person: "ann" });
  try {
    await damaged.caughtUp();
    await damaged.store.load(tasks);
    const table = damaged.store.table(tasks);
    await damaged.store.commit({
      by: { person: "ann" }, via: "window", op: "tasks.create",
      do: [table.change(targetKey, { title: secret, status: "open" }, true)],
    }, undefined, undefined, true);
    const done = await damaged.store.erase({
      scope: "private", by: { person: "ann" }, targets: [target],
      revisions: new Map([[tasks.id + "/" + targetKey, table.revision(targetKey)]]),
    });
    assert.equal(done.pendingRemovals, 1, "damaged device settings cannot prove Git is off and must wait");
    assert.ok(rawHas(damagedDisk, secret));
  } finally {
    await damaged.close();
  }
});
