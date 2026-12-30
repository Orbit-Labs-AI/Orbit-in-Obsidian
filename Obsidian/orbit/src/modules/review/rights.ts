import {
  reviewActions, reviewLimits, reviewRights, reviewRound, roundAuthors, reviews, type Enough, type Review, type ReviewAction, type ReviewDecision, type ReviewEvaluation, type ReviewRequest, type ReviewRole, type ReviewRule, type ReviewSeat, type ReviewTeam,
} from "../../contracts/review.ts";
import type { By, Day, Look } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import type { Who } from "../../shared/held.ts";

/** What of a record holds: whoever is named, resolved to the person he is here, and only the decisions that he made himself. */
export interface Held {
  readonly requests: readonly ReviewRequest[]; readonly decisions: readonly ReviewDecision[]; readonly asked: readonly string[];
  /** Of two records, made before two devices had met, the stricter rule and the earlier day. */
  readonly enough: Enough; readonly due: Day | null;
  readonly seats: readonly ReviewSeat[]; readonly rule: ReviewRule;
  /** Decisions in the record that nobody may rely on: written by an agent, or under somebody else's name. */
  readonly void: readonly ReviewDecision[];
  readonly authors?: readonly string[];
}

const newest = <T extends { readonly at: string }>(all: readonly T[]): T | null => all.reduce<T | null>((last, one) => !last || one.at > last.at ? one : last, null);

export function heldOf(rows: readonly Review[], look: Pick<Look, "wrote">, who: Who, solo: boolean): Held {
  const requests = new Map<string, ReviewRequest>(), origins = new Map<string, string>(), decisions = new Map<string, ReviewDecision>(), empty = new Map<string, ReviewDecision>(), asked = new Set<string>();
  const seenIds = new Set<string>();
  for (const row of rows) {
    for (const one of row.requests) {
      const stamp = look.wrote(reviews, row.review, "requests", one.id), author = authorOf(stamp);
      if (!solo && stamp?.old && one.by === "" && (one.kind === "submit" || one.kind === "revise")) {
        requests.set(one.id, one);
        origins.set(one.id, row.review);
        continue;
      }
      const person = stamp && who(one.by, stamp);
      const valid = solo || person !== null && (Boolean(stamp?.old) || author !== null && who(author.person, stamp!) === person);
      if (valid) {
        requests.set(one.id, solo ? one : { ...one, by: person! });
        origins.set(one.id, row.review);
      }
    }
    for (const one of row.decisions) {
      const stamp = look.wrote(reviews, row.review, "decisions", one.id), author = authorOf(stamp);
      const person = stamp && who(one.by, stamp), his = !author?.agent && (solo || person !== null && (Boolean(stamp?.old) || author !== null && who(author.person, stamp!) === person));
      const key = solo ? one.id : `${person ?? ""}\0${one.id}`;
      if (his) { decisions.set(key, solo ? one : { ...one, by: person! }); seenIds.add(one.id); } else empty.set(one.id, one);
    }
    for (const one of row.asked) { const stamp = look.wrote(reviews, row.review, "asked", one), person = stamp && who(one, stamp); if (person) asked.add(person); }
  }
  const enough = rows.some(row => row.enough === "every" || row.$?.open?.some(o => o.is === "other-value" && o.field === "enough" && o.value === "every")) ? "every" : "one";
  const due = rows.flatMap(row => [...row.due ? [row.due] : [], ...row.$?.open?.flatMap(one =>
    one.is === "other-value" && one.field === "due" && typeof one.value === "string" ? [one.value as Day] : []) ?? []]).toSorted()[0] ?? null;
  const seatMap = new Map<string, ReviewSeat>();
  for (const row of rows) for (const seat of row.seats ?? []) seatMap.set(`${seat.id}\0${JSON.stringify(seat)}`, seat);
  const seats = [...seatMap.values()].slice(0, reviewLimits.seats);
  const rule: ReviewRule = seats.length ? "seats-v1" : enough === "every" ? "flat-every" : rows.some(row => row.rule === "flat-one" || row.rule === "seats-v1") ? "flat-one" : "legacy-single-verdict";
  const round = reviewRound({ requests: [...requests.values()], decisions: [...decisions.values()] });
  const authorSet = new Set<string>(), recent = newest([...requests.values()].filter(one => one.round === round && one.kind !== "give-back" && one.by));
  if (recent) authorSet.add(recent.by);
  const byRecord = new Map<string, Set<string>>();
  for (const one of requests.values()) {
    const source = origins.get(one.id);
    if (source === undefined || one.round !== round || one.kind === "give-back" || !one.by) continue;
    const names = byRecord.get(source) ?? new Set<string>();
    names.add(one.by); byRecord.set(source, names);
  }
  for (const names of byRecord.values()) if (names.size > 1) for (const one of names) authorSet.add(one);
  return { requests: [...requests.values()], decisions: [...decisions.values()], asked: [...asked], enough, due, seats, rule, authors: [...authorSet], void: [...empty.values()].filter(one => !seenIds.has(one.id)) };
}

/** Whoever began the present round. A person giving a review back begins none. */
export function askerOf(held: Pick<Held, "requests" | "decisions">): ReviewRequest | null {
  const round = Math.max(1, ...held.requests.map(one => one.round), ...held.decisions.map(one => one.round));
  return newest(held.requests.filter(one => one.round === round && one.kind !== "give-back"));
}
export const teamOf = (held: Held, left?: (person: string) => boolean, qualified?: (seat: ReviewSeat) => readonly string[]): ReviewTeam => {
  const author = askerOf(held)?.by || null, authors = held.authors ?? roundAuthors(held.requests, reviewRound(held));
  return { asked: held.asked, enough: held.enough, asker: author, author, ...authors.length > 0 && { authors }, ...left && { left }, ...qualified && { qualified } };
}
export function recordQualified(held: Held, actor: string): (seat: ReviewSeat) => readonly string[] {
  const round = reviewRound(held), authors = new Set(held.authors ?? roundAuthors(held.requests, round)), known = new Set<string>();
  for (const one of held.decisions) if (one.round === round && !authors.has(one.by)) known.add(one.by);
  for (const one of held.requests) if (one.round === round && one.kind === "give-back" && !authors.has(one.by)) known.add(one.by);
  const candidate = authors.has(actor) ? null : actor;
  return seat => [...new Set([...seat.people, ...known, ...candidate !== null && (seat.group !== undefined || seat.maintainers === true) ? [candidate] : []])];
}

export interface Actor extends Pick<By, "agent"> {
  readonly person: string; readonly solo: boolean; readonly maintains: boolean;
  /** Whether he may change the note itself; access says it. */
  readonly writes: boolean;
}
/** Which steps somebody may take now, from the table `reviewRights` and from what he has answered already. */
export function mayDo(actor: Actor, review: (Pick<ReviewEvaluation, "state" | "people"> & Partial<Pick<ReviewEvaluation, "approvedVersion" | "seats" | "turn" | "authors">>) | null, asker: string | null): readonly ReviewAction[] {
  const state = !review || review.state === "withdrawn" ? "none" : review.state, own = review?.people.find(one => one.person === actor.person);
  const seated = (review?.seats?.length ?? 0) > 0, authors = new Set(review?.authors ?? []);
  if (!review?.authors && asker !== null) authors.add(asker);
  const roles = new Set<ReviewRole>(actor.solo ? ["asker", "reviewer", "writer", "maintainer"] : []);
  if (asker === actor.person || authors.has(actor.person)) roles.add("asker");
  if (own && own.is !== "left" && state !== "none") roles.add("reviewer");
  if (actor.writes) roles.add("writer");
  if (actor.maintains) roles.add("maintainer");
  const answered = own !== undefined && own.decision !== null;
  return reviewActions.filter(action => {
    const right: { readonly from: readonly string[]; readonly roles: readonly ReviewRole[]; readonly running?: readonly ReviewRole[]; readonly agent: string } = reviewRights[action];
    const needed = right.running && (state === "waiting" || state === "revised") ? right.running : right.roles;
    if (actor.agent && right.agent === "never" || !right.from.includes(state) || !needed.some(role => roles.has(role))) return false;
    if (!actor.solo && (action === "approve" || action === "send-back") && authors.has(actor.person)) return false;
    if (seated && !actor.solo && action === "approve") return (state === "waiting" || state === "revised" || state === "changed") && (review?.turn ?? []).includes(actor.person);
    if (seated && !actor.solo && action === "send-back") return state === "waiting" || state === "revised" || state === "changed";
    if (action === "approve") return actor.solo ? state !== "approved" || review?.approvedVersion === null : own?.is !== "approved" || !own.decision?.version;
    if (action === "give-back") return !actor.solo && !answered;
    return action !== "update" || !actor.solo;
  });
}
