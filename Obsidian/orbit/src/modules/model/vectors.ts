import type { VectorMaker } from "../../contracts/search.ts";
import type { LocalEmbeddings } from "../../contracts/services.ts";
import { localId } from "./local.ts";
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
const gemini: Habit = { question: text => `task: search result | query: ${text}`, passage: text => `title: none | text: ${text}` };
const habits: readonly (readonly [RegExp, Habit])[] = [
  [/gemini-embedding-2$/i, gemini],
  [/embeddinggemma/i, { ...gemini, short: 256 }],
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

export const vectorMaker = (door: () => OwnDoor, local?: () => LocalEmbeddings | undefined): VectorMaker => ({
  fingerprint({ model, destination }) {
    const { question, passage, short = 0 } = habitOf(model);
    return digest(JSON.stringify([1, destination, model, question(""), passage(""), short]));
  },
  async make(texts, of, asking) {
    const prepared = (model: string) => {
      const habit = habitOf(model);
      return texts.map(of === "question" ? habit.question : habit.passage);
    };
    if (asking.seal.startsWith("local:")) {
      const here = local?.();
      if (!here) throw unusable();
      const rows = await here.embed(asking.seal.slice(6), prepared(localId), { signal: asking.signal, leaves: () => !!local?.() && asking.leaves() });
      if (rows.length !== texts.length) throw unusable();
      return rows.map(row => shorten(row, habitOf(localId).short));
    }
    return askOnce(door(), "vectors", asking, (model, api) => {
      const input = prepared(model);
      if (api === "google-embeddings") {
        return { requests: input.map(text => ({ model: "models/" + model, content: { parts: [{ text }] }, outputDimensionality: 768 })) };
      }
      return { model, input, encoding_format: "float" };
    }, (said, model, api) => {
      if (api === "google-embeddings") {
        const batch = said as { embeddings?: { values?: unknown }[]; usageMetadata?: unknown } | null;
        if (!Array.isArray(batch?.embeddings)) throw unusable();
        const data = batch.embeddings.map((one, index) => ({ index, embedding: one?.values }));
        return { value: vectorsIn({ data }, texts.length, undefined), tokens: tokensIn(batch.usageMetadata) };
      }
      return { value: vectorsIn(said, texts.length, habitOf(model).short), tokens: tokensIn((said as { readonly usage?: unknown } | null)?.usage) };
    });
  },
});
