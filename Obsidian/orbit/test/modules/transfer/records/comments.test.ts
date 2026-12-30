import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule, passages } from "../../../../src/contracts/anchor.ts";
import { commentModule, comments, createComment, replyTo, resolveThread, threadOf, threads } from "../../../../src/contracts/comment.ts";
import { oldKinds, type OldKind } from "../../../../src/contracts/old-records.ts";
import { contract, digest, implement, operation, resolveConflict, shape, type Setup } from "../../../../src/kernel/index.ts";
import { canonical } from "../../../../src/shared/old.ts";
import { sha256 } from "../../../../src/kernel/index.ts";
import { Hub } from "../../../kit/world/carriers.ts";
import { createCommentModule } from "../../../../src/modules/comment/index.ts";
import { shownOf, versionOf } from "../../../../src/modules/anchor/rules.ts";
import { parse } from "../../../../src/shared/markdown/parser.ts";
import { checkAuthorRight, checkDeleteRight } from "../../../../src/modules/comment/rules.ts";
import { recordMigrator } from "../../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { listAvailableStores, oldStore } from "./source.ts";

const name = { en: "Bring discussions over", zh: "接管讨论" };
const read = operation({ id: "discussion-import.run", feature: "transfer.import-records", name, what: name, does: "reach", imports: true, agent: "never", input: shape({}), says: () => "run" });
const of = contract({ id: "discussion-import", name, points: [oldKinds], operations: { read } });
const key = (id: string) => `comment:${digest(id)}` as const;

async function setup(store: string, world = new World(), personOverride?: string) {
  const state = oldStore(store), { host, expected } = state;
  const person = personOverride ?? (expected.edition === "team" ? "linwei" : "me");
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const device = new Device(world, [
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    { of: anchorModule, load: () => import("../../../../src/modules/anchor/index.ts") },
    { of, load: async () => ({ default: implement(of, context => {
      const readers = Promise.withResolvers<readonly OldKind[]>();
      context.items(oldKinds, items => readers.resolve(Promise.all(items.map(item => item.load()))));
      return { operations: { read: { async run(_, turn) {
        const kinds = await readers.promise;
        assert.deepEqual(kinds.map(k => k.writer.of.id).sort(), [passages.id, comments.id, threads.id]);
        result = await recordMigrator(host, turn, kinds)({ edition: expected.edition, missingFields: [], dryRun: false });
      } } } };
    }) }) },
  ], person);
  device.setup = (): Setup => ({ person, workspace: { kind: host.workspace, name: "" }, environment: { role: "maintainer" } });
  const orbit = await device.open();
  async function run() {
    await world.finish(orbit.me.call(read, {}, { press: orbit.press() }));
    return result;
  }
  return { ...state, device, world, orbit, run, person };
}

test("each historical store keeps the words, writers, dates, reactions and selected passage of every discussion", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async t => {
  for (const store of listAvailableStores()) {
    const { device, orbit: { me }, expected, run, reports } = await setup(store);
    await run();
    for (const root of expected.collections.comments) {
      const first = key(root.oldId), thread = me.get(threads, threadOf(first));
      assert.ok(thread, store + " " + root.oldId);
      assert.equal(thread.resolved === true, root.state === "resolved", store + " " + root.oldId);
      for (const post of [root, ...root.answers]) {
        const row = me.get(comments, key(post.oldId));
        assert.ok(row, store + " " + post.oldId);
        assert.equal(row.thread, thread.thread);
        if (post.fieldConflicts?.text) {
          const alternatives = row.$.open.flatMap(o => o.is === "other-value" && o.field === "said" ? [(o.value as { text: string }).text] : []);
          assert.deepEqual([row.said.text, ...alternatives].sort(), post.fieldConflicts.text.map((v: { value: string }) => v.value).sort());
        } else assert.equal(row.said.text, post.text);
        assert.ok(row.$.made.old);
        assert.equal(row.$.made.at, post.when);
        assert.equal(row.$.made.by?.person, post.who ?? "me");
        assert.equal(row.$.made.by?.agent?.id, post.agent?.harness);
        assert.equal(row.$.made.by?.agent?.model, post.agent?.model);
        for (const reaction of post.reactions ?? []) assert.equal(row.reactions[reaction.who], reaction.value);
      }
      if (root.quote) {
        const passage = me.get(passages, thread.anchors[0]!);
        assert.equal(passage?.old?.first.quote, root.quote);
        assert.equal(passage?.old?.last, null);
        if (expected.edition === "personal") assert.ok(passage?.old?.first.headings.length);
      } else assert.equal(thread.anchors.length, 0);
    }
    const counts = reports.at(-1)!.counts.find(c => c.kind === comments.id)!;
    const taken = [...me.all(comments)].length + counts.deleted, held = counts.waiting + counts.unread;
    assert.equal(counts.seen, counts.here + counts.deleted + held);
    const { decisions, purged } = expected.collections as typeof expected.collections & {
      decisions?: { oldId: string; answers?: { oldId: string; text: string }[] }[];
      purged?: { targets: { kind: string; oldId: string }[] }[];
    };
    let before = expected.collections.comments.reduce((n, root) => n + 1 + root.answers.length, 0);
    for (const item of decisions ?? []) for (const answer of item.answers ?? []) {
      before++;
      assert.equal(me.get(comments, key(answer.oldId))?.said.text, answer.text);
      assert.equal(me.get(threads, threadOf(key(answer.oldId)))?.on, "decision:" + item.oldId);
    }
    for (const target of (purged ?? []).flatMap(p => p.targets).filter(e => e.kind === "comment")) {
      before++;
      assert.equal(me.fate(comments, key(target.oldId)), "deleted");
    }
    assert.equal(before, taken + held, store);
    t.diagnostic([store, before, taken, held].join(" "));
    assert.deepEqual((await run()).added, [], store);
    await device.close();
  }
});

for (const store of ["team-dev23", "personal-0.0.12"]) {
  test(store + ": sharing the old name grants no editing or deletion, but a reply and resolution are possible", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async () => {
    const { device, world, orbit: { me }, expected, run, person } = await setup(store);
    await run();
    const post = me.get(comments, key(expected.collections.comments[0]!.oldId))!;
    assert.equal(checkAuthorRight(post, { person }), "old-record");
    assert.equal(checkDeleteRight(post, { person }), "old-record");
    const thread = post.thread!;
    await world.finish(me.call(replyTo, { thread, after: post.comment, text: "A new reply" }));
    await world.finish(me.call(resolveThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
    assert.equal(me.get(threads, thread)?.resolved, true);
    assert.deepEqual((await run()).added, []);
    assert.equal(me.get(threads, thread)?.resolved, true);
    await device.close();
  });
}

test("private words and replies stay outside the log and report until the page is shared", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async () => {
  const { run, device, host, expected, reports, orbit: { me } } = await setup("personal-0.0.12");
  const [root] = expected.collections.comments;
  const file = host.file;
  host.private = path => path === root!.page;
  host.file = () => null;
  assert.deepEqual((await run()).added, []);
  assert.equal(reports[0]!.private?.counts.find(c => c.kind === comments.id)?.waiting, 5);
  assert.equal(reports[0]!.counts.find(c => c.kind === comments.id)?.seen, 0);
  assert.ok(!JSON.stringify(reports[0]).includes(root!.text));
  assert.equal([...me.all(passages)].length, 0);
  host.private = () => false;
  host.file = file;
  await run();
  assert.equal([...me.all(comments)].length, 5);
  await device.close();
});

test("a reader reports unreadable words, preserves new fields, and never guesses between repeated passages", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async () => {
  const { run, device, expected, files, reports, orbit: { me } } = await setup("personal-0.0.12");
  const [root] = expected.collections.comments, reply = root!.answers[0];
  const raw = JSON.parse(files.get(root!.oldFile)!.toString());
  raw.patch.future = { text: "kept aside" };
  files.set(root!.oldFile, Buffer.from(JSON.stringify(raw)));
  const damaged = files.get(reply.oldFile)!.toString().slice(0, -5);
  files.set(reply.oldFile, Buffer.from(damaged));
  await run();
  const report = reports[0]!;
  assert.equal(report.remarks.find(r => r.path === reply.oldFile)?.words, damaged);
  assert.deepEqual(report.later.get(key(root!.oldId)), { future: raw.patch.future });
  const thread = me.get(threads, threadOf(key(root!.oldId)))!;
  const row = me.get(passages, thread.anchors[0]!)!;
  const tree = parse([root!.quote, root!.quote].join("\n\n"));
  const shown = shownOf({ file: row.file!, version: versionOf(tree), tree }, row, null, () => true);
  assert.equal(shown.target, null);
  assert.notEqual(shown.standing.is, "here");
  assert.equal(me.get(comments, key(root!.oldId))?.said.text, root!.text);
  await device.close();
});

test("a stop, a late reply, a dev.23 edit and a missing file neither duplicate nor delete anything", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async () => {
  const { run, files, expected, device, host, reports, orbit: { me } } = await setup("team-dev23");
  const root = expected.collections.comments[0]!, original = files.get(root.oldFile)!;
  const post = JSON.parse(original.toString()), first = key(root.oldId);
  const reply = root.answers[0], late = files.get(reply.oldFile)!;
  files.delete(reply.oldFile);
  let stop = true;
  host.pause = async () => {
    if (stop && [...me.all(comments)].length) {
      stop = false;
      throw new Error("Interrupted after a write");
    }
  };
  await assert.rejects(run);
  assert.equal(stop, false);
  await run();
  assert.equal(me.get(comments, key(reply.oldId)), undefined);
  files.set(reply.oldFile, late);
  const edit = { ...post, id: "89999999-1111-4000-8000-000000000001", parents: [post.id], patch: { text: "Edited on dev.23" } };
  files.set(root.oldFile.replace(post.id, edit.id), Buffer.from(JSON.stringify(edit)));
  await run();
  assert.equal(me.get(comments, first)?.said.text, edit.patch.text);
  assert.equal(me.get(comments, key(reply.oldId))?.after, first);
  assert.equal([...me.all(comments)].length, 7);
  files.delete(root.oldFile);
  await run();
  assert.equal(me.fate(comments, first), "here");
  assert.ok(reports.at(-1)!.remarks.some(r => r.is === "missing" && r.id === first));
  files.set(root.oldFile, original);
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("10,000 old comments yield between batches and a person can write before the import ends", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async t => {
  const { run, files, expected, host, world, device, orbit: { me } } = await setup("personal-0.0.12");
  const root = expected.collections.comments[0]!, path = root.answers[0].oldFile;
  const reply = JSON.parse(files.get(path)!.toString()), size = 10_000;
  for (const p of files.keys()) if (p.includes("/comments/") && p !== root.oldFile) files.delete(p);
  for (let i = 1; i < size; i++) {
    const id = "b" + reply.id.slice(1, -12) + i.toString(16).padStart(12, "0");
    const entityId = "a" + id.slice(1);
    files.set(path.replace(reply.id, id), Buffer.from(JSON.stringify({ ...reply, id, entityId })));
  }
  let seen = 0, previous = 0, turns = 0, edited = 0, longest = 0;
  const start = performance.now();
  let last = start;
  host.progress = row => { if (row.kind === comments.id) seen = row.seen; };
  host.pause = async () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    turns++;
    assert.ok(seen - previous <= 32);
    previous = seen;
    if (!edited && seen >= size / 2) {
      await me.call(createComment, { on: { item: "file:it12bhwxblp5xmmv" }, text: "Sent while importing" });
      edited = seen;
    }
    await world.pause(1);
  };
  await run();
  assert.ok(edited >= size / 2 && edited < size);
  assert.equal([...me.all(comments)].length, size + 1);
  t.diagnostic(`${size} comments, ${Math.round(performance.now() - start)} ms, ${turns} pauses, longest ${Math.round(longest)} ms, wrote at ${edited}`);
  await device.close();
});

test("a late reopen follows the old resolution; a forged edit cannot replace the writer's words", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, expected, device, reports, orbit: { me } } = await setup("team-dev23");
  const root = expected.collections.comments.find(r => r.state === "resolved" && !r.packed)!;
  const keyOfThread = threadOf(key(root.oldId));
  const parent = [...files.entries()].filter(([p]) => p.includes("/log/events/"))
    .map(([, b]) => JSON.parse(b.toString())).find(e => e.entityId === root.oldId && e.patch.resolved);
  const update = { ...parent, parents: [parent.id], at: "2026-10-01T00:00:00.000Z", patch: { resolved: false } };
  const path = root.oldFile.replace(/[^/]+\.json$/, "89999999-1111-4000-8000-000000000002.json");
  update.id = path.split("/").at(-1)!.slice(0, -5);
  await run();
  assert.equal(me.get(threads, keyOfThread)?.resolved, true);
  files.set(path, Buffer.from(JSON.stringify(update)));
  await run();
  assert.equal(me.get(threads, keyOfThread)?.resolved, null);
  const forged = JSON.stringify({ ...update, actor: "stranger", patch: { text: "Not the writer" } });
  files.set(path, Buffer.from(forged));
  await run();
  assert.equal(me.get(comments, key(root.oldId))?.said.text, root.text);
  assert.ok(reports.at(-1)!.remarks.some(r => r.words?.includes(forged)));
  await device.close();
});

test("only a selection bound to the latest anchor is kept, with its own writer and date", { tags: ["anchor.legacy-records"] }, async () => {
  const { run, files, expected, device, orbit: { me } } = await setup("team-dev23");
  const root = expected.collections.comments[0]!, path = root.hintFiles[0];
  const selected = JSON.parse(files.get(path)!.toString());
  selected.source = "selected";
  files.set(path, Buffer.from(JSON.stringify(selected)));
  await run();
  const anchor = me.get(threads, threadOf(key(root.oldId)))!.anchors[0]!;
  const row = me.get(passages, anchor)!;
  assert.equal(row.old?.last?.from, selected.from);
  assert.equal(row.old?.last?.before, selected.prefix);
  assert.equal(row.$.last.by?.person, selected.writer);
  assert.equal(row.$.last.at, selected.at);
  selected.anchorHash = "0".repeat(64);
  selected.from++;
  selected.to++;
  files.set(path, Buffer.from(JSON.stringify(selected)));
  assert.deepEqual((await run()).added, []);
  assert.equal(me.get(passages, anchor)?.old?.last?.from, selected.from - 1);
  await device.close();
});

test("clock skew does not reverse edits or turn a later deletion into a missing comment", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, expected, device, orbit: { me } } = await setup("personal-0.0.12");
  const root = expected.collections.comments[0]!, path = root.oldFile;
  const event = JSON.parse(files.get(path)!.toString());
  const add = (suffix: number, patch: object) => {
    const id = "79899999-1111-4000-8000-00000000000" + suffix;
    const at = "2026-09-0" + (9 - suffix) + "T13:00:00.000Z";
    const next = { ...event, id, parents: [event.id], at, patch: { authors: event.patch.authors, ...patch } };
    files.set(path.replace(/[^/]+\.json$/, id + ".json"), Buffer.from(JSON.stringify(next)));
    event.id = id;
  };
  add(1, { text: "First edit" });
  add(2, { text: "Second edit, earlier clock" });
  await run();
  assert.equal(me.get(comments, key(root.oldId))?.said.text, "Second edit, earlier clock");
  add(3, { deleted: true });
  await run();
  assert.equal(me.fate(comments, key(root.oldId)), "deleted");
  add(4, { text: "Later words" });
  const result = await run();
  assert.ok(result.warnings.includes("deleted-here"));
  assert.equal(me.fate(comments, key(root.oldId)), "deleted");
  await device.close();
});

test("a decision owner's closing post keeps its words and resolves earlier roots", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, expected, device, orbit: { me } } = await setup("team-dev23");
  const [path, bytes] = [...files.entries()].find(([p, b]) => p.includes("/log/events/") && b.includes('"comment"') && b.includes('"decisionId"'))!;
  const post = JSON.parse(bytes.toString()), decision = (expected.collections as unknown as { decisions: { oldId: string; who: string }[] }).decisions.find(d => d.oldId === post.patch.decisionId)!;
  const closing = { ...post, id: "99899999-1111-4000-8000-000000000001", entityId: "99899999-1111-4000-8000-000000000002",
    at: "2026-12-01T20:00:00.000Z", actor: decision.who, patch: { ...post.patch, text: "The decision is final.", owner: decision.who, authors: [decision.who], resolved: true } };
  files.set(path.replace(post.id, closing.id), Buffer.from(JSON.stringify(closing)));
  await run();
  assert.equal(me.get(comments, key(closing.entityId))?.said.text, closing.patch.text);
  assert.equal(me.get(threads, threadOf(key(post.entityId)))?.resolved, true);
  await device.close();
});

const u = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const addJson = (files: Map<string, Buffer>, path: string, value: unknown) =>
  files.set(path, Buffer.from(JSON.stringify(value)));

test("blocker 1: purge receipts with reaction/ballot tuples purge roots and cascade to offline replies", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, device, reports, orbit: { me } } = await setup("team-dev23");
  const rootId = u(101), replyId = u(102), nestedId = u(103), decId = u(104), decCommentId = u(105);
  const anchor = { kind: "document", path: "Docs/公开手册.md" };
  addJson(files, `Collaboration/log/events/2026-09/${u(201)}.json`, {
    schema: 1, id: u(201), entity: "comment", entityId: rootId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: rootId, parentId: "", anchor, text: "Purged root with reaction", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(202)}.json`, {
    schema: 1, id: u(202), entity: "reaction", entityId: `${rootId}--chenmo`, actor: "chenmo", at: "2026-09-10T10:01:00.000Z", parents: [],
    patch: { owner: "chenmo", commentId: rootId, value: "like" },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(203)}.json`, {
    schema: 1, id: u(203), entity: "comment", entityId: replyId, actor: "mayabrooks", at: "2026-09-10T10:02:00.000Z", parents: [],
    patch: { owner: "mayabrooks", taskId: "", decisionId: "", documentId: rootId, parentId: rootId, text: "Offline reply to purged root", authors: ["mayabrooks"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(204)}.json`, {
    schema: 1, id: u(204), entity: "comment", entityId: nestedId, actor: "chenmo", at: "2026-09-10T10:03:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: "", decisionId: "", documentId: rootId, parentId: replyId, text: "Nested offline reply", authors: ["chenmo"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(205)}.json`, {
    schema: 1, id: u(205), entity: "comment", entityId: decCommentId, actor: "linwei", at: "2026-09-10T10:04:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: decId, documentId: "", parentId: "", text: "Comment under purged decision", authors: ["linwei"] },
  });
  const purgePath = `Collaboration/log/purged/${u(206)}.json`;
  addJson(files, purgePath, {
    schema: 1, id: u(206), actor: "linwei", at: "2026-09-10T10:10:00.000Z",
    entities: [["comment", rootId], ["reaction", `${rootId}--chenmo`], ["decision", decId], ["ballot", `${decId}--chenmo`]],
  });
  await run();
  assert.equal(me.fate(comments, key(rootId)), "deleted");
  assert.equal(me.fate(comments, key(replyId)), "deleted");
  assert.equal(me.fate(comments, key(nestedId)), "deleted");
  assert.equal(me.fate(comments, key(decCommentId)), "deleted");
  assert.equal(reports[0]!.remarks.some(r => r.path === purgePath), false);
  await device.close();
});

test("blocker 2: unmatched pages wait named without words and broken private records never leak words", { tags: ["comment.legacy-records", "anchor.legacy-records"] }, async () => {
  const { run, files, host, device, reports, orbit: { me } } = await setup("team-dev23");
  const baseFile = host.file, basePrivate = host.private, baseMoved = host.moved;
  host.file = (path, at) => path === "Docs/NotSyncedYet.md" || path.startsWith("私有/") ? null : baseFile(path, at);
  host.private = path => path.startsWith("私有/") || basePrivate(path);
  host.moved = (path, at) => path === "Docs/MovedPrivate.md" ? "私有/MovedPrivate.md" : baseMoved(path, at);
  const unRoot = u(301), unReply = u(302), privRoot = u(303), privReply = u(304), movedRoot = u(305);
  addJson(files, `Collaboration/log/events/2026-09/${u(311)}.json`, {
    schema: 1, id: u(311), entity: "comment", entityId: unRoot, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: unRoot, parentId: "", anchor: { kind: "document", path: "Docs/NotSyncedYet.md" }, text: "UNMATCHED_SECRET_ROOT", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(312)}.json`, {
    schema: 1, id: u(312), entity: "comment", entityId: unReply, actor: "chenmo", at: "2026-09-10T10:01:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: "", decisionId: "", documentId: unRoot, parentId: unRoot, text: "UNMATCHED_SECRET_REPLY", authors: ["chenmo"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(313)}.json`, {
    schema: 1, id: u(313), entity: "comment", entityId: privRoot, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(399)],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: privRoot, parentId: "", anchor: { kind: "document", path: "私有/DamagedPrivate.md" }, text: "TOP_SECRET_BROKEN_EVENT", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(314)}.json`, {
    schema: 1, id: u(314), entity: "comment", entityId: privReply, actor: "linwei", at: "2026-09-10T10:03:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: privRoot, parentId: privRoot, text: "TOP_SECRET_BROKEN_REPLY", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(315)}.json`, {
    schema: 1, id: u(315), entity: "comment", entityId: movedRoot, actor: "linwei", at: "2026-09-10T10:04:00.000Z", parents: [u(398)],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: movedRoot, parentId: "", anchor: { kind: "document", path: "Docs/MovedPrivate.md" }, text: "TOP_SECRET_MOVED_PRIVATE", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/state/anchors/${privRoot}--linwei--11111111.json`, {
    schema: 1, topicId: privRoot, writer: "linwei", device: "11111111", source: "unknown", anchorHash: "0".repeat(64),
    at: "2026-09-10T10:05:00.000Z", path: "私有/DamagedPrivate.md", textHash: "0".repeat(64), from: 0, to: 10, quote: "TOP_SECRET_HINT_QUOTE", prefix: "", suffix: "",
  });
  await run();
  const report = reports[0]!;
  const allJson = JSON.stringify(report);
  assert.ok(!allJson.includes("UNMATCHED_SECRET_"));
  assert.ok(!allJson.includes("TOP_SECRET_"));
  const cCount = report.counts.find(c => c.kind === comments.id)!;
  assert.equal(cCount.waiting, 2);
  assert.equal(cCount.unread, 0);
  assert.ok(report.remarks.some(r => r.is === "waiting" && r.path === "Docs/NotSyncedYet.md" && !r.words));
  assert.equal(report.remarks.some(r => r.path?.includes("DamagedPrivate") || r.path?.includes("MovedPrivate")), false);
  assert.equal(report.private?.counts.find(c => c.kind === comments.id)?.waiting, 3);
  assert.equal(report.private?.counts.find(c => c.kind === passages.id)?.waiting, 1);
  host.file = (path, at) => path === "Docs/NotSyncedYet.md" ? "file:Docs/NotSyncedYet.md" : baseFile(path, at);
  await run();
  assert.equal(me.get(comments, key(unRoot))?.said.text, "UNMATCHED_SECRET_ROOT");
  assert.equal(me.get(comments, key(unReply))?.said.text, "UNMATCHED_SECRET_REPLY");
  await device.close();
});

test("blocker 3: settled conflict survives reactions, multi-step fork stays, delete beats concurrent edit, post-delete restore surfaces words", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, world, device, reports, orbit } = await setup("team-dev23");
  const { me } = orbit;
  const conflictId = u(401), forkId = u(402), delEditId = u(403), restoreId = u(404);
  const docAnchor = (id: string) => ({ kind: "document", path: "Docs/公开手册.md" });
  addJson(files, `Collaboration/log/events/2026-09/${u(410)}.json`, {
    schema: 1, id: u(410), entity: "comment", entityId: conflictId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: conflictId, parentId: "", anchor: docAnchor(conflictId), text: "Base", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(411)}.json`, {
    schema: 1, id: u(411), entity: "comment", entityId: conflictId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(410)],
    patch: { text: "Version B", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(412)}.json`, {
    schema: 1, id: u(412), entity: "comment", entityId: conflictId, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(410)],
    patch: { text: "Version A", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(420)}.json`, {
    schema: 1, id: u(420), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: forkId, parentId: "", anchor: docAnchor(forkId), text: "Fork base", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(421)}.json`, {
    schema: 1, id: u(421), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:03:00.000Z", parents: [u(420)],
    patch: { text: "Device B words", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(430)}.json`, {
    schema: 1, id: u(430), entity: "comment", entityId: delEditId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: delEditId, parentId: "", anchor: docAnchor(delEditId), text: "Before delete", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(431)}.json`, {
    schema: 1, id: u(431), entity: "comment", entityId: delEditId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(430)],
    patch: { deleted: true, authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(432)}.json`, {
    schema: 1, id: u(432), entity: "comment", entityId: delEditId, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(430)],
    patch: { text: "Concurrent edit after delete time", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(440)}.json`, {
    schema: 1, id: u(440), entity: "comment", entityId: restoreId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: restoreId, parentId: "", anchor: docAnchor(restoreId), text: "Soft deleted then restored", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(441)}.json`, {
    schema: 1, id: u(441), entity: "comment", entityId: restoreId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(440)],
    patch: { deleted: true, authors: ["linwei"] },
  });
  await run();
  assert.equal(me.fate(comments, key(delEditId)), "deleted");
  assert.equal(device.orbit.store.lookUp.deleted(comments, key(delEditId))?.said.text, "Concurrent edit after delete time");
  assert.equal(me.fate(comments, key(restoreId)), "deleted");
  const conflicted = me.get(comments, key(conflictId))!;
  assert.equal(conflicted.said.text, "Version A");
  const rivalB = conflicted.$.open.find((o): o is Extract<typeof o, { is: "other-value" }> => o.is === "other-value" && o.field === "said")!;
  assert.ok(rivalB);
  await world.finish(me.call(resolveConflict, { of: comments.id, key: key(conflictId), field: "said", take: rivalB.wrote.act }, { expect: conflicted.$.revision, press: orbit.press() }));
  assert.equal(me.get(comments, key(conflictId))?.said.text, "Version B");
  assert.equal(me.get(comments, key(conflictId))?.$.open.length, 0);
  addJson(files, `Collaboration/log/events/2026-09/${u(413)}.json`, {
    schema: 1, id: u(413), entity: "reaction", entityId: `${conflictId}--chenmo`, actor: "chenmo", at: "2026-09-10T10:05:00.000Z", parents: [],
    patch: { owner: "chenmo", commentId: conflictId, value: "like" },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(422)}.json`, {
    schema: 1, id: u(422), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(420)],
    patch: { text: "Device A step 1", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(423)}.json`, {
    schema: 1, id: u(423), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(422)],
    patch: { text: "Device A final", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(442)}.json`, {
    schema: 1, id: u(442), entity: "comment", entityId: restoreId, actor: "linwei", at: "2026-09-10T10:05:00.000Z", parents: [u(441)],
    patch: { deleted: false, authors: ["linwei"] },
  });
  const second = await run();
  const afterConflict = me.get(comments, key(conflictId))!;
  assert.equal(afterConflict.said.text, "Version B");
  assert.deepEqual(afterConflict.$.open, []);
  assert.equal(afterConflict.reactions.chenmo, "like");
  const forked = me.get(comments, key(forkId))!;
  const forkTexts = [forked.said.text, ...forked.$.open.flatMap(o => o.is === "other-value" && o.field === "said" ? [(o.value as { text: string }).text] : [])].sort();
  assert.deepEqual(forkTexts, ["Device A final", "Device B words"]);
  assert.equal(me.fate(comments, key(restoreId)), "deleted");
  assert.ok(second.warnings.includes("deleted-here"));
  assert.ok(reports.at(-1)!.remarks.some(r => r.is === "deleted-here" && r.id === key(restoreId) && r.words?.includes("Soft deleted then restored")));
  addJson(files, `Collaboration/log/events/2026-09/${u(414)}.json`, {
    schema: 1, id: u(414), entity: "comment", entityId: conflictId, actor: "linwei", at: "2026-09-10T10:03:00.000Z", parents: [u(410)],
    patch: { text: "Version C from offline colleague", authors: ["linwei"] },
  });
  await run();
  const afterUnseen = me.get(comments, key(conflictId))!;
  assert.equal(afterUnseen.said.text, "Version B");
  assert.deepEqual(afterUnseen.$.open, []);
  assert.ok(reports.at(-1)!.remarks.some(r => r.is === "earlier" && r.id === key(conflictId) && r.words?.includes("Version C from offline colleague")));
  await device.close();
});

test("blocker 3 (two devices): colleague switching later brings offline fork without losing either wording or rolling back newer state", { tags: ["comment.legacy-records"] }, async () => {
  const world = new World(), hub = new Hub(world);
  const a = await setup("team-dev23", world, "linwei"), b = await setup("team-dev23", world, "chenmo");
  const forkId = u(450), staleId = u(451);
  const base = (id: string, ev: string, text: string) => ({
    schema: 1, id: ev, entity: "comment", entityId: id, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: id, parentId: "", anchor: { kind: "document", path: "Docs/公开手册.md" }, text, authors: ["linwei"] },
  });
  for (const side of [a, b]) {
    addJson(side.files, `Collaboration/log/events/2026-09/${u(460)}.json`, base(forkId, u(460), "Fork root"));
    addJson(side.files, `Collaboration/log/events/2026-09/${u(470)}.json`, base(staleId, u(470), "Stale root"));
  }
  addJson(b.files, `Collaboration/log/events/2026-09/${u(461)}.json`, {
    schema: 1, id: u(461), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:03:00.000Z", parents: [u(460)],
    patch: { text: "Colleague B edit", authors: ["linwei"] },
  });
  addJson(a.files, `Collaboration/log/events/2026-09/${u(462)}.json`, {
    schema: 1, id: u(462), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(460)],
    patch: { text: "Colleague A step 1", authors: ["linwei"] },
  });
  addJson(a.files, `Collaboration/log/events/2026-09/${u(463)}.json`, {
    schema: 1, id: u(463), entity: "comment", entityId: forkId, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(462)],
    patch: { text: "Colleague A step 2", authors: ["linwei"] },
  });
  addJson(b.files, `Collaboration/log/events/2026-09/${u(471)}.json`, {
    schema: 1, id: u(471), entity: "comment", entityId: staleId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(470)],
    patch: { text: "Stale step 1", authors: ["linwei"] },
  });
  addJson(b.files, `Collaboration/log/events/2026-09/${u(472)}.json`, {
    schema: 1, id: u(472), entity: "comment", entityId: staleId, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(471)],
    patch: { text: "Stale final", authors: ["linwei"] },
  });
  addJson(a.files, `Collaboration/log/events/2026-09/${u(471)}.json`, {
    schema: 1, id: u(471), entity: "comment", entityId: staleId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(470)],
    patch: { text: "Stale step 1", authors: ["linwei"] },
  });
  await b.run();
  const meet = async () => {
    for (const side of [b, a, b, a]) {
      await world.finish(hub.meet(side.device, "sync"));
      await world.finish(side.device.orbit.still());
    }
  };
  await meet();
  await a.run();
  await meet();
  const rowFork = a.orbit.me.get(comments, key(forkId))!;
  const texts = [rowFork.said.text, ...rowFork.$.open.flatMap(o => o.is === "other-value" && o.field === "said" ? [(o.value as { text: string }).text] : [])].sort();
  assert.deepEqual(texts, ["Colleague A step 2", "Colleague B edit"]);
  const rowStale = a.orbit.me.get(comments, key(staleId))!;
  assert.equal(rowStale.said.text, "Stale final");
  assert.deepEqual(rowStale.$.open, []);
  assert.deepEqual((await a.run()).added, []);
  assert.deepEqual((await b.run()).added, []);
  await a.device.close();
  await b.device.close();
});

test("blocker 4: oldThreads leaves task/decision claims unclaimed, orders resolved vs post-resolution reply, and handles Markdown task pages and admins", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, device, reports, orbit: { me } } = await setup("team-dev23");
  const rootLate = u(501), replyLate = u(502);
  addJson(files, `Collaboration/log/events/2026-09/${u(511)}.json`, {
    schema: 1, id: u(511), entity: "comment", entityId: rootLate, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: rootLate, parentId: "", anchor: { kind: "document", path: "Docs/公开手册.md" }, text: "Resolved before reply", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(512)}.json`, {
    schema: 1, id: u(512), entity: "comment", entityId: rootLate, actor: "linwei", at: "2026-09-10T10:05:00.000Z", parents: [u(511)],
    patch: { resolved: true, authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(513)}.json`, {
    schema: 1, id: u(513), entity: "comment", entityId: replyLate, actor: "chenmo", at: "2026-09-10T10:10:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: "", decisionId: "", documentId: rootLate, parentId: rootLate, text: "Reply after resolution", authors: ["chenmo"] },
  });
  const journalTaskId = u(540);
  addJson(files, `Collaboration/log/events/2026-09/${u(541)}.json`, {
    schema: 1, id: u(541), entity: "task", entityId: journalTaskId, actor: "linwei", at: "2026-09-10T09:00:00.000Z", parents: [],
    patch: { owner: "linwei", assignees: ["mayabrooks"], title: "Synthetic journal task" },
  });
  const mdTaskId = "30000000-0000-4000-8000-000000000007";
  const pageTaskId = "30000000-0000-4000-8000-000000000005";
  const multiAssigneeTaskId = "30000000-0000-4000-8000-000000000002";
  const taskRoot1 = u(521), taskClose1 = u(522), taskRoot2 = u(523), taskClose2 = u(524), taskRoot3 = u(525), taskClose3 = u(526);
  addJson(files, `Collaboration/log/events/2026-09/${u(531)}.json`, {
    schema: 1, id: u(531), entity: "comment", entityId: taskRoot1, actor: "chenmo", at: "2026-09-10T11:00:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: mdTaskId, decisionId: "", documentId: "", parentId: "", text: "Question on single-file MD task", authors: ["chenmo"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(532)}.json`, {
    schema: 1, id: u(532), entity: "comment", entityId: taskClose1, actor: "mayabrooks", at: "2026-09-10T11:05:00.000Z", parents: [],
    patch: { owner: "mayabrooks", taskId: mdTaskId, decisionId: "", documentId: "", parentId: "", text: "Assignee closing post", resolved: true, authors: ["mayabrooks"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(533)}.json`, {
    schema: 1, id: u(533), entity: "comment", entityId: taskRoot2, actor: "chenmo", at: "2026-09-10T12:00:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: pageTaskId, decisionId: "", documentId: "", parentId: "", text: "Question on task closed by admin", authors: ["chenmo"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(534)}.json`, {
    schema: 1, id: u(534), entity: "comment", entityId: taskClose2, actor: "linwei", at: "2026-09-10T12:05:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: pageTaskId, decisionId: "", documentId: "", parentId: "", text: "Admin closing post", resolved: true, authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(535)}.json`, {
    schema: 1, id: u(535), entity: "comment", entityId: taskRoot3, actor: "mayabrooks", at: "2026-09-10T13:00:00.000Z", parents: [],
    patch: { owner: "mayabrooks", taskId: multiAssigneeTaskId, decisionId: "", documentId: "", parentId: "", text: "Question on multi-assignee task", authors: ["mayabrooks"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(536)}.json`, {
    schema: 1, id: u(536), entity: "comment", entityId: taskClose3, actor: "chenmo", at: "2026-09-10T13:05:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: multiAssigneeTaskId, decisionId: "", documentId: "", parentId: "", text: "Second assignee closing post", resolved: true, authors: ["chenmo"] },
  });
  await run();
  const report = reports[0]!;
  assert.ok(!report.remarks.some(r => r.is === "unknown" && r.field === "decision"));
  assert.ok(report.remarks.some(r => r.is === "unknown" && r.field === "task"));
  const lateThread = me.get(threads, threadOf(key(rootLate)))!;
  assert.equal(lateThread.resolved, null);
  assert.ok(lateThread.$.open.some(o => o.is === "in-question" && o.field === "resolved" && o.since.includes("last")));
  assert.equal(me.get(threads, threadOf(key(taskRoot1)))?.resolved, true);
  assert.equal(me.get(threads, threadOf(key(taskRoot2)))?.resolved, true);
  assert.equal(me.get(threads, threadOf(key(taskRoot3)))?.resolved, true);
  await device.close();
});

test("blocker 5: dev.23 log/admin and Layout 1 admin receipts are claimed and attribute actions to receipt.admin", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, device, reports, orbit: { me } } = await setup("team-dev23");
  const c1 = u(601), e1 = u(611), e2 = u(612), c2 = u(602), e3 = u(613), e4 = u(614);
  addJson(files, `Collaboration/log/events/2026-09/${e1}.json`, {
    schema: 1, id: e1, entity: "comment", entityId: c1, actor: "mayabrooks", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "mayabrooks", taskId: "", decisionId: "", documentId: c1, parentId: "", anchor: { kind: "document", path: "Docs/公开手册.md" }, text: "Admin resolved via Layout 2 receipt", authors: ["mayabrooks"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${e2}.json`, {
    schema: 1, id: e2, entity: "comment", entityId: c1, actor: "mayabrooks", at: "2026-09-10T10:05:00.000Z", parents: [e1],
    patch: { resolved: true },
  });
  const rec2 = `Collaboration/log/admin/2026-09/${e2}.json`;
  addJson(files, rec2, { schema: 1, event: e2, entity: "comment", entityId: c1, admin: "linwei", owner: "mayabrooks", at: "2026-09-10T10:05:00.000Z" });
  addJson(files, `Agent/collaboration/events/2026-09/${e3}.json`, {
    schema: 1, id: e3, entity: "comment", entityId: c2, actor: "chenmo", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "chenmo", taskId: "", decisionId: "", documentId: c2, parentId: "", anchor: { kind: "document", path: "Docs/公开手册.md" }, text: "Admin resolved via Layout 1 receipt", authors: ["chenmo"] },
  });
  addJson(files, `Agent/collaboration/events/2026-09/${e4}.json`, {
    schema: 1, id: e4, entity: "comment", entityId: c2, actor: "chenmo", at: "2026-09-10T10:06:00.000Z", parents: [e3],
    patch: { resolved: true },
  });
  const rec1 = `Agent/collaboration/admin/2026-09/${e4}.json`;
  addJson(files, rec1, { schema: 1, event: e4, entity: "comment", entityId: c2, admin: "linwei", owner: "chenmo", at: "2026-09-10T10:06:00.000Z" });
  const taskRec = `Collaboration/log/admin/2026-09/${u(615)}.json`;
  addJson(files, taskRec, { schema: 1, event: u(615), entity: "task", entityId: u(616), admin: "linwei", owner: "chenmo", at: "2026-09-10T10:07:00.000Z" });
  await run();
  const report = reports[0]!;
  assert.equal(report.remarks.some(r => r.path === rec2 || r.path === rec1), false);
  assert.equal(report.remarks.some(r => r.path === "Collaboration/log/admin/2026-09/00000017-0000-4000-8000-00000000001e.json"), false);
  assert.ok(report.remarks.some(r => r.is === "unknown" && r.path === taskRec));
  assert.equal(me.wrote(threads, threadOf(key(c1)), "resolved")?.by?.person, "linwei");
  assert.equal(me.wrote(threads, threadOf(key(c2)), "resolved")?.by?.person, "linwei");
  await device.close();
});

test("blocker 6: Layout 1 hints, post-rename hints, document-to-range reattachment, and long-selection rename length", { tags: ["anchor.legacy-records"] }, async () => {
  const { run, files, host, device, reports, orbit: { me } } = await setup("team-dev23");
  const baseFile = host.file, baseMoved = host.moved;
  host.file = (path, at) => path === "Docs/RenamedNew.md" ? "file:Docs/RenamedNew.md" : baseFile(path, at);
  host.moved = (path, at) => path === "Docs/RenamedOld.md" ? "Docs/RenamedNew.md" : baseMoved(path, at);
  const hash = "a".repeat(64);
  const l1Id = u(701), drId = u(702), renId = u(703), longId = u(704);
  const a1 = { kind: "range", path: "Docs/公开手册.md", textHash: hash, from: 0, to: 10, quote: "0123456789", prefix: "", suffix: "" };
  addJson(files, `Agent/collaboration/events/2026-09/${u(711)}.json`, {
    schema: 1, id: u(711), entity: "comment", entityId: l1Id, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: l1Id, parentId: "", anchor: a1, text: "Layout 1 hint thread", authors: ["linwei"] },
  });
  const l1HintPath = `Agent/collaboration/anchors/${l1Id}--linwei--11111111.json`;
  addJson(files, l1HintPath, {
    schema: 1, topicId: l1Id, writer: "linwei", device: "11111111", source: "selected", anchorHash: sha256(canonical(a1)),
    at: "2026-09-10T10:05:00.000Z", path: "Docs/公开手册.md", textHash: hash, from: 20, to: 30, quote: "abcdefghij", prefix: "p", suffix: "s",
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(712)}.json`, {
    schema: 1, id: u(712), entity: "comment", entityId: drId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: drId, parentId: "", anchor: { kind: "document", path: "Docs/公开手册.md" }, text: "Document then range", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(713)}.json`, {
    schema: 1, id: u(713), entity: "comment", entityId: drId, actor: "linwei", at: "2026-09-10T10:05:00.000Z", parents: [u(712)],
    patch: { anchor: a1, authors: ["linwei"] },
  });
  const aRen = { kind: "range", path: "Docs/RenamedOld.md", textHash: hash, from: 0, to: 10, quote: "0123456789", prefix: "", suffix: "" };
  addJson(files, `Collaboration/log/events/2026-09/${u(714)}.json`, {
    schema: 1, id: u(714), entity: "comment", entityId: renId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: renId, parentId: "", anchor: aRen, text: "Post-rename hint", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/state/anchors/${renId}--linwei--11111111.json`, {
    schema: 1, topicId: renId, writer: "linwei", device: "11111111", source: "selected", anchorHash: sha256(canonical(aRen)),
    at: "2026-09-10T10:06:00.000Z", path: "Docs/RenamedNew.md", textHash: hash, from: 40, to: 50, quote: "klmnopqrst", prefix: "", suffix: "",
  });
  const longQuote = "x".repeat(1000);
  const aLong = { kind: "range", path: "Docs/RenamedOld.md", textHash: hash, from: 0, to: 1000, quote: longQuote, prefix: "", suffix: "" };
  const aLongRenamed = { ...aLong, path: "Docs/RenamedNew.md" };
  addJson(files, `Collaboration/log/events/2026-09/${u(715)}.json`, {
    schema: 1, id: u(715), entity: "comment", entityId: longId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: longId, parentId: "", anchor: aLong, range: { anchor: sha256(canonical(aLong)), length: 4500 }, text: "Long selection rename", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(716)}.json`, {
    schema: 1, id: u(716), entity: "comment", entityId: longId, actor: "linwei", at: "2026-09-10T10:06:00.000Z", parents: [u(715)],
    patch: { anchor: aLongRenamed, authors: ["linwei"] },
  });
  await run();
  const report = reports[0]!;
  assert.equal(report.remarks.some(r => r.path === l1HintPath), false);
  assert.equal(me.get(passages, me.get(threads, threadOf(key(l1Id)))!.anchors[0]!)?.old?.last?.quote, "abcdefghij");
  assert.equal(report.remarks.some(r => r.path?.includes(u(712))), false);
  assert.equal(me.get(passages, me.get(threads, threadOf(key(renId)))!.anchors[0]!)?.old?.last?.quote, "klmnopqrst");
  const longPassage = me.get(passages, me.get(threads, threadOf(key(longId)))!.anchors[0]!)!;
  assert.equal(longPassage.old?.first.length, 4500);
  assert.equal((longPassage.old?.last ?? longPassage.old?.first)?.length, 4500);
  await device.close();
});

test("blocker 7 & signed(): multi-event comment counts once and Personal ['me','agent'] keeps person 'me'", { tags: ["comment.legacy-records"] }, async () => {
  const { run, files, device, reports, orbit: { me } } = await setup("team-dev23");
  for (const p of [...files.keys()]) if (p.includes("/events/") || p.includes("/packs/") || p.includes("/purged/") || p.includes("/admin/") || p.includes("/anchors/")) files.delete(p);
  const cId = u(801);
  addJson(files, `Collaboration/log/events/2026-09/${u(811)}.json`, {
    schema: 1, id: u(811), entity: "comment", entityId: cId, actor: "linwei", at: "2026-09-10T10:00:00.000Z", parents: [],
    patch: { owner: "linwei", taskId: "", decisionId: "", documentId: cId, parentId: "", anchor: { kind: "document", path: "Docs/公开手册.md" }, text: "v1", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(812)}.json`, {
    schema: 1, id: u(812), entity: "comment", entityId: cId, actor: "linwei", at: "2026-09-10T10:01:00.000Z", parents: [u(811)],
    patch: { text: "v2", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(813)}.json`, {
    schema: 1, id: u(813), entity: "comment", entityId: cId, actor: "linwei", at: "2026-09-10T10:02:00.000Z", parents: [u(812)],
    patch: { text: "v3", authors: ["linwei"] },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(814)}.json`, {
    schema: 1, id: u(814), entity: "reaction", entityId: `${cId}--chenmo`, actor: "chenmo", at: "2026-09-10T10:03:00.000Z", parents: [],
    patch: { owner: "chenmo", commentId: cId, value: "like" },
  });
  addJson(files, `Collaboration/log/events/2026-09/${u(815)}.json`, {
    schema: 1, id: u(815), entity: "reaction", entityId: `${cId}--mayabrooks`, actor: "mayabrooks", at: "2026-09-10T10:04:00.000Z", parents: [],
    patch: { owner: "mayabrooks", commentId: cId, value: "dislike" },
  });
  await run();
  const cCount = reports[0]!.counts.find(c => c.kind === comments.id)!;
  assert.deepEqual(cCount, { kind: comments.id, seen: 1, here: 1, added: 1, deleted: 0, waiting: 0, unread: 0 });
  assert.equal(me.get(comments, key(cId))?.said.text, "v3");
  assert.deepEqual(me.get(comments, key(cId))?.reactions, { chenmo: "like", mayabrooks: "dislike" });
  await device.close();

  const p = await setup("personal-0.0.12");
  const root = p.expected.collections.comments[0]!;
  const raw = JSON.parse(p.files.get(root.oldFile)!.toString());
  raw.patch.authors = ["me", "agent"];
  raw.patch.agent = { harness: "pi", model: "opus" };
  p.files.set(root.oldFile, Buffer.from(JSON.stringify(raw)));
  await p.run();
  assert.deepEqual(p.orbit.me.get(comments, key(root.oldId))?.$.made.by, { person: "me", agent: { id: "pi", model: "opus" } });
  await p.device.close();
});
