import { itemLink, type Place } from "../../contracts/detail.ts";
import { clipboard } from "../../contracts/services.ts";
import type { By, Context } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { linkAddress, toast, type Words } from "../../ui/index.ts";

const words = { copied: ["已复制链接", "Link copied"] } as const satisfies Record<string, Words>;

export function itemAddress(input: Place, vault: string): string {
  const payload: Place = input.at ? { item: input.item, at: input.at } : { item: input.item };
  return linkAddress(itemLink, payload, vault);
}

export async function copyItemLink(context: Pick<Context, "workspace" | "use" | "has">, input: Place, by: By): Promise<{ readonly link: string }> {
  const link = itemAddress(input, context.workspace.name);
  if (!by.agent) {
    await context.use(clipboard).write({ text: link });
    const here = context.has(screens) ? context.use(screens).here : undefined;
    if (here?.host) toast(here, { key: "detail.copy-link", text: words.copied });
  }
  return { link };
}
