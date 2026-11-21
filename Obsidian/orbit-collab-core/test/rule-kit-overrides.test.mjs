import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COLLAB_PLUGINS,
  checkSites,
  compareSpecificity,
  cssRules,
  kitClasses,
  kitStylesheets,
  parseSelector,
  pluginStylesheets,
} from "./helpers/source-walk.mjs";

const OVERRIDE_RULE = "A plugin rule that sets a property on a kit class out-specifies every base kit rule that sets it, so the result never depends on the order of the stylesheets.";
const GLOBAL_CONTEXT_CLASSES = new Set(["theme-dark", "theme-light", "is-mobile", "is-phone", "is-tablet", "is-ios", "is-android", "mod-macos", "mod-windows", "mod-linux", "is-translucent", "is-focused"]);
const GLOBAL_CONTEXT_ELEMENTS = new Set(["", "body", "html"]);
const USER_ACTION_STATES = new Set(["hover", "active", "focus", "focus-visible", "focus-within", "visited", "target", "checked", "disabled", "enabled", "placeholder-shown"]);
const SHORTHAND_EXCEPTIONS = Object.freeze({ border: /^border-(?:.*-)?radius$|^border-(?:spacing|collapse)$/ });

function isGlobalContext(compound) {
  return GLOBAL_CONTEXT_ELEMENTS.has(compound.element)
    && !compound.ids.length
    && !compound.attributes.length
    && compound.classes.every(name => GLOBAL_CONTEXT_CLASSES.has(name));
}

function isBaseRule(selector) {
  const { compounds, subject } = selector;
  if (!compounds.slice(0, -1).every(isGlobalContext)) return false;
  if (subject.attributes.some(attribute => /^\s*hidden\b/.test(attribute))) return false;
  return !subject.pseudoClasses.some(pseudo => USER_ACTION_STATES.has(pseudo.name));
}

function propertiesOverlap(left, right) {
  if (left === right) return true;
  if (left.startsWith("--") || right.startsWith("--")) return false;
  const [shorthand, longhand] = left.length < right.length ? [left, right] : [right, left];
  if (!longhand.startsWith(`${shorthand}-`)) return false;
  return !SHORTHAND_EXCEPTIONS[shorthand]?.test(longhand);
}

function strength(declaration, selector) {
  return [declaration.important ? 1 : 0, ...selector.specificity];
}

const compareStrength = (left, right) => left[0] - right[0] || compareSpecificity(left.slice(1), right.slice(1));

function kitRuleIndex(rules, kit) {
  const byClass = new Map();
  for (const rule of rules) {
    const selector = parseSelector(rule.selector);
    if (!isBaseRule(selector)) continue;
    for (const name of new Set(selector.subject.elementClasses)) {
      if (!kit.has(name)) continue;
      if (!byClass.has(name)) byClass.set(name, []);
      byClass.get(name).push({ rule, selector });
    }
  }
  return byClass;
}

function overrideSites(pluginRules, kitIndex) {
  const sites = [];
  for (const rule of pluginRules) {
    const selector = parseSelector(rule.selector);
    const candidates = [...new Set(selector.subject.elementClasses)].flatMap(name => kitIndex.get(name) ?? [])
      .filter(base => base.selector.subject.pseudoElement === selector.subject.pseudoElement);
    if (!candidates.length) continue;
    const reported = new Set();
    for (const declaration of rule.declarations) {
      if (reported.has(declaration.property)) continue;
      const own = strength(declaration, selector);
      const beaten = candidates.some(base => base.rule.declarations.some(other => propertiesOverlap(other.property, declaration.property)
        && compareStrength(own, strength(other, base.selector)) <= 0));
      if (!beaten) continue;
      reported.add(declaration.property);
      sites.push({ file: rule.file, line: declaration.line, key: `${selector.text.replace(/\s+/g, " ")} { ${declaration.property} }` });
    }
  }
  return sites;
}

describe("plugin overrides of the kit win by specificity", () => {
  it("shorthands overlap their longhands except border with its radius", () => {
    assert.equal(propertiesOverlap("background", "background-color"), true);
    assert.equal(propertiesOverlap("padding-left", "padding"), true);
    assert.equal(propertiesOverlap("border", "border-radius"), false);
    assert.equal(propertiesOverlap("border", "border-top-color"), true);
    assert.equal(propertiesOverlap("--orbit-ui-gap", "--orbit-ui-gap-s"), false);
  });

  it("the check reports a tie and a loss and passes an override that wins", () => {
    const kitRules = cssRules("orbit-core/styles/planted.css", [
      "body button.orbit-ui-btn.mod-primary { box-shadow: var(--orbit-ui-shadow-xs); }",
      ".orbit-ui-btn:hover { background: red; }",
      ".orbit-ui-segmented .orbit-ui-btn { padding: 0; }",
      ".orbit-ui-btn[hidden] { display: none !important; }",
      ".orbit-ui-chip { color: red; }",
    ].join("\n"));
    const index = kitRuleIndex(kitRules, new Set(["orbit-ui-btn", "orbit-ui-chip", "orbit-ui-segmented"]));
    const pluginRules = cssRules("orbit-comments/styles.css", [
      "body button.orbit-ui-btn.orbit-comment-selection { box-shadow: var(--shadow-s); }",
      ".orbit-comments-bar .orbit-ui-btn.orbit-comment-action { box-shadow: none; background: blue; padding: 2px; display: flex; }",
      ".orbit-ui-chip { color: blue; }",
      ".orbit-comments-bar .orbit-ui-chip { color: blue; }",
    ].join("\n"));
    assert.deepEqual(overrideSites(pluginRules, index).map(site => site.key), [
      "body button.orbit-ui-btn.orbit-comment-selection { box-shadow }",
      ".orbit-ui-chip { color }",
    ]);
  });

  it(OVERRIDE_RULE, t => {
    const kitIndex = kitRuleIndex(kitStylesheets().flatMap(rel => cssRules(rel)), kitClasses());
    const sites = COLLAB_PLUGINS.flatMap(plugin => pluginStylesheets(plugin)).flatMap(rel => overrideSites(cssRules(rel), kitIndex));
    const result = checkSites(t, { check: "kit-override-specificity", rule: OVERRIDE_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
