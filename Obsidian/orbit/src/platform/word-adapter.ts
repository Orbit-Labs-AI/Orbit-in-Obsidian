import { Component, MarkdownRenderer, Platform, TFile, type App, type Plugin } from "obsidian";

export interface WordDesktopBackend {
  pickWordSavePath(defaultName: string, lastDir?: string): Promise<string | null>;
  pickWordFolder(lastDir?: string): Promise<string | null>;
  openWordPath(targetPath: string): void;
  writeWordFile(targetPath: string, bytes: Uint8Array): Promise<void>;
  listDirNames(dirPath: string): Promise<string[]>;
  isAbsolutePath(targetPath: string): boolean;
  normalizePath(targetPath: string): string;
  joinPath(...parts: string[]): string;
  dirnamePath(targetPath: string): string;
}

export interface RenderedDiagramImage {
  readonly svg: string;
  readonly png?: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface DrawnPicture {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface WordHostAdapter {
  readonly isMobile: boolean;
  desktop(): Promise<WordDesktopBackend | null>;
  readBinaryAsset(assetPath: string): Promise<Uint8Array | null>;
  rasterizeSvg?(svg: string, width: number, height: number): Promise<Uint8Array | null>;
  pictureToPng?(bytes: Uint8Array, type: string): Promise<DrawnPicture | null>;
  renderMermaid?(source: string, sourcePath: string): Promise<RenderedDiagramImage | null>;
  saveWordToVault(defaultName: string, bytes: Uint8Array, folderPath?: string): Promise<string>;
}

interface AppInternals {
  isMobile?: boolean;
}

function cleanFileName(name: string): string {
  return String(name).replace(/[\\/:*?"<>|]/g, " ").trim() || "export";
}

function parseSvgSize(svg: string): { width: number; height: number } {
  const vb = /viewBox=["']\s*([\d.eE+-]+)[,\s]+([\d.eE+-]+)[,\s]+([\d.eE+-]+)[,\s]+([\d.eE+-]+)\s*["']/i.exec(svg);
  const wAttr = /\bwidth=["']\s*([\d.]+)/i.exec(svg);
  const hAttr = /\bheight=["']\s*([\d.]+)/i.exec(svg);
  const vw = vb ? Number.parseFloat(vb[3]!) : 0;
  const vh = vb ? Number.parseFloat(vb[4]!) : 0;
  const w = wAttr ? Number.parseFloat(wAttr[1]!) : vw;
  const h = hAttr ? Number.parseFloat(hAttr[1]!) : vh;
  return {
    width: Number.isFinite(w) && w > 0 ? Math.round(w) : 480,
    height: Number.isFinite(h) && h > 0 ? Math.round(h) : 260,
  };
}

async function drawAsPng(
  source: Blob,
  sizeOf: (image: HTMLImageElement) => { readonly width: number; readonly height: number; readonly scale: number },
): Promise<DrawnPicture | null> {
  if (typeof document === "undefined" || typeof Image === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return null;
  }
  const url = URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("The picture could not be read."));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    const { width, height, scale } = sizeOf(img);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (!pngBlob) return null;
    return { png: new Uint8Array(await pngBlob.arrayBuffer()), width, height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function rasterizeSvgInBrowser(svg: string, width: number, height: number): Promise<Uint8Array | null> {
  const within = (size: number) => Math.max(16, Math.min(2000, Math.round(size)));
  const prepared = svg.includes("xmlns=")
    ? svg
    : svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  const drawn = await drawAsPng(new Blob([prepared], { type: "image/svg+xml;charset=utf-8" }), () => ({
    width: within(width),
    height: within(height),
    scale: 2,
  }));
  return drawn?.png ?? null;
}

const MAX_CANVAS_SIDE = 4000;

function rasterPictureToPng(bytes: Uint8Array, type: string): Promise<DrawnPicture | null> {
  return drawAsPng(new Blob([new Uint8Array(bytes)], { type }), ({ naturalWidth: width, naturalHeight: height }) => ({
    width,
    height,
    scale: Math.min(1, MAX_CANVAS_SIDE / Math.max(width, height)),
  }));
}

async function renderMermaidInObsidian(app: App, source: string, sourcePath: string): Promise<RenderedDiagramImage | null> {
  if (typeof document === "undefined" || !document.body) return null;
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:720px;visibility:hidden;pointer-events:none;";
  document.body.appendChild(host);
  const comp = new Component();
  comp.load();
  try {
    const fence = "```mermaid\n" + source + "\n```";
    await MarkdownRenderer.render(app, fence, host, sourcePath, comp);
    let svgEl: SVGSVGElement | null = null;
    for (let i = 0; i < 40; i++) {
      svgEl = host.querySelector("svg");
      if (svgEl && svgEl.getBoundingClientRect().width > 0) break;
      await new Promise<void>(resolve => setTimeout(resolve, 50));
    }
    if (!svgEl) return null;
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const rect = svgEl.getBoundingClientRect();
    const rawSvg = new XMLSerializer().serializeToString(clone);
    const parsed = parseSvgSize(rawSvg);
    const width = rect.width > 10 ? Math.round(rect.width) : parsed.width;
    const height = rect.height > 10 ? Math.round(rect.height) : parsed.height;
    if (!clone.getAttribute("width")) clone.setAttribute("width", String(width));
    if (!clone.getAttribute("height")) clone.setAttribute("height", String(height));
    const finalSvg = new XMLSerializer().serializeToString(clone);
    const png = await rasterizeSvgInBrowser(finalSvg, width, height);
    return {
      svg: finalSvg,
      ...(png ? { png } : {}),
      width,
      height,
    };
  } catch {
    return null;
  } finally {
    comp.unload();
    host.remove();
  }
}

export function createObsidianWordAdapter(plugin: Plugin): WordHostAdapter {
  const app = plugin.app;
  const appInternals = app as unknown as AppInternals;
  const isMobile = Boolean(Platform.isMobile || appInternals.isMobile);
  let desktopPromise: Promise<WordDesktopBackend> | null = null;

  return {
    isMobile,

    async desktop(): Promise<WordDesktopBackend | null> {
      if (isMobile) return null;
      if (!desktopPromise) {
        desktopPromise = import("./desktop/word-desktop.ts").then(mod => mod.createDesktopWordBackend());
      }
      return desktopPromise;
    },

    async readBinaryAsset(assetPath: string): Promise<Uint8Array | null> {
      const target = app.vault.getAbstractFileByPath(assetPath);
      if (!(target instanceof TFile)) return null;
      const buf = await app.vault.readBinary(target);
      return new Uint8Array(buf);
    },

    rasterizeSvg: rasterizeSvgInBrowser,

    pictureToPng: rasterPictureToPng,

    renderMermaid(source: string, sourcePath: string): Promise<RenderedDiagramImage | null> {
      return renderMermaidInObsidian(app, source, sourcePath);
    },

    async saveWordToVault(defaultName: string, bytes: Uint8Array, folderPath?: string): Promise<string> {
      const base = cleanFileName(defaultName).replace(/\.docx$/i, "");
      const prefix = folderPath && folderPath !== "/" ? folderPath.replace(/\/+$/, "") + "/" : "";
      let candidate = prefix + base + ".docx";
      for (let n = 2; await app.vault.adapter.exists(candidate); n++) {
        candidate = prefix + base + " " + n + ".docx";
      }
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await app.vault.createBinary(candidate, copy.buffer);
      return candidate;
    },
  };
}
