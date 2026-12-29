import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Sheet } from "../../../src/shared/search/types.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { assertLocalBudget } from "../../kit/timing.ts";

const make = (title: string, aliases: readonly string[] = []): Sheet => ({
  title, path: title + ".md", aliases, text: "", tags: [], properties: {}, links: [],
  blocks: { from: new Uint32Array(0), to: new Uint32Array(0), kind: new Uint8Array(0), level: new Uint8Array(0) },
});

test("nameFit finds titles by exact text, typo, initials, pinyin and traditional/simplified Chinese", { tags: ["search.names"] }, () => {
  const sediment = make("Sediment Core Plan");
  const typo = nameFit(sediment, "sedimnt", false);
  assert.ok(typo && typo.title.length > 0);
  assert.equal(sediment.title.slice(typo.title[0]!.from, typo.title[0]!.to), "Sediment");

  const initials = nameFit(sediment, "scp", false);
  assert.ok(initials && initials.title.length >= 2);
  assert.equal(initials.title.map(s => sediment.title.slice(s.from, s.to)).join(""), "SCP");

  const zh = make("北方河流计划");
  const pinyin = nameFit(zh, "beifang", false);
  assert.ok(pinyin && pinyin.title.length > 0);
  assert.equal(zh.title.slice(pinyin.title[0]!.from, pinyin.title[0]!.to), "北方");

  const pyInit = nameFit(zh, "bfhl", false);
  assert.ok(pyInit && pyInit.title.length > 0);
  assert.equal(zh.title.slice(pyInit.title[0]!.from, pyInit.title[0]!.to), "北方河流");

  const trad = nameFit(zh, "計劃", false);
  assert.ok(trad && trad.title.length > 0);
  assert.equal(zh.title.slice(trad.title[0]!.from, trad.title[0]!.to), "计划");

  assert.equal(nameFit(sediment, "   ", false), null);
  assert.equal(nameFit(sediment, "zzzzqqq", false), null);
});

test("nameFit finds aliases without invalid title spans and works for attachments and items", { tags: ["search.names"] }, () => {
  const note = make("Harbor", ["北方港口", "Cape Horn"]);
  const aliasPinyin = nameFit(note, "beifang", false);
  assert.deepEqual(aliasPinyin, { title: [], text: [] });

  const aliasTypo = nameFit(note, "Cpae", false);
  assert.deepEqual(aliasTypo, { title: [], text: [] });

  const pdf = sheetOf("Attachments/Survey 2025.pdf", "", () => null);
  const pdfHit = nameFit(pdf, "survy", false);
  assert.ok(pdfHit && pdfHit.title.length > 0);
  assert.equal(pdf.title.slice(pdfHit.title[0]!.from, pdfHit.title[0]!.to), "Survey");

  const item: Sheet = { ...make("Release Checklist"), path: null };
  const itemHit = nameFit(item, "rc", false);
  assert.ok(itemHit && itemHit.title.length > 0);
});

test("nameFit respects matchCase for ASCII titles, initials, typos and pinyin", { tags: ["search.names"] }, () => {
  const delta = make("Delta Plan");
  assert.equal(nameFit(delta, "delta", true), null);
  assert.equal(nameFit(delta, "DELTA", true), null);
  assert.equal(nameFit(delta, "dp", true), null);
  assert.equal(nameFit(delta, "delat", true), null);

  const exact = nameFit(delta, "Delta", true);
  assert.ok(exact && exact.title.length > 0);
  const caps = nameFit(delta, "DP", true);
  assert.ok(caps && caps.title.length > 0);
  const typo = nameFit(delta, "Delat", true);
  assert.ok(typo && typo.title.length > 0);

  const zh = make("北方");
  assert.ok(nameFit(zh, "beifang", true));
  assert.equal(nameFit(zh, "BEIFANG", true), null);

  const umlaut = make("Übung");
  assert.equal(nameFit(umlaut, "übung", true), null);
  assert.ok(nameFit(umlaut, "Übung", true));
});

test("nameFit answers across 10,000 bilingual names within 20 ms", { tags: ["search.names"] }, t => {
  const words = ["Harbor", "Delta", "Sediment", "Survey", "Bridge", "Tide", "Coast", "Channel", "Beacon", "Anchor"];
  const han = ["北方", "河流", "海岸", "桥梁", "航道", "潮汐", "港口", "泥沙", "勘测", "计划"];
  const corpus: Sheet[] = Array.from({ length: 10_000 }, (_, i) => {
    const title = i % 3 === 0
      ? `${han[i % 10]}${han[(i >> 3) % 10]} ${i}`
      : `${words[i % 10]} ${words[(i >> 4) % 10]} ${i}`;
    const aliases = i % 5 === 0 ? [`Alias ${i}`] : [];
    return make(title, aliases);
  });
  corpus[7777] = make("Sediment Core Plan", ["泥沙岩芯"]);
  corpus[8888] = make("北方海洋航道图", ["North Sea Chart"]);

  for (const sheet of corpus) nameFit(sheet, "warmup", false);

  for (const [label, query, expectedTitle] of [
    ["typo", "sedimnt core", "Sediment Core Plan"],
    ["pinyin", "beifanghaiyang", "北方海洋航道图"],
    ["initials", "scp", "Sediment Core Plan"],
  ] as const) {
    const start = performance.now();
    const hits: string[] = [];
    for (const sheet of corpus) {
      if (nameFit(sheet, query, false)) hits.push(sheet.title);
    }
    const ms = performance.now() - start;
    t.diagnostic(`10,000 names (${label}): ${ms.toFixed(2)} ms, hits=${hits.length}`);
    assert.ok(hits.includes(expectedTitle), `expected ${expectedTitle} for ${label}`);
    assertLocalBudget(t, ms, 20, `10,000 names (${label})`);
  }
});
