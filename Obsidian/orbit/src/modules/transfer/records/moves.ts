import type { RecordHost } from "../../../contracts/old-records.ts";
import { plain, timeOf } from "../../../shared/old.ts";

export const oldDocuments = /^(?:Collaboration|Agent\/collaboration)\/(?:log\/)?documents\/.+\.json$/;
export interface EarlierMove {
  readonly from: string;
  readonly to: string | null;
  readonly at: string;
  readonly event: "moved" | "deleted" | "restored";
  readonly id: string;
  readonly by: string;
  readonly doc: string;
}
const note = (path: unknown): path is string => typeof path === "string" && /\.md$/i.test(path) &&
  !path.includes("\\") && !path.split("/").some(part => !part || part.startsWith("."));

export function earlierMove(text: string): EarlierMove | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!plain(raw) || raw.schema !== 1 || typeof raw.id !== "string" || !raw.id || !note(raw.path) ||
    typeof raw.at !== "string" || !Number.isFinite(timeOf(raw.at)) || typeof raw.by !== "string" ||
    typeof raw.documentId !== "string" || raw.event !== "deleted" && raw.event !== "restored" && raw.event !== "moved" ||
    (raw.event === "moved" ? !note(raw.to) || raw.to === raw.path : raw.to !== "")) return null;
  return { id: raw.id, event: raw.event, from: raw.path, to: raw.event === "moved" ? String(raw.to) : null,
    at: raw.at, by: raw.by, doc: raw.documentId };
}

export function trackMoves(source: Pick<RecordHost, "paths" | "read">) {
  const events = new Map<string, EarlierMove[]>();
  return {
    async *paths() {
      for await (const path of source.paths()) {
        if (oldDocuments.test(path)) {
          const text = await source.read(path), event = text && earlierMove(text);
          if (event) {
            const history = events.get(event.from) ?? [];
            history.push(event);
            events.set(event.from, history);
          }
        }
        yield path;
      }
      for (const history of events.values()) history.sort((a, b) => timeOf(a.at) - timeOf(b.at));
    },
    moved(path: string, at: string) {
      let next = path, after = at ? timeOf(at) : -Infinity, doc = "";
      const seen = new Set<string>();
      while (!seen.has(next)) {
        seen.add(next);
        const history = events.get(next) ?? [];
        const steps = history.filter(event => timeOf(event.at) >= after && (!doc || event.doc === doc));
        const first = steps[0];
        if (!first || first.event === "restored") return next === path ? null : next;
        if (!first.to || steps[1]?.at === first.at) return null;
        doc = first.doc;
        after = timeOf(first.at);
        next = first.to;
      }
      return null;
    },
  };
}
