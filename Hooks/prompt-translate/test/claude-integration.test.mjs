import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { readRecords } from "../shared/history.mjs";
import { applyPlan, buildPlan } from "../scripts/install.mjs";
const version = spawnSync("claude", ["--version"], { encoding: "utf8" });
const plugin = fileURLToPath(new URL("../claude-code", import.meta.url));
const fake = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));

// Real host + local HTTP fixture, for both native Claude and optional Pi backends.
// Native mode also exercises the installer-created plugin discovery link.
for (const backend of ["pi", "native"]) test(`real Claude (${backend}): prompt rewrite, notices, output isolation and cache on resume`, {
  skip: version.status !== 0 && "Claude Code not installed", timeout: 90000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "translation-claude-integration-"));
  const requests = [], translations = [];
  const model = "claude-sonnet-4-6";
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (!req.url.includes("/messages") || req.url.includes("count_tokens")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ input_tokens: 20 }));
    }
    const input = JSON.parse(body);
    const system = JSON.stringify(input.system);
    const isInput = system.includes("prompt translator"), isOutput = system.includes("response translator");
    const translating = isInput || isOutput;
    (translating ? translations : requests).push(input);
    let text = "Result ready.";
    if (translating) {
      assert.equal(input.messages.length, 1, "Native completion gets only the current source text");
      assert.ok(!input.tools?.length, "Native completion has no tools");
      const source = JSON.stringify(input.messages[0].content);
      text = isOutput ? "测试结果已准备好（仅供显示）。" : source.includes("这个输入不能") ? "尚未翻译" : "Please check";
      text += "\n" + system.match(/__TRANSLATION_END_[a-f0-9]{32}__/)[0];
    }
    const usage = { input_tokens: 20, output_tokens: 4, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const message = { id: "msg_test", type: "message", role: "assistant", model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage };
    if (!input.stream) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(message));
    }
    const events = [
      { type: "message_start", message: { ...message, content: [], stop_reason: null } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage },
      { type: "message_stop" },
    ];
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const configPath = join(dir, "translate.json");
  writeFileSync(configPath, JSON.stringify({ enabled: true, outputEnabled: true, appendLanguageInstruction: true, timeoutMs: 5000, claudeBackend: backend }));
  // Test this checkout, not whichever translator the developer installed in HOME.
  // The same compatibility symlink used by Orbit Tools is exercised end to end.
  const hooksDir = join(dir, ".agents", "hooks");
  mkdirSync(hooksDir, { recursive: true });
  symlinkSync(fileURLToPath(new URL("..", import.meta.url)), join(hooksDir, "prompt-translate"), "dir");
  const env = {
    ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: join(dir, "claude"),
    ANTHROPIC_API_KEY: "offline-fixture-only", ANTHROPIC_AUTH_TOKEN: "",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1",
    CLAUDE_CODE_USE_BEDROCK: "0", CLAUDE_CODE_USE_VERTEX: "0", CLAUDE_CODE_USE_FOUNDRY: "0",
    AGENT_TRANSLATE_CONFIG: configPath, AGENT_TRANSLATE_PI: backend === "pi" ? fake : "/no-pi-on-this-machine", AGENT_TRANSLATE_DISABLE: "0",
    AGENT_TRANSLATE_NO_PERSIST: "0", CLAUDE_CODE_PLUGIN_DIRS: "",
  };
  if (backend === "native") applyPlan(buildPlan(["claude"], { home: dir, env, sourceRoot: fileURLToPath(new URL("..", import.meta.url)) }));
  const run = (prompt, args) => new Promise((resolve, reject) => {
    const child = spawn("claude", ["-p", prompt, ...(backend === "pi" ? ["--plugin-dir", plugin] : []),
      "--setting-sources", backend === "native" ? "user" : "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
      "--tools", "", "--system-prompt", "You are the offline test fixture.", "--model", model,
      "--output-format", "json", "--debug-file", join(dir, "debug.log"), ...args], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], timeout: 20000, killSignal: "SIGKILL" });
    let out = "", err = "";
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { err += b; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(out) : reject(new Error(`Claude exited ${code}: ${err}\n${out}`)));
  });
  try {
    const id = randomUUID();
    await run("请检查", ["--session-id", id]);
    assert.equal(requests.length, 1, "One main-agent request");
    assert.equal(translations.length, backend === "native" ? 2 : 0);
    for (const request of translations) {
      assert.equal(request.model, model, "Native translation uses the session's current model");
      assert.equal(request.output_config?.effort, "medium", "...at medium effort, not the session's own");
      assert.equal(request.max_tokens, 32000);
    }
    assert.ok(!JSON.stringify(requests[0]).includes("请检查"), "Chinese original must never enter main request");
    assert.match(JSON.stringify(requests[0]), /Please check/);
    assert.match(JSON.stringify(requests[0]), /Use English for intermediate reasoning/);
    let transcript;
    for (const workspace of readdirSync(join(dir, "claude", "projects"))) {
      const path = join(dir, "claude", "projects", workspace, `${id}.jsonl`);
      try { readFileSync(path); transcript = path; } catch { /* another workspace */ }
    }
    assert.ok(transcript, "Claude must persist a native transcript");
    const notices = readRecords(transcript).filter((e) => e.type === "system");
    assert.ok(JSON.stringify(notices).includes("请检查"), "Original is retained in a native system notice");
    assert.ok(JSON.stringify(notices).includes("测试结果已准备好（仅供显示）。"), `Output translation is persisted locally; artifacts: ${dir}`);
    const journal = join(dir, "claude-sessions", `${id}.jsonl`);
    assert.equal(readRecords(journal).filter((r) => r.direction === "output" && r.status === "translated").length, 1);

    await run("请检查", ["--resume", id]);
    assert.equal(requests.length, 2);
    const inputs = readRecords(journal).filter((r) => r.direction === "input" && r.status === "translated");
    assert.equal(inputs.at(-1).reused, true, "A replay after resume avoids another input translation call");
    assert.ok(!JSON.stringify(requests[1]).includes("请检查"));
    assert.ok(!JSON.stringify(requests[1]).includes("仅供显示"), "Chinese output notice stays out after disk resume");
    assert.ok(JSON.stringify(requests[1]).includes("Result ready."), "Original assistant text is still in context");
    await run("Continue in English.", ["--resume", id]);
    assert.equal(requests.length, 3);
    assert.ok(!JSON.stringify(requests.at(-1)).includes("仅供显示"));

    // Failure may be reported as a nonzero CLI result by the native host.
    try { await run("这个输入不能传给主模型", ["--resume", id]); } catch (error) { assert.match(error.message, /Prompt NOT sent|No assistant|blocked|dropped/i); }
    assert.equal(requests.length, 3, "A translator failure makes no main request");
    await run("/translate off", ["--resume", id]);
    assert.equal(requests.length, 3, "Native mod commands do not call a model");
    await run("直接发送中文原文。", ["--resume", id]);
    assert.equal(requests.length, 4);
    assert.ok(JSON.stringify(requests.at(-1).messages.at(-1)).includes("直接发送中文原文。"));
    assert.ok(!JSON.stringify(requests.at(-1).messages.at(-1)).includes("intermediate reasoning"), "Input OFF bypasses the language suffix too");
    const outputCount = readRecords(journal).filter((r) => r.direction === "output" && r.status === "translated").length;
    assert.equal(outputCount, 4, "Output remains enabled independently of input");
    await run("/translate-output off", ["--resume", id]);
    await run("Continue without output translation.", ["--resume", id]);
    assert.equal(requests.length, 5);
    assert.equal(readRecords(journal).filter((r) => r.direction === "output" && r.status === "translated").length, outputCount);
    if (backend === "native") {
      assert.equal(translations.length, 6, "Two input attempts, four display-only output translations");
      assert.ok(translations.every((r) => !JSON.stringify(r.messages).includes("Continue in English")), "No main history in isolated translations");
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (process.env.KEEP_TRANSLATION_TEST !== "1") rmSync(dir, { recursive: true, force: true });
  }
});
