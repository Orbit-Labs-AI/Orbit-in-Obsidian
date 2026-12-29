import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { orbitFolder } from "../../src/shared/orbit-root.ts";
import { carrier } from "../kit/world/carriers.ts";
import { team } from "../modules/store/erase-team.ts";

test("Git transfers a shared erase before dropping the original and both endpoint guards accept the second phase", { tags: ["store.erase-shared", "store.erase-private"] }, async t => {
  const open = team(t), arrived = new Set<string>();
  const ann = await open("ann", { carrier: { ...carrier(path => arrived.has(path)), kind: "git" } }), bob = await open("bob");
  const id = await ann.create("old words"), [old, body] = ann.piece(id);
  arrived.add(old);
  await bob.receive(ann.files());
  const result = await ann.erase(id);
  equal(result.out.pendingRemovals, 1);
  ok(ann.disk.data.has(old));
  const first = ann.files().filter(([path]) => path !== old);
  await bob.receive(first);
  equal(bob.title(id), undefined);
  for (const [name] of first) arrived.add(name);
  await ann.store.redactOwn();
  equal(ann.disk.data.has(old), false);
  const path = orbitFolder + old, removed = new Map([[path, body]]), kept = ann.pieces();
  const files = [{ path, gone: true, tracked: true, ignored: false, version: "old" }];
  for (const inspect of [ann.guard.going, bob.guard.coming]) {
    equal((await inspect(files, new AbortController().signal, { removed, kept })).size, 0);
  }
  await bob.receive([], [old]);
  ok(bob.store.isErased("tasks", id));
  equal(bob.title(id), undefined);
});
