import {
  decisionModule, decisionRefusals, decisions, standing, updateDecision, wordingOf,
  type Decision, type DecisionKey, type Option, type Point,
} from "../../contracts/decision.ts";
import { updateTask } from "../../contracts/task.ts";
import { digest, Refusal, type Implementation, type Of, type Tx } from "../../kernel/index.ts";
import { endOfDay, isDay } from "../../shared/day.ts";

type Change = Of<typeof updateDecision.input>;
type Writes = Omit<Implementation<typeof decisionModule>["operations"], "getDecision" | "listDecisions" | "openDecisions">;
const refuse = (code: keyof typeof decisionRefusals): never => { throw new Refusal(code, decisionRefusals[code]); };
const until = (value?: string | null) => value && isDay(value) ? endOfDay(value) : value ?? null;
const said = (key: DecisionKey) => ({ decisions: [key] });

function editable(tx: Tx, key: DecisionKey) {
  const row = tx.need(decisions, key);
  if (row.archived) refuse("archived");
  if (row.$.open.some(one => !("field" in one) || ["question", "options", "outcome", "same"].includes(one.field.split("/")[0]!))) refuse("competing");
  return row;
}

function check(row: Decision) {
  if (!row.question.trim()) refuse("untitled");
  const words = row.options.map(one => one.words.normalize("NFC").trim().replace(/\s+/gu, " "));
  if (words.some(one => !one)) refuse("no-option");
  if (new Set(words).size !== words.length) refuse("same-option");
  if (row.points.some(point => !row.options.some(option => option.id === point.option))) refuse("no-option");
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

export function writes(device: string): Writes {
  return {
    createDecision(tx, { question, options, waiting, closes, priority, ...rest }) {
      const added = alternatives(device, options ? { options: { add: options } } : {});
      const key = tx.create(decisions, { ...rest, question: question.trim(), options: added.options.add, points: added.points.add, archived: false, priority: priority ?? "none", closes: until(closes) });
      check(tx.need(decisions, key));
      if (waiting?.length) tx.do(updateTask, { tasks: waiting, set: { prerequisites: { add: [key] } } });
      return said(key);
    },
    updateDecision(tx, { decision: key, set, closes, options, points }) {
      const row = editable(tx, key);
      const change = alternatives(device, { ...options && { options }, ...points && { points } }, row);
      tx.change(decisions, key, { ...set, ...change, ...set?.question !== undefined && { question: set.question.trim() }, ...closes !== undefined && { closes: until(closes) } });
      const next = tx.need(decisions, key);
      check(next);
      if (set?.replaces?.add) {
        const seen = new Set(next.replaces);
        for (const id of seen) {
          if (id === key) refuse("circle");
          for (const earlier of tx.get(decisions, id)?.replaces ?? []) seen.add(earlier);
        }
      }
      if (row.outcome && (options || set?.question !== undefined)) {
        const from = wordingOf(row), to = wordingOf(next);
        if (tx.by.agent && (from !== to || !standing(row))) refuse("decided");
        if (standing(row) && from !== to) {
          if (!row.outcome.options.every(id => next.options.some(one => one.id === id))) refuse("decided");
          tx.change(decisions, key, { same: { add: [{ from, to }] } });
        }
      }
      return said(key);
    },
    conclude(tx, { decision, wording, outcome = [], words, reason, again }) {
      const row = editable(tx, decision);
      if (wording !== wordingOf(row)) refuse("reworded");
      if (standing(row)) refuse("decided");
      for (const other of tx.all(decisions)) if (other.replaces.includes(decision)) refuse("replaced");
      if (!!outcome.length === !!words?.trim()) refuse("nothing-chosen");
      if (new Set(outcome).size !== outcome.length || outcome.some(id => !row.options.some(one => one.id === id))) refuse("no-option");
      tx.change(decisions, decision, { outcome: { options: outcome, wording, ...words?.trim() && { words: words.trim() } }, ...reason !== undefined && { reason }, ...again !== undefined && { again } });
      return said(decision);
    },
    reopenDecision(tx, { decision }) {
      editable(tx, decision);
      tx.change(decisions, decision, { outcome: null });
      return said(decision);
    },
    archiveDecision(tx, input) {
      for (const key of input.decisions) tx.change(decisions, key, { archived: true });
      return input;
    },
    deleteDecision(tx, input) {
      for (const key of input.decisions) tx.delete(decisions, key);
      return input;
    },
    restoreDecision(tx, input) {
      for (const key of input.decisions) {
        if (tx.fate(decisions, key) === "deleted") tx.restore(decisions, key);
        else tx.change(decisions, key, { archived: false });
      }
      return input;
    },
  };
}
