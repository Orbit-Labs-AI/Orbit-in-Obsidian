import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

const { createSink } = createRequire(import.meta.url)("../../orbit-core/runtime/diagnostics.js");

function withPele(value, run) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "pele");
  Object.defineProperty(globalThis, "pele", { value, configurable: true, writable: false });
  return Promise.resolve().then(run).finally(() => {
    if (before) Object.defineProperty(globalThis, "pele", before);
    else delete globalThis.pele;
  });
}

test("diagnostics reach the suite's sink of any version from 1 on, and never break drawing when the sink throws", async () => {
  const pele = { mount() { return {}; }, render() { return {}; } };
  for (const version of [1, 2, 3]) {
    await withPele(pele, async () => {
      const dom = createDomHarness();
      const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
      try {
        const app = createFakeApp();
        const pushed = [];
        app.orbitDiagnostics = { version, attach() {}, push(entry) { pushed.push(entry); } };
        const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
        await plugin.onload();
        assert.deepEqual(pushed.map((entry) => entry.event), ["diagrams.pele-capabilities"], `sink version ${version}`);
        assert.equal(pushed[0].plugin, "orbit-diagrams");
        plugin.onunload();
      } finally {
        restoreGlobals();
      }
    });
  }
  await withPele(pele, async () => {
    const dom = createDomHarness();
    const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
    try {
      const app = createFakeApp();
      app.orbitDiagnostics = { version: 2, attach() {}, push() { throw new Error("sink down"); } };
      const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
      await plugin.onload();
      assert.equal(plugin.peleCapabilities.canWrapGlobal, false);
      plugin.onunload();
    } finally {
      restoreGlobals();
    }
  });
});

test("Diagrams detaches from the diagnostics sink at unload as often as it attached, and attaches no more once unloaded", async () => {
  const pele = { mount() { return {}; }, render() { return {}; } };
  await withPele(pele, async () => {
    const dom = createDomHarness();
    const { DiagramsPlugin, diagnose, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "diagnose"], { dom });
    try {
      const app = createFakeApp();
      const attached = new Map();
      const pushed = [];
      app.orbitDiagnostics = {
        version: 2,
        attach(name) { attached.set(name, (attached.get(name) ?? 0) + 1); },
        async detach(name) { attached.set(name, (attached.get(name) ?? 0) - 1); },
        push(entry) { pushed.push(entry.event); },
      };
      for (let load = 0; load < 2; load++) {
        const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
        await plugin.onload();
        assert.equal(attached.get("orbit-diagrams"), 1);
        plugin.onunload();
        assert.equal(attached.get("orbit-diagrams"), 0);
        diagnose(plugin, "warn", "diagrams.mount-error", undefined, { engine: "pele" });
        assert.equal(attached.get("orbit-diagrams"), 0);
      }
      assert.deepEqual(pushed, ["diagrams.pele-capabilities", "diagrams.mount-error", "diagrams.pele-capabilities", "diagrams.mount-error"]);
    } finally {
      restoreGlobals();
    }
  });
});

test("on the suite's own sink, Diagrams' attachment ends with the plugin, so the sink's sleep detector stops with the last plugin", async () => {
  const pele = { mount() { return {}; }, render() { return {}; } };
  await withPele(pele, async () => {
    const dom = createDomHarness();
    const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
    try {
      let detectors = 0;
      const sink = createSink({
        createSleepGuard() {
          detectors++;
          const detector = () => false;
          detector.stop = () => { detectors--; };
          return detector;
        },
      });
      const app = createFakeApp();
      app.orbitDiagnostics = sink;
      const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
      await plugin.onload();
      assert.deepEqual(sink.stats().plugins, ["orbit-diagrams"]);
      assert.equal(detectors, 1);
      plugin.onunload();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(sink.stats().plugins, []);
      assert.equal(detectors, 0);
    } finally {
      restoreGlobals();
    }
  });
});

test("a check whose note cannot be read ends as done with the error, so a polling agent never waits forever", async () => {
  const dom = createDomHarness();
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const app = createFakeApp({ files: { "Gone.md": "```mermaid\nflowchart LR\n A-->B\n```" } });
    app.vault.cachedRead = async () => { throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }); };
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const report = await plugin.check("Gone.md");
    assert.equal(report.status, "done");
    assert.equal(report.failed, 1);
    assert.match(report.results[0].error, /ENOENT/);
    assert.equal(dom.win.orbitDiagramsCheck.status, "done");
    assert.equal(dom.win.orbitDiagramsCheck.runId, report.runId);
    const next = await plugin.check("flowchart LR\n  A --> B");
    assert.equal(next.failed, 0, "the queue goes on after a failed check");
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("unloading cancels a running check and its queue without letting late results replace another report", async (t) => {
  const dom = createDomHarness();
  const render = Promise.withResolvers();
  let draws = 0;
  const mermaid = {
    detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams() {},
    render() { draws++; return render.promise; },
  };
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid });
  const file = ["```mermaid", "flowchart LR", "A --> B", "```"].join("\n");
  const app = createFakeApp({ files: { "Slow.md": file + "\n" + file.replace("A --> B", "C --> D") } });
  const plugin = new DiagramsPlugin(app);
  t.after(() => { render.resolve({ svg: "<svg/>" }); if (!plugin.unloaded) plugin.onunload(); restoreGlobals(); });
  await plugin.onload();
  const active = plugin.api.check("Slow.md");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(draws, 1);
  const queued = plugin.api.check("flowchart LR\nE --> F");
  plugin.onunload();
  assert.equal(dom.win.orbitDiagramsCheck.status, "cancelled");
  assert.equal(dom.doc.body.querySelectorAll(".orbit-diagrams-temp").length, 0);
  const stopped = [];
  for (const pending of [active, queued]) pending.then(result => stopped.push(result.status));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(stopped, ["cancelled", "cancelled"]);
  dom.win.orbitDiagramsCheck = { status: "running", path: "New.md" };
  render.resolve({ svg: "<svg/>" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await plugin.api.check("flowchart LR\nG --> H")).status, "cancelled");
  assert.equal(draws, 1);
  assert.equal(plugin.checkCache.size, 0);
  assert.equal(dom.win.orbitDiagramsCheck.path, "New.md");
});

test("a check in Obsidian 1.14 renders nothing in a vault this device does not trust", async () => {
  const dom = createDomHarness();
  let renders = 0;
  const mermaid = { detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams() {}, async render() { renders++; return { svg: "<svg></svg>" }; } };
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid });
  try {
    const plugin = new DiagramsPlugin(createFakeApp({ trustMermaid: false }), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const report = await plugin.check("flowchart LR\n  A --> B");
    assert.equal(report.failed, 1);
    assert.match(report.results[0].error, /trust/);
    assert.equal(renders, 0);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});
