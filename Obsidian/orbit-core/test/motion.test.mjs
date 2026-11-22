import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  KIT_STYLES_ROOT, KIT_OWNER, LAYER_FILE_OWNERS, OBSIDIAN_ROOT, MOTION_PROPERTIES, LONG_KEYFRAMES, MOTION_TOKEN_MS, LONG_MOTION_TOKEN_MS, MOTION_LIMIT_MS,
  parseCss, readCssFile, stylesheetFiles, pluginFolders, pluginStylesheets, motionItems, durationMs, inReducedMotion, customProperties,
  violationKey, allowlistDrift, loadCoreModule,
} from "./helpers/kit-css-rules.mjs";

const CHECK = "motion";
const ZEROED_BY_REDUCED_MOTION = Object.freeze(["--orbit-ui-feedback", "--orbit-ui-fast", "--orbit-ui-slow", "--orbit-ui-pulse"]);

const SHEETS = [
  ...stylesheetFiles(KIT_STYLES_ROOT).map(absolute => ({ absolute, owner: LAYER_FILE_OWNERS[path.basename(absolute)] || KIT_OWNER })),
  ...pluginFolders().flatMap(plugin => pluginStylesheets(plugin).map(absolute => ({ absolute, owner: plugin }))),
].map(sheet => {
  const file = path.relative(OBSIDIAN_ROOT, sheet.absolute).split(path.sep).join("/");
  return { ...sheet, file, ...parseCss(readCssFile(sheet.absolute, { skipCoreBlock: true }), { file }) };
});
const TOKENS = parseCss(fs.readFileSync(path.join(KIT_STYLES_ROOT, "tokens.css"), "utf8")).rules;

function collect(rule, each) {
  const found = {};
  for (const sheet of SHEETS) for (const item of each(sheet)) (found[sheet.owner] ||= []).push(violationKey(rule, sheet.file, item.selector, item.detail));
  return found;
}

function moving(sheet) {
  return sheet.rules.filter(rule => !inReducedMotion(rule)).flatMap(rule => motionItems(rule).map(item => ({ rule, item, selector: rule.selectors.join(", ") })));
}

function tokenValue(name, { reduced = false } = {}) {
  const rules = TOKENS.filter(rule => rule.selectors.includes("body") && inReducedMotion(rule) === reduced);
  return rules.flatMap(customProperties).filter(item => item.property === name).pop()?.value;
}

function ms(value) {
  const match = /^(-?[\d.]+)(ms|s)$/.exec(String(value).trim());
  return match ? Number(match[1]) * (match[2] === "s" ? 1000 : 1) : Number.NaN;
}

describe("motion: transitions and animations in every kit layer and every plugin stylesheet", () => {
  it("the motion tokens hold the contract's durations, and reduced motion zeroes feedback, fast and pulse", () => {
    assert.equal(ms(tokenValue("--orbit-ui-feedback")), MOTION_TOKEN_MS["--orbit-ui-feedback"]);
    assert.equal(ms(tokenValue("--orbit-ui-fast")), MOTION_TOKEN_MS["--orbit-ui-fast"]);
    assert.equal(tokenValue("--orbit-ui-slow"), "var(--orbit-ui-fast)");
    assert.equal(ms(tokenValue("--orbit-ui-pulse")), LONG_MOTION_TOKEN_MS["--orbit-ui-pulse"]);
    assert.equal(ms(tokenValue("--orbit-ui-progress-delay")), 120);
    assert.equal(ms(tokenValue("--orbit-ui-busy-delay")), 400);
    for (const name of ["--orbit-ui-feedback", "--orbit-ui-fast", "--orbit-ui-pulse"]) assert.equal(ms(tokenValue(name, { reduced: true })), 0, name);
    assert.ok(Object.values(MOTION_TOKEN_MS).every(value => value <= MOTION_LIMIT_MS));
  });

  it("the timing constants of the loading, overlay and keyed-list modules equal the motion tokens", () => {
    const loading = loadCoreModule("ui/loading.js");
    const overlay = loadCoreModule("ui/overlay.js");
    const keyedList = loadCoreModule("ui/keyed-list.js");
    assert.equal(loading.BUSY_DELAY_MS, ms(tokenValue("--orbit-ui-busy-delay")));
    assert.equal(loading.PROGRESS_DELAY_MS, ms(tokenValue("--orbit-ui-progress-delay")));
    assert.equal(loading.REVEAL_DURATION_MS, ms(tokenValue("--orbit-ui-fast")));
    assert.equal(overlay.TOAST_EXIT_MS, ms(tokenValue("--orbit-ui-fast")));
    assert.equal(keyedList.KEYED_LIST_EXIT_MS, ms(tokenValue("--orbit-ui-fast")));
  });

  it("transitions move only transform, opacity, color, background-color, border-color, box-shadow, outline-color, fill and stroke", () => {
    const found = collect("transition-property", sheet => moving(sheet).filter(({ item }) => item.kind === "transition" && !(item.duration && durationMs(item.duration) === 0) && !MOTION_PROPERTIES.includes(item.target)).map(({ selector, item }) => ({ selector, detail: `${item.target} in ${item.text}` })));
    assert.deepEqual(allowlistDrift(CHECK, "transition-property", found), []);
  });

  it("transitions and animations take their duration from a motion token, and only the allow-listed keyframes run longer", () => {
    const found = collect("duration", sheet => moving(sheet).filter(({ item }) => {
      if (item.durationElsewhere || (item.duration && durationMs(item.duration) === 0)) return false;
      if (item.kind === "animation" && LONG_KEYFRAMES.includes(item.target)) return false;
      return !item.duration || !(item.duration.variable in MOTION_TOKEN_MS);
    }).map(({ selector, item }) => ({ selector, detail: item.text })));
    assert.deepEqual(allowlistDrift(CHECK, "duration", found), []);
  });

  it("keyframes animate only transform, opacity, color, background-color, border-color, box-shadow, outline-color, fill and stroke", () => {
    const found = collect("keyframes", sheet => sheet.keyframes.flatMap(frames => [...new Set(frames.frames.flatMap(frame => frame.declarations.map(item => item.property)).filter(property => !MOTION_PROPERTIES.includes(property)))].map(property => ({ selector: `@keyframes ${frames.name}`, detail: property }))));
    assert.deepEqual(allowlistDrift(CHECK, "keyframes", found), []);
  });

  it("an animation whose duration reduced motion does not zero has a reduced-motion rule for the same selector", () => {
    const found = collect("reduced-motion", sheet => {
      const calmed = new Set(sheet.rules.filter(rule => inReducedMotion(rule) && rule.declarations.some(item => /^animation(-duration|-name)?$/.test(item.property))).flatMap(rule => rule.selectors.map(selector => selector.trim())));
      return moving(sheet).filter(({ item }) => item.kind === "animation" && item.duration && durationMs(item.duration) > 0 && !ZEROED_BY_REDUCED_MOTION.includes(item.duration.variable))
        .flatMap(({ rule, item }) => rule.selectors.filter(selector => !calmed.has(selector.trim())).map(selector => ({ selector, detail: item.text })));
    });
    assert.deepEqual(allowlistDrift(CHECK, "reduced-motion", found), []);
  });

  it("checks every kit layer and the stylesheet of every plugin in the tree", () => {
    assert.ok(SHEETS.filter(sheet => sheet.owner === KIT_OWNER).length >= 15);
    for (const plugin of pluginFolders()) assert.ok(SHEETS.some(sheet => sheet.owner === plugin) || !pluginStylesheets(plugin).length, plugin);
    assert.ok(SHEETS.every(sheet => fs.existsSync(path.join(OBSIDIAN_ROOT, sheet.file))));
  });
});
