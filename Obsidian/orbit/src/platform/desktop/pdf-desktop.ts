import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type {
  ElectronPrintOptions,
  PdfDesktopBackend,
  PrintWindowHandle,
} from "../export-adapter.ts";
import { desktopExportFiles } from "./export-files.ts";

export interface DesktopPdfBackendDeps {
  readonly requireApiVersion?: (version: string) => boolean;
  readonly loadElectron?: () => Promise<typeof import("electron")>;
  readonly vaultRoot?: string | (() => string | null | undefined);
}

interface PopupElectronIpc {
  once(channel: string, listener: (...args: unknown[]) => void): void;
  removeListener(channel: string, listener: (...args: unknown[]) => void): void;
  send(channel: string, payload: Record<string, unknown>): void;
}

interface PopupWindow extends Window {
  require?: (name: string) => { ipcRenderer?: PopupElectronIpc };
}

const PRINT_TIMEOUT_MS = 180_000;

function fileStamp(filepath: string): string {
  try {
    const stat = fs.statSync(filepath, { bigint: true });
    return stat.size > 0n ? stat.ino + ":" + stat.size + ":" + stat.mtimeNs + ":" + stat.ctimeNs : "";
  } catch {
    return "";
  }
}

function removeDirQuietly(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
  }
}

export function createDesktopPdfBackend(deps: DesktopPdfBackendDeps = {}): PdfDesktopBackend {
  const checkApiVersion = deps.requireApiVersion;
  let electronCache: typeof import("electron") | null = null;
  const loadElectron = async (): Promise<typeof import("electron")> => {
    if (!electronCache) {
      electronCache = deps.loadElectron ? await deps.loadElectron() : await import("electron");
    }
    return electronCache;
  };

  return {
    zlib: {
      inflate: data => new Uint8Array(zlib.inflateSync(data)),
      deflate: data => new Uint8Array(zlib.deflateSync(data)),
    },

    async openPrintWindow({ width, height }): Promise<PrintWindowHandle> {
      const electron = await loadElectron();
      let features = "popup,hide=true";
      if (typeof checkApiVersion === "function" && checkApiVersion("1.15.1")) {
        const token = electron.ipcRenderer.sendSync("popup-token");
        features = "token=" + String(token);
      }
      const win = window.open("about:blank", "_blank", features + ",width=" + width + ",height=" + height) as PopupWindow | null;
      if (!win) {
        throw new Error("The print window could not be opened.");
      }

      let closed = false;
      let cancelPrint: (() => void) | null = null;

      const handle: PrintWindowHandle = {
        win,
        doc: win.document,

        printToBytes(options: ElectronPrintOptions): Promise<Uint8Array> {
          if (closed) {
            return Promise.reject(new Error("The print window could not be opened."));
          }
          const ipc = win.require?.("electron")?.ipcRenderer;
          if (!ipc) {
            return Promise.reject(new Error("The print window could not be opened."));
          }
          return new Promise<Uint8Array>((resolve, reject) => {
            let settled = false;
            let tempDir = "";
            try {
              tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-pdf-"));
            } catch (err) {
              reject(err instanceof Error ? err : new Error(String(err)));
              return;
            }
            const filepath = path.join(tempDir, "out.pdf");
            const before = fileStamp(filepath);
            const payload: Record<string, unknown> = {
              filepath,
              open: Boolean(options.open),
              printBackground: Boolean(options.printBackground),
              preferCSSPageSize: Boolean(options.preferCSSPageSize),
              scale: options.scale,
              generateDocumentOutline: Boolean(options.generateDocumentOutline),
              generateTaggedPDF: Boolean(options.generateTaggedPDF),
            };
            if (options.pageRanges) {
              payload.pageRanges = options.pageRanges;
            }

            const cleanup = () => {
              window.clearTimeout(timer);
              try {
                ipc.removeListener("print-to-pdf", onDone);
              } catch {
              }
              if (cancelPrint === cancel) cancelPrint = null;
              removeDirQuietly(tempDir);
            };

            const cancel = () => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(new Error("The print window could not be opened."));
            };

            const timer = window.setTimeout(() => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(new Error("Printing took too long."));
            }, PRINT_TIMEOUT_MS);

            const onDone = async () => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              try {
                ipc.removeListener("print-to-pdf", onDone);
              } catch {
              }
              if (cancelPrint === cancel) cancelPrint = null;
              try {
                const now = fileStamp(filepath);
                if (!now || now === before) {
                  reject(
                    new Error(
                      options.pageRanges
                        ? "The PDF file was not written. Check that the page range fits the document."
                        : "The PDF file was not written.",
                    ),
                  );
                  return;
                }
                const bytes = await fs.promises.readFile(filepath);
                resolve(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
              } catch (err) {
                reject(err instanceof Error ? err : new Error(String(err)));
              } finally {
                removeDirQuietly(tempDir);
              }
            };

            cancelPrint?.();
            cancelPrint = cancel;
            ipc.once("print-to-pdf", onDone);
            ipc.send("print-to-pdf", payload);
          });
        },

        close(): void {
          if (closed) return;
          closed = true;
          const activeCancel = cancelPrint;
          cancelPrint = null;
          try {
            activeCancel?.();
          } catch {
          }
          try {
            win.close();
          } catch {
          }
        },
      };

      return handle;
    },

    ...desktopExportFiles(loadElectron, deps.vaultRoot),
  };
}
