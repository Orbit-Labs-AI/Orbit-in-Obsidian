import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("immutable receipts and data across a route change and duplicate deliveries to a sleeping phone", async () => {
  const a = await open(1), b = await open(2), phone = await open(3);
  const root = await a.post("question");
  await b.receive(a.files());
  const reply = await b.post("answer", root.out.id, { key: "answer" }, "helper");
  const batch = b.files(), first = b.file(reply.act!);
  await a.receive([first]);
  phone.clock.advance(120 * 86400000);
  await phone.receive([first]);
  await phone.receive(batch);
  await phone.receive(a.files());
  await a.receive(batch);
  for (const device of [a, b, phone]) {
    assert.equal(device.comments().length, 2);
    assert.equal(device.comment(reply.out.id)?.answers, root.out.id);
    assert.equal(device.comment(reply.out.id)?.$.made.by?.agent?.id, "helper");
    const replay = await device.post("answer", root.out.id, { key: "answer" }, "helper");
    assert.equal(replay.again, true);
    assert.equal(replay.act, reply.act);
  }
});
