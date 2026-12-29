import assert from "node:assert/strict";
import test from "node:test";
import { checkNote } from "../../../src/modules/lint/rules/structure.ts";
import type { Surroundings } from "../../../src/modules/lint/parts.ts";
import { apply } from "../../../src/shared/markdown/text.ts";

const host: Surroundings = {
  follow: target => target.startsWith("Harbour") ? { path: "Coast/Harbour.md", found: !target.includes("#") || target.endsWith("#Tides") }
    : target === "map.png" ? { path: target, found: true } : null,
  near: name => name === "Habour" ? ["Coast/Harbour.md", "East.md", "West.md", "North.md"] : [],
  places: async () => ["Tides", "Sailing", "^gauge"],
  write: path => path.replace(/^Coast\//, "").replace(/\.md$/, ""),
};

test("a suggested file or heading keeps labels, embed marks and Markdown titles", { tags: ["lint.links"] }, async () => {
  for (const [text, wanted] of [
    ["See [[Habour|details]].", "See [[Harbour|details]]."],
    ["![[Harbour#Tidez|Preview]]", "![[Harbour#Tides|Preview]]"],
    ['[details](Habour "title")', '[details](Harbour "title")'],
    ["[details](Harbour#Tidez)", "[details](Harbour#Tides)"],
  ] as const) {
    const [problem, other] = await checkNote({ text, path: "Here.md" }, host);
    assert.ok(problem && !other, text);
    const first = problem.repairs?.[0];
    assert.ok(first && "changes" in first, text);
    assert.ok(problem.repairs!.length <= 3);
    assert.equal(apply(text, first.changes), wanted);
    assert.deepEqual(await checkNote({ path: "Here.md", text: wanted }, host), []);
  }
});

test("a future note is only a hint; absent files and embeds are broken, missing image words belong to the writer", { tags: ["lint.links"] }, async () => {
  const text = "[[Future]]\n\n[Document](gone.pdf)\n\n![[Gone]]\n\n![](map.png)\n\n![caption](https://example.org/map.png)";
  const issues = await checkNote({ text, path: "Here.md" }, host);
  assert.deepEqual(issues.map(f => f.rule), ["lint.no-note", "lint.dead-link", "lint.dead-embed", "lint.picture-words"]);
  assert.equal(issues[0]?.level, "hint");
  assert.ok(!issues[3]?.repairs?.length);
  assert.equal(issues[3]!.from, text.indexOf("![]") + 2);
});

test("literal and private examples are never followed, and the same destination is asked about once", { tags: ["lint.links"] }, async () => {
  const text = "`[[Inline]]` %% [[Hidden]] %%\n\n~~~\n[[Code]]\n~~~\n\n$$\n[[Math]]\n$$\n\n[[Harbour]] [[Harbour]]\n\n<!-- [[Secret]] -->";
  const asked: string[] = [];
  const found = await checkNote({ text, path: "" }, { ...host, follow: (link, from) => { asked.push(link); return host.follow(link, from); } });
  assert.deepEqual(asked, ["Harbour"]);
  assert.deepEqual(found, []);
});

test("one pass also covers headings and block IDs in a note that is not saved", { tags: ["lint.links"] }, async () => {
  const text = "# A\n\nSee [[#A]] [[#^jetty]] [[#B]]\n\nHere ^jetty";
  const found = await checkNote({ text, path: null }, host);
  assert.deepEqual(found.map(f => f.rule), ["lint.dead-link"]);
  assert.ok(found[0]!.says.zh.includes("B") && found[0]!.says.en.includes("B"));
});
