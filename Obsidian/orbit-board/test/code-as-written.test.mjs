import { test } from "node:test";
import assert from "node:assert/strict";
import { copyCode, createMarkdownRenderer } from "../../orbit-core/test/helpers/markdown-renderer.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createDom } from "../../orbit-testkit/dom.mjs";
import loader from "../../orbit-testkit/loader.cjs";

test("the copy button of a code block in a task's steps copies the code that is shown", async t => {
  const clock = createClock(), dom = createDom({ clock }), { obsidian } = createMarkdownRenderer();
  t.after(() => dom.dispose());
  const { renderMarkdown } = loader.createSandbox(obsidian).source("orbit-board/src/ui.js"), code = "mysql team <dump.sql";
  const steps = ["1. Load the dump:", "   \x60\x60\x60sh", "   " + code, "   \x60\x60\x60"].join("\n");
  const shown = renderMarkdown({ app: {} }, dom.document.body, steps, "Tasks/a.md", null);
  await clock.settle();
  assert.equal(shown.querySelector("code").textContent, code + "\n");
  assert.equal(await copyCode(shown), code);
});
