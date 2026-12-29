import type { Card, CardOf, DeviceId, Member, PersonId } from "../../../contracts/identity.ts";
import { fill, type Words } from "../../../ui/index.ts";
import { isOld, oldDisplayName, oldName, type List, type Me, type Row } from "../rules.ts";
import { W } from "./words.ts";

export interface Around {
  readonly list: List;
  readonly me: Me;
  readonly team: boolean;
  readonly claimOf: (device: DeviceId, person: PersonId) => Card | undefined;
  /** Whom the list of members has under this ID, in a team. */
  readonly member?: (id: PersonId) => Member | null;
}

const ANSWERED: Readonly<Record<Exclude<Member["stands"], "confirmed">, Words>> = {
  "says-so": W.saysSo, disputed: W.disputed, nobody: W.listed, "in-a-note": W.inNote,
};

/** What I have answered here about a device; a yes counts before anything else that was said about it. */
function answeredHere(list: List, device: DeviceId): Row | undefined {
  const all = [...list.values()].filter(row => !row.self && !isOld(row.source) && row.card?.device === device && row.answer !== null);
  return all.find(row => row.answer === "yes") ?? all.find(row => row.whose !== null) ?? all[0];
}

function ofDevice(row: Row, name: string, { me, team, member }: Around): Words {
  const device = { device: name };
  if (row.answer === "no" || row.whose === null) return fill(W.notMine, device);
  if (row.whose === me.person) return fill(row.gone ? W.mineRemoved : row.answer === "words" ? W.mineByWord : W.mine, device);
  if (!team) return fill(W.notMine, device);
  return fill(row.gone ? W.hisRemoved : W.his, { ...device, who: member?.(row.whose)?.name || row.card?.called || name });
}

/** The device that wrote it, as it is known here: my answer about it, and its card. */
export function writtenOn({ device, person }: CardOf, { list, me, claimOf }: Around): { readonly row: Row | undefined; readonly card: Card | undefined } {
  if (!device || device === me.device) return { row: undefined, card: undefined };
  const row = answeredHere(list, device);
  return { row, card: row?.card ?? claimOf(device, person) };
}

/** Why this name stands there: what wrote it, then who said whose that is. It repeats what is known here and decides nothing. */
export function why(of: CardOf, around: Around): readonly Words[] {
  const { list, me, team, member } = around, because: Words[] = [], someone = team && member ? member(of.person) : null;
  const itself = () => { if (someone && !someone.me && someone.stands !== "confirmed") because.push(fill(ANSWERED[someone.stands], { who: someone.name })); };
  if (of.old) {
    const [edition] = of.old.split("/"), row = list.get(oldName(of.old, of.person));
    because.push(edition === "personal" && of.person === "me" ? W.oldPersonal : fill(W.oldNamed, { name: oldDisplayName(of.old, of.person) }));
    if (row?.whose === me.person) because.push(W.oldMine);
    else itself();
    return because;
  }
  if (of.device === me.device) because.push(of.person === me.person ? W.here : W.hereBefore);
  else if (of.device) {
    const { row, card } = writtenOn(of, around);
    if (row && card) because.push(ofDevice(row, card.name, around));
    else {
      because.push(card ? fill(team ? W.openInTeam : W.open, { device: card.name }) : W.silent);
      itself();
    }
  } else itself();
  return because;
}
