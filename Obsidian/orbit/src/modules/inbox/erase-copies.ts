import { reports, scrubReports, scrubSnapshots, snapshots, snapshotOf, type Listed, type SettledEntry } from "../../contracts/inbox.ts";
import type { EraseCopyScrubber, EraseRecordTarget } from "../../contracts/erase.ts";
import { Refusal, type Context, type Rec } from "../../kernel/index.ts";

export type InboxEraseTarget = { readonly in: string; readonly id: string };

const tabs = ["waiting", "progress", "away"] as const;

export function targetIds(targets: readonly InboxEraseTarget[]): Set<string> {
  const keys = new Set<string>();
  for (const target of targets) if (target.id) keys.add(target.id);
  return keys;
}

interface EntryLike {
  readonly entry: string;
  readonly round?: string | null;
  readonly item?: string | null;
  readonly links?: { readonly tasks: readonly string[] } | null;
}

export function entryReferences(one: EntryLike, keys: ReadonlySet<string>): boolean {
  if (one.item && keys.has(one.item)) return true;
  if (one.round && keys.has(one.round)) return true;
  if (keys.has(one.entry)) return true;
  const at = one.entry.lastIndexOf("/");
  if (at >= 0 && keys.has(one.entry.slice(at + 1))) return true;
  return !!one.links?.tasks.some(key => keys.has(key));
}

export interface SnapshotScrub {
  readonly removed: number;
  readonly entries: readonly Listed[];
  readonly settled: readonly SettledEntry[];
  readonly all: number;
  readonly counts: { readonly waiting: number; readonly unread: number; readonly away: number };
}

export function scrubSnapshotRow(row: Rec<typeof snapshots>, keys: ReadonlySet<string>): SnapshotScrub {
  const gone = row.entries.filter(one => entryReferences(one, keys));
  const entries = row.entries.filter(one => !entryReferences(one, keys));
  const settled = (row.settled ?? []).filter(one => !entryReferences(one, keys));
  const removed = gone.length + ((row.settled?.length ?? 0) - settled.length);
  const tab = tabs.find(of => snapshotOf(row.workspace, row.person, of) === row.snapshot);
  const unread = gone.filter(one => !one.read).length;
  return {
    removed,
    entries,
    settled,
    all: Math.max(entries.length, row.all - gone.length),
    counts: {
      waiting: tab === "waiting" ? Math.max(0, row.counts.waiting - gone.length) : row.counts.waiting,
      unread: tab === "waiting" ? Math.max(0, row.counts.unread - unread) : row.counts.unread,
      away: tab === "away" ? Math.max(0, row.counts.away - gone.length) : row.counts.away,
    },
  };
}

export function reportMatches(row: Rec<typeof reports>, keys: ReadonlySet<string>): boolean {
  return row.tasks.some(key => keys.has(key));
}

export function createInboxEraseCopy(context: Context): EraseCopyScrubber {
  return {
    count(targets) {
      const keys = targetIds(targets);
      if (!keys.size) return 0;
      let total = 0;
      for (const row of context.all(snapshots)) total += scrubSnapshotRow(row, keys).removed;
      for (const row of context.all(reports)) if (reportMatches(row, keys)) total++;
      return total;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const keys = targetIds(targets);
      if (!keys.size) return { scrubbed: 0 };
      const payload: readonly EraseRecordTarget[] = targets.filter(one => one.id).map(one => ({ in: one.in, id: one.id }));
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const snapshotRows = [...context.all(snapshots)].filter(row => scrubSnapshotRow(row, keys).removed > 0);
        const reportRows = [...context.all(reports)].filter(row => reportMatches(row, keys));
        try {
          let scrubbed = 0;
          if (snapshotRows.length) {
            const done = await context.work.run({ lane: "now", from: context.own }, caller => caller.call(
              scrubSnapshots,
              { snapshots: snapshotRows.map(row => row.snapshot), targets: payload },
              { expect: snapshotRows.map(row => row.$.revision) },
            ));
            scrubbed += done.out.scrubbed;
          }
          signal.throwIfAborted();
          if (reportRows.length) {
            const done = await context.work.run({ lane: "now", from: context.own }, caller => caller.call(
              scrubReports,
              { reports: reportRows.map(row => row.report), targets: payload },
              { expect: reportRows.map(row => row.$.revision) },
            ));
            scrubbed += done.out.scrubbed;
          }
          return { scrubbed };
        } catch (error) {
          if (!(error instanceof Refusal) || (error.code !== "changed" && error.code !== "stale") || tries === 2) throw error;
        }
      }
      return { scrubbed: 0 };
    },
  };
}
