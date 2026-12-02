import { createHash, randomUUID } from "node:crypto";
import { needsTranslation } from "../shared/literals.mjs";
import { failureDetail, loadConfig, submittedPrompt, translatePrompt } from "../shared/core.mjs";
import { CONTRACT } from "../shared/history.mjs";
import { ENTRY_TYPE, sessionHistory } from "./history.mjs";
import { showPreview } from "./card.mjs";
import { createTraceWriter } from "./trace.mjs";
import { translationModel, translationOptions } from "./model.mjs";
import { displayLabel, TOOL } from "../shared/features.mjs";

export { ENTRY_TYPE };
// Above the editor: the originals of translated prompts waiting in Pi's queue,
// which shows only their English until they are delivered.
export const QUEUE_KEY = "translation-queue";

// A delivered row is matched by its complete text and its number of images, never
// by a substring. Pi resizes and re-encodes the images of every prompt it delivers,
// queued ones included, and may then append one block of lines that say what it
// did ("[Image: original WxH, ...]", "[Image converted from ...]") or that stand
// for an image it could not use ("[Image omitted: ...]"). That block is the only
// text it adds; any other difference omits the card instead of guessing.
const promptKey = (text, images) => createHash("sha256").update(JSON.stringify([["text", text], ["images", images]])).digest("hex");
const inputKey = (text, images) => promptKey(text, images?.length ?? 0);
const IMAGE_NOTE = /^\[Image[ :].*\]$/u;
function deliveredKeys(content) {
  const parts = typeof content === "string" ? [{ type: "text", text: content }] : content;
  if (!Array.isArray(parts)) return [];
  const texts = [];
  let images = 0;
  for (const part of parts) {
    if (part?.type === "text" && typeof part.text === "string") texts.push(part.text);
    else if (part?.type === "image") images++;
    else return [];
  }
  if (texts.length !== 1) return [];
  const [text] = texts, keys = [promptKey(text, images)], at = text.lastIndexOf("\n\n");
  const notes = at < 0 ? [] : text.slice(at + 2).split("\n");
  if (notes.length && notes.every((line) => IMAGE_NOTE.test(line))) {
    keys.push(promptKey(text.slice(0, at), images + notes.filter((line) => line.startsWith("[Image omitted:")).length));
  }
  return keys;
}
const delivers = (content, item) => deliveredKeys(content).includes(item.key);
// A skill (/skill:name, up to the first space) or prompt-template (/name) line Pi
// expands after this hook, splitting a template's arguments itself: it goes out as
// typed, as in Claude Code. Any other line that starts with a slash (a path, a typo)
// is the person's prompt.
function expands(pi, text) {
  if (!text.startsWith("/")) return false;
  const space = text.indexOf(" "), skill = text.slice(1, space < 0 ? undefined : space), word = /^\/(\S+)/u.exec(text)[1];
  try { return pi.getCommands().some(({ source, name }) => source === "skill" ? name === skill : source === "prompt" && name === word); }
  catch { return false; }
}

// Kept separate from TUI rendering so the hook can be tested without Pi.
export function createInputHandler(pi, { getConfig = () => loadConfig(undefined, "pi"), usage } = {}) {
  let pending = 0;
  let disposed = false, generation = 0;
  const active = new Set();
  const stores = new Map();
  let waiting = [], delivered = [], starts = new WeakMap();
  const seen = new WeakSet();
  const current = (item, ctx) => !disposed && item.owner === generation &&
    ctx.sessionManager === item.sessionManager && item.sessionManager.getSessionId() === item.sessionId;
  const showQueue = (ctx) => {
    try {
      if (!ctx.hasUI) return;
      const lines = waiting.filter((item) => item.data && !item.ambiguous && current(item, ctx))
        .map((item) => `${displayLabel("input")}: ${item.data.original.trim().split("\n")[0].slice(0, 120)}`);
      ctx.ui.setWidget(QUEUE_KEY, lines.length ? lines.slice(-3) : undefined, { placement: "aboveEditor" });
    } catch { /* Display only. */ }
  };
  // Pi puts its queue back in the editor as the English it holds (Esc while the run
  // streams, Alt+Up): once the queue is empty, the originals take their place.
  const giveBack = (ctx) => {
    try {
      if (!waiting.length || ctx.mode !== "tui" || !ctx.hasUI || ctx.hasPendingMessages()) return;
      let text = ctx.ui.getEditorText();
      const before = text;
      waiting = waiting.filter((item) => {
        const at = item.data && !item.ambiguous && current(item, ctx) ? text.indexOf(item.data.submitted) : -1;
        if (at < 0) return true;
        text = text.slice(0, at) + item.data.original + text.slice(at + item.data.submitted.length);
        return false;
      });
      if (text !== before) { ctx.ui.setEditorText(text); showQueue(ctx); }
    } catch { /* Display only. */ }
  };
  const prune = (ctx) => {
    waiting = waiting.filter((item) => current(item, ctx));
    // Only inspect queue presence BEFORE input, not at message_start: Pi has
    // already removed the delivered item from its queue by that event. A run
    // that is starting (compaction, other extensions) has not delivered its
    // prompt yet, though the queues are empty.
    if (ctx.hasPendingMessages?.() === false && ctx.isIdle?.() !== false) waiting = [];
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
    let modelName, fallbackFrom;
    let thinkingLevel;
    let writer;
    let trace;
    let journalStarted = false;
    let sessionManager, sessionId, controller, hostSignal;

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
      const data = { ...trace, ...outcome, model: modelName, ...(fallbackFrom && { fallbackFrom }), thinkingLevel, completedAt: new Date().toISOString() };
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
      // A '!' line Enter runs goes to the shell before this hook; one Pi sends the
      // model (Alt+Enter) is a prompt. A run another Pi started is not the person's.
      if (event.source === "extension" || expands(pi, event.text) || handler.nested?.(ctx, event) || !needsTranslation(event.text)) return bypass(event, ctx);
      sessionManager = ctx.sessionManager;
      sessionId = sessionManager.getSessionId();
      assertCurrent();
      const config = getConfig(ctx);
      const history = config.cacheEnabled ? sessionHistory(ctx, stores, (error) => {
        try { if (ctx.hasUI) ctx.ui.notify(`${TOOL}: translation cache unavailable (${failureDetail(error?.message)}); prompts still translate.`, "warning"); } catch { /* No UI. */ }
      }) : undefined;
      controller = new AbortController();
      active.add(controller);
      // Pi passes no operation signal to input hooks while it is idle.
      // Own cancellation independently; a host turn signal still cancels queued input.
      hostSignal = ctx.signal;
      const signal = hostSignal ? AbortSignal.any([hostSignal, controller.signal]) : controller.signal;
      const ask = (fallback) => async (context, { signal, config }) => {
        assertCurrent();
        signal.throwIfAborted();
        const model = translationModel(ctx, config, fallback);
        const options = translationOptions(model, config, signal);
        if (fallback) fallbackFrom ??= modelName;
        if (fallback || !fallbackFrom) [modelName, thinkingLevel] = [`${model.provider}/${model.id}`, options.reasoning ?? "off"];
        if (!started) pending++;
        started = true;
        if (ctx.hasUI) ctx.ui.setStatus(ENTRY_TYPE, `${TOOL} · Input: translating to English…${ctx.mode === "tui" ? " (Ctrl+Alt+C to cancel)" : ""}`);
        return usage ? usage.complete(ctx, model, context, options, "input")
          : ctx.modelRegistry.streamSimple(model, context, options).result();
      };
      let result = await translatePrompt(event.text, {
        config, history, source: event.source, signal, onStart: startTrace, complete: ask(false), fallback: ask(true),
      });
      assertCurrent();
      if (signal.aborted) result = { status: "cancelled", error: "translation cancelled" };
      if (result.status === "skipped") return bypass(event, ctx);
      if (result.status === "cancelled" || result.status === "failed") {
        // Stopping the run cancels a prompt still being translated for its queue:
        // in the TUI it goes back to the editor, after what Pi restores there.
        const returned = hostSignal?.aborted && !controller.signal.aborted && ctx.mode === "tui" && ctx.hasUI;
        if (returned) giveBack(ctx);
        if (returned) ctx.ui.setEditorText([ctx.ui.getEditorText(), event.text].filter((text) => text?.trim()).join("\n\n"));
        const data = saveOutcome({
          status: result.status,
          error: returned ? "Prompt NOT sent: the run stopped while it was being translated; it is back in the editor."
            : `Prompt NOT sent: ${result.error || "translation cancelled"}`,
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
      if (event.streamingBehavior) showQueue(ctx);
      return { action: "transform", text: submitted, images: event.images };
    } catch (error) {
      // Pi otherwise catches hook exceptions and continues with the ORIGINAL
      // prompt. Catch journal, UI, and runtime failures so we always fail closed.
      const reason = failureDetail(error?.message);
      const message = `Prompt NOT sent: translation failed${reason && ` (${reason})`}.`;
      try { saveOutcome({ status: "failed", error: message }); } catch { /* Storage may be unavailable. */ }
      try {
        assertCurrent();
        if (ctx.hasUI) ctx.ui.notify(message, "warning");
        else process.stderr.write(`[${TOOL}] ${message}\n`);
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
        if (!row || row !== rows.at(-1) || row.message.role !== "user" || !delivers(row.message.content, item)) continue;
        const data = { ...item.data, userMessageId: row.id, deliveredAt: new Date().toISOString() };
        pi.appendEntry(ENTRY_TYPE, data);
        handler.onDelivered?.(data);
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
      const keys = deliveredKeys(message.content);
      const index = waiting.findIndex((item) => keys.includes(item.key) && message.timestamp >= item.readyAt);
      if (index < 0) return;
      // Text that reads as the English of one prompt with Pi's notes and as another
      // prompt in full names two candidates: neither gets its original.
      if (waiting.some((item) => keys.includes(item.key) && item.key !== waiting[index].key && message.timestamp >= item.readyAt)) {
        for (const item of waiting) if (keys.includes(item.key)) item.ambiguous = true;
      }
      const [item] = waiting.splice(index, 1);
      if (!item.ambiguous) starts.set(message, { ...item, message, leaf: ctx.sessionManager.getLeafId() });
      showQueue(ctx);
    } catch { /* Invalidated contexts cannot publish a stale original. */ }
  };
  handler.messageEnd = (event) => {
    const item = starts.get(event.message);
    if (!item) return;
    starts.delete(event.message);
    if (delivers(event.message.content, item)) delivered.push(item);
  };
  // After Pi has handled a key (Alt+Up, Esc), and when a run settles.
  handler.afterKey = (ctx) => { if (waiting.length) setImmediate(() => giveBack(ctx)); };
  handler.settled = (_event, ctx) => {
    handler.flush(ctx);
    giveBack(ctx);
    // A settled run cannot deliver abandoned queue records. Retain them only
    // when the host explicitly reports queued work (for example after abort).
    try { if (!ctx.hasPendingMessages()) waiting = []; } catch { waiting = []; }
    showQueue(ctx);
  };
  handler.cancel = () => {
    const count = active.size;
    for (const controller of active) controller.abort(new Error("Prompt translation cancelled"));
    return count;
  };
  handler.invalidate = (ctx) => {
    generation++;
    waiting = [];
    delivered = [];
    starts = new WeakMap();
    handler.cancel();
    if (ctx) showQueue(ctx);
  };
  handler.dispose = (ctx) => {
    disposed = true;
    handler.invalidate(ctx);
    stores.clear();
  };
  return handler;
}
