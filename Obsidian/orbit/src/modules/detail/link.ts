import { itemLink, type Place } from "../../contracts/detail.ts";
import { clipboard } from "../../contracts/services.ts";
import type { Context } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { linkAddress, toast, type Words } from "../../ui/index.ts";

const words = { copied: ["已复制链接", "Link copied"] } as const satisfies Record<string, Words>;

export function itemAddress(input: Place, vault: string): string {
  const payload: Place = input.at ? { item: input.item, at: input.at } : { item: input.item };
  return linkAddress(itemLink, payload, vault);
}

export async function copyItemLink(context: Pick<Context, "workspace" | "use" | "has">, input: Place): Promise<string> {
  const address = itemAddress(input, context.workspace.name);
  await context.use(clipboard).write({ text: address });
  const here = context.has(screens) ? context.use(screens).here : undefined;
  if (here?.host) toast(here, { key: "detail.copy-link", text: words.copied });
  return address;
}
