import type { ExportNoteRef, ExportRenderLifetime, PdfInternalLinksMode, PdfRenderHost } from "../../../platform/export-adapter.ts";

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
): void {
  const prefix = "obsidian://open?vault=" + encodeURIComponent(vault) + "&file=";
  for (const { anchor, path, subpath, fragment, label, originalNodes } of links) {
    if (anchor.hasAttribute("data-orbit-path-text")) {
      anchor.replaceChildren(...originalNodes.map(node => node.cloneNode(true)));
      anchor.removeAttribute("data-orbit-path-text");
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

export async function renderEmbeddedLinkPreviews(
  doc: Document,
  paths: readonly string[],
  host: PdfRenderHost,
  lifetime: ExportRenderLifetime,
  isDead: () => boolean,
): Promise<{ readonly element: HTMLElement; readonly targets: Map<string, EmbeddedLinkTarget> } | null> {
  const chosen = paths.filter(path => /\.md$/i.test(path)).slice(0, 20);
  if (!chosen.length) return null;
  const section = doc.createElement("section");
  section.className = "orbit-pdf-linked-previews";
  section.style.cssText = "margin-top:24px;padding-top:16px;border-top:1px solid var(--background-modifier-border)";
  const targets = new Map<string, EmbeddedLinkTarget>();
  for (const [index, path] of chosen.entries()) {
    const basename = (path.split("/").at(-1) || path).replace(/\.md$/i, "");
    let md: string;
    try {
      md = await host.readNoteMarkdown({ kind: "note", path, basename, extension: "md" });
    } catch {
      continue;
    }
    if (isDead()) return null;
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
    } catch {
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
