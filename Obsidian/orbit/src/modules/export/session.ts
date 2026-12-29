import type { NativePdfRequest } from "../../contracts/services.ts";
import type { ExportNoteRef, Formula, PdfPrintOptions } from "../../platform/export-adapter.ts";
import type { StillTheme } from "../../shared/still-theme.ts";
import { asWritten, counted, derived, fill, state, type Life, type Live, type State, type Words } from "../../ui/index.ts";
import type { ExportModule } from "./module.ts";
import { MOBILE_PAPER_CHOICES, Options } from "./options.ts";
import type { PrintDocument } from "./pdf/engine.ts";
import { inWords } from "./pdf/i18n.ts";
import { parsePageRange } from "./pdf/layout.ts";
import { PdfPreview, type PdfPreviewInfo } from "./pdf/preview.ts";
import { settingsKey } from "./pdf/settings.ts";
import { describeWarnings, type WordInspectionResult } from "./run.ts";
import { defaultPaperForLanguage, mergeTheme, themeForLanguage } from "./word/themes.ts";

export type Format = "pdf" | "docx";
type Printed = { readonly key: string; readonly bytes: Uint8Array; readonly info: PdfPreviewInfo; readonly native?: NativePdfRequest };
type Look = { readonly found: WordInspectionResult; readonly theme: StillTheme; readonly formula: Formula };

const SETTLES_MS = 350;
const words = {
  outside: ["文档中没有这些页面。", "These pages are not in the document."],
  exporting: ["正在导出第 {at} 篇，共 {all} 篇…", "Exporting {at} of {all}…"],
  saved: ["已保存到 {path}", "Saved as {path}"],
  savedAll: ["已在 {path} 保存 {files}", "Saved {files} in {path}"],
  sentToPdf: ["已交由系统导出 PDF", "Sent to system PDF export"],
  mobileSingleOnly: ["移动端原生 PDF 每次仅支持导出单篇笔记；如需合并多篇笔记，请改选 Word 文档。", "Mobile native PDF exports one note at a time; switch to Word to export several notes together."],
  notExported: ["没有导出{notes}：{why}", "Not exported: {notes}. {why}"],
  notMade: ["无法生成文件：{why}", "Could not create the file: {why}"],
  lookAt: ["请留意 Word 文件中的以下内容：{list}", "Check these items in the Word file: {list}"],
} satisfies Record<string, Words>;
const holds = (ranges: readonly (readonly [number, number])[]) => (page: number) => !ranges.length || ranges.some(([from, to]) => page >= from && page <= to);
const filesOf = (count: number) => counted(count, "个文件", "file", "files");
const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || path;
const listed = (all: readonly Words[]): Words => [all.map(([zh]) => zh).join("；"), all.map(([, en]) => en).join("; ")];

/** One export, from the open window to the written file. It holds no element but the place of the preview. */
export class ExportSession {
  readonly files: readonly ExportNoteRef[];
  readonly title: string;
  readonly isMobilePdf: boolean;
  readonly options: Options;
  readonly format: State<string>;
  readonly pages = state("all");
  readonly range = state("");
  readonly printed = state<Printed | null>(null);
  readonly look = state<Look | null>(null);
  readonly drawing = state(false);
  readonly failed = state<Words | null>(null);
  readonly doing = state<Words | null>(null);
  readonly vaultLinks = state(0);
  /** Whether the look at Word shows the document to its end. */
  readonly whole = state(true);
  readonly chosen: Live<ReturnType<typeof parsePageRange>>;
  readonly #module: ExportModule;
  readonly #life: Life;
  /** The page whose number was pressed last. */
  #last = 1;
  #preview: PdfPreview | null = null;
  #filled: PdfPreview | null = null;
  #job: { readonly theme: string; readonly print: PrintDocument } | null = null;
  #work: Promise<void> | null = null;

  constructor(module: ExportModule, life: Life, files: readonly ExportNoteRef[], title: string, format: Format) {
    this.#module = module;
    this.#life = life;
    this.files = files;
    this.title = title;
    this.isMobilePdf = module.isMobilePdf;
    const initialSettings = this.isMobilePdf && !Object.hasOwn(MOBILE_PAPER_CHOICES, module.settings.pageSize)
      ? { ...module.settings, pageSize: defaultPaperForLanguage(module.adapter.paperLocale()) }
      : module.settings;
    this.options = new Options(initialSettings, module.ui.here.win.peek().document);
    this.format = state(format);
    this.chosen = derived(() => parsePageRange(this.pages.value === "some" && !this.separate ? this.range.value : "", this.printed.value?.info.pages ?? 0));
    life.own(() => { this.#drop(); });
    const key = derived(() => settingsKey(this.options.now.value));
    life.effect(() => { if (key.value !== this.printed.peek()?.key && this.#filled) return life.after(SETTLES_MS, () => { this.draw(); }); });
    life.effect(() => { this.#choose(); });
    life.effect(() => { const { isWord } = this; this.failed.value = null; if (isWord && !this.look.peek()) this.draw(); });
  }

  get isWord() { return this.format.value === "docx"; }
  get separate() { return this.files.length > 1 && this.options.text("multiMode").value === "separate"; }

  /** The place of the pages has come, or has come again after a look at Word. */
  show(place: HTMLElement, life: Life) {
    const preview = this.#preview = new PdfPreview(place, life, () => this.#module.adapter.loadPdfJs(), (page, through) => { this.pick(page, through); });
    life.own(() => { if (this.#preview === preview) this.#preview = null; });
    this.#choose();
    this.draw();
  }

  /** Brings the look up to date, now or again after a failure. */
  draw() { void this.#settle().catch(() => {}); }

  /** Takes this page out of the file or back into it, with Shift all from the last one to this. After the last page has gone, all are back. */
  pick(page: number, through: boolean) {
    const all = this.printed.peek()?.info.pages ?? 0;
    if (!all || this.separate) return;
    const { ranges } = this.chosen.peek(), had = holds(ranges), from = through ? Math.min(this.#last, page) : page, to = through ? Math.max(this.#last, page) : page;
    const kept = Array.from({ length: all }, (_, index) => index + 1).filter(one => one >= from && one <= to ? !had(page) : had(one)), { text } = parsePageRange(kept.join(","), all);
    this.#last = page;
    this.pages.value = text ? "some" : "all";
    this.range.value = text;
  }

  /** Every page is marked as going or staying as soon as somebody has begun to choose. */
  #choose() {
    const { ok, ranges } = this.chosen.value, some = this.pages.value === "some" && !this.separate;
    this.#preview?.choose(ok && some ? holds(ranges) : null);
  }

  refuse(): Words | null {
    if (this.isMobilePdf && !this.isWord && this.files.length > 1) return words.mobileSingleOnly;
    return !this.isWord && !this.isMobilePdf && !this.chosen.value.ok ? words.outside : null;
  }

  /** False if the person has thought better of it in the file dialog. */
  async save(): Promise<boolean> {
    try {
      return await (this.format.peek() === "docx" ? this.#saveWord() : this.separate ? this.#saveEach() : this.#saveOne());
    } catch (error) {
      if (this.#life.ended) return true;
      throw new Error(this.#module.inLanguage(inWords(error)).replace(/[。.]$/, ""));
    } finally {
      this.doing.value = null;
    }
  }

  /** One loop draws; whoever asks meanwhile waits for the same one, which goes on until it has shown what is chosen now. */
  #settle(): Promise<void> {
    this.failed.value = null;
    return this.#work ??= this.#alone(async () => {
      const format = this.format.peek();
      this.drawing.value = true;
      try { await (format === "docx" ? this.#inspect() : this.#print()); } catch (error) {
        if (!this.#life.ended && format === this.format.peek()) { console.error(error); this.failed.value = inWords(error); }
        throw error;
      } finally { this.drawing.value = false; }
    });
  }

  /** The print window does one thing at a time. What was asked for meanwhile, such as the other format, begins afterwards. */
  async #alone(work: () => Promise<void>) {
    try { await work(); } finally {
      this.#work = null;
      const blocked = this.isMobilePdf && this.files.length > 1;
      if (!this.#life.ended && !this.failed.peek() && (this.format.peek() === "docx" ? !this.look.peek() : !blocked && this.#preview && this.#preview !== this.#filled)) this.draw();
    }
  }

  async #inspect() {
    const [found, formula] = await Promise.all([this.#module.inspect(this.files, this.title), this.#module.adapter.formulas()]);
    const theme = mergeTheme(themeForLanguage(found.doc.meta.language), { paper: { size: defaultPaperForLanguage(this.#module.adapter.paperLocale()) } });
    this.look.value = { found, formula, theme };
  }

  async #print() {
    for (;;) {
      const now = this.options.now.peek(), key = settingsKey(now), preview = this.#preview, isCurrent = () => key === settingsKey(this.options.now.peek());
      const kept = this.printed.peek();
      if (this.#life.ended || !preview || (this.isMobilePdf && this.files.length > 1) || kept?.key === key && this.#filled === preview) return;
      if (kept?.key === key) {
        const shown = kept.native ? preview.showHtml(kept.native.html, kept.info) : await preview.show(kept.bytes);
        if (shown) this.#filled = preview;
        continue;
      }
      try {
        if (this.#job?.theme !== now.theme || !this.#job.print.ready) {
          this.#drop();
          this.#job = { theme: now.theme, print: this.#module.pdf.createDocument(this.files, this.title) };
          await this.#job.print.build(now);
        }
        const { print } = this.#job;
        await print.apply(now);
        if (this.isMobilePdf) {
          const native = await print.prepareNativeRequest(now);
          const { geometry } = print.preparedPage();
          const info = preview.showHtml(native.html, { pages: 1, widthMm: geometry.width, heightMm: geometry.pageHeight });
          if (this.#life.ended) return;
          this.vaultLinks.value = print.vaultLinks(false);
          if (info) { this.#filled = preview; this.printed.value = { key, bytes: new Uint8Array(0), info, native }; }
          continue;
        }
        const bytes = await print.printToBytes(now), info = await preview.show(bytes);
        if (this.#life.ended) return;
        this.vaultLinks.value = print.vaultLinks(this.separate);
        if (info) { this.#filled = preview; this.printed.value = { key, bytes, info }; }
      } catch (error) {
        this.#drop();
        if (this.#life.ended || isCurrent()) throw error;
      }
    }
  }

  #drop() { this.#job?.print.destroy(); this.#job = null; }

  async #saveWord() {
    const { signal } = this.#life, { multiMode, openAfterExport } = this.options.now.peek();
    const { written, omissions, warnings } = await this.#module.run({ files: this.files, format: "docx", title: this.title, multiMode: this.files.length > 1 ? multiMode : "merge", openAfter: openAfterExport }, {
      signal, onProgress: ({ done, total }) => { this.#count(Math.min(done + 1, total), total); },
    });
    if (signal.aborted) return true;
    if (!written.length) return false;
    await this.#module.pdf.rememberSettings({ ...this.#module.settings, multiMode, openAfterExport });
    this.#told(written.length, written.length > 1 ? folderOf(written[0]!) : written[0]!);
    const foretold = new Map(this.look.peek()?.found.omissions.map(({ kind, count }) => [kind, count]));
    const said = [...omissions.filter(({ kind, count }) => count > (foretold.get(kind) ?? 0)).map(({ message }) => message), ...describeWarnings(warnings)];
    if (said.length) this.#module.say(fill(words.lookAt, { list: listed(said.map(({ zh, en }) => [zh, en])) }), "warn");
    return true;
  }

  async #saveEach() {
    const now = this.options.now.peek(), { pdf } = this.#module, desktop = await this.#module.desktop(), folder = await desktop.pickFolder(pdf.settings.lastDir || undefined);
    if (this.#life.ended) return true;
    if (!folder) return false;
    await pdf.rememberSettings(now, folder);
    const { count, failed } = await pdf.exportSeparately(this.files, now, folder, { stopped: () => this.#life.ended, onProgress: (at, all) => { this.#count(at, all); } });
    if (count) this.#told(count, folder);
    if (!failed.length) { if (now.openAfterExport && count && !this.#life.ended) desktop.openPath(folder); return true; }
    if (!count) throw failed[0]!.error;
    this.#module.say(fill(words.notExported, { notes: listed(failed.map(({ file }) => asWritten(file.basename))), why: inWords(failed[0]!.error) }), "warn");
    if (now.openAfterExport && !this.#life.ended) desktop.openPath(folder);
    return true;
  }

  async #saveOne() {
    if (this.isMobilePdf) {
      if (this.files.length > 1) return false;
      await this.#settle();
      if (this.#life.ended) return true;
      const now = this.options.now.peek(), printed = this.printed.peek(), mobile = await this.#module.adapter.mobilePdf?.();
      if (!mobile || !printed?.native || printed.key !== settingsKey(now)) throw new Error("The print window could not be opened.");
      await this.#module.pdf.rememberSettings(now);
      await mobile.printToPdf(printed.native, this.#life.signal);
      if (this.#life.ended) return true;
      this.#module.say(words.sentToPdf);
      return true;
    }
    await this.#settle();
    const range = this.chosen.peek();
    if (this.#life.ended) return true;
    if (!range.ok) return false;
    const now = this.options.now.peek(), { pdf } = this.#module, desktop = await this.#module.desktop();
    const path = await desktop.pickSavePath(this.title, pdf.settings.lastDir || undefined);
    if (this.#life.ended) return true;
    if (!path) return false;
    await pdf.rememberSettings(now, desktop.dirnamePath(path));
    await this.#settle();
    const printed = this.printed.peek(), print = this.#job?.print;
    if (this.#life.ended) return true;
    if (printed?.key !== settingsKey(now) || !print) throw new Error("The print window could not be opened.");
    const some: PdfPrintOptions = { ...now, pageRange: range.text, pageCount: printed.info.pages };
    let { bytes } = printed;
    if (range.text) await (this.#work = this.#alone(async () => { bytes = await print.printToBytes(some); }));
    if (this.#life.ended) return true;
    await desktop.writeFile(path, bytes);
    this.#told(1, path);
    if (now.openAfterExport) desktop.openPath(path);
    return true;
  }

  #count(at: number, all: number) { if (all > 1) this.doing.value = fill(words.exporting, { at, all }); }
  #told(count: number, path: string) { this.#module.say(count > 1 ? fill(words.savedAll, { files: filesOf(count), path }) : fill(words.saved, { path })); }
}
export const notMade = (error: unknown): Words => fill(words.notMade, { why: inWords(error) });
export const wasSaved = (path: string): Words => fill(words.saved, { path });
export const sentToPdf = (): Words => words.sentToPdf;
