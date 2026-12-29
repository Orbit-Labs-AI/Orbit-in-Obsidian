import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { decode } from "../../kernel/store/adapter.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { Disk } from "../../kernel/store/disk.ts";
import { team } from "./erase-team.ts";

test("A: a comment erased by a maintainer stays erased on a new device after the maintainer hands over", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), bob = await open("bob", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment("private phone number of a customer");
  await admin.handOver({ add: ["bob"] });
  await admin.receive(cy.files());
  await bob.receive([...cy.files(), ...admin.files()]);
  await bob.erase(id, comments.id);
  await admin.receive(bob.files());
  equal(admin.store.isErased(comments.id, id), true);
  const early = await open("early", { admin: "admin", disk: admin.disk.fork() });
  equal(early.store.table(comments).get(id), undefined, "before the handover");
  await admin.handOver({ remove: ["bob"] });
  equal(admin.store.isErased(comments.id, id), true);
  const late = await open("late", { admin: "admin", disk: admin.disk.fork() });
  equal(JSON.stringify(late.store.table(comments).get(id)?.said ?? null), "null", "after the handover");
});

test("B: siblings of an erased record are there on a new device after the maintainer hands over", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), bob = await open("bob", { admin: "admin" }), ann = await open("ann", { admin: "admin" });
  const id = await ann.create("words to go");
  await admin.handOver({ add: ["bob"] });
  await bob.receive([...ann.files(), ...admin.files()]);
  await bob.erase(id);
  await ann.receive([...bob.files(), ...admin.files()]);
  ok(!ann.files().some(([, text]) => text.includes("words to go")));
  await admin.receive([...ann.files(), ...bob.files()]);
  await admin.handOver({ remove: ["bob"] });
  await ann.receive(admin.files());
  equal(ann.title(id + "-sibling"), "still here");
  const late = await open("late", { admin: "admin", disk: ann.disk.fork() });
  equal(late.title(id + "-sibling"), "still here");
});

test("C: the author's own erase and her other tasks survive on a new device once her key is no longer alive", async t => {
  const open = team(t), ann = await open("ann");
  const id = await ann.create("words to go");
  await ann.store.commit({ by: { person: "ann" }, op: "tasks.edit", via: "window", do: [
    ann.store.table(tasks).change(id + "-sibling", { title: "still here, edited" })] });
  await ann.erase(id);
  equal(ann.title(id + "-sibling"), "still here, edited");
  const later = await team(t)("late", { disk: ann.disk.fork() });
  equal(later.title(id + "-sibling"), "still here, edited");
});

test("E: a crash right after the marker, and one after the new file, both end without the words", async t => {
  const open = team(t), disk = new Disk(), local = new Disk(), ann = await open("ann", { disk, local });
  const id = await ann.create("words to go"); await ann.store.saveNow();
  const d1 = disk.fork(), l1 = local.fork();
  await ann.erase(id);
  const files = ann.files(), marker = files.find(f => decode(f).some(a => a.erase))!, masked = files.find(f => decode(f).some(a => a.redacted))!;
  const d2 = d1.fork(), l2 = l1.fork();
  d1.data.set(...marker); d2.data.set(...marker); d2.data.set(...masked);
  for (const [d, l, why] of [[d1, l1, "marker only"], [d2, l2, "both files"]] as const) {
    const again = await open("ann", { disk: d, local: l });
    equal(again.title(id), undefined, why);
    equal(again.title(id + "-sibling"), "still here", why);
    equal(again.store.isErased(tasks.id, id), true, why);
    const left = [...d.data, ...l.data].filter(([, raw]) => raw.includes("words to go")).map(([n]) => n);
    equal(left.join(), "", why);
  }
});
test("F: a device that was offline during the erase and the handover follows it", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), bob = await open("bob", { admin: "admin" }), ann = await open("ann", { admin: "admin" }), dan = await open("dan", { admin: "admin" });
  const id = await ann.create("words to go"), [old, text] = ann.piece(id);
  await dan.receive(ann.files());
  await admin.handOver({ add: ["bob"] });
  await bob.receive([...ann.files(), ...admin.files()]);
  await bob.erase(id);
  await ann.receive([...bob.files(), ...admin.files()]);
  await admin.receive(bob.files()); await admin.handOver({ remove: ["bob"] });
  const fresh = [...new Map([...ann.files(), ...bob.files(), ...admin.files()])].filter(([n]) => n !== old);
  await dan.receive(fresh);
  const path = orbitFolder + old;
  const why = (await dan.guard.coming([{ path, gone: true, tracked: true, ignored: false, version: "old" }], new AbortController().signal,
    { removed: new Map([[path, text]]), kept: new Map([...dan.pieces()].filter(([n]) => n !== path)) })).get(path);
  equal(JSON.stringify([dan.title(id) ?? null, why ?? null]), "[null,null]");
});
