import { isActive, seen, type RequestRow, type RequestSeen } from "../../../contracts/agent.ts";
import type { Turn, TurnKey } from "../../../contracts/alphaino.ts";
import type { KeptAnswer } from "../../../contracts/answer.ts";
import type { RequestKey } from "../../../contracts/mention.ts";

export interface Asked {
  /** The requests of which something is to be said, below the question or below the unfinished answer that one of them left. */
  readonly shown: readonly { readonly request: RequestKey; readonly under: TurnKey }[];
  readonly working: readonly RequestKey[];
  /** What can be done next, where nothing whole answers the question and nothing is at work on it. */
  readonly next: { readonly how: "go-on" | "again"; readonly from: RequestKey } | null;
  /** Why no request is known here: nobody was asked, or another device asked. */
  readonly unasked: "here" | "elsewhere" | null;
}

/** A request counts until the question was asked again after it had ended: then only the newer one says how things stand. */
const counts = (rows: readonly RequestRow[]): readonly RequestRow[] => rows.filter(one => !rows.some(other => other.$.made.n > one.$.last.n));

export function askedOf(question: Turn, answers: readonly Turn[], rows: readonly RequestRow[], kept: ReadonlyMap<RequestKey, KeptAnswer>, session: string | null, device: string): Asked {
  const now = counts(rows).map(row => seen(row, session)).toSorted((a, b) => a.at < b.at ? -1 : 1), whole = answers.some(answer => answer.whole);
  const working = now.filter(({ state }) => isActive(state)).map(({ request }) => request), last = now.at(-1);
  const answerTo = ({ request }: RequestSeen): Turn | undefined => answers.find(answer => answer.request === request);
  const isSettled = (one: RequestSeen): boolean => answerTo(one)?.whole ?? (one.state === "answered" && (kept.get(one.request)?.state ?? "placed") === "placed");
  const text = last && kept.get(last.request), waits = text?.state === "kept", partial = waits && !text.whole || last && answerTo(last)?.whole === false;
  return {
    shown: now.filter(one => !isSettled(one)).map(one => ({ request: one.request, under: answerTo(one)?.turn ?? question.turn })), working,
    next: !last || working.length || whole || waits && text.whole ? null : { how: partial ? "go-on" : "again", from: last.request },
    unasked: rows.length || answers.length ? null : question.$.made.device === device ? "here" : "elsewhere",
  };
}

export interface Exchange { readonly question: Turn; readonly answers: readonly Turn[] }
/** The turns as `inOrder` gives them. An answer whose question is not here stands for itself. */
export function exchangesOf(ordered: readonly Turn[]): readonly Exchange[] {
  const all: { question: Turn; answers: Turn[] }[] = [];
  for (const turn of ordered) {
    const above = all.at(-1);
    if (turn.after && above?.question.turn === turn.after) above.answers.push(turn);
    else all.push({ question: turn, answers: [] });
  }
  return all;
}
