import { equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "../../kernel/store/adapter.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { Disk, hash, Time } from "../../kernel/store/disk.ts";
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
