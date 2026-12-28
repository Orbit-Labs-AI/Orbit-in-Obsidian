/** Lengths in letters. */
export type Part = { readonly need: number; readonly least: number };
export type Shares = { readonly title: number; readonly facts: readonly number[] };

/** What of a title can still be read, and how much room the facts keep beside it. */
export const TITLE_LEAST = 16, REST_LEAST = 16;
/** What a title likes to have at least, and still leaves something of the others in sight. */
export const goodTitle = (room: number) => Math.min(26, Math.max(TITLE_LEAST, room * 0.45));
/** Most that the sticky title may take in this room without hiding the facts. */
export const titleCap = (room: number, sum: number) => room > 0 && sum > 0 ? Math.max(TITLE_LEAST, room - Math.min(sum, REST_LEAST)) : Infinity;

/**
 * How title and columns share a place. With room enough every column has what it needs and the title the rest. With less, all of them give way
 * alike, down to what can still be read. Only when that is not enough either does the table scroll sideways, and then nothing has to be narrow.
 * Once a person has set a width himself, nothing gives way any more: `fixed`, with the width that he left the title, capped so facts stay visible.
 */
export function shares(facts: readonly Part[], room: number, { fixed = false, title = 0 }: { readonly fixed?: boolean; readonly title?: number } = {}): Shares {
  const needs = facts.map(fact => fact.need), sum = needs.reduce((all, need) => all + need, 0);
  const good = Math.min(title || goodTitle(room), titleCap(room, sum));
  if (room - sum >= good) return { title: room - sum, facts: needs };
  const least = fixed ? good : Math.min(TITLE_LEAST, good), give = good - least + facts.reduce((all, fact) => all + fact.need - fact.least, 0), lack = good + sum - room;
  if (lack > give) return { title: good, facts: needs };
  const part = lack / give, shared = facts.map(fact => fact.need - part * (fact.need - fact.least));
  return { title: room - shared.reduce((all, width) => all + width, 0), facts: shared };
}
