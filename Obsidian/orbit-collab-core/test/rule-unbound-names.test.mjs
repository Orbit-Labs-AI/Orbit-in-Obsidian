import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { absolutePath, checkSites, sourceFiles } from "./helpers/source-walk.mjs";

const NAMES_RULE = "Every name that a module uses is declared in it, imported by it, or on the list of the host's names (HOST_NAMES in rule-unbound-names.test.mjs): a helper that stayed behind when its caller moved is found here, not by a member.";
const HELPER = fileURLToPath(new URL("helpers/unbound-names.mjs", import.meta.url));
const EASILY_MISTAKEN = new Set(["escape", "unescape", "eval"]);
const LANGUAGE_NAMES = Object.getOwnPropertyNames(vm.runInNewContext("globalThis")).filter(name => !EASILY_MISTAKEN.has(name));
const HOST_NAMES = Object.freeze([
  "AbortController", "AbortSignal", "Blob", "Buffer", "CSS", "DOMParser", "Element", "HTMLElement", "IntersectionObserver",
  "MouseEvent", "MutationObserver", "Node", "ResizeObserver", "TextDecoder", "TextEncoder", "URL", "URLSearchParams",
  "__ORBIT_SUITE_BUILD__", "atob", "clearInterval", "clearTimeout", "createDiv", "document", "module", "navigator",
  "performance", "process", "queueMicrotask", "require", "setImmediate", "setInterval", "setTimeout", "structuredClone", "window",
]);

function unboundSites(sources) {
  const input = JSON.stringify({ host: [...LANGUAGE_NAMES, ...HOST_NAMES], sources });
  const run = spawnSync(process.execPath, ["--expose-internals", HELPER], { input, encoding: "utf8", maxBuffer: 1 << 26 });
  assert.equal(run.status, 0, run.stderr);
  const sites = new Map();
  for (const { file, name, line } of JSON.parse(run.stdout)) if (!sites.has(`${file} ${name}`)) sites.set(`${file} ${name}`, { file, line, key: `uses ${name}` });
  return [...sites.values()];
}

describe("the names a module uses", () => {
  const keysOf = lines => unboundSites([["orbit-board/src/planted.js", lines.join("\n")]]).map(site => `${site.line} ${site.key}`);

  it("the check finds planted names that nothing declares: in a call, an export, a class, a default, a template, before typeof and out of the scope that declares them", () => {
    assert.deepEqual(keysOf([
      "const { a } = require(\"./a\");",
      "function run(q) { return a(q) + helper(q); }",
      "class Panel extends Base { open() { return kit.button(this); } static { register(Panel); } [KEY] = 1; }",
      "const draw = ({ size = SIZE }) => `${size} ${unit}`;",
      "if (typeof later === \"function\") { const inner = 1; }",
      "const outer = () => inner;",
      "const text = escape(\"x\");",
      "module.exports = { run, Panel, draw, outer, text, missing };",
      "function read(value = source) { var source = 1; return value; }",
      "switch (kind) { case 'task': const kind = 'local'; break; }",
    ]), [
      "2 uses helper", "3 uses Base", "3 uses kit", "3 uses register", "3 uses KEY", "4 uses SIZE", "4 uses unit", "5 uses later", "6 uses inner", "7 uses escape", "8 uses missing",
      "9 uses source", "10 uses kind",
    ]);
  });

  it("the check passes every way to declare a name, names of members, keys and labels, and the names of the language and the host", () => {
    assert.deepEqual(keysOf([
      "\"use strict\";",
      "const { a, b: { c = 1, ...rest }, [a]: d } = require(\"./a\"), [first, , ...others] = rest;",
      "early(); function early() { return arguments.length + hoisted; var hoisted; }",
      "for (const [key, value] of Object.entries(d)) { if (key) { try { value.key(); } catch (error) { others.push(error, first, c); } } }",
      "outer: for (let i = 0; i < 3; i++) { switch (i) { case 1: const one = i; continue outer; default: one; } }",
      "function choose(kind, other = kind) { switch (kind) { case 1: const kind = other; return kind; } }",
      "const source = 1; function read(value = source) { var source = 2; return value; }",
      "const self = function again(n) { return n ? again(n - 1) : new.target; };",
      "class Row { #count = 0; static make = () => new Row(); get size() { return this.#count; } }",
      "({ x: self.size, y: self[Row] } = { x: { size: 1 }, y: 2 });",
      "module.exports = { early, Row, size: setTimeout(() => document.body, NaN), when: Reflect.ownKeys(globalThis) };",
    ]), []);
  });

  it(NAMES_RULE, t => {
    const sources = sourceFiles().map(rel => [rel, readFileSync(absolutePath(rel), "utf8")]);
    const result = checkSites(t, { check: "unbound-name", rule: NAMES_RULE, sites: unboundSites(sources) });
    assert.ok(result.ok, result.message);
  });
});
