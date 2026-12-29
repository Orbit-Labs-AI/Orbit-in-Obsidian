import assert from "node:assert/strict";
import { test } from "node:test";
import { incomingNotes } from "../../../../src/platform/desktop/git-carrier/obsidian.ts";
import { MemoryPages } from "../../../kit/pages/index.ts";
import { simpleGuard } from "./simple-guard.ts";
import { clock, shared } from "./two.ts";

test("incoming texts use Pages, retain the exact prior version once and retry just the held files", { tags: ["guard.kept-versions", "sync.delivery-status"] }, async t => {
  const path = "Plan.md", board = "Draft.canvas", other = "Archive/Text.md";
  const files = { [path]: "one\n", [board]: "{}", [other]: "\ufeffbefore\r\n" };
  const { add } = await shared(t, files), kit = new MemoryPages({ clock: clock() });
  for (const [name, raw] of Object.entries(files)) kit.seed(name, raw);
  const pane = kit.openPane(path), saved: string[] = [];
  let full = true, canvasOpen = true;
  const ann = await add("Ann"), ben = await add("Ben", {
    ...incomingNotes({ note: kit.engine.note.bind(kit.engine) }, file => canvasOpen && file === board),
    guard: { ...simpleGuard, async beforeWrite(file, previous, reason) {
      if (file === other && full) throw Object.assign(new Error("out of room"), { code: "full" });
      saved.push([reason, file, Buffer.from(previous)].join(":"));
    } },
  });
  await Promise.all([ann.now(), ben.now()]);
  pane.setComposing(true);
  await ann.write(path, "theirs\n");
  await ann.write(other, "after");
  await ann.write(board, '{"nodes":[]}');
  await ann.write("New.md", "new");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("New.md"), "new");
  assert.deepEqual(saved, []);
  assert.equal(await ben.read(path), "one\n");
  for (const file of [path, board]) assert.deepEqual(ben.carrier.place(file), { at: "held-back", why: "open" });
  assert.deepEqual(ben.carrier.place(other), { at: "held-back", why: "full" });
  pane.setComposing(false);
  full = canvasOpen = false;
  await ben.now();
  assert.deepEqual(saved.sort(), Object.entries(files).map(([file, before]) => "carrier:" + file + ":" + before).sort());
  assert.equal(pane.text, "theirs\n");
  assert.equal(await ben.read(path), pane.text);
  assert.equal(await ben.read(board), '{"nodes":[]}');
  assert.equal(await ben.read(other), "after");
  assert.equal(await ben.git("status", "--porcelain"), "");
});

test("the queued comparison refuses an editor cache that disagrees with Git", { tags: ["sync.delivery-status"] }, async t => {
  const { add } = await shared(t), kit = new MemoryPages({ clock: clock() });
  kit.seed("Plan.md", "new here");
  const ann = await add("Ann"), ben = await add("Ben", incomingNotes({ note: kit.engine.note.bind(kit.engine) }, () => false));
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("Plan.md");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "one\n");
  assert.deepEqual(ben.carrier.place("Plan.md"), { at: "held-back", why: "open" });
  kit.seed("Plan.md", "one\n");
  await ben.now();
  assert.equal(await ben.read("Plan.md"), null);
});
