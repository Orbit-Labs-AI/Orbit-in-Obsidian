import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { Hand } from "./hand.ts";

test("waiting for an editor sends a boolean over CDP, never the editor tree", async () => {
  const replies: boolean[] = [];
  const hand = new Hand(async (_method, params) => {
    const document = { querySelector: (): object | null => replies.length === 1 ? null : { ownerDocument: document } };
    const value = await runInNewContext(String(params!.expression), { document });
    assert.equal(typeof value, "boolean", "a DOM node cannot cross Runtime.evaluate by value");
    replies.push(value);
    return { result: { value } };
  });
  await hand.until("the field", selector => document.querySelector(selector), ".cm-content");
  await hand.until("async condition", async () => !!document.querySelector("button"));
  assert.deepEqual(replies, [true, false, true]);
});
