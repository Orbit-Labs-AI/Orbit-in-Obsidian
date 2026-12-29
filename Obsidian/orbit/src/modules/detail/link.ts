import { itemLink, listChanges, type Place } from "../../contracts/detail.ts";
import { clipboard } from "../../contracts/services.ts";
import { Refusal, type Context, type Eye } from "../../kernel/index.ts";
import { privateWords } from "../../shared/private.ts";
import { screens } from "../../ui/host.ts";
import { linkAddress, toast, type Words } from "../../ui/index.ts";
import type { Home } from "./page.ts";

const words = { copied: ["已复制链接", "Link copied"] } as const satisfies Record<string, Words>;

export function itemAddress(input: Place, vault: string): string {
  const payload: Place = input.at ? { item: input.item, at: input.at } : { item: input.item };
  return linkAddress(itemLink, payload, vault);
}

export async function copyItemLink(
  context: Pick<Context, "workspace" | "use" | "has">,
  input: Place,
  turn: Pick<Eye, "by" | "get" | "deleted">,
  homes: ReadonlyMap<string, Home>,
): Promise<{ readonly link: string }> {
  const home = homes.get(input.item.split(":", 1)[0]!);
  if (home) {
    const row = turn.get(home.of, input.item) ?? turn.deleted(home.of, input.item);
    if (!row) throw new Refusal("missing", listChanges.refuses.missing);
    if (row.$.private) throw new Refusal("private", privateWords.noLink);
  }
  const link = itemAddress(input, context.workspace.name);
  if (!turn.by.agent) {
    await context.use(clipboard).write({ text: link });
    const here = context.has(screens) ? context.use(screens).here : undefined;
    if (here?.host) toast(here, { key: "detail.copy-link", text: words.copied });
  }
  return { link };
}
