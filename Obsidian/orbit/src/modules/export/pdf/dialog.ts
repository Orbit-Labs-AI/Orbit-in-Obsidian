import type {
  DebouncedFn,
  ExportHostAdapter,
  ExportModalHandle,
  ExportNoteRef,
  PdfPrintOptions,
  PdfSettings,
} from "../../../platform/export-adapter.ts";
import { PrintDocument, sleep, type PdfEngineHost } from "./engine.ts";
import { isZhLanguage, type TranslateFn } from "./i18n.ts";
import { fontChoices, num, parsePageRange } from "./layout.ts";
import { PdfPreview, type PdfPreviewInfo } from "./preview.ts";
import { DEFAULT_SETTINGS, MAX_PAGE_MM, PLUGIN_KEYS, clamp, settingsKey } from "./settings.ts";

export type ExportDialogFormat = "pdf" | "docx";

interface Bilingual {
  readonly zh: string;
  readonly en: string;
}

interface ExportDialogOmission {
  readonly kind: string;
  readonly count: number;
  readonly message: Bilingual;
}

export interface ExportDialogWordSummary {
  readonly title: string;
  readonly language: string;
  readonly fileName: string;
  readonly stats: {
    readonly notes: number;
    readonly headings: number;
    readonly tables: number;
    readonly formulas: number;
    readonly pictures: number;
    readonly footnotes: number;
  };
  readonly omissions: readonly ExportDialogOmission[];
}

export interface ExportDialogWordSupport {
  readonly pdfAvailable: boolean;
  readonly canOpenAfterExport: boolean;
  inspect(files: readonly ExportNoteRef[], title: string): Promise<ExportDialogWordSummary>;
  exportNotes(options: {
    readonly files: readonly ExportNoteRef[];
    readonly title: string;
    readonly multiMode: "merge" | "separate";
    readonly openAfterExport: boolean;
    readonly onProgress?: (done: number, total: number) => void;
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly written: readonly string[];
    readonly bytes: number;
    readonly omissions: readonly ExportDialogOmission[];
    readonly remarks: readonly Bilingual[];
  }>;
}

export interface ExportDialogOwner {
  readonly adapter: ExportHostAdapter;
  readonly engineHost: PdfEngineHost;
  readonly dialogs: Set<ExportDialogController>;
  readonly settings: PdfSettings;
  readonly t: TranslateFn;
  readonly word?: ExportDialogWordSupport;
  rememberSettings(settings: PdfSettings | null, dir?: string): Promise<void>;
  exportSeparately(
    files: readonly ExportNoteRef[],
    settings: PdfSettings,
    folder: string,
    options?: { onProgress?: (index: number, total: number) => void; stopped?: () => boolean },
  ): Promise<{ count: number; failed: { file: ExportNoteRef; error: unknown }[] }>;
  createDocument(files: readonly ExportNoteRef[], title: string): PrintDocument;
}

const CUSTOM = "\u0000c";
const SIDES = ["Left", "Center", "Right"] as const;

type Pair = readonly [string, string];

function pairs(spec: string): Pair[] {
  return spec.split(",").map(item => {
    const [val = "", label] = item.split("|");
    return [val, label || val] as const;
  });
}

const SLOT_OPTS = pairs("|Nothing,{{title}}|Note title,{{date}}|Date,{{page}}|Page number,{{page}} / {{pages}}|Page / total");

type RowSpec =
  | readonly ["sel", string, keyof PdfSettings, string]
  | readonly ["seg", string, keyof PdfSettings, string, 1?]
  | readonly ["tog", string, keyof PdfSettings, string?]
  | readonly ["dim"]
  | readonly ["w1"]
  | readonly ["ori"]
  | readonly ["m4"]
  | readonly ["scale"]
  | readonly ["hf"]
  | readonly ["fnt", string, keyof PdfSettings, string, 0 | 1, string?];

type SectionSpec = readonly [title: string, open: 0 | 1, rows: readonly RowSpec[]];

const SPEC: readonly SectionSpec[] = [
  ["Paper", 1, [
    ["sel", "Size", "pageSize", "A4,A3,A5,B5,Letter,Legal,Tabloid,Custom|Custom size,Single|One long page"],
    ["dim"],
    ["w1"],
    ["ori"],
    ["sel", "Margins", "margin", "normal|Normal,narrow|Narrow,wide|Wide,none|No margins,custom|Custom margins"],
    ["m4"],
    ["seg", "Text size on paper", "zoomMode", "manual|Set a scale,match|Same lines as the note"],
    ["scale"],
  ]],
  ["Content", 1, [
    ["tog", "File name as title", "includeTitle"],
    ["tog", "Properties of the note", "showProperties"],
    ["tog", "Bookmarks from headings", "outline", "The PDF gets an outline that readers show in their sidebar."],
    ["tog", "Open folded callouts", "expandCallouts"],
    ["seg", "Colors", "theme", "light|Light,dark|Dark,app|As in the app"],
    ["tog", "Page in the theme's background color", "pageBackground"],
  ]],
  ["Page breaks and fit", 0, [
    ["sel", "Start a new page", "breakBefore", "none|Only when a page is full,h1|Before each heading 1,h2|Before each heading 1 and 2,hr|At each horizontal line"],
    ["tog", "Keep images, tables and code blocks on one page", "avoidBreaks"],
    ["tog", "Wrap long lines of code", "wrapCode"],
    ["tog", "Shrink wide tables and formulas to the page", "fitWide"],
  ]],
  ["Header and footer", 1, [
    ["hf"],
    ["seg", "Size of this text", "hfFontSize", "8|Small,9|Medium,11|Large", 1],
  ]],
  ["Fonts", 0, [
    ["fnt", "Text font", "fontFamily", "Same as the note", 0],
    ["fnt", "Font for Chinese, Japanese and Korean", "cjkFont", "Chosen for you", 1, "Used where the text font has no such characters."],
    ["sel", "Text size", "fontSize", "0|Same as the note," + [12, 13, 14, 15, 16, 17, 18, 20].map(n => n + "|" + n + " px").join(",")],
  ]],
  ["More", 0, [
    ["seg", "Links to other notes", "internalLinks", "obsidian|Open the note in Obsidian,plain|Text only"],
    ["tog", "Print styles of the theme", "usePrintStyles", "Off: the PDF looks like the note on screen. On: styles that the theme and your snippets keep for printing apply as well."],
  ]],
];

let dialogSerial = 0;

function el<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function addButton(
  parent: HTMLElement,
  adapter: ExportHostAdapter,
  spec: { label: string; icon?: string; variant?: "primary" | "quiet"; size?: "small"; onClick: () => void },
): HTMLButtonElement {
  const btn = el(parent, "button", "orbit-ui-btn");
  btn.type = "button";
  if (spec.variant) btn.classList.add("mod-" + spec.variant);
  if (spec.size) btn.classList.add("mod-" + spec.size);
  if (spec.icon) {
    const iconEl = el(btn, "span", "orbit-ui-btn-icon");
    iconEl.setAttribute("aria-hidden", "true");
    adapter.setIcon(iconEl, spec.icon);
  }
  el(btn, "span", "orbit-ui-btn-label", spec.label);
  btn.addEventListener("click", spec.onClick);
  return btn;
}

interface SegmentedControl<T extends string | number> {
  readonly root: HTMLDivElement;
  set(value: T): void;
}

function addSegmented<T extends string | number>(
  parent: HTMLElement,
  adapter: ExportHostAdapter,
  spec: {
    options: readonly { id: T; label: string; icon?: string }[];
    value: T;
    label: string;
    onChange: (value: T) => void;
  },
): SegmentedControl<T> {
  const root = el(parent, "div", "orbit-ui-segmented");
  root.setAttribute("role", "radiogroup");
  root.setAttribute("aria-label", spec.label);
  const buttons = new Map<T, HTMLButtonElement>();
  let current = spec.value;

  const set = (next: T) => {
    current = next;
    for (const [id, button] of buttons) {
      const active = id === next;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-checked", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    if (!buttons.has(next) && buttons.size > 0) {
      const first = buttons.values().next().value;
      if (first) first.tabIndex = 0;
    }
  };

  const choose = (next: T, focus = false) => {
    const changed = next !== current;
    set(next);
    if (focus) buttons.get(next)?.focus();
    if (changed) spec.onChange(next);
  };

  for (const opt of spec.options) {
    const button = el(root, "button", "orbit-ui-segmented-btn");
    button.type = "button";
    button.dataset.id = String(opt.id);
    button.setAttribute("role", "radio");
    if (opt.icon) {
      const iconEl = el(button, "span", "orbit-ui-segmented-icon");
      iconEl.setAttribute("aria-hidden", "true");
      adapter.setIcon(iconEl, opt.icon);
    }
    el(button, "span", "orbit-ui-segmented-label", opt.label);
    button.addEventListener("click", () => choose(opt.id));
    buttons.set(opt.id, button);
  }

  root.addEventListener("keydown", ev => {
    const delta = ev.key === "ArrowRight" || ev.key === "ArrowDown"
      ? 1
      : ev.key === "ArrowLeft" || ev.key === "ArrowUp"
        ? -1
        : 0;
    if (!delta && ev.key !== "Home" && ev.key !== "End") return;
    const target = ev.target as HTMLButtonElement | null;
    const hasLayout = Boolean(target && typeof target.getClientRects === "function" && target.getClientRects().length > 0);
    const list = Array.from(buttons).filter(([, item]) =>
      !item.disabled && !item.hidden && (!hasLayout || item.getClientRects().length > 0),
    );
    const index = list.findIndex(([, item]) => item === target);
    if (index < 0 || !list.length) return;
    ev.preventDefault();
    const picked = ev.key === "Home"
      ? list[0]!
      : ev.key === "End"
        ? list[list.length - 1]!
        : list[(index + delta + list.length) % list.length]!;
    choose(picked[0], true);
  });

  set(spec.value);
  return { root, set };
}

function addSwitch(
  parent: HTMLElement,
  spec: { value: boolean; label: string; onChange: (value: boolean) => void },
): HTMLButtonElement {
  const control = el(parent, "button", "orbit-ui-switch");
  control.type = "button";
  control.setAttribute("role", "switch");
  control.setAttribute("aria-label", spec.label);
  let checked = spec.value;
  const sync = () => {
    control.classList.toggle("is-on", checked);
    control.setAttribute("aria-checked", String(checked));
  };
  sync();
  control.addEventListener("click", () => {
    checked = !checked;
    sync();
    spec.onChange(checked);
  });
  return control;
}

function addSpinner(parent: HTMLElement): HTMLSpanElement {
  const node = el(parent, "span", "orbit-ui-spinner");
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function buildOptions(
  parent: HTMLElement,
  settings: PdfSettings,
  options: {
    adapter: ExportHostAdapter;
    t: TranslateFn;
    onChange?: (key: keyof PdfSettings) => void;
  },
): () => void {
  const { adapter, t, onChange } = options;
  const updaters: (() => void)[] = [];
  const refreshAll = () => {
    for (const fn of updaters) fn();
  };
  const setValue = <K extends keyof PdfSettings>(key: K, value: PdfSettings[K]): void => {
    settings[key] = value;
    refreshAll();
    onChange?.(key);
  };
  const visibleWhen = <T extends HTMLElement>(node: T, predicate: () => boolean): T => {
    const update = () => {
      node.hidden = !predicate();
    };
    updaters.push(update);
    update();
    return node;
  };
  const help = (container: HTMLElement, text: string, extraCls = "") =>
    el(container, "span", "orbit-ui-field-help" + extraCls, t(text));
  const field = (
    container: HTMLElement,
    label: string,
    populate: (wrapper: HTMLElement) => void,
    helpText = "",
    tag: "label" | "div" = "label",
  ): HTMLElement => {
    const wrapper = el(container, tag, "orbit-ui-field fld");
    el(wrapper, "span", "orbit-ui-field-label", t(label));
    populate(wrapper);
    if (helpText) help(wrapper, helpText);
    return wrapper;
  };
  const numInput = (
    wrapper: HTMLElement,
    key: "customWidth" | "customHeight" | "marginTop" | "marginRight" | "marginBottom" | "marginLeft",
    min: number,
    max: number,
    ariaLabel?: string,
  ) => {
    const input = el(wrapper, "input", "num");
    input.type = "number";
    input.min = String(min);
    input.max = String(max);
    input.step = "any";
    input.value = String(settings[key]);
    if (ariaLabel) input.setAttribute("aria-label", t(ariaLabel));
    input.addEventListener("input", () => {
      const parsed = parseFloat(input.value);
      if (Number.isFinite(parsed)) setValue(key, clamp(parsed, min, max));
    });
    const sync = () => {
      if (input.value !== String(settings[key])) input.value = String(settings[key]);
    };
    input.addEventListener("change", sync);
    updaters.push(() => {
      if (input.ownerDocument.activeElement !== input) sync();
    });
  };
  const customSelect = (
    host: HTMLElement,
    key: keyof PdfSettings,
    choices: readonly Pair[],
    otherLabel: string,
    makeInput: (isCustom: boolean) => readonly [HTMLElement, HTMLInputElement],
    clearOnCustom: boolean,
    translateOptions: boolean,
  ): HTMLSelectElement => {
    const select = el(host, "select", "dropdown");
    for (const [val, text] of choices) {
      const opt = el(select, "option", "", translateOptions ? t(text) : text);
      opt.value = val;
    }
    const other = el(select, "option", "", t(otherLabel));
    other.value = CUSTOM;
    const current = String(settings[key] ?? "");
    let isCustom = !choices.some(([val]) => val === current);
    select.value = isCustom ? CUSTOM : current;
    const [wrap, input] = makeInput(isCustom);
    input.addEventListener("input", () => setValue(key, input.value as never));
    select.addEventListener("change", () => {
      isCustom = select.value === CUSTOM;
      wrap.hidden = !isCustom;
      if (isCustom) {
        input.value = clearOnCustom ? "" : String(settings[key] ?? "");
        input.focus();
        if (clearOnCustom) setValue(key, "" as never);
        else refreshAll();
      } else {
        setValue(key, select.value as never);
      }
    });
    return select;
  };

  for (const [sectionTitle, openByDefault, rows] of SPEC) {
    const details = el(parent, "details", "orbit-ui-section sec");
    details.open = Boolean(openByDefault);
    const summary = el(details, "summary", "orbit-ui-section-header");
    el(summary, "span", "orbit-ui-section-title", t(sectionTitle));
    const body = el(details, "div", "sb");

    for (const row of rows) {
      switch (row[0]) {
        case "sel": {
          const [, label, key, spec] = row;
          field(body, label, wrap => {
            const select = el(wrap, "select", "dropdown");
            for (const [val, text] of pairs(spec)) {
              const opt = el(select, "option", "", t(text));
              opt.value = val;
            }
            select.value = String(settings[key]);
            select.addEventListener("change", () => {
              const next = key === "fontSize" ? num(select.value, 0) : select.value;
              setValue(key, next as never);
            });
            updaters.push(() => {
              if (select.value !== String(settings[key])) select.value = String(settings[key]);
            });
          });
          break;
        }
        case "seg": {
          const [, label, key, spec, asNum] = row;
          field(
            body,
            label,
            wrap => {
              const control = addSegmented(wrap, adapter, {
                options: pairs(spec).map(([id, text]) => ({ id: asNum ? Number(id) : id, label: t(text) })),
                value: settings[key] as string | number,
                label: t(label),
                onChange: val => setValue(key, val as never),
              });
              updaters.push(() => control.set(settings[key] as string | number));
            },
            "",
            "div",
          );
          break;
        }
        case "tog": {
          const [, label, key, helpText] = row;
          const line = el(body, "div", "row");
          const textBox = el(line, "div", "rt");
          el(textBox, "span", "rl", t(label));
          if (helpText) help(textBox, helpText);
          const sw = addSwitch(line, {
            value: Boolean(settings[key]),
            label: t(label),
            onChange: val => setValue(key, val as never),
          });
          line.addEventListener("click", ev => {
            if (!sw.contains(ev.target as Node | null)) sw.click();
          });
          break;
        }
        case "dim": {
          visibleWhen(
            field(
              body,
              "Width and height (mm)",
              wrap => {
                const inline = el(wrap, "div", "inl");
                numInput(inline, "customWidth", 30, 3000, "Width");
                el(inline, "span", "x", "×");
                numInput(inline, "customHeight", 30, MAX_PAGE_MM, "Height");
              },
              "",
              "div",
            ),
            () => settings.pageSize === "Custom",
          );
          break;
        }
        case "w1": {
          visibleWhen(
            field(body, "Width (mm)", wrap => numInput(wrap, "customWidth", 30, 3000)),
            () => settings.pageSize === "Single",
          );
          break;
        }
        case "ori": {
          visibleWhen(
            field(
              body,
              "Orientation",
              wrap => {
                addSegmented(wrap, adapter, {
                  options: [
                    { id: "portrait", label: t("Portrait"), icon: "rectangle-vertical" },
                    { id: "landscape", label: t("Landscape"), icon: "rectangle-horizontal" },
                  ],
                  value: settings.landscape ? "landscape" : "portrait",
                  label: t("Orientation"),
                  onChange: val => setValue("landscape", val === "landscape"),
                });
              },
              "",
              "div",
            ),
            () => settings.pageSize !== "Custom" && settings.pageSize !== "Single",
          );
          break;
        }
        case "m4": {
          const grid = visibleWhen(el(body, "div", "g4"), () => settings.margin === "custom");
          for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
            field(grid, side, wrap => numInput(wrap, ("margin" + side) as "marginTop" | "marginRight" | "marginBottom" | "marginLeft", 0, 100));
          }
          break;
        }
        case "scale": {
          visibleWhen(
            field(body, "Scale", wrap => {
              const inline = el(wrap, "div", "inl");
              const slider = el(inline, "input", "slider sl");
              slider.type = "range";
              slider.min = "30";
              slider.max = "200";
              slider.step = "5";
              slider.value = String(clamp(settings.scale, 30, 200));
              const valSpan = el(inline, "span", "val", slider.value + "%");
              const updateFill = () => {
                slider.style.setProperty("--slider-fill-ratio", String((Number(slider.value) - 30) / 170));
              };
              slider.addEventListener("input", () => {
                valSpan.textContent = slider.value + "%";
                updateFill();
                setValue("scale", Number(slider.value));
              });
              updateFill();
            }),
            () => settings.zoomMode !== "match",
          );
          visibleWhen(
            help(body, "The page is scaled so that each line ends where it ends in the note.", " nt"),
            () => settings.zoomMode === "match",
          );
          break;
        }
        case "hf": {
          const headRow = el(body, "div", "pl plh");
          for (const side of SIDES) el(headRow, "span", "", t(side));
          const customFields = body.ownerDocument.createElement("div");
          customFields.className = "cf";
          for (const [name, prefix] of [["Header", "header"], ["Footer", "footer"]] as const) {
            const placeGrid = el(field(body, name, () => {}, "", "div"), "div", "pl");
            for (const side of SIDES) {
              const key = (prefix + side) as keyof PdfSettings;
              const select = customSelect(
                placeGrid,
                key,
                SLOT_OPTS,
                "Your own text…",
                isCustom => {
                  let textInput!: HTMLInputElement;
                  const wrap = field(customFields, "{place}: your own text", box => {
                    textInput = el(box, "input");
                    textInput.type = "text";
                    textInput.value = isCustom ? String(settings[key] ?? "") : "";
                    textInput.placeholder = "{{title}} · {{page}} / {{pages}}";
                  });
                  const lbl = wrap.querySelector(".orbit-ui-field-label");
                  if (lbl) {
                    lbl.textContent = t("{place}: your own text", {
                      place: t(name) + t(", ") + t(side).toLowerCase(),
                    });
                  }
                  wrap.hidden = !isCustom;
                  return [wrap, textInput] as const;
                },
                false,
                true,
              );
              select.setAttribute("aria-label", t(name) + ": " + t(side));
            }
          }
          body.appendChild(customFields);
          visibleWhen(
            help(
              body,
              "In your own text, {{title}} is the note's name, {{date}} is today, {{page}} is the page number and {{pages}} is the number of pages.",
              " nt",
            ),
            () => Boolean(customFields.querySelector(".orbit-ui-field:not([hidden])")),
          );
          break;
        }
        case "fnt": {
          const [, label, key, autoLabel, isCjk, helpText] = row;
          field(
            body,
            label,
            wrap => {
              const choices: Pair[] = [["", t(autoLabel)], ...fontChoices(isCjk === 1, wrap.ownerDocument)];
              customSelect(
                wrap,
                key,
                choices,
                "Another font…",
                isCustom => {
                  const input = el(wrap, "input", "fn");
                  input.type = "text";
                  input.placeholder = t("Name of an installed font");
                  input.value = isCustom ? String(settings[key] ?? "") : "";
                  input.hidden = !isCustom;
                  return [input, input] as const;
                },
                true,
                false,
              );
            },
            helpText || "",
          );
          break;
        }
      }
    }
  }

  updaters.push(() => {
    if (typeof settings.fontSize === "string") settings.fontSize = num(settings.fontSize, 0);
    if (typeof settings.hfFontSize === "string") settings.hfFontSize = num(settings.hfFontSize, 9);
  });
  refreshAll();
  return refreshAll;
}

interface CachedPreviewPdf {
  readonly bytes: Uint8Array;
  readonly key: string;
  readonly size: number;
}

export class ExportDialogController {
  readonly owner: ExportDialogOwner;
  readonly files: readonly ExportNoteRef[];
  readonly title: string;
  s: PdfSettings;
  job: PrintDocument | null = null;
  pv: PdfPreview | null = null;
  last: CachedPreviewPdf | null = null;
  info: (PdfPreviewInfo & { readonly size: number }) | null = null;
  busy = false;
  exporting = false;
  rebuilding: Promise<void> | null = null;
  again = false;
  closed = false;
  pageCount = 0;
  pageRange = "";
  schedule: DebouncedFn<() => void>;
  private modal: ExportModalHandle | null = null;
  private modalEl!: HTMLElement;
  private contentEl!: HTMLElement;
  format: ExportDialogFormat = "pdf";
  private headingEl!: HTMLHeadingElement;
  private st!: HTMLDivElement;
  private mt!: HTMLSpanElement;
  private rt!: HTMLSpanElement;
  private ab!: HTMLButtonElement;
  private scEl!: HTMLDivElement;
  private wordPane!: HTMLDivElement;
  private ld!: HTMLDivElement;
  private lt!: HTMLSpanElement;
  private sd!: HTMLDivElement;
  private pdfOptsEl!: HTMLDivElement;
  private wordOptsEl: HTMLParagraphElement | null = null;
  private sharedEl!: HTMLDivElement;
  private linksEl!: HTMLDivElement;
  private vaultLinks = 0;
  private refreshOptions: () => void = () => {};
  private resetBtn!: HTMLButtonElement;
  private eb!: HTMLButtonElement;
  private rg!: HTMLDivElement;
  private rm!: SegmentedControl<"all" | "range">;
  private ri!: HTMLInputElement;
  private rh!: HTMLSpanElement;
  private wordSummary: ExportDialogWordSummary | null = null;
  private wordInspecting = false;
  private wordAbort: AbortController | null = null;
  private pdfStarted = false;

  constructor(
    owner: ExportDialogOwner,
    files: readonly ExportNoteRef[],
    title: string,
    initialFormat?: ExportDialogFormat,
  ) {
    this.owner = owner;
    this.files = files;
    this.title = title;
    this.s = { ...owner.settings };
    if (owner.word) {
      this.format = owner.word.pdfAvailable ? (initialFormat ?? "pdf") : "docx";
    }
    this.schedule = owner.adapter.debounce(() => {
      void this.refresh();
    }, 350, true);
  }

  open(): void {
    this.modal = this.owner.adapter.openModal(
      handle => this.onOpen(handle),
      () => this.onClose(),
    );
  }

  close(): void {
    if (this.modal) this.modal.close();
    else this.onClose();
  }

  private onOpen(handle: ExportModalHandle): void {
    const { adapter, t } = this.owner;
    this.modal = handle;
    this.modalEl = handle.modalEl;
    this.contentEl = handle.contentEl;
    this.owner.dialogs.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-pdf-dialog");
    this.contentEl.classList.add("md");

    const hr = el(this.contentEl, "header", "orbit-ui-modal-hero hr");
    const initialTitle = this.owner.word
      ? (this.owner.word.pdfAvailable ? t("Export note") : t("Export to Word"))
      : t("Export to PDF");
    this.headingEl = el(hr, "h2", "modal-title tt", initialTitle);
    this.headingEl.id = "op-d-" + ++dialogSerial;
    el(hr, "div", "sub", this.title);
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", this.headingEl.id);

    this.st = el(this.contentEl, "div", "orbit-ui-banner st");
    this.st.hidden = true;
    this.st.setAttribute("role", "status");
    this.st.dataset.tone = "error";

    const bd = el(this.contentEl, "div", "bd");
    const pn = el(bd, "div", "pn");
    const bar = el(pn, "div", "bar");
    this.mt = el(bar, "span", "mt");
    el(bar, "span", "orbit-ui-spacer");
    this.rt = el(bar, "span", "mt rt2");
    this.ab = addButton(bar, adapter, {
      label: t("All pages"),
      variant: "quiet",
      size: "small",
      onClick: () => this.setRange(""),
    });
    this.ab.hidden = true;

    this.scEl = el(pn, "div", "sc");
    this.ld = el(this.scEl, "div", "ld");
    addSpinner(this.ld);
    this.lt = el(this.ld, "span", "", t("Rendering the note…"));

    this.wordPane = el(pn, "div", "orbit-word-pane");
    this.wordPane.hidden = true;

    this.sd = el(bd, "div", "sd");
    this.drawOptions();

    this.linksEl = el(this.contentEl, "div", "orbit-vault-links");
    this.linksEl.setAttribute("role", "note");
    el(this.linksEl, "span", "", t("The PDF will hold the name of the vault and the paths of the linked notes."));
    addButton(this.linksEl, adapter, {
      label: t("Text only"),
      size: "small",
      onClick: () => {
        this.s.internalLinks = "plain";
        this.refreshOptions();
        this.showVaultLinks();
        this.schedule();
      },
    });

    const ft = el(this.contentEl, "footer", "orbit-ui-modal-footer ft");
    this.resetBtn = addButton(ft, adapter, { label: t("Reset the options"), variant: "quiet", onClick: () => this.reset() });
    el(ft, "span", "orbit-ui-spacer");
    addButton(ft, adapter, { label: t("Cancel"), onClick: () => this.close() });
    this.eb = addButton(ft, adapter, {
      label: t("Export"),
      icon: "file-down",
      variant: "primary",
      onClick: () => {
        void this.doExport();
      },
    });
    handle.registerModEnter(() => {
      if (!this.eb.disabled) void this.doExport();
    });

    if (!this.owner.word || this.owner.word.pdfAvailable) {
      this.pv = new PdfPreview(this.scEl, {
        loadPdfJs: () => adapter.loadPdfJs(),
        onPageClick: (page, ev) => this.pickPage(page, ev.shiftKey),
        label: page => t("Page {n}", { n: page }),
      });
    }
    this.applyFormatView();
  }

  setFormat(next: ExportDialogFormat): void {
    if (!this.owner.word) return;
    if (next === "pdf" && !this.owner.word.pdfAvailable) return;
    if (this.format === next) return;
    this.format = next;
    this.st.hidden = true;
    this.applyFormatView();
  }

  private applyFormatView(): void {
    const isWord = this.format === "docx" && Boolean(this.owner.word);
    this.modalEl.dataset.format = isWord ? "docx" : "pdf";
    this.scEl.hidden = isWord;
    this.wordPane.hidden = !isWord;
    if (this.pdfOptsEl) this.pdfOptsEl.hidden = isWord;
    if (this.wordOptsEl) this.wordOptsEl.hidden = !isWord;
    this.drawShared();
    this.showVaultLinks();
    if (this.resetBtn) this.resetBtn.hidden = isWord;
    if (isWord) {
      this.ab.hidden = true;
      this.rt.textContent = "";
      void this.ensureWordSummary();
    } else {
      if (this.info) this.updateRange();
      this.eb.disabled = this.exporting || !this.job?.ready;
      if (!this.pdfStarted) {
        this.pdfStarted = true;
        void this.start();
      }
    }
  }

  private async ensureWordSummary(): Promise<void> {
    const word = this.owner.word;
    const { t } = this.owner;
    if (!word || this.closed) return;
    if (this.wordSummary) {
      this.renderWordSummary(this.wordSummary);
      this.eb.disabled = this.exporting;
      return;
    }
    if (this.wordInspecting) return;
    this.wordInspecting = true;
    this.eb.disabled = true;
    this.mt.textContent = t("Preparing Word summary…");
    this.wordPane.replaceChildren();
    const loading = el(this.wordPane, "div", "orbit-word-loading");
    addSpinner(loading);
    el(loading, "span", "", t("Preparing Word summary…"));
    try {
      const summary = await word.inspect(this.files, this.title);
      if (this.closed) return;
      this.wordSummary = summary;
      if (this.format === "docx") {
        this.renderWordSummary(summary);
        this.eb.disabled = this.exporting;
      }
    } catch (err) {
      if (!this.closed && this.format === "docx") {
        const msg = err instanceof Error ? t(err.message) : String(err);
        this.st.textContent = t("The Word document could not be made: {error}", { error: msg });
        this.st.hidden = false;
      }
    } finally {
      this.wordInspecting = false;
    }
  }

  private renderWordSummary(summary: ExportDialogWordSummary): void {
    const { t, adapter } = this.owner;
    const zh = isZhLanguage(adapter.getLanguage());
    this.mt.textContent = summary.fileName;
    this.rt.textContent = summary.language.toLowerCase().startsWith("zh") ? t("Chinese") : t("English");
    this.wordPane.replaceChildren();

    const card = el(this.wordPane, "section", "orbit-word-card");
    el(card, "div", "orbit-word-title", summary.title);
    const meta = el(card, "div", "orbit-word-meta");
    const pills: string[] = [];
    if (summary.stats.headings > 0) pills.push(t("{n} headings", { n: summary.stats.headings }));
    if (summary.stats.tables > 0) pills.push(t("{n} tables", { n: summary.stats.tables }));
    if (summary.stats.formulas > 0) pills.push(t("{n} formulas", { n: summary.stats.formulas }));
    if (summary.stats.pictures > 0) pills.push(t("{n} pictures", { n: summary.stats.pictures }));
    if (summary.stats.footnotes > 0) pills.push(t("{n} footnotes", { n: summary.stats.footnotes }));
    for (const pill of pills) el(meta, "span", "orbit-word-pill", pill);

    const omSection = el(this.wordPane, "section", "orbit-word-omissions");
    el(omSection, "h3", "orbit-word-omissions-title", t("What will be left out or couldn't be drawn"));
    if (summary.omissions.length === 0) {
      el(omSection, "p", "orbit-word-clean", t("Nothing private or unsupported was left out."));
    } else {
      const list = el(omSection, "ul", "orbit-word-omissions-list");
      for (const item of summary.omissions) {
        const li = el(list, "li", "orbit-word-omission-item", zh ? item.message.zh : item.message.en);
        li.dataset.kind = item.kind;
      }
    }
  }

  drawOptions(): void {
    const { adapter, t, word } = this.owner;
    this.sd.replaceChildren();

    if (word && word.pdfAvailable) {
      const fmtWrap = el(this.sd, "div", "orbit-ui-field fld orbit-export-format");
      el(fmtWrap, "span", "orbit-ui-field-label", t("Format"));
      addSegmented<ExportDialogFormat>(fmtWrap, adapter, {
        options: [
          { id: "pdf", label: "PDF" },
          { id: "docx", label: "Word" },
        ],
        value: this.format,
        label: t("Format"),
        onChange: next => this.setFormat(next),
      });
    }

    this.sharedEl = el(this.sd, "div", "orbit-export-shared");
    this.drawShared();
    this.pdfOptsEl = el(this.sd, "div", "orbit-pdf-opts");
    this.rg = el(this.pdfOptsEl, "div", "orbit-ui-field fld rng");
    el(this.rg, "span", "orbit-ui-field-label", t("Pages to export"));
    const line = el(this.rg, "div", "inl");
    this.rm = addSegmented<"all" | "range">(line, adapter, {
      options: [{ id: "all", label: t("All") }, { id: "range", label: t("Some pages") }],
      value: this.pageRange ? "range" : "all",
      label: t("Pages to export"),
      onChange: value => {
        this.ri.hidden = this.rh.hidden = value !== "range";
        if (value === "all") this.setRange("");
        else this.ri.focus();
      },
    });
    this.ri = el(line, "input", "rin");
    this.ri.type = "text";
    this.ri.placeholder = "2-5, 8";
    this.ri.value = this.pageRange;
    this.ri.hidden = !this.pageRange;
    this.ri.setAttribute("aria-label", t("Pages to export"));
    this.ri.addEventListener("input", () => {
      this.pageRange = this.ri.value;
      this.updateRange();
    });
    this.rh = el(
      this.rg,
      "span",
      "orbit-ui-field-help",
      t("Type pages such as 2-5 or 1-3, 8. Or click a page in the preview to start there, and Shift-click a page to end there."),
    );
    this.rh.hidden = !this.pageRange;

    this.refreshOptions = buildOptions(el(this.pdfOptsEl, "div", "opts"), this.s, {
      adapter,
      t,
      onChange: key => {
        if (key === "internalLinks") this.showVaultLinks();
        if (key === "theme") void this.rebuild();
        else this.schedule();
      },
    });

    this.wordOptsEl = word && !word.canOpenAfterExport
      ? el(this.sd, "p", "orbit-ui-field-help nt", t("This file will be saved in your vault."))
      : null;
    this.modeChanged();
  }

  private drawShared(): void {
    const { adapter, t, word } = this.owner;
    const isWord = this.format === "docx" && Boolean(word);
    this.sharedEl.replaceChildren();
    if (this.files.length > 1) {
      const wrap = el(this.sharedEl, "div", "orbit-ui-field fld");
      el(wrap, "span", "orbit-ui-field-label", t("Several notes"));
      addSegmented<"merge" | "separate">(wrap, adapter, {
        options: [
          { id: "merge", label: t(isWord ? "One Word file" : "One PDF") },
          { id: "separate", label: t(isWord ? "One Word file for each note" : "One PDF for each note") },
        ],
        value: this.s.multiMode,
        label: t("Several notes"),
        onChange: value => {
          this.s.multiMode = value;
          this.modeChanged();
          this.showVaultLinks();
        },
      });
    }
    if (word && !word.canOpenAfterExport) return;
    const label = t(isWord ? "Open the file when it is saved" : "Open the PDF when it is saved");
    const row = el(this.sharedEl, "div", "row");
    el(el(row, "div", "rt"), "span", "rl", label);
    const control = addSwitch(row, {
      value: this.s.openAfterExport,
      label,
      onChange: value => {
        this.s.openAfterExport = value;
      },
    });
    row.addEventListener("click", ev => {
      if (!control.contains(ev.target as Node | null)) control.click();
    });
  }

  private showVaultLinks(): void {
    if (this.job?.ready) this.vaultLinks = this.job.vaultLinks(this.separate());
    this.linksEl.hidden = this.format !== "pdf" || this.s.internalLinks !== "obsidian" || this.vaultLinks === 0;
  }

  separate(): boolean {
    return this.files.length > 1 && this.s.multiMode === "separate";
  }

  modeChanged(): void {
    this.rg.hidden = this.separate();
    if (this.rg.hidden && this.pageRange) this.setRange("");
  }

  reset(): void {
    const themeChanged = this.s.theme !== DEFAULT_SETTINGS.theme;
    const kept: Partial<PdfSettings> = {};
    for (const key of PLUGIN_KEYS) {
      (kept as Record<string, unknown>)[key] = this.s[key];
    }
    this.s = { ...DEFAULT_SETTINGS, ...kept };
    this.pageRange = "";
    this.drawOptions();
    this.showVaultLinks();
    this.updateRange();
    if (themeChanged) void this.rebuild();
    else this.schedule();
  }

  pickPage(page: number, toEnd: boolean): void {
    const total = this.pageCount;
    if (!total || this.separate()) return;
    const current = parsePageRange(this.pageRange, total);
    let start = current.ok && current.ranges.length ? current.ranges[0]![0] : 1;
    let end = current.ok && current.ranges.length ? current.ranges[current.ranges.length - 1]![1] : total;
    if (toEnd) {
      end = page;
      if (start > end) start = 1;
    } else {
      start = page;
      if (end < start) end = total;
    }
    this.setRange(start === 1 && end === total ? "" : start === end ? String(start) : start + "-" + end);
  }

  setRange(text: string): void {
    this.pageRange = text;
    this.ri.value = text;
    this.ri.hidden = this.rh.hidden = !text;
    this.rm.set(text ? "range" : "all");
    this.updateRange();
  }

  updateRange() {
    const { t } = this.owner;
    const result = parsePageRange(this.pageRange, this.pageCount);
    this.ri.classList.toggle("bad", !result.ok);
    this.pv?.setSelection(
      result.ok && result.ranges.length
        ? page => result.ranges.some(([a, b]) => page >= a && page <= b)
        : null,
    );
    const info = this.info;
    if (info) {
      const kb = info.size / 1024;
      const infoRange = parsePageRange(this.pageRange, info.pages);
      this.mt.textContent =
        (info.pages === 1 ? t("1 page") : t("{n} pages", { n: info.pages }))
        + " · " + Math.round(info.widthMm) + " × " + Math.round(info.heightMm) + " mm · "
        + (kb >= 1024 ? (kb / 1024).toFixed(1) + " MB" : Math.max(1, Math.round(kb)) + " KB");
      this.rt.classList.toggle("is-error", !infoRange.ok);
      this.rt.textContent = !infoRange.ok
        ? t("These pages are not in the document.")
        : infoRange.ranges.length
          ? t("Exports {range} ({n} of {total})", { range: infoRange.text, n: infoRange.count, total: info.pages })
          : "";
      this.ab.hidden = infoRange.ok && !infoRange.ranges.length;
    }
    return result;
  }

  setLoading(text: string): void {
    if (this.ld.isConnected) {
      this.ld.hidden = !text;
      this.lt.textContent = text;
    }
    this.modalEl.classList.toggle("is-updating", Boolean(text));
  }

  fail(err: unknown): void {
    if (this.closed) return;
    console.error("Orbit PDF", err);
    const { t } = this.owner;
    const message = err instanceof Error ? t(err.message) : String(err);
    this.st.textContent = t("The PDF could not be made: {error}", { error: message });
    this.st.hidden = false;
    this.setLoading("");
  }

  async start(): Promise<void> {
    let job: PrintDocument | null = null;
    this.setLoading(this.owner.t("Rendering the note…"));
    this.eb.disabled = true;
    this.st.hidden = true;
    try {
      job = this.job = this.owner.createDocument(this.files, this.title);
      await job.build(this.s);
      if (this.closed || this.job !== job || !job.ready) {
        job.destroy();
        return;
      }
      this.eb.disabled = this.exporting;
      this.showVaultLinks();
      await this.refresh();
    } catch (err) {
      if (!job || this.job === job) this.fail(err);
      else job.destroy();
    }
  }

  rebuild(): Promise<void> {
    const run = this.rebuildNow().finally(() => {
      if (this.rebuilding === run) this.rebuilding = null;
    });
    this.rebuilding = run;
    return run;
  }

  private async rebuildNow(): Promise<void> {
    this.schedule.cancel();
    await this.waitIdle();
    if (this.closed) return;
    this.schedule.cancel();
    this.job?.destroy();
    this.job = null;
    this.last = null;
    await this.start();
  }

  async refresh(): Promise<void> {
    if (this.closed || !this.job?.ready) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        this.modalEl.classList.add("is-updating");
        const job: PrintDocument | null = this.job;
        const key = settingsKey(this.s);
        const snapshot: PdfSettings = { ...this.s };
        if (!job?.ready) return;
        await job.apply(snapshot);
        if (this.closed || this.job !== job || !job.ready) return;
        const bytes = await job.printToBytes(snapshot, false);
        if (this.closed || this.job !== job || !job.ready) return;
        this.last = { bytes, key, size: bytes.byteLength };
        const info = await this.pv?.show(bytes);
        if (this.closed) return;
        if (info) {
          this.ld.remove();
          this.st.hidden = true;
          this.info = { size: bytes.byteLength, ...info };
          this.pageCount = info.pages;
          this.updateRange();
        }
      } while (this.again && !this.closed && this.job?.ready);
    } catch (err) {
      this.fail(err);
    } finally {
      this.busy = false;
      this.modalEl.classList.remove("is-updating");
    }
  }

  async waitIdle(): Promise<void> {
    while (this.busy && !this.closed) await sleep(60);
  }

  async upToDate(): Promise<boolean> {
    this.schedule.cancel();
    while (this.rebuilding) await this.rebuilding;
    await this.waitIdle();
    const isCurrent = () => !this.closed && Boolean(this.job?.ready) && this.last?.key === settingsKey(this.s);
    if (!isCurrent()) await this.refresh();
    return isCurrent();
  }

  async doExport(): Promise<void> {
    if (this.closed || this.exporting) return;
    if (this.format === "docx" && this.owner.word) {
      this.exporting = true;
      this.eb.disabled = true;
      this.st.hidden = true;
      this.eb.classList.add("is-loading");
      this.wordAbort = new AbortController();
      const { adapter, t, word } = this.owner;
      try {
        this.mt.textContent = t("Exporting Word document…");
        const multiMode = this.files.length > 1 ? this.s.multiMode : "merge";
        const result = await word.exportNotes({
          files: this.files,
          title: this.title,
          multiMode,
          openAfterExport: this.s.openAfterExport,
          signal: this.wordAbort.signal,
          onProgress: (done, total) => {
            if (!this.closed && total > 1) {
              this.mt.textContent = t("Exporting {i} of {n}…", { i: Math.min(done + 1, total), n: total });
            }
          },
        });
        if (!this.closed && result.written.length > 0) {
          if (result.written.length === 1) {
            adapter.showNotice(t("Word document saved: {path}", { path: result.written[0]! }));
          } else {
            const firstPath = result.written[0]!;
            const slash = Math.max(firstPath.lastIndexOf("/"), firstPath.lastIndexOf("\\"));
            const dirLabel = slash > 0 ? firstPath.slice(0, slash) : firstPath;
            adapter.showNotice(t("{n} Word files saved in {path}", { n: result.written.length, path: dirLabel }));
          }
          this.showRemarks(result);
          this.close();
        }
      } catch (err) {
        if (!this.closed) {
          const msg = err instanceof Error ? t(err.message) : String(err);
          this.st.textContent = t("The Word document could not be made: {error}", { error: msg });
          this.st.hidden = false;
        }
      } finally {
        this.wordAbort = null;
        this.exporting = false;
        if (!this.closed) {
          this.eb.disabled = false;
          this.eb.classList.remove("is-loading");
          if (this.wordSummary) this.mt.textContent = this.wordSummary.fileName;
        }
      }
      return;
    }

    if (!this.job?.ready) return;
    this.exporting = true;
    this.eb.disabled = true;
    this.st.hidden = true;
    this.eb.classList.add("is-loading");
    try {
      if (this.separate()) await this.exportEach();
      else await this.exportOne();
    } catch (err) {
      this.fail(err);
    }
    this.exporting = false;
    if (!this.closed) {
      this.eb.disabled = !this.job?.ready;
      this.eb.classList.remove("is-loading");
    }
  }

  private showRemarks(result: { readonly omissions: readonly ExportDialogOmission[]; readonly remarks: readonly Bilingual[] }): void {
    const { adapter, t } = this.owner;
    const foretold = new Map(this.wordSummary?.omissions.map(item => [item.kind, item.count]));
    const unforeseen = result.omissions.filter(item => item.count > (foretold.get(item.kind) ?? 0)).map(item => item.message);
    const said = [...unforeseen, ...result.remarks].map(item => (isZhLanguage(adapter.getLanguage()) ? item.zh : item.en));
    if (said.length > 0) adapter.showNotice([t("Look at this in the Word file:"), ...said].join("\n"), 0);
  }

  private async exportEach(): Promise<void> {
    const { adapter, t } = this.owner;
    const desktop = await adapter.desktop();
    if (!desktop) throw new Error("The folder dialog is not available.");
    const snapshot: PdfSettings = { ...this.s };
    const dst = await desktop.pickFolder(this.owner.settings.lastDir || undefined);
    if (this.closed || !dst) return;
    await this.owner.rememberSettings(snapshot, dst);
    const { count, failed } = await this.owner.exportSeparately(this.files, snapshot, dst, {
      stopped: () => this.closed,
      onProgress: (i, n) => {
        this.mt.textContent = t("Exporting {i} of {n}…", { i, n });
      },
    });
    if (count) adapter.showNotice(t("{n} PDF files saved in {path}", { n: count, path: dst }));
    if (!this.closed) this.updateRange();
    if (!count && failed.length) throw failed[0]!.error;
    if (failed.length) {
      const firstErr = failed[0]!.error;
      const errText = firstErr instanceof Error ? t(firstErr.message) : String(firstErr);
      adapter.showNotice(
        t("These notes were not exported: {notes}. {error}", {
          notes: failed.map(item => item.file.basename).join(", "),
          error: errText,
        }),
        0,
      );
    }
    if (this.closed || !count) return;
    if (snapshot.openAfterExport) desktop.openPath(dst);
    this.close();
  }

  private async exportOne(): Promise<void> {
    const { adapter, t } = this.owner;
    if (!(await this.upToDate())) return;
    const snapshot: PdfSettings = { ...this.s };
    const range = parsePageRange(this.pageRange, this.pageCount);
    if (!range.ok) {
      this.ri.focus();
      return;
    }
    const desktop = await adapter.desktop();
    if (!desktop) throw new Error("The save dialog is not available.");
    const dst = await desktop.pickSavePath(this.title, this.owner.settings.lastDir || undefined);
    if (this.closed || !dst) return;
    await this.owner.rememberSettings(snapshot, desktop.dirnamePath(dst));
    await this.waitIdle();
    if (this.closed || !this.job?.ready) return;

    let bytes: Uint8Array;
    if (!range.text && this.last?.key === settingsKey(snapshot)) {
      bytes = this.last.bytes;
    } else {
      const job = this.job;
      this.busy = true;
      try {
        await job.apply(snapshot);
        if (this.closed || this.job !== job || !job.ready) return;
        const opts: PdfPrintOptions = { ...snapshot, pageRange: range.text, pageCount: this.pageCount };
        bytes = await job.printToBytes(opts, false);
      } finally {
        this.busy = false;
      }
    }
    await desktop.writeFile(dst, bytes);
    adapter.showNotice(t("PDF saved: {path}", { path: dst }));
    if (snapshot.openAfterExport) desktop.openPath(dst);
    if (!this.closed) this.close();
  }

  onClose(): void {
    if (this.closed) return;
    this.closed = true;
    this.wordAbort?.abort();
    this.wordAbort = null;
    this.schedule.cancel();
    this.owner.dialogs.delete(this);
    this.pv?.destroy();
    this.pv = null;
    this.job?.destroy();
    this.job = null;
    this.last = null;
    this.contentEl?.replaceChildren();
  }
}
