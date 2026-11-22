"use strict";
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { loadLocal, createSandbox, compiledModuleCount } = require("./load.cjs");

function moduleTree(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-load-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return rel => path.join(root, ...rel.split("/"));
}

const TREE = {
  "src/entry.js": [
    "const counter = require(\"./counter\");",
    "const data = require(\"./data.json\");",
    "const style = require(\"../styles/kit.css\");",
    "const folder = require(\"./folder\");",
    "module.exports = { counter, data, style, folder, host: require(\"obsidian\") };",
  ].join("\n"),
  "src/counter.js": "let count = 0;\nmodule.exports = { next: () => ++count };\n",
  "src/data.json": "{ \"label\": \"data\" }\n",
  "src/folder/index.js": "module.exports = \"folder index\";\n",
  "styles/kit.css": ".kit { color: red; }\n",
};

describe("the module loader of the Node tests", () => {
  it("resolves files, JSON, stylesheets and folder indexes the way the bundler does", t => {
    const file = moduleTree(t, TREE);
    const host = { obsidian: true };
    const entry = loadLocal(file("src/entry.js"), host);
    assert.deepEqual(entry.data, { label: "data" });
    assert.equal(entry.style, ".kit { color: red; }\n");
    assert.equal(entry.folder, "folder index");
    assert.equal(entry.host, host);
  });

  it("reports every module file it evaluates, so a test can see what a module pulls in", t => {
    const file = moduleTree(t, TREE);
    const loaded = [];
    loadLocal(file("src/entry.js"), {}, { onModule: filename => loaded.push(filename) });
    assert.deepEqual(loaded, [
      file("src/entry.js"),
      file("src/counter.js"),
      file("src/data.json"),
      file("styles/kit.css"),
      file("src/folder/index.js"),
    ]);
  });

  it("an override answers a require by its exact specifier and the module file is never read", t => {
    const file = moduleTree(t, TREE);
    const loaded = [];
    const counter = { next: () => "overridden" };
    const entry = loadLocal(file("src/entry.js"), {}, { overrides: { "./counter": counter }, onModule: filename => loaded.push(filename) });
    assert.equal(entry.counter, counter);
    assert.equal(loaded.includes(file("src/counter.js")), false);
  });

  it("each load evaluates a fresh module tree, while a sandbox shares one instance of each module between its requires", t => {
    const file = moduleTree(t, TREE);
    const first = loadLocal(file("src/entry.js"), {});
    const second = loadLocal(file("src/entry.js"), {});
    assert.equal(first.counter.next(), 1);
    assert.equal(second.counter.next(), 1);
    assert.notEqual(first.counter, second.counter);
    const sandbox = createSandbox({});
    const entry = sandbox.require(file("src/entry.js"));
    const counter = sandbox.require(file("src/counter.js"));
    assert.equal(entry.counter, counter);
    assert.equal(counter.next(), 1);
    assert.equal(entry.counter.next(), 2);
    assert.deepEqual(sandbox.loaded().sort(), [
      file("src/counter.js"), file("src/data.json"), file("src/entry.js"), file("src/folder/index.js"), file("styles/kit.css"),
    ].sort());
  });

  it("compiles each module file once per process however often a test loads it", t => {
    const file = moduleTree(t, TREE);
    const before = compiledModuleCount();
    loadLocal(file("src/entry.js"), {});
    const afterFirst = compiledModuleCount();
    for (let index = 0; index < 5; index += 1) loadLocal(file("src/entry.js"), {});
    createSandbox({}).require(file("src/entry.js"));
    assert.equal(afterFirst - before, 3);
    assert.equal(compiledModuleCount(), afterFirst);
  });

  it("compiles a module again when its text changed on disk", t => {
    const file = moduleTree(t, TREE);
    assert.equal(loadLocal(file("src/folder/index.js"), {}), "folder index");
    const before = compiledModuleCount();
    fs.writeFileSync(file("src/folder/index.js"), "module.exports = \"changed\";\n");
    assert.equal(loadLocal(file("src/folder/index.js"), {}), "changed");
    assert.equal(compiledModuleCount(), before + 1);
  });
});
