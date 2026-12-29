import { acts, kinds, type Kind, type KindCode, type KindData, type NoteAct } from "../../contracts/component.ts";
import type { Context, Item } from "../../kernel/index.ts";
import { kindsFor, type Knows } from "../../shared/block/read.ts";

export function declarations(context: Context): () => Promise<Knows> {
  let active: readonly Item<KindData, KindCode>[] = [];
  const offered = new Map<string, NoteAct>();
  context.defer(context.items(kinds, items => { active = items; }));
  context.defer(context.items(acts, items => {
    offered.clear();
    for (const item of items) offered.set(item.data.operation.id, item.data);
  }));
  return async () => {
    const workspace = context.workspace.kind === "solo" ? "alone" : "team";
    const loaded = await Promise.all(active.map(async item => {
      const code = item.code ?? await item.load();
      return code && active.includes(item) ? { ...item.data, ...code } : null;
    }));
    return {
      workspace, kinds: kindsFor(loaded.filter((one): one is Kind => one !== null), workspace),
      act: id => offered.get(id) ?? null, acts: () => [...offered.keys()],
    };
  };
}
