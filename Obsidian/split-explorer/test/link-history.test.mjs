import assert from "node:assert/strict";
import test from "node:test";
import { team } from "./vault-device.mjs";

const old = "Work/Plan/note.md";
const moved = "Brand/Assets/note.md";

async function note(t, text, options = {}) {
  const { d } = await team(t, {
    files: { [old]: text, "Work/Plan/n.md": "target", "Brand/Assets/x.md": "x", "Brand/logo.png": "unrelated" },
    ...options,
  });
  const entry = await d.on(d.plugin.moveToFolder(d.items(old), d.item("Brand/Assets")));
  await d.settle();
  return { d, entry };
}

test("a quoted fence ends before the next line, whether it opens a new code block or contains prose", async t => {
  const lines = ["> ```", "> sample", "```js", "[code](n.md)", "```", "[text](n.md)", "> ~~~", "> code", "[after](n.md)"];
  for (const eol of ["\r\n", "\n"]) {
    const { d } = await note(t, lines.join(eol), { config: { alwaysUpdateLinks: false } });
    assert.equal(d.text(moved), lines.map((line, i) => [5, 8].includes(i) ? line.replace("n.md", "../../Work/Plan/n.md") : line).join(eol));
  }
});
