import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createEnv, destroyEnv } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../scripts/build.ts";
import { collectText, validateDocxPackage, walkXml } from "../modules/export/word/ooxml-validator.ts";

const OUT_DIR = process.env.EXPORT_WORD_OUT || "";
const T3 = "```";

function makeSamplePng(width = 360, height = 160) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = bytes => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const adler32 = bytes => {
    let a = 1;
    let b = 0;
    for (let i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  };
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };
  const stride = 1 + width * 3;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      const border = x < 3 || y < 3 || x >= width - 3 || y >= height - 3;
      const bar1 = x >= 36 && x <= 104 && y >= 50 && y <= 130;
      const bar2 = x >= 140 && x <= 208 && y >= 28 && y <= 130;
      const bar3 = x >= 244 && x <= 312 && y >= 68 && y <= 130;
      const axis = y === 131 && x >= 24 && x <= 336;
      if (border) {
        raw[p] = 203; raw[p + 1] = 213; raw[p + 2] = 225;
      } else if (bar1) {
        raw[p] = 37; raw[p + 1] = 99; raw[p + 2] = 235;
      } else if (bar2) {
        raw[p] = 13; raw[p + 1] = 148; raw[p + 2] = 136;
      } else if (bar3) {
        raw[p] = 124; raw[p + 1] = 58; raw[p + 2] = 237;
      } else if (axis) {
        raw[p] = 100; raw[p + 1] = 116; raw[p + 2] = 139;
      } else {
        raw[p] = 248; raw[p + 1] = 250; raw[p + 2] = 252;
      }
    }
  }
  const chunks = [new Uint8Array([0x78, 0x01])];
  for (let pos = 0; pos < raw.length; pos += 65535) {
    const len = Math.min(65535, raw.length - pos);
    const hdr = new Uint8Array(5);
    hdr[0] = pos + len >= raw.length ? 1 : 0;
    hdr[1] = len & 0xff;
    hdr[2] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    hdr[3] = nlen & 0xff;
    hdr[4] = (nlen >>> 8) & 0xff;
    chunks.push(hdr, raw.subarray(pos, pos + len));
  }
  const adl = new Uint8Array(4);
  new DataView(adl.buffer).setUint32(0, adler32(raw), false);
  chunks.push(adl);
  const zlen = chunks.reduce((s, c) => s + c.length, 0);
  const zbuf = new Uint8Array(zlen);
  let off = 0;
  for (const c of chunks) { zbuf.set(c, off); off += c.length; }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; ihdr[9] = 2;
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", zbuf), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

const BADGE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="96" viewBox="0 0 320 96"><rect x="2" y="2" width="316" height="92" rx="10" fill="#EFF6FF" stroke="#2563EB" stroke-width="2"/><text x="24" y="42" fill="#1E3A8A" font-family="sans-serif" font-size="18" font-weight="bold">Orbit Export Pipeline</text><text x="24" y="68" fill="#475569" font-family="sans-serif" font-size="13">Markdown -&gt; Still -&gt; Native Word (.docx)</text></svg>';

const ZH_NOTE = [
  "---",
  "title: 星轨写作与导出系统季度评审报告",
  "subtitle: 2026 年第四季度端到端验证（合成样例）",
  "author:",
  "  - 林清远",
  "  - 陈致远",
  "date: 2026-12-29",
  "summary: 本报告覆盖标题层级、富文本行内样式、嵌套列表与任务、对齐表格、引用与标注框、代码块、行内与独立公式、图片、Mermaid 流程图、片段嵌入与隐私清理。",
  "internal_secret: TOP_SECRET_ZH_PROP",
  "---",
  "",
  "## 一、核心交付概览",
  "",
  "本季度将原有十个团队插件与八个个人插件整合为单一插件 **Orbit in Obsidian**，支持 *桌面端与移动端共用核心代码*，移除了~~旧版轮询同步~~，并将关键路径延迟压缩至 ==18 ms==（详见 `fromNote(tree, ways)`）。同时支持 <u>下划线</u>、上标 E = mc<sup>2</sup> 与下标 H<sub>2</sub>O[^1]。%%SECRET_ZH_COMMENT%% <!-- SECRET_ZH_HTML --> <!-- orbit-id:SECRET_ZH_ORBIT --> ^hidden-zh-id",
  "",
  "更多细节请参阅本文 [[#二、性能基准与表格]]、[[私密目录/内部评审记录|第四季度公开评审纪要]] 以及 [Orbit 技术规范](https://example.org/orbit/spec)，并附行内补充说明^[本段全部数字均为合成测试数据。]。",
  "",
  "- 核心架构升级",
  "  - 单一解析器输出不可变语法树",
  "  - 纯数据中间表达 `Still` 统一驱动 Word 与后续 Markdown 导出",
  "    1. 按需加载 `docx` 引擎，插件启动零开销",
  "    2. 桌面端与手机端共用同一套导出流程",
  "- [x] 完成 `fromNote` 纯函数转换与隐私剥离",
  "- [x] 在统一导出弹窗中提供 PDF 与 Word 格式切换",
  "- [ ] 后续迭代补充主题切换与封面配置",
  "",
  "## 二、性能基准与表格",
  "",
  "| 模块 | 中位耗时 | 体积增量 | 平台支持 |",
  "| :--- | :---: | ---: | :---: |",
  "| 解析器 `markdown` | **1.8 ms** | 14 KB | 全平台 |",
  "| 转换层 `fromNote` | 2.4 ms | ==12 KB== | 全平台 |",
  "| 原生 Word 引擎 | 11.2 ms | 按需加载 | 全平台 |",
  "| 端到端完整导出 | 16.5 ms | 零启动开销 | 全平台 |",
  "",
  "> [!tip] 隐私清理保证",
  "> 导出前自动剥离所有 YAML 属性、`%%` 注释、HTML 注释、`^id` 块标记与 Orbit 隐藏标记，并将指向库内其他笔记的链接转为纯文字，在写入文件前向用户清晰展示移除清单。",
  "",
  "> 好的文档工具应当让作者专注于思考与表达，把排版、公式与兼容性默默做到位。",
  "",
  "## 三、数学公式、图表与代码",
  "",
  "行内公式 $e^{i\\pi} + 1 = 0$ 与岭回归目标函数如下：",
  "",
  "$$",
  "\\hat{\\beta} = \\arg\\min_{\\beta} \\sum_{i=1}^{n} (y_i - x_i^{\\top}\\beta)^2 + \\lambda \\|\\beta\\|_2^2",
  "$$",
  "",
  "![[metrics.png|合成吞吐量柱状图|340]]",
  "",
  "![[pipeline.svg|导出链路示意图|320]]",
  "",
  T3 + "mermaid",
  "flowchart LR",
  "  A[Obsidian 笔记] --> B[fromNote 转换]",
  "  B --> C[Still 文档]",
  "  C --> D[Word 文件]",
  T3,
  "",
  T3 + "ts",
  "export async function exportToWord(markdown: string) {",
  "  const { doc, omissions } = await fromNote(parse(markdown));",
  "  return { doc, omissions };",
  "}",
  T3,
  "",
  "## 四、嵌入片段与附录",
  "",
  "![[Appendix#关键结论]]",
  "",
  "---",
  "",
  "[^1]: 实测环境为合成基准仓库，不含任何真实团队数据。",
].join("\n");

const EN_NOTE = [
  "---",
  "title: Orbit Unified Export Architecture Review",
  "subtitle: Q4 2026 End-to-End Word Verification (Synthetic)",
  "author: Claire Bennett, David Morales",
  "date: 2026-12-29",
  "summary: Comprehensive English verification note covering headings, nested lists, checkboxes, aligned tables, callouts, code highlighting, native OMML equations, embedded images, Mermaid diagrams, transclusions, and privacy stripping.",
  "internal_secret: TOP_SECRET_EN_PROP",
  "---",
  "",
  "## 1. Executive Overview",
  "",
  "Round dev.24 consolidates eighteen separate plugins into one **Orbit in Obsidian** package with *shared desktop and mobile modules*, replacing ~~periodic polling~~ with an ==event-driven kernel== powered by `fromNote(tree, ways)`. Inline formatting includes <u>underline</u>, superscript 2<sup>10</sup> = 1024, and subscript CO<sub>2</sub>[^1]. %%SECRET_EN_COMMENT%% <!-- SECRET_EN_HTML --> <!-- orbit-id:SECRET_EN_ORBIT --> ^hidden-en-id",
  "",
  "Jump to [[#2. Benchmarks and Alignment]], read [[InternalFolder/PrivateMemo|Public Architecture Summary]], or open the [External Reference](https://example.org/orbit/word) with an inline note^[All figures in this document are synthetic test fixtures.].",
  "",
  "- Unified export pipeline",
  "  - Pure parser produces an immutable syntax tree",
  "  - `fromNote` converts every Obsidian block and mark into `Still`",
  "    1. Lazy-loads `docx` only when exporting to Word",
  "    2. Runs identically on desktop and mobile devices",
  "- [x] Pure note-to-Still conversion with privacy omission report",
  "- [x] Word format choice beside PDF in the single export dialog",
  "- [ ] Custom themes and covers in a follow-up milestone",
  "",
  "## 2. Benchmarks and Alignment",
  "",
  "| Stage | Median Time | Footprint | Platform |",
  "| :--- | :---: | ---: | :---: |",
  "| Markdown Parser | **1.8 ms** | 14 KB | Desktop & Mobile |",
  "| Note Converter | 2.4 ms | ==12 KB== | Desktop & Mobile |",
  "| Native Word Engine | 11.2 ms | Lazy chunk | Desktop & Mobile |",
  "| Full Pipeline | 16.5 ms | 0 KB startup | Desktop & Mobile |",
  "",
  "> [!info] Privacy Guarantee",
  "> Frontmatter properties, `%%` comments, HTML comments, `^id` block references, and Orbit hidden marks never leave the vault unseen. Vault links become plain text, and the dialog lists every omission before writing the file.",
  "",
  "> Clean typography should be automatic: authors write plain notes, and readers receive a document ready to share.",
  "",
  "## 3. Equations, Figures, and Code",
  "",
  "Inline Euler identity $e^{i\\pi} + 1 = 0$ alongside the Gaussian integral:",
  "",
  "$$",
  "\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}",
  "$$",
  "",
  "![[metrics.png|Synthetic Throughput Bars|340]]",
  "",
  "![[pipeline.svg|Export Pipeline Overview|320]]",
  "",
  T3 + "mermaid",
  "flowchart LR",
  "  N[Obsidian Note] --> F[fromNote]",
  "  F --> S[Still Document]",
  "  S --> W[Word .docx]",
  T3,
  "",
  T3 + "ts",
  "export function summarize(values: readonly number[]): number {",
  "  return values.reduce((acc, item) => acc + item, 0);",
  "}",
  T3,
  "",
  "## 4. Embedded Section",
  "",
  "![[Appendix#Key Takeaway]]",
  "",
  "---",
  "",
  "[^1]: Measured in an isolated synthetic Obsidian vault.",
].join("\n");

const APPENDIX_NOTE = [
  "# Appendix",
  "",
  "## 关键结论",
  "",
  "此段内容来自独立笔记的章节嵌入，验证跨笔记引用在 Word 导出中能够自然融入正文。",
  "",
  "## Key Takeaway",
  "",
  "This paragraph is transcluded from a sibling note section to prove bounded note embeds render seamlessly in Word.",
].join("\n");

const answerDialogs = (host, targetFile) => host.eval(file => window.require("@electron/remote").require("vm").runInThisContext(`(() => {
  const { dialog } = process.mainModule.require("electron");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(file)} });
  return true;
})()`), targetFile);

async function shot(host, name) {
  if (!OUT_DIR) return;
  const { data } = await host.cdp.send("Page.captureScreenshot", { format: "png" });
  await writeFile(path.join(OUT_DIR, name + ".png"), Buffer.from(data, "base64"));
}

if (OUT_DIR) await mkdir(OUT_DIR, { recursive: true });
const orbitFiles = await buildPlugin();
const env = await createEnv({ devices: [{ name: "orbit-word-e2e", login: "maint" }] });
const exportsDir = OUT_DIR || path.join(env.root, "exports");
await mkdir(exportsDir, { recursive: true });

let host = null;

try {
  const dev = env.devices[0];
  await mkdir(path.join(dev.vault, "Notes"), { recursive: true });
  await writeFile(path.join(dev.vault, "Notes", "zh-report.md"), ZH_NOTE, "utf8");
  await writeFile(path.join(dev.vault, "Notes", "en-report.md"), EN_NOTE, "utf8");
  await writeFile(path.join(dev.vault, "Notes", "Appendix.md"), APPENDIX_NOTE, "utf8");
  await writeFile(path.join(dev.vault, "Notes", "metrics.png"), makeSamplePng(360, 160));
  await writeFile(path.join(dev.vault, "Notes", "pipeline.svg"), BADGE_SVG, "utf8");

  const configDir = path.join(dev.vault, ".obsidian");
  await writeFile(path.join(configDir, "community-plugins.json"), "[]");
  writePlugin(path.join(configDir, "plugins", "orbit"), orbitFiles);

  host = new Host(dev, { log: console.log });
  await host.launch();
  await host.openVault();
  await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  const enabled = await host.enablePlugins(["orbit"]);
  assert.deepEqual(enabled.errors, {}, JSON.stringify(enabled));
  await host.waitFor(() => Boolean(window.app?.plugins?.plugins?.orbit?.exportModule), [], { timeout: 30_000, label: "orbit export loaded" });

  // 1. Export Chinese note via the unified dialog (switching from PDF to Word, inspecting omissions, exporting)
  await host.eval(async () => {
    window.localStorage.setItem("language", "zh");
    const file = window.app.vault.getAbstractFileByPath("Notes/zh-report.md");
    await window.app.workspace.getLeaf(false).openFile(file);
  });
  await host.eval(() => {
    const mod = window.app.plugins.plugins.orbit.exportModule;
    const note = mod.adapter.getNoteByPath("Notes/zh-report.md");
    mod.openDialog([note], { format: "pdf" });
  });
  await host.waitFor(() => Boolean(document.querySelector('.orbit-pdf-dialog .orbit-export-format button[data-id="docx"]')), [], { timeout: 15_000, label: "format switcher visible" });

  // Click Word format button in the one dialog
  await host.eval(() => {
    const btn = document.querySelector('.orbit-pdf-dialog .orbit-export-format button[data-id="docx"]');
    btn.click();
  });
  await host.waitFor(() => Boolean(document.querySelector(".orbit-pdf-dialog .orbit-word-omissions-list")), [], { timeout: 15_000, label: "zh word omissions shown" });

  const zhDialogInfo = await host.eval(() => ({
    format: document.querySelector(".orbit-pdf-dialog")?.dataset.format,
    omissions: Array.from(document.querySelectorAll(".orbit-word-omission-item")).map(el => el.textContent),
    pills: Array.from(document.querySelectorAll(".orbit-word-pill")).map(el => el.textContent),
  }));
  console.log("ZH Dialog Info:", JSON.stringify(zhDialogInfo));
  assert.equal(zhDialogInfo.format, "docx");
  assert.ok(zhDialogInfo.omissions.length >= 4, "expected omissions listed in dialog");
  await shot(host, "dialog-zh-light");

  const zhOutPath = path.join(exportsDir, "zh-note.docx");
  await answerDialogs(host, zhOutPath);
  await host.eval(async () => {
    const mod = window.app.plugins.plugins.orbit.exportModule;
    const dlg = Array.from(mod.dialogs)[0];
    dlg.s.openAfterExport = false;
    await dlg.doExport();
  });

  const zhBytes = new Uint8Array(await readFile(zhOutPath));
  const zhVal = validateDocxPackage(zhBytes);
  assert.deepEqual(zhVal.errors, [], "ZH docx OOXML errors: " + zhVal.errors.join("; "));
  const zhDocXml = zhVal.xml.get("word/document.xml");
  const zhText = collectText(zhDocXml);
  assert.ok(zhText.includes("星轨写作与导出系统季度评审报告"));
  assert.ok(zhText.includes("第四季度公开评审纪要"));
  assert.ok(zhText.includes("此段内容来自独立笔记的章节嵌入"));
  for (const leaked of ["TOP_SECRET_ZH_PROP", "SECRET_ZH_COMMENT", "SECRET_ZH_HTML", "SECRET_ZH_ORBIT", "hidden-zh-id", "私密目录"]) {
    assert.ok(!zhText.includes(leaked), "ZH docx leaked: " + leaked);
  }
  const zhMaths = [];
  walkXml(zhDocXml, n => { if (n.tag === "m:oMath") zhMaths.push(n); });
  assert.ok(zhMaths.length >= 2, "expected >= 2 OMML formulas in ZH docx, got " + zhMaths.length);
  const zhMedia = Array.from(zhVal.parts.keys()).filter(k => k.startsWith("word/media/"));
  console.log("ZH docx OK:", zhBytes.byteLength, "bytes, OMML:", zhMaths.length, "media:", zhMedia);
  assert.ok(zhMedia.length >= 3, "expected PNG + SVG + Mermaid media in ZH docx, got " + JSON.stringify(zhMedia));

  // 2. Export English note via dialog in Dark theme + English UI + export.run verification
  await host.eval(async () => {
    window.localStorage.setItem("language", "en");
    document.body.classList.add("theme-dark");
    const mod = window.app.plugins.plugins.orbit.exportModule;
    const note = mod.adapter.getNoteByPath("Notes/en-report.md");
    mod.openDialog([note], { format: "docx" });
  });
  await host.waitFor(() => Boolean(document.querySelector(".orbit-pdf-dialog .orbit-word-omissions-list")), [], { timeout: 15_000, label: "en word omissions shown" });
  await shot(host, "dialog-en-dark");

  const enOutPath = path.join(exportsDir, "en-note.docx");
  await answerDialogs(host, enOutPath);
  await host.eval(async () => {
    const mod = window.app.plugins.plugins.orbit.exportModule;
    const dlg = Array.from(mod.dialogs)[0];
    dlg.s.openAfterExport = false;
    await dlg.doExport();
  });

  const enBytes = new Uint8Array(await readFile(enOutPath));
  const enVal = validateDocxPackage(enBytes);
  assert.deepEqual(enVal.errors, [], "EN docx OOXML errors: " + enVal.errors.join("; "));
  const enDocXml = enVal.xml.get("word/document.xml");
  const enText = collectText(enDocXml);
  assert.ok(enText.includes("Orbit Unified Export") && enText.includes("Architecture Review"));
  assert.ok(enText.includes("Public Architecture Summary"));
  assert.ok(enText.includes("This paragraph is transcluded from a sibling note section"));
  for (const leaked of ["TOP_SECRET_EN_PROP", "SECRET_EN_COMMENT", "SECRET_EN_HTML", "SECRET_EN_ORBIT", "hidden-en-id", "InternalFolder"]) {
    assert.ok(!enText.includes(leaked), "EN docx leaked: " + leaked);
  }
  const enMaths = [];
  walkXml(enDocXml, n => { if (n.tag === "m:oMath") enMaths.push(n); });
  assert.ok(enMaths.length >= 2, "expected >= 2 OMML formulas in EN docx, got " + enMaths.length);
  const enMedia = Array.from(enVal.parts.keys()).filter(k => k.startsWith("word/media/"));
  console.log("EN docx OK:", enBytes.byteLength, "bytes, OMML:", enMaths.length, "media:", enMedia);
  assert.ok(enMedia.length >= 3, "expected PNG + SVG + Mermaid media in EN docx, got " + JSON.stringify(enMedia));

  // 3. Also test programmatic export.run operation directly from plugin instance
  const runOutPath = path.join(exportsDir, "run-op-test.docx");
  const runResult = await host.eval(async outPath => {
    const plugin = window.app.plugins.plugins.orbit;
    return plugin.runExport({
      files: ["Notes/en-report.md"],
      format: "docx",
      destination: outPath,
      openAfter: false,
    });
  }, runOutPath);
  assert.deepEqual(runResult.written, [runOutPath]);
  assert.ok(runResult.bytes > 2000);
  assert.ok(runResult.omissions.length >= 4);
  console.log("export.run op OK:", runResult.bytes, "bytes, omissions:", runResult.omissions.length);
} finally {
  if (host) await host.quit().catch(() => {});
  await destroyEnv(env.root);
}
