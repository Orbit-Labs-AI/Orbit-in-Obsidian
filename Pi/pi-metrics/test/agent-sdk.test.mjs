import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { sdkPath, hostSkip } from "./host.mjs";
import { createAgentMetricsBridge } from "../agent-bridge.ts";
import { AGENT_EVENT, AgentLedger, agentRate, DELEGATION_ENTRY, summarizeAgents } from "../agents.ts";
import { subagentDetails } from "./agent-fixture.mjs";
import { branchRecords, sessionTotals } from "../metrics.ts";

test("real SDK offline: parallel child instrumentation, tool rounds, final usage, bus persistence/resume and isolation", { skip: hostSkip, timeout: 30000 }, async () => {
  const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import(pathToFileURL(sdkPath).href);
  const { Type } = await import(pathToFileURL(createRequire(sdkPath).resolve("typebox")).href);
  const root = mkdtempSync(join(tmpdir(), "pi-metrics-agent-sdk-")), agentDir = join(root, "isolated-agent");
  const fixtureFile = join(root, "fixture.txt"); writeFileSync(fixtureFile, "Synthetic local tool result.");
  const requests = [], errors = [], sessions = [];
  const counts = new Map();
  let parentPi;
  const server = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body); requests.push(request);
    const count = (counts.get(request.model) ?? 0) + 1; counts.set(request.model, count);
    const reportedTool = request.model === "parent" && count === 1;
    const tool = reportedTool || (request.model === "child-one" && count === 1);
    res.writeHead(200, { "Content-Type": "text/event-stream" }); res.flushHeaders();
    const emit = (delta, finish_reason = null, usage) => res.write(`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", model: request.model,
      choices: usage ? [] : [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}) })}\n\n`);
    await delay(40);
    emit({ reasoning_content: "Synthetic thinking, not stored in parent metrics." });
    await delay(80);
    emit(tool ? { tool_calls: [{ index: 0, id: reportedTool ? "delegate-fixture" : "child-read", type: "function",
      function: { name: reportedTool ? "subagent" : "read", arguments: JSON.stringify(reportedTool ? {} : { path: fixtureFile }) } }] }
      : { content: "Synthetic result, not stored in parent metrics." });
    await delay(80);
    emit({}, tool ? "tool_calls" : "stop");
    emit({}, null, { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70, completion_tokens_details: { reasoning_tokens: 10 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off" });
  const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: null, modelsStorePath: join(root, "models.json"), allowModelNetwork: false, refreshOnCreate: false });
  runtime.registerProvider("fixture", { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: "openai-completions", apiKey: "synthetic-local-only",
    models: ["parent", "child-one", "child-two"].map(id => ({ id, name: id, reasoning: true, input: ["text"], cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 10000, maxTokens: 1000 })) });
  const open = async (model, manager, extensionFactories, metrics = false) => {
    const loader = new DefaultResourceLoader({ cwd: root, agentDir, settingsManager: settings, noExtensions: true, noSkills: true, noPromptTemplates: true,
      noThemes: true, noContextFiles: true, extensionFactories,
      additionalExtensionPaths: metrics ? [fileURLToPath(new URL("../index.ts", import.meta.url))] : [] });
    await loader.reload(); assert.deepEqual(loader.getExtensions().errors, []);
    const { session } = await createAgentSession({ cwd: root, agentDir, modelRuntime: runtime, model: runtime.getModel("fixture", model), thinkingLevel: "low",
      tools: model === "child-one" ? ["read"] : model === "parent" ? ["subagent"] : [], resourceLoader: loader, settingsManager: settings, sessionManager: manager });
    sessions.push(session); await session.bindExtensions({ mode: "json", onError: e => errors.push(e) });
    return session;
  };
  try {
    const parentManager = SessionManager.create(root, join(root, "sessions"));
    const parent = await open("parent", parentManager, [pi => {
      parentPi = pi;
      // Exercise the actual host tool-result boundary, without spawning the shipped subprocess tool.
      pi.registerTool({ name: "subagent", label: "Subagent fixture", description: "Offline numeric details fixture", parameters: Type.Object({}),
        async execute() { return { content: [{ type: "text", text: "Synthetic tool result." }], details: subagentDetails(),
          usage: { input: 30, output: 200, cacheRead: 10, cacheWrite: 4, totalTokens: 244,
            cost: { input: 0, output: .2, cacheRead: 0, cacheWrite: 0, total: .2 } } }; } });
    }], true);
    assert.ok(parent.getActiveToolNames().includes("subagent"), "fixture subagent must be active");
    await parent.prompt("Synthetic parent fixture.");
    const reported = parentManager.getEntries().filter(e => e.customType === DELEGATION_ENTRY);
    assert.equal(reported.length, 1, JSON.stringify(parentManager.getEntries().filter(e => e.type === "message" && e.message.role === "toolResult")));
    assert.equal(reported[0].data.results[0].output, 200);
    assert.equal(sessionTotals(parentManager.getEntries()).output, 240, "two parent responses plus native tool usage, not details twice");
    assert.doesNotMatch(JSON.stringify(reported), /PRIVATE|ttftMs|responseMs/);
    const own = JSON.stringify(branchRecords(parentManager.getBranch()));
    const totals = sessionTotals(parentManager.getEntries());
    const sent = [];
    const target = { sessionId: parentManager.getSessionId(), anchorId: parentManager.getLeafId(), toolCallId: null };
    const bridge = agentId => createAgentMetricsBridge({ ...target, source: "sdk-fixture", agentId, emit: data => {
      sent.push(data); parentPi.events.emit(AGENT_EVENT, data);
    } });
    const first = await open("child-one", SessionManager.inMemory(root), [bridge("worker-1"), pi => {
      pi.on("tool_call", async () => { await delay(400); });
      // Authoritative usage differs from what the bridge saw at message_end.
      pi.on("message_end", event => event.message.role === "assistant" ? { message: { ...event.message, usage: { ...event.message.usage, output: 80 } } } : undefined);
    }]);
    const second = await open("child-two", SessionManager.inMemory(root), [bridge("worker-2")]);
    await Promise.all([first.prompt("Synthetic child fixture one."), second.prompt("Synthetic child fixture two.")]);
    const entries = parentManager.getEntries();
    const ledger = new AgentLedger(); ledger.restore(entries, parentManager.getBranch());
    const records = ledger.view(); assert.equal(records.length, 3);
    assert.ok(records.every(d => d.state === "complete" && d.ttftMs >= 30 && d.responseMs >= 180 && agentRate(d) > 0));
    assert.ok(records.every(d => agentRate(d) === d.outputTokens / ((d.responseMs - d.ttftMs) / 1000)));
    const childOne = records.filter(d => d.agentId === "worker-1");
    assert.equal(childOne.length, 2); assert.ok(childOne.every(d => d.outputTokens === 80 && d.reasoningTokens === 10));
    assert.ok(childOne[0].elapsedMs - childOne[0].responseMs >= 350, "child tool delay must not become stream time");
    assert.equal(summarizeAgents(records).find(g => g.agentId === "worker-1").covered, 2);
    assert.equal(JSON.stringify(branchRecords(parentManager.getBranch())), own, "parent request records remain untouched");
    assert.deepEqual(sessionTotals(entries), totals, "external child usage does not inflate native parent accounting");
    assert.ok(sent.some(d => d.state === "running" && d.ttftMs !== null), "real normalized deltas supply live TTFT");
    const numericEntries = entries.filter(e => e.customType === AGENT_EVENT);
    assert.equal(numericEntries.length, 9, "start, first observation, finalized usage per request");
    assert.doesNotMatch(JSON.stringify(numericEntries), /Synthetic thinking|Synthetic result|synthetic-local-only|fixture\.txt/);
    assert.ok(requests.every(r => !JSON.stringify(r).includes("orbit.pi-metrics")));
    assert.ok(!JSON.stringify(parentManager.buildSessionContext()).includes(AGENT_EVENT));
    const disk = readFileSync(parentManager.getSessionFile(), "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(disk.filter(e => e.customType === AGENT_EVENT).length, 9);
    await parent.abort(); parent.dispose();
    const resumed = SessionManager.open(parentManager.getSessionFile());
    await open("parent", resumed, [pi => { parentPi = pi; }], true);
    for (const data of sent) parentPi.events.emit(AGENT_EVENT, data);
    assert.equal(resumed.getEntries().filter(e => e.customType === AGENT_EVENT).length, 9, "replay after disk resume is idempotent");
    assert.deepEqual(errors, []);
    assert.equal(requests.length, 5, "only the explicit local fixture prompts and their tool continuations made requests");
  } finally {
    for (const s of sessions) { await s.abort(); s.dispose(); }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
