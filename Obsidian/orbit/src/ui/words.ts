export type Language = "zh" | "en";

/** The same sentence in both languages. A bare string is not Words, so text without a translation does not compile. */
export type Words = readonly [zh: string, en: string];

type Space = " " | "\t" | "\n" | "\r";
type Trim<S extends string> = S extends `${Space}${infer Rest}` ? Trim<Rest> : S extends `${infer Rest}${Space}` ? Trim<Rest> : S;
export type NonBlank<S extends string> = string extends S ? S : Trim<S> extends "" ? never : S;
export type NonEmptyWords<W> = W extends readonly [infer Zh extends string, infer En extends string]
  ? readonly [NonBlank<Zh>, NonBlank<En>]
  : W;

export function assertWords(words: Words, where: string): Words {
  if (!Array.isArray(words) || words.length !== 2 || typeof words[0] !== "string" || typeof words[1] !== "string" || !words[0].trim() || !words[1].trim()) {
    throw new Error(`${where}: words must not be empty in either language`);
  }
  return words;
}

export const inLanguage = (words: Words, language: Language): string => words[language === "zh" ? 0 : 1];

/** The words of the kernel as those of the interface. */
export const pair = ({ zh, en }: { readonly zh: string; readonly en: string }): Words => [zh, en];
/** Data that reads the same in every language: a title, a name, a path. */
export const asWritten = (text: string): Words => [text, text];

/** A number with its noun: `counted(3, "项任务", "task", "tasks")` reads 3 项任务 and 3 tasks. */
export const counted = (count: number, zh: string, one: string, many: string): Words => [`${count} ${zh}`, `${count} ${count === 1 ? one : many}`];

/** Puts values into the {places} of a sentence, in both languages at once. A value that reads differently in each, such as several names, brings both. */
export function fill(words: Words, values: Readonly<Record<string, string | number | Words | { readonly zh: string; readonly en: string }>>): Words {
  const put = (text: string, at: 0 | 1) => text.replace(/\{(\w+)\}/g, (place, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No value for ${place} in "${text}"`);
    return typeof value !== "object" ? String(value) : "zh" in value ? value[at ? "en" : "zh"] : value[at];
  });
  return [put(words[0], 0), put(words[1], 1)];
}
