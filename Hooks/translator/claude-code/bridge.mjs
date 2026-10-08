#!/usr/bin/env node
// Node-only persistence/literal worker. Native Claude completions run in the mod,
// never in a recursive Claude process. The optional Pi backend remains available.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isMainModule } from "../shared/file-update.mjs";
import { canReuseTranslation, finishTranslation, loadConfig, prepareTranslation, submittedPrompt, translateOutput, translatePrompt, validateConfig } from "../shared/core.mjs";
import { appendRecord, CONTRACT, createHistory, historyPath } from "../shared/history.mjs";
import { completeWithPi } from "../pi/backend.mjs";

// Thinking at the configured level shares this cap with the translation itself.
const MAX_TOKENS = 32000;

function checkSession(id) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error("Invalid session ID");
}
const sessionModel = (value) => typeof value === "string" && value.trim() ? value.trim() : undefined;
function storage(config, persistent, trace) {
  checkSession(trace.sessionId);
  // Never trust a path received from the mod/continuation.
  trace.traceFile = persistent ? join(dirname(dirname(historyPath())), "claude-sessions", `${trace.sessionId}.jsonl`) : undefined;
  const history = config.cacheEnabled ? createHistory(persistent ? historyPath() : undefined) : undefined;
  const record = (data) => { if (trace.traceFile) appendRecord(trace.traceFile, { ...trace, ...data }); };
  return { history, record };
}
function saveResult(result, config, trace, { history, record }) {
  if (result.status === "skipped") return result;
  const output = trace.direction === "output";
  const data = {
    ...trace, status: result.status, completedAt: new Date().toISOString(),
    ...(result.status === "translated" ? {
      translated: result.text, ...(!output && { submitted: submittedPrompt(result.text, config) }),
      reused: result.reused === true, cachedFrom: result.cachedFrom, usage: result.usage,
      // A reused translation keeps the translator that produced it.
      ...(result.reused && { model: result.model, thinkingLevel: result.thinkingLevel }),
      languageInstruction: !output && config.appendLanguageInstruction,
    } : { error: result.error }),
  };
  record(data);
  if (!output && result.status === "translated") history?.put(data);
  return { ...result, ...(!output && result.status === "translated" && { text: data.submitted }), data };
}

function finishNative(input) {
  const ticket = input.continuation;
  if (ticket?.version !== 1 || ticket.contract !== CONTRACT || ticket.prepared?.status !== "prepared" ||
    ticket.prepared.original !== ticket.trace?.original ||
    ticket.prepared.output !== (ticket.trace?.direction === "output") ||
    !/^__TRANSLATION_END_[a-f0-9]{32}__$/.test(ticket.endMarker) ||
    !Number.isFinite(ticket.expiresAt)) throw new Error("Invalid or obsolete translation continuation");
  checkSession(input.sessionId);
  if (input.sessionId !== ticket.trace.sessionId) throw new Error("Session changed while translating");
  const config = validateConfig(ticket.config);
  const persistent = ticket.persistent === true && process.env.AGENT_TRANSLATE_NO_PERSIST !== "1";
  const trace = { ...ticket.trace, contract: CONTRACT };
  const store = storage(config, persistent, trace);
  let result;
  try {
    if (Date.now() > ticket.expiresAt) throw new Error("Translation timed out");
    const response = input.response;
    if (!response?.isAnswered) {
      const reason = ["aborted", "api-error", "empty-reply"].includes(response?.reason) ? response.reason : "unavailable";
      result = { status: reason === "aborted" ? "cancelled" : "failed", error: `Claude translation ${reason}` };
    } else {
      const text = typeof response.text === "string" ? response.text.trimEnd() : "";
      // model.complete does not expose stop_reason. Require an end sentinel so
      // max-token truncation can never silently submit a partial translation.
      if (!text.endsWith(ticket.endMarker)) throw new Error("Translation incomplete: missing completion marker");
      const translated = text.slice(0, -ticket.endMarker.length).trimEnd();
      if (translated.includes(ticket.endMarker)) throw new Error("Duplicate completion marker");
      result = finishTranslation(ticket.prepared, {
        stopReason: "stop", content: [{ type: "text", text: translated }], usage: response.usage,
      });
    }
  } catch (error) {
    result = { status: "failed", error: error.message };
  }
  return saveResult(result, config, trace, store);
}

export async function runBridge(input, { complete, signal } = {}) {
  if (!input || typeof input !== "object") throw new Error("Invalid translation operation");
  if (input.operation === "finish") return finishNative(input);
  const config = loadConfig();
  for (const key of ["enabled", "appendLanguageInstruction", "outputEnabled"]) {
    if (typeof input.modes?.[key] === "boolean") config[key] = input.modes[key];
  }
  if (process.env.AGENT_TRANSLATE_DISABLE === "1") config.enabled = false;
  const persistent = process.env.AGENT_TRANSLATE_NO_PERSIST !== "1";
  if (input.operation === "config") return { status: "config", config, persistent };
  if (!["input", "output"].includes(input.operation) || typeof input.text !== "string") throw new Error("Invalid translation operation");
  checkSession(input.sessionId);
  const output = input.operation === "output";
  // Native translation follows the session's current model unless claudeModel pins one.
  const model = config.claudeModel ?? sessionModel(input.model);
  const trace = {
    schemaVersion: 2, host: "claude-code", direction: output ? "output" : "input", contract: CONTRACT,
    sessionId: input.sessionId, turnId: input.turnId, requestId: randomUUID(),
    receivedAt: new Date().toISOString(), original: input.text,
    source: input.source, imageCount: input.imageCount || 0,
    model: config.claudeBackend === "pi" ? (config.model ? `${config.provider}/${config.model}` : "Pi configured default")
      : model && `claude-code/${model}`,
    thinkingLevel: config.thinkingLevel,
  };
  const store = storage(config, persistent, trace);
  if (complete || config.claudeBackend === "pi") {
    const translate = output ? translateOutput : translatePrompt;
    const result = await translate(input.text, {
      config, history: store.history, complete: complete || completeWithPi, signal,
      onStart: () => store.record({ status: "started" }),
    });
    return saveResult(result, config, trace, store);
  }

  try {
    const prepared = prepareTranslation(input.text, { config, output });
    if (prepared.status === "skipped") return prepared;
    store.record({ status: "started" });
    signal?.throwIfAborted();
    const cached = !output && store.history?.get(input.text);
    if (cached && canReuseTranslation(input.text, cached.translated)) return saveResult({ status: "translated", text: cached.translated, reused: true, cachedFrom: cached.requestId, model: cached.model, thinkingLevel: cached.thinkingLevel }, config, trace, store);
    if (!model) {
      throw new Error(Object.hasOwn(input, "model")
        ? "No translation model: the session model is unavailable and claudeModel is not set"
        : "The loaded translation mod is out of date: restart Claude Code to load the new version");
    }
    const endMarker = `__TRANSLATION_END_${randomUUID().replaceAll("-", "")}__`;
    return {
      status: "prepared",
      request: {
        model, prompt: prepared.context.messages[0].content[0].text,
        system: `${prepared.context.systemPrompt}\nAfter the complete translation, append a newline followed by ${endMarker} exactly once, as the final text.`,
        effort: config.thinkingLevel, maxTokens: MAX_TOKENS, timeoutMs: config.timeoutMs,
      },
      continuation: { version: 1, contract: CONTRACT, prepared, config, trace, persistent, endMarker, expiresAt: Date.now() + config.timeoutMs + 5000 },
    };
  } catch (error) {
    return saveResult({ status: signal?.aborted ? "cancelled" : "failed", error: error.message }, config, trace, store);
  }
}

if (isMainModule(import.meta.url)) {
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
