import { randomUUID } from "node:crypto";

// Pi's thinking levels, lowest first, as Pi orders them when clamping.
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

// The configured provider/model override, else the session's current model.
export function translationModel(ctx, config) {
  const model = config.model ? ctx.modelRegistry.find(config.provider, config.model) : ctx.model;
  if (!model) throw new Error("No translation model available");
  return model;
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
      LEVELS.slice(0, index).reverse().find((candidate) => supported.includes(candidate));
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
