import type { ExportNoteRef, ExportRenderLifetime, PdfInternalLinksMode, PdfRenderHost } from "../../../platform/export-adapter.ts";
import { Refusal } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { apply, areSafeChanges } from "../../../shared/markdown/text.ts";
import type { Change } from "../../../shared/markdown/tree.ts";
import { decodeEntities, scanHtml } from "../html.ts";
import { decodeUriSafe, IMAGE_EXT_RE, safePrivateLinkWords, stripVaultPath } from "../note/flow.ts";
import type { OmissionLog } from "../note/omissions.ts";
import type { ExportSources } from "../prepare-word.ts";
import { noNote } from "../markdown/bundle.ts";

export interface RenderedDocEntry {
  readonly file: ExportNoteRef;
  readonly idx: number;
  readonly el: HTMLElement;
  readonly viewEl: HTMLElement;
  readonly sz: HTMLElement;
}

export interface PageLink {
  readonly anchor: HTMLAnchorElement;
  readonly path: string;
  readonly subpath: string;
  readonly fragment: string;
  readonly elsewhere: boolean;
  readonly label: string;
  readonly originalNodes: readonly Node[];
}

export interface EmbeddedLinkTarget {
  readonly start: string;
  readonly headings: ReadonlyMap<string, string>;
}

export function headingKey(value: unknown): string {
  return String(value || "").replace(/[#|^:%[\]]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

const headings = "h1,h2,h3,h4,h5,h6";
const embedOf = (node: Element) => node.parentElement?.closest(".markdown-embed[src]");
const keyOf = (heading: Element) => headingKey(heading.getAttribute("data-heading") || heading.textContent);

function indexHeadings(entry: RenderedDocEntry) {
  const targets = new Map<string, string>();
  let count = 0;
  for (const heading of entry.sz.querySelectorAll(headings)) {
    if (heading.closest(".markdown-embed,.internal-embed")) continue;
    if (!heading.id) heading.id = "ph-" + entry.idx + "-" + count++;
    const key = keyOf(heading);
    if (key && !targets.has(key)) targets.set(key, heading.id);
  }
  return { start: entry.el.id, targets };
}

export function resolvePageLinks(docs: readonly RenderedDocEntry[], host: PdfRenderHost): PageLink[] {
  const index = new Map(docs.map(entry => [entry.file.path, indexHeadings(entry)]));
  const resolve = (path: string, source: string) => path ? host.resolveLink(path, source) : source;
  const sourcePath = (node: Element, original: string): string => {
    const embed = embedOf(node);
    if (!embed) return original;
    const parent = sourcePath(embed, original);
    return resolve(host.parseLinktext(embed.getAttribute("src") || "").path, parent) || parent;
  };
  const links: PageLink[] = [];
  for (const entry of docs) {
    for (const anchor of entry.sz.querySelectorAll<HTMLAnchorElement>("a.internal-link")) {
      const parsed = host.parseLinktext(anchor.getAttribute("data-href") || anchor.getAttribute("href") || "");
      const from = sourcePath(anchor, entry.file.path);
      const path = resolve(parsed.path, from) || "";
      const subpath = parsed.subpath || "";
      const key = subpath && !subpath.startsWith("#^") ? headingKey(subpath.split("#").filter(Boolean).pop()) : "";
      const embed = embedOf(anchor);
      const near = key && embed && path === from
        ? Array.from(embed.querySelectorAll(headings)).find(heading => embedOf(heading) === embed && keyOf(heading) === key)
        : null;
      if (near && !near.id) near.id = "pe-" + links.length;
      const known = index.get(path);
      const fragment = near?.id || (key && known?.targets.get(key)) || known?.start || "";
      const elsewhere = !near && Boolean(path) && path !== entry.file.path;
      anchor.classList.toggle("is-unresolved", !path);
      const originalNodes = Array.from(anchor.childNodes).map(node => node.cloneNode(true));
      links.push({ anchor, path, subpath, fragment, elsewhere, label: anchor.textContent || "", originalNodes });
    }
  }
  return links;
}

function pathTextOf(label: string, path: string, subpath: string): string {
  const full = path + subpath;
  const trimmed = label.trim();
  const base = path.split("/").at(-1)?.replace(/\.md$/i, "") ?? "";
  if (!trimmed || trimmed === path || trimmed === full || trimmed === base) return full;
  return trimmed + " (" + full + ")";
}

export function applyPageLinks(
  links: readonly PageLink[],
  mode: PdfInternalLinksMode,
  vault: string,
  embedded?: ReadonlyMap<string, EmbeddedLinkTarget>,
  canTarget?: (path: string) => boolean,
): void {
  const prefix = "obsidian://open?vault=" + encodeURIComponent(vault) + "&file=";
  for (const { anchor, path, subpath, fragment, label, originalNodes } of links) {
    if (anchor.hasAttribute("data-orbit-path-text")) {
      anchor.replaceChildren(...originalNodes.map(node => node.cloneNode(true)));
      anchor.removeAttribute("data-orbit-path-text");
    }
    if (canTarget && path && !fragment && !canTarget(path)) {
      anchor.removeAttribute("href");
      anchor.removeAttribute("data-href");
      anchor.textContent = safePrivateLinkWords(label, path);
      continue;
    }
    if (fragment) {
      anchor.setAttribute("href", "#" + fragment);
    } else if (path && mode === "obsidian") {
      anchor.setAttribute("href", prefix + encodeURIComponent(path + subpath));
    } else if (path && mode === "path") {
      anchor.removeAttribute("href");
      anchor.setAttribute("data-orbit-path-text", "1");
      anchor.textContent = pathTextOf(label, path, subpath);
    } else if (path && mode === "embed") {
      const target = embedded?.get(path);
      const key = subpath && !subpath.startsWith("#^") ? headingKey(subpath.split("#").filter(Boolean).pop()) : "";
      const id = (key && target?.headings.get(key)) || target?.start || "";
      if (id) anchor.setAttribute("href", "#" + id);
      else anchor.removeAttribute("href");
    } else {
      anchor.removeAttribute("href");
    }
  }
}

export async function checkEmbeds(markdown: string, path: string, host: PdfRenderHost, sources: ExportSources, omissions?: OmissionLog) {
  const pending = [{ markdown, path }], seen = new Set([path]);
  for (const note of pending) {
    const tree = parse(note.markdown), definitions = new Map<string, string>();
    const targets = new Set<string>(), images = new Set<string>();
    for (const block of tree.blocks()) {
      if (block.kind === "linkDefinition") definitions.set(block.label.trim().toLowerCase(), block.address);
    }
    for (const block of tree.blocks()) {
      for (const link of tree.inline(block)) {
        if (!("embed" in link) || !link.embed) continue;
        const raw = link.kind === "wikilink" ? link.target : link.kind === "link" ? link.address : link.kind === "reference" ? definitions.get(link.reference.trim().toLowerCase()) : undefined;
        if (raw) targets.add(raw);
      }
    }
    for (const tag of scanHtml(note.markdown, "block")) {
      if (tag.kind !== "tag" || tag.closing) continue;
      const src = tag.attributes.get("src");
      if (src) { targets.add(src); if (tag.name === "img") images.add(src); }
    }
    for (const raw of targets) {
      if (/^(?:app|file|obsidian|capacitor):/i.test(raw)) noNote();
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
      const target = host.parseLinktext(decodeUriSafe(raw)).path;
      if (!target) continue;
      const resolved = host.resolveLink(target, note.path);
      const kind = images.has(raw) || IMAGE_EXT_RE.test(target) || (resolved !== null && IMAGE_EXT_RE.test(resolved)) ? "picture-missing" : "embed-missing";
      if (!resolved) {
        omissions?.add(kind, 1, stripVaultPath(target));
        continue;
      }
      if (seen.has(resolved)) continue;
      if (!sources.canInclude(resolved)) {
        omissions?.add(kind);
        continue;
      }
      if (seen.size >= 500) noNote();
      sources.include(resolved);
      seen.add(resolved);
      if (!/\.md$/i.test(resolved)) continue;
      const basename = resolved.split("/").at(-1)!.slice(0, -3);
      const nested = await sources.read({ kind: "note", path: resolved, basename, extension: "md" });
      pending.push({ markdown: nested, path: resolved });
    }
  }
  sources.check();
}

const plainMarkdown = (text: string) => text.replace(/\s+/g, " ").trim().replace(/([\\`*_[\]])/g, "\\$1");

export function cleanPdfMarkdown(markdown: string, from: string, host: PdfRenderHost, sources: ExportSources): { text: string; linkOmissions: number } {
  const tree = parse(markdown), definitions = new Map<string, string>();
  for (const block of tree.blocks()) {
    if (block.kind === "linkDefinition") definitions.set(block.label.trim().toLowerCase(), block.address);
  }
  const candidates: (Change & { readonly link?: boolean })[] = [];
  const targetPath = (raw: string) => host.parseLinktext(decodeUriSafe(decodeEntities(raw))).path.trim().replace(/^<+|>+$/g, "");

  for (const block of tree.blocks()) {
    if (block.kind === "code" || block.kind === "formula" || block.kind === "properties") continue;
    for (const token of tree.inline(block)) {
      if (token.kind !== "wikilink" && token.kind !== "link" && token.kind !== "reference") continue;
      if (token.kind === "wikilink") {
        if (!token.target.trim()) continue;
        const pathPart = targetPath(token.target);
        if (!pathPart) continue;
        const resolved = host.resolveLink(pathPart, from);
        if (token.embed) {
          if (!resolved || !sources.canInclude(resolved)) candidates.push({ from: token.from, to: token.to, insert: "" });
          continue;
        }
        if (resolved && sources.canInclude(resolved)) continue;
        const base = stripVaultPath(pathPart), alias = token.alias?.trim() ?? "";
        const insert = !resolved
          ? plainMarkdown(alias || (token.heading ? base + " > " + token.heading : base))
          : plainMarkdown(safePrivateLinkWords(alias, pathPart, resolved));
        candidates.push({ from: token.from, to: token.to, insert, link: true });
        continue;
      }
      const rawAddress = token.kind === "link" ? token.address : definitions.get(token.reference.trim().toLowerCase());
      if (rawAddress === undefined) continue;
      const address = decodeUriSafe(decodeEntities(rawAddress)).trim();
      if (!address || address.startsWith("#") || address.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(address)) continue;
      const pathPart = targetPath(address);
      if (!pathPart) continue;
      const resolved = host.resolveLink(pathPart, from);
      if (token.embed) {
        if (!resolved || !sources.canInclude(resolved)) candidates.push({ from: token.from, to: token.to, insert: "" });
        continue;
      }
      if (resolved && sources.canInclude(resolved)) continue;
      const base = stripVaultPath(pathPart), label = token.label.trim();
      const insert = !resolved ? plainMarkdown(label || base) : plainMarkdown(safePrivateLinkWords(label, pathPart, resolved));
      candidates.push({ from: token.from, to: token.to, insert, link: true });
    }
  }
  for (const tag of scanHtml(markdown, "block")) {
    if (tag.kind !== "tag" || tag.closing || tag.name !== "img") continue;
    const src = tag.attributes.get("src") ?? "";
    if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) continue;
    const pathPart = targetPath(src);
    if (!pathPart) continue;
    const resolved = host.resolveLink(pathPart, from);
    if (!resolved || !sources.canInclude(resolved)) candidates.push({ from: tag.from, to: tag.to, insert: "" });
  }

  candidates.sort((a, b) => a.from - b.from || a.to - b.to);
  const safe: (Change & { readonly link?: boolean })[] = [];
  for (const item of candidates) {
    if (item.from < (safe.at(-1)?.to ?? 0)) continue;
    if (areSafeChanges(markdown, [...safe, item])) safe.push(item);
  }
  return { text: safe.length ? apply(markdown, safe) : markdown, linkOmissions: safe.filter(item => item.link).length };
}

export function cleanRenderedDom(root: HTMLElement, from: string, host: PdfRenderHost, sources: ExportSources, omissions: OmissionLog): void {
  for (const anchor of Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href], a[data-href]"))) {
    if (!anchor.parentNode) continue;
    const raw = (anchor.getAttribute("data-href") || anchor.getAttribute("href") || "").trim();
    if (!raw || raw.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    const path = host.parseLinktext(decodeUriSafe(raw)).path;
    if (!path) continue;
    const resolved = host.resolveLink(path, from);
    if (resolved && sources.canInclude(resolved)) continue;
    const label = (anchor.textContent || "").trim();
    anchor.removeAttribute("href");
    anchor.removeAttribute("data-href");
    anchor.textContent = resolved ? safePrivateLinkWords(label, path, resolved) : label;
    omissions.add("vault-link", 1);
  }
  for (const el of Array.from(root.querySelectorAll(".markdown-embed[src], .internal-embed[src], img[src], embed[src], source[src], video[src], audio[src]"))) {
    if (!el.parentNode) continue;
    const src = (el.getAttribute("src") || "").trim();
    if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) continue;
    const path = host.parseLinktext(decodeUriSafe(src)).path;
    if (!path) continue;
    const resolved = host.resolveLink(path, from);
    if (resolved && sources.canInclude(resolved)) continue;
    el.remove();
    omissions.add(IMAGE_EXT_RE.test(path) ? "picture-missing" : "embed-missing", 1, resolved ? undefined : stripVaultPath(path));
  }
}

export async function renderEmbeddedLinkPreviews(
  doc: Document,
  paths: readonly string[],
  host: PdfRenderHost,
  lifetime: ExportRenderLifetime,
  sources: ExportSources,
  isDead: () => boolean,
): Promise<{ readonly element: HTMLElement; readonly targets: Map<string, EmbeddedLinkTarget> } | null> {
  const chosen = paths.filter(path => /\.md$/i.test(path) && sources.canInclude(path)).slice(0, 20);
  if (!chosen.length) return null;
  const section = doc.createElement("section");
  section.className = "orbit-pdf-linked-previews";
  section.style.cssText = "margin-top:24px;padding-top:16px;border-top:1px solid var(--background-modifier-border)";
  const targets = new Map<string, EmbeddedLinkTarget>();
  for (const [index, path] of chosen.entries()) {
    const basename = (path.split("/").at(-1) || path).replace(/\.md$/i, "");
    let md: string;
    try {
      md = await sources.read({ kind: "note", path, basename, extension: "md" });
    } catch (error) {
      if (error instanceof Refusal) throw error;
      continue;
    }
    if (isDead()) return null;
    await checkEmbeds(md, path, host, sources);
    const id = "pe-linked-" + index;
    const article = doc.createElement("article");
    article.className = "orbit-pdf-linked-note";
    article.id = id;
    article.setAttribute("data-linked-path", path);
    article.style.cssText = "margin-bottom:18px;padding:12px 14px;border-left:2px solid var(--background-modifier-border)";
    const titleEl = doc.createElement("div");
    titleEl.className = "orbit-pdf-linked-title";
    titleEl.style.cssText = "font-weight:600;margin-bottom:6px";
    titleEl.textContent = basename + " (" + path + ")";
    const body = doc.createElement("div");
    body.className = "markdown-preview-sizer markdown-preview-section";
    article.append(titleEl, body);
    section.append(article);
    try {
      await host.renderMarkdown(md, body, path, lifetime);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      body.textContent = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
    }
    if (isDead()) return null;
    const headings = new Map<string, string>();
    let hIndex = 0;
    for (const heading of Array.from(body.querySelectorAll(headingsSelector))) {
      const key = headingKey(heading.getAttribute("data-heading") || heading.textContent);
      if (!heading.id) heading.id = id + "-h-" + hIndex++;
      if (key && !headings.has(key)) headings.set(key, heading.id);
    }
    for (const nested of Array.from(body.querySelectorAll<HTMLAnchorElement>("a.internal-link"))) nested.removeAttribute("href");
    targets.set(path, { start: id, headings });
  }
  return targets.size > 0 ? { element: section, targets } : null;
}

const headingsSelector = headings;
