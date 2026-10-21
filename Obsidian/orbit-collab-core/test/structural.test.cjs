"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const md = require("../markdown");
const parseYaml = JSON.parse;
const members = [
  { id: "alice", label: "Alice Smith", aliases: ["艾丽", "reviewer", "Shared"] },
  { id: "bob", label: "Bob", alias: "Shared" },
];
const scan = raw => md.scanMarkdown("Notes/structural.md", raw, parseYaml, members);

test("mention spans resolve aliases, retain UTF-16 offsets, and fail closed on ambiguity", () => {
  const text = "😀 @alice / @{Alice Smith} / @艾丽 / @reviewer / @Shared / @missing / @BOB";
  const spans = md.mentionSpans(text, members);
  assert.deepEqual(spans.map(span => span.login), ["alice", "alice", "alice", "alice", "missing", "bob"]);
  assert.deepEqual(spans.map(span => text.slice(span.from, span.to)), ["@alice", "@{Alice Smith}", "@艾丽", "@reviewer", "@missing", "@BOB"]); // Unknown logins remain source references, never roster members.
  assert.deepEqual(md.mentionSpans("@alice", [{ id: "alice" }, { id: "bob", label: "alice" }]), []);
  assert.deepEqual(md.mentionSpans("@Unknown-User").map(span => span.login), ["unknown-user"]);
});

test("code, comments, URLs, email and escaped mentions do not assign members", () => {
  const text = "`@alice` ``@bob `inside` `` a@bob.example <a.b@alice.org> \\@bob [@alice](url) [[@bob]] https://example/@alice\n<!-- @bob -->\n~~~js\n@alice\n~~~\n> ```\n> @bob\n> ```\n@alice";
  assert.deepEqual(md.mentionSpans(text, members).map(span => span.login), ["alice"]);
  assert.equal(scan(text).length, 1);
});

test("inline LaTeX literals do not create phantom assignments", () => {
  assert.deepEqual(md.mentions("$x + @bob$ \\( @bob \\) @艾丽", members), ["alice"]);
  assert.deepEqual(md.mentions(String.raw`\[ @bob \] @alice`, members), ["alice"]);
});

test("heading assignment spans its section, with inherited granular paragraphs and nested lists", () => {
  const raw = "# Release $x^2$ @{Alice Smith}\n\nReview **rich** $x_i$ text.\n\n1. Parent item\n   - [ ] Child @bob\n     Continuation with $y$.\n     $$\n     \\sum_i x_i\n     $$\n     ```js\n     const example = '@nobody';\n     ```\n   - Sibling\n\n## Details\n\nMore context.\n\n# Outside\nUnassigned prose.\n";
  const items = scan(raw), heading = items.find(item => item.source.structure === "heading");
  assert.equal(heading.values.title, "Release $x^2$");
  assert.ok(heading.source.text.includes("const example = '@nobody';"));
  assert.ok(!heading.source.text.includes("# Outside"));
  // Inherited-only blocks (Parent item, Sibling, Details) stay inside the section text instead of duplicate rows.
  const child = items.find(item => item.values.title === "Child");
  assert.deepEqual(items.map(item => item.values.title), ["Release $x^2$", "Child"]);
  assert.equal(child.parentId, heading.id); assert.equal(child.values.parentId, heading.id);
  assert.equal(child.depth, heading.depth + 1); assert.deepEqual(child.assignees, ["alice", "bob"]);
  assert.ok(child.source.text.includes("\\sum_i x_i")); assert.ok(child.source.text.includes("```js"));
  assert.ok(heading.source.text.includes("   - Sibling") && heading.source.text.includes("## Details\n\nMore context."));
  assert.ok(!items.some(item => item.values.title.includes("Unassigned prose")));
});

test("document assignments produce a rich root and are inherited without inventing an author", () => {
  const raw = '---\n{"orbit_assignees":["Alice Smith"],"orbit_priority":"high","orbit_permission":"participants","orbit_editors":["bob"]}\n---\n# Topic\n\nFirst paragraph.\n\nSecond paragraph.\n';
  const items = scan(raw), root = items[0];
  assert.equal(root.source.structure, "document"); assert.equal(root.values.owner, null);
  assert.ok(root.source.text.includes("Second paragraph."));
  assert.equal(items.length, 1); // Inherited-only headings and paragraphs are covered by the root.
  for (const item of items) { assert.deepEqual(item.assignees, ["alice"]); assert.equal(item.values.priority, "high"); assert.equal(item.values.permission, "participants"); }
});

test("blockquotes and nested ordered lists retain quote syntax and inherited people", () => {
  const items = scan("# Work @alice\n\n> Review @bob\n>\n> 1. First\n>    1. Nested\n>\n> $$\n> x+y\n> $$\n\n# End");
  const quote = items.find(item => item.source.structure === "blockquote");
  // The quote sits inside a listed section, so the section carries its text and people instead of a second row.
  assert.deepEqual(items.map(item => item.source.structure), ["heading"]); assert.equal(quote, undefined);
  assert.ok(items[0].source.text.includes("> x+y")); assert.deepEqual(items[0].assignees, ["alice", "bob"]);
  assert.ok(items[0].source.text.includes(">    1. Nested"));
  // Without a listed section, the quote's first line still assigns the whole quote.
  const alone = scan("> Review @bob\n>\n> 1. First\n>    1. Nested");
  assert.deepEqual(alone.map(item => item.source.structure), ["blockquote"]); assert.ok(alone[0].source.text.includes(">    1. Nested"));
});

test("rich paragraph rendering keeps display math and fences without treating their text as assignments", () => {
  const raw = "Review **$x_i$** @bob\nwith details.\n\n$$\nx_i = \\sum y\n$$\n\n```md\n@alice\n```\n\nSeparate paragraph.";
  const items = scan(raw);
  assert.equal(items.length, 1); assert.equal(items[0].values.title, "Review **$x_i$**");
  assert.deepEqual(items[0].assignees, ["bob"]); assert.ok(items[0].source.text.endsWith("```"));
  assert.ok(items[0].source.text.includes("\\sum y"));
});

test("editing a parent todo changes only its primary line and preserves descendants byte for byte", () => {
  const raw = "- [ ] Parent @bob\n  Notes with **markup**.\n  - [ ] Child @alice\n    $$\n    x+y\n    $$";
  const item = scan(raw)[0];
  const next = md.patchBlock(raw, item, { title: "New **title**", status: "in-review" }, false, members);
  assert.equal(next.slice(next.indexOf("\n")), raw.slice(raw.indexOf("\n")));
  assert.match(next, /^- \[ \] New \*\*title\*\* @bob <!-- orbit-status:in-review -->/);
  assert.throws(() => md.patchBlock(`${raw}\nUnrelated edit`, item, { title: "No" }), /document changed/);
});

test("setext headings and CRLF sources retain structural boundaries", () => {
  const items = scan("Topic @bob\r\n==========\r\n\r\n- [ ] Work\r\n\r\nNext\r\n====\r\nNo assignment\r\n");
  assert.equal(items[0].source.structure, "heading"); assert.equal(items[1].parentId, items[0].id);
  assert.ok(!items[0].source.text.includes("Next")); assert.equal(items[1].source.line, 3);
});

test("a standalone leading assignment applies to the document and nested multiline literals stay nonassigning", () => {
  const raw = "@{Alice Smith}\n\n# Topic\n\nParagraph.\n\n- ```js\n  @bob\n  ```\n\n<!-- comment\n\n@bob\n-->\n";
  const items = scan(raw);
  assert.equal(items[0].source.structure, "document");
  assert.equal(items.length, 1); assert.ok(items.every(item => !item.assignees.includes("bob")));
  const noAssignment = scan("- ```js\n  @bob\n  ```\n\n<!-- comment\n\n@alice\n-->\n");
  assert.equal(noAssignment.length, 0);
});

test("multiline paragraph anchors stay stable without adding a second anchor", () => {
  const raw = "Review @bob\nwith detail ^existing";
  const item = scan(raw)[0]; assert.equal(item.source.blockId, "existing");
  const next = md.patchBlock(raw, item, {}, false, members);
  assert.equal(next.split("\n")[0], raw.split("\n")[0]); assert.ok(next.endsWith("^existing"));
  assert.equal(scan(next)[0].id, item.id); assert.equal((next.match(/\^/g) || []).length, 1);
});

test("new scopes watch all safe notes, old explicit scopes stay narrow, exclusions beat managed paths", () => {
  assert.deepEqual(md.DEFAULT_SCOPE.watchedFolders, [""]);
  const narrow = md.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });
  assert.deepEqual(narrow.watchedFolders, ["Notes"]); assert.equal(md.inScope("Elsewhere/a.md", narrow), false);
  assert.equal(md.inScope("团队/成员与分工/Bob (@bob)/任务与待办.md", narrow), true);
  const excluded = { ...narrow, excludedFolders: ["团队", "Agent/collaboration/tasks"] };
  assert.equal(md.inScope("团队/成员与分工/Bob (@bob)/任务与待办.md", excluded), false);
  assert.equal(md.inScope("Agent/collaboration/tasks/a.md", excluded), false);
  for (const path of ["Archive/a.md", "Notes/.hidden/a.md", "私有/a.md", "Notes/../a.md"]) assert.equal(md.inScope(path, md.DEFAULT_SCOPE), false);
});
