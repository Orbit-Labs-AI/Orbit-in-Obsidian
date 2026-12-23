"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost } = require("./helpers/dialogs-host.cjs");

const COMPOSING = { isComposing: true, keyCode: 229 };
const EDITED = ["Rewritten question", "Rewritten option"];

async function editedVote(t) {
  const host = await dialogHost(), id = await host.decision(), modal = host.openDialog(id), { child } = modal;
  t.after(() => modal.close());
  host.click(child.editButton);
  host.type(child.titleInput, EDITED[0]);
  host.type(child.editing.rows[1].input, EDITED[1]);
  return {
    press: (modifiers, key, event) => host.app.keymap.stack.at(-1).keys.find(entry => entry.key === key && entry.modifiers.join() === modifiers.join()).handler({ key, ...event }),
    form: () => (child.editing ? [child.titleInput.value, child.editing.rows[1].input.value] : null),
    async saved() { await host.settle(20); const { title, options } = host.api.get("decision", id).values; return [title, options[1].label]; },
  };
}

test("Escape that closes the candidates of an input method keeps the edit of a vote, and the next Escape cancels it", async t => {
  const { press, form } = await editedVote(t);
  assert.notEqual(press([], "Escape", COMPOSING), false, "the key goes on to the input method");
  assert.deepEqual(form(), EDITED);
  assert.equal(press([], "Escape"), false);
  assert.equal(form(), null);
});

test("Mod+Enter in the middle of a word of an input method does not save the edit of a vote", async t => {
  const { press, form, saved } = await editedVote(t), before = await saved();
  assert.notEqual(press(["Mod"], "Enter", COMPOSING), false, "the key goes on to the input method");
  assert.deepEqual([form(), await saved()], [EDITED, before]);
  assert.equal(press(["Mod"], "Enter"), false);
  assert.deepEqual(await saved(), EDITED);
});
