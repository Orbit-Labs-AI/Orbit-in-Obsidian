import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { strayTags, taggedFeatures } from "./features.ts";

test("a feature points to each case that names it, not to a string, a duplicate tag or a different test", () => {
  const source = [
    'const example = "tags: [\'demo.fake\']";',
    'test("first", { tags: ["demo.one", "DEMO.ONE"] }, () => {});',
    'it.skip("later",',
    '  { tags: ["demo.one"] }, () => {});',
    'test({ tags: ["demo.two"], todo: "fix" }, () => {});',
    'test(choose(), { tags: ["demo.one"] }, () => {});',
  ].join("\n");
  const cases: string[] = [];
  const ids = taggedFeatures(source, ({ id, line, title, held }) => {
    cases.push([id, line, title, held].join(":"));
  });
  assert.deepEqual(ids, ["demo.one", "demo.two"]);
  assert.deepEqual(cases, ["demo.one:2:first:false", "demo.one:3:later:true", "demo.two:5::true", "demo.one:6::false"]);
});

test("reads literal tags from test, it, describe, suite, subtests, modifiers, and options-first calls", () => {
  const source = [
    'test("plain", { tags: ["demo.zeta", "demo.alpha"] }, () => {});',
    'it("single quotes and trailing comma", { concurrency: 1, tags: [\'demo.beta\',] }, () => {});',
    'describe("outer suite", { tags: ["demo.inherited"] }, () => {',
    '  test("inner inherits outer", () => {});',
    '  it.skip("skipped inner", { tags: ["demo.skip"] }, () => {});',
    '});',
    'suite.only("only suite", { "tags": ["demo.suite"] }, () => {});',
    'test.todo("todo case", { \'tags\': ["demo.todo"] });',
    'test.expectFailure("expected failure", { tags: ["demo.ef"] }, () => {});',
    'test({ tags: ["demo.options-first"] }, async t => {',
    '  await t.test({ tags: ["demo.sub-anon"] }, () => {});',
    '  await t.test("named sub", { tags: ["demo.sub-named"] }, () => {});',
    '});',
    'nodeTest.describe.skip("namespaced", { tags: ["demo.ns"] }, () => {});',
    'test("empty tags array is allowed", { tags: [] }, () => {});',
  ].join("\n");

  assert.deepEqual(taggedFeatures(source), [
    "demo.alpha",
    "demo.beta",
    "demo.ef",
    "demo.inherited",
    "demo.ns",
    "demo.options-first",
    "demo.skip",
    "demo.sub-anon",
    "demo.sub-named",
    "demo.suite",
    "demo.todo",
    "demo.zeta",
  ]);
});

test("handles literal punctuation in titles, template interpolations, regexes, and options", () => {
  const source = [
    'test("it\'s (a), {b}, [c], tags: [\'demo.in-title\']", { concurrency: { a: [1, 2] }, tags: ["demo.punct", "demo.a-1_b:2/3"] }, () => {});',
    'test(`title with (parens) { tags: ["demo.in-tpl"] } and ${fn(1, 2)} and ${0, { tags: ["demo.in-interp"] }}`, { tags: ["demo.after-tpl"] }, () => {});',
    'test(/a, b { tags: ["demo.in-re"] }/.source, { tags: ["demo.after-re"] }, () => {});',
    'test("escaped quote \\") { tags: [\\"demo.no-escape\\"] }", { tags: ["demo.after-quote"] }, () => {});',
    'test("nested template " + `a ${`b ${1, 2}`}`, { tags: ["demo.nested-tpl"] }, () => {});',
  ].join("\n");

  assert.deepEqual(taggedFeatures(source), [
    "demo.a-1_b:2/3",
    "demo.after-quote",
    "demo.after-re",
    "demo.after-tpl",
    "demo.nested-tpl",
    "demo.punct",
  ]);
});

test("ignores text that is not actually a test call", () => {
  const source = [
    'const text = \'test("x", { tags: ["demo.no-single"] }, () => {})\';',
    'const doubleText = "test(\'x\', { tags: [\'demo.no-double\'] }, () => {})";',
    'const tpl = `test("x", { tags: ["demo.no-tpl"] }, () => {})`;',
    'const re = /test\\("x", \\{ tags: \\["demo.no-regex"\\] \\}\\)/;',
    '// test("x", { tags: ["demo.no-line-comment"] }, () => {})',
    '/* describe("x", { tags: ["demo.no-block-comment"] }, () => {}) */',
    'const config = { tags: ["demo.no-object"] };',
    'helper("x", { tags: ["demo.no-helper"] }, () => {});',
    'test("body", () => call({ tags: ["demo.no-body"] }));',
    'test("nested option", { nested: { tags: ["demo.no-nested"] } }, () => {});',
    'test("third arg", () => {}, { tags: ["demo.no-third"] });',
    'function test(name: string, { tags }: { tags: string[] }) { return [name, tags]; }',
    'function* describe(name: string, { tags }: { tags: string[] }) { yield [name, tags]; }',
    'class Runner {',
    '  test(name: string, { tags }: { tags: string[] }) { return [name, tags]; }',
    '  async suite({ tags }: { tags: string[] }) { return tags; }',
    '}',
    'const obj = { it(name: string, { tags }: { tags: string[] }) { return [name, tags]; } };',
    'new test("ctor", { tags: ["demo.no-new"] });',
    'maybe?.test("optional", { tags: ["demo.no-optional"] }, () => {});',
    'it.el.style.setProperty("x", { tags: dynamicValue });',
    'board.test.render("x", { tags: ["demo.no-member"] });',
    'test.after("hook", { tags: ["demo.no-hook"] }, () => {});',
    'suite.helper("x", { tags: dynamicValue });',
  ].join("\n");

  assert.deepEqual(taggedFeatures(source), []);
});

test("normalizes uppercase tags like Node 26 and deduplicates across calls", () => {
  const source = [
    'describe("outer", { tags: ["Demo.Upper", "demo.dup"] }, () => {',
    '  it("inner", { tags: ["demo.upper", "DEMO.DUP"] }, () => {});',
    '});',
  ].join("\n");

  assert.deepEqual(taggedFeatures(source), ["demo.dup", "demo.upper"]);
  assert.deepEqual(strayTags(source, ["demo.upper", "demo.dup"]), []);
});

test("rejects unsupported tag forms with their line number", () => {
  const unsupported = [
    "tags: ALL",
    "tags",
    'tags: [...common, "demo.a"]',
    'tags: ["demo." + suffix]',
    'tags: ["demo.a"].concat(extra)',
    'tags: ["demo.a" + "b"]',
    'tags: [`demo.tpl`]',
    'tags: ["demo.esc\\n"]',
    'tags: ["demo.uni\\u002e"]',
    "tags: undefined",
    "tags: null",
    'tags: "demo.scalar"',
    "tags: [123]",
    "tags: [,]",
    'tags: ["demo.a", , "demo.b"]',
    '["tags"]: ["demo.computed"]',
    'get tags() { return ["demo.getter"]; }',
    'tags() { return ["demo.method"]; }',
  ];

  for (const option of unsupported) {
    const source = `const lead = 1;\ntest("x", { ${option} }, () => {});`;
    assert.throws(
      () => taggedFeatures(source),
      error => error instanceof Error && error.message.includes("line 2"),
      option,
    );
  }
});

test("rejects tags that Node 26 forbids and unterminated template literals", () => {
  const forbidden = ["", "demo bad", "demo\tbad", "demo.*", "!demo.a", "demo&a", "demo|a", "demo(a)", "demo)a", "and", "or", "not", "AND", "OR", "NOT"];
  for (const tag of forbidden) {
    const source = `test("x", { tags: [${JSON.stringify(tag)}] }, () => {});`;
    assert.throws(
      () => taggedFeatures(source),
      error => error instanceof Error && error.message.includes("line 1"),
      JSON.stringify(tag),
    );
  }

  assert.throws(
    () => taggedFeatures("const a = 1;\nconst s = `unterminated"),
    error => error instanceof Error && error.message.includes("line 2"),
  );
});

test("strayTags names runtime tags missing from literal declarations and propagates parse rejections", () => {
  assert.deepEqual(strayTags('test("x", options, () => {})', ["demo.hidden", "demo.alpha", "demo.hidden"]), ["demo.alpha", "demo.hidden"]);
  assert.deepEqual(strayTags('test("x", { tags: ["demo.alpha"] }, () => {})', ["demo.alpha"]), []);
  assert.deepEqual(strayTags('test("x", { tags: ["demo.alpha"] }, () => {})', ["demo.alpha", "demo.extra"]), ["demo.extra"]);
  assert.throws(
    () => strayTags('test("x", { tags: ALL }, () => {})', ["demo.alpha"]),
    error => error instanceof Error && error.message.includes("line 1"),
  );
});

test("matches actual Node 26 runtime tag inheritance, normalization, modifiers, and stray detection", () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-tags-"));
  try {
    const declaredFile = join(dir, "declared.mjs");
    const declaredSource = [
      'import { describe, it, suite, test } from "node:test";',
      'describe("outer suite", { tags: ["Demo.Outer"] }, () => {',
      '  it("inherits outer and adds inner", { tags: ["demo.inner"] }, () => {});',
      '  test("inherits outer only", () => {});',
      '});',
      'suite("subtests", { tags: ["demo.suite"] }, () => {',
      '  test("parent", async t => {',
      '    await t.test("child", { tags: ["demo.child"] }, () => {});',
      '  });',
      '});',
      'test({ tags: ["demo.opts"] }, () => {});',
      'test.skip("skipped declaration", { tags: ["demo.skipped"] }, () => {});',
      'test.todo("todo declaration", { tags: ["demo.todo"] });',
      'test.expectFailure("expected fail", { tags: ["demo.ef"] }, () => { throw new Error("boom"); });',
    ].join("\n");
    writeFileSync(declaredFile, declaredSource);

    const dynamicFile = join(dir, "dynamic.mjs");
    const dynamicSource = [
      'import { test } from "node:test";',
      'const hidden = { tags: ["demo.runtime-only"] };',
      'test("dynamic", hidden, () => {});',
    ].join("\n");
    writeFileSync(dynamicFile, dynamicSource);

    const runnerFile = join(dir, "runner.mjs");
    writeFileSync(runnerFile, [
      'import { run } from "node:test";',
      'const cases = [];',
      'for await (const event of run({ files: [process.argv[2]], isolation: "none" })) {',
      '  if (event.type === "test:pass" || event.type === "test:fail") {',
      '    cases.push({ type: event.type, name: event.data.name, tags: event.data.tags ?? [], skip: Boolean(event.data.skip), todo: Boolean(event.data.todo) });',
      '  }',
      '}',
      'process.stdout.write(JSON.stringify(cases));',
    ].join("\n"));

    const { NODE_OPTIONS: _options, NODE_TEST_CONTEXT: _context, ...env } = process.env;
    type ObservedCase = { readonly type: string; readonly name: string; readonly tags: readonly string[]; readonly skip: boolean; readonly todo: boolean };
    const collect = (file: string): readonly ObservedCase[] =>
      JSON.parse(execFileSync(process.execPath, [runnerFile, file], { env, encoding: "utf8", timeout: 10_000 })) as readonly ObservedCase[];
    const observed = { declared: collect(declaredFile), dynamic: collect(dynamicFile) };

    const inherited = observed.declared.find(entry => entry.name === "inherits outer only");
    assert.deepEqual(inherited?.tags, ["demo.outer"]);
    const nestedChild = observed.declared.find(entry => entry.name === "child");
    assert.deepEqual(nestedChild?.tags, ["demo.suite", "demo.child"]);

    const emitted = observed.declared.flatMap(entry => entry.tags);
    const passedTags = new Set(
      observed.declared
        .filter(entry => entry.type === "test:pass" && !entry.skip && !entry.todo)
        .flatMap(entry => entry.tags),
    );
    const declared = taggedFeatures(declaredSource);
    assert.deepEqual(declared, [...new Set(emitted)].sort());
    assert.deepEqual(strayTags(declaredSource, emitted), []);
    assert.ok(declared.includes("demo.skipped"));
    assert.ok(!passedTags.has("demo.skipped"));
    assert.ok(declared.includes("demo.todo"));
    assert.ok(!passedTags.has("demo.todo"));

    const dynamicEmitted = observed.dynamic.flatMap(entry => entry.tags);
    assert.deepEqual(taggedFeatures(dynamicSource), []);
    assert.deepEqual(strayTags(dynamicSource, dynamicEmitted), ["demo.runtime-only"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
