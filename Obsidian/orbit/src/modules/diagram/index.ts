import { diagramFitWidth, diagramFolderSections, diagramFullSizeButton, diagramHost, diagramModule, diagramOrbitTheme, type DiagramFolderSections, type DiagramHost, type DiagramNoteRead, type DiagramSettings } from "../../contracts/diagram.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { saveAs, surroundingsChanged } from "../../contracts/services.ts";
import { files, filesChanged, implement, Refusal, type Context, type Item, type Look, type Point } from "../../kernel/index.ts";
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
  const path = trimmed.replaceAll("\\", "/").replace(/^\.?\/+/, "").replace(/\/+$/, "").normalize("NFC");
  const parts = path.split("/");
  const invalid = !path || parts.some(part => !part || part === "." || part === ".." || part.includes("\0"));
  const looksLikeFile = singleLine && /\.(md|canvas)$/i.test(path);
  return { path, invalid, looksLikeFile, isKey: false };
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
  context.hear(filesChanged, ({ files: changed, moved }) => {
    if (moved.some(item => item.folder) || changed.some(item => item.is === "created" || item.is === "deleted")) {
      optionalHost(context)?.refreshFolderMaps?.();
    }
  });
  let stopSectionsWatch: (() => void) | null = null;
  let sectionGen = 0;
  context.defer(() => { stopSectionsWatch?.(); stopSectionsWatch = null; optionalHost(context)?.setFolderSections?.(null); });
  context.defer(context.items(diagramFolderSections, items => {
    const gen = ++sectionGen;
    stopSectionsWatch?.();
    stopSectionsWatch = null;
    const first = items[0];
    if (!first) { optionalHost(context)?.setFolderSections?.(null); return; }
    const apply = (provider: DiagramFolderSections) => {
      if (gen !== sectionGen || context.signal.aborted) return;
      optionalHost(context)?.setFolderSections?.(provider);
      stopSectionsWatch = provider.watch?.(() => { optionalHost(context)?.refreshFolderMaps?.(); }) ?? null;
    };
    if (first.code) apply(first.code);
    else void first.load().then(apply, () => {});
  }));
  const listed = <Data, Code>(point: Point<Data, Code>) => {
    let items: readonly Item<Data, Code>[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    context.defer(context.items(point, now => { items = now; resolve(); }));
    return async () => { await promise; return Promise.all(items.map(async item => ({ item, code: item.code ?? await item.load() }))); };
  };
  const registers = listed(fileRegister);
  const fallback = createDiagramChecker({});

  function readerFor(eye: Look, register: FileRegister | undefined) {
    const readersOf = (path: string) => register?.privacy(path, eye) ?? "unknown";
    const sees = (path: string) => readersOf(path) === "shared" || eye.readPrivate();
    const seesFolder = (path: string) => sees(`${path}/_`);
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
      ? { list: (folder: string) => readersOf(`${folder}/_`) === "shared", get: (folder: string) => seesFolder(folder) }
      : undefined;
    return { readNote, canSeeFolder };
  }

  return {
    operations: {
      async checkDiagrams({ target }, eye) {
        const register = (await registers())[0]?.code;
        const { readNote, canSeeFolder } = readerFor(eye, register);
        const host = optionalHost(context);
        return host ? host.check(target, readNote, canSeeFolder) : fallback.check(target, { readNote });
      },
      redrawDiagrams: {
        async run({ all }) {
          const host = optionalHost(context);
          if (!host) throw new Refusal("off", { en: "Diagram host is not available on this device.", zh: "当前设备不支持重绘示意图。" });
          host.redrawAll(Boolean(all));
          return { ok: true };
        },
      },
    },
    gives: {
      "diagram.heatmap-fence": (text, screen, stay) => { optionalHost(context)?.applySettings(readSettings(stay)); optionalHost(context)?.mountHeatmap(screen.el, text, screen.signal); },
      "diagram.folders-fence": (text, screen, stay) => { optionalHost(context)?.applySettings(readSettings(stay)); optionalHost(context)?.mountFolderMap(screen.el, text, screen.signal); },
    },
  };
});
