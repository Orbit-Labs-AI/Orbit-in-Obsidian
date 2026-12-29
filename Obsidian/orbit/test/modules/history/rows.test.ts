import assert from "node:assert/strict";
import { test } from "node:test";
import type { VersionInfo, VersionMark } from "../../../src/contracts/history.ts";
import { openThread } from "../../../src/contracts/comment.ts";
import {
  analyzeProperties, attachVersionMarks, availablePeople, buildDayGroups, buildDisplayRows, copyNoteTitle,
  dayKeyOf, DEFAULT_FILTERS, filterVersions, findUndoKeptId, folderOf,
} from "../../../src/modules/history/rows.ts";

const makeVersion = (over: Partial<VersionInfo> & Pick<VersionInfo, "id" | "source" | "at">): VersionInfo => ({
  path: "Projects/Delta.md",
  by: { name: "Ada", email: "ada@example.com" },
  message: null,
  isNew: false,
  ...over,
});

test("filters versions by time, source, person (team only) and since-last-look", { tags: ["history.note-timeline", "history.since-last-look"] }, () => {
  const nowMs = Date.parse("2026-12-29T12:00:00.000Z");
  const list: VersionInfo[] = [
    makeVersion({ id: "git:1", source: "git", at: "2026-12-29T11:30:00.000Z", isNew: true, by: { name: "Ada", email: "ada@example.com" } }),
    makeVersion({ id: "sync:2", source: "obsidian-sync", at: "2026-12-27T10:00:00.000Z", isNew: false, by: { name: "Bob", email: "bob@example.com" } }),
    makeVersion({ id: "kept:3", source: "kept", at: "2026-11-01T10:00:00.000Z", isNew: false, by: null }),
  ];

  assert.equal(filterVersions(list, { ...DEFAULT_FILTERS, onlyNew: true }, nowMs, true).map(v => v.id).join(","), "git:1");
  assert.equal(filterVersions(list, { ...DEFAULT_FILTERS, range: "24h" }, nowMs, true).map(v => v.id).join(","), "git:1");
  assert.equal(filterVersions(list, { ...DEFAULT_FILTERS, range: "7d" }, nowMs, true).map(v => v.id).join(","), "git:1,sync:2");
  assert.equal(filterVersions(list, { ...DEFAULT_FILTERS, source: "obsidian-sync" }, nowMs, true).map(v => v.id).join(","), "sync:2");
  assert.equal(filterVersions(list, { ...DEFAULT_FILTERS, person: "bob@example.com" }, nowMs, true).map(v => v.id).join(","), "sync:2");
  assert.equal(filterVersions(list, { ...DEFAULT_FILTERS, person: "bob@example.com" }, nowMs, false).length, 3);
  assert.deepEqual(availablePeople(list).map(p => p.label), ["Ada", "Bob"]);
});

test("the Orbit-Editing trailer groups a writer’s same-day session across long pauses but never another session", { tags: ["access.history"] }, () => {
  const version = (hour: string, session: string) => makeVersion({
    id: "git:" + hour, source: "git", at: "2026-12-29T" + hour + ":00.000Z",
    path: "Team docs/Review.md", message: "Save\n\nOrbit-Editing: " + session + " Team%20docs/Review.md#Plan",
  });
  const rows = buildDisplayRows([version("04:00", "123456789abc"), version("02:00", "123456789abc"), version("01:59", "fedcba987654")], { textVersions: new Map() });
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.folded.length, 1);
});

test("folds equal-text versions across sources and same-person 30-minute sessions while staying expandable", { tags: ["history.note-timeline"] }, () => {
  const list: VersionInfo[] = [
    makeVersion({ id: "git:a", source: "git", at: "2026-12-29T11:00:00.000Z" }),
    makeVersion({ id: "sync:a", source: "obsidian-sync", at: "2026-12-29T10:59:50.000Z" }),
    makeVersion({ id: "git:b", source: "git", at: "2026-12-29T10:40:00.000Z" }),
    makeVersion({ id: "git:c", source: "git", at: "2026-12-29T10:25:00.000Z" }),
  ];
  const textVersions = new Map<string, string>([
    ["git:a", "samehash01"],
    ["sync:a", "samehash01"],
    ["git:b", "otherhash2"],
    ["git:c", "thirdhash3"],
  ]);

  const folded = buildDisplayRows(list, { textVersions });
  assert.equal(folded.length, 2);
  assert.equal(folded[0]!.primary.id, "git:a");
  assert.equal(folded[0]!.foldReason, "same-text");
  assert.deepEqual(folded[0]!.folded.map(v => v.id), ["sync:a"]);
  assert.equal(folded[1]!.primary.id, "git:b");
  assert.equal(folded[1]!.foldReason, "session");
  assert.deepEqual(folded[1]!.folded.map(v => v.id), ["git:c"]);

  const expanded = buildDisplayRows(list, { textVersions, expandedIds: new Set(["git:a", "git:b"]) });
  assert.deepEqual(expanded.map(r => r.primary.id), ["git:a", "sync:a", "git:b", "git:c"]);
});

test("attaches comment version markers by captured text hash and falls back to nearest earlier version", { tags: ["history.comment-versions"] }, () => {
  const list: VersionInfo[] = [
    makeVersion({ id: "git:3", source: "git", at: "2026-12-29T12:00:00.000Z" }),
    makeVersion({ id: "git:2", source: "git", at: "2026-12-29T11:00:00.000Z" }),
    makeVersion({ id: "git:1", source: "git", at: "2026-12-29T10:00:00.000Z" }),
  ];
  const textVersions = new Map<string, string>([
    ["git:3", "ver3333333"],
    ["git:2", "ver2222222"],
    ["git:1", "ver1111111"],
  ]);
  const marks: VersionMark[] = [
    {
      version: "ver2222222",
      at: "2026-12-29T12:30:00.000Z",
      icon: "message-square",
      words: { zh: "1 条评论", en: "1 comment" },
      opens: { by: openThread, input: { thread: "thread:a" } },
    },
    {
      version: null,
      at: "2026-12-29T10:30:00.000Z",
      icon: "message-square",
      words: { zh: "2 条评论", en: "2 comments" },
      opens: { by: openThread, input: { thread: "thread:b" } },
    },
  ];
  const map = attachVersionMarks(list, textVersions, marks);
  assert.equal(map.get("git:2")?.length, 1);
  assert.equal(map.get("git:1")?.length, 1);
});

test("detects property-only changes and strips frontmatter cleanly when hiding properties", { tags: ["history.note-timeline"] }, () => {
  const before = "---\nAuthor: [ada]\nupdated: 2026-12-28\n---\nBody stays.\n";
  const after = "---\nAuthor: [ada, bob]\nupdated: 2026-12-29\n---\nBody stays.\n";
  const analysis = analyzeProperties(before, after);
  assert.equal(analysis.propertiesOnly, true);
  assert.deepEqual(analysis.changedKeys, ["Author", "updated"]);
  assert.equal(analysis.beforeBody, "Body stays.\n");
  assert.equal(analysis.afterBody, "Body stays.\n");
});

test("groups versions by local day, derives safe new-note titles, and identifies newly kept undo versions", { tags: ["history.note-timeline", "history.restore"] }, () => {
  const now = new Date(2026, 11, 29, 15, 0, 0);
  const todayIso = new Date(2026, 11, 29, 10, 30, 0).toISOString();
  const yesterdayIso = new Date(2026, 11, 28, 9, 15, 0).toISOString();
  const olderIso = new Date(2026, 11, 20, 8, 0, 0).toISOString();
  const rows = buildDisplayRows([
    makeVersion({ id: "git:1", source: "git", at: todayIso }),
    makeVersion({ id: "git:2", source: "git", at: yesterdayIso }),
    makeVersion({ id: "git:3", source: "git", at: olderIso }),
  ]);
  const groups = buildDayGroups(rows, now.getTime());
  assert.deepEqual(groups.map(g => g.name), [
    ["今天", "Today"],
    ["昨天", "Yesterday"],
    [dayKeyOf(olderIso), dayKeyOf(olderIso)],
  ]);

  assert.equal(folderOf("Projects/Delta.md"), "Projects");
  assert.equal(folderOf("Root.md"), "");
  const title0 = copyNoteTitle("Projects/Delta.md", todayIso, 0);
  assert.equal(title0.includes(":"), false);
  assert.match(title0, /^Delta \(2026-12-29 \d\d-\d\d\)$/);
  assert.equal(copyNoteTitle("Projects/Delta.md", todayIso, 1), `${title0} 2`);

  const before = [makeVersion({ id: "kept:1", source: "kept", at: yesterdayIso })];
  const after = [
    makeVersion({ id: "kept:2", source: "kept", at: todayIso }),
    makeVersion({ id: "kept:1", source: "kept", at: yesterdayIso }),
  ];
  assert.equal(findUndoKeptId(before, after), "kept:2");
  assert.equal(findUndoKeptId(before, before), null);
});
