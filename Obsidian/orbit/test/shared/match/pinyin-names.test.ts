import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createMatchIndex,
  PINYIN_PROVENANCE,
  readingsOf,
  T2S_PROVENANCE,
  type MatchEntry,
} from "../../../src/shared/match/index.ts";
import { PINYIN_TABLE } from "../../../src/shared/match/pinyin-data.ts";

describe("8,105 TGH pinyin table, names, unlisted characters, pinyin typos, and multi-token marks", () => {
  it("covers all 8,105 characters of the General Standard Chinese Characters Table including Ext A and non-BMP", () => {
    const distinct = new Set<number>();
    let extACount = 0;
    let nonBmpCount = 0;

    for (const row of PINYIN_TABLE.split("|")) {
      const colon = row.indexOf(":");
      assert.ok(colon > 0);
      const chars = row.slice(colon + 1);
      for (const ch of chars) {
        const cp = ch.codePointAt(0)!;
        if (!distinct.has(cp)) {
          distinct.add(cp);
          if (cp >= 0x3400 && cp <= 0x4dbf) extACount++;
          else if (cp > 0xffff) nonBmpCount++;
        }
      }
    }

    assert.equal(distinct.size, 8105);
    assert.ok(extACount >= 70, `expected Ext A characters in table, got ${extACount}`);
    assert.ok(nonBmpCount >= 190, `expected non-BMP characters in table, got ${nonBmpCount}`);

    assert.ok(readingsOf("䅟").includes("can"));
    assert.ok(readingsOf("㳘").includes("chong"));
    assert.ok(readingsOf("𩽾").includes("an"));
    assert.ok(readingsOf("𠳐").includes("bang"));
    assert.ok(readingsOf("鸻").includes("heng"));

    assert.ok(PINYIN_PROVENANCE.includes("Unicode 18.0.0"));
    assert.ok(PINYIN_PROVENANCE.includes("Unicode-3.0"));
    assert.ok(T2S_PROVENANCE.includes("Apache-2.0"));
  });

  it("finds polyphone surnames by both surname reading and common reading, plus rare given names", () => {
    const people: readonly MatchEntry[] = [
      { id: "zeng", name: "曾国藩" },
      { id: "shan", name: "单田芳" },
      { id: "xie", name: "解缙" },
      { id: "qiu", name: "仇英" },
      { id: "zha", name: "查良镛" },
      { id: "yue", name: "李玥" },
      { id: "jun", name: "王珺" },
      { id: "kun", name: "张堃" },
      { id: "min", name: "徐旻" },
      { id: "rong", name: "朱镕" },
      { id: "zhe", name: "陶喆" },
      { id: "biao", name: "马骉" },
      { id: "sheng", name: "周昇" },
      { id: "yu", name: "孙彧" },
      { id: "yi", name: "刘祎" },
      { id: "chong", name: "陈翀" },
      { id: "miao", name: "吴淼" },
      { id: "wei", name: "胡玮炜" },
      { id: "lv", name: "吕布" },
    ];
    const index = createMatchIndex(people);

    const queries: readonly (readonly [string, string])[] = [
      ["zengguofan", "zeng"],
      ["cengguofan", "zeng"],
      ["zgf", "zeng"],
      ["cgf", "zeng"],
      ["shantianfang", "shan"],
      ["dantianfang", "shan"],
      ["stf", "shan"],
      ["dtf", "shan"],
      ["xiejin", "xie"],
      ["jiejin", "xie"],
      ["xj", "xie"],
      ["jj", "xie"],
      ["qiuying", "qiu"],
      ["chouying", "qiu"],
      ["qy", "qiu"],
      ["cy", "qiu"],
      ["zhaliangyong", "zha"],
      ["chaliangyong", "zha"],
      ["zly", "zha"],
      ["cly", "zha"],
      ["liyue", "yue"],
      ["wangjun", "jun"],
      ["zhangkun", "kun"],
      ["xumin", "min"],
      ["zhurong", "rong"],
      ["taozhe", "zhe"],
      ["mabiao", "biao"],
      ["zhousheng", "sheng"],
      ["sunyu", "yu"],
      ["liuyi", "yi"],
      ["chenchong", "chong"],
      ["wumiao", "miao"],
      ["huweiwei", "wei"],
      ["lvbu", "lv"],
      ["lubu", "lv"],
    ];

    for (const [q, id] of queries) {
      assert.equal(index.search(q)[0]?.id, id, `expected "${q}" to find ${id}`);
    }
  });

  it("finds common non-TGH name characters 珮, 叡, and 贠 by full pinyin, initials, and typo", () => {
    const entries: readonly MatchEntry[] = [
      { id: "pei", name: "林珮瑜" },
      { id: "huang", name: "黃珮瑄" },
      { id: "wu", name: "吳叡人" },
      { id: "yun", name: "贠娟" },
      { id: "yun-trad", name: "貟娟" },
    ];
    const index = createMatchIndex(entries);

    assert.ok(readingsOf("珮").includes("pei"));
    assert.ok(readingsOf("叡").includes("rui"));
    assert.ok(readingsOf("贠").includes("yun"));
    assert.ok(readingsOf("貟").includes("yun"));

    assert.equal(index.search("linpeiyu")[0]?.id, "pei");
    assert.equal(index.search("lpy")[0]?.id, "pei");
    assert.equal(index.search("huangpeixuan")[0]?.id, "huang");
    assert.equal(index.search("huangpeixaun")[0]?.id, "huang");
    assert.equal(index.search("wurui")[0]?.id, "wu");
    assert.equal(index.search("wuruiren")[0]?.id, "wu");
    assert.equal(index.search("yunjuan")[0]?.id, "yun");
    assert.equal(index.search("yj")[0]?.id, "yun");
    assert.ok(index.search("yunjuan").some(hit => hit.id === "yun-trad"));
  });

  it("never breaks matching when a name contains an unlisted character; the character matches as itself", () => {
    const entries: readonly MatchEntry[] = [
      { id: "wei", name: "钱韡" },
      { id: "moqi", name: "万俟卨" },
      { id: "astral", name: "林𤆬明" },
    ];
    const index = createMatchIndex(entries);

    assert.equal(readingsOf("韡").length, 0);
    assert.equal(readingsOf("卨").length, 0);
    assert.equal(readingsOf("𤆬").length, 0);

    assert.equal(index.search("qian韡")[0]?.id, "wei");
    assert.equal(index.search("q韡")[0]?.id, "wei");
    assert.equal(index.search("moqi卨")[0]?.id, "moqi");
    assert.equal(index.search("moqi")[0]?.id, "moqi");
    assert.equal(index.search("lin𤆬ming")[0]?.id, "astral");
    assert.equal(index.search("linming")[0]?.id, "astral");
    assert.deepEqual(
      index.search("lin𤆬ming")[0]!.ranges.map(r => "林𤆬明".slice(r.start, r.end)),
      ["林𤆬明"],
    );
  });

  it("tolerates one missing, wrong, extra, or swapped letter in pinyin from six letters on without false hits", () => {
    const entries: readonly MatchEntry[] = [
      { id: "lang", name: "界面语言", altName: "Interface language" },
      { id: "archive", name: "归档文件夹", altName: "Archive folder" },
      { id: "sync", name: "同步方式", altName: "Sync method" },
      { id: "width", name: "正文宽度", altName: "Text width" },
      { id: "bird", name: "黑脸琵鹭" },
      { id: "map", name: "潮沟地图" },
      { id: "work", name: "工作空间" },
      { id: "hidden", name: "隐藏区", symptoms: ["隐藏文件跑到人工区了"] },
      { id: "author", name: "自动署名", symptoms: ["作者 署名 属性 自动写入 更新时间"] },
    ];
    const index = createMatchIndex(entries);

    assert.equal(index.search("jiemianyuyn")[0]?.id, "lang");
    assert.equal(index.search("guidangwenjinjia")[0]?.id, "archive");
    assert.equal(index.search("tongbufangsi")[0]?.id, "sync");
    assert.equal(index.search("heilanpilu")[0]?.id, "bird");
    assert.equal(index.search("chaogoudtu")[0]?.id, "map");
    assert.equal(index.search("giudang")[0]?.id, "archive");
    assert.equal(index.search("tonbgu")[0]?.id, "sync");
    assert.equal(index.search("zhengwenkuadnu")[0]?.id, "width");
    assert.equal(index.search("zhengwenkuamdu")[0]?.id, "width");
    assert.equal(index.search("gonzguokongjian")[0]?.id, "work");
    assert.equal(index.search("guidangwenjianjiaa")[0]?.id, "archive");

    assert.equal(index.search("tonbg").length, 0);
    assert.equal(index.search("jiandao").length, 0);
    assert.equal(index.search("xinshui").length, 0);
    assert.equal(index.search("kafei").length, 0);
    assert.equal(index.search("qwerty").length, 0);
    assert.equal(index.search("asdfgh").length, 0);
  });

  it("marks exact characters for multi-token pinyin queries after NFKC expansion and never spans gaps", () => {
    const cases: readonly (readonly [string, string, readonly string[]])[] = [
      ["ﬁne ﬁle ﬁt 归档 表", "biao fit", ["ﬁt", "表"]],
      ["㍿㍿ 会议 记录", "jilu huiyi", ["会议", "记录"]],
      ["ǆ ǆ ǆ 会议 记录", "jilu huiyi", ["会议", "记录"]],
      ["Cafe\u0301 归档 表格", "biaoge cafe", ["Cafe\u0301", "表格"]],
      ["🚀 发布 指南 清单", "qingdan fabu", ["发布", "清单"]],
      ["正文默认宽度", "kuandu zhengwen", ["正文", "宽度"]],
      ["正文 默认 宽度", "kd zw", ["正文", "宽度"]],
    ];

    for (const [name, query, expectedMarks] of cases) {
      const hit = createMatchIndex([{ id: "only", name }]).search(query)[0];
      assert.ok(hit, `expected "${query}" to match "${name}"`);
      const marks = hit.ranges.map(r => hit.matchedText.slice(r.start, r.end));
      assert.deepEqual(marks, expectedMarks, `marks mismatch for "${query}" in "${name}"`);
    }
  });
});
