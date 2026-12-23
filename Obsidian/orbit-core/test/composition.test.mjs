import { test } from "node:test";
import assert from "node:assert/strict";

import { composingKey } from "../ui/composition.js";

test("a key belongs to the input method while a word is being composed, and when only the key code says so", () => {
  for (const event of [{ key: "Escape", isComposing: true }, { key: "Enter", isComposing: false, keyCode: 229 }, { key: "Process", isComposing: true, keyCode: 229 }]) assert.equal(composingKey(event), true);
  for (const event of [{ key: "Escape", isComposing: false, keyCode: 27 }, { key: "Enter", keyCode: 13 }, {}, undefined]) assert.equal(composingKey(event), false);
});
