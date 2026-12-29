export type Widths = {
  readonly pages: readonly number[];
  /** All that opens beside the notes, with its words and with pictures alone. */
  readonly beside: { readonly words: number; readonly icons: number };
  readonly more: number;
  /** Number of the present page; -1 where it is none of them. */
  readonly here: number;
  /** More holds something even when every page has room. */
  readonly always: boolean;
  readonly room: number;
};
/** Which pages stand there, by their number, and how the rest does. "menu": not even the present page has room beside the others, so all is in one menu under its name. */
export type Standing = { readonly pages: readonly number[]; readonly beside: "words" | "icons"; readonly more: boolean } | "menu";

export function fits({ pages, beside, more, room }: Widths, now: Exclude<Standing, "menu">): boolean {
  return now.pages.reduce((sum, at) => sum + pages[at]!, beside[now.beside] + (now.more ? more : 0)) <= room;
}

/** First what stands beside gives up its words, then the last pages go into More. */
export function standing(widths: Widths): Standing {
  const { pages, here, always } = widths, all = pages.map((_, at) => at);
  for (const beside of ["words", "icons"] as const) if (fits(widths, { pages: all, beside, more: always })) return { pages: all, beside, more: always };
  let now: Exclude<Standing, "menu"> = { pages: here < 0 ? [] : [here], beside: "icons", more: true };
  if (!fits(widths, now)) return "menu";
  for (const at of all) {
    if (at === here) continue;
    const next = { ...now, pages: [...now.pages, at].sort((a, b) => a - b) };
    if (!fits(widths, next)) break;
    now = next;
  }
  return now;
}
