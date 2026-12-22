import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const R = require("../lifecycle-service.js");

const PYTHON_TEXT = JSON.parse("\"{\\n  \\\"version\\\": 1,\\n  \\\"assets\\\": [\\n    {\\n      \\\"path\\\": \\\"Archive/2026-12-04-\\u4f1a\\u8bae/Attachments/\\u516c\\u53f8/\\u5468\\u4f1a/\\u516c\\u53f8-\\u4f1a\\u8bae.png\\\",\\n      \\\"sha256\\\": \\\"ab\\\",\\n      \\\"bytes\\\": 11,\\n      \\\"kind\\\": \\\"original\\\",\\n      \\\"original_names\\\": [\\n        \\\"\\u516c\\u53f8-\\u4f1a\\u8bae.png\\\"\\n      ],\\n      \\\"source\\\": \\\"\\u6765\\u6e90 \\\\\\\"\\u5f15\\u53f7\\\\\\\" \\\\\\\\ \\u53cd\\u659c\\u6760\\\\t\\u5236\\u8868\\\",\\n      \\\"registered\\\": \\\"2026-12-04\\\",\\n      \\\"tags\\\": [],\\n      \\\"related_notes\\\": []\\n    },\\n    {\\n      \\\"path\\\": \\\"Attachments/a b/x.png\\\",\\n      \\\"sha256\\\": \\\"cd\\\",\\n      \\\"bytes\\\": 0,\\n      \\\"kind\\\": \\\"generated\\\",\\n      \\\"original_names\\\": [],\\n      \\\"source\\\": \\\"s\\\\n\\\\u0001\\u007f\\\",\\n      \\\"registered\\\": \\\"2026-12-04\\\",\\n      \\\"tags\\\": [\\n        \\\"\\u516c\\u53f8\\\",\\n        \\\"\\u5468\\u4f1a\\\"\\n      ],\\n      \\\"description\\\": \\\"\\u4e00\\u884c\\u2028\\u8bf4\\u660e\\\",\\n      \\\"related_notes\\\": [\\n        \\\"\\u516c\\u53f8/a.md\\\",\\n        \\\"\\u516c\\u53f8/b.md\\\"\\n      ]\\n    }\\n  ]\\n}\\n\"");
const PYTHON_TARGETS = JSON.parse("[[\"attachments/a b.png\", \"attachments/c d.png\", \"\\u4ea7\\u54c1/img/q.png\"], [\"attachments/(1).png\", \"attachments/q.png\", \"attachments/x(2).png\"], [\"attachments/in-code.png\", \"attachments/space.png\", \"attachments/\\u516c\\u53f8/\\u56fe.png\", \"attachments/\\u56fe.png\"]]");
const PYTHON_PARTS_ORDER = JSON.parse("[\"Archive/z.png\", \"Attachments/A/x.png\", \"Attachments/a/b/x.png\", \"Attachments/a/x.png\", \"Attachments/a b/x.png\", \"Attachments/a-b/x.png\", \"Attachments/\\uff01/x.png\", \"Attachments/\\ud83d\\ude00/x.png\"]");
const PYTHON_STRING_ORDER = JSON.parse("[\"Archive/z.png\", \"Attachments/A/x.png\", \"Attachments/a b/x.png\", \"Attachments/a-b/x.png\", \"Attachments/a/b/x.png\", \"Attachments/a/x.png\", \"Attachments/\\uff01/x.png\", \"Attachments/\\ud83d\\ude00/x.png\"]");
const CASES = [["产品/页.md","![x](../Attachments/a%20b.png) [y](<../Attachments/c d.png>) ![](http://x/y.png) [](#h) ![](./img/q.png \"t\")"],["产品/页.md","[a](../Attachments/(1).png) [b](../Attachments/x\\(2\\).png) [c](mailto:a@b) [d](../Attachments/q.png?x=1#y) [e](/abs.png) [f](../../../out.png)"],["a/b/c.md","![](../../Attachments/公司/图.png)\n~~~\n![](../../Attachments/in-code.png)\n~~~\n[x]( ../../Attachments/space.png ) [y](../../Attachments/%E5%9B%BE.png) [z]({{tpl}}.png)"]];
const SPEC = R.parseDeclarations(JSON.stringify({ version: 1, registries: [{ id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" }] })).registries[0];
const BATCH = "Archive/2026-12-04-会议";

const row = (path, notes = [], extra = {}) => ({ path, sha256: "00", bytes: 3, kind: "original", original_names: [path.split("/").at(-1)], source: "s", registered: "2026-12-01", tags: [], related_notes: notes, ...extra });
const manifestOf = rows => ({ version: 1, assets: rows });

function vault(paths) {
  const files = new Set(paths);
  return {
    files,
    exists: path => files.has(path),
    size: path => (files.has(path) ? 3 : null),
    move(from, to) { files.delete(from); files.add(to); },
  };
}

function factsOf(disk, moves = [], extra = {}) {
  const forward = R.forwarder(moves);
  return { exists: disk.exists, size: disk.size, forward, noteForward: forward, counted: note => R.countedNote(note, SPEC, { exists: disk.exists }), parsed: new Map(), ...extra };
}

describe("vault-declared registries", () => {
  it("the serializer writes the bytes of Python's json.dumps with indent 2 and ensure_ascii off", () => {
    const sample = JSON.parse(PYTHON_TEXT);
    assert.equal(R.serialize(sample), PYTHON_TEXT);
  });

  it("markdown targets follow the TeamHub tool's rules for relative links, angle brackets, escapes, URLs, anchors and placeholders", () => {
    assert.deepEqual(CASES.map(([note, text]) => [...R.noteTargets(note, text)].sort()), PYTHON_TARGETS.map(list => [...list].sort()));
  });

  it("rows sort by path parts and notes by code points, as the tool sorts them", () => {
    assert.deepEqual([...PYTHON_STRING_ORDER].sort(R.compareParts), PYTHON_PARTS_ORDER);
    assert.deepEqual([...PYTHON_PARTS_ORDER].sort(R.codePointCompare), PYTHON_STRING_ORDER);
  });

  it("a declaration names registries inside the folder they cover, in known formats, outside hidden folders", () => {
    const parsed = R.parseDeclarations(JSON.stringify({ version: 1, archive: { retentionDays: 14 }, registries: [
      { id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" },
      { id: "outside", path: "AGENTS.json", format: "teamhub-attachments" },
      { id: "hidden", path: ".obsidian/x.json", format: "teamhub-attachments" },
      { id: "climb", path: "Attachments/../x.json", format: "teamhub-attachments" },
      { id: "elsewhere", path: "Attachments/x.json", files: "Guides", format: "teamhub-attachments" },
      { id: "format", path: "Attachments/y.json", format: "csv" },
      { id: "keys", path: "Attachments/z.json", format: "teamhub-attachments", run: "rm" },
      { id: "attachments", path: "Attachments/w.json", format: "teamhub-attachments" },
    ] }));
    assert.deepEqual(parsed.registries.map(entry => entry.id), ["attachments"]);
    assert.equal(parsed.registries[0].files, "Attachments");
    assert.deepEqual(parsed.registries[0].excluded, ["Archive", "私有", "系统/私有"]);
    assert.equal(parsed.retentionDays, 14);
    assert.equal(parsed.errors.length, 7);
    assert.deepEqual(R.parseDeclarations("{").errors, ["not JSON"]);
    assert.deepEqual(R.parseDeclarations("").registries, []);
  });

  it("an archive retargets the row of an attachment that lost its last page and drops the archived page from every row, idempotently", () => {
    const disk = vault(["公司/会议.md", "公司/其他.md", "Attachments/公司/会议.png", "Attachments/公司/共享.png"]);
    const before = manifestOf([row("Attachments/公司/会议.png", ["公司/会议.md"]), row("Attachments/公司/共享.png", ["公司/会议.md", "公司/其他.md"])]);
    const moves = [{ from: "公司/会议.md", to: BATCH + "/公司/会议.md", at: "1" }, { from: "Attachments/公司/会议.png", to: BATCH + "/Attachments/公司/会议.png", at: "1" }];
    for (const move of moves) disk.move(move.from, move.to);
    const planned = R.planRegistry(before, SPEC, factsOf(disk, moves));
    assert.equal(planned.changed, true);
    assert.deepEqual(planned.manifest.assets.map(entry => [entry.path, entry.related_notes]), [[BATCH + "/Attachments/公司/会议.png", []], ["Attachments/公司/共享.png", ["公司/其他.md"]]]);
    assert.deepEqual(planned.manifest.assets[0].original_names, ["会议.png"]);
    const again = R.planRegistry(planned.manifest, SPEC, factsOf(disk, moves));
    assert.equal(again.changed, false);
    assert.equal(R.serialize(again.manifest), R.serialize(planned.manifest));
  });

  it("a restore after an archive gives back the registry byte for byte, with the restored page's notes read from its links", () => {
    const disk = vault(["公司/会议.md", "公司/其他.md", "Attachments/公司/会议.png", "Attachments/公司/共享.png"]);
    const original = manifestOf([row("Attachments/公司/会议.png", ["公司/会议.md"]), row("Attachments/公司/共享.png", ["公司/会议.md", "公司/其他.md"])]);
    const archive = [{ from: "公司/会议.md", to: BATCH + "/公司/会议.md", at: "1" }, { from: "Attachments/公司/会议.png", to: BATCH + "/Attachments/公司/会议.png", at: "1" }];
    for (const move of archive) disk.move(move.from, move.to);
    const archived = R.planRegistry(original, SPEC, factsOf(disk, archive)).manifest;
    const back = archive.map(move => ({ from: move.to, to: move.from, at: "2" }));
    for (const move of back) disk.move(move.from, move.to);
    const parsed = new Map([["公司/会议.md", R.noteTargets("公司/会议.md", "![](../Attachments/公司/会议.png) ![](../Attachments/公司/共享.png)")]]);
    const restored = R.planRegistry(archived, SPEC, factsOf(disk, [...archive, ...back], { parsed }));
    assert.equal(R.serialize(restored.manifest), R.serialize(original));
  });

  it("a rename chain forwards a row to the file's last path and keeps every name it had", () => {
    const disk = vault(["Attachments/c.png"]);
    const moves = [{ from: "Attachments/a.png", to: "Attachments/b.png", at: "1" }, { from: "Attachments/b.png", to: "Attachments/c.png", at: "2" }];
    const planned = R.planRegistry(manifestOf([row("Attachments/a.png")]), SPEC, factsOf(disk, moves));
    assert.equal(planned.manifest.assets[0].path, "Attachments/c.png");
    assert.deepEqual(planned.manifest.assets[0].original_names, ["a.png", "c.png"]);
  });

  it("a moved page keeps its place in the notes of the rows it links, and a page moved into the archive leaves them", () => {
    const disk = vault(["新/页.md", "Attachments/x.png", BATCH + "/旧/档.md"]);
    const moves = [{ from: "旧/页.md", to: "新/页.md", at: "1" }, { from: "旧/档.md", to: BATCH + "/旧/档.md", at: "1" }];
    const planned = R.planRegistry(manifestOf([row("Attachments/x.png", ["旧/档.md", "旧/页.md"])]), SPEC, factsOf(disk, moves));
    assert.deepEqual(planned.manifest.assets[0].related_notes, ["新/页.md"]);
  });

  it("the row of a file deleted through the lifecycle leaves the registry and is handed back for the action log", () => {
    const disk = vault([]);
    const planned = R.planRegistry(manifestOf([row("Attachments/gone.png")]), SPEC, factsOf(disk, [], { removed: path => path === "Attachments/gone.png" }));
    assert.deepEqual(planned.manifest.assets, []);
    assert.equal(planned.dropped[0].path, "Attachments/gone.png");
  });

  it("a row whose file vanished without a recorded move is reported and never rewritten", () => {
    const planned = R.planRegistry(manifestOf([row(BATCH + "/old.png"), row("Attachments/lost.png")]), SPEC, factsOf(vault([]), []));
    assert.equal(planned.changed, false);
    assert.deepEqual(planned.findings.map(finding => finding.type), ["registry-missing", "registry-history"]);
    assert.equal(R.planRegistry(manifestOf([row("Attachments/lost.png"), row(BATCH + "/old.png")]), SPEC, factsOf(vault([]), [])).changed, true);
  });

  it("a forwarded row never takes a path that another row registers, and a size that differs is no move", () => {
    const disk = vault(["Attachments/b.png", "Attachments/c.png"]);
    const moves = [{ from: "Attachments/a.png", to: "Attachments/b.png", at: "1" }, { from: "Attachments/d.png", to: "Attachments/c.png", at: "1" }];
    const facts = factsOf(disk, moves, { size: path => (path === "Attachments/c.png" ? 9 : 3) });
    const planned = R.planRegistry(manifestOf([row("Attachments/a.png"), row("Attachments/b.png"), row("Attachments/d.png")]), SPEC, facts);
    assert.deepEqual(planned.manifest.assets.map(entry => entry.path), ["Attachments/a.png", "Attachments/b.png", "Attachments/d.png"]);
    assert.equal(planned.findings.find(finding => finding.type === "registry-missing").count, 2);
  });

  it("a row takes the new spelling of its file's name, unless another row has it already", () => {
    const facts = factsOf(vault(["Attachments/A.png"]), [], { forward: () => "Attachments/A.png" });
    assert.deepEqual(R.planRegistry(manifestOf([row("Attachments/a.png")]), SPEC, facts).manifest.assets.map(entry => entry.path), ["Attachments/A.png"]);
    const both = R.planRegistry(manifestOf([row("Attachments/A.png"), row("Attachments/a.png")]), SPEC, facts);
    assert.deepEqual([both.manifest.assets.map(entry => entry.path), both.findings.map(({ type, paths }) => [type, paths])], [["Attachments/A.png", "Attachments/a.png"], [["registry-missing", ["Attachments/a.png"]]]]);
  });

  it("files in the covered folder without a row are reported as unregistered, the registry file and notes aside", () => {
    const disk = vault(["Attachments/x.png", "Attachments/Inbox/new.png", "Attachments/README.md", "Attachments/清单.json"]);
    const planned = R.planRegistry(manifestOf([row("Attachments/x.png")]), SPEC, factsOf(disk, [], { files: [...disk.files] }));
    assert.deepEqual(planned.findings, [{ type: "registry-unregistered", registry: "attachments", count: 1, paths: ["Attachments/Inbox/new.png"], written: "person" }]);
  });

  it("lifecycle operations give the moves of an archive, its restore and a second archive in time order", () => {
    const archive = { id: "a", action: "archive", state: "applied", at: "2026-12-01T00:00:00.000Z", documents: [{ path: "P.md", to: "Archive/b/P.md" }], attachments: [{ path: "Attachments/x.png", to: "Archive/b/Attachments/x.png", choice: "archive", done: true }] };
    const restore = { id: "r", action: "restore", state: "applied", at: "2026-12-02T00:00:00.000Z", restores: ["a"], documents: [{ path: "P.md", to: "" }], attachments: [{ path: "Attachments/x.png", to: "Archive/b/Attachments/x.png", choice: "archive", done: true }] };
    const again = { id: "c", action: "archive", state: "applied", at: "2026-12-03T00:00:00.000Z", documents: [{ path: "P.md", to: "Archive/c/P.md" }], attachments: [] };
    const planned = { ...again, id: "d", state: "planned" };
    const forward = R.forwarder(R.movesOfOperations([again, restore, archive, planned]));
    assert.equal(forward("P.md"), "Archive/c/P.md");
    assert.equal(forward("Archive/b/P.md"), "Archive/c/P.md");
    assert.equal(forward("Archive/b/Attachments/x.png"), "Attachments/x.png");
    assert.equal(forward("Q.md"), "");
    assert.deepEqual([...R.removalsOfOperations([{ action: "delete", state: "applied", attachments: [{ path: "Attachments/Y.png", choice: "delete", done: true }] }])], ["attachments/y.png"]);
  });

  it("archive batches past their retention are reported with what is left, never removed", () => {
    const op = { id: "a", action: "archive", state: "applied", actor: "maint", at: "2026-10-01T00:00:00.000Z", documents: [{ path: "P.md", to: "Archive/b/P.md" }, { path: "Q.md", to: "Archive/b/Q.md" }] };
    const now = Date.parse("2026-12-04T00:00:00.000Z");
    const found = R.expiredBatches([op], { now, retentionDays: 30, exists: path => path === "Archive/b/P.md" });
    assert.deepEqual(found, [{ operation: "a", at: op.at, actor: "maint", days: 64, paths: ["Archive/b/P.md"], count: 1 }]);
    assert.deepEqual(R.expiredBatches([op], { now, retentionDays: 90, exists: () => true }), []);
    assert.deepEqual(R.expiredBatches([op], { now, reverted: new Set(["a"]), exists: () => true }), []);
  });

  it("SL-P1-8: wikilinks strip table-escaped backslash before pipe and never percent-decode, while markdown links percent-decode", () => {
    const md = "| col |\n| --- |\n| ![[Attachments/img.png\\|300]] [[Attachments/file%20name.png\\|alias]] ![x](../Attachments/a%20b.png) |";
    const found = [...R.noteTargets("Notes/p.md", md)].sort();
    assert.ok(found.includes("attachments/img.png"));
    assert.ok(found.includes("attachments/file%20name.png"));
    assert.ok(!found.includes("attachments/file name.png"));
    assert.ok(found.includes("attachments/a b.png"));
  });
});
