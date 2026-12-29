import assert from "node:assert/strict";
import { test } from "node:test";
import type { OldFile, OldSource, Reading } from "../../../../src/contracts/old-records.ts";
import type { conflicts } from "../../../../src/contracts/conflict.ts";
import { oldConflicts } from "../../../../src/modules/sync/conflict/legacy.ts";

const layout1 = "Agent/collaboration/conflicts/";
const layout2 = "Collaboration/state/conflicts/";
const id = "01234567-89ab-4def-8123-456789abcdef";
const record = {
  schema: 1, id, path: "Plan.md", at: Date.UTC(2025, 9, 1), kind: "text",
  line: 1, from: 2, to: 5, quote: "Tue", prefix: "a\n", suffix: "\n", base: "Mon",
  ours: "Tue", theirs: "Wed", oursLogin: "ada", theirsLogin: "bob", copyPath: "",
};
const item = (values: object, root = layout2) => ({ path: root + id + ".json", text: JSON.stringify({ ...record, ...values }) });
function source(entries: OldFile[]): OldSource {
  return {
    edition: "team", roster: [], private: path => path.startsWith("Private/"),
    file: (path, at) => path === "Plan.md" && at === "2025-10-01T00:00:00.000Z" ? "file:plan" : null,
    person: login => login === "ada" ? "alice" : null, project: () => null, isHere: () => true, pause: async () => {},
    async *files(accepts) { for (const file of entries) if (!accepts || accepts(file.path)) yield file; },
  };
}

async function read(files: OldFile[]) {
  const rows: Reading<typeof conflicts>[] = [];
  for await (const row of oldConflicts.read(source(files))) rows.push(row);
  return rows;
}

test("one dev.23 conflict in two layouts imports once with its historical key, known author and exact words", { tags: ["sync.conflict-records", "sync.conflict-follows-note"] }, async () => {
  const a = item({}, layout1), b = item({});
  for (const files of [[a, b], [b, a]]) {
    const rows = await read(files);
    assert.equal(rows.length, 1);
    const one = rows[0]!;
    assert.ok("record" in one);
    const values = one.record.values!;
    assert.equal(values.path, "Plan.md");
    assert.equal(values.issue.file, "file:plan");
    assert.equal(values.issue.anchor?.quote, "Tue");
    assert.equal(values.issue.first.by.person, "alice");
    assert.equal(values.issue.second.by.person, null);
    assert.deepEqual([values.issue.base, values.issue.first.words, values.issue.second.words], ["Mon", "Tue", "Wed"]);
    assert.equal(values.choice, undefined);
  }
});

test("all seven kinds and absence versus an empty version survive import, without trusting a filename", { tags: ["sync.conflict-records"] }, async () => {
  for (const kind of ["text", "frontmatter", "json", "binary", "deleted", "moved", "special"]) {
    const copyPath = kind === "binary" ? "Plan (conflict bob 2025-10-01 1200).md" : "";
    const [one] = await read([item({ kind, ours: "", theirs: "", deletedBy: "ours", copyPath })]);
    assert.ok(one && "record" in one, kind);
    const issue = one.record.values!.issue;
    assert.equal(issue.kind, kind);
    if (kind === "deleted") {
      assert.equal(issue.first.words, null);
      assert.equal(issue.second.words, "");
    }
    if (kind === "binary") {
      assert.equal(issue.second.copy?.path, copyPath);
      assert.equal(issue.second.sum, null);
    }
  }
});

test("a private target stays private and damaged, duplicated or unsupported evidence remains recoverable verbatim", { tags: ["sync.conflict-records"] }, async () => {
  const damaged = { path: layout2 + "broken.json", text: "{not-json" };
  const other = item({ theirs: "Thu" }, layout1);
  const bad = [damaged, item({ ours: undefined }), item({ id: "bad" }), item({ kind: "newer" }), item({ copyPath: "Private/elsewhere.md" }), item({ ours: "你".repeat(7000) })];
  for (const file of bad) {
    const [entry] = await read([file]);
    assert.ok(entry && "remark" in entry && entry.unread);
    assert.equal(entry.remark.words, file.text);
    assert.equal(entry.private, true);
  }
  const [privateEntry] = await read([item({ path: "Private/Plan.md" })]);
  assert.ok(privateEntry && "record" in privateEntry && privateEntry.private);
  const conflict = await read([item({}), other]);
  assert.equal(conflict.length, 2);
  assert.ok(conflict.some(row => "remark" in row && row.unread && row.remark.words === other.text));
  assert.equal(oldConflicts.accepts("Notes/fake/conflicts/a.json"), false);
  assert.equal(oldConflicts.accepts("Collaboration/state/conflicts/sub/a.json"), false);
});
