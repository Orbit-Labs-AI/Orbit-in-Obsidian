import { it } from "node:test";
import { Lexer } from "yaml";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { parse } from "../../../src/shared/markdown/parser.ts";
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
  " [a, # item one:L  b] # tag list",
  " # inline note:L  - a # item one:L  - b # item two",
  " [[Project Plan|Roadmap]] # link",
];

const SEPARATOR_TEMPLATES: readonly string[] = [
  "",
  "",
  "",
  "# about next property:L",
  ":L",
  ":L# section note:L:L",
  "  # odd:L",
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

function comments(text: string) {
  const head = parse(text).properties;
  if (!head) return [];
  const tokens = new Lexer().lex(text.slice(head.body.from, head.body.to));
  const found: string[] = [];
  for (const token of tokens) {
    if (token === "\u001f") tokens.next();
    else if (token.startsWith("#")) found.push(token);
  }
  return found.sort();
}

function observed(text: string) {
  const properties = parse(text).properties;
  const raw = properties ? text.slice(properties.body.from, properties.body.to) : "";
  const read = readYaml(raw.replace(/\r?\n$/, ""));
  assert.ok(read.ok, JSON.stringify(text));
  return read;
}

function checkBody(text: string, bom: string, eol: string, body: string) {
  assert.equal(text.startsWith("\ufeff"), !!bom);
  if (eol === "\r\n") assert.equal(/(^|[^\r])\n/.test(text), false, JSON.stringify(text));
  const head = parse(text).properties;
  if (head) {
    assert.equal(text.slice(head.to), body ? eol + body : "");
    assert.equal(text.slice(head.body.to, head.to), "---");
  } else assert.equal(text, bom + body);
}

function trial(source: string, eol: string, bom: string, body: string, rng: ReturnType<typeof makeRng>) {
  const note = bom + "---" + eol + (source ? source + eol : "") + "---" + (body ? eol + body : "");
  const initial = observed(note);
  const keys = [...initial.keys];
  const values = Object.assign(Object.create(null) as Record<string, YamlValue>, initial.values);
  const chain: YamlOperation[] = [];
  let text = note, attempted = 0;
  const steps = rng.int(2, 5);
  for (let i = 0; i < steps; i++) {
    const op = pickRandomOperation(rng, keys, values);
    attempted++;
    const result = editYaml(text, [op]);
    if (!result.ok) {
      assert.equal(result.text, text);
      assert.equal(result.changed, false);
      assert.ok(["unsupported-entry", "comment-unsafe", "verification-failed", "rename-conflict"].includes(result.error.code),
        JSON.stringify([source, op, result.error]));
      continue;
    }
    chain.push(op);
    const before = observed(text);
    applyExpectedOp(keys, values, op);
    const actual = observed(result.text);
    assert.deepEqual(actual.keys, keys);
    assert.deepEqual(actual.values, values);
    assert.deepEqual(result.values, values);
    checkBody(result.text, bom, text.includes("\r\n") ? "\r\n" : "\n", body);
    assert.equal(result.changed, text !== result.text);
    assert.deepEqual(comments(text), comments(result.text), JSON.stringify([text, op, result.text]));
    if (isDeepStrictEqual(before.values, values) && isDeepStrictEqual(before.keys, keys)) assert.equal(result.text, text);
    if (op.kind !== "rename") {
      const twice = editYaml(result.text, [op]);
      assert.ok(twice.ok);
      assert.equal(twice.text, result.text);
    }
    text = result.text;
  }
  const batch = editYaml(note, chain);
  if (batch.ok) {
    assert.deepEqual(batch.values, values);
    assert.deepEqual(batch.keys, keys);
    checkBody(batch.text, bom, eol, body);
  } else {
    assert.equal(batch.text, note);
    assert.ok(["unsupported-entry", "comment-unsafe", "verification-failed"].includes(batch.error.code));
  }
  return { attempted, accepted: chain.length };
}

it("the two reviewers' property shapes keep the same keys, values, comments and note boundary across random batches", () => {
  const rng = makeRng(2026122901);
  const started = performance.now();
  let attempts = 0, accepted = 0;
  for (const sample of JUDGE_SEED_DOCUMENTS) {
    const eol = sample.includes("\r\n") ? "\r\n" : "\n";
    for (let i = 0; i < 20; i++) trial(sample, eol, "", ["# body", "---", "keep"].join(eol), rng);
  }
  for (let i = 0; i < 2500; i++) {
    const { text, eol, bom } = generateRealisticDocument(rng);
    const body = rng.pick(["", "# Body", ["# Body", "---", "# Rest", ""].join(eol), "正文 🧭" + eol + "---"]);
    const result = trial(i % 25 === 0 ? "" : text.slice(bom.length), eol, bom, body, rng);
    attempts += result.attempted;
    accepted += result.accepted;
  }
  assert.ok(attempts > 7000 && accepted > attempts * 0.6, JSON.stringify({ attempts, accepted }));
  assert.ok(performance.now() - started < 60_000);
});

it("random block and flow list reorders keep exact comments on the matching items and every untouched byte", () => {
  const rng = makeRng(99);
  for (let i = 0; i < 300; i++) {
    const eol = rng.pick(["\n", "\r\n"]);
    const flow = rng.bool();
    const rows = rng.shuffle(["a", "b", "c", "d", "e"]).slice(0, rng.int(2, 5));
    const sorted = rng.shuffle([...rows, "new"]);
    const before = (rng.bool() ? "\ufeff" : "") + ["---", "# note", "", "untouched:   007  # stable", "# for tags"].join(eol);
    const after = ["# next", "owner:  '林' # keep", "", "# footer", "---", "# Body", "---", "End"].join(eol) + (rng.bool() ? eol : "");
    function list(order: string[]) {
      const content = order.map((name, index) => {
        const comma = flow && index + 1 < order.length ? "," : "";
        const token = name === "new" ? name : "'" + name + "'";
        const value = "  " + (flow ? "" : "- ") + token + comma;
        return name === "new" ? value : "  # above " + name + eol + value + " # beside " + name;
      });
      return flow ? ["tags: [", ...content, "] # tail"].join(eol) : ["tags: # group", ...content].join(eol);
    }
    const input = [before, list(rows), after].join(eol);
    const op = { kind: "set" as const, key: "tags", value: sorted };
    const result = editYaml(input, [op]);
    assert.ok(result.ok, result.ok ? input : result.error.message.en);
    assert.equal(result.text, [before, list(sorted), after].join(eol));
    assert.equal(editYaml(input, [op, { ...op, value: rows }]).text, input);
    const loss = editYaml(input, [{ ...op, value: rows.slice(1) }]);
    assert.ok(!loss.ok);
    assert.equal(loss.error.code, "comment-unsafe");
    assert.equal(loss.text, input);
  }
});

it("6,150 review edits: a changed value, name, order or list never takes a neighbor or a comment", () => {
  const set = (key: string, value: YamlValue): YamlOperation => ({ kind: "set", key, value });
  const rename = (from: string, to: string): YamlOperation => ({ kind: "rename", from, to });
  let total = 0, accepted = 0;
  function exercise(source: string, operations: YamlOperation[], keep = "") {
    total++;
    const eol = source.includes("\r\n") ? "\r\n" : "\n";
    const body = ["# Body", "---", "Keep"].join(eol);
    const input = ["---", source, "---", body].join(eol);
    const before = readYaml(source);
    const result = editYaml(input, operations);
    if (!result.ok) {
      assert.equal(result.text, input);
      assert.equal(result.changed, false);
      return;
    }
    accepted++;
    assert.ok(before.ok);
    const keys = [...before.keys], values = Object.assign(Object.create(null) as Record<string, YamlValue>, before.values);
    for (const op of operations) applyExpectedOp(keys, values, op);
    const after = observed(result.text);
    assert.deepEqual(after.keys, keys);
    assert.deepEqual(after.values, values);
    assert.deepEqual(result.values, values);
    assert.equal(result.changed, result.text !== input);
    assert.deepEqual(comments(result.text), comments(input));
    if (isDeepStrictEqual(before.values, values) && isDeepStrictEqual(before.keys, keys)) assert.equal(result.text, input);
    if (keep) assert.ok(result.text.includes(keep), JSON.stringify([input, operations, result.text]));
    checkBody(result.text, "", eol, body);
  }

  const forms = [
    "", "  ", " null", " 0007", " -0.0", " yes", ' "no"', ' "日期：may"', ' "[[Page#Title]]"', ' "hello\\nworld"',
    " { c: 0, d: 4 }", " [a, b]", " []", " |-\n  text", " |+\n  keep\n", " >\n  A\n  B", "\n- a\n- b",
    "\n  - a #M4\n  - b #M5", "\n  k: abc\n  l: [a,b]", " [a, #M6\n  b]", " #M7\n  - a\n  - b", "\n  #M8",
    " &row apple", " &row [1, 2]", " !!str true", " 9.1234567890123456789", " 0o12", " 2026-03-24", " >- #M9\n  name", " [a, b,]",
  ];
  const gaps = ["\n", " \n\n", " #M1\n#M2\n", "\n#M3\n\n", "\n  #M10\n\n", "  #M11  \r\n\r\n"];
  for (const form of forms) for (const gap of gaps) for (const key of ["item", '"it\\u0065m"', "'item'"]) {
    const eol = key.startsWith('"') ? "\r\n" : "\n";
    const marked = key.startsWith("'");
    const tail = 'iTem: "01"  #M90' + eol + "item2: 004 #M91" + (marked ? eol : "");
    const source = ((marked ? "#M0\n" : "") + key + ":" + form + gap).replace(/\r?\n/g, eol) + tail;
    const before = readYaml(source);
    assert.ok(before.ok);
    const operations: YamlOperation[][] = [
      [set("item", "mint")], [set("item", "---\n...\n")], [rename("item", "项")],
      [set("item2", 6), set("item", false)], [{ kind: "set", key: "added", value: 3, after: "item" }],
      [{ kind: "order", order: ["item2", "iTem", "item"] }], [set("item", ["a", "b", "c"])], [{ kind: "remove", key: "item" }],
      [rename("item", "itEm"), { kind: "set", key: "item", value: 1, before: "itEm" }], [set("item", before.values.item!)],
    ];
    for (const ops of operations) {
      const untouched = !ops.some(op => op.kind === "order" || (op.kind === "set" && op.key === "item2"));
      exercise(source, ops, untouched ? tail : "");
    }
  }
  const keys = [
    "1", "01", "0x1", "true", "TRUE", "null", '""', "~", "12:30", "2026-01-02", "!!str 04", "1.0", "1e2", "0o12", "---",
    "...", "--", "?mark", "“a”", "✨", "__proto__", "constructor", "valueOf", "<<", "x", '"x "', "x:more", "X", "é", "é", "'\\n'", "'---'",
  ];
  for (const k of keys) for (const p of ["x", "1", "null", "true", "10", "---", "__proto__"]) {
    const source = k + ": stone\n" + p + ": wood\nz: 2";
    exercise(source, [set("z", 9)]);
    exercise(source, [rename("z", "zz"), set("z", 0)]);
    exercise(source, [{ kind: "order", order: ["z"] }]);
  }
  const values = [
    "---", "...", "\n---\n", "text\n---\nnext", "\r---\r", "dash\u2028---\u2028", "\ufeff---", "\n", "\n\n",
    -0, 0, -1.3e-9, "\u0000", "\ud800", "[[path]]", "x\u0085x", { sub: ["---"] }, ["a\nb", "---"],
  ];
  for (const v of values) for (const source of ["k: 0\np: yes", "{k: 0, p: yes}", "k: abc\n", 'k: "\\n"\np: yes']) {
    exercise(source, [set("k", v)]);
  }
  for (const tags of [["a", "b"], ["a", "b", "c"], ["a", "b", "a", "c"]]) {
    const source = "tags:\n" + tags.map((v, i) => "  - " + v + " #M" + i).join("\n") + "\nz: 9";
    exercise(source, [set("tags", tags.toReversed())]);
    exercise(source, [set("tags", tags.toReversed()), set("tags", tags)]);
  }
  assert.equal(total, 6150);
  assert.ok(accepted > total / 2, String(accepted));
});
