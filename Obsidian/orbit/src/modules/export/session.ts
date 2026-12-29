import type { ExportNoteRef, Formula, PdfPrintOptions, PdfSettings } from "../../platform/export-adapter.ts";
import type { StillTheme } from "../../shared/still-theme.ts";
import { asWritten, counted, derived, fill, state, type Life, type Live, type State, type Words } from "../../ui/index.ts";
import type { ExportModule } from "./module.ts";
import { Options } from "./options.ts";
import type { PrintDocument } from "./pdf/engine.ts";
import { inWords } from "./pdf/i18n.ts";
import { parsePageRange } from "./pdf/layout.ts";
import { PdfPreview, type PdfPreviewInfo } from "./pdf/preview.ts";
import { settingsKey } from "./pdf/settings.ts";
import { describeWarnings, type WordInspectionResult } from "./run.ts";
import { defaultPaperForLanguage, mergeTheme, themeForLanguage } from "../../shared/word-themes.ts";

export type Format = "pdf" | "docx";
type Printed = { readonly check: () => void; readonly key: string; readonly bytes: Uint8Array; readonly info: Pick<PdfPreviewInfo, "pages"> };
type Look = { readonly found: WordInspectionResult; readonly theme: StillTheme; readonly formula: Formula };

const SETTLES_MS = 350;
const words = {
  outside: ["文档中没有这些页面。", "These pages are not in the document."],
  exporting: ["正在导出第 {at} 篇，共 {all} 篇…", "Exporting {at} of {all}…"],
  saved: ["已保存到 {path}", "Saved as {path}"],
  savedAll: ["已在 {path} 保存 {files}", "Saved {files} in {path}"],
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
  readonly options: Options;
  readonly format: State<string>;
  readonly pages = state("all");
  readonly range = state("");
  readonly narrow = state(false);
  readonly tab = state<"preview" | "options">("preview");
  readonly #printed = state<Printed | null>(null);
  readonly printed: Live<Printed | null>;
  readonly look = state<Look | null>(null);
  readonly drawing = state(false);
  readonly failed = state<Words | null>(null);
  readonly doing = state<Words | null>(null);
  readonly vaultLinks: Live<number>;
  /** Whether the look at Word shows the document to its end. */
  readonly whole = state(true);
  readonly chosen: Live<ReturnType<typeof parsePageRange>>;
  readonly #module: ExportModule;
  readonly #life: Life;
  asksRange = false;
  #onFocus: ((selector: string) => void) | null = null;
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
    this.options = new Options(module.settings, module.ui.here.win.peek().document, selector => { this.focus(selector); });
    this.format = state(format);
    const key = derived(() => settingsKey(this.options.now.value));
    this.printed = derived(() => this.#printed.value?.key === key.value ? this.#printed.value : null);
    this.vaultLinks = derived(() => this.printed.value ? this.#job?.print.vaultLinks(this.separate) ?? 0 : 0);
    this.chosen = derived(() => parsePageRange(this.pages.value === "some" && !this.separate ? this.range.value : "", this.printed.value?.info.pages ?? 0));
    life.own(() => { this.#drop(); });
    life.effect(() => { if (!this.isWord && key.value !== this.#printed.peek()?.key) return life.after(SETTLES_MS, () => { this.draw(); }); });
    life.effect(() => { this.#choose(); });
    life.effect(() => { const { isWord } = this; this.failed.value = null; if (isWord ? !this.look.peek() : !this.printed.peek()) this.draw(); });
  }

  bindFocus(fn: (selector: string) => void) { this.#onFocus = fn; }
  focus(selector: string) { this.#onFocus?.(selector); }

  get isWord() { return this.format.value === "docx"; }
  get separate() { return this.files.length > 1 && this.options.text("multiMode").value === "separate"; }

  /** The place of the pages has come, or has come again after a look at Word. */
  show(place: HTMLElement, life: Life) {
    const preview = this.#preview = new PdfPreview(place, life, () => this.#module.adapter.loadPdfJs(), (page, through) => { this.pick(page, through); });
    life.own(() => { if (this.#preview === preview) this.#preview = null; if (this.#filled === preview) this.#filled = null; });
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
    this.asksRange = false;
    this.pages.value = text ? "some" : "all";
    this.range.value = text;
  }

  /** Every page is marked as going or staying as soon as somebody has begun to choose. */
  #choose() {
    const { ok, ranges } = this.chosen.value, some = this.pages.value === "some" && !this.separate;
    this.#preview?.choose(ok && some ? holds(ranges) : null);
  }

  refuse(): Words | null { return !this.isWord && this.pages.value === "some" && !this.separate
      && (!this.chosen.value.ok || !/\d/.test(this.range.value.normalize("NFKC"))) ? words.outside : null; }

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
      if (!this.#life.ended && !this.failed.peek() && (this.format.peek() === "docx" ? !this.look.peek() : !this.printed.peek() || this.#preview && this.#preview !== this.#filled)) this.draw();
    }
  }

  async #inspect() {
    const [found, formula] = await Promise.all([this.#module.inspect(this.files, this.title), this.#module.adapter.formulas()]);
    const theme = mergeTheme(themeForLanguage(found.doc.meta.language), { paper: { size: defaultPaperForLanguage(this.#module.adapter.paperLocale()) } });
    this.look.value = { found, formula, theme };
  }

  async #measure(bytes: Uint8Array) {
    const pdf = await (await this.#module.adapter.loadPdfJs()).getDocument({ data: bytes.slice() }).promise;
    try { return { pages: pdf.numPages }; }
    finally { await pdf.destroy(); }
  }

  async #print() {
    while (!this.#life.ended && !this.isWord) {
      const now = this.options.now.peek(), key = settingsKey(now), kept = this.printed.peek();
      if (kept) {
        const preview = this.#preview;
        if (!preview || this.#filled === preview) return;
        kept.check?.();
        if (await preview.show(kept.bytes)) this.#filled = preview;
        continue;
      }
      try {
        this.#printed.value = null;
        const print = await this.#ensureJob(now);
        await print.apply(now);
        const bytes = await print.printToBytes(now), preview = this.#preview;
        if (this.#life.ended) return;
        const info = preview ? await preview.show(bytes) : await this.#measure(bytes);
        if (!info || this.#life.ended) continue;
        if (!Number.isSafeInteger(info.pages) || info.pages < 1) throw new Error("The page range does not fit this document.");
        this.#filled = preview;
        this.#printed.value = { key, check: print.checkSources, bytes, info };
      } catch (error) {
        this.#drop();
        if (this.#life.ended || key === settingsKey(this.options.now.peek())) throw error;
      }
    }
  }

  async #ensureJob(now: PdfSettings): Promise<PrintDocument> {
    if (this.#job?.theme !== now.theme || !this.#job.print.ready) {
      this.#drop();
      this.#job = { theme: now.theme, print: this.#module.pdf.createDocument(this.files, this.title) };
      await this.#job.print.build(now);
    }
    return this.#job.print;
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
    if (this.#work) await this.#work;
    if (this.#life.ended) return true;
    await this.#settle();
    if (this.#life.ended) return true;
    const printed = this.printed.peek(), print = this.#job?.print;
    if (!printed || !print) throw new Error("The page range does not fit this document.");
    if (this.refuse()) return false;
    const range = this.chosen.peek(), now = this.options.now.peek(), { pdf } = this.#module, desktop = await this.#module.desktop();
    const path = await desktop.pickSavePath(this.title, pdf.settings.lastDir || undefined);
    if (this.#life.ended) return true;
    if (!path) return false;
    if (this.printed.peek() !== printed || this.#work || this.isWord || this.separate) throw new Error("The page range does not fit this document.");
    let bytes = printed.bytes;
    if (range.text) {
      const some: PdfPrintOptions = { ...now, pageRange: range.text, pageCount: printed.info.pages };
      await (this.#work = this.#alone(async () => { bytes = await print.printToBytes(some); }));
    }
    if (this.#life.ended) return true;
    await pdf.rememberSettings(now, desktop.dirnamePath(path));
    if (this.#life.ended) return true;
    printed.check?.();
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
