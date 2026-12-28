import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, type MatchEntry } from "../../../src/shared/match/index.ts";

function buildSyntheticEntries(count: number): MatchEntry[] {
  const zhHeads = ["正文", "页边", "团队", "个人", "同步", "归档", "图表", "卡片", "笔记", "看板", "评论", "通知", "权限", "属性", "目录", "历史"];
  const zhTails = ["宽度", "设置", "规则", "范围", "视图", "布局", "颜色", "主题", "缓存", "间隔", "密钥", "预览", "历史", "模板", "排序", "状态"];
  const enHeads = ["Text", "Margin", "Team", "Personal", "Sync", "Archive", "Diagram", "Card", "Note", "Board", "Comment", "Notify", "Access", "Property", "Folder", "History"];
  const enTails = ["width", "setting", "rule", "scope", "view", "layout", "color", "theme", "cache", "interval", "key", "preview", "log", "template", "order", "status"];

  const entries: MatchEntry[] = [];
  for (let i = 0; i < count; i++) {
    const h = i % zhHeads.length;
    const t = Math.floor(i / zhHeads.length) % zhTails.length;
    const group = Math.floor(i / (zhHeads.length * zhTails.length));
    entries.push({
      id: `item-${i}`,
      name: `${zhHeads[h]!}${zhTails[t]!} ${group}`,
      altName: `${enHeads[h]!} ${enTails[t]!} ${group}`,
      ...(i % 10 === 0 ? { oldNames: [`legacy_${enHeads[h]!.toLowerCase()}_${i}`] } : {}),
      ...(i % 25 === 0 ? { symptoms: [`${zhHeads[h]!}${zhTails[t]!}不显示`, `${enHeads[h]!.toLowerCase()} broken ${group}`] } : {}),
    });
  }
  entries[42] = {
    id: "target.zwkd",
    name: "正文宽度调节",
    altName: "Text width slider",
    oldNames: ["textWidthSlider"],
    symptoms: ["网页卡片不出来", "banner not showing"],
  };
  return entries;
}

describe("matcher work-count budgets on 10,000 entries", () => {
  it("narrows incrementally as the user types instead of rescanning all 10,000 entries", () => {
    const index = createMatchIndex(buildSyntheticEntries(10_000));
    assert.equal(index.size, 10_000);

    const step1 = index.searchDetailed("z", { limit: 20 });
    assert.equal(step1.work.narrowed, false);

    const step2 = index.searchDetailed("zw", { limit: 20 });
    assert.equal(step2.work.narrowed, true);
    assert.ok(step2.work.scanned < 10_000, `expected narrowing on "zw", scanned ${step2.work.scanned}`);

    const step3 = index.searchDetailed("zwk", { limit: 20 });
    assert.equal(step3.work.narrowed, true);
    assert.ok(step3.work.scanned <= step2.work.scanned, `expected monotonic shrink: ${step3.work.scanned} <= ${step2.work.scanned}`);

    const step4 = index.searchDetailed("zwkd", { limit: 20 });
    assert.equal(step4.work.narrowed, true);
    assert.ok(step4.work.scanned <= step3.work.scanned, `expected monotonic shrink: ${step4.work.scanned} <= ${step3.work.scanned}`);
    assert.ok(step4.work.scanned <= 250, `expected <= 250 scanned on "zwkd", got ${step4.work.scanned}`);
    assert.equal(step4.hits[0]?.id, "target.zwkd");
  });

  it("prefilters sharply on cold queries so only a small fraction of 10,000 entries enter full scoring", () => {
    const index = createMatchIndex(buildSyntheticEntries(10_000));

    const coldEn = index.searchDetailed("text width slider", { limit: 20 });
    assert.equal(coldEn.hits[0]?.id, "target.zwkd");
    assert.ok(coldEn.work.scored < 2000, `expected prefilter to prune most of 10,000 entries, scored ${coldEn.work.scored}`);

    const coldZh = index.searchDetailed("正文宽度调节", { limit: 20 });
    assert.equal(coldZh.hits[0]?.id, "target.zwkd");
    assert.ok(coldZh.work.scored < 1000, `expected sharp Han prefilter, scored ${coldZh.work.scored}`);

    const coldNeg = index.searchDetailed("quantum_mechanics_xyz", { limit: 20 });
    assert.equal(coldNeg.hits.length, 0);
    assert.ok(coldNeg.work.scored < 500, `expected fast rejection on unmatched query, scored ${coldNeg.work.scored}`);
  });

  it("handles typing English words incrementally with strict narrowing", () => {
    const index = createMatchIndex(buildSyntheticEntries(10_000));
    const sequence = ["t", "te", "tex", "text", "text ", "text w", "text wi", "text wid", "text widt", "text width", "text width s", "text width sl"];
    let prevScanned = 10_001;
    let lastId: string | undefined;
    for (let i = 0; i < sequence.length; i++) {
      const res = index.searchDetailed(sequence[i]!, { limit: 20 });
      if (i > 0) {
        assert.equal(res.work.narrowed, true, `step "${sequence[i]}" should narrow`);
        assert.ok(res.work.scanned <= prevScanned, `step "${sequence[i]}" scanned ${res.work.scanned} > ${prevScanned}`);
      }
      prevScanned = res.work.scanned;
      lastId = res.hits[0]?.id;
    }
    assert.equal(lastId, "target.zwkd");
    assert.ok(prevScanned <= 100, `final narrowed scan should be <= 100, got ${prevScanned}`);
  });
});
