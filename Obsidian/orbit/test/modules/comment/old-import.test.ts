import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { comments, oldKey, threads, threadOf, updateComment, type Comment } from "../../../src/contracts/comment.ts";
import { oldKinds, type OldKind, type RecordHost } from "../../../src/contracts/old-records.ts";
import { contract, implement, operation, shape, type Setup, type Stamp } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { modules as registered } from "../../../src/modules/index.ts";
import { recordMigrator } from "../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { oldStore } from "../transfer/records/source.ts";

const name = { en: "Bring discussions over", zh: "接管讨论" };
const read = operation({ id: "discussion-import.run", feature: "transfer.import-records", name, what: name, does: "reach", imports: true, agent: "never", input: shape({}), says: () => "run" });
const of = contract({ id: "discussion-import", name, points: [oldKinds], operations: { read } });
const guarded = registered.find(module => module.of.id === "comment")!.of;

function hostFor(state: ReturnType<typeof oldStore>, files: Map<string, Buffer>): RecordHost {
  return {
    ...state.host,
    paths: () => files.keys(),
    read: async (path: string) => files.get(path)?.toString("utf8"),
    file: path => files.has(path) ? `file:${path}` : null,
  };
}

async function setup(store: string, files?: Map<string, Buffer>) {
  const state = oldStore(store), expected = state.expected;
  const all = files ?? state.files;
  const host = files ? hostFor(state, all) : state.host;
  const person = expected.edition === "team" ? "linwei" : "me";
  const world = new World(7);
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const device = new Device(world, [
    { of: guarded, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of, load: async () => ({ default: implement(of, context => {
      const readers = Promise.withResolvers<readonly OldKind[]>();
      context.items(oldKinds, items => readers.resolve(Promise.all(items.map(item => item.load()))));
      return { operations: { read: { async run(_, turn) {
        const kinds = await readers.promise;
        result = await recordMigrator(host, turn, kinds)({ edition: expected.edition, missingFields: [], dryRun: false });
      } } } };
    }) }) },
  ], person);
  device.setup = (): Setup => ({
    person,
    workspace: { kind: expected.edition === "team" ? "team" : "solo", name: "" },
    environment: { role: "maintainer" },
  });
  const orbit = await device.open();
  const run = async () => {
    await world.finish(orbit.me.call(read, {}, { press: orbit.press() }));
    return result;
  };
  return { ...state, host, files: all, device, world, orbit, run };
}

function addEdit(files: Map<string, Buffer>, dir: string, root: string, event: { id: string; at: string; actor?: string; parents?: string[]; patch: Record<string, unknown> }) {
  const first = JSON.parse(files.get(root)!.toString());
  const entry = {
    schema: 1, id: event.id, entity: "comment", entityId: first.entityId,
    ...(event.actor !== undefined && { actor: event.actor }),
    at: event.at, parents: event.parents ?? [first.id], patch: event.patch,
  };
  files.set(dir + "/" + event.id + ".json", Buffer.from(JSON.stringify(entry)));
  return entry;
}

const stampOf = (stamp: Stamp) => ({
  ...(stamp.by && { by: stamp.by }),
  ...(stamp.at && { at: stamp.at }),
  ...(stamp.old && { old: { from: stamp.old.from, place: stamp.old.place, ...(stamp.old.edition && { edition: stamp.old.edition }), ...(stamp.old.bound && { bound: stamp.old.bound }) } }),
});

const rowOf = (row: Comment) => ({ said: row.said, reactions: row.reactions, made: stampOf(row.$.made), last: stampOf(row.$.last) });

const oldMessage = "Comments from older Orbit versions can’t be changed; you can reply";
const refusedOld = (error: unknown) => {
  assert.ok(error instanceof Error && "code" in error && "says" in error);
  assert.equal((error as { code: string }).code, "old-record");
  assert.equal((error as { says: { en: string } }).says.en, oldMessage);
  return true;
};

const teamDir = "Collaboration/log/events/2026-09";
const rootComment = "50000000-0000-4000-8000-000000000001";
const rootFile = teamDir + "/00000017-0000-4000-8000-000000000019.json";
const rootKey = oldKey(rootComment);
const agentComment = "50000000-0000-4000-8000-000000000003";
const agentFile = teamDir + "/00000017-0000-4000-8000-00000000001b.json";
const agentKey = oldKey(agentComment);

test("talk-83: staggered re-import of an edited dev.23 comment takes the new wording and matches a one-pass import", { tags: ["comment.legacy-records"] }, async () => {
  const ann = await setup("team-dev23");
  const firstRun = await ann.run();
  assert.equal(firstRun.warnings.includes("old-record"), false);
  const first = ann.orbit.me.get(comments, agentKey)!;
  assert.ok(first.$.made.old, "the comment is an imported old record");
  assert.equal(first.said.text, "陈默助手已完成段落偏移检测，确认原文完整。");
  assert.equal(first.$.made.by?.person, "chenmo");
  assert.equal(first.$.made.by?.agent?.id, "Orbit Agent");
  assert.equal(first.$.made.at, "2026-09-08T12:00:00.000Z");
  assert.equal(first.$.last.by?.person, "chenmo");
  assert.equal(first.$.last.at, "2026-09-08T12:00:00.000Z");

  addEdit(ann.files, teamDir, agentFile, {
    id: "89999999-2222-4000-8000-000000000001", actor: "chenmo", at: "2026-09-16T10:00:00.000Z",
    patch: { text: "陈默助手已更新：段落偏移检测完成。", authors: ["agent", "chenmo"] },
  });
  const secondRun = await ann.run();
  assert.equal(secondRun.warnings.includes("old-record"), false);
  assert.equal(ann.reports.at(-1)!.remarks.some(remark => remark.is === "old-record"), false);
  assert.ok(secondRun.added.includes(agentKey));
  const edited = ann.orbit.me.get(comments, agentKey)!;
  assert.equal(edited.said.text, "陈默助手已更新：段落偏移检测完成。");
  assert.equal(edited.$.made.by?.person, "chenmo");
  assert.equal(edited.$.made.by?.agent?.id, "Orbit Agent");
  assert.equal(edited.$.made.at, "2026-09-08T12:00:00.000Z");
  assert.equal(edited.$.last.by?.person, "chenmo");
  assert.equal(edited.$.last.by?.agent, undefined);
  assert.equal(edited.$.last.at, "2026-09-16T10:00:00.000Z");

  const reference = await setup("team-dev23", new Map(ann.files));
  const referenceRun = await reference.run();
  assert.equal(referenceRun.warnings.includes("old-record"), false);
  assert.deepEqual(rowOf(edited), rowOf(reference.orbit.me.get(comments, agentKey)!), "staggered import equals one-pass import");

  const again = await ann.run();
  assert.equal(again.warnings.includes("old-record"), false);
  assert.equal(again.added.includes(agentKey), false);
  assert.deepEqual(rowOf(ann.orbit.me.get(comments, agentKey)!), rowOf(edited));

  addEdit(ann.files, teamDir, agentFile, {
    id: "89999999-2222-4000-8000-000000000002", actor: "chenmo", at: "2026-09-16T11:00:00.000Z",
    parents: ["89999999-2222-4000-8000-000000000001"], patch: { text: "陈默助手再次更新：已完成核对。", authors: ["agent", "chenmo"] },
  });
  const thirdRun = await ann.run();
  assert.equal(thirdRun.warnings.includes("old-record"), false);
  const reedited = ann.orbit.me.get(comments, agentKey)!;
  assert.equal(reedited.said.text, "陈默助手再次更新：已完成核对。");
  assert.equal(reedited.$.made.at, "2026-09-08T12:00:00.000Z");
  assert.equal(reedited.$.last.at, "2026-09-16T11:00:00.000Z");
  assert.equal(reedited.$.last.by?.agent, undefined);

  const finalReference = await setup("team-dev23", new Map(ann.files));
  const finalRun = await finalReference.run();
  assert.equal(finalRun.warnings.includes("old-record"), false);
  assert.deepEqual(rowOf(reedited), rowOf(finalReference.orbit.me.get(comments, agentKey)!));
  await Promise.all([ann.device.close(), reference.device.close(), finalReference.device.close()]);
});

test("talk-83: a live comment.edit on an imported dev.23 comment is still refused as old-record", { tags: ["comment.legacy-records", "comment.edit"] }, async () => {
  const { device, world, orbit, run } = await setup("team-dev23");
  await run();
  const row = orbit.me.get(comments, rootKey)!;
  assert.ok(row.$.made.old);
  const seen = { expect: row.$.revision };
  await assert.rejects(world.finish(orbit.me.call(updateComment, { comment: rootKey, text: "Changed in Orbit" }, seen)), refusedOld);
  await assert.rejects(world.finish(orbit.as({ person: "linwei", agent: { id: "assistant" } }, "agent").call(updateComment, { comment: rootKey, text: "Changed by an agent" }, seen)), refusedOld);
  assert.equal(orbit.me.get(comments, rootKey)!.said.text, row.said.text);
  await device.close();
});

test("talk-84: re-importing an unchanged dev.23 comment with a reaction keeps its author and time", { tags: ["comment.legacy-records", "comment.react"] }, async () => {
  const ann = await setup("team-dev23");
  await ann.run();
  const first = ann.orbit.me.get(comments, rootKey)!;
  assert.deepEqual(first.reactions, { chenmo: "like" });
  assert.equal(first.$.made.by?.person, "linwei");
  assert.equal(first.$.made.at, "2026-09-08T10:00:00.000Z");
  assert.equal(first.$.last.by?.person, "linwei");
  assert.equal(first.$.last.at, "2026-09-08T10:00:00.000Z");
  const before = rowOf(first);

  const again = await ann.run();
  assert.equal(again.warnings.includes("old-record"), false);
  assert.deepEqual(again.added, []);
  const after = ann.orbit.me.get(comments, rootKey)!;
  assert.deepEqual(rowOf(after), before);
  assert.equal(ann.orbit.me.wrote(comments, rootKey, "said")?.by?.person, "linwei");
  assert.equal(ann.orbit.me.wrote(comments, rootKey, "said")?.at, "2026-09-08T10:00:00.000Z");
  await ann.device.close();
});

test("talk-83: re-importing a dev.23 edit together with resolution or deletion applies both and stays clean", { tags: ["comment.legacy-records"] }, async () => {
  const ann = await setup("team-dev23");
  await ann.run();
  addEdit(ann.files, teamDir, rootFile, {
    id: "89999999-2222-4000-8000-000000000011", actor: "linwei", at: "2026-09-08T15:00:00.000Z",
    patch: { text: "Edited before resolve", authors: ["linwei"] },
  });
  addEdit(ann.files, teamDir, rootFile, {
    id: "89999999-2222-4000-8000-000000000012", actor: "linwei", at: "2026-09-08T16:00:00.000Z",
    parents: ["89999999-2222-4000-8000-000000000011"], patch: { resolved: true, authors: ["linwei"] },
  });
  const resolvedRun = await ann.run();
  assert.equal(resolvedRun.warnings.includes("old-record"), false);
  assert.equal(ann.orbit.me.get(comments, rootKey)!.said.text, "Edited before resolve");
  assert.equal(ann.orbit.me.get(threads, threadOf(rootKey))!.resolved, true);

  addEdit(ann.files, teamDir, rootFile, {
    id: "89999999-2222-4000-8000-000000000013", actor: "linwei", at: "2026-09-08T17:00:00.000Z",
    parents: ["89999999-2222-4000-8000-000000000012"], patch: { deleted: true, authors: ["linwei"] },
  });
  const deletedRun = await ann.run();
  assert.equal(deletedRun.warnings.includes("old-record"), false);
  assert.equal(ann.orbit.me.fate(comments, rootKey), "deleted");
  assert.equal(ann.orbit.store.lookUp.deleted(comments, rootKey)!.said.text, "Edited before resolve");

  const again = await ann.run();
  assert.deepEqual(again.added, []);
  assert.equal(again.warnings.includes("old-record"), false);
  assert.equal(ann.orbit.me.fate(comments, rootKey), "deleted");
  await ann.device.close();
});

test("talk-83: solo re-import takes a personal dev.23 edit and an unchanged re-import is idempotent", { tags: ["comment.legacy-records"] }, async () => {
  const solo = await setup("personal-0.0.12");
  await solo.run();
  const id = "0000000c-0000-4000-8000-000000000001";
  const key = oldKey(id);
  const root = "Orbit/data/comments/2026-09/0000000c-0000-4000-8000-000000000002.json";
  assert.equal(solo.orbit.me.get(comments, key)!.said.text, "确认正文位移后批注仍能稳定附着 📍");
  addEdit(solo.files, "Orbit/data/comments/2026-09", root, {
    id: "89999999-2222-4000-8000-000000000021", at: "2026-09-09T14:00:00.000Z",
    patch: { text: "Edited in personal dev.23", authors: ["me"] },
  });
  const editedRun = await solo.run();
  assert.equal(editedRun.warnings.includes("old-record"), false);
  const edited = solo.orbit.me.get(comments, key)!;
  assert.equal(edited.said.text, "Edited in personal dev.23");
  assert.equal(edited.$.made.by?.person, "me");
  assert.equal(edited.$.made.at, "2026-09-09T09:00:00.000Z");
  assert.equal(edited.$.last.by?.person, "me");
  assert.equal(edited.$.last.at, "2026-09-09T14:00:00.000Z");

  const reference = await setup("personal-0.0.12", new Map(solo.files));
  await reference.run();
  assert.deepEqual(rowOf(edited), rowOf(reference.orbit.me.get(comments, key)!));

  const again = await solo.run();
  assert.equal(again.warnings.includes("old-record"), false);
  assert.deepEqual(again.added, []);
  assert.deepEqual(rowOf(solo.orbit.me.get(comments, key)!), rowOf(edited));
  await Promise.all([solo.device.close(), reference.device.close()]);
});
