import { strict as assert } from "node:assert";
import { test } from "node:test";
import { blockKinds, type Sheet } from "../../../src/shared/search/types.ts";
import { freeWords } from "../../../src/shared/search/conditions.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";

type Part = readonly [typeof blockKinds[number], string];
function note(path: string, parts: Part[], tags: string[] = [], properties: Sheet["properties"] = {}, links: string[] = []): Sheet {
  const from: number[] = [], to: number[] = [];
  let text = "";
  for (const [, part] of parts) {
    from.push(text.length);
    text += part;
    to.push(text.trimEnd().length);
  }
  return {
    title: path.split("/").pop()!.slice(0, -3), path, text, tags, properties, links, aliases: properties.aliases ?? [],
    blocks: { from: Uint32Array.from(from), to: Uint32Array.from(to),
      kind: Uint8Array.from(parts, ([k]) => blockKinds.indexOf(k)),
      level: Uint8Array.from(parts, ([k, line]) => k === "heading" ? line.indexOf(" ") : 0) },
  };
}

const sheets = [
  note("Harbor/North.md", [
    ["properties","---\nstatus: Open\nscore: 12\ntags: [water, coast/bay]\naliases: [Cape]\nempty:\n---\n"],
    ["heading","# Green point\n"],
    ["text","River red mud\nBlue shore #tide/low\n\n"],
    ["todo","- [ ] Sample delta\n"],
    ["done","- [x] Sketch bridge\n\n"],
    ["heading","## Spring\n"],
    ["text","Thin ice [[Atlas]]\n"],
  ], ["water","coast/bay","tide/low"], {"status":["Open"],"score":["12"],"tags":["water","coast/bay"],"aliases":["Cape"],"empty":null}, ["Atlas.md"]),
  note("Harbor/South.md", [
    ["properties","---\nstatus: Closed\nscore: 7\naliases: []\nempty: \"\"\n---\n"],
    ["heading","# Brown point\n"],
    ["text","river Blue red\n\n"],
    ["text","Mud banks\n\n"],
    ["done","- [x] sample delta\n"],
    ["todo","- [ ] Sketch dock\n\n"],
    ["heading","## Winter\n"],
    ["text","Low flow #tide\n"],
  ], ["tide"], {"status":["Closed"],"score":["7"],"aliases":[],"empty":[""]}),
  note("Log.md", [
    ["heading","# Green\n"],
    ["text","river\n\n"],
    ["heading","## Second\n"],
    ["text","red and blue\n`#tide`\n"],
    ["code","```\n#water\nriver codeword\n```\n"],
    ["todo","- [ ] ship atlas\n"],
  ]),
  note("Atlas.md", [
    ["properties","---\nstatus: In progress\nscore: 17\nempty: []\n---\n"],
    ["heading","# 北方\n"],
    ["text","红色河流\n蓝色海岸\nthe \"quoted\" text\n#海洋\n"],
  ], ["海洋"], {"status":["In progress"],"score":["17"],"empty":[]}),
  note("Plain.md", [
    ["heading","# Lone heading\n\n"],
    ["text","stone\n"],
  ]),
];

const native: [string, string][] = [
  ["river","LNS"],
  ["river red","LNS"],
  ["red blue","LNS"],
  ["red Green","LN"],
  ["stone OR river","LNPS"],
  ["stone or river",""],
  ["(red OR stone) blue","LNS"],
  ["red OR blue stone","LNS"],
  ["river -blue",""],
  ["-(river OR stone)","A"],
  ["\"blue red\"","S"],
  ["\"the \\\"quoted\\\" text\"","A"],
  ["红色 河流","A"],
  ["北方 海岸","A"],
  ["北方 -蓝色",""],
  ["Harbor",""],
  ["North","N"],
  ["atlas","ALN"],
  ["log.md","L"],
  ["Cape","N"],
  ["file:North","N"],
  ["file:log.md","L"],
  ["file:Harbor",""],
  ["path:bor/Sou","S"],
  ["path:\"Harbor/\"","NS"],
  ["path:log","L"],
  ["-path:Harbor river","L"],
  ["path:(North OR South)","NS"],
  ["content:North",""],
  ["content:atlas","LN"],
  ["content:(red Green)","LN"],
  ["line:(river red)","NS"],
  ["line:(red blue)","LS"],
  ["line:(river -red)","L"],
  ["line:(-river red)","L"],
  ["-line:(river red)","ALP"],
  ["line:(red OR stone)","LNPS"],
  ["line:(-river)","ALNPS"],
  ["block:(river blue)","NS"],
  ["block:(river mud)","N"],
  ["block:(river -red)","L"],
  ["block:(red Green)",""],
  ["section:(river red)","LNS"],
  ["section:(Green blue)","N"],
  ["section:(river Winter)",""],
  ["section:(Sketch -bridge)","S"],
  ["task:delta","NS"],
  ["task:(sample -Sketch)","NS"],
  ["task-todo:Sample","N"],
  ["task-done:sample","S"],
  ["task-todo:(Sketch OR ship)","LS"],
  ["-task-done:Sketch","ALPS"],
  ["task:bridge","N"],
  ["tag:#tide","NS"],
  ["tag:tide","NS"],
  ["tag:#tide/low","N"],
  ["tag:#water","N"],
  ["tag:#coast","N"],
  ["tag:#sea",""],
  ["tag:#海洋","A"],
  ["tag:(#water OR #海洋)",""],
  ["tag:/tide/",""],
  ["tag:#wat",""],
  ["match-case:River","N"],
  ["match-case:(river red)","LS"],
  ["ignore-case:RIVER","LNS"],
  ["match-case:river match-case:Blue","S"],
  ["/r.ver/","LNS"],
  ["/R.ver/","LNS"],
  ["match-case:/R.ver/","N"],
  ["/red\\s+blue/",""],
  ["line:/red.*blue/","L"],
  ["path:/Harbor\\/(North|South)/","NS"],
  ["file:/^Log/","L"],
  ["/River|海岸/","ALNS"],
  ["/^(Blue|river)/","LNS"],
  ["[status]","ANS"],
  ["[Status:open]","N"],
  ["[status:open]","N"],
  ["[status:los]","S"],
  ["[status:In progress]","A"],
  ["[status:\"In progress\"]","A"],
  ["[status:(Open OR Closed)]","NS"],
  ["[status:-Closed]",""],
  ["[status:/^cl/]","S"],
  ["[score:>10]","AN"],
  ["[score:>=12]",""],
  ["[score:<12]","S"],
  ["[score:<=12]",""],
  ["[score:12]","N"],
  ["[empty]","ANS"],
  ["[empty:null]","N"],
  ["[empty:\"\"]",""],
  ["[empty:]","ANS"],
  ["[aliases:null]",""],
  ["[aliases:Cape]","N"],
  ["-[status]","LP"],
  ["[missing:null]",""],
  ["[missing]",""],
  ["[tags:water]","N"],
  ["[tags:coast]","N"],
  ["tag:#tide -task:bridge","S"],
  ["path:Harbor (line:(red Blue) OR tag:#water)","NS"],
  ["match-case:river","LS"],
  ["RIVER","LNS"],
  ["content:Harbor",""],
  ["status:Open",""],
  ["content:Cape","N"],
  ["Green River","LN"],
  ["file:North river","N"],
  ["file:Harbor/North",""],
  ["file:North.md","N"],
  ["path:Harbor/North","N"],
  ["tag:#tide/",""],
  ["tag:#TIDE","NS"],
  ["tag:#tide/LOW","N"],
  ["-tag:#tide","ALP"],
  ["tag:#low",""],
  ["tag:#coast/bay","N"],
  ["tag:coast/bay","N"],
  ["tag:(tide OR water)",""],
  ["tag:#tide OR tag:#water","NS"],
  ["[score:>= 12]",""],
  ["[score:> 10]","AN"],
  ["[score:>7]","AN"],
  ["[score:>11]","AN"],
  ["[score:=12]",""],
  ["[score:!=12]",""],
  ["[status:!=Open]",""],
  ["[status:!Open]",""],
  ["[status:(-Closed)]",""],
  ["[status:Open OR Closed]","NS"],
  ["[status:in gre]","A"],
  ["[status:In res]","A"],
  ["[status:in  progress]","A"],
  ["[status:Closed OR Open]","NS"],
  ["[status:/(osed|pen)$/]","NS"],
  ["[score:null]",""],
  ["[score:1]","AN"],
  ["[empty:NULL]","N"],
  ["[status : Open]","N"],
  ["[status: Open]","N"],
  ["[ status]","ANS"],
  ["[status:open ]","N"],
  ["[empty:/^$/]",""],
  ["[tags:(water coast)]",""],
  ["[status:O*]",""],
  ["[status:O]","ANS"],
  ["/[A-Z]+/","ALNPS"],
  ["/river/i","LNS"],
  ["/River/g","LN"],
  ["block:(river blue) -North","S"],
  ["task:(bridge Sample)",""],
  ["section:(point ice)",""],
  ["section:(Spring ice)","N"],
  ["section:(Green red)","N"],
  ["section:(status green)",""],
  ["section:(river blue)","LNS"],
  ["line:(red -blue)","N"],
  ["path: Harbor","NS"],
  ["match-case: North","N"],
  ["/(^| )red/","LNS"],
  ["/red\\s+mud/","NS"],
  ["/red\\s+blue/",""],
  ["line:(/red/ /blue/)","LS"],
];

test("Obsidian's built-in search and the same questions on five synthetic notes agree", { tags: ["search.operators"] }, () => {
  const different: string[] = [];
  for (const [query, expected] of native) {
    const read = readQuestion(query, false);
    const found = sheets.filter(sheet => read.test(sheet, () => [])).map(sheet => sheet.title[0]).sort().join("");
    if (read.wrong || found !== expected) different.push(query + ": " + (read.wrong?.says.en ?? found) + " instead of " + expected);
  }
  assert.deepEqual(different, []);
});

test("model inputs use only free words from valid queries, just like the isolated matcher", () => {
  const examples = [
    'blue "open water" path:notes', "blue /(/", "blue linked-from:(a b)", "blue [score: /(/ ]",
    "blue -line:(/(/ red)", "blue tag:/(/", "blue ignore-case:linked-from:/invalid/", "blue (",
  ];
  for (const matchCase of [true, false]) {
    for (const query of [...examples, ...native.map(([words]) => "river " + words)]) {
      assert.equal(freeWords(query, matchCase), readQuestion(query, matchCase).free, query);
    }
  }
  assert.equal(freeWords(examples[0]!, false), "blue open water");
  assert.equal(freeWords("blue /(/", false), "");
  assert.equal(freeWords("blue linked-from:(a b)", false), "");
});

test("heading, links and linked-from stay scoped to their own evidence", { tags: ["search.operators"] }, () => {
  const linked = (path: string) => sheets.find(s => s.path === path)?.links ?? [];
  const matches = (words: string) => sheets.filter(s => readQuestion(words, false).test(s, linked)).map(s => s.title);
  assert.deepEqual(matches("heading:Green"), ["North", "Log"]);
  assert.deepEqual(matches("heading:(Green Spring)"), []);
  assert.deepEqual(matches("links:Atlas"), ["North"]);
  assert.deepEqual(matches('linked-from:"Harbor/North.md"'), ["Atlas"]);
  assert.deepEqual(readQuestion('linked-from:"Harbor/North.md"', false).linkedFrom, ["Harbor/North.md"]);
  assert.deepEqual(matches("linked-from:Unknown"), []);
});

test("half-typed input stays open, closed errors point to the problem in both languages", { tags: ["search.operators"] }, () => {
  for (const query of ['"unclosed', "(-river", "river OR", "path:", "[score:>7", "-", "/unclosed", "tag:(", "word\\"]) {
    const wrong = readQuestion(query, false).wrong;
    assert.equal(wrong?.open, true, query);
    assert.ok(wrong.says.en && wrong.says.zh && wrong.at >= 0 && wrong.at <= query.length);
  }
  for (const query of ["/(/", "river)", "()", "[ score: /(/ ]"]) {
    const wrong = readQuestion(query, false).wrong;
    assert.equal(wrong?.open, false, query);
    assert.ok(wrong.says.en && wrong.says.zh);
  }
});

test("a removable condition spans a whole operator, group and negation rather than each word inside", { tags: ["search.operators"] }, () => {
  const query = '  river -line:(red blue) path:"Harbor/"  ';
  const read = readQuestion(query, false);
  assert.deepEqual(read.conditions.map(c => [query.slice(c.from, c.to), c.not]), [["river", false], ["-line:(red blue)", true], ['path:"Harbor/"', false]]);
  assert.ok(read.conditions.every(c => c.says.en && c.says.zh));
  assert.equal(read.names, "");
  assert.equal(readQuestion("  blue river  ", false).names, "blue river");
  assert.equal(readQuestion('"blue river"', false).names, "");
  assert.equal(readQuestion("", false).test(sheets[0]!, () => []) !== null, true);
});

test("random and deeply nested fragments never throw, including while testing a note", () => {
  let n = 2;
  const next = () => n = (Math.imul(1664525, n) + 1013904223) >>> 0;
  const chars = Array.from('abc #:-\\/"OR()[] ^.*+?河😅\r\n');
  for (let i = 0; i < 4000; i++) {
    const words = Array.from({ length: next() % 60 }, () => chars[next() % chars.length]).join("");
    readQuestion(words, false).test(sheets[0]!, () => []);
  }
  for (const prefix of ["-", "(", "line:"]) assert.ok(readQuestion(prefix.repeat(400) + "a", false).wrong);
});

const corpus = [
  "🚆 退款期限（离站前） repeat 退款期限",
  "退款确认，款期不符，期限待核",
  "Café e\u0301 é Éclair ÜBER Straße İ ı",
  "Ref_12车站.A+[i] (e\u0301)\r\n𠀀👨‍👩‍👧‍👦",
  "alpha ALPHA Alpha __proto__ constructor toString",
  "中文 English 123 mixed_id a.b x+y .*+?^$()[]{}|\\",
  "𠀀 CJK-ExtB 福 compat \uFEFF BOM line1\nline2",
  "",
  "repeat mention foo bar FOO baz foo",
];

const needles = [
  "退款期限", "期", "期限（离", "Ref_12车", "REF_12车站.a+[i]",
  "é", "e\u0301", "Éclair", "éclair", "café", "İ", "𠀀", "🚆", "👨‍👩‍👧‍👦",
  "__proto__", "constructor", "ALPHA", "FOO", "a.b", ".*+?^$", "\r\n𠀀", "line1\nline2", "福",
];
test("exact phrases preserve the original UTF-16 offsets across scripts, marks, punctuation and lines", () => {
  for (const text of corpus) {
    const sheet = note("Doc.md", [["text", text]]);
    for (const needle of [...needles, ...".*+?^$()[]{}|\\"]) for (const matchCase of [false, true]) {
      const literal = needle.replace(/[.*+?^${()|[\]\\]/g, "\\$&");
      const expected = new RegExp(literal, matchCase ? "" : "i").exec(text);
      const actual = readQuestion("content:" + JSON.stringify(needle).replaceAll("\\n", "\n").replaceAll("\\r", "\r"), matchCase).test(sheet, () => []);
      assert.deepEqual(actual?.text[0], expected ? { from: expected.index, to: expected.index + expected[0].length } : undefined, needle);
    }
  }
  const text = "🚆A🚆 foo FOO foo e\u0301 E\u0301 é 𠀀👨‍👩‍👧‍👦line1\nline2";
  const sheet = note("Norm.md", [["text", text]]);
  const locate = (needle: string, matchCase: boolean) => readQuestion(needle, matchCase).test(sheet, () => [])?.text[0];
  assert.deepEqual(locate("FOO", false), { from: 6, to: 9 });
  assert.deepEqual(locate("FOO", true), { from: 10, to: 13 });
  assert.deepEqual(locate("E\u0301", true), { from: 21, to: 23 });
  assert.deepEqual(locate("E\u0301", false), { from: 18, to: 20 });
  assert.deepEqual(locate("é", false), { from: 24, to: 25 });
});

test("a Chinese phrase is checked as a whole before a result can take a place in the limit", () => {
  const search = readQuestion("退款期限", false);
  assert.equal(search.test(note("Other.md", [["text", "退款确认，款期不符，期限待核"]]), () => []), null);
  const match = search.test(note("Plan.md", [["text", "🚆 退款期限（离站前）"]]), () => []);
  assert.deepEqual(match?.text, [{ from: 3, to: 7 }]);
});
