import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createDesktopPdfBackend } from "../../../src/platform/desktop/pdf-desktop.ts";

function orbitTempDirs(): string[] {
  return fs.readdirSync(os.tmpdir()).filter(name => name.startsWith("orbit-pdf-"));
}

describe("desktop PDF backend resource hygiene", () => {
  it("gives Word the same window, last folder and overwrite guards as PDF and proposes portable names", { tags: ["export.word", "export.pdf-batch"] }, async () => {
    const choices: Record<string, unknown>[] = [];
    const owner = {};
    const electron = {
      remote: {
        getCurrentWindow: () => owner,
        dialog: {
          async showSaveDialog(window: unknown, options: Record<string, unknown>) {
            assert.ok(window === owner);
            choices.push(options);
            return { canceled: false, filePath: String(options.defaultPath) };
          },
        },
      },
    };
    const desktop = createDesktopPdfBackend({ loadElectron: async () => electron as unknown as typeof import("electron") });
    const missing = path.join(os.tmpdir(), "orbit-no-such-folder");
    assert.equal(await desktop.pickSavePath("CON", missing, "docx"), "_CON.docx");
    assert.equal(await desktop.pickSavePath("a. ", os.tmpdir()), path.join(os.tmpdir(), "a.pdf"));
    assert.equal(await desktop.pickSavePath("Notes.DOCX", missing, "docx"), "Notes.DOCX");
    assert.deepEqual(choices[0]?.filters, [{ name: "Word", extensions: ["docx"] }]);
    assert.deepEqual(choices[1]?.filters, [{ name: "PDF", extensions: ["pdf"] }]);
    for (const choice of choices) assert.deepEqual(choice.properties, ["showOverwriteConfirmation", "createDirectory"]);
  });

  it("removes temp folders, IPC listeners, timers and closes the hidden window on success, failure, timeout and mid-print close", async () => {
    const beforeDirs = new Set(orbitTempDirs());
    const newDirs = () => orbitTempDirs().filter(name => !beforeDirs.has(name));

    let openedWindows = 0;
    let closedWindows = 0;
    let activeListeners = 0;
    const activeTimers = new Map<number, () => void>();
    let nextTimer = 1;
    let mode: "ok" | "empty" | "hang" = "ok";
    const lastFeatures: string[] = [];

    const ipc = {
      listeners: new Map<string, Set<(...args: unknown[]) => void>>(),
      once(channel: string, fn: (...args: unknown[]) => void) {
        activeListeners++;
        const set = this.listeners.get(channel) ?? new Set();
        set.add(fn);
        this.listeners.set(channel, set);
      },
      removeListener(channel: string, fn: (...args: unknown[]) => void) {
        const set = this.listeners.get(channel);
        if (set?.delete(fn)) activeListeners--;
      },
      send(channel: string, payload: Record<string, unknown>) {
        if (channel !== "print-to-pdf") return;
        const filepath = String(payload.filepath);
        if (mode === "ok") {
          fs.writeFileSync(filepath, "%PDF-1.4\nOK");
        }
        if (mode === "ok" || mode === "empty") {
          const set = this.listeners.get("print-to-pdf");
          const fns = set ? Array.from(set) : [];
          for (const fn of fns) {
            this.removeListener("print-to-pdf", fn);
            void fn();
          }
        }
      },
      sendSync(channel: string) {
        return channel === "popup-token" ? "tok-123" : "";
      },
    };

    const prevWin = globalThis.window;
    const fakeWin = {
      setTimeout(fn: () => void) {
        const id = nextTimer++;
        activeTimers.set(id, fn);
        return id;
      },
      clearTimeout(id: number) {
        activeTimers.delete(id);
      },
      open(_url: string, _target: string, features: string) {
        lastFeatures.push(features);
        openedWindows++;
        return {
          document: {},
          require: () => ({ ipcRenderer: ipc }),
          close() {
            closedWindows++;
          },
        };
      },
    };
    (globalThis as Record<string, unknown>).window = fakeWin;

    try {
      const backend = createDesktopPdfBackend({
        requireApiVersion: () => true,
        loadElectron: async () => ({ ipcRenderer: ipc, shell: { openPath() {} }, remote: undefined }) as unknown as typeof import("electron"),
      });

      const baseOpts = {
        open: false,
        printBackground: true,
        preferCSSPageSize: true,
        scale: 1,
        generateDocumentOutline: false,
        generateTaggedPDF: false,
      };

      mode = "ok";
      const h1 = await backend.openPrintWindow({ width: 900, height: 900 });
      assert.match(lastFeatures[0]!, /token=tok-123/);
      const bytes = await h1.printToBytes(baseOpts);
      assert.equal(Buffer.from(bytes).toString("utf8"), "%PDF-1.4\nOK");
      h1.close();
      assert.deepEqual([openedWindows - closedWindows, activeListeners, activeTimers.size, newDirs().length], [0, 0, 0, 0]);

      mode = "empty";
      const h2 = await backend.openPrintWindow({ width: 900, height: 900 });
      await assert.rejects(() => h2.printToBytes(baseOpts), /The PDF file was not written/);
      h2.close();
      assert.deepEqual([openedWindows - closedWindows, activeListeners, activeTimers.size, newDirs().length], [0, 0, 0, 0]);

      mode = "hang";
      const h3 = await backend.openPrintWindow({ width: 900, height: 900 });
      const hanging = h3.printToBytes(baseOpts);
      assert.equal(activeListeners, 1);
      assert.equal(activeTimers.size, 1);
      assert.equal(newDirs().length, 1);
      const timerCb = Array.from(activeTimers.values())[0]!;
      timerCb();
      await assert.rejects(() => hanging, /Printing took too long/);
      h3.close();
      assert.deepEqual([openedWindows - closedWindows, activeListeners, activeTimers.size, newDirs().length], [0, 0, 0, 0]);

      mode = "hang";
      const h4 = await backend.openPrintWindow({ width: 900, height: 900 });
      const cancelled = h4.printToBytes(baseOpts);
      assert.equal(activeListeners, 1);
      assert.equal(newDirs().length, 1);
      h4.close();
      await assert.rejects(() => cancelled, /The print window could not be opened/);
      assert.deepEqual([openedWindows - closedWindows, activeListeners, activeTimers.size, newDirs().length], [0, 0, 0, 0]);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
    }
  });
});
