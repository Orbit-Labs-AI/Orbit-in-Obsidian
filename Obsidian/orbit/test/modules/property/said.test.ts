import assert from "node:assert/strict";
import test from "node:test";
import { isSaid } from "../../../src/modules/property/said.ts";

test("tags say nothing new when the title, a folder or another property says the same, word for word", { tags: ["property.tidy-choices"] }, () => {
  const where = { path: "Learning/Harness/pi 首包与启动流程解剖.md", types: ["Research"], agents: ["Claude Code · Opus 5.5"] };
  for (const tag of ["harness", "pi", "Harness", "首包", "启动", "research", "claude-code", "claudeCode", "learning/harness", "#harness"]) {
    assert.equal(isSaid(tag, where), true, tag);
  }
  for (const tag of ["pipeline", "harnesses", "agent-internals", "code-review"]) {
    assert.equal(isSaid(tag, where), false, tag);
  }
  assert.equal(isSaid("harness", { path: "Learning\\Harness\\pi.md", types: [], agents: [] }), true);
});

test("tags are not called redundant for a part of a Chinese word, another number or a sign", { tags: ["property.tidy-choices"] }, () => {
  const empty = { types: [], agents: [] };
  for (const [tag, path] of [
    ["书", "图书馆.md"],
    ["行动", "执行动态.md"],
    ["AI安全", "AI 与食品安全.md"],
    ["gpt-5", "GPT 5.5.md"],
    ["v1", "v1.2.md"],
    ["🔥pi", "pi.md"],
    ["c++", "C.md"],
    ["c#", "C.md"],
    ["#", "Notes.md"],
  ] as const) {
    assert.equal(isSaid(tag, { path, ...empty }), false, `${tag} in ${path}`);
  }
  for (const [tag, path] of [
    ["图书馆", "图书馆.md"],
    ["AI安全", "AI安全导论.md"],
    ["gpt-5", "GPT-5 notes.md"],
    ["2026", "2026-01-02.md"],
  ] as const) {
    assert.equal(isSaid(tag, { path, ...empty }), true, `${tag} in ${path}`);
  }
});
