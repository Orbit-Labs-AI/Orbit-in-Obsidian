import type { Found, Happened, HappenedSource } from "../../contracts/activity.ts";
import { runs, transferModule } from "../../contracts/transfer.ts";
import type { AnyCollection, Context, Event, Stamp } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { inOrder } from "./merge.ts";
import { opens, seeing, type Things } from "./things.ts";

const moment = (stamp: Stamp): string | null => { const at = Date.parse(writtenAt(stamp) ?? ""); return Number.isNaN(at) ? null : new Date(at).toISOString(); };
/** The old version kept only the last change, not what it was. So a state is named only by an owner that has no other word for a change, and only while it holds. */
const lastOf = (events: readonly Event<any>[], row: Readonly<Record<string, unknown>>): Event<any> | undefined => {
  const changes = events.filter(one => one.is === "changed");
  return changes.find(one => !one.to && !one.fields) ?? changes.find(one => !one.to) ?? changes.find(one => Object.entries(one.to!).every(([field, values]) => (values as readonly unknown[]).includes(row[field])));
};

/** What was brought over from the old version: when each record was made and when it was last changed there. Everything since then stands in the log. */
export const recordsSource = (context: Context, things: Things): HappenedSource => ({
  read(look, { before, until, record, most }): Found {
    const seen = seeing(look), lines: Happened[] = [], events = Map.groupBy([...things.events.values()].filter(one => things.tells(one)), one => one.of as AnyCollection);
    for (const [of, fits] of events) for (const row of look.all(of)) {
      const { made, last } = row.$, key = String(Object.values(row)[0]), at = moment(made), changed = last.old ? moment(last) : null;
      if (!made.old) continue;
      const tell = (event: Event<any> | undefined, stamp: Stamp, moment: string | null) => {
        if (!event || !moment || until && moment < until) return;
        const author = authorOf(stamp), by = author && (context.workspace.kind === "team" || author.agent || things.isMine(author.person)) ? things.by(author) : null;
        const line = { ...things.thing(seen, of, key, row as never, false), line: `old/${key}/${event.is}`, at: moment };
        if (record && line.item !== record || before && inOrder(before, line) >= 0) return;
        lines.push({
          ...line, by, from: !by ? "away" : things.isMine(by.person) ? "here" : "others", event: event.id, says: event.name,
          times: 1, first: null, concerns: things.concerns(row as never, by), fresh: false,
        });
      };
      tell(fits.find(one => one.is === "created"), made, at);
      if (changed && changed !== at) tell(lastOf(fits, row), last, changed);
    }
    const moved = lines.length && context.isOn(transferModule) ? [...look.all(runs)].flatMap(one => one.began ?? []).sort().at(-1) ?? null : null;
    return { lines: lines.sort(inOrder).slice(0, most), end: lines.length <= most, since: moved };
  },
  opens,
});
