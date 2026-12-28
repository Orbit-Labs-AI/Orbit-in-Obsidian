import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import type { GitHubItemKind } from "../../contracts/card.ts";

export const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;
const LINE_PREFIX = String.raw`(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)`;
const PREFIX_RE = new RegExp(`^${LINE_PREFIX}`);
const LINK_LINE = new RegExp(String.raw`^${LINE_PREFIX}(<?)(https?:\/\/[^\s<>]+)(>?)\s*$`);
const PLAIN_URL = /^https?:\/\/[^\s<>]+$/i;
const GH_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const GH_RESERVED = new Set("about account apps codespaces collections customer-stories dashboard enterprise events explore features issues login logout marketplace new notifications orgs organizations pricing pulls search security settings signup site solutions sponsors stars team topics trending users".split(" "));
const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal", "metadata.goog", "ip6-localhost", "ip6-loopback"]);
const LOCAL_SUFFIX = /(^|\.)(localhost|local|lan|internal|home\.arpa|onion|localdomain)$/i;
const FIXED_HOSTS = new Set(["cdn.syndication.twimg.com", "publish.x.com", "api.github.com"]);
const LITERAL_BLOCKS = new Set(["code", "formula", "comment", "properties", "html", "linkDefinition"]);
const DEFAULT_ARCHIVES = ["archive", "归档"];

export interface GitHubTarget { readonly kind: GitHubItemKind; readonly owner: string; readonly repo: string; readonly number?: number; readonly sha?: string }
export interface ParsedLink { readonly url: string; readonly start: number; readonly end: number; readonly bare: boolean; readonly label: string | null; readonly name: string | null; readonly width: number | null; readonly title: string | null; readonly id: string | null }
export interface LinkEdit { readonly from: number; readonly to: number; readonly insert: string; readonly url: string }
export interface FoundCardLink { readonly line: number; readonly from: number; readonly to: number; readonly link: ParsedLink }

export const cleanText = (raw: unknown, maxLen: number): string =>
  String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, maxLen);
export const postIdOf = (url: string): string | null => POST_URL.exec(String(url).trim())?.[1] ?? null;
export const cleanHandle = (raw: unknown): string => { const s = String(raw ?? "").trim().replace(/^@/, ""); return /^[A-Za-z0-9_]{1,30}$/.test(s) ? s : ""; };
export const escapeLabel = (str: string): string => String(str).replace(/[\\[\]`*|]/g, "\\$&");
export const linkMarkdown = (label: string, url: string, title?: string): string => `[${label}](${/[\s()<>]/.test(url) ? `<${url}>` : url}${title ? ` "${title}"` : ""})`;
export const shownWidth = (text: string | null | undefined): number | null => Number(/\|(\d{2,4})$/.exec(text ?? "")?.[1]) || null;
export const ghSuffix = (t: GitHubTarget, full = false): string => t.kind === "repo" ? "" : t.kind === "commit" ? `@${full ? t.sha! : t.sha!.slice(0, 7)}` : `#${t.number!}`;

export function ghTarget(href: string): GitHubTarget | null {
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  if (u.protocol !== "https:" || !/^(?:www\.)?github\.com$/i.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  const owner = parts[0] ?? "", repo = (parts[1] ?? "").replace(/\.git$/i, ""), kind = parts[2], ref = parts[3] ?? "";
  if (!GH_NAME.test(owner) || !GH_NAME.test(repo) || GH_RESERVED.has(owner.toLowerCase())) return null;
  if (!kind) return { kind: "repo", owner, repo };
  if ((kind === "issues" || kind === "pull") && /^\d{1,9}$/.test(ref) && (kind === "pull" || parts.length === 4)) return { kind: kind === "pull" ? "pr" : "issue", owner, repo, number: Number(ref) };
  if (kind === "commit" && /^[0-9a-f]{7,40}$/i.test(ref) && parts.length === 4) return { kind: "commit", owner, repo, sha: ref.toLowerCase() };
  return null;
}

export function shortText(href: string): string {
  const id = postIdOf(href);
  if (id) {
    const m = /^https?:\/\/[^/]+\/(?:#!\/)?([^/]+)\/status/i.exec(href.trim());
    const h = m && !/^i$/i.test(m[1] ?? "") ? cleanHandle(m[1]) : "";
    return h ? `X @${h}` : `X #${id.slice(-6)}`;
  }
  const gh = ghTarget(href);
  if (gh) return `${gh.owner}/${gh.repo}${ghSuffix(gh)}`;
  try {
    const u = new URL(href), host = u.hostname.replace(/^www\./i, ""), seg = u.pathname.split("/").filter(Boolean).pop() ?? "";
    let decoded = seg;
    try { decoded = decodeURIComponent(seg); } catch {}
    const tail = cleanText(decoded, 60);
    return tail ? `${host} · ${tail}` : host;
  } catch { return href; }
}

export function splitWidth(label: string): { readonly name: string; readonly width: number | null } {
  const m = /\|(\d{2,4})$/.exec(label);
  if (!m) return { name: label, width: null };
  let slashes = 0;
  for (let i = m.index - 1; i >= 0 && label[i] === "\\"; i--) slashes++;
  return slashes % 2 ? { name: label, width: null } : { name: label.slice(0, m.index), width: Number(m[1]) };
}

const withoutWidth = (name: string): string => { const p = splitWidth(name).name; return p === name ? name : `${p}\\${name.slice(p.length)}`; };

function parseNamedAt(str: string, pos: number): { end: number; label: string; url: string; title: string | null } | null {
  if (str[pos] !== "[") return null;
  let i = pos + 1, depth = 1;
  while (i < str.length && depth > 0) {
    const ch = str[i];
    if (ch === "\\") { i += 2; continue; }
    if (ch === "\n" || ch === "\r") return null;
    if (ch === "[") depth++; else if (ch === "]") depth--;
    i++;
  }
  if (depth || str[i] !== "(") return null;
  const label = str.slice(pos + 1, i - 1);
  i++;
  let url = "";
  if (str[i] === "<") {
    const start = ++i;
    while (i < str.length && str[i] !== ">" && !/[\s<]/.test(str[i]!)) i++;
    if (str[i] !== ">") return null;
    url = str.slice(start, i++);
  } else {
    const start = i;
    let parens = 0;
    for (; i < str.length; i++) {
      const ch = str[i]!;
      if (ch === "\\" && i + 1 < str.length) { i++; continue; }
      if (/[\s<>]/.test(ch) || (ch === ")" && !parens)) break;
      if (ch === "(") parens++; else if (ch === ")") parens--;
    }
    if (parens) return null;
    url = str.slice(start, i);
  }
  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  let title: string | null = null;
  const ws = i;
  while (str[i] === " " || str[i] === "\t") i++;
  if (str[i] === '"' || str[i] === "'") {
    if (i === ws) return null;
    const q = str[i++], start = i;
    while (i < str.length && str[i] !== q && str[i] !== "\n" && str[i] !== "\r") i += str[i] === "\\" && i + 1 < str.length ? 2 : 1;
    if (str[i] !== q) return null;
    title = str.slice(start, i++);
    while (str[i] === " " || str[i] === "\t") i++;
  }
  return str[i] !== ")" || str.slice(++i).trim() ? null : { end: i, label, url, title };
}

export function parseLinkLine(text: string): ParsedLink | null {
  const bare = LINK_LINE.exec(text);
  if (bare) {
    if ((bare[2] === "<") !== (bare[4] === ">")) return null;
    const start = bare[1]!.length, url = bare[3]!, end = start + bare[2]!.length + url.length + bare[4]!.length;
    return { url, start, end, bare: true, label: null, name: null, width: null, title: null, id: postIdOf(url) };
  }
  const start = PREFIX_RE.exec(text)?.[1]?.length;
  const named = start !== undefined ? parseNamedAt(text, start) : null;
  if (!named) return null;
  const { name, width } = splitWidth(named.label);
  return { url: named.url, start: start!, end: named.end, bare: false, label: named.label, name, width, title: named.title, id: postIdOf(named.url) };
}

export const isCard = (link: ParsedLink | null, named = false): boolean =>
  Boolean(link && link.title !== "nocard" && (link.title === "card" || (link.id && (link.bare || named))));

export function matchLinkLine(text: string, named = false): ParsedLink | null {
  if (typeof text !== "string" || text.length < 12 || !/https?:\/\//i.test(text) || !/\/status|card/i.test(text)) return null;
  const link = parseLinkLine(text);
  return isCard(link, named) ? link : null;
}

export function switchLink(text: string, on: boolean, named = false, short: (url: string) => string = shortText): LinkEdit | null {
  const link = parseLinkLine(text);
  if (!link || (link.title && link.title !== "card" && link.title !== "nocard")) return null;
  const label = link.bare ? escapeLabel(short(link.url)) : on ? link.label! : withoutWidth(link.name!);
  const title = on ? "card" : link.id && (link.bare || named) ? "nocard" : "";
  return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, title), url: link.url };
}

export function resizeLink(text: string, width: number | null, short: (url: string) => string = shortText): LinkEdit | null {
  const link = parseLinkLine(text);
  if (!link) return null;
  const size = width ? `|${width}` : "";
  if (link.bare) return { from: link.start, to: link.end, insert: linkMarkdown(`${escapeLabel(short(link.url))}${size}`, link.url, "card"), url: link.url };
  return { from: link.start + 1, to: link.start + 1 + link.label!.length, insert: size ? link.name! + size : withoutWidth(link.name!), url: link.url };
}

export function formatPastedUrl(raw: string, opts: { readonly emptyLine?: boolean } = {}): string | null {
  const url = String(raw ?? "").trim();
  if (!PLAIN_URL.test(url) || !safeUrl(url)) return null;
  return linkMarkdown(escapeLabel(shortText(url)), url, opts.emptyLine ? "card" : "");
}

function lineOffsets(text: string): number[] {
  const offsets = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) offsets.push(i + 1);
  return offsets;
}

export function protectedLines(textOrTree: string | MarkdownTree, count?: number, preOffsets?: readonly number[]): Uint8Array {
  const tree = typeof textOrTree === "string" ? parse(textOrTree) : textOrTree;
  const starts = preOffsets ?? lineOffsets(tree.text);
  const total = count !== undefined ? Math.min(count, starts.length) : starts.length;
  const blocked = new Uint8Array(total);
  for (const block of tree.blocks()) {
    const loc = tree.locate(block);
    if (loc.line >= total) continue;
    const end = Math.min(loc.endLine, total - 1);
    if (LITERAL_BLOCKS.has(block.kind)) { for (let i = loc.line; i <= end; i++) blocked[i] = 1; continue; }
    const lits = tree.inline(block).filter(p => p.kind === "code" || p.kind === "formula" || p.kind === "comment");
    if (!lits.length) continue;
    for (let i = loc.line; i <= end; i++) {
      if (blocked[i]) continue;
      const from = starts[i]!, rawEnd = i + 1 < starts.length ? starts[i + 1]! - 1 : tree.text.length;
      const to = rawEnd > from && tree.text.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
      if (to > from && lits.some(lit => lit.from <= from && lit.to >= to)) blocked[i] = 1;
    }
  }
  return blocked;
}

export const insideBlock = (textOrTree: string | MarkdownTree, line: number): boolean => Boolean(protectedLines(textOrTree, line + 1)[line]);

export function shouldSkipPath(path: string | undefined, opts: { readonly skipArchive?: boolean; readonly archiveFolder?: string; readonly excludedFolders?: readonly string[] } = {}): boolean {
  if (!path || opts.skipArchive === false) return false;
  const norm = path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
  const prefixes = [...(opts.archiveFolder ? [opts.archiveFolder] : DEFAULT_ARCHIVES), ...(opts.excludedFolders ?? [])]
    .map(p => p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase()).filter(Boolean);
  return prefixes.some(p => norm === p || norm.startsWith(`${p}/`));
}

export function findCardLinks(textOrTree: string | MarkdownTree, opts: { readonly named?: boolean; readonly path?: string; readonly skipArchive?: boolean; readonly archiveFolder?: string; readonly excludedFolders?: readonly string[] } = {}): FoundCardLink[] {
  if (shouldSkipPath(opts.path, opts)) return [];
  const tree = typeof textOrTree === "string" ? parse(textOrTree) : textOrTree;
  const starts = lineOffsets(tree.text), blocked = protectedLines(tree, starts.length, starts), found: FoundCardLink[] = [];
  for (let i = 0; i < starts.length; i++) {
    if (blocked[i]) continue;
    const from = starts[i]!, rawEnd = i + 1 < starts.length ? starts[i + 1]! - 1 : tree.text.length;
    const to = rawEnd > from && tree.text.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    const link = matchLinkLine(tree.text.slice(from, to), Boolean(opts.named));
    if (link) found.push({ line: i, from: from + link.start, to: from + link.end, link });
  }
  return found;
}

export const sameUrl = (a: string, b: string): boolean => { try { return new URL(a).href === new URL(b).href; } catch { return a === b; } };

export function safeUrl(value: unknown, hosts?: readonly string[]): string | null {
  try {
    const u = new URL(String(value));
    return (hosts ? u.protocol === "https:" && hosts.includes(u.hostname) : u.protocol === "https:" || u.protocol === "http:") ? u.href : null;
  } catch { return null; }
}

export function parseIPv4(host: string): readonly [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) { const p: [number, number, number, number] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]; return p.some(n => n > 255) ? null : p; }
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
    const n = Number(host);
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  }
  return null;
}

const privateIPv4 = (a: number, b: number, c = 0): boolean =>
  a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
  || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
  || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113);

export function parseIPv6(raw: string): readonly number[] | null {
  let s = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!s || s.includes("%") || !s.includes(":") || s.split("::").length > 2) return null;
  const tail: number[] = [], dot = s.lastIndexOf(":");
  if (s.slice(dot + 1).includes(".")) {
    const v4 = parseIPv4(s.slice(dot + 1));
    if (!v4) return null;
    tail.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    s = s.slice(0, dot) + (s[dot - 1] === ":" ? ":" : "");
  }
  const part = (p: string) => p ? p.split(":").map(g => /^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : -1) : [];
  const halves = s.split("::"), left = part(halves[0] ?? ""), right = halves[1] !== undefined ? part(halves[1]) : undefined;
  if (left.includes(-1) || right?.includes(-1)) return null;
  const gap = right ? 8 - left.length - right.length - tail.length : 0;
  if (right ? gap < 1 : left.length + tail.length !== 8) return null;
  return right ? [...left, ...Array<number>(gap).fill(0), ...right, ...tail] : [...left, ...tail];
}

const isPublicIPv6 = (g: readonly number[]): boolean =>
  (g[0]! & 0xe000) === 0x2000 && g[0] !== 0x2002 && !(g[0] === 0x2001 && (g[1] === 0 || (g[1] === 2 && g[2] === 0) || (g[1]! & 0xfff0) === 0x10 || (g[1]! & 0xfff0) === 0x20 || g[1] === 0x0db8));

export const ipFamily = (host: string): 0 | 4 | 6 => parseIPv4(host) ? 4 : parseIPv6(host) ? 6 : 0;

export function isPublicIP(addr: string): boolean {
  const h = String(addr ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const v4 = parseIPv4(h);
  if (v4) return !privateIPv4(v4[0], v4[1], v4[2]);
  const v6 = parseIPv6(h);
  return Boolean(v6 && isPublicIPv6(v6));
}

function isPublicHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (parseIPv4(h) || h.includes(":")) return isPublicIP(h);
  return h.includes(".") && !BLOCKED_HOSTS.has(h) && !LOCAL_SUFFIX.test(h);
}

export function fetchable(href: string): boolean {
  try {
    const u = new URL(href);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && isPublicHost(u.hostname);
  } catch { return false; }
}

export function isSafeExternalUrl(raw: string, base?: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  try {
    const u = base ? new URL(trimmed, base) : new URL(trimmed);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && isPublicHost(u.hostname) ? u.href : "";
  } catch { return ""; }
}

export function isFixedHostUrl(href: string): boolean {
  try {
    const u = new URL(href);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && FIXED_HOSTS.has(u.hostname);
  } catch { return false; }
}
