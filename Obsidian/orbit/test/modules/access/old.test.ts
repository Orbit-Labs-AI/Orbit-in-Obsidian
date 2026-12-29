import assert from "node:assert/strict";
import { test } from "node:test";
import { places } from "../../../src/contracts/access.ts";
import { sha256 } from "../../../src/kernel/index.ts";
import { setup } from "../transfer/records/work.ts";

const root = "Collaboration/records/tasks-db/";
const rules = "Tools/obsidian/access.json";
const path = "Draft.md";
const old = (fields: object) => ({
  schema: 1, kind: "doc-meta", actor: "lin", at: "2025-01-02T00:00:00Z",
  doc: "draft", op: "update", path, patch: {}, ...fields,
});
const sign = (row: object) => sha256(JSON.stringify(row)).slice(0, 32);

async function kit() {
  const state = await setup("team-dev23");
  state.files.clear();
  const put = (file: string, text: string) => state.files.set(file, Buffer.from(text));
  const db = (writer: string, ...lines: object[]) => put(root + writer + "--one.jsonl", lines.map(row => JSON.stringify(row)).join("\n"));
  const dbJson = (writer: string, ...lines: object[]) => put(root + writer + "--two.json", JSON.stringify(lines));
  const rows = () => [...state.orbit.me.all(places)];
  return { ...state, put, db, dbJson, rows };
}

test("an earlier clock cannot undo a move, and a replacement at the old path gets only its own rule", { tags: ["access.policy-lines", "access.policy-moves", "access.note-policy"] }, async () => {
  const { put, db, dbJson, rows, run, device } = await kit();
  try {
    put(path, "New");
    put("Final.md", "Old");
    put("Json.md", "Json");
    const first = old({ patch: { permission: "participants", editors: ["mei"], assignees: ["joe"], priority: "high" } });
    const moved = old({ op: "move", from: path, path: "Final.md", after: sign(first), at: "2025-01-01T00:00:00Z" });
    db("lin", moved, first, first, old({ doc: "new", patch: { permission: "owner" } }));
    dbJson("bea", old({ actor: "bea", doc: "json-doc", path: "Json.md", patch: { permission: "owner" } }));
    await run();
    const all = rows();
    assert.equal(all.length, 3);
    const current = all.find(row => row.path === "Final.md")!;
    assert.equal(current.note, "file:Final.md");
    assert.equal(current.edits, "chosen");
    assert.deepEqual(current.editors, ["mei"]);
    assert.equal(current.priority, "high");
    assert.equal(all.find(row => row.path === path)?.edits, "owners");
    assert.equal(current.$.made.by?.person, "lin");
    const fromJson = all.find(row => row.path === "Json.md")!;
    assert.equal(fromJson.edits, "owners");
    await run();
    assert.equal(rows().length, 3);
  } finally { await device.close(); }
});

test("unproven handovers and missing predecessors can only narrow, and a foreign writer cannot move a policy", { tags: ["access.policy-lines", "access.policy-moves"] }, async () => {
  const { put, db, rows, run, reports, device } = await kit();
  try {
    put(path, "Draft");
    put("Other.md", "Another");
    const start = old({ patch: { permission: "participants", editors: ["someone"] } });
    db("lin", start, old({ op: "owner", from: "lin", to: "mei", after: sign(start) }));
    db("mei", old({ actor: "mei", after: "missing", patch: { permission: "team" } }),
      old({ op: "move", from: path, path: "Other.md" }));
    await run();
    const all = rows();
    assert.deepEqual(all.map(row => [row.path, row.edits, row.editors]), [[path, "owners", []]]);
    assert.ok(reports.some(report => report.remarks.some(row => row.path?.endsWith("mei--one.jsonl"))));
  } finally { await device.close(); }
});

test("a partial access.json is retried and reported, never overwrites the last imported restriction or the source", { tags: ["access.read-recovery"] }, async () => {
  const { put, rows, run, reads, files, reports, device } = await kit();
  try {
    put(rules, JSON.stringify({ schema: 1, enforce: true, rules: { "Staff/": { owners: ["lin"], editors: [], duty: "Budget" } } }));
    await run();
    const first = rows()[0]!;
    assert.equal(first.path, "Staff");
    assert.equal(first.edits, "owners");
    assert.equal(first.duty, "Budget");
    assert.deepEqual(first.owners, ["lin"]);
    const broken = JSON.stringify({ schema: 1, rules: { "Staff/": { editors: ["*"] }, "Invalid/": { editors: ["*","lin"] } } });
    put(rules, broken);
    reads.length = 0;
    await run();
    assert.ok(reads.filter(path => path === rules).length >= 2);
    assert.ok(reports.some(r => r.remarks.some(row => row.path === rules)));
    assert.equal(files.get(rules)?.toString(), broken);
    assert.equal(rows()[0]?.$.revision, first.$.revision);
  } finally { await device.close(); }
});

test("the host checks the person, readiness and a settled carrier before reading a shared policy", { tags: ["access.store-authority"] }, async () => {
  const { put, run, rows, host, reads, device } = await kit();
  try {
    put(rules, JSON.stringify({ schema: 1, rules: { "Team/": { editors: [] } } }));
    Object.assign(host, { maintainer: false });
    await run();
    assert.equal(reads.length, 0);
    Object.assign(host, { maintainer: true, settled: async () => false });
    await run();
    assert.equal(reads.length, 0);
    assert.equal(rows().length, 0);
  } finally { await device.close(); }
});
