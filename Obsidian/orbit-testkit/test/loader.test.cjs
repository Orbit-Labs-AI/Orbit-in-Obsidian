"use strict";
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { loadLocal, createSandbox, compiledModuleCount, mergeGlobals, reachedFiles } = require("../loader.cjs");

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

describe("the module loader", () => {
  it("is the loader that orbit-collab-core/test/load.cjs has always offered", () => {
    const forwarded = require("../../orbit-collab-core/test/load.cjs");
    assert.deepEqual(forwarded, { loadLocal, createSandbox, compiledModuleCount });
  });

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

  it("refuses a module that does not exist, as the bundler does, and names the file that asked for it", t => {
    const file = moduleTree(t, { "src/entry.js": "module.exports = require(\"./missing\");\n" });
    assert.throws(() => loadLocal(file("src/entry.js"), {}), error => error.code === "MODULE_NOT_FOUND" && error.message.includes("./missing") && error.message.includes("entry.js"));
  });

  it("evaluates a module again after it threw, as the bundle does, instead of handing out half of its exports", t => {
    const file = moduleTree(t, { "src/entry.js": "exports.early = true;\nif (globalThis.orbitLoaderTestFails) throw new Error(\"not yet\");\nexports.late = true;\n" });
    const realm = { orbitLoaderTestFails: true };
    const sandbox = createSandbox({}, { globals: realm });
    assert.throws(() => sandbox.require(file("src/entry.js")), /not yet/);
    sandbox.globalThis.orbitLoaderTestFails = false;
    assert.deepEqual(sandbox.require(file("src/entry.js")), { early: true, late: true });
  });

  it("names the module's own file and line in the stack of an error it throws", t => {
    const file = moduleTree(t, { "src/entry.js": "\"use strict\";\nmodule.exports = () => {\n  throw new Error(\"here\");\n};\n" });
    try {
      loadLocal(file("src/entry.js"), {})();
      assert.fail("the module throws");
    } catch (error) {
      assert.match(error.stack, /src\/entry\.js:3:9/);
    }
  });

  it("records every module file that any sandbox of this process evaluated", t => {
    const file = moduleTree(t, TREE);
    loadLocal(file("src/entry.js"), {});
    assert.ok(reachedFiles().has(file("src/counter.js")));
  });
});

describe("globals of a sandbox", () => {
  const CLOCKED = {
    "src/clocked.js": [
      "const KEY = Symbol.for(\"orbit.testkit.loader-test\");",
      "const registry = (globalThis[KEY] ||= []);",
      "module.exports = {",
      "  now: () => Date.now(),",
      "  later: (fn, ms) => setTimeout(fn, ms),",
      "  register: value => registry.push(value),",
      "  registry,",
      "  sameRealm: () => globalThis.Date === Date && globalThis.globalThis === globalThis,",
      "  hasMap: () => typeof globalThis.Map === \"function\" && globalThis.crypto.randomUUID().length === 36,",
      "};",
    ].join("\n"),
  };

  it("gives the loaded modules their own time and timers, and leaves the process as it is", t => {
    const file = moduleTree(t, CLOCKED);
    const armed = [];
    const FixedDate = class extends Date { static now() { return 42; } };
    const sandbox = createSandbox({}, { globals: { Date: FixedDate, setTimeout: (fn, ms) => armed.push(ms) } });
    const clocked = sandbox.require(file("src/clocked.js"));
    assert.equal(clocked.now(), 42);
    clocked.later(() => {}, 500);
    assert.deepEqual(armed, [500]);
    assert.notEqual(Date.now(), 42);
  });

  it("keeps what a module registers on globalThis inside its sandbox, so two devices of one process do not meet", t => {
    const file = moduleTree(t, CLOCKED);
    const [first, second] = [createSandbox({}, { globals: {} }), createSandbox({}, { globals: {} })];
    first.require(file("src/clocked.js")).register("first");
    assert.deepEqual(first.require(file("src/clocked.js")).registry, ["first"]);
    assert.deepEqual(second.require(file("src/clocked.js")).registry, []);
    assert.equal(globalThis[Symbol.for("orbit.testkit.loader-test")], undefined);
  });

  it("shares the process's globalThis when a sandbox names no globals", t => {
    const file = moduleTree(t, CLOCKED);
    const key = Symbol.for("orbit.testkit.loader-test");
    t.after(() => { delete globalThis[key]; });
    createSandbox({}).require(file("src/clocked.js")).register("shared");
    assert.deepEqual(globalThis[key], ["shared"]);
  });

  it("shows a module one consistent realm: globalThis.name and the bare name are the same value, and the rest comes from Node", t => {
    const file = moduleTree(t, CLOCKED);
    const clocked = createSandbox({}, { globals: { Date: class extends Date {} } }).require(file("src/clocked.js"));
    assert.equal(clocked.sameRealm(), true);
    assert.equal(clocked.hasMap(), true);
  });

  it("shows a sandbox with its own globals nothing that other code of the process put on globalThis", t => {
    const key = Symbol.for("orbit.testkit.loader-leak");
    const file = moduleTree(t, { "src/seen.js": "module.exports = [globalThis[Symbol.for(\"orbit.testkit.loader-leak\")], globalThis.orbitLeak, \"orbitLeak\" in globalThis, \"structuredClone\" in globalThis];\n" });
    Object.assign(globalThis, { [key]: "from another test", orbitLeak: 1 });
    t.after(() => { delete globalThis[key]; delete globalThis.orbitLeak; });
    assert.deepEqual([...createSandbox({}, { globals: {} }).require(file("src/seen.js"))], [undefined, undefined, false, true]);
  });

  it("asks for a global that has a getter each time a module uses it, and keeps the lines of the module's errors", t => {
    const file = moduleTree(t, { "src/active.js": "\"use strict\";\nmodule.exports = {\n  title: () => activeWindow.title,\n  fail: () => { throw new Error(\"line 4\"); },\n};\n" });
    let current = { title: "main" };
    const live = Object.defineProperty({}, "activeWindow", { get: () => current, enumerable: true });
    const active = createSandbox({}, { globals: mergeGlobals({ Date }, live) }).require(file("src/active.js"));
    assert.equal(active.title(), "main");
    current = { title: "second" };
    assert.equal(active.title(), "second");
    assert.throws(() => active.fail(), error => error.stack.includes(`${file("src/active.js")}:4:`));
  });

  it("lets a module give one of its own functions the name of a global, as a script in a window may", t => {
    const file = moduleTree(t, { "src/own.js": "const sleep = () => \"mine\";\nfunction nextFrame() { return Date.now(); }\nmodule.exports = { sleep, nextFrame };\n" });
    const own = createSandbox({}, { globals: { sleep: () => "the window's", nextFrame: () => {}, Date: { now: () => 7 } } }).require(file("src/own.js"));
    assert.deepEqual([own.sleep(), own.nextFrame()], ["mine", 7]);
  });

  it("uses a window as globalThis when the globals bring one", t => {
    const file = moduleTree(t, CLOCKED);
    const window = { Date };
    createSandbox({}, { globals: { globalThis: window, window } }).require(file("src/clocked.js")).register("mine");
    assert.deepEqual(window[Symbol.for("orbit.testkit.loader-test")], ["mine"]);
  });
});

describe("built-in modules of a sandbox", () => {
  it("answers fs, node:fs and fs/promises from one replacement and leaves the other built-ins alone", t => {
    const file = moduleTree(t, { "src/entry.js": "module.exports = [require(\"fs\"), require(\"node:fs\"), require(\"fs/promises\"), require(\"node:path\")];\n" });
    const fake = { promises: { readFile: async () => "fake" } };
    const [plain, prefixed, promises, nodePath] = createSandbox({}, { builtins: { fs: fake } }).require(file("src/entry.js"));
    assert.equal(plain, fake);
    assert.equal(prefixed, fake);
    assert.equal(promises, fake.promises);
    assert.equal(nodePath, path);
  });
});
