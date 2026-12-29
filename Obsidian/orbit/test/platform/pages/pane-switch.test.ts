import assert from "node:assert/strict";
import { test } from "node:test";
import { history } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { plain } from "../../../src/platform/pages/index.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const BIRDS = "# Birds\n\nBirds seen each month\n\n| Month | Count |\n| --- | ---: |\n| Jan | 2 |\n| Feb | 17 |\n| Mar | 6 |\n| Apr | 4 |\n\nBirds fly.";
const BEACH = "Beach\n\n| Month | Count |\n| --- | ---: |\n| Jan | 2 |\n| Feb | 17 |\n| Mar | 6 |\n\nWarm.";

test("switching a pane from a longer note to a shorter one drops the typed ranges of the old note", async t => {
  assert.equal(plain(BIRDS).length, 125);
  assert.equal(plain(BEACH).length, 83);
  const kit = new MemoryPages({ clock: new Device(new World(1), []).clock, restMs: 1000, composePollMs: 5 });
  t.after(() => kit.dispose());
  kit.seed("Birds.md", BIRDS);
  kit.seed("Beach.md", BEACH);
  const pane = kit.openPane("Birds.md");
  pane.type("!", pane.text.length);
  kit.switchPane(pane, "Beach.md");
  assert.equal(pane.text, plain(BEACH));
  pane.type("/chart", pane.text.length);
  assert.equal(pane.text, plain(BEACH) + "/chart");
});

test("a note state replaced in the same pane before it is reopened drops the typed ranges of the old note", async t => {
  const kit = new MemoryPages({ clock: new Device(new World(1), []).clock, restMs: 1000, composePollMs: 5 });
  t.after(() => kit.dispose());
  kit.seed("Birds.md", BIRDS);
  const pane = kit.openPane("Birds.md");
  pane.type("!", pane.text.length);
  pane.path = "Beach.md";
  pane.state = EditorState.create({ doc: plain(BEACH), extensions: [history()] });
  pane.type("/chart", pane.text.length);
  assert.equal(pane.text, plain(BEACH) + "/chart");
});
