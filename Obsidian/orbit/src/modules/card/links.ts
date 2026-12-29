import {
  insideBlock,
  parseLinkLine as parseSharedLinkLine,
  PLAIN_URL,
  protectedLines,
  readLines,
  splitWidth,
  standaloneLineLink,
  type ParsedLineLink,
} from "../../shared/markdown/link-line.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { end as lineEnd } from "../../shared/markdown/source.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import type { GitHubItemKind } from "../../contracts/card.ts";

export { insideBlock, protectedLines, splitWidth };

export const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;
const GH_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const GH_RESERVED = new Set(
  "about account apps codespaces collections customer-stories dashboard enterprise events explore features issues login logout marketplace new notifications orgs organizations pricing pulls search security settings signup site solutions sponsors stars team topics trending users".split(" "),
);

export interface GitHubTarget {
  readonly kind: GitHubItemKind;
  readonly owner: string;
  readonly repo: string;
  readonly number?: number;
  readonly sha?: string;
}

export interface ParsedLink {
  readonly url: string;
  readonly start: number;
  readonly end: number;
  readonly bare: boolean;
  readonly label: string | null;
  readonly name: string | null;
  readonly width: number | null;
  readonly title: string | null;
  readonly id: string | null;
}

export interface LinkEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly url: string;
}

export interface FoundCardLink {
  readonly line: number;
  readonly from: number;
  readonly to: number;
  readonly link: ParsedLink;
}

export interface PathOpts {
  readonly skipArchive?: boolean;
  readonly archiveFolder?: string;
  readonly excludedFolders?: readonly string[];
  readonly isIgnored?: (path: string) => boolean;
}

const tryUrl = (raw: unknown, base?: string): URL | null => {
  try {
    return base ? new URL(String(raw), base) : new URL(String(raw));
  } catch {
    return null;
  }
};

const normPath = (raw: string): string => raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");

export const cleanText = (raw: unknown, maxLen: number): string =>
  String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);

export const postIdOf = (url: string): string | null => POST_URL.exec(String(url).trim())?.[1] ?? null;

export const cleanHandle = (raw: unknown): string =>
  /^[A-Za-z0-9_]{1,30}$/.exec(String(raw ?? "").trim().replace(/^@/, ""))?.[0] ?? "";

export const escapeLabel = (str: string): string => String(str).replace(/[\\[\]`*|]/g, "\\$&");

export const linkMarkdown = (label: string, url: string, title?: string): string =>
  `[${label}](${/[\s()<>]/.test(url) ? `<${url}>` : url}${title ? ` "${title}"` : ""})`;

export const ghSuffix = (t: GitHubTarget, full = false): string => {
  if (t.kind === "repo") return "";
  if (t.kind === "commit") return `@${full ? t.sha! : t.sha!.slice(0, 7)}`;
  return `#${t.number!}`;
};

export const safeUrl = (value: unknown, hosts?: readonly string[]): string | null => {
  const u = tryUrl(value);
  if (!u) return null;
  if (hosts) return u.protocol === "https:" && hosts.includes(u.hostname) ? u.href : null;
  return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
};

export const strictHttpsHost = (href: string): string => {
  const u = tryUrl(href);
  if (!u || u.protocol !== "https:" || u.username || u.password || u.port) return "";
  return u.hostname.toLowerCase().replace(/\.$/, "");
};

export const fetchable = (href: string): boolean => Boolean(strictHttpsHost(href));

export const isSafeExternalUrl = (raw: string, base?: string): string => {
  const trimmed = String(raw ?? "").trim();
  const u = trimmed ? tryUrl(trimmed, base) : null;
  if (!u || (u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return "";
  return u.href;
};

export function ghTarget(href: string): GitHubTarget | null {
  const u = tryUrl(href);
  if (!u || u.protocol !== "https:" || !/^(?:www\.)?github\.com$/i.test(u.hostname)) return null;
  const [owner = "", rawRepo = "", kind, ref = "", ...rest] = u.pathname.split("/").filter(Boolean);
  const repo = rawRepo.replace(/\.git$/i, "");
  if (!GH_NAME.test(owner) || !GH_NAME.test(repo) || GH_RESERVED.has(owner.toLowerCase())) return null;
  if (!kind) return { kind: "repo", owner, repo };
  if ((kind === "issues" || kind === "pull") && /^\d{1,9}$/.test(ref) && (kind === "pull" || !rest.length)) {
    return { kind: kind === "pull" ? "pr" : "issue", owner, repo, number: Number(ref) };
  }
  if (kind === "commit" && /^[0-9a-f]{7,40}$/i.test(ref) && !rest.length) {
    return { kind: "commit", owner, repo, sha: ref.toLowerCase() };
  }
  return null;
}

export function shortText(href: string): string {
  const id = postIdOf(href);
  if (id) {
    const h = cleanHandle(/^https?:\/\/[^/]+\/(?:#!\/)?(?!i\/)([^/]+)\/status/i.exec(href.trim())?.[1]);
    return h ? `X @${h}` : `X #${id.slice(-6)}`;
  }
  const gh = ghTarget(href);
  if (gh) return `${gh.owner}/${gh.repo}${ghSuffix(gh)}`;
  const u = tryUrl(href);
  if (!u) return href;
  let seg = u.pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    seg = decodeURIComponent(seg);
  } catch {}
  const tail = cleanText(seg, 60);
  const host = u.hostname.replace(/^www\./i, "");
  return tail ? `${host} · ${tail}` : host;
}

const withoutWidth = (name: string): string => {
  const plain = splitWidth(name).name;
  return plain === name ? name : `${plain}\\${name.slice(plain.length)}`;
};

const toExternalLink = (link: ParsedLineLink | null): ParsedLink | null => {
  if (!link || link.isNote) return null;
  return {
    url: link.to,
    start: link.start,
    end: link.end,
    bare: link.bare,
    label: link.label,
    name: link.name,
    width: link.width,
    title: link.title,
    id: postIdOf(link.to),
  };
};

export const parseLinkLine = (text: string): ParsedLink | null => toExternalLink(parseSharedLinkLine(text));

export const isCard = (link: ParsedLink | null, named = false): boolean =>
  Boolean(link && link.title !== "nocard" && (link.title === "card" || (link.id && (link.bare || named))));

export function matchLinkLine(text: string, named = false): ParsedLink | null {
  if (typeof text !== "string" || text.length < 12) return null;
  if (!/https?:\/\//i.test(text) || !/\/status|card/i.test(text)) return null;
  const link = parseLinkLine(text);
  return isCard(link, named) ? link : null;
}

export function switchLink(
  text: string,
  on: boolean,
  named = false,
  short: (url: string) => string = shortText,
): LinkEdit | null {
  const link = parseLinkLine(text);
  if (!link || (link.title && link.title !== "card" && link.title !== "nocard")) return null;
  const label = link.bare ? escapeLabel(short(link.url)) : on ? link.label! : withoutWidth(link.name!);
  const title = on ? "card" : link.id && (link.bare || named) ? "nocard" : "";
  return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, title), url: link.url };
}

export function resizeLink(
  text: string,
  width: number | null,
  short: (url: string) => string = shortText,
): LinkEdit | null {
  const link = parseLinkLine(text);
  if (!link) return null;
  const size = width ? `|${width}` : "";
  if (link.bare) {
    const label = `${escapeLabel(short(link.url))}${size}`;
    return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, "card"), url: link.url };
  }
  return {
    from: link.start + 1,
    to: link.start + 1 + link.label!.length,
    insert: size ? link.name! + size : withoutWidth(link.name!),
    url: link.url,
  };
}

export const formatPastedUrl = (raw: string, opts: { readonly emptyLine?: boolean } = {}): string | null => {
  const url = String(raw ?? "").trim();
  if (!PLAIN_URL.test(url) || !safeUrl(url)) return null;
  return linkMarkdown(escapeLabel(shortText(url)), url, opts.emptyLine ? "card" : "");
};

const standaloneLink = (lineText: string, part: Parameters<typeof standaloneLineLink>[1], lineFrom: number): ParsedLink | null =>
  toExternalLink(standaloneLineLink(lineText, part, lineFrom));

export function shouldSkipPath(path: string | undefined, opts: PathOpts = {}): boolean {
  const clean = normPath(path ?? "");
  if (!clean) return false;
  if (opts.isIgnored?.(clean)) return true;
  const norm = clean.toLowerCase();
  const excluded = opts.excludedFolders?.some(raw => {
    const t = raw.trim();
    if (!t) return false;
    if (t.length > 2 && t.startsWith("/") && t.endsWith("/")) {
      try {
        return new RegExp(t.slice(1, -1), "i").test(norm);
      } catch {
        return false;
      }
    }
    const p = normPath(t).toLowerCase();
    return Boolean(p && (norm === p || norm.startsWith(`${p}/`)));
  });
  if (excluded) return true;
  if (opts.skipArchive === false) return false;
  const segments = norm.split("/");
  const archives = (opts.archiveFolder ? [opts.archiveFolder] : ["archive", "归档"])
    .map(p => normPath(p).toLowerCase())
    .filter(Boolean);
  return archives.some(f => (
    f.includes("/")
      ? norm === f || norm.startsWith(`${f}/`) || norm.includes(`/${f}/`)
      : segments.includes(f)
  ));
}

export function findCardLinks(
  textOrTree: string | MarkdownTree,
  opts: PathOpts & { readonly named?: boolean; readonly path?: string | undefined } = {},
): FoundCardLink[] {
  if (shouldSkipPath(opts.path, opts)) return [];
  const tree = typeof textOrTree === "string" ? parse(textOrTree) : textOrTree;
  const rows = readLines(tree.text);
  const blocked = protectedLines(tree, rows.length, rows);
  const found: FoundCardLink[] = [];
  const seen = new Set<number>();
  for (const block of tree.blocks()) {
    if (block.kind !== "paragraph") continue;
    let line = tree.locate(block).line;
    for (const part of tree.inline(block)) {
      if (part.kind !== "link" && part.kind !== "address") continue;
      while (line < rows.length && lineEnd(rows[line]!) < part.from) line++;
      if (line >= rows.length || blocked[line] || seen.has(line)) continue;
      const row = rows[line]!;
      const link = standaloneLink(row.text, part, row.from);
      if (!isCard(link, Boolean(opts.named))) continue;
      seen.add(line);
      found.push({ line, from: row.from + link!.start, to: row.from + link!.end, link: link! });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}
