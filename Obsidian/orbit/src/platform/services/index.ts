export { BORROWED, probeBorrowed, switchTheme, type BorrowedId, type BorrowedReport, type DesktopProbes } from "../borrowed.ts";
export { createSignalBridge, type SignalBridge } from "./bridge.ts";
export { coalesceFileEvents, createObsidianFiles, fileAccess, FileEventBatcher, normalizeVaultPath, OriginTracker, type ObsidianFilesController, type RawFileEvent } from "./files.ts";
export { createObsidianSurroundings, createSurroundingsController, sameSurroundings, type SurroundingsController } from "./surroundings.ts";
export { createObsidianTemplateHost, formatMoment } from "./templates.ts";
export { createObsidianThemes } from "./themes.ts";
export { bindObsidianLeaving, createLeavingController, LEAVING_BUDGET_MS, type LeavingController, type LeavingListener, type LeavingResult } from "./leaving.ts";
export { createNetController, createObsidianNet, requestNow, type NetController, type NetStats, type NetTransport } from "./net.ts";
export { createObsidianSecrets, createSecrets, secretId, type SecretBackend } from "./secrets.ts";
export { createObsidianWorkers, createWorkersController, type RawWorker, type WorkersController } from "./workers.ts";
export { createObsidianProcesses, type ProcessesController, type ProcessStats } from "./processes.ts";
export { createClipboard, createObsidianClipboard, detectImageMime, type WebClipboardLike } from "./clipboard.ts";
export { createBrowserSaveAs, createObsidianSaveAs, sanitizeSaveName } from "./save-as.ts";
export { createObsidianPrinting, type PrintingController } from "./printing.ts";
export { createObsidianPdf, createPdf, pdfPageLimit, pdfPageWords } from "./pdf.ts";
export {
  applyLinkUpdates,
  installLinkGuard,
  rememberLinks,
  updateLinks,
  type RememberedNote,
  type ApplyLinkUpdatesOptions,
  type LinkGuardOptions,
  type LinkMove,
  type LinkPosition,
  type LinkReference,
  type LinkUpdate,
  type LinkUpdateError,
  type LinkUpdateMap,
  type PropertyLinkReference,
  type RepairedLink,
  type RepairedNote,
  type TextLinkReference,
  type UnrepairedLink,
  type UnrepairedLinkReason,
  type UpdateLinksOptions,
  type UpdateLinksResult,
} from "./link-guard.ts";
export { createPrivateFiles, isDefaultPrivateFiles } from "./private-files.ts";
export { createObsidianLinks, extractCanvasLinks, extractExtraLinks, resolveLinkPath, type LinksAppLike, type ObsidianLinksController } from "./links.ts";
