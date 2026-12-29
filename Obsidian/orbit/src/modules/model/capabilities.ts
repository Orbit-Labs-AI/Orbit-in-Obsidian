import type { PiChatModel, PiThinkingLevel } from "../../shared/model/catalogue.ts";

const OPENAI_RESPONSES_MIN_OUTPUT_TOKENS = 16;
const ANTHROPIC_BUDGET_MIN_OUTPUT_TOKENS = 1025;
export const GOOGLE_ANSWER_ROOM = 1_024;
export const GOOGLE_LEAST_THINKING = 512;

export function minEnforcedOutputTokens(
  model: Pick<PiChatModel, "api" | "reasoning" | "supportedThinkingLevels">,
  thinkingLevel?: PiThinkingLevel,
): number {
  if (model.api === "openai-responses") return OPENAI_RESPONSES_MIN_OUTPUT_TOKENS;
  if (thinkingLevel === undefined || thinkingLevel === "off") return 1;
  if (model.api === "google-generative-ai") return GOOGLE_ANSWER_ROOM + GOOGLE_LEAST_THINKING;
  if (model.api === "anthropic-messages" && model.reasoning && !model.supportedThinkingLevels.includes("max")) return ANTHROPIC_BUDGET_MIN_OUTPUT_TOKENS;
  return 1;
}
