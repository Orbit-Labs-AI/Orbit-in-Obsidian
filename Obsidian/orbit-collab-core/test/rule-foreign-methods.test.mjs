import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, isMemberName, isName, isPunct } from "./helpers/source-walk.mjs";
import { ANY, chainStart, itemsOf, trace } from "./helpers/value-trace.mjs";

const FOREIGN_METHOD_RULE = "A class runs the methods of its own file and of the class it extends. Code of another file is an object with its own state that the class holds and calls: its methods are never copied onto the class, nor called with the class's `this`.";
const BORROWING_CALLS = new Set(["call", "apply", "bind"]);
const PROTOTYPE_WRITERS = new Set(["assign", "defineProperty", "defineProperties", "setPrototypeOf"]);

function donorsOf(model, { start, end, path }) {
  const given = trace(model, { start, end }, path).filter(leaf => leaf.kind === "import" && leaf.specifier?.startsWith(".") && !leaf.path.includes("prototype"));
  if (!given.length) return [];
  const chosen = isPunct(model.tokens[end], "]") ? trace(model, { start: model.partner[end] + 1, end: end - 1 }) : [];
  const names = chosen.flatMap(leaf => (leaf.kind === "text" ? [leaf.text] : []));
  return names.length ? names : given.map(leaf => leaf.path.filter(step => typeof step === "string").at(-1) ?? leaf.specifier);
}

function memberEnd({ tokens, partner }, index) {
  for (;;) {
    const next = index + (isPunct(tokens[index + 1], "?.") ? 2 : 1);
    if (isPunct(tokens[next], "[")) index = partner[next];
    else if (isPunct(tokens[next], ".") || (next === index + 2 && isName(tokens[next]))) index += 2;
    else return index;
  }
}

function typeCheck(model, start, end) {
  const { tokens, partner } = model;
  while (isPunct(tokens[start - 1], "(") && partner[start - 1] === end + 1) {
    start -= 1;
    end += 1;
  }
  return isName(tokens[start - 1], "typeof") && !["(", "?.", ".", "["].includes(tokens[end + 1]?.value);
}

function writtenValues(model, prototypeIndex, end) {
  const { tokens, partner, enclosing } = model;
  const open = enclosing[prototypeIndex];
  const writes = open >= 0 && isPunct(tokens[open], "(") && isName(tokens[open - 1]) && PROTOTYPE_WRITERS.has(tokens[open - 1].value) && isName(tokens[open - 3], "Object");
  if (writes) {
    const writer = tokens[open - 1].value;
    const items = itemsOf(model, open);
    if (writer === "defineProperty" || writer === "defineProperties") {
      const many = writer === "defineProperties";
      const descriptor = items[many ? 1 : 2];
      return descriptor ? ["value", "get", "set"].map(key => ({ ...descriptor, path: many ? [ANY, key] : [key] })) : [];
    }
    return items.slice(1).filter(Boolean).map(item => ({ ...item, path: [ANY] }));
  }
  if (end === prototypeIndex || !isPunct(tokens[end + 1], "=")) return [];
  let last = end + 2;
  while (!isPunct(tokens[last + 1], ";") && last + 1 < tokens.length) last = Math.max(last + 1, partner[last + 1]);
  return [{ start: end + 2, end: last }];
}

export function foreignMethodSites(model) {
  const { tokens } = model;
  const sites = new Map();
  const add = (index, names) => {
    for (const name of names) if (!sites.has(name)) sites.set(name, { file: model.rel, line: model.lineOf(index), key: `runs methods of ${name}` });
  };
  tokens.forEach((token, index) => {
    if (!isName(token) || !isMemberName(model, index)) return;
    if (token.value === "prototype") {
      const object = { start: chainStart(model, index), end: index - 2 };
      const end = memberEnd(model, index);
      if (typeCheck(model, object.start, end)) return;
      const donors = donorsOf(model, object);
      add(index, donors);
      if (!donors.length) for (const value of writtenValues(model, index, end)) add(value.start, donorsOf(model, value));
    } else if (BORROWING_CALLS.has(token.value) && isPunct(tokens[index + 1], "(") && isName(tokens[index + 2], "this") && !isMemberName(model, index + 2)) {
      const object = { start: chainStart(model, index), end: index - 2 };
      add(index, donorsOf(model, object));
    }
  });
  return [...sites.values()];
}

describe("a class and the methods it runs", () => {
  const keysOf = source => foreignMethodSites(plantedTree({ "orbit-sync/src/planted.js": source }).modelOf("orbit-sync/src/planted.js")).map(site => `${site.line} ${site.key}`);

  it("the check finds planted methods that are copied onto a class: one by one, in a loop over several parts, as an object, through a loader and as a value", () => {
    assert.deepEqual(keysOf([
      "const { PullPart } = require(\"./pull\");",
      "const { CommitPart: Commits } = require(\"./commit\");",
      "const { AccessPart } = require(\"./access\");",
      "const panels = () => require(\"./panels\");",
      "const { helper } = require(\"./helper\");",
      "class Engine {}",
      "for (const name of Object.getOwnPropertyNames(PullPart.prototype)) Object.defineProperty(Engine.prototype, name, Object.getOwnPropertyDescriptor(PullPart.prototype, name));",
      "for (const part of [Commits, class Own {}, AccessPart]) {",
      "  for (const [name, value] of Object.entries(Object.getOwnPropertyDescriptors(part.prototype))) Object.defineProperty(Engine.prototype, name, value);",
      "}",
      "function install() { const p = panels(); Object.assign(Engine.prototype, p.taskPanel, require(\"./notes\").notePanel, { ...p.votePanel, own() {} }); }",
      "Engine.prototype.help = helper;",
      "for (const [name, method] of Object.entries(require(\"./rows\").rowPanel)) Engine.prototype[name] = method;",
      "Engine.prototype.move = require(\"./moves\").Moves.prototype.move;",
    ]), [
      "7 runs methods of PullPart", "9 runs methods of CommitPart", "9 runs methods of AccessPart", "11 runs methods of taskPanel", "11 runs methods of notePanel",
      "11 runs methods of votePanel", "12 runs methods of helper", "13 runs methods of rowPanel", "14 runs methods of Moves",
    ]);
  });

  it("the check finds planted methods of another file that run with the class's own this", () => {
    assert.deepEqual(keysOf([
      "const notices = () => require(\"./notices\"), stats = () => require(\"./stats\");",
      "const { step } = require(\"./steps\");",
      "module.exports = class Plugin { list() { return require(\"./rows\").Rows.prototype.visible.call(this); } go() { return step.apply(this, arguments); } };",
      "for (const [load, prop, names] of [[notices, \"Notices\", \"a b\"], [stats, \"Stats\", \"c\"]]) {",
      "  for (const name of names.split(\" \")) Object.defineProperty(module.exports.prototype, name, { value(...args) { return load()[prop].prototype[name].apply(this, args); } });",
      "}",
    ]), ["3 runs methods of Rows", "3 runs methods of step", "5 runs methods of Notices", "5 runs methods of Stats"]);
  });

  it("the check passes calls that go on to another object, wrapped own methods, an inherited class, and prototypes of the language and the host", () => {
    assert.deepEqual(keysOf([
      "const { Base } = require(\"./base\");",
      "const { MarkdownView } = require(\"obsidian\");",
      "const { Suite } = require(\"./suite\");",
      "const admin = () => require(\"./admin\");",
      "class Plugin extends Base { constructor() { super(); this.suite = new Suite(this); } save(view) { return MarkdownView.prototype.save.call(view); } }",
      "class Sibling { show() { return Plugin.prototype.save.call(this); } }",
      "for (const name of [\"login\", \"team\"]) Plugin.prototype[name] = function (...args) { return this.suite[name](...args); };",
      "for (const name of [\"keep\"]) Plugin.prototype[name] = function (...args) { return admin()[name](this, ...args); };",
      "for (const name of [\"save\"]) { const run = Plugin.prototype[name]; Plugin.prototype[name] = async function (...args) { return run.apply(this, args); }; }",
      "Object.defineProperty(Plugin.prototype, \"size\", { get() { return this.suite.size; } });",
      "Object.assign(Plugin.prototype, { own() { return Object.prototype.hasOwnProperty.call(this, \"x\"); } });",
      "const wrap = original => function (...args) { return original.apply(this, args); };",
    ]), []);
  });

  it("typeof can inspect an inherited method but cannot hide a call with this", () => {
    assert.deepEqual(keysOf([
      "const { Actions, Other } = require('./actions');",
      "class View extends Actions {}",
      "const ok = typeof Actions.prototype.save === 'function';",
      "const fallback = typeof (Actions.prototype?.['load']) !== 'function';",
      "const result = typeof Other.prototype.save.call(this);",
    ]), ["5 runs methods of Other"]);
  });

  it("copying named methods, aliases and descriptor values onto a prototype still borrows them", () => {
    assert.deepEqual(keysOf([
      "const { save, open: load, close, reset, update } = require('./actions');",
      "class View {}",
      "Object.assign(View.prototype, { save, read: load, own() { return save(this); } });",
      "const actions = { close }; Object.assign(View.prototype, actions);",
      "Object.defineProperty(View.prototype, 'clear', { value: reset });",
      "Object.defineProperties(View.prototype, { refresh: { value: update } });",
    ]), ["3 runs methods of save", "3 runs methods of open", "4 runs methods of close", "5 runs methods of reset", "6 runs methods of update"]);
  });

  it(FOREIGN_METHOD_RULE, t => {
    const tree = sourceTree();
    const result = checkSites(t, { check: "foreign-method", rule: FOREIGN_METHOD_RULE, sites: tree.files.flatMap(rel => foreignMethodSites(tree.modelOf(rel))) });
    assert.ok(result.ok, result.message);
  });
});
