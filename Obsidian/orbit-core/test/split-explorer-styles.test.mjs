import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { KIT_STYLES_ROOT, parseCss } from "./helpers/kit-css-rules.mjs";

const SHEET = parseCss(fs.readFileSync(path.join(KIT_STYLES_ROOT, "split-explorer.css"), "utf8"), { file: "split-explorer.css" });

function declarationsFor(selector) {
  return SHEET.rules
    .filter(rule => !rule.context.length && rule.selectors.some(candidate => candidate.trim() === selector))
    .flatMap(rule => rule.declarations);
}

describe("split-explorer explorer layer", () => {
  it("a folded pane offers no resize handle, neither its own nor the one of the group above it, so no drag changes a stored height", () => {
    for (const selector of [
      ".split-explorer-pane-folded > .workspace-leaf-resize-handle",
      ".workspace-tabs:has(+ .split-explorer-pane-folded) > .workspace-leaf-resize-handle",
    ]) {
      assert.deepEqual(declarationsFor(selector).map(item => [item.property, item.value]), [["display", "none"]], selector);
    }
  });

  it("the help examples keep their line breaks in one rule", () => {
    const rules = SHEET.rules.filter(rule => rule.selectors.some(selector => selector.trim() === ".split-explorer-help code"));
    assert.equal(rules.length, 1);
    assert.deepEqual(Object.fromEntries(rules[0].declarations.map(item => [item.property, item.value])), {
      "font-family": "var(--font-monospace)",
      "white-space": "pre-wrap",
    });
  });
});

describe("split-explorer pane fold button", () => {
  it("the fold button of a pane head takes no room and stays hidden until the pointer nears the left edge or it has keyboard focus, then widens; a folded pane and a touch screen keep it shown", () => {
    const base = Object.fromEntries(declarationsFor(".split-explorer-row .split-explorer-pane-mark").map(item => [item.property, item.value]));
    assert.equal(base.opacity, "0");
    assert.equal(base.display, "flex");
    assert.equal("visibility" in base, false);
    assert.equal(base.position, "relative");
    assert.deepEqual([base.width, base["min-width"], base["padding-inline"]], ["0", "0", "0"]);
    assert.deepEqual(declarationsFor(".split-explorer-row .split-explorer-pane-mark > *").map(item => [item.property, item.value]), [["visibility", "hidden"]]);
    const zone = Object.fromEntries(declarationsFor(".split-explorer-row .split-explorer-pane-mark::after").map(item => [item.property, item.value]));
    assert.equal(zone.position, "absolute");
    assert.equal(zone.inset, "0 -2px 0 calc(-1 * var(--size-4-2))", "the zone reaches 2 px past the button's own place, so a pointer there finds it although it has no width");
    const wrap = Object.fromEntries(declarationsFor(".split-explorer-row .split-explorer-switcher-wrap").map(item => [item.property, item.value]));
    assert.deepEqual([wrap["margin-inline-start"], wrap["padding-inline-start"]], ["calc(-1 * var(--size-4-2))", "var(--size-4-2)"]);
    for (const selector of [
      ".split-explorer-row .split-explorer-pane-mark:hover",
      ".split-explorer-row .split-explorer-pane-mark:focus-visible",
      ".split-explorer-row .split-explorer-pane-mark.is-active",
      '.split-explorer-row .split-explorer-pane-mark[aria-expanded="false"]',
    ]) {
      assert.deepEqual(declarationsFor(selector).map(item => [item.property, item.value]),
        [["opacity", "1"], ["width", "26px"], ["min-width", "26px"], ["padding-inline", "5px"]], selector);
    }
    const shownIcon = SHEET.rules.filter(rule => !rule.context.length && rule.selectors.some(item => item.startsWith(":is(") && item.endsWith("> *")
      && ["pane-mark:hover", "pane-mark:focus-visible", "pane-mark.is-active", 'pane-mark[aria-expanded="false"]'].every(state => item.includes(state))));
    assert.deepEqual(shownIcon.flatMap(rule => rule.declarations).map(item => [item.property, item.value]), [["visibility", "visible"]]);
    const touch = SHEET.rules.filter(rule => rule.context.some(prelude => prelude.includes("hover: none")) && rule.selectors.some(item => item.trim() === ".split-explorer-row .split-explorer-pane-mark"));
    assert.deepEqual(Object.fromEntries(touch.flatMap(rule => rule.declarations).map(item => [item.property, item.value])),
      { opacity: "1", width: "26px", "min-width": "26px", "padding-inline": "5px" });
  });
});
