import assert from "node:assert/strict";
import { test } from "node:test";
import { modelTitle } from "../../src/shared/model/levels.ts";
import { list } from "../../src/workers/alphaino/catalogue.ts";

test("an answer names its model as the maker writes it, also where only the identifier was kept", { tags: ["agent.answer-in-note"] }, () => {
  for (const [id, name] of [
    ["openrouter/google/gemini-4-neon", "Google: Gemini 4 Neon"], ["deepseek/deepseek-flash", "DeepSeek V4.1 Flash"], ["mistral/ministral-8b-latest", "Ministral 3 8B (latest)"],
    ["google/gemini-4-neon", "Gemini 4 Neon"], ["anthropic/claude-opus-5-6", "Claude Opus 5.6"], ["openai/gpt-6.3-astra", "GPT-6.3 Astra"], ["openai/gpt-4o-2024-08-06", "GPT-4o"], ["anthropic/claude-haiku-4-5-20251001", "Claude Haiku 4.5"],
  ] as const) assert.equal(modelTitle(id), name);
  const bare = (name: string) => name.toLowerCase().replace(/\(.*\)|latest|preview/g, "").replace(/[^a-z0-9.]/g, "");
  const all = list().snapshot.providers.flatMap(({ id, models }) => models.map(model => [`${id}/${model.id}`, model.name] as const)), off = all.filter(([id, name]) => bare(modelTitle(id)) !== bare(name));
  assert.ok(all.length > 50 && off.length <= all.length / 20, JSON.stringify(off));
});
