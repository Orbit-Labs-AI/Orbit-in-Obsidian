import { deepStrictEqual, match, notStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { commentOf, comments, createComment } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { about, aboutLine, harbour, here, LINE, NOTE, taskIn } from "./harbour.ts";

test("a question in a new comment on a task is offered before the comment exists, and still holds when it does", { tags: ["agent.request", "agent.offer", "alphaino.program"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), words = "Which colour? @AlphainO";
  const comment = commentOf("on-task"), request = lab.request({ key: comment, words, about: [about(comment), about(task)] });
  const seal = await lab.sealed(request);
  await lab.soon(lab.orbit.me.call(createComment, { on: { item: task }, text: words, comment }));
  strictEqual(await lab.soon(lab.port().create(request, seal)), null);
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  match(lab.door.sent[0]!.event.body, /Paint the quay[\s\S]*Blue, before the regatta/);
  strictEqual(lab.said()[0]!.thread, lab.orbit.me.get(comments, comment)!.thread);
});

test("a question about a paragraph is answered below it while the person goes on writing in the same note", { tags: ["agent.answer-in-note", "agent.offer"] }, async () => {
  const lab = await harbour(), { pane, type, request } = await aboutLine(lab, "in-note"), seal = await lab.sealed(request);
  type("later", "now");
  lab.door.play = sent => { type("The rest", "All the rest"); sent.say("Three don't."); sent.end(); };
  strictEqual(await lab.soon(lab.port().create(request, seal)), null);
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  strictEqual(pane.text, `# Harbour\n\n${LINE}\n\nThree don't.\n\nAll the rest is typed now.\n`);
  match(lab.door.sent[0]!.event.body, /Nine of the boats pay/);
});

test("a paragraph that changed after the terms were shown asks the person again instead of being sent", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), { type, save, request } = await aboutLine(lab, "changed"), seal = await lab.sealed(request);
  type("Nine of", "Ten of");
  save();
  notStrictEqual(await lab.soon(lab.port().create(request, seal)), null);
  deepStrictEqual([lab.rows(), lab.door.opened, lab.workers.started], [[], [], []]);
});

test("a paragraph that can't be found is not asked about, because no answer could be put there", { tags: ["agent.offer", "agent.answer-in-note"] }, async () => {
  const lab = await harbour(), { type, save, request } = await aboutLine(lab, "gone");
  type(LINE, "");
  save();
  deepStrictEqual(await lab.soon(lab.port().offer(request)), { cannot: "unavailable", says: { zh: "所问的内容已修改或找不到，没有发给 Agent", en: "What the question is about has changed or can’t be found; nothing was sent to the agent" } });
});

test("a paragraph that is typed and not yet saved is read as it stands in the note", { tags: ["agent.offer", "context.freshness"] }, async () => {
  const lab = await harbour(), { type } = await aboutLine(lab, "before");
  type("Nine of the boats pay.", "Ten of the boats pay.");
  const pane = lab.notes.panes(NOTE)[0]!, file = (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out.file, tree = parse(pane.text), words = "Ten of the boats pay.";
  const place = placeOf(tree, file, spotOf([tree.roots.find(block => tree.source(block) === words)!])), request = lab.request({ key: "unsaved", answer: "below", about: [here({ to: "place", place }, null, words)] });
  await lab.send(request);
  await lab.ends(request);
  match(lab.door.sent[0]!.event.body, /Ten of the boats pay/);
});
