import type { ExportNoteRef } from "../../platform/export-adapter.ts";
import { ActionRow, asWritten, Button, counted, Disclosure, FailedState, fill, h, LoadingState, Native, openDialog, PlainField, Segmented, sentence, SettingRow, SettingSection, SettingSelect, type Child, type Fold, type Life, type Option, type State, type Words } from "../../ui/index.ts";
import type { ExportModule } from "./module.ts";
import { more, PAPER_CHOICES, saving, SHEET, through } from "./options.ts";
import { ExportSession, type Format } from "./session.ts";
import { drawSheet } from "./sheet.ts";

const words = {
  title: ["导出“{title}”", "Export {title}"],
  save: ["导出", "Export"],
  format: ["格式", "Format"],
  view: ["视图", "View"],
  preview: ["预览", "Preview"],
  tools: ["纸张和页面", "Paper and pages"],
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
  linksName: ["指向其他笔记的链接", "Links to other notes"],
  plain: ["仅保留文字", "Keep the text only"],
  changes: ["Word 中有 {count} 处不同", "{things} in Word"],
  goesOn: ["预览到此为止，导出的文件包含全部内容。", "The preview ends here; the file holds all of the content."],
  vault: ["Word 文件保存在这个仓库中。", "The Word file is saved in this vault."],
  drawing: ["正在排版…", "Laying out the pages…"],
  reading: ["正在读取笔记…", "Reading the notes…"],
  noLook: ["无法生成预览：{why}", "Could not generate preview: {why}"],
  again: ["重试", "Try again"],
} satisfies Record<string, Words>;

const LOOK = "orbit-export-look";
const PATIENT_MS = 400;
const NARROW_BELOW_PX = 860;
const PAPERS = Object.entries(PAPER_CHOICES).map(([id, label]) => ({ id, label }));
const FORMATS: readonly Option[] = [{ id: "pdf", label: asWritten("PDF") }, { id: "docx", label: asWritten("Word") }];
const TABS: readonly Option[] = [{ id: "preview", label: words.preview }, { id: "options", label: words.options }];
const SEVERAL: readonly Option[] = [{ id: "merge", label: words.merge }, { id: "separate", label: words.separate }];
const SIDES: readonly Option[] = [{ id: "portrait", label: words.portrait }, { id: "landscape", label: words.landscape }];
const sizeOf = (bytes: number) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const pagesOf = (count: number) => counted(count, "页", "page", "pages");
const place = (key: string, fill: (element: HTMLElement, life: Life) => void) => h(Native, { key, mount: (element, life) => { element.classList.add(LOOK); fill(element, life); } });
const select = (key: string, label: Words, value: State<string>, options: readonly Option[], then?: (id: string) => void) =>
  h(SettingSelect, { key, label, value, options, onPick: id => { then?.(id); value.value = id; } });

function pageOptions(session: ExportSession): readonly Option[] {
  const printed = session.printed.value;
  return [{ id: "all", label: printed ? fill(words.allOf, { pages: pagesOf(printed.info.pages) }) : words.all }, { id: "some", label: words.some }];
}

function tools(session: ExportSession): Child {
  const { options, isWord, separate, pages, range } = session, { pageSize } = options.now.value, printed = session.printed.value;
  const isWide = options.flag("landscape"), side = through(() => isWide.value ? "landscape" : "portrait", id => { isWide.value = id === "landscape"; });
  const hasOwnSize = pageSize === "Custom" || pageSize === "Single";
  const measure = (key: keyof typeof SHEET, label: Words) => h(PlainField, { key, label, place: "cell", value: options.text(key), kind: "number", min: SHEET[key][0], max: SHEET[key][1], unit: words.mm });
  const controls = [
    session.files.length > 1 && select("several", words.several, options.text("multiMode"), SEVERAL),
    ...isWord ? [] : [
      select("paper", words.paper, options.text("pageSize"), PAPERS),
      hasOwnSize ? measure("customWidth", words.width)
        : h(Segmented, { key: "orientation", label: words.orientation, along: "well", value: side, options: SIDES }),
      pageSize === "Custom" && measure("customHeight", words.height),
      !separate && select("pages", words.pages, pages, pageOptions(session), id => {
        session.asksRange = id === "some";
        if (id === "some") session.focus(".orbit-action-row input[data-first]");
      }),
      !separate && pages.value === "some" && h(PlainField, { key: "range", label: words.range, place: "cell", value: range, placeholder: asWritten("2-5, 8"), problem: session.refuse() ?? undefined, first: session.asksRange }),
    ],
  ].filter(Boolean);
  const size = !isWord && !separate && printed && !session.chosen.value.text && sentence(asWritten("{size}"), { size: asWritten(sizeOf(printed.bytes.length)) }, "side");
  return controls.length > 0 && h(ActionRow, { key: "tools", label: words.tools, ...size && { end: size } }, controls);
}

function narrowOptions(session: ExportSession, module: ExportModule): Child {
  const { options, isWord, separate, pages, range } = session, { pageSize } = options.now.value;
  const isWide = options.flag("landscape"), side = through(() => isWide.value ? "landscape" : "portrait", id => { isWide.value = id === "landscape"; });
  const hasOwnSize = pageSize === "Custom" || pageSize === "Single";
  const measure = (key: keyof typeof SHEET, label: Words) => h(PlainField, { key, label, place: "settings", value: options.text(key), kind: "number", min: SHEET[key][0], max: SHEET[key][1], unit: words.mm, steps: true });
  const toolRows = [
    session.files.length > 1 && h(SettingRow, { key: "several", name: words.several }, select("several", words.several, options.text("multiMode"), SEVERAL)),
    ...isWord ? [] : [
      h(SettingRow, { key: "paper", name: words.paper }, select("paper", words.paper, options.text("pageSize"), PAPERS)),
      hasOwnSize
        ? h(SettingRow, { key: "width", name: words.width }, measure("customWidth", words.width))
        : h(SettingRow, { key: "orientation", name: words.orientation }, h(Segmented, { key: "orientation", label: words.orientation, along: "well", value: side, options: SIDES })),
      pageSize === "Custom" && h(SettingRow, { key: "height", name: words.height }, measure("customHeight", words.height)),
      !separate && h(SettingRow, { key: "pages", name: words.pages }, [
        select("pages", words.pages, pages, pageOptions(session), id => {
          session.asksRange = id === "some";
          if (id === "some") session.focus(".orbit-setting-row input[data-first]");
        }),
        pages.value === "some" && h(PlainField, { key: "range", label: words.range, place: "settings", value: range, placeholder: asWritten("2-5, 8"), problem: session.refuse() ?? undefined, first: session.asksRange }),
      ]),
    ],
  ].filter(Boolean);
  const omissions = session.look.value?.found.omissions ?? [], { length: count } = omissions;
  return [
    toolRows.length > 0 && h(SettingSection, { key: "tools", title: words.tools }, toolRows),
    ...isWord
      ? [
          count > 0 && h(SettingSection, { key: "changes", title: fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") }) },
            omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side"))),
          !module.wordAdapter.isMobile && options.draw(saving),
        ]
      : [
          ...more.map(group => options.draw(group)),
          options.changed.value > 0 && h(Button, { key: "reset", icon: "undo-2", label: words.reset, onPress: () => { options.reset(); } }),
        ],
  ];
}

function preview(session: ExportSession): Child {
  const { isWord } = session, why = session.failed.value, look = session.look.value, doing = session.doing.value, stands = isWord ? look : session.printed.value;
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
  const rows = (groups: typeof more) => ({ id: "options", says: words.options, draw: () => [
    ...groups.map(group => options.draw(group)),
    options.changed.value > 0 && h(Button, { key: "reset", icon: "undo-2", label: words.reset, onPress: () => { options.reset(); } }),
  ] });
  if (!isWord) return [rows(more)];
  return [
    ...count ? [{ id: "changes", says: fill(words.changes, { count, things: counted(count, "处不同", "difference", "differences") }), draw: () => omissions.map(({ message: { zh, en } }) => sentence(asWritten("{what}"), { what: [zh, en] as Words }, "side")) }] : [],
    ...module.wordAdapter.isMobile ? [] : [rows([saving])],
  ];
}

function told({ options, isWord, vaultLinks }: ExportSession, module: ExportModule): Child {
  const plain = options.text("internalLinks");
  if (isWord) return module.wordAdapter.isMobile && sentence(words.vault, {}, "side");
  return plain.value === "obsidian" && vaultLinks.value > 0
    && h(ActionRow, { key: "links", label: words.linksName }, sentence(words.links, {}, "side"), h(Button, { label: words.plain, onPress: () => { plain.value = "plain"; } }));
}

export function openSession(module: ExportModule, files: readonly ExportNoteRef[], title: string, format: Format): void {
  const { here, host } = module.ui, life = host.life.child(), session = new ExportSession(module, life, files, title, format);
  const layer = openDialog(here, host.life, {
    key: `export:${files.map(({ path }) => path).join("\n")}`, title: fill(words.title, { title }), start: {}, width: "wide",
    draw: () => {
      if (session.narrow.value) {
        const hasOptions = !session.isWord || !module.wordAdapter.isMobile || session.files.length > 1 || (session.look.value?.found.omissions.length ?? 0) > 0;
        const bar = hasOptions
          ? h(ActionRow, {
              key: "narrow-bar",
              label: words.view,
              ...module.canPrint && { end: select("format", words.format, session.format, FORMATS) },
            }, h(Segmented, { key: "tab", label: words.view, along: "row", value: session.tab, options: TABS }))
          : module.canPrint && h(ActionRow, { key: "narrow-bar", label: words.format }, select("format", words.format, session.format, FORMATS));
        return [
          bar,
          ...(hasOptions && session.tab.value === "options"
            ? [told(session, module), narrowOptions(session, module)]
            : [preview(session), told(session, module)]),
        ];
      }
      return [
        module.canPrint && h(Segmented, { key: "format", label: words.format, value: session.format, options: FORMATS }),
        tools(session),
        preview(session),
        h(Disclosure, { key: "rare", label: words.rare, place: session.isWord ? "export.word" : "export.pdf", folds: folds(session, module) }),
        told(session, module),
      ];
    },
    save: { label: words.save, run: () => session.save(), refuse: () => session.refuse(), stops: true },
    onClose: () => { life.end(); if (layer) module.dialogs.delete(layer); },
  });
  if (layer) {
    const syncWidth = () => {
      const width = layer.element.clientWidth;
      if (width > 0) session.narrow.value = width < NARROW_BELOW_PX;
    };
    syncWidth();
    layer.life.sizes(syncWidth).add(layer.element);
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
