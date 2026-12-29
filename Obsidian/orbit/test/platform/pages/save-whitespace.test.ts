import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plain } from "../../../src/platform/pages/index.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const PATH = "Notes/whitespace.md";

const CASES = [
  {
    name: "trailing spaces on lines and at the end of the note",
    raw: "alpha  \nbeta   \ngamma  ",
    from: "beta",
    to: "beta edited",
    expected: "alpha  \nbeta edited   \ngamma  ",
  },
  {
    name: "a byte order mark before a multi-byte first character",
    raw: "\uFEFF甲🚀 第一行\nsecond\n",
    from: "second",
    to: "second edited",
    expected: "\uFEFF甲🚀 第一行\nsecond edited\n",
  },
  {
    name: "tabs for indentation and inside a line",
    raw: "\tindented\n\t\tmore\twith tab\n",
    from: "more",
    to: "more edited",
    expected: "\tindented\n\t\tmore edited\twith tab\n",
  },
  {
    name: "mixed CRLF and LF line endings",
    raw: "\uFEFFone\r\ntwo\nthree\r\n",
    from: "two",
    to: "TWO",
    expected: "\uFEFFone\r\nTWO\nthree\r\n",
  },
] as const;

describe("note save round-trips whitespace and multi-byte text", () => {
  for (const one of CASES) {
    it(`keeps ${one.name} across repeated saves and a reopen`, async t => {
      const kit = new MemoryPages({ clock: new Device(new World(1), []).clock, restMs: 40, composePollMs: 5 });
      t.after(() => kit.dispose());
      kit.seed(PATH, one.raw);
      const pane = kit.openPane(PATH);
      assert.equal(pane.text, plain(one.raw));
      const at = pane.text.indexOf(one.from);
      assert.ok(at >= 0, `the edit target stands in ${one.name}`);
      pane.replace(at, at + one.from.length, one.to);
      assert.equal(await kit.save(PATH), true);
      assert.equal(kit.readRaw(PATH), one.expected);
      assert.equal(pane.text, plain(one.expected));
      assert.equal(await kit.save(PATH), true);
      assert.equal(kit.readRaw(PATH), one.expected, "a second save writes the same bytes");
      await kit.closePane(pane);
      const reopened = kit.openPane(PATH);
      assert.equal(reopened.text, plain(one.expected));
      assert.equal(await kit.save(PATH), true);
      assert.equal(kit.readRaw(PATH), one.expected, "a save after reopening writes the same bytes");
    });
  }
});
