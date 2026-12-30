import assert from "node:assert/strict";
import test from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { checkboxes, updateCheckbox } from "../../../src/contracts/task-notes.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { splitSteps } from "../../../src/modules/task/checkbox.ts";
import { desk } from "../docmodel/desk.ts";
import { taskModules } from "./fixture.ts";

const path = "Books/Proof.md";
const before = "\ufeff# Proof\r\n\r\n- [ ] Top\r\n\t+ [ ]\tRead @kai 📅 2026-12-30 ⏫ ^mine  \r\n\t  Keep this.\r\n- [ ] Tail\r\n";

test("splitting offers only unambiguous checklist lines without a link or a repeating rule", { tags: ["task.split"] }, () => {
  const keep = ["- [ ] Duplicate", "- [ ] Already linked ^orbit-example", "- [ ] Weekly 🔁 every week", "- [ ] Duplicate", "~~~", "- [ ] Example", "~~~"];
  const chosen = "+ [ ] 核对图例  ";
  assert.deepEqual(splitSteps([...keep, chosen].join("\r\n")), [{ title: "核对图例", step: chosen }]);
});

export async function opened(text: string) {
  const one = await desk({ [path]: text }, true, taskModules);
  const { file } = await one.finish(one.orbit.me.call(ensureFile, { path }));
  const boxes = () => one.finish(one.orbit.me.call(checkboxes, { file }));
  const update = (at: string, words?: string) => one.finish(one.orbit.me.call(updateCheckbox, { file, at, ...(words ? { words } : { ticked: true }) }));
  return { one, boxes, update, file };
}

test("a tick patches only one byte, a title keeps names, signs, nested lists, tabs and the author's id", { tags: ["task.checkbox", "task.checkbox-signs", "task.minimal-rewrite"] }, async () => {
  const { one, boxes, update } = await opened(before);
  const { rows } = await boxes();
  assert.deepEqual(rows.map(row => row.title), ["Top", "Read", "Tail"]);
  const box = rows[1]!;
  assert.equal(box.priority, "high");
  assert.equal(box.due, "2026-12-30");
  const pane = one.pages.open(path);
  pane.type({ from: 0, to: 0, insert: "Unsaved\n" });
  await update(box.at);
  const ticked = before.replace("# Proof", "Unsaved\r\n# Proof").replace("[ ]\tRead", "[x]\tRead");
  assert.equal(one.pages.files.get(path), ticked);
  await update((await boxes()).rows[1]!.at, "Proofread");
  assert.equal(one.pages.files.get(path), ticked.replace("Read", "Proofread"));
  assert.equal([...one.orbit.me.all(tasks)].length, 0);
  await one.close();
});

test("a second matching line, a stale edit, newlines, Tasks repetition and task IDs stop the write", { tags: ["task.checkbox", "task.checkbox-repeat", "task.checkbox-signs"] }, async () => {
  const raw = "- [ ] same\n- [ ] same\n- [ ] daily 🔁 every day\n- [ ] taken ^orbit-abc\n- [ ] safe `🔁 @kai 📅 2027-01-01`\n\n~~~\n- [ ] code\n~~~\n";
  const { one, boxes, update } = await opened(raw);
  const { rows } = await boxes();
  assert.equal(rows.length, 4);
  assert.equal(rows.at(-1)?.due, null);
  await assert.rejects(update(rows[0]!.at), { code: "ambiguous" });
  await assert.rejects(update(rows[2]!.at), { code: "repeats" });
  await assert.rejects(update(rows.at(-1)!.at, "two\nlines"), { code: "invalid" });
  assert.equal(one.pages.files.get(path), raw);
  const changed = raw.replace("safe", "New words");
  one.pages.outside(path, changed);
  await assert.rejects(update(rows.at(-1)!.at), { code: "changed" });
  assert.equal(one.pages.files.get(path), changed);
  await one.close();
});
