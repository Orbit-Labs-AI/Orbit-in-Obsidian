import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COLLAB_PLUGINS,
  callArguments,
  checkSites,
  cssRules,
  foreignClass,
  isKitPath,
  isMemberName,
  isName,
  isPunct,
  javaScriptOf,
  kitClasses,
  literalText,
  ownClass,
  parseSelector,
  pluginStylesheets,
  sourceFiles,
} from "./helpers/source-walk.mjs";

const CONTROL_SEGMENTS = new Set(["btn", "button", "chip", "row", "popover", "menu", "toggle"]);
const VISUAL_PROPERTY = /^(?:background(?:-[a-z-]+)?|border(?:-[a-z-]+)?|box-shadow|(?:min-|max-)?height|padding(?:-[a-z-]+)?|font(?:-[a-z-]+)?)$/;
const KIT_CONTROL_CLASS = /(?<![\w.-])orbit-ui-(?:icon-btn|btn|segmented|toolbar|search|filter-chip|chip|popover|pop|rows?|group|switch|banner)(?:-[\w-]+)?(?![\w-])/g;
const ELEMENT_FACTORIES = new Map([["createEl", 0], ["createElement", 0], ["el", 1], ["node", 1], ["element", 1]]);

const KIT_SCOPE_RULE = "A plugin stylesheet restyles a kit class or another plugin's class only under its own scope class.";
const PRIVATE_CONTROL_RULE = "A plugin stylesheet gives no background, border, radius, shadow, height, padding or font to a control of its own: buttons, chips, rows, popovers, menus and toggles come from the kit.";
const HAND_MADE_BUTTON_RULE = "Code outside the kit (orbit-core/ui/) creates no button by hand: buttons come from the kit's helpers.";
const KIT_CONTROL_CLASS_RULE = "Code outside the kit (orbit-core/ui/) writes no class of a kit control: the kit's helpers write their own markup.";

const isControl = compound => compound.element === "button" || compound.elementClasses.some(name => name.split(/-|__/).some(segment => CONTROL_SEGMENTS.has(segment)));
const normalizedSelector = selector => selector.replace(/\s+/g, " ").trim();

function kitScopeSites(plugin, rules, kit) {
  const sites = [];
  for (const rule of rules) {
    const selector = parseSelector(rule.selector);
    const restyles = selector.subject.elementClasses.some(name => kit.has(name) || foreignClass(plugin, name));
    if (!restyles) continue;
    if (selector.allPositiveClasses.some(name => ownClass(plugin, name, kit))) continue;
    sites.push({ file: rule.file, line: rule.line, key: normalizedSelector(rule.selector) });
  }
  return sites;
}

function privateControlSites(rules, kit) {
  const sites = [];
  for (const rule of rules) {
    const { subject } = parseSelector(rule.selector);
    if (!isControl(subject) || subject.elementClasses.some(name => kit.has(name))) continue;
    if (!rule.declarations.some(declaration => VISUAL_PROPERTY.test(declaration.property))) continue;
    sites.push({ file: rule.file, line: rule.line, key: normalizedSelector(rule.selector) });
  }
  return sites;
}

function handMadeButtonSites(model) {
  const { tokens } = model;
  const sites = [];
  tokens.forEach((token, index) => {
    if (token.type === "name" && ELEMENT_FACTORIES.has(token.value) && isPunct(tokens[index + 1], "(")) {
      if (["el", "node", "element"].includes(token.value) && isMemberName(model, index)) return;
      const argument = callArguments(model, index + 1)[ELEMENT_FACTORIES.get(token.value)];
      if (!argument) return;
      const names = tokens.slice(argument.start, argument.end + 1).filter(part => part.type === "string").map(literalText);
      if (!names.includes("button")) return;
      const key = ELEMENT_FACTORIES.get(token.value) === 0 ? `${token.value}("button")` : `${token.value}(…, "button")`;
      sites.push({ file: model.rel, line: model.lineOf(index), key });
      return;
    }
    if (token.type !== "string" || literalText(token) !== "button") return;
    const roleArgument = literalText(tokens[index - 2]) === "role" && isPunct(tokens[index - 1], ",") && isPunct(tokens[index - 3], "(") && isName(tokens[index - 4], "setAttribute");
    const roleProperty = (isName(tokens[index - 2], "role") || literalText(tokens[index - 2]) === "role") && isPunct(tokens[index - 1], ":");
    if (roleArgument || roleProperty) sites.push({ file: model.rel, line: model.lineOf(index), key: "role=\"button\"" });
  });
  return sites;
}

function kitControlClassSites(model) {
  const sites = [];
  model.tokens.forEach((token, index) => {
    const text = literalText(token);
    if (text === null) return;
    for (const match of text.matchAll(KIT_CONTROL_CLASS)) sites.push({ file: model.rel, line: model.lineOf(index), key: match[0] });
  });
  return sites;
}

const codeOutsideKit = () => sourceFiles().filter(rel => !isKitPath(rel) && !rel.includes("/locales/"));

describe("kit controls: plugins draw controls with the kit", () => {
  const kit = kitClasses();

  it("finds the kit's classes in its own layers", () => {
    assert.ok(kit.has("orbit-ui-btn"), "orbit-ui-btn is a kit class");
    assert.ok(kit.has("orbit-ui-chip"), "orbit-ui-chip is a kit class");
    assert.equal(kit.has("is-selected"), false, "state classes are not kit classes");
  });

  it("each check finds a planted site and passes its scoped twin", () => {
    const planted = cssRules("orbit-board/styles/99-planted.css", [
      ".orbit-ui-btn { color: red; }",
      ".orbit-board-view .orbit-ui-btn { color: red; }",
      ".orbit-discussion-thread { padding: 1px; }",
      ".orbit-board-chip { padding: 2px; }",
      ".orbit-board-chip-list { gap: 2px; }",
      "button.orbit-board-mark { font-size: 11px; }",
      ".orbit-ui-btn.orbit-board-mark { padding: 1px; }",
    ].join("\n"));
    assert.deepEqual(kitScopeSites("orbit-board", planted, kit).map(site => site.key), [".orbit-ui-btn", ".orbit-discussion-thread"]);
    assert.deepEqual(privateControlSites(planted, kit).map(site => site.key), [".orbit-board-chip", "button.orbit-board-mark"]);
    const code = javaScriptOf("orbit-board/src/planted.js", [
      "parent.createEl(\"button\", { cls: \"x\" });",
      "doc.createElement('button');",
      "el(bar, \"button\", \"orbit-ui-btn mod-small\");",
      "node(parent, open ? \"button\" : \"span\");",
      "host.setAttribute(\"role\", \"button\");",
      "list.querySelector(\"button\");",
      "const text = \"createEl('button')\";",
      "row.querySelector(\".orbit-ui-chip\");",
      "row.addClass(\"orbit-ui-banner\", \"orbit-ui-btn-label\");",
    ].join("\n"));
    assert.deepEqual(handMadeButtonSites(code).map(site => site.key), ["createEl(\"button\")", "createElement(\"button\")", "el(…, \"button\")", "node(…, \"button\")", "role=\"button\""]);
    assert.deepEqual(kitControlClassSites(code).map(site => site.key), ["orbit-ui-btn", "orbit-ui-banner", "orbit-ui-btn-label"]);
  });

  it(KIT_SCOPE_RULE, t => {
    const sites = COLLAB_PLUGINS.flatMap(plugin => pluginStylesheets(plugin).flatMap(rel => kitScopeSites(plugin, cssRules(rel), kit)));
    const result = checkSites(t, { check: "kit-class-scope", rule: KIT_SCOPE_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it(PRIVATE_CONTROL_RULE, t => {
    const sites = COLLAB_PLUGINS.flatMap(plugin => pluginStylesheets(plugin).flatMap(rel => privateControlSites(cssRules(rel), kit)));
    const result = checkSites(t, { check: "private-control-style", rule: PRIVATE_CONTROL_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it(HAND_MADE_BUTTON_RULE, t => {
    const sites = codeOutsideKit().flatMap(rel => handMadeButtonSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "hand-made-button", rule: HAND_MADE_BUTTON_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it(KIT_CONTROL_CLASS_RULE, t => {
    const sites = codeOutsideKit().flatMap(rel => kitControlClassSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "kit-control-class", rule: KIT_CONTROL_CLASS_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
