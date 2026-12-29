import type { RecordHost } from "../../../contracts/old-records.ts";
import { timeOf } from "../../../shared/old.ts";
import { earlierMove, oldDocuments, type EarlierMove } from "../../../shared/old-documents.ts";

export function trackMoves(source: Pick<RecordHost, "paths" | "read">) {
  const events = new Map<string, EarlierMove[]>(), recorded = new Set<string>();
  return {
    async *paths() {
      for await (const path of source.paths()) {
        if (oldDocuments.test(path)) {
          const text = await source.read(path), event = text && earlierMove(text);
          const signature = event && JSON.stringify(event);
          if (event && signature && !recorded.has(signature)) {
            recorded.add(signature);
            const history = events.get(event.from) ?? [];
            history.push(event);
            events.set(event.from, history);
          }
        }
        yield path;
      }
      for (const history of events.values()) history.sort((a, b) => timeOf(a.at) - timeOf(b.at));
    },
    hasMoves: (path: string) => events.has(path),
    moved(path: string, at: string, stillHere = false) {
      let next = path, after = at ? timeOf(at) : -Infinity;
      let doc: string | undefined;
      const last = events.get(path)?.at(-1);
      if (!stillHere && last) after = Math.min(after, timeOf(last.at));
      const seen = new Set<string>();
      while (!seen.has(next)) {
        seen.add(next);
        const history = events.get(next) ?? [];
        const steps = history.filter(event => timeOf(event.at) >= after && (doc === undefined || event.doc === doc));
        const first = steps[0];
        if (!first || first.event === "restored") return next === path ? null : next;
        if (!first.to || (steps[1] && timeOf(steps[1].at) === timeOf(first.at))) return null;
        doc = first.doc;
        after = timeOf(first.at);
        next = first.to;
      }
      return null;
    },
  };
}
