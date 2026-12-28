export type Language = "zh" | "en";

/** The same sentence in both languages. A bare string is not Words, so text without a translation does not compile. */
export type Words = readonly [zh: string, en: string];

export const inLanguage = (words: Words, language: Language): string => words[language === "zh" ? 0 : 1];

/** Data that reads the same in every language: a title, a name, a path. */
export const asWritten = (text: string): Words => [text, text];

/** A number with its noun: `counted(3, "项任务", "task", "tasks")` reads 3 项任务 and 3 tasks. */
export const counted = (count: number, zh: string, one: string, many: string): Words => [`${count} ${zh}`, `${count} ${count === 1 ? one : many}`];

/** Puts values into the {places} of a sentence, in both languages at once. */
export function fill(words: Words, values: Readonly<Record<string, string | number | Words>>): Words {
  const put = (text: string, at: 0 | 1) => text.replace(/\{(\w+)\}/g, (place, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No value for ${place} in "${text}"`);
    return typeof value === "object" ? value[at] : String(value);
  });
  return [put(words[0], 0), put(words[1], 1)];
}
