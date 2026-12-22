import test from "node:test";
import assert from "node:assert/strict";
import { createDiagrams, startDiagrams } from "./load-plugin.mjs";

async function readOnlyPele(t) {
  const env = await createDiagrams(t);
  const pele = { mount() { return {}; }, render() { return {}; } };
  Object.defineProperty(env.win, "pele", { value: pele, configurable: true, writable: false });
  return env;
}

test("diagnostics reach the suite's sink of any version from 1 on, and never break drawing when the sink throws", async t => {
  const { app, load, unload } = await readOnlyPele(t);
  for (const version of [1, 2, 3]) {
    const pushed = [];
    app.orbitDiagnostics = { version, attach() {}, push(entry) { pushed.push(entry); } };
    await load();
    assert.deepEqual(pushed.map(entry => entry.event), ["diagrams.pele-capabilities"], `sink version ${version}`);
    assert.equal(pushed[0].plugin, "orbit-diagrams");
    await unload();
  }
  app.orbitDiagnostics = { version: 2, attach() {}, push() { throw new Error("sink down"); } };
  const plugin = await load();
  assert.equal(plugin.peleCapabilities.canWrapGlobal, false);
});

test("Diagrams detaches from the diagnostics sink at unload as often as it attached, and attaches no more once unloaded", async t => {
  const { app, DiagramsPlugin, load, unload } = await readOnlyPele(t);
  const { diagnose } = DiagramsPlugin.C;
  const attached = new Map();
  const pushed = [];
  app.orbitDiagnostics = {
    version: 2,
    attach(name) { attached.set(name, (attached.get(name) ?? 0) + 1); },
    async detach(name) { attached.set(name, (attached.get(name) ?? 0) - 1); },
    push(entry) { pushed.push(entry.event); },
  };
  for (let cycle = 0; cycle < 2; cycle++) {
    const plugin = await load();
    assert.equal(attached.get("orbit-diagrams"), 1);
    await unload();
    assert.equal(attached.get("orbit-diagrams"), 0);
    diagnose(plugin, "warn", "diagrams.mount-error", undefined, { engine: "pele" });
    assert.equal(attached.get("orbit-diagrams"), 0);
  }
  assert.deepEqual(pushed, ["diagrams.pele-capabilities", "diagrams.mount-error", "diagrams.pele-capabilities", "diagrams.mount-error"]);
});

test("on the suite's own sink, Diagrams' attachment ends with the plugin, so the sink's sleep detector stops with the last plugin", async t => {
  const { app, source, clock, load, unload } = await readOnlyPele(t);
  const { createSink } = source("orbit-core/runtime/diagnostics.js");
  let detectors = 0;
  const sink = createSink({
    createSleepGuard() {
      detectors++;
      const detector = () => false;
      detector.stop = () => { detectors--; };
      return detector;
    },
  });
  app.orbitDiagnostics = sink;
  await load();
  assert.deepEqual(sink.stats().plugins, ["orbit-diagrams"]);
  assert.equal(detectors, 1);
  await unload();
  await clock.settle();
  assert.deepEqual(sink.stats().plugins, []);
  assert.equal(detectors, 0);
});

test("a check whose note cannot be read ends as done with the error, so a polling agent never waits forever", async t => {
  const files = { "Gone.md": "```mermaid\nflowchart LR\n A-->B\n```" };
  const { plugin, win, disk } = await startDiagrams(t, { files });
  disk.faults.fail("readFile", { path: "Gone.md", code: "ENOENT" });
  const report = await plugin.check("Gone.md");
  assert.equal(report.status, "done");
  assert.equal(report.failed, 1);
  assert.match(report.results[0].error, /ENOENT/);
  assert.equal(win.orbitDiagramsCheck.status, "done");
  assert.equal(win.orbitDiagramsCheck.runId, report.runId);
  const next = await plugin.check("flowchart LR\n  A --> B");
  assert.equal(next.failed, 0, "the queue goes on after a failed check");
  disk.faults.assertUsed();
});

test("unloading cancels a running check and its queue without letting late results replace another report", async t => {
  const render = Promise.withResolvers();
  let draws = 0;
  const mermaid = {
    detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams() {},
    render() { draws++; return render.promise; },
  };
  const file = ["```mermaid", "flowchart LR", "A --> B", "```"].join("\n");
  const files = { "Slow.md": file + "\n" + file.replace("A --> B", "C --> D") };
  t.after(() => render.resolve({ svg: "<svg/>" }));
  const { plugin, win, doc, unload, clock } = await startDiagrams(t, { files, mermaid });
  const active = plugin.api.check("Slow.md");
  await clock.settle();
  assert.equal(draws, 1);
  const queued = plugin.api.check("flowchart LR\nE --> F");
  await unload();
  assert.equal(win.orbitDiagramsCheck.status, "cancelled");
  assert.equal(doc.body.querySelectorAll(".orbit-diagrams-temp").length, 0);
  const stopped = [];
  for (const pending of [active, queued]) pending.then(result => stopped.push(result.status));
  await clock.settle();
  assert.deepEqual(stopped, ["cancelled", "cancelled"]);
  win.orbitDiagramsCheck = { status: "running", path: "New.md" };
  render.resolve({ svg: "<svg/>" });
  await clock.settle();
  assert.equal((await plugin.api.check("flowchart LR\nG --> H")).status, "cancelled");
  assert.equal(draws, 1);
  assert.equal(plugin.checkCache.size, 0);
  assert.equal(win.orbitDiagramsCheck.path, "New.md");
});

test("a check in Obsidian 1.14 renders nothing in a vault this device does not trust", async t => {
  let renders = 0;
  const mermaid = { detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams() {}, async render() { renders++; return { svg: "<svg></svg>" }; } };
  const { plugin } = await startDiagrams(t, { mermaid, trustMermaid: false });
  const report = await plugin.check("flowchart LR\n  A --> B");
  assert.equal(report.failed, 1);
  assert.match(report.results[0].error, /trust/);
  assert.equal(renders, 0);
});
