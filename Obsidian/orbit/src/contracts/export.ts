import { contract, flag, setting, text, type Json } from "../kernel/index.ts";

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
  what: { zh: "Orbit 的导出可以选择版式、字体、页眉和页脚。", en: "Orbit's export offers layout, fonts, headers and footers." },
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
  what: { zh: "排在 Orbit 自己的样式之后，只影响导出的文件。", en: "It comes after Orbit's own styles and touches only the exported file." },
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

export const exportModule = contract({
  id: "export",
  fixed: true,
  name: { zh: "导出", en: "Export" },
  what: { zh: "把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。", en: "Turns a note into good-looking PDF, Word and Markdown, with live parts frozen." },
  settings: [pdfCustomCss, replaceBuiltinPdf],
});
