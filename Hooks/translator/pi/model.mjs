import { randomUUID } from "node:crypto";
import { fallbackFamily } from "../shared/core.mjs";

// Pi's thinking levels, lowest first, as Pi orders them when clamping.
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

// The configured provider/model override, else the session's current model; for a
// reply its safeguards stopped (`fallback`), the newest model of another family
// (fallbackFamily) from the same provider.
export function translationModel(ctx, config, fallback = false) {
  const model = config.model ? ctx.modelRegistry.find(config.provider, config.model) : ctx.model;
  if (!model) throw new Error("No translation model available");
  if (!fallback) return model;
  // Same provider and API, same route or region before the family word (eu., an
  // OpenRouter vendor), no variant (:batch); newest by the version after the family
  // word (4-5-20250929 is 4.5: a date is no minor), then the shorter ID.
  const family = fallbackFamily(model.id), at = model.id.search(/opus|sonnet|haiku|fable/iu);
  const stem = (at < 0 ? "" : model.id.slice(0, at)).toLowerCase() + family;
  const version = (id) => id.slice(stem.length).match(/^[-.]?(\d+)(?:[-.](\d{1,2})(?!\d))?/u)?.slice(1).map((n) => Number(n ?? 0));
  const other = ctx.modelRegistry.getAvailable().filter((m) => m.provider === model.provider && m.api === model.api &&
    m.id.toLowerCase().startsWith(stem) && !/:[a-z]+$/iu.test(m.id) && version(m.id))
    .sort((a, b) => { const [x, y] = [version(a.id), version(b.id)]; return y[0] - x[0] || y[1] - x[1] || a.id.length - b.id.length; })[0];
  if (!other) throw new Error(`${model.provider}/${model.id} stopped the translation (refusal), and no ${family} model of ${model.provider} is available to ask instead`);
  return other;
}

// Clamp the configured level to what the model supports, as Pi clamps a session's
// own level: nearest supported level above, else below. Pi sends no reasoning
// option for "off", so neither does this; a model without reasoning gets none.
export function translationReasoning(model, level) {
  if (!model.reasoning) return undefined;
  const supported = LEVELS.filter((candidate) => {
    const mapped = model.thinkingLevelMap?.[candidate];
    return mapped !== null && (!["xhigh", "max"].includes(candidate) || mapped !== undefined);
  });
  const index = LEVELS.indexOf(level);
  const clamped = supported.includes(level) ? level
    : LEVELS.slice(index + 1).find((candidate) => supported.includes(candidate)) ??
      LEVELS.slice(0, index).findLast((candidate) => supported.includes(candidate));
  return clamped === "off" ? undefined : clamped;
}

// Isolated request: the translation thinking level, never the main agent's level
// or cache session.
export function translationOptions(model, config, signal) {
  return {
    signal, reasoning: translationReasoning(model, config.thinkingLevel),
    cacheRetention: "none", sessionId: randomUUID(), maxRetries: 0,
  };
}

// The completion behind each part of one translation, input and output alike.
// `names` keeps the model that answered and its thinking level for the record,
// and once a part fell back, the model it fell back from; parts run at once, so
// a record that fell back names the fallback model. `onRequest` runs before each
// request is sent; the usage receipts record it under `direction`.
export function translationRequest(ctx, names, { assertCurrent, onRequest, usage, direction }) {
  return (fallback) => async (context, { config, signal }) => {
    assertCurrent();
    signal.throwIfAborted();
    const model = translationModel(ctx, config, fallback);
    const options = translationOptions(model, config, signal);
    if (fallback) names.fallbackFrom ??= names.model;
    if (fallback || !names.fallbackFrom) [names.model, names.thinkingLevel] = [`${model.provider}/${model.id}`, options.reasoning ?? "off"];
    onRequest();
    return usage ? usage.complete(ctx, model, context, options, direction)
      : ctx.modelRegistry.streamSimple(model, context, options).result();
  };
}
