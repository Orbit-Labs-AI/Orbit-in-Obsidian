import { createHash, randomUUID } from "node:crypto";
import { needsTranslation } from "../shared/literals.mjs";
import { loadConfig, submittedPrompt, translatePrompt } from "../shared/core.mjs";
import { CONTRACT } from "../shared/history.mjs";
import { sessionHistory } from "./history.mjs";
import { formatPreview } from "../shared/preview.mjs";
import { createTraceWriter } from "./trace.mjs";
import { translationModel, translationOptions } from "./model.mjs";

// Stored in Pi session files since the first release: keep it, so earlier
// records still render, import and serve as cache entries.
export const ENTRY_TYPE = "prompt-translation";

// Match the complete user content, not a substring or image count. Pi may
// normalize images after input: if bytes/text change, omit the card, never guess.
function contentKey(content) {
  const parts = typeof content === "string" ? [{ type: "text", text: content }] : content;
  if (!Array.isArray(parts)) return;
  const values = [];
  for (const part of parts) {
    if (part?.type === "text" && typeof part.text === "string") values.push(["text", part.text]);
    else if (part?.type === "image") values.push(["image", part.mimeType, part.data]);
    else return;
  }
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
const inputKey = (text, images) => contentKey([{ type: "text", text }, ...(images || [])]);

function showPreview(data, ctx) {
  if (ctx.mode === "rpc" && ctx.hasUI) {
    ctx.ui.notify(formatPreview(data), data.error ? "warning" : "info");
  } else if (!ctx.hasUI) {
    process.stderr.write(formatPreview(data) + "\n\n");
  } else if (data.error) {
    ctx.ui.notify(data.error, "warning");
  }
  // TUI's custom-entry renderer shows the original; the user row shows the English.
}

// Kept separate from TUI rendering so the hook can be tested without Pi.
export function createInputHandler(pi, { getConfig = () => loadConfig() } = {}) {
  let pending = 0;
  let disposed = false, generation = 0;
  const active = new Set();
  const stores = new Map();
  let waiting = [], delivered = [], starts = new WeakMap();
  const seen = new WeakSet();
  const current = (item, ctx) => !disposed && item.owner === generation &&
    ctx.sessionManager === item.sessionManager && item.sessionManager.getSessionId() === item.sessionId;
  const prune = (ctx) => {
    waiting = waiting.filter((item) => current(item, ctx));
    // Only inspect queue presence BEFORE input, not at message_start: Pi has
    // already removed the delivered item from its queue by that event.
    if (ctx.hasPendingMessages?.() === false) waiting = [];
  };
  const bypass = (event, ctx) => {
    // Extension-generated, disabled and otherwise bypassed inputs must never
    // pick up an older original with the same text (including cleared queues).
    const key = inputKey(event.text, event.images);
    for (const item of waiting) if (item.key === key) item.ambiguous = true;
    try {
      // Keep a silent occurrence too: a later translation must not attach its
      // original to this bypassed user message while both wait in a queue.
      const sessionManager = ctx.sessionManager, sessionId = sessionManager.getSessionId();
      waiting.push({ key, ambiguous: true, owner: generation, sessionManager, sessionId, readyAt: Date.now() });
    } catch { /* A preflight bypass needs neither config nor a live session. */ }
    return { action: "continue" };
  };
  const handler = async (event, ctx) => {
    const receivedAt = new Date().toISOString();
    const owner = generation;
    let started = false;
    let modelName;
    let thinkingLevel;
    let writer;
    let trace;
    let journalStarted = false;
    let sessionManager, sessionId, controller;

    const assertCurrent = () => {
      // Read the live getter: Pi invalidates it on reload/disposal. Check the
      // identity as well, before writing anything into a replacement session.
      if (disposed || owner !== generation || !sessionManager || ctx.sessionManager !== sessionManager || sessionManager.getSessionId() !== sessionId) {
        throw new Error("Session changed while translating");
      }
    };
    const startTrace = () => {
      assertCurrent();
      if (!trace) {
        writer = createTraceWriter(sessionManager);
        trace = {
          schemaVersion: 2,
          contract: CONTRACT,
          requestId: randomUUID(),
          receivedAt,
          source: event.source,
          streamingBehavior: event.streamingBehavior ?? null,
          original: event.text,
          imageCount: event.images?.length ?? 0,
          traceFile: writer.path,
        };
      }
      if (!journalStarted) {
        writer.append({ ...trace, status: "started" });
        journalStarted = true;
      }
    };
    const saveOutcome = (outcome) => {
      startTrace();
      const data = { ...trace, ...outcome, model: modelName, thinkingLevel, completedAt: new Date().toISOString() };
      // Write before allowing the main turn to start, including on a new session
      // with no on-disk Pi conversation file yet. Never write Pi's file directly.
      writer.append(data);
      // Success remains journal/cache-only until its real user row is delivered.
      // Failures have no user row and must be visible immediately.
      if (data.status !== "translated") pi.appendEntry(ENTRY_TYPE, data);
      return data;
    };

    try {
      // Chinese inside resources/code is not prose and needs no translation.
      if (waiting.length) prune(ctx);
      if (event.source === "extension" || !needsTranslation(event.text)) return bypass(event, ctx);
      sessionManager = ctx.sessionManager;
      sessionId = sessionManager.getSessionId();
      assertCurrent();
      const config = getConfig(ctx);
      const history = config.cacheEnabled ? sessionHistory(ctx, stores) : undefined;
      controller = new AbortController();
      active.add(controller);
      // Pi 1.0.4 has no operation signal during idle input preprocessing.
      // Own cancellation independently; a host turn signal still cancels queued input.
      const hostSignal = ctx.signal;
      const signal = hostSignal ? AbortSignal.any([hostSignal, controller.signal]) : controller.signal;
      let result = await translatePrompt(event.text, {
        config, history,
        source: event.source,
        signal,
        onStart: startTrace,
        complete: async (context, { signal, config }) => {
          assertCurrent();
          signal.throwIfAborted();
          const model = translationModel(ctx, config);
          const options = translationOptions(model, config, signal);
          modelName = `${model.provider}/${model.id}`;
          thinkingLevel = options.reasoning ?? "off";
          started = true;
          pending++;
          if (ctx.hasUI) ctx.ui.setStatus(ENTRY_TYPE, "Translator · Input: translating to English… (Ctrl+Alt+C to cancel)");
          return await ctx.modelRegistry.streamSimple(model, context, options).result();
        },
      });
      assertCurrent();
      if (signal.aborted) result = { status: "cancelled", error: "translation cancelled" };
      if (result.status === "skipped") return bypass(event, ctx);
      if (result.status === "cancelled" || result.status === "failed") {
        const data = saveOutcome({
          status: result.status,
          error: `Prompt NOT sent: ${result.error || "translation cancelled"}`,
        });
        showPreview(data, ctx);
        return { action: "handled" };
      }
      modelName ??= result.model;
      thinkingLevel ??= result.thinkingLevel;
      const submitted = submittedPrompt(result.text, config);
      const data = saveOutcome({
        status: "translated", translated: result.text, submitted,
        languageInstruction: config.appendLanguageInstruction,
        reused: result.reused === true, cachedFrom: result.cachedFrom, usage: result.usage,
      });
      history?.put(data);
      const key = inputKey(submitted, event.images);
      const matches = waiting.filter((item) => item.key === key);
      // Public input/lifecycle events expose no queue-item ID. Identical text
      // from different originals (or a bypass) is ambiguous: suppress the whole
      // group instead of consuming a possibly removed/reordered queue item.
      const ambiguous = matches.some((item) => item.ambiguous || item.data?.original !== data.original);
      if (ambiguous) for (const item of matches) item.ambiguous = true;
      waiting.push({ key, data, ambiguous, owner, sessionManager, sessionId, readyAt: Date.now() });
      return { action: "transform", text: submitted, images: event.images };
    } catch {
      // Pi otherwise catches hook exceptions and continues with the ORIGINAL
      // prompt. Catch journal, UI, and runtime failures so we always fail closed.
      const error = "Prompt NOT sent: translation trace or preview failed.";
      try { saveOutcome({ status: "failed", error }); } catch { /* Storage may be unavailable. */ }
      try {
        assertCurrent();
        if (ctx.hasUI) ctx.ui.notify(error, "warning");
        else process.stderr.write(`[Translator] ${error}\n`);
      } catch { /* An invalidated UI must not cause the input hook to throw. */ }
      return { action: "handled" };
    } finally {
      active.delete(controller);
      if (started && --pending === 0) {
        // Even hasUI is a throwing getter on an invalidated Pi context.
        try {
          assertCurrent();
          if (ctx.hasUI) ctx.ui.setStatus(ENTRY_TYPE, undefined);
        } catch { /* Never fail open or clear a replacement session's status. */ }
      }
    }
  };
  // message_end runs BEFORE Pi persists the user row. Stage it there, then
  // flush at the next ordered event, never on a timer or inside the input hook.
  handler.flush = (ctx) => {
    const batch = delivered;
    delivered = [];
    for (const item of batch) {
      try {
        if (!current(item, ctx)) continue;
        const branch = ctx.sessionManager.getBranch();
        const anchor = item.leaf === null ? -1 : branch.findIndex((entry) => entry.id === item.leaf);
        if (item.leaf !== null && anchor < 0) continue;
        const rows = branch.slice(anchor + 1).filter((entry) => entry.type === "message");
        const row = rows.find((entry) => entry.message === item.message);
        // Confirm both the exact lifecycle object and persisted content, and
        // never publish behind a later message if a host changes event ordering.
        if (!row || row !== rows.at(-1) || row.message.role !== "user" || contentKey(row.message.content) !== item.key) continue;
        const data = { ...item.data, userMessageId: row.id, deliveredAt: new Date().toISOString() };
        pi.appendEntry(ENTRY_TYPE, data);
        showPreview(data, ctx);
      } catch {
        // Submission already happened: a display error is NOT "Prompt NOT sent".
        try {
          if (current(item, ctx)) {
            const warning = "Prompt sent; original display unavailable." + (item.data.traceFile ? " See the local translation trace." : "");
            if (ctx.hasUI) ctx.ui.notify(warning, "warning");
            else process.stderr.write(`[Translator] ${warning}\n`);
          }
        } catch { /* Stale context or unavailable UI; never affect the turn. */ }
      }
    }
  };
  handler.messageStart = (event, ctx) => {
    handler.flush(ctx);
    const message = event.message;
    if (message?.role !== "user" || seen.has(message)) return;
    seen.add(message);
    try {
      waiting = waiting.filter((item) => current(item, ctx));
      const key = contentKey(message.content);
      const index = waiting.findIndex((item) => item.key === key && message.timestamp >= item.readyAt);
      if (index < 0) return;
      const [item] = waiting.splice(index, 1);
      if (!item.ambiguous) starts.set(message, { ...item, message, leaf: ctx.sessionManager.getLeafId() });
    } catch { /* Invalidated contexts cannot publish a stale original. */ }
  };
  handler.messageEnd = (event) => {
    const item = starts.get(event.message);
    if (!item) return;
    starts.delete(event.message);
    if (contentKey(event.message.content) === item.key) delivered.push(item);
  };
  handler.settled = (_event, ctx) => {
    handler.flush(ctx);
    // A settled run cannot deliver abandoned queue records. Retain them only
    // when the host explicitly reports queued work (for example after abort).
    try { if (!ctx.hasPendingMessages()) waiting = []; } catch { waiting = []; }
  };
  handler.cancel = () => {
    const count = active.size;
    for (const controller of active) controller.abort(new Error("Prompt translation cancelled"));
    return count;
  };
  handler.invalidate = () => {
    generation++;
    waiting = [];
    delivered = [];
    starts = new WeakMap();
    handler.cancel();
  };
  handler.dispose = () => {
    disposed = true;
    handler.invalidate();
    stores.clear();
  };
  return handler;
}
