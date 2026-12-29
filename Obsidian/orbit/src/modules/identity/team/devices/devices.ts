import { identityLink, type DeviceRow, type Here, type Members, type PersonId, type trustDevice } from "../../../../contracts/identity.ts";
import type { Of } from "../../../../kernel/index.ts";
import { linkAddress } from "../../../../ui/index.ts";
import { stops, trust, type AdminCheck, type Found, type List, type Me, type Row } from "../../rules.ts";

export function invitation(key: string, here: Here, vault: string) {
  return { address: linkAddress(identityLink, { source: key, invitedBy: here.called || here.name }, vault) };
}

export const available = (row: DeviceRow) =>
  row.is === "waiting" && !!row.code && !!row.person && !row.former && !row.removedBefore && !row.stoppedBy.length;

export function colleague(members: Members, id: PersonId, me: PersonId, invitedBy?: string) {
  const claim = members.of(id);
  const owner = claim?.stands === "disputed" ? members.of(claim.key) : claim;
  const confirmed = owner?.stands === "confirmed" && owner.key === claim?.key ? owner : null;
  if (id === me || confirmed?.me || confirmed?.key === me) return null;
  /** A yes to somebody whose claim nobody disputes is a yes to the entry that he joined under. The invitation names him until his own entry counts here. */
  return { person: confirmed?.key ?? (claim?.stands === "says-so" ? claim.key : id), name: confirmed?.name || claim?.name || invitedBy };
}

export function acceptDevices(before: List, me: Me, input: Of<typeof trustDevice.input>, found: Found, team: boolean, admin: AdminCheck = null) {
  const also = input.also ?? [];
  if (also.length && !team) return "unknown";
  const list = new Map(before), rows: Row[] = [], keys = new Set<string>();
  for (const { key, seen } of [input, ...also]) {
    if (keys.has(key)) return "taken";
    if (also.length && stops(list, me, key).length) return "look-again";
    const row = trust(list, me, key, found.get(key), input.person ?? me.person, seen ?? [], admin);
    if (typeof row === "string") return row;
    keys.add(key);
    list.set(key, row);
    rows.push(row);
  }
  return rows;
}
