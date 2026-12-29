import type { ExportNoteRef, PdfInternalLinksMode, PdfRenderHost } from "../../../platform/export-adapter.ts";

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
}

export interface EmbeddedLinkTarget {
  readonly start: string;
  readonly headings: ReadonlyMap<string, string>;
}

const savedChildren = new WeakMap<HTMLAnchorElement, readonly Node[]>();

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
      links.push({ anchor, path, subpath, fragment, elsewhere, label: anchor.textContent || "" });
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

function restoreAnchor(anchor: HTMLAnchorElement): void {
  const prior = savedChildren.get(anchor);
  if (!prior) return;
  anchor.replaceChildren(...prior.map(node => node.cloneNode(true)));
  savedChildren.delete(anchor);
}

export function applyPageLinks(
  links: readonly PageLink[],
  mode: PdfInternalLinksMode,
  vault: string,
  embedded?: ReadonlyMap<string, EmbeddedLinkTarget>,
): void {
  const prefix = "obsidian://open?vault=" + encodeURIComponent(vault) + "&file=";
  for (const { anchor, path, subpath, fragment, label } of links) {
    restoreAnchor(anchor);
    if (fragment) {
      anchor.setAttribute("href", "#" + fragment);
    } else if (path && mode === "obsidian") {
      anchor.setAttribute("href", prefix + encodeURIComponent(path + subpath));
    } else if (path && mode === "path") {
      anchor.removeAttribute("href");
      savedChildren.set(anchor, Array.from(anchor.childNodes).map(node => node.cloneNode(true)));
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
