import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { OldFile, OldSource, Reading } from "../../../src/contracts/old-records.ts";
import type { decisions } from "../../../src/contracts/decision.ts";
import { oldDecisions } from "../../../src/modules/decision/old.ts";

const id = "10000000-1111-4222-8333-444444444444";
const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
const at = "2026-12-01T12:30:00.000Z";

async function read(files: OldFile[], edition: OldSource["edition"] = "team") {
  const rows: Reading<typeof decisions>[] = [];
  for await (const row of oldDecisions.read({
    edition, roster: [], file: () => null, person: login => login, project: () => null, isHere: () => true,
    private: () => false, pause: async () => {},
    async *files(accepts) { for (const file of files) if (!accepts || accepts(file.path, file.event)) yield file; },
  })) rows.push(row);
  return rows;
}

test("a personal choice keeps the reasons for and against, its conclusion and its archived state", { tags: ["store.choice-records", "decision.record"] }, async () => {
  const [one] = await read([{ path: "Orbit/data/choices/" + id + ".json", text: JSON.stringify({
    schema: 1, id, title: "方法", status: "archived", chosenId: "b", rationale: "便于核对", createdAt: at, updatedAt: at,
    options: [{ ...options[0], pros: "成本低", cons: "慢" }, options[1]],
  }) }], "personal");
  ok(one && "record" in one);
  equal(one.record.values?.reason, "便于核对");
  equal(one.record.values?.archived, true);
  deepStrictEqual(one.record.values?.outcome?.options, ["b"]);
  deepStrictEqual(one.record.values?.points?.map(p => p.words), ["成本低", "慢"]);
});

test("a matching admin receipt credits the actual writer and a purge receipt keeps a decision deleted", { tags: ["decision.record", "store.record-flags"] }, async () => {
  const root = "00000000-0000-4000-8000-000000000010", event = "00000000-0000-4000-8000-000000000011";
  const receipt = "00000000-0000-4000-8000-000000000012", removed = "2026-12-02T12:30:00.000Z";
  const common = { schema: 1, actor: "ada", entity: "decision", entityId: id, at };
  const files = [
    { path: "first.json", event: "decision", text: JSON.stringify({ ...common, id: root, parents: [], patch: { title: "Which?", owner: "ada", options, status: "open" } }) },
    { path: "second.json", event: "decision", text: JSON.stringify({ ...common, id: event, parents: [root], patch: { title: "Which page?" } }) },
    { path: "Collaboration/log/admin/2026-12/" + event + ".json", event: "admin:decision", text: JSON.stringify({ schema: 1, event, entity: "decision", entityId: id, admin: "lin", owner: "ada", at }) },
    { path: "Collaboration/log/purged/" + receipt + ".json", text: JSON.stringify({ schema: 1, id: receipt, actor: "ada", at: removed, entities: [["decision", id]] }) },
  ];
  const rows = await read(files);
  const one = rows.find(row => "record" in row);
  ok(one && "record" in one);
  equal(one.record.made?.by?.person, "ada");
  equal(one.record.by?.person, "lin");
  equal(one.deletedAt, removed);
  equal(oldDecisions.accepts(files[2]!.path, files[2]!.event), true);
  equal(oldDecisions.accepts(files[3]!.path), true);
});

test("ballots retain their own writer; a mismatched voter is held, and an earlier human conclusion stays settled", { tags: ["store.record-flags", "decision.record"] }, async () => {
  const event = (name: string, kind: string, actor: string, entityId: string, patch: unknown, parents: string[] = []) => ({
    path: name + ".json", event: kind, text: JSON.stringify({ schema: 1, id: name, actor, entityId, at, parents, patch }),
  });
  const rows = await read([
    event("one", "decision", "ada", id, { title: "Which?", options, status: "open" }),
    event("v", "ballot", "lin", id + "--lin", { decisionId: id, choices: ["a"] }),
    event("x", "ballot", "lin", id + "--bea", { decisionId: id, choices: ["a"] }),
    event("two", "decision", "ada", id, { status: "closed", outcome: "b" }, ["one"]),
    { path: "Collaboration/log/flags/x.json", text: JSON.stringify({ schema: 1, at, actor: "ada", flag: "archived", entities: [["decision", id]] }) },
  ]);
  const one = rows.find(row => "record" in row);
  ok(one && "record" in one);
  equal(one.record.values?.archived, true);
  equal(one.also?.length, 2);
  equal(one.also?.[0]?.by?.person, "lin");
  deepStrictEqual(one.also?.[0]?.values?.ballots?.lin?.[0]?.options, ["a"]);
  equal(one.also?.at(-1)?.by?.person, "ada");
  deepStrictEqual(one.also?.at(-1)?.values?.outcome?.options, ["b"]);
  equal(rows.filter(row => "remark" in row).length, 1);
});
