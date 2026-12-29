import { contract, fence, flag, list, maybe, operation, orNull, point, service, setting, shape, text, whole, type Json, type Language, type Of, type Service } from "../kernel/index.ts";

export interface DiagramSettings { readonly orbitTheme: boolean; readonly fitWidth: boolean; readonly fullSizeButton: boolean }

export const diagramCheckEntry = shape({
  line: whole(0, 1_000_000, { zh: "块所在行号", en: "Line number of the block" }),
  ok: flag({ zh: "是否通过检查", en: "Whether the diagram is valid" }),
  type: maybe(text(80, { zh: "示意图类型", en: "Diagram type" })),
  error: maybe(text(2_000, { zh: "错误说明", en: "Error message" })),
  errorLine: maybe(whole(1, 1_000_000, { zh: "出错行号", en: "Line number of the error" })),
  errorColumn: maybe(whole(1, 1_000_000, { zh: "出错列号", en: "Column number of the error" })),
});
export type DiagramCheckEntry = Of<typeof diagramCheckEntry>;

export const diagramCheckReport = shape({
  path: orNull(text(1_100, { zh: "被检查笔记路径，直接传源码时为空", en: "Checked note path, or null for inline source" })),
  engine: text(40, { zh: "渲染引擎名称", en: "Diagram engine name" }),
  blocks: whole(0, 100_000, { zh: "检查的代码块数量", en: "Number of blocks checked" }),
  failed: whole(0, 100_000, { zh: "失败的代码块数量", en: "Number of failed blocks" }),
  results: list(diagramCheckEntry, 100_000, { zh: "逐块检查结果", en: "Per-block check results" }),
});
export type DiagramCheckReport = Of<typeof diagramCheckReport>;

export const DEFAULT_DIAGRAM_SETTINGS: DiagramSettings = Object.freeze({ orbitTheme: true, fitWidth: true, fullSizeButton: true });

export function sanitizeLegacyDiagramSettings(raw: unknown): DiagramSettings {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const pick = (a: string, b: string, fb: boolean) => (typeof rec?.[a] === "boolean" ? rec[a] : typeof rec?.[b] === "boolean" ? rec[b] : fb);
  return {
    orbitTheme: pick("orbitTheme", "theme", DEFAULT_DIAGRAM_SETTINGS.orbitTheme),
    fitWidth: pick("fitWidth", "fit", DEFAULT_DIAGRAM_SETTINGS.fitWidth),
    fullSizeButton: pick("fullSizeButton", "fullView", DEFAULT_DIAGRAM_SETTINGS.fullSizeButton),
  };
}

export type DiagramNoteRead = { readonly path: string; readonly text: string } | "folder" | "not-found" | null;

export interface DiagramFolderSections {
  paneFolders?(): { readonly upper?: readonly string[]; readonly middle?: readonly string[]; readonly agent?: readonly string[] } | null;
  sectionOf?(path: string): "human" | "agent" | null;
  kindOf?(path: string): string | null;
  watch?(listener: () => void): () => void;
}

export const diagramFolderSections = point<Record<string, never>, DiagramFolderSections>({
  id: "diagram.folder-sections",
  feature: "diagram.folders",
  name: { zh: "文件夹示意图分区来源", en: "Folder map section provider" },
});

export interface DiagramHost {
  applySettings(settings: DiagramSettings): void;
  followLanguage(language?: Language): boolean;
  setFolderSections?(sections: DiagramFolderSections | null): void;
  setFullViewHandler?(handler: ((svg: SVGSVGElement) => void) | null): void;
  setCopyFeedback?(handler: ((ok: boolean) => void) | null): void;
  copySvg?(svg: SVGSVGElement): Promise<boolean>;
  exportSvgPng?(svg: SVGSVGElement): Promise<Uint8Array | null>;
  refreshFolderMaps?(): void;
  redrawAll(all?: boolean): void;
  check(
    target: string,
    readNote: (path: string) => Promise<DiagramNoteRead>,
    canSeeFolder?: { readonly list: (path: string) => boolean; readonly get: (path: string) => boolean },
  ): Promise<DiagramCheckReport>;
  mountHeatmap(el: HTMLElement, source: string, signal: AbortSignal): void;
  mountFolderMap(el: HTMLElement, source: string, signal: AbortSignal): void;
}

export const diagramHost: Service<DiagramHost> = service<DiagramHost>("diagram.host", {
  en: "Diagram host is not available on this device.",
  zh: "当前设备不支持示意图宿主服务。",
});

const readBool = (old: Json) => (typeof old === "boolean" ? old : undefined);

export const diagramOrbitTheme = setting({
  id: "diagram.orbit-theme", feature: "diagram.theme", type: flag(), normal: true, for: "person", level: "advanced", agent: "may", at: "writing/diagrams", order: 10,
  name: { zh: "示意图使用 Orbit 主题", en: "Use Orbit theme for diagrams" },
  what: { zh: "为笔记中的 Mermaid 与 Orbit 示意图统一应用与当前界面协调的 Orbit 配色。停用后恢复各示意图自身的默认配色方案。", en: "Applies Orbit's theme-matched color palette to Mermaid and Orbit diagrams in notes. Disable to keep each diagram's default colors." },
  words: [
    { zh: "图表 流程图 配色 主题 Mermaid 样式", en: "diagram mermaid chart theme colors style" },
    { zh: "流程图颜色不好看 恢复默认样式", en: "diagram colors look wrong restore default mermaid" },
  ],
  replaces: [{ key: "team/orbit-diagrams/setting/theme", read: readBool }, { key: "personal/orbit-diagrams/setting/theme", read: readBool }],
  says: {
    on: { zh: "示意图使用 {Orbit 的配色}。", en: "Diagrams use {Orbit's colors}." },
    off: { zh: "示意图使用{自己的配色}。", en: "Diagrams use {their own colors}." },
  },
});

export const diagramFitWidth = setting({
  id: "diagram.fit-width", feature: "diagram.fit", type: flag(), normal: true, for: "person", level: "advanced", agent: "may", at: "writing/diagrams", order: 20,
  name: { zh: "示意图自动适应宽度", en: "Scale diagrams to fit width" },
  what: { zh: "将超出正文宽度的示意图自动缩放至正文栏宽以内，避免横向溢出。缩放后仍可通过全尺寸按钮放大查看细节。", en: "Automatically scales oversized diagrams down to fit the note text width. You can still inspect full details using the full-size view button." },
  words: [
    { zh: "适应空间 缩放 宽度 横向滚动 图表裁切", en: "fit space scale width diagram horizontal scroll" },
    { zh: "流程图右边被截断了", en: "diagram cut off on the right" },
  ],
  replaces: [{ key: "team/orbit-diagrams/setting/fit", read: readBool }, { key: "personal/orbit-diagrams/setting/fit", read: readBool }],
  says: {
    on: { zh: "太宽的示意图{缩小到正文宽度}。", en: "Diagrams that are too wide {shrink to the width of the text}." },
    off: { zh: "太宽的示意图{保持原大，横向滚动}。", en: "Diagrams that are too wide {keep their size and scroll sideways}." },
  },
});

export const diagramFullSizeButton = setting({
  id: "diagram.full-size-button", feature: "diagram.full-view", type: flag(), normal: true, for: "person", level: "advanced", agent: "may", at: "writing/diagrams", order: 30,
  name: { zh: "示意图全尺寸按钮", en: "Diagram full-size button" },
  what: { zh: "在每张示意图的右上角显示全尺寸查看按钮，点击后可在独立弹窗中自由缩放和平移示意图。停用后仅隐藏按钮，不影响示意图本身渲染。", en: "Displays a full-size button in the top-right corner of each diagram to open an interactive zoom-and-pan dialog. Disabling hides the button only." },
  words: [
    { zh: "全尺寸 放大 缩放 拖动 图表 按钮", en: "full size zoom pan modal diagram button" },
    { zh: "图表太小看不清怎么放大", en: "diagram too small cannot zoom" },
  ],
  replaces: [{ key: "team/orbit-diagrams/setting/fullView", read: readBool }, { key: "personal/orbit-diagrams/setting/fullView", read: readBool }],
  says: {
    on: { zh: "示意图的右上角{有}全尺寸按钮。", en: "Diagrams {have} a full-size button in the corner." },
    off: { zh: "示意图的右上角{没有}全尺寸按钮。", en: "Diagrams {don't have} a full-size button in the corner." },
  },
});

export const checkDiagrams = operation({
  id: "diagram.check", feature: "diagram.check", does: "read", agent: "may",
  name: { zh: "检查示意图语法", en: "Check diagram syntax" },
  what: { zh: "检查一篇笔记或一段源码里的 Mermaid、热力图与文件夹示意图能否绘制，并返回出错的行与列。", en: "Check whether Mermaid diagrams, heatmaps and folder maps in a note or text can be drawn, reporting error line and column numbers." },
  input: shape({ target: text(1_000_000, { zh: "笔记路径或示意图源码", en: "Note path or diagram source text" }) }),
  output: diagramCheckReport,
  example: { input: { target: "flowchart LR\n  A --> B" } },
});

export const redrawDiagrams = operation({
  id: "diagram.redraw", feature: "diagram.settings", does: "reach", agent: "may",
  name: { zh: "重绘所有示意图", en: "Redraw diagrams" },
  what: { zh: "按当前主题与设置重新绘制所有打开的示意图。", en: "Redraw every open diagram using the active theme and settings." },
  input: shape({ all: maybe(flag({ zh: "同时接管尚未包装的示意图", en: "Also claim diagrams not yet wrapped" })) }),
  output: shape({ ok: flag({ zh: "是否已触发重绘", en: "Whether redraw was triggered" }) }),
  says: (_input, lang) => lang === "zh" ? "重绘所有打开的示意图" : "Redraw all open diagrams",
  example: { input: {} },
});

export const heatmapFence = fence({
  id: "diagram.heatmap-fence", feature: "diagram.heatmap", fence: "heatmap", icon: "grid-2x2",
  name: { zh: "热力图", en: "Heatmap" },
  replaces: ["team/orbit-diagrams/fence/heatmap", "personal/orbit-diagrams/fence/heatmap"],
});

export const foldersFence = fence({
  id: "diagram.folders-fence", feature: "diagram.folders", fence: "orbit-folders", icon: "folder-tree",
  name: { zh: "文件夹示意图", en: "Folder map" },
  replaces: ["personal/orbit-diagrams/fence/orbit-folders"],
});

export const retired = [
  { key: "team/orbit-diagrams/command/redraw", why: "Diagrams redraw automatically on theme and setting changes; diagram.redraw stays available as an operation." },
  { key: "personal/orbit-diagrams/command/redraw", why: "Diagrams redraw automatically on theme and setting changes; diagram.redraw stays available as an operation." },
  { key: "team/orbit-diagrams/setting/language", why: "All modules share Orbit's single language setting." },
  { key: "team/orbit-diagrams/view/settings:orbit-diagrams", why: "Diagrams settings live in Settings under Writing and export -> Advanced." },
  { key: "personal/orbit-diagrams/view/settings:orbit-diagrams", why: "Diagrams settings live in Settings under Writing and export -> Advanced." },
  { key: "team/orbit-diagrams/event/orbit-split-view:changed", why: "Folder maps follow vault folder and Split View updates through the host adapter." },
  { key: "team/orbit-diagrams/fence/mermaid", why: "Obsidian 1.15+ draws mermaid blocks with Pele; Orbit wraps Pele without registering a mermaid code block processor." },
  { key: "personal/orbit-diagrams/fence/mermaid", why: "Obsidian 1.15+ draws mermaid blocks with Pele; Orbit wraps Pele without registering a mermaid code block processor." },
] as const;

export const diagramModule = contract({
  id: "diagram",
  name: { zh: "示意图", en: "Diagrams" },
  what: { zh: "用工作空间的配色绘制 Mermaid 图、热力图与文件夹示意图，并检查写法。", en: "Draws Mermaid diagrams in the workspace's colors, heatmaps and folder maps, and checks syntax." },
  settings: [diagramFitWidth, diagramFullSizeButton, diagramOrbitTheme],
  operations: { checkDiagrams, redrawDiagrams },
  points: [diagramFolderSections],
  gives: [foldersFence, heatmapFence],
  skill: {
    zh: "写热力图、文件夹示意图或检查笔记中的 Mermaid 示意图语法时，使用 diagram.check。",
    en: "Use diagram.check to verify Mermaid, heatmap and folder map blocks in a note or inline source.",
  },
});
