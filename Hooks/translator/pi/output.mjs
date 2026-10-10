import { randomUUID } from "node:crypto";
import { needsTranslation } from "../shared/literals.mjs";
import { loadConfig, translateOutput } from "../shared/core.mjs";
import { createTraceWriter } from "./trace.mjs";
import { formatPreview } from "../shared/preview.mjs";
import { translationModel, translationOptions } from "./model.mjs";

// Stored in Pi session files; keep it, so earlier records still render.
export const OUTPUT_ENTRY_TYPE = "output-translation";

// turn_end has the authoritative saved message ID. Display-only metadata must
// never replace a completed answer or enter the main model's context.
export function createOutputHandler(pi, { getConfig = () => loadConfig() } = {}) {
  let disposed = false, generation = 0, pending = 0;
  const active = new Set();
  const handler = async (event, ctx) => {
    const message = event.message;
    if (event.outcome !== "completed" || message?.role !== "assistant" || message.stopReason !== "stop" ||
      message.content.some((p) => p.type === "toolCall")) return;
    const original = message.content.filter((p) => p.type === "text").map((p) => p.text).join("\n");
    // Classify only prose, before config, branch scans or traces.
    if (!needsTranslation(original, { output: true })) return;
    const owner = generation;
    let manager, sessionId, controller, started = false;
    let writer, trace, modelName, thinkingLevel;
    const assertCurrent = () => {
      if (disposed || owner !== generation || !manager || ctx.sessionManager !== manager || manager.getSessionId() !== sessionId) {
        throw new Error("Session changed while translating output");
      }
    };
    const save = (outcome) => {
      assertCurrent();
      if (!trace) {
        writer = createTraceWriter(manager, "output");
        trace = { schemaVersion: 1, direction: "output", requestId: randomUUID(),
          receivedAt: new Date().toISOString(), original, messageEntryId: event.messageEntryId, traceFile: writer.path };
        writer.append({ ...trace, status: "started" });
      }
      if (!outcome) return;
      const data = { ...trace, ...outcome, model: modelName, thinkingLevel, completedAt: new Date().toISOString() };
      writer.append(data);
      pi.appendEntry(OUTPUT_ENTRY_TYPE, data); // NEVER sendMessage or replace the assistant's message
      if (ctx.mode === "rpc" && ctx.hasUI) ctx.ui.notify(formatPreview(data), data.error ? "warning" : "info");
      else if (!ctx.hasUI) process.stderr.write(formatPreview(data) + "\n\n");
      else if (data.error) ctx.ui.notify(data.error, "warning");
    };
    try {
      manager = ctx.sessionManager;
      sessionId = manager.getSessionId();
      assertCurrent();
      // Avoid duplicate delivery on a boundary retry; follow the active branch.
      if ((manager.getBranch?.() || []).some((e) => e.type === "custom" &&
        e.customType === OUTPUT_ENTRY_TYPE && e.data?.messageEntryId === event.messageEntryId)) return;
      const config = getConfig(ctx);
      controller = new AbortController();
      active.add(controller);
      const hostSignal = ctx.signal;
      const signal = hostSignal ? AbortSignal.any([hostSignal, controller.signal]) : controller.signal;
      let result = await translateOutput(original, {
        config, signal, onStart: () => save(),
        complete: async (context, { config, signal }) => {
          assertCurrent();
          signal.throwIfAborted();
          const model = translationModel(ctx, config);
          const options = translationOptions(model, config, signal);
          modelName = `${model.provider}/${model.id}`;
          thinkingLevel = options.reasoning ?? "off";
          // A long answer and a repair pass make several calls; count the answer once.
          if (!started) pending++;
          started = true;
          if (ctx.hasUI) ctx.ui.setStatus(OUTPUT_ENTRY_TYPE, "Translator · Output: translating to Chinese… (Ctrl+Alt+C to cancel)");
          return ctx.modelRegistry.streamSimple(model, context, options).result();
        },
      });
      assertCurrent();
      if (signal.aborted) result = { status: "cancelled", error: "translation cancelled" };
      if (result.status === "skipped") return;
      save(result.status === "translated"
        ? { status: "translated", translated: result.text, usage: result.usage }
        : { status: result.status, error: `Output translation unavailable: ${result.error}. Original answer retained.` });
    } catch {
      const error = "Output translation trace or preview failed. Original answer retained.";
      try { save({ status: "failed", error }); } catch { /* Never affect the completed main answer. */ }
      try {
        assertCurrent();
        if (ctx.hasUI) ctx.ui.notify(error, "warning");
        else process.stderr.write(error + "\n");
      } catch { /* Invalidated context getters must not escape. */ }
    } finally {
      active.delete(controller);
      if (started && --pending === 0) {
        try {
          assertCurrent();
          if (ctx.hasUI) ctx.ui.setStatus(OUTPUT_ENTRY_TYPE, undefined);
        } catch { /* Never clear a replacement session's status. */ }
      }
    }
  };
  handler.cancel = () => {
    const count = active.size;
    for (const controller of active) controller.abort(new Error("Output translation cancelled"));
    return count;
  };
  handler.invalidate = () => { generation++; handler.cancel(); };
  handler.dispose = () => { disposed = true; handler.invalidate(); };
  return handler;
}
