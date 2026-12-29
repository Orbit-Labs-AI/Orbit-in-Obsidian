import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { MODEL } from "./door.ts";
import { Lab } from "./lab.ts";

test("a question in a comment gets one answer in its thread, written by the agent, and its words are seen while they grow", { tags: ["alphaino.program", "alphaino.live-answer", "agent.answer-in-note"] }, async () => {
  const lab = await new Lab().open(), grown: (string | null)[] = [];
  const question = await lab.question(), request = lab.on(question);
  lab.answering.follow(request.ask.request, whole => grown.push(whole));
  await lab.soon(lab.port().offer(request));
  deepStrictEqual(lab.workers.started, [], "looking at the terms starts no worker");
  await lab.send(request);
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  const [answer, more] = lab.said();
  strictEqual(more, undefined);
  strictEqual(answer!.text, "Twelve labels.");
  deepStrictEqual([answer!.by.id, answer!.by.model, answer!.by.session], ["alphaino", MODEL, lab.row(request.ask.request)?.run]);
  deepStrictEqual(grown, [null, "Twelve ", "Twelve labels.", "Twelve labels.", null]);
  const [sent] = lab.door.sent;
  match(sent!.event.body, /How many labels\?/);
  doesNotMatch(sent!.event.body, /functionDeclarations|"invoke"/, "a tool that is never allowed isn't offered");
  deepStrictEqual(sent!.answer.input.seal, "seal-1");
  await lab.until("the worker goes", () => lab.workers.activeCount === 0);
  strictEqual(sent!.answer.closed, 1);
  const kept = lab.kept(request);
  deepStrictEqual([kept?.state, kept?.text, kept?.answer], ["placed", "", lab.row(request.ask.request)?.answer], "its words stand in one place");
});
