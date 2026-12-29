import {
  reviewActions, reviewRights, reviews, type reviewTexts, type Enough, type Review, type ReviewAction, type ReviewDecision, type ReviewEvaluation, type ReviewRequest, type ReviewRole, type ReviewTeam,
} from "../../contracts/review.ts";
import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { same, type By, type Day, type Look } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { madeBy, type Who } from "../../shared/held.ts";

export const mayChangeReviewText: MayChange<typeof reviewTexts> = (change, by) => recordAccess(
  !by.agent && (change.is === "create" || by.restores && change.is !== "change" && madeBy(change.before.$.made, by))
);

export const mayChangeReview: MayChange<typeof reviews> = (change, by) => {
  const own = (entry: ReviewRequest | ReviewDecision) => entry.by === by.person && ("agent" in entry
    ? entry.agent === (by.agent?.id ?? null) && (!by.agent || entry.kind !== "reopen") : !by.agent);
  if (change.is === "create") return recordAccess((!by.agent || !change.set.decisions?.length)
    && (change.set.decisions ?? []).every(own) && (change.set.requests ?? []).every(own));
  if (change.is !== "change") return recordAccess(by.restores && !by.agent && madeBy(change.before.$.made, by)
    && change.before.requests.every(own) && change.before.decisions.every(own));
  if (change.field !== "requests" && change.field !== "decisions") return recordAccess(false);
  if (change.field === "decisions" && by.agent) return recordAccess(false);
  const prior = new Map<string, ReviewRequest | ReviewDecision>();
  for (const entry of change.old) prior.set(entry.id, entry);
  for (const entry of change.new) {
    const previous = prior.get(entry.id);
    if (previous ? !same(previous, entry) : !own(entry) || by.restores) return recordAccess(false);
    prior.delete(entry.id);
  }
  if (by.restores && !prior.size) return recordAccess(false);
  for (const entry of prior.values()) {
    const stamp = change.wrote(change.field, entry.id);
    if (!by.restores || by.agent || !own(entry) || !stamp || !madeBy(stamp, by)) return recordAccess(false);
  }
  return recordAccess(true);
};

/** What of a record holds: whoever is named, resolved to the person he is here, and only the decisions that he made himself. */
export interface Held {
  readonly requests: readonly ReviewRequest[]; readonly decisions: readonly ReviewDecision[]; readonly asked: readonly string[];
  /** Of two records, made before two devices had met, the stricter rule and the earlier day. */
  readonly enough: Enough; readonly due: Day | null;
  /** Decisions in the record that nobody may rely on: written by an agent, or under somebody else's name. */
  readonly void: readonly ReviewDecision[];
}

const newest = <T extends { readonly at: string }>(all: readonly T[]): T | null => all.reduce<T | null>((last, one) => !last || one.at > last.at ? one : last, null);
const oldPerson = (id: string): string | null => { const trimmed = id.trim(); return trimmed && trimmed === id && trimmed !== "unknown" && trimmed !== "me" ? trimmed : null; };

export function heldOf(rows: readonly Review[], look: Pick<Look, "wrote">, who: Who, solo: boolean): Held {
  const requests = new Map<string, ReviewRequest>(), decisions = new Map<string, ReviewDecision>(), empty = new Map<string, ReviewDecision>(), asked = new Set<string>();
  for (const row of rows) {
    for (const one of row.requests) {
      const stamp = look.wrote(reviews, row.review, "requests", one.id);
      requests.set(one.id, solo ? one : { ...one, by: stamp && who(one.by, stamp) || "" });
    }
    for (const one of row.decisions) {
      const stamp = look.wrote(reviews, row.review, "decisions", one.id), author = authorOf(stamp);
      const person = stamp ? (stamp.old ? oldPerson(one.by) : who(one.by, stamp)) : null, his = !author?.agent && (solo || person !== null && (Boolean(stamp?.old) || author !== null && who(author.person, stamp!) === person));
      if (his) decisions.set(one.id, solo ? one : { ...one, by: person! }); else empty.set(one.id, one);
    }
    for (const one of row.asked) { const stamp = look.wrote(reviews, row.review, "asked", one), person = stamp && who(one, stamp); if (person) asked.add(person); }
  }
  const enough = rows.some(row => row.enough === "every") ? "every" : "one", due = rows.flatMap(row => row.due ?? []).toSorted()[0] ?? null;
  return { requests: [...requests.values()], decisions: [...decisions.values()], asked: [...asked], enough, due, void: [...empty.values()].filter(one => !decisions.has(one.id)) };
}

/** Whoever began the present round. A person giving a review back begins none. */
export function askerOf(held: Pick<Held, "requests" | "decisions">): ReviewRequest | null {
  const round = Math.max(1, ...held.requests.map(one => one.round), ...held.decisions.map(one => one.round));
  return newest(held.requests.filter(one => one.round === round && one.kind !== "give-back"));
}
export const teamOf = (held: Held, left?: (person: string) => boolean): ReviewTeam =>
  ({ asked: held.asked, enough: held.enough, asker: askerOf(held)?.by || null, ...left && { left } });

export interface Actor extends Pick<By, "agent"> {
  readonly person: string; readonly solo: boolean; readonly maintains: boolean;
  /** Whether he may change the note itself; access says it. */
  readonly writes: boolean;
}
/** Which steps somebody may take now, from the table `reviewRights` and from what he has answered already. */
export function mayDo(actor: Actor, review: Pick<ReviewEvaluation, "state" | "people"> | null, asker: string | null): readonly ReviewAction[] {
  const state = !review || review.state === "withdrawn" ? "none" : review.state, own = review?.people.find(one => one.person === actor.person);
  const roles = new Set<ReviewRole>(actor.solo ? ["asker", "reviewer", "writer", "maintainer"] : []);
  if (asker === actor.person) roles.add("asker");
  if (own) roles.add("reviewer");
  if (actor.writes) roles.add("writer");
  if (actor.maintains) roles.add("maintainer");
  const answered = own !== undefined && own.decision !== null;
  return reviewActions.filter(action => {
    const right: { readonly from: readonly string[]; readonly roles: readonly ReviewRole[]; readonly running?: readonly ReviewRole[]; readonly agent: string } = reviewRights[action];
    const needed = right.running && (state === "waiting" || state === "revised") ? right.running : right.roles;
    if (actor.agent && right.agent === "never" || !right.from.includes(state) || !needed.some(role => roles.has(role))) return false;
    if (action === "approve") return actor.solo ? state !== "approved" : own?.is !== "approved";
    if (action === "give-back") return !actor.solo && !answered;
    return action !== "update" || !actor.solo;
  });
}
