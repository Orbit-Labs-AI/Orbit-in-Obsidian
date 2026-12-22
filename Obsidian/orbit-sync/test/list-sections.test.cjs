"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");
const { mergeFile } = require("../src/merge");

const path = "notes/交付.md", asText = lines => lines.join("\n") + "\n";
const base = ["## 上海组", "- 报价", "  - 收集需求", "  - 核对合同", "- 续单"];
const mine = base.toSpliced(4, 0, "- 去客户现场");
const other = base.toSpliced(2, 0, "## 杭州组", "- 招标");
const merge = (...versions) => {
  const [base, ours, theirs] = versions.map(lines => Buffer.from(asText(lines)));
  return mergeFile({ path, base, ours, theirs });
};

test("a new list item never changes team across unchanged rows, in either merge order", () => {
  for (const [ours, theirs] of [[mine, other], [other, mine]]) {
    const result = merge(base, ours, theirs);
    assert.equal(result.content.toString(), asText(ours));
    assert.equal(result.conflicts.length, 1);
    assert.ok(result.conflicts[0].theirs.includes(theirs === other ? "## 杭州组" : "- 去客户现场"));
  }
});

test("an unchanged intervening heading ends the new section and a fenced heading never starts one", () => {
  for (const [start, mid] of [[["## 杭州组"], ["## 原组"]], [["~~~", "## 杭州组", "~~~"], ["正文"]]]) {
    const rows = ["## 上海组", ...mid, "原文"];
    const result = merge(rows, [...rows, "- 去客户现场"], rows.toSpliced(1, 0, ...start));
    assert.equal(result.conflicts.length, 0);
    assert.equal(result.content.toString(), asText([...rows.toSpliced(1, 0, ...start), "- 去客户现场"]));
  }
});

test("a clean Git merge cannot silently put a new list item on the other team", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  s.commitAs(s.maint, "plan", { [path]: asText(base) });
  s.git(s.bob, "pull", "-q", "--ff-only");
  s.write(s.bob, path, asText(mine));
  s.commitAs(s.maint, "another team", { [path]: asText(other) });
  const engine = engineFor(s, s.bob);
  t.after(() => engine.stop());
  await engine.cycle("manual");
  assert.equal(engine.status().state, "synced", engine.status().detail);
  assert.equal(s.remoteText(path), asText(mine));
  const records = s.git(s.remote, "ls-tree", "-r", "--name-only", "collab").split("\n")
    .filter(p => p.includes("/conflicts/")).map(p => JSON.parse(s.remoteText(p)));
  assert.ok(records.some(r => r.path === path && r.theirs.includes("## 杭州组")));
});
