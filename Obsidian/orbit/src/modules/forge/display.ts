import { projects, repository } from "../../contracts/project.ts";
import type { Task } from "../../contracts/task.ts";
import type { Key, Look } from "../../kernel/index.ts";
import type { Item } from "../../contracts/forge.ts";
import { parse } from "../../shared/markdown/parser.ts";

export const itemKey = (repo: string, number: number): Key<"github"> => `github:${repo.toLowerCase()}#${number}`;
export function address(key: string) {
  const match = /^github:(.+)#([1-9]\d*)$/.exec(key);
  return match && repository(match[1]!) && Number.isSafeInteger(Number(match[2])) ? { repository: match[1]!, number: Number(match[2]) } : undefined;
}
export const linked = (row: Task, key: Key<"github">) => row.related.includes(key) || row.prerequisites.includes(key);
export const allows = (names: readonly string[], repo: string) => names.some(name => name.toLowerCase() === repo.toLowerCase());
export const bound = (look: Look, repo: string, preferred?: unknown) => {
  if (typeof preferred === "string" && preferred.startsWith("project:")) {
    const selected = look.get(projects, preferred as Key<"project">);
    if (selected && !selected.archived && allows(selected.repositories, repo)) return selected;
  }
  for (const project of look.all(projects)) if (!project.archived && allows(project.repositories, repo)) return project;
};

export type CopyTarget = { readonly comment: number } | { readonly review: number } | { readonly branch: string } | { readonly whole: "repository" };
export function urlOf(repo: string, item: Pick<Item, "kind" | "number">, of?: CopyTarget | string, host = "github.com"): string {
  const resolvedHost = typeof of === "string" ? of : host;
  const target = typeof of === "string" ? undefined : of;
  const base = `https://${resolvedHost || "github.com"}/${repo}`;
  if (!target) return `${base}/${item.kind === "issue" ? "issues" : "pull"}/${item.number}`;
  if ("whole" in target) return base;
  if ("branch" in target) return `${base}/tree/${target.branch.split("/").map(encodeURIComponent).join("/")}`;
  if ("comment" in target) return `${base}/${item.kind === "issue" ? "issues" : "pull"}/${item.number}#issuecomment-${target.comment}`;
  return `${base}/pull/${item.number}#pullrequestreview-${target.review}`;
}

export function select(items: readonly Item[], search: string, kind: string, state: string) {
  const terms = search.trim().toLowerCase().split(/\s+/);
  return items.filter(item => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (state !== "all" && item.state !== state && !(state === "closed" && item.state === "merged")) return false;
    const haystack = [item.title, "#" + item.number, "@" + item.author, ...item.labels].join(" ").toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}

export function foreign(text: string) {
  const links: { href: string; label: string; from: number; to: number }[] = [];
  function add(value: string, label: string, from: number, to: number) {
    if (links.length >= 100 || !URL.canParse(value)) return;
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) links.push({ href: url.href, label: label || url.host, from, to });
  }
  if (text.includes("](")) {
    const tree = parse(text);
    for (const block of tree.blocks()) for (const part of tree.inline(block)) {
      if (part.kind === "link") add(part.address, part.label, part.from, part.to);
    }
  }
  for (const img of text.matchAll(/<img\b[^>]{0,2048}?\ssrc\s*=\s*["']([^"']+)["'][^>]*>/gi))
    add(img[1]!, "", img.index, img.index + img[0].length);
  return links.sort((a, b) => a.from - b.from);
}
