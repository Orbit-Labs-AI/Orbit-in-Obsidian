import assert from "node:assert/strict";
import { collection } from "../../../src/kernel/store/record.ts";
import { byPerson, each, json, maybe, named, text } from "../../../src/kernel/store/schema.ts";
import { Order, stampOf } from "../../../src/kernel/store/seen.ts";
import { Table } from "../../../src/kernel/store/table.ts";

const { history } = await import(process.env.ORBIT_JUDGE);
const start = Number(process.env.ORBIT_SEED), count = Number(process.env.ORBIT_HISTORIES);
const personal = process.env.ORBIT_STORE_LOG === "private";
const word = maybe(text(120));
const of = collection({
  id: "judge.records", key: { id: text(100) }, feature: "judge.records",
  fields: { title: word, text: word, status: word, tags: each(text(12), 10), people: named(json(500), 10), accepted: word, ballots: byPerson(text(30)) },
  countsFor: { accepted: ["title", "text"], ballots: ["title", "tags"] }, furthest: { status: ["open", "doing", "done"] },
});

function show(table, id) {
  const row = table.rows.get(id), shown = table.get(id) ?? table.deleted(id), questions = shown.$.open;
  assert.equal(shown.$.private, personal);
  const paths = {};
  for (const path of [...row.heads.keys()].filter(p => p !== "$gone").sort()) {
    const [field, member] = path.split("/");
    const value = field === "tags" ? shown.tags.includes(member) || null : member ? shown[field][member] ?? null : shown[field];
    const others = questions.filter(q => q.is === "other-value" && q.field === path).map(q => [q.wrote.act, q.value]);
    paths[path] = { value, wrote: table.heads(id, path)[0].stamp.act, others, question: questions.some(q => q.is === "in-question" && q.field === path) };
  }
  return { fate: questions.some(q => q.is === "deleted-unseen") ? "deleted unseen" : table.fate(id), made: row.made?.act ?? null,
    missing: questions.some(q => q.is === "incomplete"), paths };
}

let checks = 0, acts = 0;
const began = Date.now();
for (let seed = start; seed < start + count; seed++) {
  const devices = new Map();
  const sum = history(seed, (device, one) => {
    if (!devices.has(device)) {
      const order = new Order();
      devices.set(device, { order, table: new Table(of, order), log: [] });
    }
    const actual = devices.get(device), { order, log } = actual;
    if (personal) order.notePrivate(one);
    const ready = order.take({ act: one.act, n: one.n, by: { person: one.person, agent: one.agent }, at: "then", device: device.label,
      do: one.do.map(c => ({ ...c, in: of.id })), skips: one.skips, req: one.req, sum: one.req });
    if (device.waiting.size !== order.blocked.size || device.lines.size !== log.length + ready.length) throw new Error("waiting: seed " + seed + " after " + one.act);
    if (!ready.length) return;
    const changed = new Set();
    for (const { act, twin } of ready) {
      log.push(act);
      for (const c of act.do) { actual.table.fold(stampOf(act), c, twin); changed.add(c.id); }
    }
    if (ready.some(({ act }) => order.skipped.has(act.act))) {
      order.repair(log);
      actual.table = new Table(of, order);
      actual.table.replay(log);
      for (const id of actual.table.rows.keys()) changed.add(id);
    }
    for (const id of changed) {
      const got = show(actual.table, id), expected = device.show(id);
      if (JSON.stringify(got) !== JSON.stringify(expected)) {
        console.error(JSON.stringify({ log, names: [...order.names], judge: [...device.one] }));
        assert.deepEqual(got, expected, "seed " + seed + " after " + one.act + " on " + device.label + " for " + id);
      }
      checks++;
    }
  });
  acts += sum.acts;
}
assert.ok(checks > acts && acts > count, "each history must be checked");
console.log(JSON.stringify({ start, count, acts, checks, ms: Date.now() - began }));
