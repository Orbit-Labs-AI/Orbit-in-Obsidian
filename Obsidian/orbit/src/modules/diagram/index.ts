import { diagramFitWidth, diagramFullSizeButton, diagramHost, diagramModule, diagramOrbitTheme, type DiagramHost, type DiagramSettings } from "../../contracts/diagram.ts";
import { surroundingsChanged } from "../../contracts/services.ts";
import { files, implement, Refusal, type Context } from "../../kernel/index.ts";
import { createDiagramChecker } from "../../shared/diagram/check.ts";

const optionalHost = (context: Context): DiagramHost | null => { try { return context.use(diagramHost); } catch { return null; } };
const readSettings = (eye: { setting<T>(of: { readonly normal: T }): T }): DiagramSettings => ({
  orbitTheme: eye.setting(diagramOrbitTheme),
  fitWidth: eye.setting(diagramFitWidth),
  fullSizeButton: eye.setting(diagramFullSizeButton),
});

export default implement(diagramModule, context => {
  context.hear(surroundingsChanged, () => { optionalHost(context)?.followLanguage(); });
  const fallback = createDiagramChecker({
    readNote: async path => {
      try {
        const fs = context.use(files), info = fs.get(path);
        if (info?.folder) return "folder";
        if (info) return { path: info.path, text: await fs.read(info.path) };
        return !path.includes("\n") && /\.(md|canvas)$/i.test(path.trim()) ? "not-found" : null;
      } catch { return null; }
    },
  });
  return {
    operations: {
      async checkDiagrams({ target }) {
        const host = optionalHost(context);
        return host ? host.check(target) : fallback.check(target);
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
