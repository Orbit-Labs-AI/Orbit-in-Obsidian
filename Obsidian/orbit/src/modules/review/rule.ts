import {
  evaluateReview, gaveBackInRound, reviewAuthors, reviewRefusals, reviewRights, reviews, reviewTexts,
  type Review, type ReviewAction, type ReviewDecision, type ReviewRequest, type ReviewSeat, type ReviewTeam,
} from "../../contracts/review.ts";
import type { Actor as AccessActor, MayChange, RecordChange } from "../../contracts/access.ts";
import type { FieldOf, Look, May, Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { identities, type Who } from "../../shared/held.ts";
import { askerOf, heldOf, mayDo, teamOf, type Held } from "./rights.ts";

const yes: May = { yes: true };
const no = (code: string, zh: string, en: string): May => ({ yes: false, code, says: { zh, en } });
const personOnly = no("person-only", "只有本人能作出或撤回审阅结论。", "Only a person can record or alter a review decision.");
const notAllowed = no("not-allowed", "没有权限修改这条审阅记录。", "You cannot change this review record.");
const notAsked = { yes: false, code: "not-asked", says: reviewRefusals["not-asked"] } as const;
const selfReview = { yes: false, code: "self-review", says: reviewRefusals["self-review"] } as const;
const answeredRefusal = { yes: false, code: "answered", says: reviewRefusals.answered } as const;
const immutableText = no("not-allowed", "审阅过的版本全文一经写入便不能修改。", "A kept review text is written once and never changed.");

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const actorWho = (by: AccessActor): Who => identities(by.solo ? "solo" : "team", by.person, by.device, { old: true });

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

export interface ReviewRuleOptions {
  readonly team?: (held: Held) => ReviewTeam;
  readonly qualified?: (seat: ReviewSeat) => readonly string[];
}

function standingFor(rows: readonly Review[], look: Pick<Look, "wrote">, by: AccessActor, who: Who, options?: ReviewRuleOptions) {
  const held = heldOf(rows, look, who, by.solo);
  const team = by.solo ? undefined : options?.team
    ? options.team(held)
    : teamOf(held, undefined, seat => (options?.qualified ? options.qualified(seat) : seat.people.map(one => who(one, { device: by.device }) ?? one)));
  const evaluation = evaluateReview(held, null, team && { team });
  const actor = { person: by.person, solo: by.solo, maintains: by.maintains, writes: true, ...by.agent && { agent: by.agent } };
  const asker = team ? team.asker : askerOf(held)?.by || null, authors = new Set(evaluation.authors);
  const can = (version: ReviewRequest["version"] | null) => mayDo(actor, evaluateReview(held, version, team && { team }), asker);
  return { held, team, evaluation, asker, authors, can };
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

export const mayChangeReview = (change: RecordChange<typeof reviews>, by: AccessActor, options?: ReviewRuleOptions): May => {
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
    if (!by.solo && (change.set.asked ?? []).some(one => who(one, { device: by.device }) === by.person)) return selfReview;
    if (!by.solo && (change.set.seats ?? []).some(seat => seat.people.some(one => one === by.person || who(one, { device: by.device }) === by.person))) return selfReview;
    return yes;
  }

  const { before, wrote } = change;

  if (change.is === "delete" || change.is === "restore") {
    if (!by.restores) return notAllowed;
    if (by.agent && before.decisions.length > 0) return personOnly;
    if (!creditedTo(before.$.made, by, who, true)) return notAllowed;
    for (const one of before.decisions) {
      if (by.agent || !creditedTo(wrote("decisions", one.id), by, who, false)) return personOnly;
    }
    for (const one of before.requests) {
      if (!creditedTo(wrote("requests", one.id), by, who, true)) return notAllowed;
    }
    return yes;
  }

  if (change.is !== "change") return notAllowed;
  const batchIds = new Set((change.batch ?? []).filter(item => item.in === reviews.id).map(item => item.id));
  const group = change.peers
    ? change.peers.filter(item => {
      const row = item.before as Review;
      return row.review === before.review || (before.file !== null && row.file === before.file) || batchIds.has(item.key as string);
    })
    : [];
  const rows = group.length ? group.map(item => item.before as Review) : [before];
  const look: Pick<Look, "wrote"> = {
    wrote: (of, key, field, member) => {
      const peer = group.find(item => (item.before as Review).review === key);
      return peer ? peer.wrote(field as FieldOf<typeof reviews>, member) : key === before.review ? wrote(field as FieldOf<typeof reviews>, member) : null;
    },
  };
  const { held, team, evaluation, authors, can } = standingFor(rows, look, by, who, options);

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

    const gave = gaveBackInRound(held.requests, held.asked, evaluation.round);
    for (const [id, next] of newMap) {
      if (oldMap.has(id)) continue;
      touched++;
      if (!decisionEntryAllowed(next, by, who)) return personOnly;
      if (!by.solo) {
        if (authors.has(by.person)) return selfReview;
        if (evaluation.state === "withdrawn" || gave.has(by.person) || team?.left?.(by.person)) return notAsked;
        if (held.seats.length > 0) {
          const fitsSeat = held.seats.some(seat => options?.qualified
            ? options.qualified(seat).includes(by.person)
            : seat.people.some(one => one === by.person || who(one, { device: by.device }) === by.person) || (seat.maintainers === true && by.maintains));
          if (!fitsSeat) return notAsked;
        } else if (!held.asked.includes(by.person)) return notAsked;
      }
    }

    if (touched === 0) {
      if (by.solo) return notAllowed;
      if (evaluation.state === "withdrawn") return notAsked;
      return held.seats.length > 0 || held.asked.includes(by.person) ? notAllowed : notAsked;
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
        if (!by.restores || !creditedTo(stamp, by, who, true)) return notAllowed;
        if (by.agent && !authorOf(stamp)?.agent) return personOnly;
      } else if (!sameJson(prev, next)) {
        return notAllowed;
      }
    }

    for (const [id, next] of newMap) {
      if (oldMap.has(id)) continue;
      touched++;
      const allowed = by.restores ? reviewRights[requestAction(next.kind)].agent !== "never" || !by.agent : requestEntryAllowed(next, by, who, can(next.version));
      if (!allowed) return by.agent && reviewRights[requestAction(next.kind)].agent === "never" ? personOnly : notAllowed;
      if (by.restores && !by.solo && who(next.by, { device: by.device }) !== by.person) return notAllowed;
    }

    return touched > 0 ? yes : notAllowed;
  }

  const ownRow = !by.solo && rows.length > 1 && rows.some(row => {
    const ownHeld = heldOf([row], look, who, false);
    return askerOf({ requests: ownHeld.requests, decisions: ownHeld.decisions })?.by === by.person
      && ownHeld.requests.some(step => step.round === evaluation.round && step.kind !== "give-back" && step.by === by.person);
  });
  const isUpdater = by.solo || by.maintains || authors.has(by.person) || ownRow;
  const rowKeys = new Set<string>(rows.map(row => row.review));
  const batchRequests = change.batch
    ? change.batch.flatMap(item => item.in !== reviews.id || !rowKeys.has(item.id) ? [] : Object.entries(item.set)
      .filter(([path, value]) => path.startsWith("requests/") && value !== null && typeof value === "object")
      .map(([, value]) => value as ReviewRequest))
    : (Array.isArray(change.after?.requests) ? change.after.requests as readonly ReviewRequest[] : []);
  const priorRequests = rows.flatMap(row => row.requests);
  const priorIds = new Set(priorRequests.map(one => one.id));
  const newRequests = [...new Map(batchRequests.map(one => [one.id, one])).values()].filter(one => !priorIds.has(one.id));
  const afterRequests = [...new Map([...priorRequests, ...batchRequests].map(one => [one.id, one])).values()];
  const afterRound = Math.max(evaluation.round, ...afterRequests.map(one => one.round));
  const opensOwnRound = !by.solo && newRequests.length > 0
    && newRequests.some(one => one.kind === "submit" || one.kind === "reopen" || one.kind === "revise")
    && newRequests.every(one => requestEntryAllowed(one, by, who, can(one.version)))
    && reviewAuthors(afterRequests, afterRound).round.includes(by.person);
  const seatAuthors = new Set([...reviewAuthors(afterRequests, afterRound).all, ...authors]), canUpdateRound = isUpdater || opensOwnRound;

  if (change.field === "seats" || change.field === "rule") {
    if (!canUpdateRound) return notAllowed;
    if (change.field === "seats") {
      if (afterRound === evaluation.round && evaluation.people.some(one => one.decision !== null)) return answeredRefusal;
      if (!by.solo && (change.new ?? []).some(seat => seat.people.some(one => seatAuthors.has(one) || seatAuthors.has(who(one, { device: by.device }) ?? "")))) return selfReview;
    }
    return yes;
  }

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
    if (!by.solo && added.some(one => seatAuthors.has(one))) return selfReview;

    if (by.restores && added.length === 1 && added[0] === by.person && !removed.length) {
      const left = wrote("asked", by.person);
      if (left && held.requests.some(one => one.kind === "give-back" && one.round === evaluation.round && one.by === by.person && wrote("requests", one.id)?.act === left.act)) return yes;
    }
    if (added.length === 0 && removed.length === 1 && removed[0] === by.person) {
      const own = evaluation.people.find(one => one.person === by.person);
      if (held.asked.includes(by.person) && !own?.decision && (by.restores || can(null).includes("give-back"))) return yes;
      return canUpdateRound ? yes : notAllowed;
    }
    return canUpdateRound ? yes : notAllowed;
  }

  if (change.field === "enough" || change.field === "due") {
    return canUpdateRound ? yes : notAllowed;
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
