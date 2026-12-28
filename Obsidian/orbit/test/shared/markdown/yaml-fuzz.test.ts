import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { editYaml, readYaml, type YamlOperation, type YamlValue } from "../../../src/shared/markdown/yaml.ts";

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
      const out = items.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = out[i]!;
        out[i] = out[j]!;
        out[j] = tmp;
      }
      return out;
    },
  };
}

function canonical(v: YamlValue): string {
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "NaN";
    if (v === Infinity) return "Inf";
    if (v === -Infinity) return "-Inf";
    return Object.is(v, -0) ? "-0" : String(v);
  }
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v !== null && typeof v === "object") {
    return "{" + Object.keys(v).map((k) => JSON.stringify(k) + ":" + canonical(v[k]!)).join(",") + "}";
  }
  return JSON.stringify(v);
}

const VALUE_TEMPLATES: readonly string[] = [
  " 1",
  ' "Hello, world"',
  " 'it''s fine' # inline note",
  " [alpha, 'beta'] # tag list",
  " {x: 1, y: [2]}",
  "",
  "   # only comment",
  ":L- a # item one:L- b # item two",
  ":L  - a:L  # mid list:L  - 'b'",
  ":L  k: v:L  m::L    - 1",
  " |:L  first line:L:L  second line",
  " >-:L  folded one:L  folded two",
  " |+:L  kept line:L",
  " 2026-12-29",
  " plain line one:L  continued line",
  ' "quoted line one:L  quoted line two"',
  " “中文”：内容",
  " null",
  " 007",
  " [[Project Plan|Roadmap]] # link",
];

const SEPARATOR_TEMPLATES: readonly string[] = [
  "",
  "",
  "",
  "# about next property:L",
  ":L",
  ":L# section note:L:L",
];

const REPLACEMENT_VALUES: readonly YamlValue[] = [
  "no",
  "yes",
  "on",
  "2026-12-29",
  ": ",
  "---",
  "...",
  "🚀",
  ["a", "b"],
  ["a", "b", "c"],
  ["b"],
  [],
  {},
  { k: [1, { z: null }] },
  null,
  0,
  7,
  -0.5,
  true,
  false,
  "a\nb",
  "a\n",
  "\n",
  "\n\n",
  "  lead",
  "trail ",
  "#x",
  "x #y",
  "007",
  "1e3",
  "~",
  "",
  "'",
  '"',
  "- a",
  "[x]",
  "a\r\nb",
  "\t",
  "@me",
  "% x",
  "中：文",
  [[]],
  ["", null],
  "\u0085",
  "\ufeffx",
  "<<",
  "=",
  "0b1",
  "1_0",
  "12:30",
];

const KEY_POOL = ["status", "owner", "tags", "My Key", "标签", "due", "notes", "rating"] as const;
const NEW_KEY_POOL = ["priority", "archived", "reviewer", "odd: key", "进度", "zz"] as const;

const JUDGE_SEED_DOCUMENTS: readonly string[] = [
  "status:\n# owner of the note\nowner: Lin\ntags: [x]\n",
  "status:\r\n# owner of the note\r\nowner: Lin\r\ntags: [x]\r\n",
  "{a, b: 1}\n",
  "? a\n: 1\nb: 2\n",
  "b: |+\n  x\n\na: 1",
  "a: 7\n\nb: 1",
  "tags:\n- a # one\n# mid\n- 'b'\nz: 1\n",
  "tags: [a, b] # mine\n",
  "a:\n# about b\nb: 2\n",
  'title: "Hello"\n',
  "tags: [a, b]\n",
  "# about a\na: 1\n\nb: 2\n\n\nc: 3\n",
  "a:   # only comment\n# about next\nb:\n- a\n- b # c\n",
  "a: |+\r\n  x\r\n\r\nb: x\r\n  y\r\n\r\nc: |+\r\n  x\r\n\r\n",
];

function generateRealisticDocument(rng: ReturnType<typeof makeRng>): {
  readonly text: string;
  readonly eol: "\n" | "\r\n";
  readonly bom: string;
} {
  const eol = rng.bool(0.35) ? "\r\n" : "\n";
  const bom = rng.bool(0.15) ? "\uFEFF" : "";
  const count = rng.int(1, 6);
  const keys = rng.shuffle(KEY_POOL).slice(0, count);
  const header = rng.pick(["", "", `# file note${eol}`, `# file note${eol}${eol}`]);
  const parts: string[] = [header];
  for (let i = 0; i < keys.length; i++) {
    if (i > 0) parts.push(rng.pick(SEPARATOR_TEMPLATES).replaceAll(":L", eol));
    parts.push(`${keys[i]}:${rng.pick(VALUE_TEMPLATES).replaceAll(":L", eol)}${eol}`);
  }
  if (rng.bool(0.2)) parts.push(`# footer note${eol}`);
  let text = parts.join("");
  if (rng.bool(0.2) && text.endsWith(eol)) {
    text = text.slice(0, -eol.length);
  }
  return { text: bom + text, eol, bom };
}

function pickRandomOperation(
  rng: ReturnType<typeof makeRng>,
  keys: readonly string[],
  values: Record<string, YamlValue>,
): YamlOperation {
  const roll = rng.int(0, 9);
  if (roll <= 4) {
    const useExisting = keys.length > 0 && rng.bool(0.75);
    const key = useExisting ? rng.pick(keys) : rng.pick(NEW_KEY_POOL);
    let value = rng.pick(REPLACEMENT_VALUES);
    if (useExisting && rng.bool(0.15)) {
      value = values[key]!;
    } else if (useExisting && Array.isArray(values[key]) && rng.bool(0.4)) {
      const cur = values[key] as YamlValue[];
      value = rng.bool(0.5) ? [...cur, rng.pick(["added", "extra", "no", "007"])] : cur.slice(0, Math.max(0, cur.length - 1));
    }
    if (!useExisting && keys.length > 0 && rng.bool(0.35)) {
      const anchor = rng.pick(keys);
      return rng.bool(0.5)
        ? { kind: "set", key, value, before: anchor }
        : { kind: "set", key, value, after: anchor };
    }
    return { kind: "set", key, value };
  }
  if (roll <= 6) {
    const key = keys.length > 0 && rng.bool(0.85) ? rng.pick(keys) : "missing_key";
    return { kind: "remove", key };
  }
  if (roll === 7) {
    const from = keys.length > 0 && rng.bool(0.85) ? rng.pick(keys) : "missing_key";
    const unused = NEW_KEY_POOL.filter((k) => !Object.hasOwn(values, k));
    const to = unused.length > 0 ? rng.pick(unused) : "renamed_key";
    return { kind: "rename", from, to };
  }
  return { kind: "order", order: rng.shuffle(keys) };
}

function applyExpectedOp(
  keys: string[],
  values: Record<string, YamlValue>,
  op: YamlOperation,
): void {
  if (op.kind === "set") {
    if (Object.hasOwn(values, op.key)) {
      values[op.key] = op.value;
    } else {
      if (op.before !== undefined) {
        const idx = keys.indexOf(op.before);
        if (idx === -1) keys.push(op.key);
        else keys.splice(idx, 0, op.key);
      } else if (op.after !== undefined) {
        const idx = keys.indexOf(op.after);
        if (idx === -1) keys.push(op.key);
        else keys.splice(idx + 1, 0, op.key);
      } else {
        keys.push(op.key);
      }
      values[op.key] = op.value;
    }
  } else if (op.kind === "remove") {
    const idx = keys.indexOf(op.key);
    if (idx !== -1) {
      keys.splice(idx, 1);
      delete values[op.key];
    }
  } else if (op.kind === "rename") {
    if (op.from === op.to) return;
    const idx = keys.indexOf(op.from);
    if (idx !== -1 && !Object.hasOwn(values, op.to)) {
      keys[idx] = op.to;
      values[op.to] = values[op.from]!;
      delete values[op.from];
    }
  } else {
    const orderList = op.order as readonly string[];
    const rank = new Map<string, number>();
    for (let i = 0; i < orderList.length; i++) {
      if (!rank.has(orderList[i]!)) rank.set(orderList[i]!, i);
    }
    const next = keys
      .map((k, idx) => ({ k, idx, r: rank.get(k) ?? orderList.length }))
      .sort((a, b) => a.r - b.r || a.idx - b.idx)
      .map((x) => x.k);
    keys.splice(0, keys.length, ...next);
  }
}

describe("Realistic property generator and multi-step edit fuzzing", () => {
  it("applies random sequential and batched set/remove/rename/order chains with zero refusals across 2,500 realistic properties and judge cases", () => {
    const t0 = performance.now();
    const rng = makeRng(2026122901);
    let totalTrials = 0;
    let totalOperations = 0;
    let refusals = 0;

    for (const seedDoc of JUDGE_SEED_DOCUMENTS) {
      for (let rep = 0; rep < 20; rep++) {
        totalTrials++;
        const initial = readYaml(seedDoc);
        assert.equal(initial.ok, true, `judge seed invalid: ${JSON.stringify(seedDoc)}`);
        if (!initial.ok) continue;

        let currentText = seedDoc;
        const seqKeys = [...initial.keys];
        const seqValues: Record<string, YamlValue> = Object.create(null);
        for (const k of seqKeys) seqValues[k] = initial.values[k]!;
        const chain: YamlOperation[] = [];
        const steps = rng.int(2, 5);

        for (let s = 0; s < steps; s++) {
          const op = pickRandomOperation(rng, seqKeys, seqValues);
          chain.push(op);
          totalOperations++;

          const sameSet =
            op.kind === "set" &&
            Object.hasOwn(seqValues, op.key) &&
            canonical(seqValues[op.key]!) === canonical(op.value);

          const res = editYaml(currentText, [op]);
          if (!res.ok) {
            refusals++;
            assert.fail(`Unexpected refusal on judge seed ${JSON.stringify(currentText)} op=${JSON.stringify(op)}: ${res.error.code} ${res.error.message.en}`);
          }
          if (sameSet) {
            assert.equal(res.changed, false, `Same value rewritten on ${JSON.stringify(currentText)}`);
            assert.equal(res.text, currentText);
          }

          applyExpectedOp(seqKeys, seqValues, op);
          const reread = readYaml(res.text);
          assert.equal(reread.ok, true);
          if (reread.ok) {
            assert.deepEqual(reread.keys, seqKeys);
            for (const k of seqKeys) {
              assert.equal(canonical(reread.values[k]!), canonical(seqValues[k]!), `key ${k} mismatch`);
            }
          }

          if (op.kind !== "rename") {
            const twice = editYaml(res.text, [op]);
            assert.equal(twice.ok, true);
            if (twice.ok) {
              assert.equal(twice.changed, false, `Not idempotent for ${JSON.stringify(op)} on ${JSON.stringify(res.text)}`);
              assert.equal(twice.text, res.text);
            }
          }
          currentText = res.text;
        }

        const batched = editYaml(seedDoc, chain);
        assert.equal(batched.ok, true, `Batched chain refused on ${JSON.stringify(seedDoc)}`);
        if (batched.ok) {
          const batchRead = readYaml(batched.text);
          assert.equal(batchRead.ok, true);
          if (batchRead.ok) {
            assert.deepEqual(batchRead.keys, seqKeys);
            for (const k of seqKeys) {
              assert.equal(canonical(batchRead.values[k]!), canonical(seqValues[k]!));
            }
          }
        }
      }
    }

    for (let trial = 0; trial < 2220; trial++) {
      totalTrials++;
      const gen = generateRealisticDocument(rng);
      const initial = readYaml(gen.text);
      assert.equal(initial.ok, true, `generated invalid YAML: ${JSON.stringify(gen.text)}`);
      if (!initial.ok) continue;

      let currentText = gen.text;
      const seqKeys = [...initial.keys];
      const seqValues: Record<string, YamlValue> = Object.create(null);
      for (const k of seqKeys) seqValues[k] = initial.values[k]!;
      const chain: YamlOperation[] = [];
      const steps = rng.int(1, 5);

      for (let s = 0; s < steps; s++) {
        const op = pickRandomOperation(rng, seqKeys, seqValues);
        chain.push(op);
        totalOperations++;

        const sameSet =
          op.kind === "set" &&
          Object.hasOwn(seqValues, op.key) &&
          canonical(seqValues[op.key]!) === canonical(op.value);

        const res = editYaml(currentText, [op]);
        if (!res.ok) {
          refusals++;
          assert.fail(`Refusal on trial ${trial} step ${s}: ${res.error.code} (${res.error.message.en}) on ${JSON.stringify(currentText)} op=${JSON.stringify(op)}`);
        }

        if (sameSet) {
          assert.equal(res.changed, false);
          assert.equal(res.text, currentText);
        }
        assert.equal(res.text.startsWith(gen.bom), true);
        if (gen.eol === "\r\n" && currentText.includes("\r\n")) {
          assert.equal(/[^\r]\n/.test(res.text), false, `Lone LF introduced in CRLF doc: ${JSON.stringify(res.text)}`);
        }

        applyExpectedOp(seqKeys, seqValues, op);
        const reread = readYaml(res.text);
        assert.equal(reread.ok, true);
        if (reread.ok) {
          assert.deepEqual(reread.keys, seqKeys);
          for (const k of seqKeys) {
            assert.equal(canonical(reread.values[k]!), canonical(seqValues[k]!));
          }
        }
        currentText = res.text;
      }

      if (trial % 4 === 0) {
        const batched = editYaml(gen.text, chain);
        assert.equal(batched.ok, true, `Batched chain refused on trial ${trial}`);
        if (batched.ok) {
          const batchRead = readYaml(batched.text);
          assert.equal(batchRead.ok, true);
          if (batchRead.ok) {
            assert.deepEqual(batchRead.keys, seqKeys);
            for (const k of seqKeys) {
              assert.equal(canonical(batchRead.values[k]!), canonical(seqValues[k]!));
            }
          }
        }
      }
    }

    const elapsedMs = performance.now() - t0;
    assert.equal(refusals, 0);
    assert.ok(totalTrials === 2500);
    assert.ok(totalOperations >= 7000);
    assert.ok(elapsedMs < 30000, `Fuzz suite took ${elapsedMs.toFixed(0)} ms (limit 60,000 ms)`);
  });
});
