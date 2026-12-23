import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { planProperties, restoreProperties, saidBy } = require("../plugins/orbit-personal/src/property-plan.js");

const note = (...lines) => `---\n${lines.join("\n")}\n---\n# Title\n\nText.\n`;
const properties = plan => plan.after.split("\n").slice(1, -2);

describe("one name and one form for each property of a note", () => {
  it("gives the dates one name, YYYY-MM-DD and a place at the top, and takes the first day as the last one when there is none", () => {
    const plan = planProperties(note("version: 2.1", "captured: 2026/12/13"));
    assert.deepEqual(properties(plan), ["added: 2026-12-13", "updated: 2026-12-13", "version: 2.1"]);
    assert.deepEqual(plan.changes, [{ what: "renamed", from: "captured", to: "added" }, { what: "filled", field: "updated" }]);
    assert.equal(plan.text, note("added: 2026-12-13", "updated: 2026-12-13", "version: 2.1"));
  });

  it("knows a property in another spelling, in Chinese and in the singular that Obsidian no longer reads", () => {
    const plan = planProperties(note("Tag: Idea", "alias: Short", "创建时间: 2026-01-02 08:30", "更新时间: 2026-02-03T10:00:00Z"));
    assert.deepEqual(properties(plan), ["added: 2026-01-02", "updated: 2026-02-03", "aliases:", "  - Short", "tags:", "  - Idea"]);
  });

  it("changes nothing in a note whose properties are in order, and adds none to a note without properties", () => {
    const tidy = note("added: 2026-12-13", "updated: 2026-12-14", "Agent:", "  - Pi · Opus 5.6", "Types:", "  - Research", "orbit_review: approved", "orbit_reviewed: 2026-12-23");
    assert.equal(planProperties(tidy).changed, false);
    assert.equal(planProperties("# Only text\n").changed, false);
    assert.equal(planProperties("---\nno properties, a rule\n").changed, false);
  });

  it("keeps every property that it does not know as it is written, behind the others", () => {
    const own = ["rating: 5 # my own scale", "quote: |", "  two lines", "", "  with a gap", "nested:", "  a: 1"];
    const plan = planProperties(note(...own, "updated: 2026-12-14", "added: 2026-12-13"));
    assert.deepEqual(properties(plan), ["added: 2026-12-13", "updated: 2026-12-14", ...own]);
    assert.deepEqual(plan.others.map(other => other.name), ["rating", "quote", "nested"]);
  });

  it("leaves a value that it cannot read for certain, and a second date that says something else", () => {
    const plan = planProperties(note("added: 11/10/2026", "updated: yesterday", "created: 2026-01-01"));
    assert.equal(plan.changed, false);
    assert.deepEqual(plan.kept, ["added", "updated"]);
    const two = planProperties(note("created: 2026-01-01", "captured: 2026-02-02"));
    assert.deepEqual(properties(two), ["added: 2026-01-01", "updated: 2026-01-01", "captured: 2026-02-02"]);
  });

  it("takes a type or an agent only when the value is one: the kind of a record and the subject of a note stay", () => {
    const own = note("type: adr", "agent: Claude Code");
    assert.equal(planProperties(own).changed, false);
    const plan = planProperties(note("type: meeting", "agent: Pi · Opus 5.6"));
    assert.deepEqual(properties(plan), ["Agent:", "  - Pi · Opus 5.6", "Types:", "  - Meeting"]);
  });

  it("rewrites no value for the sake of its quotes, and leaves the properties that Orbit and Obsidian keep there as they are", () => {
    const own = ["added: 2026-12-13", "updated: 2026-12-13", "status: 'review'", "aliases:", "- 'A: b'", "tags:", "    - \"one\"", "editor-width: 50"];
    assert.equal(planProperties(note(...own)).changed, false);
    assert.deepEqual(properties(planProperties(note("editor-width: 50", "tags: [one]", "aliases: []"))), ["tags:", "  - one", "editor-width: 50"]);
  });

  it("keeps an empty property of the model as a place to fill in", () => {
    assert.equal(planProperties(note("added: 2026-12-13", "updated: 2026-12-13", "Agent:", "Types: []")).changed, false);
  });

  it("touches nothing between the lines that it cannot read, and says why", () => {
    for (const [reason, ...lines] of [["duplicate", "tags: a", "tags: b"], ["comment", "# mine", "created: 2026-01-01"], ["syntax", "created: 2026-01-01", "just words"], ["syntax", "{ created: 2026-01-01 }"]]) {
      const plan = planProperties(note(...lines));
      assert.equal(plan.refused, reason);
      assert.equal(plan.text, note(...lines));
    }
    assert.equal(planProperties(note("excalidraw-plugin: parsed", "tags: [excalidraw]")).refused, "drawing");
  });

  it("keeps the line ends, the mark at the start of the file and every character below the properties", () => {
    const text = "\uFEFF---\r\ncreated: 2026-01-01\r\n---  \r\n\r\n  Text\tand\r\nmore\n";
    assert.equal(planProperties(text).text, "\uFEFF---\r\nadded: 2026-01-01\r\nupdated: 2026-01-01\r\n---\r\n\r\n  Text\tand\r\nmore\n");
  });

  it("removes other properties only by name, and never one that Orbit uses", () => {
    const plan = planProperties(note("version: 1", "endpoint: POST /v1", "status: review"), { fields: new Set(["version", "status"]) });
    assert.deepEqual(properties(plan), ["status: review", "endpoint: POST /v1"]);
  });
});

describe("the tags of a note", () => {
  it("stand once, without #, one to a line, and not beside a narrower one", () => {
    const plan = planProperties(note("tags: [Idea, '#idea', work, work/orbit]"));
    assert.deepEqual(properties(plan), ["tags:", "  - Idea", "  - work/orbit"]);
  });

  it("that Orbit once wrote become the type of the page", () => {
    assert.deepEqual(properties(planProperties(note("tags: [orbit/log, trip]"))), ["Types:", "  - Log", "tags:", "  - trip"]);
    assert.deepEqual(properties(planProperties(note("Types: [Changelog]", "tags: [orbit/log/2026, orbit/agent]"))), ["Types:", "  - Changelog", "  - Research"]);
    assert.deepEqual(planProperties(note("tags: [orbit/log]")).changes, [{ what: "renamed", from: "#orbit/log", to: "Types" }]);
    assert.equal(planProperties(note("Types: Poem", "tags:", "  - orbit/log")).changed, false);
  });

  it("go when they are named, together with a list or a block that is empty then", () => {
    const text = note("tags:", "  - harness", "  - codex");
    assert.deepEqual(properties(planProperties(text, { tags: new Set(["codex"]) })), ["tags:", "  - harness"]);
    const plan = planProperties(text, { tags: new Set(["codex", "harness"]) });
    assert.equal(plan.text, "# Title\n\nText.\n");
    assert.equal(restoreProperties(plan.text, plan), text);
  });

  it("keeps an empty block when the text below would become properties", () => {
    const text = "---\ntags: [x]\n---\n---\nnot: a property\n---\n";
    assert.equal(planProperties(text, { tags: new Set(["x"]) }).text, "---\n---\n---\nnot: a property\n---\n");
  });

  it("say nothing new when the title, a folder or another property says the same, word for word", () => {
    const where = { path: "Learning/Harness/pi 首包与启动流程解剖.md", types: ["Research"], agents: ["Claude Code · Opus 5.5"] };
    for (const tag of ["harness", "pi", "Harness", "首包", "research", "claude-code", "claudeCode", "learning/harness"]) assert.equal(saidBy(tag, where), true, tag);
    for (const tag of ["pipeline", "harnesses", "agent-internals", "启动", "code-review"].filter(tag => tag !== "启动")) assert.equal(saidBy(tag, where), false, tag);
    assert.equal(saidBy("启动", where), true);
  });

  it("are not called redundant for a part of a Chinese word, another number or a sign", () => {
    for (const [tag, path] of [["书", "图书馆.md"], ["行动", "执行动态.md"], ["AI安全", "AI 与食品安全.md"], ["gpt-5", "GPT 5.5.md"], ["v1", "v1.2.md"], ["🔥pi", "pi.md"], ["c++", "C.md"]]) assert.equal(saidBy(tag, { path }), false, `${tag} in ${path}`);
    for (const [tag, path] of [["图书馆", "图书馆.md"], ["AI安全", "AI安全导论.md"], ["gpt-5", "GPT-5 notes.md"], ["2026", "2026-01-02.md"]]) assert.equal(saidBy(tag, { path }), true, `${tag} in ${path}`);
  });
});

describe("the way back", () => {
  it("restores the properties and keeps what was written below them since", () => {
    const text = note("captured: 2026-12-13", "tags: [codex]"), plan = planProperties(text, { tags: new Set(["codex"]) });
    assert.equal(restoreProperties(`${plan.text}New line.\n`, plan), `${text}New line.\n`);
  });

  it("leaves the note alone when its properties changed since", () => {
    const plan = planProperties(note("captured: 2026-12-13"));
    assert.equal(restoreProperties(plan.text.replace("---\n# Title", "mine: 1\n---\n# Title"), plan), null);
  });
});
