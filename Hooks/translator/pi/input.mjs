import { randomUUID } from "node:crypto";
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

// Kept separate from TUI rendering so the hook can be tested without Pi.
export function createInputHandler(pi, { getConfig = () => loadConfig() } = {}) {
  let pending = 0;
  let disposed = false, generation = 0;
  const active = new Set();
  const stores = new Map();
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
      // CustomEntry is durable session metadata, NOT a CustomMessage. The main
      // model never receives either this record or the separate journal.
      pi.appendEntry(ENTRY_TYPE, data);
      return data;
    };
    const showPreview = (data) => {
      if (ctx.mode === "rpc" && ctx.hasUI) {
        ctx.ui.notify(formatPreview(data), data.error ? "warning" : "info");
      } else if (!ctx.hasUI) {
        process.stderr.write(formatPreview(data) + "\n\n");
      } else if (data.error) {
        ctx.ui.notify(data.error, "warning");
      }
      // TUI's custom-entry renderer shows the original; the user message shows the English.
    };

    try {
      // Chinese inside resources/code is not prose and needs no translation.
      if (event.source === "extension" || !needsTranslation(event.text)) return { action: "continue" };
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
      if (result.status === "skipped") return { action: "continue" };
      if (result.status === "cancelled" || result.status === "failed") {
        const data = saveOutcome({
          status: result.status,
          error: `Prompt NOT sent: ${result.error || "translation cancelled"}`,
        });
        showPreview(data);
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
      showPreview(data);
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
  handler.cancel = () => {
    const count = active.size;
    for (const controller of active) controller.abort(new Error("Prompt translation cancelled"));
    return count;
  };
  handler.invalidate = () => {
    generation++;
    handler.cancel();
  };
  handler.dispose = () => {
    disposed = true;
    handler.invalidate();
    stores.clear();
  };
  return handler;
}
