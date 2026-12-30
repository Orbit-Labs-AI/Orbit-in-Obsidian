import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { commentModule, comments, createComment } from "../../../src/contracts/comment.ts";
import { createDecision, decisionModule, getDecision } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { createTask, getTask, taskModule } from "../../../src/contracts/task.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

const NOTE = "Notes/Reading.md";
const passage = "**Bold** and *italic* with [[Notes/Atlas|atlas]] and $E = mc^2$.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nInline `code` stays.";

test("one formatted passage survives note, task, comment and decision across a restart", { tags: ["editor.live-field", "task.create", "comment.write", "decision.create"] }, async () => {
  const world = new World(12);
  const one = new Desk(world, undefined, true, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") },
    { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  ]);
  one.pages.files.set(NOTE, "Start\n");
  const ids = ["document", "docmodel", "detail", "editor", "anchor", "project", "task", "comment", "decision"];
  const start = async () => {
    for (const id of ids) await world.finish(one.orbit.part(id).start());
    await world.run();
  };
  try {
    await one.open();
    await start();
    const me = one.orbit.me;
    const { out: { file } } = await world.finish(me.call(ensureFile, { path: NOTE }));
    await world.finish(me.call(patchNote, { file: NOTE, edits: [{ do: "insert", text: passage }] }));
    const { out: { tasks: [taskKey] } } = await world.finish(me.call(createTask, { title: "Carry the passage", description: passage }));
    assert.ok(taskKey, "the task was created");
    const { out: { comment: commentKey } } = await world.finish(me.call(createComment, { on: { item: file }, text: passage }));
    const { out: { decisions: [decisionKey] } } = await world.finish(me.call(createDecision, { question: "Which reading?", background: passage }));
    assert.ok(one.pages.files.get(NOTE)!.includes(passage), "the note received the formatted passage before the restart");
    await one.close();
    await one.open();
    await start();
    const again = one.orbit.me;
    assert.ok(one.pages.files.get(NOTE)!.includes(passage), "the note keeps the formatted passage after restart");
    const blocks = await world.finish(again.call(getBlocks, { file: NOTE }));
    assert.ok(blocks.out.blocks.length > 0, "the reopened note still reads through docmodel");
    const readTask = await world.finish(again.call(getTask, { task: taskKey }));
    assert.equal(readTask.out.fields?.description, passage, "the task keeps the formatted description");
    assert.equal(again.get(comments, commentKey)?.said.text, passage, "the comment keeps the formatted words");
    const readDecision = await world.finish(again.call(getDecision, { decision: decisionKey }));
    assert.equal(readDecision.out.background, passage, "the decision keeps the formatted background");
  } finally {
    await one.close();
  }
});
