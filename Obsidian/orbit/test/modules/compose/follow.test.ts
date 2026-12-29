import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { spotOf } from "../../../src/shared/markdown/place.ts";
import { evidenceOf, versionOf } from "../../../src/modules/anchor/rules.ts";
import { destinationStep } from "../../../src/modules/anchor/follow-move.ts";
import { anchorModule, anchors, followAnchor, passages, type Anchors } from "../../../src/contracts/anchor.ts";
import { commentModule, comments, createComment, threads } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { moves } from "../../../src/contracts/compose.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { MoveDesk, old, target } from "./desk.ts";
import { mapping } from "../../../src/modules/compose/places.ts";

const from = "file:abcdefghij", to = "file:klmnopqrst";
const before = parse("Old\n\nWords on a page.\n"), after = parse("New notes\n\nWords on a page.\n");
const pair = mapping(before, spotOf([before.roots[1]!]), after, spotOf([after.roots[1]!]));
const evidence = evidenceOf(before, from, spotOf([before.roots[1]!], false, { from: 5, to: 10 }), versionOf(before));

test("a wholly moved comment follows the same words at their new offsets; partial, stale and ambiguous positions stay", { tags: ["compose.follow"] }, () => {
  const mapped = destinationStep(evidence, null, [pair], versionOf(before), after, to);
  assert.deepEqual(mapped?.span, { from: 11, to: 16 });
  assert.ok(mapped?.place.startsWith(to));
  assert.equal(destinationStep(evidence, null, [{ ...pair, start: 6 }], versionOf(before), after, to), null);
  assert.equal(destinationStep(evidence, null, [pair], "another", after, to), null);
  assert.equal(destinationStep(evidence, null, [pair], versionOf(before), parse("New notes\n\nOther words!\n"), to), null);
});

test("a private destination publishes neither a move nor its undo", { tags: ["compose.follow"] }, async t => {
  const secret = "Private/Field.md";
  const desk = await new MoveDesk().begin({ [old]: "Words on a page.\n", [secret]: "Private.\n" });
  t.after(() => desk.close());
  desk.incoming = [];
  const answer = await desk.transfer({ ...await desk.selection("Words"), to: secret });
  assert.ok(answer.stayed.length);
  assert.equal([...desk.orbit.me.all(moves)].length, 0);
  await desk.undo(answer.work);
  assert.equal([...desk.orbit.me.all(moves)].length, 0);
  assert.equal(desk.texts()[secret], "Private.\n");
});

for (const access of ["shared", "private", "unknown"] as const)
test("a thread follows only with current shared readers, without a new comment, and returns to its exact selection: " + access, { tags: ["compose.follow"] }, async t => {
  let engine: Anchors | undefined, readers: "shared" | "private" | "unknown" = "shared";
  const desk = new MoveDesk([
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ anchors: () => engine, privacy: () => "shared", currentPrivacy: () => readers }) }) },
  ]);
  const start = async () => {
    await desk.begin({});
    for (const name of ["anchor", "comment"]) await desk.world.finish(desk.orbit.part(name).start());
    const stop = desk.orbit.me.items(anchors, items => { engine = items[0]?.code; });
    t.after(stop);
    await desk.world.run();
    assert.ok(engine);
    return engine;
  };
  const text = "Old\n\nWords on a page.\n";
  desk.pages.files.set(old, text);
  desk.pages.files.set(target, "New notes\n");
  desk.incoming = [];
  const api = await start();
  t.after(() => desk.close());
  const { file } = await desk.finish(desk.orbit.me.call(ensureFile, { path: old }));
  const next = (await desk.finish(desk.orbit.me.call(ensureFile, { path: target }))).file;
  const since = api.see(file, text).version;
  const { thread } = await desk.finish(desk.orbit.me.call(createComment, {
    on: { passages: [{ at: file, since, span: { from: 5, to: 10 } }] }, text: "Check the term",
  }));
  const current = () => desk.orbit.me.get(threads, thread)!;
  const passage = () => desk.orbit.me.get(passages, current().anchors[0]!)!;
  const initial = passage();
  readers = access;
  const answer = await desk.transfer(await desk.selection("Words"));
  if (access !== "shared") {
    assert.equal(answer.along.comments, 0);
    assert.equal(current().on, file);
    assert.deepEqual(passage().read, initial.read);
    assert.equal(passage().step, null);
    await desk.undo(answer.work);
    assert.equal(current().on, file);
    return;
  }
  assert.equal(answer.along.comments, 1);
  assert.equal(current().on, next);
  assert.equal(passage().file, next);
  assert.deepEqual(passage().step?.span, { from: 11, to: 16 });
  assert.equal([...desk.orbit.me.all(comments)].length, 1);
  const peer = await new MoveDesk([
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: commentModule, load: () => import("../../../src/modules/comment/index.ts") },
  ], desk.world).begin(desk.texts());
  t.after(() => peer.close());
  for (const name of ["anchor", "comment"]) await desk.world.finish(peer.orbit.part(name).start());
  const hub = new Hub(desk.world);
  const sync = async () => {
    for (const device of [desk, peer, peer]) {
      await desk.world.finish(hub.meet(device, "git"));
      await desk.world.run();
    }
  };
  await sync();
  assert.equal(peer.orbit.me.get(threads, thread)?.on, next);
  assert.deepEqual(peer.orbit.me.get(passages, initial.key)?.step?.span, { from: 11, to: 16 });
  assert.equal((await peer.list()).works.length, 0);
  const [event] = [...desk.orbit.me.all(moves)];
  await assert.rejects(desk.finish(desk.orbit.me.call(followAnchor, { move: event!.move })), { code: "not-prepared" });
  await desk.close();
  await start();
  await desk.undo(answer.work);
  assert.equal(current().on, file);
  assert.equal(passage().file, file);
  for (const [path, value] of Object.entries(desk.texts())) peer.pages.files.set(path, value);
  await sync();
  assert.equal(peer.orbit.me.get(threads, thread)?.on, file);
  assert.deepEqual(peer.orbit.me.get(passages, initial.key)?.step, initial.step);
  assert.equal([...peer.orbit.me.all(comments)].length, 1);
  assert.deepEqual(passage().step, initial.step);
  assert.deepEqual(passage().read?.span, { from: 5, to: 10 });
  assert.equal([...desk.orbit.me.all(comments)].length, 1);
});
