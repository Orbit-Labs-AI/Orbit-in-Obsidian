#!/usr/bin/env node
// Claude mods cannot import Node modules. This JSON-stdin worker reuses the
// exact Pi translator, cache and credentials without importing conversation state.
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, submittedPrompt, translateOutput, translatePrompt } from "./core.mjs";
import { appendRecord, CONTRACT, createHistory, historyPath } from "./history.mjs";
import { completeWithPi } from "./cli.mjs";

export async function runBridge(input, { complete = completeWithPi, signal } = {}) {
  const config = loadConfig();
  for (const key of ["enabled", "appendLanguageInstruction", "outputEnabled"]) {
    if (typeof input.modes?.[key] === "boolean") config[key] = input.modes[key];
  }
  if (process.env.AGENT_TRANSLATE_DISABLE === "1") config.enabled = false;
  const persistent = process.env.AGENT_TRANSLATE_NO_PERSIST !== "1";
  if (input.operation === "config") return { status: "config", config, persistent };
  if (!["input", "output"].includes(input.operation) || typeof input.text !== "string") throw new Error("Invalid translation operation");
  if (typeof input.sessionId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.sessionId)) throw new Error("Invalid session ID");
  const output = input.operation === "output";
  const path = persistent ? join(dirname(dirname(historyPath())), "claude-sessions", `${input.sessionId}.jsonl`) : undefined;
  const history = config.cacheEnabled ? createHistory(persistent ? historyPath() : undefined) : undefined;
  const trace = {
    schemaVersion: 2, host: "claude-code", direction: output ? "output" : "input", contract: CONTRACT,
    sessionId: input.sessionId, turnId: input.turnId, requestId: randomUUID(),
    receivedAt: new Date().toISOString(), original: input.text,
    source: input.source, imageCount: input.imageCount || 0, traceFile: path,
  };
  const record = (data) => { if (path) appendRecord(path, { ...trace, ...data }); };
  const translate = output ? translateOutput : translatePrompt;
  const result = await translate(input.text, {
    config, history, complete, signal,
    onStart: () => record({ status: "started" }),
  });
  if (result.status === "skipped") return result;
  const data = {
    ...trace, status: result.status, completedAt: new Date().toISOString(),
    ...(result.status === "translated" ? {
      translated: result.text, ...(!output && { submitted: submittedPrompt(result.text, config) }),
      reused: result.reused === true, cachedFrom: result.cachedFrom, usage: result.usage,
      model: result.model || (config.model ? `${config.provider}/${config.model}` : "Pi configured default"),
      languageInstruction: !output && config.appendLanguageInstruction,
    } : { error: result.error }),
  };
  record(data);
  if (!output && result.status === "translated") history?.put(data);
  return { ...result, ...(!output && result.status === "translated" && { text: data.submitted }), data };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort(new Error("Translation cancelled")));
  process.once("SIGINT", () => controller.abort(new Error("Translation cancelled")));
  Promise.resolve().then(() => runBridge(JSON.parse(readFileSync(0, "utf8")), { signal: controller.signal })).then((result) => {
    process.stdout.write(JSON.stringify(result) + "\n");
    if (["failed", "cancelled"].includes(result.status)) process.exitCode = 1;
  }).catch((error) => {
    process.stdout.write(JSON.stringify({ status: "failed", error: error.message }) + "\n");
    process.exitCode = 1;
  });
}
