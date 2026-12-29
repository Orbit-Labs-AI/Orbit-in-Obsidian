import type { App, EventRef, Platform } from "obsidian";
import type { Clock, Language } from "../../kernel/index.ts";
import { usesSync } from "../obsidian-sync/borrowed.ts";
import type { BorrowedReport } from "../borrowed.ts";
import { surroundingsChanged, type Surroundings } from "../../contracts/services.ts";

export function sameSurroundings(a: Surroundings, b: Surroundings): boolean {
  return a.app === b.app && a.system === b.system && a.form === b.form && a.language === b.language
    && a.dark === b.dark
    && a.fontSize === b.fontSize
    && a.timeZone === b.timeZone
    && a.reducedMotion === b.reducedMotion
    && a.online === b.online
    && a.carrier === b.carrier;
}

export interface SurroundingsController {
  readonly service: Surroundings;
  snapshot(): Surroundings;
  refresh(): boolean;
  setCarrier(carrier: Surroundings["carrier"]): void;
  dispose(): void;
}

export function createSurroundingsController(options: {
  readonly read: () => Surroundings;
  readonly readCarrier?: () => Surroundings["carrier"];
  readonly emit: (snapshot: Surroundings) => void;
  readonly signal: AbortSignal;
}): SurroundingsController {
  let carrierOverride: Surroundings["carrier"] | undefined;
  const readNow = (): Surroundings => {
    const base = options.read();
    return carrierOverride !== undefined ? { ...base, carrier: carrierOverride } : base;
  };
  let current: Surroundings = Object.freeze({ ...readNow() });

  const refresh = (): boolean => {
    if (options.signal.aborted) return false;
    const next = Object.freeze({ ...readNow() });
    if (sameSurroundings(current, next)) return false;
    current = next;
    options.emit(current);
    return true;
  };

  const service: Surroundings = {
    get app() { return current.app; },
    get system() { return current.system; },
    get form() { return current.form; },
    get language() { return current.language; },
    get dark() { return current.dark; },
    get fontSize() { return current.fontSize; },
    get timeZone() { return current.timeZone; },
    get reducedMotion() { return current.reducedMotion; },
    get online() { return current.online; },
    get carrier() { return carrierOverride !== undefined || !options.readCarrier ? current.carrier : options.readCarrier(); },
  };

  return {
    service,
    snapshot: () => current,
    refresh,
    setCarrier(carrier) {
      carrierOverride = carrier;
      refresh();
    },
    dispose() {},
  };
}

function readLanguage(getLanguage?: () => string): Language {
  try {
    if (getLanguage) return getLanguage().toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {}
  const nav = typeof navigator !== "undefined" ? navigator.language : "en";
  return nav.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function readTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function readFontSize(borrowed: BorrowedReport, doc: Document | undefined): number {
  const configured = borrowed.read("vaultConfig", vault => vault.getConfig("baseFontSize"));
  if (typeof configured === "number" && Number.isFinite(configured) && configured > 0) return configured;
  if (doc?.body && typeof getComputedStyle === "function") {
    const parsed = parseFloat(getComputedStyle(doc.body).fontSize);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 16;
}

export function createObsidianSurroundings(options: {
  readonly app: App;
  readonly apiVersion: string;
  readonly platform: Pick<typeof Platform, "isIosApp" | "isAndroidApp" | "isMacOS" | "isWin" | "isLinux">;
  readonly form: Surroundings["form"];
  readonly clock: Clock;
  readonly borrowed: BorrowedReport;
  readonly emit: (signal: typeof surroundingsChanged, snapshot: Surroundings) => void;
  readonly signal: AbortSignal;
  readonly getLanguage?: () => string;
  readonly detectGit?: () => boolean;
}): SurroundingsController {
  const { app, apiVersion, platform, clock, borrowed, emit, signal, getLanguage, detectGit } = options;
  const system = platform.isIosApp ? "ios" : platform.isAndroidApp ? "android"
    : platform.isMacOS ? "mac" : platform.isWin ? "windows" : platform.isLinux ? "linux" : "other";
  const windows = new Map<Window, { stop: AbortController; observer: MutationObserver | undefined }>();

  let git = false;
  const readCarrier = (): Surroundings["carrier"] => usesSync(app) ? "obsidian-sync" : git ? "git" : null;

  const read = (): Surroundings => {
    git = detectGit?.() === true;
    const doc = typeof document !== "undefined" ? document : undefined;
    const win = typeof window !== "undefined" ? window : undefined;
    const dark = Boolean(doc?.body?.classList.contains("theme-dark"));
    const reducedMotion = Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      || [...windows.keys()].some(popout => {
        try { return Boolean(popout.matchMedia?.("(prefers-reduced-motion: reduce)").matches); }
        catch { return false; }
      });
    const online = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
    return {
      app: apiVersion.split(".", 2).join("."), system,
      form: options.form,
      language: readLanguage(getLanguage),
      dark,
      fontSize: readFontSize(borrowed, doc),
      timeZone: readTimeZone(),
      reducedMotion,
      online,
      carrier: readCarrier(),
    };
  };

  const controller = createSurroundingsController({
    read, readCarrier,
    emit: snapshot => emit(surroundingsChanged, snapshot),
    signal,
  });

  const attachWindow = (win: Window) => {
    if (signal.aborted || windows.has(win)) return;
    const stop = new AbortController();
    const scope = AbortSignal.any([signal, stop.signal]);
    const trigger = () => { controller.refresh(); };
    for (const name of ["online", "offline", "languagechange"]) {
      win.addEventListener(name, trigger, { signal: scope });
    }
    try {
      const media = win.matchMedia?.("(prefers-reduced-motion: reduce)");
      media?.addEventListener?.("change", trigger, { signal: scope });
    } catch {}
    let observer: MutationObserver | undefined;
    const Observer = (win as Window & { MutationObserver?: typeof MutationObserver }).MutationObserver ?? globalThis.MutationObserver;
    if (typeof Observer === "function" && win.document?.body) {
      observer = new Observer(trigger);
      observer.observe(win.document.body, { attributes: true, attributeFilter: ["class", "style"] });
    }
    windows.set(win, { stop, observer });
  };

  const detachWindow = (win: Window) => {
    const entry = windows.get(win);
    if (!entry) return;
    windows.delete(win);
    entry.observer?.disconnect();
    entry.stop.abort();
  };

  const refs: EventRef[] = [];
  const dispose = () => {
    for (const ref of refs.splice(0)) app.workspace.offref(ref);
    for (const win of [...windows.keys()]) detachWindow(win);
  };
  signal.addEventListener("abort", dispose, { once: true });

  if (typeof window !== "undefined") attachWindow(window);
  refs.push(app.workspace.on("css-change", () => { controller.refresh(); }));
  refs.push(app.workspace.on("window-open", (_wsWin, win) => {
    attachWindow(win);
    controller.refresh();
  }));
  refs.push(app.workspace.on("window-close", (_wsWin, win) => {
    detachWindow(win);
    controller.refresh();
  }));
  clock.woke(() => { controller.refresh(); }, signal);

  return {
    service: controller.service,
    snapshot: controller.snapshot,
    refresh: controller.refresh,
    setCarrier: controller.setCarrier,
    dispose,
  };
}
