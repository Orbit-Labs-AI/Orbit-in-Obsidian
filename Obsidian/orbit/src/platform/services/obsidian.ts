import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { Extension, StateField, Text } from "@codemirror/state";
import * as obsidian from "obsidian";
import { apiVersion, editorInfoField, getFrontMatterInfo, MarkdownView, Notice, parseYaml, Platform, type App, type FileSystemAdapter } from "obsidian";
import { offer, type Clock, type Module, type Orbit, type Pages, type Service, type Setup, files, type Files } from "../../kernel/index.ts";
import { probeBorrowed, type BorrowedReport } from "../borrowed.ts";
import { noteLock } from "../../contracts/access.ts";
import { vaultIgnores, type VaultIgnores } from "../../contracts/document.ts";
import { createNoteLock } from "./note-lock.ts";
import { keptVersionPurge } from "../../contracts/erase.ts";
import { localDoor, skillTexts, type LocalDoor, type SkillTexts } from "../../contracts/tool.ts";
import { bundledSkillTexts } from "../skills.ts";
import { keptVersions, transferGuard, type Guard } from "../../contracts/guard.ts";
import { protection, type Protection } from "../host/protection.ts";
import type { Local } from "../host/local.ts";
import { hostDevice } from "../host/form.ts";
import { clock as createClock } from "../host/clock.ts";
import { createSignalBridge, type SignalBridge } from "./bridge.ts";
import { DeviceAccess } from "./access.ts";
import { createObsidianClipboard } from "./clipboard.ts";
import { patchImageCopyMenu, type ImageFileLike, type MenuLike } from "./image-copy.ts";
import {
  banners,
  clipboard,
  localEmbeddings,
  net,
  ocr,
  web,
  pdf,
  printing,
  privateFiles,
  processes,
  saveAs,
  secrets,
  surroundings,
  themes,
  workers,
  type Clipboard,
  type LocalEmbeddings,
  type Ocr,
  type Net,
  type Web,
  type Pdf,
  type Printing,
  type PrivateFiles,
  type Processes,
  type SaveAs,
  type Secrets,
  type Surroundings,
  type Themes,
  type Workers,
} from "../../contracts/services.ts";
import { propertyHost, type PropertyHost, type PropertyValues } from "../../contracts/property.ts";
import { obsidianSettings } from "../../contracts/config.ts";
import { createObsidianSettings } from "./obsidian-settings.ts";
import { createObsidianFiles, type ObsidianFilesController } from "./files.ts";
import { installLinkGuard, rememberLinks, updateLinks, type LinkGuardHost, type RememberedNote } from "./link-guard.ts";
import { createObsidianCopies } from "./copies.ts";
import { createObsidianOwnWays } from "./own-ways.ts";
import { createObsidianIgnores } from "./ignores.ts";
import { bindObsidianLeaving, createLeavingController, type LeavingController } from "./leaving.ts";
import { createObsidianNet, type NetController } from "./net.ts";
import { createObsidianWeb } from "../net/obsidian.ts";
import { createObsidianPdf } from "./pdf.ts";
import { createObsidianPrinting, type PrintingController } from "./printing.ts";
import { createPrivateFiles } from "./private-files.ts";
import { createObsidianProcesses, type ProcessesController } from "./processes.ts";
import { createObsidianProperties, type Head } from "./properties.ts";
import { createObsidianSaveAs } from "./save-as.ts";
import { listHost, splitHost, type ListHost, type SplitHostAdapter } from "../../contracts/split.ts";
import { openPanes } from "./explorer-parts.ts";
import { oldSecret } from "../../contracts/transfer.ts";
import { createObsidianSecrets } from "./secrets.ts";
import { createObsidianSplitHost } from "./split-host.ts";
import { createMoveHost, createLinkHost } from "./split-moves.ts";
import { linkHost, moveHost } from "../../contracts/split-moves.ts";
import { createObsidianSurroundings, type SurroundingsController } from "./surroundings.ts";
import { localNotes } from "../../contracts/document.ts";
import { localNoteHost } from "./local-notes.ts";
import { createObsidianTemplateHost } from "./templates.ts";
import { createObsidianThemes } from "./themes.ts";
import { createObsidianWorkers, type WorkersController } from "./workers.ts";
import { copies, noteLinks, ownWays, type Copies, type NoteLinks, type OwnWays } from "../../contracts/lifecycle.ts";
import { noteVersions, type NoteVersions } from "../../contracts/history.ts";
import { obsidianSync, type ObsidianSyncAdapter } from "../../contracts/obsidian-sync.ts";
import { templateHost, type TemplateHost } from "../../contracts/template.ts";
import { createObsidianLinks, type ObsidianLinksController } from "./links.ts";
import { createNoteVersions, desktopBackups, type NoteVersionsController } from "../history/index.ts";
import { createObsidianSyncAdapter, type ObsidianSyncRuntime } from "../obsidian-sync/adapter.ts";

declare const ORBIT_USAGE: false | { readonly to: string };

export interface HostServicesRuntime {
  readonly desktop: boolean;
  readonly clock: Clock;
  readonly borrowed: BorrowedReport;
  readonly bridge: SignalBridge;
  readonly modules: readonly Module[];
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly files: ObsidianFilesController;
  readonly protection: Protection;
  readonly surroundings: SurroundingsController;
  readonly net: NetController;
  readonly secrets: Secrets | undefined;
  readonly processes: ProcessesController | undefined;
  readonly workers: WorkersController | undefined;
  readonly clipboard: Clipboard | undefined;
  readonly saveAs: SaveAs | undefined;
  readonly printing: PrintingController | undefined;
  readonly leaving: LeavingController;
  readonly obsidianSync: ObsidianSyncRuntime;
  readonly noteVersions: NoteVersionsController;
  readonly links: ObsidianLinksController;
  attach(orbit: Orbit): Promise<void>;
  dispose(): Promise<void>;
}

function pageInput(files: ObsidianFilesController): Extension {
  const pending = new WeakMap<EditorView, InputEvent | KeyboardEvent>();
  const history = new WeakMap<EditorView, Text[]>();

  function remember(event: InputEvent | KeyboardEvent, view: EditorView) {
    pending.delete(view);
    if (event.isTrusted && event.target === view.contentDOM) pending.set(view, event);
  }

  function fromKeys(update: ViewUpdate, event: InputEvent | KeyboardEvent, previous: Text[]): boolean {
    const { view, transactions } = update;
    if (!view.hasFocus || event.defaultPrevented || view.contentDOM.ownerDocument.defaultView!.performance.now() - event.timeStamp > 250) return false;
    const changes = transactions.filter(tx => tx.docChanged);
    if (changes.length !== 1) return false;
    const tx = changes[0]!;
    const input = "inputType" in event ? event.inputType : event.key;
    if (tx.isUserEvent("undo") && (input === "historyUndo" ||
      ("key" in event && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z"))) {
      const at = previous.findLastIndex(doc => doc.eq(update.state.doc));
      if (at < 0) return false;
      previous.length = at;
      return true;
    }
    let inserted = "";
    tx.changes.iterChanges((_a, _b, _c, _d, text) => { inserted += text.toString(); });
    if (input === "Backspace" || input === "Delete" || /^delete(?:Content|Word|SoftLine|HardLine)/.test(input)) {
      return !inserted && (tx.isUserEvent("delete") || tx.isUserEvent("input.type")) && !tx.isUserEvent("delete.cut");
    }
    if (input === "Enter" || input === "insertParagraph" || input === "insertLineBreak") {
      return /^\n[ \t]*$/.test(inserted) && !tx.isUserEvent("input.paste") && !tx.isUserEvent("input.drop");
    }
    if (!("data" in event) || !tx.isUserEvent("input.type")) return false;
    if (input === "insertCompositionText" || input === "insertFromComposition") {
      return event.data !== null && event.data.includes(inserted);
    }
    return input === "insertText" && !!event.data && inserted === event.data;
  }

  return [
    EditorView.domEventObservers({
      beforeinput: remember,
      keydown: remember,
      paste(_event, view) { pending.delete(view); },
      drop(_event, view) { pending.delete(view); },
    }),
    EditorView.updateListener.of(update => {
      if (!update.docChanged) return;
      const { view, state } = update;
      const event = pending.get(view);
      pending.delete(view);
      const info = state.field(editorInfoField as unknown as StateField<unknown>, false);
      if (!(info instanceof MarkdownView) || !info.file || !info.containerEl.contains(view.contentDOM)) return;
      const previous = history.get(view) ?? [];
      const typed = !!event && fromKeys(update, event, previous);
      if (!typed) {
        history.delete(view);
        if (!event && !update.startState.doc.length && state.doc.toString() === info.data) return;
      } else if (!update.transactions.some(tx => tx.isUserEvent("undo"))) {
        if (previous.length === 100) previous.shift();
        previous.push(update.startState.doc);
        history.set(view, previous);
      }
      files.edited(info.file, typed ? state.doc : null);
    }),
  ];
}

/** As Obsidian itself cuts out and reads the properties of a note. */
function headOf(text: string): Head {
  const raw = getFrontMatterInfo(text).frontmatter;
  return {
    raw,
    read() {
      let found: unknown;
      try { found = parseYaml(raw) ?? {}; } catch { return null; }
      return typeof found === "object" && !Array.isArray(found) ? found as PropertyValues : null;
    },
  };
}

interface HostServicesOptions {
  readonly versions: () => Local | undefined;
  readonly pages?: () => Pages | undefined;
  readonly signal?: AbortSignal;
  /** Since Obsidian 1.16. */
  readonly registerPropertyType?: (name: string, kind: string) => void;
  readonly registerEditorExtension: (extension: Extension) => void;
  readonly watchEditors: (refresh: () => void) => () => void;
  readonly app: App;
  readonly language: () => "zh" | "en";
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
  const borrowed = probeBorrowed(app, { desktop: false, platform: Platform });
  const device = hostDevice(Platform, borrowed.get("appMobileFlag"));
  const desktop = device.form === "computer";
  let detectGit: (() => boolean) | undefined;
  let vault: string | undefined;
  if (desktop) {
    const desktopProbes = await import("../desktop/probes.ts");
    borrowed.checkDesktop(await desktopProbes.probeDesktopInternals());
    const adapter = app.vault.adapter as Partial<FileSystemAdapter>;
    if (typeof adapter.getBasePath === "function") {
      const basePath = adapter.getBasePath();
      vault = basePath;
      detectGit = () => desktopProbes.hasGitRepository(basePath);
    }
  }

  signal.throwIfAborted();
  const bridge = createSignalBridge();
  const time = createClock(window, document, signal, !desktop);

  let guard: Guard | undefined;
  const protectedFiles = protection(app, options.versions, () => time.now(), path => guard?.excluded(path) ?? true, desktop);
  const copiesSvc = createObsidianCopies({ app, storage: options.versions, now: () => time.now(), protection: protectedFiles, desktop });
  const filesCtrl = createObsidianFiles({
    trashOption: () => borrowed.read("vaultConfig", vault => vault.getConfig("trashOption")),
    readDeletion: copiesSvc.readDeletion,
    protection: protectedFiles,
    desktop,
    app,
    clock: time,
    emit: (sig, change) => { bridge.emit(sig, change); },
    ...(options.person !== undefined ? { person: options.person } : {}),
    signal,
  });
  const linksCtrl = createObsidianLinks({
    app, clock: time, signal,
    hasPlace(path, part) {
      const file = app.vault.getFileByPath(path), cache = file && app.metadataCache.getFileCache(file);
      return !!cache && obsidian.resolveSubpath(cache, part) !== null;
    },
    linkText(path, from) {
      const file = app.vault.getFileByPath(path);
      return file ? app.metadataCache.fileToLinktext(file, from, true) : path;
    },
  });

  let refreshSyncOnline: (() => void) | undefined;
  const surroundingsCtrl = createObsidianSurroundings({
    app,
    device,
    apiVersion,
    clock: time,
    borrowed,
    language: options.language,
    emit: (sig, snap) => {
      bridge.emit(sig, snap);
      refreshSyncOnline?.();
    },
    signal,
    ...(detectGit ? { detectGit } : {}),
  });
  const obsidianSyncCtrl = createObsidianSyncAdapter({
    app,
    clock: time,
    signal,
    isOnline: () => surroundingsCtrl.service.online,
  });
  refreshSyncOnline = () => { obsidianSyncCtrl.refreshOnline(); };
  const noteVersionsCtrl = createNoteVersions({
    app,
    backupHistory: desktop && vault ? await desktopBackups() : undefined,
    desktop,
    ...(vault !== undefined ? { root: vault } : {}),
    versions: options.versions,
    now: () => time.now(),
    watchSync: listener => obsidianSyncCtrl.watch(report => { if (report.phase === "settled") listener(); }),
  });

  const access = new DeviceAccess(typeof ORBIT_USAGE !== "undefined" && ORBIT_USAGE
    ? { module: "telemetry", setting: "telemetry.send", url: ORBIT_USAGE.to + "/v1/days" } : undefined);
  const netCtrl = await createObsidianNet({
    desktop,
    isOnline: () => surroundingsCtrl.service.online,
    signal,
  });

  const keychain = createObsidianSecrets(app, borrowed), secretsSvc = keychain?.service;
  const processesCtrl = await createObsidianProcesses({
    desktop,
    signal,
    ...(vault !== undefined ? { vault } : {}),
    told: words => { if (!signal.aborted) new Notice(words[options.language()]); },
  });
  const workersCtrl = createObsidianWorkers({ desktop, signal });
  const clipboardSvc = await createObsidianClipboard({ desktop });
  const saveAsSvc = await createObsidianSaveAs({ desktop, borrowed });
  const printingCtrl = await createObsidianPrinting({ desktop, borrowed, signal, platform: Platform });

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
  const obsApi = obsidian as Partial<typeof obsidian>;
  const linkGuardHost: LinkGuardHost = {
    parseYaml: typeof obsApi.parseYaml === "function" ? obsApi.parseYaml : undefined,
    getFrontMatterInfo: typeof obsApi.getFrontMatterInfo === "function" ? obsApi.getFrontMatterInfo : undefined,
    notice: (message, timeoutMs) => { new Notice(message, timeoutMs); },
    language: options.language,
  };
  const uninstallLinkGuard = installLinkGuard(app, {
    host: linkGuardHost,
    pages: options.pages,
    excluded: protectedFiles.excluded,
    signal,
    onWarn: (event, data) => { attachedOrbit?.report(event, data); },
  });
  const fileMenuRef = app.workspace.on("file-menu", (menu, file) => {
    const ext = typeof (file as ImageFileLike | null)?.extension === "string" ? (file as ImageFileLike).extension!.toLowerCase() : "";
    if (!ext || ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "md") return;
    const doc = (menu as unknown as MenuLike)?.dom?.ownerDocument ?? document;
    const zh = surroundingsCtrl.service.language === "zh";
    patchImageCopyMenu(menu as unknown as MenuLike, file as unknown as ImageFileLike, {
      doc,
      win: (doc.defaultView ?? window) as Window & typeof globalThis,
      clipboard: clipboardSvc,
      onCopied: () => { new Notice(zh ? "已复制图片到剪贴板" : "Image copied to clipboard"); },
      onFailed: () => { new Notice(zh ? "无法复制图片到剪贴板" : "Unable to copy image to clipboard"); },
    });
  });

  const onScreen = openPanes(app);
  const splitHostSvc = createObsidianSplitHost(app, { desktop, onScreen });
  const ignoresSvc = createObsidianIgnores(app, signal);
  const ownWaysCtrl = createObsidianOwnWays(app, signal);
  const linksWithRepair: NoteLinks = {
    get complete() { return linksCtrl.service.complete; },
    usedBy: path => linksCtrl.service.usedBy(path),
    uses: path => linksCtrl.service.uses(path),
    leads: (link, from) => linksCtrl.service.leads(link, from),
    follow: (link, from, mayRead) => linksCtrl.service.follow(link, from, mayRead),
    write: (path, from) => linksCtrl.service.write(path, from),
    ...(linksCtrl.service.markdown && { markdown: linksCtrl.service.markdown }),
    watch: changed => linksCtrl.service.watch(changed),
    remember: paths => rememberLinks(app, paths),
    async repair(moved, remembered, notes, moveSignal) {
      const res = await updateLinks(app, moved, {
        remembered: remembered as readonly RememberedNote[],
        notes,
        pages: options.pages,
        host: linkGuardHost,
        excluded: protectedFiles.excluded,
        signal: moveSignal ?? signal,
      });
      return { unrepaired: res.unrepaired.map(item => ({ path: item.path, original: item.original })) };
    },
  };
  const templates = createObsidianTemplateHost(app);
  const entries: (readonly [Service, unknown])[] = [
    offer<Files>(files, filesCtrl.provider),
    offer(noteLock, createNoteLock(app, options.registerEditorExtension, options.watchEditors)),
    offer(obsidianSettings, { for: ({ signal }) => createObsidianSettings(app.vault, signal) }),
    offer<NoteLinks>(noteLinks, linksWithRepair),
    offer<Copies>(copies, copiesSvc),
    offer<OwnWays>(ownWays, ownWaysCtrl.service),
    offer(keptVersions, protectedFiles),
    offer(keptVersionPurge, protectedFiles),
    offer<VaultIgnores>(vaultIgnores, ignoresSvc),
    offer<Surroundings>(surroundings, surroundingsCtrl.service),
    offer<Themes>(themes, createObsidianThemes({ app, borrowed, emit: (sig, theme) => { bridge.emit(sig, theme); }, signal })),
    offer<Net>(net, access.net(netCtrl.service)),
    offer<ObsidianSyncAdapter>(obsidianSync, obsidianSyncCtrl),
    offer<NoteVersions>(noteVersions, noteVersionsCtrl.provider),
    offer<Web>(web, access.web(createObsidianWeb(desktop, time, signal, netCtrl))),
    offer<SplitHostAdapter>(splitHost, splitHostSvc),
    offer(moveHost, createMoveHost(app)), offer(linkHost, createLinkHost(app)),
    offer<ListHost>(listHost, onScreen.host),
    offer<PropertyHost>(propertyHost, createObsidianProperties({
      app, borrowed, headOf, signal, registerPropertyType: options.registerPropertyType, report: error => { attachedOrbit?.report("host.properties", error); },
    })),
    offer<PrivateFiles>(privateFiles, createPrivateFiles(() => attachedOrbit?.store)),
    offer<SkillTexts>(skillTexts, bundledSkillTexts),
    offer<TemplateHost>(templateHost, templates),
    offer(localNotes, localNoteHost(app.vault, borrowed.get("newMarkdown"), templates, error => attachedOrbit?.report("document.birth", error))),
  ];
  if (desktop) {
    const service = await (await import("../desktop/banners.ts")).obsidianBanners(app);
    if (service) entries.push(offer(banners, service));
    const doorSvc = (await import("../desktop/local-door.ts")).createLocalDoor();
    entries.push(offer<LocalDoor>(localDoor, doorSvc));
  }
  if (keychain) entries.push(offer<Secrets>(secrets, access.secrets(keychain.service)), offer(oldSecret, keychain.old));
  if (processesCtrl) entries.push(offer<Processes>(processes, access.processes(processesCtrl.service)));
  if (desktop && processesCtrl && vault) {
    const [{ desktopEmbeddings }, { buildFor }] = await Promise.all([import("../desktop/local-embeddings.ts"), import("../desktop/llama-builds.ts")]);
    entries.push(offer<LocalEmbeddings>(localEmbeddings, desktopEmbeddings(vault, processesCtrl.service, netCtrl, processesCtrl.programs, buildFor())));
  }
  if (desktop && processesCtrl && (Platform.isMacOS || Platform.isWin)) {
    const { createDesktopOcr } = await import("../desktop/ocr.ts");
    const { browserOcrGate } = await import("./ocr-gate.ts");
    entries.push(offer<Ocr>(ocr, createDesktopOcr({
      processes: processesCtrl.service, command: processesCtrl.ocrCommand, binary: processesCtrl.ocrBinary,
      platform: Platform.isMacOS ? "darwin" : "win32", gate: browserOcrGate(signal),
      report: error => { attachedOrbit?.report("search.ocr", error); },
    })));
  }
  if (workersCtrl) entries.push(offer<Workers>(workers, workersCtrl.service));
  if (clipboardSvc) entries.push(offer<Clipboard>(clipboard, clipboardSvc));
  if (saveAsSvc) entries.push(offer<SaveAs>(saveAs, access.saveAs(saveAsSvc)));
  if (printingCtrl) entries.push(offer<Printing>(printing, printingCtrl.service));
  entries.push(offer<Pdf>(pdf, createObsidianPdf()));

  let disposed = false;
  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    attachedOrbit = undefined;
    ownWaysCtrl.dispose();
    uninstallLinkGuard();
    app.workspace.offref(fileMenuRef);
    unbindLeaving();
    lifetime.abort();
    access.dispose();
    linksCtrl.dispose();
    filesCtrl.dispose();
    surroundingsCtrl.dispose();
    netCtrl.dispose();
    workersCtrl?.dispose();
    leavingCtrl.dispose();
    obsidianSyncCtrl.dispose();
    await Promise.all([
      noteVersionsCtrl.dispose(),
      processesCtrl?.dispose() ?? Promise.resolve(),
      printingCtrl?.dispose() ?? Promise.resolve(),
    ]);
  }

  async function attach(orbit: Orbit): Promise<void> {
    if (disposed || signal.aborted) return;
    attachedOrbit = orbit;
    access.attach(orbit);
    const stop = orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
    signal.addEventListener("abort", stop, { once: true });
    await orbit.part(bridge.module.of.id).start();
  }

  options.registerEditorExtension(pageInput(filesCtrl));
  return {
    desktop,
    clock: time,
    borrowed,
    bridge,
    modules: [bridge.module],
    entries,
    files: filesCtrl,
    protection: protectedFiles,
    surroundings: surroundingsCtrl,
    net: netCtrl,
    secrets: secretsSvc,
    processes: processesCtrl,
    workers: workersCtrl,
    clipboard: clipboardSvc,
    saveAs: saveAsSvc,
    printing: printingCtrl,
    leaving: leavingCtrl,
    obsidianSync: obsidianSyncCtrl,
    noteVersions: noteVersionsCtrl,
    links: linksCtrl,
    attach,
    dispose,
  };
}

export function mergeSetup<S extends Omit<Setup, "workspace">>(base: S, runtime: HostServicesRuntime): S {
  return {
    ...base,
    services: [...runtime.entries, ...(base.services ?? [])],
  };
}
