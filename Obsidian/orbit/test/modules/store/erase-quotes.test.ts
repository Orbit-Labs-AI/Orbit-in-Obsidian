import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { anchorModule, passages, seen, type AnchorKey } from "../../../src/contracts/anchor.ts";
import { commentModule, comments, createComment, threads } from "../../../src/contracts/comment.ts";
import { decisions } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { eraseNow, previewErase, type EraseRecordTarget } from "../../../src/contracts/erase.ts";
import { inboxModule, reports, reportWork, saveSnapshot, snapshots, snapshotOf, type Listed, type SettledEntry } from "../../../src/contracts/inbox.ts";
import { mentionLinks, mentionModule, scrubMentionLinks } from "../../../src/contracts/mention.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { taskModule, tasks } from "../../../src/contracts/task.ts";
import { Orbit, contract, implement, type Host, type Keys, type Module } from "../../../src/kernel/index.ts";
import { buildEraseConfirmSpec, reviewedErase } from "../../../src/modules/store/erase/dialog.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createTaskModule } from "../../../src/modules/task/index.ts";
import { keysOf, newKeys } from "../../kernel/store/adapter.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const taskBase = { status: "todo", priority: "none", rank: "", archived: false } as const;

const decisionRecords = contract({
  id: "decision",
  name: { en: "Decisions", zh: "决策" },
  what: { en: "Test decisions", zh: "测试决策" },
  collections: [decisions],
});

const stubDeps: Module[] = [
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
];

function allDiskContents(disk: Disk, local: Disk): string[] {
  return [...disk.data.values(), ...local.data.values()];
}

function hasTextAnywhere(disk: Disk, local: Disk, needle: string): boolean {
  return allDiskContents(disk, local).some(body => body.includes(needle));
}

async function open(t: TestContext, options: {
  seed?: number;
  disk?: Disk;
  local?: Disk;
  clock?: Time;
  carrierKind?: "none" | "git";
  workspace?: "solo" | "team";
} = {}) {
  const disk = options.disk ?? new Disk();
  const local = options.local ?? new Disk();
  const clock = options.clock ?? new Time();
  const pick = random(options.seed ?? 761);
  const pair = await newKeys();
  const keys = keysOf(pair, () => pair);
  const carrier: Host["carrier"] = {
    kind: options.carrierKind ?? "none",
    most: 5_000_000,
    carries: () => ({ yes: true }),
    arrived: () => "yes",
    nudge() {},
  };
  let orbit!: Orbit;
  const mods: Module[] = [
    ...stubDeps,
    { of: taskModule, load: async () => ({ default: createTaskModule() }) },
    { of: commentModule, load: async () => ({ default: createCommentModule() }) },
    { of: decisionRecords, load: async () => ({ default: implement(decisionRecords, () => ({})) }) },
    { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
    { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  ];
  orbit = await Orbit.open(
    {
      disk,
      local,
      clock,
      keys,
      carrier,
      privacy: { tell() {} },
      hash: async s => hash(s),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    },
    mods,
    { workspace: { kind: options.workspace ?? "solo", name: "Vault" }, person: "ann" },
  );
  t.after(async () => { await orbit.close(); });
  await orbit.caughtUp();
  for (const id of ["anchor", "task", "comment", "decision", "inbox", "mention", "store"]) await orbit.part(id).start();
  await orbit.still();
  return { orbit, disk, local, clock };
}

const listed = (over: Partial<Listed> & Pick<Listed, "entry" | "round" | "item" | "title">): Listed => ({
  kind: "accept",
  line: null,
  where: null,
  since: null,
  due: null,
  from: null,
  revision: null,
  private: false,
  source: "task.waiting",
  read: false,
  until: null,
  ...over,
});

const settled = (over: Partial<SettledEntry> & Pick<SettledEntry, "entry" | "round" | "item" | "title">): SettledEntry => ({
  kind: "accept",
  where: null,
  reason: "done",
  at: "2026-12-29T00:00:00.000Z",
  ...over,
});

const anchorRow = (words: string, before: string, after: string, quote: string) => ({
  file: "file:quote",
  read: {
    version: "v1", place: "file:quote/p/1", around: null, span: { from: 0, to: words.length },
    words, end: "", length: words.length, before, after, headings: [], sum: "0123456789abcdef", rest: "",
  },
  old: {
    first: { text: "old", from: 0, length: quote.length, quote, before: "old-before-" + before, after: "old-after-" + after, headings: [] },
  },
});

async function privateCommit(orbit: Orbit, commit: Parameters<Orbit["store"]["commit"]>[0]) {
  await orbit.store.commit(commit, undefined, undefined, true);
}

test("erasing a task scrubs its cached inbox excerpts, settled entries and completion reports while the surviving sibling stays", { tags: ["inbox.cached-view", "store.erase-copies"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 761, carrierKind: "none" });
  const taskTable = orbit.store.table(tasks);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [
      taskTable.change("task:doomed", { title: "DOOMED-SNAPSHOT-TASK", ...taskBase }, true),
      taskTable.change("task:kept", { title: "KEPT-SNAPSHOT-TASK", ...taskBase }, true),
    ],
  });
  const doomedComment = await orbit.me.call(createComment, { on: { item: "task:doomed" }, text: "DOOMED-COMMENT-EXCERPT" });
  await orbit.me.call(createComment, { on: { item: "task:kept" }, text: "KEPT-COMMENT-SAFE" });
  const doomedReport = (await orbit.me.call(reportWork, { summary: "DOOMED-REPORT-SUMMARY", tasks: ["task:doomed"], key: "doomed" })).out.report;
  const keptReport = (await orbit.me.call(reportWork, { summary: "KEPT-REPORT-SUMMARY", tasks: ["task:kept"], key: "kept" })).out.report;
  await orbit.still();

  const waitingEntries: Listed[] = [
    listed({ entry: "accept/task:doomed", round: "r1", item: "task:doomed", title: "DOOMED-SNAPSHOT-TASK" }),
    listed({ entry: "answer/" + doomedComment.out.thread, round: doomedComment.out.comment, kind: "answer", item: doomedComment.out.thread, title: "DOOMED-COMMENT-EXCERPT", source: "comment.waiting" }),
    listed({ entry: "report/" + doomedReport, round: "2026-12-29T00:00:00.000Z", kind: "message", item: "task:doomed", title: "DOOMED-SNAPSHOT-REPORT", links: { paths: [], tasks: ["task:doomed"] }, private: true, source: "inbox.reports" }),
    listed({ entry: "accept/task:kept", round: "r2", item: "task:kept", title: "KEPT-SNAPSHOT-TASK", read: true }),
  ];
  await orbit.me.call(saveSnapshot, {
    of: "waiting", entries: waitingEntries, all: 4, counts: { waiting: 4, unread: 3, away: 1 },
    settled: [
      settled({ entry: "accept/task:doomed", round: "r1", item: "task:doomed", title: "DOOMED-SETTLED-EXCERPT" }),
      settled({ entry: "accept/task:kept", round: "r2", item: "task:kept", title: "KEPT-SETTLED-EXCERPT" }),
    ],
  });
  await orbit.me.call(saveSnapshot, {
    of: "away", entries: [
      listed({ entry: "accept/task:doomed", round: "r1", item: "task:doomed", title: "DOOMED-AWAY-TITLE", until: "2026-12-30T00:00:00.000Z" }),
      listed({ entry: "accept/task:kept", round: "r2", item: "task:kept", title: "KEPT-AWAY-TITLE", until: "2026-12-30T00:00:00.000Z" }),
    ], all: 2, counts: { waiting: 4, unread: 3, away: 2 },
  });
  await orbit.me.call(saveSnapshot, {
    of: "progress", entries: [listed({ entry: "progress/done/task:doomed", round: "r3", kind: "update", item: "task:doomed", title: "DOOMED-PROGRESS-TITLE", source: "task.progress" })],
    all: 1, counts: { waiting: 4, unread: 3, away: 2 },
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:doomed" }] })).out;
  strictEqual(preview.localCopies, 7, "four snapshot entries, one settled entry, one away entry, one progress entry and one report");

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  for (const needle of ["DOOMED-SNAPSHOT-TASK", "DOOMED-COMMENT-EXCERPT", "DOOMED-SNAPSHOT-REPORT", "DOOMED-SETTLED-EXCERPT", "DOOMED-AWAY-TITLE", "DOOMED-PROGRESS-TITLE", "DOOMED-REPORT-SUMMARY", "DOOMED-COMMENT-EXCERPT", "DOOMED-SNAPSHOT-TASK"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone from every file");
  }
  for (const needle of ["KEPT-SNAPSHOT-TASK", "KEPT-SETTLED-EXCERPT", "KEPT-AWAY-TITLE", "KEPT-REPORT-SUMMARY", "KEPT-COMMENT-SAFE"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), true, needle + " must stay");
  }

  const waitingRow = orbit.me.get(snapshots, snapshotOf("solo", "ann", "waiting"))!;
  deepStrictEqual(waitingRow.entries.map(one => one.title), ["KEPT-SNAPSHOT-TASK"]);
  deepStrictEqual(waitingRow.settled?.map(one => one.title), ["KEPT-SETTLED-EXCERPT"]);
  strictEqual(waitingRow.all, 1);
  deepStrictEqual(waitingRow.counts, { waiting: 1, unread: 0, away: 1 });

  const awayRow = orbit.me.get(snapshots, snapshotOf("solo", "ann", "away"))!;
  deepStrictEqual(awayRow.entries.map(one => one.title), ["KEPT-AWAY-TITLE"]);
  deepStrictEqual(awayRow.counts, { waiting: 4, unread: 3, away: 1 });

  strictEqual(orbit.me.get(snapshots, snapshotOf("solo", "ann", "progress")), undefined, "snapshot emptied by the scrub is removed");
  strictEqual(orbit.me.get(reports, doomedReport), undefined);
  ok(orbit.me.get(reports, keptReport));

  const reopened = await open(t, { seed: 762, disk: disk.fork(), local: local.fork(), carrierKind: "none" });
  strictEqual(hasTextAnywhere(reopened.disk, reopened.local, "DOOMED-SNAPSHOT-TASK"), false, "scrubbed excerpts stay gone after restart");
  strictEqual(reopened.orbit.me.get(snapshots, snapshotOf("solo", "ann", "waiting"))?.entries[0]?.title, "KEPT-SNAPSHOT-TASK");
});

test("a non-private preview never counts private cached inbox entries, and erasing a shared task leaves the private entry intact", { tags: ["inbox.cached-view", "store.erase-copies"] }, async t => {
  const { orbit } = await open(t, { seed: 771, carrierKind: "none" });
  const taskTable = orbit.store.table(tasks);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  await orbit.store.commit({
    by: { person: "admin" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:admin", { title: "ADMIN-TASK-TITLE", ...taskBase }, true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:ann", { title: "ANN-TASK-TITLE", ...taskBase }, true)],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:priv-one", { on: "task:admin", anchors: [], last: "comment:priv-one", covered: {} }, true),
      commentTable.change("comment:priv-one", { thread: "thread:priv-one", after: null, said: { text: "PRIVATE-ONE-COMMENT", names: [] } }, true),
      threadTable.change("thread:priv-two", { on: "task:ann", anchors: [], last: "comment:priv-two", covered: {} }, true),
      commentTable.change("comment:priv-two", { thread: "thread:priv-two", after: null, said: { text: "PRIVATE-TWO-COMMENT", names: [] } }, true),
    ],
  });
  await orbit.me.call(saveSnapshot, {
    of: "waiting", entries: [
      listed({ entry: "accept/task:admin", round: "r1", item: "task:admin", title: "SHARED-ADMIN-ENTRY" }),
      listed({ entry: "answer/thread:priv-one", round: "comment:priv-one", kind: "answer", item: "thread:priv-one", title: "PRIVATE-ONE-EXCERPT", private: true, source: "comment.waiting" }),
      listed({ entry: "accept/task:ann", round: "r2", item: "task:ann", title: "SHARED-ANN-ENTRY" }),
      listed({ entry: "answer/thread:priv-two", round: "comment:priv-two", kind: "answer", item: "thread:priv-two", title: "PRIVATE-TWO-EXCERPT", private: true, source: "comment.waiting" }),
    ], all: 4, counts: { waiting: 4, unread: 4, away: 0 },
  });
  await orbit.still();

  const restricted = orbit.as({ person: "admin" }, "window");
  const preview = (await restricted.call(previewErase, { targets: [{ of: tasks.id, key: "task:admin" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key), ["task:admin"]);
  strictEqual(preview.localCopies, 1, "only the shared cached entry matches the shared erase");
  const serialized = JSON.stringify(preview);
  strictEqual(serialized.includes("PRIVATE-ONE-EXCERPT"), false);
  strictEqual(serialized.includes("PRIVATE-TWO-EXCERPT"), false);
  strictEqual(serialized.includes("priv-one"), false);

  const own = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:ann" }] })).out;
  deepStrictEqual(own.items.map(one => one.key), ["task:ann"]);
  strictEqual(own.localCopies, 1, "the private entries do not match the shared task");
  ok(own.staying?.some(entry => entry.kind === "comments" && entry.why === "scope"));

  await orbit.me.call(eraseNow, reviewedErase(own), { press: orbit.press() });
  await orbit.still();

  const row = orbit.me.get(snapshots, snapshotOf("solo", "ann", "waiting"))!;
  deepStrictEqual(row.entries.map(one => one.title), ["SHARED-ADMIN-ENTRY", "PRIVATE-ONE-EXCERPT", "PRIVATE-TWO-EXCERPT"], "surviving entries stay intact");
  deepStrictEqual(row.counts, { waiting: 3, unread: 3, away: 0 });
  strictEqual(orbit.me.get(comments, "comment:priv-two")?.said.text, "PRIVATE-TWO-COMMENT");
});
test("erasing a private thread erases its orphaned quoted passage, soft-deleted quote and remembered place on disk, without showing internal anchor items", { tags: ["anchor.restart", "store.erase-copies"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 781, carrierKind: "none" });
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  const seenTable = orbit.store.table(seen);
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "anchor.create",
    do: [anchorTable.change("anchor:quote1", anchorRow("ERASED-QUOTE-WORDS", "ERASED-BEFORE", "ERASED-AFTER", "ERASED-OLD-QUOTE"), true)],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:quote1", { on: "file:quote", "anchors/anchor:quote1": true, last: "comment:quote1b", covered: {} }, true),
      commentTable.change("comment:quote1", { thread: "thread:quote1", after: null, about: "anchor:quote1", said: { text: "COMMENT-WITH-QUOTE", names: [] } }, true),
      commentTable.change("comment:quote1b", { thread: "thread:quote1", after: "comment:quote1", said: { text: "REPLY-WITH-QUOTE", names: [] } }, true),
      commentTable.change("comment:quote1c", { thread: "thread:quote1", after: "comment:quote1", said: { text: "SOFT-DELETED-QUOTE", names: [] } }, true),
    ],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.delete",
    do: [commentTable.change("comment:quote1c", { $gone: true })],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      anchorTable.change("anchor:keptquote", anchorRow("KEPT-QUOTE-WORDS", "KEPT-BEFORE", "KEPT-AFTER", "KEPT-OLD-QUOTE"), true),
      threadTable.change("thread:keptquote", { on: "file:quote", "anchors/anchor:keptquote": true, last: "comment:keptquote", covered: {} }, true),
      commentTable.change("comment:keptquote", { thread: "thread:keptquote", after: null, about: "anchor:keptquote", said: { text: "KEPT-COMMENT", names: [] } }, true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.set-seen",
    do: [
      seenTable.change("anchor:quote1", { checked: "v1", basis: "0123456789abcdef", span: { from: 0, to: 18 }, is: "here" }, true),
      seenTable.change("anchor:keptquote", { checked: "v1", basis: "0123456789abcdef", span: { from: 0, to: 17 }, is: "here" }, true),
    ],
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: threads.id, key: "thread:quote1" }] })).out;
  const keys = preview.items.map(one => one.key).sort();
  deepStrictEqual(keys, ["anchor:quote1", "comment:quote1", "comment:quote1b", "comment:quote1c", "thread:quote1"]);
  ok(preview.items.find(one => one.key === "anchor:quote1" && one.dependent));
  ok(preview.staying?.every(entry => entry.kind !== "items"), "the internal passage adds no staying item");
  strictEqual(preview.localCopies, 1, "one remembered place for the erased passage");

  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  deepStrictEqual(spec.items, ["thread:quote1"], "the internal passage stays out of the dialog items");
  match(spec.title[1], /^Erase this item and 3 comments for good\?$/);
  strictEqual(orbit.me.get(passages, "anchor:quote1")?.read?.words, "ERASED-QUOTE-WORDS");

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  for (const needle of ["ERASED-QUOTE-WORDS", "ERASED-BEFORE", "ERASED-AFTER", "ERASED-OLD-QUOTE", "old-before-ERASED-BEFORE", "old-after-ERASED-AFTER", "COMMENT-WITH-QUOTE", "REPLY-WITH-QUOTE", "SOFT-DELETED-QUOTE"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone from every file");
  }
  strictEqual(orbit.me.get(passages, "anchor:quote1"), undefined);
  strictEqual(orbit.me.get(seen, "anchor:quote1"), undefined, "remembered place of the erased passage is scrubbed");
  ok(orbit.me.get(passages, "anchor:keptquote"), "unrelated passage stays");
  strictEqual(orbit.me.get(seen, "anchor:keptquote")?.basis, "0123456789abcdef");
  ok(hasTextAnywhere(disk, local, "KEPT-QUOTE-WORDS"));

  const reopened = await open(t, { seed: 782, disk: disk.fork(), local: local.fork(), carrierKind: "none" });
  strictEqual(hasTextAnywhere(reopened.disk, reopened.local, "ERASED-QUOTE-WORDS"), false, "erased quoted passage stays gone after restart");
  strictEqual(reopened.orbit.me.get(seen, "anchor:quote1"), undefined, "scrubbed place stays gone after restart");
  strictEqual(reopened.orbit.me.get(passages, "anchor:quote1"), undefined);
  ok(reopened.orbit.me.get(passages, "anchor:keptquote"));
});

test("a surviving task, a soft-deleted comment or a mention link keeps an anchor referenced by the erased thread", { tags: ["anchor.restart", "store.erase-copies"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 791, carrierKind: "none" });
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  const taskTable = orbit.store.table(tasks);
  const linkTable = orbit.store.table(mentionLinks);
  const seenTable = orbit.store.table(seen);
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "anchor.create",
    do: [anchorTable.change("anchor:safe", anchorRow("SAFE-QUOTE-WORDS", "SAFE-BEFORE", "SAFE-AFTER", "SAFE-OLD-QUOTE"), true)],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:erased", { on: "file:quote", "anchors/anchor:safe": true, last: "comment:erased", covered: {} }, true),
      commentTable.change("comment:erased", { thread: "thread:erased", after: null, about: "anchor:safe", said: { text: "GOING-COMMENT", names: [] } }, true),
      threadTable.change("thread:soft-other", { on: "file:quote", "anchors/anchor:safe": true, last: "comment:soft-other", covered: {} }, true),
      commentTable.change("comment:soft-other", { thread: "thread:soft-other", after: null, about: "anchor:safe", said: { text: "SOFT-KEEPS-anchor", names: [] } }, true),
    ],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.delete",
    do: [commentTable.change("comment:soft-other", { $gone: true })],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:keeper", { title: "KEEPER-TASK", "passages/anchor:safe": { anchor: "anchor:safe", words: "SAFE-QUOTE-WORDS" }, ...taskBase }, true)],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "mention.convert",
    do: [linkTable.change("link-safe", { source: "note", file: "file:quote", person: "ann", task: null, anchor: "anchor:safe", words: "SAFE-QUOTE-WORDS" }, true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.set-seen",
    do: [seenTable.change("anchor:safe", { checked: "v1", basis: "0123456789abcdef", span: { from: 0, to: 15 }, is: "here" }, true)],
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: threads.id, key: "thread:erased" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key).sort(), ["comment:erased", "thread:erased"], "the anchor stays while another record points at it");
  strictEqual(preview.localCopies, 0);
  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  ok(orbit.me.get(passages, "anchor:safe"), "surviving task, mention link and soft-deleted comment keep the passage");
  strictEqual(orbit.me.get(passages, "anchor:safe")?.read?.words, "SAFE-QUOTE-WORDS");
  ok(orbit.me.get(seen, "anchor:safe"));
  ok(hasTextAnywhere(disk, local, "SAFE-QUOTE-WORDS"));
  strictEqual(hasTextAnywhere(disk, local, "GOING-COMMENT"), false);

  const taskPreview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:keeper" }] })).out;
  deepStrictEqual(taskPreview.items.map(one => one.key), ["task:keeper"], "the passage stays because the mention link and the soft-deleted comment still point at it");
  await orbit.me.call(eraseNow, reviewedErase(taskPreview), { press: orbit.press() });
  await orbit.still();
  strictEqual(hasTextAnywhere(disk, local, "KEEPER-TASK"), false);
  ok(orbit.me.get(passages, "anchor:safe"), "the passage stays after the task is gone because the mention link and the soft-deleted comment still point at it");
  ok(hasTextAnywhere(disk, local, "SAFE-QUOTE-WORDS"));
});

test("erasing a converted task clears its mention link, erases its orphaned passage and keeps an unrelated link", { tags: ["mention.convert", "anchor.restart", "store.erase-copies", "store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 813, workspace: "team" });
  const taskTable = orbit.store.table(tasks);
  const anchorTable = orbit.store.table(passages);
  const linkTable = orbit.store.table(mentionLinks);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "mention.convert",
    do: [
      taskTable.change("task:mention-converted", { title: "CONVERTED-MENTION-TASK", ...taskBase }, true),
      anchorTable.change("anchor:mentionquote", anchorRow("MENTION-PASSAGE-WORDS", "MENTION-BEFORE", "MENTION-AFTER", "MENTION-OLD-QUOTE"), true),
      linkTable.change("link-converted", { source: "note/one", file: "file:quote", person: "ann", task: "task:mention-converted", anchor: "anchor:mentionquote", words: "CONVERTED-MENTION-EXCERPT" }, true),
      taskTable.change("task:mention-kept", { title: "KEPT-MENTION-TASK", ...taskBase }, true),
      anchorTable.change("anchor:keptquote", anchorRow("KEPT-PASSAGE-WORDS", "KEPT-BEFORE", "KEPT-AFTER", "KEPT-OLD-QUOTE"), true),
      linkTable.change("link-kept", { source: "note/two", file: "file:quote", person: "ann", task: "task:mention-kept", anchor: "anchor:keptquote", words: "KEPT-MENTION-EXCERPT" }, true),
    ],
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:mention-converted" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key).sort(), ["anchor:mentionquote", "task:mention-converted"], "the passage orphaned by the mention link is erased with the task");
  strictEqual(preview.localCopies, 1, "the mention link row is counted as a copy to scrub");

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  strictEqual(orbit.me.get(tasks, "task:mention-converted"), undefined);
  strictEqual(orbit.me.get(passages, "anchor:mentionquote"), undefined, "the orphaned passage is erased");
  strictEqual(orbit.store.isErased(passages.id, "anchor:mentionquote"), true);
  for (const needle of ["CONVERTED-MENTION-TASK", "MENTION-PASSAGE-WORDS", "MENTION-BEFORE", "MENTION-AFTER", "MENTION-OLD-QUOTE"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone from every file");
  }
  const scrubbed = orbit.me.get(mentionLinks, "link-converted");
  ok(scrubbed, "the mention link stays as an empty pending mention");
  strictEqual(scrubbed.words, "", "the mention excerpt is scrubbed");
  strictEqual(scrubbed.task, null);
  strictEqual(scrubbed.anchor, null);

  const kept = orbit.me.get(mentionLinks, "link-kept");
  ok(kept, "an unrelated mention link is untouched");
  strictEqual(kept.words, "KEPT-MENTION-EXCERPT");
  strictEqual(kept.task, "task:mention-kept");
  strictEqual(kept.anchor, "anchor:keptquote");
  ok(orbit.me.get(passages, "anchor:keptquote"));
  ok(orbit.me.get(tasks, "task:mention-kept"));
});

test("mention.scrub-links refuses an agent and leaves another person's mention link uncleared", { tags: ["mention.convert", "store.erase-copies"] }, async t => {
  const { orbit } = await open(t, { seed: 814, workspace: "team" });
  const taskTable = orbit.store.table(tasks), anchorTable = orbit.store.table(passages), linkTable = orbit.store.table(mentionLinks);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "mention.convert",
    do: [
      taskTable.change("task:scrub-guard", { title: "SCRUB-GUARD-TASK", ...taskBase }, true),
      anchorTable.change("anchor:scrubguard", anchorRow("SCRUB-GUARD-WORDS", "SCRUB-BEFORE", "SCRUB-AFTER", "SCRUB-OLD-QUOTE"), true),
      linkTable.change("link-ann", { source: "note/one", file: "file:quote", person: "ann", task: "task:scrub-guard", anchor: "anchor:scrubguard", words: "ANN-EXCERPT" }, true),
      linkTable.change("link-bob", { source: "note/two", file: "file:quote", person: "bob", task: "task:scrub-guard", anchor: "anchor:scrubguard", words: "BOB-EXCERPT" }, true),
    ],
  });
  await orbit.still();
  const agent = orbit.as({ person: "ann", agent: { id: "alphaino" } }, "agent");
  await rejects(async () => { await agent.call(scrubMentionLinks, { links: ["link-ann"] }); });
  strictEqual(orbit.me.get(mentionLinks, "link-ann")?.words, "ANN-EXCERPT", "an agent cannot scrub mention links");
  const other = await orbit.me.call(scrubMentionLinks, { links: ["link-bob"] }, { press: orbit.press() });
  strictEqual(other.out.scrubbed, 0);
  strictEqual(orbit.me.get(mentionLinks, "link-bob")?.words, "BOB-EXCERPT", "another person's link is left alone");
  const own = await orbit.me.call(scrubMentionLinks, { links: ["link-ann", "link-bob"] }, { press: orbit.press() });
  strictEqual(own.out.scrubbed, 1);
  strictEqual(orbit.me.get(mentionLinks, "link-ann")?.words, "", "own link is scrubbed");
  strictEqual(orbit.me.get(mentionLinks, "link-bob")?.words, "BOB-EXCERPT");
});

test("a team author erasing her shared thread erases its orphaned shared anchor.passages from the shared log and live image", { tags: ["anchor.restart", "store.erase-copies", "store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 801, workspace: "team" });
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  const taskTable = orbit.store.table(tasks);
  const seenTable = orbit.store.table(seen);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:team-shared", { title: "TEAM-SHARED-TASK", ...taskBase }, true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.create",
    do: [anchorTable.change("anchor:teamquote", anchorRow("TEAM-QUOTE-WORDS", "TEAM-BEFORE", "TEAM-AFTER", "TEAM-OLD-QUOTE"), true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:team-shared", { on: "task:team-shared", "anchors/anchor:teamquote": true, last: "comment:team-shared", covered: {} }, true),
      commentTable.change("comment:team-shared", { thread: "thread:team-shared", after: null, about: "anchor:teamquote", said: { text: "TEAM-COMMENT", names: [] } }, true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.set-seen",
    do: [seenTable.change("anchor:teamquote", { checked: "v1", basis: "0123456789abcdef", span: { from: 0, to: 16 }, is: "here" }, true)],
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: threads.id, key: "thread:team-shared" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key).sort(), ["anchor:teamquote", "comment:team-shared", "thread:team-shared"]);
  strictEqual(preview.staying, undefined);
  strictEqual(preview.localCopies, 1);
  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  deepStrictEqual(spec.items, ["thread:team-shared"], "the internal passage stays out of the dialog items");

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  for (const needle of ["TEAM-QUOTE-WORDS", "TEAM-BEFORE", "TEAM-AFTER", "TEAM-OLD-QUOTE", "TEAM-COMMENT"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone from shared log and device files");
  }
  strictEqual(orbit.me.get(passages, "anchor:teamquote"), undefined);
  strictEqual(orbit.store.isErased(passages.id, "anchor:teamquote"), true, "the live image no longer holds the passage");
  strictEqual(orbit.me.get(seen, "anchor:teamquote"), undefined);

  const reopened = await open(t, { seed: 802, disk: disk.fork(), local: local.fork(), workspace: "team" });
  strictEqual(hasTextAnywhere(reopened.disk, reopened.local, "TEAM-QUOTE-WORDS"), false);
  strictEqual(reopened.orbit.me.get(passages, "anchor:teamquote"), undefined);
});

test("a colleague's shared anchor stays when not owned, is refused for direct erase, and is disclosed as staying", { tags: ["anchor.restart", "store.erase-copies", "store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 805, workspace: "team" });
  const taskTable = orbit.store.table(tasks);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  const seenTable = orbit.store.table(seen);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:rights", { title: "RIGHTS-TASK", ...taskBase }, true)],
  });
  await orbit.store.commit({
    by: { person: "bob" }, via: "window", op: "anchor.create",
    do: [anchorTable.change("anchor:otherquote", anchorRow("OTHER-QUOTE-WORDS", "OTHER-BEFORE", "OTHER-AFTER", "OTHER-OLD-QUOTE"), true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:rights", { on: "task:rights", "anchors/anchor:otherquote": true, last: "comment:rights", covered: {} }, true),
      commentTable.change("comment:rights", { thread: "thread:rights", after: null, about: "anchor:otherquote", said: { text: "RIGHTS-COMMENT", names: [] } }, true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.set-seen",
    do: [seenTable.change("anchor:otherquote", { checked: "v1", basis: "0123456789abcdef", span: { from: 0, to: 18 }, is: "here" }, true)],
  });
  await orbit.still();

  await rejects(
    Promise.resolve(orbit.me.call(previewErase, { targets: [{ of: passages.id, key: "anchor:otherquote" }] })),
    { code: "not-allowed" },
    "a colleague's shared anchor gains no erase right",
  );

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: threads.id, key: "thread:rights" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key).sort(), ["comment:rights", "thread:rights"]);
  ok(preview.staying?.some(entry => entry.kind === "items" && entry.why === "rights" && entry.count === 1), "the unerasable colleague anchor is disclosed");
  ok(preview.stayingTargets?.some(one => one.of === passages.id && one.key === "anchor:otherquote"));
  strictEqual(preview.localCopies, 0);

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  strictEqual(hasTextAnywhere(disk, local, "RIGHTS-COMMENT"), false);
  strictEqual(orbit.me.get(passages, "anchor:otherquote")?.read?.words, "OTHER-QUOTE-WORDS");
  ok(orbit.me.get(seen, "anchor:otherquote"));
  ok(hasTextAnywhere(disk, local, "OTHER-QUOTE-WORDS"));
});

test("erasing a shared task with a colleague's surviving reply keeps the thread and both its anchors", { tags: ["anchor.restart", "store.erase-copies", "store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 806, workspace: "team" });
  const taskTable = orbit.store.table(tasks);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:reply-task", { title: "REPLY-TASK-TITLE", ...taskBase }, true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.create",
    do: [
      anchorTable.change("anchor:threadquote", anchorRow("THREAD-QUOTE-WORDS", "THREAD-BEFORE", "THREAD-AFTER", "THREAD-OLD-QUOTE"), true),
      anchorTable.change("anchor:replyquote", anchorRow("REPLY-QUOTE-WORDS", "REPLY-BEFORE", "REPLY-AFTER", "REPLY-OLD-QUOTE"), true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:reply-thread", { on: "task:reply-task", "anchors/anchor:threadquote": true, last: "comment:reply-bob", covered: {} }, true),
      commentTable.change("comment:reply-root", { thread: "thread:reply-thread", after: null, about: "anchor:threadquote", said: { text: "ROOT-COMMENT-GOES", names: [] } }, true),
    ],
  });
  await orbit.store.commit({
    by: { person: "bob" }, via: "window", op: "comment.reply",
    do: [commentTable.change("comment:reply-bob", { thread: "thread:reply-thread", after: "comment:reply-root", about: "anchor:replyquote", said: { text: "BOB-COLLEAGUE-REPLY", names: [] } }, true)],
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:reply-task" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key).sort(), ["comment:reply-root", "task:reply-task"], "thread, colleague reply and both anchors stay");
  const rights = preview.staying?.find(entry => entry.kind === "comments" && entry.why === "rights");
  ok(rights, "the colleague reply is named as staying");
  strictEqual(rights.count, 1);
  for (const stayed of ["thread:reply-thread", "anchor:threadquote", "anchor:replyquote"]) {
    ok(preview.stayingTargets?.some(one => one.key === stayed), stayed + " is kept through the staying reply");
  }

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  strictEqual(hasTextAnywhere(disk, local, "REPLY-TASK-TITLE"), false);
  strictEqual(hasTextAnywhere(disk, local, "ROOT-COMMENT-GOES"), false);
  strictEqual(orbit.me.get(threads, "thread:reply-thread")?.on, "task:reply-task");
  strictEqual(orbit.me.get(comments, "comment:reply-bob")?.said.text, "BOB-COLLEAGUE-REPLY");
  strictEqual(orbit.me.get(passages, "anchor:threadquote")?.read?.words, "THREAD-QUOTE-WORDS");
  strictEqual(orbit.me.get(passages, "anchor:replyquote")?.read?.words, "REPLY-QUOTE-WORDS");
  ok(hasTextAnywhere(disk, local, "THREAD-QUOTE-WORDS"));
  ok(hasTextAnywhere(disk, local, "REPLY-QUOTE-WORDS"));
});
test("erasing a private task erases its comment thread and orphaned quoted passage in one pass", { tags: ["anchor.restart", "store.erase-copies"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 811, carrierKind: "none" });
  const taskTable = orbit.store.table(tasks);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  const seenTable = orbit.store.table(seen);
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:quoted", { title: "QUOTED-TASK-TITLE", ...taskBase }, true)],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "anchor.create",
    do: [anchorTable.change("anchor:taskquote", anchorRow("TASK-QUOTE-WORDS", "TASK-BEFORE", "TASK-AFTER", "TASK-OLD-QUOTE"), true)],
  });
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:taskquote", { on: "task:quoted", "anchors/anchor:taskquote": true, last: "comment:taskquote", covered: {} }, true),
      commentTable.change("comment:taskquote", { thread: "thread:taskquote", after: null, about: "anchor:taskquote", said: { text: "TASK-COMMENT-WITH-QUOTE", names: [] } }, true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.set-seen",
    do: [seenTable.change("anchor:taskquote", { checked: "v1", basis: "0123456789abcdef", span: { from: 0, to: 16 }, is: "here" }, true)],
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:quoted" }] })).out;
  deepStrictEqual(preview.items.map(one => one.key).sort(), ["anchor:taskquote", "comment:taskquote", "task:quoted", "thread:taskquote"]);
  strictEqual(preview.localCopies, 1);

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  for (const needle of ["QUOTED-TASK-TITLE", "TASK-QUOTE-WORDS", "TASK-BEFORE", "TASK-AFTER", "TASK-OLD-QUOTE", "TASK-COMMENT-WITH-QUOTE"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone from every file");
  }
  strictEqual(orbit.me.get(passages, "anchor:taskquote"), undefined);
  strictEqual(orbit.me.get(seen, "anchor:taskquote"), undefined);
});

test("a new reference to an anchor between preview and eraseNow stops with stale and keeps the anchor", { tags: ["anchor.restart", "store.erase-copies", "store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await open(t, { seed: 809, workspace: "team" });
  const taskTable = orbit.store.table(tasks);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  const anchorTable = orbit.store.table(passages);
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:race", { title: "RACE-TASK", ...taskBase }, true)],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "anchor.create",
    do: [
      anchorTable.change("anchor:racequote", anchorRow("RACE-QUOTE-WORDS", "RACE-BEFORE", "RACE-AFTER", "RACE-OLD-QUOTE"), true),
      anchorTable.change("anchor:racequote2", anchorRow("RACE-TWO-WORDS", "RACE-TWO-BEFORE", "RACE-TWO-AFTER", "RACE-TWO-OLD-QUOTE"), true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:race-one", { on: "task:race", "anchors/anchor:racequote": true, last: "comment:race-one", covered: {} }, true),
      commentTable.change("comment:race-one", { thread: "thread:race-one", after: null, about: "anchor:racequote", said: { text: "RACE-ONE-COMMENT", names: [] } }, true),
      threadTable.change("thread:race-two", { on: "task:race", "anchors/anchor:racequote2": true, last: "comment:race-two", covered: {} }, true),
      commentTable.change("comment:race-two", { thread: "thread:race-two", after: null, about: "anchor:racequote2", said: { text: "RACE-TWO-COMMENT", names: [] } }, true),
    ],
  });
  await orbit.still();

  const first = (await orbit.me.call(previewErase, { targets: [{ of: threads.id, key: "thread:race-one" }] })).out;
  deepStrictEqual(first.items.map(one => one.key).sort(), ["anchor:racequote", "comment:race-one", "thread:race-one"]);
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "tasks.create",
    do: [taskTable.change("task:late-private", { title: "LATE-PRIVATE-TASK", "passages/anchor:racequote": { anchor: "anchor:racequote", words: "RACE-REF-WORDS" }, ...taskBase }, true)],
  });
  await orbit.still();
  await rejects(
    Promise.resolve(orbit.me.call(eraseNow, reviewedErase(first), { press: orbit.press() })),
    { code: "stale" },
    "a new private task pointing at the reviewed anchor stops the erase",
  );
  ok(orbit.me.get(passages, "anchor:racequote"), "the anchor is preserved");
  ok(hasTextAnywhere(disk, local, "RACE-QUOTE-WORDS"));
  ok(orbit.me.get(threads, "thread:race-one"));
  ok(orbit.me.get(comments, "comment:race-one"));

  const second = (await orbit.me.call(previewErase, { targets: [{ of: threads.id, key: "thread:race-two" }] })).out;
  deepStrictEqual(second.items.map(one => one.key).sort(), ["anchor:racequote2", "comment:race-two", "thread:race-two"]);
  await privateCommit(orbit, {
    by: { person: "ann" }, via: "window", op: "comment.create",
    do: [
      threadTable.change("thread:late-private", { on: "task:race", "anchors/anchor:racequote2": true, last: "comment:late-private", covered: {} }, true),
      commentTable.change("comment:late-private", { thread: "thread:late-private", after: null, about: "anchor:racequote2", said: { text: "LATE-PRIVATE-COMMENT", names: [] } }, true),
    ],
  });
  await orbit.still();
  await rejects(
    Promise.resolve(orbit.me.call(eraseNow, reviewedErase(second), { press: orbit.press() })),
    { code: "stale" },
    "a new private thread and comment pointing at the reviewed anchor stop the erase",
  );
  ok(orbit.me.get(passages, "anchor:racequote2"), "the second anchor is preserved");
  ok(hasTextAnywhere(disk, local, "RACE-TWO-WORDS"));
  ok(orbit.me.get(threads, "thread:race-two"));
});
