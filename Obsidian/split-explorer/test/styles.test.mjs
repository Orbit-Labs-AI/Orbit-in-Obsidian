import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { cssRules, kitStylesheets, parseSelector } from "../../orbit-collab-core/test/helpers/source-walk.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const collabSource = path.join(pluginRoot, "src", "collab");
const OWN_STYLESHEET = "split-explorer/styles.css";
const EXPLORER_LAYER = "orbit-core/styles/split-explorer.css";
const OBSIDIAN_CLASSES = new Set(["flair", "tree-item-self", "tree-item-inner", "is-clickable", "is-active", "has-focus", "clickable-icon"]);

const normal = selector => selector.replace(/\s+/g, " ").replace(/\s*([>+~,])\s*/g, "$1").trim();
const declarationsOf = (rules, selector) => {
  const wanted = normal(selector);
  const found = rules.filter(rule => normal(rule.selector) === wanted);
  return Object.fromEntries(found.flatMap(rule => rule.declarations.map(declaration => [declaration.property, declaration.value.replace(/\s+/g, " ")])));
};
const hasSelector = (rules, selector) => rules.some(rule => normal(rule.selector) === normal(selector));

function styledClasses() {
  const names = new Set();
  for (const rel of [OWN_STYLESHEET, ...kitStylesheets()]) {
    for (const rule of cssRules(rel)) for (const name of parseSelector(rule.selector).allPositiveClasses) names.add(name);
  }
  return names;
}

function drawnClasses() {
  const elements = [];
  const states = new Set();
  for (const file of readdirSync(collabSource).filter(name => name.endsWith(".js"))) {
    const text = readFileSync(path.join(collabSource, file), "utf8");
    for (const match of text.matchAll(/\bcls:\s*(['"`])([^'"`]+)\1/g)) elements.push({ file, classes: match[2].split(/\s+/).filter(Boolean) });
    for (const match of text.matchAll(/\b(?:addClass|toggleClass|removeClass)\?*\.?\(\s*(['"`])([^'"`]+)\1/g)) states.add(match[2]);
  }
  for (const match of readFileSync(path.join(collabSource, "reviews.js"), "utf8").matchAll(/action\([^)]*?'(split-explorer-[^']+)'\s*,?\s*\)/gs)) {
    elements.push({ file: "reviews.js", classes: match[1].split(/\s+/) });
  }
  return { elements, states };
}

test("every element Split View's Collab code draws carries a class that its stylesheet, the kit or Obsidian styles", () => {
  const styled = styledClasses();
  const { elements, states } = drawnClasses();
  assert.ok(elements.length >= 8, "the check finds the elements the Collab code draws");
  for (const { file, classes } of elements) {
    assert.ok(classes.some(name => styled.has(name) || OBSIDIAN_CLASSES.has(name)), `${file}: ${classes.join(" ")} has no style`);
  }
  for (const name of states) assert.ok(styled.has(name) || OBSIDIAN_CLASSES.has(name), `state class ${name} has no style`);
});

test("Split View's stylesheet holds only rules under its own classes; the panes' rules live in the kit's explorer layer", () => {
  const rules = cssRules(OWN_STYLESHEET);
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    const classes = parseSelector(rule.selector).allPositiveClasses;
    assert.ok(classes.some(name => name.startsWith("split-explorer-")), `${rule.selector} is not scoped to Split View`);
    assert.equal(classes.includes("split-explorer-row"), false, `${rule.selector} belongs to the explorer layer`);
  }
});

test("the unified view hides the resize handles only around Split View's own panes", () => {
  const rules = [...cssRules(EXPLORER_LAYER), ...cssRules(OWN_STYLESHEET)];
  assert.equal(hasSelector(rules, ".mod-left-split .workspace-tabs > .workspace-leaf-resize-handle"), false);
  assert.ok(rules.some(rule => normal(rule.selector).endsWith(normal(".split-explorer-unified-above > .workspace-leaf-resize-handle"))));
  assert.ok(rules.some(rule => normal(rule.selector).endsWith(normal(".workspace-tabs:has(+ .split-explorer-unified-hidden) > .workspace-leaf-resize-handle"))));
});

test("a pane's row keeps its icons at a fixed width, clips itself and scrolls its folders sideways with edge masks and a +N badge", () => {
  const rules = cssRules(EXPLORER_LAYER);
  assert.equal(declarationsOf(rules, ".split-explorer-row").overflow, "hidden");
  assert.equal(declarationsOf(rules, ".split-explorer-row .split-explorer-switcher-wrap").overflow, "hidden");
  const icon = declarationsOf(rules, ".split-explorer-row .clickable-icon");
  assert.deepEqual([icon.flex, icon.width, icon["min-width"]], ["0 0 auto", "26px", "26px"]);
  const glyph = declarationsOf(rules, ".split-explorer-row .clickable-icon svg");
  assert.deepEqual([glyph.width, glyph.height], ["var(--icon-size, 16px)", "var(--icon-size, 16px)"]);
  const review = declarationsOf(rules, ".split-explorer-row .split-explorer-review-button");
  assert.deepEqual([review.width, review["min-width"]], ["auto", "26px"]);
  assert.ok(rules.some(rule => rule.selector.includes("split-explorer-switcher") && rule.declarations.some(d => d.property === "overflow-x" && d.value === "auto")));
  assert.equal(rules.some(rule => rule.selector.includes("split-explorer-switcher") && rule.declarations.some(d => d.property === "scroll-behavior" && d.value === "smooth")), false);
  for (const edge of ["has-overflow-left", "has-overflow-right"]) assert.ok(rules.some(rule => rule.selector.includes(edge)), edge);
  assert.ok(hasSelector(rules, '.split-explorer-row .split-explorer-switcher-nav.is-next[data-count]:not([data-count=""])::after'));
  assert.equal(declarationsOf(rules, ".split-explorer-switch > *")["pointer-events"], "none");
});
