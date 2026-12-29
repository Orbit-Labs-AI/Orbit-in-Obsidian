import { canonical, digest, parents, type Act, type ActId, type By, type Change } from "./act.ts";
import type { Revision } from "./record.ts";

export type Target = Pick<Change, "in" | "id">;
export interface ErasePlan {
  readonly by: By;
  readonly scope: "private" | "shared";
  readonly targets: readonly Target[];
  readonly revisions: ReadonlyMap<string, Revision>;
  readonly attachments?: readonly string[];
  readonly req?: string;
  readonly sum?: string;
  readonly onCommitted?: (act: ActId) => void;
}
export interface EraseResult {
  readonly act: ActId;
  readonly rewrittenFiles: number;
  readonly pendingRemovals: number;
  readonly removedAttachments: number;
}
export interface RedactResult {
  readonly rewrittenFiles: number;
  readonly removedFiles: number;
  readonly pendingRemovals: number;
}
export interface PendingEraseDeviceInfo {
  readonly device: string;
  readonly scope: "private" | "shared";
  readonly files: number;
  readonly since: string;
}
export interface EraseStatusInfo {
  readonly erasedRecords: number;
  readonly pendingOwnRemovals: number;
  readonly pendingDevices: readonly PendingEraseDeviceInfo[];
  readonly restoredBackupFiles: number;
}
export interface Rule {
  readonly eraseActs: ReadonlySet<ActId>;
  readonly targets: ReadonlySet<string>;
}
export const targetKey = (target: Target) => target.in + "/" + target.id;

export function jobOf(act: Act, name: (id: ActId) => ActId): string {
  if (act.redacted?.job) return act.redacted.job;
  const sort = (ids: readonly string[] = []) => [...new Set(ids.map(name))].sort();
  return digest(canonical(act.do.map(c => [c.in, c.id, !!c.made, sort(c.seen), c.old ?? null,
    Object.keys(c.set).sort().map(p => [p, c.set[p], sort(c.over?.[p]), Object.entries(c.for?.[p] ?? {}).sort(([a], [b]) => a < b ? -1 : 1).map(([k, ids]) => [k, sort(ids)])])])));
}

export function redact(act: Act, erased: ReadonlyMap<string, ActId | ReadonlySet<ActId>>, name: (id: ActId) => ActId): Act {
  if (!erased.size || act.erase) return act;
  let changed = false;
  const by = new Set(act.redacted?.by);
  const changes = act.do.map(change => {
    const entry = erased.get(targetKey(change));
    const cause = typeof entry === "string" ? entry : entry?.values().next().value;
    if (!cause || change.redacted) return change;
    changed = true;
    by.add(cause);
    const sum = digest(canonical(change));
    const gone = Object.hasOwn(change.set, "$gone");
    return {
      in: change.in, id: change.id, ...(change.made && { made: true as const }),
      seen: [...new Set(parents(change))],
      ...(gone ? { set: change.set, ...(change.over && { over: change.over }), ...(change.for && { for: change.for }) } : { set: { $redacted: sum } }),
      redacted: { by: cause, sum },
    };
  });
  if (!changed) return act;
  const { words, out, ...rest } = act;
  return { ...rest, do: changes, redacted: {
    by: [...by].sort(), sum: act.redacted?.sum ?? digest(canonical(act)),
    ...(act.req && { job: jobOf(act, name) }),
  } };
}

export function validRedaction(original: Act, candidate: Act, rule: Rule, name: (id: ActId) => ActId): boolean {
  if (!candidate.redacted || original.act !== candidate.act || candidate.do.length !== original.do.length) return false;
  const allowed = new Map<string, ActId>();
  for (const change of candidate.do) if (change.redacted) {
    if (!rule.targets.has(targetKey(change)) || !rule.eraseActs.has(change.redacted.by)) return false;
    allowed.set(targetKey(change), change.redacted.by);
  }
  return allowed.size > 0 && canonical(redact(original, allowed, name)) === canonical(candidate);
}
