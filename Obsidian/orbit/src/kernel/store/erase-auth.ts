import type { Stamp } from "../declare.ts";
import { canonical, type Act, type ActId, type By } from "./act.ts";
import { targetKey, type Target } from "./erase.ts";
import type { Log } from "./log.ts";

export const ATTEST_OPS = new Set(["guard.hand-over-maintainers", "guard.keep-erases"]);

export type KeyVouch = (key: string, device: string, person: string) => boolean;

export interface EraseRights {
  allows(collection: string): boolean;
  maintains(person: string): boolean | null;
  vouches: KeyVouch;
  wasVouched?: KeyVouch;
  /** False while cards of devices are still to be heard. An erase can't be taken back, so it waits. */
  isCurrent?(): boolean;
}

export function mayErase(rights: EraseRights | undefined, by: By, of: string, made: Stamp | undefined): boolean {
  return !by.agent && !!rights?.allows(of) && !!made &&
    (made.by?.person === by.person || rights.maintains(by.person) === true);
}

export function sharedMarker(act: Act, rights: EraseRights | undefined): boolean {
  return !!rights && !!act.erase && act.via === "window" && !act.by.agent && !act.skips && !act.link && !act.undoes &&
    act.do.every(c => rights.allows(c.in) && !c.old && c.seen.length && Object.keys(c.set).length === 1 && c.set.$gone === true);
}

interface Evidence {
  author?: string | null;
  readonly parents: Set<string>;
}

export async function evidenceFor(
  log: Log,
  targets: readonly Target[],
  handovers?: Act[],
  vouches?: KeyVouch,
  signed: WeakSet<Act> = log.signed,
): Promise<Map<string, Evidence>> {
  const found = new Map<string, Evidence>();
  for (const target of targets) found.set(targetKey(target), { parents: new Set() });
  for await (const act of log.sharedChanges(found, handovers, vouches, signed)) {
    for (const change of act.do) {
      const proof = found.get(targetKey(change));
      if (!proof) continue;
      proof.parents.add(act.act);
      if (!change.made) continue;
      const author = signed.has(act) ? act.by.person : null;
      if (proof.author === undefined || proof.author === author) proof.author = author;
      else proof.author = null;
    }
  }
  return found;
}

export function confirmed(change: Act["do"][number], proof: Evidence, person: string, admin: boolean): boolean {
  return proof.author !== undefined && (admin || proof.author === person) && change.seen.some(id => proof.parents.has(id));
}

function attestedFrom(handovers: readonly Act[], rights: EraseRights): Map<ActId, Set<string>> {
  const attested = new Map<ActId, Set<string>>();
  for (const act of handovers) {
    if (act.by.agent || rights.maintains(act.by.person) !== true) continue;
    for (const change of act.do) {
      if (change.in !== "guard.maintainers" || change.id !== "roster:team") continue;
      for (const [path, value] of Object.entries(change.set)) {
        if (!path.startsWith("terms/") || !value || typeof value !== "object" || Array.isArray(value)) continue;
        const list = (value as { erased?: unknown }).erased;
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (!item || typeof item !== "object" || Array.isArray(item)) continue;
          const { act: id, sum } = item as { act?: unknown; sum?: unknown };
          if (typeof id !== "string" || typeof sum !== "string" || !/^[0-9a-f]{64}$/.test(sum)) continue;
          let sums = attested.get(id);
          if (!sums) attested.set(id, sums = new Set());
          sums.add(sum);
        }
      }
    }
  }
  return attested;
}

export async function reviewShared(
  log: Log,
  markers: readonly Act[],
  rights: EraseRights,
  vouches?: KeyVouch,
  signed: WeakSet<Act> = log.signed,
): Promise<Map<Act, string>> {
  const handovers: Act[] = [];
  const found = await evidenceFor(log, markers.flatMap(act => act.do), handovers, vouches, signed);
  const attested = attestedFrom(handovers, rights);
  const approved = new Map<Act, string>();
  for (const marker of markers) {
    const sum = await log.fullHash(canonical(marker));
    const named = attested.get(marker.act)?.has(sum) === true;
    if (!named && !signed.has(marker)) continue;
    const admin = named || rights.maintains(marker.by.person) === true;
    if (named || marker.do.every(change => confirmed(change, found.get(targetKey(change))!, marker.by.person, admin))) {
      approved.set(marker, sum);
    }
  }
  return approved;
}

export async function unbackedByKey(
  log: Log,
  accepted: ReadonlyMap<ActId, string>,
  rights: EraseRights,
): Promise<Map<ActId, string>> {
  if (!accepted.size || !rights.wasVouched) return new Map();
  const currentSigned = new WeakSet<Act>();
  const markers = await log.sharedMarkers(new Set(accepted.keys()), rights.vouches, currentSigned);
  if (!markers.length) return new Map();
  const backed = await reviewShared(log, markers, rights, rights.vouches, currentSigned);
  const backedIds = new Set<ActId>();
  for (const [marker, sum] of backed) if (accepted.get(marker.act) === sum) backedIds.add(marker.act);
  const unbackedIds = new Set<ActId>();
  for (const marker of markers) {
    const sum = accepted.get(marker.act);
    if (sum && !backedIds.has(marker.act)) unbackedIds.add(marker.act);
  }
  if (!unbackedIds.size) return new Map();
  const priorSigned = new WeakSet<Act>();
  const priorMarkers = await log.sharedMarkers(unbackedIds, rights.wasVouched, priorSigned);
  if (!priorMarkers.length) return new Map();
  const priorBacked = await reviewShared(log, priorMarkers, rights, rights.wasVouched, priorSigned);
  const missing = new Map<ActId, string>();
  for (const [marker, sum] of priorBacked) if (accepted.get(marker.act) === sum) missing.set(marker.act, sum);
  return missing;
}
