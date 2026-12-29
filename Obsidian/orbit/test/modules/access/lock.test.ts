import assert from "node:assert/strict";
import { test } from "node:test";
import type { NoteLock } from "../../../src/contracts/access.ts";
import { home } from "./home.ts";

test("a move arriving through a carrier or another sync program rechecks the open editor without changing the received text", { tags: ["access.lock", "access.commit-hold"] }, async t => {
  let show!: Parameters<NoteLock["watch"]>[0];
  const lock: NoteLock = { watch(listener) { show = listener; return () => {}; } };
  const one = await home({ "Closed/Rule.md": "", "Draft.md": "Words from another device" }, { lock });
  t.after(() => one.close());
  await one.protect("Closed", { locked: true });
  await one.world.run();
  let path = "Draft.md", locked = true;
  const stop = show({ path: () => path, lock: value => { locked = value; } });
  t.after(stop);
  assert.equal(locked, false);
  path = "Closed/Draft.md";
  await one.move("Draft.md", path, { is: "carrier" });
  assert.equal(locked, true);
  assert.equal(one.pages.files.get(path), "Words from another device");
  path = "Draft.md";
  await one.move("Closed/Draft.md", path, { is: "other" });
  assert.equal(locked, false);
});

test("locks reach every open pane, follow the current note, and leave other fields and panes alone", { tags: ["access.lock", "access.explorer-hints"] }, async () => {
  let show!: Parameters<NoteLock["watch"]>[0], ended = 0;
  let hint: Parameters<NoteLock["watch"]>[1];
  const lock: NoteLock = { watch(shown, folderHint) { show = shown; hint = folderHint; return () => { ended++; }; } };
  const one = await home({ "Plan.md": "Still typing.", "Open.md": "Read me." }, { lock });
  try {
    const pane = (path: string) => {
      let locked = false;
      const end = show({ path: () => path, lock: on => { locked = on; } });
      return { end, get locked() { return locked; } };
    };
    const main = pane("Plan.md"), popout = pane("Plan.md"), other = pane("Open.md");
    await one.protect("Plan.md", { locked: true });
    await one.world.run();
    assert.deepEqual([main.locked, popout.locked, other.locked], [true, true, false]);
    assert.ok(hint?.("Plan.md"));
    assert.equal(hint?.("Open.md"), null);
    popout.end();
    const next = pane("Open.md");
    assert.equal(next.locked, false);
    await one.protect("Plan.md", { locked: false });
    await one.world.run();
    assert.deepEqual([main.locked, next.locked, other.locked], [false, false, false]);
    assert.equal(hint?.("Plan.md"), null);
    main.end();
    next.end();
    other.end();
  } finally { await one.close(); }
  assert.equal(ended, 1);
});
