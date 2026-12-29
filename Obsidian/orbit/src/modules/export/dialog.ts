import type { ExportNoteRef } from "../../platform/export-adapter.ts";
import { asWritten, counted, Disclosure, EditableWord, FailedState, fill, h, LoadingState, Native, openDialog, PlainField, Segmented, sentence, type Change, type Child, type Fold, type Life, type Place, type Words } from "../../ui/index.ts";
import type { ExportModule } from "./module.ts";
import { MOBILE_PAPER_CHOICES, moreFor, PAPER_CHOICES, saving } from "./options.ts";
import { MAX_PAGE_MM } from "./pdf/settings.ts";
import { ExportSession, type Format } from "./session.ts";
import { drawSheet } from "./sheet.ts";

const words = {
  title: ["导出“{title}”", "Export {title}"],
  save: ["导出", "Export"],
  format: ["格式", "Format"],
  several: ["多篇笔记", "Several notes"],
  merge: ["合并为一个文件", "One file"],
  separate: ["每篇笔记一个文件", "One file for each note"],
  paper: ["纸张", "Paper"],
  size: ["纸张大小", "Paper size"],
  width: ["宽度", "Width"],
  height: ["高度", "Height"],
  mm: ["毫米", "mm"],
  dims: ["{width} × {height} 毫米", "{width} × {height} mm"],
  wide: ["宽 {width} 毫米", "{width} mm wide"],
  orientation: ["方向", "Orientation"],
  portrait: ["纵向", "Portrait"],
  landscape: ["横向", "Landscape"],
  pages: ["页面", "Pages"],
  all: ["全部页面", "All pages"],
  allOf: ["全部 {pages}", "All {pages}"],
  some: ["部分页面", "Some pages"],
  someOf: ["第 {range} 页", "Pages {range}"],
  range: ["哪些页面", "Which pages"],
  how: ["例如 2-5, 8。也可以在预览中按一页下面的页码，去掉或加回这一页。", "Such as 2-5, 8. Or press the number below a page of the preview to leave it out or take it back."],
  sheets: ["写入文件的页面，按回车放大", "Pages that go into the file; Enter shows one larger"],
  changed: ["改过 {count} 项，可以{reset}。", "{count} of these have been changed; {reset}."],
  reset: ["恢复默认", "Reset them"],
  resets: ["改过的选项", "Changed choices"],
  links: ["链接会带上仓库名称和笔记路径，可以改为{plain}。", "Links carry the name of the vault and the paths of notes; you can keep the {plain}."],
  linksName: ["指向其他笔记的链接", "Links to other notes"],
  plain: ["仅保留文字", "text only"],
  rare: ["不常用的选择", "Choices that are rarely needed"],
  changes: ["Word 中有 {count} 处不同", "{things} in Word"],
  goesOn: ["后面的内容这里不再显示，导出的文件是完整的。", "The rest is not shown here; the file will hold all of it."],
  vault: ["Word 文件会保存在这个仓库里。移动端 PDF 导出需要 Obsidian 1.16 及以上版本。", "The Word file will be saved in this vault. PDF export on mobile requires Obsidian 1.16 or newer."],
  vaultCanPdf: ["Word 文件会保存在这个仓库里。", "The Word file will be saved in this vault."],
  pdfMobileLimit: ["移动端通过 Obsidian 原生 PDF 导出，暂不支持书签、页码范围、页眉页脚、自定义纸张或多篇批量导出。", "Mobile uses Obsidian's native PDF export, which does not support bookmarks, page ranges, headers and footers, custom paper sizes, or batch export."],
  pdfMobileSingle: ["移动端原生 PDF 每次仅支持导出单篇笔记；如需合并多篇笔记，请改选 Word 文档。", "Mobile native PDF exports one note at a time; switch to Word to export several notes together."],
  drawing: ["正在排版…", "Laying out the pages…"],
  reading: ["正在读取笔记…", "Reading the notes…"],
  noLook: ["预览没有生成：{why}", "The preview could not be made: {why}"],
  again: ["重试", "Try again"],
} satisfies Record<string, Words>;

const LOOK = "orbit-export-look";
const PATIENT_MS = 400;
const PAPERS = Object.entries(PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const MOBILE_PAPERS = Object.entries(MOBILE_PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const sizeOf = (bytes: number) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const pagesOf = (count: number) => counted(count, "页", "page", "pages");
const place = (key: string, fill: (element: HTMLElement, life: Life) => void) => h(Native, { key, mount: (element, life) => { element.classList.add(LOOK); fill(element, life); } });
const word = (key: string, name: Words, change: Change, value?: Words, wrong?: Words | null) => h(EditableWord, { key, name, change, ...value && { value }, ...wrong && { wrong } });

const listed = (facts: readonly Place[]) => {
  const names = facts.map((_, index) => `{fact${index}}`);
  return sentence([names.join("，"), names.join(", ")] as Words, Object.fromEntries(facts.map((fact, index) => [`fact${index}`, fact])), "side");
};

function pagesWord(session: ExportSession): Child {
  const { pages, range, chosen: { value: { ok, text } } } = session, printed = session.printed.value;
  const value = pages.value === "some" && ok && text ? fill(words.someOf, { range: text }) : pages.value === "some" && !printed ? words.some : printed ? fill(words.allOf, { pages: pagesOf(printed.info.pages) }) : words.all;
  return word("pages", words.pages, { slip: close => [
    h(Segmented, { key: "mode", label: words.pages, along: "column", value: pages, options: [{ id: "all", label: words.all }, { id: "some", label: words.some }], onPick: id => { if (id === "all") close(); } }),
    pages.value === "some" && h(PlainField, { key: "range", label: words.range, value: range, note: words.how, placeholder: asWritten("2-5, 8"), problem: session.refuse() ?? undefined, first: true, onCommit: close }),
  ] }, value, session.refuse());
}

function sizeWord({ options }: ExportSession): Child {
  const { customWidth, customHeight, pageSize } = options.now.value, long = pageSize === "Single", width = Math.round(customWidth), height = Math.round(customHeight);
  return word("size", words.size, { slip: close => [
    h(PlainField, { key: "width", label: words.width, value: options.text("customWidth"), kind: "number", min: 30, max: 3000, unit: words.mm, first: true, onCommit: close }),
    !long && h(PlainField, { key: "height", label: words.height, value: options.text("customHeight"), kind: "number", min: 30, max: MAX_PAGE_MM, unit: words.mm, onCommit: close }),
  ] }, long ? fill(words.wide, { width }) : fill(words.dims, { width, height }));
}

function facts(session: ExportSession, module: ExportModule): Child {
  const { options, isWord, separate } = session, { pageSize, landscape } = options.now.value, printed = session.printed.value, flag = options.flag("landscape");
  const several = session.files.length > 1 ? [word("several", words.several, { options: [{ id: "merge", label: words.merge }, { id: "separate", label: words.separate }], value: options.text("multiMode") })] : [];
  if (isWord) {
    const mobileNote = module.wordAdapter.isMobile && sentence(module.canPrint ? words.vaultCanPdf : words.vault, {}, "side");
    return several.length ? (mobileNote ? [listed(several), mobileNote] : listed(several)) : mobileNote;
  }
  if (session.isMobilePdf) {
    if (session.files.length > 1) return null;
    return listed([
      word("paper", words.paper, { options: MOBILE_PAPERS, value: options.text("pageSize") }),
      word("orientation", words.orientation, { turn: () => { flag.value = !flag.peek(); } }, landscape ? words.landscape : words.portrait),
      ...printed ? [fill(words.dims, { width: Math.round(printed.info.widthMm), height: Math.round(printed.info.heightMm) })] : [],
    ]);
  }
  return listed([
    ...several,
    word("paper", words.paper, { options: PAPERS, value: options.text("pageSize") }),
    pageSize === "Custom" || pageSize === "Single" ? sizeWord(session) : word("orientation", words.orientation, { turn: () => { flag.value = !flag.peek(); } }, landscape ? words.landscape : words.portrait),
    ...separate ? [] : [pagesWord(session), ...printed && !session.chosen.value.text ? [asWritten(sizeOf(printed.bytes.length))] : []],
  ]);
}

function preview(session: ExportSession): Child {
  const { isWord } = session, blocked = session.isMobilePdf && !isWord && session.files.length > 1;
  if (blocked) return null;
  const why = session.failed.value, look = session.look.value, doing = session.doing.value, stands = isWord ? look : session.printed.value;
  return [
    !isWord ? place("pdf", (element, life) => { element.dataset.sheets = ""; session.show(element, life); })
      : look ? place("word", (element, life) => { session.whole.value = drawSheet(element, life, look.found.doc, look.theme, look.formula, look.found.later); })
      : place("blank", () => {}),
    why ? h(FailedState, { key: "failed", cause: fill(words.noLook, { why }), retry: { label: words.again, onPress: () => { session.draw(); } } })
      : (doing || session.drawing.value || !stands) && h(LoadingState, { key: "waits", kind: "inline", label: doing ?? (isWord ? words.reading : words.drawing), delay: stands && !doing ? PATIENT_MS : 0, deadline: 0 }),
    isWord && look && !session.whole.value && sentence(words.goesOn, {}, "side"),
  ];
}

function folds(session: ExportSession, module: ExportModule): readonly Fold[] {
  const { options, isWord } = session, omissions = session.look.value?.found.omissions ?? [], { length: count } = omissions;
  if (!isWord) {
    if (session.isMobilePdf && session.files.length > 1) return [];
    return moreFor(session.isMobilePdf).map(group => ({ id: group.id, says: group.title, draw: () => options.draw(group) }));
  }
  return [
    ...count ? [{ id: "changes", says: fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") }), draw: () => omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side")) }] : [],
    ...module.wordAdapter.isMobile ? [] : [{ id: saving.id, says: saving.title, draw: () => options.draw(saving) }],
  ];
}

function told({ options, isWord, isMobilePdf, files, vaultLinks }: ExportSession): Child {
  const count = options.changed.value, plain = options.text("internalLinks");
  if (isWord) return null;
  return [
    count > 0 && sentence(words.changed, { count: asWritten(String(count)), reset: word("reset", words.resets, { turn: () => { options.reset(); } }, words.reset) }, "side"),
    plain.value === "obsidian" && vaultLinks.value > 0 && sentence(words.links, { plain: word("plain", words.linksName, { turn: () => { plain.value = "plain"; } }, words.plain) }, "side"),
    isMobilePdf && sentence(files.length > 1 ? words.pdfMobileSingle : words.pdfMobileLimit, {}, "side"),
  ];
}

export function openSession(module: ExportModule, files: readonly ExportNoteRef[], title: string, format: Format): void {
  const { here, host } = module.ui, life = host.life.child(), session = new ExportSession(module, life, files, title, format);
  const layer = openDialog(here, host.life, {
    key: `export:${files.map(({ path }) => path).join("\n")}`, title: fill(words.title, { title }), start: {}, width: "large",
    draw: () => [
      module.canPrint && h(Segmented, { key: "format", label: words.format, value: session.format, options: [{ id: "pdf", label: asWritten("PDF") }, { id: "docx", label: asWritten("Word") }] }),
      facts(session, module),
      preview(session),
      h(Disclosure, { key: "rare", label: words.rare, place: session.isWord ? "export.word" : "export.pdf", folds: folds(session, module) }),
      told(session),
    ],
    save: { label: words.save, run: () => session.save(), refuse: () => session.refuse(), stops: true },
    onClose: () => { life.end(); if (layer) module.dialogs.delete(layer); },
  });
  if (layer) module.dialogs.add(layer); else life.end();
}
