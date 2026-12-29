import type { openNew } from "../../../contracts/alphaino.ts";
import { memoryLimits, plainWords, type checkForget, type createEntry, type EntryShown, type Memory, type MemoryKey } from "../../../contracts/memory.ts";
import type { Key, Language, Of } from "../../../kernel/index.ts";
import { localDay } from "../../../shared/day.ts";
import { sliceSafe } from "../../../shared/passage/rules.ts";

export function fromSelection(at: string, title: string, words: string): Of<typeof createEntry.input> {
  const short = plainWords(words);
  return {
    text: sliceSafe(short, 0, memoryLimits.words),
    ...(words.length > memoryLimits.words && { details: words }),
    sources: [{ at, title: sliceSafe(title, 0, memoryLimits.title), words: sliceSafe(words, 0, memoryLimits.quote) }],
  };
}

export const inItem = (row: Memory, item: Key): boolean => item.startsWith("project:")
  ? row.about.includes(item) : row.sources.some(one => one.at === item);

export function recentlyRemembered(row: Memory, me: string, run?: string): boolean {
  const { by } = row.$.made;
  return row.$.private && by?.person === me && !!by.agent && (!run || by.agent.session === run);
}

export function sumUp(subject: string, entries: readonly MemoryKey[], language: Language): Of<typeof openNew.input> {
  return {
    words: language === "zh"
      ? `请总结「${subject}」：已经决定了什么？还有哪些问题？谁负责什么？请逐条列出作为依据的记忆。`
      : `Summarize “${subject}”. What was settled? What is still open? Who is responsible for what? List the memories used as sources for each point.`,
    about: entries.map(item => ({ on: { to: "item", item }, seen: null, words: null, why: "chosen" })),
  };
}

type Going = Of<typeof checkForget.output>["goes"];
export function batches(goes: Going) {
  return [false, true].flatMap(shared => {
    const scope = goes.filter(one => one.shared === shared);
    return scope.length ? [{ shared, entries: scope.map(one => one.entry), expect: scope.map(one => one.revision) }] : [];
  });
}

export function timeline(rows: readonly EntryShown[]) {
  return rows.flatMap(row => {
    const start = row.since ?? (row.at && localDay(row.at));
    return [...start ? [{ row, month: start.slice(0, 7), day: start, ended: false }] : [],
      ...row.until ? [{ row, month: row.until.slice(0, 7), day: row.until, ended: true }] : []];
  }).sort((a, b) => b.day.localeCompare(a.day));
}
