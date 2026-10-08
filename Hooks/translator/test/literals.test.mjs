import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULTS, canReuseTranslation, protectLiterals, translateOutput, translatePrompt,
} from "../shared/core.mjs";
import {
  LITERAL_RULES_VERSION, needsTranslation, proseText, splitLiterals,
} from "../shared/literals.mjs";

// All translations are deterministic local completions. No config, history,
// credential files, host processes, or network services are needed by this file.
const config = Object.freeze({ ...DEFAULTS, enabled: true, outputEnabled: true, cacheEnabled: false });
const answer = (text) => ({ stopReason: "stop", content: [{ type: "text", text }] });
const messageText = (context) => context.messages[0].content[0].text;
const markersIn = (text) => [...text.matchAll(/__PT_[a-f\d]{32}_\d+__/gu)].map(([token]) => token);
const prose = (zh, en) => ({ zh, en, literal: false });
const literal = (text) => ({ zh: text, en: text, literal: true });
const fixtureText = (parts, language) => parts.map((part) => part[language]).join("");

// Adjacent literal spans may be split differently without changing protection.
// Compare their coverage, not an incidental choice of segment granularity.
function coalesce(parts) {
  const result = [];
  for (const part of parts) {
    const previous = result.at(-1);
    if (previous?.literal === part.literal) previous.text += part.text;
    else result.push({ ...part });
  }
  return result;
}

function assertPartitionAndRoundTrip(parts, language) {
  const original = fixtureText(parts, language);
  const expected = parts.map((part) => ({ text: part[language], literal: part.literal }));
  const segments = splitLiterals(original);
  let offset = 0;
  for (const segment of segments) {
    assert.equal(typeof segment.literal, "boolean");
    assert.equal(typeof segment.text, "string");
    assert.ok(segment.text.length > 0, "Segments must not be empty");
    assert.equal(segment.text, original.slice(offset, offset + segment.text.length),
      "Segments must cover the source in order, without overlaps or omissions");
    offset += segment.text.length;
  }
  assert.equal(offset, original.length);
  assert.equal(segments.map((part) => part.text).join(""), original);
  assert.deepEqual(coalesce(segments), coalesce(expected), `${language}: literal/prose boundaries`);
  assert.equal(proseText(original), segments.filter((part) => !part.literal).map((part) => part.text).join(" "));

  const protectedText = protectLiterals(original);
  const protectedValues = segments.filter((part) => part.literal).map((part) => part.text);
  assert.deepEqual(protectedText.state.literals.map(({ value }) => value), protectedValues);
  const tokens = protectedText.state.literals.map(({ token }) => token);
  assert.equal(new Set(tokens).size, tokens.length, "Each occurrence needs its own marker");
  assert.deepEqual(markersIn(protectedText.text), tokens, "Markers must not be nested");
  let index = 0;
  assert.equal(protectedText.text, segments.map((part) => part.literal ? tokens[index++] : part.text).join(""));
  assert.equal(protectedText.restore(protectedText.text), original, "Restoration must preserve every original byte");
}

// Replace only fixture prose that is still visible to the stub translator.
// A scanner that hides a label or exposes a literal cannot pass the final exact
// comparison merely because the stub happens to echo its input.
function translateFixtureProse(text, parts, from, to) {
  const replacements = new Map(parts.filter((part) => !part.literal && part[from] !== part[to])
    .map((part) => [part[from], part[to]]));
  if (!replacements.size) return text;
  const escaped = [...replacements.keys()].sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  return text.replace(new RegExp(escaped.join("|"), "gu"), (value) => replacements.get(value));
}

const inlineLiterals = [
  ["Chinese basename", "中文说明.md"],
  ["multiple filename extensions", "数据备份.tar.gz"],
  ["supplementary Han filename", "\u{20000}说明.ts"],
  ["decomposed Unicode filename", "配置-e\u0301.json"],
  ["Chinese dotfile", ".中文配置"],
  ["filename with line and column", "组件.ts:12:3"],
  ["bare relative path", "资料/年度报告.md"],
  ["explicit extensionless relative path", "./资料/归档"],
  ["parent relative path", "../资料/子目录/说明.md"],
  ["home relative path", "~/项目/资料.md"],
  ["POSIX absolute path", "/工作区/中文/说明.md"],
  ["POSIX extensionless path", "/资料/归档"],
  ["Windows drive path", String.raw`C:\工作区\中文\说明.md`],
  ["Windows relative path", String.raw`.\资料\说明.md`],
  ["Windows parent path", String.raw`..\中文\配置.json`],
  ["Windows forward-slash drive path", "d:/工作区/说明.txt"],
  ["UNC path", String.raw`\\服务器\共享\文档.md`],
  ["file mention", "@src/组件.ts"],
  ["inline code", '`const 名称 = "中文";`'],
  ["double backticks with embedded backticks", "``render(`中文`)``"],
  ["multiline inline code with CRLF", "`第一行\r\n第二行`"],
  ["URL with balanced parentheses", "https://example.test/文档_(草稿)"],
  ["URL with nested parentheses and query", "https://example.test/文档_(版本(二))?q=(草稿)#片段"],
  ["URL query and fragment", "https://example.test/搜索?q=中文&lang=zh#说明"],
  ["URL with an IPv6 host", "http://[::1]:8080/中文"],
  ["www URL", "www.example.test/中文"],
  ["email address", "作者@example.test"],
  ["double-quoted path with spaces", '"./资料/年度 报告.md"'],
  ["quoted basename with spaces", '"中文 文件.md"'],
  ["single-quoted Windows path with spaces", String.raw`'C:\共享文件\中文 报告.md'`],
  ["quoted UNC path with spaces", String.raw`"\\服务器\共享文件\中文 报告.md"`],
  ["curly double-quoted path with spaces", "“/共享/中文 报告.md”"],
  ["curly single-quoted path with spaces", "‘../资料/中文 说明.md’"],
  ["quoted path with escaped quotes", String.raw`"./资料/年度 \"修订\" 报告.md"`],
  ["quoted option assignment", '--title="中文 标题"'],
  ["quoted environment assignment", "LABEL='中文 文本'"],
  ["quoted path assignment", 'OUTPUT="./资料/中文 报告.md"'],
  ["unquoted path assignment", "output=./资料/报告.md"],
  ["unquoted environment assignment", "LABEL=中文"],
  ["unquoted option assignment", "--title=中文"],
  ["inline dollar math", String.raw`$\text{中文}+x$`],
  ["parenthesized TeX math", String.raw`\(\text{中文}+x\)`],
  ["bracketed TeX math", String.raw`\[\text{中文}+x\]`],
  ["JSON object with nested paths and code", '{"路径":"./资料/报告.md","nested":{"items":["中文",{"code":"`中文`"}]}}'],
  ["JSON array", '["中文", {"路径": "目录/说明.md"}, ["值", 1, true, null]]'],
  ["JSON strings with escapes and bracket characters", String.raw`{"quote":"他说：\"你好\"","path":"C:\\中文\\文件.txt","closing":"]}"}`],
  ["JSON replacement metacharacters", '{"中文":"$& $$ $\u0060 $\u0027 __PT_00000000000000000000000000000000_0__"}'],
  ["wikilink with heading", "[[中文目录/说明#中文标题]]"],
  ["wikilink with alias", "[[中文目录/说明|中文别名]]"],
  ["HTML comment", "<!-- 中文 [说明](./资料.md) -->"],
  ["HTML code element", '<code data-path="./中文.md">中文 <b>值</b> &amp;</code>'],
  ["HTML pre element", '<pre class="语言">中文\n  ./资料.md\n</pre>'],
  ["HTML script element", '<script>const 名称 = "中文";</script>'],
  ["HTML style element", '<style>.中文::after { content: "说明"; }</style>'],
];

const fixtures = inlineLiterals.map(([name, value]) => ({ name, parts: [
  prose("请检查 ", "Please inspect "), literal(value), prose(" 并解释。", " and explain."),
] }));
fixtures.push(
  { name: "repeated filenames beside an opaque nested object", parts: [
    prose("请比较 ", "Compare "), literal("中文说明.md"), prose(" 和 ", " and "), literal("中文说明.md"),
    prose("，并保留 ", "; retain "), literal('{"副本":["中文说明.md"]}'), prose("。", "."),
  ] },
  { name: "adjacent Chinese URL punctuation", parts: [
    prose("请访问：", "See: "), literal("https://example.test/中文_(草稿)"),
    prose("，然后解释。", ", then explain."),
  ] },
  { name: "parentheses outside a balanced URL", parts: [
    prose("请查看（", "See ("), literal("https://example.test/中文_(草稿)"),
    prose("），然后解释。", "), then explain."),
  ] },
  { name: "adjacent Chinese filename punctuation", parts: [
    prose("请检查：", "Inspect: "), literal("中文说明.md"), prose("；不要改名。", "; do not rename it."),
  ] },
  { name: "Markdown link destination, not its label", parts: [
    prose("请阅读 [说明]", "Read [Guide]"), literal("(./文档/中文说明.md)"), prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown image destination, not its label", parts: [
    prose("请查看 ![截图]", "Inspect ![Screenshot]"), literal("(./图片/截图.png)"), prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown destination with spaces and a title", parts: [
    prose("请阅读 [说明]", "Read [Guide]"), literal('(资料/年度 报告.md "中文标题")'), prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown angle destination with spaces and a title", parts: [
    prose("请阅读 [说明]", "Read [Guide]"), literal('(<./资料/年度 报告.md> "中文标题")'), prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown image destination with spaces and a title", parts: [
    prose("请查看 ![中文截图]", "Inspect ![Chinese screenshot]"), literal("(图片/中文 截图.png '中文标题')"),
    prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown destination with balanced parentheses", parts: [
    prose("请阅读 [说明]", "Read [Guide]"), literal('(https://example.test/资料_(草稿) "中文 (提示)")'),
    prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown destination with escaped parentheses", parts: [
    prose("请阅读 [说明]", "Read [Guide]"), literal(String.raw`(./资料/说明\(终稿\).md '中文标题')`),
    prose(" 后解释。", " and explain."),
  ] },
  { name: "Markdown reference identifiers and definitions", parts: [
    prose("请阅读 [说明]", "Read [Guide]"), literal("[手册]"), prose("。\n\n", ".\n\n"),
    literal('[手册]: ./资料/说明.md "中文标题"'),
  ] },
  { name: "Markdown shortcut and collapsed references", parts: [
    prose("请阅读 ", "Read "), literal("[手册]"), prose(" 和 ", " and "), literal("[手册][]"),
    prose("。\n\n", ".\n\n"), literal('[手册]: <./资料/中文 说明.md> "中文标题"'),
  ] },
  { name: "Markdown reference matching is case-insensitive", parts: [
    prose("请阅读 ", "Read "), literal("[guide]"), prose("。\n\n", ".\n\n"),
    literal('[GUIDE]: ./资料/说明.md "中文标题"'),
  ] },
  { name: "footnote identifiers remain literal but footnote bodies are prose", parts: [
    prose("说明", "Explanation"), literal("[^备注]"), prose("。\n\n", ".\n\n"), literal("[^备注]"),
    prose(": 请先阅读 ", ": First read "), literal("中文说明.md"), prose("，然后继续。", ", then continue."),
  ] },
  { name: "wikilink image embed", parts: [
    prose("请查看 !", "Inspect !"), literal("[[中文图片.png]]"), prose(" 后解释。", " and explain."),
  ] },
  { name: "HTML attributes versus visible body", parts: [
    prose("请阅读 ", "Read "), literal('<a href="./资料/年度 报告.md" title="中文提示">'),
    prose("查看说明", "View the guide"), literal("</a>"), prose(" 后解释。", " and explain."),
  ] },
  { name: "HTML quoted angle bracket attribute", parts: [
    literal('<span data-label="中文 > 值" title=\'说明\'>'), prose("请先检查。", "Please inspect first."), literal("</span>"),
  ] },
  { name: "HTML image attributes", parts: [
    prose("请查看 ", "Inspect "), literal('<img src="图片/中文 截图.png" alt="中文替代文字">'),
    prose(" 后解释。", " and explain."),
  ] },
  { name: "nested JSON with CRLF and indentation", parts: [
    prose("请检查：\r\n", "Inspect:\r\n"), literal('{\r\n  "说明": "中文",\r\n  "列表": ["./资料.md", {"值": 1}]\r\n}'),
    prose("\r\n然后解释。", "\r\nThen explain."),
  ] },
  { name: "display math", parts: [
    prose("请解释：\n", "Explain:\n"), literal("$$\n\\text{中文} = x + y\n$$"), prose("\n不要改公式。", "\nDo not change the formula."),
  ] },
  { name: "backtick fence containing nested literal syntax", parts: [
    prose("请检查：\n", "Inspect:\n"), literal('```js\nconst 中文 = "./资料.md"; // https://example.test/中文\n```'),
    prose("\n然后解释。", "\nThen explain."),
  ] },
  { name: "tilde fence with a longer closer", parts: [
    prose("请检查：\n", "Inspect:\n"), literal("~~~~text\n中文 `./资料.md`\n~~~~~"), prose("\n然后解释。", "\nThen explain."),
  ] },
  { name: "long backtick fence with a shorter embedded fence", parts: [
    prose("请检查：\n", "Inspect:\n"), literal("````markdown\n```js\n中文\n```\n````"), prose("\n然后解释。", "\nThen explain."),
  ] },
  { name: "blockquote fence", parts: [
    prose("请检查：\n", "Inspect:\n"), literal("> ```js\n> const 路径 = '中文';\n> ```"), prose("\n然后解释。", "\nThen explain."),
  ] },
  { name: "closed CRLF fence", parts: [
    prose("请检查：\r\n", "Inspect:\r\n"), literal("  ```ts\r\nconst 路径 = '中文';\r\n  ```"),
  ] },
  { name: "unclosed CRLF fence retains the trailing newline", parts: [
    prose("请检查：\r\n", "Inspect:\r\n"), literal("```js\r\nconst 路径 = '中文';\r\n"),
  ] },
  { name: "unclosed tilde fence", parts: [
    prose("请检查：\n", "Inspect:\n"), literal("~~~text\n保留路径 ./中文.txt"),
  ] },
  { name: "unclosed HTML code block", parts: [
    prose("请检查：\n", "Inspect:\n"), literal('<code class="中文">保留中文\n./中文.md'),
  ] },
  { name: "indented code at a paragraph boundary", parts: [
    prose("请检查：\n\n", "Inspect:\n\n"), literal('    const 标题 = "中文";\n    run("./资料.md");'),
    prose("\n\n然后解释。", "\n\nThen explain."),
  ] },
);

const plainFixtures = [
  ["double-quoted instruction", '"请检查并解释"', '"Please inspect and explain"'],
  ["single-quoted instruction", "'不要修改原文'", "'Do not change the original text'"],
  ["curly-quoted instruction", "“请检查并解释”", "“Please inspect and explain”"],
  ["curly single-quoted instruction", "‘不要改写原意’", "‘Do not change the meaning’"],
  ["parenthesized instruction", "请检查（然后解释原因）", "Please inspect (then explain why)"],
  ["ASCII parenthesized instruction", "请检查 (先阅读，再解释)", "Please inspect (read first, then explain)"],
  ["unresolved bracketed prose", "[请先检查]", "[Please inspect first]"],
  ["braced prose, not JSON", "{请先检查}", "{Please inspect first}"],
  ["invalid JSON remains prose", '["请检查", 然后解释]', '["Please inspect", then explain]'],
  ["currency is not math", "请使用 $5 预算并解释。", "Use a $5 budget and explain."],
  ["escaped dollar sign is not math", String.raw`请保留 \$ 标签并解释`, String.raw`Keep the \$ label and explain`],
  ["ordinary indented continuation", "请检查\n    然后解释。", "Please inspect\n    Then explain."],
].map(([name, zh, en]) => ({ name, parts: [prose(zh, en)] }));

test("literal rules expose a nonempty cache-version identifier", () => {
  assert.equal(typeof LITERAL_RULES_VERSION, "string");
  assert.ok(LITERAL_RULES_VERSION.trim());
});

test("empty input has no artificial segments or protected markers", () => {
  assert.deepEqual(splitLiterals(""), []);
  assert.equal(proseText(""), "");
  assert.equal(needsTranslation(""), false);
  assert.equal(needsTranslation("", { output: true }), false);
  const protectedText = protectLiterals("");
  assert.equal(protectedText.text, "");
  assert.equal(protectedText.restore(""), "");
});

for (const { name, parts } of [...fixtures, ...plainFixtures]) {
  test(`partition, exact restoration, and language gates: ${name}`, () => {
    for (const language of ["zh", "en"]) {
      assertPartitionAndRoundTrip(parts, language);
      const text = fixtureText(parts, language);
      assert.equal(needsTranslation(text), language === "zh", "Input gates must inspect prose only");
      assert.equal(needsTranslation(text, { output: true }), language === "en", "Output gates must inspect prose only");
    }
  });

  test(`stubbed translation restores exact literals in both directions: ${name}`, async () => {
    for (const [from, to, translate] of [["zh", "en", translatePrompt], ["en", "zh", translateOutput]]) {
      let calls = 0;
      const result = await translate(fixtureText(parts, from), {
        config,
        complete: (context) => {
          calls++;
          assert.equal(context.messages.length, 1);
          assert.equal(context.tools, undefined);
          return answer(translateFixtureProse(messageText(context), parts, from, to));
        },
      });
      assert.equal(calls, 1, `${from}: prose must trigger exactly one local completion`);
      assert.equal(result.status, "translated", result.error);
      assert.equal(result.text, fixtureText(parts, to), `${from}: prose changes, literal bytes do not`);
    }
  });
}

const literalOnlyCases = [
  ...inlineLiterals,
  ["fenced code", "```ts\r\nconst 标题 = '中文';\r\n```"],
  ["unclosed fence", "~~~text\n中文\n"],
  ["Markdown reference definition", '[手册]: <./中文 说明.md> "中文标题"'],
];
for (const [name, value] of literalOnlyCases) {
  test(`literal Han bypasses input but not English output: ${name}`, async () => {
    let starts = 0, calls = 0;
    const options = {
      config,
      onStart: () => { starts++; },
      complete: (context) => { calls++; return answer(messageText(context).replace("Read:\n", "请阅读：\n")); },
    };
    for (const text of [value, `Read:\n${value}`]) {
      assert.equal(needsTranslation(text), false);
      assert.deepEqual(await translatePrompt(text, options), { status: "skipped", text });
    }
    assert.equal(needsTranslation(value, { output: true }), false, "Latin code is not English prose either");
    assert.deepEqual(await translateOutput(value, options), { status: "skipped", text: value });
    assert.equal(starts, 0, "Bypasses must not start trace/model work");
    assert.equal(calls, 0);

    const result = await translateOutput(`Read:\n${value}`, options);
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, `请阅读：\n${value}`);
    assert.equal(starts, 1);
    assert.equal(calls, 1);
  });
}

for (const [name, text] of [
  ["mixed Chinese and English", "已经完成 API checks。"],
  ["one prose Han character", "English with one 中 and 中文说明.md"],
  ["supplementary prose Han", "Han extension: \u{20000} and `English code`"],
  ["visible HTML body", 'Read <span title="中文属性">中文正文</span> now.'],
  ["Markdown link label", "Read [中文标签](./资料/说明.md) now."],
  ["Markdown reference label", "Read [说明][手册].\n\n[手册]: ./资料/说明.md"],
  ["footnote body", "Explanation[^备注].\n\n[^备注]: 中文注释 with API terms."],
  ["ordinary quoted prose", 'Keep "不要改写原意" and explain.'],
]) {
  test(`Chinese prose skips output translation unchanged: ${name}`, async () => {
    let calls = 0, starts = 0;
    assert.equal(needsTranslation(text, { output: true }), false, text);
    const result = await translateOutput(text, {
      config,
      onStart: () => { starts++; },
      complete: () => { calls++; return answer("不应调用。"); },
    });
    assert.deepEqual(result, { status: "skipped", text });
    assert.equal(calls, 0);
    assert.equal(starts, 0);
  });
}

const mutationSources = {
  input: "请检查 中文说明.md 和 ./资料/备份.json。",
  output: "Inspect 中文说明.md and ./资料/备份.json.",
};
const markerPrefix = (token) => token.replace(/\d+__$/u, "");
const mutations = [
  ["missing marker", ([, second]) => second],
  ["all markers omitted", () => "manual.md"],
  ["duplicated marker", ([first, second]) => `${first} ${second} ${first}`],
  ["one marker substituted for another", ([first]) => `${first} ${first}`],
  ["literal renamed instead of a marker", ([, second]) => `manual.md ${second}`],
  ["marker prefix changed", ([first, second]) => `${first.replace("__PT_", "__BROKEN_")} ${second}`],
  ["marker case changed", ([first, second]) => `${first.toLowerCase()} ${second}`],
  ["marker truncated", ([first, second]) => `${first.slice(0, -1)} ${second}`],
  ["marker index changed", ([first, second]) => `${first.replace(/_\d+__$/u, "_99999__")} ${second}`],
  ["zero-width character inserted", ([first, second]) => `${first.slice(0, 6)}\u200b${first.slice(6)} ${second}`],
  ["newline inserted", ([first, second]) => `${first.slice(0, 8)}\n${first.slice(8)} ${second}`],
  ["Markdown-escaped marker", ([first, second]) => `${first.replaceAll("_", "\\_")} ${second}`],
  ["URL-encoded marker", ([first, second]) => `${first.replaceAll("_", "%5F")} ${second}`],
  ["foreign request marker", ([first, second]) => {
    const foreign = first.replace(/^(__PT_)([a-f\d])/u, (_, prefix, digit) => prefix + (digit === "a" ? "b" : "a"));
    return `${foreign} ${second}`;
  }],
  ["extra fabricated marker", ([first, second]) => `${first} ${second} ${markerPrefix(first)}99999__`],
  ["unrecognized marker fragment", ([first, second]) => `${first} ${second} ${markerPrefix(first)}broken__`],
];

for (const [direction, translate] of [["input", translatePrompt], ["output", translateOutput]]) {
  for (const [name, mutate] of mutations) {
    test(`${direction} rejects literal mutation: ${name}`, async () => {
      let calls = 0;
      const result = await translate(mutationSources[direction], {
        config,
        complete: (context) => {
          calls++;
          const markers = markersIn(messageText(context));
          assert.equal(markers.length, 2);
          const changed = mutate(markers);
          return answer(direction === "input" ? `Please inspect ${changed}.` : `请检查 ${changed}。`);
        },
      });
      assert.equal(calls, 1);
      assert.equal(result.status, "failed");
      assert.equal(Object.hasOwn(result, "text"), false, "A corrupted translation must not be submit-able");
      assert.match(result.error, /protected literal|translation marker/iu);
    });
  }

  test(`${direction} rejects duplicate markers for identical literal values`, async () => {
    const original = direction === "input" ? "请比较 中文说明.md 和 中文说明.md" : "Compare 中文说明.md and 中文说明.md";
    const result = await translate(original, {
      config,
      complete: (context) => {
        const markers = markersIn(messageText(context));
        assert.equal(markers.length, 2);
        assert.notEqual(markers[0], markers[1]);
        return answer(direction === "input" ? `Compare ${markers[0]} and ${markers[0]}.` : `比较 ${markers[0]} 和 ${markers[0]}。`);
      },
    });
    assert.equal(result.status, "failed");
    assert.equal(Object.hasOwn(result, "text"), false);
    assert.match(result.error, /protected literal/iu);
  });
}

test("input rejects reordered literal markers", async () => {
  const result = await translatePrompt(mutationSources.input, {
    config,
    complete: (context) => {
      const [first, second] = markersIn(messageText(context));
      return answer(`Inspect ${second} and ${first}.`);
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(Object.hasOwn(result, "text"), false);
  assert.match(result.error, /protected literal/iu);
});

test("output may reorder markers for natural Chinese word order without changing either literal", async () => {
  const result = await translateOutput(mutationSources.output, {
    config,
    complete: (context) => {
      const [first, second] = markersIn(messageText(context));
      return answer(`先检查 ${second}，再检查 ${first}。`);
    },
  });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, "先检查 ./资料/备份.json，再检查 中文说明.md。");
});

test("restored Han literals alone cannot satisfy the output Chinese-prose requirement", async () => {
  const result = await translateOutput(mutationSources.output, {
    config, complete: (context) => answer(messageText(context)),
  });
  assert.equal(result.status, "failed");
  assert.equal(Object.hasOwn(result, "text"), false);
  assert.match(result.error, /no Chinese prose/iu);
});

const cacheOriginal = "请阅读 中文说明.md 并检查 ./资料/设置.json。";
const cacheCorrect = "Read 中文说明.md and inspect ./资料/设置.json.";
const cacheLegacy = "Read manual.md and inspect ./documents/settings.json.";

test("cache validation accepts retained Chinese literals, not legacy translated filenames or paths", () => {
  assert.equal(canReuseTranslation(cacheOriginal, cacheCorrect), true);
  assert.equal(canReuseTranslation("请检查 中文说明.md", "Inspect 中文说明.md"), true);
  assert.equal(canReuseTranslation("请检查 ./资料/归档", "Inspect ./资料/归档"), true);
  assert.equal(canReuseTranslation("请解释", "Please explain"), true);
  for (const translated of [
    cacheLegacy,
    "Read manual.md and inspect ./资料/设置.json.",
    "Read 中文说明.md and inspect ./documents/设置.json.",
    "Read 中文说明.md.",
    "Read 中文说明.md and inspect ./资料/设置.json and 中文说明.md.",
    "Inspect ./资料/设置.json and read 中文说明.md.",
    "请阅读 中文说明.md and inspect ./资料/设置.json.",
    "", "  \r\n", null, undefined, 123, [], {},
  ]) assert.equal(canReuseTranslation(cacheOriginal, translated), false, JSON.stringify(translated));
});

test("cache validation compares literal bytes, not normalized Unicode or path separators", () => {
  assert.equal(canReuseTranslation("请检查 配置-e\u0301.json", "Inspect 配置-e\u0301.json"), true);
  assert.equal(canReuseTranslation("请检查 配置-e\u0301.json", "Inspect 配置-é.json"), false);
  assert.equal(canReuseTranslation(String.raw`请检查 C:\资料\说明.md`, String.raw`Inspect C:\资料\说明.md`), true);
  assert.equal(canReuseTranslation(String.raw`请检查 C:\资料\说明.md`, "Inspect C:/资料/说明.md"), false);
});

test("an unversioned stale cache entry falls through to a fresh protected translation", async () => {
  let reads = 0, calls = 0;
  const result = await translatePrompt(cacheOriginal, {
    config: { ...config, cacheEnabled: true },
    history: { get: (text) => {
      reads++;
      assert.equal(text, cacheOriginal);
      return { translated: cacheLegacy, requestId: "legacy" };
    } },
    complete: (context) => {
      calls++;
      const masked = messageText(context);
      assert.equal(markersIn(masked).length, 2);
      return answer(masked.replace("请阅读", "Read").replace("并检查", "and inspect").replace("。", "."));
    },
  });
  assert.equal(reads, 1);
  assert.equal(calls, 1);
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, cacheCorrect);
  assert.notEqual(result.reused, true);
});

test("an unversioned cache entry retaining exact literals avoids completion", async () => {
  let reads = 0, calls = 0;
  const result = await translatePrompt(cacheOriginal, {
    config: { ...config, cacheEnabled: true },
    history: { get: (text) => {
      reads++;
      assert.equal(text, cacheOriginal);
      return { translated: cacheCorrect, requestId: "retained-path" };
    } },
    complete: () => { calls++; return answer("A cache miss."); },
  });
  assert.equal(reads, 1);
  assert.equal(calls, 0);
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, cacheCorrect);
  assert.equal(result.reused, true);
  assert.equal(result.cachedFrom, "retained-path");
});

test("failed retranslation never falls back to a stale renamed-file cache entry", async () => {
  let calls = 0;
  const result = await translatePrompt(cacheOriginal, {
    config: { ...config, cacheEnabled: true },
    history: { get: () => ({ translated: cacheLegacy, requestId: "legacy" }) },
    complete: () => { calls++; throw new Error("Local completion unavailable"); },
  });
  assert.equal(calls, 1);
  assert.equal(result.status, "failed");
  assert.equal(Object.hasOwn(result, "text"), false);
  assert.match(result.error, /Local completion unavailable/u);
});
