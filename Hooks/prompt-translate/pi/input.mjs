import { randomUUID } from "node:crypto";
import { loadConfig, submittedPrompt, translatePrompt } from "../shared/core.mjs";
import { CONTRACT } from "../shared/history.mjs";
import { sessionHistory } from "./history.mjs";
import { formatPreview } from "../shared/preview.mjs";
import { createTraceWriter } from "./trace.mjs";

export const ENTRY_TYPE = "prompt-translation";

// Kept separate from TUI rendering so the hook can be tested without Pi.
export function createInputHandler(pi, { getConfig = () => loadConfig() } = {}) {
  let pending = 0;
  const stores = new Map();
  return async (event, ctx) => {
    const receivedAt = new Date().toISOString();
    let started = false;
    let modelName;
    let writer;
    let trace;
    let journalStarted = false;

    const startTrace = () => {
      if (!trace) {
        writer = createTraceWriter(ctx.sessionManager);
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
      const data = { ...trace, ...outcome, model: modelName, completedAt: new Date().toISOString() };
      // Write before allowing the main turn to start, including on a new session
      // with no on-disk Pi conversation file yet. Never write Pi's file directly.
      writer.append(data);
      if (ctx.sessionManager.getSessionId() !== writer.sessionId) {
        throw new Error("Session changed while translating");
      }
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
      // TUI's custom-entry renderer shows both prompts automatically.
    };

    try {
      // Preserve the existing local English/extension bypass, including no config read.
      if (event.source === "extension" || !/\p{Script=Han}/u.test(event.text)) return { action: "continue" };
      const config = getConfig(ctx);
      const history = config.cacheEnabled ? sessionHistory(ctx, stores) : undefined;
      const result = await translatePrompt(event.text, {
        config, history,
        source: event.source,
        signal: ctx.signal,
        onStart: startTrace,
        complete: async (context, { signal, config }) => {
          const model = config.model
            ? ctx.modelRegistry.find(config.provider, config.model)
            : ctx.model;
          if (!model) throw new Error("No translation model available");
          modelName = `${model.provider}/${model.id}`;
          started = true;
          pending++;
          if (ctx.hasUI) ctx.ui.setStatus(ENTRY_TYPE, "Translating prompt to English…");
          return await ctx.modelRegistry.streamSimple(model, context, {
            signal,
            // Do not inherit the main agent's expensive thinking level or cache session.
            cacheRetention: "none",
            sessionId: randomUUID(),
            maxRetries: 0,
          }).result();
        },
      });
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
        if (ctx.hasUI) ctx.ui.notify(error, "warning");
        else process.stderr.write(`[prompt-translation] ${error}\n`);
      } catch { /* An invalidated UI must not cause the input hook to throw. */ }
      return { action: "handled" };
    } finally {
      if (started && --pending === 0 && ctx.hasUI) {
        try { ctx.ui.setStatus(ENTRY_TYPE, undefined); } catch { /* Never fail open during cleanup. */ }
      }
    }
  };
}
