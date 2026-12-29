import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { device, logKeys } from "../../src/platform/host/device.ts";
import { projection } from "../../src/platform/host/storage.ts";
import { decode } from "../kernel/store/adapter.ts";
import { privateFolder } from "../../src/contracts/guard.ts";
import { updateSettings } from "../../src/kernel/index.ts";
import { orbitFolder } from "../../src/shared/orbit-root.ts";
import { carrier } from "../kit/world/carriers.ts";
import { team } from "../modules/store/erase-team.ts";

test("Git transfers a shared erase before dropping the original and both endpoint guards accept the second phase", { tags: ["store.erase-shared", "store.erase-private"] }, async t => {
  const open = team(t), arrived = new Set<string>();
  const ann = await open("ann", { admin: "ann", carrier: { ...carrier(path => arrived.has(path)), kind: "git" } }), bob = await open("bob", { admin: "ann" });
  await ann.orbit.me.call(updateSettings, { set: { [privateFolder.id]: "" }, for: "team" });
  const id = await ann.create("old words"), [old, body] = ann.piece(id);
  arrived.add(old);
  await bob.receive(ann.files());
  const result = await ann.erase(id);
  equal(result.out.pendingRemovals, 1);
  ok(ann.disk.data.has(old));
  const first = ann.files().filter(([path]) => path !== old);
  await bob.receive(first);
  equal(bob.title(id), undefined);
  for (const piece of first) if (decode(piece).some(act => act.redacted)) arrived.add(piece[0]);
  await ann.store.redactOwn();
  ok(ann.disk.data.has(old), "a replacement alone does not deliver the signed erase");
  for (const [name] of first) arrived.add(name);
  await ann.store.redactOwn();
  equal(ann.disk.data.has(old), false);
  const path = orbitFolder + old, removed = new Map([[path, body]]), kept = ann.pieces();
  const files = [{ path, gone: true, tracked: true, ignored: false, version: "old" }];
  for (const inspect of [ann.guard.going, bob.guard.coming]) {
    equal((await inspect(files, new AbortController().signal, { removed, kept })).size, 0);
  }
  await bob.receive([], [old]);
  ok(bob.store.isErased("task.tasks", id));
  equal(bob.title(id), undefined);
});

test("a remote log signature must match both the trusted device and its person", { tags: ["store.erase-shared"] }, async t => {
  const source = await team(t)("ann");
  const id = await source.create("signed"), file = source.piece(id), [act] = decode(file);
  const lines = file[1].trimEnd().split("\n"), seal = JSON.parse(lines.pop()!);
  const text = "orbit/log/1\n" + lines.join("\n") + "\n";
  const receiver = logKeys(await device(projection()), "bob")!;
  const bound = (key: string, device: string, person: string) => key === source.keys.id && device === source.store.device && person === "ann";
  equal(await receiver.check(text, seal, act!), false);
  equal(await receiver.check(text, seal, act!, bound), true);
  equal(await receiver.check(text, seal, { ...act!, by: { person: "mallory" } }, bound), false);
  equal(await receiver.check(text.replace("signed", "altered"), seal, act!, bound), false);
});
