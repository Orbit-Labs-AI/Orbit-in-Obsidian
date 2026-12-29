import type { Found, HappenedSource } from "../../contracts/activity.ts";
import { runs, transferModule } from "../../contracts/transfer.ts";
import type { AnyCollection, Context, Event, Stamp } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { inOrder } from "./merge.ts";
import { opens, rowOf, seeing, type Row, type Things } from "./things.ts";

interface Told { readonly of: AnyCollection; readonly key: string; readonly row: Row; readonly event: Event; readonly stamp: Stamp; readonly at: string; readonly line: string }

const moment = (stamp: Stamp): string | null => { const at = Date.parse(writtenAt(stamp) ?? ""); return Number.isNaN(at) ? null : new Date(at).toISOString(); };
/** The old version kept only the last change, not what it was. So a state is named only by an owner that has no other word for a change, and only while it holds. */
const lastOf = (events: readonly Event[], row: Row): Event | undefined => {
  const changes = events.filter(one => one.is === "changed");
  return changes.find(one => !one.to && !one.fields) ?? changes.find(one => !one.to) ?? changes.find(one => Object.entries(one.to!).every(([field, values]) => (values as readonly unknown[]).includes(row[field])));
};

/** What was brought over from the old version: when each record was made and when it was last changed there. Everything since then stands in the log. */
export const recordsSource = (context: Context, things: Things): HappenedSource => ({
  read(look, { before, until, record, most }): Found {
    const moved = context.isOn(transferModule) ? [...look.all(runs)].flatMap(one => one.began ?? []).sort().at(-1) : undefined;
    if (!moved) return { lines: [], end: true, since: null };
    const seen = seeing(look), told: Told[] = [], events = Map.groupBy([...things.events.values()].filter(one => things.tells(one) && one.of.oldRights), one => one.of as AnyCollection);
    for (const [of, fits] of events) for (const one of look.all(of)) {
      const row = rowOf(one);
      if (!row) continue;
      const { made, last } = row.$, key = String(Object.values(row)[0]);
      if (!made.old || record && key !== record && row["thread"] !== record) continue;
      const began = moment(made), changed = last.old ? moment(last) : null;
      const add = (event: Event | undefined, stamp: Stamp, at: string | null) => {
        const line = event && `old/${key}/${event.is}`;
        if (line && at && !(until && at < until) && !(before && inOrder(before, { at, line }) >= 0)) told.push({ of, key, row, event, stamp, at, line });
      };
      add(fits.find(one => one.is === "created"), made, began);
      if (changed && changed !== began) add(lastOf(fits, row), last, changed);
    }
    return {
      lines: told.sort(inOrder).slice(0, most).map(({ of, key, row, event, stamp, at, line }) => {
        const author = authorOf(stamp), by = author && (context.workspace.kind === "team" || author.agent || things.isMine(author.person)) ? things.by(author) : null;
        return {
          ...things.thing(seen, of, key, row, false), line, at, by, from: !by ? "away" : things.isMine(by.person) ? "here" : "others", event: event.id, says: event.name,
          times: 1, first: null, concerns: things.concerns(seen, of, row, by), fresh: false,
        };
      }),
      end: told.length <= most, since: moved,
    };
  },
  opens,
});
