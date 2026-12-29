import { itemLink } from "../../contracts/detail.ts";
import { find, limits, type Answer, type Found, type searchModule } from "../../contracts/search.ts";
import { clipboard } from "../../contracts/services.ts";
import { Refusal, type Context, type Implementation } from "../../kernel/index.ts";
import { linkAddress } from "../../ui/index.ts";

function line(found: Found, vault: string): string {
  const label = found.title.replace(/[\r\n]+/g, " ").replace(/[\\[\]<>*_\x60]/g, "\\$&");
  if (found.item) {
    const address = linkAddress(itemLink, { item: found.item }, vault);
    return `- [${label}](<${address}>)`;
  }
  if (!found.file) throw new Refusal("missing", { zh: "这条结果已失效。", en: "This result is no longer available." });
  if (/[\r\n#\[\]|^]/.test(found.file)) return `- [${label}](<${found.file.split("/").map(encodeURIComponent).join("/")}>)`;
  return `- [[${found.file}]]`;
}

export function copy(context: Context): Implementation<typeof searchModule>["operations"]["copyFound"] {
  return {
    async run(input, turn) {
      const local = !turn.by.agent && turn.by.person === context.me && turn.via === "window";
      const lines: string[] = [];
      let after: string | null = input.after ?? null;
      do {
        const { out }: { out: Answer } = await turn.call(find, { ...input, limit: limits.found, places: 1, ...(after ? { after } : {}) });
        if (!out.complete || out.next && out.next === after) throw new Refusal("incomplete", { zh: "搜索未完成，没有复制。", en: "Search is incomplete. Nothing was copied." });
        for (const result of out.found) lines.push(line(result, context.workspace.name));
        if (!local) return { copied: 0, links: lines, ...(out.next && { next: out.next }) };
        after = out.next;
      } while (after && !turn.signal.aborted);
      if (turn.signal.aborted) throw new Refusal("cancelled", { zh: "已取消复制。", en: "Copy cancelled." });
      if (lines.length) await context.use(clipboard, turn).write({ text: lines.join("\n") });
      return { copied: lines.length };
    },
  };
}
