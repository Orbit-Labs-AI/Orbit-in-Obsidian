import type { ExportNoteRef } from "../../platform/export-adapter.ts";
import { asWritten, counted, Disclosure, EditableWord, FailedState, fill, h, LoadingState, Native, openDialog, PlainField, Segmented, sentence, type Change, type Child, type Fold, type Life, type Place, type Words } from "../../ui/index.ts";
import { drawMarkdownLook, markdownAlerts, markdownBar, markdownFacts, markdownFolds } from "./markdown/look.ts";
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
  links: ["链接会带上仓库名称和笔记路径，可以改为{plain}、{path}或{embed}。", "Links carry the name of the vault and the paths of notes; you can keep the {plain}, {path} or {embed}."],
  linksPreview: ["链接会带上仓库名称和笔记路径，可{preview}，或改为{plain}、{path}、{embed}。", "Links carry the name of the vault and the paths of notes; {preview}, or use {plain}, {path} or {embed}."],
  linksEmbedded: ["已将链接笔记的预览嵌入 PDF，可改为{plain}或{path}。", "Linked note previews are embedded in the PDF; switch to {plain} or {path}."],
  linksName: ["指向其他笔记的链接", "Links to other notes"],
  plain: ["仅保留文字", "text only"],
  pathText: ["路径文字", "path text"],
  embedPreview: ["嵌入预览", "embedded preview"],
  previewLinks: ["预览链接内容", "preview linked notes"],
  linkUnreadable: ["无法读取这篇笔记。", "Could not read this note."],
  moreLinks: ["另外还有 {count} 篇链接笔记。", "{count} more linked notes."],
  rare: ["不常用的选择", "Choices that are rarely needed"],
  changes: ["Word 中有 {count} 处不同", "{things} in Word"],
  goesOn: ["后面的内容这里不再显示，导出的文件是完整的。", "The rest is not shown here; the file will hold all of it."],
  vault: ["Word 文件会保存在这个仓库里。移动端 PDF 导出需要 Obsidian 1.16 及以上版本。", "The Word file will be saved in this vault. PDF export on mobile requires Obsidian 1.16 or newer."],
  vaultCanPdf: ["Word 文件会保存在这个仓库里。", "The Word file will be saved in this vault."],
  pdfMobileLimit: ["移动端通过 Obsidian 原生 PDF 导出，暂不支持书签、页码范围、页眉页脚、自定义纸张或多篇批量导出。", "Mobile uses Obsidian's native PDF export, which does not support bookmarks, page ranges, headers and footers, custom paper sizes, or batch export."],
  pdfMobileSingle: ["移动端原生 PDF 每次仅支持导出单篇笔记；如需合并多篇笔记，请改选 Word 文档。", "Mobile native PDF exports one note at a time; switch to Word to export several notes together."],
  drawing: ["正在排版…", "Laying out the pages…"],
  reading: ["正在读取笔记…", "Reading the notes…"],
  noLook: ["无法生成预览：{why}", "Could not generate preview: {why}"],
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
  const { options, isWord, isMarkdown, separate } = session, { pageSize, landscape } = options.now.value, printed = session.printed.value, flag = options.flag("landscape");
  if (isMarkdown) return markdownFacts(session, module);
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

function preview(session: ExportSession, module: ExportModule): Child {
  const { isWord, isMarkdown } = session, why = session.failed.value, look = session.look.value, md = session.mdBundle.value, doing = session.doing.value;
  if (session.mobileBatchBlocked) return null;
  const stands = isMarkdown ? md : isWord ? look : session.printed.value;
  return [
    isMarkdown && markdownAlerts(session),
    isMarkdown && markdownBar(session),
    isMarkdown ? place("md", (element, life) => { element.dataset.markdown = ""; drawMarkdownLook(element, life, session, module); })
      : !isWord ? place("pdf", (element, life) => { element.dataset.sheets = ""; session.show(element, life); })
      : look ? place("word", (element, life) => { session.whole.value = drawSheet(element, life, look.found.doc, look.theme, look.formula, look.found.later); })
      : place("blank", () => {}),
    why ? h(FailedState, { key: "failed", cause: fill(words.noLook, { why }), retry: { label: words.again, onPress: () => { session.draw(); } } })
      : (doing || session.drawing.value || !stands) && h(LoadingState, { key: "waits", kind: "inline", label: doing ?? (isWord || isMarkdown ? words.reading : words.drawing), delay: stands && !doing ? PATIENT_MS : 0, deadline: 0 }),
    isWord && look && !session.whole.value && sentence(words.goesOn, {}, "side"),
  ];
}

function folds(session: ExportSession, module: ExportModule): readonly Fold[] {
  const { options, isWord, isMarkdown } = session, omissions = session.look.value?.found.omissions ?? [], { length: count } = omissions;
  if (isMarkdown) return markdownFolds(session, module);
  if (!isWord) {
    if (session.mobileBatchBlocked) return [];
    return moreFor(session.isMobilePdf).map(group => ({ id: group.id, says: group.title, draw: () => options.draw(group) }));
  }
  return [
    ...count ? [{ id: "changes", says: fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") }), draw: () => omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side")) }] : [],
    ...module.wordAdapter.isMobile ? [] : [{ id: saving.id, says: saving.title, draw: () => options.draw(saving) }],
  ];
}

function previewLinkedNotes(paths: readonly string[], module: ExportModule, zh: boolean): Child {
  return h(Native, {
    key: "linked-preview",
    mount: (element, life) => {
      const doc = element.ownerDocument;
      element.classList.add("orbit-export-link-previews");
      const shown = paths.slice(0, 12);
      const items = shown.map(path => {
        const row = doc.createElement("div");
        row.className = "orbit orbit-export-link-item";
        const head = doc.createElement("div");
        head.className = "orbit orbit-export-link-path";
        head.textContent = path;
        const body = doc.createElement("div");
        body.className = "orbit orbit-export-link-excerpt";
        body.textContent = "…";
        row.append(head, body);
        element.append(row);
        return { path, body };
      });
      if (paths.length > shown.length) {
        const moreEl = doc.createElement("div");
        moreEl.className = "orbit orbit-export-link-more";
        const extra = paths.length - shown.length;
        moreEl.textContent = (zh ? words.moreLinks[0] : words.moreLinks[1]).replace("{count}", String(extra));
        element.append(moreEl);
      }
      void Promise.all(items.map(async ({ path, body }) => {
        try {
          const basename = (path.split("/").at(-1) || path).replace(/\.md$/i, "");
          const ref = module.adapter.getNoteByPath(path) ?? { kind: "note" as const, path, basename, extension: "md" };
          const raw = await module.adapter.readNoteMarkdown(ref);
          if (life.signal.aborted) return;
          const clean = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").replace(/\s+/g, " ").trim();
          body.textContent = clean.length > 220 ? clean.slice(0, 220) + "…" : (clean || path);
        } catch {
          if (life.signal.aborted) return;
          body.textContent = zh ? words.linkUnreadable[0] : words.linkUnreadable[1];
        }
      }));
    },
  });
}

/** What a person should know before the file leaves, each with the word that changes it. */
function told(session: ExportSession, module: ExportModule): Child {
  const { options, isWord, isMarkdown, vaultLinks, vaultLinkPaths } = session;
  const count = options.changed.value, mode = options.text("internalLinks");
  if (isWord || isMarkdown) return null;
  const plainWord = word("plain", words.linksName, { turn: () => { mode.value = "plain"; } }, words.plain);
  const pathWord = word("path", words.linksName, { turn: () => { mode.value = "path"; } }, words.pathText);
  const embedWord = word("embed", words.linksName, { turn: () => { mode.value = "embed"; } }, words.embedPreview);
  const paths = vaultLinkPaths.value;
  const zh = module.ui.host.language.value === "zh";
  return [
    count > 0 && sentence(words.changed, { count: asWritten(String(count)), reset: word("reset", words.resets, { turn: () => { options.reset(); } }, words.reset) }, "side"),
    mode.value === "obsidian" && vaultLinks.value > 0 && (paths.length > 0
      ? sentence(words.linksPreview, {
          preview: word("preview-links", words.linksName, { slip: () => previewLinkedNotes(paths, module, zh) }, words.previewLinks),
          plain: plainWord,
          path: pathWord,
          embed: embedWord,
        }, "side")
      : sentence(words.links, { plain: plainWord, path: pathWord, embed: embedWord }, "side")),
    mode.value === "embed" && vaultLinks.value > 0 && sentence(words.linksEmbedded, { plain: plainWord, path: pathWord }, "side"),
    session.isMobilePdf && sentence(session.mobileBatchBlocked ? words.pdfMobileSingle : words.pdfMobileLimit, {}, "side"),
  ];
}

export function openSession(module: ExportModule, files: readonly ExportNoteRef[], title: string, format: Format): void {
  const { here, host } = module.ui, life = host.life.child(), session = new ExportSession(module, life, files, title, format);
  const formatOptions = module.canPrint
    ? [{ id: "pdf", label: asWritten("PDF") }, { id: "docx", label: asWritten("Word") }, { id: "md", label: asWritten("Markdown") }]
    : [{ id: "docx", label: asWritten("Word") }, { id: "md", label: asWritten("Markdown") }];
  const layer = openDialog(here, host.life, {
    key: `export:${files.map(({ path }) => path).join("\n")}`, title: fill(words.title, { title }), start: {}, width: "large",
    draw: () => {
      const rare = folds(session, module);
      return [
        h(Segmented, { key: "format", label: words.format, value: session.format, options: formatOptions }),
        facts(session, module),
        preview(session, module),
        rare.length > 0 && h(Disclosure, { key: "rare", label: words.rare, place: session.isMarkdown ? "export.markdown" : session.isWord ? "export.word" : "export.pdf", folds: rare }),
        told(session, module),
      ];
    },
    save: { label: words.save, run: () => session.save(), refuse: () => session.refuse(), stops: true },
    onClose: () => { life.end(); if (layer) module.dialogs.delete(layer); },
  });
  if (layer) module.dialogs.add(layer); else life.end();
}
