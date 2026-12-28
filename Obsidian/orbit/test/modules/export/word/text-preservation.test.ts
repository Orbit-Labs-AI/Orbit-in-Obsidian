import assert from "node:assert/strict";
import { test } from "node:test";
import type { Still, StillDocument, StillFootnote, StillListItem, StillRun } from "../../../../src/shared/still.ts";
import { exportWord, mergeTheme, themeForLanguage } from "../../../../src/modules/export/word/index.ts";
import { collectText, validateDocxPackage } from "./ooxml-validator.ts";

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function tinyPng(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0xc9, 0xfe, 0x92, 0xef, 0x00, 0x00, 0x00,
    0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

function buildRandomDocument(seed: number): { doc: StillDocument; tokens: string[] } {
  const rng = makeRng(seed);
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;
  const tokens: string[] = [];
  let tokSeq = 1;
  const tok = (prefix: string): string => {
    const value = prefix + "_" + seed + "_" + tokSeq++;
    tokens.push(value);
    return value;
  };

  const languages = ["zh-CN", "zh-TW", "en-US", "en-GB", "de-DE", "ja-JP"] as const;
  const lang = pick(languages);
  const png = tinyPng();
  const validSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#2563eb"/></svg>';

  const footnotes: StillFootnote[] = [];
  const fnIds: string[] = [];

  const makeRuns = (allowFootnote: boolean): StillRun[] => {
    const count = 1 + Math.floor(rng() * 4);
    const runs: StillRun[] = [];
    for (let i = 0; i < count; i++) {
      const kind = Math.floor(rng() * 6);
      if (kind === 0) {
        runs.push({
          is: "text",
          text: " " + tok("TXT") + " ",
          ...(rng() < 0.3 ? { bold: true as const } : {}),
          ...(rng() < 0.2 ? { italic: true as const } : {}),
          ...(rng() < 0.2 ? { code: true as const } : {}),
          ...(rng() < 0.2 ? { highlight: true as const } : {}),
        });
      } else if (kind === 1) {
        const safe = rng() < 0.65;
        const internal = !safe && rng() < 0.5;
        const url = safe
          ? "https://example.org/p%20q/" + tok("URL") + "|x"
          : internal
            ? "#missing_" + tokSeq
            : "javascript:bad(" + tokSeq + ")";
        const linkText = tok("LNK");
        runs.push({
          is: "link",
          to: url,
          ...(internal ? { internal: true as const } : {}),
          ...(rng() < 0.4 ? { title: "Tip " + tokSeq } : {}),
          runs: [
            { is: "text", text: linkText, bold: true },
            ...(rng() < 0.3 ? [{ is: "math" as const, latex: "x_" + tokSeq }] : []),
          ],
        });
      } else if (kind === 2) {
        const varName = "v" + tokSeq++;
        tokens.push(varName);
        runs.push({ is: "math", latex: varName + "^2 + 1" });
      } else if (kind === 3 && allowFootnote && fnIds.length < 3) {
        const id = "fn_" + seed + "_" + (fnIds.length + 1);
        fnIds.push(id);
        runs.push({ is: "footnote", id });
      } else if (kind === 4) {
        runs.push({ is: "break" });
      } else {
        const alt = tok("IPIC");
        const valid = rng() < 0.7;
        runs.push({
          is: "picture",
          data: valid ? { kind: "png", bytes: png } : { kind: "png", bytes: new Uint8Array([1, 2, 3, 4]) },
          widthPx: 32,
          heightPx: 20,
          says: alt,
        });
      }
    }
    return runs;
  };

  const makeBlock = (depth: number, inFootnote: boolean): Still => {
    const choice = Math.floor(rng() * (depth < 2 ? 12 : 7));
    if (choice === 0) {
      return { is: "paragraph", id: "p_" + tokSeq, content: makeRuns(!inFootnote) };
    }
    if (choice === 1) {
      const level = (1 + Math.floor(rng() * 3)) as 1 | 2 | 3;
      return { is: "heading", id: "h_" + tokSeq, level, content: tok("HDG") };
    }
    if (choice === 2) {
      return { is: "code", language: pick(["ts", "py", "json", "sql"]), title: tok("CTIT"), code: "const " + tok("CODE") + " = 1;" };
    }
    if (choice === 3) {
      const num = tok("EQN");
      const sym = "m" + tokSeq++;
      tokens.push(sym);
      return { is: "math", latex: "\\frac{" + sym + "}{2}", number: num };
    }
    if (choice === 4) {
      return {
        is: "state",
        label: tok("STL"),
        value: tok("STV"),
        asOf: tok("STA"),
        tone: pick(["neutral", "info", "ok", "warn", "bad"] as const),
      };
    }
    if (choice === 5) {
      return {
        is: "numbers",
        items: [
          { value: tok("NV1"), label: tok("NL1"), aside: tok("NA1") },
          { value: tok("NV2"), label: tok("NL2") },
        ],
      };
    }
    if (choice === 6) {
      const valid = rng() < 0.6;
      const useSvg = rng() < 0.4;
      const says = tok("PICS");
      return {
        is: "picture",
        data: useSvg
          ? { kind: "svg", svg: valid ? validSvg : "not-svg" }
          : { kind: "png", bytes: valid ? png : new Uint8Array([9, 8, 7]) },
        widthPx: 120,
        heightPx: 60,
        says,
        caption: tok("PCAP"),
      };
    }
    if (choice === 7) {
      const ordered = rng() < 0.5;
      const start = ordered && rng() < 0.4 ? 3 + Math.floor(rng() * 5) : undefined;
      const items: StillListItem[] = [
        {
          content: tok("LI1"),
          ...(rng() < 0.25 ? { ticked: rng() < 0.5 } : {}),
          ...(depth < 1 && rng() < 0.5 ? { blocks: [makeBlock(depth + 1, inFootnote)] } : {}),
        },
        {
          content: tok("LI2"),
          ...(ordered && rng() < 0.3 ? { number: 12 } : {}),
        },
      ];
      return { is: "list", ordered, ...(start !== undefined ? { start } : {}), items };
    }
    if (choice === 8) {
      const useMerge = rng() < 0.45;
      return {
        is: "table",
        caption: tok("TCAP"),
        head: [tok("TH1"), tok("TH2"), tok("TH3")],
        align: ["left", "center", "right"],
        rows: useMerge
          ? [
              [{ content: tok("TM1"), colSpan: 2, rowSpan: 2 }, tok("TC1")],
              [tok("TC2")],
            ]
          : [
              [tok("TC1"), tok("TC2"), tok("TC3")],
              [tok("TC4"), tok("TC5"), tok("TC6")],
            ],
      };
    }
    if (choice === 9) {
      return {
        is: "quote",
        blocks: [makeBlock(depth + 1, inFootnote)],
        ...(rng() < 0.6 ? { attribution: tok("QAT") } : {}),
      };
    }
    if (choice === 10) {
      const custom = rng() < 0.4;
      const kind = custom ? tok("CKIND") : pick(["note", "tip", "warning", "danger"] as const);
      return {
        is: "callout",
        kind,
        ...(rng() < 0.5 && !custom ? { title: tok("CTITLE") } : {}),
        blocks: [makeBlock(depth + 1, inFootnote)],
      };
    }
    return {
      is: "group",
      label: tok("GLBL"),
      ...(rng() < 0.4 ? { state: tok("GSTA") } : {}),
      blocks: [makeBlock(depth + 1, inFootnote)],
    };
  };

  const blocks: Still[] = [];
  const blockCount = 3 + Math.floor(rng() * 6);
  for (let i = 0; i < blockCount; i++) {
    blocks.push(makeBlock(0, false));
  }

  for (const id of fnIds) {
    footnotes.push({
      id,
      blocks: [makeBlock(1, true)],
    });
  }

  const title = tok("DOCTITLE");
  const author = tok("DOCAUTH");
  const doc: StillDocument = {
    meta: { title, author, language: lang },
    blocks,
    ...(footnotes.length > 0 ? { footnotes } : {}),
  };
  return { doc, tokens };
}

test("Text-preservation net: 60 randomized StillDocuments validate cleanly and lose zero text silently", async () => {
  const started = performance.now();
  for (let seed = 1; seed <= 60; seed++) {
    const { doc, tokens } = buildRandomDocument(seed);
    const theme = mergeTheme(themeForLanguage(doc.meta.language), {
      cover: { enabled: seed % 5 === 0 },
      contents: { enabled: seed % 7 === 0 ? true : "auto" },
    });
    const res = await exportWord(doc, { theme });
    const report = validateDocxPackage(res.bytes);
    assert.equal(report.ok, true, "Seed " + seed + " OOXML invalid:\n" + report.errors.join("\n"));

    const allXmlParts: string[] = [];
    for (const [path, bytes] of report.parts) {
      if (path.endsWith(".xml") || path.endsWith(".rels")) {
        allXmlParts.push(new TextDecoder().decode(bytes));
      }
    }
    for (const [, root] of report.xml) {
      allXmlParts.push(collectText(root));
    }
    const corpus = allXmlParts.join("\n");
    const warningBlob = res.warnings.map((w) => [w.code, w.message, w.detail ?? ""].join(" ")).join("\n");

    for (const token of tokens) {
      const inOutput = corpus.includes(token);
      const inWarnings = warningBlob.includes(token);
      assert.ok(
        inOutput || inWarnings,
        "Seed " + seed + " silently lost text token: " + token + " (warnings: " + JSON.stringify(res.warnings) + ")",
      );
    }
  }
  const elapsedMs = performance.now() - started;
  assert.ok(elapsedMs < 30_000, "Random text-preservation suite took too long: " + elapsedMs + "ms");
});
