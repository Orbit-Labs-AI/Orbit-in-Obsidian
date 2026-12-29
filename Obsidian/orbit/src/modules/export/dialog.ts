import type { ExportNoteRef } from "../../platform/export-adapter.ts";
import { asWritten, Button, counted, Disclosure, EditableWord, FailedState, fill, h, LoadingState, Native, openDialog, PlainField, Segmented, sentence, Switch, type Child, type Life, type Place, type Words } from "../../ui/index.ts";
import type { ExportModule } from "./module.ts";
import { MOBILE_PAPER_CHOICES, moreFor, PAPER_CHOICES } from "./options.ts";
import { MAX_PAGE_MM } from "./pdf/settings.ts";
import { ExportSession, type Format } from "./session.ts";
import { drawSheet } from "./sheet.ts";
import { isCjkLanguage } from "./word/themes.ts";

const words = {
  title: ["导出“{title}”", "Export {title}"],
  save: ["导出", "Export"],
  format: ["格式", "Format"],
  several: ["多篇笔记", "Several notes"],
  merge: ["合并为一个文件", "one file"],
  separate: ["每篇笔记一个文件", "one file for each note"],
  pages: ["页面", "Pages"],
  paper: ["纸张", "Paper"],
  size: ["纸张大小", "Paper size"],
  width: ["宽度", "Width"],
  height: ["高度", "Height"],
  mm: ["毫米", "mm"],
  orientation: ["方向", "Orientation"],
  portrait: ["纵向", "Portrait"],
  landscape: ["横向", "Landscape"],
  all: ["全部页面", "All pages"],
  allCount: ["全部 {pages}", "all {pages}"],
  some: ["部分页面", "Some pages"],
  someCount: ["第 {range} 页（共 {count} 页）", "pages {range} ({count} of {total})"],
  someRaw: ["第 {range} 页", "pages {range}"],
  range: ["哪些页面", "Which pages"],
  how: ["例如 2-5, 8。也可以单击预览中的一页作为开头，按住 Shift 单击另一页作为结尾。", "Such as 2-5, 8. Or click a page of the preview to start there, and Shift-click another to end there."],
  open: ["保存后打开", "Open when saved"],
  more: ["更多", "More"],
  moreSays: ["更多：{holds}", "More: {holds}"],
  moreChanged: ["更多，改过 {changed} 项：{holds}", "More, {changed} changed: {holds}"],
  holds: ["边距、内容、分页、页眉页脚、字体、链接、保存后打开", "margins, content, page breaks, header and footer, fonts, links, open when saved"],
  holdsMobile: ["边距、内容、分页、字体、链接", "margins, content, page breaks, fonts, links"],
  wordMore: ["更多：保存后打开", "More: open when saved"],
  wordMoreChanges: ["更多：保存后打开，Word 中有 {count} 项不同", "More: open when saved, {things} in Word"],
  reset: ["全部恢复默认", "Reset all of these"],
  groups: ["不常用的选择", "Choices that are rarely needed"],
  linksName: ["指向其他笔记的链接", "Links to other notes"],
  links: ["这份 PDF 包含仓库名称和所链接笔记的路径，可改为{plain}。", "Holds the vault name and the paths of the linked notes; use {plain}."],
  plain: ["仅保留文字", "Text only"],
  drawing: ["正在排版…", "Laying out the pages…"],
  reading: ["正在读取笔记…", "Reading the notes…"],
  noLook: ["预览没有生成：{why}", "The preview could not be made: {why}"],
  again: ["重试", "Try again"],
  dims: ["{width} × {height} 毫米", "{width} × {height} mm"],
  singleWidth: ["宽 {width} 毫米", "{width} mm wide"],
  pdfStandard: ["{format}，{pages}，{paper}，{orientation}，{dims}，{size}。", "{format}, {pages}, {paper}, {orientation}, {dims}, {size}."],
  pdfStandardMany: ["{format}，{several}，{pages}，{paper}，{orientation}，{dims}，{size}。", "{format}, {several}, {pages}, {paper}, {orientation}, {dims}, {size}."],
  pdfSeparate: ["{format}，{several}，{paper}，{orientation}，{dims}，{size}。", "{format}, {several}, {paper}, {orientation}, {dims}, {size}."],
  pdfCustom: ["{format}，{pages}，{paper}（{custom}），{size}。", "{format}, {pages}, {paper} ({custom}), {size}."],
  pdfCustomMany: ["{format}，{several}，{pages}，{paper}（{custom}），{size}。", "{format}, {several}, {pages}, {paper} ({custom}), {size}."],
  pdfCustomSeparate: ["{format}，{several}，{paper}（{custom}），{size}。", "{format}, {several}, {paper} ({custom}), {size}."],
  pdfPending: ["{format}，{pages}，{paper}，{orientation}。", "{format}, {pages}, {paper}, {orientation}."],
  pdfPendingMany: ["{format}，{several}，{pages}，{paper}，{orientation}。", "{format}, {several}, {pages}, {paper}, {orientation}."],
  pdfPendingSeparate: ["{format}，{several}，{paper}，{orientation}。", "{format}, {several}, {paper}, {orientation}."],
  pdfPendingCustom: ["{format}，{pages}，{paper}（{custom}）。", "{format}, {pages}, {paper} ({custom})."],
  pdfPendingCustomMany: ["{format}，{several}，{pages}，{paper}（{custom}）。", "{format}, {several}, {pages}, {paper} ({custom})."],
  pdfPendingCustomSeparate: ["{format}，{several}，{paper}（{custom}）。", "{format}, {several}, {paper} ({custom})."],
  word: ["{format}，{file}，{language}。", "{format}, {file}, {language}."],
  wordMany: ["{format}，{several}，{file}，{language}。", "{format}, {several}, {file}, {language}."],
  wordHolding: ["{format}，{file}，{language}，含{things}。", "{format}, {file}, {language}, with {things}."],
  wordHoldingMany: ["{format}，{several}，{file}，{language}，含{things}。", "{format}, {several}, {file}, {language}, with {things}."],
  pdfMobile: ["{format}，{paper}，{orientation}，{dims}。", "{format}, {paper}, {orientation}, {dims}."],
  pdfMobilePending: ["{format}，{paper}，{orientation}。", "{format}, {paper}, {orientation}."],
  pdfMobileMany: ["{format}。", "{format}."],
  pdfMobileLimit: ["移动端通过 Obsidian 原生 PDF 导出，暂不支持书签、页码范围、页眉页脚、自定义纸张或多篇批量导出。", "Mobile uses Obsidian's native PDF export, which does not support bookmarks, page ranges, headers and footers, custom paper sizes, or batch export."],
  pdfMobileSingle: ["移动端原生 PDF 每次仅支持导出单篇笔记；如需合并多篇笔记，请改选 Word 文档。", "Mobile native PDF exports one note at a time; switch to Word to export several notes together."],
  wordMobile: ["{format}，{file}，{language}。保存在这个仓库里；移动端 PDF 导出需要 Obsidian 1.16 及以上版本。", "{format}, {file}, {language}. Saved in this vault; PDF export on mobile requires Obsidian 1.16 or newer."],
  wordMobileHolding: ["{format}，{file}，{language}，含{things}。保存在这个仓库里；移动端 PDF 导出需要 Obsidian 1.16 及以上版本。", "{format}, {file}, {language}, with {things}. Saved in this vault; PDF export on mobile requires Obsidian 1.16 or newer."],
  wordMobileCanPdf: ["{format}，{file}，{language}。保存在这个仓库里。", "{format}, {file}, {language}. Saved in this vault."],
  wordMobileCanPdfHolding: ["{format}，{file}，{language}，含{things}。保存在这个仓库里。", "{format}, {file}, {language}, with {things}. Saved in this vault."],
  wordPending: ["{format}。", "{format}."],
  chinese: ["中文", "Chinese"],
  english: ["英文", "English"],
  changes: ["Word 中有 {count} 项不同", "{things} in Word"],
  goesOn: ["后面的内容这里不再显示，导出的文件是完整的。", "The rest is not shown here; the file will hold all of it."],
} satisfies Record<string, Words>;

const LOOK = "orbit-export-look";
const NAMES = [["headings", "个标题", "heading", "headings"], ["tables", "个表格", "table", "tables"], ["formulas", "个公式", "formula", "formulas"], ["pictures", "张图片", "picture", "pictures"], ["footnotes", "条脚注", "footnote", "footnotes"]] as const;
const PAPER_OPTIONS = Object.entries(PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const MOBILE_PAPER_OPTIONS = Object.entries(MOBILE_PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const sizeOf = (bytes: number) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const pagesOf = (count: number) => counted(count, "页", "page", "pages");
const place = (key: string, fill: (element: HTMLElement, life: Life) => void) => h(Native, { key, mount: (element, life) => { element.classList.add(LOOK); fill(element, life); } });

function formatWord(session: ExportSession, module: ExportModule): Place {
  if (!module.canPrint) return asWritten("Word");
  return h(EditableWord, {
    key: "format",
    name: words.format,
    change: {
      options: [{ id: "pdf", label: asWritten("PDF") }, { id: "docx", label: asWritten("Word") }],
      value: session.format,
    },
  });
}

function severalWord(session: ExportSession): Child {
  return h(EditableWord, {
    key: "several",
    name: words.several,
    change: {
      options: [{ id: "merge", label: words.merge }, { id: "separate", label: words.separate }],
      value: session.options.text("multiMode"),
    },
  });
}

function pagesSlip(session: ExportSession, close: () => void): Child {
  return [
    h(Segmented, {
      key: "mode",
      label: words.pages,
      along: "column",
      value: session.pages,
      options: [{ id: "all", label: words.all }, { id: "some", label: words.some }],
      onPick: () => { if (session.pages.peek() === "all") close(); },
    }),
    session.pages.value === "some" && h(PlainField, {
      key: "range",
      label: words.range,
      value: session.range,
      note: words.how,
      placeholder: asWritten("2-5, 8"),
      problem: session.refuse() ?? undefined,
      first: true,
      onCommit: close,
    }),
  ];
}

function pagesWord(session: ExportSession): Child {
  const printed = session.printed.value, chosen = session.chosen.value;
  let value: Words = printed ? fill(words.allCount, { pages: pagesOf(printed.info.pages) }) : words.all;
  if (session.pages.value === "some") {
    if (printed && chosen.ok && chosen.ranges.length) {
      value = fill(words.someCount, { range: chosen.text, count: chosen.count, total: printed.info.pages });
    } else if (session.range.value.trim()) {
      value = fill(words.someRaw, { range: asWritten(session.range.value.trim()) });
    } else {
      value = words.some;
    }
  }
  return h(EditableWord, {
    key: "pages",
    name: words.pages,
    value,
    wrong: session.refuse() ?? undefined,
    change: { slip: close => pagesSlip(session, close) },
  });
}

function customSizeWord(session: ExportSession): Child {
  const now = session.options.now.value, single = now.pageSize === "Single";
  const value = single
    ? fill(words.singleWidth, { width: Math.round(now.customWidth) })
    : fill(words.dims, { width: Math.round(now.customWidth), height: Math.round(now.customHeight) });
  return h(EditableWord, {
    key: "custom",
    name: words.size,
    value,
    change: {
      slip: close => [
        h(PlainField, { key: "w", label: words.width, value: session.options.text("customWidth"), kind: "number", min: 30, max: 3000, unit: words.mm, first: true, onCommit: close }),
        !single && h(PlainField, { key: "h", label: words.height, value: session.options.text("customHeight"), kind: "number", min: 30, max: MAX_PAGE_MM, unit: words.mm, onCommit: close }),
      ],
    },
  });
}

function factsLine(session: ExportSession, module: ExportModule): Child {
  const format = formatWord(session, module);
  const many = session.files.length > 1;
  if (session.isWord) {
    const look = session.look.value;
    if (!look) return sentence(words.wordPending, { format }, "side");
    const { doc, stats } = look.found;
    const things = NAMES.flatMap(([key, zh, one, manyLabel]) => stats[key] ? [counted(stats[key], zh, one, manyLabel)] : []);
    const file = asWritten(`${doc.meta.title ?? session.title}.docx`);
    const language = isCjkLanguage(doc.meta.language) ? words.chinese : words.english;
    const mobile = module.wordAdapter.isMobile;
    if (things.length) {
      const joined: Words = [things.map(([zh]) => zh).join("、"), things.map(([, en]) => en).join(", ")];
      if (mobile) return sentence(module.canPrint ? words.wordMobileCanPdfHolding : words.wordMobileHolding, { format, file, language, things: joined }, "side");
      if (many) return sentence(words.wordHoldingMany, { format, several: severalWord(session), file, language, things: joined }, "side");
      return sentence(words.wordHolding, { format, file, language, things: joined }, "side");
    }
    if (mobile) return sentence(module.canPrint ? words.wordMobileCanPdf : words.wordMobile, { format, file, language }, "side");
    if (many) return sentence(words.wordMany, { format, several: severalWord(session), file, language }, "side");
    return sentence(words.word, { format, file, language }, "side");
  }
  const now = session.options.now.value, printed = session.printed.value;
  if (session.isMobilePdf) {
    if (many) return sentence(words.pdfMobileMany, { format }, "side");
    const paper = h(EditableWord, { key: "paper", name: words.paper, change: { options: MOBILE_PAPER_OPTIONS, value: session.options.text("pageSize") } });
    const orientation = h(EditableWord, {
      key: "orientation",
      name: words.orientation,
      value: now.landscape ? words.landscape : words.portrait,
      change: { turn: () => { const f = session.options.flag("landscape"); f.value = !f.peek(); } },
    });
    if (!printed) return sentence(words.pdfMobilePending, { format, paper, orientation }, "side");
    const dims = fill(words.dims, { width: Math.round(printed.info.widthMm), height: Math.round(printed.info.heightMm) });
    return sentence(words.pdfMobile, { format, paper, orientation, dims }, "side");
  }
  const custom = now.pageSize === "Custom" || now.pageSize === "Single";
  const paper = h(EditableWord, { key: "paper", name: words.paper, change: { options: PAPER_OPTIONS, value: session.options.text("pageSize") } });
  const orientation = h(EditableWord, {
    key: "orientation",
    name: words.orientation,
    value: now.landscape ? words.landscape : words.portrait,
    change: { turn: () => { const f = session.options.flag("landscape"); f.value = !f.peek(); } },
  });
  if (custom) {
    const customWord = customSizeWord(session);
    if (!printed) {
      if (session.separate) return sentence(words.pdfPendingCustomSeparate, { format, several: severalWord(session), paper, custom: customWord }, "side");
      if (many) return sentence(words.pdfPendingCustomMany, { format, several: severalWord(session), pages: pagesWord(session), paper, custom: customWord }, "side");
      return sentence(words.pdfPendingCustom, { format, pages: pagesWord(session), paper, custom: customWord }, "side");
    }
    const size = asWritten(sizeOf(printed.bytes.length));
    if (session.separate) return sentence(words.pdfCustomSeparate, { format, several: severalWord(session), paper, custom: customWord, size }, "side");
    if (many) return sentence(words.pdfCustomMany, { format, several: severalWord(session), pages: pagesWord(session), paper, custom: customWord, size }, "side");
    return sentence(words.pdfCustom, { format, pages: pagesWord(session), paper, custom: customWord, size }, "side");
  }
  if (!printed) {
    if (session.separate) return sentence(words.pdfPendingSeparate, { format, several: severalWord(session), paper, orientation }, "side");
    if (many) return sentence(words.pdfPendingMany, { format, several: severalWord(session), pages: pagesWord(session), paper, orientation }, "side");
    return sentence(words.pdfPending, { format, pages: pagesWord(session), paper, orientation }, "side");
  }
  const dims = fill(words.dims, { width: Math.round(printed.info.widthMm), height: Math.round(printed.info.heightMm) });
  const size = asWritten(sizeOf(printed.bytes.length));
  if (session.separate) return sentence(words.pdfSeparate, { format, several: severalWord(session), paper, orientation, dims, size }, "side");
  if (many) return sentence(words.pdfStandardMany, { format, several: severalWord(session), pages: pagesWord(session), paper, orientation, dims, size }, "side");
  return sentence(words.pdfStandard, { format, pages: pagesWord(session), paper, orientation, dims, size }, "side");
}

function moreSection(session: ExportSession, module: ExportModule): Child {
  const { options, isWord } = session, mobile = module.wordAdapter.isMobile;
  if (isWord) {
    const omissions = session.look.value?.found.omissions ?? [], count = omissions.length;
    const list = () => omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side"));
    if (mobile) {
      if (!count) return null;
      const says = fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") });
      return h(Disclosure, { key: "changes", label: says, place: "export.changes", folds: [{ id: "changes", says, waits: true, draw: list }] });
    }
    const says = count
      ? fill(words.wordMoreChanges, { count, things: counted(count, "处不同", "difference", "differences") })
      : words.wordMore;
    return h(Disclosure, {
      key: "more-word",
      label: words.more,
      place: "export.word",
      folds: [{
        id: "more-word",
        says,
        draw: () => [
          h(Switch, { key: "open", label: words.open, on: options.flag("openAfterExport") }),
          ...list(),
        ],
      }],
    });
  }
  if (session.isMobilePdf && session.files.length > 1) return null;
  const changed = options.changed.value, groups = moreFor(session.isMobilePdf);
  return h(Disclosure, {
    key: "more",
    label: words.more,
    place: "export",
    folds: [{
      id: "more",
      says: fill(changed ? words.moreChanged : words.moreSays, { holds: session.isMobilePdf ? words.holdsMobile : words.holds, changed }),
      draw: () => [
        !mobile && h(Switch, { key: "open", label: words.open, on: options.flag("openAfterExport") }),
        h(Disclosure, {
          key: "groups",
          label: words.groups,
          place: "export.groups",
          folds: groups.map(group => ({ id: group.id, says: group.title, draw: () => options.draw(group) })),
        }),
        changed > 0 && h(Button, { key: "reset", icon: "undo-2", label: words.reset, onPress: () => { options.reset(); } }),
      ],
    }],
  });
}

function vaultLinksLine(session: ExportSession): Child {
  const now = session.options.now.value;
  if (session.isWord || now.internalLinks !== "obsidian" || session.vaultLinks.value <= 0) return null;
  return sentence(words.links, {
    plain: h(EditableWord, {
      key: "plain",
      name: words.linksName,
      value: words.plain,
      change: { turn: () => { session.options.text("internalLinks").value = "plain"; } },
    }),
  }, "side");
}

function mobileLimitLine(session: ExportSession): Child {
  if (!session.isMobilePdf || session.isWord) return null;
  return sentence(session.files.length > 1 ? words.pdfMobileSingle : words.pdfMobileLimit, {}, "side");
}

function body(session: ExportSession, module: ExportModule): Child {
  const { isWord } = session, blocked = session.isMobilePdf && !isWord && session.files.length > 1;
  const why = session.failed.value, doing = session.doing.value, ready = isWord ? session.look.value : session.printed.value;
  const waits = doing ?? (!blocked && (session.drawing.value || !ready) ? isWord ? words.reading : words.drawing : null);
  const look = session.look.value;
  return [
    factsLine(session, module),
    why ? h(FailedState, { key: "failed", cause: fill(words.noLook, { why }), retry: { label: words.again, onPress: () => { session.draw(); } } })
      : waits && h(LoadingState, { key: "waits", kind: "inline", label: waits, delay: 0, deadline: 0 }),
    blocked ? null
      : !isWord ? place("pdf", (element, life) => { session.show(element, life); })
      : !look ? place("blank", () => {})
      : place("word", (element, life) => { session.whole.value = drawSheet(element, life, look.found.doc, look.theme, look.formula); }),
    isWord && look && !session.whole.value && sentence(words.goesOn, {}, "side"),
    moreSection(session, module),
    vaultLinksLine(session),
    mobileLimitLine(session),
  ];
}

export function openSession(module: ExportModule, files: readonly ExportNoteRef[], title: string, format: Format): void {
  const { here, host } = module.ui, life = host.life.child(), session = new ExportSession(module, life, files, title, format);
  const layer = openDialog(here, host.life, {
    key: `export:${files.map(({ path }) => path).join("\n")}`, title: fill(words.title, { title }), start: {}, width: "large",
    draw: () => body(session, module),
    save: { label: words.save, run: () => session.save(), refuse: () => session.refuse(), stops: true },
    onClose: () => { life.end(); if (layer) module.dialogs.delete(layer); },
  });
  if (layer) module.dialogs.add(layer); else life.end();
}
