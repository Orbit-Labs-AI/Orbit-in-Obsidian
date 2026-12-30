import { vaultPathInput } from "../../shared/path.ts";
import { watchPoint } from "../../shared/points.ts";
import { diagramFitWidth, diagramFolderSections, diagramFullSizeButton, diagramHost, diagramModule, diagramOrbitTheme, redrawDiagrams, type DiagramHost, type DiagramNoteRead, type DiagramSettings } from "../../contracts/diagram.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { policyChanged } from "../../contracts/guard.ts";
import { saveAs, surroundingsChanged } from "../../contracts/services.ts";
import { files, filesChanged, implement, Refusal, type Context, type Look } from "../../kernel/index.ts";
import { diagnostic, type Diagnostic } from "../../contracts/system.ts";
import { createDiagramChecker } from "../../shared/diagram/check.ts";
import { screens, toast } from "../../ui/index.ts";
import { createDiagramFullView, DIAGRAM_WORDS } from "./full-view.ts";

const optionalHost = (context: Context): DiagramHost | null => { try { return context.use(diagramHost); } catch { return null; } };
const readSettings = (eye: { setting<T>(of: { readonly normal: T }): T }): DiagramSettings => ({
  orbitTheme: eye.setting(diagramOrbitTheme),
  fitWidth: eye.setting(diagramFitWidth),
  fullSizeButton: eye.setting(diagramFullSizeButton),
});

function cleanTarget(raw: string): { readonly path: string; readonly invalid: boolean; readonly looksLikeFile: boolean; readonly isKey: boolean } {
  const singleLine = !raw.includes("\n") && !raw.includes("\r");
  const trimmed = raw.trim().replace(/^\[\[|\]\]$/g, "");
  if (singleLine && trimmed.startsWith("file:")) {
    return { path: trimmed, invalid: false, looksLikeFile: true, isKey: true };
  }
  const path = vaultPathInput(trimmed.replace(/^\.[\\/]+/, "")).normalize("NFC");
  const parts = path.split("/");
  const invalid = !path || parts.some(part => !part || part === "." || part === ".." || part.includes("\0"));
  const looksLikeFile = singleLine && /\.(md|canvas)$/i.test(path);
  return { path, invalid, looksLikeFile, isKey: false };
}

interface HookDiagnosticEntry { readonly level: "warn" | "perf"; readonly event: string; readonly ms?: number; readonly data?: Readonly<Record<string, unknown>> }
interface DiagnosticDiagramHost extends DiagramHost { watchDiagnostics?(listener: (entry: HookDiagnosticEntry) => void): () => void }

const boundWhole = (value: unknown, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(max, Math.round(value)) : undefined;

function healthDiagnostic(entry: HookDiagnosticEntry): Diagnostic | null {
  if (entry.level === "perf") {
    const ms = boundWhole(entry.ms, 86_400_000);
    const step = entry.event === "diagrams.mount" || entry.event === "diagrams.render" ? "diagram.render"
      : entry.event === "diagrams.heatmap" ? "diagram.heatmap"
      : entry.event === "diagrams.folder-map" ? "diagram.folder" : null;
    if (!step || ms === undefined || ms < 100) return null;
    const count = boundWhole(entry.data?.["rows"] ?? entry.data?.["lines"], 2_147_483_647);
    return { step, level: "slow", ms, ...(count !== undefined ? { count } : {}) };
  }
  switch (entry.event) {
    case "diagrams.render-refused":
    case "diagrams.pele-capabilities":
      return { step: "diagram.render", level: "refused" };
    case "diagrams.mount-error":
    case "diagrams.render-error":
    case "diagrams.renderer-error":
      return { step: "diagram.render", level: "error" };
    case "diagrams.heatmap-error":
      return { step: "diagram.heatmap", level: "error" };
    case "diagrams.folder-map-error":
      return { step: "diagram.folder", level: "error" };
    default:
      return null;
  }
}

export default implement(diagramModule, context => {
  const ui = context.has(screens) ? context.use(screens) : null;
  if (ui) {
    optionalHost(context)?.followLanguage(ui.host.language.peek());
    context.defer(ui.host.language.subscribe(lang => { optionalHost(context)?.followLanguage(lang); }));
    const fullView = createDiagramFullView({
      ui,
      copySvg: svg => optionalHost(context)?.copySvg?.(svg) ?? Promise.resolve(false),
      exportSvgPng: svg => optionalHost(context)?.exportSvgPng?.(svg) ?? Promise.resolve(null),
      saveAs: () => (context.has(saveAs) ? context.use(saveAs) : null),
    });
    optionalHost(context)?.setFullViewHandler?.(svg => { fullView.open(svg); });
    optionalHost(context)?.setCopyFeedback?.(ok => {
      toast(ui.here, { key: "diagram:copy", text: ok ? DIAGRAM_WORDS.copied : DIAGRAM_WORDS.copyFailed, tone: ok ? "ink" : "crit" });
    });
    context.defer(() => {
      fullView.close();
      optionalHost(context)?.setFullViewHandler?.(null);
      optionalHost(context)?.setCopyFeedback?.(null);
    });
  }
  context.hear(surroundingsChanged, next => {
    optionalHost(context)?.followLanguage(ui ? ui.host.language.peek() : next.language);
  });
  const refreshMaps = () => optionalHost(context)?.refreshFolderMaps?.();
  context.hear(policyChanged, refreshMaps);
  context.hear(filesChanged, ({ files: changed, moved }) => {
    if (moved.some(item => item.folder) || changed.some(item => item.is === "created" || item.is === "deleted")) {
      refreshMaps();
    }
  });
  let stopSectionsWatch: (() => void) | null = null;
  context.defer(() => { stopSectionsWatch?.(); optionalHost(context)?.setFolderSections?.(null); });
  watchPoint(context, diagramFolderSections, provider => {
    stopSectionsWatch?.();
    optionalHost(context)?.setFolderSections?.(provider ?? null);
    stopSectionsWatch = provider?.watch?.(refreshMaps) ?? null;
  });
  const registers = watchPoint(context, fileRegister, refreshMaps);
  const sharedFolder = (register: FileRegister | undefined, eye: Look, path: string) => register?.privacy(`${path}/_`, eye) === "shared";
  const fallback = createDiagramChecker({});

  function readerFor(eye: Look, register: FileRegister | undefined) {
    const readersOf = (path: string) => register?.privacy(path, eye) ?? "unknown";
    const sees = (path: string) => readersOf(path) === "shared" || eye.readPrivate();
    const seesFolder = (path: string) => sharedFolder(register, eye, path) || eye.readPrivate();
    const missing = (looksLikeFile: boolean): DiagramNoteRead => (looksLikeFile ? "not-found" : null);

    const readNote = async (raw: string): Promise<DiagramNoteRead> => {
      const { path, invalid, looksLikeFile, isKey } = cleanTarget(raw);
      if (!context.has(files)) return missing(looksLikeFile);
      const fs = context.use(files);
      if (isKey) {
        const state = register?.about(path as FileKey, eye);
        if (state?.is !== "here" || !sees(state.path)) return "not-found";
        try {
          const text = await fs.read(state.path);
          const after = register?.about(path as FileKey, eye);
          if (after?.is !== "here" || after.path !== state.path || !sees(after.path)) return "not-found";
          return { path: state.path, text };
        } catch {
          return "not-found";
        }
      }
      if (invalid) return missing(looksLikeFile);
      const info = fs.get(path);
      if (!info) return missing(looksLikeFile);
      if (info.folder) {
        return seesFolder(info.path) && (path === info.path || seesFolder(path)) ? "folder" : missing(looksLikeFile);
      }
      if (!sees(info.path) || (path !== info.path && !sees(path))) return missing(looksLikeFile);
      const keyBefore = eye.by.agent ? register?.keyOf(info.path, eye) : undefined;
      try {
        const text = await fs.read(info.path);
        if (!sees(info.path) || (path !== info.path && !sees(path))) return missing(looksLikeFile);
        if (eye.by.agent) {
          if (!fs.get(info.path)) return missing(looksLikeFile);
          const keyAfter = register?.keyOf(info.path, eye);
          if (keyBefore && keyAfter !== keyBefore) {
            const state = register?.about(keyBefore, eye);
            if (state?.is !== "here" || state.path !== info.path) return missing(looksLikeFile);
          }
        }
        return { path: info.path, text };
      } catch {
        return missing(looksLikeFile);
      }
    };

    const canSeeFolder = eye.by.agent
      ? { list: (folder: string) => sharedFolder(register, eye, folder), get: seesFolder }
      : undefined;
    return { readNote, canSeeFolder };
  }

  const diagHost = optionalHost(context) as DiagnosticDiagramHost | null;
  const stopDiagnostics = diagHost?.watchDiagnostics?.(entry => {
    const next = healthDiagnostic(entry);
    if (next) context.emit(diagnostic, next);
  });
  if (stopDiagnostics) context.defer(stopDiagnostics);

  return {
    operations: {
      async checkDiagrams({ target }, eye) {
        await registers.ready;
        const register = registers.now;
        const { readNote, canSeeFolder } = readerFor(eye, register);
        const host = optionalHost(context);
        return host ? host.check(target, readNote, canSeeFolder) : fallback.check(target, { readNote });
      },
      redrawDiagrams: {
        async run({ all }) {
          const host = optionalHost(context);
          if (!host) throw new Refusal("off", { en: "Diagram redrawing is not available on this device.", zh: "这台设备不支持重绘示意图。" });
          host.redrawAll(Boolean(all));
          return { ok: true };
        },
      },
    },
    gives: {
      "diagram.redraw-open": (_, show) => show([{
        kind: "row", id: redrawDiagrams.id, name: redrawDiagrams.name, what: redrawDiagrams.what,
        control: { words: { zh: "重绘", en: "Redraw" }, act: { by: redrawDiagrams, input: { all: true } } },
      }]),
      "diagram.heatmap-fence": (text, screen, stay) => { optionalHost(context)?.applySettings(readSettings(stay)); optionalHost(context)?.mountHeatmap(screen.el, text, screen.signal); },
      "diagram.folders-fence": (text, screen, stay) => {
        const host = optionalHost(context);
        host?.applySettings(readSettings(stay));
        host?.mountFolderMap(screen.el, text, screen.signal, path => sharedFolder(registers.now, stay, path));
      },
    },
  };
});
