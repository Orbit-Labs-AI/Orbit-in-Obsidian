import { getPage as getPageOp, listPages as listPagesOp, myPages, pages, setPage as setPageOp, type PageItem } from "../../contracts/metrics.ts";
import { looking, Refusal, type Context, type Eye, type Key, type Of } from "../../kernel/index.ts";

type PageRef = Key<"page">;
type ListInput = Of<typeof listPagesOp.input>;
type GetInput = Of<typeof getPageOp.input>;
type SetInput = Of<typeof setPageOp.input>;

const refuses = setPageOp.refuses!;

export function listPageRows(context: Context, input: ListInput, look: Eye) {
  const scope = input.scope ?? "all", rows: { page: string; name: string; scope: "mine" | "shared"; mine: boolean; owner?: string; items: number }[] = [];
  if (scope !== "shared") for (const row of look.all(myPages)) {
    if (row.owner !== look.by.person) continue;
    rows.push({ page: row.page, name: row.name, scope: "mine", mine: true, owner: row.owner, items: row.items.length });
  }
  if (scope !== "mine" && context.workspace.kind === "team") for (const row of look.all(pages)) {
    rows.push({ page: row.page, name: row.name, scope: "shared", mine: false, items: row.items.length });
  }
  return { pages: rows };
}

export function readPage(context: Context, input: GetInput, look: Eye) {
  const key = input.page as PageRef, own = look.get(myPages, key);
  if (own) {
    if (own.owner !== look.by.person) throw new Refusal("denied", refuses.denied!);
    return { page: own.page, name: own.name, scope: "mine" as const, mine: true, owner: own.owner, items: own.items };
  }
  const shared = context.workspace.kind === "team" ? look.get(pages, key) : undefined;
  if (shared) return { page: shared.page, name: shared.name, scope: "shared" as const, mine: false, items: shared.items };
  throw new Refusal("no-page", refuses["no-page"]!);
}

export function savePage(context: Context) {
  return looking<SetInput, { page: string }, never, { readonly key: PageRef | null }>({
    async look(input, eye) {
      if (!input.name.trim()) throw new Refusal("unnamed", refuses.unnamed!);
      if (input.scope === "shared") {
        if (context.workspace.kind !== "team") throw new Refusal("not-shared", refuses["not-shared"]!);
        if (context.role() !== "maintainer") throw new Refusal("not-maintainer", refuses["not-maintainer"]!);
        if (input.page === undefined) return { key: null };
        const key = input.page as PageRef, row = eye.get(pages, key);
        if (!row) throw new Refusal("no-page", refuses["no-page"]!);
        if (input.if !== undefined && String(row.$.revision) !== input.if) throw new Refusal("stale", refuses.stale!);
        return { key };
      }
      if (input.page === undefined) return { key: null };
      const key = input.page as PageRef, row = eye.get(myPages, key);
      if (!row) throw new Refusal("no-page", refuses["no-page"]!);
      if (row.owner !== eye.by.person) throw new Refusal("not-yours", refuses["not-yours"]!);
      if (input.if !== undefined && String(row.$.revision) !== input.if) throw new Refusal("stale", refuses.stale!);
      return { key };
    },
    do(tx, input, seen) {
      const name = input.name.trim(), items: readonly PageItem[] = input.items;
      if (input.scope === "shared") {
        if (seen.key) { tx.change(pages, seen.key, { name, items }); return { page: seen.key }; }
        return { page: tx.create(pages, { name, items }) };
      }
      if (seen.key) { tx.change(myPages, seen.key, { name, items }); return { page: seen.key }; }
      return { page: tx.create(myPages, { name, owner: tx.by.person, items }) };
    },
  });
}
