import { confirmPeople, places } from "../../contracts/access.ts";
import { Refusal, type Of, type Tx } from "../../kernel/index.ts";
import { folderKey } from "../../shared/home.ts";
import type { Places } from "./places.ts";

export function contactsOf(here: Places) {
  const names = here.contacts(), seen = new Map<string, string>(), ambiguous = new Set<string>();
  for (const [id, name] of names) {
    const label = name.normalize("NFKC").trim().toLowerCase();
    const prior = seen.get(label);
    if (prior) { ambiguous.add(prior); ambiguous.add(id); }
    else seen.set(label, id);
  }
  const known = (id: string) => names.has(id) && !ambiguous.has(id);
  return { names, known };
}

export function inherited(here: Places) {
  return (here.all() ?? []).filter(({ row }) => !row.$.private && here.waits(row));
}

export const confirmHere = (here: Places) => (tx: Tx, input: Of<typeof confirmPeople.input>) => {
  const wanted = new Set(input.paths.map(folderKey)), current = inherited(here).filter(({ path }) => wanted.has(folderKey(path)));
  const changed = () => new Refusal("changed", confirmPeople.refuses.changed);
  if (!wanted.size || new Set(current.map(one => folderKey(one.path))).size !== wanted.size) throw changed();
  const contacts = contactsOf(here);
  for (const { row: seen } of current) {
    const row = tx.get(places, seen.place);
    if (!row || row.$.open.length || row.$.revision !== seen.$.revision) throw changed();
    const names = (field: "owners" | "editors") => row[field].filter(id => tx.wrote(places, row.place, field, id)?.old);
    const owners = names("owners"), editors = names("editors");
    if (![...owners, ...editors].every(contacts.known)) throw new Refusal("unclear", confirmPeople.refuses.unclear);
    const edits = tx.wrote(places, row.place, "edits")?.old ? row.edits : undefined;
    tx.change(places, row.place, {
      ...(owners.length && { owners: { add: owners } }),
      ...(editors.length && { editors: { add: editors } }),
      ...(edits && { edits }),
    });
  }
};
