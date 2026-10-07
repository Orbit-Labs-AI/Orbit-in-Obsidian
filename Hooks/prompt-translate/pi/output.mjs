import { randomUUID } from "node:crypto";
import { needsTranslation } from "../shared/literals.mjs";
import { loadConfig, translateOutput } from "../shared/core.mjs";
import { createTraceWriter } from "./trace.mjs";
import { formatPreview } from "../shared/preview.mjs";
import { translationModel, translationOptions } from "./model.mjs";

export const OUTPUT_ENTRY_TYPE = "output-translation";

// turn_end is actionable and already has the authoritative saved message ID.
// Only completed, text-only final responses qualify, never tool chatter,
// thinking blocks, partial responses, errors, or extension-generated messages.
export function createOutputHandler(pi, { getConfig = () => loadConfig() } = {}) {
  return async (event, ctx) => {
    const message = event.message;
    if (event.outcome !== "completed" || message?.role !== "assistant" || message.stopReason !== "stop" ||
      message.content.some((p) => p.type === "toolCall")) return;
    const original = message.content.filter((p) => p.type === "text").map((p) => p.text).join("\n");
    // Classify only prose, before config, branch scans or traces.
    if (!needsTranslation(original, { output: true })) return;
    // Avoid duplicate delivery on a boundary retry; follow the active branch.
    if ((ctx.sessionManager.getBranch?.() || []).some((e) => e.type === "custom" &&
      e.customType === OUTPUT_ENTRY_TYPE && e.data?.messageEntryId === event.messageEntryId)) return;
    let writer, trace, modelName, thinkingLevel;
    const save = (outcome) => {
      if (!trace) {
        writer = createTraceWriter(ctx.sessionManager, "output");
        trace = { schemaVersion: 1, direction: "output", requestId: randomUUID(),
          receivedAt: new Date().toISOString(), original, messageEntryId: event.messageEntryId, traceFile: writer.path };
        writer.append({ ...trace, status: "started" });
      }
      if (!outcome) return;
      const data = { ...trace, ...outcome, model: modelName, thinkingLevel, completedAt: new Date().toISOString() };
      writer.append(data);
      if (ctx.sessionManager.getSessionId() !== writer.sessionId) throw new Error("Session changed while translating output");
      pi.appendEntry(OUTPUT_ENTRY_TYPE, data); // NEVER sendMessage or replace the assistant's message
      if (ctx.mode === "rpc" && ctx.hasUI) ctx.ui.notify(formatPreview(data), data.error ? "warning" : "info");
      else if (!ctx.hasUI) process.stderr.write(formatPreview(data) + "\n\n");
      else if (data.error) ctx.ui.notify(data.error, "warning");
    };
    try {
      const config = getConfig(ctx);
      const result = await translateOutput(original, {
        config, signal: ctx.signal, onStart: () => save(),
        complete: async (context, { config, signal }) => {
          const model = translationModel(ctx, config);
          const options = translationOptions(model, config, signal);
          modelName = `${model.provider}/${model.id}`;
          thinkingLevel = options.reasoning ?? "off";
          if (ctx.hasUI) ctx.ui.setStatus(OUTPUT_ENTRY_TYPE, "Translating final output to Chinese…");
          return ctx.modelRegistry.streamSimple(model, context, options).result();
        },
      });
      if (result.status === "skipped") return;
      save(result.status === "translated"
        ? { status: "translated", translated: result.text, usage: result.usage }
        : { status: result.status, error: `Output translation unavailable: ${result.error}. Original answer retained.` });
    } catch {
      const error = "Output translation trace or preview failed. Original answer retained.";
      try { save({ status: "failed", error }); } catch { /* Never affect the completed main answer. */ }
      try {
        if (ctx.hasUI) ctx.ui.notify(error, "warning");
        else process.stderr.write(error + "\n");
      } catch { /* UI may have gone away. */ }
    } finally {
      if (trace && ctx.hasUI) try { ctx.ui.setStatus(OUTPUT_ENTRY_TYPE, undefined); } catch { /* session ended */ }
    }
  };
}
