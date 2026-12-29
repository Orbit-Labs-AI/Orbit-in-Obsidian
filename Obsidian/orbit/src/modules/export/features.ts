import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"export.pdf-batch","zh":"批量导出多篇笔记为 PDF","en":"Batch export notes to PDF","what":"Export a folder or multiple selected notes into one combined PDF or one PDF per note using safe file names."},
  {"id":"export.pdf-css","zh":"导出文件的附加 CSS 样式","en":"Custom CSS for exported PDFs","what":"Append custom CSS after all other styles and optionally include print styles, affecting only exported files and never the app.","level":"advanced"},
  {"id":"export.pdf-dialog","zh":"带实时预览的 PDF 导出弹窗","en":"PDF export dialog with live preview","what":"Show real rendered pages in the export dialog as options change, with page ranges entered by typing or clicking."},
  {"id":"export.pdf-engine","zh":"按屏幕样式打印 PDF","en":"Print PDFs with live Obsidian styling","what":"Render the note with Obsidian and the active theme in a hidden window, waiting for math, embeds and images before Chromium prints it."},
  {"id":"export.pdf-fonts","zh":"保留中日韩可选中文字与字体","en":"Selectable CJK text and export fonts","what":"Preserve selectable Chinese, Japanese and Korean text in exported PDFs and let people choose body font, CJK font and font size."},
  {"id":"export.pdf-header","zh":"PDF 页眉与页脚","en":"PDF headers and footers","what":"Configure left, center and right header and footer slots with title, date, page numbers or custom text and their font size."},
  {"id":"export.pdf-links","zh":"PDF 书签与内部链接","en":"PDF bookmarks and internal links","what":"Turn headings into PDF bookmarks, keep heading and footnote jumps working inside the file, choose Obsidian links or plain text for note links, and warn before writing when vault name and paths will be embedded."},
  {"id":"export.pdf-paper","zh":"PDF 纸张、版式与分页","en":"PDF paper size, layout and page breaks","what":"Choose from seven paper presets, custom dimensions or one long page, plus orientation, margins, scale, theme, background, title, expanded callouts, wrapped code, heading breaks and wide-table shrinking."},
  {"id":"export.pdf-properties","zh":"在 PDF 中输出笔记属性","en":"Include note properties in PDF","what":"Optionally print note properties as shown in Obsidian, including icons, colored tags and working links."},
  {"id":"export.pdf-quick","zh":"沿用上次选项快速导出与脚本调用","en":"Quick PDF export and script API","what":"Export immediately with the last saved options while only asking where to save, optionally open the file afterward, and expose exportFile() to scripts."},
  {"id":"export.pdf-replace","zh":"替换自带 PDF 导出并记住上次选项","en":"Replace built-in PDF export and remember options","what":"Route Obsidian's PDF export command and file, folder, multi-file and ribbon entries to Orbit's dialog when enabled (leaving its own entry when off), and remember all 31 dialog options and last save folder on this device."},
  {"id":"export.redact","zh":"发布前脱敏并列出移除内容","en":"Redact private content before publishing","what":"Strip Orbit properties, comments, vault links, local addresses and link-card marks before a note leaves the vault, and show a list of everything removed."},
] as const satisfies readonly Feature<"export">[];
