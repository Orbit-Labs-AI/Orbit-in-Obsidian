import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { boldSites, checkDocs, isChinese, pages, pairOf, pairSites, read } from "./helpers/docs.mjs";

describe("active documents in English and Simplified Chinese", () => {
  it("finds a missing English or Chinese page, a changed heading, number, code span, shell command and dropped item", () => {
    const guide = "docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/sample.md";
    const sample = {
      "lost.md": "", "other.zh-CN.md": "",
      [guide]: "# Page\n\nWait 10 s.\n\n- `doIt()`\n\n```sh\nrun a\n```\n\n- next",
      [pairOf(guide)]: "## 页面\n\n等待 20 秒。\n\n- `didIt()`\n\n```sh\nrun b\n```",
    };
    assert.deepEqual(pairSites(Object.keys(sample), file => sample[file]).map(site => site.key.split(":")[0]), [
      "missing lost.zh-CN.md", "missing other.md", "block", "numbers", "code", "code", "block",
    ]);
    assert.equal(pairOf(guide), "docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/sample.md");
    assert.equal(pairOf("docs/wiki/overview.md"), "docs/wiki/overview.zh-CN.md");
    assert.equal(isChinese("docs/wiki/overview.zh-CN.md"), true);
    for (const file of [guide, "docs/archive/legacy-dev23/agent-orbit-collab/guide.md", "docs/wiki/overview.md", "Obsidian/orbit-board/CHANGELOG-0.0.md"]) {
      assert.equal(pairOf(pairOf(file)), file);
    }
  });

  it("finds bold text that ends or begins with punctuation right beside a letter, which GitHub shows as bare asterisks", () => {
    const found = "**更多…**转到\n**拍板：**投票\n按**（n）** 即可\n**甲。**或**乙。**完\n**甲：****乙**".split("\n").map(text => boldSites("a.md", text).length);
    assert.deepEqual(found, [1, 1, 1, 2, 1]);
    const fine = "**更多…** 转到\n**拍板**：投票\n点**重试**。\n（**甲。**）\n**`x`：** 是\n`**甲。**乙`\n```\n**甲。**乙\n```\n**A.** B";
    assert.deepEqual(boldSites("a.md", fine), []);
  });

  it("bold text shows as bold on GitHub in every active page and changelog", t => checkDocs(t, "bold", pages.flatMap(file => boldSites(file, read(file)))));

  it("each active page has its partner with the same blocks, numbers and code", t => {
    assert.ok(pages.includes("README.md") && pages.includes("Obsidian/orbit-board/CHANGELOG.md"));
    assert.ok(!pages.some(file => /^(?:docs\/archive|Obsidian\/orbit-personal)\//.test(file)));
    checkDocs(t, "pairs", pairSites(pages, read));
  });
});
