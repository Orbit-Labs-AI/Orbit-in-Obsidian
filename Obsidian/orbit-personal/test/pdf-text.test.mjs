import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { requireWithObsidian } from "./helpers/obsidian.mjs";

const CMAP = `1 begincodespacerange
<0000> <FFFF>
endcodespacerange
3 beginbfchar
<2F00> <2F00>
<0011> <0041>
<0012> <00662EDA>
endbfchar
2 beginbfrange
<0020> <0022> <2F41>
<0030> <0032> <4E8C>
endbfrange
`;

const FONTS = Object.freeze({ type0: name => ["<</Type /Font\n/Subtype /Type0\n/BaseFont /AAAAAA+" + name + "\n/ToUnicode 5 0 R>>"], type3: name => ["<</Type /Font\n/Subtype /Type3\n/ToUnicode 5 0 R\n/FontDescriptor 6 0 R>>", "<</Type /FontDescriptor\n/FontName /BAAAAA+" + name + ">>"] });

function smallPdf(cmap, [font, ...more] = ["<</Type /Font\n/ToUnicode 5 0 R>>"]) {
  const stream = zlib.deflateSync(Buffer.from(cmap, "latin1")).toString("latin1");
  const objects = ["<</Type /Catalog\n/Pages 2 0 R>>", "<</Type /Pages\n/Count 1\n/Kids [3 0 R]>>", "<</Type /Page\n/Parent 2 0 R\n/Resources <</Font <</F1 4 0 R>>>>>>",
    font, `<</Filter /FlateDecode\n/Length ${stream.length}>> stream\n${stream}\nendstream`, ...more];
  let text = "%PDF-1.4\n", table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  objects.forEach((body, index) => { table += `${String(text.length).padStart(10, "0")} 00000 n \n`; text += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const at = text.length;
  return Buffer.from(`${text}${table}trailer\n<</Size ${objects.length + 1}\n/Root 1 0 R>>\nstartxref\n${at}\n%%EOF\n`, "latin1");
}

function objectInUse(text, number) {
  const at = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)[1]);
  const entry = new RegExp(`\\n${number} 1\\n(\\d{10}) 00000 n `).exec(text.slice(at));
  return entry ? text.slice(Number(entry[1])) : null;
}

async function printed(bytes) {
  const require = requireWithObsidian(import.meta.url), { PrintDocument } = require("../plugins/orbit-pdf/src/print-document.js");
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "orbit-pdf-test-")), file = path.join(folder, "out.pdf");
  try {
    const ipcRenderer = { once(channel, fn) { this.answer = fn; }, removeListener() {}, send(channel, options) { fs.writeFileSync(options.filepath, bytes); void this.answer(); } };
    const job = new PrintDocument({ app: {} }, [], "Note");
    Object.assign(job, { root: { querySelectorAll: () => [] }, geom: { scale: 1 }, win: { require: () => ({ ipcRenderer }), close() {} } });
    const size = await job.print(file, { outline: false }, false), text = fs.readFileSync(file, "latin1");
    assert.equal(size, text.length);
    return text;
  } finally {
    await fs.promises.rm(folder, { recursive: true, force: true });
  }
}

function cmapInUse(text) {
  const object = objectInUse(text, 5), start = object.indexOf("stream\n") + 7, length = Number(/\/Length (\d+)/.exec(object)[1]);
  return zlib.inflateSync(Buffer.from(object.slice(start, start + length), "latin1")).toString("latin1");
}
const hex = text => text.charCodeAt(0).toString(16).toUpperCase();
const mapped = text => `1 beginbfchar\n<0011> <${hex(text)}>\nendbfchar\n`;

describe("the text inside an exported PDF", () => {
  it("holds the characters that were written, not the radicals that share their shape in the font, so a search finds them", async () => {
    const bytes = smallPdf(CMAP), text = await printed(bytes);
    assert.ok(text.startsWith(bytes.toString("latin1")), "the printed file stays as it is in front of the addition");
    assert.equal(cmapInUse(text), CMAP.replace("<2F00> <2F00>", "<2F00> <4E00>").replace("<00662EDA>", "<00669875>").replace("<0020> <0022> <2F41>", "<0020> <0022> [<6534> <6587> <6597>]"));
  });

  it("holds the character that the font itself draws in the radical's place: Songti, Heiti, Hiragino and Libian give some of them another one", async () => {
    const cases = [["STSongti-SC-Regular", "⼜口"], ["STSongti-SC-Black", "⼜又"], ["PingFangSC-Regular", "⼜又"], ["STHeitiSC-Light", "⺫目"], ["STHeitiTC-Medium", "⼲广"], ["STHeitiSC-Medium", "⾶飘"], ["STHeitiSC-Light", "⼝口"],
      ["HiraginoSans-W4", "⼾戸"], ["HiraMinProN-W3", "⿊黒"], ["HiraginoSansGB-W3", "⿊黑"], ["STLibianSC-Regular", "⾇舜"], ["STKaitiSC-Regular", "⾇舛"]];
    for (const [name, [radical, character]] of cases) for (const font of [FONTS.type0(name), FONTS.type3(name)]) {
      assert.equal(cmapInUse(await printed(smallPdf(mapped(radical), font))), mapped(character), `${radical} in ${name}`);
    }
  });

  it("is as it was printed when the disk has no room for the addition", async t => {
    const bytes = smallPdf(CMAP), append = fs.promises.appendFile;
    t.mock.method(console, "error", () => {});
    t.mock.method(fs.promises, "appendFile", async (file, data) => { await append(file, data.subarray(0, 40)); throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); });
    assert.equal(await printed(bytes), bytes.toString("latin1"));
  });

  it("leaves a file without such characters byte for byte as it was printed", async () => {
    const bytes = smallPdf("1 beginbfchar\n<2F00> <4E00>\nendbfchar\n");
    assert.equal(await printed(bytes), bytes.toString("latin1"));
  });
});
