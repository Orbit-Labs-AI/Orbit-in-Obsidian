import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, isMemberName, isName, isPunct } from "./helpers/source-walk.mjs";
import { KEYS, chainStart, itemsOf, trace, traceAcross } from "./helpers/value-trace.mjs";

const REPEATED_METHOD_RULE = "A class holds one method of each name, counting the parts that are mixed into it: of two, the later one silently replaces the earlier one for every caller. Only a getter and a setter share a name, and only a wrapper that reads the class's own method first may take its place.";
const OBJECT_WRITERS = new Set(["assign", "defineProperty", "defineProperties"]);

function ownMethods({ tokens }, { methods }) {
  return [...methods].flatMap(([name, found]) => found.map(({ nameIndex: index }) => {
    let lead = index - 1;
    const role = ["get", "set"].find(word => isName(tokens[lead], word)) ?? "";
    while (isPunct(tokens[lead], "*") || isName(tokens[lead], "async") || isName(tokens[lead], "get") || isName(tokens[lead], "set")) lead -= 1;
    return { name: isName(tokens[lead], "static") ? `static ${name}` : name, role, index };
  }));
}

function repeatedIn(methods) {
  const roles = new Map();
  return methods.filter(({ name, role }) => {
    const before = roles.get(name) ?? [];
    roles.set(name, [...before, role]);
    return before.length > 0 && (!role || before.includes(role) || before.includes(""));
  });
}

function classAt(model, index) {
  const { tokens, classes } = model;
  if (isName(tokens[index], "exports") && isMemberName(model, index)) return classes.find(({ keywordIndex: at }) => isPunct(tokens[at - 1], "=") && isName(tokens[at - 2], "exports"));
  return trace(model, { start: chainStart(model, index), end: index }).find(({ kind, path }) => kind === "class" && !path.length)?.cls;
}

function blockOf({ tokens, enclosing }, index) {
  let open = enclosing[index];
  while (open >= 0 && !isPunct(tokens[open], "{")) open = enclosing[open];
  return open;
}

function writtenNames(model, index) {
  const { tokens, partner, enclosing } = model;
  const open = enclosing[index];
  if (isPunct(tokens[open], "(") && isPunct(tokens[index + 1], ",") && OBJECT_WRITERS.has(tokens[open - 1]?.value) && isName(tokens[open - 3], "Object")) {
    const [, ...items] = itemsOf(model, open);
    if (tokens[open - 1].value === "defineProperty") return [{ range: items[0], path: [] }];
    return items.map(range => ({ range, path: [KEYS] }));
  }
  if (isPunct(tokens[index + 1], ".") && isPunct(tokens[index + 3], "=")) return [{ name: tokens[index + 2].value }];
  if (!isPunct(tokens[index + 1], "[") || !isPunct(tokens[partner[index + 1] + 1], "=")) return [];
  return [{ range: { start: index + 2, end: partner[index + 1] - 1 }, path: [] }];
}

function partMethods(tree, model, { name, range, path }) {
  if (name) return [{ name, role: "" }];
  return traceAcross(tree, model, range, path).flatMap(leaf => {
    if (leaf.kind === "text") return [{ name: leaf.text, role: leaf.role ?? "" }];
    if (leaf.kind !== "class" || leaf.path[0] !== "prototype" || leaf.path[1] !== KEYS) return [];
    return ownMethods(leaf.model, leaf.cls).filter(method => method.name !== "constructor" && !method.name.startsWith("static "));
  });
}

function mixedInto(tree, model) {
  const { tokens } = model;
  const touched = tokens.flatMap((token, index) => {
    const cls = isName(token, "prototype") && isMemberName(model, index) ? classAt(model, index - 2) : null;
    return cls ? [{ cls, index, block: blockOf(model, index), writes: writtenNames(model, index) }] : [];
  });
  const readsFirst = write => touched.some(({ cls, block, writes }) => cls === write.cls && block === write.block && !writes.length);
  return touched.filter(({ writes }) => writes.length).filter(write => !readsFirst(write))
    .flatMap(({ cls, index, writes }) => writes.map(write => ({ cls, index, methods: partMethods(tree, model, write) })));
}

export function repeatedMethodSites(tree, rel) {
  const model = tree.modelOf(rel);
  const mixed = mixedInto(tree, model);
  return model.classes.flatMap(cls => {
    const own = ownMethods(model, cls);
    const found = repeatedIn(own);
    const taken = new Set(own.map(({ name }) => name));
    for (const { index, methods } of mixed.filter(part => part.cls === cls)) {
      const repeated = new Set(repeatedIn(methods).map(({ name }) => name));
      const names = new Set(methods.map(({ name }) => name));
      for (const name of names) if (taken.has(name) || repeated.has(name)) found.push({ name, index });
      for (const name of names) taken.add(name);
    }
    return found.map(({ name, index }) => ({ file: rel, line: model.lineOf(index), key: `${cls.name || "class"} has two methods ${name}` }));
  });
}

describe("the names of a class's methods", () => {
  const PLANTED = "orbit-sync/src/planted.js";
  const keysOf = (source, others = {}) => repeatedMethodSites(plantedTree({ [PLANTED]: source, ...others }), PLANTED).map(site => `${site.line} ${site.key}`);

  it("the check finds two methods of one name in a class: plain, async, static, private, as a field and beside a getter", () => {
    assert.deepEqual(keysOf([
      "class View {",
      "  boxOf(view) { return view.window; } get size() { return 1; } static make() {} #read() {} draw = () => 1;",
      "  async boxOf(view) { return view.box; }",
      "  size() { return 2; }",
      "  static async make() {}",
      "  *#read() {}",
      "  draw() {}",
      "}",
    ]), ["3 View has two methods boxOf", "4 View has two methods size", "5 View has two methods static make", "6 View has two methods #read", "7 View has two methods draw"]);
  });

  it("the check finds a mixed-in method that takes the name of the class's own method or of another part, however the parts are copied", () => {
    const others = {
      "orbit-sync/src/pull.js": ["class PullPart { constructor() {} pull() {} async start() {} static make() {} }", "module.exports = { PullPart };"],
      "orbit-sync/src/commit.js": ["class CommitPart { constructor() {} commit() {} pull() {} }", "module.exports = { CommitPart };"],
      "orbit-sync/src/rows.js": ["const rowPanel = { async rows() {}, get count() { return 1; }, set count(value) {}, shown: () => 1 };", "module.exports = { rowPanel };"],
      "orbit-sync/src/notes.js": ["module.exports.notePanel = { rows() {}, notes() {}, notes() {} };"],
    };
    assert.deepEqual(keysOf([
      "const { PullPart } = require(\"./pull\"), { CommitPart } = require(\"./commit\");",
      "class Engine { constructor() {} start() {} static make() {} }",
      "for (const part of [PullPart, CommitPart]) for (const name of Object.getOwnPropertyNames(part.prototype)) {",
      "  if (name !== \"constructor\") Object.defineProperty(Engine.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));",
      "}",
      "class Board { shown() {} }",
      "function install() { Object.assign(Board.prototype, require(\"./rows\").rowPanel, require(\"./notes\").notePanel); }",
      "module.exports = class Plugin { list() {} undo() {} open() {} };",
      "for (const [load, names] of [[a, \"show list\" + \" hide\"], [b, \"hide\"]]) for (const name of names.split(\" \")) Object.defineProperty(module.exports.prototype, name, { value() { return load()[name](); } });",
      "for (const [name, value] of Object.entries({ undo: 1 })) module.exports.prototype[name] = () => value;",
      "module.exports.prototype.open = () => 1;",
    ], others), [
      "4 Engine has two methods pull", "4 Engine has two methods start", "7 Board has two methods shown", "7 Board has two methods rows", "7 Board has two methods notes",
      "9 Plugin has two methods list", "9 Plugin has two methods hide", "10 Plugin has two methods undo", "11 Plugin has two methods open",
    ]);
  });

  it("the check passes accessor pairs, a static and an own method of one name, other classes, inherited names, and wrappers that read the own method first", () => {
    assert.deepEqual(keysOf([
      "class Base { save() {} }",
      "class View extends Base { get size() { return 1; } set size(value) {} static open() {} open() { return { save() {}, open() {} }; } save() { return super.save(); } close(size = () => 1) { return size; } }",
      "for (const name of [\"show\", \"hide\"]) View.prototype[name] = function () { return this.pane[name](); };",
      "for (const name of [\"open\", \"save\"]) { const run = View.prototype[name]; View.prototype[name] = function (...args) { return run.apply(this, args); }; }",
      "for (const [name, value] of Object.entries({ close() {} })) { if (!Object.hasOwn(View.prototype, name)) Object.defineProperty(View.prototype, name, { value }); }",
    ]), []);
  });

  it(REPEATED_METHOD_RULE, t => {
    const tree = sourceTree();
    const result = checkSites(t, { check: "repeated-method", rule: REPEATED_METHOD_RULE, sites: tree.files.flatMap(rel => repeatedMethodSites(tree, rel)) });
    assert.ok(result.ok, result.message);
  });
});
