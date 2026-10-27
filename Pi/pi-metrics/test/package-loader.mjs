// Copied outside the checkout before execution: no source-tree imports or installed Metrics copy.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const [sdkPath, directory] = process.argv.slice(2);
const cwd = process.cwd(), agentDir = process.env.PI_CODING_AGENT_DIR;
let networkCalls = 0, providerCalls = 0;
globalThis.fetch = async () => { networkCalls++; throw new Error("Network access is forbidden in the package loader fixture"); };
const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import(pathToFileURL(sdkPath).href);
const sdkVersion = JSON.parse(readFileSync(join(dirname(dirname(realpathSync(sdkPath))), "package.json"), "utf8")).version;
const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off",
  enableInstallTelemetry: false, enableAnalytics: false, defaultProjectTrust: "never" });
const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager: settings, noExtensions: true,
  additionalExtensionPaths: [directory], noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true });
await loader.reload();
const { extensions, errors } = loader.getExtensions();
assert.deepEqual(errors, []);
assert.equal(extensions.length, 1, "package manifest loads only index.ts, not the bridge or helper modules");
assert.equal(realpathSync(extensions[0].resolvedPath), realpathSync(join(directory, "index.ts")));
assert.ok(extensions[0].commands.has("metrics"));
assert.ok(extensions[0].flags.has("metrics-no-footer"));
assert.deepEqual(loader.getSkills().skills, []);
assert.deepEqual(loader.getPrompts().prompts, []);
assert.deepEqual(loader.getAgentsFiles().agentsFiles, []);
const runtime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: null,
  modelsStorePath: join(agentDir, "models.json"), allowModelNetwork: false, refreshOnCreate: false });
runtime.registerProvider("package-fixture", { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "synthetic-unused",
  models: [{ id: "unused", name: "Unused offline fixture", reasoning: false, input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 10000, maxTokens: 1000 }] });
const manager = SessionManager.inMemory(cwd);
manager.appendCustomEntry("orbit.translator.usage.v1", { version: 1, requestId: "package-receipt", provider: "fixture", model: "unused",
  direction: "input", status: "success", nativeAccounting: false,
  usage: { input: 100, output: 40, reasoning: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 140,
    cost: { input: .001, output: .002, cacheRead: 0, cacheWrite: 0, total: .003 } } });
const notifications = [], extensionErrors = [];
let session;
try {
  ({ session } = await createAgentSession({ cwd, agentDir, modelRuntime: runtime, model: runtime.getModel("package-fixture", "unused"),
    tools: [], resourceLoader: loader, settingsManager: settings, sessionManager: manager }));
  session.subscribe(event => { if (event.type === "agent_start") providerCalls++; });
  await session.bindExtensions({ mode: "rpc", onError: error => extensionErrors.push(error), uiContext: {
    notify: text => notifications.push(text), theme: { fg: (_color, text) => text, bold: text => text },
  } });
  const before = JSON.stringify(manager.getEntries());
  for (const command of ["/metrics", "/metrics details"]) {
    const count = notifications.length;
    await session.prompt(command);
    assert.equal(notifications.length, count + 1);
    assert.match(notifications.at(-1), /Native usage · whole session/);
    assert.match(notifications.at(-1), /Translator reported usage/);
    assert.match(notifications.at(-1), /Recorded attempts: 1 · reported 1 · unreported 0/);
    assert.match(notifications.at(-1), /Reported subtotal only: IN 100 · OUT 40 · CACHE R 0 W 0 · COST \$0\.003/);
  }
  assert.equal(JSON.stringify(manager.getEntries()), before, "commands never write receipts or model messages");
  assert.equal(session.getSessionStats().tokens.output, 0, "Translator subtotal does not inflate native totals");
} finally {
  await session?.abort(); session?.dispose();
}
assert.deepEqual(extensionErrors, []);
assert.equal(providerCalls, 0);
assert.equal(networkCalls, 0);
console.log(JSON.stringify({ sdkVersion, extensions: extensions.length, commands: notifications.length, providerCalls, networkCalls }));
