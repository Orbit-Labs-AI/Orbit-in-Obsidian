import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { editYaml, readYaml, type YamlValue } from "../../../src/shared/markdown/yaml.ts";

describe("Blocker 1: empty property with comments below never glues or loses the next property", () => {
  it("sets an empty property with a key-indent comment below it (LF)", () => {
    const src = "status:\n# owner of the note\nowner: Lin\ntags: [x]\n";
    const res = editYaml(src, [{ kind: "set", key: "status", value: "done" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "status: done\n# owner of the note\nowner: Lin\ntags: [x]\n");
    assert.deepEqual({ ...res.values }, { status: "done", owner: "Lin", tags: ["x"] });
  });

  it("sets an empty property with a key-indent comment below it (CRLF)", () => {
    const src = "status:\r\n# owner of the note\r\nowner: Lin\r\ntags: [x]\r\n";
    const res = editYaml(src, [{ kind: "set", key: "status", value: "done" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "status: done\r\n# owner of the note\r\nowner: Lin\r\ntags: [x]\r\n");
    assert.deepEqual({ ...res.values }, { status: "done", owner: "Lin", tags: ["x"] });
  });

  it("sets an empty property that has both an inline comment and a comment line below", () => {
    const src = "a:   # only comment\n# about next\nb:\n- a\n- b # c\n";
    const res = editYaml(src, [{ kind: "set", key: "a", value: "007" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, 'a: "007"   # only comment\n# about next\nb:\n- a\n- b # c\n');
    assert.deepEqual({ ...res.values }, { a: "007", b: ["a", "b"] });
  });

  it("sets an empty property with an indented comment below to a multiline string without swallowing the comment", () => {
    const src = 'a: "q"\n  # odd\nb: 1';
    const res = editYaml(src, [{ kind: "set", key: "a", value: "a\n" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.values.a, "a\n");
    assert.equal(res.values.b, 1);
    assert.ok(res.text.includes("  # odd\nb: 1"));
  });

  it("sets an empty last key with a trailing comment below it without trailing newline", () => {
    const src = "a: 1\nb:\n# footer comment";
    const res = editYaml(src, [{ kind: "set", key: "b", value: "ready" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "a: 1\nb: ready\n# footer comment");
    assert.deepEqual({ ...res.values }, { a: 1, b: "ready" });
  });
});

describe("Blocker 2: post-write verification and root causes of silent value corruption", () => {
  it("sets a colonless flow key without corrupting its key name (2a)", () => {
    const src = "{a, b: 1}\n";
    const res = editYaml(src, [{ kind: "set", key: "a", value: 2 }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual({ ...res.values }, { a: 2, b: 1 });
    assert.equal(res.text, "{a: 2, b: 1}\n");
  });

  it("sets an explicit '?' key cleanly without creating a nested map key (2b)", () => {
    const src = "? a\n: 1\nb: 2\n";
    const res = editYaml(src, [{ kind: "set", key: "a", value: 5 }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual({ ...res.values }, { a: 5, b: 2 });
    assert.ok(res.text.endsWith("b: 2\n"));
  });

  it("refuses removing a duplicate anchor when it would silently change an aliased property (2c)", () => {
    const src = "a: &x 1\nb: &x 2\nc: *x\n";
    const res = editYaml(src, [{ kind: "remove", key: "b" }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, src);
  });

  it("preserves kept trailing newlines of |+ when reordering without a final document newline (2d)", () => {
    const src = "b: |+\n  x\n\na: 1";
    const res = editYaml(src, [{ kind: "order", order: ["a", "b"] }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual({ ...res.values }, { a: 1, b: "x\n\n" });
  });

  it("stores a single newline string without letting a following blank line change its value (2e)", () => {
    const src = "a: 7\n\nb: 1";
    const res = editYaml(src, [{ kind: "set", key: "a", value: "\n" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual({ ...res.values }, { a: "\n", b: 1 });
    assert.ok(res.text.endsWith("\n\nb: 1"));
  });

  it("does not alter a preceding |+ value when removing a key followed by a blank line", () => {
    const src = "a: |+\r\n  x\r\n\r\nb: x\r\n  y\r\n\r\nc: |+\r\n  x\r\n\r\n";
    const res = editYaml(src, [{ kind: "remove", key: "b" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual({ ...res.values }, { a: "x\n\n", c: "x\n\n" });
  });
});

describe("Blocker 3: comments survive list updates, value updates, removals, and flow edits", () => {
  it("updates block lists item by item while keeping item comments, mid-list comments, and quotes (3a)", () => {
    const src = "tags:\n- a # one\n# mid\n- 'b'\nz: 1\n";
    const res = editYaml(src, [{ kind: "set", key: "tags", value: ["a", "b", "c"] }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "tags:\n- a # one\n# mid\n- 'b'\n- c\nz: 1\n");
    assert.deepEqual({ ...res.values }, { tags: ["a", "b", "c"], z: 1 });
  });

  it("updates flow lists in flow style and keeps comments behind the value (3b)", () => {
    const src = "tags: [a, b] # mine\n";
    const res = editYaml(src, [{ kind: "set", key: "tags", value: ["a", "b", "c"] }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "tags: [a, b, c] # mine\n");
    assert.deepEqual({ ...res.values }, { tags: ["a", "b", "c"] });
  });

  it("keeps the key-line comment when a single-line value becomes a multiline block map or list", () => {
    const src = "meta: old # mine\nz: 1\n";
    const res = editYaml(src, [{ kind: "set", key: "meta", value: { x: 1 } }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.ok(res.text.includes("# mine"));
    assert.deepEqual(JSON.parse(JSON.stringify(res.values)), { meta: { x: 1 }, z: 1 });
  });

  it("preserves a comment above the next property when removing an empty property (3c)", () => {
    const src = "a:\n# about b\nb: 2\n";
    const res = editYaml(src, [{ kind: "remove", key: "a" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "# about b\nb: 2\n");
    assert.deepEqual({ ...res.values }, { b: 2 });
  });

  it("preserves an indented comment between properties when removing an empty property", () => {
    const src = "a:\n  # odd\nb: 2\n";
    const res = editYaml(src, [{ kind: "remove", key: "a" }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "  # odd\nb: 2\n");
    assert.deepEqual({ ...res.values }, { b: 2 });
  });

  it("refuses reordering a flow mapping with comments instead of dropping them (3d), while still reordering with outer comments", () => {
    const src = "{a: 1, # one\n b: 2 # two\n}\n";
    const res = editYaml(src, [{ kind: "order", order: ["b", "a"] }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, src);
    if (!res.ok) assert.equal(res.error.code, "comment-unsafe");

    const outer = "{a: 1, b: 2} # outer\n";
    const okOrder = editYaml(outer, [{ kind: "order", order: ["b", "a"] }]);
    assert.equal(okOrder.ok, true);
    if (okOrder.ok) assert.equal(okOrder.text, "{b: 2, a: 1} # outer\n");
  });

  it("preserves mid-list and item comments across block and commented flow list edits (prepend, insert, shrink, replace)", () => {
    const blockSrc = "tags:\n- a # one\n# mid\n- 'b' # two\n";
    const prep = editYaml(blockSrc, [{ kind: "set", key: "tags", value: ["x", "a", "b"] }]);
    assert.equal(prep.ok, true);
    if (prep.ok) assert.equal(prep.text, "tags:\n- x\n- a # one\n# mid\n- 'b' # two\n");

    const delSecond = editYaml(blockSrc, [{ kind: "set", key: "tags", value: ["a"] }]);
    assert.equal(delSecond.ok, true);
    if (delSecond.ok) {
      assert.ok(delSecond.text.includes("- a # one"));
      assert.ok(delSecond.text.includes("# mid"));
      assert.deepEqual(delSecond.values.tags, ["a"]);
    }

    const repSecond = editYaml(blockSrc, [{ kind: "set", key: "tags", value: ["a", "B"] }]);
    assert.equal(repSecond.ok, true);
    if (repSecond.ok) assert.equal(repSecond.text, "tags:\n- a # one\n# mid\n- B # two\n");

    const flowCommented = "tags: [\n  a, # first\n  b # second\n] # tail\n";
    const shrinkFlow = editYaml(flowCommented, [{ kind: "set", key: "tags", value: ["a"] }]);
    assert.equal(shrinkFlow.ok, true);
    if (shrinkFlow.ok) {
      assert.ok(shrinkFlow.text.includes("# first"));
      assert.ok(shrinkFlow.text.includes("# second"));
      assert.ok(shrinkFlow.text.includes("# tail"));
      assert.deepEqual(shrinkFlow.values.tags, ["a"]);
    }
  });
});

describe("Blocker 4: setting an unchanged value leaves every byte untouched", () => {
  it("leaves quoted string, flow list, explicit null, and leading-zero number untouched when equal (4a, 4b)", () => {
    const cases: ReadonlyArray<readonly [string, string, YamlValue]> = [
      ['title: "Hello"\n', "title", "Hello"],
      ["tags: [a, b]\n", "tags", ["a", "b"]],
      ["a: null\r\n", "a", null],
      ["num: 007\n", "num", 7],
      ["tags:\n- a # one\n- 'b'\n", "tags", ["a", "b"]],
    ];
    for (const [src, key, value] of cases) {
      const res = editYaml(src, [{ kind: "set", key, value }]);
      assert.equal(res.ok, true, src);
      assert.equal(res.changed, false, src);
      assert.equal(res.text, src, src);
    }
  });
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
    const editRes = editYaml(src, [{ kind: "set", key: "c", value: 2 }]);
    const editMs = performance.now() - t1;
    assert.equal(editRes.ok, false);
    assert.equal(editRes.text, src);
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
    const res = editYaml(src, [{ kind: "order", order: ["c", "b", "a"] }]);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.text, "c: 3\n\nb: 2\n\n\n# about a\na: 1\n");
  });

  it("batches disjoint operations on one parse and rejects exponential shared-object values quickly (#9)", () => {
    const big = Array.from({ length: 1990 }, (_, i) => `k${i}: 1`).join("\n");
    const ops = Array.from({ length: 100 }, (_, i) => ({ kind: "set" as const, key: `k${i}`, value: 2 }));
    const t0 = performance.now();
    const res = editYaml(big, ops);
    const ms = performance.now() - t0;
    assert.equal(res.ok, true);
    assert.ok(ms < 300, `100 ops on 1,990 keys took ${ms.toFixed(1)} ms`);

    let shared: YamlValue = [1];
    for (let i = 0; i < 20; i++) shared = [shared, shared];
    const t1 = performance.now();
    const sharedRes = editYaml("a: 1\n", [{ kind: "set", key: "b", value: shared }]);
    const sharedMs = performance.now() - t1;
    assert.equal(sharedRes.ok, false);
    assert.equal(sharedRes.text, "a: 1\n");
    assert.ok(sharedMs < 50, `20-level shared value took ${sharedMs.toFixed(1)} ms`);
  });

  it("uses a dedicated alias-conflict error rather than describing an unwritten broken alias (#10)", () => {
    const src = "a: &x 1\nb: *x\n";
    const res = editYaml(src, [{ kind: "set", key: "a", value: 2 }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, src);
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
