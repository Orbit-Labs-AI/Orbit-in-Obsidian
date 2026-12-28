import { workers } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import type { CatalogueSnapshot } from "../../shared/model/catalogue.ts";

export function lister(context: Context): () => Promise<CatalogueSnapshot> {
  let listed: Promise<CatalogueSnapshot> | undefined;
  const ask = () => context.work.run({ signal: context.signal }, async caller => {
    const channel = context.use(workers, caller).start("alphaino", caller.signal);
    channel.post({ kind: "list" });
    for await (const message of channel.messages) {
      const answer = message as { readonly kind: "catalogue"; readonly snapshot: CatalogueSnapshot } | { readonly kind: "refused" };
      if (answer.kind === "catalogue") return answer.snapshot;
      if (answer.kind === "refused") break;
    }
    throw new Refusal("failed", { zh: "读不到模型目录。", en: "The list of models could not be read." });
  });
  return () => listed ??= ask().catch(error => { listed = undefined; throw error; });
}
