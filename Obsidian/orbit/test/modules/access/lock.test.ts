import assert from "node:assert/strict";
import { test } from "node:test";
import type { NoteLock } from "../../../src/contracts/access.ts";
import { home } from "./home.ts";

test("locks reach every open pane, follow the current note, and leave other fields and panes alone", { tags: ["access.lock"] }, async () => {
  let show!: Parameters<NoteLock["watch"]>[0], ended = 0;
  const lock: NoteLock = { watch(shown) { show = shown; return () => { ended++; }; } };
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
    popout.end();
    const next = pane("Open.md");
    assert.equal(next.locked, false);
    await one.protect("Plan.md", { locked: false });
    await one.world.run();
    assert.deepEqual([main.locked, next.locked, other.locked], [false, false, false]);
    main.end();
    next.end();
    other.end();
  } finally { await one.close(); }
  assert.equal(ended, 1);
});
