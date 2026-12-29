import type { NoteLinks } from "../../contracts/lifecycle.ts";
import type { Leave } from "../../contracts/compose.ts";
import { Refusal } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { relead, type Leads, type Parts } from "./carry.ts";

type Kind = Parameters<Leads["now"]>[0];
const filePart = (path: string, as: Kind) => as === "wiki" ? path.replace(/\.md$/i, "") : path;

function address(raw: string, path: string, as: Kind): string {
  const tree = parse(raw);
  for (const block of tree.blocks()) for (const link of tree.inline(block)) {
    if (link.kind === "wikilink") {
      const name = link.target;
      return as === "address" && /\.md$/i.test(path) && !/\.md$/i.test(name) ? name + ".md" : name;
    }
    if (link.kind === "link") return filePart(decodeURI(link.address), as);
  }
  throw new Refusal("unsure", { zh: "无法确定链接指向哪篇笔记。", en: "The target of the link is unclear." });
}

export function leadsIn(links: NoteLinks, old: string, target: string): Leads {
  const cache = new Map<string, string | null>();
  const name = (path: string, from: string, as: Kind) => {
    const key = JSON.stringify([path, from]);
    if (!cache.has(key)) cache.set(key, links.markdown?.(path, from) ?? null);
    const raw = cache.get(key);
    return raw ? address(raw, path, as) : filePart(path, as);
  };
  return {
    old: as => name(old, target, as),
    now: as => name(target, old, as),
    of(to, as) {
      const path = links.leads(to, old);
      return !path ? null : path === old ? "old" : { there: name(path, target, as) };
    },
  };
}

export function redirected(links: NoteLinks, tree: MarkdownTree, from: string, old: string, parts: Parts, target: string, making = false) {
  const link = from === target ? null : links.markdown?.(target, from) ?? null;
  return relead(tree, to => !!to && links.leads(to, from) === old, parts, as => {
    if (target === from) return "";
    if (!link && making) return filePart(target, as);
    if (!link) throw new Refusal("no-note", { zh: "找不到目标笔记。", en: "The destination note is missing." });
    return address(link, target, as);
  });
}

function pointing(link: string, anchor: string) {
  if (!anchor) return link;
  if (link.startsWith("[[")) return link.replace(/(?=\||\]\]$)/, () => "#" + anchor);
  return link.replace(/(?=>?\)$)/, () => "#" + encodeURIComponent(anchor).replaceAll("%5E", "^"));
}

export function leaveBehind(links: NoteLinks, old: string, target: string, leave: Leave, anchors: readonly string[], ids: ReadonlyMap<string, string>, keep: boolean, making = false) {
  if (!keep && leave === "nothing") return "";
  const link = links.markdown?.(target, old) ?? (making ? "[[" + filePart(target, "wiki") + "]]" : null);
  if (!link) throw new Refusal("no-note", { zh: "找不到目标笔记。", en: "The destination note is missing." });
  if (leave === "live") return (anchors.length ? anchors : [""]).map(anchor => "!" + pointing(link, anchor)).join("\n\n");
  if (keep && ids.size) return [...ids].map(([was, now]) => pointing(link, "^" + now) + " ^" + was).join("\n\n");
  return pointing(link, anchors[0] ?? "");
}
