import { EditorView } from "@codemirror/view";
import type { Extension, StateField } from "@codemirror/state";
import { editorInfoField, getLanguage, MarkdownView, Platform, type App, type FileSystemAdapter } from "obsidian";
import { offer, type Module, type Orbit, type Service, type Setup } from "../../kernel/index.ts";
import { probeBorrowed, type BorrowedReport } from "../borrowed.ts";
import { clock as createClock } from "../host/clock.ts";
import { createSignalBridge, type SignalBridge } from "./bridge.ts";
import { createObsidianClipboard } from "./clipboard.ts";
import {
  clipboard, files, net, printing, processes, saveAs, secrets, surroundings, workers,
  type Clipboard, type Files, type Net, type Printing, type Processes, type SaveAs, type Secrets, type Surroundings, type Workers,
} from "./contract.ts";
import { createObsidianFiles, type ObsidianFilesController } from "./files.ts";
import { bindObsidianLeaving, createLeavingController, type LeavingController } from "./leaving.ts";
import { createObsidianNet, type NetController } from "./net.ts";
import { createObsidianPrinting, type PrintingController } from "./printing.ts";
import { createObsidianProcesses, type ProcessesController } from "./processes.ts";
import { createObsidianSaveAs } from "./save-as.ts";
import { createObsidianSecrets } from "./secrets.ts";
import { createObsidianSurroundings, type SurroundingsController } from "./surroundings.ts";
import { createObsidianWorkers, type WorkersController } from "./workers.ts";

export interface HostServicesRuntime {
  readonly desktop: boolean;
  readonly borrowed: BorrowedReport;
  readonly bridge: SignalBridge;
  readonly modules: readonly Module[];
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly files: ObsidianFilesController;
  readonly surroundings: SurroundingsController;
  readonly net: NetController;
  readonly secrets: Secrets | undefined;
  readonly processes: ProcessesController | undefined;
  readonly workers: WorkersController | undefined;
  readonly clipboard: Clipboard | undefined;
  readonly saveAs: SaveAs | undefined;
  readonly printing: PrintingController | undefined;
  readonly leaving: LeavingController;
  attach(orbit: Orbit): Promise<void>;
  dispose(): Promise<void>;
}

function pageInput(files: ObsidianFilesController): Extension {
  const pending = new WeakMap<EditorView, InputEvent>();
  return [
    EditorView.domEventObservers({
      beforeinput(event, view) {
        pending.delete(view);
        if (event.isTrusted && event.target === view.contentDOM && event.inputType === "insertText" && event.data) {
          pending.set(view, event);
        }
      },
    }),
    EditorView.updateListener.of(update => {
      if (!update.docChanged) return;
      const { view, state } = update;
      const event = pending.get(view);
      pending.delete(view);
      const info = state.field(editorInfoField as unknown as StateField<unknown>, false);
      if (!(info instanceof MarkdownView) || !info.file || !info.containerEl.contains(view.contentDOM)) return;
      files.edited(info.file, null);
      if (!event || event.defaultPrevented || !view.hasFocus || !update.transactions.every(tx => tx.isUserEvent("input.type"))) return;
      if (view.contentDOM.ownerDocument.defaultView!.performance.now() - event.timeStamp > 250) return;
      let inserted = "";
      update.changes.iterChanges((_a, _b, _c, _d, text) => { inserted += text.toString(); });
      if (inserted === event.data) files.edited(info.file, state.doc);
    }),
  ];
}

interface HostServicesOptions {
  readonly signal?: AbortSignal;
  readonly registerEditorExtension: (extension: Extension) => void;
  readonly app: App;
  readonly person?: string;
}

export async function createHostServices(options: HostServicesOptions): Promise<HostServicesRuntime> {
  const lifetime = new AbortController();
  try {
    return await prepareServices(options, lifetime);
  } catch (error) {
    lifetime.abort();
    throw error;
  }
}

async function prepareServices(options: HostServicesOptions, lifetime: AbortController): Promise<HostServicesRuntime> {
  const { app } = options;
  const signal = options.signal ? AbortSignal.any([lifetime.signal, options.signal]) : lifetime.signal;
  const borrowed = probeBorrowed(app, { desktop: false });
  const desktop = !Platform.isMobile && !borrowed.get("appMobileFlag");
  let detectGit: (() => boolean) | undefined;
  let defaultCwd: string | undefined;
  if (desktop) {
    const desktopProbes = await import("../desktop/probes.ts");
    borrowed.checkDesktop(await desktopProbes.probeDesktopInternals());
    const adapter = app.vault.adapter as Partial<FileSystemAdapter>;
    if (typeof adapter.getBasePath === "function") {
      const basePath = adapter.getBasePath();
      defaultCwd = basePath;
      detectGit = () => desktopProbes.hasGitRepository(basePath);
    }
  }

  signal.throwIfAborted();
  const bridge = createSignalBridge();
  const time = createClock(window, document, signal, !desktop);

  const filesCtrl = createObsidianFiles({
    app,
    clock: time,
    emit: (sig, change) => { bridge.emit(sig, change); },
    ...(options.person !== undefined ? { person: options.person } : {}),
    signal,
  });

  const surroundingsCtrl = createObsidianSurroundings({
    app,
    clock: time,
    borrowed,
    getLanguage,
    emit: (sig, snap) => { bridge.emit(sig, snap); },
    signal,
    ...(detectGit ? { detectGit } : {}),
  });

  const netCtrl = await createObsidianNet({
    desktop,
    isOnline: () => surroundingsCtrl.service.online,
    signal,
  });

  const secretsSvc = createObsidianSecrets(app, borrowed);
  const processesCtrl = await createObsidianProcesses({
    desktop,
    signal,
    ...(defaultCwd !== undefined ? { defaultCwd } : {}),
  });
  const workersCtrl = createObsidianWorkers({ desktop, signal });
  const clipboardSvc = await createObsidianClipboard({ desktop });
  const saveAsSvc = await createObsidianSaveAs({ desktop, borrowed });
  const printingCtrl = await createObsidianPrinting({ desktop, borrowed, signal });

  signal.throwIfAborted();
  let attachedOrbit: Orbit | undefined;
  const leavingCtrl = createLeavingController({
    clock: time,
    notify: () => attachedOrbit?.leaving(),
    drain: () => filesCtrl.settle(),
    onError: error => { attachedOrbit?.report("host.leaving", error); },
    signal,
  });
  const unbindLeaving = bindObsidianLeaving(app, leavingCtrl, signal);

  const entries: (readonly [Service, unknown])[] = [
    offer<Files>(files, filesCtrl.provider),
    offer<Surroundings>(surroundings, surroundingsCtrl.service),
    offer<Net>(net, netCtrl.service),
  ];
  if (secretsSvc) entries.push(offer<Secrets>(secrets, secretsSvc));
  if (processesCtrl) entries.push(offer<Processes>(processes, processesCtrl.service));
  if (workersCtrl) entries.push(offer<Workers>(workers, workersCtrl.service));
  if (clipboardSvc) entries.push(offer<Clipboard>(clipboard, clipboardSvc));
  if (saveAsSvc) entries.push(offer<SaveAs>(saveAs, saveAsSvc));
  if (printingCtrl) entries.push(offer<Printing>(printing, printingCtrl.service));

  let disposed = false;
  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    attachedOrbit = undefined;
    unbindLeaving();
    lifetime.abort();
    filesCtrl.dispose();
    surroundingsCtrl.dispose();
    netCtrl.dispose();
    workersCtrl?.dispose();
    leavingCtrl.dispose();
    await Promise.all([
      processesCtrl?.dispose() ?? Promise.resolve(),
      printingCtrl?.dispose() ?? Promise.resolve(),
    ]);
  }

  async function attach(orbit: Orbit): Promise<void> {
    if (disposed || signal.aborted) return;
    attachedOrbit = orbit;
    await orbit.part(bridge.module.of.id).start();
  }

  options.registerEditorExtension(pageInput(filesCtrl));
  return {
    desktop,
    borrowed,
    bridge,
    modules: [bridge.module],
    entries,
    files: filesCtrl,
    surroundings: surroundingsCtrl,
    net: netCtrl,
    secrets: secretsSvc,
    processes: processesCtrl,
    workers: workersCtrl,
    clipboard: clipboardSvc,
    saveAs: saveAsSvc,
    printing: printingCtrl,
    leaving: leavingCtrl,
    attach,
    dispose,
  };
}

export function mergeSetup(base: Setup, runtime: HostServicesRuntime): Setup {
  return {
    ...base,
    services: [...runtime.entries, ...(base.services ?? [])],
  };
}
