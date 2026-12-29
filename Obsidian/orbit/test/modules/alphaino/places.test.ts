import { deepStrictEqual, match, notStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { commentOf, comments, createComment } from "../../../src/contracts/comment.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { createTask, taskModule } from "../../../src/contracts/task.ts";
import type { Module } from "../../../src/kernel/index.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Lab } from "./lab.ts";

const NOTE = "Notes/Harbour.md", LINE = "Nine of the boats pay.", NOW = `# Harbour\n\n${LINE}\n\nThe rest is typed later.\n`;
const more: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
];
async function harbour(): Promise<Lab & { readonly notes: MemoryPages }> {
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  return Object.assign(await new Lab({ notes, more }).open(), { notes });
}
const here = (on: Handle["on"], seen: string | null = null, words: string | null = null): Handle => ({ on, seen, words, why: "here" });

test("a question in a new comment on a task is offered before the comment exists, and still holds when it does", { tags: ["agent.request", "agent.offer", "alphaino.program"] }, async () => {
  const lab = await harbour(), task = (await lab.soon(lab.orbit.me.call(createTask, { title: "Paint the quay", description: "Blue, before the regatta." }))).out.tasks[0]!;
  const comment = commentOf("on-task"), request = lab.request({ key: comment, about: [here({ to: "item", item: comment }), here({ to: "item", item: task })] });
  const seal = await lab.sealed(request);
  await lab.soon(lab.orbit.me.call(createComment, { on: { item: task }, text: "Which colour? @AlphainO", comment }));
  strictEqual(await lab.soon(lab.port().create(request, seal)), null);
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  match(lab.door.sent[0]!.event.body, /Paint the quay[\s\S]*Blue, before the regatta/);
  strictEqual(lab.said()[0]!.thread, lab.orbit.me.get(comments, comment)!.thread);
});

/** Asks as the note itself does: with the whole place of the paragraph, the version and its words. */
async function aboutLine(lab: Awaited<ReturnType<typeof harbour>>, key: string) {
  const pane = lab.notes.open(NOTE), { out: { file } } = await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE })), { out: { version } } = await lab.soon(lab.orbit.me.call(getBlocks, { file }));
  const tree = parse(pane.text), place = placeOf(tree, file, spotOf([tree.roots.find(block => tree.source(block) === LINE)!]));
  const type = (was: string, now: string): void => { const from = pane.text.indexOf(was); pane.type({ from, to: from + was.length, insert: now }); };
  const save = (): void => { lab.notes.files.set(NOTE, pane.text); };
  return { pane, type, save, request: lab.request({ key, answer: "below", about: [here({ to: "place", place }, version, LINE)] }) };
}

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
  deepStrictEqual(await lab.soon(lab.port().offer(request)), { cannot: "unavailable" });
});

test("a paragraph that is typed and not yet saved is read as it stands in the note", { tags: ["agent.offer", "context.freshness"], todo: "context reads the file on the disk, not the open note" }, async () => {
  const lab = await harbour(), { type } = await aboutLine(lab, "before");
  type("Nine of the boats pay.", "Ten of the boats pay.");
  const pane = lab.notes.panes(NOTE)[0]!, file = (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out.file, tree = parse(pane.text), words = "Ten of the boats pay.";
  const place = placeOf(tree, file, spotOf([tree.roots.find(block => tree.source(block) === words)!])), request = lab.request({ key: "unsaved", answer: "below", about: [here({ to: "place", place }, null, words)] });
  await lab.send(request);
  await lab.ends(request);
  match(lab.door.sent[0]!.event.body, /Ten of the boats pay/);
});
