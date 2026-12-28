import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, type MatchEntry } from "../../../src/shared/match/index.ts";

function buildSyntheticEntries(count: number): MatchEntry[] {
  const zhHeads = ["章节", "页边", "团队", "个人", "同步", "归档", "图表", "卡片", "笔记", "看板", "评论", "通知", "权限", "属性", "目录", "历史"];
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

function buildLongEntries(count: number, targetLen: number): MatchEntry[] {
  const zhChunks = [
    "工作空间同步记录与版本历史归档",
    "页边评论栏折叠规则和默认视图",
    "项目看板分组筛选与任务排期",
    "团队成员权限管理与安全密钥",
    "链接卡片媒体预览与布局设置",
    "示意图渲染主题与自适应缩放",
    "周报文件夹模板和自动汇总",
    "通知横幅合并间隔与免打扰",
  ];
  const enChunks = [
    "workspace sync history archive policy",
    "comment margin collapse default view",
    "project board grouping filter schedule",
    "team member access rules trusted key",
    "link card media preview layout option",
    "diagram theme render fit width toggle",
    "weekly report folder template summary",
    "system banner notification quiet window",
  ];
  const entries: MatchEntry[] = [];
  for (let i = 0; i < count; i++) {
    let text = `Item ${i} `;
    let k = i;
    while (text.length < targetLen) {
      text += `${zhChunks[k % zhChunks.length]!} ${enChunks[(k * 3) % enChunks.length]!} `;
      k += 5;
    }
    entries.push({ id: `long-${i}`, name: text.slice(0, targetLen) });
  }
  entries[777] = {
    id: "long.target",
    name: `${"示例背景说明文档 ".repeat(18)}正文宽度调节 Default text width slider 结尾编号 777`.slice(0, targetLen),
  };
  return entries;
}

describe("matcher work-count budgets on 10,000 entries", () => {
  it("narrows incrementally within a rule regime and rescans when a looser rule activates", () => {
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
    assert.equal(step4.work.narrowed, false);
    assert.equal(step4.hits[0]?.id, "target.zwkd");

    const step5 = index.searchDetailed("zwkdt", { limit: 20 });
    assert.equal(step5.work.narrowed, true);
    assert.ok(step5.work.scanned <= step4.work.scored, `expected narrowing on "zwkdt", scanned ${step5.work.scanned} vs scored ${step4.work.scored}`);
    assert.equal(step5.hits[0]?.id, "target.zwkd");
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

  it("handles typing English words incrementally, rescanning only when a looser rule activates", () => {
    const index = createMatchIndex(buildSyntheticEntries(10_000));
    const sequence: readonly (readonly [string, boolean])[] = [
      ["t", false],
      ["te", true],
      ["tex", true],
      ["text", false],
      ["text ", true],
      ["text w", true],
      ["text wi", true],
      ["text wid", true],
      ["text widt", false],
      ["text width", true],
      ["text width s", false],
      ["text width sl", true],
    ];
    let prevScanned = 10_001;
    let lastId: string | undefined;
    for (let i = 0; i < sequence.length; i++) {
      const [query, expectNarrow] = sequence[i]!;
      const res = index.searchDetailed(query, { limit: 20 });
      assert.equal(res.work.narrowed, expectNarrow, `step "${query}" narrowed mismatch`);
      if (expectNarrow) {
        assert.ok(res.work.scanned <= prevScanned, `step "${query}" scanned ${res.work.scanned} > ${prevScanned}`);
      }
      prevScanned = res.work.scanned;
      lastId = res.hits[0]?.id;
    }
    assert.equal(lastId, "target.zwkd");
    assert.ok(prevScanned <= 1500, `final narrowed scan should stay bounded, got ${prevScanned}`);
  });

  it("handles 10,000 long names up to 250 characters accurately and within budget", () => {
    const longEntries = buildLongEntries(10_000, 250);
    assert.equal(longEntries[0]!.name.length, 250);
    const index = createMatchIndex(longEntries);
    assert.equal(index.size, 10_000);

    const zhHit = index.searchDetailed("正文宽度调节", { limit: 20 });
    assert.equal(zhHit.hits[0]?.id, "long.target");
    assert.ok(zhHit.work.scored < 200, `expected sharp Han prefilter on 250-char names, scored ${zhHit.work.scored}`);

    const pyHit = index.searchDetailed("zhengwenkuandu", { limit: 20 });
    assert.equal(pyHit.hits[0]?.id, "long.target");

    const pyTypo = index.searchDetailed("zhengwenkandu", { limit: 20 });
    assert.equal(pyTypo.hits[0]?.id, "long.target");

    const enHit = index.searchDetailed("Default text width slider", { limit: 20 });
    assert.equal(enHit.hits[0]?.id, "long.target");

    const negHit = index.searchDetailed("天气预报", { limit: 20 });
    assert.equal(negHit.hits.length, 0);
    assert.ok(negHit.work.scored < 50, `expected fast Han rejection on 250-char names, scored ${negHit.work.scored}`);

    const queries = ["正文宽度调节", "zhengwenkuandu", "Default text width", "天气预报", "kafei", "zwkd"];
    const times: number[] = [];
    for (const q of queries) {
      index.search("\u0001");
      const t0 = performance.now();
      index.search(q, { limit: 20 });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[times.length >> 1]!;
    assert.ok(median < 120, `expected 250-char median search < 120 ms even on loaded host, got ${median.toFixed(1)} ms`);
  });
});
