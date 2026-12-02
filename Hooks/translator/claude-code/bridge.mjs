#!/usr/bin/env node
// Node-only persistence/literal worker. Native Claude completions run in the mod,
// never in a recursive Claude process. The optional Pi backend remains available.
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { isMainModule } from "../shared/file-update.mjs";
import {
  addUsage, askedParts, failureDetail, fallbackFamily, finishTranslation, inputLocked, loadConfig, prepareTranslation,
  reusedTranslation, submittedPrompt, translateOutput, translatePrompt, validateConfig,
} from "../shared/core.mjs";
import { appendRecord, CACHE_WINDOW, CONTRACT, createHistory, historyPath, optionalHistory, readRecords } from "../shared/history.mjs";
import { piCompletion } from "../pi/backend.mjs";
import { applySettings } from "./hooks/settings.js";

// Thinking at the configured level shares this cap with the translation itself.
const MAX_TOKENS = 32000;

function checkSession(id) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error("Invalid session ID");
}
const sessionModel = (value) => typeof value === "string" && value.trim() ? value.trim() : undefined;
const memoryOnly = () => process.env.TRANSLATOR_NO_PERSIST === "1";
// The session's journal; never a path received from the mod or a continuation.
function journalPath(sessionId) {
  checkSession(sessionId);
  return join(dirname(dirname(historyPath())), "claude-sessions", `${sessionId}.jsonl`);
}
// Which transcript row shows a finished translation, so a resumed session draws
// the original prompt or the Chinese answer again. Display only.
const ROW = /^[A-Za-z0-9_-]{1,128}$/u;
const linkRecord = (sessionId, requestId, row) => ({ schemaVersion: 2, host: "claude-code", sessionId, requestId, linkedRow: row, linkedAt: new Date().toISOString() });
function storage(config, persistent, trace) {
  trace.traceFile = persistent ? journalPath(trace.sessionId) : undefined;
  const history = config.cacheEnabled ? optionalHistory(createHistory(persistent ? historyPath() : undefined)) : undefined;
  const record = (data) => { if (trace.traceFile) appendRecord(trace.traceFile, { ...trace, ...data }); };
  return { history, record };
}
function saveResult(result, config, trace, { history, record }, row) {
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
  if (trace.lease && result.status === "translated") markDone(trace);
  // An answer's row is known before it is translated: link it with its record.
  const linked = row && ROW.test(row) && result.status === "translated";
  if (linked && trace.traceFile) appendRecord(trace.traceFile, linkRecord(trace.sessionId, trace.requestId, row));
  if (!output && result.status === "translated") history?.put(data);
  return { ...result, ...(!output && result.status === "translated" && { text: data.submitted }), data, ...(linked && { linked: true }) };
}

// The request the mod sends through $.model.complete for one part. A random end
// sentinel stands in for the stop reason the native API does not expose.
function nativeRequest(model, prepared, part, config) {
  const endMarker = `__TRANSLATION_END_${randomUUID().replaceAll("-", "")}__`;
  return { endMarker, request: {
    model, prompt: part.prompt,
    system: `${prepared.systemPrompt}\nAfter the complete translation, append a newline followed by ${endMarker} exactly once, as the final text.`,
    effort: config.thinkingLevel, maxTokens: MAX_TOKENS,
    // Without timeoutMs, model.complete sets no deadline of its own.
    ...(config.timeoutMs !== null && { timeoutMs: config.timeoutMs }),
  } };
}
// The requests for the asked parts at `indexes` on `model`, and the continuation
// that finishes them. `request` serves a mod that asks one part at a time.
function requestsFor(ticket, model, indexes) {
  const asked = askedParts(ticket.prepared), endMarkers = [...ticket.endMarkers];
  const requests = indexes.map((index) => {
    const { endMarker, request } = nativeRequest(model, ticket.prepared, asked[index], ticket.config);
    endMarkers[index] = endMarker;
    return request;
  });
  return { status: "prepared", requests, request: requests[0],
    attemptsRemaining: indexes.map((index) => 2 - (ticket.attempts?.[index] ?? 0)),
    continuation: { ...ticket, endMarkers, pending: indexes } };
}

// A reply that came back without its end sentinel was cut short: a model's
// safeguards can stop a translation partway (Opus 5.5 began doing so on ordinary
// prompts on 2026-10-14), and model.complete does not say why a reply stopped.
// It is asked once more of another model family, as are empty replies, request
// deadlines and API/transport errors. Cancellation and local faults never retry.
const canRetry = (response) => response?.isAnswered || ["empty-reply", "api-error", "timeout"].includes(response?.reason);
const modelName = (model) => model?.replace(/^claude-code\//, "") ?? "";
function nativeFailure(response, trace) {
  if (response?.isAnswered) {
    const tried = [modelName(trace.fallbackFrom), modelName(trace.model)].filter(Boolean).join(", then ");
    return `Translation incomplete: the reply stopped before its completion marker (${tried})`;
  }
  if (response?.reason === "timeout") return "Translation timed out";
  const reason = ["aborted", "api-error", "empty-reply", "local-error"].includes(response?.reason) ? response.reason : "unavailable";
  const detail = [Number.isInteger(response?.status) && response.status, /^[a-z_]{1,40}$/.test(response?.error ?? "") && response.error,
    failureDetail(response?.detail)].filter(Boolean).join(" ");
  return `Claude translation ${reason}${detail && ` (${detail})`}${trace.fallbackFrom ? ` on ${modelName(trace.model)} after ${modelName(trace.fallbackFrom)}` : ""}`;
}

// A continuation an earlier worker prepared (version 1, one request) while the files
// were updated: finished as a one-part version 2.
function upgraded(ticket) {
  if (ticket?.version !== 1 || typeof ticket.prepared?.context?.messages?.[0]?.content?.[0]?.text !== "string") return ticket;
  const { context, literals, ...prepared } = ticket.prepared;
  return { ...ticket, version: 2, endMarkers: [ticket.endMarker], pending: [0], usage: ticket.fallbackUsage,
    prepared: { ...prepared, systemPrompt: context.systemPrompt, parts: [{ prompt: context.messages[0].content[0].text, literals, separator: "" }] } };
}

function finishNative(input) {
  const ticket = upgraded(input.continuation);
  if (ticket?.version !== 2 || ticket.contract !== CONTRACT || ticket.prepared?.status !== "prepared" ||
    ticket.prepared.original !== ticket.trace?.original || ticket.prepared.output !== (ticket.trace?.direction === "output") ||
    !Array.isArray(ticket.pending) || !Array.isArray(ticket.endMarkers) ||
    !ticket.pending.every((index) => /^__TRANSLATION_END_[a-f0-9]{32}__$/.test(ticket.endMarkers[index]))) throw new Error("Invalid or obsolete translation continuation");
  checkSession(input.sessionId);
  if (input.sessionId !== ticket.trace.sessionId) throw new Error("Session changed while translating");
  const config = validateConfig(ticket.config);
  const persistent = ticket.persistent === true && !memoryOnly();
  const trace = { ...ticket.trace, contract: CONTRACT };
  const store = storage(config, persistent, trace);
  const responses = Array.isArray(input.responses) ? input.responses : [input.response];
  const count = askedParts(ticket.prepared).length;
  const named = (message, index) => count > 1 ? `${message} (part ${index + 1} of ${count})` : message;
  let result;
  try {
    const replies = [...(ticket.replies ?? [])], attempts = [...(ticket.attempts ?? [])], retry = [];
    let usage = ticket.usage;
    ticket.pending.forEach((index, at) => {
      const response = responses[at], marker = ticket.endMarkers[index];
      attempts[index] = (attempts[index] ?? (trace.fallbackFrom ? 1 : 0)) + (response?.attempts === 2 ? 2 : 1);
      usage = addUsage(usage, response?.usage);
      const text = response?.isAnswered && typeof response.text === "string" ? response.text.trimEnd() : undefined;
      if (text?.endsWith(marker)) {
        replies[index] = text.slice(0, -marker.length).trimEnd();
        if (replies[index].includes(marker)) throw new Error(named("Duplicate completion marker", index));
        if (!replies[index].trim()) retry.push(index);
      } else if (response?.reason === "aborted") result = { status: "cancelled", error: "Claude translation aborted" };
      else if (canRetry(response)) retry.push(index);
      else throw new Error(named(nativeFailure(response, trace), index));
    });
    if (result) return saveResult(result, config, trace, store);
    if (retry.length) {
      const exhausted = retry.find((index) => attempts[index] >= 2);
      const fallback = !trace.fallbackFrom && exhausted === undefined && modelName(trace.model) && fallbackFamily(modelName(trace.model));
      if (!fallback) {
        const index = exhausted ?? retry[0], response = responses[ticket.pending.indexOf(index)];
        throw new Error(named(replies[index] === '' ? 'Translator returned an empty response' : nativeFailure(response, trace), index));
      }
      return requestsFor({ ...ticket, replies, attempts, usage, trace: { ...ticket.trace, model: `claude-code/${fallback}`, fallbackFrom: trace.model } }, fallback, retry);
    }
    result = { ...finishTranslation(ticket.prepared, replies.map((text) => ({ stopReason: "stop", content: [{ type: "text", text }] }))), usage };
  } catch (error) {
    result = { status: "failed", error: error.message };
  }
  return saveResult(result, config, trace, store, ticket.row);
}

function link(input) {
  const path = journalPath(input.sessionId);
  if (typeof input.requestId !== "string" || !/^[a-f0-9-]{36}$/u.test(input.requestId) ||
    typeof input.row !== "string" || !ROW.test(input.row)) throw new Error("Invalid display link");
  if (memoryOnly()) return { status: "linked", persisted: false };
  appendRecord(path, linkRecord(input.sessionId, input.requestId, input.row));
  return { status: "linked", persisted: true };
}

// A journal's display rows, the last link of each row winning, with only what
// the mod draws and recalls.
function journalRows(sessionId, window = Infinity) {
  const records = readRecords(journalPath(sessionId), window);
  const done = new Map(records.filter((r) => r.status === "translated" && typeof r.translated === "string").map((r) => [r.requestId, r]));
  const rows = new Map();
  for (const { linkedRow, requestId } of records) {
    const data = typeof linkedRow === "string" && done.get(requestId);
    if (!data) continue;
    rows.delete(linkedRow);
    rows.set(linkedRow, data.direction === "output" ? { row: linkedRow, direction: "output", translated: data.translated } : {
      row: linkedRow, direction: "input", original: data.original, translated: data.translated, requestId,
      ...(typeof data.submitted === "string" && data.submitted !== data.translated && { submitted: data.submitted }),
      ...(typeof data.model === "string" && { model: data.model }), ...(typeof data.thinkingLevel === "string" && { thinkingLevel: data.thinkingLevel }),
    });
  }
  // Task/selection display identities are public tool/agent ids, not invented
  // transcript UUIDs. Keep them independently of optional child-row links.
  for (const data of done.values()) if (validDisplay(data.display)) {
    const { display, direction, original, translated, turnId, inputDisplay, submitted } = data;
    rows.set(`${display.kind}:${display.id}:${inputDisplay ? 'input' : direction}:${turnId ?? ''}`,
      { display, direction, original, translated, turnId, ...(inputDisplay && { inputDisplay, submitted }) });
  }
  return [...rows.values()];
}

function validDisplay(value) {
  return value && ['tool', 'agent'].includes(value.kind) && typeof value.id === 'string' && ROW.test(value.id);
}

// Where Claude Code keeps transcripts: found by session ID alone, never by a path
// received from the mod, and only ever read.
const projectsDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
// Bytes of a file, from its start or (negative `from`) its end.
function slice(path, from, length) {
  let fd;
  try {
    fd = openSync(path, "r");
    const start = from < 0 ? Math.max(0, fstatSync(fd).size + from) : from, bytes = Buffer.alloc(length);
    return bytes.toString("utf8", 0, readSync(fd, bytes, 0, length, start));
  } catch { return ""; } finally { if (fd !== undefined) closeSync(fd); }
}
// Of several copies of a transcript (a workspace moved or linked), the one written last.
function transcriptPath(sessionId) {
  checkSession(sessionId);
  let workspaces, newest;
  try { workspaces = readdirSync(projectsDir()); } catch { return undefined; }
  for (const workspace of workspaces) {
    const path = join(projectsDir(), workspace, `${sessionId}.jsonl`);
    try {
      const { mtimeMs } = statSync(path);
      if (!newest || mtimeMs > newest.mtimeMs) newest = { path, mtimeMs };
    } catch { /* Not in this workspace. */ }
  }
  return newest?.path;
}
// The other sessions of a workspace, last written first.
function recentSessions(sessionId, workspace) {
  if (typeof workspace !== "string" || !/^[^/\\]+$/u.test(workspace) || /^\.\.?$/u.test(workspace)) return [];
  const dir = join(projectsDir(), workspace);
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((name) => /^[a-zA-Z0-9_-]{1,80}\.jsonl$/u.test(name) && name !== `${sessionId}.jsonl`)
    .flatMap((name) => { try { return [{ id: basename(name, ".jsonl"), mtimeMs: statSync(join(dir, name)).mtimeMs }]; } catch { return []; } })
    .sort((a, b) => b.mtimeMs - a.mtimeMs).map(({ id }) => id);
}
// The session a conversation continues, as its transcript names it at the session's
// own first row: that row's forkedFrom (a /branch), else the session whose rows were
// copied before it (the desktop app's Fork copies a transcript), else a candidate's
// continued-in record (a conversation moved to the background).
function parentOf(sessionId, candidates) {
  const own = transcriptPath(sessionId);
  let copied, bytes = 0;
  try {
    for (const line of own ? transcriptLines(own) : []) {
      if ((bytes += line.length) > 64 * 1024 * 1024) break;
      const forked = /"forkedFrom":\{[^}]*"sessionId":"([a-zA-Z0-9_-]{1,80})"/u.exec(line)?.[1];
      const id = line.includes('"uuid":"') && /"sessionId":"([a-zA-Z0-9_-]{1,80})"/u.exec(line.replace(/"forkedFrom":\{[^}]*\}/u, ""))?.[1];
      if (!id) continue;
      if (id !== sessionId) copied = id;
      else if (forked ?? copied) return forked ?? copied;
      else break;
    }
  } catch { /* An unreadable transcript names nothing. */ }
  if (copied) return copied;
  for (const id of candidates.slice(0, 8)) {
    const path = transcriptPath(id);
    if (path && slice(path, -65536, 65536).includes(`"continuedInSessionId":"${sessionId}"`)) return id;
  }
}
// The session whose journal links a row a fork draws (`seen`): a fork that names no
// parent (--fork-session, the desktop app's Rewind) is tied to one by row identity,
// never by time. The project's sessions are read newest first, within a budget.
// A row drawn under a block id (after a message with several blocks, such as a
// prompt with an image) keeps only the first 24 characters of its uuid.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
function holderOf(seen, candidates) {
  const rows = Array.isArray(seen) ? seen.filter((row) => typeof row === "string" && ROW.test(row)).slice(-100)
    .map((row) => UUID.test(row) ? row.slice(0, 24) : `${row}"`) : [];
  let bytes = 0;
  for (const id of rows.length ? candidates.slice(0, 50) : []) {
    let text;
    try {
      if ((bytes += statSync(journalPath(id)).size) > 64 * 1024 * 1024) return undefined;
      text = readFileSync(journalPath(id), "utf8");
    } catch { continue; }
    if (rows.some((row) => text.includes(`"linkedRow":"${row}`))) return id;
  }
}
// The sessions a conversation continues, nearest first: a branch of a branch, a
// fork of a fork, eight at most.
function lineage(input, candidates) {
  const chain = [];
  let id = parentOf(input.sessionId, candidates) ?? (memoryOnly() ? undefined : holderOf(input.seen, candidates));
  while (id && id !== input.sessionId && !chain.includes(id) && chain.length < 8) {
    chain.push(id);
    id = parentOf(id, []);
  }
  return chain;
}
// Task translations may share the exact-input cache, but they are never evidence
// of what a person typed. Preserve legacy human records without a source field.
const humanInput = (record) => !record.display && !record.agentId && !record.subagent &&
  !['agent.spawn', 'session.send', 'subagent'].includes(record.source);

// The person's recent translated prompts, from the input cache's newest window:
// another session's prompt history, which earlier releases saved in English, maps
// to the originals too.
function recentInputs() {
  const kept = [];
  let bytes = 0;
  for (const record of readRecords(historyPath(), CACHE_WINDOW).toReversed()) {
    if (!humanInput(record) || record.status !== "translated" || typeof record.original !== "string" || typeof record.translated !== "string" || !record.translated.trim()) continue;
    // They map a stored English back only, and replay nothing.
    const { original, translated, submitted } = record;
    const entry = { original, translated, ...(typeof submitted === "string" && { submitted }) };
    if (kept.length === 500 || (bytes += Buffer.byteLength(JSON.stringify(entry)) + 1) > 512 * 1024) break;
    kept.push(entry);
  }
  return kept.reverse();
}
// What one reply of $.process.run can carry, newest first; the oldest are left out.
const ROWS_BYTES = 3 * 1024 * 1024;
// The rows to draw again when a session is opened: its own journal's, and those of
// the session it continues, as its transcript names it or, for a fork that names
// none, as the rows it draws do. Row ids are unique, so a row a session does not
// show is never drawn.
function displayRows(input) {
  checkSession(input.sessionId);
  const candidates = input.fork === true ? recentSessions(input.sessionId, input.workspace) : [];
  const chain = lineage(input, candidates), parent = chain[0];
  // Memory-only mode keeps no journals; a parent the transcript names still lends its settings.
  if (memoryOnly()) return { status: "rows", rows: [], ...(parent && { parent }) };
  // The nearest ancestor's rows win over farther ones, the session's own over all. An
  // ancestor's journal that cannot be read lends nothing; the session's own fails.
  const lent = (id) => { try { return journalRows(id, CACHE_WINDOW); } catch { return []; } };
  const rows = new Map();
  for (const row of [...chain.toReversed().flatMap(lent), ...journalRows(input.sessionId)]) {
    const key = row.display ? `display:${row.display.kind}:${row.display.id}:${row.inputDisplay ? 'input' : row.direction}:${row.turnId ?? ''}` : `row:${row.row}`;
    rows.delete(key);
    rows.set(key, row);
  }
  const kept = [];
  let bytes = 0;
  for (const row of [...rows.values()].toReversed()) {
    const size = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes + size <= ROWS_BYTES) { bytes += size; kept.push(row); }
  }
  // A mod of 0.6.15, which asks `parts` of no call, sends every row to 'ids': 500 at most.
  return { status: "rows", rows: (input.parts === true ? kept : kept.slice(0, 500)).reverse(), recall: recentInputs(),
    ...(parent ? { parent } : input.fork === true && { orphan: true }) };
}

// A transcript's lines, read a chunk at a time: transcripts grow past what one
// string can hold, and most of their bytes are tool results this never parses.
// A line's pieces are joined once, when it ends, and decoded only then.
function* transcriptLines(path) {
  const fd = openSync(path, "r");
  try {
    let pieces = [];
    for (let chunk = Buffer.alloc(1 << 20), read; (read = readSync(fd, chunk, 0, chunk.length, null)) > 0; chunk = Buffer.alloc(1 << 20)) {
      let start = 0;
      for (let end; (end = chunk.indexOf(10, start)) >= 0 && end < read; start = end + 1) {
        yield Buffer.concat([...pieces, chunk.subarray(start, end)]).toString("utf8");
        pieces = [];
      }
      if (start < read) pieces.push(chunk.subarray(start, read));
    }
    if (pieces.length) yield Buffer.concat(pieces).toString("utf8");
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

// An answer's lease. The copy of the mod translating an answer holds its lock
// through this process, which lives as long as that copy does: the host kills it
// when the copy releases it or unloads. A newer copy's job for the same answer (a
// reload while the old copy still runs a hook) waits here, and learns when the
// answer was translated. In the system's temporary directory, memory-only too.
const leaseDir = () => join(tmpdir(), "translator-leases");
const leaseFile = (input, kind) => join(leaseDir(), `${createHash("sha256").update(`${input.sessionId}\n${input.lease}`).digest("hex").slice(0, 32)}.${kind}`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});
function markDone(input) {
  try { mkdirSync(leaseDir(), { recursive: true, mode: 0o700 }); writeFileSync(leaseFile(input, "done"), "", { mode: 0o600 }); } catch { /* Best effort. */ }
}
async function holdLease(input, signal) {
  checkSession(input.sessionId);
  if (typeof input.lease !== "string" || !input.lease || input.lease.length > 200) throw new Error("Invalid lease");
  mkdirSync(leaseDir(), { recursive: true, mode: 0o700 });
  for (const name of readdirSync(leaseDir())) { // A day-old lease is long settled.
    try { if (Date.now() - statSync(join(leaseDir(), name)).mtimeMs > 86_400_000) rmSync(join(leaseDir(), name), { force: true }); } catch { /* Gone. */ }
  }
  const lock = leaseFile(input, "lock");
  for (;;) {
    if (signal?.aborted) return { status: "cancelled" };
    if (existsSync(leaseFile(input, "done"))) return { status: "done" };
    try { writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 }); break; } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let pid;
      try { pid = Number(readFileSync(lock, "utf8")); } catch { continue; }
      if (alive(pid)) await pause(500, signal);
      else rmSync(lock, { force: true });
    }
  }
  try {
    process.stdout.write(JSON.stringify({ status: "held" }) + "\n");
    await pause(30 * 60_000, signal); // Until released, or for half an hour at most.
    return { status: "released" };
  } finally {
    try { if (readFileSync(lock, "utf8") === String(process.pid)) rmSync(lock, { force: true }); } catch { /* Gone. */ }
  }
}

// Claude Code's own prompt history (history.jsonl in its configuration directory),
// where releases before 0.6.16, and a prompt with an image folded into a running
// turn, saved a translated prompt's English. A line whose text is exactly the
// English of a prompt its session translated within ten minutes of it gets that
// prompt's original; every other line stays as it is, byte for byte. Lines older
// than the last pass are not read again. The file is replaced whole, under the lock
// Claude Code appends under (proper-lockfile's directory `<file>.lock`), and only
// while nothing was appended to it since it was read.
async function restoreHistory() {
  const none = { status: "history", restored: 0 };
  if (memoryOnly()) return none;
  let path;
  try { path = realpathSync(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "history.jsonl")); } catch { return none; }
  const marker = join(dirname(journalPath("history")), `.history-${createHash("sha256").update(path).digest("hex").slice(0, 16)}`);
  let since = 0;
  try { since = Number(readFileSync(marker, "utf8")) || 0; } catch { /* First pass. */ }
  const sessions = new Map();
  const pairs = (sessionId) => {
    if (!sessions.has(sessionId)) {
      const map = new Map();
      try {
        for (const r of readRecords(journalPath(sessionId))) {
          if (!humanInput(r) || r.direction !== "input" || r.status !== "translated" || typeof r.original !== "string") continue;
          for (const english of new Set([r.submitted, r.translated])) {
            if (typeof english === "string" && english.trim() && english !== r.original) map.set(english, [...(map.get(english) ?? []), { original: r.original, at: Date.parse(r.completedAt) }]);
          }
        }
      } catch { /* No journal: nothing to restore. */ }
      sessions.set(sessionId, map);
    }
    return sessions.get(sessionId);
  };
  const same = (a, b) => a.size === b.size && a.mtimeMs === b.mtimeMs && a.ino === b.ino;
  for (let attempt = 0; attempt < 3; attempt++) {
    let before, text;
    try {
      before = lstatSync(path);
      if (!before.isFile() || before.nlink > 1) return none; // Never replace a link with a copy.
      text = readFileSync(path, "utf8");
    } catch { return none; }
    let restored = 0, latest = since;
    const lines = text.split("\n").map((line) => {
      if (!line.includes('"display"')) return line;
      let entry;
      try { entry = JSON.parse(line); } catch { return line; }
      if (!Number.isFinite(entry?.timestamp) || entry.timestamp <= since || typeof entry.display !== "string" ||
        typeof entry.sessionId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/u.test(entry.sessionId)) return line;
      latest = Math.max(latest, entry.timestamp);
      const near = (pairs(entry.sessionId).get(entry.display) ?? []).filter(({ at }) => Math.abs(at - entry.timestamp) < 600_000);
      if (!near.length || near.some(({ original }) => original !== near[0].original)) return line;
      restored++;
      return JSON.stringify({ ...entry, display: near[0].original });
    });
    if (restored) {
      const temp = `${path}.translator-${process.pid}`, lock = `${path}.lock`;
      let replaced = false;
      try {
        writeFileSync(temp, lines.join("\n"), { mode: before.mode & 0o777 });
        for (let wait = 0; ; wait++) { // Claude Code's own writes hold it for milliseconds.
          try { mkdirSync(lock); break; } catch (error) { if (error.code !== "EEXIST" || wait >= 20) return none; await pause(100); }
        }
        try { if (same(statSync(path), before)) { renameSync(temp, path); replaced = true; } } finally { rmdirSync(lock); }
      } catch { return none; } finally { if (!replaced) rmSync(temp, { force: true }); }
      if (!replaced) continue; // Appended to meanwhile: read it again.
    }
    try { mkdirSync(dirname(marker), { recursive: true, mode: 0o700 }); writeFileSync(marker, String(latest), { mode: 0o600 }); } catch { /* Read again next time. */ }
    return { status: "history", restored };
  }
  return none;
}

export async function runBridge(input, { complete, signal } = {}) {
  if (!input || typeof input !== "object") throw new Error("Invalid translation operation");
  if (input.operation === "lease") return holdLease(input, signal);
  if (input.operation === "history") return restoreHistory();
  if (input.operation === "link") return link(input);
  if (input.operation === "rows") return displayRows(input);
  if (input.operation === "ids") return surfaceIds(input);
  if (input.operation === "finish") return finishNative(input);
  const config = validateConfig(applySettings(loadConfig(undefined, 'claude'), input.modes));
  const locked = inputLocked();
  if (locked) config.enabled = false;
  const persistent = !memoryOnly();
  if (input.operation === "config") return { status: "config", config, persistent, inputLocked: locked };
  if (!["input", "output", "task-display"].includes(input.operation) || typeof input.text !== "string") throw new Error("Invalid translation operation");
  checkSession(input.sessionId);
  const inputDisplay = input.operation === "task-display", output = input.operation !== "input";
  // A Chinese task preview belongs to Input, not the final-answer Output switch.
  // It never appends an instruction, enters the input cache or becomes submission.
  if (inputDisplay) config.outputEnabled = config.enabled;
  // Session settings override translation defaults, never the main model.
  // Explicit follow clears a configured pin; absent overrides retain defaults.
  const model = config.claudeModel ?? sessionModel(input.model);
  const trace = {
    schemaVersion: 2, host: "claude-code", direction: output ? "output" : "input", contract: CONTRACT,
    sessionId: input.sessionId, turnId: input.turnId, ...(typeof input.lease === "string" && input.lease && { lease: input.lease }), requestId: randomUUID(),
    receivedAt: new Date().toISOString(), original: input.text,
    source: input.source, imageCount: input.imageCount || 0,
    ...(inputDisplay && { inputDisplay: true, ...(typeof input.submitted === "string" && { submitted: input.submitted }) }),
    ...(validDisplay(input.display) && { display: { kind: input.display.kind, id: input.display.id } }),
    ...(typeof input.agentId === 'string' && ROW.test(input.agentId) && { agentId: input.agentId }),
    model: config.claudeBackend === "pi" ? (config.model ? `${config.provider}/${config.model}` : "Pi configured default")
      : model && `claude-code/${model}`,
    thinkingLevel: config.thinkingLevel,
  };
  const store = storage(config, persistent, trace);
  const row = output && typeof input.row === "string" ? input.row : undefined;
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
    const pi = complete ? { complete } : piCompletion();
    const result = await translate(input.text, {
      config, history: store.history, complete: pi.complete, fallback: pi.fallback, signal, task: inputDisplay,
      onStart: () => store.record({ status: "started" }),
    });
    if (pi.used?.fallback) Object.assign(trace, { model: pi.used.fallback, fallbackFrom: trace.model });
    return saveResult(result, config, trace, store, row);
  }

  try {
    // A mod that completes several requests at once (`parts`) gets a long answer in parts.
    const prepared = prepareTranslation(input.text, { config, output, split: output && input.parts === true, task: inputDisplay });
    if (prepared.status === "skipped") return prepared;
    store.record({ status: "started" });
    signal?.throwIfAborted();
    const reused = !output && reusedTranslation(input.text, store.history);
    if (reused) return saveResult(reused, config, trace, store);
    const asked = askedParts(prepared);
    if (!asked.length) return saveResult(finishTranslation(prepared, []), config, trace, store, row);
    if (!model) {
      throw new Error(Object.hasOwn(input, "model")
        ? "No translation model: the session model is unavailable and claudeModel is not set"
        : "The loaded translation mod is out of date: restart Claude Code to load the new version");
    }
    return requestsFor({ version: 2, contract: CONTRACT, prepared, config, trace, persistent, endMarkers: [], ...(row && { row }) },
      model, asked.map((_, index) => index));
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
