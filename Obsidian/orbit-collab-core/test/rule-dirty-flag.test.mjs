import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, classIndex, isMemberName, isName, isPunct, javaScriptOf, sourceFiles } from "./helpers/source-walk.mjs";

const DIRTY_FLAG_RULE = "A view of an Orbit plugin has no property dirty, no method isDirty and no semaphores.dirty: Orbit Sync reads them as unsaved work before it reloads a plugin (development.md, Compatibility).";
const DIRTY_FLAGS = new Set(["dirty", "isDirty", "semaphores"]);
const VIEW_BASES = new Set(["ItemView", "View", "FileView", "TextFileView", "EditableFileView", "MarkdownView"]);
const DIRTY_FLAG_READERS = Object.freeze(["orbit-sync/src/config-apply.js", "orbit-sync/src/open-notes.js", "orbit-core/storage/open-editor.js", "orbit-core/storage/pane-text.js"]);
const MEMBER_FOLLOWERS = new Set(["=", ";", "(", "}"]);

function dirtyFlagSites(model, isView) {
  const { tokens } = model;
  const sites = [];
  const views = model.classes.filter(isView);
  tokens.forEach((token, index) => {
    if (token.type !== "name" || !DIRTY_FLAGS.has(token.value)) return;
    if (isMemberName(model, index)) {
      const owner = tokens[index - 2];
      const inView = views.find(cls => index > cls.bodyStart && index < cls.bodyEnd);
      if (isName(owner, "this") && inView) sites.push({ file: model.rel, line: model.lineOf(index), key: `${inView.name}.${token.value}` });
      else if (isName(owner, "view")) sites.push({ file: model.rel, line: model.lineOf(index), key: `view.${token.value}` });
      return;
    }
    const declaredIn = views.find(cls => model.enclosing[index] === cls.bodyStart);
    if (declaredIn && MEMBER_FOLLOWERS.has(tokens[index + 1]?.type === "punct" ? tokens[index + 1].value : "")) {
      sites.push({ file: model.rel, line: model.lineOf(index), key: `${declaredIn.name}.${token.value}` });
    }
  });
  return sites;
}

describe("views carry no unsaved-work flag", () => {
  it("the check finds flags on views and on view objects and ignores other classes", () => {
    const model = javaScriptOf("orbit-board/src/planted.js", [
      "class PlantedView extends ItemView {",
      "  dirty = false;",
      "  isDirty() { return this.dirty; }",
      "  get semaphores() { return {}; }",
      "  redraw() { this.dirty = true; }",
      "}",
      "class Cache { flush() { this.dirty = false; } }",
      "function mark(leaf) { leaf.view.dirty = true; let dirty = 1; return dirty; }",
    ].join("\n"));
    const isView = cls => VIEW_BASES.has(cls.superName);
    assert.deepEqual(dirtyFlagSites(model, isView).map(site => site.key), [
      "PlantedView.dirty",
      "PlantedView.isDirty",
      "PlantedView.dirty",
      "PlantedView.semaphores",
      "PlantedView.dirty",
      "view.dirty",
    ]);
  });

  it(DIRTY_FLAG_RULE, t => {
    const files = sourceFiles();
    const index = classIndex(files);
    const isView = cls => index.inherits(cls, VIEW_BASES);
    const sites = files.filter(rel => !DIRTY_FLAG_READERS.includes(rel)).flatMap(rel => dirtyFlagSites(javaScriptOf(rel), isView));
    const result = checkSites(t, { check: "view-dirty-flag", rule: DIRTY_FLAG_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it("the readers of the flags exist, and read them from a view instead of declaring one", () => {
    const files = new Set(sourceFiles());
    for (const reader of DIRTY_FLAG_READERS) {
      assert.ok(files.has(reader), `${reader} is a source file`);
      const model = javaScriptOf(reader);
      assert.ok(model.tokens.some((token, index) => DIRTY_FLAGS.has(token.value) && isMemberName(model, index)), `${reader} reads a flag of a view`);
      assert.deepEqual(model.classes.filter(cls => VIEW_BASES.has(cls.superName)), [], `${reader} declares no view`);
    }
  });
});
