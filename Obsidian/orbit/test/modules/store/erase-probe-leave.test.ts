import { equal } from "node:assert/strict";
import { test } from "node:test";
import { comments } from "../../../src/contracts/comment.ts";
import { team } from "./erase-team.ts";

const words = "private phone number of a customer";

test("G: an erase by the administrator holds on a new device after he names a successor and leaves in one handover", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment(words);
  await admin.receive(cy.files());
  await admin.erase(id, comments.id);
  const early = await open("early", { admin: "admin", disk: admin.disk.fork() });
  equal(early.store.table(comments).get(id), undefined, "before the handover");
  await admin.handOver({ add: ["carol"], remove: ["admin"], successor: "carol" });
  const late = await open("late", { admin: "admin", disk: admin.disk.fork() });
  equal(JSON.stringify(late.store.table(comments).get(id)?.said ?? null), "null", "after the handover");
});

test("H: an erase named when its maintainer left still holds after the administrator who named it leaves in his own handover", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), bob = await open("bob", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment(words);
  await admin.handOver({ add: ["bob", "carol"] });
  await admin.receive(cy.files());
  await bob.receive([...cy.files(), ...admin.files()]);
  await bob.erase(id, comments.id);
  await admin.receive(bob.files());
  await admin.handOver({ remove: ["bob"] });
  const early = await open("early", { admin: "admin", disk: admin.disk.fork() });
  equal(early.store.table(comments).get(id), undefined, "while the administrator stays");
  await admin.handOver({ remove: ["admin"], successor: "carol" });
  const late = await open("late", { admin: "admin", disk: admin.disk.fork() });
  equal(JSON.stringify(late.store.table(comments).get(id)?.said ?? null), "null", "after he left");
});

test("I: the author's own device, back after such a handover, still clears its file", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment(words);
  await admin.receive(cy.files());
  await admin.erase(id, comments.id);
  await admin.handOver({ add: ["carol"], remove: ["admin"], successor: "carol" });
  await cy.receive(admin.files());
  equal(JSON.stringify([cy.store.table(comments).get(id)?.said ?? null, cy.files().some(([, raw]) => raw.includes(words))]), "[null,false]");
});

test("L: an erase by a maintainer holds on a new device once the key of the computer he used is gone", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), bob = await open("bob", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment(words);
  await admin.handOver({ add: ["bob"] });
  await bob.receive([...cy.files(), ...admin.files()]);
  await bob.erase(id, comments.id);
  await admin.receive([...cy.files(), ...bob.files()]);
  equal(admin.store.isErased(comments.id, id), true);
  const early = await open("early", { admin: "admin", disk: admin.disk.fork() });
  equal(early.store.table(comments).get(id), undefined, "while the key counts");
  await admin.revoke("bob");
  const late = await open("late", { admin: "admin", disk: admin.disk.fork(), distrusts: ["bob"] });
  equal(JSON.stringify(late.store.table(comments).get(id)?.said ?? null), "null", "once the key is gone");
});

test("control for G: the next handover of the successor brings the erase back into force", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), carol = await open("carol", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment(words);
  await admin.receive(cy.files());
  await admin.erase(id, comments.id);
  await carol.receive([...cy.files(), ...admin.files()]);
  equal(carol.store.isErased(comments.id, id), true);
  await admin.handOver({ add: ["carol"], remove: ["admin"], successor: "carol" });
  await carol.receive(admin.files());
  await carol.handOver({ add: ["dan"] });
  const late = await open("late", { admin: "admin", disk: carol.disk.fork() });
  equal(late.store.table(comments).get(id), undefined);
});

test("M: an author's erase from her phone holds on a new device once the key of the lost computer that wrote the words is gone", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), laptop = await open("cy", { admin: "admin" }), phone = await open("cy", { admin: "admin" });
  const id = await laptop.comment(words);
  await phone.receive(laptop.files());
  await phone.erase(id, comments.id);
  await admin.receive([...laptop.files(), ...phone.files()]);
  const early = await open("early", { admin: "admin", disk: admin.disk.fork() });
  equal(early.store.table(comments).get(id), undefined, "while both keys count");
  await admin.revoke(laptop.store.device);
  const late = await open("late", { admin: "admin", disk: admin.disk.fork(), distrusts: [laptop.store.device] });
  equal(JSON.stringify(late.store.table(comments).get(id)?.said ?? null), "null", "once the computer's key is gone");
});

test("N: an erase listed in a handover holds on a new device once the key that signed that handover is gone", async t => {
  const open = team(t), admin = await open("admin", { admin: "admin" }), admin2 = await open("admin", { admin: "admin" }), bob = await open("bob", { admin: "admin" }), cy = await open("cy", { admin: "admin" });
  const id = await cy.comment(words);
  await admin.handOver({ add: ["bob"] });
  await bob.receive([...cy.files(), ...admin.files()]);
  await bob.erase(id, comments.id);
  await admin.receive([...cy.files(), ...bob.files()]);
  await admin.handOver({ remove: ["bob"] });
  await admin2.receive(admin.files());
  const early = await open("early", { admin: "admin", disk: admin2.disk.fork() });
  equal(early.store.table(comments).get(id), undefined, "while the key counts");
  await admin2.revoke(admin.store.device);
  const late = await open("late", { admin: "admin", disk: admin2.disk.fork(), distrusts: [admin.store.device] });
  equal(JSON.stringify(late.store.table(comments).get(id)?.said ?? null), "null", "once the key is gone");
});
