// Generated from shared/features.mjs; run npm run sync:shared. Do not edit.
// Host-neutral constants every host shares: the tool and feature names and
// wording, the default settings and the thinking levels. Pi imports this file
// directly; Claude uses a generated in-plugin copy, so every host shows the
// same command, label and description for each feature.
export const TOOL = "Translator";
export const COMMAND = "translator";
export const DEFAULTS = Object.freeze({
  enabled: true,
  cacheEnabled: true,
  appendLanguageInstruction: false,
  outputEnabled: false,
  provider: null,
  model: null,
  claudeBackend: "native",
  claudeModel: null,
  thinkingLevel: "medium",
  // No deadline: a translation runs until it finishes or is cancelled.
  timeoutMs: null,
});
// Levels both hosts accept: Claude's effort values, a subset of Pi's thinking levels.
export const THINKING_LEVELS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
export const FEATURES = [
  { id: "input", field: "enabled", label: "Input", hint: "Chinese prompts go out in English",
    description: "Translate Chinese prompts into English before they are sent. Off sends the original unchanged." },
  { id: "instruction", field: "appendLanguageInstruction", label: "Instruction", hint: "Asks for English reasoning, a Chinese answer",
    description: "Append the English-reasoning / Simplified-Chinese-answer instruction to translated prompts only." },
  { id: "output", field: "outputEnabled", label: "Output", hint: "Chinese copy under each answer, display only",
    description: "Translate finished English answers into Chinese for display only. Never added to model context." },
];
export const FIELDS = Object.fromEntries(FEATURES.map(({ id, field }) => [id, field]));
export const LOCKED = "Input is locked OFF by TRANSLATOR_DISABLE=1.";

// A switch's next value for on, off or toggle (the default).
export function modeValue(arg, current) {
  if (!arg || arg === "toggle") return !current;
  if (arg === "on") return true;
  if (arg === "off") return false;
  throw new Error("Use on, off, toggle, or status.");
}
export function featureState(config, field, inputLocked = false) {
  return field === "enabled" && inputLocked ? "LOCKED" : config[field] ? "ON" : "OFF";
}
export function featureSummary(config, inputLocked = false) {
  return `${TOOL}: ${FEATURES.map(({ label, field }) => `${label} ${featureState(config, field, inputLocked)}`).join(" · ")}`;
}
// One short line for a status area: names only the switches that are on, or the
// direction being translated right now.
export function compactStatus(config, { inputLocked = false, translating } = {}) {
  if (translating) return `${TOOL} · ${translating === "output" ? "Output" : "Input"}: translating…`;
  const on = FEATURES.filter(({ field }) => config[field] && !(field === "enabled" && inputLocked)).map(({ label }) => label);
  return `${TOOL} · ${on.length ? on.join(" + ") : "off"}${inputLocked ? " · Input locked" : ""}`;
}
// The dim label over a display-only text drawn in the transcript.
export function displayLabel(direction) {
  return direction === "output" ? `${TOOL} · Output · display only` : `${TOOL} · Input · original · display only`;
}
export function noticeTitle(direction, { reused = false, error = false } = {}) {
  return direction === "output" ? `${TOOL} · Output · display only`
    : `${TOOL} · Input · ${error ? "prompt not sent" : reused ? "reused from history · no model call" : "automatic"}`;
}
