import type { ExportNoteRef } from "../../platform/export-adapter.ts";
import { Advanced, AlertBar, asWritten, counted, Disclosure, FailedState, fill, h, LoadingState, Native, openDialog, PlainField, Segmented, sentence, Switch, type Child, type Life, type Words } from "../../ui/index.ts";
import type { ExportModule } from "./module.ts";
import { more, paper } from "./options.ts";
import { ExportSession, type Format } from "./session.ts";
import { drawSheet } from "./sheet.ts";
import { isCjkLanguage } from "./word/themes.ts";

const words = {
  title: ["导出“{title}”", "Export {title}"],
  save: ["导出", "Export"],
  format: ["格式", "Format"],
  several: ["多篇笔记", "Several notes"],
  merge: ["合并为一个文件", "One file"],
  separate: ["每篇笔记一个文件", "One file for each note"],
  pages: ["页面", "Pages"],
  all: ["全部页面", "All pages"],
  some: ["部分页面", "Some pages"],
  range: ["哪些页面", "Which pages"],
  how: ["例如 2-5, 8。也可以单击预览中的一页作为开头，按住 Shift 单击另一页作为结尾。", "Such as 2-5, 8. Or click a page of the preview to start there, and Shift-click another to end there."],
  open: ["保存后打开", "Open when saved"],
  holds: ["边距、内容、分页、页眉页脚、字体和链接", "margins, content, page breaks, header and footer, fonts and links"], groups: ["不常用的选择", "Choices that are rarely needed"],
  links: ["这份 PDF 会包含仓库的名称和所链接笔记的路径。", "The PDF will hold the name of the vault and the paths of the linked notes."],
  plain: ["仅保留文字", "Text only"],
  drawing: ["正在排版…", "Laying out the pages…"],
  reading: ["正在读取笔记…", "Reading the notes…"],
  noLook: ["预览没有生成：{why}", "The preview could not be made: {why}"],
  again: ["重试", "Try again"],
  facts: ["{pages}，每页 {width} × {height} 毫米，{size}。", "{pages} of {width} × {height} mm, {size}."],
  chosen: ["导出第 {range} 页，共 {count} 页。", "Exports {range}: {pages}."],
  word: ["{file}，{language}。", "{file}, in {language}."],
  holding: ["{file}，{language}，含{things}。", "{file}, in {language}, with {things}."],
  chinese: ["中文", "Chinese"],
  english: ["英文", "English"],
  changes: ["Word 中有 {count} 项不同", "{things} in Word"],
  same: ["内容都会写进 Word，没有省略。", "Everything goes into Word; nothing is left out."],
  goesOn: ["后面的内容这里不再显示，导出的文件是完整的。", "The rest is not shown here; the file will hold all of it."],
  vault: ["这台设备可以导出 Word，文件会保存在这个仓库里；PDF 要在电脑上的 Obsidian 中导出。", "This device can export to Word, and the file will be saved in this vault. For a PDF, use Obsidian on a computer."],
} satisfies Record<string, Words>;

const LOOK = "orbit-export-look";
const NAMES = [["headings", "个标题", "heading", "headings"], ["tables", "个表格", "table", "tables"], ["formulas", "个公式", "formula", "formulas"], ["pictures", "张图片", "picture", "pictures"], ["footnotes", "条脚注", "footnote", "footnotes"]] as const;
const sizeOf = (bytes: number) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const pagesOf = (count: number) => counted(count, "页", "page", "pages");
const place = (key: string, fill: (element: HTMLElement, life: Life) => void) => h(Native, { key, mount: (element, life) => { element.classList.add(LOOK); fill(element, life); } });

function facts(session: ExportSession): Words | null {
  if (session.isWord) {
    const { found: { doc, stats } } = session.look.value!, things = NAMES.flatMap(([key, zh, one, many]) => stats[key] ? [counted(stats[key], zh, one, many)] : []);
    const said = { file: `${doc.meta.title ?? session.title}.docx`, language: isCjkLanguage(doc.meta.language) ? words.chinese : words.english };
    return things.length ? fill(words.holding, { ...said, things: [things.map(([zh]) => zh).join("、"), things.map(([, en]) => en).join(", ")] }) : fill(words.word, said);
  }
  const { info: { pages, widthMm, heightMm }, bytes } = session.printed.value!, { ok, ranges, text, count } = session.chosen.value;
  const all = fill(words.facts, { pages: pagesOf(pages), width: Math.round(widthMm), height: Math.round(heightMm), size: sizeOf(bytes.length) }), some = fill(words.chosen, { range: text, count, pages: pagesOf(count) });
  return ok && ranges.length ? [all[0] + some[0], `${all[1]} ${some[1]}`] : all;
}

function preview(session: ExportSession): Child {
  const { isWord } = session, why = session.failed.value, doing = session.doing.value, ready = isWord ? session.look.value : session.printed.value;
  const waits = doing ?? (session.drawing.value || !ready ? isWord ? words.reading : words.drawing : null);
  const now = session.options.now.value, look = session.look.value;
  return [
    !isWord && now.internalLinks === "obsidian" && session.vaultLinks.value > 0 && h(AlertBar, { key: "links", text: words.links, exits: [{ label: words.plain, onPress: () => { session.options.text("internalLinks").value = "plain"; } }] }),
    why ? h(FailedState, { key: "failed", cause: fill(words.noLook, { why }), retry: { label: words.again, onPress: () => { session.draw(); } } })
      : waits ? h(LoadingState, { key: "waits", kind: "inline", label: waits, delay: 0, deadline: 0 }) : sentence(facts(session)!, {}, "side"),
    !isWord ? place("pdf", (element, life) => { session.show(element, life); })
      : !look ? place("blank", () => {})
      : place("word", (element, life) => { session.whole.value = drawSheet(element, life, look.found.doc, look.theme, look.formula); }),
    isWord && look && !session.whole.value && sentence(words.goesOn, {}, "side"),
  ];
}

function leftOut(session: ExportSession): Child {
  const look = session.look.value;
  if (!look) return null;
  const { omissions } = look.found, { length: count } = omissions;
  if (!count) return sentence(words.same, {}, "side");
  const says = fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") });
  return h(Disclosure, { key: "changes", label: says, place: "export.changes", folds: [{ id: "changes", says, waits: true, draw: () => omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side")) }] });
}

function choices(session: ExportSession, module: ExportModule): Child {
  const { options, isWord, separate } = session;
  return [
    module.canPrint && h(Segmented, { key: "format", label: words.format, value: session.format, options: [{ id: "pdf", label: asWritten("PDF") }, { id: "docx", label: asWritten("Word") }] }),
    session.files.length > 1 && h(Segmented, { key: "several", label: words.several, along: "column", value: options.text("multiMode"), options: [{ id: "merge", label: words.merge }, { id: "separate", label: words.separate }] }),
    !isWord && options.draw(paper, separate ? [] : [{ id: "pages", name: words.pages, change: { options: [{ id: "all", label: words.all }, { id: "some", label: words.some }], value: session.pages } }]),
    !isWord && !separate && session.pages.value === "some" && h(PlainField, { key: "range", label: words.range, value: session.range, note: words.how, placeholder: asWritten("2-5, 8"), problem: session.refuse() ?? undefined }),
    module.wordAdapter.isMobile ? sentence(words.vault, {}, "side") : h(Switch, { key: "open", label: words.open, on: options.flag("openAfterExport") }),
    isWord ? leftOut(session) : h(Advanced, { key: "more", holds: words.holds, changed: options.changed.value, onReset: () => { options.reset(); }, place: "export" },
      h(Disclosure, { label: words.groups, place: "export.groups", folds: more.map(group => ({ id: group.id, says: group.title, draw: () => options.draw(group) })) })),
  ];
}

/** The window of one export. The same notes are never open twice. */
export function openSession(module: ExportModule, files: readonly ExportNoteRef[], title: string, format: Format): void {
  const { here, host } = module.ui, life = host.life.child(), session = new ExportSession(module, life, files, title, format);
  const layer = openDialog(here, host.life, {
    key: `export:${files.map(({ path }) => path).join("\n")}`, title: fill(words.title, { title }), start: {}, width: "large",
    draw: () => [preview(session), choices(session, module)],
    save: { label: words.save, run: () => session.save(), refuse: () => session.refuse(), stops: true },
    onClose: () => { life.end(); if (layer) module.dialogs.delete(layer); },
  });
  if (layer) module.dialogs.add(layer); else life.end();
}
