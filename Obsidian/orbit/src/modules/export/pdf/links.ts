import type { ExportNoteRef, PdfInternalLinksMode, PdfRenderHost } from "../../../platform/export-adapter.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { scanHtml } from "../html.ts";
import { decodeUriSafe } from "../note/flow.ts";
import { noNote, type ExportSources } from "../prepare-word.ts";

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
}

function headingKey(value: unknown): string {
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
      links.push({ anchor, path, subpath, fragment, elsewhere });
    }
  }
  return links;
}

export function applyPageLinks(links: readonly PageLink[], mode: PdfInternalLinksMode, vault: string): void {
  const prefix = "obsidian://open?vault=" + encodeURIComponent(vault) + "&file=";
  for (const { anchor, path, subpath, fragment } of links) {
    if (fragment) anchor.setAttribute("href", "#" + fragment);
    else if (path && mode === "obsidian") anchor.setAttribute("href", prefix + encodeURIComponent(path + subpath));
    else anchor.removeAttribute("href");
  }
}

export async function checkEmbeds(markdown: string, path: string, host: PdfRenderHost, sources: ExportSources) {
  const pending = [{ markdown, path }], seen = new Set([path]);
  for (const note of pending) {
    const tree = parse(note.markdown), definitions = new Map<string, string>();
    const targets = new Set<string>();
    for (const block of tree.blocks()) {
      if (block.kind === "linkDefinition") definitions.set(block.label.trim().toLowerCase(), block.address);
    }
    for (const block of tree.blocks()) {
      for (const link of tree.inline(block)) {
        if (!("embed" in link) || !link.embed) continue;
        const raw = link.kind === "wikilink" ? link.target : link.kind === "link" ? link.address : definitions.get(link.reference.trim().toLowerCase());
        if (raw) targets.add(raw);
      }
    }
    for (const tag of scanHtml(note.markdown, "block")) {
      if (tag.kind !== "tag" || tag.closing) continue;
      const src = tag.attributes.get("src");
      if (src) targets.add(src);
    }
    for (const raw of targets) {
      if (/^(?:app|file|obsidian|capacitor):/i.test(raw)) noNote();
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
      const target = host.parseLinktext(decodeUriSafe(raw)).path;
      if (!target) continue;
      const resolved = host.resolveLink(target, note.path);
      if (!resolved || seen.has(resolved)) continue;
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
