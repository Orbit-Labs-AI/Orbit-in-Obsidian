import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tasks = require("../collab/personal-tasks.js");
const { partsOf, blockOf, rewritten, taskIn } = require("../collab/task-block.js");

const PATH = "团队/成员与分工/Bob B (@bob)/任务与待办.md", ID = "00000001-0000-4000-8000-000000000001", ANCHOR = ` ^orbit-${ID}`;
const data = { version: 1, id: ID, owner: "bob", title: "Ship", status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "high", due: "2026-12-30", createdAt: "2026-12-22T09:00:00.000Z" };
const plain = tasks.appendTask("---\nOwner: bob\n---\n\n# Tasks\n", data, "First.\n\nSecond.", { path: PATH });
const commented = tasks.syncComments(plain, ID, [{ id: "00000009-0000-4000-8000-000000000009", conflicts: {}, values: { taskId: ID, owner: "bob", text: "A comment" }, history: [{ id: "e", at: "2026-12-22T10:00:00.000Z", parents: [] }] }]);
const NOTES = {
  "a plain task": plain, "a task with comments": commented, "a line with more words and spaces at its end": plain.replace(`Ship${ANCHOR}`, `Ship，等小林${ANCHOR}  `),
  "steps and words around the description": commented.replace(`${ANCHOR}\n`, `${ANCHOR}\n  - [ ] step\n`).replace("<!-- orbit-content:begin -->", "Beside it.\n<!-- orbit-content:begin -->"),
  "a line that Orbit did not write in its usual form": plain.replace("负责：@bob", "负责：@bob · 我改过"),
};

describe("the block of one task", () => {
  for (const [name, note] of Object.entries(NOTES)) it(`${name} is taken apart and written back byte for byte, and only the part that changes differs`, () => {
    const task = taskIn(note, ID), parts = partsOf(task);
    assert.equal(blockOf(task.text)?.text, task.text);
    assert.equal(parts.words.join("").includes("orbit-content"), true);
    assert.equal(rewritten(note, task, { path: PATH }), note);
    assert.equal(rewritten(note, task, { path: PATH, shown: "Other words" }), note.replace(`${task.shown}${ANCHOR}`, `Other words${ANCHOR}`).replace(`Other words${ANCHOR}  `, `Other words${ANCHOR}`));
  });

  it("a block that somebody tore stays whole: nothing is written into it part by part", () => {
    for (const torn of [plain.replace("<!-- orbit-content:begin -->\n", "").replace("<!-- orbit-content:end -->\n", ""), plain.replace(/(^负责.*\n)/m, "$1$1")]) {
      const task = taskIn(torn, ID);
      assert.deepEqual([partsOf(task), rewritten(torn, task, { path: PATH, shown: "Other words" })], [null, null]);
    }
  });

  it("what could not be read again is not written", () => {
    assert.throws(() => rewritten(plain, taskIn(plain, ID), { path: PATH, shown: `Two${ANCHOR}\nlines` }), /cannot be read/);
    assert.throws(() => rewritten(plain, taskIn(plain, ID), { path: PATH, shown: "长".repeat(30000) }), /cannot be read/);
  });
});
