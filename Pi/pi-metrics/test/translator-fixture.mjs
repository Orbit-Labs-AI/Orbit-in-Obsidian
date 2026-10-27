import { TRANSLATOR_USAGE_ENTRY } from "../translator.ts";

export const translatorReceipt = (overrides = {}) => ({
  version: 1, requestId: "synthetic-attempt-1", provider: "fixture", model: "translator-model",
  usage: { input: 100, output: 40, cacheRead: 10, cacheWrite: 5, totalTokens: 155, reasoning: 15, cacheWrite1h: 2,
    cost: { input: .001, output: .002, cacheRead: .0005, cacheWrite: .0005, total: .004 } },
  status: "translated", direction: "input", nativeAccounting: false, ...overrides,
});
export const translatorEntry = data => ({ type: "custom", customType: TRANSLATOR_USAGE_ENTRY, data });
