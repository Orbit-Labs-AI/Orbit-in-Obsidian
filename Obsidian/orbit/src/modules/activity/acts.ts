import type { Found, Happened, HappenedSource } from "../../contracts/activity.ts";
import { comments, threads } from "../../contracts/comment.ts";
import type { Act, Change, Event, Eye } from "../../kernel/index.ts";
import { opens, seeing, type Things } from "./things.ts";

const STEP = 100, STEPS = 5;
/** Where several events fit one change, the state that was reached says more than the field that was changed, and that more than that something was. */
const best = (fits: readonly Event[]): Event => fits.reduce((first, one) => Number(Boolean(one.to)) * 2 + Number(Boolean(one.fields)) > Number(Boolean(first.to)) * 2 + Number(Boolean(first.fields)) ? one : first);
/** Only the order by hand, or what else its owner calls quiet. */
const quiet = ({ of }: Event, change: Change): boolean => !change.made && Object.keys(change.set).every(path => (of.quiet as readonly string[] | undefined)?.includes(path.split("/", 1)[0]!));

/** What the acts of the log say, by the events that their modules have declared. */
export const actsSource = (things: Things, device: string): HappenedSource => {
  const lineOf = async (look: Eye, { act, by, fresh }: { readonly act: Act; readonly by: Happened["by"]; readonly fresh: boolean }, change: Change, event: Event, at: number): Promise<Happened> => {
    const seen = seeing(look), now = seen.get(event.of, change.id), row = now ?? await look.asOf(event.of, change.id as never, event.is === "deleted" ? change.seen.at(-1) ?? act.act : act.act) as typeof now;
    const here = by !== null && act.device === device;
    return {
      ...things.thing(seen, event.of, change.id, row, !now), line: `${act.act}/${String(at).padStart(5, "0")}`, at: act.at, by, from: here ? "here" : by && things.isMine(by.person) ? "mine" : "others",
      event: event.id, says: event.name, times: 1, first: null, concerns: things.concerns(seen, event.of, row, by), fresh: fresh && !(here && !by.agent),
    };
  };
  return {
    async read(look, { before, until, record, visit, most }): Promise<Found> {
      const of = record && (record.startsWith("thread:") ? [record, ...[...look.all(comments)].filter(one => one.thread === record).map(one => one.comment)] : [record]);
      const lines: Happened[] = [];
      let place = before && `${before.at}/${before.line}`, since: string | null = null;
      for (let step = 0; step < STEPS; step++) {
        const past = await look.past({ most: STEP, ...place && { before: place }, ...until && { until }, ...of && { records: of }, ...visit && { arrived: visit.arrived } });
        since = past.since;
        for (const one of past.acts) {
          const { act } = one, by = things.by(one.stamp), told = new Map<Change, Event[]>();
          for (const { event, change } of one.happened) if (!change.old && things.tells(event) && !quiet(event, change)) told.set(change, [...told.get(change) ?? [], event]);
          // Whoever looked while there was nothing yet has seen nothing of all this.
          const fresh = one.fresh || visit?.arrived === "";
          for (const [change, fits] of [...told].reverse()) lines.push(await lineOf(look, { act, by, fresh }, change, best(fits), act.do.indexOf(change)));
        }
        place = past.next;
        if (!place || lines.length >= most) break;
      }
      const last = place?.lastIndexOf("/") ?? -1;
      return { lines, end: !place, since, ...place && { reached: { at: place.slice(0, last), line: place.slice(last + 1) } } };
    },
    opens,
  };
};
