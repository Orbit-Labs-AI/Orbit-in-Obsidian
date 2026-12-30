import { localRights, type MayChange } from "../../contracts/access.ts";
import {
  CASTS_KEPT, correctionBetween, decisionModule, decisionRefusals, decisions, defaultTieBreaker, getDecision, oldDecisionWriter, plain, proposals, standing, updateDecision, wordingOf,
  type Cast, type NoteOperation, type conclude, type Decision, type DecisionKey, type Option, type Outcome, type Point,
} from "../../contracts/decision.ts";
import { ensureFile } from "../../contracts/document.ts";
import { members } from "../../contracts/identity.ts";
import { watchPoint } from "../../shared/points.ts";
import { assignTask, cancelTask, createTask, statuses, tasks, updateTask } from "../../contracts/task.ts";
import { digest, Refusal, updateSettings, type By, type Context, type FieldOf, type May, type Implementation, type Of, type OldRecord, type Stamp, type Tx } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { countSeen, isTied, proposalKey, taskRead, type ProposalReads } from "./proposal.ts";
import { checkEarlyCloseClock } from "./count/index.ts";
import { answerId, blocked, breakerOf, eligible, known, managesDecision, ownerOf, personOf, poll, settled, type Who } from "./poll.ts";
import { endOfDay, isDay } from "../../shared/day.ts";

type Change = Of<typeof updateDecision.input>;
type Writes = Omit<Implementation<typeof decisionModule>["operations"], "decisionHistory" | "discardDecisionDraft" | "getDecision" | "importLegacyDecisionDrafts" | "keepDecisionDraft" | "listDecisionDrafts" | "listDecisions" | "openDecisions" | "purgeDecisionDraft" | "restoreDecisionDraft" | NoteOperation>;
const refuse = (code: keyof typeof decisionRefusals): never => { throw new Refusal(code, decisionRefusals[code]); };
const until = (value?: string | null) => value && isDay(value) ? endOfDay(value) : value ?? null;
const said = (key: DecisionKey) => ({ decisions: [key] });

/** What the caller may not see doesn't exist for him: no other refusal comes before this one. */
function read(tx: Tx, key: DecisionKey): Decision {
  if (!tx.visible.get(decisions, key)) throw new Refusal("missing", getDecision.refuses!.missing!);
  return tx.need(decisions, key);
}

type Earlier = (of: typeof decisions, key: DecisionKey) => { before: Decision } | "new" | null;
type Known = { before: Decision; wrote: (field: FieldOf<typeof decisions>, member?: string) => Stamp | null };
type DecisionChange =
  | Known & { is: "delete" | "restore" }
  | { is: "create"; set: Partial<Pick<Decision, "replaces" | "asked" | "ballots" | "objections" | "applied" | "outcome" | "same" | "missingPack">>; other: Earlier }
  | Known & { is: "change"; field: FieldOf<typeof decisions>; new?: unknown; other: Earlier };
/** `restores`: an undo or the choice of a version, which puts an earlier value back and which no operation of this module has checked. */
type Actor = By & { readonly solo: boolean; readonly maintains: boolean; readonly now: number; readonly restores: boolean };
/** What the count goes by, with its answer and the reason for it. */
const counted: readonly string[] = ["asked", "closes", "question", "options", "several", "own", "same", "voters", "quorum", "majority", "tieBreaker", "outcome", "reason"];
const added = (before: readonly Cast[] = [], next: readonly Cast[] = []) =>
  next.length > 0 && JSON.stringify(next.slice(0, -1)) === JSON.stringify(before.slice(1 - CASTS_KEPT));
/** What an agent prepares while people vote. */
const prepared: readonly string[] = ["points", "background", "related", "follows", "priority", "question", "options", "asked", "several", "own", "closes"];

export function mayChangeDecision(change: DecisionChange, by: Actor, who?: Who): May {
  const denied = (code: keyof typeof decisionRefusals) => ({ yes: false, code, says: decisionRefusals[code] } as const);
  const yes = { yes: true } as const;
  if (!by.solo && !known(by.person)) return denied("unknown-person");
  if (change.is === "create") {
    const { set } = change;
    if (by.solo && set.asked || set.applied || set.outcome || set.missingPack || set.same?.length || Object.keys(set.ballots ?? {}).length || Object.keys(set.objections ?? {}).length) return denied("draft-first");
  } else {
    const row = change.before, field = change.is === "change" ? change.field : "archived";
    if (row.missingPack || (change.is === "change" && field === "missingPack")) return denied("not-voting");
    const personal = field === "ballots" || field === "objections";
    const count = { wrote: (_: unknown, _key: unknown, field: FieldOf<typeof decisions>, member?: string) => change.wrote(field, member) };
    if (by.agent && field !== "archived" && field !== "applied" && (personal || field === "same" || field === "outcome" || row.outcome ||
      row.asked && !prepared.includes(field) || settled(row, count, by.now, !by.solo, who))) return denied("decided");
    if (!by.solo && !ownerOf(row, who)) return denied("not-owner");
    if (personal) {
      if (field === "ballots" && !eligible(row, by.person)) return denied("not-a-voter");
      const next = (change.is === "change" && change.new || {}) as Record<string, unknown>, before = row[field];
      for (const id of new Set([...Object.keys(before), ...Object.keys(next)])) {
        if (id !== by.person && JSON.stringify(before[id]) !== JSON.stringify(next[id])) return denied("not-a-voter");
      }
      return field === "objections" || added(row.ballots[by.person], next[by.person] as readonly Cast[]) ? yes : denied("ballot-stays");
    }
    if (!by.solo) {
      const owns = ownerOf(row, who) === by.person, breaks = breakerOf(row, who) === by.person, value = change.is === "change" ? change.new : undefined;
      const mine = personOf(change.wrote(field), who) === by.person, noted = ["reason", "again", "applied"].includes(field);
      if (field === "outcome" && value && typeof value === "object" && "tie" in value && value.tie) return breaks ? yes : denied("tied");
      const apart = !!row.outcome && row.applied === answerId(row, row.outcome) && change.wrote("applied")?.act !== change.wrote("outcome")?.act;
      if (by.restores && mine && (noted || field === "outcome" && !apart && (row.outcome?.tie ? breaks : owns))) return yes;
      if (!owns && !(by.maintains && !by.agent && field !== "tieBreaker" && field !== "outcome") &&
        !(noted && breaks && !by.restores && !settled(row, count, by.now, true, who))) return denied("not-owner");
      if (by.restores && counted.includes(field)) {
        const { state, outcome } = poll(row, count, by.now, who);
        if (outcome) return denied("decided");
        const goesOn = state === "counting" && field === "closes" && (typeof value !== "string" || Date.parse(value) > by.now);
        if (!goesOn && (state === "incomplete" ? !row.$.open.some(one => "field" in one && one.field.split("/")[0] === field) : state !== "draft" && state !== "open")) return denied("over");
        if (field === "closes" && typeof value === "string" && Object.values(row.ballots).some(casts => Date.parse(casts.at(-1)!.at) > Date.parse(value))) return denied("past");
      }
    }
  }
  if (change.is === "change" || change.is === "create") {
    const earlier = change.is === "create" ? change.set.replaces : change.field === "replaces" ? change.new : undefined;
    if (Array.isArray(earlier)) for (const key of earlier) {
      const row = change.other(decisions, key);
      if (!row || row === "new") continue;
      if (by.agent && (row.before.outcome || row.before.asked)) return denied("decided");
      if (!by.solo && (!ownerOf(row.before, who) || (!by.maintains || by.agent) && ownerOf(row.before, who) !== by.person)) return denied("not-owner");
    }
  }
  return yes;
}

export function decisionRules(who?: Who): { readonly [K in typeof decisions.id]: MayChange<typeof decisions> } {
  return { [decisions.id]: (change, by) => mayChangeDecision(change, by, who) };
}

function clean(tx: Tx, row: Decision) {
  const remove = row.points.filter(point => !row.options.some(one => one.id === point.option));
  if (remove.length) tx.change(decisions, row.key, { points: { remove } });
}

function editable(tx: Tx, key: DecisionKey, team = false) {
  const row = read(tx, key);
  if (row.archived) refuse("archived");
  if (row.missingPack) refuse("not-voting");
  if (team && blocked(row)) refuse("competing");
  if (row.$.open.some(one => !("field" in one) || ["question", "options", "outcome", "same"].includes(one.field.split("/")[0]!))) refuse("competing");
  clean(tx, row);
  return tx.need(decisions, key);
}

function check(row: Decision, change: ReturnType<typeof alternatives>) {
  if (!row.question.trim()) refuse("untitled");
  const touched = new Set(change.options.add.map(one => one.id));
  const taken = new Set(row.options.filter(one => !touched.has(one.id)).map(one => plain(one.words)));
  for (const option of row.options) if (touched.has(option.id)) {
    const words = plain(option.words);
    if (!words) refuse("no-option");
    if (taken.has(words)) refuse("same-option");
    taken.add(words);
  }
  if (change.points.add.some(point => !row.options.some(one => one.id === point.option))) refuse("no-option");
}

function alternatives(device: string, { options = {}, points = {} }: Pick<Change, "options" | "points">, row?: Decision) {
  const old = row?.options ?? [], facts = row?.points ?? [];
  const lookup = <T extends { id: string }>(all: readonly T[], id: string) => all.find(one => one.id === id) ?? refuse("no-option");
  const add: Option[] = [], plus: Point[] = [];
  const id = (kind: string, index: number, words: string) => digest(JSON.stringify([device, row?.$.revision, kind, index, words]));
  const point = (option: string, side: Point["side"], words: string) => plus.push({ option, side, words, id: id("point", plus.length, words) });
  for (const input of options.add ?? []) {
    const option = id("option", add.length, input.words);
    add.push({ id: option, words: input.words.trim() });
    for (const side of ["for", "against"] as const) for (const words of input[side] ?? []) point(option, side, words);
  }
  for (const { option, side, words } of points.add ?? []) point(option, side, words);
  for (const { id, words } of options.words ?? []) add.push({ ...lookup(old, id), words: words.trim() });
  for (const { id, words } of points.words ?? []) plus.push({ ...lookup(facts, id), words });
  const remove = (options.remove ?? []).map(id => lookup(old, id));
  return {
    options: { add, remove, ...(options.order && { order: options.order.map(id => lookup(old, id)) }) },
    points: { add: plus, remove: facts.filter(p => points.remove?.includes(p.id) || options.remove?.includes(p.option)) },
  };
}

function checkRules(row: Decision, team: boolean) {
  if (!team && (row.several || row.own || row.majority || row.voters.length || row.quorum || row.tieBreaker)) refuse("not-voting");
  const ids = [...row.voters, ...row.tieBreaker !== null ? [row.tieBreaker] : []];
  if (ids.some(id => !id.trim() || id !== id.trim() || id.includes("/")) || row.majority && row.several ||
    row.voters.length && row.quorum && row.quorum > row.voters.length) refuse("voting-rules");
}

function ruleChanges(row: Decision, { voters, ...config }: Change["rules"] = {}) {
  return { ...config, ...voters && { voters: { remove: row.voters, add: voters } } };
}

const ahead = ({ closes }: Decision, now: string) => !!closes && Date.parse(closes) > Date.parse(now);

function ready(row: Decision, now: string) {
  if (row.options.length < 2) refuse("two-options");
  if (row.closes && !ahead(row, now)) refuse("past");
  checkRules(row, true);
}

function active(tx: Tx, key: DecisionKey, wording?: string) {
  const row = read(tx, key);
  if (!known(tx.by.person)) refuse("unknown-person");
  if (row.archived) refuse("archived");
  if (row.missingPack) refuse("not-voting");
  if (blocked(row)) refuse("competing");
  if (wording !== undefined && wordingOf(row) !== wording) refuse("reworded");
  for (const other of tx.visible.all(decisions)) if (other.replaces.includes(key)) refuse("replaced");
  return row;
}

function cast(tx: Tx, key: DecisionKey, wording: string, options: readonly string[], words?: string, who?: Who) {
  const row = active(tx, key, wording), person = tx.by.person;
  if (!eligible(row, person)) refuse("not-a-voter");
  const current = poll(row, tx, Date.parse(tx.now), who);
  if (current.state !== "open") refuse("not-voting");
  if (words && !row.own) refuse("no-own-words");
  if (!row.several && options.length + Number(!!words) > 1) refuse("one-answer");
  if (new Set(options).size !== options.length) refuse("same-option");
  const labels = options.map(id => row.options.find(one => one.id === id)?.words ?? refuse("no-option"));
  const { count } = current;
  const extension = count.extensions && row.asked && row.closes ? { since: row.asked, base: row.closes, deadline: count.deadline, count: count.extensions } : null;
  const history = Object.hasOwn(row.ballots, person) ? row.ballots[person]! : [];
  tx.change(decisions, key, { ballots: [...history.slice(1 - CASTS_KEPT), {
    at: tx.now, options, labels, wording, ...words && { words }, ...extension && { extension },
  }] });
  return said(key);
}

/** What follows from an outcome is written with it, by the operations of the tasks and with their rights. */
type Steps = NonNullable<Of<typeof conclude.input>["apply"]>;

function checkSteps(tx: Tx, row: Decision, { start = [], cancel = [], assign = [], create = [], checks }: Steps, preparing = false) {
  const keys = [...start, ...cancel, ...assign.map(one => one.task)];
  if (!keys.length && !create.length || start.some(key => cancel.includes(key))) refuse("unrelated");
  const read = new Map(checks?.map(one => [one.task, one]));
  const assigning = new Set(assign.map(one => one.task)), canceling = new Set(cancel);
  return [...new Set(keys)].map(key => {
    const task = tx.visible.get(tasks, key);
    if (!task || task.$.private || task.archived) return refuse("task-changed");
    const before = read.get(key);
    if (!(row.related.includes(key) || task.prerequisites.includes(row.key) || task.related.includes(row.key))) return refuse(before ? "task-changed" : "unrelated");
    const now = taskRead(task);
    if (preparing && !checks) return now;
    if (!before || task.status === "done" || task.status === "canceled") return refuse("task-changed");
    const field = before.title !== now.title ? ["标题", "title"] : before.status !== now.status ? ["状态", "status"] :
      assigning.has(key) && before.assignees !== now.assignees ? ["负责人", "assignees"] :
      canceling.has(key) && before.repeat !== now.repeat ? ["重复规则", "repeat rule"] : null;
    if (field) {
      const status = statuses[task.status];
      throw new Refusal("task-changed", {
        zh: `任务的${field[0]}已修改，现在是“${task.title}”（${status.zh}），请核对后再决定。`,
        en: `The task’s ${field[1]} changed: “${task.title}” is now ${status.en}. Check it before deciding.`,
      });
    }
    return now;
  });
}

function checkChoice(row: Decision, outcome: readonly string[], words?: string) {
  if (!!outcome.length === !!words?.trim()) refuse("nothing-chosen");
  if (new Set(outcome).size !== outcome.length) refuse("no-option");
  return outcome.map(id => row.options.find(one => one.id === id)?.words ?? refuse("no-option"));
}

function carryOut(tx: Tx, row: Decision, steps: Steps) {
  checkSteps(tx, row, steps);
  const { start = [], cancel = [], assign = [], create = [] } = steps;
  if (start.length) tx.do(updateTask, { tasks: start, status: "in-progress" });
  if (cancel.length) tx.do(cancelTask, { tasks: cancel });
  for (const { task, add } of assign) tx.do(assignTask, { tasks: [task], add });
  for (const title of create) tx.do(createTask, { title, related: [row.key] });
}

export function writes(context: Context, receipts: ProposalReads, who?: Who): Writes {
  const { device } = context, team = context.workspace.kind === "team";
  const roster = team ? watchPoint(context, members) : undefined;
  const holds = (id: string) => {
    const people = roster?.now;
    if (!people || !known(id) || id === "me" || id.trim() !== id || id.includes("/")) return false;
    const member = people.of(id);
    return !!member && member.key === id && !member.left && member.stands === "confirmed"
      && people.list().filter(one => one.key === id || one.ids.includes(id)).length === 1;
  };
  const confirmed = (id: string) => holds(id) ? id : refuse("voting-rules");
  const told = new Set<string>();
  const stale = (id: string, by: By) => {
    if (told.has(id) || by.agent || !localRights(context, by).maintains || !context.has(screens)) return;
    told.add(id);
    toast(context.use(screens).here, { key: `decision.tie-breaker:${id}`, tone: "warn", text: [
      `默认平票拍板人“${id}”已不是已确认成员，新决策由发起人拍板；请在团队设置里更正。`,
      `The default tie-breaker “${id}” is no longer a confirmed member, so new decisions leave ties to their owner. Please correct it in team settings.`,
    ] });
  };
  const owned = (tx: Tx, row: Decision) => {
    if (team && !managesDecision(ownerOf(row, who), context, tx.by)) refuse("not-owner");
    return row;
  };
  const undecided = (tx: Tx, row: Decision) => {
    if (settled(row, tx, Date.parse(tx.now), team, who)) refuse("decided");
    return row;
  };
  return {
    setTieBreaker(tx, { tieBreaker }) {
      tx.do(updateSettings, { for: "team", set: { [defaultTieBreaker.id]: tieBreaker ? confirmed(tieBreaker) : "" } });
    },
    importTeam(tx, item) {
      if (item.hold) {
        if (item.record.from !== "team:decision" || item.private) return "nothing-new";
        const key = oldDecisionWriter.destination(tx.visible, decisions.key.key.check(item.key, "key"), item.record.from, false);
        const row = tx.visible.get(decisions, key);
        if (!row || row.$.private || !row.$.made.old || tx.visible.fate(decisions, key) === "deleted" || row.missingPack) return "nothing-new";
        const origin = tx.oldOrigin(decisions, key, item.record.from, false);
        if (!origin) return "nothing-new";
        const holdRecord: OldRecord<typeof decisions> = {
          from: origin.from, place: item.record.place,
          ...(origin.bound && { bound: origin.bound }),
          ...(item.record.edition ? { edition: item.record.edition } : origin.edition ? { edition: origin.edition } : {}),
          ...(origin.rev !== undefined && { rev: origin.rev }),
          ...(origin.at !== undefined && { at: origin.at }),
          ...(origin.by && { by: origin.by }),
          ...(origin.made && { made: origin.made }),
          ...(origin.marks && { marks: origin.marks }),
          ...(origin.unresolved && { unresolved: origin.unresolved }),
          values: {
            question: row.question, several: row.several, own: row.own, majority: row.majority,
            archived: row.archived, background: "", reason: "", priority: row.priority, missingPack: true,
          },
        };
        const result = tx.takeOver(decisions, key, holdRecord, field => field === "missingPack", false);
        return key === item.key ? result : { key, outcome: result };
      }
      return oldDecisionWriter.take(tx, item);
    },
    importSolo: oldDecisionWriter.take,
    vote(tx, { decision, wording, options, words }) {
      if (!options.length && !words?.trim()) refuse("nothing-chosen");
      return cast(tx, decision, wording, options, words?.trim(), who);
    },
    withdraw(tx, { decision, wording }) {
      return cast(tx, decision, wording, [], undefined, who);
    },
    objectToDecision(tx, { decision, wording, words, review }) {
      const row = active(tx, decision, wording), current = poll(row, tx, Date.parse(tx.now), who);
      if (row.$.revision !== review) refuse("changed");
      if (!current.outcome) return refuse("not-voting");
      tx.change(decisions, decision, { objections: words.trim() ? { words: words.trim(), answer: answerId(row, current.outcome) } : null });
      return said(decision);
    },
    startVote(tx, { decision, closes, rules, review }) {
      const row = owned(tx, active(tx, decision));
      if (row.asked || row.outcome) refuse("not-voting");
      if (review !== undefined && row.$.revision !== review) refuse("changed");
      if (team && typeof rules?.tieBreaker === "string") confirmed(rules.tieBreaker);
      tx.change(decisions, decision, { ...ruleChanges(row, rules), asked: tx.now, ...closes !== undefined && { closes: until(closes) } });
      ready(tx.need(decisions, decision), tx.now);
      return said(decision);
    },
    correctWording(tx, { decision, wording, question, options }) {
      const row = undecided(tx, owned(tx, active(tx, decision, wording)));
      if (tx.by.agent && poll(row, tx, Date.parse(tx.now), who).count.tally.ballots.length) refuse("ballots-cast");
      const change = alternatives(device, { options: { words: options ?? [] } }, row);
      tx.change(decisions, decision, { options: change.options, ...question !== undefined && { question: question.trim() } });
      const updated = tx.need(decisions, decision), to = wordingOf(updated);
      check(updated, change);
      if (!tx.by.agent && wording !== to) tx.change(decisions, decision, { same: { add: [correctionBetween(row, updated, wording, to)] } });
      return said(decision);
    },
    reword(tx, { decision, wording, question, options, add, remove, several, own, closes }) {
      const row = undecided(tx, owned(tx, active(tx, decision, wording)));
      if (!row.asked) refuse("not-voting");
      const change = alternatives(device, { options: { words: options ?? [], add: add?.map(words => ({ words })) ?? [], remove: remove ?? [] } }, row);
      tx.change(decisions, decision, { ...change, asked: tx.now, outcome: null, several: several ?? row.several, own: own ?? row.own,
        ...question !== undefined && { question: question.trim() }, ...closes !== undefined && { closes: until(closes) } });
      const next = tx.need(decisions, decision);
      check(next, change);
      ready(next, tx.now);
      if (wordingOf(next) === wording) refuse("reworded");
      return said(decision);
    },
    createDecision(tx, { question, options, waiting, closes, priority, sourceNote, open, ...rest }) {
      if (open && !team) refuse("not-voting");
      for (const earlier of rest.replaces ?? []) read(tx, earlier);
      if (sourceNote) {
        const { file } = tx.do(ensureFile, { path: sourceNote });
        rest.related = [...new Set([...rest.related ?? [], file])];
      }
      const added = alternatives(device, options ? { options: { add: options } } : {});
      if (team && rest.tieBreaker === undefined) {
        const id = context.setting(defaultTieBreaker);
        if (id && holds(id)) rest.tieBreaker = id;
        else if (id) stale(id, tx.by);
      }
      if (team && typeof rest.tieBreaker === "string") confirmed(rest.tieBreaker);
      const key = tx.create(decisions, {
        several: false, own: false, majority: false, ...rest,
        question: question.trim(), options: added.options.add, points: added.points.add,
        archived: false, priority: priority ?? "none", closes: until(closes),
        ...open && { asked: tx.now },
      });
      const row = tx.need(decisions, key);
      checkRules(row, team);
      check(row, added);
      if (open) ready(row, tx.now);
      if (waiting?.length) tx.do(updateTask, { tasks: waiting, set: { prerequisites: { add: [key] } } });
      return said(key);
    },
    updateDecision(tx, { decision: key, set, closes, options, points, rules }) {
      const row = owned(tx, editable(tx, key, team));
      for (const earlier of set?.replaces?.add ?? []) read(tx, earlier);
      if (tx.by.agent && row.asked && closes !== undefined) refuse("not-voting");
      const fixed = set?.question !== undefined || set?.reason !== undefined || options || rules;
      if (team && (fixed || closes !== undefined) && undecided(tx, row).asked && (fixed || poll(row, tx, Date.parse(tx.now), who).state !== "open")) refuse("not-voting");
      if (team && typeof rules?.tieBreaker === "string") confirmed(rules.tieBreaker);
      const change = alternatives(device, { ...options && { options }, ...points && { points } }, row);
      const patch = { ...set, ...ruleChanges(row, rules), ...options && { options: change.options }, ...(options || points) && { points: change.points }, ...set?.question !== undefined && { question: set.question.trim() }, ...closes !== undefined && { closes: until(closes) } };
      tx.change(decisions, key, patch);
      const next = tx.need(decisions, key);
      checkRules(next, team);
      check(next, change);
      if (row.asked && closes && !ahead(next, tx.now)) refuse("past");
      if (set?.replaces?.add) {
        const seen = new Set(next.replaces);
        for (const id of seen) {
          if (id === key) refuse("circle");
          for (const earlier of tx.visible.get(decisions, id)?.replaces ?? []) seen.add(earlier);
        }
      }
      if (row.outcome && (options || set?.question !== undefined)) {
        const from = wordingOf(row), to = wordingOf(next);
        if (standing(row) && from !== to) {
          if (!row.outcome.options.every(id => next.options.some(one => one.id === id))) refuse("decided");
          tx.change(decisions, key, { same: { add: [correctionBetween(row, next, from, to)] } });
        }
      }
      return said(key);
    },
    propose(tx, { decision, wording, review, outcome = [], words, reason, apply }) {
      const row = active(tx, decision, wording), current = team ? poll(row, tx, Date.parse(tx.now), who) : null;
      if (row.$.revision !== review) refuse("changed");
      if (current ? current.outcome : standing(row)) refuse("decided");
      checkChoice(row, outcome, words);
      const checks = apply ? checkSteps(tx, row, apply, true) : [];
      const key = proposalKey(decision, tx.by.person), before = tx.visible.get(proposals, key);
      const count = countSeen(row, current, tx), by = { person: tx.by.person, agent: tx.by.agent?.id ?? null, at: tx.now };
      const answer = { ...outcome.length && { outcome }, ...words?.trim() && { words: words.trim() }, reason, ...apply && { apply }, by, checks };
      const values = { wording, count, answer };
      if (before) {
        if (!before.$.private || before.decision !== decision || before.$.open.length) refuse("competing");
        tx.change(proposals, key, values);
      } else tx.create(proposals, { decision, ...values }, { key, private: true });
      return said(decision);
    },
    conclude(tx, { decision, wording, outcome = [], words, reason, again, review, apply, preparedBy: useDraft, preparedVersion }) {
      const row = active(tx, decision, wording);
      let tie = false;
      if (team) {
        if (review !== row.$.revision) refuse("changed");
        const current = poll(row, tx, Date.parse(tx.now), who);
        if (current.state === "tie") {
          if (current.tieBreaker !== tx.by.person) refuse("tied");
          tie = true;
          if (!isTied(current, outcome, words)) refuse("not-tied");
        } else {
          owned(tx, row);
          if (current.state === "open") {
            if (outcome.length || words?.trim() || apply) refuse("not-voting");
            if (!current.count.tally.quorumMet || !current.count.tally.voters) refuse("too-few");
            const clock = checkEarlyCloseClock(current.ballots, tx.now);
            if (!clock.ok) refuse("clock-ahead");
            tx.change(decisions, decision, { closes: clock.closeAt, reason: reason ?? "", ...again !== undefined && { again } });
            return said(decision);
          }
          if (current.state === "decided" && current.count.decidedBy === "votes" && current.outcome) {
            if ((current.outcome.words ?? "") !== (words?.trim() ?? "") || current.outcome.options.length !== outcome.length ||
              current.outcome.options.some((id, i) => outcome[i] !== id)) refuse("decided");
            tx.change(decisions, decision, { ...reason !== undefined && { reason }, ...again !== undefined && { again }, ...apply && { applied: answerId(row, current.outcome) } });
            if (apply) carryOut(tx, row, apply);
            return said(decision);
          }
          if (current.state !== "unanswered") refuse("not-voting");
          if (current.owner !== tx.by.person) refuse("not-owner");
        }
      } else {
        if (standing(row)) refuse("decided");
        clean(tx, row);
      }
      const chosen = checkChoice(row, outcome, words);
      const version = (useDraft || preparedVersion) && receipts.reviewed(row, team ? poll(row, tx, Date.parse(tx.now), who) : null, tx, preparedVersion);
      if (preparedVersion && !version) refuse("changed");
      const result: Outcome = { options: outcome, wording, chosen, ...version && { preparedBy: { agent: version.agent } }, ...tie && { tie }, ...words?.trim() && { words: words.trim() } };
      tx.change(decisions, decision, { outcome: result, reason: reason ?? "", ...team && { applied: apply ? answerId(row, result) : null }, ...again !== undefined && { again } });
      if (apply) carryOut(tx, row, version && !apply.checks ? { ...apply, checks: version.checks } : apply);
      return said(decision);
    },
    applyDecision(tx, { decision, review, ...steps }) {
      const row = owned(tx, active(tx, decision));
      if (row.$.revision !== review) refuse("changed");
      const current = poll(row, tx, Date.parse(tx.now), who);
      if (current.state === "applied") refuse("decided");
      if (!current.outcome) return refuse("not-voting");
      tx.change(decisions, decision, { applied: answerId(row, current.outcome) });
      carryOut(tx, row, steps);
      return said(decision);
    },
    reopenDecision(tx, { decision, closes }) {
      const row = owned(tx, editable(tx, decision, team));
      if (team) {
        const { state } = poll(active(tx, decision), tx, Date.parse(tx.now), who);
        if (!["tie", "unanswered", "decided", "applied"].includes(state)) refuse("not-voting");
        if (row.asked && closes === undefined && !ahead(row, tx.now)) refuse("deadline");
      }
      tx.change(decisions, decision, { outcome: null, ...row.asked && { asked: tx.now }, ...closes !== undefined && { closes: until(closes) } });
      const next = tx.need(decisions, decision);
      if (row.asked) ready(next, tx.now);
      else if (closes && !ahead(next, tx.now)) refuse("past");
      return said(decision);
    },
    archiveDecision(tx, input) {
      for (const key of input.decisions) {
        const row = owned(tx, read(tx, key));
        if (row.missingPack) refuse("not-voting");
        clean(tx, row);
        tx.change(decisions, key, { archived: true });
      }
      return input;
    },
    deleteDecision(tx, input) {
      for (const key of input.decisions) {
        const row = owned(tx, read(tx, key));
        if (row.missingPack) refuse("not-voting");
        tx.delete(decisions, row.key);
      }
      return input;
    },
    restoreDecision(tx, input) {
      for (const key of input.decisions) {
        if (tx.visible.fate(decisions, key) === "deleted") {
          const gone = tx.visible.deleted(decisions, key);
          if (gone?.missingPack) refuse("not-voting");
          if (team) owned(tx, gone ?? refuse("not-owner"));
          tx.restore(decisions, key);
        }
        else {
          const row = owned(tx, read(tx, key));
          if (row.missingPack) refuse("not-voting");
          clean(tx, row);
          tx.change(decisions, key, { archived: false });
        }
      }
      return input;
    },
  };
}
