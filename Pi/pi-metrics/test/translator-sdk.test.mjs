import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { hostSkip, sdkPath } from "./host.mjs";
import { DELEGATION_ENTRY, subagentUsage } from "../agents.ts";
import { subagentDetails } from "./agent-fixture.mjs";
import { translatorReceipt } from "./translator-fixture.mjs";
import { TRANSLATOR_USAGE_ENTRY } from "../translator.ts";
import { sessionTotals } from "../metrics.ts";

test("real SDK offline: Translator receipts survive disk/branch replay, commands stay read-only and native child usage counts once", { skip: hostSkip, timeout: 30000 }, async () => {
  const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import(pathToFileURL(sdkPath).href);
  const root = mkdtempSync(join(tmpdir(), "pi-metrics-translator-sdk-")), agentDir = join(root, "isolated-agent");
  const errors = [], notifications = [];
  let session;
  try {
    const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off" });
    const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: null, modelsStorePath: join(root, "models.json"),
      allowModelNetwork: false, refreshOnCreate: false });
    runtime.registerProvider("fixture", { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "synthetic-unused",
      models: [{ id: "model", name: "Unused offline model", reasoning: false, input: ["text"],
        cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 10000, maxTokens: 1000 }] });
    const open = async manager => {
      await session?.abort(); session?.dispose();
      const loader = new DefaultResourceLoader({ cwd: root, agentDir, settingsManager: settings, noExtensions: true,
        additionalExtensionPaths: [fileURLToPath(new URL("../index.ts", import.meta.url))], noSkills: true, noPromptTemplates: true,
        noThemes: true, noContextFiles: true });
      await loader.reload(); assert.deepEqual(loader.getExtensions().errors, []);
      ({ session } = await createAgentSession({ cwd: root, agentDir, modelRuntime: runtime, model: runtime.getModel("fixture", "model"),
        tools: [], resourceLoader: loader, settingsManager: settings, sessionManager: manager }));
      await session.bindExtensions({ mode: "rpc", onError: e => errors.push(e), uiContext: {
        notify: text => notifications.push(text), theme: { fg: (_color, text) => text, bold: text => text },
      } });
    };
    const manager = SessionManager.create(root, join(root, "sessions"));
    const usage = translatorReceipt().usage;
    manager.appendMessage({ role: "user", content: "Synthetic history fixture.", timestamp: 1 });
    const anchor = manager.appendMessage({ role: "assistant", content: [], api: "openai-completions", provider: "fixture", model: "model",
      usage, stopReason: "toolUse", timestamp: 2 });
    const toolEntry = manager.appendMessage({ role: "toolResult", toolCallId: "child", toolName: "subagent", content: [],
      usage, details: subagentDetails(), isError: false, timestamp: 3 });
    manager.appendCustomEntry(DELEGATION_ENTRY, subagentUsage(subagentDetails(), "child", toolEntry));
    const receipt = translatorReceipt();
    manager.appendCustomEntry(TRANSLATOR_USAGE_ENTRY, receipt);
    manager.branch(anchor); // Leave the native child result and first receipt on an abandoned branch.
    manager.appendCustomEntry(TRANSLATOR_USAGE_ENTRY, receipt);
    manager.appendCustomEntry(TRANSLATOR_USAGE_ENTRY, translatorReceipt({ requestId: "child-unreported", direction: "subagent", usage: null, status: "error" }));
    manager.appendCustomEntry("translator-outcome", { usage });
    await open(manager);
    const check = async () => {
      const entries = session.sessionManager.getEntries(), before = JSON.stringify(entries);
      const native = session.getSessionStats(), totals = sessionTotals(entries);
      assert.deepEqual(totals, { input: native.tokens.input, output: native.tokens.output, cacheRead: native.tokens.cacheRead, cacheWrite: native.tokens.cacheWrite, cost: native.cost });
      assert.equal(totals.output, 80); assert.equal(totals.cost, .008);
      for (const command of ["/metrics", "/metrics details"]) {
        const previous = notifications.length;
        await session.prompt(command);
        assert.equal(notifications.length, previous + 1, "real command handler uses the host notification binding");
        const text = notifications.at(-1);
        assert.match(text, /Native usage · whole session/);
        assert.match(text, /Workbench child usage is already included/);
        assert.match(text, /Translator reported usage/);
        assert.match(text, /Recorded attempts: 2 · reported 1 · unreported 1/);
        assert.match(text, /Reported subtotal only: IN 100 · OUT 40 · CACHE R 10 W 5 · COST \$0.004/);
        assert.match(text, /1 duplicate/);
        assert.match(text, /child translation may not reach the parent/);
      }
      assert.equal(JSON.stringify(session.sessionManager.getEntries()), before, "no model message or copied receipt is written by either command");
      assert.doesNotMatch(JSON.stringify(session.sessionManager.buildSessionContext()), /orbit\.translator|nativeAccounting|translator-outcome/);
    };
    await check();
    const disk = manager.getSessionFile(), original = readFileSync(disk, "utf8");
    await open(SessionManager.open(disk)); await check();
    assert.equal(readFileSync(disk, "utf8"), original, "resume and inspection do not rewrite history");
    assert.deepEqual(errors, []);
  } finally {
    await session?.abort(); session?.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});
