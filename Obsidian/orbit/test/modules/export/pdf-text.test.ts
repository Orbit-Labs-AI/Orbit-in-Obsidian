import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import type { PdfZlibCodec } from "../../../src/platform/export-adapter.ts";
import { plainIdeographs } from "../../../src/modules/export/pdf/cjk-text.ts";
import { repairPdfBytes } from "../../../src/modules/export/pdf/repair.ts";

const codec: PdfZlibCodec = {
  inflate: data => new Uint8Array(zlib.inflateSync(data)),
  deflate: data => new Uint8Array(zlib.deflateSync(data)),
};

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

const FONTS = Object.freeze({
  type0: (name: string) => ["<</Type /Font\n/Subtype /Type0\n/BaseFont /AAAAAA+" + name + "\n/ToUnicode 5 0 R>>"],
  type3: (name: string) => [
    "<</Type /Font\n/Subtype /Type3\n/ToUnicode 5 0 R\n/FontDescriptor 6 0 R>>",
    "<</Type /FontDescriptor\n/FontName /BAAAAA+" + name + ">>",
  ],
});

function smallPdf(cmap: string, fontObjects: readonly string[] = ["<</Type /Font\n/ToUnicode 5 0 R>>"]): Uint8Array {
  const stream = zlib.deflateSync(Buffer.from(cmap, "latin1")).toString("latin1");
  const [font = "", ...more] = fontObjects;
  const objects = [
    "<</Type /Catalog\n/Pages 2 0 R>>",
    "<</Type /Pages\n/Count 1\n/Kids [3 0 R]>>",
    "<</Type /Page\n/Parent 2 0 R\n/Resources <</Font <</F1 4 0 R>>>>>>",
    font,
    "<</Filter /FlateDecode\n/Length " + stream.length + ">> stream\n" + stream + "\nendstream",
    ...more,
  ];
  let text = "%PDF-1.4\n";
  let table = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  objects.forEach((body, idx) => {
    table += String(text.length).padStart(10, "0") + " 00000 n \n";
    text += (idx + 1) + " 0 obj\n" + body + "\nendobj\n";
  });
  const at = text.length;
  return new Uint8Array(Buffer.from(text + table + "trailer\n<</Size " + (objects.length + 1) + "\n/Root 1 0 R>>\nstartxref\n" + at + "\n%%EOF\n", "latin1"));
}

function pdfWithOutline(titleLiteral: string): Uint8Array {
  const objects = [
    "<</Type /Catalog\n/Pages 2 0 R\n/Outlines 4 0 R>>",
    "<</Type /Pages\n/Count 1\n/Kids [3 0 R]>>",
    "<</Type /Page\n/Parent 2 0 R>>",
    "<</Type /Outlines\n/First 5 0 R\n/Last 5 0 R>>",
    "<</Title " + titleLiteral + "\n/Parent 4 0 R>>",
  ];
  let text = "%PDF-1.4\n";
  let table = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  objects.forEach((body, idx) => {
    table += String(text.length).padStart(10, "0") + " 00000 n \n";
    text += (idx + 1) + " 0 obj\n" + body + "\nendobj\n";
  });
  const at = text.length;
  return new Uint8Array(Buffer.from(text + table + "trailer\n<</Size " + (objects.length + 1) + "\n/Root 1 0 R>>\nstartxref\n" + at + "\n%%EOF\n", "latin1"));
}

function objectInUse(text: string, number: number): string | null {
  const startMatch = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text);
  if (!startMatch?.[1]) return null;
  const at = Number(startMatch[1]);
  const entry = new RegExp("\\n" + number + " 1\\n(\\d{10}) 00000 n ").exec(text.slice(at));
  return entry?.[1] ? text.slice(Number(entry[1])) : null;
}

function cmapInUse(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString("latin1");
  const object = objectInUse(text, 5);
  assert.ok(object);
  const start = object.indexOf("stream\n") + 7;
  const length = Number(/\/Length (\d+)/.exec(object)![1]);
  return zlib.inflateSync(Buffer.from(object.slice(start, start + length), "latin1")).toString("latin1");
}

const hex = (ch: string) => ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
const mapped = (ch: string) => "1 beginbfchar\n<0011> <" + hex(ch) + ">\nendbfchar\n";

describe("the text inside an exported PDF", () => {
  it("holds the characters that were written, not the radicals that share their shape in the font", { tags: ["export.pdf-fonts"] }, () => {
    const bytes = smallPdf(CMAP);
    const repaired = repairPdfBytes(bytes, [], codec);
    const text = Buffer.from(repaired).toString("latin1");
    assert.ok(text.startsWith(Buffer.from(bytes).toString("latin1")));
    assert.equal(
      cmapInUse(repaired),
      CMAP
        .replace("<2F00> <2F00>", "<2F00> <4E00>")
        .replace("<00662EDA>", "<00669875>")
        .replace("<0020> <0022> <2F41>", "<0020> <0022> [<6534> <6587> <6597>]"),
    );
  });

  it("holds the character that the font itself draws in the radical's place across Songti, Heiti, Hiragino and Libian", { tags: ["export.pdf-fonts"] }, () => {
    const cases: readonly [string, string][] = [
      ["STSongti-SC-Regular", "⼜口"],
      ["STSongti-SC-Black", "⼜又"],
      ["PingFangSC-Regular", "⼜又"],
      ["STHeitiSC-Light", "⺫目"],
      ["STHeitiTC-Medium", "⼲广"],
      ["STHeitiSC-Medium", "⾶飘"],
      ["STHeitiSC-Light", "⼝口"],
      ["HiraginoSans-W4", "⼾戸"],
      ["HiraMinProN-W3", "⿊黒"],
      ["HiraginoSansGB-W3", "⿊黑"],
      ["STLibianSC-Regular", "⾇舜"],
      ["STKaitiSC-Regular", "⾇舛"],
    ];
    for (const [name, pair] of cases) {
      const chars = [...pair];
      const radical = chars[0]!;
      const character = chars[1]!;
      for (const font of [FONTS.type0(name), FONTS.type3(name)]) {
        const repaired = repairPdfBytes(smallPdf(mapped(radical), font), [], codec);
        assert.equal(cmapInUse(repaired), mapped(character), radical + " in " + name);
      }
    }
  });

  it("leaves a file without radical characters byte for byte as it was printed", () => {
    const bytes = smallPdf("1 beginbfchar\n<2F00> <4E00>\nendbfchar\n");
    const repaired = repairPdfBytes(bytes, [], codec);
    assert.deepEqual(repaired, bytes);
  });

  it("repairs outline bookmark titles whose whitespace Chromium collapsed", { tags: ["export.pdf-links"] }, () => {
    const raw = pdfWithOutline("(Chapter1Start)");
    const repaired = repairPdfBytes(raw, ["Chapter 1 Start"], codec);
    const text = Buffer.from(repaired).toString("latin1");
    const obj = objectInUse(text, 5);
    assert.ok(obj);
    assert.match(obj, /\/Title <FEFF004300680061007000740065007200200031002000530074006100720074>/);
  });

  it("exports plainIdeographs directly for CJK radical normalization", () => {
    assert.equal(plainIdeographs("<0001> <2EDA>\n"), "<0001> <9875>\n");
  });
});
