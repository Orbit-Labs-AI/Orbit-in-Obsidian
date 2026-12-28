import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  editYaml,
  readYaml,
  type YamlOperation,
  type YamlValue,
} from "../../../src/shared/markdown/yaml.ts";

function makeRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return {
    bool: (p = 0.5) => next() < p,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    shuffle: <T>(items: readonly T[]): T[] => {
      const copy = items.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = copy[i]!;
        copy[i] = copy[j]!;
        copy[j] = tmp;
      }
      return copy;
    },
  };
}

describe("Rule 2: in-place editing touches only its key", () => {
  it("preserves comments, quotes, custom spacing, blank lines, CRLF/mixed EOL, and BOM on untouched keys", () => {
    const src =
      "\uFEFF# header comment\r\n" +
      "\r\n" +
      "mood:   'calm' # since Monday\r\n" +
      "# between\n" +
      "status: todo # by Ann\r\n" +
      "nested:\r\n" +
      "  deep:\r\n" +
      "    - 1\r\n" +
      "    - two\r\n" +
      "\r\n" +
      "note: |+\r\n" +
      "  first line\r\n" +
      "\r\n" +
      "list:\r\n" +
      "- a\r\n" +
      "- b\r\n" +
      "# footer\r\n";

    const res = editYaml(src, [{ kind: "set", key: "status", value: "done" }]);
    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(res.text, src.replace("status: todo # by Ann", "status: done # by Ann"));
    assert.ok(res.text.startsWith("\uFEFF"));
  });

  it("preserves inline comments on single-line value updates regardless of hashes inside quotes (from frontmatter-patch)", () => {
    const described: ReadonlyArray<readonly [string, string]> = [
      ['"See issue #12"', "Done"],
      ["'it''s #1 of 3'  # by Ann", "Done  # by Ann"],
      ['"a \\" #1" # "b" #2', 'Done # "b" #2'],
      ["it's #1 of 3", "Done #1 of 3"],
      ['"two #1\n  lines"', "Done"],
      ["# nothing yet", "Done # nothing yet"],
    ];
    for (const [oldVal, expected] of described) {
      const src = `orbit_kind: document-task\norbit_description: ${oldVal}\n`;
      const res = editYaml(src, [{ kind: "set", key: "orbit_description", value: "Done" }]);
      assert.equal(res.ok, true, oldVal);
      if (res.ok) {
        assert.equal(res.text, `orbit_kind: document-task\norbit_description: ${expected}\n`, oldVal);
        assert.equal(res.values.orbit_description, "Done", oldVal);
      }
    }
    const flowComment = 'orbit_labels: ["bug #12", sync] # mine\n';
    const cleared = editYaml(flowComment, [{ kind: "set", key: "orbit_labels", value: [] }]);
    assert.equal(cleared.ok, true);
    if (cleared.ok) assert.equal(cleared.text, "orbit_labels: [] # mine\n");

    const nulled = editYaml("a: 1 # keep\n", [{ kind: "set", key: "a", value: null }]);
    assert.equal(nulled.ok, true);
    if (nulled.ok) {
      assert.equal(nulled.text, "a: # keep\n");
      assert.equal(nulled.values.a, null);
    }

    const indentedComment = "a: 1\r\n  # keep indented\nb: 2\n";
    const updatedIndented = editYaml(indentedComment, [{ kind: "set", key: "a", value: 2 }]);
    assert.equal(updatedIndented.ok, true);
    if (updatedIndented.ok) {
      assert.equal(updatedIndented.text, "a: 2\r\n  # keep indented\nb: 2\n");
    }

    const tagged = "a: !!str 123 # c\nb: 2\n";
    const untagged = editYaml(tagged, [{ kind: "set", key: "a", value: 456 }]);
    assert.equal(untagged.ok, true);
    if (untagged.ok) {
      assert.equal(untagged.values.a, 456);
      assert.equal(untagged.text, "a: 456 # c\nb: 2\n");
    }

    const deepBlockScalar = "note: |\n" + " ".repeat(160) + "deeply indented text\n";
    const deepRead = readYaml(deepBlockScalar);
    assert.equal(deepRead.ok, true);

    const placed = editYaml("a: 1\nc: 3\n", [{ kind: "set", key: "b", value: 2, before: "c" }]);
    assert.equal(placed.ok, true);
    if (placed.ok) assert.equal(placed.text, "a: 1\nb: 2\nc: 3\n");

    const placedAfter = editYaml("a: 1\nc: 3\n", [{ kind: "set", key: "b", value: 2, after: "a" }]);
    assert.equal(placedAfter.ok, true);
    if (placedAfter.ok) assert.equal(placedAfter.text, "a: 1\nb: 2\nc: 3\n");
  });

  it("reports missing keys and anchors in notFound and rejects both before and after together", () => {
    const missBefore = editYaml("a: 1\n", [{ kind: "set", key: "b", value: 2, before: "nope" }]);
    assert.equal(missBefore.ok, true);
    if (missBefore.ok) {
      assert.deepEqual(missBefore.notFound, [{ kind: "before", key: "nope" }]);
      assert.equal(missBefore.text, "a: 1\nb: 2\n");
    }

    const missRemove = editYaml("a: 1\n", [
      { kind: "remove", key: "ghost" },
      { kind: "rename", from: "phantom", to: "x" },
    ]);
    assert.equal(missRemove.ok, true);
    if (missRemove.ok) {
      assert.equal(missRemove.changed, false);
      assert.deepEqual(missRemove.notFound, [
        { kind: "remove", key: "ghost" },
        { kind: "rename", key: "phantom" },
      ]);
    }

    const bothPlacement = editYaml("a: 1\n", [
      { kind: "set", key: "b", value: 2, before: "a", after: "a" } as unknown as YamlOperation,
    ]);
    assert.equal(bothPlacement.ok, false);
    if (!bothPlacement.ok) assert.equal(bothPlacement.error.code, "invalid-key");
  });

  it("sets into an empty or comment-only properties block cleanly", () => {
    const empty = editYaml("", [{ kind: "set", key: "status", value: "done" }]);
    assert.equal(empty.ok, true);
    if (empty.ok) {
      assert.equal(empty.text, "status: done");
      assert.equal(empty.values.status, "done");
    }

    const withComment = editYaml("# keep me\n", [{ kind: "set", key: "status", value: "done" }]);
    assert.equal(withComment.ok, true);
    if (withComment.ok) {
      assert.equal(withComment.text, "# keep me\nstatus: done\n");
      assert.equal(withComment.values.status, "done");
    }
  });

  it("removes only the targeted key while keeping comments, blank lines, and every other byte", () => {
    const src = "# head\na: 'keep'\n# keep comment\nb:\n  - one\n  - two\n\nc: 3 # keep inline\n";
    const res = editYaml(src, [{ kind: "remove", key: "b" }]);
    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(res.text, "# head\na: 'keep'\n# keep comment\n\nc: 3 # keep inline\n");

    const absent = editYaml(src, [{ kind: "remove", key: "missing" }]);
    assert.equal(absent.ok, true);
    assert.equal(absent.changed, false);
    assert.equal(absent.text, src);
  });

  it("refuses removing a key when the preceding block scalar would absorb an indented comment below it", () => {
    const src = "a: >-\n  x\n  y\nb: 1\n  # odd\nc: 2\n";
    const res = editYaml(src, [{ kind: "remove", key: "b" }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, src);
    if (!res.ok) assert.equal(res.error.code, "comment-unsafe");
  });

  it("renames only the key token and leaves spacing, quotes, multiline value, and comments untouched", () => {
    const src = "created:   '2026-12-01' # original\ntags:\n  - a\n";
    const res = editYaml(src, [{ kind: "rename", from: "created", to: "added" }]);
    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(res.text, "added:   '2026-12-01' # original\ntags:\n  - a\n");

    const quotedKey = editYaml(src, [{ kind: "rename", from: "created", to: "odd: key" }]);
    assert.equal(quotedKey.ok, true);
    if (quotedKey.ok) {
      assert.equal(quotedKey.values["odd: key"], "2026-12-01");
      assert.ok(quotedKey.text.includes("# original\ntags:\n  - a\n"));
    }
  });

  it("reorders top-level entries verbatim while keeping header/footer comments and blank lines inside |+", () => {
    const src =
      "# header\n" +
      "\n" +
      "quote: |+\n" +
      "  one\n" +
      "\n" +
      "\n" +
      "rating:   5 # stars\n" +
      "added: '2026-01-01'\n" +
      "# footer\n";
    const res = editYaml(src, [{ kind: "order", order: ["added", "rating", "quote"] }]);
    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(
      res.text,
      "# header\n" +
        "\n" +
        "added: '2026-01-01'\n" +
        "rating:   5 # stars\n" +
        "quote: |+\n" +
        "  one\n" +
        "\n" +
        "\n" +
        "# footer\n",
    );
    const second = editYaml(res.text, [{ kind: "order", order: ["added", "rating", "quote"] }]);
    assert.equal(second.ok, true);
    assert.equal(second.changed, false);
    assert.equal(second.text, res.text);
  });

  it("refuses reordering that would place an alias before its anchor (from personal document-properties-yaml)", () => {
    const src = "base: &one [x]\ntags: *one\nadded: 2026-01-01\n";
    const res = editYaml(src, [{ kind: "order", order: ["added", "tags", "base"] }]);
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.text, src);
    if (!res.ok) assert.equal(res.error.code, "alias-conflict");
  });

  it("edits flow mappings and commented flow lists in place without reformatting untouched pairs or losing comments", () => {
    const src = '{"mood": "calm",\n  "status": "todo", "count": 3}';
    const updated = editYaml(src, [{ kind: "set", key: "status", value: "done" }]);
    assert.equal(updated.ok, true);
    if (updated.ok) {
      assert.ok(updated.text.includes('"mood": "calm"'));
      assert.ok(updated.text.includes('"count": 3'));
      assert.equal(updated.values.status, "done");
    }

    const added = editYaml(src, [{ kind: "set", key: "owner", value: "alice" }]);
    assert.equal(added.ok, true);
    if (added.ok) {
      assert.ok(added.text.includes('"mood": "calm"'));
      assert.equal(added.values.owner, "alice");
    }

    const removed = editYaml(src, [{ kind: "remove", key: "status" }]);
    assert.equal(removed.ok, true);
    if (removed.ok) {
      assert.ok(removed.text.includes('"mood": "calm"'));
      assert.equal("status" in removed.values, false);
    }

    const flowWithComments = "{a: 1, # one\n b: 2 # two\n}\n";
    const removeKeepComment = editYaml(flowWithComments, [{ kind: "remove", key: "b" }]);
    assert.equal(removeKeepComment.ok, true);
    if (removeKeepComment.ok) {
      assert.ok(removeKeepComment.text.includes("# one"));
      assert.ok(removeKeepComment.text.includes("# two"));
      assert.deepEqual({ ...removeKeepComment.values }, { a: 1 });
    }

    const commentedList = "tags: [\n  a, # first\n  'b' # second\n] # outer\n";
    const appendedList = editYaml(commentedList, [{ kind: "set", key: "tags", value: ["a", "b", "c"] }]);
    assert.equal(appendedList.ok, true);
    if (appendedList.ok) {
      assert.ok(appendedList.text.includes("# first"));
      assert.ok(appendedList.text.includes("# second"));
      assert.ok(appendedList.text.includes("# outer"));
      assert.deepEqual(appendedList.values.tags, ["a", "b", "c"]);
    }

    const renamed = editYaml(src, [{ kind: "rename", from: "mood", to: "feeling" }]);
    assert.equal(renamed.ok, true);
    if (renamed.ok) {
      assert.equal(renamed.values.feeling, "calm");
      assert.equal("mood" in renamed.values, false);
    }

    const emptyFlow = editYaml("{}", [{ kind: "set", key: "a", value: 1 }]);
    assert.equal(emptyFlow.ok, true);
    if (emptyFlow.ok) assert.equal(emptyFlow.values.a, 1);

    const spacedRename = editYaml("old : 'v' # c\n", [{ kind: "rename", from: "old", to: "new" }]);
    assert.equal(spacedRename.ok, true);
    if (spacedRename.ok) assert.equal(spacedRename.text, "new : 'v' # c\n");

    const commentOrder = editYaml("# c\n", [{ kind: "order", order: ["a"] }]);
    assert.equal(commentOrder.ok, true);
    assert.equal(commentOrder.changed, false);
    assert.equal(commentOrder.text, "# c\n");

    const badUndef = editYaml("a: 1\n", [{ kind: "set", key: "b", value: { x: undefined } as unknown as YamlValue }]);
    assert.equal(badUndef.ok, false);
    assert.equal(badUndef.text, "a: 1\n");
    if (!badUndef.ok) assert.equal(badUndef.error.code, "invalid-value");

    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    const badCyc = editYaml("a: 1\n", [{ kind: "set", key: "b", value: cyc as unknown as YamlValue }]);
    assert.equal(badCyc.ok, false);
    assert.equal(badCyc.text, "a: 1\n");
    if (!badCyc.ok) assert.equal(badCyc.error.code, "invalid-value");

    const bomCrlfRemove = editYaml("\uFEFFa: 1\r\nb: 2\r\n", [{ kind: "remove", key: "a" }]);
    assert.equal(bomCrlfRemove.ok, true);
    if (bomCrlfRemove.ok) assert.equal(bomCrlfRemove.text, "\uFEFFb: 2\r\n");

    const bareCr = editYaml("a: 1\rb: 2\r", [{ kind: "set", key: "a", value: 9 }]);
    assert.equal(bareCr.ok, true);
    if (bareCr.ok) assert.equal(bareCr.text, "a: 9\rb: 2\r");
  });

  it("round-trips every tricky scalar, string, array, and nested map value exactly", () => {
    const trickyValues: ReadonlyArray<readonly [string, YamlValue]> = [
      ["str-no", "no"],
      ["str-yes", "yes"],
      ["str-on", "on"],
      ["str-off", "off"],
      ["str-true", "true"],
      ["str-false", "false"],
      ["str-null", "null"],
      ["str-tilde", "~"],
      ["str-date", "2026-12-29"],
      ["str-datetime", "2026-12-29T08:30:00Z"],
      ["str-colon-space", ": "],
      ["str-inline-colon", "a: b"],
      ["str-trailing-colon", "foo:"],
      ["str-leading-zero", "007"],
      ["str-hex", "0x10"],
      ["str-octal", "0o10"],
      ["str-sci", "1e3"],
      ["str-inf", ".inf"],
      ["str-nan", ".nan"],
      ["str-emoji", "🚀"],
      ["str-emoji-zwj", "👨‍👩‍👧"],
      ["str-dashes", "---"],
      ["str-dots", "..."],
      ["str-multiline-dashes", "line1\n---\nline2"],
      ["str-trailing-newlines", "line1\n\n"],
      ["str-single-newline", "\n"],
      ["str-cr", "a\rb"],
      ["str-hash", "#tag"],
      ["str-space-hash", "a # b"],
      ["str-dash-item", "- item"],
      ["str-empty", ""],
      ["str-leading-space", " leading"],
      ["str-trailing-space", "trailing "],
      ["str-quotes", 'has "double" and \'single\''],
      ["str-wikilink", "[[Note|Alias]]"],
      ["val-null", null],
      ["val-true", true],
      ["val-false", false],
      ["val-zero", 0],
      ["val-float", -7.5],
      ["val-int", 42],
      ["val-empty-array", []],
      ["val-array-tricky", ["no", "2026-12-29", ": ", "🚀", "---", "line1\n\n", null, true, 7]],
      ["val-nested-map", { a: "no", b: ["---", ": "], c: { inner: null, flag: false } }],
    ];

    let doc = "keep: 'untouched' # stay\n";
    for (const [key, value] of trickyValues) {
      const res = editYaml(doc, [{ kind: "set", key, value }]);
      assert.equal(res.ok, true, key);
      if (!res.ok) continue;
      const reread = readYaml(res.text);
      assert.equal(reread.ok, true, `reread ${key}`);
      if (reread.ok) {
        assert.deepEqual(
          JSON.stringify(reread.values[key]),
          JSON.stringify(value),
          `round-trip failed for ${key}: wrote ${JSON.stringify(res.text)}`,
        );
      }
      assert.ok(res.text.startsWith("keep: 'untouched' # stay\n"), `untouched line changed on ${key}`);
      doc = res.text;
    }

    const specialKeys = ["odd: key", "---", "true", "123", "进度", "🚀", "a # b"];
    for (const k of specialKeys) {
      const res = editYaml("base: 1\n", [{ kind: "set", key: k, value: "ok" }]);
      assert.equal(res.ok, true, k);
      if (res.ok) {
        const back = readYaml(res.text);
        assert.equal(back.ok, true, k);
        if (back.ok) assert.equal(back.values[k], "ok", k);
      }
    }
  });

  it("satisfies byte-exact preservation and value fidelity across 300 randomized edit trials", () => {
    const rng = makeRng(20261229);
    const ownLines = [
      "mood: calm # since Monday",
      "quote: 'it''s fine'",
      "nested:\n  deep:\n    - 1\n    - two",
      "notes: |\n  first line\n\n  second: line",
      "links:\n- a\n- b",
      '"odd: key": 1',
      "进度: 三成",
      "# a remark on its own line",
    ];
    const editPool: ReadonlyArray<readonly [string, YamlValue]> = [
      ["status", "in-review"],
      ["due", "2026-12-31"],
      ["rank", -7.5],
      ["labels", ["new", "with: colon", "no", "---"]],
      ["archived", true],
      ["note", "two\nlines"],
      ["empty", null],
      ["emoji", "🚀"],
      ["colon", ": "],
    ];

    for (let trial = 0; trial < 300; trial++) {
      const eol = rng.pick(["\n", "\r\n"]);
      const bom = rng.bool(0.25) ? "\uFEFF" : "";
      const trailing = rng.bool(0.8) ? eol : "";
      const pickedOwn = rng.shuffle(ownLines.filter(() => rng.bool(0.5)));
      const initialPairs = [
        "status: todo # keep me",
        "due: 2026-12-01",
        "rank: 3",
        "labels:\n  - old\n  - older",
      ].filter(() => rng.bool(0.6));
      const rawBlocks = rng.shuffle([...pickedOwn, ...initialPairs]);
      if (rawBlocks.length === 0) rawBlocks.push("status: todo");
      const src = bom + rawBlocks.map((b) => b.replace(/\n/g, eol)).join(eol) + trailing;

      const before = readYaml(src);
      assert.equal(before.ok, true, `trial ${trial} seed input invalid`);
      if (!before.ok) continue;

      const ops: YamlOperation[] = [];
      const expected = { ...before.values } as Record<string, YamlValue>;
      const opCount = rng.int(1, 4);
      for (let step = 0; step < opCount; step++) {
        const choice = rng.int(0, 3);
        if (choice === 0 || choice === 1) {
          const [k, v] = rng.pick(editPool);
          ops.push({ kind: "set", key: k, value: v });
          expected[k] = v;
        } else if (choice === 2) {
          const removable = ["due", "rank", "labels"].filter((k) => Object.hasOwn(expected, k));
          if (removable.length) {
            const k = rng.pick(removable);
            ops.push({ kind: "remove", key: k });
            delete expected[k];
          }
        } else {
          if (Object.hasOwn(expected, "due") && !Object.hasOwn(expected, "deadline")) {
            ops.push({ kind: "rename", from: "due", to: "deadline" });
            expected.deadline = expected.due!;
            delete expected.due;
          }
        }
      }

      const res = editYaml(src, ops);
      assert.equal(res.ok, true, `trial ${trial} failed: ${res.ok ? "" : res.error.message.en}`);
      if (!res.ok) continue;

      assert.equal(res.text.startsWith(bom), true, `trial ${trial} BOM lost`);
      const after = readYaml(res.text);
      assert.equal(after.ok, true, `trial ${trial} reread failed`);
      if (!after.ok) continue;

      assert.deepEqual(
        Object.keys(after.values).sort(),
        Object.keys(expected).sort(),
        `trial ${trial} keys mismatch`,
      );
      for (const k of Object.keys(expected)) {
        assert.deepEqual(JSON.stringify(after.values[k]), JSON.stringify(expected[k]), `trial ${trial} value ${k}`);
      }

      for (const line of pickedOwn) {
        const expectedBlock = line.replace(/\n/g, eol);
        assert.ok(res.text.includes(expectedBlock), `trial ${trial} untouched block altered: ${line}`);
      }
    }
  });
});
