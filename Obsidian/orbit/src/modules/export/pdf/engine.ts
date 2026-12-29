import type {
  ElectronPrintOptions,
  ExportNoteRef,
  ExportRenderLifetime,
  PdfDesktopBackend,
  PdfPrintOptions,
  PdfSettings,
  PrintWindowHandle,
} from "../../../platform/export-adapter.ts";
import { CJK_RE, cjkFallbackFonts, fontList } from "./fonts.ts";
import type { TranslateFn } from "./i18n.ts";
import {
  BASE_CSS,
  ICONS,
  MATH_SEL,
  PENDING,
  PRINTED_LINE_PX,
  PX,
  SCAFFOLD,
  computeGeometry,
  fitZoom,
  loadLinkedStyles,
  mm,
  normH,
  num,
  parsePageRange,
  sheetCss,
  tplContent,
  type PageGeometry,
} from "./layout.ts";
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

export interface PdfEngineHost {
  readonly isMacOS: boolean;
  readonly cssCache: Map<string, string | null>;
  getCssVersion(): number;
  desktop(): Promise<PdfDesktopBackend | null>;
  getVaultName(): string;
  getVaultConfig(key: string): unknown;
  readNoteMarkdown(note: ExportNoteRef): Promise<string>;
  getOpenNoteWidth(notePath: string): number | null;
  createRenderLifetime(): ExportRenderLifetime;
  renderMarkdown(markdown: string, container: HTMLElement, sourcePath: string, lifetime: ExportRenderLifetime): Promise<void>;
  finishRenderMath(): Promise<void>;
  parseFrontmatter(markdown: string): Record<string, unknown> | null;
  parseLinktext(linktext: string): { path: string; subpath: string };
  resolveLink(linkpath: string, sourcePath: string): string | null;
  getPropertyType(key: string, value: unknown): { type: string; icon?: string } | null;
  setIcon(el: HTMLElement, icon: string): void;
  formatDateNow(): { date: string; time: string };
  isAppDarkTheme(): boolean;
  t: TranslateFn;
}

interface RenderedDocEntry {
  readonly file: ExportNoteRef;
  readonly idx: number;
  readonly el: HTMLElement;
  readonly viewEl: HTMLElement;
  readonly sz: HTMLElement;
}

interface LinkTargetInfo {
  path: string;
  sub: string;
  anc: string;
  elsewhere: boolean;
}

interface FontPatch {
  readonly node: HTMLElement;
  readonly prev: string;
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
  readonly files: readonly ExportNoteRef[];
  readonly pages: readonly RenderedPageInput[] | null;
  readonly title: string;
  readonly markdownOverride: Map<string, string> | null = null;
  private readonly lifetime: ExportRenderLifetime;
  private handle: PrintWindowHandle | null = null;
  private desktop: PdfDesktopBackend | null = null;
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
  links: HTMLAnchorElement[] = [];
  linkInfo: WeakMap<HTMLAnchorElement, LinkTargetInfo> = new WeakMap();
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
    const node = this.doc!.createElement(tag);
    if (cls) node.className = cls;
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        sa(node, key, value);
      }
    }
    if (parent) parent.appendChild(node);
    return node;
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
    if (!desktop) {
      throw new Error("The print window could not be opened.");
    }
    this.desktop = desktop;
    const handle = await desktop.openPrintWindow({ width: 900, height: 900 });
    if (this.destroyed) {
      handle.close();
      return;
    }
    this.handle = handle;
    this.win = handle.win;
    this.doc = handle.doc;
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
      if (hostWin && typeof hostWin.globalEnhance === "function") {
        win.eval.call(win, "(" + hostWin.globalEnhance.toString() + ")()");
      }
      const baseEl = qs<HTMLBaseElement>(doc, "base");
      if (baseEl && typeof location !== "undefined") baseEl.href = location.href;
      doc.title = this.title;
      if (typeof document !== "undefined") {
        doc.documentElement.lang = document.documentElement.lang || "";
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
    while (holder.firstChild) {
      entry.sz.appendChild(holder.firstChild);
    }
    this.wrapRenderedChildren(entry.sz, prev);
    this.docs.push(entry);
  }

  async renderFile(file: ExportNoteRef, idx: number): Promise<void> {
    const md = this.markdownOverride?.has(file.path)
      ? this.markdownOverride.get(file.path)!
      : await this.host.readNoteMarkdown(file);
    if (this.dead()) return;
    const fm = this.host.parseFrontmatter(md);
    const entry = this.createDocContainer(file, idx, undefined, fm);
    const prev = new Set<ChildNode>(Array.from(entry.sz.childNodes));
    await this.host.renderMarkdown(md, entry.sz, file.path, this.lifetime);
    if (this.dead()) return;
    this.wrapRenderedChildren(entry.sz, prev);
    this.docs.push(entry);
  }

  buildProps(hdr: HTMLElement, fm: Record<string, unknown>): void {
    const keys = Object.keys(fm).filter(key => key !== "position");
    if (!keys.length) return;
    const mk = <K extends keyof HTMLElementTagNameMap = "div">(
      parent: HTMLElement,
      suffix: string,
      tag?: K,
      attrs?: Record<string, string>,
    ): HTMLElementTagNameMap[K] => this.el(parent, (tag ?? "div") as K, "metadata-" + suffix, attrs);
    const box = mk(hdr, "container pp", "div", { "data-property-count": String(keys.length) });
    mk(mk(box, "properties-heading"), "properties-title").textContent = this.host.t("Properties");
    const list = mk(mk(box, "content"), "properties");
    for (const key of keys) {
      const value = fm[key];
      const info = this.host.getPropertyType(key, value);
      let type = info?.type || "";
      const icon = info?.icon || "";
      if (!type) {
        type = key === "tags" || key === "aliases"
          ? key
          : Array.isArray(value)
            ? "multitext"
            : typeof value === "boolean"
              ? "checkbox"
              : typeof value === "number"
                ? "number"
                : "text";
      }
      const row = mk(list, "property", "div", { "data-property-key": key, "data-property-type": type });
      const keyEl = mk(row, "property-key");
      const valEl = mk(row, "property-value", "div", { "data-property-type": type });
      this.host.setIcon(mk(keyEl, "property-icon", "span"), icon || "lucide-" + (ICONS[type] || "text"));
      mk(keyEl, "property-key-input", "input", { type: "text", value: key, readonly: "" });
      if (Array.isArray(value)) {
        const pills = this.el(valEl, "div", "multi-select-container");
        for (const item of value) {
          this.propText(this.el(this.el(pills, "div", "multi-select-pill"), "div", "multi-select-pill-content"), item);
        }
      } else if (typeof value === "boolean") {
        mk(valEl, "input-checkbox", "input", value ? { type: "checkbox", checked: "" } : { type: "checkbox" });
      } else {
        this.propText(mk(valEl, "input-longtext"), value);
      }
    }
  }

  private propText(parent: HTMLElement, value: unknown): void {
    const text = value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
    const link = /^\s*\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]\s*$/.exec(text);
    if (link?.[1]) {
      this.el(parent, "a", "internal-link", { "data-href": link[1].trim() }).textContent = (link[2] || link[1]).trim();
    } else if (/^https?:\/\/\S+$/i.test(text)) {
      this.el(parent, "a", "external-link", { href: text }).textContent = text;
    } else {
      parent.textContent = text;
    }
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
    const anchors = new Map<string, { doc: string; hs: Map<string, string> }>();
    for (const entry of this.docs) {
      const hs = new Map<string, string>();
      let count = 0;
      for (const heading of qsa(entry.sz, "h1,h2,h3,h4,h5,h6")) {
        if (heading.closest(".markdown-embed,.internal-embed")) continue;
        if (!heading.id) heading.id = "ph-" + entry.idx + "-" + count++;
        const key = normH(ga(heading, "data-heading") || heading.textContent);
        if (key && !hs.has(key)) hs.set(key, heading.id);
      }
      anchors.set(entry.file.path, { doc: entry.el.id, hs });
      const firstBlock = Array.from(entry.sz.children).find(
        child => !child.classList.contains("mod-ui") && !child.classList.contains("markdown-preview-pusher"),
      );
      firstBlock?.classList.add("pf");
    }

    const split = (linktext: string) => this.host.parseLinktext(linktext);
    const resolveTarget = (parsed: { path: string; subpath: string }, fromPath: string): string | null =>
      parsed.path ? this.host.resolveLink(parsed.path, fromPath) : fromPath;
    const embedOf = (node: Element): Element | null => node.parentElement?.closest(".markdown-embed[src]") ?? null;
    const sourcePathOf = (node: Element, entry: RenderedDocEntry): string => {
      const emb = embedOf(node);
      if (!emb) return entry.file.path;
      const from = sourcePathOf(emb, entry);
      const src = ga(emb, "src") || "";
      return resolveTarget(split(src), from) || from;
    };

    for (const entry of this.docs) {
      for (const anchor of qsa<HTMLAnchorElement>(entry.sz, "a.internal-link")) {
        const parsed = split(ga(anchor, "data-href") || ga(anchor, "href") || "");
        const fromPath = sourcePathOf(anchor, entry);
        const destPath = resolveTarget(parsed, fromPath);
        const emb = embedOf(anchor);
        const info: LinkTargetInfo = {
          path: destPath || "",
          sub: parsed.subpath || "",
          anc: "",
          elsewhere: Boolean(destPath) && destPath !== entry.file.path,
        };
        const known = destPath ? anchors.get(destPath) : undefined;
        const headingKey = info.sub && !info.sub.startsWith("#^")
          ? normH(info.sub.split("#").filter(Boolean).pop())
          : "";
        const near = headingKey && emb && destPath === fromPath
          ? qsa(emb, "h1,h2,h3,h4,h5,h6").find(
              h => embedOf(h) === emb && normH(ga(h, "data-heading") || h.textContent) === headingKey,
            )
          : null;
        if (near) {
          if (!near.id) near.id = "pe-" + this.links.length;
          info.anc = near.id;
          info.elsewhere = false;
        } else if (known) {
          info.anc = (headingKey && known.hs.get(headingKey)) || known.doc;
        }
        anchor.classList.toggle("is-unresolved", !destPath);
        this.linkInfo.set(anchor, info);
        this.links.push(anchor);
      }
    }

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
    return this.links.filter(anchor => {
      const info = this.linkInfo.get(anchor);
      return Boolean(info?.path) && (separate ? info!.elsewhere : !info!.anc);
    }).length;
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

    for (const patch of this.patches) {
      if (patch.prev) sp(patch.node, "font-family", patch.prev);
      else rp(patch.node, "font-family");
    }
    this.patches = [];

    const cjk = cjkFallbackFonts(settings.cjkFont, this.host.isMacOS, win.navigator?.languages, doc);
    if (cjk) {
      const marker = (cjk.split(",")[0] ?? "").replace(/["']/g, "").trim().toLowerCase();
      const hasMarker = (val: string) => val.toLowerCase().includes(marker);
      const bodyStyle = cs(doc.body);
      const varsCss = ["--font-text", "--font-interface", "--font-monospace", "--font-mermaid"]
        .map(key => {
          const val = bodyStyle.getPropertyValue(key).trim();
          return val && !hasMarker(val) ? key + ":" + val + "," + cjk + "!important;" : "";
        })
        .join("");
      if (varsCss && this.optS) this.optS.textContent += "body.pb{" + varsCss + "}";

      const walker = doc.createTreeWalker(root, 4);
      const seen = new Set<HTMLElement>();
      for (let node: Node | null; (node = walker.nextNode());) {
        const parent = node.parentElement;
        if (!parent || seen.has(parent) || !CJK_RE.test(node.nodeValue || "")) continue;
        seen.add(parent);
        const currentFont = cs(parent).fontFamily;
        if (!currentFont || hasMarker(currentFont)) continue;
        this.patches.push({ node: parent, prev: parent.style.getPropertyValue("font-family") });
        sp(parent, "font-family", currentFont + "," + cjk);
      }
    }

    const vaultName = encodeURIComponent(this.host.getVaultName());
    for (const anchor of this.links) {
      const info = this.linkInfo.get(anchor);
      if (!info) continue;
      if (info.anc) sa(anchor, "href", "#" + info.anc);
      else if (info.path && settings.internalLinks === "obsidian") {
        sa(anchor, "href", "obsidian://open?vault=" + vaultName + "&file=" + encodeURIComponent(info.path + info.sub));
      } else {
        anchor.removeAttribute("href");
      }
    }

    const geom = computeGeometry(settings, this.noteW);
    const targetWidth = Math.max(100, Math.round(geom.layoutWidth));
    if (Math.abs(win.innerWidth - targetWidth) > 2) {
      await new Promise<void>(resolve => {
        const finish = () => {
          gWin().clearTimeout(timer);
          this.win?.removeEventListener("resize", finish);
          resolve();
        };
        const timer = gWin().setTimeout(finish, 400);
        win.addEventListener("resize", finish);
        try {
          win.resizeTo(targetWidth, Math.max(100, Math.round(((geom.height - geom.top - geom.bottom) * PX) / geom.scale)));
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
      const shrink = (node: HTMLElement, room: number, measureWidth: () => number) => {
        fitZoom(room, zoom => {
          sp(node, "zoom", String(zoom));
          return measureWidth();
        });
        node.classList.add("fit");
      };
      for (const table of qsa<HTMLTableElement>(root, "table")) {
        const parent = table.parentElement;
        const style = parent && !parent.closest(".fit") ? cs(parent) : null;
        const room = style ? parent!.clientWidth - num(style.paddingLeft, 0) - num(style.paddingRight, 0) : 0;
        if (!(room > 0 && table.offsetWidth > room + 1)) continue;
        const ownVal = table.style.getPropertyValue("width");
        const ownPrio = table.style.getPropertyPriority("width");
        const maxCells = Math.max(0, ...Array.from(table.rows).map(row => row.cells.length));
        const lines = 1 + maxCells;
        sp(table, "width", "min-content", "important");
        shrink(table, room - lines * PRINTED_LINE_PX, () => table.getBoundingClientRect().width);
        sp(table, "width", ownVal, ownPrio);
      }
      const selector = settings.wrapCode ? ".math-block" : ".math-block,pre:not(.frontmatter)";
      for (const el of qsa(root, selector)) {
        const room = el.clientWidth;
        if (!el.closest(".fit") && room > 0 && el.scrollWidth > room + 1) {
          shrink(el, room, () => (room * el.scrollWidth) / el.clientWidth);
        }
      }
    }

    geom.pageHeight = geom.single
      ? clamp((this.printedHeight(root) * geom.scale) / PX + geom.top + geom.bottom + 1, 20, MAX_PAGE_MM)
      : geom.height;
    rp(root, "width");

    const { date, time } = this.host.formatDateNow();
    const vars = { title: this.title, date, time, vault: this.host.getVaultName() };
    const hfPt = Math.round(clamp(num(settings.hfFontSize, 9), 5, 24) * 100) / 100;
    const boxStyle = "font:400 " + hfPt + "pt/1.3 " + (cs(main).fontFamily || this.baseFont) + ";color:" + probe("var(--text-muted)") + ";";
    let pageCss =
      "@page{size:" + mm(geom.width) + " " + mm(geom.pageHeight)
      + ";margin:" + [geom.top, geom.right, geom.bottom, geom.left].map(mm).join(" ") + ";"
      + (settings.pageBackground ? "background:" + probe("var(--background-primary)") + ";" : "");
    const edges: readonly [string, "header" | "footer"][] = [["top", "header"], ["bottom", "footer"]];
    const aligns: readonly [string, "Left" | "Center" | "Right"][] = [["left", "Left"], ["center", "Center"], ["right", "Right"]];
    for (const [edge, prefix] of edges) {
      for (const [align, suffix] of aligns) {
        const key = (prefix + suffix) as keyof PdfSettings;
        const content = tplContent(settings[key], vars);
        if (content) pageCss += "@" + edge + "-" + align + "{content:" + content + ";text-align:" + align + ";" + boxStyle + "}";
      }
    }
    if (this.pageS) this.pageS.textContent = pageCss + "}";
    this.geom = geom;
  }

  printedHeight(root: HTMLElement): number {
    const win = this.win!;
    const saved: [HTMLElement, string, string, string, string][] = [];
    for (const table of qsa(root, "table.fit")) {
      const width = PRINTED_LINE_PX / num(table.style.getPropertyValue("zoom"), 1) + "px";
      for (const cell of qsa(table, "td,th")) {
        const current = win.getComputedStyle(cell);
        for (const side of ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width"]) {
          if (num(current.getPropertyValue(side), 0) > 0) {
            saved.push([cell, side, width, cell.style.getPropertyValue(side), cell.style.getPropertyPriority(side)]);
          }
        }
      }
    }
    for (const [cell, side, width] of saved) sp(cell, side, width, "important");
    const { height } = root.getBoundingClientRect();
    for (const [cell, side, , prevVal, prevPrio] of saved) sp(cell, side, prevVal, prevPrio);
    return height;
  }

  async printToBytes(options: PdfPrintOptions, open = false): Promise<Uint8Array> {
    if (this.dead() || !this.handle || !this.geom || !this.desktop) {
      throw new Error("The print window could not be opened.");
    }
    const electronOpts: ElectronPrintOptions = {
      open: Boolean(open),
      printBackground: true,
      preferCSSPageSize: true,
      scale: this.geom.scale,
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
      ? qsa(this.root!, 'h1,h2,h3,h4,h5,h6,[role="heading"]')
          .filter(node => node.getClientRects().length > 0)
          .map(node => (node.textContent || "").replace(/\s+/g, " ").trim())
          .filter(Boolean)
      : [];
    const rawBytes = await this.handle.printToBytes(electronOpts);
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
    const handle = this.handle;
    this.handle = null;
    try {
      handle?.close();
    } catch {
    }
    try {
      this.lifetime.unload();
    } catch {
    }
    this.win = null;
    this.doc = null;
    this.root = null;
    this.vc = null;
    this.baseS = null;
    this.optS = null;
    this.pageS = null;
    this.userS = null;
    this.geom = null;
    this.docs = [];
    this.links = [];
    this.callouts = [];
    this.patches = [];
  }
}

export async function printRenderedPageToBytes(
  pages: RenderedPageInput | readonly RenderedPageInput[],
  options: PdfPrintOptions,
  host: PdfEngineHost,
): Promise<Uint8Array> {
  const list = Array.isArray(pages) ? (pages as readonly RenderedPageInput[]) : [pages as RenderedPageInput];
  if (!list.length) throw new Error("There are no notes to export.");
  const title = list.length === 1 ? list[0]!.title : host.t("{n} notes", { n: list.length });
  const job = new PrintDocument(host, list, title);
  try {
    await job.build(options);
    await job.apply(options);
    return await job.printToBytes(options, false);
  } finally {
    job.destroy();
  }
}

export async function renderNotesToPdfBytes(
  notes: readonly ExportNoteRef[],
  title: string,
  options: PdfPrintOptions,
  host: PdfEngineHost,
): Promise<Uint8Array> {
  if (!notes.length) throw new Error("There are no notes to export.");
  const job = new PrintDocument(host, notes, title);
  try {
    await job.build(options);
    await job.apply(options);
    return await job.printToBytes(options, false);
  } finally {
    job.destroy();
  }
}
