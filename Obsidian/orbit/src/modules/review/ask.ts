import { reviewAuthors, reviewLimits, reviewModule, reviews, type Enough, type Review, type ReviewRequest, type ReviewRule, type ReviewSeat, type ReviewSeatAsk } from "../../contracts/review.ts";
import { localRights } from "../../contracts/access.ts";
import type { Context, Day, Eye, Implementation, Tx } from "../../kernel/index.ts";
import type { Prepared, Reviews } from "./read.ts";
import type { Held } from "./rights.ts";
import { createReview, entryId, filed, momentOf, prepare, refuse, type TargetInput } from "./state.ts";

type Ops = Implementation<typeof reviewModule>["operations"];
type Step = ReviewRequest["kind"] | "update";
interface Changes {
  readonly add?: readonly string[] | undefined;
  readonly remove?: readonly string[] | undefined;
  readonly enough?: Enough | undefined;
  readonly due?: Day | null | undefined;
  readonly seats?: readonly ReviewSeatAsk[] | undefined;
}
type Plan = Pick<Held, "asked" | "enough" | "due" | "seats" | "rule">;

function apply(tx: Tx, rows: readonly Review[], target: Review, plan: Plan, entry: ReviewRequest | null, changed: Changes) {
  const add = plan.asked.filter(person => !rows.some(row => row.asked.includes(person)));
  for (const row of rows) {
    const first = row === target, remove = row.asked.filter(person => !plan.asked.includes(person));
    const settings = first || !entry || row.asked.length > 0;
    const patch = {
      ...first && entry && { requests: { add: [entry] } },
      ...(first && add.length || remove.length) && { asked: { add: first ? add : [], remove } },
      ...settings && changed.enough !== undefined && (row.enough !== plan.enough || row.$.open.some(one => one.is === "other-value" && one.field === "enough")) && { enough: plan.enough },
      ...settings && changed.due !== undefined && (row.due !== plan.due || row.$.open.some(one => one.is === "other-value" && one.field === "due")) && { due: plan.due },
      ...settings && changed.seats !== undefined && JSON.stringify(row.seats ?? []) !== JSON.stringify(plan.seats) && { seats: plan.seats },
      ...settings && (changed.seats !== undefined || changed.enough !== undefined) && row.rule !== plan.rule && { rule: plan.rule },
    };
    if (Object.keys(patch).length) tx.change(reviews, row.review, patch);
  }
}

export function asking(context: Context, reads: Reviews): Pick<Ops, "submitReview" | "reviseReview" | "reopenReview" | "giveBackReview" | "updateReview" | "withdrawReview"> {
  const look = async (input: TargetInput, eye: Eye, needed = true) => reads.prepare(await prepare(input, eye, await reads.register(), reads.vault, needed), eye);
  const seatsOf = (wanted: readonly ReviewSeatAsk[], authors: ReadonlySet<string>): readonly ReviewSeat[] => {
    if (reads.solo) refuse("seats-solo");
    if (wanted.length > reviewLimits.seats) refuse("too-many");
    const { reviewers } = reads, result: ReviewSeat[] = [], taken = new Set<string>();
    for (const [index, seat] of wanted.entries()) {
      const role = seat.role.trim();
      if (!role) refuse("seat-role");
      const people = reviewers.people(seat.people ?? []);
      if (people.some(one => authors.has(one))) refuse("self-review");
      const group = seat.group?.trim() || undefined;
      if (group) {
        if (reviewers.groups() === undefined) refuse("members-unavailable");
        if (!reviewers.group(group)) refuse("unknown-group");
      }
      const maintainers = seat.maintainers === true;
      if (!people.length && !group && !maintainers) refuse("seat-empty");
      const base = seat.id?.trim() || `seat-${index + 1}`;
      let id = base, n = 1;
      while (taken.has(id)) id = `${base}-${++n}`;
      taken.add(id);
      result.push({ id, role, count: seat.count ?? 1, people, ...(group ? { group } : {}), ...(maintainers ? { maintainers: true } : {}) });
    }
    return result;
  };
  const write = (tx: Tx, seen: Prepared, kind: Step, note = "", changes: Changes = {}) => {
    const solo = localRights(context, tx.by).solo;
    if (reads.solo && !solo) refuse("not-yours");
    if (seen.private && !solo) refuse("private");
    if (solo && changes.seats?.length) refuse("seats-solo");
    const { file, rows } = filed(tx, seen), { version, versionAt } = seen.note;
    const now = rows.length ? reads.of(tx, seen.register, rows, version, seen.holds) : null;
    if (!now && kind !== "submit") refuse("no-review");
    const running = now?.state === "waiting" || now?.state === "revised";
    if (kind === "give-back" && now?.people.some(one => one.person === tx.by.person && one.decision)) refuse("answered");
    if (now && !now.can.includes(kind)) {
      if (kind === "submit") refuse(now.state === "approved" ? "already-approved" : "already-asked");
      if (kind === "revise") refuse("not-sent-back");
      if (kind === "reopen") refuse("not-approved");
      if (kind === "give-back") refuse("not-asked");
      refuse("not-yours");
    }
    const previous = now?.held, prior = previous?.asked ?? [];
    const round = !now ? 1 : kind === "give-back" || kind === "update" || kind === "submit" && running ? now.round : now.round + 1;
    if (changes.seats !== undefined && changes.seats.length > 0 && now && round === now.round && now.people.some(one => one.decision)) refuse("answered");
    const same = kind === "submit" && running && now?.latestRequest?.version === version && note.trim() === now.note;
    const entry: ReviewRequest | null = kind === "update" || same ? null : {
      id: entryId(context.device, tx, kind, `${file}:${round}:${version}:${previous?.requests.length ?? 0}`),
      round, kind, version, versionAt, note: note.trim(), by: tx.by.person, agent: tx.by.agent?.id ?? null, at: momentOf(tx),
    };
    const remove = new Set(kind === "give-back" ? [tx.by.person] : changes.remove);
    if (now?.people.some(one => one.decision && remove.has(one.person))) refuse("answered");
    const authorsOfRound = new Set(reviewAuthors([...previous?.requests ?? [], ...entry ? [entry] : []], round).all);
    if (!authorsOfRound.size) authorsOfRound.add(tx.by.person);
    const seatAuthors = authorsOfRound;
    const plan: Plan = solo ? { asked: [], enough: "one", due: null, seats: [], rule: "flat-one" } : (() => {
      const { reviewers } = reads;
      const wanted = changes.seats !== undefined && changes.seats.length > 0 ? seatsOf(changes.seats, seatAuthors) : previous?.seats ?? [];
      const names = changes.add ?? [];
      if (kind === "submit" && !names.length && !wanted.length) refuse("nobody-asked");
      const added = reviewers.people(names);
      const kept = prior.filter(id => !remove.has(id) && (kind !== "reopen" && (kind !== "submit" || running) || !changes.add || now?.people.some(one => one.person === id && one.decision)));
      const asked = [...new Set([...kept, ...added])];
      if (!wanted.length && kind !== "give-back" && kind !== "withdraw" && !asked.length) refuse("nobody-asked");
      if (asked.length > reviewLimits.people) refuse("too-many");
      if (added.some(one => authorsOfRound.has(one))) refuse("self-review");
      if (!wanted.length && kind !== "give-back" && kind !== "withdraw" && kind !== "revise" && asked.length > 0 && asked.every(id => authorsOfRound.has(id))) refuse("self-review");
      const enough = reviewers.enough(changes.enough, previous?.enough);
      const rule: ReviewRule = wanted.length ? "seats-v1" : enough === "every" ? "flat-every" : "flat-one";
      return { asked, enough, due: reviewers.day(changes.due, previous?.due ?? null), seats: wanted, rule };
    })();
    const held: Held = { ...plan, requests: [...previous?.requests ?? [], ...entry ? [entry] : []], decisions: previous?.decisions ?? [], void: previous?.void ?? [] };
    const review = now?.review ?? createReview(tx, file, { requests: held.requests, decisions: [], ...!solo && { asked: plan.asked, enough: plan.enough, due: plan.due, seats: plan.seats, rule: plan.rule } }, seen.private);
    if (now) {
      const target = reads.recordFor(tx, rows, kind === "give-back" ? "reviewer" : "asker");
      if (!target && kind === "give-back") refuse("not-asked");
      apply(tx, rows, target ?? rows[0]!, plan, entry, solo ? {} : changes);
    }
    return { review, file, round, state: reads.evaluate(held, version, seen.holds).evaluation.state, version };
  };
  return {
    submitReview: {
      look: (input, eye) => look(input, eye, false),
      do: (tx, { people, seats, note, ...fields }, seen) => write(tx, seen, "submit", note, { ...fields, add: people, seats }),
    },
    reviseReview: { look, do: (tx, { note }, seen) => write(tx, seen, "revise", note) },
    reopenReview: { look, do: (tx, { people, seats, ...fields }, seen) => write(tx, seen, "reopen", "", { ...fields, add: people, seats }) },
    giveBackReview: { look, do: (tx, { note }, seen) => write(tx, seen, "give-back", note) },
    withdrawReview: { look, do: (tx, { note }, seen) => write(tx, seen, "withdraw", note) },
    updateReview: { look, do: (tx, { people, seats, ...fields }, seen) => write(tx, seen, "update", "", { ...fields, ...people, seats }) },
  };
}
