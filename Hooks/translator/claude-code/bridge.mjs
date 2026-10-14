#!/usr/bin/env node
// Node-only persistence/literal worker. Native Claude completions run in the mod,
// never in a recursive Claude process. The optional Pi backend remains available.
import { randomUUID } from "node:crypto";
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isMainModule } from "../shared/file-update.mjs";
import { finishTranslation, inputLocked, loadConfig, prepareTranslation, reusedTranslation, submittedPrompt, translateOutput, translatePrompt, validateConfig } from "../shared/core.mjs";
import { appendRecord, CONTRACT, createHistory, historyPath, readRecords } from "../shared/history.mjs";
import { completeWithPi } from "../pi/backend.mjs";
import { applySettings } from "./hooks/settings.js";

// Thinking at the configured level shares this cap with the translation itself.
const MAX_TOKENS = 32000;

function checkSession(id) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error("Invalid session ID");
}
const sessionModel = (value) => typeof value === "string" && value.trim() ? value.trim() : undefined;
// The session's journal; never a path received from the mod or a continuation.
function journalPath(sessionId) {
  checkSession(sessionId);
  return join(dirname(dirname(historyPath())), "claude-sessions", `${sessionId}.jsonl`);
}
function storage(config, persistent, trace) {
  trace.traceFile = persistent ? journalPath(trace.sessionId) : undefined;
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

// A reply that comes back without its end sentinel was cut short: a model's
// safeguards can stop a translation partway (Opus 5.5 began doing so on ordinary
// prompts on 2026-10-14), and model.complete does not say why a reply stopped.
// It is asked once more of another model family; that answer is final.
const FALLBACK_MODELS = ["sonnet", "haiku"];
const fallbackModel = (model) => FALLBACK_MODELS.find((alias) => !model.toLowerCase().includes(alias));
const addUsage = (a, b) => (a && b ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])]
  .map((key) => [key, Number.isFinite(a[key]) && Number.isFinite(b[key]) ? a[key] + b[key] : b[key] ?? a[key]])) : b ?? a);

// The request the mod sends through $.model.complete. A random end sentinel
// stands in for the stop reason the native API does not expose.
function nativeRequest(model, systemPrompt, prompt, config) {
  const endMarker = `__TRANSLATION_END_${randomUUID().replaceAll("-", "")}__`;
  return { endMarker, request: {
    model, prompt,
    system: `${systemPrompt}\nAfter the complete translation, append a newline followed by ${endMarker} exactly once, as the final text.`,
    effort: config.thinkingLevel, maxTokens: MAX_TOKENS,
    // Without timeoutMs, model.complete sets no deadline of its own.
    ...(config.timeoutMs !== null && { timeoutMs: config.timeoutMs }),
  } };
}

function finishNative(input) {
  const ticket = input.continuation;
  if (ticket?.version !== 1 || ticket.contract !== CONTRACT || ticket.prepared?.status !== "prepared" ||
    ticket.prepared.original !== ticket.trace?.original ||
    ticket.prepared.output !== (ticket.trace?.direction === "output") ||
    !/^__TRANSLATION_END_[a-f0-9]{32}__$/.test(ticket.endMarker) ||
    !(ticket.config?.timeoutMs === null ? ticket.expiresAt === null : Number.isFinite(ticket.expiresAt))) throw new Error("Invalid or obsolete translation continuation");
  checkSession(input.sessionId);
  if (input.sessionId !== ticket.trace.sessionId) throw new Error("Session changed while translating");
  const config = validateConfig(ticket.config);
  const persistent = ticket.persistent === true && process.env.TRANSLATOR_NO_PERSIST !== "1";
  const trace = { ...ticket.trace, contract: CONTRACT };
  const store = storage(config, persistent, trace);
  let result;
  try {
    if (ticket.expiresAt !== null && Date.now() > ticket.expiresAt) throw new Error("Translation timed out");
    const response = input.response;
    if (!response?.isAnswered) {
      const reason = ["aborted", "api-error", "empty-reply"].includes(response?.reason) ? response.reason : "unavailable";
      result = { status: reason === "aborted" ? "cancelled" : "failed", error: `Claude translation ${reason}` };
    } else {
      const text = typeof response.text === "string" ? response.text.trimEnd() : "";
      const usage = addUsage(ticket.fallbackUsage, response.usage);
      // model.complete does not expose stop_reason. Require an end sentinel so a
      // reply cut short can never silently submit a partial translation.
      if (!text.endsWith(ticket.endMarker)) {
        const model = trace.model?.replace(/^claude-code\//, "") ?? "";
        const fallback = !trace.fallbackFrom && model && fallbackModel(model);
        if (!fallback) {
          const tried = [trace.fallbackFrom?.replace(/^claude-code\//, ""), model].filter(Boolean).join(", then ");
          throw new Error(`Translation incomplete: the reply stopped before its completion marker (${tried})`);
        }
        const { context } = ticket.prepared;
        const retry = nativeRequest(fallback, context.systemPrompt, context.messages[0].content[0].text, config);
        return {
          status: "prepared", request: retry.request,
          continuation: { ...ticket, endMarker: retry.endMarker, fallbackUsage: response.usage,
            trace: { ...ticket.trace, model: `claude-code/${fallback}`, fallbackFrom: trace.model },
            expiresAt: config.timeoutMs === null ? null : Date.now() + config.timeoutMs + 5000 },
        };
      }
      const translated = text.slice(0, -ticket.endMarker.length).trimEnd();
      if (translated.includes(ticket.endMarker)) throw new Error("Duplicate completion marker");
      result = finishTranslation(ticket.prepared, {
        stopReason: "stop", content: [{ type: "text", text: translated }], usage,
      });
    }
  } catch (error) {
    result = { status: "failed", error: error.message };
  }
  return saveResult(result, config, trace, store);
}

// Display records: which transcript row shows a finished translation, so a
// resumed session draws the original prompt or the Chinese answer again. They
// are saved with the session's journal and never sent to a model.
const ROW = /^[A-Za-z0-9_-]{1,128}$/u;
function link(input) {
  const path = journalPath(input.sessionId);
  if (typeof input.requestId !== "string" || !/^[a-f0-9-]{36}$/u.test(input.requestId) ||
    typeof input.row !== "string" || !ROW.test(input.row)) throw new Error("Invalid display link");
  if (process.env.TRANSLATOR_NO_PERSIST === "1") return { status: "linked", persisted: false };
  appendRecord(path, { schemaVersion: 2, host: "claude-code", sessionId: input.sessionId,
    requestId: input.requestId, linkedRow: input.row, linkedAt: new Date().toISOString() });
  return { status: "linked", persisted: true };
}
function recallRecord(record) {
  const { original, translated, submitted, requestId, model, thinkingLevel } = record;
  return { original, translated, ...(typeof submitted === "string" && { submitted }), ...(typeof requestId === "string" && { requestId }),
    ...(typeof model === "string" && { model }), ...(typeof thinkingLevel === "string" && { thinkingLevel }) };
}
function displayRows(input) {
  const path = journalPath(input.sessionId);
  const memoryOnly = process.env.TRANSLATOR_NO_PERSIST === "1";
  const records = memoryOnly ? [] : readRecords(path);
  const done = new Map(records.filter((r) => r.status === "translated" && typeof r.translated === "string").map((r) => [r.requestId, r]));
  const rows = records.filter((r) => typeof r.linkedRow === "string" && done.has(r.requestId)).map((r) => {
    const { direction, original, translated, submitted, model, thinkingLevel } = done.get(r.requestId);
    return { row: r.linkedRow, requestId: r.requestId, direction, original, translated, ...(typeof submitted === "string" && { submitted }),
      ...(typeof model === "string" && { model }), ...(typeof thinkingLevel === "string" && { thinkingLevel }) };
  });
  // History navigation spans sessions. Include recent successful input records
  // regardless of cache-contract age; explicit replay checks source literals.
  const recall = memoryOnly ? [] : readRecords(historyPath()).filter((r) => r.status === "translated" &&
    typeof r.original === "string" && typeof r.translated === "string" && r.translated.trim()).slice(-500).map(recallRecord);
  return { status: "rows", rows: rows.slice(-500), recall };
}

// The session's transcript, where Claude Code keeps it: found by the session ID
// alone, never by a path received from the mod, and only ever read. Of several
// copies (a workspace moved or linked), the one written last.
function transcriptPath(sessionId) {
  checkSession(sessionId);
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  let workspaces, newest;
  try { workspaces = readdirSync(projects); } catch { return undefined; }
  for (const workspace of workspaces) {
    const path = join(projects, workspace, `${sessionId}.jsonl`);
    try {
      const { mtimeMs } = statSync(path);
      if (!newest || mtimeMs > newest.mtimeMs) newest = { path, mtimeMs };
    } catch { /* Not in this workspace. */ }
  }
  return newest?.path;
}
// A transcript's lines, read a chunk at a time: transcripts grow past what one
// string can hold, and most of their bytes are tool results this never parses.
function* transcriptLines(path) {
  const fd = openSync(path, "r"), chunk = Buffer.alloc(1 << 20);
  try {
    let rest = Buffer.alloc(0);
    for (let read; (read = readSync(fd, chunk, 0, chunk.length, null)) > 0;) {
      const data = Buffer.concat([rest, chunk.subarray(0, read)]);
      let start = 0;
      for (let end; (end = data.indexOf(10, start)) >= 0; start = end + 1) yield data.toString("utf8", start, end);
      rest = data.subarray(start);
    }
    if (rest.length) yield rest.toString("utf8");
  } finally { closeSync(fd); }
}
// Whether a line can be a row of `wanted`: some `"uuid":"…"` in it names one.
function names(line, wanted) {
  for (let at = line.indexOf('"uuid":"'); at >= 0; at = line.indexOf('"uuid":"', at + 8)) {
    if (wanted.has(line.slice(at + 8, line.indexOf('"', at + 8)))) return true;
  }
  return false;
}
const textOf = (content) => content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n");
// The ids another surface draws linked rows under, read from the transcript. The
// desktop app draws an answer's text block as `<API message id>-t<n>`; the
// transcript stores a message as rows of one block each. Both ways of counting n
// (its text blocks, all its blocks) are given, with the row's text to tell them
// apart. A prompt typed mid-turn it draws under the id it sent the prompt with,
// the queued_command's source_uuid; any other prompt under the row's own id.
// Rows the transcript does not hold yet are reported missing. Only assistant
// rows, which the counts need, and lines naming a wanted row are parsed.
function surfaceIds(input) {
  if (!Array.isArray(input.rows) || input.rows.length > 500 || !input.rows.every((row) => typeof row === "string" && ROW.test(row))) {
    throw new Error("Invalid display rows");
  }
  const wanted = new Set(input.rows), found = new Map(), counts = new Map(), seen = new Set();
  const path = transcriptPath(input.sessionId);
  for (const line of path ? transcriptLines(path) : []) {
    if (!line.includes('"type":"assistant"') && !names(line, wanted)) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; } // A torn append.
    if (typeof record?.uuid !== "string" || seen.has(record.uuid)) continue;
    seen.add(record.uuid);
    const content = Array.isArray(record.message?.content) ? record.message.content : [];
    let last;
    if (record.type === "assistant" && typeof record.message?.id === "string") {
      const count = counts.get(record.message.id) || { blocks: 0, texts: 0 };
      counts.set(record.message.id, count);
      for (const block of content) {
        if (block?.type === "text") last = [count.texts++, count.blocks];
        count.blocks++;
      }
    }
    if (!wanted.has(record.uuid)) continue;
    const source = record.type === "attachment" && record.attachment?.type === "queued_command" ? record.attachment.source_uuid : undefined;
    const ids = last ? last.map((n) => `${record.message.id}-t${n}`) : typeof source === "string" ? [source] : [];
    found.set(record.uuid, { row: record.uuid, ids: [...new Set(ids)].filter((id) => ROW.test(id)), ...(last && { text: textOf(content) }) });
  }
  return { status: "ids", rows: [...found.values()], missing: input.rows.filter((row) => !found.has(row)) };
}

export async function runBridge(input, { complete, signal } = {}) {
  if (!input || typeof input !== "object") throw new Error("Invalid translation operation");
  if (input.operation === "link") return link(input);
  if (input.operation === "rows") return displayRows(input);
  if (input.operation === "ids") return surfaceIds(input);
  if (input.operation === "finish") return finishNative(input);
  const config = validateConfig(applySettings(loadConfig(), input.modes));
  const locked = inputLocked();
  if (locked) config.enabled = false;
  const persistent = process.env.TRANSLATOR_NO_PERSIST !== "1";
  if (input.operation === "config") return { status: "config", config, persistent, inputLocked: locked };
  if (!["input", "output"].includes(input.operation) || typeof input.text !== "string") throw new Error("Invalid translation operation");
  checkSession(input.sessionId);
  const output = input.operation === "output";
  // Session settings override translation defaults, never the main model.
  // Explicit follow clears a configured pin; absent overrides retain defaults.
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
  // An explicitly recalled original replays its saved translation, even when
  // the automatic cache is off or an older cache contract has been superseded.
  // Compare only exact source and source-literal integrity, never language.
  if (!output && input.replay?.original === input.text) {
    try {
      const prepared = prepareTranslation(input.text, { config });
      if (prepared.status === "skipped") return prepared;
      signal?.throwIfAborted();
      const replay = reusedTranslation(input.text, { get: () => input.replay });
      if (replay) {
        store.record({ status: "started" });
        return saveResult(replay, config, trace, store);
      }
    } catch (error) {
      return saveResult({ status: signal?.aborted ? "cancelled" : "failed", error: error.message }, config, trace, store);
    }
  }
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
    const reused = !output && reusedTranslation(input.text, store.history);
    if (reused) return saveResult(reused, config, trace, store);
    if (!model) {
      throw new Error(Object.hasOwn(input, "model")
        ? "No translation model: the session model is unavailable and claudeModel is not set"
        : "The loaded translation mod is out of date: restart Claude Code to load the new version");
    }
    const { endMarker, request } = nativeRequest(model, prepared.context.systemPrompt, prepared.context.messages[0].content[0].text, config);
    return {
      status: "prepared", request,
      continuation: { version: 1, contract: CONTRACT, prepared, config, trace, persistent, endMarker,
        expiresAt: config.timeoutMs === null ? null : Date.now() + config.timeoutMs + 5000 },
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
