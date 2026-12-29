import assert from "node:assert/strict";
import { test } from "node:test";
import { privacy } from "../../../src/contracts/context.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { contract, give, implement } from "../../../src/kernel/index.ts";
import { aboutLine, harbour, NOTE } from "../alphaino/harbour.ts";

for (const kind of ["private", "shared", "share while waiting"]) test(`the classifier sees the destination at the write: ${kind}`, { tags: ["agent.answer-in-note", "context.privacy"] }, async () => {
  const hidden = "Private/Offers.md", secret = "Offer: 41 boats.";
  let visible = kind === "shared", replied = false, checked = false;
  const of = contract({ id: "edge", gives: [give(privacy, { id: "edge.check", feature: "context.privacy", data: {} })] });
  const lab = await harbour([{ of, load: async () => ({ default: implement(of, () => ({ gives: { "edge.check": {
    classify(_key: string, path?: string) {
      if (replied && path === NOTE) checked = true;
      return path === hidden || !visible ? "private" as const : "shared" as const;
    },
  } } })) }) }]);
  lab.notes.files.set(hidden, secret);
  const { out: { file } } = await lab.soon(lab.orbit.me.call(ensureFile, { path: hidden }));
  const { request: first } = await aboutLine(lab, "first");
  const request = lab.request({ key: kind.replaceAll(" ", "-"), answer: "below", about: [first.ask.about[0], { on: { to: "file", file }, seen: null, words: null, why: "chosen" }] });
  let read = false;
  lab.door.play = sent => {
    read = sent.event.body.includes(secret);
    replied = true;
    if (kind === "share while waiting") visible = true;
    sent.say(read ? secret : "Public only.");
    sent.end();
  };
  await lab.send(request);
  await lab.ends(request);
  await lab.pass();
  assert.equal(read, kind !== "shared");
  assert.equal(lab.notes.files.get(NOTE)!.includes(secret), kind === "private");
  if (read) assert.ok(checked);
  if (kind === "share while waiting") {
    const row = lab.kept(request);
    assert.deepEqual([row?.state, row?.why, row?.text, row?.drew], ["kept", "private", secret, true]);
  }
});
