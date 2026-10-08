import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

let sdkPath = process.env.PI_SDK_PATH;
if (!sdkPath) {
  try {
    const root = join(homedir(), ".pi/agent/install");
    const version = readFileSync(join(root, "current-version"), "utf8").trim();
    sdkPath = join(root, "releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/index.js");
  } catch { /* Host-dependent tests explicitly skip without Pi. */ }
}
const available = sdkPath && existsSync(sdkPath);
const extensionPath = fileURLToPath(new URL("../pi/index.ts", import.meta.url));
const isTranslation = (request) => JSON.stringify(request.messages[0] ?? "").includes("prompt translator");
const previews = (manager) => manager.getEntries().filter((entry) => entry.customType === "prompt-translation");
const deferred = () => Promise.withResolvers();

// All model traffic stays on loopback. Do not read the user's settings or auth.
async function fixture(t) {
  const sdk = await import(pathToFileURL(sdkPath).href);
  const dir = mkdtempSync(join(tmpdir(), "pi-translation-lifecycle-"));
  const saved = Object.fromEntries(["AGENT_TRANSLATE_CONFIG", "AGENT_TRANSLATE_DISABLE"].map((key) => [key, process.env[key]]));
  process.env.AGENT_TRANSLATE_CONFIG = join(dir, "translation.json");
  delete process.env.AGENT_TRANSLATE_DISABLE;
  writeFileSync(process.env.AGENT_TRANSLATE_CONFIG, JSON.stringify({ cacheEnabled: false, timeoutMs: 10000 }));
  const requests = [], errors = [], inputSignals = [], sessions = [], runtimes = [];
  const started = deferred(), release = deferred(), disconnected = deferred();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push(request);
    if (isTranslation(request)) {
      res.on("close", () => disconnected.resolve());
      started.resolve();
      await release.promise;
    }
    if (res.destroyed) return;
    const text = isTranslation(request) ? "Please check the pending request." : "OK";
    const chunk = (delta, finish_reason) => JSON.stringify({
      id: "lifecycle", object: "chat.completion.chunk", created: 1, model: "local",
      choices: [{ index: 0, delta, finish_reason }],
    });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(`data: ${chunk({ role: "assistant", content: text }, null)}\n\ndata: ${chunk({}, "stop")}\n\ndata: [DONE]\n\n`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const runtime of runtimes) await runtime.dispose();
    for (const session of sessions) session.dispose();
    release.resolve();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const modelRuntime = await sdk.ModelRuntime.create({
    authPath: join(dir, "auth.json"), modelsPath: null, modelsStorePath: join(dir, "models-store.json"),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  modelRuntime.registerProvider("lifecycle-fixture", {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: "openai-completions", apiKey: "local-test-only",
    models: [{ id: "local", name: "Local lifecycle fixture", reasoning: false, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }],
  });
  const create = async (manager = sdk.SessionManager.inMemory(dir)) => {
    const settingsManager = sdk.SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
    const services = await sdk.createAgentSessionServices({
      cwd: dir, agentDir: join(dir, "agent"), settingsManager, modelRuntime,
      resourceLoaderOptions: {
        additionalExtensionPaths: [extensionPath],
        noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
        systemPrompt: "Local lifecycle test", appendSystemPromptOverride: () => [],
        extensionFactories: [(pi) => { pi.on("input", (_event, ctx) => { inputSignals.push(ctx.signal); }); }],
      },
    });
    assert.deepEqual(services.resourceLoader.getExtensions().errors, []);
    const result = await sdk.createAgentSessionFromServices({
      services, sessionManager: manager,
      model: modelRuntime.getModel("lifecycle-fixture", "local"), noTools: "all", thinkingLevel: "off",
    });
    sessions.push(result.session);
    await result.session.bindExtensions({ mode: "print", onError: (error) => errors.push(error) });
    return { ...result, manager, services, diagnostics: services.diagnostics };
  };
  return { ...sdk, dir, create, requests, errors, inputSignals, started, release, disconnected, runtimes };
}

const options = { skip: !available && "Pi SDK not installed; set PI_SDK_PATH", timeout: 20000 };

test("real SDK reload during pending input fails closed, with no late entry in the reloaded runtime", options, async (t) => {
  const f = await fixture(t);
  const { session, manager } = await f.create();
  let disposition;
  const pending = session.prompt("请检查等待中的请求。", { preflightResult: (value) => { disposition = value; } });
  await f.started.promise;
  await session.reload();
  f.release.resolve();
  await pending;
  assert.equal(disposition, "handled");
  assert.equal(f.requests.length, 1, "Neither original nor translation may reach the main model after reload");
  assert.equal(session.messages.length, 0);
  assert.equal(previews(manager).length, 0, "The old handler must not append into the reloaded runtime");
  assert.deepEqual(f.errors, [], "Invalidated ctx getters must not escape into Pi's fail-open input catch");
  await session.prompt("An independent English prompt after reload.");
  assert.equal(f.requests.length, 2, "Reload leaves the new extension runtime usable");
});

test("real SDK dispose during input cannot fail open through the finally block", options, async (t) => {
  const f = await fixture(t);
  const { session, manager } = await f.create();
  let disposition;
  const pending = session.prompt("请检查等待中的请求。", { preflightResult: (value) => { disposition = value; } });
  await f.started.promise;
  session.dispose();
  f.release.resolve();
  await pending;
  assert.equal(disposition, "handled");
  assert.equal(f.requests.length, 1);
  assert.equal(session.messages.length, 0);
  assert.equal(previews(manager).length, 0);
  assert.deepEqual(f.errors, []);
});

test("real SDK runtime replacement cannot save an old translation into the replacement session", options, async (t) => {
  const f = await fixture(t);
  const runtime = await f.createAgentSessionRuntime(async ({ sessionManager }) => f.create(sessionManager), {
    cwd: f.dir, agentDir: join(f.dir, "agent"), sessionManager: f.SessionManager.create(f.dir, join(f.dir, "sessions")),
  });
  f.runtimes.push(runtime);
  const oldSession = runtime.session;
  let disposition;
  const pending = oldSession.prompt("请检查等待中的请求。", { preflightResult: (value) => { disposition = value; } });
  await f.started.promise;
  await runtime.newSession();
  f.release.resolve();
  await pending;
  assert.notEqual(runtime.session, oldSession);
  assert.equal(disposition, "handled");
  assert.equal(f.requests.length, 1);
  assert.equal(previews(runtime.session.sessionManager).length, 0);
  assert.equal(runtime.session.messages.length, 0);
  assert.deepEqual(f.errors, []);
});

test("Pi 1.0.4 limitation: SDK abort during input returns idle without cancelling preprocessing", options, async (t) => {
  const f = await fixture(t);
  const { session } = await f.create();
  let settled = false;
  const pending = session.prompt("请检查等待中的请求。").then(() => { settled = true; });
  await f.started.promise;
  // This is the real public SDK method, not a synthetic ctx.signal.
  await session.abort();
  assert.equal(settled, false);
  assert.equal(session.isIdle, true, "Pi does not include input preprocessing in its operation lifetime");
  f.release.resolve();
  await pending;
  assert.deepEqual(f.inputSignals, [undefined]);
  assert.equal(f.requests.length, 2, "Known host limitation: abort() alone still allows the main request");
  assert.equal(isTranslation(f.requests[1]), false);
  assert.ok(!JSON.stringify(f.requests[1]).includes("请检查"), "The original is still never sent");
  assert.deepEqual(f.errors, []);
});

test("real SDK explicit translate-cancel aborts the translator and blocks the pending main request", options, async (t) => {
  const f = await fixture(t);
  const { session, manager } = await f.create();
  let disposition;
  const pending = session.prompt("请检查等待中的请求。", { preflightResult: (value) => { disposition = value; } });
  await f.started.promise;
  await session.prompt("/translate-cancel");
  await pending;
  await f.disconnected.promise;
  assert.equal(disposition, "handled");
  assert.equal(f.requests.length, 1);
  assert.equal(session.messages.length, 0);
  assert.equal(previews(manager).at(-1).data.status, "cancelled");
  f.release.resolve();
  await session.prompt("An independent English prompt after cancellation.");
  assert.equal(f.requests.length, 2, "Cancellation must not poison the next prompt");
  assert.deepEqual(f.errors, []);
});
