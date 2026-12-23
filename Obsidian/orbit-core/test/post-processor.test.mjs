import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const SOURCE = "orbit-core/runtime/post-processor.js";
const { POST_PROCESSOR_FAILED_EVENT, POST_PROCESSOR_REPORT_INTERVAL_MS, POST_PROCESSOR_MESSAGES_KEPT, guardedPostProcessor } = loader.createSandbox({}).source(SOURCE);

function host() {
  const records = [], clock = createClock();
  const { guardedPostProcessor: guard } = loader.createSandbox({}, { globals: clock.globals() }).source(SOURCE);
  return { records, clock, guard, app: { orbitDiagnostics: { push: record => records.push(record) } } };
}

function renderAsObsidian(processors, loadEmbeds = () => {}) {
  const element = { nodeType: 1 }, context = { sourcePath: "Notes/page.md" }, promises = [];
  for (const processor of processors) {
    const result = processor(element, context);
    if (result && result.then) promises.push(result);
  }
  loadEmbeds();
  return { element, context, promises };
}

describe("orbit-core runtime/post-processor", () => {
  it("a post-processor that throws costs only its own work: the page's later post-processors and its embeds still run", () => {
    const { app, records } = host(), ran = [];
    renderAsObsidian([
      () => { ran.push("before"); },
      guardedPostProcessor(app, "orbit-identity", () => { throw new TypeError("mentions broke"); }),
      () => { ran.push("after"); },
    ], () => ran.push("embeds"));
    assert.deepEqual(ran, ["before", "after", "embeds"]);
    assert.deepEqual(records.map(record => [record.plugin, record.level, record.event, record.data.error.name, record.data.error.message, record.data.suppressed]), [
      ["orbit-identity", "error", POST_PROCESSOR_FAILED_EVENT, "TypeError", "mentions broke", undefined],
    ]);
  });

  it("a page with many sections writes one record; the next one a minute later says how many were held back", () => {
    const { app, records, clock, guard } = host();
    const guarded = guard(app, "orbit-comments", () => { throw new Error("no section"); });
    for (let section = 0; section < 40; section += 1) guarded({}, {});
    assert.equal(records.length, 1);
    clock.spend(POST_PROCESSOR_REPORT_INTERVAL_MS - 1);
    guarded({}, {});
    assert.equal(records.length, 1);
    clock.spend(1);
    guarded({}, {});
    assert.deepEqual(records.map(record => record.data.suppressed), [undefined, 40]);
  });

  it("the post-processors of one plugin share that limit, while another message and another plugin have their own", () => {
    const { app, records, guard } = host();
    const failing = (plugin, message) => guard(app, plugin, () => { throw new Error(message); });
    for (const guarded of [failing("orbit-identity", "a"), failing("orbit-identity", "a"), failing("orbit-identity", "b"), failing("orbit-diagrams", "a")]) guarded({}, {});
    assert.deepEqual(records.map(record => [record.plugin, record.data.error.message]), [["orbit-identity", "a"], ["orbit-identity", "b"], ["orbit-diagrams", "a"]]);
  });

  it("messages that differ each time stay bounded: the oldest is forgotten first", () => {
    const { app, records, guard } = host();
    let text = "";
    const guarded = guard(app, "orbit-comments", () => { throw new Error(text); });
    for (let page = 0; page <= POST_PROCESSOR_MESSAGES_KEPT; page += 1) { text = `page ${page}`; guarded({}, {}); }
    const written = records.length;
    text = `page ${POST_PROCESSOR_MESSAGES_KEPT}`;
    guarded({}, {});
    assert.equal(records.length, written);
    text = "page 0";
    guarded({}, {});
    assert.equal(records.length, written + 1);
  });

  it("a post-processor gets its element, its context and its owner, and Obsidian gets its result", async () => {
    const { app, records } = host(), owner = { name: "plugin" }, seen = [];
    const guarded = guardedPostProcessor(app, "orbit-comments", function (element, context) { seen.push([this, element.nodeType, context.sourcePath]); return Promise.resolve("drawn"); });
    const { promises } = renderAsObsidian([guarded.bind(owner)]);
    assert.deepEqual(seen, [[owner, 1, "Notes/page.md"]]);
    assert.deepEqual(await Promise.all(promises), ["drawn"]);
    assert.equal(guardedPostProcessor(app, "orbit-comments", () => 7)({}, {}), 7);
    assert.deepEqual(records, []);
  });

  it("an async post-processor that rejects is reported, and the promise Obsidian waits for still resolves, so the rest of the page appears", async () => {
    const { app, records } = host();
    const { promises } = renderAsObsidian([
      guardedPostProcessor(app, "orbit-identity", async () => { throw new Error("late failure"); }),
      async () => "other plugin",
    ]);
    assert.deepEqual(await Promise.all(promises), [undefined, "other plugin"]);
    assert.deepEqual(records.map(record => record.data.error.message), ["late failure"]);
  });

  it("without a working diagnostics sink the error still reaches the console", t => {
    const printed = t.mock.method(console, "error", () => {});
    const failure = new Error("nobody listens");
    guardedPostProcessor({}, "orbit-tweet-card", () => { throw failure; })({}, {});
    guardedPostProcessor({ orbitDiagnostics: { push() { throw new Error("sink broke"); } } }, "orbit-tweet-card", () => { throw failure; })({}, {});
    assert.deepEqual(printed.mock.calls.map(call => call.arguments[0]), [failure, failure]);
  });

  it("a guard without a plugin ID or a function is refused where it is made, not on the first page", () => {
    assert.throws(() => guardedPostProcessor({}, "", () => {}), TypeError);
    assert.throws(() => guardedPostProcessor({}, "orbit-comments", null), TypeError);
  });
});
