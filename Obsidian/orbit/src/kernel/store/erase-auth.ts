import type { Stamp } from "../declare.ts";
import type { Act, By } from "./act.ts";
import { targetKey, type Target } from "./erase.ts";
import type { Log } from "./log.ts";
import { stampOf } from "./seen.ts";

export interface EraseRights {
  allows(collection: string): boolean;
  maintains(person: string): boolean | null;
  maintained(wrote: Stamp): boolean | null;
  vouches(key: string, device: string, person: string): boolean;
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

export async function evidenceFor(log: Log, targets: readonly Target[]): Promise<Map<string, Evidence>> {
  const found = new Map<string, Evidence>();
  for (const target of targets) found.set(targetKey(target), { parents: new Set() });
  for await (const act of log.sharedChanges(found)) {
    for (const change of act.do) {
      const proof = found.get(targetKey(change));
      if (!proof) continue;
      proof.parents.add(act.act);
      if (!change.made) continue;
      const author = log.signed.has(act) ? act.by.person : null;
      if (proof.author === undefined || proof.author === author) proof.author = author;
      else proof.author = null;
    }
  }
  return found;
}

export function confirmed(change: Act["do"][number], proof: Evidence, person: string, admin: boolean): boolean {
  return proof.author !== undefined && (admin || proof.author === person) && change.seen.some(id => proof.parents.has(id));
}

export async function reviewShared(log: Log, markers: readonly Act[], rights: EraseRights): Promise<Set<Act>> {
  const found = await evidenceFor(log, markers.flatMap(act => act.do));
  return new Set(markers.filter(marker => {
    const admin = rights.maintained(stampOf(marker)) === true;
    return marker.do.every(change => confirmed(change, found.get(targetKey(change))!, marker.by.person, admin));
  }));
}
