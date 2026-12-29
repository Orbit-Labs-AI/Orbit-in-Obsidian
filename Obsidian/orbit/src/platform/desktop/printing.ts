import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Refusal, type Json } from "../../kernel/index.ts";
import type { Printing } from "../../contracts/services.ts";
import { requirePdf, type PrintingController } from "../services/printing.ts";

function extractPdfOptions(options: Json): Record<string, unknown> {
  const out: Record<string, unknown> = { printBackground: true, preferCSSPageSize: true };
  if (!options || typeof options !== "object" || Array.isArray(options)) return out;
  const record = options as Record<string, Json>;
  if (typeof record["landscape"] === "boolean") out["landscape"] = record["landscape"];
  if (typeof record["printBackground"] === "boolean") out["printBackground"] = record["printBackground"];
  if (typeof record["preferCSSPageSize"] === "boolean") out["preferCSSPageSize"] = record["preferCSSPageSize"];
  if (typeof record["pageSize"] === "string" || (record["pageSize"] && typeof record["pageSize"] === "object")) {
    out["pageSize"] = record["pageSize"];
  }
  if (typeof record["pageRanges"] === "string") out["pageRanges"] = record["pageRanges"];
  if (typeof record["scale"] === "number" && Number.isFinite(record["scale"]) && record["scale"] > 0) {
    out["scale"] = record["scale"];
  }
  if (record["margins"] && typeof record["margins"] === "object") out["margins"] = record["margins"];
  return out;
}

function stoppedRefusal(): Refusal {
  return new Refusal("stopped", { en: "PDF printing was stopped.", zh: "PDF 打印已中止。" });
}

export function createDesktopPrinting(options: { readonly signal: AbortSignal }): PrintingController {
  const active = new Set<() => void>();

  const service: Printing = {
    async pdf(html: string, rawOptions: Json, callSignal: AbortSignal): Promise<Uint8Array> {
      const scope = AbortSignal.any([options.signal, callSignal]);
      if (scope.aborted) throw stoppedRefusal();
      const electron = await import("electron");
      const pdfOptions = extractPdfOptions(rawOptions);
      const BrowserWindow = electron.remote?.BrowserWindow;

      if (typeof BrowserWindow === "function") {
        const htmlFile = join(tmpdir(), `orbit-print-${randomUUID()}.html`);
        const win = new BrowserWindow({
          show: false,
          width: 900,
          height: 900,
          webPreferences: { javascript: false, contextIsolation: true, sandbox: true },
        });
        const closeWin = () => {
          try { if (!win.isDestroyed()) win.destroy(); } catch {}
        };
        active.add(closeWin);
        const onAbort = () => closeWin();
        scope.addEventListener("abort", onAbort, { once: true });
        try {
          await writeFile(htmlFile, html, "utf8");
          if (scope.aborted) throw stoppedRefusal();
          await win.loadURL(pathToFileURL(htmlFile).href);
          if (scope.aborted) throw stoppedRefusal();
          const data = await win.webContents.printToPDF(pdfOptions);
          if (scope.aborted) throw stoppedRefusal();
          return requirePdf(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        } catch (error) {
          if (error instanceof Refusal) throw error;
          if (scope.aborted) throw stoppedRefusal();
          throw new Refusal("failed", { en: "Could not render the PDF.", zh: "无法生成 PDF 文件。" });
        } finally {
          scope.removeEventListener("abort", onAbort);
          active.delete(closeWin);
          closeWin();
          await unlink(htmlFile).catch(() => undefined);
        }
      }

      const ipc = electron.ipcRenderer;
      if (!ipc || typeof ipc.send !== "function" || typeof ipc.sendSync !== "function" || typeof window === "undefined") {
        throw new Refusal("off", {
          en: "PDF printing is unavailable in this version of Obsidian.",
          zh: "当前版本的 Obsidian 无法使用 PDF 打印功能。",
        });
      }

      const pdfFile = join(tmpdir(), `orbit-print-${randomUUID()}.pdf`);
      const token = ipc.sendSync("popup-token");
      const popup = window.open("about:blank", "_blank", `token=${String(token)},width=900,height=900`);
      if (!popup) {
        throw new Refusal("failed", { en: "Could not open the print window.", zh: "无法打开打印窗口。" });
      }
      const closePopup = () => { try { popup.close(); } catch {} };
      active.add(closePopup);
      try {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
        if (scope.aborted) throw stoppedRefusal();
        await new Promise<void>((resolve, reject) => {
          const popupElectron = (popup as unknown as { require?: (name: string) => { ipcRenderer: typeof ipc } }).require?.("electron");
          const targetIpc = popupElectron?.ipcRenderer ?? ipc;
          const done = () => {
            scope.removeEventListener("abort", onAbort);
            resolve();
          };
          const onAbort = () => {
            targetIpc.removeListener("print-to-pdf", done);
            reject(stoppedRefusal());
          };
          scope.addEventListener("abort", onAbort, { once: true });
          targetIpc.once("print-to-pdf", done);
          targetIpc.send("print-to-pdf", { ...pdfOptions, filepath: pdfFile, open: false });
        });
        if (scope.aborted) throw stoppedRefusal();
        const raw = await readFile(pdfFile);
        if (scope.aborted) throw stoppedRefusal();
        return requirePdf(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
      } catch (error) {
        if (error instanceof Refusal) throw error;
        if (scope.aborted) throw stoppedRefusal();
        throw new Refusal("failed", { en: "Could not render the PDF.", zh: "无法生成 PDF 文件。" });
      } finally {
        active.delete(closePopup);
        closePopup();
        await unlink(pdfFile).catch(() => undefined);
      }
    },
  };

  async function dispose(): Promise<void> {
    for (const close of [...active]) close();
    active.clear();
  }

  options.signal.addEventListener("abort", () => { void dispose(); }, { once: true });

  return {
    service,
    get activeCount() { return active.size; },
    dispose,
  };
}
