import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  KIT_STYLES_ROOT, KIT_OWNER, LAYER_FILE_OWNERS, FOCUS_TOKENS, THEME_SELECTORS,
  blankComments, parseCss, specificity, compareSpecificity, subjectOf, subjectsOf, refines, propertiesConflict,
  customProperties, varNames, loadKitLayerFiles, violationKey, allowlistDrift,
} from "./helpers/kit-css-rules.mjs";

const CHECK = "kit-css";
const LAYERS = loadKitLayerFiles();
const SHEETS = [...LAYERS].flatMap(([layer, files]) => files.map(name => {
  const source = fs.readFileSync(path.join(KIT_STYLES_ROOT, name), "utf8");
  return { layer, name, file: `orbit-core/styles/${name}`, owner: LAYER_FILE_OWNERS[name] || KIT_OWNER, source, ...parseCss(source, { file: name }) };
}));
const TOKENS_SHEET = SHEETS.find(sheet => sheet.name === "tokens.css");
const THEME_TOKENS = new Set(TOKENS_SHEET.rules.flatMap(rule => customProperties(rule).map(item => item.property)));
const SCALE_TOKEN = /^--orbit-ui-(space-\d+|radius-(xs|s|m|l|xl|pill)|text-(2xs|xs|s|m|l|xl|2xl)|weight-[a-z]+|icon-(xs|s|m|l)|avatar-(s|m|l)|elevation-\d|z-[a-z]+|focus-color|focus-ring|focus-ring-inset|feedback|fast|slow|ease|ease-exit|progress-delay|busy-delay|pulse|overlay-bg|skeleton|control|control-s|control-l|row|row-compact)$/;
const FOCUS_RING_PROPERTIES = ["outline", "outline-color", "box-shadow", "border-color"];
const FIELDS_RINGED_BY_CONTAINER = Object.freeze({ "orbit-live-editor-input": "orbit-live-editor", "orbit-picker-tokens": "orbit-picker-tokens", "orbit-picker-combo": "orbit-picker-combo" });
const BASE_LAYER = "base";
const CONTROLS_FILE = "controls.css";

function collect(rule, each) {
  const found = {};
  for (const sheet of SHEETS) for (const item of each(sheet)) (found[sheet.owner] ||= []).push(violationKey(rule, sheet.file, item.selector, item.detail));
  return found;
}

function valuesOf(rule) {
  return Object.fromEntries(rule.declarations.map(item => [item.property, item.value]));
}

function hiddenRules(sheet) {
  return sheet.rules.filter(rule => !rule.context.length && rule.selectors.every(selector => /\[hidden\]$/.test(selector.trim())) && rule.declarations.some(item => item.property === "display" && item.value === "none"));
}

function ancestorClasses(selector) {
  const subject = subjectOf(selector);
  const head = selector.slice(0, selector.length - subject.length).replace(/:(not|where)\((?:[^()]|\([^()]*\))*\)/g, "");
  return [...head.matchAll(/\.([\w-]+)/g)].map(match => match[1]).filter(name => name !== "theme-dark");
}

function drawsRing(values) {
  return ["box-shadow", "border-color", "outline", "outline-color"].some(property => values[property] && !/^(none|0|transparent)$/i.test(values[property].trim()));
}

describe("kit layers: the rules of the kit stylesheet as checks", () => {
  it("every stylesheet in orbit-core/styles belongs to exactly one kit layer", () => {
    const listed = [...LAYERS.values()].flat();
    const files = fs.readdirSync(KIT_STYLES_ROOT).filter(name => name.endsWith(".css")).sort();
    assert.deepEqual([...listed].sort(), files);
    assert.equal(new Set(listed).size, listed.length);
  });

  it("no kit layer holds a template placeholder or a remote URL", () => {
    const found = collect("source", sheet => {
      const code = blankComments(sheet.source);
      const items = [];
      if (code.includes("${")) items.push({ selector: "(file)", detail: "template placeholder" });
      for (const match of code.matchAll(/(url\(\s*["']?\s*(?:https?:)?\/\/[^)]*\)|@import\s+["']?(?:https?:)?\/\/[^;]*)/gi)) items.push({ selector: "(file)", detail: match[1] });
      return items;
    });
    assert.deepEqual(allowlistDrift(CHECK, "source", found), []);
  });

  it("theme tokens are declared only on body, .theme-dark and :root", () => {
    const misplaced = TOKENS_SHEET.rules.flatMap(rule => rule.selectors.filter(selector => !THEME_SELECTORS.includes(selector.trim())));
    const other = TOKENS_SHEET.rules.flatMap(rule => rule.declarations.filter(item => !item.property.startsWith("--")).map(item => item.property));
    assert.deepEqual(misplaced, []);
    assert.deepEqual(other, []);
    assert.ok(THEME_TOKENS.size >= 80);
  });

  it("no kit rule outside tokens.css redeclares a theme token", () => {
    const found = collect("theme-token", sheet => sheet === TOKENS_SHEET ? [] : sheet.rules.flatMap(rule => customProperties(rule).filter(item => THEME_TOKENS.has(item.property)).map(item => ({ selector: rule.selectors.join(", "), detail: item.property }))));
    assert.deepEqual(allowlistDrift(CHECK, "theme-token", found), []);
  });

  it("the tokens hold the values the contract fixes, with their aliases and their dark theme values", () => {
    const body = Object.fromEntries(TOKENS_SHEET.rules.filter(rule => !rule.context.length && rule.selectors.includes("body")).flatMap(rule => customProperties(rule).map(item => [item.property, item.value])));
    const dark = Object.fromEntries(TOKENS_SHEET.rules.filter(rule => rule.selectors.includes(".theme-dark")).flatMap(rule => customProperties(rule).map(item => [item.property, item.value])));
    const expected = {
      "--orbit-ui-feedback": "80ms", "--orbit-ui-fast": "100ms", "--orbit-ui-progress-delay": "120ms", "--orbit-ui-busy-delay": "400ms", "--orbit-ui-pulse": "1200ms",
      "--orbit-ui-slow": "var(--orbit-ui-fast)", "--orbit-ui-shadow-xs": "var(--orbit-ui-elevation-1)", "--orbit-ui-shadow-pop": "var(--orbit-ui-elevation-3)",
      "--orbit-ui-pop-bg": "var(--orbit-ui-overlay-bg)", "--orbit-ui-overlay-bg": "var(--background-primary)",
      "--orbit-ui-space-1": "2px", "--orbit-ui-space-2": "4px", "--orbit-ui-space-3": "6px", "--orbit-ui-space-4": "8px", "--orbit-ui-space-5": "10px",
      "--orbit-ui-space-6": "12px", "--orbit-ui-space-7": "16px", "--orbit-ui-space-8": "20px", "--orbit-ui-space-9": "24px", "--orbit-ui-space-10": "32px",
      "--orbit-ui-radius-xs": "4px", "--orbit-ui-radius-s": "6px", "--orbit-ui-radius-m": "10px", "--orbit-ui-radius-l": "14px", "--orbit-ui-radius-xl": "18px", "--orbit-ui-radius-pill": "999px",
      "--orbit-ui-text-2xs": "10.5px", "--orbit-ui-text-xs": "11.5px", "--orbit-ui-text-s": "12px", "--orbit-ui-text-m": "13px", "--orbit-ui-text-l": "14px", "--orbit-ui-text-xl": "17px", "--orbit-ui-text-2xl": "20px",
      "--orbit-ui-weight-medium": "500", "--orbit-ui-weight-strong": "600", "--orbit-ui-weight-title": "650",
      "--orbit-ui-icon-xs": "12px", "--orbit-ui-icon-s": "14px", "--orbit-ui-icon-m": "16px", "--orbit-ui-icon-l": "18px",
      "--orbit-ui-avatar-s": "18px", "--orbit-ui-avatar-m": "20px", "--orbit-ui-avatar-l": "24px",
      "--orbit-ui-control-s": "24px", "--orbit-ui-control": "28px", "--orbit-ui-control-l": "32px", "--orbit-ui-row": "34px", "--orbit-ui-row-compact": "28px",
      "--orbit-ui-z-sticky": "3", "--orbit-ui-z-float": "5", "--orbit-ui-z-overlay": "var(--layer-menu, 65)", "--orbit-ui-z-tooltip": "var(--layer-tooltip, 70)",
      "--orbit-ui-focus-color": "hsla(var(--interactive-accent-hsl), .7)", "--orbit-ui-focus-ring": "0 0 0 2px var(--orbit-ui-focus-color)",
      "--orbit-ui-focus-ring-inset": "inset 0 0 0 2px var(--orbit-ui-focus-color)",
      "--orbit-ui-ease": "cubic-bezier(.2, .8, .2, 1)", "--orbit-ui-ease-exit": "cubic-bezier(.4, 0, 1, 1)",
    };
    assert.deepEqual(Object.fromEntries(Object.keys(expected).map(name => [name, body[name]])), expected);
    for (const name of ["--orbit-ui-elevation-1", "--orbit-ui-elevation-2", "--orbit-ui-elevation-3", "--orbit-ui-skeleton"]) assert.ok(body[name] && dark[name] && body[name] !== dark[name], name);
    assert.equal(dark["--orbit-ui-overlay-bg"], "var(--background-secondary)");
  });

  it("every scale token that a kit layer reads is declared in tokens.css", () => {
    const found = collect("token-undeclared", sheet => sheet.rules.flatMap(rule => rule.declarations.flatMap(item => varNames(item.value).filter(name => SCALE_TOKEN.test(name) && !THEME_TOKENS.has(name)).map(name => ({ selector: rule.selectors.join(", "), detail: name })))));
    assert.deepEqual(allowlistDrift(CHECK, "token-undeclared", found), []);
  });

  it("every kit class that sets display is in its stylesheet's final [hidden] rule", () => {
    const found = collect("hidden", sheet => {
      const covers = hiddenRules(sheet).flatMap(rule => rule.selectors.map(selector => ({ order: rule.order, weight: specificity(selector), subjects: subjectsOf(selector.trim().replace(/\[hidden\]$/, "")) })));
      const items = [];
      for (const rule of sheet.rules) {
        if (hiddenRules(sheet).includes(rule)) continue;
        const display = rule.declarations.filter(item => item.property === "display").pop();
        if (!display || /^none$/i.test(display.value)) continue;
        for (const selector of rule.selectors) {
          const weight = specificity(selector);
          for (const subject of subjectsOf(selector)) {
            if (subject.pseudoElement || !subject.classes.length) continue;
            const covered = covers.some(cover => (compareSpecificity(cover.weight, weight) > 0 || (compareSpecificity(cover.weight, weight) === 0 && cover.order > rule.order))
              && cover.subjects.some(candidate => candidate.classes.length && candidate.classes.every(name => subject.classes.includes(name)) && (!candidate.tag || !subject.tag || candidate.tag === subject.tag)));
            if (!covered) items.push({ selector, detail: `display: ${display.value}` });
          }
        }
      }
      return items;
    });
    assert.deepEqual(allowlistDrift(CHECK, "hidden", found), []);
  });

  it("every focus-visible rule draws its ring with the focus tokens", () => {
    const found = collect("focus-ring", sheet => sheet.rules.flatMap(rule => {
      const values = valuesOf(rule);
      const sets = FOCUS_RING_PROPERTIES.filter(property => property in values);
      const tokened = sets.some(property => FOCUS_TOKENS.some(token => values[property].includes(token)));
      return rule.selectors.filter(selector => /:focus-visible/.test(subjectOf(selector)) && sets.length && !tokened).map(selector => ({ selector, detail: sets.map(property => `${property}: ${values[property]}`).join("; ") }));
    }));
    assert.deepEqual(allowlistDrift(CHECK, "focus-ring", found), []);
  });

  it("no rule turns a focus ring off without drawing a replacement, in the same rule or in its field's container", () => {
    const containerRings = new Set(SHEETS.flatMap(sheet => sheet.rules.filter(rule => drawsRing(valuesOf(rule))).flatMap(rule => rule.selectors.map(selector => (/^(?:body\s+)?\.([\w-]+):focus-within$/.exec(selector.trim()) || [])[1]).filter(Boolean))));
    const found = collect("focus-removed", sheet => sheet.rules.flatMap(rule => {
      const values = valuesOf(rule);
      const removes = (values.outline && /^(none|0)$/i.test(values.outline.trim())) || (values["box-shadow"] && /^none$/i.test(values["box-shadow"].trim()) && !values.outline);
      if (!removes || drawsRing(values)) return [];
      return rule.selectors.filter(selector => /:focus(-visible|-within)?\b/.test(subjectOf(selector))).filter(selector => {
        const classes = [...selector.matchAll(/\.([\w-]+)/g)].map(match => match[1]);
        return !classes.some(name => FIELDS_RINGED_BY_CONTAINER[name] && containerRings.has(FIELDS_RINGED_BY_CONTAINER[name]));
      }).map(selector => ({ selector, detail: Object.entries(values).map(([property, value]) => `${property}: ${value}`).join("; ") }));
    }));
    assert.deepEqual(allowlistDrift(CHECK, "focus-removed", found), []);
  });

  it("the fields whose own ring is off sit in a container whose focus-within rule draws one", () => {
    for (const container of new Set(Object.values(FIELDS_RINGED_BY_CONTAINER))) {
      const rule = SHEETS.flatMap(sheet => sheet.rules).find(candidate => candidate.selectors.some(selector => selector.trim().replace(/^body\s+/, "") === `.${container}:focus-within`));
      assert.ok(rule && drawsRing(valuesOf(rule)), container);
    }
  });

  it("no kit rule ties a kit rule of another layer on the same property for the same element", () => {
    const entries = SHEETS.flatMap(sheet => sheet.rules.flatMap(rule => rule.selectors.map(selector => ({ sheet, rule, selector, weight: specificity(selector), subjects: subjectsOf(selector), ancestors: ancestorClasses(selector) }))));
    const rank = new Map([...LAYERS.keys()].map((layer, index) => [layer, index]));
    const found = {};
    for (let left = 0; left < entries.length; left++) {
      for (let right = left + 1; right < entries.length; right++) {
        const a = entries[left], b = entries[right];
        if (a.sheet.layer === b.sheet.layer || compareSpecificity(a.weight, b.weight)) continue;
        if (!a.subjects.some(x => b.subjects.some(y => refines(x, y)))) continue;
        if (!(a.ancestors.every(name => b.ancestors.includes(name)) || b.ancestors.every(name => a.ancestors.includes(name)))) continue;
        const clash = [...new Set(a.rule.declarations.filter(mine => b.rule.declarations.some(theirs => propertiesConflict(mine.property, theirs.property) && (mine.property !== theirs.property || mine.value !== theirs.value))).map(item => item.property))];
        if (!clash.length) continue;
        const [later, earlier] = rank.get(a.sheet.layer) > rank.get(b.sheet.layer) ? [a, b] : [b, a];
        (found[later.sheet.owner] ||= []).push(violationKey("tie", later.sheet.file, later.selector, `${earlier.sheet.file}: ${earlier.selector} on ${clash.join(", ")}`));
      }
    }
    assert.deepEqual(allowlistDrift(CHECK, "tie", found), []);
  });

  it("the base layer keeps no second definition of a class that the controls layer defines", () => {
    const own = selector => subjectsOf(selector).filter(subject => subject.classes.length === 1 && !subject.pseudoElement && !ancestorClasses(selector).length).map(subject => subject.classes[0]);
    const controls = SHEETS.find(sheet => sheet.name === CONTROLS_FILE);
    const defined = new Set(controls.rules.flatMap(rule => rule.selectors.flatMap(own)));
    const found = collect("base-redefines", sheet => sheet.layer !== BASE_LAYER ? [] : sheet.rules.flatMap(rule => rule.selectors.filter(selector => own(selector).some(name => defined.has(name))).map(selector => ({ selector, detail: own(selector).filter(name => defined.has(name)).join(", ") }))));
    assert.ok(defined.has("orbit-ui-chip") && defined.has("orbit-ui-banner") && defined.has("orbit-ui-dot"));
    assert.deepEqual(allowlistDrift(CHECK, "base-redefines", found), []);
  });

  it("participant/recipient chip flex-shrink rule matches or beats body .orbit-ui-chip specificity", () => {
    const controls = SHEETS.find(sheet => sheet.name === CONTROLS_FILE);
    const baseChip = controls.rules.find(rule => rule.selectors.includes("body .orbit-ui-chip") && rule.declarations.some(d => d.property === "flex"));
    const shrinkRule = controls.rules.find(
      rule => rule.declarations.some(d => d.property === "flex-shrink" && d.value === "1")
        && rule.selectors.some(s => s.includes(".orbit-ui-recipients") && s.includes(".orbit-ui-chip")),
    );
    assert.ok(baseChip && shrinkRule);
    assert.ok(compareSpecificity(specificity(shrinkRule.selectors[0]), specificity("body .orbit-ui-chip")) >= 0);
  });

  it("meta separator rules match immediate next visible sibling instead of general ~ sibling", () => {
    const panel = SHEETS.find(sheet => sheet.name === "panel.css");
    const metaSelectors = panel.rules.flatMap(rule => rule.selectors).filter(s => s.includes(".orbit-ui-meta") && s.includes(":has("));
    assert.ok(metaSelectors.length >= 2);
    assert.equal(metaSelectors.some(s => s.includes(":has(~")), false);
    assert.ok(metaSelectors.every(s => s.includes(":has(+ :not(") && s.includes(":has(+ [hidden] + :not(")));
  });
});
