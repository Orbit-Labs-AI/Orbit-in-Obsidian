import type { EraseCopyScrubber, EraseRecordTarget } from "../../contracts/erase.ts";
import { incidentDays, runs, scrubIncidents, scrubRuns, type IncidentDay, type IncidentDayKey, type RunTrace } from "../../contracts/logs.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

function collectKeys(targets: readonly EraseRecordTarget[]): {
  readonly exact: ReadonlySet<string>;
  readonly derivedRequests: ReadonlySet<string>;
} {
  const exact = new Set<string>();
  const derivedRequests = new Set<string>();
  for (const target of targets) {
    if (!target.id) continue;
    exact.add(target.id);
    if (target.id.startsWith("request:")) derivedRequests.add(target.id);
    else if (target.id.startsWith("turn:")) derivedRequests.add("request:" + target.id.slice("turn:".length));
    else if (target.id.startsWith("reading:")) derivedRequests.add("request:" + target.id.slice("reading:".length));
  }
  return { exact, derivedRequests };
}

function runMatches(row: RunTrace, exact: ReadonlySet<string>, derivedRequests: ReadonlySet<string>): boolean {
  if (exact.has(row.run) || exact.has(row.request) || derivedRequests.has(row.request)) return true;
  for (const ref of row.read) {
    if (exact.has(ref.at)) return true;
  }
  for (const ref of row.changed) {
    if (ref.item && exact.has(ref.item)) return true;
  }
  return false;
}

export function createLogsEraseCopy(context: Context): EraseCopyScrubber {
  const findMatches = (targets: readonly EraseRecordTarget[]) => {
    const { exact, derivedRequests } = collectKeys(targets);
    if (!exact.size) {
      return {
        runRows: [] as RunTrace[],
        incidentPatches: [] as { readonly row: IncidentDay; readonly day: IncidentDayKey; readonly entries: readonly string[] }[],
        incidentCount: 0,
      };
    }
    const runRows: RunTrace[] = [];
    for (const row of context.all(runs)) {
      if (runMatches(row, exact, derivedRequests)) runRows.push(row);
    }
    const incidentPatches: { readonly row: IncidentDay; readonly day: IncidentDayKey; readonly entries: readonly string[] }[] = [];
    let incidentCount = 0;
    for (const dayRow of context.all(incidentDays)) {
      const matchedIds: string[] = [];
      for (const [id, entry] of Object.entries(dayRow.entries)) {
        if (entry.item && exact.has(entry.item)) matchedIds.push(id);
      }
      if (matchedIds.length) {
        incidentPatches.push({ row: dayRow, day: dayRow.day, entries: matchedIds });
        incidentCount += matchedIds.length;
      }
    }
    return { runRows, incidentPatches, incidentCount };
  };

  return {
    count(targets) {
      const { runRows, incidentCount } = findMatches(targets);
      return runRows.length + incidentCount;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      let scrubbed = 0;
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const { runRows } = findMatches(targets);
        if (!runRows.length) break;
        const slice = runRows.slice(0, 1_000);
        try {
          const { out } = await context.work.run({ lane: "now", from: context.own }, caller =>
            caller.call(scrubRuns, { runs: slice.map(r => r.run) }, { expect: slice.map(r => r.$.revision) }));
          scrubbed += out.removed;
          break;
        } catch (error) {
          if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && tries < 2) continue;
          throw error;
        }
      }
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const { incidentPatches } = findMatches(targets);
        if (!incidentPatches.length) break;
        const slice = incidentPatches.slice(0, 30);
        try {
          const { out } = await context.work.run({ lane: "now", from: context.own }, caller =>
            caller.call(
              scrubIncidents,
              { incidents: slice.map(p => ({ day: p.day, entries: [...p.entries] })) },
              { expect: slice.map(p => p.row.$.revision) },
            ));
          scrubbed += out.removed;
          break;
        } catch (error) {
          if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && tries < 2) continue;
          throw error;
        }
      }
      return { scrubbed };
    },
  };
}
