import type { PdfSettings } from "../../platform/export-adapter.ts";
import { asWritten, derived, EditableWord, fill, h, PickerList, PlainField, PropertyList, sentence, state, Switch, together, type Change, type Child, type Live, type Place, type Property, type State, type Words } from "../../ui/index.ts";
import { fontChoices } from "./pdf/layout.ts";
import { DEFAULT_SETTINGS, MAX_PAGE_MM, clamp } from "./pdf/settings.ts";

type Key = keyof PdfSettings;
type Of<T> = { readonly [K in Key]: PdfSettings[K] extends T ? K : never }[Key];
type Choices = Readonly<Record<string, Words>>;
type Line =
  | { readonly key: Of<string | number>; readonly name: Words; readonly choices: Choices }
  | { readonly key: Of<string>; readonly name: Words; readonly choices: (doc: Document) => Choices; readonly own: true }
  | { readonly key: Of<number>; readonly name: Words; readonly unit: Words; readonly from: number; readonly to: number }
  | { readonly key: Of<boolean>; readonly name: Words; readonly turns: readonly [off: Words, on: Words] }
  | { readonly key: Of<boolean>; readonly name: Words; readonly note?: Words };
type Rule = (now: PdfSettings) => boolean;
export type Group = { readonly id: string; readonly title: Words; readonly says?: () => Child; readonly lines: readonly (Line & { readonly when?: Rule })[] };

export const sizeOf = (bytes: number) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
export const word = (key: string, name: Words, change: Change, value?: Words, wrong?: Words | null) => h(EditableWord, { key, name, change, ...value && { value }, ...wrong && { wrong } });

export const listed = (facts: readonly Place[]) => {
  const names = facts.map((_, index) => `{fact${index}}`);
  return sentence([names.join("，"), names.join(", ")] as Words, Object.fromEntries(facts.map((fact, index) => [`fact${index}`, fact])), "side");
};

export function several(options: Options) {
  return word("several", ["多篇笔记", "Several notes"], {
    options: [
      { id: "merge", label: ["合并为一个文件", "One file"] },
      { id: "separate", label: ["每篇笔记一个文件", "One file for each note"] },
    ],
    value: options.text("multiMode"),
  });
}

export function previewItem(parent: HTMLElement, tag: string, kind = "", text?: string) {
  const node = parent.ownerDocument.createElement(tag);
  node.className = kind ? "orbit orbit-export-" + kind : "orbit";
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

const mm: Words = ["毫米", "mm"];
const side = (key: Of<number>, name: Words) => ({ key, name, unit: mm, from: 0, to: 100, when: (now: PdfSettings) => now.margin === "custom" });
const slots = (): Choices => ({ "": ["不显示", "Nothing"], "{{title}}": ["笔记标题", "Note title"], "{{date}}": ["日期", "Date"], "{{page}}": ["页码", "Page number"], "{{page}} / {{pages}}": ["页码 / 总页数", "Page / total"] });
const slot = (key: Of<string>, name: Words) => ({ key, name, choices: slots, own: true }) as const;
const fonts = (first: Words, cjk: boolean) => (doc: Document): Choices => ({ "": first, ...Object.fromEntries(fontChoices(cjk, doc).map(([id, label]) => [id, asWritten(label)])) });

export const MOBILE_PAPER_CHOICES: Choices = {
  A4: ["A4", "A4"],
  A3: ["A3", "A3"],
  A5: ["A5", "A5"],
  Letter: ["美国信纸", "US Letter"],
  Legal: ["美国法律用纸", "US Legal"],
  Tabloid: ["美国小报", "US Tabloid"],
};

export const PAPER_CHOICES: Choices = {
  ...MOBILE_PAPER_CHOICES,
  B5: ["B5", "B5"],
  Custom: ["自定义大小", "Custom size"],
  Single: ["单张长页", "One long page"],
};

export const paper: Group = { id: "paper", title: ["纸张", "Paper"], lines: [
  { key: "pageSize", name: ["纸张", "Paper"], choices: PAPER_CHOICES },
  { key: "customWidth", name: ["宽度", "Width"], unit: mm, from: 30, to: 3000, when: now => now.pageSize === "Custom" || now.pageSize === "Single" },
  { key: "customHeight", name: ["高度", "Height"], unit: mm, from: 30, to: MAX_PAGE_MM, when: now => now.pageSize === "Custom" },
  { key: "landscape", name: ["方向", "Orientation"], turns: [["纵向", "Portrait"], ["横向", "Landscape"]], when: now => now.pageSize !== "Custom" && now.pageSize !== "Single" },
] };

const after = { key: "openAfterExport", name: ["保存后打开", "Open when saved"] } as const;

export const more: readonly Group[] = [
  { id: "layout", title: ["边距和缩放", "Margins and scale"], lines: [
    { key: "margin", name: ["页边距", "Margins"], choices: { normal: ["普通", "Normal"], narrow: ["窄", "Narrow"], wide: ["宽", "Wide"], none: ["无", "None"], custom: ["自定义", "Custom"] } },
    side("marginTop", ["上边距", "Top"]), side("marginRight", ["右边距", "Right"]), side("marginBottom", ["下边距", "Bottom"]), side("marginLeft", ["左边距", "Left"]),
    { key: "zoomMode", name: ["纸上的大小", "Size on paper"], choices: { manual: ["按比例缩放", "Set a scale"], match: ["与笔记逐行一致", "Same lines as the note"] } },
    { key: "scale", name: ["缩放比例", "Scale"], unit: ["%", "%"], from: 30, to: 200, when: now => now.zoomMode === "manual" },
  ] },
  { id: "content", title: ["内容和配色", "Content and colors"], lines: [
    { key: "theme", name: ["配色", "Colors"], choices: { light: ["浅色", "Light"], dark: ["深色", "Dark"], app: ["与应用一致", "As in the app"] } },
    { key: "pageBackground", name: ["使用主题的背景色", "Background color of the theme"], note: ["不开启时，浅色页面使用白底；深色页面始终保留深色背景。", "When off, light pages use a white background; dark pages always keep their dark background."] },
    { key: "includeTitle", name: ["以文件名为标题", "File name as title"] },
    { key: "showProperties", name: ["显示笔记属性", "Properties of the note"] },
    { key: "expandCallouts", name: ["展开折叠的标注", "Open folded callouts"] },
    { key: "outline", name: ["用标题生成书签", "Bookmarks from headings"], note: ["PDF 阅读器在侧边栏显示它们。", "PDF readers show them in their sidebar."] },
  ] },
  { id: "breaks", title: ["分页", "Page breaks"], lines: [
    { key: "breakBefore", name: ["另起一页", "Start a new page"], choices: { none: ["仅在写满时", "Only when full"], h1: ["每个一级标题前", "Before heading 1"], h2: ["每个一、二级标题前", "Before heading 1 and 2"], hr: ["每条分隔线处", "At horizontal lines"] } },
    { key: "avoidBreaks", name: ["图片、表格和代码不跨页", "Keep images, tables and code on one page"] },
    { key: "wrapCode", name: ["代码长行自动换行", "Wrap long lines of code"] },
    { key: "fitWide", name: ["缩小过宽的表格和公式", "Shrink wide tables and formulas"] },
  ] },
  { id: "header", title: ["页眉和页脚", "Header and footer"], says: () => sentence(
    ["也可以输入自己的文字，其中 {title} 是笔记名称，{date} 是今天，{page} 是页码，{pages} 是总页数。", "You can type your own text: {title} is the note's name, {date} is today, {page} is the page number and {pages} the number of pages."],
    { title: asWritten("{{title}}"), date: asWritten("{{date}}"), page: asWritten("{{page}}"), pages: asWritten("{{pages}}") }, "side"), lines: [
    slot("headerLeft", ["页眉左侧", "Header, left"]), slot("headerCenter", ["页眉中间", "Header, center"]), slot("headerRight", ["页眉右侧", "Header, right"]),
    slot("footerLeft", ["页脚左侧", "Footer, left"]), slot("footerCenter", ["页脚中间", "Footer, center"]), slot("footerRight", ["页脚右侧", "Footer, right"]),
    { key: "hfFontSize", name: ["文字大小", "Text size"], choices: { 8: ["小", "Small"], 9: ["中", "Medium"], 11: ["大", "Large"] } },
  ] },
  { id: "fonts", title: ["字体", "Fonts"], lines: [
    { key: "fontFamily", name: ["正文字体", "Text font"], choices: fonts(["与笔记相同", "Same as the note"], false), own: true },
    { key: "cjkFont", name: ["中日韩字体", "Chinese, Japanese, Korean"], choices: fonts(["自动选择", "Chosen for you"], true), own: true },
    { key: "fontSize", name: ["正文字号", "Text size"], choices: { 0: ["与笔记相同", "Same as the note"], ...Object.fromEntries([12, 13, 14, 15, 16, 17, 18, 20].map(size => [size, [`${size} 像素`, `${size} px`] as const])) } },
  ] },
  { id: "links", title: ["链接和保存", "Links and saving"], lines: [
    { key: "internalLinks", name: ["指向其他笔记的链接", "Links to other notes"], choices: { obsidian: ["在 Obsidian 中打开", "Open in Obsidian"], plain: ["仅保留文字", "Text only"], path: ["路径文字", "Path text"], embed: ["嵌入链接笔记预览", "Embed linked notes"] } },
    { key: "usePrintStyles", name: ["主题的打印样式", "Print styles of the theme"], note: ["加上主题和 CSS 片段专为打印准备的样式。", "Adds what the theme and your snippets keep for printing."] },
    after,
  ] },
];
const MOBILE_OMITTED_LINES = new Set<Key>(["outline", "openAfterExport"]);
export function moreFor(mobilePdf: boolean): readonly Group[] {
  if (!mobilePdf) return more;
  return more
    .filter(group => group.id !== "header")
    .map(group => ({ ...group, lines: group.lines.filter(line => !MOBILE_OMITTED_LINES.has(line.key)) }));
}
/** What a Word file has to choose from: everything else follows the note. */
export const saving: Group = { id: "saving", title: ["保存后", "After saving"], lines: [after] };
const folded: readonly Key[] = more.flatMap(({ lines }) => lines.map(({ key }) => key));

/** Every option as a value that a control writes. Numbers are kept as they are typed, and read within their limits. */
export class Options {
  readonly now: Live<PdfSettings>;
  readonly changed: Live<number>;
  readonly #fields: Readonly<Record<Key, State<string | boolean>>>;
  readonly #asked = state("");
  readonly #doc: Document;

  /** `doc` belongs to the window whose fonts are offered. */
  constructor(start: PdfSettings, doc: Document) {
    this.#doc = doc;
    const text = (value: PdfSettings[Key]) => typeof value === "number" ? String(value) : value;
    this.#fields = Object.fromEntries(Object.entries(start).map(([key, value]) => [key, state(text(value))])) as unknown as Record<Key, State<string | boolean>>;
    const limits = new Map([paper, ...more].flatMap(({ lines }) => lines.flatMap(line => "from" in line ? [[line.key as Key, line] as const] : [])));
    const read = (key: Key) => {
      const { value } = this.#fields[key], normal = DEFAULT_SETTINGS[key], limit = limits.get(key);
      if (typeof normal !== "number") return value;
      const number = value === "" ? NaN : Number(value);
      return !Number.isFinite(number) ? normal : limit ? clamp(number, limit.from, limit.to) : number;
    };
    this.now = derived(() => Object.fromEntries(Object.keys(this.#fields).map(key => [key, read(key as Key)])) as unknown as PdfSettings);
    this.changed = derived(() => folded.filter(key => this.now.value[key] !== DEFAULT_SETTINGS[key]).length);
  }

  text(key: Of<string | number>) { return this.#fields[key] as State<string>; }
  flag(key: Of<boolean>) { return this.#fields[key] as State<boolean>; }
  reset() { together(() => { for (const key of folded) this.#fields[key].value = typeof DEFAULT_SETTINGS[key] === "number" ? String(DEFAULT_SETTINGS[key]) : DEFAULT_SETTINGS[key] as string | boolean; }); }

  draw({ id, title, says, lines }: Group, first: readonly Property[] = []): Child {
    const shown = lines.filter(({ when }) => !when || when(this.now.value)), words = [...first, ...shown.flatMap(line => this.#word(line) ?? [])];
    return [
      words.length > 0 && h(PropertyList, { key: id, label: title, properties: words }),
      ...shown.map(line => "choices" in line || "unit" in line || "turns" in line ? null : h(Switch, { key: line.key, label: line.name, on: this.flag(line.key), ...(line.note && { note: line.note }) })),
      says?.(),
    ];
  }

  #word(line: Line): Property | null {
    const { key: id, name } = line;
    if ("own" in line) {
      const now = this.text(line.key), choices = line.choices(this.#doc);
      return { id, name, value: choices[now.value] ?? asWritten(now.value), change: { slip: close => this.#pick(name, now, choices, close) } };
    }
    if ("choices" in line) {
      const options = Object.entries(line.choices).map(([id, label]) => ({ id, label }));
      return { id, name, change: { options, value: this.text(line.key) } };
    }
    if ("unit" in line) {
      const { key, unit, from, to } = line;
      return { id, name, value: fill(["{number} {unit}", "{number} {unit}"], { number: this.now.value[key], unit }), change: { slip: close => h(PlainField, { label: name, value: this.text(key), kind: "number", min: from, max: to, unit, first: true, onCommit: close }) } };
    }
    if ("turns" in line) {
      const on = this.flag(line.key);
      return { id, name, value: line.turns[on.value ? 1 : 0], change: { turn: () => { on.value = !on.peek(); } } };
    }
    return null;
  }

  #pick(label: Words, now: State<string>, choices: Choices, close: () => void): Child {
    const take = (value: string) => { now.value = value; this.#asked.value = ""; close(); };
    return h(PickerList, { spec: {
      label, kind: "generic", workspace: "personal", wakeableOnly: false, multiple: false, showSearch: true, inline: false, query: this.#asked,
      options: Object.entries({ ...(Object.hasOwn(choices, now.value) ? {} : { [now.value]: asWritten(now.value) }), ...choices }).map(([id, label]) => ({ id: `=${id}`, label })),
      selectedIds: () => [`=${now.value}`], onSelect: ({ id }) => { take(id.slice(1)); }, onCreate: take,
      onClose: () => { this.#asked.value = ""; close(); },
    } });
  }
}
