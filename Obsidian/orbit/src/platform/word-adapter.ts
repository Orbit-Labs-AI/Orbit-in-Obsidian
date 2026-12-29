import { Component, MarkdownRenderer, Platform, TFile, type App, type Plugin } from "obsidian";

import { exportFolder } from "./export-files.ts";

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
  readBinaryAsset(assetPath: string): Promise<Uint8Array | null>;
  rasterizeSvg?(svg: string, width: number, height: number): Promise<Uint8Array | null>;
  pictureToPng?(bytes: Uint8Array, type: string): Promise<DrawnPicture | null>;
  renderMermaid?(source: string, sourcePath: string): Promise<RenderedDiagramImage | null>;
  saveWordToVault(defaultName: string, bytes: Uint8Array, folderPath?: string): Promise<string>;
}

interface AppInternals {
  isMobile?: boolean;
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
    const dimension = (key: "width" | "height", fallback: number) => {
      if (rect[key] > 10) return Math.round(rect[key]);
      const declared = Number.parseFloat(clone.getAttribute(key) ?? "");
      const value = declared > 0 ? declared : clone.viewBox.baseVal[key];
      return value > 0 ? Math.round(value) : fallback;
    };
    const width = dimension("width", 480);
    const height = dimension("height", 260);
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

  return {
    isMobile,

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
      const dir = folderPath?.replace(/\/+$/, "") || "/";
      const { files, folders } = await app.vault.adapter.list(dir);
      const names = [...files, ...folders].map(path => path.slice(path.lastIndexOf("/") + 1));
      const folder = exportFolder(dir, names, (parent, name) => parent === "/" ? name : parent + "/" + name);
      let candidate = folder.reserve(defaultName, "docx");
      while (await app.vault.adapter.exists(candidate)) candidate = folder.reserve(defaultName, "docx");
      await app.vault.createBinary(candidate, new Uint8Array(bytes).buffer);
      return candidate;
    },
  };
}
