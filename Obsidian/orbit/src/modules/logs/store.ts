import {
  clearIncidents, clearRuns, incidentDays, logLimits, recordIncident, recordRun, runs, scrubIncidents, scrubRuns,
  type IncidentDayKey, type IncidentEntry, type RunChangedRef, type RunReadRef,
} from "../../contracts/logs.ts";
import { digest, Refusal, type Context, type Day, type Of, type Tx } from "../../kernel/index.ts";
import { clip, dayOf, normalizeAddress, normalizeItemKey } from "./sanitize.ts";

const MAX_DROPPED = 1_000_000;
const MAX_STEPS = 10_000;

export const incidentDayKey = (date: Day): IncidentDayKey => `day:${date}` as IncidentDayKey;

const notAllowed = () => new Refusal("not-allowed", recordIncident.refuses["not-allowed"]);

function assertProgramOwner(tx: Tx, me: string): void {
  if (tx.by.agent || tx.by.person !== me) throw notAllowed();
}

function makeIncidentId(at: string, existing: Readonly<Record<string, IncidentEntry>>, seed: string): string {
  const ms = Date.parse(at);
  const timePart = Number.isFinite(ms) ? Math.max(0, Math.trunc(ms)).toString(36).padStart(9, "0") : "000000000";
  const hash = digest(`${at}|${seed}`).slice(0, 8);
  let seq = 0;
  let id = `${timePart}-${seq.toString(36).padStart(3, "0")}-${hash}`;
  while (Object.hasOwn(existing, id)) {
    seq++;
    id = `${timePart}-${seq.toString(36).padStart(3, "0")}-${hash}`;
  }
  return id;
}

function sanitizeReadRefs(refs: readonly RunReadRef[]): readonly RunReadRef[] {
  return refs.slice(0, logLimits.readRefs).map(ref => ({
    at: normalizeAddress(ref.at, logLimits.address),
    kind: clip(ref.kind, 40) || "other",
    title: clip(ref.title, logLimits.title),
    private: ref.private,
  }));
}

function sanitizeChangedRefs(refs: readonly RunChangedRef[]): readonly RunChangedRef[] {
  return refs.slice(0, logLimits.changedActs).map(ref => {
    const item = ref.item !== undefined ? normalizeItemKey(ref.item, logLimits.address) : undefined;
    return {
      act: ref.act,
      op: clip(ref.op, logLimits.op),
      ...(item !== undefined && { item }),
      title: clip(ref.title, logLimits.title),
    };
  });
}

export function createStoreHandlers(context: Pick<Context, "me">) {
  return {
    clearIncidents(tx: Tx): Of<typeof clearIncidents.output> {
      if (tx.by.agent || tx.by.person !== context.me) {
        throw new Refusal("person-only", clearIncidents.refuses["person-only"]);
      }
      let clearedDays = 0;
      let clearedEntries = 0;
      for (const row of [...tx.all(incidentDays)]) {
        clearedDays++;
        clearedEntries += Object.keys(row.entries).length;
        tx.delete(incidentDays, row.day);
      }
      return { clearedDays, clearedEntries };
    },

    scrubIncidents(tx: Tx, input: Of<typeof scrubIncidents.input>): Of<typeof scrubIncidents.output> {
      assertProgramOwner(tx, context.me);
      let removed = 0;
      for (const patch of input.incidents) {
        const dayRow = tx.get(incidentDays, patch.day);
        if (!dayRow) continue;
        const removeSet = new Set(patch.entries.filter(id => Object.hasOwn(dayRow.entries, id)));
        if (!removeSet.size) continue;
        removed += removeSet.size;
        const remaining = Object.keys(dayRow.entries).filter(id => !removeSet.has(id));
        if (!remaining.length) {
          tx.delete(incidentDays, patch.day);
        } else {
          const entriesPatch: Record<string, IncidentEntry | null> = {};
          for (const id of removeSet) entriesPatch[id] = null;
          tx.change(incidentDays, patch.day, { entries: entriesPatch });
        }
      }
      return { removed };
    },

    scrubRuns(tx: Tx, input: Of<typeof scrubRuns.input>): Of<typeof scrubRuns.output> {
      assertProgramOwner(tx, context.me);
      let removed = 0;
      for (const runKey of input.runs) {
        if (tx.get(runs, runKey)) {
          tx.delete(runs, runKey);
          removed++;
        }
      }
      return { removed };
    },

    clearRuns(tx: Tx): Of<typeof clearRuns.output> {
      if (tx.by.agent || tx.by.person !== context.me) {
        throw new Refusal("person-only", clearRuns.refuses["person-only"]);
      }
      let cleared = 0;
      for (const row of [...tx.all(runs)]) {
        cleared++;
        tx.delete(runs, row.run);
      }
      return { cleared };
    },

    recordIncident(tx: Tx, input: Of<typeof recordIncident.input>): Of<typeof recordIncident.output> {
      assertProgramOwner(tx, context.me);
      const at = input.at ?? tx.now;
      const date = dayOf(at, tx.now);
      const dayKey = incidentDayKey(date);
      const op = input.op !== undefined ? clip(input.op, logLimits.op) : undefined;
      const person = input.person !== undefined ? clip(input.person, 80) : undefined;
      const agent = input.agent !== undefined ? clip(input.agent, 80) : undefined;
      const item = input.item !== undefined ? normalizeItemKey(input.item, logLimits.address) : undefined;
      const entry: IncidentEntry = {
        at,
        kind: input.kind,
        where: clip(input.where, logLimits.where) || "orbit",
        code: clip(input.code, logLimits.code) || "unknown",
        ...(op ? { op } : {}),
        ...(person ? { person } : {}),
        ...(agent ? { agent } : {}),
        ...(item ? { item } : {}),
        message: clip(input.message, logLimits.message),
        private: input.private === true,
      };
      const existing = tx.get(incidentDays, dayKey);
      const current = existing?.entries ?? {};
      const id = makeIncidentId(at, current, `${entry.where}|${entry.code}|${entry.op ?? ""}|${entry.message}`);

      if (!existing) {
        tx.create(incidentDays, { date, dropped: 0, entries: { [id]: entry } }, { key: dayKey });
        return { day: dayKey, id, trimmed: 0 };
      }

      const keys = Object.keys(current);
      const overflow = Math.max(0, keys.length + 1 - logLimits.incidentsPerDay);
      const patchEntries: Record<string, IncidentEntry | null> = { [id]: entry };
      if (overflow > 0) {
        const oldest = keys
          .toSorted((a, b) => {
            const atA = current[a]!.at;
            const atB = current[b]!.at;
            return atA < atB ? -1 : atA > atB ? 1 : a < b ? -1 : a > b ? 1 : 0;
          })
          .slice(0, overflow);
        for (const oldId of oldest) patchEntries[oldId] = null;
      }
      tx.change(incidentDays, dayKey, {
        dropped: Math.min(MAX_DROPPED, existing.dropped + overflow),
        entries: patchEntries,
      });
      return { day: dayKey, id, trimmed: overflow };
    },

    recordRun(tx: Tx, input: Of<typeof recordRun.input>): Of<typeof recordRun.output> {
      assertProgramOwner(tx, context.me);
      const existing = tx.get(runs, input.run);
      const question = clip(input.question, logLimits.question);
      const read = input.read !== undefined ? sanitizeReadRefs(input.read) : undefined;
      const changed = input.changed !== undefined ? sanitizeChangedRefs(input.changed) : undefined;
      const model = input.model === undefined ? undefined : input.model === null ? null : clip(input.model, 200);
      const why = input.why === undefined ? undefined : input.why === null ? null : clip(input.why, logLimits.code);
      const touchesPrivate = input.private === true || (read?.some(ref => ref.private) ?? false);

      if (!existing) {
        tx.create(runs, {
          request: input.request,
          agent: clip(input.agent, 80),
          person: clip(input.person, 80),
          day: dayOf(input.started, tx.now),
          started: input.started,
          ...(input.ended != null && { ended: input.ended }),
          outcome: input.outcome,
          ...(why != null && { why }),
          ...(model != null && { model }),
          question,
          read: read ?? [],
          changed: changed ?? [],
          steps: Math.min(MAX_STEPS, input.steps ?? 0),
          private: touchesPrivate,
        }, { key: input.run });
        return { run: input.run };
      }

      const nextPrivate = existing.private || touchesPrivate;
      tx.change(runs, input.run, {
        ...(input.ended !== undefined && { ended: input.ended }),
        outcome: input.outcome,
        ...(why !== undefined && { why }),
        ...(model !== undefined && { model }),
        ...(question && { question }),
        ...(read !== undefined && { read }),
        ...(changed !== undefined && { changed }),
        ...(input.steps !== undefined && { steps: Math.min(MAX_STEPS, Math.max(existing.steps, input.steps)) }),
        ...(nextPrivate !== existing.private && { private: nextPrivate }),
      });
      return { run: input.run };
    },
  };
}
