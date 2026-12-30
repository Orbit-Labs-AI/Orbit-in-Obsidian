import { localRights, type Actor, type SightRule } from "../../contracts/access.ts";
import type { AnyCollection, By, Context, Contract } from "../../kernel/index.ts";
import { known } from "./effects.ts";

export function sightOf(context: Context, registered?: ReadonlySet<AnyCollection>, listed?: Actor["listed"]) {
  const rules = new Map<string, SightRule | null>();
  return {
    add(owner: Contract, rule: SightRule) {
      if (context.workspace.kind === "solo" && !rule.solo) return;
      const { id } = rule.of;
      rules.set(id, !rules.has(id) && owner.collections?.includes(rule.of) ? rule : null);
    },
    reads(of: AnyCollection, forChanges: readonly AnyCollection[]) {
      const rule = rules.get(of.id);
      const declared = rule ? (registered ? rule.reads.filter(col => registered.has(col)) : rule.reads) : [];
      if (!declared.length) return forChanges;
      return forChanges.length ? [...new Set([...declared, ...forChanges])] : declared;
    },
    sees(by: By, of: AnyCollection, key: string): boolean {
      const rule = rules.get(of.id);
      if (rule === undefined) return true;
      if (!rule || rule.of !== of) return false;
      const row = known(context, of, key, true);
      if (!row) return false;
      const other = (collection: AnyCollection, id: string) => {
        if ((collection !== of || id !== key) && !rule.reads.includes(collection)) throw new Error("Undeclared visibility dependency");
        if (registered && !registered.has(collection)) return null;
        return known(context, collection, id);
      };
      return rule.may({ ...row, key, other }, {
        ...by, ...localRights(context, by), listed, device: context.device, now: context.now(), restores: false,
      });
    },
  };
}
