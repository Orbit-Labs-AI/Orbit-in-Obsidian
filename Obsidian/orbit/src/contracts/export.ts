import { collection, command, contract, flag, give, json, list, maybe, one, operation, service, setting, shape, text, way, writes, type Json } from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";

const cssLimit = 20_000;

export const replaceBuiltinPdf = setting({
  id: "export.replace-builtin-pdf",
  feature: "export.pdf-replace",
  type: flag(),
  normal: true,
  for: "device",
  level: "main",
  agent: "may",
  when: { device: "computer" },
  name: { zh: "替换自带 PDF 导出", en: "Replace built-in PDF export" },
  what: { zh: "让这台设备上的“导出为 PDF”命令打开 Orbit 的导出弹窗，以支持纸张版式、字体、页眉页脚与书签设置。停用后恢复使用 Obsidian 自带的 PDF 导出。", en: "Routes “Export to PDF” on this device to Orbit's export dialog, adding layout, font, header, footer, and bookmark options. Disable to use Obsidian's built-in PDF export instead." },
  words: [
    { zh: "导出 PDF 打印 排版 替换 菜单", en: "export pdf print replace builtin menu" },
    { zh: "导出 PDF 还是旧的样式 想用回自带导出", en: "pdf export uses obsidian default instead of orbit" },
  ],
  replaces: [{ key: "personal/orbit-pdf/setting/replaceBuiltin", read: (old: Json) => typeof old === "boolean" ? old : undefined }],
  at: "writing/everyday",
  order: 40,
  says: {
    on: { zh: "在这台设备上，“导出为 PDF”打开 {Orbit 的导出}。", en: "On this device, “Export to PDF” opens {Orbit's export}." },
    off: { zh: "在这台设备上，“导出为 PDF”打开 {Obsidian 自带的导出}。", en: "On this device, “Export to PDF” opens {Obsidian's own export}." },
  },
});

export const pdfCustomCss = setting({
  id: "export.pdf-custom-css",
  feature: "export.pdf-css",
  type: { ...text(cssLimit), multiline: true, placeholder: { zh: "仅作用于导出的 PDF，不影响界面", en: "Applies only to exported PDFs, never to the app" } },
  normal: "",
  for: "person",
  level: "advanced",
  agent: "may",
  when: { device: "computer" },
  name: { zh: "PDF 导出附加样式", en: "Extra CSS for PDF export" },
  what: { zh: "添加仅在导出 PDF 时生效的自定义 CSS 规则，加载顺序位于 Orbit 默认打印样式之后。不影响 Obsidian 编辑器内的界面或笔记显示。", en: "Custom CSS rules applied after Orbit's built-in print styles when exporting PDFs. Affects exported files only and never alters Obsidian's interface." },
  words: [
    { zh: "CSS 样式 PDF 自定义 排版 字体 打印样式", en: "css custom style pdf print typography stylesheet" },
    { zh: "怎么改导出 PDF 的字体和间距", en: "customize exported pdf styling" },
  ],
  replaces: [{ key: "personal/orbit-pdf/setting/customCss", read: (old: Json) => typeof old === "string" ? old.slice(0, cssLimit) : undefined }],
  at: "writing/export",
  order: 10,
  says: {
    none: { zh: "导出的 PDF {不加自己写的 CSS}。", en: "Exported PDFs {use no CSS of your own}." },
    some: { zh: "导出的 PDF {加上你写的 CSS}。", en: "Exported PDFs {add the CSS you wrote}." },
  },
});

/** What the program lends to the export: its two adapters, made when the export starts. `runs` hears of the export that runs, for scripts. */
export interface ExportHost { open(): Promise<unknown>; runs(module: unknown): void }
export const exportHost = service<ExportHost>("export.host", { zh: "这里不能导出。", en: "Nothing can be exported here." });

export const noNotes = { zh: "没有可导出的笔记。", en: "There are no notes to export." };
export const openExport = operation({
  id: "export.open", feature: "export.pdf-dialog", does: "read", agent: "may",
  name: { zh: "导出这篇笔记", en: "Export this note" },
  what: { zh: "打开导出弹窗，选择格式、页面和纸张；这时还没有写入任何文件。", en: "Opens the export dialog to choose format, pages and paper; no file is written yet." },
  input: shape({
    path: maybe(text(4_000, { zh: "一篇笔记或一个文件夹", en: "A note or a folder" })),
    paths: maybe(list(text(4_000), 20_000, { zh: "多篇笔记或多个文件夹", en: "Several notes or folders" })),
    format: maybe(one({ pdf: { zh: "PDF", en: "PDF" }, docx: { zh: "Word 文档", en: "Word document" } }, { zh: "打开时选中的格式", en: "The format that is chosen at first" })),
    quick: maybe(flag({ zh: "不打开弹窗，按上次的选项导出 PDF", en: "Without the dialog: a PDF with the last options" })),
  }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-notes": noNotes },
  example: { input: { path: "Guide/Harbour.md", format: "pdf" } },
});

export const exportMemory = collection({
  id: "export.memory", feature: "export.pdf-replace", name: { zh: "上次的导出选项", en: "Options of the last export" }, place: "device", most: 1,
  key: { place: text(20) }, fields: { options: json(50_000, { zh: "上次的选项和文件夹", en: "The last options and folder" }) },
});
export const rememberExport = operation({
  id: "export.remember", feature: "export.pdf-replace", does: "write", silent: true, agent: "may",
  name: { zh: "记住导出选项", en: "Remember the export options" }, what: { zh: "在这台设备上记住上次的导出选项和文件夹。", en: "Remembers on this device the options and the folder of the last export." },
  input: shape({ options: json(50_000, { zh: "这次的选项和文件夹", en: "The options and the folder of this time" }) }),
  writes: [writes(exportMemory, { create: true, fields: ["options"] })],
});

const icon = "file-down", entry = { zh: "导出…", en: "Export…" }, computer = { device: "computer" } as const;
export const exportModule = contract({
  id: "export",
  fixed: true,
  name: { zh: "导出", en: "Export" },
  what: { zh: "把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。", en: "Turns a note into good-looking PDF, Word and Markdown, with live parts frozen." },
  settings: [pdfCustomCss, replaceBuiltinPdf],
  collections: [exportMemory],
  operations: { openExport, rememberExport },
  gives: [
    way("menu", openExport, { id: "export.file", name: entry, at: "file", only: ["note", "folder"], icon, group: "copy" }),
    way("menu", openExport, { id: "export.files", name: entry, at: "files", only: ["note", "folder"], icon, group: "copy" }),
    command(openExport, { icon, needs: "note", replaces: ["personal/orbit-pdf/command/export"] }),
    way("ribbon", openExport, { id: "export.ribbon", icon, needs: "note" }),
    command(openExport, { id: "export.run", name: { zh: "按上次的选项导出这篇笔记", en: "Export this note as last time" }, input: { quick: true }, icon, needs: "note", when: computer, replaces: ["personal/orbit-pdf/command/quick-export"] }),
    command(openExport, { id: "export.run-word", name: { zh: "将这篇笔记导出为 Word", en: "Export this note to Word" }, input: { format: "docx" }, icon, needs: "note" }),
    give(startsWithOrbit, { id: "export.start", feature: "export.pdf-replace", data: null }),
  ],
});
