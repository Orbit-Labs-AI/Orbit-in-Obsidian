import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "../../kernel/store/adapter.ts";
import { accessModule } from "../../../src/contracts/access.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { eraseNow } from "../../../src/contracts/erase.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { guardGit, handOverMaintainers, keepErases, type GuardGit } from "../../../src/contracts/guard-team.ts";
import { identityModule, identityReads, removeDevice, trustDevice, type IdentityReads } from "../../../src/contracts/identity.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { Orbit, contract, implement, offer, type Module } from "../../../src/kernel/index.ts";
import { device as thisDeviceOf, logKeys } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { Disk, hash, random, Time, type File } from "../../kernel/store/disk.ts";
import { team } from "./erase-team.ts";

test("the author's shared erase wins on a peer and a cold rebuild; an unsigned twin or marker cannot replace a signed act", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), author = await open("ann"), peer = await open("bob");
  const id = await author.create("shared words"), whole = author.piece(id);
  await peer.receive([whole]);
  equal(peer.title(id), "shared words");
  equal((await author.preview(id)).scope, "shared");
  await author.erase(id);
  equal(author.title(id), undefined);
  const masked = author.piece(id), marker = author.files().find(f => decode(f).some(a => a.erase))!;
  ok(decode(masked)[0]?.redacted);
  const signed = decode(marker)[0]!;
  const falseClaim = JSON.stringify({ ...signed, by: { person: "bob" }, device: peer.store.device }) + "\n";
  const raw = falseClaim + JSON.stringify({ seal: peer.keys.id, of: 1, sum: hash(falseClaim).slice(0, 20),
    sig: await peer.keys.sign("orbit/log/1\n" + falseClaim) }) + "\n";
  await peer.receive([["log/" + peer.store.device + "/joined." + hash(raw).slice(0, 20) + ".jsonl", raw]]);
  equal(peer.title(id), "shared words");
  const forged = [masked, marker].map(file => encode(decode(file), "log/" + author.store.device + "/joined"));
  const missingErase = decode(marker).map(({ erase, ...rest }) => rest);
  await peer.receive([encode(missingErase, "log/" + author.store.device + "/joined")]);
  equal(peer.title(id), "shared words");
  await peer.receive(forged);
  equal(peer.title(id), "shared words");
  const restored = await open("cy");
  await restored.receive([...forged, whole]);
  equal(restored.title(id), "shared words");
  await peer.receive([masked, marker]);
  equal(peer.title(id), undefined);
  equal((await peer.store.log.find(decode(whole)[0]!.act))?.words, undefined);
  equal(peer.title(id + "-sibling"), "still here");
  const delayed = await open("eve");
  await delayed.receive([marker]);
  equal(delayed.store.isErased("task.tasks", id), false);
  await delayed.receive([masked]);
  ok(delayed.store.isErased("task.tasks", id));
  equal(delayed.title(id + "-sibling"), "still here");
  const cold = await open("dee", { disk: author.disk.fork() });
  ok(cold.store.isErased("task.tasks", id));
  equal(cold.title(id + "-sibling"), "still here");
  await cold.receive([whole]);
  equal(cold.title(id), undefined);
});

test("a shared task requires its author or a verified maintainer, on both press and replay", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), author = await open("ann", { admin: "bob" }), admin = await open("bob", { admin: "bob" });
  const other = await open("cy", { admin: "bob" }), unknown = await open("dee");
  const id = await author.create("belongs to Ann");
  for (const device of [admin, other, unknown]) await device.receive(author.files());
  for (const device of [other, unknown]) {
    await rejects(device.preview(id), { code: "not-allowed" });
    await rejects(device.erase(id), { code: "not-allowed" });
  }
  equal((await admin.preview(id)).scope, "shared");
  await admin.erase(id);
  await author.receive(admin.files());
  equal(author.title(id), undefined);
  ok(!author.piece(id)[1].includes("belongs to Ann"));
  await unknown.receive(admin.files());
  equal(unknown.title(id), "belongs to Ann");
  const comment = await author.comment("a shared reply");
  await admin.receive(author.files());
  ok(admin.store.table(comments).get(comment));
  await admin.erase(comment, comments.id);
  await author.receive(admin.files());
  equal(author.store.table(comments).fate(comment), "erased");
  equal(author.files().some(([, body]) => body.includes("a shared reply")), false);
});

test("a demoted maintainer cannot erase another person's shared record by backdating act.at", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), clock = new Time();
  clock.date = Date.UTC(2026, 0, 1);
  const admin = await open("admin", { admin: "admin", clock });
  const ann = await open("ann", { admin: "admin", clock });
  const mallory = await open("mallory", { admin: "admin", clock });
  const peer = await open("peer", { admin: "admin", clock });
  await admin.handOver({ add: ["mallory"] });
  const promotedFiles = admin.files();
  await peer.receive(promotedFiles);
  clock.date = Date.UTC(2026, 0, 2);
  await admin.handOver({ remove: ["mallory"] });
  const demotedFiles = admin.files();
  for (const device of [ann, mallory]) await device.receive(demotedFiles);
  clock.date = Date.UTC(2026, 5, 1);
  const id = await ann.create("secret roadmap created after demotion");
  for (const device of [admin, mallory, peer]) await device.receive(ann.files());
  await rejects(mallory.erase(id), { code: "not-allowed" });
  const change = mallory.store.table(tasks).change(id, { $gone: true });
  const backdated = {
    v: 1, act: "mmmmmmmmmmmm.1", n: 99, at: "2026-01-01T12:00:00.000Z", device: mallory.store.device,
    by: { person: "mallory" }, via: "window", op: "store.erase", erase: [{ in: tasks.id, id }], do: [change],
  };
  const line = JSON.stringify(backdated) + "\n";
  const raw = line + JSON.stringify({
    seal: mallory.keys.id, of: 1, sum: hash(line).slice(0, 20), sig: await mallory.keys.sign("orbit/log/1\n" + line),
  }) + "\n";
  const forgedFile: [string, string] = ["log/" + mallory.store.device + "/mmmmmmmmmmmm-1-1." + hash(raw).slice(0, 20) + ".jsonl", raw];
  await ann.receive([forgedFile]);
  await admin.receive([forgedFile]);
  await peer.receive([forgedFile, ...demotedFiles]);
  equal(ann.store.isErased(tasks.id, id), false);
  equal(admin.store.isErased(tasks.id, id), false);
  equal(peer.store.isErased(tasks.id, id), false);
  equal(ann.title(id), "secret roadmap created after demotion");
  ok(ann.piece(id)[1].includes("secret roadmap created after demotion"));
  const cold = await open("cold", { admin: "admin", disk: ann.disk.fork(), clock });
  equal(cold.store.isErased(tasks.id, id), false);
  equal(cold.title(id), "secret roadmap created after demotion");
});

test("warm restart preserves pending shared erase markers and redacted acts arriving out of order", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), ann = await open("ann");
  const id = await ann.create("restart drop test"), orig = ann.piece(id);
  await ann.erase(id);
  const redacted = ann.piece(id), marker = ann.files().find(f => decode(f).some(a => a.erase))!;
  const diskA = new Disk(), localA = new Disk();
  const bobA = await open("bob", { disk: diskA, local: localA });
  await bobA.receive([marker]);
  equal(bobA.store.isErased(tasks.id, id), false);
  await bobA.store.saveNow();
  await bobA.orbit.close();
  const bobA2 = await open("bob", { disk: diskA, local: localA });
  await bobA2.receive([orig]);
  equal(bobA2.store.isErased(tasks.id, id), true);
  equal(bobA2.title(id), undefined);
  equal(bobA2.title(id + "-sibling"), "still here");
  const diskB = new Disk(), localB = new Disk();
  const bobB = await open("bob", { disk: diskB, local: localB });
  await bobB.receive([redacted]);
  await bobB.store.saveNow();
  await bobB.orbit.close();
  const bobB2 = await open("bob", { disk: diskB, local: localB });
  await bobB2.receive([marker]);
  equal(bobB2.store.isErased(tasks.id, id), true);
  equal(bobB2.title(id), undefined);
  equal(bobB2.title(id + "-sibling"), "still here");
});

test("concurrent authorized shared erases preserve peer siblings and pass transfer guard in both directions", { tags: ["store.erase-shared", "guard.mass-deletion"] }, async t => {
  const open = team(t);
  const annDisk = new Disk(), annLocal = new Disk();
  const ann = await open("ann", { admin: "bob", disk: annDisk, local: annLocal });
  const bob = await open("bob", { admin: "bob" });
  const id = await ann.create("shared race"), annOrig = ann.piece(id);
  await bob.receive(ann.files());
  const fields = { status: "todo", priority: "none", rank: "", archived: false };
  await bob.store.commit({ by: { person: "bob" }, op: "tasks.edit", via: "window", do: [
    bob.store.table(tasks).change(id, { title: "bob edited" }),
    bob.store.table(tasks).change("task:bob-keep", { title: "bob keeps this", ...fields }, true),
  ] });
  const bobOrig = bob.piece("task:bob-keep");
  await ann.erase(id);
  await bob.erase(id);
  const bobAfter = bob.files().filter(([p]) => p !== bobOrig[0] && p !== annOrig[0]);
  const annAfter = ann.files().filter(([p]) => p !== annOrig[0]);
  await ann.receive(bobAfter);
  equal(ann.store.isErased(tasks.id, id), true);
  equal(ann.title(id), undefined);
  equal(ann.title(id + "-sibling"), "still here");
  equal(ann.title("task:bob-keep"), "bob keeps this");
  const signal = new AbortController().signal;
  const bobRemovedPath = orbitFolder + bobOrig[0];
  equal((await ann.guard.coming(
    [{ path: bobRemovedPath, gone: true, tracked: true, ignored: false, version: "old" }],
    signal,
    { removed: new Map([[bobRemovedPath, bobOrig[1]]]), kept: ann.pieces() },
  )).size, 0);
  await bob.receive(annAfter);
  equal(bob.title(id), undefined);
  equal(bob.title(id + "-sibling"), "still here");
  equal(bob.title("task:bob-keep"), "bob keeps this");
  const annRemovedPath = orbitFolder + annOrig[0];
  equal((await bob.guard.coming(
    [{ path: annRemovedPath, gone: true, tracked: true, ignored: false, version: "old" }],
    signal,
    { removed: new Map([[annRemovedPath, annOrig[1]]]), kept: bob.pieces() },
  )).size, 0);
  await ann.store.saveNow();
  await ann.orbit.close();
  const annWarm = await open("ann", { admin: "bob", disk: annDisk, local: annLocal });
  equal(annWarm.title("task:bob-keep"), "bob keeps this");
  equal((await annWarm.guard.coming(
    [{ path: bobRemovedPath, gone: true, tracked: true, ignored: false, version: "old" }],
    signal,
    { removed: new Map([[bobRemovedPath, bobOrig[1]]]), kept: annWarm.pieces() },
  )).size, 0);
  const coldDisk = new Disk();
  for (const [p, raw] of [...annAfter, ...bobAfter]) coldDisk.data.set(p, raw);
  const cold = await open("cy", { admin: "bob", disk: coldDisk });
  equal(cold.store.isErased(tasks.id, id), true);
  equal(cold.title(id), undefined);
  equal(cold.title(id + "-sibling"), "still here");
  equal(cold.title("task:bob-keep"), "bob keeps this");
});

test("a Git-promoted maintainer with handover terms can erase a shared record on peers and cold rebuilds", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t);
  const terms = [{ commit: "b".repeat(40), roles: { bob: false } }];
  const ann = await open("ann", { maintainers: ["ann", "bob"], terms });
  const bob = await open("bob", { maintainers: ["ann", "bob"], terms });
  const id = await ann.create("git promoted maintainer test");
  await bob.receive(ann.files());
  await bob.erase(id);
  equal(bob.store.isErased(tasks.id, id), true);
  await ann.receive(bob.files());
  equal(ann.store.isErased(tasks.id, id), true);
  equal(ann.title(id), undefined);
  ok(!ann.piece(id)[1].includes("git promoted maintainer test"));
  const cold = await open("cy", { disk: ann.disk.fork(), maintainers: ["ann", "bob"], terms });
  equal(cold.store.isErased(tasks.id, id), true);
  equal(cold.title(id), undefined);
});

test("private and shared erasures stay isolated even when record IDs collide", { tags: ["store.erase-shared", "store.erase-private"] }, async t => {
  const open = team(t);
  const bob = await open("bob");
  await bob.create("bob shared", "task:collide");
  await bob.erase("task:collide");
  const ann1 = await open("ann");
  await ann1.createPrivate("ANN PRIVATE SECRET", "task:collide");
  const ann2Disk = new Disk(), ann2Local = new Disk();
  const ann2 = await open("ann", { disk: ann2Disk, local: ann2Local });
  await ann2.receive(bob.files());
  await ann2.receivePrivate(ann1.privateFiles());
  equal(ann2.title("task:collide"), "ANN PRIVATE SECRET");
  equal(ann2.store.table(tasks).fate("task:collide"), "here");
  equal(ann2.store.table(tasks).get("task:collide")?.$.private, true);
  await ann2.store.redactOwn();
  ok(ann2.privateFiles().some(([, body]) => body.includes("ANN PRIVATE SECRET")));
  await ann2.store.saveNow();
  await ann2.orbit.close();
  const ann2Warm = await open("ann", { disk: ann2Disk, local: ann2Local });
  equal(ann2Warm.title("task:collide"), "ANN PRIVATE SECRET");
  equal(ann2Warm.store.table(tasks).fate("task:collide"), "here");
  const ann5bDisk = new Disk(), ann5bLocal = new Disk();
  const ann5b = await open("ann", { disk: ann5bDisk, local: ann5bLocal });
  await ann5b.createPrivate("ann private secret", "task:p1");
  await ann5b.erase("task:p1", tasks.id, "private");
  equal(ann5b.title("task:p1"), undefined);
  await bob.create("bob shared task", "task:p1");
  await ann5b.receive(bob.files());
  equal(ann5b.title("task:p1"), "bob shared task");
  equal(ann5b.store.table(tasks).fate("task:p1"), "here");
  equal(ann5b.store.table(tasks).get("task:p1")?.$.private, false);
  await ann5b.store.saveNow();
  await ann5b.orbit.close();
  const ann5bWarm = await open("ann", { disk: ann5bDisk, local: ann5bLocal });
  equal(ann5bWarm.title("task:p1"), "bob shared task");
  equal(ann5bWarm.store.table(tasks).fate("task:p1"), "here");
  equal(ann5bWarm.store.table(tasks).get("task:p1")?.$.private, false);
});

test("handover attestation survives warm restart and multi-hop handover while rejecting forged handovers and altered marker digests", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), adminDisk = new Disk(), adminLocal = new Disk();
  const admin = await open("admin", { admin: "admin", disk: adminDisk, local: adminLocal });
  const bob = await open("bob", { admin: "admin" }), carol = await open("carol", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment("must stay erased");
  const keepId = await cy.create("must not be erased", "task:keep");
  await admin.handOver({ add: ["bob", "carol"] });
  await admin.receive(cy.files());
  await bob.receive([...cy.files(), ...admin.files()]);
  await bob.erase(id, comments.id);
  const bobMarker = decode(bob.files().find(f => decode(f).some(a => a.erase))!)[0]!;
  await admin.receive(bob.files());
  await admin.store.saveNow();
  await admin.orbit.close();
  const admin2 = await open("admin", { admin: "admin", disk: adminDisk, local: adminLocal });
  await admin2.handOver({ remove: ["bob"] });
  await carol.receive([...cy.files(), ...bob.files(), ...admin2.files()]);
  equal(carol.store.isErased(comments.id, id), true);
  await admin2.handOver({ successor: "carol" });
  await carol.receive(admin2.files());
  await carol.handOver({ remove: ["admin"] });
  const forgedErase = {
    v: 1, act: "ffffffffffff.1", n: 99, at: "2026-01-01T12:00:00.000Z", device: bob.store.device,
    by: { person: "bob" }, via: "window", op: "store.erase", erase: [{ in: tasks.id, id: keepId }],
    do: [bob.store.table(tasks).change(keepId, { $gone: true })],
  };
  const alteredMarker = {
    ...bobMarker, erase: [{ in: tasks.id, id: keepId }],
    do: [bob.store.table(tasks).change(keepId, { $gone: true })],
  };
  const signAct = async (who: typeof bob, act: unknown, name: string): Promise<[string, string]> => {
    const line = JSON.stringify(act) + "\n";
    const raw = line + JSON.stringify({
      seal: who.keys.id, of: 1, sum: hash(line).slice(0, 20), sig: await who.keys.sign("orbit/log/1\n" + line),
    }) + "\n";
    return ["log/" + who.store.device + "/" + name + "." + hash(raw).slice(0, 20) + ".jsonl", raw];
  };
  const forgedHandover = {
    v: 1, act: "ffffffffffff.2", n: 100, at: "2026-01-01T12:00:01.000Z", device: bob.store.device,
    by: { person: "bob" }, via: "window", op: "guard.hand-over-maintainers",
    do: [{
      in: "guard.maintainers", id: "roster:team", seen: [],
      set: {
        "terms/forged": {
          at: "2026-01-01T12:00:01.000Z", before: ["admin", "bob"], after: ["carol"],
          erased: [{ act: forgedErase.act, sum: hash(JSON.stringify(forgedErase)) }],
        },
      },
    }],
  };
  const forgedFiles = [
    await signAct(bob, forgedErase, "ffffffffffff-1-1"),
    await signAct(bob, forgedHandover, "ffffffffffff-2-2"),
    await signAct(bob, alteredMarker, "altered-1-1"),
  ];
  const late = await open("late", { admin: "admin", disk: carol.disk.fork() });
  await late.receive(forgedFiles);
  equal(late.store.isErased(comments.id, id), true);
  equal(late.store.table(comments).get(id), undefined);
  equal(late.store.isErased(tasks.id, keepId), false);
  equal(late.title(keepId), "must not be erased");
});

test("an unauthorized redacted act keeps siblings visible while a later whole copy still wins across edits, restarts, and cold rebuilds", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), ann = await open("ann");
  const id = await ann.create("whole original words"), whole = ann.piece(id);
  await ann.store.commit({ by: { person: "ann" }, op: "tasks.edit", via: "window", do: [
    ann.store.table(tasks).change(id, { status: "done" }),
  ] });
  const editFile = ann.files().find(f => decode(f).some(a => a.op === "tasks.edit"))!;
  await ann.erase(id);
  const masked = ann.piece(id);
  const forged = encode(decode(masked), "log/" + ann.store.device + "/joined");
  const disk = new Disk(), local = new Disk();
  const peer = await open("bob", { disk, local });
  await peer.receive([forged]);
  equal(peer.title(id + "-sibling"), "still here");
  equal(peer.title(id), undefined);
  await peer.receive([editFile]);
  await peer.store.saveNow();
  await peer.orbit.close();
  const warm = await open("bob", { disk, local });
  equal(warm.title(id + "-sibling"), "still here");
  await warm.receive([whole]);
  equal(warm.title(id), "whole original words");
  equal(warm.store.table(tasks).get(id)?.status, "done");
  equal(warm.title(id + "-sibling"), "still here");
  const cold = await open("cy", { disk: warm.disk.fork() });
  equal(cold.title(id), "whole original words");
  equal(cold.store.table(tasks).get(id)?.status, "done");
  equal(cold.title(id + "-sibling"), "still here");
});

test("administrator leave keeps self while accepted erases exist until successor removes them, and still leaves in one step without erases", { tags: ["store.erase-shared", "guard.hand-over-maintainers"] }, async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), carol = await open("carol", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment("kept across two-step leave");
  await admin.receive(cy.files());
  await admin.erase(id, comments.id);
  const first = await admin.handOver({ add: ["carol"], remove: ["admin"], successor: "carol" });
  deepEqual(first.out.maintainers, ["admin", "carol"]);
  equal(first.out.keptAdministrator, true);
  await carol.receive([...cy.files(), ...admin.files()]);
  equal(carol.store.isErased(comments.id, id), true);
  const second = await carol.handOver({ remove: ["admin"] });
  deepEqual(second.out.maintainers, ["carol"]);
  equal(second.out.keptAdministrator, undefined);
  const late = await open("late", { admin: "admin", disk: carol.disk.fork() });
  equal(late.store.table(comments).get(id), undefined);
  equal(late.store.isErased(comments.id, id), true);

  const openClean = team(t), soloAdmin = await openClean("admin", { admin: "admin" });
  const single = await soloAdmin.handOver({ add: ["carol"], remove: ["admin"], successor: "carol" });
  deepEqual(single.out.maintainers, ["carol"]);
  equal(single.out.keptAdministrator, undefined);
});

test("real identity device removal automatically re-attests accepted erases for cases L, M, and N while refusing post-removal erases, offline-removed maintainers, and agents", { tags: ["store.erase-shared", "guard.hand-over-maintainers", "identity.remove-device"] }, async t => {
  const records = contract({
    id: "records", collections: [tasks, comments],
    name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
  });
  const modules: Module[] = [
    { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: records, load: async () => ({ default: implement(records, () => ({})) }) },
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  ];
  let seed = 0;
  const openReal = async (person: string, name: string, disk = new Disk()) => {
    const local = new Disk(), clock = new Time(), secrets = projection(), pick = random(++seed * 97);
    const host = await thisDeviceOf(secrets, async () => {});
    const git: GuardGit = {
      replayMaintainers: async () => ({ verified: true, genesis: "a".repeat(40), maintainers: ["admin"], diverged: false, terms: [] }),
      signerStatus: async () => { throw new Error("unused"); },
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    };
    const keys = logKeys(host, person);
    ok(keys);
    const orbit = await Orbit.open({
      disk, local, clock, device: { id: host.id }, keys,
      hash: async s => hash(s), privacy: { tell: () => {} },
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    }, modules, {
      workspace: { kind: "team", name: "RealTeam" }, person,
      services: [...deviceServices(host, { name, form: "computer", called: person }), offer(guardGit, git)],
    });
    const roleStop = new AbortController();
    attachRole(orbit, roleStop.signal);
    t.after(async () => { roleStop.abort(); await orbit.close(); });
    let identity!: IdentityReads;
    orbit.me.items(identityReads, ([item]) => { if (item?.code) identity = item.code; });
    await orbit.caughtUp();
    await orbit.part("access").start();
    await orbit.part("identity").start();
    await orbit.part("guard").start();
    await orbit.part("store").start();
    await orbit.still();
    await orbit.store.load(comments);
    const files = (): File[] => [...disk.data].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl"));
    const rest = async () => {
      for (let i = 0; i < 6; i++) {
        await orbit.still();
        await new Promise(resolve => setImmediate(resolve));
      }
    };
    await rest();
    return {
      person, host, orbit, disk, store: orbit.store, identity: () => identity, files, rest,
      receive: async (batch: readonly File[]) => {
        for (const [n, raw] of batch) disk.data.set(n, raw);
        disk.notify();
        await rest();
      },
      trust: async (other: { person: string; host: { key: string | null } }) => {
        await orbit.me.call(trustDevice, { key: other.host.key!, ...(other.person !== person ? { person: other.person } : {}) }, { press: orbit.press() });
        await rest();
      },
      remove: async (key: string) => {
        await orbit.me.call(removeDevice, { key }, { press: orbit.press() });
        await rest();
      },
      comment: async (text: string, id: string) => {
        await orbit.store.commit({ by: { person }, op: "comment.create", via: "window", do: [
          orbit.store.table(comments).change(id, { said: { text, names: [] } }, true),
        ] });
        await rest();
      },
      erase: async (id: string) => {
        await orbit.me.call(eraseNow, {
          scope: "shared", targets: [{ of: comments.id, key: id, revision: orbit.store.table(comments).revision(id) }],
        }, { press: orbit.press(), key: "erase-real-" + id });
        await rest();
      },
      handOver: async (input: { add?: string[]; remove?: string[]; successor?: string }) => {
        await orbit.me.call(handOverMaintainers, input, { press: orbit.press() });
        await rest();
      },
    };
  };
  const syncAll = async (...peers: Awaited<ReturnType<typeof openReal>>[]) => {
    for (let round = 0; round < 2; round++) {
      const all = new Map<string, string>();
      for (const p of peers) for (const [n, raw] of p.files()) all.set(n, raw);
      const batch = [...all] as File[];
      for (const p of peers) await p.receive(batch);
    }
  };

  const admin1 = await openReal("admin", "Admin-1");
  const admin2 = await openReal("admin", "Admin-2");
  const bob1 = await openReal("bob", "Bob-1");
  const bob2 = await openReal("bob", "Bob-2");
  const cyLaptop = await openReal("cy", "Cy-Laptop");
  const cyPhone = await openReal("cy", "Cy-Phone");
  const all = [admin1, admin2, bob1, bob2, cyLaptop, cyPhone];
  await syncAll(...all);
  for (const a of all) for (const b of all) if (a !== b) await a.trust(b);
  await syncAll(...all);

  await admin1.handOver({ add: ["bob"] });
  await syncAll(...all);

  await cyLaptop.comment("secret L from bob1", "comment:L");
  await cyLaptop.comment("secret M from cyLaptop", "comment:M");
  await cyLaptop.comment("secret N across handover", "comment:N");
  await cyLaptop.comment("must stay after bob1 removed", "comment:after");
  await syncAll(...all);

  await bob1.erase("comment:L");
  await cyPhone.erase("comment:M");
  await syncAll(...all);
  equal(bob2.store.isErased(comments.id, "comment:L"), true);
  equal(admin1.store.isErased(comments.id, "comment:M"), true);

  await bob2.remove(bob1.host.key!);
  await cyPhone.remove(cyLaptop.host.key!);
  await syncAll(admin1, admin2, bob2, cyPhone);
  ok(bob2.files().some(f => decode(f).some(a => a.op === keepErases.id && a.by.person === "bob")));

  await bob2.erase("comment:N");
  await syncAll(admin1, admin2, bob2, cyPhone);
  await admin1.handOver({ remove: ["bob"] });
  await syncAll(admin1, admin2, bob2, cyPhone);
  await admin2.remove(admin1.host.key!);
  await syncAll(admin2, bob2, cyPhone);
  ok(admin2.files().some(f => decode(f).some(a => a.op === keepErases.id && a.by.person === "admin")));

  await bob1.erase("comment:after");
  await admin2.receive(bob1.files());
  await bob2.receive(bob1.files());
  equal(admin2.store.isErased(comments.id, "comment:after"), false);
  equal(bob2.store.isErased(comments.id, "comment:after"), false);

  const agent = admin2.orbit.as({ person: "admin", agent: { id: "alphaino" } }, "agent");
  await rejects(async () => { await agent.call(keepErases, {}); });

  const lateDisk = admin2.disk.fork();
  for (const [n, raw] of [...cyLaptop.files(), ...bob1.files(), ...cyPhone.files(), ...bob2.files(), ...admin2.files()]) {
    if (!lateDisk.data.has(n)) lateDisk.data.set(n, raw);
  }
  const late = await openReal("late", "Late", lateDisk);
  await late.trust(admin2);
  await late.trust(bob2);
  await late.trust(cyPhone);
  equal(late.identity().vouches(bob1.host.key!, bob1.host.id, "bob"), false);
  equal(late.identity().vouches(cyLaptop.host.key!, cyLaptop.host.id, "cy"), false);
  equal(late.identity().vouches(admin1.host.key!, admin1.host.id, "admin"), false);
  equal(late.store.table(comments).get("comment:L"), undefined);
  equal(late.store.table(comments).get("comment:M"), undefined);
  equal(late.store.table(comments).get("comment:N"), undefined);
  equal(late.store.table(comments).get("comment:after")?.said.text, "must stay after bob1 removed");

  const a1 = await openReal("admin", "P-Admin-1");
  const a2 = await openReal("admin", "P-Admin-2");
  const b1 = await openReal("bob", "P-Bob-1");
  const c1 = await openReal("carol", "P-Carol-1");
  const y1 = await openReal("cy", "P-Cy-1");
  const group = [a1, a2, b1, c1, y1];
  await syncAll(...group);
  for (const x of group) for (const y of group) if (x !== y) await x.trust(y);
  await syncAll(...group);

  await a1.handOver({ add: ["bob", "carol"] });
  await y1.comment("protected words from cy", "comment:P-bob");
  await y1.comment("authorized erase before key loss", "comment:P-key");
  await syncAll(...group);

  await a1.erase("comment:P-key");
  await syncAll(a1, a2, c1, y1);
  await a1.handOver({ remove: ["bob"] });
  await b1.erase("comment:P-bob");
  await c1.receive(b1.files());
  equal(c1.store.isErased(comments.id, "comment:P-bob"), true);
  await c1.receive(a1.files());
  equal(c1.files().some(f => decode(f).some(a => a.op === keepErases.id)), false);

  await c1.remove(a1.host.key!);
  await c1.remove(b1.host.key!);
  const keepActs = c1.files().flatMap(f => decode(f)).filter(a => a.op === keepErases.id);
  ok(keepActs.length > 0);
  const bobEraseAct = b1.files().flatMap(f => decode(f)).find(a => a.erase && a.do.some(c => c.id === "comment:P-bob"))!.act;
  ok(!keepActs.some(a => JSON.stringify(a).includes(bobEraseAct)));

  const latePDisk = c1.disk.fork();
  for (const [n, raw] of [...a1.files(), ...a2.files(), ...b1.files(), ...y1.files()]) {
    if (!latePDisk.data.has(n)) latePDisk.data.set(n, raw);
  }
  const lateP = await openReal("late", "P-Late", latePDisk);
  await lateP.trust(a2);
  await lateP.trust(c1);
  await lateP.trust(y1);
  equal(lateP.store.table(comments).get("comment:P-key"), undefined);
  equal(lateP.store.table(comments).get("comment:P-bob")?.said.text, "protected words from cy");
});
