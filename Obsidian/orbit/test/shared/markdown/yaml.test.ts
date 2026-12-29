import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import {
  DEFAULT_YAML_LIMITS,
  KNOWN_OBSIDIAN_DIFFERENCES,
  editYaml,
  parseYamlValue,
  readYaml,
  type YamlValue,
} from "../../../src/shared/markdown/yaml.ts";

interface FixtureEntry {
  id: string;
  category: string;
  yaml: string;
  obsidianOk: boolean;
  obsidianValue: unknown;
}

interface FixtureFile {
  recordedFrom: string;
  recordedAt: string;
  counts: { survey16: number; edge: number; repo: number; total: number };
  cases: FixtureEntry[];
}

const fixture: FixtureFile = JSON.parse(
  readFileSync(new URL("./yaml-obsidian-fixture.json", import.meta.url), "utf8"),
);

const note = (source: string) => "---\n" + source + "\n---\nBody";

function decodeSpecial(val: unknown): unknown {
  if (val === null || val === undefined || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(decodeSpecial);
  const rec = val as Record<string, unknown>;
  if (Object.keys(rec).length === 1 && typeof rec.__yamlSpecial === "string") {
    if (rec.__yamlSpecial === "NaN") return Number.NaN;
    if (rec.__yamlSpecial === "Infinity") return Number.POSITIVE_INFINITY;
    if (rec.__yamlSpecial === "-Infinity") return Number.NEGATIVE_INFINITY;
    if (rec.__yamlSpecial === "-0") return -0;
  }
  const out = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    out[key] = decodeSpecial(rec[key]);
  }
  return out;
}

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === "number" && typeof b === "number" && a === 0 && b === 0) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepSame(item, b[i]));
  }
  const ka = Object.keys(a as Record<string, unknown>);
  const kb = Object.keys(b as Record<string, unknown>);
  if (ka.length !== kb.length) return false;
  return ka.every((k, i) => k === kb[i] && deepSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

describe("Rule 1: parsed property values match Obsidian 1.16.2", () => {
  it("matches all 16 survey cases, 67 edge cases, and 109 repository notes recorded from Obsidian 1.16.2", () => {
    assert.ok(fixture.cases.length >= 190);
    const emptyIds = new Set(["edge:empty-doc", "edge:comment-only-doc"]);
    for (const entry of fixture.cases) {
      const res = readYaml(entry.yaml);
      if (emptyIds.has(entry.id)) {
        assert.equal(res.ok, true, entry.id);
        assert.equal(res.empty, true, entry.id);
        assert.deepEqual(res.keys, [], entry.id);
        continue;
      }
      if (!entry.obsidianOk) {
        assert.equal(res.ok, false, `expected broken/non-mapping for ${entry.id}`);
        continue;
      }
      assert.equal(res.ok, true, `expected ok for ${entry.id}: ${res.ok ? "" : res.error.message.en}`);
      assert.equal(res.empty, false, entry.id);
      const expected = decodeSpecial(entry.obsidianValue);
      assert.equal(
        deepSame(res.values, expected),
        true,
        `value mismatch on ${entry.id}: got ${JSON.stringify(res.values)} expected ${JSON.stringify(expected)}`,
      );
    }
  });

  it("documents every remaining difference from Obsidian 1.16.2 with its reason and verifies its behavior", () => {
    assert.ok(KNOWN_OBSIDIAN_DIFFERENCES.length >= 3);
    const ids = new Set(KNOWN_OBSIDIAN_DIFFERENCES.map((d) => d.id));
    assert.ok(ids.has("inline-sequence-indicator-on-key-line"));
    assert.ok(ids.has("frontmatter-delimiter-trailing-newline-on-keep-chomp"));
    assert.ok(ids.has("synthetic-position-metadata"));
    assert.ok(ids.has("explicit-object-tags"));
    for (const diff of KNOWN_OBSIDIAN_DIFFERENCES) {
      assert.ok(diff.reason.length > 20, diff.id);
      assert.ok(diff.obsidianBehavior.length > 10, diff.id);
      assert.ok(diff.orbitBehavior.length > 10, diff.id);
    }

    const inlineSeq = readYaml("a: -\n");
    assert.equal(inlineSeq.ok, false);
    if (!inlineSeq.ok) {
      assert.equal(inlineSeq.error.code, "syntax");
      assert.equal(inlineSeq.error.line, 1);
    }

    const keepChomp = readYaml("a: |+\n  x\n\n");
    assert.equal(keepChomp.ok, true);
    if (keepChomp.ok) assert.equal(keepChomp.values.a, "x\n\n");

    const normal = readYaml("title: Hello\n");
    assert.equal(normal.ok, true);
    if (normal.ok) assert.equal("position" in normal.values, false);
  });

  it("parses non-mapping YAML values via parseYamlValue with the same YAML 1.2 core schema", () => {
    const scalar = parseYamlValue("2026-12-29");
    assert.equal(scalar.ok, true);
    if (scalar.ok) assert.equal(scalar.value, "2026-12-29");

    const seq = parseYamlValue("- yes\n- 007\n- true\n- null\n");
    assert.equal(seq.ok, true);
    if (seq.ok) assert.deepEqual(seq.value, ["yes", 7, true, null]);

    const empty = parseYamlValue("   # comment\n");
    assert.equal(empty.ok, true);
    if (empty.ok) assert.equal(empty.value, null);
  });

  it("exposes entry spans and 1-based line numbers for every top-level property", () => {
    const src = "# head\nfirst: 1\nsecond:\n  - a\n  - b\n";
    const res = readYaml(src);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.keys, ["first", "second"]);
    assert.equal(res.entries[0]?.line, 2);
    assert.equal(res.entries[0]?.endLine, 2);
    assert.equal(res.entries[1]?.line, 3);
    assert.equal(res.entries[1]?.endLine, 5);
  });

  it("refuses recursive aliases before conversion, including nested cycles but not shadowed anchors", () => {
    for (const input of ["a: &a [*a]", "a: &a {b: *a}", "a: &a {b: &b [*a]}", "a: &x 7\nb: &x [*x]"]) {
      for (const result of [readYaml(input), parseYamlValue(input)]) {
        assert.equal(result.ok, false, input);
        if (!result.ok) assert.equal(result.error.code, "recursive-alias");
      }
    }
    const valid = readYaml("a: &x [ &x 1, *x ]\nz: *x");
    assert.ok(valid.ok);
    assert.deepEqual(valid.values.a, [1, 1]);
    assert.equal(valid.values.z, 1);
  });

  it("refuses aliases and collections as keys at any depth, and tags that would lose a typed value", () => {
    for (const input of ["a: &k old\nb: &k new\n*k : ink", "x: &k name\n*k : age", "[a,b]: one", "m: { [x]: y }"]) {
      const result = readYaml(input);
      assert.ok(!result.ok, input);
      assert.equal(result.error.code, "invalid-key");
    }
    for (const input of ["a: !!timestamp 2026-04-20", "a: !!binary YQ=="]) {
      const result = readYaml(input);
      assert.ok(!result.ok, input);
      assert.equal(result.error.code, "invalid-value");
    }
  });

  it("never prints collection-key warnings to the console when reading notes", () => {
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const res = readYaml("{ a: 5 }: 1\n");
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.error.code, "invalid-key");
      assert.deepEqual(warnings, []);
    } finally {
      console.warn = origWarn;
    }
  });
});

describe("Rule 3: broken properties stay untouched with bilingual line diagnostics", () => {
  const brokenCases: ReadonlyArray<readonly [string, string, string, number]> = [
    ["Chinese colon", "标题：值\n", "chinese-colon", 1],
    ["Chinese colon on line 2", "ok: 1\n作者：张三\n", "chinese-colon", 2],
    ["missing space after colon", "title:value\n", "missing-space-after-colon", 1],
    ["missing space after colon on line 2", "a: 1\nb:c\n", "missing-space-after-colon", 2],
    ["tab indentation in sequence", "tags:\n\t- alpha\n", "tab-indent", 2],
    ["tab indentation at top level", "\ta: 1\n", "tab-indent", 1],
    ["duplicate key", "a: 1\na: 2\n", "duplicate-key", 2],
    ["duplicate key quoted", 'a: 1\n"a": 2\n', "duplicate-key", 2],
    ["duplicate nested key", "outer:\n  x: 1\n  x: 2\n", "duplicate-key", 3],
    ["unquoted colon in value", "title: a: b\n", "nested-mapping", 1],
    ["unclosed double quote", 'a: "hello\n', "unclosed-quote", 1],
    ["unclosed single quote", "a: 'hello\n", "unclosed-quote", 1],
    ["unclosed flow sequence", "tags: [a, b\n", "unclosed-collection", 1],
    ["unclosed flow map", "meta: {a: 1\n", "unclosed-collection", 1],
    ["unresolved alias", "a: *missing\n", "unresolved-alias", 1],
    ["multiple documents", "a: 1\n---\nb: 2\n", "multiple-documents", 2],
    ["scalar instead of mapping", "just plain text\n", "not-a-mapping", 1],
    ["sequence instead of mapping", "- one\n- two\n", "not-a-mapping", 1],
    ["explicit null document", "null\n", "not-a-mapping", 1],
  ];

  for (const [label, input, expectedCode, expectedLine] of brokenCases) {
    it(`reports ${expectedCode} at line ${expectedLine} in English and Chinese for ${label} and leaves it untouched`, () => {
      const read = readYaml(input);
      assert.equal(read.ok, false, label);
      if (read.ok) return;
      assert.equal(read.error.code, expectedCode, `${label}: got ${read.error.code} (${read.error.message.en})`);
      assert.equal(read.error.line, expectedLine, label);
      assert.ok(read.error.message.en.length > 10, label);
      assert.ok(read.error.message.zh.length > 5, label);
      assert.equal(/frontmatter|front matter/i.test(read.error.message.en), false, label);

      if (expectedCode === "multiple-documents") return;
      const edited = editYaml(note(input),  [{ kind: "set", key: "updated", value: "2026-12-29" }]);
      assert.equal(edited.ok, false, label);
      assert.equal(edited.changed, false, label);
      assert.equal(edited.text, note(input), label);

      const removed = editYaml(note(input), [{ kind: "remove", key: "a" }]);
      assert.equal(removed.ok, false, label);
      assert.equal(removed.text, note(input), label);
    });
  }

  it("refuses rename when target property already exists and leaves text untouched", () => {
    const src = note("a: 1\nb: 2\n");
    const res = editYaml(src, [{ kind: "rename", from: "a", to: "b" }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, src);
    if (!res.ok) {
      assert.equal(res.error.code, "rename-conflict");
      assert.ok(res.error.message.en.includes("b"));
      assert.ok(res.error.message.zh.includes("b"));
    }
  });
});

describe("Rule 4: hostile inputs end quickly and respect explicit limits", () => {
  it("exports explicit default limits as part of the public interface", () => {
    assert.ok(DEFAULT_YAML_LIMITS.maxChars > 0);
    assert.ok(DEFAULT_YAML_LIMITS.maxLines >= 2000);
    assert.ok(DEFAULT_YAML_LIMITS.maxDepth >= 16);
    assert.ok(DEFAULT_YAML_LIMITS.maxKeys >= 1000);
    assert.ok(DEFAULT_YAML_LIMITS.maxAliases >= 20);
    assert.ok(DEFAULT_YAML_LIMITS.maxOperations >= 500);
    assert.ok(DEFAULT_YAML_LIMITS.maxValueNodes >= 5000);
  });

  it("stops exponential alias multiplication (billion laughs) quickly", () => {
    const bomb = [
      "a: &a [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]",
      "b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]",
      "c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]",
      "d: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]",
      "e: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]",
      "f: &f [*e, *e, *e, *e, *e, *e, *e, *e, *e, *e]",
    ].join("\n");
    const t0 = performance.now();
    const res = readYaml(bomb);
    const ms = performance.now() - t0;
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.code, "limit-aliases");
    assert.ok(ms < 100, `billion laughs took ${ms.toFixed(1)} ms`);
  });

  it("stops 1,000-level and 5,000-level nested brackets, braces, and indented maps quickly", () => {
    const deepCases = [
      "a: " + "[".repeat(1000) + "1" + "]".repeat(1000),
      "a: " + "[".repeat(5000) + "1" + "]".repeat(5000),
      "a: " + "{k:".repeat(1000) + "1" + "}".repeat(1000),
      Array.from({ length: 1000 }, (_, i) => " ".repeat(i * 2) + "k:").join("\n") + "\n" + " ".repeat(2000) + "leaf: 1",
    ];
    for (const input of deepCases) {
      const t0 = performance.now();
      const res = readYaml(input, { limits: { maxChars: 2_000_000, maxLines: 5000 } });
      const ms = performance.now() - t0;
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.error.code, "limit-depth");
      assert.ok(ms < 100, `deep nesting took ${ms.toFixed(1)} ms`);
    }
  });

  it("prevents prototype pollution from __proto__, constructor, and prototype keys", () => {
    const src = "__proto__:\n  polluted: true\nconstructor:\n  bad: 1\nprototype: x\nok: 42\n";
    const res = readYaml(src);
    assert.equal(res.ok, true);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    if (!res.ok) return;
    assert.equal(Object.getPrototypeOf(res.values), null);
    const nested = res.values["__proto__"];
    assert.ok(nested && typeof nested === "object" && !Array.isArray(nested));
    assert.equal(Object.getPrototypeOf(nested), null);
    assert.equal(res.values.ok, 42);

    const edited = editYaml(note(src), [{ kind: "set", key: "ok", value: 99 }]);
    assert.equal(edited.ok, true);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    if (edited.ok) {
      assert.equal(edited.values.ok, 99);
      assert.ok(edited.text.includes("__proto__:\n  polluted: true\n"));
    }
  });

  it("rejects multi-megabyte values immediately via maxChars", () => {
    const huge = "big: " + "x".repeat(3 * 1024 * 1024) + "\n";
    const t0 = performance.now();
    const res = readYaml(huge);
    const ms = performance.now() - t0;
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.code, "limit-chars");
    assert.ok(ms < 30, `3MB value took ${ms.toFixed(1)} ms`);
  });

  it("rejects YAML exceeding maxLines and allows right at the line limit (carried over from properties-perf)", () => {
    const over = Array.from({ length: 2001 }, (_, i) => `k${i}: v`).join("\n");
    const t0 = performance.now();
    const resOver = editYaml(note(over), [{ kind: "set", key: "updated", value: "2026-12-29" }]);
    const ms = performance.now() - t0;
    assert.equal(resOver.ok, false);
    assert.equal(resOver.text, note(over));
    if (!resOver.ok) assert.equal(resOver.error.code, "limit-lines");
    assert.ok(ms < 50, `2001 lines took ${ms.toFixed(1)} ms`);

    const atLimit = Array.from({ length: 1999 }, (_, i) => `k${i}: v`).join("\n") + "\nupdated: 2026-01-01";
    const resAt = editYaml(note(atLimit), [{ kind: "set", key: "updated", value: "2026-12-29" }]);
    assert.equal(resAt.ok, true);
    if (resAt.ok) assert.equal(resAt.values.updated, "2026-12-29");
  });

  it("handles 40 KB of unclosed quotes and long keys linearly (carried over from properties-perf)", () => {
    const input = [
      `orbit_title: '${"a".repeat(40000)}`,
      `${"k".repeat(2048)}: ${"v".repeat(2048)}`,
      "orbit_status: todo",
    ].join("\n");
    const t0 = performance.now();
    const res = readYaml(input);
    const ms = performance.now() - t0;
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, "unclosed-quote");
      assert.equal(res.error.line, 1);
    }
    assert.ok(ms < 100, `40 KB unclosed quote took ${ms.toFixed(1)} ms`);
  });

  it("checks duplicate keys in O(n) rather than quadratic time when maxKeys is raised", () => {
    const many = Array.from({ length: 6000 }, (_, i) => `k${i}: ${i}`).join("\n");
    const t0 = performance.now();
    const res = readYaml(many, { limits: { maxChars: 1_000_000, maxLines: 10000, maxKeys: 10000 } });
    const ms = performance.now() - t0;
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.keys.length, 6000);
    assert.ok(ms < 500, `6000 keys took ${ms.toFixed(1)} ms`);

    const blocked = readYaml(many, { limits: { maxChars: 1_000_000, maxLines: 10000, maxKeys: 1000 } });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.error.code, "limit-keys");
  });

  it("enforces maxOperations and maxValueNodes on writes", () => {
    const tooManyOps = Array.from({ length: 1001 }, (_, i) => ({ kind: "set" as const, key: `k${i}`, value: i }));
    const opRes = editYaml(note("a: 1\n"), tooManyOps);
    assert.equal(opRes.ok, false);
    if (!opRes.ok) assert.equal(opRes.error.code, "limit-operations");

    let dag: YamlValue = [1];
    for (let i = 0; i < 20; i++) dag = [dag, dag];
    const dagRes = editYaml(note("a: 1\n"), [{ kind: "set", key: "b", value: dag }]);
    assert.equal(dagRes.ok, false);
    if (!dagRes.ok) assert.equal(dagRes.error.code, "limit-value-nodes");
  });

  it("writes dates and lists to a new note through the same verified edit", () => {
    const values = { title: "a: b", empty: null, list: ["one", "no", "---"], flag: true };
    const out = editYaml("Body", Object.entries(values).map(([key, value]) => ({ kind: "set", key, value })));
    assert.ok(out.ok);
    assert.deepEqual({ ...out.values }, values);
    assert.equal(out.text, note('title: "a: b"\nempty:\nlist:\n  - one\n  - no\n  - "---"\nflag: true'));
  });
});
