import { isActive, requestsOn, type RequestSeen } from "../../contracts/agent.ts";
import { answers, type KeptAnswer } from "../../contracts/answer.ts";
import type { FileKey } from "../../contracts/document.ts";
import { putAway, type RequestKey } from "../../contracts/mention.ts";
import type { Stop, Watch } from "../../kernel/index.ts";
import type { Place } from "../../shared/markdown/place.ts";

export interface Left { readonly isActive: boolean; readonly failed: boolean; readonly passage: string | null; readonly place: Place | null }
export type AllLeft = ReadonlyMap<RequestKey, Left>;

const isOpen = ({ state }: RequestSeen, answer: KeptAnswer | undefined): boolean =>
  isActive(state) || (answer ? answer.state === "kept" || answer.state === "writing" || answer.state === "undoing" : state === "failed");
const passageOf = (to?: KeptAnswer["to"]): string | null => to?.how === "below" || to?.how === "instead" ? to.was : null;
const placeOf = (to?: KeptAnswer["to"]): Place | null => to?.how === "below" || to?.how === "instead" ? to.place as Place : null;

/** The requests from this note that are at work, or ended without an answer in its place and weren't put away, wherever their question stands now; and those of which nothing is left, because the person stopped them or took the answer back. */
export function leftOn(stay: Watch, files: readonly FileKey[], show: (left: AllLeft, back: ReadonlySet<RequestKey>) => void): Stop {
  const found = new Map<FileKey, readonly RequestSeen[]>();
  let became = new Map<RequestKey, KeptAnswer>(), away = new Set<RequestKey>();
  const isBack = ({ request, state }: RequestSeen): boolean => { const answer = became.get(request); return answer ? answer.state === "undone" || answer.state === "dropped" : state === "stopped"; };
  const tell = (): void => show(new Map([...found.values()].flat().toSorted((a, b) => a.at < b.at ? -1 : 1).flatMap(row => {
    const answer = became.get(row.request);
    return isOpen(row, answer) && !away.has(row.request) ? [[row.request, { isActive: isActive(row.state), failed: row.state === "failed" && !answer && row.why !== "unclear", passage: passageOf(answer?.to), place: placeOf(answer?.to) }] as const] : [];
  })), new Set([...found.values()].flat().filter(isBack).map(({ request }) => request)));
  const stops = [
    stay.live(answers, {}, rows => { became = new Map(rows.map(row => [row.request, row])); tell(); }),
    stay.live(putAway, {}, rows => { away = new Set(rows.map(({ request }) => request)); tell(); }),
    ...files.map(file => requestsOn(stay, file, rows => { found.set(file, rows); tell(); })),
  ];
  return () => { for (const stop of stops) stop(); };
}
