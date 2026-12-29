import { Component, MarkdownRenderer, Platform, TFile, type App, type Plugin } from "obsidian";

import { titleIn } from "../shared/diagram/svg.ts";
import type { StillDocument } from "../shared/still.ts";
import type { StillPaperSize } from "../shared/still-theme.ts";
import type { WordExportResult } from "../shared/word-export.ts";
import { exportFolder } from "./export-files.ts";
import { svgElementToPngBytes } from "./services/image-copy.ts";
import { startWorker } from "./worker.ts";

export interface DrawnPicture {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface DrawnDiagram extends DrawnPicture {
  /** The title that stands in the picture, or nothing. */
  readonly title: string;
}

export interface WordHostAdapter {
  readonly isMobile: boolean;
  readBinaryAsset(assetPath: string): Promise<Uint8Array | null>;
  rasterizeSvg?(svg: string, width: number, height: number): Promise<Uint8Array | null>;
  pictureToPng?(bytes: Uint8Array, type: string): Promise<DrawnPicture | null>;
  /** A block of a note as the picture that stands in the note, on white paper; null where the note shows none. */
  drawDiagram?(language: string, source: string, sourcePath: string): Promise<DrawnDiagram | null>;
  renderWord?(
    doc: StillDocument,
    availableFonts?: ReadonlySet<string>,
    paperSize?: StillPaperSize,
    signal?: AbortSignal,
  ): Promise<WordExportResult>;
  saveWordToVault(defaultName: string, bytes: Uint8Array, folderPath?: string, check?: () => void): Promise<string>;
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

const PATIENCE = 40;

async function drawDiagramInObsidian(app: App, language: string, source: string, sourcePath: string): Promise<DrawnDiagram | null> {
  const paper = document.createElement("div"), life = new Component();
  paper.className = "orbit-diagrams-paper";
  document.body.append(paper);
  life.load();
  try {
    await MarkdownRenderer.render(app, "```" + language + "\n" + source + "\n```", paper, sourcePath, life);
    const found = () => paper.querySelector<SVGSVGElement>("svg.pele, .mermaid > svg");
    const isComing = () => !found() && !paper.querySelector(".pele-error") && paper.querySelector(".mermaid, code.language-mermaid, .block-language-heatmap");
    for (let turn = 0; turn < PATIENCE && isComing(); turn++) await new Promise(done => setTimeout(done, 50));
    const svg = found();
    if (!svg) return null;
    const { width, height } = svg.getBoundingClientRect();
    const png = await svgElementToPngBytes(svg, { padding: 0, background: "#ffffff" });
    return { png, title: titleIn(svg), width: Math.round(width), height: Math.round(height) };
  } finally {
    life.unload();
    paper.remove();
  }
}

function renderWordInWorker(
  id: number,
  doc: StillDocument,
  availableFonts?: ReadonlySet<string>,
  paperSize?: StillPaperSize,
  signal?: AbortSignal,
): Promise<WordExportResult> {
  if (signal?.aborted) return Promise.reject(new Error("Word export cancelled."));
  const worker = startWorker("word");
  return new Promise<WordExportResult>((resolve, reject) => {
    const stop = () => {
      signal?.removeEventListener("abort", onAbort);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", onMessageError);
      worker.terminate();
    };
    const onAbort = () => {
      stop();
      reject(new Error("Word export cancelled."));
    };
    const onError = (event: ErrorEvent) => {
      stop();
      reject(new Error(event.message || "Word export worker failed."));
    };
    const onMessageError = () => {
      stop();
      reject(new Error("Word export worker returned an unreadable message."));
    };
    const onMessage = (event: MessageEvent<{ readonly id: number; readonly ok: boolean; readonly result?: WordExportResult; readonly message?: string }>) => {
      const payload = event.data;
      if (!payload || payload.id !== id) return;
      stop();
      if (payload.ok && payload.result) resolve(payload.result);
      else reject(new Error(payload.message || "Word export failed."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.addEventListener("messageerror", onMessageError);
    worker.postMessage({
      id,
      doc,
      ...(availableFonts ? { availableFonts: [...availableFonts] } : {}),
      ...(paperSize ? { paperSize } : {}),
    });
  });
}

export function createObsidianWordAdapter(plugin: Plugin): WordHostAdapter {
  let nextWordJob = 0;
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

    drawDiagram: (language, source, sourcePath) => drawDiagramInObsidian(app, language, source, sourcePath),

    renderWord: (doc, availableFonts, paperSize, signal) => renderWordInWorker(++nextWordJob, doc, availableFonts, paperSize, signal),

    async saveWordToVault(defaultName: string, bytes: Uint8Array, folderPath?: string, check?: () => void): Promise<string> {
      const dir = folderPath?.replace(/\/+$/, "") || "/";
      const { files, folders } = await app.vault.adapter.list(dir);
      const names = [...files, ...folders].map(path => path.slice(path.lastIndexOf("/") + 1));
      const folder = exportFolder(dir, names, (parent, name) => parent === "/" ? name : parent + "/" + name);
      let candidate = folder.reserve(defaultName, "docx");
      while (await app.vault.adapter.exists(candidate)) candidate = folder.reserve(defaultName, "docx");
      check?.();
      await app.vault.createBinary(candidate, new Uint8Array(bytes).buffer);
      return candidate;
    },
  };
}
