import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { computeGeometry } from "../../../src/modules/export/pdf/layout.ts";
import { DEFAULT_SETTINGS } from "../../../src/modules/export/pdf/settings.ts";
import { collectText, readZipEntries, validateDocxPackage, walkXml, type XmlNode } from "./word/ooxml-validator.ts";
import { openHarness, pdfRun, png } from "./helpers/export-harness.ts";
const ROOT = "Notes/季度发布报告.md";
const SHARED_TARGET = "Notes/协作约定.md";
const PRIVATE_TARGET = "Private/秘密薪酬.md";
const PRIVATE_BODY = "PRIVATE_PAYROLL_CANARY_77441";
const PRIVATE_NAME = "秘密薪酬";
const EXTERNAL_URL = "https://example.com/release-guide";

const SOURCE = [
  "---",
  "author: 林澈",
  "---",
  "",
  "# 季度发布报告",
  "",
  "## 发布概览 Overview",
  "",
  "本季度我们完成了跨格式排版升级，English prose stays readable, with **重点结论 BoldKey** and *斜体备注 ItalicNote* and \`codeToken9\`.",
  "",
  "### 细节 Details",
  "",
  "参阅内部说明 [[Notes/协作约定|协作约定说明]]，外部资料见 [外部文档链接](https://example.com/release-guide)，另附私密备忘 [[Private/秘密薪酬]]。",
  "",
  "| 模块 Module | 负责人 Owner | 状态 Status |",
  "| --- | --- | --- |",
  "| 导出引擎 Export | 林澈 | 已完成 Done |",
  "| 隐私保护 Privacy | 安然 | 已核验 Verified |",
  "",
  "![[Images/good-pic.png|good-pic]]",
  "",
].join("\n");

const CELLS = [
  "模块 Module", "负责人 Owner", "状态 Status",
  "导出引擎 Export", "林澈", "已完成 Done",
  "隐私保护 Privacy", "安然", "已核验 Verified",
];
const KEPT_PHRASES = [
  "季度发布报告", "发布概览", "细节 Details",
  "跨格式排版升级", "English prose stays readable",
  "重点结论 BoldKey", "斜体备注 ItalicNote", "codeToken9",
  "协作约定说明", "外部文档链接", ...CELLS,
];

function findAll(root: XmlNode, tag: string): XmlNode[] {
  const out: XmlNode[] = [];
  walkXml(root, node => { if (node.tag === tag) out.push(node); });
  return out;
}

test("the same long mixed-language note exports consistently to Markdown, Word and PDF with shared layout facts, clean links, real attachments and honest omissions", { tags: ["export.markdown", "export.word", "export.pdf-dialog"] }, async t => {
  const files = {
    [ROOT]: SOURCE,
    [SHARED_TARGET]: "# 协作约定\n\nShared convention body not part of this export.\n",
    [PRIVATE_TARGET]: `# ${PRIVATE_NAME}\n\n${PRIVATE_BODY}\n`,
  };
  const assets = { "Images/good-pic.png": png };
  const h = await openHarness({ kind: "team", files, assets });
  t.after(() => h.close());
  const outDir = await mkdtemp(join(tmpdir(), "orbit-three-formats-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));

  const rootRef = h.module.notesIn([ROOT])[0]!;
  const choices = { reader: "github" as const, as: "folder" as const, several: "separate" as const, properties: [] };
  const bundle = await h.world.finish(h.module.markdown!.bundle([rootRef], "季度发布报告", choices, { signal: new AbortController().signal, onProgress() {} }));

  const mdOut = await pdfRun(h, { files: [ROOT], format: "markdown", destination: outDir, markdown: { as: "folder" } });
  const mdFile = mdOut.written.find(path => path.endsWith(".md"))!;
  const mdPngs = mdOut.written.filter(path => path.endsWith(".png"));
  const mdText = await readFile(mdFile, "utf8");
  assert.equal(mdText, bundle.texts[0]!.text, "written Markdown matches makeBundle text");

  const wordOut = await pdfRun(h, { files: [ROOT], format: "docx", destination: "/out/three-formats.docx" });
  const docxBytes = h.pdf.writtenFiles.get("/out/three-formats.docx")!;
  const validated = validateDocxPackage(docxBytes);
  assert.deepEqual(validated.errors, [], "Word package passes OOXML validation");
  const documentXml = validated.xml.get("word/document.xml")!;
  const wordText = collectText(documentXml);
  const wordCells = findAll(documentXml, "w:tc").map(cell => collectText(cell));
  const docxEntries = readZipEntries(docxBytes);
  const wordMedia = [...docxEntries.keys()].filter(name => name.startsWith("word/media/"));
  const relsXml = new TextDecoder().decode(docxEntries.get("word/_rels/document.xml.rels")!);

  const pdfOut = await pdfRun(h, { files: [ROOT], format: "pdf", destination: "/out/three-formats.pdf" });
  const pdfHtml = new TextDecoder().decode(h.pdf.writtenFiles.get("/out/three-formats.pdf")!);
  const geometry = computeGeometry({ ...DEFAULT_SETTINGS }, 700);

  const leakRe = /秘密薪酬|PRIVATE_PAYROLL_CANARY_77441|Private\//;
  for (const [format, text] of [["markdown", mdText], ["word", wordText], ["pdf html", pdfHtml]] as const) {
    for (const phrase of KEPT_PHRASES) assert.ok(text.includes(phrase), `${format} keeps "${phrase}"`);
    assert.ok(!leakRe.test(text), `${format} leaks nothing from the private note title, body or path`);
  }

  for (const [format, omissions] of [["markdown", mdOut.omissions], ["word", wordOut.omissions], ["pdf", pdfOut.omissions]] as const) {
    assert.ok(omissions.length > 0, `${format} reports omissions`);
    assert.ok(omissions.some(o => o.kind === "vault-link" && o.count >= 1), `${format} honestly reports omitted vault/private links: ${JSON.stringify(omissions)}`);
    assert.ok(!omissions.some(o => o.kind === "picture-missing"), `${format} does not report the exported picture as missing`);
    assert.ok(!leakRe.test(JSON.stringify(omissions)), `${format} omissions leak no private title, body or path`);
    for (const o of omissions) {
      assert.ok(o.message.en.length > 0 && o.message.zh.length > 0, `${format} omission has bilingual message`);
    }
  }

  assert.ok(!bundle.missing.includes("good-pic.png") && !bundle.missing.some(name => name.includes("good-pic")), "good-pic.png is not in missing");
  assert.deepEqual(bundle.missing, [], "makeBundle missing list is empty when good-pic.png exists");
  assert.equal(bundle.files.length, 1, "one attachment file in Markdown bundle");
  assert.ok(bundle.files[0]!.to.includes("good-pic.png"));
  assert.deepEqual(await bundle.files[0]!.read(), png, "Markdown bundle carries exact picture bytes");
  assert.deepEqual(mdPngs.length, 1, "one picture written beside Markdown");
  assert.deepEqual(new Uint8Array(await readFile(mdPngs[0]!)), png, "written Markdown attachment is byte-identical");
  assert.ok(bundle.addresses.includes(EXTERNAL_URL) && mdText.includes(EXTERNAL_URL), "Markdown keeps external address");
  assert.ok(!mdText.startsWith("---"), "unselected frontmatter stays out of Markdown");
  assert.ok(mdOut.omissions.some(o => o.kind === "properties"), "Markdown reports omitted properties");
  assert.ok(bundle.stays.some(s => s.kind === "vault-link"), "makeBundle stays lists the omitted vault link");
  assert.ok(!JSON.stringify(bundle.stays).includes(PRIVATE_NAME), "bundle stays names no private title");

  assert.ok(findAll(documentXml, "w:tbl").length >= 1, "Word holds a native table");
  for (const cell of CELLS) assert.ok(wordCells.includes(cell), `Word native table holds cell "${cell}"`);
  assert.equal(wordMedia.length, 1, "Word embeds the picture once");
  assert.ok(wordMedia[0] && docxEntries.get(wordMedia[0])!.byteLength > 0);
  assert.ok(relsXml.includes(EXTERNAL_URL), "Word links to the external address");

  assert.equal(geometry.width, 210);
  assert.equal(geometry.height, 297);
  assert.ok(pdfHtml.includes("markdown-preview-view") && pdfHtml.includes('id="pd-0"'), "PDF engine built its laid-out document container");
  assert.equal((pdfHtml.match(/<img\b/g) ?? []).length, 1, "PDF lays out exactly one picture");
  assert.ok(pdfHtml.includes("good-pic.png"), "PDF image points at the exported good-pic.png asset");
  assert.ok(pdfHtml.includes(EXTERNAL_URL), "PDF keeps the external link address");

  assert.ok(wordText.includes("协作约定说明") && !wordText.includes("Notes/协作约定"), "Word internal link becomes safe plain label without vault path");
  assert.ok(mdText.includes("协作约定说明") && !mdText.includes("Notes/协作约定"), "Markdown internal link becomes safe plain label without vault path");
  assert.equal(pdfOut.written.length, 1);
  assert.ok(wordOut.written.length === 1 && mdOut.written.length >= 2);
});
