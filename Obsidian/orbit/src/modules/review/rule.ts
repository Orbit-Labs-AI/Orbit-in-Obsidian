import {
  evaluateReview, reviewRefusals, reviewRights, reviews, reviewTexts,
  type Review, type ReviewAction, type ReviewDecision, type ReviewRequest,
} from "../../contracts/review.ts";
import type { AnyCollection, By, FieldOf, KeyOf, LongText, May, Rec, Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { identities, type Who } from "../../shared/held.ts";
import { askerOf, heldOf, mayDo, teamOf } from "./rights.ts";

export interface AccessActor extends By {
  readonly device: NonNullable<Stamp["device"]>;
  readonly maintains: boolean;
  readonly solo: boolean;
  readonly now: number;
  readonly restores: boolean;
}

type Written<T> = T extends LongText ? string : T;
export interface KnownRecord<C extends AnyCollection> {
  readonly before: Rec<C>;
  readonly wrote: (field: FieldOf<C>, member?: string) => Stamp | null;
}

export type RecordChange<C extends AnyCollection, R extends AnyCollection = never> = {
  readonly key: KeyOf<C>;
  readonly other: <O extends C | R>(of: O, key: KeyOf<O>, include?: "restoring") => KnownRecord<O> | "new" | null;
} & (
  | { readonly is: "create"; readonly set: { readonly [F in FieldOf<C>]?: Written<Rec<C>[F]> } }
  | KnownRecord<C> & { readonly is: "delete" | "restore" }
  | KnownRecord<C> & { [F in FieldOf<C>]: { readonly is: "change"; readonly field: F; readonly old: Rec<C>[F]; readonly new: Written<Rec<C>[F]> } }[FieldOf<C>]
);

export type MayChange<C extends AnyCollection, R extends AnyCollection = never> = (change: RecordChange<C, R>, by: AccessActor) => May;

const yes: May = { yes: true };
const no = (code: string, zh: string, en: string): May => ({ yes: false, code, says: { zh, en } });
const personOnly = no("person-only", "只有本人能作出或撤回审阅结论。", "Only a person can record or alter a review decision.");
const notAllowed = no("not-allowed", "没有权限修改这条审阅记录。", "You cannot change this review record.");
const notAsked = { yes: false, code: "not-asked", says: reviewRefusals["not-asked"] } as const;
const answeredRefusal = { yes: false, code: "answered", says: reviewRefusals.answered } as const;
const immutableText = no("not-allowed", "审阅过的版本全文一经写入便不能修改。", "A kept review text is written once and never changed.");

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const actorWho = (by: AccessActor): Who => identities(by.solo ? "solo" : "team", by.person, by.device);

function creditedTo(stamp: Stamp | null, by: AccessActor, who: Who, allowAgent = false): boolean {
  if (!stamp || stamp.old) return false;
  const author = authorOf(stamp);
  if (!author) return false;
  if (!allowAgent && author.agent) return false;
  if (by.agent && author.agent?.id !== by.agent.id) return false;
  const person = who(author.person, stamp);
  return person !== null && person === by.person;
}

const requestAction = (kind: ReviewRequest["kind"]): ReviewAction =>
  kind === "submit" ? "submit" : kind === "revise" ? "revise" : kind === "reopen" ? "reopen" : kind === "withdraw" ? "withdraw" : "give-back";

function standingFor(before: Review, wrote: KnownRecord<typeof reviews>["wrote"], by: AccessActor, who: Who) {
  const held = heldOf([before], { wrote: (_of, _key, field, member) => wrote(field as FieldOf<typeof reviews>, member) }, who, by.solo);
  const team = by.solo ? undefined : teamOf(held);
  const evaluation = evaluateReview(held, null, team && { team });
  const actor = { person: by.person, solo: by.solo, maintains: by.maintains, writes: true, ...by.agent && { agent: by.agent } };
  const asker = team ? team.asker : askerOf(held)?.by ?? null;
  const can = mayDo(actor, evaluation, asker);
  return { held, team, evaluation, asker, can };
}

function decisionEntryAllowed(entry: ReviewDecision, by: AccessActor, who: Who): boolean {
  if (by.agent || !entry.version) return false;
  if (by.solo) return true;
  return who(entry.by, { device: by.device }) === by.person;
}

function requestEntryAllowed(entry: ReviewRequest, by: AccessActor, who: Who, allowed: readonly ReviewAction[]): boolean {
  const action = requestAction(entry.kind);
  if (by.agent && reviewRights[action].agent === "never") return false;
  if ((entry.agent ?? null) !== (by.agent?.id ?? null)) return false;
  if (!by.solo && who(entry.by, { device: by.device }) !== by.person) return false;
  return allowed.includes(action);
}

export const mayChangeReview: MayChange<typeof reviews> = (change, by) => {
  const who = actorWho(by);

  if (change.is === "create") {
    const decisions = change.set.decisions ?? [];
    if (decisions.length) {
      if (by.agent) return personOnly;
      if (!by.solo) return notAsked;
      for (const one of decisions) if (!decisionEntryAllowed(one, by, who)) return personOnly;
    }
    const requests = change.set.requests ?? [];
    if (requests.length) {
      const actor = { person: by.person, solo: by.solo, maintains: by.maintains, writes: true, ...by.agent && { agent: by.agent } };
      const can = mayDo(actor, null, null);
      for (const one of requests) if (!requestEntryAllowed(one, by, who, can)) return by.agent && reviewRights[requestAction(one.kind)].agent === "never" ? personOnly : notAllowed;
    }
    return yes;
  }

  const { before, wrote } = change;

  if (change.is === "delete" || change.is === "restore") {
    if (!by.restores) return notAllowed;
    if (by.agent && before.decisions.length > 0) return personOnly;
    if (!creditedTo(before.$.made, by, who, Boolean(by.agent))) return notAllowed;
    for (const one of before.decisions) {
      if (by.agent || !creditedTo(wrote("decisions", one.id), by, who, false)) return personOnly;
    }
    for (const one of before.requests) {
      if (!creditedTo(wrote("requests", one.id), by, who, Boolean(by.agent))) return notAllowed;
    }
    return yes;
  }

  if (change.is !== "change") return notAllowed;
  const { held, evaluation, asker, can } = standingFor(before, wrote, by, who);

  if (change.field === "file") {
    if (change.old === null && change.new !== null) return yes;
    return by.restores && creditedTo(wrote("file"), by, who, Boolean(by.agent)) ? yes : notAllowed;
  }

  if (change.field === "decisions") {
    if (by.agent) return personOnly;
    const oldMap = new Map(change.old.map(one => [one.id, one]));
    const newMap = new Map(change.new.map(one => [one.id, one]));
    let touched = 0;

    for (const [id, prev] of oldMap) {
      const next = newMap.get(id);
      if (!next) {
        touched++;
        if (!by.restores || !creditedTo(wrote("decisions", id), by, who, false)) return personOnly;
      } else if (!sameJson(prev, next)) {
        return personOnly;
      }
    }

    for (const [id, next] of newMap) {
      if (oldMap.has(id)) continue;
      touched++;
      if (!decisionEntryAllowed(next, by, who)) return personOnly;
      if (!by.solo) {
        if (evaluation.state === "withdrawn" || !held.asked.includes(by.person)) return notAsked;
      }
    }

    if (touched === 0) {
      return by.solo || (evaluation.state !== "withdrawn" && held.asked.includes(by.person)) ? notAllowed : notAsked;
    }
    return yes;
  }

  if (change.field === "requests") {
    const oldMap = new Map(change.old.map(one => [one.id, one]));
    const newMap = new Map(change.new.map(one => [one.id, one]));
    let touched = 0;

    for (const [id, prev] of oldMap) {
      const next = newMap.get(id);
      if (!next) {
        touched++;
        const stamp = wrote("requests", id);
        if (!by.restores || !creditedTo(stamp, by, who, Boolean(by.agent))) return notAllowed;
        if (by.agent && !authorOf(stamp)?.agent) return personOnly;
      } else if (!sameJson(prev, next)) {
        return notAllowed;
      }
    }

    for (const [id, next] of newMap) {
      if (oldMap.has(id)) continue;
      touched++;
      const allowed = by.restores ? reviewRights[requestAction(next.kind)].agent !== "never" || !by.agent : requestEntryAllowed(next, by, who, can);
      if (!allowed) return by.agent && reviewRights[requestAction(next.kind)].agent === "never" ? personOnly : notAllowed;
      if (by.restores && !by.solo && who(next.by, { device: by.device }) !== by.person) return notAllowed;
    }

    return touched > 0 ? yes : notAllowed;
  }

  const isUpdater = by.solo || by.maintains || asker === by.person;

  if (change.field === "asked") {
    const oldPeople = new Map<string, string[]>();
    for (const raw of change.old) {
      const p = who(raw, wrote("asked", raw) ?? { device: by.device });
      if (p) oldPeople.set(p, [...oldPeople.get(p) ?? [], raw]);
    }
    const newPeople = new Set<string>();
    for (const raw of change.new) {
      const p = who(raw, wrote("asked", raw) ?? { device: by.device });
      if (p) newPeople.add(p);
    }
    const added = [...newPeople].filter(p => !oldPeople.has(p));
    const removed = [...oldPeople.keys()].filter(p => !newPeople.has(p));

    for (const person of removed) {
      const entry = evaluation.people.find(one => one.person === person);
      if (entry?.decision !== null && entry?.decision !== undefined) return answeredRefusal;
    }

    if (added.length === 0 && removed.length === 1 && removed[0] === by.person) {
      const own = evaluation.people.find(one => one.person === by.person);
      if (!by.agent && held.asked.includes(by.person) && !own?.decision) return yes;
      return isUpdater ? yes : notAllowed;
    }
    return isUpdater ? yes : notAllowed;
  }

  if (change.field === "enough" || change.field === "due") {
    return isUpdater ? yes : notAllowed;
  }

  return notAllowed;
};

export const mayChangeReviewText: MayChange<typeof reviewTexts> = (change, by) => {
  const who = actorWho(by);
  if (change.is === "create") {
    if (by.agent) return personOnly;
    return change.set.version ? yes : notAllowed;
  }
  if (change.is === "change") return immutableText;
  if (!by.restores || by.agent) return personOnly;
  return creditedTo(change.before.$.made, by, who, false) ? yes : notAllowed;
};
