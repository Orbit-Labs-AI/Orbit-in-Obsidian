import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, type MatchEntry } from "../../../src/shared/match/index.ts";

const settings: readonly MatchEntry[] = [
  { id: "language", name: "界面语言", altName: "Interface language", symptoms: ["界面还是英文 怎么改成中文"] },
  { id: "width", name: "正文默认宽度", altName: "Default text width", symptoms: ["笔记两边留白太多"] },
  { id: "slider", name: "状态栏宽度滑块", altName: "Status bar width slider", symptoms: ["状态栏太挤"] },
  { id: "sync", name: "同步方式", altName: "Sync method", symptoms: ["笔记没有同步到手机"] },
  { id: "archive", name: "归档文件夹", altName: "Archive folder", symptoms: ["归档的笔记去哪了"] },
  { id: "banners", name: "弹出系统横幅", altName: "Show system banners", symptoms: ["收不到通知 没有弹窗提醒"] },
  { id: "board", name: "看板默认布局", altName: "Default board layout" },
  { id: "key", name: "在属性中写入文件编号", altName: "Write file key in properties" },
];

function marked(name: string, query: string): string[] {
  const hit = createMatchIndex([{ id: "only", name }]).search(query)[0];
  assert.ok(hit, `"${query}" finds nothing in "${name}"`);
  return hit.ranges.map(r => hit.matchedText.slice(r.start, r.end));
}

describe("matcher on queries its author had not seen", () => {
  for (const query of ["两边空白太多", "手机上没同步", "没收到通知"]) {
    it(`gives the same answer to "${query}" typed key by key as to a search from scratch`, () => {
      const live = createMatchIndex(settings);
      const keys = [...query];
      for (let n = 1; n <= keys.length; n++) {
        const typed = keys.slice(0, n).join("");
        assert.deepEqual(
          live.search(typed).map(h => h.id),
          createMatchIndex(settings).search(typed).map(h => h.id),
          `after "${typed}"`,
        );
      }
    });
  }

  for (const [name, query] of [["李玥", "liyue"], ["王珺", "wangjun"], ["张堃", "zhangkun"], ["徐旻", "xumin"], ["朱镕", "zhurong"]] as const) {
    it(`finds the colleague ${name} by "${query}"`, () => {
      assert.equal(createMatchIndex([{ id: "only", name }]).search(query)[0]?.id, "only");
    });
  }

  it("marks the characters that a pinyin word matched after a ligature changed the length of the text", () => {
    assert.deepEqual(marked("ﬁne ﬁle ﬁt 归档 表", "biao fit"), ["ﬁt", "表"]);
    assert.deepEqual(marked("㍿㍿ 会议 记录", "jilu huiyi"), ["会议", "记录"]);
  });
});
