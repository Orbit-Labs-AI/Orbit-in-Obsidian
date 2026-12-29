import { tagText } from "./names.ts";

const HAN = /^\p{Script=Han}/u;
const OTHER_SIGN = /[^\p{L}\p{M}\p{N}\s/_-]/u;
const SEGMENTS = new Intl.Segmenter("zh", { granularity: "word" });

const wordsOf = (text: string): string[] =>
  text.normalize("NFKC").toLowerCase().match(/\p{Script=Han}+|\p{N}+(?:\.\p{N}+)*|(?:(?!\p{Script=Han})\p{L}\p{M}*)+/gu) ?? [];

function holds(run: string | undefined, word: string, edge: { readonly first: boolean; readonly last: boolean }): boolean {
  if (run === undefined || !HAN.test(word) || run === word) return run === word;
  const edges = new Set([run.length, ...[...SEGMENTS.segment(run)].map(part => part.index)]);
  for (let at = run.indexOf(word); at >= 0; at = run.indexOf(word, at + 1)) {
    const end = at + word.length;
    if (edges.has(at) && edges.has(end) && (edge.first || at === 0) && (edge.last || end === run.length)) return true;
  }
  return false;
}

function says(text: string, tag: string): boolean {
  const clean = tagText(tag);
  const words = wordsOf(text), wanted = wordsOf(clean), whole = wanted.join("");
  if (!whole || OTHER_SIGN.test(clean)) return false;
  return words.some((_, at) => {
    if (wanted.every((word, i) => holds(words[at + i], word, { first: i === 0, last: i === wanted.length - 1 }))) return true;
    for (let i = at, joined = ""; i < words.length && joined.length < whole.length; i++) {
      joined += words[i]!;
      if (joined === whole) return true;
    }
    return false;
  });
}

export function isSaid(tag: string, note: { readonly path: string; readonly types: readonly string[]; readonly agents: readonly string[] }): boolean {
  const parts = note.path.split(/[/\\]/), title = (parts.pop() ?? "").replace(/\.md$/i, "");
  return says(title, tag) || says(parts.join("/"), tag) || [...note.types, ...note.agents].some(value => says(value, tag));
}
