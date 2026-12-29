import type { Clipboard } from "../../contracts/services.ts";
import { SVG_NS, normalizeSvgMarkup, parseViewBox } from "../../shared/diagram/svg.ts";

export const CONVERTIBLE_IMAGE_MIME: Readonly<Record<string, string>> = Object.freeze({
  svg: "image/svg+xml",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  tiff: "image/tiff",
  tif: "image/tiff",
});

const MAX_CANVAS_DIM = 4096;
const MAX_CANVAS_PIXELS = 16_777_216;
const COPY_ICONS = new Set(["lucide-copy", "copy"]);

const SVG_STYLE_PROPS = [
  "fill", "fill-opacity", "fill-rule",
  "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "stroke-linecap", "stroke-linejoin",
  "stop-color", "stop-opacity",
  "color", "opacity", "visibility", "display",
  "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "word-spacing",
  "text-anchor", "dominant-baseline", "rx", "ry",
] as const;

const HTML_STYLE_PROPS = [
  "color", "background-color", "font-family", "font-size", "font-weight", "font-style",
  "line-height", "text-align", "white-space", "word-break", "overflow-wrap",
  "padding", "margin", "border", "border-radius", "box-sizing", "display", "opacity",
] as const;

const STRIP_ROOT_STYLE = [
  "transform", "transform-origin", "position", "top", "left", "right", "bottom",
  "max-width", "max-height", "min-width", "min-height", "margin", "cursor", "user-select", "touch-action", "opacity",
] as const;

export interface ImageFileLike {
  readonly extension?: string;
  readonly vault?: { readBinary(file: unknown): Promise<ArrayBuffer> };
}

export interface MenuItemLike {
  readonly section?: string;
  readonly icon?: string;
  onClick?: (cb: () => void) => unknown;
}

export interface MenuLike {
  readonly items?: readonly MenuItemLike[];
  readonly dom?: { readonly ownerDocument?: Document };
}

export interface CopyImageOptions {
  readonly doc?: Document;
  readonly win?: Window & typeof globalThis;
  readonly clipboard?: Clipboard | undefined;
  readonly padding?: number;
  readonly background?: string | null;
  readonly scale?: number;
  readonly onCopied?: () => void;
  readonly onFailed?: (err: unknown) => void;
}

function positiveNum(v: unknown): number {
  const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isConvertibleImageFile(file: ImageFileLike | null | undefined): boolean {
  const ext = typeof file?.extension === "string" ? file.extension.toLowerCase() : "";
  return Boolean(ext) && Object.hasOwn(CONVERTIBLE_IMAGE_MIME, ext);
}

export function svgElementDimensions(svg: SVGSVGElement): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const vb = parseViewBox(svg.getAttribute("viewBox"));
  if (vb) return vb;
  const bv = svg.viewBox?.baseVal;
  if (bv && Number.isFinite(bv.x) && Number.isFinite(bv.y) && bv.width > 0 && bv.height > 0) {
    return { x: bv.x, y: bv.y, w: bv.width, h: bv.height };
  }
  const rect = typeof svg.getBoundingClientRect === "function" ? svg.getBoundingClientRect() : null;
  const w = positiveNum(svg.getAttribute("width")) || positiveNum(svg.clientWidth) || positiveNum(rect?.width) || 400;
  const h = positiveNum(svg.getAttribute("height")) || positiveNum(svg.clientHeight) || positiveNum(rect?.height) || 300;
  return { x: 0, y: 0, w, h };
}

function isOpaqueColor(color: string | null | undefined): boolean {
  const c = String(color ?? "").trim().toLowerCase();
  if (!c || c === "transparent" || c === "none") return false;
  const rgba = /^rgba?\(([^)]+)\)$/.exec(c);
  if (!rgba) return true;
  const parts = rgba[1]!.split(/[\s,/]+/).filter(Boolean);
  return !(parts.length >= 4 && Number.parseFloat(parts[3]!) === 0);
}

export function resolveDiagramBackground(svg: SVGSVGElement, win: Window): string {
  if (typeof win.getComputedStyle === "function") {
    for (let el: Element | null = svg; el; el = el.parentElement) {
      const bg = win.getComputedStyle(el)?.backgroundColor;
      if (isOpaqueColor(bg)) return bg;
      if (el.classList?.contains("mermaid") || el.classList?.contains("orbit-diagrams-stage")) {
        const docBg = svg.ownerDocument?.body ? win.getComputedStyle(svg.ownerDocument.body)?.backgroundColor : "";
        if (isOpaqueColor(docBg)) return docBg;
      }
    }
  }
  return svg.ownerDocument?.body?.classList?.contains("theme-dark") ? "#1e1e1e" : "#ffffff";
}

function copyComputedStyles(orig: Element, clone: Element, win: Window, insideHtml = false): void {
  const tag = orig.tagName.toLowerCase();
  const isHtml = insideHtml || orig.namespaceURI === "http://www.w3.org/1999/xhtml";
  if (typeof win.getComputedStyle === "function" && tag !== "defs" && tag !== "style" && tag !== "title" && tag !== "desc") {
    const cs = win.getComputedStyle(orig);
    const props = isHtml ? HTML_STYLE_PROPS : SVG_STYLE_PROPS;
    const style = (clone as HTMLElement | SVGElement).style;
    for (const prop of props) {
      const val = cs.getPropertyValue(prop);
      if (!val || val === "auto" || val === "normal") continue;
      if ((prop === "rx" || prop === "ry") && val === "0px") continue;
      if (prop === "stroke-dasharray" && val === "none") continue;
      style?.setProperty?.(prop, val);
    }
  }
  const nextHtml = isHtml || tag === "foreignobject";
  for (let i = 0; i < orig.children.length && i < clone.children.length; i += 1) {
    copyComputedStyles(orig.children[i]!, clone.children[i]!, win, nextHtml);
  }
}

export function serializeSvgElement(svg: SVGSVGElement, win: Window & typeof globalThis): { readonly markup: string; readonly width: number; readonly height: number } {
  const dims = svgElementDimensions(svg);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  copyComputedStyles(svg, clone, win, false);
  for (const prop of STRIP_ROOT_STYLE) clone.style?.removeProperty?.(prop);
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("viewBox", `${dims.x} ${dims.y} ${dims.w} ${dims.h}`);
  clone.setAttribute("width", String(dims.w));
  clone.setAttribute("height", String(dims.h));
  const Serializer = win.XMLSerializer ?? globalThis.XMLSerializer;
  const markup = typeof Serializer === "function" ? new Serializer().serializeToString(clone) : String(clone.outerHTML ?? "");
  return { markup, width: dims.w, height: dims.h };
}

export function fitRasterScale(width: number, height: number, desired = 2): number {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const scale = Math.min(Math.max(1, desired), MAX_CANVAS_DIM / Math.max(w, h), Math.sqrt(MAX_CANVAS_PIXELS / (w * h)));
  return Math.max(0.1, scale);
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Invalid canvas PNG output.");
  const bin = atob(dataUrl.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (blob) return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof canvas.toDataURL === "function") return dataUrlToBytes(canvas.toDataURL("image/png"));
  throw new Error("Canvas export is unavailable.");
}

async function loadImage(blob: Blob, win: Window & typeof globalThis): Promise<HTMLImageElement> {
  const URLApi = win.URL ?? globalThis.URL;
  const Img = win.Image ?? globalThis.Image;
  if (typeof URLApi?.createObjectURL !== "function" || typeof Img !== "function") throw new Error("Image decoding is unavailable.");
  const url = URLApi.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Img();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Failed to decode image."));
      img.src = url;
    });
  } finally {
    URLApi.revokeObjectURL?.(url);
  }
}

export async function rasterizeBlobToPng(
  blob: Blob,
  opts: { readonly doc?: Document; readonly win?: Window & typeof globalThis; readonly width?: number; readonly height?: number; readonly padding?: number; readonly background?: string | null; readonly scale?: number } = {},
): Promise<Uint8Array> {
  const targetDoc = opts.doc ?? globalThis.document;
  const targetWin = opts.win ?? (targetDoc?.defaultView as (Window & typeof globalThis) | null) ?? (globalThis as unknown as Window & typeof globalThis);
  const img = await loadImage(blob, targetWin);
  const baseW = positiveNum(opts.width) || positiveNum(img.naturalWidth) || positiveNum(img.width);
  const baseH = positiveNum(opts.height) || positiveNum(img.naturalHeight) || positiveNum(img.height);
  if (!baseW || !baseH) throw new Error("Image has zero dimensions.");
  const pad = Math.max(0, Number(opts.padding) || 0);
  const totalW = baseW + pad * 2;
  const totalH = baseH + pad * 2;
  const dpr = Math.max(2, Math.min(3, Math.ceil(Number(targetWin?.devicePixelRatio) || 2)));
  const factor = fitRasterScale(totalW, totalH, opts.scale ?? dpr);
  const canvas = targetDoc.createElement("canvas");
  canvas.width = Math.max(1, Math.round(totalW * factor));
  canvas.height = Math.max(1, Math.round(totalH * factor));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, Math.round(pad * factor), Math.round(pad * factor), Math.round(baseW * factor), Math.round(baseH * factor));
  return canvasToPngBytes(canvas);
}

export async function writePngBytes(png: Uint8Array, opts: Pick<CopyImageOptions, "clipboard" | "win"> = {}): Promise<boolean> {
  if (!png.length) throw new Error("Empty PNG buffer.");
  if (opts.clipboard) {
    await opts.clipboard.write({ text: "", picture: png });
    return true;
  }
  const win = opts.win ?? (globalThis as unknown as Window & typeof globalThis);
  const cb = win?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
  const Item = win?.ClipboardItem ?? globalThis.ClipboardItem;
  if (typeof cb?.write === "function" && typeof Item === "function") {
    const part = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
    await cb.write([new Item({ "image/png": new Blob([part], { type: "image/png" }) })]);
    return true;
  }
  throw new Error("Clipboard image writing is unavailable.");
}

export async function copyImageFileAsPng(file: ImageFileLike, opts: CopyImageOptions = {}): Promise<boolean> {
  try {
    if (!isConvertibleImageFile(file) || !file.vault) throw new Error("Unsupported image format.");
    const ext = file.extension!.toLowerCase();
    const raw = await file.vault.readBinary(file);
    let blob: Blob;
    let width = 0;
    let height = 0;
    if (ext === "svg") {
      const norm = normalizeSvgMarkup(new TextDecoder("utf-8").decode(new Uint8Array(raw)));
      width = norm.width;
      height = norm.height;
      blob = new Blob([norm.markup], { type: "image/svg+xml;charset=utf-8" });
    } else {
      blob = new Blob([raw], { type: CONVERTIBLE_IMAGE_MIME[ext]! });
    }
    const png = await rasterizeBlobToPng(blob, { ...opts, width, height, padding: 0, background: null });
    await writePngBytes(png, opts);
    opts.onCopied?.();
    return true;
  } catch (err) {
    opts.onFailed?.(err);
    return false;
  }
}

export async function svgElementToPngBytes(svg: SVGSVGElement, opts: CopyImageOptions = {}): Promise<Uint8Array> {
  const doc = opts.doc ?? svg.ownerDocument ?? globalThis.document;
  const win = opts.win ?? (doc?.defaultView as (Window & typeof globalThis) | null) ?? (globalThis as unknown as Window & typeof globalThis);
  const { markup, width, height } = serializeSvgElement(svg, win);
  const background = opts.background === undefined ? resolveDiagramBackground(svg, win) : opts.background;
  const padding = opts.padding ?? 16;
  const blob = new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
  return rasterizeBlobToPng(blob, { ...opts, doc, win, width, height, padding, background });
}

export async function copySvgElementAsPng(svg: SVGSVGElement, opts: CopyImageOptions = {}): Promise<boolean> {
  try {
    const doc = opts.doc ?? svg.ownerDocument ?? globalThis.document;
    const win = opts.win ?? (doc?.defaultView as (Window & typeof globalThis) | null) ?? (globalThis as unknown as Window & typeof globalThis);
    const png = await svgElementToPngBytes(svg, { ...opts, doc, win });
    await writePngBytes(png, { ...opts, win });
    opts.onCopied?.();
    return true;
  } catch (err) {
    opts.onFailed?.(err);
    return false;
  }
}

export function patchImageCopyMenu(menu: MenuLike | null | undefined, file: ImageFileLike | null | undefined, opts: CopyImageOptions = {}): boolean {
  if (!isConvertibleImageFile(file) || !Array.isArray(menu?.items)) return false;
  const item = menu.items.find(one => one?.section === "image" && typeof one.icon === "string" && COPY_ICONS.has(one.icon) && typeof one.onClick === "function");
  if (!item?.onClick) return false;
  item.onClick(() => { void copyImageFileAsPng(file!, opts); });
  return true;
}
