import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, foldText, readingsOf, type MatchEntry } from "../../../src/shared/match/index.ts";

describe("matcher folding, highlighting, ranking, recency, and live updates", () => {
  it("folds width, case, accents, and Traditional/Simplified once in foldText", () => {
    assert.equal(foldText("ＡＢＣ　１２３"), "abc 123");
    assert.equal(foldText("Café résumé naïve"), "cafe resume naive");
    assert.equal(foldText("設定寬度網頁卡片"), "设定宽度网页卡片");
    assert.equal(foldText("歸檔文件夾與標籤"), "归档文件夹与标签");
    assert.equal(foldText("  Foo   Bar  "), "  foo   bar  ");
  });

  it("exposes polyphone readings after folding Traditional characters", () => {
    const xingHang = readingsOf("行");
    assert.ok(xingHang.includes("xing") && xingHang.includes("hang"));
    const tradHang = readingsOf("長");
    assert.ok(tradHang.includes("chang") && tradHang.includes("zhang"));
    const chongZhong = readingsOf("重");
    assert.ok(chongZhong.includes("chong") && chongZhong.includes("zhong"));
  });

  it("transposes across an adjacent word boundary, not across two separators", () => {
    const names = ["workflow", "workFlow", "work flow", "work-flow", "work  flow"];
    const index = createMatchIndex(names.map(name => ({ id: name, name })));
    const hits = index.search("worfklow");
    assert.deepEqual(hits.map(hit => [hit.id, hit.score, hit.ranges]), [
      ["workflow", 607, [{ start: 0, end: 8 }]], ["workFlow", 607, [{ start: 0, end: 8 }]],
      ["work flow", 604, [{ start: 0, end: 9 }]], ["work-flow", 604, [{ start: 0, end: 9 }]],
    ]);
  });

  it("allows separators between initials, but only full readings can bridge up to three other characters", () => {
    const names = ["重庆银行", "重 庆 银 行", "重庆人民银行", "重庆市中国银行", "重庆市中国的银行"];
    const index = createMatchIndex(names.map(name => ({ id: name, name })));
    assert.deepEqual(index.search("cqyh").map(hit => hit.id), names.slice(0, 2));
    for (const query of ["chongqingyinhang", "zhongqingyinxing"]) {
      const hits = index.search(query);
      assert.deepEqual(hits.map(hit => hit.id), names.slice(0, 4));
      assert.deepEqual(hits[3]!.ranges, [{ start: 0, end: 2 }, { start: 5, end: 7 }]);
    }
  });

  it("produces exact UTF-16 ranges for pinyin, accents, NFKC ligatures, and non-BMP characters", () => {
    const entries: MatchEntry[] = [
      { id: "emoji", name: "🚀 发布清单", altName: "Release checklist" },
      { id: "extb", name: "𠀀生僻字测试", altName: "Rare Han" },
      { id: "accent", name: "Cafe\u0301 菜单" },
      { id: "lig", name: "ﬁle width" },
      { id: "zh", name: "正文宽度" },
    ];
    const index = createMatchIndex(entries);

    const emojiPy = index.search("fbqd");
    assert.equal(emojiPy[0]?.id, "emoji");
    assert.equal(emojiPy[0]?.reason, "reading");
    const emojiSlice = emojiPy[0]!.ranges.map(r => emojiPy[0]!.matchedText.slice(r.start, r.end)).join("");
    assert.equal(emojiSlice, "发布清单");

    const emojiDirect = index.search("🚀 发布");
    assert.equal(emojiDirect[0]?.id, "emoji");
    const directSlice = emojiDirect[0]!.ranges.map(r => emojiDirect[0]!.matchedText.slice(r.start, r.end)).join("");
    assert.equal(directSlice, "🚀 发布");

    const extbHit = index.search("spz");
    assert.equal(extbHit[0]?.id, "extb");
    const extbSlice = extbHit[0]!.ranges.map(r => extbHit[0]!.matchedText.slice(r.start, r.end)).join("");
    assert.equal(extbSlice, "生僻字");

    const accentHit = index.search("cafe");
    assert.equal(accentHit[0]?.id, "accent");
    assert.equal(accentHit[0]!.matchedText.slice(accentHit[0]!.ranges[0]!.start, accentHit[0]!.ranges[0]!.end), "Cafe\u0301");

    const ligHit = index.search("file");
    assert.equal(ligHit[0]?.id, "lig");
    assert.equal(ligHit[0]!.matchedText.slice(ligHit[0]!.ranges[0]!.start, ligHit[0]!.ranges[0]!.end), "ﬁle");

    const mixedHit = index.search("zheng宽");
    assert.equal(mixedHit[0]?.id, "zh");
    assert.equal(mixedHit[0]?.reason, "reading");
    const mixedSlices = mixedHit[0]!.ranges.map(r => mixedHit[0]!.matchedText.slice(r.start, r.end));
    assert.deepEqual(mixedSlices, ["正", "宽"]);
  });

  it("ranks recently used entries first on empty and short queries, and prefers prefix and brevity", () => {
    const entries: MatchEntry[] = [
      { id: "long", name: "Text width slider configuration option" },
      { id: "short", name: "Text width" },
      { id: "mid", name: "Default text width" },
      { id: "recent", name: "Text wrapping" },
    ];
    const index = createMatchIndex(entries);

    const cold = index.search("text");
    assert.equal(cold[0]?.id, "short");
    assert.ok(cold.findIndex(h => h.id === "short") < cold.findIndex(h => h.id === "long"));
    assert.ok(cold.findIndex(h => h.id === "short") < cold.findIndex(h => h.id === "mid"));

    const now = 1_700_000_000_000;
    index.markUsed("recent", now - 1000);
    const shortQuery = index.search("te", { now });
    assert.equal(shortQuery[0]?.id, "recent");

    const emptyQuery = index.search("", { now, limit: 3 });
    assert.equal(emptyQuery[0]?.id, "recent");
    assert.deepEqual(emptyQuery[0]?.ranges, []);

    const viaOptions = index.search("t", { recentIds: ["mid"] });
    assert.equal(viaOptions[0]?.id, "mid");
  });

  it("applies single-entry set, delete, and filter cleanly without rebuilding", () => {
    const index = createMatchIndex([
      { id: "a", name: "归档文件夹", altName: "Archive folder" },
      { id: "b", name: "正文宽度", altName: "Text width" },
    ]);
    assert.equal(index.size, 2);
    assert.equal(index.search("zwkd")[0]?.id, "b");

    index.set({ id: "c", name: "自定义主题", altName: "Custom theme" });
    assert.equal(index.size, 3);
    assert.equal(index.search("zdyzt")[0]?.id, "c");

    index.set({ id: "b", name: "页边宽度", altName: "Margin width" });
    assert.equal(index.size, 3);
    assert.equal(index.search("zwkd").length, 0);
    assert.equal(index.search("ybkd")[0]?.id, "b");

    assert.equal(index.delete("a"), true);
    assert.equal(index.delete("missing"), false);
    assert.equal(index.size, 2);
    assert.equal(index.search("archive").length, 0);

    const filtered = index.search("width", { filter: e => e.id !== "b" });
    assert.equal(filtered.length, 0);

    assert.equal(index.has("b"), true);
    assert.equal(index.has("a"), false);
    assert.equal(index.get("b")?.name, "页边宽度");
    assert.equal(index.get("a"), undefined);
    index.markUsed("missing", 123);
    index.clearHistory();
  });

  it("handles u/v/ü pinyin equivalence, incremental first-letter typo recovery, and edge inputs", () => {
    const index = createMatchIndex([
      { id: "rate", name: "效率指标", altName: "Efficiency rate" },
      { id: "banner", name: "Show system banners" },
      { id: "astral", name: "🚀发布𠀀测试📌" },
      { id: "empty", name: "" },
    ]);

    assert.equal(index.search("xiaolv")[0]?.id, "rate");
    assert.equal(index.search("xiaolu")[0]?.id, "rate");
    assert.equal(index.search("xiaolü")[0]?.id, "rate");

    assert.equal(index.search("k").length, 0);
    assert.equal(index.search("ka").length, 0);
    assert.equal(index.search("kan").length, 0);
    assert.equal(index.search("kanner")[0]?.id, "banner");

    const astralHit = index.search("fabu测试");
    assert.equal(astralHit[0]?.id, "astral");
    const slices = astralHit[0]!.ranges.map(r => astralHit[0]!.matchedText.slice(r.start, r.end));
    assert.deepEqual(slices, ["发布", "测试"]);

    const astralTail = index.search("ceshi");
    assert.equal(astralTail[0]?.id, "astral");
    assert.equal(
      astralTail[0]!.ranges.map(r => astralTail[0]!.matchedText.slice(r.start, r.end)).join(""),
      "测试",
    );

    assert.deepEqual(index.search("banner", { limit: 0 }), []);
    assert.deepEqual(index.search("   "), index.search(""));
    assert.deepEqual(index.search("xiang".repeat(20)), []);
  });
});
