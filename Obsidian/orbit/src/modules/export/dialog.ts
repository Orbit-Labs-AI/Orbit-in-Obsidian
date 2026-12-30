import type { ExportNoteRef } from "../../platform/export-adapter.ts";
import { ActionRow, AlertBar, asWritten, Button, counted, Disclosure, FailedState, fill, h, LoadingState, Native, openDialog, PlainField, popover, Segmented, sentence, SettingIntro, type Child, type Fold, type Life, type Option, type Words } from "../../ui/index.ts";
import { drawMarkdownLook, markdownAlerts, markdownTools } from "./markdown/look.ts";
import type { ExportModule } from "./module.ts";
import { control, MOBILE_PAPER_CHOICES, moreFor, PAPER_CHOICES, previewItem, saving, select, SHEET, sizeOf, through } from "./options.ts";
import { ExportSession, pdfOmissionsText, type Format } from "./session.ts";
import { drawSheet } from "./sheet.ts";

const words = {
  title: ["导出“{title}”", "Export {title}"],
  save: ["导出", "Export"],
  format: ["格式", "Format"],
  view: ["视图", "View"],
  preview: ["预览", "Preview"],
  tools: ["导出选项", "Export options"],
  several: ["多篇笔记", "Several notes"],
  merge: ["合并为一个文件", "One file"],
  separate: ["每篇笔记一个文件", "One file for each note"],
  paper: ["纸张", "Paper"],
  width: ["宽度", "Width"],
  height: ["高度", "Height"],
  mm: ["毫米", "mm"],
  orientation: ["方向", "Orientation"],
  portrait: ["纵向", "Portrait"],
  landscape: ["横向", "Landscape"],
  pages: ["页面", "Pages"],
  all: ["全部页面", "All pages"],
  allOf: ["全部 {pages}", "All {pages}"],
  some: ["部分页面", "Some pages"],
  range: ["哪些页面", "Which pages"],
  sheets: ["写入文件的页面，按回车放大", "Pages that go into the file; Enter shows one larger"],
  options: ["选项", "Options"],
  rare: ["更多选择", "Further choices"],
  reset: ["全部恢复默认", "Restore all defaults"],
  links: ["这份 PDF 中的链接包含仓库名称和笔记路径。", "The links in this PDF contain the name of the vault and the paths of notes."],
  plain: ["仅保留文字", "Keep the text only"],
  changes: ["Word 中有 {count} 处不同", "{things} in Word"],
  goesOn: ["预览到此为止，导出的文件包含全部内容。", "The preview ends here; the file holds all of the content."],
  vault: ["Word 文件会保存在这个仓库里。移动端 PDF 导出需要 Obsidian 1.16 及以上版本。", "The Word file will be saved in this vault. PDF export on mobile requires Obsidian 1.16 or newer."],
  vaultCanPdf: ["Word 文件会保存在这个仓库里。", "The Word file will be saved in this vault."],
  pdfMobileLimit: ["移动端通过 Obsidian 原生 PDF 导出，暂不支持书签、页码范围、页眉页脚、自定义纸张或多篇批量导出。", "Mobile uses Obsidian's native PDF export, which does not support bookmarks, page ranges, headers and footers, custom paper sizes, or batch export."],
  mdVault: ["Markdown 压缩包会保存在这个仓库里。", "The Markdown archive will be saved in this vault."],
  useWord: ["改用 Word", "Switch to Word"],
  linksEmbedded: ["已将 {count} 篇链接笔记的内容嵌入 PDF。", "The PDF includes content from {notes}."],
  pathText: ["改为路径文字", "Use path text"],
  previewLinks: ["预览链接内容", "Preview linked notes"],
  linkUnreadable: ["无法读取这篇笔记。", "Could not read this note."],
  moreLinks: ["另外还有 {count} 篇链接笔记。", "{count} more linked notes."],
  drawing: ["正在排版…", "Laying out the pages…"],
  reading: ["正在读取笔记…", "Reading the notes…"],
  noLook: ["无法生成预览：{why}", "Could not generate preview: {why}"],
  again: ["重试", "Try again"],
} satisfies Record<string, Words>;

const LOOK = "orbit-export-look";
const PATIENT_MS = 400;
const NARROW_BELOW_PX = 860;
const PAPERS = Object.entries(PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const MOBILE_PAPERS = Object.entries(MOBILE_PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const FORMATS: readonly Option[] = [{ id: "pdf", label: asWritten("PDF") }, { id: "docx", label: asWritten("Word") }, { id: "md", label: asWritten("Markdown") }];
const TABS: readonly Option[] = [{ id: "preview", label: words.preview }, { id: "options", label: words.options }];
const SEVERAL: readonly Option[] = [{ id: "merge", label: words.merge }, { id: "separate", label: words.separate }];
const SIDES: readonly Option[] = [{ id: "portrait", label: words.portrait }, { id: "landscape", label: words.landscape }];
const pagesOf = (count: number) => counted(count, "页", "page", "pages");
const place = (key: string, fill: (element: HTMLElement, life: Life) => void) => h(Native, { key, mount: (element, life) => { element.classList.add(LOOK); fill(element, life); } });

function pageOptions(session: ExportSession): readonly Option[] {
  const printed = session.printed.value;
  return [{ id: "all", label: printed ? fill(words.allOf, { pages: pagesOf(printed.info.pages) }) : words.all }, { id: "some", label: words.some }];
}

function tools(session: ExportSession, module: ExportModule): Child {
  const { options, isWord, isMarkdown, isMobilePdf, separate, pages, range } = session, narrow = session.narrow.value;
  if (session.mobileBatchBlocked) return null;
  const several = session.files.length > 1 && control(narrow, "several", words.several, select("several", words.several, options.text("multiMode"), SEVERAL));
  if (isMarkdown) return markdownTools(session, module, several);
  if (isWord) return several;
  const { pageSize } = options.now.value, printed = session.printed.value;
  const wide = options.flag("landscape"), side = through(() => wide.value ? "landscape" : "portrait", id => { wide.value = id === "landscape"; });
  const measure = (key: keyof typeof SHEET, label: Words) => control(narrow, key, label, h(PlainField, {
    key, label, place: "cell", value: options.text(key), kind: "number", min: SHEET[key][0], max: SHEET[key][1], unit: words.mm, steps: narrow,
  }));
  return [
    several,
    control(narrow, "paper", words.paper, select("paper", words.paper, options.text("pageSize"), isMobilePdf ? MOBILE_PAPERS : PAPERS)),
    pageSize === "Custom" || pageSize === "Single" ? measure("customWidth", words.width)
      : control(narrow, "orientation", words.orientation, h(Segmented, { key: "orientation", label: words.orientation, along: "well", value: side, options: SIDES })),
    pageSize === "Custom" && measure("customHeight", words.height),
    !isMobilePdf && !separate && control(narrow, "pages", words.pages, select("pages", words.pages, pages, pageOptions(session), id => {
      session.asksRange = id === "some";
      if (session.asksRange) session.focus(narrow ? ".orbit-setting-row input[data-first]" : ".orbit-action-row input[data-first]");
    })),
    !isMobilePdf && !separate && pages.value === "some" && control(narrow, "range", words.range, h(PlainField, {
      key: "range", label: words.range, place: "cell", value: range, placeholder: asWritten("2-5, 8"), problem: session.refuse() ?? undefined, first: session.asksRange,
    })),
    !narrow && !isMobilePdf && !separate && printed && !session.chosen.value.text && sentence(asWritten("{size}"), { size: asWritten(sizeOf(printed.bytes.length)) }, "side"),
  ];
}

function preview(session: ExportSession, module: ExportModule): Child {
  const { isWord, isMarkdown } = session, why = session.failed.value, look = session.look.value, md = session.mdBundle.value, doing = session.doing.value;
  if (session.mobileBatchBlocked) return place("blocked", element => { element.dataset.blocked = ""; });
  const stands = isMarkdown ? md : isWord ? look : session.printed.value;
  return [
    isMarkdown ? place("md", (element, life) => { element.dataset.markdown = ""; drawMarkdownLook(element, life, session, module); })
      : !isWord ? place("pdf", (element, life) => { element.dataset.sheets = ""; session.show(element, life); })
      : look ? place("word", (element, life) => { session.whole.value = drawSheet(element, life, look.found.doc, look.theme, look.formula, look.found.later); })
      : place("blank", () => {}),
    why ? h(FailedState, { key: "failed", cause: fill(words.noLook, { why }), retry: { label: words.again, onPress: () => { session.draw(); } } })
      : (doing || session.drawing.value || !stands) && h(LoadingState, { key: "waits", kind: "inline", label: doing ?? (isWord || isMarkdown ? words.reading : words.drawing), delay: stands && !doing ? PATIENT_MS : 0, deadline: 0 }),
    isWord && look && !session.whole.value && sentence(words.goesOn, {}, "side"),
  ];
}

function optionsFor(session: ExportSession, module: ExportModule): Child {
  const { options, isWord, isMarkdown } = session;
  const mobile = module.wordAdapter.isMobile;
  const note = isMarkdown ? mobile && words.mdVault : isWord ? mobile && (module.canPrint ? words.vaultCanPdf : words.vault) : session.isMobilePdf && words.pdfMobileLimit;
  const groups = isWord || isMarkdown ? mobile ? [] : [saving] : moreFor(session.isMobilePdf);
  const omissions = session.look.value?.found.omissions ?? [], count = omissions.length;
  return [
    note && h(SettingIntro, { key: "where", text: note }),
    session.narrow.value && tools(session, module),
    isWord && count > 0 && [
      h(SettingIntro, { key: "changes", lead: true, text: fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") }) }),
      ...omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side")),
    ],
    ...groups.map(group => options.draw(group)),
    !isWord && !isMarkdown && options.changed.value > 0 && h(Button, { key: "reset", icon: "undo-2", label: words.reset, onPress: () => { options.reset(); } }),
  ];
}

function previewLinkedNotes(paths: readonly string[], module: ExportModule, zh: boolean): Child {
  return h(Native, {
    key: "linked-preview",
    mount: (element, life) => {
      element.classList.add("orbit-export-link-previews");
      const items = paths.slice(0, 12).map(path => {
        const row = previewItem(element, "div", "link-item");
        previewItem(row, "div", "link-path", path);
        return { path, body: previewItem(row, "div", "link-excerpt", "…") };
      });
      if (paths.length > items.length) {
        const extra = paths.length - items.length;
        previewItem(element, "div", "link-more", (zh ? words.moreLinks[0] : words.moreLinks[1]).replace("{count}", String(extra)));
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

function told(session: ExportSession, module: ExportModule): Child {
  if (session.isMarkdown) return markdownAlerts(session);
  if (session.isWord) return null;
  if (session.mobileBatchBlocked) return h(AlertBar, { key: "single", tone: "warn", text: session.refuse()!,
    exits: [{ label: words.useWord, onPress: () => { session.format.value = "docx"; } }] });
  const alerts: Child[] = [];
  if (session.vaultLinks.value) {
    const mode = session.options.text("internalLinks"), paths = session.vaultLinkPaths.value, count = paths.length;
    if (mode.value === "embed") alerts.push(h(AlertBar, { key: "embedded", tone: "ink",
      text: fill(words.linksEmbedded, { count, notes: counted(count, "篇笔记", "linked note", "linked notes") }),
      exits: [{ label: words.pathText, onPress: () => { mode.value = "path"; } }] }));
    else if (mode.value === "obsidian") {
      const preview = { label: words.previewLinks, onPress: popover({ title: words.previewLinks, draw: () => previewLinkedNotes(paths, module, module.ui.host.language.value === "zh") }) };
      const plain = { label: words.plain, onPress: () => { mode.value = "plain"; } };
      alerts.push(h(AlertBar, { key: "links", tone: "warn", text: words.links, exits: paths.length ? [preview, plain] : [plain] }));
    }
  }
  const omitted = pdfOmissionsText(session.pdfOmissions.value);
  if (omitted) alerts.push(h(AlertBar, { key: "omissions", tone: "ink", text: omitted }));
  return alerts.length ? alerts : null;
}

export function openSession(module: ExportModule, files: readonly ExportNoteRef[], title: string, format: Format): void {
  const { here, host } = module.ui, life = host.life.child(), session = new ExportSession(module, life, files, title, format);
  const formats = module.canPrint ? FORMATS : FORMATS.slice(1);
  const layer = openDialog(here, host.life, {
    key: `export:${files.map(({ path }) => path).join("\n")}`, title: fill(words.title, { title }), start: {}, width: "wide", surface: "export.open",
    draw: () => {
      const narrow = session.narrow.value, blocked = session.mobileBatchBlocked;
      if (narrow) return [
        h(ActionRow, { key: "narrow-bar", label: words.view, end: select("format", words.format, session.format, formats) },
          h(Segmented, { key: "tab", label: words.view, along: "row", value: session.tab, options: TABS })),
        session.tab.value === "options" && !blocked ? optionsFor(session, module) : preview(session, module),
        told(session, module),
      ];
      const folds: readonly Fold[] = [{ id: "options", says: words.options, draw: () => optionsFor(session, module) }];
      return [
        h(Segmented, { key: "format", label: words.format, value: session.format, options: formats }),
        !blocked && (!session.isWord || files.length > 1) && h(ActionRow, { key: "tools", label: words.tools }, tools(session, module)),
        preview(session, module),
        !blocked && h(Disclosure, { key: "rare", label: words.rare, place: "export." + session.format.value, folds }),
        told(session, module),
      ];
    },
    save: { label: words.save, run: () => session.save(), refuse: () => session.refuse(), stops: true },
    onClose: () => { life.end(); if (layer) module.dialogs.delete(layer); },
  });
  if (layer) {
    layer.element.classList.add("orbit-export-window");
    const frame = layer.element.querySelector<HTMLElement>(".orbit-dialog") ?? layer.element;
    const syncWidth = () => {
      const width = frame.clientWidth;
      if (width > 0) session.narrow.value = width < NARROW_BELOW_PX;
    };
    syncWidth();
    layer.life.sizes(syncWidth).add(frame);
    session.bindFocus(selector => {
      layer.life.frame(() => {
        layer.element.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      });
    });
    module.dialogs.add(layer);
  } else {
    life.end();
  }
}
