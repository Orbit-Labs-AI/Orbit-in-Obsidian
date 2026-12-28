import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./store/adapter.ts";
import { Device, World } from "../kit/world/world.ts";
import { modules } from "../kit/world/modules/index.ts";
import { createTask } from "../kit/world/contracts/tasks.ts";
import { contract, implement, Refusal } from "../../src/kernel/index.ts";

test("only a person may reinstate a human acceptance after it was withdrawn", async () => {
  const d = await open(1);
  const { out: { id } } = await d.create("work");
  await d.edit(id, { status: "done" });
  await assert.rejects(Promise.resolve(d.accept(id, "helper")), { reason: "person" });
  const accepted = await d.accept(id);
  const withdrawal = await d.undo(accepted.act!);
  assert.equal(d.task(id)?.accepted, undefined);
  await Promise.resolve(d.undo(withdrawal.act!, "helper")).catch(e => {
    if (!["person", "forbidden"].includes(e.reason)) throw e;
  });
  assert.equal(d.task(id)?.accepted, undefined, "acceptance restored by " + d.head(id, "accepted")?.by.agent?.id);
});

test("undoing an edit to all fields restores the task", async () => {
  const a = await open(1);
  const { out: { id } } = await a.create("original");
  const changed = await a.edit(id, { title: "updated", status: "doing" });
  await a.undo(changed.act!);
  assert.equal(a.task(id)?.title, "original", "undo left task " + a.fate(id));
  assert.equal(a.task(id)?.status, "open");
});

test("undoing a creation after another person edits it must not orphan their work", async () => {
  const a = await open(1), b = await open(2, { person: "bob" });
  const { out: { id }, act } = await a.create("original");
  await b.receive(a.files());
  await b.edit(id, { title: "Bob's text" });
  await a.receive(b.files());
  await Promise.resolve(a.undo(act!)).catch(e => { if (e.reason !== "stale") throw e; });
  assert.equal(a.task(id)?.title, "Bob's text", "undo left task " + a.fate(id));
});

test("undoing the displayed title leaves an independent title, or refuses", async () => {
  const a = await open(2), b = await open(1);
  const { out: { id } } = await a.create("original");
  await b.receive(a.files());
  await b.edit(id, { title: "other" });
  a.clock.advance(100);
  const changed = await a.edit(id, { title: "mine" });
  await a.receive(b.files());
  assert.equal(a.conflicts(id)[0]?.value, "other");
  await Promise.resolve(a.undo(changed.act!)).catch(e => { if (e.reason !== "stale") throw e; });
  assert.ok([a.task(id)?.title, ...a.conflicts(id).map(c => c.value)].includes("other"),
    "the competing title vanished; current title is " + a.task(id)?.title);
});

test("a retry passes the current access check before returning a cached result", async () => {
  let allowed = true;
  const world = new World(), of = contract({ id: "rights", words: { en: "Access", zh: "权限" }, guards: true });
  const mac = new Device(world, [...modules, { of, load: async () => ({ default: implement(of, () => ({
    may: () => { if (!allowed) throw new Refusal("forbidden", "denied"); },
  })) }) }]);
  const orbit = await mac.open();
  const retry = () => world.finish(orbit.me.call(createTask, { title: "private" }, { key: "ticket" }));
  await retry();
  allowed = false;
  await assert.rejects(retry(), { reason: "forbidden" });
});
