import type { NativePdfRequest } from "../../../contracts/services.ts";
import type {
  ElectronPrintOptions, ExportNoteRef, ExportRenderLifetime, MobilePdfBackend, PdfDesktopBackend,
  PdfRenderHost, PdfPrintOptions, PdfSettings, PrintSurfaceHandle, PrintWindowHandle,
} from "../../../platform/export-adapter.ts";
import { ExportSources, mergeOmissions } from "../prepare-word.ts";
import { noteLanguage } from "../note.ts";
import { describeOmission, OmissionLog, type ExportOmission } from "../note/omissions.ts";
import { decodeUriSafe, IMAGE_EXT_RE, stripVaultPath } from "../note/flow.ts";
import { applyCjkFonts, fontList, type FontPatch } from "./fonts.ts";
import type { TranslateFn } from "./i18n.ts";
import {
  BASE_CSS, MATH_SEL, PENDING, PX, SCAFFOLD, computeGeometry, loadLinkedStyles,
  num, parsePageRange, sheetCss, type PageGeometry,
} from "./layout.ts";
import { buildPageRuleCss, fitWideContent, makeEl, measurePrintedHeight, renderPropertiesBlock } from "./page-layout.ts";
import { applyPageLinks, checkEmbeds, cleanPdfMarkdown, renderEmbeddedLinkPreviews, resolvePageLinks, type EmbeddedLinkTarget, type PageLink, type RenderedDocEntry } from "./links.ts";
import { repairPdfBytes } from "./repair.ts";
import { MAX_PAGE_MM, clamp } from "./settings.ts";

export interface RenderedPageInput {
  readonly title: string;
  readonly html: string;
  readonly path?: string | undefined;
  readonly cssClasses?: readonly string[] | undefined;
  readonly frontmatter?: Record<string, unknown> | null | undefined;
  readonly extraCss?: string | undefined;
}

export interface PdfEngineHost extends PdfRenderHost {
  readonly cssCache: Map<string, string | null>;
  getCssVersion(): number;
  t: TranslateFn;
}

export interface PreparedPage {
  readonly title: string;
  readonly document: Document;
  readonly root: HTMLElement;
  readonly geometry: PageGeometry;
}

interface WindowWithEnhance extends Window {
  globalEnhance?: () => void;
  eval: (code: string) => unknown;
}

const gWin = (): typeof globalThis => (typeof window !== "undefined" ? window : globalThis);
export const sleep = (ms: number): Promise<void> => new Promise(resolve => gWin().setTimeout(resolve, ms));

const qs = <T extends Element = HTMLElement>(node: ParentNode, selector: string): T | null => node.querySelector<T>(selector);
const qsa = <T extends Element = HTMLElement>(node: ParentNode, selector: string): T[] => Array.from(node.querySelectorAll<T>(selector));
const ga = (node: Element, name: string): string | null => node.getAttribute(name);
const sa = (node: Element, name: string, value: string): void => node.setAttribute(name, value);
const sp = (node: HTMLElement, prop: string, value: string, priority?: string): void => node.style.setProperty(prop, value, priority);
const rp = (node: HTMLElement, prop: string): void => {
  node.style.removeProperty(prop);
};

export class PrintDocument {
  readonly host: PdfEngineHost;
  readonly #sources: ExportSources;
  readonly #omissions = new OmissionLog();
  private linkOmissionTotal = 0;
  readonly checkSources: () => void;
  readonly files: readonly ExportNoteRef[];
  readonly pages: readonly RenderedPageInput[] | null;
  readonly title: string;
  private readonly lifetime: ExportRenderLifetime;
  private surface: PrintSurfaceHandle | null = null;
  private handle: PrintWindowHandle | null = null;
  private desktop: PdfDesktopBackend | null = null;
  private mobile: MobilePdfBackend | null = null;
  win: Window | null = null;
  doc: Document | null = null;
  root: HTMLElement | null = null;
  vc: HTMLElement | null = null;
  private baseS: HTMLStyleElement | null = null;
  private optS: HTMLStyleElement | null = null;
  pageS: HTMLStyleElement | null = null;
  private userS: HTMLStyleElement | null = null;
  private sk: string | null = null;
  geom: PageGeometry | null = null;
  docs: RenderedDocEntry[] = [];
  private links: PageLink[] = [];
  private embeddedEl: HTMLElement | null = null;
  private embeddedTargets = new Map<string, EmbeddedLinkTarget>();
  callouts: HTMLElement[] = [];
  private patches: FontPatch[] = [];
  private baseFont = "sans-serif";
  private noteW = 700;
  private extraPageCss = "";
  destroyed = false;
  ready = false;

  constructor(
    host: PdfEngineHost,
    source: readonly ExportNoteRef[] | readonly RenderedPageInput[],
    title: string,
  ) {
    this.host = host;
    this.#sources = new ExportSources(host);
    this.checkSources = this.#sources.check;
    if (source.length > 0 && "html" in source[0]!) {
      this.pages = source as readonly RenderedPageInput[];
      this.files = this.pages.map((p, idx) => ({
        kind: "note",
        path: p.path ?? "page-" + idx + ".md",
        basename: p.title,
        extension: "md",
      }));
    } else {
      this.pages = null;
      this.files = source as readonly ExportNoteRef[];
    }
    this.title = title;
    this.lifetime = host.createRenderLifetime();
  }

  dead(): boolean {
    return this.destroyed || !this.root;
  }

  private el<K extends keyof HTMLElementTagNameMap>(
    parent: Node | null,
    tag: K,
    cls?: string,
    attrs?: Record<string, string>,
  ): HTMLElementTagNameMap[K] {
    return makeEl(this.doc!, parent, tag, cls, attrs);
  }

  private cfg<T>(key: string, fallback: T): T {
    try {
      const value = this.host.getVaultConfig(key);
      return value === undefined || value === null ? fallback : (value as T);
    } catch {
      return fallback;
    }
  }

  private setTheme(settings: PdfSettings): void {
    if (!this.doc) return;
    const dark = settings.theme === "dark" || (settings.theme === "app" && this.host.isAppDarkTheme());
    this.doc.body.classList.toggle("theme-dark", dark);
    this.doc.body.classList.toggle("theme-light", !dark);
  }

  async build(settings: PdfSettings): Promise<void> {
    if (this.destroyed) return;
    const desktop = await this.host.desktop();
    if (this.destroyed) return;
    let surface: PrintSurfaceHandle;
    if (desktop) {
      this.desktop = desktop;
      const handle = await desktop.openPrintWindow({ width: 900, height: 900 });
      if (this.destroyed) { handle.close(); return; }
      this.handle = surface = handle;
    } else {
      const mobile = (await this.host.mobilePdf?.()) ?? null;
      if (this.destroyed) return;
      if (!mobile) throw new Error("The print window could not be opened.");
      this.mobile = mobile;
      surface = mobile.openSurface({ width: 900, height: 900 });
      if (this.destroyed) { surface.close(); return; }
    }
    this.surface = surface;
    this.win = surface.win;
    this.doc = surface.doc;
    try {
      const doc = this.doc;
      const win = this.win as WindowWithEnhance;
      doc.open();
      doc.write(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><base><style></style><style></style><style></style><style></style></head><body>"
          + SCAFFOLD
          + "</body></html>",
      );
      doc.close();
      const hostWin = typeof window !== "undefined" ? (window as unknown as WindowWithEnhance) : undefined;
      if (hostWin && typeof hostWin.globalEnhance === "function" && typeof win.eval === "function") {
        win.eval.call(win, "(" + hostWin.globalEnhance.toString() + ")()");
      }
      const baseEl = qs<HTMLBaseElement>(doc, "base");
      if (baseEl && typeof location !== "undefined") baseEl.href = location.href;
      doc.title = this.title;
      if (typeof document !== "undefined") {

        doc.documentElement.className = document.documentElement.className;
        for (const attr of Array.from(document.body.attributes)) {
          if (attr.name !== "class" && attr.name !== "style") sa(doc.body, attr.name, attr.value);
        }
        doc.body.className = document.body.className;
        doc.body.style.cssText = document.body.style.cssText;
      }
      doc.body.classList.add("pb", "show-inline-title");
      this.setTheme(settings);
      const styles = qsa<HTMLStyleElement>(doc.head, "style");
      this.baseS = styles[0] ?? null;
      this.optS = styles[1] ?? null;
      this.pageS = styles[2] ?? null;
      this.userS = styles[3] ?? null;
      if (this.baseS) this.baseS.textContent = BASE_CSS;
      this.root = doc.getElementById("p");
      this.vc = this.root ? qs(this.root, ".view-content") : null;

      await loadLinkedStyles(this.host.cssCache);
      if (this.dead()) return;
      this.root!.classList.toggle("print", Boolean(settings.usePrintStyles));
      this.copyStyles(Boolean(settings.usePrintStyles));
      this.lifetime.load();

      const firstPath = this.files[0]?.path;
      const openWidth = firstPath ? this.host.getOpenNoteWidth(firstPath) : null;
      this.noteW = openWidth && openWidth > 100 ? openWidth : this.fallbackNoteWidth();

      if (this.pages) {
        const extraCssParts: string[] = [];
        for (let i = 0; i < this.pages.length && !this.dead(); i++) {
          const page = this.pages[i]!;
          if (page.extraCss) extraCssParts.push(page.extraCss);
          this.mountRenderedPage(page, this.files[i]!, i);
        }
        this.extraPageCss = extraCssParts.join("\n");
      } else {
        for (let i = 0; i < this.files.length && !this.dead(); i++) {
          await this.renderFile(this.files[i]!, i);
        }
      }
      const first = this.docs[0];
      if (first) doc.documentElement.lang = first.el.lang;
      await this.settle();
      if (this.dead()) return;
      this.copyStyles(Boolean(settings.usePrintStyles));
      this.sk = String(Boolean(settings.usePrintStyles)) + ":" + String(this.host.getCssVersion());
      this.prepare();
      if (!this.dead()) this.ready = true;
    } catch (err) {
      this.destroy();
      throw err;
    }
  }

  private fallbackNoteWidth(): number {
    if (typeof document === "undefined" || typeof window === "undefined") return 700;
    try {
      const raw = window.getComputedStyle(document.body).getPropertyValue("--file-line-width").trim();
      if (!raw) return 700;
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;visibility:hidden;width:" + raw;
      document.body.appendChild(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return width > 100 ? width : 700;
    } catch {
      return 700;
    }
  }

  private createDocContainer(
    file: ExportNoteRef,
    idx: number,
    extraClasses?: readonly string[],
    frontmatter?: Record<string, unknown> | null,
  ): RenderedDocEntry {
    const cls = ["markdown-preview-view", "markdown-rendered", "pv"];
    const flags: readonly [string, boolean, string][] = [
      ["readableLineLength", true, "is-readable-line-width"],
      ["foldHeading", true, "allow-fold-headings"],
      ["foldIndent", true, "allow-fold-lists"],
      ["showIndentGuide", true, "show-indentation-guide"],
      ["rightToLeft", false, "rtl"],
    ];
    for (const [key, fallback, className] of flags) {
      if (this.cfg(key, fallback)) cls.push(className);
    }
    if (this.cfg<string>("propertiesInDocument", "visible") !== "hidden") cls.push("show-properties");
    const docEl = this.el(this.vc!, "div", "markdown-reading-view pw pd", { id: "pd-" + idx });
    const viewEl = this.el(docEl, "div", cls.join(" "));
    if (extraClasses) {
      for (const name of extraClasses) {
        if (/^[\w-]+$/.test(name)) viewEl.classList.add(name);
      }
    }
    if (frontmatter) {
      for (const [key, val] of Object.entries(frontmatter)) {
        if (!/^cssclass(es)?$/i.test(key)) continue;
        const list = Array.isArray(val) ? val : [val];
        for (const raw of list) {
          if (typeof raw !== "string") continue;
          for (const token of raw.split(/[\s,]+/)) {
            if (/^[\w-]+$/.test(token)) viewEl.classList.add(token);
          }
        }
      }
    }
    const sz = this.el(viewEl, "div", "markdown-preview-sizer markdown-preview-section");
    Object.assign(this.el(sz, "div", "markdown-preview-pusher").style, { width: "1px", height: "0.1px" });
    const hdr = this.el(sz, "div", "mod-header mod-ui");
    this.el(hdr, "div", "inline-title pt", { role: "heading", "aria-level": "1" }).textContent = file.basename;
    if (frontmatter) this.buildProps(hdr, frontmatter);
    return { file, idx, el: docEl, viewEl, sz };
  }

  private wrapRenderedChildren(sz: HTMLElement, existing: Set<ChildNode>): void {
    for (const child of Array.from(sz.childNodes)) {
      if (existing.has(child)) continue;
      if (child.nodeType === 3 && !(child.textContent || "").trim()) continue;
      if (child.nodeType === 1 && (child as Element).tagName === "DIV" && /(^|\s)el-/.test((child as HTMLElement).className)) {
        continue;
      }
      const tag = child.nodeType === 1 ? (child as Element).tagName.toLowerCase() : "p";
      const sec = this.el(null, "div", "el-" + tag);
      if (child.nodeType === 1 && (child as Element).matches("pre.frontmatter")) {
        sec.classList.add("mod-frontmatter", "mod-ui");
      }
      sz.insertBefore(sec, child);
      sec.appendChild(child);
    }
    this.el(sz, "div", "mod-footer mod-ui");
  }

  private mountRenderedPage(page: RenderedPageInput, file: ExportNoteRef, idx: number): void {
    const entry = this.createDocContainer(file, idx, page.cssClasses, page.frontmatter ?? null);
    const prev = new Set<ChildNode>(Array.from(entry.sz.childNodes));
    const holder = this.doc!.createElement("div");
    holder.innerHTML = page.html;
    entry.el.lang = noteLanguage(holder.textContent ?? "", page.frontmatter?.["language"] ?? page.frontmatter?.["lang"]);
    while (holder.firstChild) {
      entry.sz.appendChild(holder.firstChild);
    }

    this.wrapRenderedChildren(entry.sz, prev);
    this.docs.push(entry);
  }

  get omissions(): readonly ExportOmission[] {
    const hiddenLinks = this.links.filter(link => link.path && !link.fragment && !this.#sources.canInclude(link.path)).length;
    const extra: ExportOmission[] = [];
    if (this.linkOmissionTotal) extra.push(describeOmission("vault-link", this.linkOmissionTotal, []));
    if (hiddenLinks) extra.push(describeOmission("vault-link", hiddenLinks, []));
    return mergeOmissions([this.#omissions.list(), extra]);
  }

  private dropUnsharedEmbeds(root: HTMLElement, from: string): void {
    for (const anchor of qsa<HTMLAnchorElement>(root, "a[href], a[data-href]")) {
      const raw = ga(anchor, "data-href") || ga(anchor, "href") || "";
      if (!raw || raw.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
      const path = this.host.parseLinktext(decodeUriSafe(raw)).path;
      if (!path) continue;
      const resolved = this.host.resolveLink(path, from);
      if (resolved && this.#sources.canInclude(resolved)) continue;
      const base = path.split("/").at(-1)?.replace(/\.md$/i, "") ?? "";
      const label = (anchor.textContent || "").trim();
      anchor.removeAttribute("href");
      anchor.removeAttribute("data-href");
      anchor.textContent = label && label !== base ? label : "";
      this.#omissions.add("vault-link", 1);
    }
    for (const el of qsa(root, ".markdown-embed[src], .internal-embed[src], embed[src], source[src], video[src], audio[src]")) {
      if (!el.parentNode) continue;
      const src = ga(el, "src") || "";
      if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) continue;
      const path = this.host.parseLinktext(decodeUriSafe(src)).path;
      if (!path) continue;
      const resolved = this.host.resolveLink(path, from);
      if (resolved && this.#sources.canInclude(resolved)) continue;
      el.remove();
      this.#omissions.add(IMAGE_EXT_RE.test(path) ? "picture-missing" : "embed-missing", 1, stripVaultPath(path));
    }
  }

  private async renderFile(file: ExportNoteRef, idx: number): Promise<void> {
    const md = await this.#sources.read(file);
    await checkEmbeds(md, file.path, this.host, this.#sources, this.#omissions);
    if (this.dead()) return;
    const clean = cleanPdfMarkdown(md, file.path, this.host, this.#sources);
    this.linkOmissionTotal += clean.linkOmissions;
    const fm = this.host.parseFrontmatter(md);
    const entry = this.createDocContainer(file, idx, undefined, fm);
    const prev = new Set<ChildNode>(Array.from(entry.sz.childNodes));
    entry.el.lang = noteLanguage(md, fm?.["language"] ?? fm?.["lang"]);
    await this.host.renderMarkdown(clean.text, entry.sz, file.path, this.lifetime);
    this.dropUnsharedEmbeds(entry.sz, file.path);
    if (this.dead()) return;
    this.wrapRenderedChildren(entry.sz, prev);
    this.docs.push(entry);
  }

  buildProps(hdr: HTMLElement, fm: Record<string, unknown>): void {
    if (!this.doc) return;
    renderPropertiesBlock(this.doc, hdr, fm, this.host);
  }

  async settle(): Promise<void> {
    if (this.dead()) return;
    const t0 = Date.now();
    const root = this.root!;
    const MO = (this.win as (Window & { MutationObserver?: typeof MutationObserver }) | null)?.MutationObserver ?? globalThis.MutationObserver;
    const quiet = (): Promise<void> => new Promise(resolve => {
      let quietTimer: ReturnType<typeof setTimeout> = 0 as unknown as ReturnType<typeof setTimeout>;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        observer?.disconnect();
        gWin().clearTimeout(quietTimer);
        gWin().clearTimeout(maxTimer);
        resolve();
      };
      const observer = MO ? new MO(() => {
        gWin().clearTimeout(quietTimer);
        quietTimer = gWin().setTimeout(finish, 200);
      }) : null;
      observer?.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
      quietTimer = gWin().setTimeout(finish, 200);
      const maxTimer = gWin().setTimeout(finish, 1500);
    });

    for (let last = -1, since = t0; !this.dead() && Date.now() - t0 < 12_000;) {
      await quiet();
      if (this.dead()) return;
      const pending = root.querySelectorAll(PENDING).length;
      if (!pending || (pending === last && Date.now() - since > 1500)) break;
      if (pending !== last) {
        last = pending;
        since = Date.now();
      }
    }
    if (this.dead()) return;
    if (qs(root, MATH_SEL)) {
      await Promise.race([
        Promise.resolve().then(() => this.host.finishRenderMath()).catch(() => {}),
        sleep(3000),
      ]);
    }
    if (this.dead()) return;
    const imgs = qsa<HTMLImageElement>(root, "img");
    for (const img of imgs) {
      if (ga(img, "loading") === "lazy") sa(img, "loading", "eager");
    }
    await Promise.race([
      Promise.all(
        imgs.map(img =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>(resolve => {
                img.addEventListener("load", () => resolve(), { once: true });
                img.addEventListener("error", () => resolve(), { once: true });
              }),
        ),
      ),
      sleep(10_000),
    ]);
  }

  prepare(): void {
    for (const entry of this.docs) {
      const firstBlock = Array.from(entry.sz.children).find(
        child => !child.classList.contains("mod-ui") && !child.classList.contains("markdown-preview-pusher"),
      );
      firstBlock?.classList.add("pf");
    }
    this.links = resolvePageLinks(this.docs, this.host);
    this.callouts = qsa(this.root!, ".callout.is-collapsed");
    sp(this.root!, "width", "700px", "important");
    this.root!.getBoundingClientRect();
    rp(this.root!, "width");
    this.baseFont = this.win?.getComputedStyle(this.docs[0]?.viewEl || this.root!).fontFamily || "sans-serif";
  }

  copyStyles(keepPrint: boolean): void {
    if (this.destroyed || !this.doc || typeof document === "undefined") return;
    for (const old of qsa(this.doc.head, "style[data-op]")) old.remove();
    const sheets = [...Array.from(document.styleSheets), ...Array.from(document.adoptedStyleSheets ?? [])];
    for (const sheet of sheets) {
      let css = "";
      try {
        css = sheetCss(sheet, keepPrint, document.baseURI, this.host.cssCache);
      } catch (err) {
        console.error("Orbit PDF", err);
      }
      if (!css) continue;
      const styleEl = this.el(null, "style", "", { "data-op": "" });
      styleEl.textContent = css;
      this.doc.head.insertBefore(styleEl, this.baseS);
    }
  }

  vaultLinks(separate: boolean): number {
    return this.links.filter(link => link.path && (separate ? link.elsewhere : !link.fragment)).length;
  }

  vaultLinkPaths(separate: boolean): readonly string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const link of this.links) {
      if (!link.path || !(separate ? link.elsewhere : !link.fragment) || seen.has(link.path)) continue;
      seen.add(link.path);
      out.push(link.path);
    }
    return out;
  }

  private async syncEmbeddedLinks(enable: boolean): Promise<void> {
    if (!enable) {
      this.embeddedEl?.remove();
      this.embeddedEl = null;
      this.embeddedTargets.clear();
      return;
    }
    if (this.embeddedEl || !this.doc || !this.root) return;
    const built = await renderEmbeddedLinkPreviews(this.doc, this.vaultLinkPaths(false), this.host, this.lifetime, this.#sources, () => this.dead());
    if (!built || this.dead()) return;
    this.root.appendChild(built.element);
    this.embeddedEl = built.element;
    this.embeddedTargets = built.targets;
  }

  async apply(settings: PdfSettings): Promise<void> {
    if (this.dead() || !this.doc || !this.win) return;
    const root = this.root!;
    const doc = this.doc;
    const win = this.win;
    const cs = (el: Element) => win.getComputedStyle(el);
    const main = this.docs[0]?.viewEl || doc.body;
    const probe = (value: string): string => {
      const span = this.el(main, "span");
      span.style.cssText = "position:absolute;visibility:hidden;color:" + value;
      const color = cs(span).color;
      span.remove();
      return color;
    };

    this.setTheme(settings);
    const toggles: readonly [string, boolean][] = [
      ["print", Boolean(settings.usePrintStyles)],
      ["nt", !settings.includeTitle],
      ["np", !settings.showProperties],
      ["wc", Boolean(settings.wrapCode)],
      ["av", Boolean(settings.avoidBreaks)],
      ["sg", settings.pageSize === "Single"],
      ["bh1", settings.breakBefore === "h1" || settings.breakBefore === "h2"],
      ["bh2", settings.breakBefore === "h2"],
      ["bhr", settings.breakBefore === "hr"],
    ];
    for (const [cls, on] of toggles) root.classList.toggle(cls, on);

    for (const callout of this.callouts) {
      callout.classList.toggle("is-collapsed", !settings.expandCallouts);
      const body = qs<HTMLElement>(callout, ":scope>.callout-content");
      if (body) body.style.display = settings.expandCallouts ? "" : "none";
      qs(callout, ":scope>.callout-title>.callout-fold")?.classList.toggle("is-collapsed", !settings.expandCallouts);
    }

    const sk = String(Boolean(settings.usePrintStyles)) + ":" + String(this.host.getCssVersion());
    if (this.sk !== sk) {
      if (!this.host.cssCache.size) await loadLinkedStyles(this.host.cssCache);
      if (this.dead()) return;
      this.copyStyles(Boolean(settings.usePrintStyles));
      this.sk = sk;
    }

    if (this.userS) {
      this.userS.textContent = [this.extraPageCss, settings.customCss || ""].filter(Boolean).join("\n");
    }

    const family = fontList(settings.fontFamily);
    const fontSize = num(settings.fontSize, 0);
    if (this.optS) {
      this.optS.textContent =
        (family ? "body.pb{--font-text:" + family + "," + this.baseFont + "!important}" : "")
        + (fontSize > 0 ? "body.pb{--font-text-size:" + clamp(fontSize, 6, 72) + "px!important}" : "");
    }

    this.patches = applyCjkFonts(win, root, this.optS, settings.cjkFont, this.host.isMacOS, this.patches);
    if (settings.internalLinks !== "plain") for (const path of this.vaultLinkPaths(false)) if (this.#sources.canInclude(path)) this.#sources.include(path);
    await this.syncEmbeddedLinks(settings.internalLinks === "embed");
    this.checkSources();
    if (this.dead()) return;
    applyPageLinks(this.links, settings.internalLinks, this.host.getVaultName(), this.embeddedTargets, path => this.#sources.canInclude(path));

    const geom = computeGeometry(settings, this.noteW);
    const targetWidth = Math.max(100, Math.round(geom.layoutWidth));
    const targetHeight = Math.max(100, Math.round(((geom.height - geom.top - geom.bottom) * PX) / geom.scale));
    if (this.surface?.resize) {
      this.surface.resize(targetWidth, targetHeight);
    } else if (Math.abs(win.innerWidth - targetWidth) > 2) {
      await new Promise<void>(resolve => {
        const finish = () => {
          gWin().clearTimeout(timer);
          this.win?.removeEventListener("resize", finish);
          resolve();
        };
        const timer = gWin().setTimeout(finish, 400);
        win.addEventListener("resize", finish);
        try {
          win.resizeTo(targetWidth, targetHeight);
        } catch {
          finish();
        }
      });
    }
    if (this.dead()) return;

    sp(root, "width", geom.layoutWidth + "px", "important");
    root.getBoundingClientRect();
    try {
      await Promise.race([doc.fonts.ready, sleep(4000)]);
    } catch {
    }
    if (this.dead()) return;

    for (const fitted of qsa(root, ".fit")) {
      rp(fitted, "zoom");
      fitted.classList.remove("fit");
    }

    if (settings.fitWide) {
      fitWideContent(win, root, Boolean(settings.wrapCode));
    }

    geom.pageHeight = geom.single
      ? clamp((this.printedHeight(root) * geom.scale) / PX + geom.top + geom.bottom + 1, 20, MAX_PAGE_MM)
      : geom.height;
    rp(root, "width");

    if (this.pageS) {
      const pageSettings = this.mobile
        ? { ...settings, headerLeft: "", headerCenter: "", headerRight: "", footerLeft: "", footerCenter: "", footerRight: "" }
        : settings;
      this.pageS.textContent = buildPageRuleCss(
        { ...pageSettings, pageBackground: pageSettings.pageBackground || this.doc!.body.classList.contains("theme-dark") },
        geom,
        this.title,
        this.host,
        cs(main).fontFamily || this.baseFont,
        probe,
      );
    }
    this.geom = geom;
  }

  printedHeight(root: HTMLElement): number {
    return measurePrintedHeight(this.win!, root);
  }

  preparedPage(): PreparedPage {
    if (this.destroyed || !this.doc || !this.root || !this.geom) {
      throw new Error("The print window could not be opened.");
    }
    return { title: this.title, document: this.doc, root: this.root, geometry: this.geom };
  }

  async prepareNativeRequest(options: PdfPrintOptions): Promise<NativePdfRequest> {
    const page = this.preparedPage();
    if (!this.mobile) throw new Error("The print window could not be opened.");
    this.checkSources();
    const request = await this.mobile.prepareRequest(page, options);
    this.checkSources();
    return request;
  }

  async printToNative(options: PdfPrintOptions, signal?: AbortSignal): Promise<NativePdfRequest> {
    const request = await this.prepareNativeRequest(options);
    if (this.destroyed || !this.mobile) throw new Error("The print window could not be opened.");
    this.checkSources();
    await this.mobile.printToPdf(request, signal);
    return request;
  }

  async printToBytes(options: PdfPrintOptions): Promise<Uint8Array> {
    const { root, geometry } = this.preparedPage();
    if (!this.handle || !this.desktop) throw new Error("The print window could not be opened.");
    const electronOpts: ElectronPrintOptions = {
      open: false,
      printBackground: true,
      preferCSSPageSize: true,
      scale: geometry.scale,
      generateDocumentOutline: Boolean(options.outline),
      generateTaggedPDF: Boolean(options.outline),
    };
    if (options.pageRange) {
      const range = parsePageRange(options.pageRange, options.pageCount || 0);
      if (!range.ok) {
        throw new Error("The page range does not fit this document.");
      }
      if (range.text) electronOpts.pageRanges = range.text;
    }
    const headings = options.outline
      ? qsa(root, 'h1,h2,h3,h4,h5,h6,[role="heading"]')
          .filter(node => node.getClientRects().length > 0)
          .map(node => (node.textContent || "").replace(/\s+/g, " ").trim())
          .filter(Boolean)
      : [];
    this.checkSources();
    const rawBytes = await this.handle.printToBytes(electronOpts);
    this.checkSources();
    if (this.destroyed) {
      throw new Error("The print window could not be opened.");
    }
    try {
      return repairPdfBytes(rawBytes, headings, this.desktop.zlib);
    } catch (err) {
      console.error("Orbit PDF", err);
      return rawBytes;
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    const surface = this.surface ?? this.handle;
    this.surface = this.handle = this.desktop = this.mobile = null;
    try { surface?.close(); } catch {}
    try { this.lifetime.unload(); } catch {}
    this.win = this.doc = this.root = this.vc = this.baseS = this.optS = this.pageS = this.userS = this.geom = null;
    this.docs = [];
    this.links = [];
    this.embeddedEl = null;
    this.embeddedTargets.clear();
    this.callouts = [];
    this.patches = [];
  }
}
