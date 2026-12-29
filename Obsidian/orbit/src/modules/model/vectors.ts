import type { VectorMaker } from "../../contracts/search.ts";
import { digest } from "../../kernel/index.ts";
import type { OwnDoor } from "./door.ts";
import { askOnce, tokensIn, unusable } from "./once.ts";

interface Habit {
  question(text: string): string;
  passage(text: string): string;
  /** The first so many numbers are enough, because the model was trained to put what matters there. */
  readonly short?: number;
}
const plain: Habit = { question: text => text, passage: text => text };
/** What the makers of these models say about how they want to be asked (library/survey/search.md, opened on 29 December 2026). All others get the plain words. */
const habits: readonly (readonly [RegExp, Habit])[] = [
  [/embeddinggemma/i, { question: text => `task: search result | query: ${text}`, passage: text => `title: none | text: ${text}`, short: 256 }],
  [/qwen3-embedding/i, { question: text => `Instruct: Find the passages in my notes that answer the question\nQuery: ${text}`, passage: text => text, short: 256 }],
  [/(?:^|[/_-])e5-/i, { question: text => `query: ${text}`, passage: text => `passage: ${text}` }],
];
const habitOf = (model: string): Habit => habits.find(([name]) => name.test(model))?.[1] ?? plain;

/** Only the direction of a vector counts, so its largest number may become 127. */
function shorten(values: readonly number[], short = values.length): Int8Array {
  const kept = values.slice(0, short), most = kept.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  if (!(most > 0) || !Number.isFinite(most)) throw unusable();
  return Int8Array.from(kept, value => Math.round(value / most * 127));
}

function vectorsIn(said: unknown, count: number, short: number | undefined): readonly Int8Array[] {
  const rows = (said as { readonly data?: unknown } | null)?.data, all = new Array<Int8Array | undefined>(count).fill(undefined);
  if (!Array.isArray(rows) || rows.length !== count) throw unusable();
  for (const row of rows as readonly ({ readonly index?: unknown; readonly embedding?: unknown } | null)[]) {
    const { index, embedding } = row ?? {};
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= count || all[index]) throw unusable();
    if (!Array.isArray(embedding) || !embedding.length || embedding.length > 4_096 || !embedding.every(value => typeof value === "number" && Number.isFinite(value))) throw unusable();
    all[index] = shorten(embedding, short);
  }
  if (all.some(one => one!.length !== all[0]!.length)) throw unusable();
  return all as readonly Int8Array[];
}

export const vectorMaker = (door: () => OwnDoor): VectorMaker => ({
  fingerprint({ model, destination }) {
    const { question, passage, short = 0 } = habitOf(model);
    return digest(JSON.stringify([1, destination, model, question(""), passage(""), short]));
  },
  make: (texts, of, asking) => askOnce(door(), "vectors", asking, model => {
    const habit = habitOf(model);
    return { api: "openai-embeddings", body: { model, input: texts.map(of === "question" ? habit.question : habit.passage), encoding_format: "float" } };
  }, (said, model) => ({ value: vectorsIn(said, texts.length, habitOf(model).short), tokens: tokensIn((said as { readonly usage?: unknown } | null)?.usage) })),
});
