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

interface CapacitorPluginHeader {
  readonly name?: string;
  readonly methods?: readonly { readonly name?: string; readonly rtype?: string }[];
}

interface CapacitorAppPlugin {
  printToPdf?: (payload: NativePdfRequest) => Promise<unknown>;
}

interface CapacitorBridge {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
  PluginHeaders?: readonly CapacitorPluginHeader[];
  Plugins?: { readonly App?: CapacitorAppPlugin };
  nativePromise?: (pluginName: string, methodName: string, options: NativePdfRequest) => Promise<unknown>;
}

interface WindowWithCapacitor {
  readonly Capacitor?: CapacitorBridge;
  readonly location?: { readonly href?: string };
}

export interface ProbeMobilePdfDeps {
  readonly platform?: { readonly canExportPdf?: boolean | undefined } | undefined;
  readonly win?: WindowWithCapacitor | null | undefined;
}

const NATIVE_PAGE_SIZES: ReadonlySet<NativePdfPageSize> = new Set([
  "A3", "A4", "A5", "Legal", "Letter", "Tabloid",
]);

const DEVICE_PATH_RE = /file:\/\/|capacitor_file_|app:\/\/(?!obsidian\.md(?:[/?#"'\s)]|$))|(?:^|[\s"'(=:])\/(?:Users|var\/mobile|private\/var|storage\/emulated|sdcard|Volumes)\/|(?:^|[\s"'(=:])\/home\/[^/\s"'<>]+\/|(?:^|[\s"'(=:])[A-Za-z]:(?:\\|\/(?:Users|Windows|Program Files|[^/\s"'<>]+\/))/i;

const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi;

export function normalizeNativePageSize(size: PdfPaperSize, fallback: NativePdfPageSize = "A4"): NativePdfPageSize {
  return NATIVE_PAGE_SIZES.has(size as NativePdfPageSize) ? (size as NativePdfPageSize) : fallback;
}

export function nativeMarginsFor(margin: PdfMarginPreset): NativePdfMargins {
  if (margin === "none" || margin === "custom") return 1;
  if (margin === "narrow") return 2;
  return 0;
}

export function safeBaseUrl(raw: string | undefined): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "capacitor:") {
      return parsed.hostname === "localhost" ? `capacitor://${parsed.host}/` : "";
    }
    if (parsed.protocol === "app:") {
      return parsed.hostname === "obsidian.md" ? "app://obsidian.md/" : "";
    }
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" ? `${parsed.origin}/` : "";
    }
    return "";
  } catch {
    return "";
  }
}

export function containsDevicePath(text: string): boolean {
  return DEVICE_PATH_RE.test(text);
}

function isLocalOrDeviceUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.startsWith("data:") || value.startsWith("#")) return false;
  if (/^obsidian:/i.test(value)) return false;
  if (containsDevicePath(value)) return true;
  if (/^(?:app|capacitor|file):/i.test(value)) return true;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(value) && value.includes("_capacitor_file_")) return true;
  return false;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function defaultReadImageDataUrl(src: string, img: HTMLImageElement): Promise<string | null> {
  if (typeof fetch === "function") {
    try {
      const response = await fetch(src);
      if (response.ok) {
        const mime = (response.headers.get("content-type") || "image/png").split(";")[0]!.trim() || "image/png";
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > 0) return `data:${mime};base64,${bytesToBase64(bytes)}`;
      }
    } catch {
    }
  }
  if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0 && img.ownerDocument) {
    try {
      const canvas = img.ownerDocument.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL("image/png");
      }
    } catch {
    }
  }
  return null;
}

function sanitizeCssText(css: string): string {
  const withoutDeviceUrls = css.replace(CSS_URL_RE, (full, d?: string, s?: string, u?: string) => {
    const raw = d ?? s ?? u ?? "";
    if (!raw || raw.startsWith("data:")) return full;
    if (containsDevicePath(raw)) return "none";
    return full;
  });
  return withoutDeviceUrls.replace(/<\/(style)/gi, "<\\/$1");
}

function mathJaxSheetCss(hostDoc: Document | undefined): string {
  const styleEl = hostDoc?.getElementById("MJX-CHTML-styles") as HTMLStyleElement | null;
  if (!styleEl) return "";
  try {
    if (styleEl.sheet?.cssRules?.length) {
      return Array.from(styleEl.sheet.cssRules, rule => rule.cssText).join("\n");
    }
  } catch {
  }
  return styleEl.textContent || "";
}

function resolvePageBackground(page: PreparedNativePage, settings: Pick<PdfSettings, "pageBackground" | "theme">): string {
  const isDark = page.document.body.classList.contains("theme-dark");
  if (!settings.pageBackground && !isDark) return "#ffffff";
  try {
    const win = page.document.defaultView;
    const probe = page.document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;color:var(--background-primary)";
    page.document.body.appendChild(probe);
    const color = win?.getComputedStyle(probe).color || "";
    probe.remove();
    if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color;
  } catch {
  }
  return isDark ? "#1e1e1e" : "#ffffff";
}

function stripDevicePathAttributes(root: Element): void {
  const attrs = ["href", "src", "data-src", "srcset", "poster"] as const;
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const name of attrs) {
      const val = el.getAttribute(name);
      if (!val) continue;
      if (name === "href" && /^obsidian:/i.test(val.trim())) continue;
      if (containsDevicePath(val)) el.removeAttribute(name);
    }
    const inlineStyle = el.getAttribute("style");
    if (inlineStyle && containsDevicePath(inlineStyle)) {
      el.setAttribute("style", sanitizeCssText(inlineStyle));
    }
  }
}

export async function serializePreparedPageForNative(
  page: PreparedNativePage,
  settings: Pick<PdfSettings, "pageSize" | "landscape" | "margin" | "pageBackground" | "theme">,
  options: SerializeNativeOptions = {},
): Promise<NativePdfRequest> {
  const doc = page.document;
  const clone = doc.documentElement.cloneNode(true) as HTMLElement;
  const head = clone.querySelector("head");
  const baseUrl = safeBaseUrl(options.baseUrl ?? doc.baseURI);

  for (const script of Array.from(clone.querySelectorAll("script"))) script.remove();
  for (const base of Array.from(clone.querySelectorAll("base"))) {
    if (baseUrl) base.setAttribute("href", baseUrl);
    else base.remove();
  }

  const readImage = options.readImageDataUrl ?? defaultReadImageDataUrl;
  const sourceImgs = Array.from(doc.querySelectorAll<HTMLImageElement>("img"));
  const cloneImgs = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
  const cache = new Map<string, Promise<string | null>>();

  await Promise.all(cloneImgs.map(async (cloneImg, idx) => {
    const src = cloneImg.getAttribute("src") || "";
    if (!isLocalOrDeviceUrl(src)) return;
    let pending = cache.get(src);
    if (!pending) {
      const liveImg = sourceImgs[idx] ?? cloneImg;
      pending = readImage(src, liveImg).catch(() => null);
      cache.set(src, pending);
    }
    const inlined = await pending;
    if (inlined && inlined.startsWith("data:") && !containsDevicePath(inlined)) {
      cloneImg.setAttribute("src", inlined);
    } else {
      cloneImg.removeAttribute("src");
    }
  }));

  const cloneRoot = clone.querySelector<HTMLElement>("#p");
  if (cloneRoot) {
    cloneRoot.style.removeProperty("width");
    if (Math.abs(page.geometry.scale - 1) > 0.001) {
      cloneRoot.style.setProperty("zoom", String(page.geometry.scale));
    }
  }

  const hostDoc = options.hostDocument ?? (typeof document !== "undefined" ? document : undefined);
  if (head && clone.querySelector("mjx-container") && !clone.querySelector("#MJX-CHTML-styles")) {
    const mjxCss = mathJaxSheetCss(hostDoc);
    if (mjxCss) {
      const styleEl = doc.createElement("style");
      styleEl.id = "MJX-CHTML-styles";
      styleEl.textContent = mjxCss;
      head.appendChild(styleEl);
    }
  }

  if (head) {
    const bg = resolvePageBackground(page, settings);
    const { top, right, bottom, left } = page.geometry;
    const extraMarginPrint = settings.margin === "custom" || settings.margin === "wide"
      ? `@media print{body.pb{padding:${top}mm ${right}mm ${bottom}mm ${left}mm!important;box-sizing:border-box!important}}`
      : "";
    const mobileStyle = doc.createElement("style");
    mobileStyle.setAttribute("data-orbit-mobile-pdf", "");
    mobileStyle.textContent =
      `html,body{background:${bg}!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}`
      + `@media screen{body.pb{padding:${top}mm ${right}mm ${bottom}mm ${left}mm!important;box-sizing:border-box!important}}`
      + extraMarginPrint;
    head.appendChild(mobileStyle);
  }

  stripDevicePathAttributes(clone);
  for (const styleEl of Array.from(clone.querySelectorAll("style"))) {
    styleEl.textContent = sanitizeCssText(styleEl.textContent || "");
  }

  return {
    title: page.title,
    pageSize: normalizeNativePageSize(settings.pageSize),
    landscape: Boolean(settings.landscape),
    marginsType: nativeMarginsFor(settings.margin),
    html: "<!doctype html>" + clone.outerHTML,
    baseUrl,
  };
}

function stoppedRefusal(): Refusal {
  return new Refusal("stopped", { en: "PDF printing was stopped.", zh: "PDF 打印已中止。" });
}

export function probeMobilePdf(deps: ProbeMobilePdfDeps = {}): MobilePdfPort | null {
  if (!deps.platform?.canExportPdf) return null;
  const win = deps.win !== undefined ? deps.win : (typeof window !== "undefined" ? (window as unknown as WindowWithCapacitor) : null);
  const cap = win?.Capacitor;
  if (!cap) return null;
  const isNative = typeof cap.isNativePlatform === "function"
    ? Boolean(cap.isNativePlatform())
    : typeof cap.getPlatform === "function"
      ? cap.getPlatform() !== "web"
      : false;
  if (!isNative) return null;

  if (Array.isArray(cap.PluginHeaders)) {
    const appHeader = cap.PluginHeaders.find(entry => entry.name === "App");
    const hasPrint = Boolean(appHeader?.methods?.some((method: { readonly name?: string }) => method.name === "printToPdf"));
    if (!hasPrint) return null;
  }

  const appPlugin = cap.Plugins?.App;
  const invoke = typeof appPlugin?.printToPdf === "function"
    ? (req: NativePdfRequest) => appPlugin.printToPdf!(req)
    : typeof cap.nativePromise === "function"
      ? (req: NativePdfRequest) => cap.nativePromise!("App", "printToPdf", req)
      : null;
  if (!invoke) return null;

  return {
    async printToPdf(request: NativePdfRequest, signal?: AbortSignal): Promise<void> {
      if (signal?.aborted) throw stoppedRefusal();
      const sanitized: NativePdfRequest = {
        ...request,
        baseUrl: safeBaseUrl(request.baseUrl),
      };
      await invoke(sanitized);
      if (signal?.aborted) throw stoppedRefusal();
    },
    baseUrl(): string {
      return safeBaseUrl(win?.location?.href ?? (typeof document !== "undefined" ? document.baseURI : undefined));
    },
  };
}

export function openMobilePrintSurface(
  options: { readonly width: number; readonly height: number },
  hostDoc?: Document,
): PrintSurfaceHandle {
  const owner = hostDoc ?? (typeof document !== "undefined" ? document : undefined);
  if (!owner?.body) throw new Error("The print window could not be opened.");
  const iframe = owner.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("tabindex", "-1");
  iframe.style.cssText =
    `position:fixed;left:-10000px;top:0;width:${Math.max(100, Math.round(options.width))}px;height:${Math.max(100, Math.round(options.height))}px;border:0;visibility:hidden;pointer-events:none;`;
  owner.body.appendChild(iframe);
  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    iframe.remove();
    throw new Error("The print window could not be opened.");
  }
  let closed = false;
  return {
    win,
    doc,
    resize(width: number, height: number): void {
      if (closed) return;
      iframe.style.width = `${Math.max(100, Math.round(width))}px`;
      iframe.style.height = `${Math.max(100, Math.round(height))}px`;
    },
    close(): void {
      if (closed) return;
      closed = true;
      iframe.remove();
    },
  };
}

export function createMobilePdfBackend(deps: ProbeMobilePdfDeps = {}): MobilePdfBackend | null {
  const port = probeMobilePdf(deps);
  if (!port) return null;
  return {
    openSurface: options => openMobilePrintSurface(options),
    prepareRequest: (page, settings, options) => serializePreparedPageForNative(page, settings, {
      baseUrl: port.baseUrl(),
      ...options,
    }),
    printToPdf: (request, signal) => port.printToPdf(request, signal),
    baseUrl: () => port.baseUrl(),
  };
}

export function createMobilePrinting(options: {
  readonly port: MobilePdfPort;
  readonly signal: AbortSignal;
}): PrintingController {
  let active = 0;

  const service: Printing = {
    async pdf(_html, _rawOptions, callSignal): Promise<Uint8Array> {
      const scope = AbortSignal.any([options.signal, callSignal]);
      if (scope.aborted) throw stoppedRefusal();
      throw new Refusal("off", {
        en: "This device exports PDF through Obsidian's native print sheet and cannot return PDF bytes.",
        zh: "这台设备通过 Obsidian 原生打印导出 PDF，无法直接返回 PDF 字节。",
      });
    },
    async printToPdf(request, callSignal): Promise<void> {
      const scope = AbortSignal.any([options.signal, callSignal]);
      if (scope.aborted) throw stoppedRefusal();
      active++;
      try {
        await options.port.printToPdf(request, scope);
      } catch (error) {
        if (error instanceof Refusal) throw error;
        if (scope.aborted) throw stoppedRefusal();
        throw new Refusal("failed", { en: "Could not render the PDF.", zh: "无法生成 PDF 文件。" });
      } finally {
        active--;
      }
    },
  };

  return {
    service,
    get activeCount() { return active; },
    async dispose() {},
  };
}
