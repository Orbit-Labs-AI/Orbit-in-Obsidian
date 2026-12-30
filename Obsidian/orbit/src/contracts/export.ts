import { collection, command, contract, files, flag, give, json, list, maybe, one, operation, point, service, setting, shape, text, way, writes, type Json, type Words } from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";
import { registeredFiles } from "./document.ts";
import { clipboard } from "./services.ts";
import { noteLinks } from "./lifecycle.ts";

const cssLimit = 20_000;

export const replaceBuiltinPdf = setting({
  id: "export.replace-builtin-pdf",
  feature: "export.pdf-replace",
  type: flag(),
  normal: true,
  for: "device",
  level: "main",
  agent: "may",
  name: { zh: "Orbit 的 PDF 导出", en: "Replace built-in PDF export" },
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
export interface ExportHost { open(checkCreation: (path: string) => void): Promise<unknown>; runs(module: unknown): void }
export const exportHost = service<ExportHost>("export.host", { zh: "这里不能导出。", en: "Nothing can be exported here." });

export const noNotes = { zh: "没有可导出的笔记。", en: "There are no notes to export." };
export const openExport = operation({
  id: "export.open", feature: "export.pdf-dialog", does: "read", agent: "may",
  name: { zh: "导出这篇笔记", en: "Export this note" },
  what: { zh: "打开导出弹窗，选择格式、页面和纸张；这时还没有写入任何文件。", en: "Opens the export dialog to choose format, pages and paper; no file is written yet." },
  input: shape({
    path: maybe(text(4_000, { zh: "一篇笔记或一个文件夹", en: "A note or a folder" })),
    paths: maybe(list(text(4_000), 20_000, { zh: "多篇笔记或多个文件夹", en: "Several notes or folders" })),
    format: maybe(one({ pdf: { zh: "PDF", en: "PDF" }, docx: { zh: "Word 文档", en: "Word document" }, md: { zh: "Markdown", en: "Markdown" } }, { zh: "打开时选中的格式", en: "The format that is chosen at first" })),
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

/** For whom the Markdown is written. */
export const markdownReaders = {
  github: { zh: "GitHub 和同类程序", en: "GitHub and the like" },
  plain: { zh: "其他编辑器或邮件", en: "Any other editor, or a mail" },
} as const satisfies Readonly<Record<string, Words>>;
export type MarkdownReader = keyof typeof markdownReaders;

const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };
export const getMarkdown = operation({
  id: "export.get-markdown", feature: "export.markdown", does: "read", agent: "may", uses: [files, noteLinks],
  name: { zh: "取得可交给别人的 Markdown", en: "Get Markdown for others" },
  what: {
    zh: "把一篇笔记或其中一部分写成在 GitHub、其他编辑器或邮件里也好读的 Markdown，并列出哪些内容没有带上、哪些会一起带走。不写入文件，也不发送。",
    en: "Writes a note, or a part of it, as Markdown that reads well on GitHub, in another editor or in a mail, and lists what was left out and what goes along. It writes no file and sends nothing.",
  },
  input: shape({
    file: text(1_100, { zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" }),
    at: maybe(text(2_000, { zh: "只要这个块或章节，照抄 docmodel.get 或 docmodel.get-outline 给出的位置", en: "Only this block or section, as docmodel.get or docmodel.get-outline named it" })),
    reader: maybe(one(markdownReaders, { zh: "给谁看；不写就是 GitHub 和同类程序", en: "For whom; left out, GitHub and the like" })),
    properties: maybe(list(text(200), 200, { zh: "要带上的笔记属性；不写就都不带", en: "Properties of the note that go along; left out, none" })),
  }),
  output: shape({
    text: text(5_000_000, { zh: "可以交给别人的 Markdown", en: "The Markdown for others" }),
    stays: list(shape({
      kind: text(40, { zh: "哪一类内容", en: "Which kind" }),
      says: text(300, { zh: "这一类叫什么", en: "What this kind is called" }),
      what: list(text(1_000), 5_000, { zh: "各是什么；只能告诉本人", en: "Each of them; for the person's eyes only" }),
    }), 40, { zh: "没有带上的内容", en: "What was left out" }),
    files: list(shape({
      path: text(1_100, { zh: "仓库里的文件", en: "The file in the vault" }),
      to: text(1_100, { zh: "它在 Markdown 旁边的位置", en: "Where it lies beside the Markdown" }),
    }), 5_000, { zh: "要一起交出去的图片和附件", en: "Pictures and files that have to go along" }),
    notes: list(text(1_100), 5_000, { zh: "文字被一起带上的其他笔记", en: "Other notes whose words are in it" }),
    addresses: list(text(4_000), 10_000, { zh: "文中出现的网址", en: "Web addresses that stand in it" }),
  }),
  refuses: { gone: { zh: "笔记中已没有这个位置。", en: "The place is no longer in the note." }, "no-note": noNote,
    unsafe: { zh: "无法确认导出内容可以分享，已停止导出。", en: "Orbit could not verify what would leave the vault. Nothing was exported." },
  },
  example: { input: { file: "Guide/Harbour.md", reader: "github" } },
});

export const copyMarkdown = operation({
  id: "export.copy-markdown", feature: "export.markdown-copy", does: "reach", agent: "never", uses: [clipboard, files, noteLinks],
  name: { zh: "复制为 Markdown", en: "Copy as Markdown" },
  what: { zh: "把选中的文字或整篇笔记复制成可以贴到邮件、聊天或 GitHub 里的 Markdown，不带私有内容。", en: "Copies the selected words, or the whole note, as Markdown for a mail, a chat or GitHub, without what is private." },
  input: shape({ path: text(1_100, { zh: "哪篇笔记", en: "Which note" }) }),
  output: shape({
    copied: one({ note: { zh: "整篇笔记", en: "The whole note" }, selection: { zh: "选中的文字", en: "The selected words" } }),
    left: list(text(40), 40, { zh: "哪几类内容没有带上", en: "Which kinds were left out" }),
  }),
  says: ({ path }, language) => language === "zh" ? `把“${path}”复制为 Markdown` : `Copy "${path}" as Markdown`,
  refuses: getMarkdown.refuses,
  example: { input: { path: "Guide/Harbour.md" } },
});

const icon = "file-down", entry = { zh: "导出…", en: "Export…" }, computer = { device: "computer" } as const;
/** What the way to Markdown adds to the module. The piece that brings the code puts them into `exportModule`, in the order of the IDs. */
export const markdownOperations = { copyMarkdown, getMarkdown };
export const markdownWays = [
  command(copyMarkdown, { icon: "clipboard-copy", needs: "note" }),
  way("menu", copyMarkdown, { id: "export.copy-markdown-editor", at: "editor", icon: "clipboard-copy", group: "copy", menuGroup: 5, menuOrder: 10 }),
  way("menu", copyMarkdown, { id: "export.copy-markdown-file", at: "file", only: ["note"], icon: "clipboard-copy", group: "copy", menuGroup: 5, menuOrder: 10 }),
  command(openExport, { id: "export.run-markdown", name: { zh: "将这篇笔记导出为 Markdown", en: "Export this note to Markdown" }, input: { format: "md" }, icon, needs: "note" }),
] as const;
export type ExportNotes = (path: string, text: string) => string | Promise<string>;
export const exportNotes = point<null, ExportNotes>({
  id: "export.notes", feature: "export.pdf-dialog", name: { zh: "导出前排版笔记", en: "Prepare notes for print" },
});
export const exportModule = contract({
  points: [exportNotes],
  id: "export",
  fixed: true,
  name: { zh: "导出", en: "Export" },
  what: { zh: "把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。", en: "Turns a note into good-looking PDF, Word and Markdown, with live parts frozen." },
  settings: [pdfCustomCss, replaceBuiltinPdf],
  collections: [exportMemory],
  reads: [registeredFiles],
  operations: { ...markdownOperations, openExport, rememberExport },
  gives: [
    markdownWays[0],
    markdownWays[1],
    markdownWays[2],
    way("menu", openExport, { id: "export.file", name: entry, at: "file", only: ["note", "folder"], icon, group: "copy", direct: true, menuOrder: 40 }),
    way("menu", openExport, { id: "export.files", name: entry, at: "files", only: ["note", "folder"], icon, group: "copy", direct: true, menuOrder: 40 }),
    command(openExport, { icon, needs: "note", replaces: ["personal/orbit-pdf/command/export"] }),
    command(openExport, { id: "export.run", name: { zh: "按上次的选项导出这篇笔记", en: "Export this note as last time" }, input: { quick: true }, icon, needs: "note", when: computer, replaces: ["personal/orbit-pdf/command/quick-export"] }),
    markdownWays[3],
    command(openExport, { id: "export.run-word", name: { zh: "将这篇笔记导出为 Word", en: "Export this note to Word" }, input: { format: "docx" }, icon, needs: "note" }),
    give(startsWithOrbit, { id: "export.start", feature: "export.pdf-replace", data: null }),
  ],
});
