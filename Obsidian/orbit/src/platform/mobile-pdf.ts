import type { NativePdfMargins, NativePdfPageSize, NativePdfRequest, Printing } from "../contracts/services.ts";
import { Refusal } from "../kernel/index.ts";
import type { PdfMarginPreset, PdfPaperSize, PdfSettings, PrintSurfaceHandle } from "./export-adapter.ts";
import type { PrintingController } from "./services/printing.ts";

export interface NativePageGeometry {
  readonly width: number;
  readonly height: number;
  readonly pageHeight: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
  readonly scale: number;
}

export interface PreparedNativePage {
  readonly title: string;
  readonly document: Document;
  readonly root: HTMLElement;
  readonly geometry: NativePageGeometry;
}

export interface MobilePdfPort {
  printToPdf(request: NativePdfRequest, signal?: AbortSignal): Promise<void>;
  baseUrl(): string;
}

export interface MobilePdfBackend extends MobilePdfPort {
  openSurface(options: { readonly width: number; readonly height: number }): PrintSurfaceHandle;
  prepareRequest(
    page: PreparedNativePage,
    settings: Pick<PdfSettings, "pageSize" | "landscape" | "margin" | "pageBackground" | "theme">,
    options?: SerializeNativeOptions,
  ): Promise<NativePdfRequest>;
}

export interface SerializeNativeOptions {
  readonly baseUrl?: string;
  readonly hostDocument?: Document;
  readonly readImageDataUrl?: (src: string, img: HTMLImageElement) => Promise<string | null>;
}

export interface ProbeMobilePdfDeps {
  readonly platform?: object | null | undefined;
  readonly win?: object | null | undefined;
}

const field = (value: unknown, key: string): unknown =>
  value !== null && (typeof value === "object" || typeof value === "function")
    ? Reflect.get(value, key)
    : undefined;

const SIZES: ReadonlySet<string> = new Set(["A3", "A4", "A5", "Legal", "Letter", "Tabloid"]);
const DEV_PATH = /file:\/\/|capacitor_file_|app:\/\/(?!obsidian\.md(?:[/?#"'\s)]|$))|(?:^|[\s"'(=:])\/(?:Users|var\/mobile|private\/var|storage\/emulated|sdcard|Volumes)\/|(?:^|[\s"'(=:])\/home\/[^/\s"'<>]+\/|(?:^|[\s"'(=:])[A-Za-z]:(?:\\|\/(?:Users|Windows|Program Files|[^/\s"'<>]+\/))/i;
const URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi;

export const normalizeNativePageSize = (size: PdfPaperSize, fallback: NativePdfPageSize = "A4"): NativePdfPageSize =>
  SIZES.has(size) ? (size as NativePdfPageSize) : fallback;

export const nativeMarginsFor = (margin: PdfMarginPreset): NativePdfMargins =>
  margin === "none" || margin === "custom" ? 1 : margin === "narrow" ? 2 : 0;

export function safeBaseUrl(raw: string | undefined): string {
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol === "capacitor:" && u.hostname === "localhost") return `capacitor://${u.host}/`;
    if (u.protocol === "app:" && u.hostname === "obsidian.md") return "app://obsidian.md/";
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return `${u.origin}/`;
  } catch {}
  return "";
}

export const containsDevicePath = (text: string): boolean => DEV_PATH.test(text);

const cleanCss = (css: string): string =>
  css
    .replace(/@import\s+(?:"([^"]*)"|'([^']*)')[^;]*;?/gi, (full, d?: string, s?: string) =>
      DEV_PATH.test(d ?? s ?? "") ? "" : full)
    .replace(URL_RE, (full, d?: string, s?: string, u?: string) => {
      const raw = d ?? s ?? u ?? "";
      return raw && !raw.startsWith("data:") && DEV_PATH.test(raw) ? "none" : full;
    })
    .replace(/<\/(style)/gi, "<\\/$1");

async function readLocalImage(src: string, img: HTMLImageElement): Promise<string | null> {
  if (typeof fetch === "function") {
    try {
      const res = await fetch(src);
      if (res.ok) {
        const mime = (res.headers.get("content-type") || "image/png").split(";")[0]!.trim() || "image/png";
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength) {
          let bin = "";
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return `data:${mime};base64,${btoa(bin)}`;
        }
      }
    } catch {}
  }
  if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0 && img.ownerDocument) {
    try {
      const c = img.ownerDocument.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      if (ctx) { ctx.drawImage(img, 0, 0); return c.toDataURL("image/png"); }
    } catch {}
  }
  return null;
}

function pageBg(page: PreparedNativePage, settings: Pick<PdfSettings, "pageBackground" | "theme">): string {
  const dark = page.document.body.classList.contains("theme-dark");
  if (!settings.pageBackground && !dark) return "#ffffff";
  try {
    const probe = page.document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;color:var(--background-primary)";
    page.document.body.appendChild(probe);
    const color = page.document.defaultView?.getComputedStyle(probe).color || "";
    probe.remove();
    if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color;
  } catch {}
  return dark ? "#1e1e1e" : "#ffffff";
}

export async function serializePreparedPageForNative(
  page: PreparedNativePage,
  settings: Pick<PdfSettings, "pageSize" | "landscape" | "margin" | "pageBackground" | "theme">,
  options: SerializeNativeOptions = {},
): Promise<NativePdfRequest> {
  const doc = page.document, clone = doc.documentElement.cloneNode(true) as HTMLElement;
  const head = clone.querySelector("head"), baseUrl = safeBaseUrl(options.baseUrl ?? doc.baseURI);
  for (const el of clone.querySelectorAll("script")) el.remove();
  for (const base of clone.querySelectorAll("base")) if (baseUrl) base.setAttribute("href", baseUrl); else base.remove();

  const readImg = options.readImageDataUrl ?? readLocalImage;
  const liveImgs = Array.from(doc.querySelectorAll<HTMLImageElement>("img"));
  const cache = new Map<string, Promise<string | null>>();
  await Promise.all(Array.from(clone.querySelectorAll<HTMLImageElement>("img")).map(async (img, idx) => {
    const src = (img.getAttribute("src") || "").trim();
    if (!src || src.startsWith("data:") || src.startsWith("#") || /^obsidian:/i.test(src)) return;
    if (!DEV_PATH.test(src) && !/^(?:app|capacitor|file):/i.test(src)) return;
    const p = cache.get(src) ?? (cache.set(src, readImg(src, liveImgs[idx] ?? img).catch(() => null)), cache.get(src)!);
    const data = await p;
    if (data?.startsWith("data:") && !DEV_PATH.test(data)) img.setAttribute("src", data);
    else img.removeAttribute("src");
  }));

  const cloneRoot = clone.querySelector<HTMLElement>("#p");
  if (cloneRoot) {
    cloneRoot.style.removeProperty("width");
    if (Math.abs(page.geometry.scale - 1) > 0.001) cloneRoot.style.setProperty("zoom", String(page.geometry.scale));
  }

  const hostDoc = options.hostDocument ?? (typeof document !== "undefined" ? document : undefined);
  if (head && clone.querySelector("mjx-container")) {
    const existing = clone.querySelector<HTMLStyleElement>("#MJX-CHTML-styles");
    if (!existing || !(existing.textContent || "").trim()) {
      const mjx = hostDoc?.getElementById("MJX-CHTML-styles");
      let css = mjx?.textContent || "";
      try {
        const sheet = field(mjx, "sheet");
        const rules = field(sheet, "cssRules");
        if (rules && typeof rules === "object" && "length" in rules) {
          const list = Array.from(rules as ArrayLike<CSSRule>, r => r.cssText);
          if (list.length) css = list.join("\n");
        }
      } catch {}
      if (css) {
        const s = existing ?? doc.createElement("style");
        s.id = "MJX-CHTML-styles";
        s.textContent = css;
        if (!existing) head.appendChild(s);
      }
    }
  }

  if (head) {
    const { top, right, bottom, left } = page.geometry;
    const pad = `body.pb{padding:${top}mm ${right}mm ${bottom}mm ${left}mm!important;box-sizing:border-box!important}`;
    const s = doc.createElement("style");
    s.setAttribute("data-orbit-mobile-pdf", "");
    s.textContent = `html,body{background:${pageBg(page, settings)}!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}@media screen{${pad}}${settings.margin === "custom" || settings.margin === "wide" ? `@media print{${pad}}` : ""}`;
    head.appendChild(s);
  }

  for (const el of clone.querySelectorAll("*")) {
    for (const a of ["href", "xlink:href", "src", "data-src", "srcset", "poster", "data"]) {
      const v = el.getAttribute(a);
      if (v && !(a === "href" && /^obsidian:/i.test(v.trim())) && DEV_PATH.test(v)) el.removeAttribute(a);
    }
    const st = el.getAttribute("style");
    if (st && DEV_PATH.test(st)) el.setAttribute("style", cleanCss(st));
  }
  for (const s of clone.querySelectorAll("style")) s.textContent = cleanCss(s.textContent || "");

  return {
    title: page.title,
    pageSize: normalizeNativePageSize(settings.pageSize),
    landscape: Boolean(settings.landscape),
    marginsType: nativeMarginsFor(settings.margin),
    html: "<!doctype html>" + clone.outerHTML,
    baseUrl,
  };
}

const stopped = () => new Refusal("stopped", { en: "PDF printing was stopped.", zh: "PDF 打印已中止。" });

export function probeMobilePdf(deps: ProbeMobilePdfDeps = {}): MobilePdfPort | null {
  if (field(deps.platform, "canExportPdf") !== true) return null;
  const win = deps.win !== undefined ? deps.win : (typeof window !== "undefined" ? window : null);
  const cap = field(win, "Capacitor");
  if (!cap || typeof cap !== "object") return null;
  const isNative = field(cap, "isNativePlatform"), getPlat = field(cap, "getPlatform");
  const native = typeof isNative === "function"
    ? Boolean(isNative.call(cap))
    : typeof getPlat === "function"
      ? getPlat.call(cap) !== "web"
      : false;
  if (!native) return null;
  const headers = field(cap, "PluginHeaders");
  if (Array.isArray(headers)) {
    const appHeader = headers.find(e => field(e, "name") === "App");
    const methods = field(appHeader, "methods");
    if (!Array.isArray(methods) || !methods.some(m => field(m, "name") === "printToPdf")) return null;
  }
  const app = field(field(cap, "Plugins"), "App");
  const appPrint = field(app, "printToPdf"), nativePromise = field(cap, "nativePromise");
  const invoke = typeof appPrint === "function"
    ? (req: NativePdfRequest) => Promise.resolve(appPrint.call(app, req))
    : typeof nativePromise === "function"
      ? (req: NativePdfRequest) => Promise.resolve(nativePromise.call(cap, "App", "printToPdf", req))
      : null;
  if (!invoke) return null;
  return {
    async printToPdf(request, signal) {
      if (signal?.aborted) throw stopped();
      await invoke({ ...request, baseUrl: safeBaseUrl(request.baseUrl) });
      if (signal?.aborted) throw stopped();
    },
    baseUrl: () => {
      const href = field(field(win, "location"), "href");
      return safeBaseUrl(typeof href === "string" ? href : (typeof document !== "undefined" ? document.baseURI : undefined));
    },
  };
}

export function openMobilePrintSurface(options: { readonly width: number; readonly height: number }, hostDoc?: Document): PrintSurfaceHandle {
  const owner = hostDoc ?? (typeof document !== "undefined" ? document : undefined);
  if (!owner?.body) throw new Error("The print window could not be opened.");
  const frame = owner.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  const px = (n: number) => `${Math.max(100, Math.round(n))}px`;
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${px(options.width)};height:${px(options.height)};border:0;visibility:hidden;pointer-events:none;`;
  owner.body.appendChild(frame);
  if (!frame.contentWindow || !frame.contentDocument) { frame.remove(); throw new Error("The print window could not be opened."); }
  let closed = false;
  return {
    win: frame.contentWindow,
    doc: frame.contentDocument,
    resize(w, h) { if (!closed) { frame.style.width = px(w); frame.style.height = px(h); } },
    close() { if (!closed) { closed = true; frame.remove(); } },
  };
}

export function createMobilePdfBackend(deps: ProbeMobilePdfDeps = {}): MobilePdfBackend | null {
  const port = probeMobilePdf(deps);
  if (!port) return null;
  return {
    openSurface: options => openMobilePrintSurface(options),
    prepareRequest: (page, settings, options) => serializePreparedPageForNative(page, settings, { baseUrl: port.baseUrl(), ...options }),
    printToPdf: (request, signal) => port.printToPdf(request, signal),
    baseUrl: () => port.baseUrl(),
  };
}

export function createMobilePrinting(options: { readonly port: MobilePdfPort; readonly signal: AbortSignal }): PrintingController {
  let active = 0;
  return {
    service: {
      async pdf(_h, _o, callSignal) {
        if (AbortSignal.any([options.signal, callSignal]).aborted) throw stopped();
        throw new Refusal("off", { en: "This device exports PDF through Obsidian's print sheet and cannot return PDF bytes.", zh: "这台设备通过 Obsidian 原生打印导出 PDF，无法直接返回 PDF 字节。" });
      },
      async printToPdf(request, callSignal) {
        const scope = AbortSignal.any([options.signal, callSignal]);
        if (scope.aborted) throw stopped();
        active++;
        try { await options.port.printToPdf(request, scope); } catch (error) {
          if (error instanceof Refusal) throw error;
          if (scope.aborted) throw stopped();
          throw new Refusal("failed", { en: "Could not render the PDF.", zh: "无法生成 PDF 文件。" });
        } finally { active--; }
      },
    } satisfies Printing,
    get activeCount() { return active; },
    async dispose() {},
  };
}
