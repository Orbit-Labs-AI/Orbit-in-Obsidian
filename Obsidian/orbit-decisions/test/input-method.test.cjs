"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost } = require("./helpers/decision-host.cjs");

const EDITED = ["Rewritten question", "Rewritten option"];

async function editedVote(t) {
  const host = await decisionHost(t), id = await host.decision(), { child } = host.openDialog(id);
  host.click(child.editButton);
  host.fill(child.editing.rows[1].input, EDITED[1]);
  host.fill(child.titleInput, EDITED[0]);
  return {
    host, field: child.titleInput,
    form: () => (child.editing ? [child.titleInput.value, child.editing.rows[1].input.value] : null),
    async saved() { await host.settle(); const { title, options } = host.api.get("decision", id).values; return [title, options[1].label]; },
  };
}

test("Escape that closes the candidates of an input method keeps the edit of a vote, and the next Escape cancels it", async t => {
  const { host, form } = await editedVote(t);
  host.dom.compose(["ni", "nih"], "", { key: "Escape" });
  assert.deepEqual(form(), EDITED);
  host.press("Escape");
  assert.equal(form(), null);
});

test("Mod+Enter in the middle of a word of an input method does not save the edit of a vote", async t => {
  const { host, field, form, saved } = await editedVote(t), before = await saved(), { KeyboardEvent } = host.dom.window;
  field.addEventListener("compositionupdate", () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, isComposing: true, keyCode: 229, bubbles: true, cancelable: true }));
  }, { once: true });
  host.dom.compose(["ni", "nih"], "");
  assert.deepEqual([form(), await saved()], [EDITED, before]);
  host.press("Enter", { mod: true });
  assert.deepEqual(await saved(), EDITED);
});
