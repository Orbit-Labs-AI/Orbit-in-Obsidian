import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule, passages } from "../../../../src/contracts/anchor.ts";
import { commentModule, comments, createComment, replyTo, resolveThread, threadOf, threads } from "../../../../src/contracts/comment.ts";
import { oldKinds, type OldKind } from "../../../../src/contracts/old-records.ts";
import { contract, digest, implement, operation, shape, type Setup } from "../../../../src/kernel/index.ts";
import { createCommentModule } from "../../../../src/modules/comment/index.ts";
import { shownOf, versionOf } from "../../../../src/modules/anchor/rules.ts";
import { parse } from "../../../../src/shared/markdown/parser.ts";
import { mayChange } from "../../../../src/modules/comment/rules.ts";
import { recordMigrator } from "../../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { listAvailableStores, oldStore } from "./source.ts";

const name = { en: "Bring discussions over", zh: "接管讨论" };
const read = operation({ id: "transfer.run", feature: "transfer.import-records", name, what: name, does: "reach", imports: true, agent: "never", input: shape({}), says: () => "run" });
const of = contract({ id: "transfer", name, points: [oldKinds], operations: { read } });
const key = (id: string) => `comment:${digest(id)}` as const;

async function setup(store: string) {
  const state = oldStore(store), { host, expected } = state, world = new World();
  const person = expected.edition === "team" ? "linwei" : "me";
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
    assert.equal(mayChange(post, { person }), false);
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
  assert.equal(reports[0]!.counts.find(c => c.kind === comments.id)?.waiting, 5);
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
      await me.call(createComment, { on: { item: "task:it12bhwxblp5xmmv" }, text: "Sent while importing" });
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
