import { projects, repository, type Project } from "../../contracts/project.ts";
import type { Task } from "../../contracts/task.ts";
import type { Context, Key, Look, Stay } from "../../kernel/index.ts";
import { copyLink, type Item } from "../../contracts/forge.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { screens, toast } from "../../ui/index.ts";
import { encodeRef, sameLogin } from "./facts.ts";

export function openWeb(ctx: Context, url: string) {
  ctx.use(screens).here.win.peek().open(url, "_blank", "noopener,noreferrer");
}

export async function copyItemLink(ctx: Context, stay: Stay, event: unknown, repository: string, number: number, of?: CopyTarget) {
  const ui = ctx.use(screens);
  await stay.call(copyLink, { repository, number, ...(of && { of }) }, { press: ui.pressed(event) });
  if (of && "branch" in of) toast(ui.here, { key: "forge.copy-branch", text: ["已复制分支链接", "Branch link copied"] });
  else toast(ui.here, { key: "forge.copy", text: ["已复制链接", "Link copied"] });
}

export const folderPath = (path: string) => path.replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");

export const itemKey = (repo: string, number: number): Key<"github"> => `github:${repo.toLowerCase()}#${number}`;
export function address(key: string) {
  const match = /^github:(.+)#([1-9]\d*)$/.exec(key);
  return match && repository(match[1]!) && Number.isSafeInteger(Number(match[2])) ? { repository: match[1]!, number: Number(match[2]) } : undefined;
}
export const linked = (row: Task, key: Key<"github">) => row.related.includes(key) || row.prerequisites.includes(key);
export const allows = (names: readonly string[], repo: string) => names.some(name => sameLogin(name, repo));
export const bound = (look: Look, repo: string, preferred?: unknown) => {
  if (typeof preferred === "string" && preferred.startsWith("project:")) {
    const selected = look.get(projects, preferred as Key<"project">);
    if (selected && !selected.archived && allows(selected.repositories, repo)) return selected;
  }
  for (const project of look.all(projects)) if (!project.archived && allows(project.repositories, repo)) return project;
};

export type CopyTarget = { readonly comment: number } | { readonly review: number } | { readonly branch: string } | { readonly whole: "repository" };
export function urlOf(repo: string, item: Pick<Item, "kind" | "number">, of?: CopyTarget, host = "github.com"): string {
  const base = `https://${host || "github.com"}/${repo}`;
  const path = `${base}/${item.kind === "issue" ? "issues" : "pull"}/${item.number}`;
  if (!of) return path;
  if ("whole" in of) return base;
  if ("branch" in of) return `${base}/tree/${encodeRef(of.branch)}`;
  if ("comment" in of) return `${path}#issuecomment-${of.comment}`;
  return `${base}/pull/${item.number}#pullrequestreview-${of.review}`;
}

export const destination = (host: string, repo: string) => host.toLowerCase() === "github.com" ? repo : host + "/" + repo;
export const newPullUrl = (repo: string, host = "github.com") => `https://${host || "github.com"}/${repo}/compare`;

export function projectForFolder(all: readonly Project[], rawPath: string): Project | undefined {
  const clean = folderPath(rawPath);
  if (!clean) return undefined;
  let best: Project | undefined, depth = -1;
  for (const project of all) {
    if (project.archived) continue;
    for (const folder of Object.values(project.folders)) {
      const f = folderPath(folder);
      if (f === "" || clean === f || clean.startsWith(f + "/")) {
        const d = f === "" ? 0 : f.split("/").length;
        if (d > depth) { best = project; depth = d; }
      }
    }
  }
  return best;
}

export function select(items: readonly Item[], search: string, kind: string, state: string, mine = false) {
  const trimmed = search.trim().toLowerCase();
  const terms = trimmed ? trimmed.split(/\s+/) : [];
  return items.filter(item => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (state !== "all" && item.state !== state && !(state === "closed" && item.state === "merged")) return false;
    if (mine && !item.facts?.mine) return false;
    if (!terms.length) return true;
    const haystack = [item.title, "#" + item.number, "@" + item.author, ...item.labels].join(" ").toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}

export function parseUnifiedPatch(patch: string): { readonly before: string; readonly after: string } {
  const before: string[] = [], after: string[] = [];
  for (const line of patch.replace(/\r\n?/g, "\n").split("\n")) {
    if (line.startsWith("@@") || line.startsWith("\\ No newline")) continue;
    if (line.startsWith("-")) before.push(line.slice(1));
    else if (line.startsWith("+")) after.push(line.slice(1));
    else if (line.startsWith(" ")) { const rest = line.slice(1); before.push(rest); after.push(rest); }
    else if (line.length) { before.push(line); after.push(line); }
  }
  return { before: before.join("\n"), after: after.join("\n") };
}

export function noteReferencesItem(text: string, repo: string, number: number): boolean {
  const low = repo.toLowerCase();
  const escaped = low.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const urlRe = new RegExp(`https?:\\/\\/[^\\s/]+\\/${escaped}\\/(?:pull|pulls|issues)\\/${number}(?=$|[^0-9])`, "i");
  if (urlRe.test(text)) return true;
  const shortRe = new RegExp(`(?:^|[^a-z0-9_/-])${escaped}#${number}(?=$|[^0-9])`, "i");
  return shortRe.test(text);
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
