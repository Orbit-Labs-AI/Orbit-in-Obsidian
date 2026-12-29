import type { PdfSettings } from "../../platform/export-adapter.ts";
import { asWritten, derived, h, PlainField, Segmented, Picker, SettingIntro, SettingRow, state, Switch, together, type Child, type Live, type Option, type State, type Words } from "../../ui/index.ts";
import { fontChoices } from "./pdf/layout.ts";
import { DEFAULT_SETTINGS, MAX_PAGE_MM, clamp } from "./pdf/settings.ts";

type Key = keyof PdfSettings;
type Of<T> = { readonly [K in Key]: PdfSettings[K] extends T ? K : never }[Key];
type Choices = Readonly<Record<string, Words>>;
type Line = { readonly name: Words; readonly what?: Words } & (
  | { readonly key: Of<string | number>; readonly choices: Choices; readonly beside?: true }
  | { readonly key: Of<string>; readonly choices: (doc: Document) => Choices; readonly own: true }
  | { readonly key: Of<number>; readonly unit: Words; readonly from: number; readonly to: number }
  | { readonly key: Of<boolean> }
);
type Rule = (now: PdfSettings) => boolean;
export type Group = { readonly id: string; readonly title: Words; readonly says?: Words; readonly lines: readonly (Line & { readonly when?: Rule })[] };

const words = {
  own: ["自定义…", "Custom…"],
} satisfies Record<string, Words>;
const OWN = "=own";
export const sizeOf = (bytes: number) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function previewItem(parent: HTMLElement, tag: string, kind = "", text?: string) {
  const node = parent.ownerDocument.createElement(tag);
  node.className = kind ? "orbit orbit-export-" + kind : "orbit";
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

export const MOBILE_PAPER_CHOICES: Choices = {
  A4: ["A4", "A4"],
  A3: ["A3", "A3"],
  A5: ["A5", "A5"],
  Letter: ["美国信纸", "US Letter"],
  Legal: ["美国法律用纸", "US Legal"],
  Tabloid: ["美国小报", "US Tabloid"],
};

const mm: Words = ["毫米", "mm"];
const side = (key: Of<number>, name: Words) => ({ key, name, unit: mm, from: 0, to: 100, when: (now: PdfSettings) => now.margin === "custom" });
const slots = (): Choices => ({ "": ["不显示", "Nothing"], "{{title}}": ["笔记标题", "Note title"], "{{date}}": ["日期", "Date"], "{{page}}": ["页码", "Page number"], "{{page}} / {{pages}}": ["页码 / 总页数", "Page / total"] });
const slot = (key: Of<string>, name: Words) => ({ key, name, choices: slots, own: true }) as const;
const fonts = (first: Words, cjk: boolean) => (doc: Document): Choices => ({ "": first, ...Object.fromEntries(fontChoices(cjk, doc).map(([id, label]) => [id, asWritten(label)])) });

export const PAPER_CHOICES: Choices = {
  A4: ["A4", "A4"],
  A3: ["A3", "A3"],
  A5: ["A5", "A5"],
  B5: ["B5", "B5"],
  Letter: ["美国信纸", "US Letter"],
  Legal: ["美国法律用纸", "US Legal"],
  Tabloid: ["美国小报", "US Tabloid"],
  Custom: ["自定义大小", "Custom size"],
  Single: ["单张长页", "One long page"],
};

export const SHEET = { customWidth: [30, 3000], customHeight: [30, MAX_PAGE_MM] } as const;

const after = { key: "openAfterExport", name: ["保存后打开", "Open when saved"], what: ["保存完成后，用系统的默认应用打开文件。", "Opens the file with the default application of the system once it is saved."] } as const;

export const more: readonly Group[] = [
  { id: "layout", title: ["边距和缩放", "Margins and scale"], lines: [
    { key: "margin", name: ["页边距", "Margins"], choices: { normal: ["普通", "Normal"], narrow: ["窄", "Narrow"], wide: ["宽", "Wide"], none: ["无", "None"], custom: ["自定义", "Custom"] } },
    side("marginTop", ["上边距", "Top"]), side("marginRight", ["右边距", "Right"]), side("marginBottom", ["下边距", "Bottom"]), side("marginLeft", ["左边距", "Left"]),
    { key: "zoomMode", name: ["纸上的大小", "Size on paper"], what: ["“与笔记逐行一致”会缩放内容，使每一行与 Obsidian 中在同一处换行。", "“Same lines as the note” scales the content so that every line ends where it does in Obsidian."], choices: { manual: ["按比例缩放", "Set a scale"], match: ["与笔记逐行一致", "Same lines as the note"] } },
    { key: "scale", name: ["缩放比例", "Scale"], unit: ["%", "%"], from: 30, to: 200, when: now => now.zoomMode === "manual" },
  ] },
  { id: "content", title: ["内容和配色", "Content and colors"], lines: [
    { key: "theme", name: ["配色", "Colors"], choices: { light: ["浅色", "Light"], dark: ["深色", "Dark"], app: ["与应用一致", "As in the app"] } },
    { key: "pageBackground", name: ["使用主题的背景色", "Background color of the theme"], what: ["不开启时，浅色页面使用白底；深色页面始终保留深色背景。", "When off, light pages use a white background; dark pages always keep their dark background."] },
    { key: "includeTitle", name: ["以文件名为标题", "File name as title"], what: ["在第一页顶部显示文件名。", "Shows the file name at the top of the first page."] },
    { key: "showProperties", name: ["显示笔记属性", "Properties of the note"], what: ["在标题下方列出笔记的属性。", "Lists the properties of the note below the title."] },
    { key: "expandCallouts", name: ["展开折叠的标注", "Open folded callouts"], what: ["关闭时，折叠的标注在文件中只有标题。", "When off, a folded callout has only its title in the file."] },
    { key: "outline", name: ["用标题生成书签", "Bookmarks from headings"], what: ["PDF 阅读器在侧边栏显示书签，点按可以跳转到对应的标题。", "PDF readers show the bookmarks in the sidebar; each one leads to its heading."] },
  ] },
  { id: "breaks", title: ["分页", "Page breaks"], lines: [
    { key: "breakBefore", name: ["另起一页", "Start a new page"], what: ["除了写满一页，还在这些位置开始新的一页。", "Where a new page begins, besides when one is full."], choices: { none: ["仅在写满时", "Only when full"], h1: ["每个一级标题前", "Before heading 1"], h2: ["每个一、二级标题前", "Before heading 1 and 2"], hr: ["每条分隔线处", "At horizontal lines"] } },
    { key: "avoidBreaks", name: ["图片、表格和代码不跨页", "Keep images, tables and code on one page"], what: ["高度超过一页的内容仍会分开。", "What is higher than a page is still divided."] },
    { key: "wrapCode", name: ["代码长行自动换行", "Wrap long lines of code"], what: ["关闭时，超出页面宽度的代码会被截断。", "When off, code that is wider than the page is cut off."] },
    { key: "fitWide", name: ["缩小过宽的表格和公式", "Shrink wide tables and formulas"], what: ["关闭时，超出页面宽度的部分会被截断。", "When off, what is wider than the page is cut off."] },
  ] },
  { id: "header", title: ["页眉和页脚", "Header and footer"], says: ["自定义文字中，{{title}} 代表笔记标题，{{date}} 代表日期，{{page}} 代表页码，{{pages}} 代表总页数。", "In words of your own, {{title}} stands for the title of the note, {{date}} for the date, {{page}} for the page number and {{pages}} for the number of pages."], lines: [
    slot("headerLeft", ["页眉左侧", "Header, left"]), slot("headerCenter", ["页眉中间", "Header, center"]), slot("headerRight", ["页眉右侧", "Header, right"]),
    slot("footerLeft", ["页脚左侧", "Footer, left"]), slot("footerCenter", ["页脚中间", "Footer, center"]), slot("footerRight", ["页脚右侧", "Footer, right"]),
    { key: "hfFontSize", name: ["文字大小", "Text size"], beside: true, choices: { 8: ["小", "S"], 9: ["中", "M"], 11: ["大", "L"] } },
  ] },
  { id: "fonts", title: ["字体", "Fonts"], lines: [
    { key: "fontFamily", name: ["正文字体", "Text font"], choices: fonts(["与笔记相同", "Same as the note"], false), own: true },
    { key: "cjkFont", name: ["中日韩字体", "Chinese, Japanese, Korean"], what: ["用于正文字体中没有的中文、日文和韩文字符。", "For Chinese, Japanese and Korean characters that the text font does not have."], choices: fonts(["自动选择", "Chosen for you"], true), own: true },
    { key: "fontSize", name: ["正文字号", "Text size"], choices: { 0: ["与笔记相同", "Same as the note"], ...Object.fromEntries([12, 13, 14, 15, 16, 17, 18, 20].map(size => [size, [`${size} 像素`, `${size} px`] as const])) } },
  ] },
  { id: "links", title: ["链接和保存", "Links and saving"], lines: [
    { key: "internalLinks", name: ["指向其他笔记的链接", "Links to other notes"], what: ["在 Obsidian 中打开的链接包含仓库名称和笔记路径。", "Links that open in Obsidian contain the name of the vault and the paths of notes."], choices: { obsidian: ["在 Obsidian 中打开", "Open in Obsidian"], plain: ["仅保留文字", "Text only"], path: ["路径文字", "Path text"], embed: ["嵌入链接笔记预览", "Embed linked notes"] } },
    { key: "usePrintStyles", name: ["主题的打印样式", "Print styles of the theme"], what: ["同时应用主题和 CSS 代码片段中专为打印准备的样式。", "Also applies the styles that the theme and your CSS snippets keep for printing."] },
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
export const saving: Group = { id: "saving", title: ["保存后", "After saving"], lines: [after] };
const folded: readonly Key[] = more.flatMap(({ lines }) => lines.map(({ key }) => key));
const typed = (value: PdfSettings[Key]) => typeof value === "number" ? String(value) : value;

export const through = (read: () => string, write: (id: string) => void) => ({ peek: read, get value() { return read(); }, set value(id: string) { write(id); } }) as State<string>;

export function control(narrow: boolean, key: string, label: Words, child: Child): Child {
  return narrow ? h(SettingRow, { key, label }, child) : child;
}

export function select(key: string, label: Words, value: State<string>, options: readonly Option[], pick?: (id: string) => void): Child {
  const blank = options.find(option => option.id === "");
  return h(Picker, { key, label, value, options, place: "cell", ...blank && { placeholder: blank.label },
    ...pick && { onPick: ({ id }) => { pick(id); } } });
}

export class Options {
  readonly now: Live<PdfSettings>;
  readonly changed: Live<number>;
  readonly #fields: Readonly<Record<Key, State<string | boolean>>>;
  readonly #typing = state<Key | null>(null);
  readonly #doc: Document;
  readonly #onFocus: ((selector: string) => void) | undefined;

  constructor(start: PdfSettings, doc: Document, onFocus?: (selector: string) => void) {
    this.#doc = doc;
    this.#onFocus = onFocus;
    this.#fields = Object.fromEntries(Object.entries(start).map(([key, value]) => [key, state(typed(value))])) as unknown as Record<Key, State<string | boolean>>;
    const limits = new Map<Key, readonly [from: number, to: number]>([...Object.entries(SHEET) as [Key, readonly [number, number]][], ...more.flatMap(({ lines }) => lines.flatMap(line => "from" in line ? [[line.key as Key, [line.from, line.to]] as const] : []))]);
    const read = (key: Key) => {
      const { value } = this.#fields[key], normal = DEFAULT_SETTINGS[key], limit = limits.get(key);
      if (typeof normal !== "number") return value;
      const number = value === "" ? NaN : Number(value);
      return !Number.isFinite(number) ? normal : limit ? clamp(number, ...limit) : number;
    };
    this.now = derived(() => Object.fromEntries(Object.keys(this.#fields).map(key => [key, read(key as Key)])) as unknown as PdfSettings);
    this.changed = derived(() => folded.filter(key => this.now.value[key] !== DEFAULT_SETTINGS[key]).length);
  }

  text(key: Of<string | number>) { return this.#fields[key] as State<string>; }
  flag(key: Of<boolean>) { return this.#fields[key] as State<boolean>; }
  reset() { together(() => { for (const key of folded) this.#restore(key); }); }
  #restore(key: Key) { this.#fields[key].value = typed(DEFAULT_SETTINGS[key]) as string | boolean; if (this.#typing.peek() === key) this.#typing.value = null; }

  draw({ id, title, says, lines }: Group): Child {
    const now = this.now.value;
    return [
      h(SettingIntro, { key: id, text: title, lead: true }),
      says && h(SettingIntro, { key: id + "-note", text: says }),
      ...lines.filter(({ when }) => !when || when(now)).map(line => {
        const { key, name, what } = line;
        if (!("choices" in line || "unit" in line)) return h(Switch, { key, label: name, on: this.flag(line.key),
          ...what && { note: what }, ...now[key] !== DEFAULT_SETTINGS[key] && { onReset: () => { this.#restore(key); } } });
        return [h(SettingRow, { key, label: name }, this.#control(line)), what && h(SettingIntro, { key: key + "-note", text: what })];
      }),
    ];
  }

  #control(line: Exclude<Line, { readonly key: Of<boolean> }>): Child {
    const { name: label } = line;
    if ("unit" in line) return h(PlainField, { label, place: "cell", value: this.text(line.key), kind: "number", min: line.from, max: line.to, unit: line.unit, steps: true });
    const value = this.text(line.key), choices = "own" in line ? line.choices(this.#doc) : line.choices, options = Object.entries(choices).map(([id, label]): Option => ({ id, label }));
    if (!("own" in line)) return line.beside ? h(Segmented, { label, along: "well", value, options }) : select(line.key, label, value, options);
    const { key } = line, isAsked = this.#typing.value === key, isOwn = isAsked || !Object.hasOwn(choices, value.value), all: readonly Option[] = [...options, { id: OWN, label: words.own }];
    return [
      select("choices", label, through(() => isOwn ? OWN : value.value, () => {}), all, id => {
        together(() => { this.#typing.value = id === OWN ? key : null; if (id !== OWN) value.value = id; });
        if (id === OWN) this.#onFocus?.(".orbit-setting-line input[data-first]");
      }),
      isOwn && h(PlainField, { key: "own", label, place: "cell", value, first: isAsked }),
    ];
  }
}
