import { readingOf, readings, type alphainoModule } from "../../contracts/alphaino.ts";
import { packer, type Packer, type SourceStanding } from "../../contracts/context.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import type { Context, Implementation, Item, Look } from "../../kernel/index.ts";

type Handler = Implementation<typeof alphainoModule>["operations"]["getSources"];

export function hasPrivateSources(look: Pick<Look, "get">, request: RequestKey | null): boolean {
  if (!request) return false;
  const row = look.get(readings, readingOf(request));
  return !!row?.$.private && row.sources.some(source => source.private);
}

export function sourceHandlers(context: Context): { readonly getSources: Handler } {
  let items: readonly Item<Record<never, never>, Packer>[] = [];
  const ready = new Promise<void>(resolve => {
    context.defer(context.items(packer, now => { items = now; resolve(); }));
  });

  const loadPacker = async (): Promise<Packer | undefined> => {
    await ready;
    const [one] = items;
    return one ? one.code ?? one.load() : undefined;
  };

  return {
    async getSources({ request }, eye) {
      const row = eye.get(readings, readingOf(request));
      if (!row || !row.$.private) return { sources: [], left: 0, earlier: 0 };
      if (!row.sources.length) return { sources: [], left: row.left, earlier: row.earlier };
      const code = await loadPacker();
      const checked: readonly SourceStanding[] = code?.check
        ? await code.check(eye, row.sources.map(({ address, revision }) => ({ address, revision })))
        : row.sources.map(() => ({ title: null, state: "not-allowed" as const }));
      const own = eye.by.person === context.me;
      const sources = row.sources.map((source, index) => {
        const standing = checked[index] ?? { title: null, state: "not-allowed" as const };
        if (standing.state === "not-allowed" || (source.private && !own)) {
          return { n: source.n, cited: source.cited, title: null, address: null, state: "not-allowed" as const };
        }
        return {
          n: source.n,
          cited: source.cited,
          title: standing.title ?? (source.title || null),
          address: source.address,
          state: standing.state,
        };
      });
      return { sources, left: row.left, earlier: row.earlier };
    },
  };
}
