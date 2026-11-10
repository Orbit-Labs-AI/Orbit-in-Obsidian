import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { sdkPath, hostSkip } from "./host.mjs";
import { branchRecords, branchRuns, ENTRY_TYPE, RUN_ENTRY_TYPE, TRACE_ENTRY_TYPE, sessionTotals } from "../metrics.ts";

const readEntries = file => readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
const metrics = entries => entries.filter(entry => entry.type === "custom" && entry.customType === ENTRY_TYPE);

test("real Pi loader + local SSE: tool turns, reported usage, JSONL, resume, and context isolation", {
  skip: hostSkip, timeout: 30000,
}, async t => {
  const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import(pathToFileURL(sdkPath).href);
  const dir = mkdtempSync(join(tmpdir(), "pi-metrics-integration-"));
  const fixtureFile = join(dir, "fixture.txt");
  writeFileSync(fixtureFile, "Local fixture; no private data.\n");
  const requests = [], errors = [];
  let session, forceError = false;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const data of req) body += data;
    const request = JSON.parse(body);
    requests.push(request);
    if (forceError) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Synthetic non-retryable failure", type: "invalid_request_error" } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.flushHeaders();
    const emit = (delta, finish_reason = null, usage) => res.write(`data: ${JSON.stringify({
      id: "synthetic", object: "chat.completion.chunk", created: 1, model: "resolved-model",
      choices: usage ? [] : [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}),
    })}\n\n`);
    const tools = requests.length === 1;
    await delay(75);
    if (tools) emit({ role: "assistant", reasoning_content: "Fixture thought." });
    // The next request reports reasoning usage but exposes no thinking deltas.
    await delay(170);
    if (tools) emit({ tool_calls: [{ index: 0, id: "call_fixture", type: "function", function: { name: "read", arguments: '{"path":' } }] });
    else emit({ content: "Fixture " });
    await delay(170);
    if (tools) emit({ tool_calls: [{ index: 0, function: { arguments: `${JSON.stringify(fixtureFile)}}` } }] });
    else emit({ content: "complete." });
    emit({}, tools ? "tool_calls" : "stop");
    emit({}, null, { prompt_tokens: 100, completion_tokens: 24, total_tokens: 124,
      prompt_tokens_details: { cached_tokens: 60 }, completion_tokens_details: { reasoning_tokens: 4 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const agentDir = join(dir, "isolated-agent");
  const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"), modelsPath: null, modelsStorePath: join(dir, "models-store.json"),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  runtime.registerProvider("metrics-fixture", {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: "openai-completions", apiKey: "synthetic-local-only",
    models: [{ id: "model", name: "Local fixture", reasoning: true, input: ["text"],
      cost: { input: 1, output: 2, cacheRead: .5, cacheWrite: 1 }, contextWindow: 128000, maxTokens: 1024 }],
  });
  const loaderOptions = {
    cwd: dir, agentDir, settingsManager: settings, noExtensions: true,
    additionalExtensionPaths: [fileURLToPath(new URL("../index.ts", import.meta.url))],
    noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
  };
  const loader = new DefaultResourceLoader(loaderOptions);
  const open = async (manager, enabled = true) => {
    session?.dispose();
    const resources = enabled ? loader : new DefaultResourceLoader({
      ...loaderOptions, additionalExtensionPaths: [],
      extensionFactories: [pi => { pi.on("turn_end", () => {}); }],
    });
    await resources.reload();
    assert.deepEqual(resources.getExtensions().errors, []);
    assert.equal(resources.getExtensions().extensions.length, 1);
    ({ session } = await createAgentSession({
      cwd: dir, agentDir, modelRuntime: runtime, model: runtime.getModel("metrics-fixture", "model"),
      thinkingLevel: "low", tools: ["read"], resourceLoader: resources, settingsManager: settings, sessionManager: manager,
    }));
    await session.bindExtensions({ mode: "json", onError: error => errors.push(error) });
  };
  try {
    const manager = SessionManager.create(dir, join(dir, "sessions"));
    await open(manager);
    await session.prompt("Run the local fixture.");
    assert.equal(requests.length, 2, "tool result triggers a distinct measured assistant request");
    let entries = readEntries(manager.getSessionFile());
    const records = metrics(entries);
    assert.equal(records.length, 2);
    for (const { data } of records) {
      const assistant = entries.find(e => e.id === data.messageEntryId);
      assert.equal(assistant.message.role, "assistant");
      // Records keep Pi's numeric usage only. Pi 1.5 adds cost.totalFromProvider, an optional boolean that
      // is true when cost.total is the provider's billed cost; every other field must still match exactly.
      const { totalFromProvider, ...numericCost } = assistant.message.usage.cost;
      assert.ok(totalFromProvider === undefined || typeof totalFromProvider === "boolean");
      assert.deepEqual(data.usage, { ...assistant.message.usage, cost: numericCost });
      assert.equal(data.model, "model");
      assert.equal(data.responseModel, "resolved-model", "keep both the requested alias and actual responder");
      assert.equal(data.usage.output, 24);
      assert.equal(data.usage.cacheRead, 60);
      assert.ok(data.ttftMs >= 50, `TTFT must include the 75ms pre-content wait: ${data.ttftMs}`);
      assert.ok(data.firstTextMs === null || data.firstTextMs >= data.ttftMs);
      assert.ok(data.responseMs >= 390);
      assert.ok(data.streamMs >= 150);
      assert.ok(data.outputTps > 0);
      assert.ok(data.sampleCount >= 1);
      const chunks = entries.filter(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "samples" && e.data.requestId === data.requestId);
      assert.equal(chunks.flatMap(e => e.data.samples).length + data.samples.length, data.sampleCount);
      assert.equal(chunks.length, data.sampleChunks);
      assert.equal(data.samplesComplete, true);
      assert.equal(data.reasoningTokens, 4);
      assert.equal(data.outputTps, 24 / (data.streamMs / 1000));
      assert.equal(data.timingBasis, "context_with_system");
      assert.ok(data.context.contextWindow > 0);
      assert.ok(!JSON.stringify(data).includes("Fixture thought"));
      assert.ok(!JSON.stringify(data).includes("synthetic-local-only"));
    }
    assert.equal(records[0].data.stopReason, "toolUse");
    assert.equal(records[1].data.stopReason, "stop");
    assert.equal(records[1].data.firstThinkingMs, null, "hidden reasoning has no invented first-thinking time");
    assert.ok(records[1].data.ttftMs >= 200);
    assert.ok(records[1].data.outputTps > 24 / (records[1].data.responseMs / 1000), "TTFT must not dilute the decode-speed estimate");
    const activity = branchRuns(manager.getBranch()).at(-1);
    assert.equal(activity.state, "settled");
    assert.equal(activity.requestIds.length, 2);
    assert.equal(activity.ttftMs, records[0].data.run.ttftMs, "TTFT must not reset after the tool result");
    assert.equal(records[0].data.runId, records[1].data.runId);
    assert.equal(activity.effectiveTps, 48 / ((records[0].data.streamMs + records[1].data.streamMs) / 1000));
    assert.equal(activity.knownReasoningTokens, 8);
    assert.equal(activity.tools.length, 1);
    assert.equal(activity.tools[0].toolName, "read");
    assert.ok(activity.tools[0].finished);
    assert.ok(activity.toolWallMs >= 0);
    assert.ok(entries.some(e => e.customType === RUN_ENTRY_TYPE && e.data.state === "settled"));
    assert.deepEqual(records.at(-1).data.sessionTotals, sessionTotals(manager.getEntries()));
    assert.equal(branchRecords(manager.getBranch()).length, 2);
    assert.ok(!JSON.stringify(manager.buildSessionContext()).includes(ENTRY_TYPE));
    assert.ok(requests.every(request => !JSON.stringify(request).includes("orbit.pi-metrics")));

    await t.test("disk resume appends exactly one new record, not duplicates", async () => {
      const resumed = SessionManager.open(manager.getSessionFile());
      await open(resumed);
      assert.equal(branchRecords(resumed.getBranch()).length, 2);
      await session.prompt("Continue with the fixture.");
      entries = readEntries(resumed.getSessionFile());
      assert.equal(metrics(entries).length, 3);
      assert.equal(new Set(metrics(entries).map(e => e.data.messageEntryId)).size, 3);
      assert.ok(!JSON.stringify(requests.at(-1)).includes("ttftMs"));
      assert.ok(!JSON.stringify(requests.at(-1)).includes("sessionTotals"));
    });

    await t.test("provider error is persisted without a fabricated first token or rate", async () => {
      forceError = true;
      await session.prompt("Trigger a fixture error.");
      const last = metrics(readEntries(session.sessionManager.getSessionFile())).at(-1).data;
      assert.equal(last.stopReason, "error");
      assert.equal(last.ttftMs, null);
      assert.equal(last.outputTps, null);
      assert.equal(last.messageEntryId, session.sessionManager.getEntries().filter(e => e.type === "message" && e.message.role === "assistant").at(-1).id);
    });
    assert.deepEqual(errors, [], "normal requests, resume and provider errors produce no extension errors");
    await t.test("direct SDK disposal during a stream cancels the metrics interval", async t => {
      forceError = false;
      const intervals = new Set();
      const set = globalThis.setInterval, clear = globalThis.clearInterval;
      t.mock.method(globalThis, "setInterval", (callback, ms, ...args) => {
        const timer = set(callback, ms, ...args);
        if (ms === 250) intervals.add(timer);
        return timer;
      });
      t.mock.method(globalThis, "clearInterval", timer => { intervals.delete(timer); clear(timer); });
      const disposeMidStream = async enabled => {
        await open(SessionManager.inMemory(dir), enabled);
        const errorStart = errors.length;
        const firstDelta = new Promise(resolve => {
          const unsubscribe = session.subscribe(event => {
            if (event.type === "message_update") { unsubscribe(); resolve(); }
          });
        });
        const run = session.prompt("Dispose this synthetic stream.");
        await firstDelta;
        assert.equal(intervals.size, enabled ? 1 : 0);
        session.dispose(); // Intentionally no await session.abort() beforehand.
        assert.equal(intervals.size, 0);
        await run.catch(() => {}); // The disposed host may reject its still-pending prompt.
        return errors.slice(errorStart);
      };
      const control = await disposeMidStream(false);
      const measured = await disposeMidStream(true);
      // Pi 1.1.0 itself can report a missing persisted entry after abrupt disposal.
      // Verify against a no-op boundary observer, which enables the same host boundary
      // dispatch without any Metrics code, instead of suppressing arbitrary errors.
      assert.deepEqual(measured, control);
      assert.ok(control.every(e => e.extensionPath === "<boundary>" && e.event === "turn_end"
        && e.error === "turn_end could not resolve the persisted assistant entry ID"));
    });
  } finally {
    await session?.abort();
    session?.dispose();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
