import { it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as yaml from "../../../src/shared/markdown/yaml.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { editYaml, readYaml, type YamlOperation, type YamlValue } from "../../../src/shared/markdown/yaml.ts";

const note = (properties: string) => "---\n" + properties + "\n---\n# Body\n---\nKeep";

function edited(input: string, ...ops: YamlOperation[]) {
  const result = editYaml(input, ops);
  assert.ok(result.ok, result.ok ? input : result.error.message.en);
  assert.equal(result.changed, result.text !== input);
  const again = editYaml(result.text, []);
  assert.ok(again.ok);
  assert.deepEqual(again.values, result.values);
  assert.deepEqual(again.keys, result.keys);
  return result;
}

it("the only write API consumes a note, not a properties slice", () => {
  assert.deepEqual(Object.keys(yaml).filter(k => typeof yaml[k as keyof typeof yaml] === "function").sort(),
    ["editYaml", "parseYamlValue", "readFrontmatter", "readYaml"]);
  const body = "looks: like properties\nbut: this is body text";
  assert.equal(edited(body, { kind: "set", key: "date", value: "2026-09-24" }).text, "---\ndate: 2026-09-24\n---\n" + body);
});

it("creates and removes a head without exposing the body as properties", () => {
  for (const eol of ["\n", "\r\n", "\r"]) {
    const body = "# One" + eol + "---" + eol + "🧭";
    const src = "\ufeff" + body;
    const added = edited(src, { kind: "set", key: "tags", value: ["red", "no"] });
    assert.equal(added.text, "\ufeff" + ["---", "tags:", "  - red", "  - no", "---", body].join(eol));
    assert.equal(edited(added.text, { kind: "remove", key: "tags" }).text, src);
  }
  assert.equal(edited("---\na: 1\n---", { kind: "remove", key: "a" }).text, "");
  const nested = "---\nwould: be properties\n---\ntail";
  assert.equal(edited("---\na: 1\n---\n" + nested, { kind: "remove", key: "a" }).text, "---\n---\n" + nested);
  const unclosed = "---\nkey: 1\nmissing fence";
  const invalid = editYaml(unclosed, [{ kind: "set", key: "b", value: 1 }]);
  assert.ok(!invalid.ok);
  assert.equal(invalid.text, unclosed);
  const comment = note("# Keep me");
  assert.equal(edited(comment, { kind: "order", order: ["a"] }).text, comment);
  assert.equal(edited(comment, { kind: "set", key: "a", value: 1 }).text, note("# Keep me\n\na: 1"));
});

it("preserves mixed line endings, blank lines, quotes, BOM, comments, nested maps and block text", () => {
  const src = "\ufeff---\r\n# header\r\n\r\nmood:   'calm' # since Monday\r\n# between\nstatus: todo # by Ann\r\n" +
    "nested:\r\n  deep:\r\n    - 1\r\n    - two\r\n\r\nnote: |+\r\n  first line\r\n\r\nlist:\r\n- a\r\n- b\r\n" +
    "# footer\r\n---   \nBody";
  const changed = edited(src, { kind: "set", key: "status", value: "done" });
  assert.equal(changed.text, src.replace("status: todo", "status: done"));
  assert.ok(readYaml("note: |\n" + " ".repeat(160) + "deeply indented text\n").ok);
  assert.equal(edited("\ufeff---\r\na: 1\r\nb: 2\r\n---", { kind: "remove", key: "a" }).text, "\ufeff---\r\nb: 2\r\n---");
});

it("frontmatter-patch: a hash in quoted text is not a comment", () => {
  for (const [from, to] of [
    ['"See issue #12"', "Done"],
    ["'it''s #1 of 3'  # by Ann", "Done  # by Ann"],
    ['"a \\" #1" # "b" #2', 'Done # "b" #2'],
    ["it's #1 of 3", "Done #1 of 3"],
    ['"two #1\n  lines"', "Done"],
    ["# nothing yet", "Done # nothing yet"],
  ] as const) {
    const prefix = "orbit_kind: document-task\norbit_description: ";
    assert.equal(edited(note(prefix + from), { kind: "set", key: "orbit_description", value: "Done" }).text, note(prefix + to));
  }
  const src = note('orbit_labels: ["bug #12", sync] # mine');
  assert.equal(edited(src, { kind: "set", key: "orbit_labels", value: [] }).text, note("orbit_labels: [] # mine"));
  assert.equal(edited(note("a: 1 # keep"), { kind: "set", key: "a", value: null }).text, note("a: # keep"));
});

it("renames only the key and keeps adjacent keys and multiline values verbatim", () => {
  const src = note("created :   '2026-12-01' # original\ntags:\n  - a\n\nlast: yes");
  const renamed = edited(src, { kind: "rename", from: "created", to: "added" });
  assert.equal(renamed.text, src.replace("created", "added"));
  const moved = edited(src, { kind: "rename", from: "tags", to: "odd: key" });
  assert.equal(moved.text, src.replace("tags:", '"odd: key":'));
  const removed = edited(src, { kind: "remove", key: "tags" });
  assert.equal(removed.text, src.replace("tags:\n  - a\n", ""));
  assert.equal(edited(src, { kind: "remove", key: "missing" }).text, src);
});

it("preserves footer and blank lines in a moved keep-chomp entry when its value does not change", () => {
  const header = "# header\n\n", quote = "quote: |+\n  one\n\n\n", rating = "rating:   5 # stars\n", added = "added: '2026-01-01'\n";
  const src = note(header + quote + rating + added + "# footer");
  const order: YamlOperation = { kind: "order", order: ["added", "rating", "quote"] };
  const next = edited(src, order);
  assert.equal(next.text, note(header + added + rating + quote + "# footer"));
  assert.equal(edited(next.text, order).changed, false);
});

it("places new keys only, and reports missing keys and placement anchors", () => {
  const src = note("a: 1\nc: 3");
  for (const placement of [{ before: "c" }, { after: "a" }]) {
    const placed = edited(src, { kind: "set", key: "b", value: 2, ...placement });
    assert.equal(placed.text, note("a: 1\nb: 2\nc: 3"));
    assert.equal(edited(placed.text, { kind: "set", key: "a", value: 1, after: "c" }).changed, false);
  }
  const missed = edited(src, { kind: "set", key: "b", value: 2, before: "nope" },
    { kind: "remove", key: "ghost" }, { kind: "rename", from: "phantom", to: "x" });
  assert.equal(missed.text, note("a: 1\nc: 3\nb: 2"));
  assert.deepEqual(missed.notFound, [{ kind: "before", key: "nope" }, { kind: "remove", key: "ghost" }, { kind: "rename", key: "phantom" }]);
  const invalid = editYaml(src, [{ kind: "set", key: "b", value: 2, before: "a", after: "a" } as unknown as YamlOperation]);
  assert.ok(!invalid.ok);
  assert.equal(invalid.error.code, "invalid-key");
});

it("bounds the aggregate write before formatting and accepts 160 placed additions in one batch", () => {
  const src = note(Array.from({ length: 1100 }, (_, i) => "k" + i + ": " + i).join("\n"));
  const insert = Array.from({ length: 160 }, (_, i) => ({ kind: "set" as const, key: "f" + i, value: 33, before: "k0" }));
  const result = edited(src, ...insert);
  assert.deepEqual(result.keys.slice(0, 160), insert.map(op => op.key));
  assert.equal(result.text.slice(result.text.indexOf("k0:")), src.slice(src.indexOf("k0:")));
  const exceeded = editYaml(note("x: 1"), insert.map(op => ({ ...op, value: "x".repeat(2000) })));
  assert.ok(!exceeded.ok);
  assert.equal(exceeded.error.code, "limit-chars");
  const cyc: Record<string, unknown> = {};
  cyc.self = cyc;
  for (const value of [undefined, { x: undefined }, cyc, "x".repeat(2 ** 21), Array(10001).fill(0), [["deep"]]]) {
    const invalid = editYaml(src, [{ kind: "set", key: "k9", value: value as YamlValue }]);
    assert.ok(!invalid.ok);
    assert.equal(invalid.text, src);
  }
});

it("quotes scalar and key spellings that look like YAML or a fence, and preserves types", () => {
  const values: YamlValue[] = [
    "no", "yes", "on", "off", "true", "false", "null", "~", "2026-12-29", "2026-12-29T08:30:00Z", ": ", "a: b", "foo:",
    "007", "0x10", "0o10", "1e3", ".inf", ".nan", "🚀", "👨‍👩‍👧", "---", "...", "line1\n---\nline2", "line1\n\n", "\n",
    "a\rb", "#tag", "a # b", "- item", "", " leading", "trailing ", 'has "double" and \'single\'', "[[Note|Alias]]",
    null, true, false, 0, -0, -7.5, 42, -1.3e-9, [], ["no", "2026-12-29", ": ", "🚀", "---", "line1\n\n", null, true, 7],
    "\u0000", "\ud800", "x\u0085x", "x\u2028---\u2028y", "\ufeff---", "\r---\r", "-\n---\ntext", "--- # hello",
  ];
  const src = note("keep: 'untouched' # stay");
  for (const value of values) {
    const result = edited(src, { kind: "set", key: "data", value });
    assert.deepEqual(result.values.data, value);
    assert.ok(result.text.startsWith("---\nkeep: 'untouched' # stay\n"));
    const span = parse(result.text).properties!;
    assert.equal(result.text.slice(span.to), "\n# Body\n---\nKeep");
  }
  for (const key of ["odd: key", "---", "...", "123", "true", "进度", "🚀", "a # b", "", "null", "__proto__", "constructor"]) {
    const result = edited(src, { kind: "set", key, value: "ok" });
    assert.ok(Object.hasOwn(result.values, key));
    assert.equal(result.values[key], "ok");
  }
});

function exercise(properties: string, refused: readonly string[] = []) {
  const src = note(properties);
  const data = edited(src);
  const key = data.keys[0]!;
  const trials: [string, YamlOperation][] = [
    ["add", { kind: "set", key: "orbit-check", value: 9 }],
    ["order", { kind: "order", order: data.keys.toReversed() }],
    ["set", { kind: "set", key, value: "updated" }],
    ["rename", { kind: "rename", from: key, to: "sampleKey" }],
    ["remove", { kind: "remove", key }],
  ];
  for (const [name, op] of trials) {
    if (refused.includes(name)) {
      const result = editYaml(src, [op]);
      assert.ok(!result.ok, name + ": " + properties);
      assert.equal(result.text, src);
      assert.ok(["unsupported-entry", "comment-unsafe"].includes(result.error.code));
      continue;
    }
    const result = edited(src, op);
    assert.equal(result.text.slice(parse(result.text).properties?.to ?? 0).trimStart(), "# Body\n---\nKeep");
    const expected = { ...data.values };
    if (op.kind === "set") expected[op.key] = op.value;
    if (op.kind === "rename") expected[op.to] = expected[op.from]!;
    if (op.kind === "remove" || op.kind === "rename") delete expected[key];
    assert.deepEqual({ ...result.values }, expected);
    if (op.kind === "order") assert.deepEqual(result.keys, op.order);
  }
}

it("all five edits on each of 109 recorded repository notes preserve the body and expected values", () => {
  const fixture = JSON.parse(readFileSync(new URL("./yaml-obsidian-fixture.json", import.meta.url), "utf8")) as {
    cases: { category: string; yaml: string }[];
  };
  const notes = fixture.cases.filter(c => c.category === "repo");
  assert.equal(notes.length, 109);
  for (const source of notes) exercise(source.yaml);
});

it("the ordinary sample only refuses changes to complex entries or removal of a comment's owner", () => {
  const ordinary = [
    "title: don’t panic", "time: 12:45", "created: 2026-11-03", "class: 07", "enabled: on", 'permalink: "[[Note]]"',
    "state:", "tags:\n  - a\n  - b", "tags:\n- a\n- b", "tags: [a, b]", "作者: 小明", "star: ⭐️", "desc: >\n  Hi there\n  Friend",
    "desc: |-\n  Foo\n  Bar", "title: 1:2", "timezone: +09:00", 'title: "#post"', 'title: "[[链接|标题]]"', "title: “Hello”",
    "boolean: false", "rating: -0.3", "title: a:b", "title:\tTabbed", "id: abc\nidNumber: 003", 'code: "' + "[".repeat(75) + '"',
    "summary: |-\n  " + "see [draft\n  ".repeat(60) + "end", "title: it's [draft", 'links:\n - "[[Link]]"', 'aliases: ["other", "第三"]',
    "desc: |\n  x\n  ---\n  y", "num: 1_000", 'x: "🚀"', 'color: "#abc"', "date: 2024-07-03T12:00:00Z",
  ];
  for (const src of ordinary) exercise(src + "\nend: yes");
  for (const src of ["title: text # memo", "note: yes # read before use"]) exercise(src + "\nend: yes", ["remove"]);
  for (const src of ["areas:\n  level: active", "links: [[Tom]]", "title: !important text"]) exercise(src + "\nend: yes", ["set", "rename"]);
  for (const src of ["example: \n  - a\n  - b # tag", '"ref": [apple, # tag\n pear]']) exercise(src + "\nend: yes", ["set", "remove"]);
  exercise('contact:\n  name: "Jin" # do not publish\n  tel: 45\nend: yes', ["set", "rename", "remove"]);
  for (const source of ["中文：标题", "a: -"]) assert.ok(!editYaml(note(source + "\nend: yes"), []).ok);
});
