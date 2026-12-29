import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { editYaml, readYaml, type YamlOperation, type YamlValue } from "../../../src/shared/markdown/yaml.ts";

const set = (key: string, value: YamlValue): YamlOperation => ({ kind: "set", key, value });
const remove = (key: string): YamlOperation => ({ kind: "remove", key });
const order = (...keys: string[]): YamlOperation => ({ kind: "order", order: keys });
const rename = (from: string, to: string): YamlOperation => ({ kind: "rename", from, to });
const note = (yaml: string) => ["---", yaml, "---", "# Body", "---", "Keep"].join(/\r\n?|\n/.exec(yaml)?.[0] ?? "\n");

function check(input: string, expected: string, ...ops: YamlOperation[]) {
  const result = editYaml(note(input), ops);
  assert.ok(result.ok, result.ok ? input : result.error.message.en);
  assert.equal(result.text, note(expected));
  assert.equal(result.changed, input !== expected);
  const read = readYaml(expected);
  assert.ok(read.ok);
  assert.deepEqual(result.keys, read.keys);
  assert.deepEqual(result.values, read.values);
}

function refuse(input: string, ...ops: YamlOperation[]) {
  const result = editYaml(note(input), ops);
  assert.ok(!result.ok, input);
  assert.equal(result.text, note(input));
  assert.equal(result.changed, false);
  assert.ok(result.error.message.en && result.error.message.zh);
  return result.error;
}

it("edits the exact empty or replaced head without letting a later rule close it, even at EOF", () => {
  for (const eol of ["\n", "\r\n"]) {
    for (const tail of ["", eol + "# Body" + eol + "---" + eol + "Keep"]) {
      const wrap = (s: string) => "\ufeff---" + eol + (s ? s + eol : "") + "---  " + tail;
      for (const from of ["", "state: 1"]) {
        const result = editYaml(wrap(from), [remove("state"), set("info", "hello")]);
        assert.ok(result.ok);
        assert.equal(result.text, wrap("info: hello"));
        assert.equal(result.values.info, "hello");
      }
    }
  }
});

it("a comment after an empty property never swallows the next property", () => {
  for (const eol of ["\n", "\r\n"]) {
    for (const sep of ["", "   # only comment", "  # extra   "]) {
      const after = ["", "# owner of the note", "owner: Lin", "tags: [x]"].join(eol);
      check("status:" + sep + after, "status: done" + sep + after, set("status", "done"));
    }
  }
  check("a:\n  # odd\nb: 1", 'a: "a\\n"\n  # odd\nb: 1', set("a", "a\n"));
  check("a: 1\nb:\n# footer comment", "a: 1\nb: ready\n# footer comment", set("b", "ready"));
  for (const eol of ["\n", "\r\n", "\r"]) {
    const next = "# about b" + eol + "b: 2";
    check("a:" + eol + next, next, remove("a"));
    const tags = ["tags:", "- a # first", "- b # second"];
    check(tags.join(eol), [tags[0], tags[2], tags[1]].join(eol), set("tags", ["b", "a"]));
  }
  check("a:\n  # odd\nb: 2", "  # odd\nb: 2", remove("a"));
  check('a:   # only comment\n# about next\nb:\n- a\n- b # c',
    'a: "007"   # only comment\n# about next\nb:\n- a\n- b # c', set("a", "007"));
});

it("refuses formats without simple outer entries rather than rewriting separators or inventing keys", () => {
  for (const source of ["{a, b: 1}", "? a\n: 1\nb: 2", "{a: 1, # one\n b: 2 # two\n}", "{  a: 1,\n   b: 2,\n\n   c: 3,  }"]) {
    refuse(source, set("a", 2));
    refuse(source, order("b", "a"));
    refuse(source, remove("b"));
    refuse(source, rename("a", "new"));
  }
});

it("never returns a different alias binding, a silently renamed key, or a recursive object", () => {
  for (const input of ["a: &x 1\nb: &x 2\nc: *x", "a: &x same\nb: &x same\nc: *x", "a: &k old\nb: &k new\n*k : ink"]) {
    refuse(input, remove("b"));
    refuse(input, order("b"));
  }
  for (const input of ["a: &a [*a]\nz: 1", "a: &a {b: *a}\nz: 1", "x: &k text\n*k : value"]) {
    refuse(input, set("z", 2));
    refuse(input, remove("text"));
  }
  const shadowed = "a: &x same\nc: *x\nb: &x same";
  assert.equal(refuse(shadowed, order("a", "b", "c")).code, "alias-conflict");
  const aliased = "base: &town East\nhere: *town\nother: 1";
  assert.equal(refuse(aliased, order("here")).code, "alias-conflict");
  assert.equal(refuse(aliased, remove("base")).code, "alias-conflict");
  check(aliased, aliased.replace("1", "2"), set("other", 2));
});

it("the closing separator is not a newline in keep-chomp text", () => {
  const first = "memo: |+\n  work\n\nstate: 1";
  const last = "state: 1\nmemo: |+\n  work\n";
  refuse(first, order("state"));
  refuse(first, remove("state"));
  check(last, "memo: |+\n  work\nstate: 1\n", order("memo"));
  check(last, "state: 1\nmemo: |+\n  work\nother: 3\n", set("other", 3));
  check(first, first.replace("1", "5"), set("state", 5));
  check(last, last, set("memo", "work\n"));
  check("memo: |+\n  work\nstate: 1", "memo: |+\n  work", remove("state"));
  check("a: 7\n\nb: 1", 'a: "\\n"\n\nb: 1', set("a", "\n"));
  check("index: 1", 'index: 1\nmemo: "work\\n\\n"', set("memo", "work\n\n"));
});

it("moves each comment with its item in block and flow lists, not with its index", () => {
  const block = "tags:\n  - a # first\n  - b # second";
  const flow = "tags: [\n  a, # first\n  b # second\n] # tail";
  const swap = set("tags", ["b", "a"]);
  for (const [input, expected] of [
    [block, "tags:\n  - b # second\n  - a # first"],
    [flow, "tags: [\n  b, # second\n  a # first\n] # tail"],
    ["tags:\n- a # one\n# mid\n- 'b' # two", "tags:\n# mid\n- 'b' # two\n- a # one"],
    ["tags: # key\n  # above\n  - a\n  - b", "tags: # key\n  - b\n  # above\n  - a"],
    ["tags: [\n  # above\n  a,\n  b\n]", "tags: [\n  b,\n  # above\n  a\n]"],
  ] as const) {
    check(input, expected, swap);
    check(input, input, swap, set("tags", ["a", "b"]));
    check(input, expected + "\nstate: 1", swap, set("state", 1));
  }
  check("tags:\n- a # one\n# mid\n- 'b'\nz: 1", "tags:\n- a # one\n# mid\n- 'b'\n- c\nz: 1", set("tags", ["a", "b", "c"]));
  check("tags: [a, b] # mine", "tags: [a, b, c] # mine", set("tags", ["a", "b", "c"]));
  check("tags: [a, # first\n  b] # last", "tags: [\n  a, # first\n  b,\n  c\n] # last", set("tags", ["a", "b", "c"]));
  check(block, "tags:\n  - x\n  - a # first\n  - b # second", set("tags", ["x", "a", "b"]));
  check("tags:\n- a # 1\n- b # 2\n- a # 3", "tags:\n- a # 1\n- a # 3\n- b # 2", set("tags", ["a", "a", "b"]));
  for (const input of [block, flow]) {
    for (const value of [["b"], ["a", "B"], "a", []]) assert.equal(refuse(input, set("tags", value)).code, "comment-unsafe");
    refuse(input, remove("tags"));
  }
});

it("retains attribution after a wrapped scalar and before an indented date", () => {
  for (const old of ['"Notes on\n  design"', "Notes on\n  design"]) {
    const suffix = " # retain attribution\nstate: draft";
    check("title: " + old + suffix, "title: Design" + suffix, set("title", "Design"));
  }
  const prefix = "due:\n  # do not reschedule\n  ";
  check(prefix + "2026-09-24", prefix + "2026-11-11", set("due", "2026-11-11"));
});

it("complex entries are opaque: move or remove a self-contained entry, never rewrite its contents", () => {
  for (const entry of ["x:\n  name: Jin\n  tel: 45", "x: { name: Jin, tel: 45 }", "x: &unused 3", "x: !!str 123", "x: [a, {b: 2}]"]) {
    const src = entry + "\nok: yes";
    check(src, "ok: yes\n" + entry, order("ok"));
    check(src, "ok: yes", remove("x"));
    refuse(src, set("ok", false), set("x", "new"));
    refuse(src, rename("x", "new"));
  }
  for (const src of ["x:\n  name: Jin # private\n  tel: 45", "x: { name: Jin, # private\n  tel: 45 }",
    "x:\n  - name: Joe\n    phone: 7 # landline", "x: |+\n  hello\n", "x: [a, &k b]", "x: !!str 123"]) {
    refuse(src, set("x", "new"));
    refuse(src, set("x", { name: "Jin", tel: 46 }));
  }
  const opaque = "tags:\n  - # pinned\n    alpha\n  - beta";
  check(opaque + "\nstate: done", opaque + "\nstate: open", set("state", "open"));
  check(opaque + "\nstate: done", "state: done\n" + opaque, order("state"));
  refuse(opaque, set("tags", ["beta", "alpha"]));
  refuse("a: >-\n  x\n  y\nb: 1\n  # odd\nc: 2", remove("b"));
});

it("net no-ops preserve the exact input, including comments, leading zeroes and map order", () => {
  for (const [source, value] of [
    ['x: "Hello"', "Hello"], ["x: [a, b]", ["a", "b"]], ["x: null", null], ["x: 007", 7], ["x: 0x1a", 26],
    ["x: {x: 0007, # keep\n y: two}", { y: "two", x: 7 }],
    ['x: [ "A", { hall: 0031, lamp: on } ] #M7', ["A", { lamp: "on", hall: 31 }]],
  ] satisfies [string, YamlValue][]) check(source, source, set("x", value));
  const src = 'x: "hello" # keep\na: [one,two]';
  check(src, src, set("x", "hi"), set("x", "hello"));
  check(src, src, order("a"), order("x"));
});

describe("Blocker 5: alias limits stop linearly without quadratic blowup", () => {
  it("rejects 50,000 aliases quickly for both readYaml and editYaml", () => {
    const src = "a: &a 1\nb: [" + Array(50000).fill("*a").join(",") + "]";
    const t0 = performance.now();
    const readRes = readYaml(src);
    const readMs = performance.now() - t0;
    assert.equal(readRes.ok, false);
    if (!readRes.ok) assert.equal(readRes.error.code, "limit-aliases");
    assert.ok(readMs < 150, `50,000 aliases read took ${readMs.toFixed(1)} ms`);

    const t1 = performance.now();
    const editRes = editYaml(note(src), [{ kind: "set", key: "c", value: 2 }]);
    const editMs = performance.now() - t1;
    assert.equal(editRes.ok, false);
    assert.equal(editRes.text, note(src));
    if (!editRes.ok) assert.equal(editRes.error.code, "limit-aliases");
    assert.ok(editMs < 150, `50,000 aliases edit took ${editMs.toFixed(1)} ms`);
  });
});

describe("Blocker 6: unclosed quotes and brackets report their opening line", () => {
  const cases: ReadonlyArray<readonly [string, string, string, number]> = [
    ["unclosed double quote above healthy lines", 'a: "x\nb: 2\nc: 3\n', "unclosed-quote", 1],
    ["unclosed single quote on line 2 above healthy lines", "x: 1\na: 'open\nb: 2\nc: 3\n", "unclosed-quote", 2],
    ["unclosed flow list above healthy lines", "a: [x\nb: 2\nc: 3\n", "unclosed-collection", 1],
    ["unclosed flow map on line 2 above healthy lines", "x: 1\na: {k: 1\nb: 2\n", "unclosed-collection", 2],
    ["nested unclosed flow list inside flow map", "x: 1\na: {k: [1, 2\nb: 3\n", "unclosed-collection", 2],
  ];

  for (const [label, src, code, expectedLine] of cases) {
    it(`reports ${code} at opening line ${expectedLine} for ${label}`, () => {
      const res = readYaml(src);
      assert.equal(res.ok, false, label);
      if (res.ok) return;
      assert.equal(res.error.code, code, `${label}: got ${res.error.code} (${res.error.message.en})`);
      assert.equal(res.error.line, expectedLine, `${label}: expected line ${expectedLine}, got ${res.error.line}`);
    });
  }
});

describe("Should objections: depth precheck, ordering layout, write limits, alias conflict, error classification", () => {
  it("does not count brackets inside plain or block text as nesting, and still catches brackets after apostrophes (#7)", () => {
    const plainBrackets = Array.from({ length: 35 }, (_, i) => `k${i}: see [draft`).join("\n");
    const rPlain = readYaml(plainBrackets);
    assert.equal(rPlain.ok, true);

    const blockBrackets = "note: |\n  " + "[".repeat(40) + "\n";
    const rBlock = readYaml(blockBrackets);
    assert.equal(rBlock.ok, true);

    const afterApostrophe = "a: it's\nb: " + "[".repeat(60000) + "1" + "]".repeat(60000);
    const t0 = performance.now();
    const rHostile = readYaml(afterApostrophe);
    const ms = performance.now() - t0;
    assert.equal(rHostile.ok, false);
    if (!rHostile.ok) assert.equal(rHostile.error.code, "limit-depth");
    assert.ok(ms < 100, `apostrophe + 60k brackets took ${ms.toFixed(1)} ms`);
  });

  it("keeps blank lines in place and moves the first property's comment with it when reordering (#8)", () => {
    const src = "# about a\na: 1\n\nb: 2\n\n\nc: 3\n";
    const res = editYaml(note(src), [{ kind: "order", order: ["c", "b", "a"] }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, note("c: 3\n\nb: 2\n\n\n# about a\na: 1\n"));
  });

  it("batches disjoint operations on one parse and rejects exponential shared-object values quickly (#9)", () => {
    const big = Array.from({ length: 1990 }, (_, i) => `k${i}: 1`).join("\n");
    const ops = Array.from({ length: 100 }, (_, i) => ({ kind: "set" as const, key: `k${i}`, value: 2 }));
    const t0 = performance.now();
    const res = editYaml(note(big), ops);
    const ms = performance.now() - t0;
    assert.equal(res.ok, true);
    assert.ok(ms < 1500, `100 ops on 1,990 keys took ${ms.toFixed(1)} ms`);

    let shared: YamlValue = [1];
    for (let i = 0; i < 20; i++) shared = [shared, shared];
    const t1 = performance.now();
    const sharedRes = editYaml(note("a: 1\n"), [{ kind: "set", key: "b", value: shared }]);
    const sharedMs = performance.now() - t1;
    assert.equal(sharedRes.ok, false);
    assert.equal(sharedRes.text, note("a: 1\n"));
    assert.ok(sharedMs < 250, `20-level shared value took ${sharedMs.toFixed(1)} ms`);
  });

  it("uses a dedicated alias-conflict error rather than describing an unwritten broken alias (#10)", () => {
    const src = "a: &x 1\nb: *x\n";
    const res = editYaml(note(src), [{ kind: "set", key: "a", value: 2 }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, note(src));
    if (!res.ok) {
      assert.equal(res.error.code, "alias-conflict");
      assert.ok(/alias/i.test(res.error.message.en));
      assert.ok(res.error.message.zh.includes("别名"));
    }
  });

  it("classifies [x,,y], bad map indent, and bad sequence indent accurately (#11)", () => {
    const rComma = readYaml("a: [x,,y]\n");
    assert.equal(rComma.ok, false);
    if (!rComma.ok) assert.equal(rComma.error.code, "syntax");

    const rMapIndent = readYaml("a: 1\n  b: 2\n");
    assert.equal(rMapIndent.ok, false);
    if (!rMapIndent.ok) {
      assert.equal(rMapIndent.error.code, "bad-indent");
      assert.equal(rMapIndent.error.line, 2);
    }

    const rSeqIndent = readYaml("a:\n  - x\n - y\n");
    assert.equal(rSeqIndent.ok, false);
    if (!rSeqIndent.ok) {
      assert.equal(rSeqIndent.error.code, "bad-indent");
      assert.equal(rSeqIndent.error.line, 3);
    }
  });
});
