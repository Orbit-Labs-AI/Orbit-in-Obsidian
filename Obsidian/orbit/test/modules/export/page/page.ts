import { exportFolder } from "../../../../src/platform/export-files.ts";
import { ExportModule } from "../../../../src/modules/export/module.ts";
import type { PrintDocument } from "../../../../src/modules/export/pdf/engine.ts";
import { DEFAULT_SETTINGS } from "../../../../src/modules/export/pdf/settings.ts";
import type { Format } from "../../../../src/modules/export/session.ts";
import type { ExportHostAdapter, ExportNoteRef, PdfPrintOptions } from "../../../../src/platform/export-adapter.ts";
import type { WordHostAdapter } from "../../../../src/platform/word-adapter.ts";
import type { Screens } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };

const DIAGRAMS = "\n\n```mermaid\nflowchart LR\n```\n\n```heatmap\ncolumns [Mon]\n```\n\n```mermaid\nbroken\n```\n";
async function drawDiagram(language: string, source: string) {
  if (source === "broken") return null;
  const canvas = document.createElement("canvas"), on = canvas.getContext("2d")!;
  [canvas.width, canvas.height, on.fillStyle] = [480, 120, language === "heatmap" ? "#2a78d6" : "#e6e6e6"];
  on.fillRect(0, 0, 480, 120);
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done));
  return { png: new Uint8Array(await blob!.arrayBuffer()), title: language === "heatmap" ? "Week" : "", width: 480, height: 120 };
}
const GUIDE = `---
author: Lin
---
## 停泊费用

小型帆船每晚停泊费为 **40 克朗**，请在码头亭缴费。费用按船长计算，公式是 $f = 4 \\cdot l$[^1]，==十一月到次年三月==减半。

> [!note] 冬季开放时间
> 十一月至次年三月仅开放东侧泊位，见 [[内部安排|公开的说明]]。

| 船型 | 每晚 | 每周 |
| --- | ---: | ---: |
| 小型帆船 | 40 | 240 |
| 机动艇 | 65 | 390 |
| 双体船 | 90 | 540 |

### 到港之后

- [x] 更新码头指示牌
- [ ] 核对冬季费率表
- 通话频道是 *VHF 12*，夜间改为 \`VHF 16\`
  1. 先报船名
  2. 再报船长

\`\`\`text
VHF 12  07:00-19:00
\`\`\`

> 潮水不等人。

%%只给自己看的备注%% ^block-id

[^1]: 船长以米计，不足一米按一米算。
`;

/** The dialog with everything around it played: notes, the print window and what the system asks. */
export function start() {
  const asked = new URLSearchParams(location.search), get = (name: string, normal: string) => asked.get(name) ?? normal;
  const lang = (asked.getAll("lang").at(-1) ?? "zh") as "zh" | "en", theme = get("look", "orbit-light"), phone = asked.has("phone"), count = Number(get("notes", "1")), pages = Number(get("pages", "5"));
  document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[theme] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", `${get("size", "16")}px`);
  const around = pageHost(lang), { host } = around, written: string[] = [], said: string[] = [], opened: string[] = [];
  const bench = { host, errors: around.errors, written, said, opened, hold: asked.has("loading"), fail: asked.has("failed"), target: "/Users/lin/Documents/Harbour.pdf" as string | null, slow: 0, kept: null as Record<string, unknown> | null, printed: [] as PdfPrintOptions[], module: null as unknown as ExportModule, open(format: Format) { module.open(module.notesIn(paths), format); } };
  const title = lang === "zh" ? "港口停泊指南" : "Harbour guide", paths = Array.from({ length: count }, (_, index) => `Guide/${title}${index ? ` ${index + 1}` : ""}.md`);
  const note = (path: string): ExportNoteRef => ({ kind: "note", path, basename: path.split("/").at(-1)!.slice(0, -3), extension: "md" });
  const desktop = { pickSavePath: async () => bench.target, pickFolder: async () => bench.target && "/Users/lin/Documents", openPath: (path: string) => { opened.push(path); }, writeFile: async (path: string) => { written.push(path); }, folder: async (dir: string) => exportFolder(dir, [], (base, name) => base + "/" + name), dirnamePath: (path: string) => path.replace(/\/[^/]*$/, "") };
  const adapter = {
    paperLocale: () => lang,
    isMacOS: true, availability: () => phone ? { available: false, reason: { zh: "", en: "" } } : { available: true }, desktop: async () => desktop, getVaultName: () => "Harbour", getVaultConfig: () => undefined,
    getNoteByPath: (path: string) => paths.includes(path) ? note(path) : null, listNotesInFolder: () => paths.map(note), readNoteMarkdown: async () => { if (bench.hold) await new Promise(() => {}); if (bench.fail) throw new Error("Note not found: Guide/Harbour.md"); return asked.has("empty") ? "" : asked.has("diagrams") ? GUIDE + DIAGRAMS : GUIDE; },
    resolveLink: () => null, parseFrontmatter: () => ({ author: "Lin" }), formatDateNow: () => ({ date: "2026-12-29", time: "10:00" }), readOldChoices: async () => ({}),
    formulas: async () => (latex: string) => { const drawn = document.createElement("i"); drawn.textContent = latex.replace("\\cdot", "·"); return drawn; },
    loadPdfJs: async () => ({ getDocument: ({ data }: { data: Uint8Array }) => {
      const { width, height, total } = JSON.parse(new TextDecoder().decode(data)) as { width: number; height: number; total: number };
      return { promise: Promise.resolve({ numPages: total, destroy() {}, getPage: async (page: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: width * scale, height: height * scale, scale }),
        render: ({ canvasContext: on, viewport }: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number; scale: number } }) => {
          on.fillStyle = "white"; on.fillRect(0, 0, viewport.width, viewport.height); on.scale(viewport.scale, viewport.scale); on.fillStyle = "#222";
          on.font = "600 20px sans-serif"; on.fillText(page === 1 ? title : `${title} ${page}`, 54, 80);
          on.font = "11px sans-serif"; for (let line = 0; line < 30; line++) on.fillText("小型帆船每晚停泊费为 40 克朗，请在码头亭缴费。The harbour is open all winter.", 54, 110 + line * 20, width - 108);
          return { promise: Promise.resolve() };
        },
      }) }) };
    } }),
  } as unknown as ExportHostAdapter;
  const renderWord: NonNullable<WordHostAdapter["renderWord"]> = async () => ({ bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]), warnings: [], stats: { blocks: 0, headings: 0, tables: 0, formulas: 0, formulaFallbacks: 0, pictures: 0, footnotes: 0, durationMs: 0 } });
  const module = bench.module = new ExportModule(adapter, { isMobile: phone, readBinaryAsset: async () => null, drawDiagram, renderWord, saveWordToVault: async (name: string) => { written.push(name); return `${name}.docx`; } } as unknown as WordHostAdapter, { host, here: host.home } as unknown as Screens, { read: () => bench.kept, write: async options => { bench.kept = { ...options }; } }, {
    bundle: async (files, name, choices) => ({
      name, texts: files.map(file => ({ to: file.basename + ".md", text: GUIDE })), files: [], addresses: [], missing: [],
      notes: asked.has("links") && choices.includeEmbeds !== false ? ["Harbour"] : [],
      stays: choices.properties.length ? [] : [{ kind: "property", what: ["author"] }],
    }),
  });
  const say = module.say.bind(module);
  module.say = (text, tone) => { said.push(module.inLanguage(text)); say(text, tone); };
  module.pdf.settings = { ...DEFAULT_SETTINGS, ...Object.fromEntries([...asked].filter(([key]) => key in DEFAULT_SETTINGS)) };
  module.pdf.setDocumentFactory(() => {
    const document = {
      ready: false, destroyed: false, vaultLinks: () => asked.has("links") ? 2 : 0, vaultLinkPaths: () => asked.has("links") ? paths : [], destroy() { document.destroyed = true; document.ready = false; }, async apply() {},
      async build() { if (bench.hold) await new Promise(() => {}); if (bench.fail) throw new Error("Printing took too long."); document.ready = true; },
      async printToBytes(options: PdfPrintOptions) {
        if (bench.slow) await new Promise(done => setTimeout(done, bench.slow));
        if (bench.fail) throw new Error("Printing took too long.");
        bench.printed.push(options);
        const [width, height] = options.pageSize === "A5" ? [420, 595] : options.pageSize === "Letter" ? [612, 792] : [595, 842];
        return new TextEncoder().encode(JSON.stringify({ width: options.landscape ? height : width, height: options.landscape ? width : height, total: pages, fill: " ".repeat(90_000) }));
      },
    };
    return document as unknown as PrintDocument;
  });
  Object.assign(window, { bench });
  if (!asked.has("closed")) bench.open(get("format", "pdf") as Format);
  return bench;
}
export type Bench = ReturnType<typeof start>;
