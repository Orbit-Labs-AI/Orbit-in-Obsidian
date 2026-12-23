import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { parseYaml } from "../../orbit-testkit/obsidian/yaml.mjs";
import { frontMatterInfo } from "../../orbit-testkit/obsidian/notes.mjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const require = requireWithObsidian(import.meta.url);
const { planProperties, restoreProperties, FIELD_OF, REFUSALS } = require("../plugins/orbit-personal/src/property-plan.js");

const plan = (text, options = {}) => planProperties(text, { read: parseYaml, ...options });
const note = (...lines) => `---\n${lines.join("\n")}\n---\nText.\n`;
const properties = result => result.after.split("\n").slice(1, -2);

const KEYS = ["tags", "tag", "Tags", "标签", "aliases", "alias", "cssclasses", "cssclass", "created", "updated", "modified", "added", "Agent", "Types", "type", "agent", "date created", "创建时间", "更新时间", "status", "sources", "source",
  "rating", "title", "说明", "orbit_review", "kanban-plugin", "dg-publish", "zotero-key", "'quoted key'", '"date"', "editor-width", "up", "-dash", "a b"];
const SCALARS = ["", "a", "2026-12-13", "2026/12/13", "2026-12-13 08:30", "2026-12-13T08:30:00Z", "2026-12-13T08:30:00+08:00", "'2026-12-13'", '"2026-12-13"', "2026-12-13 to 2026-12-20", "2026-13-40", "2026", "007", "1.10", "1e3", "0x10",
  "true", "null", "~", "yes", '"[[Note]]"', "'[[Note|name]]'", "[[Note]]", "a, b", "a b", "#x", "'#x'", '"#x/y"', "x # comment", "https://x.com/a?b=c#d", "'it''s'", '"say \\"hi\\""', '"tab\\tx"', "中文", "中文，标签", "工作 学习", "work", "work/orbit",
  "Work", "orbit/log", "orbit/agent/x", "Note", "meeting", "Pi · Opus 5.6", "a: b", "a:b", "@me", "%x", "'a: b'", '"a # b"', "- x", "- - x", "-x", "1,000", "{{date}}", "<% tp.date.now() %>", "=this.x", "🔥", '""', "''''", "Bob's", "don't", '"\\x41"', '"\\u4e2d"'];

function linesFor(random, key) {
  const scalar = () => random.pick(SCALARS), some = () => Array.from({ length: random.int(0, 4) }, scalar), pad = random.pick(["", " ", "  ", "    ", "\t"]);
  return random.weighted([
    [7, () => [`${key}: ${scalar()}`]],
    [1, () => [`${key} : ${scalar()}   `]],
    [1, () => [`${key}:`]],
    [4, () => [`${key}: [${some().join(random.pick([", ", ",", " , "]))}${random.pick(["", "", ","])}]`]],
    [6, () => [`${key}:`, ...some().map(item => `${pad}- ${item}`)]],
    [1, () => [`${key}:`, "", ...some().map(item => `${pad}-   ${item}  `)]],
    [2, () => [`${key}: ${random.pick(["|", ">", "|-", ">-", "|+", ">+", "|2", "|  # c"])}`, "  text: x", "", "  - more #tag", ...random.pick([[], ["", ""], ["   "]])]],
    [1, () => [`${key}:`, "  a: 1", "  b:", "    - x", "    - y: 2"]],
    [1, () => [`${key}: {a: 1, b: [x, y]}`]],
    [1, () => [`${key}: [a,`, "  b]"]],
    [1, () => [`${key}: "one`, '  two"']],
    [1, () => [`${key}: ${scalar()}`, "  # inner"]],
  ])();
}
function noteFrom(random) {
  const lines = random.shuffle(KEYS).slice(0, random.int(0, 6)).flatMap(key => [...linesFor(random, key), ...(random.bool(0.08) ? [random.pick(["", " ", "# own"])] : [])]);
  const eol = random.pick(["\n", "\n", "\r\n"]), end = random.pick(["---", "---", "---", "---", "---  ", "..."]);
  return `${random.pick(["", "", "\uFEFF"])}${random.pick(["---", "---", "---", "---", "---  "])}${eol}${lines.map(line => line + eol).join("")}${end}${random.pick([eol, eol, eol, ""])}${random.pick(["", `Text${eol}`, `${eol}# H${eol}`, `---${eol}x: 1${eol}---${eol}`])}`;
}

function readAsObsidian(text) {
  const plain = text.replace(/^\uFEFF/, ""), { exists, frontmatter, contentStart } = frontMatterInfo(plain);
  return { exists, values: exists ? parseYaml(frontmatter) ?? {} : {}, body: plain.slice(contentStart) };
}
const itemsOf = value => (Array.isArray(value) ? value : [value ?? ""]).filter(item => item !== null && item !== "").map(String);
const wordsOf = value => (Array.isArray(value) ? itemsOf(value) : itemsOf(value).flatMap(text => text.split(/[\s,]+/)));
const tagsOf = value => wordsOf(value).map(tag => tag.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean);
const sameItem = (a, b) => a === b || Number(a) === Number(b);
const lost = (before, after) => before.filter(item => !after.some(other => sameItem(other, item)));
const DAY = /^(\d{4})[-/](\d\d)[-/](\d\d)(?:[T ]\d\d:\d\d(?::\d\d)?(?:Z|\+08:00)?)?$/;
const LOST = {
  tags: (before, after) => lost(tagsOf(before), tagsOf(after)).filter(tag => !/^orbit\/(?:log|agent)(?:\/|$)/.test(tag) && !tagsOf(after).some(other => other.startsWith(`${tag}/`))),
  cssclasses: (before, after) => (Array.isArray(before) ? lost(itemsOf(before), itemsOf(after)) : lost(wordsOf(before), itemsOf(after))),
  Types: (before, after) => lost(itemsOf(before).map(type => type.toLowerCase()), itemsOf(after).map(type => type.toLowerCase())),
  added: (before, after) => (itemsOf(before).length && DAY.exec(before)?.slice(1).join("-") !== after ? [before] : []),
};
LOST.updated = LOST.added;

describe("the properties as people and plugins write them", () => {
  it("keep every value that Obsidian reads, change nothing the second time, and come back byte for byte", async () => {
    let changed = 0;
    await forAll({ name: "properties", trials: 12000, gen: noteFrom, check: text => {
      const result = plan(text);
      if (!result.changed) return assert.equal(result.text, text);
      changed += 1;
      assert.equal(plan(result.text).changed, false, "a second time");
      assert.equal(restoreProperties(result.text, result), text, "the way back");
      const before = readAsObsidian(text), after = readAsObsidian(result.text), renamed = new Map(result.changes.filter(change => change.what === "renamed" && !change.from.startsWith("#")).map(change => [change.from, change.to]));
      assert.ok(before.exists);
      assert.equal(after.body, before.body);
      for (const [name, value] of Object.entries(before.values)) {
        const to = renamed.get(name) || name, now = after.values[to];
        if (JSON.stringify(now) === JSON.stringify(value)) continue;
        assert.ok(FIELD_OF.has(to.toLowerCase()), `${name} is not Orbit's to change`);
        assert.deepEqual((LOST[to] || ((was, is) => lost(itemsOf(was), itemsOf(is))))(value, now), [], `${name} → ${to}`);
      }
    } });
    assert.ok(changed > 1500, `only ${changed} of the notes were changed`);
  });

  it("are left alone when Obsidian cannot read them, or does not take them for properties", () => {
    for (const text of [note("title: Plan: the second", "created: 2026-01-01"), note("tags:", "\t- a", "created: 2026-01-01"), "---\ncreated: 2026-01-01\n...\nText.\n---\n", "---  \ncreated: 2026-01-01\n---\nText.\n"]) {
      const result = plan(text);
      assert.deepEqual([result.changed, result.text, result.refused], [false, text, "unreadable"], text);
    }
    const anchored = note("base: &one [x]", "tags: *one", "created: 2026-01-01");
    const read = yaml => { if (yaml.indexOf("*one") < yaml.indexOf("&one")) throw new Error("Unresolved alias"); return {}; };
    assert.equal(planProperties(anchored, { read }).refused, "different");
    assert.ok(REFUSALS.unreadable && REFUSALS.different);
  });

  it("keep the blank lines that belong to a text of several lines", () => {
    const text = ["quote: |+", "  one", "", "", "rating: 5"];
    assert.deepEqual(properties(plan(note(...text, "created: 2026-01-01"))), ["added: 2026-01-01", "updated: 2026-01-01", ...text]);
  });

  it("lose no word behind a date, and get no last change that another property contradicts", () => {
    const text = note("created: 2026-12-13 to 2026-12-20", "captured: 2026-12-14 (on the train)");
    assert.equal(plan(text).changed, false);
    assert.deepEqual(properties(plan(note("created: 2026-12-13 9:05 PM", "date modified: Thursday, December 17th 2026"))), ["added: 2026-12-13", "date modified: Thursday, December 17th 2026"]);
  });

  it("keep each name of a list with apostrophes, and a value that a template fills in", () => {
    assert.deepEqual(properties(plan(note("aliases: [Bob's, Alice's plan, 'it''s', \"a, b\"]"))), ["aliases:", "  - Bob's", "  - Alice's plan", "  - it's", "  - a, b"]);
    const template = note("tags: <% tp.system.prompt() %>", "created: <% tp.file.creation_date() %>");
    assert.equal(plan(template).changed, false);
  });

  it("keep the order of a list, and give each CSS class a line of its own", () => {
    assert.deepEqual(properties(plan(note("tags: [one, two, '#One', three]", "cssclasses: wide, dark"))), ["tags:", "  - one", "  - two", "  - three", "cssclasses:", "  - wide", "  - dark"]);
  });

  it("keep an empty place for a value under its new name, and say that another empty property went", () => {
    const result = plan(note("created:", "tag:", "rating: 5"));
    assert.deepEqual(properties(result), ["added:", "rating: 5"]);
    assert.deepEqual(result.changes, [{ what: "renamed", from: "created", to: "added" }, { what: "removed", field: "tag" }]);
  });
});
