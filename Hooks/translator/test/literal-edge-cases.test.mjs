import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULTS, protectLiterals, translateOutput, translatePrompt } from "../shared/core.mjs";
import { needsTranslation, proseText, splitLiterals } from "../shared/literals.mjs";
import { createHistory } from "../shared/history.mjs";

const config = { ...DEFAULTS, outputEnabled: true };
const answer = (text) => ({ stopReason: "stop", content: [{ type: "text", text }] });

// English text that only names Chinese literals: no input translation, and the
// Chinese names do not suppress output translation. Bytes always come back.
for (const [name, text] of [
  ["fullwidth filename brackets", "Read ./报告（最终）.md and 资料/说明【终稿】.md."],
  ["apostrophe in Markdown destination", "Read [guide](./Alice's笔记)."],
  ["angle-bracket Markdown destination", 'Read [guide](<./资料/a(b.md> "中文标题").'],
]) {
  test(`literal edge preserves bytes and does not suppress English output: ${name}`, async () => {
    assert.equal(needsTranslation(text), false, proseText(text));
    assert.equal(needsTranslation(text, { output: true }), true, proseText(text));
    const protectedText = protectLiterals(text);
    assert.equal(protectedText.restore(protectedText.text), text);
    const result = await translateOutput(text, { config, complete: (context) => answer(context.messages[0].content[0].text.replace(/Read|Change|Run/u, "请")) });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, text.replace(/Read|Change|Run/u, "请"));
  });
}

// Quoted Chinese in English is prose for the gates: the prompt goes to the
// translator, which may keep a literal value verbatim inside its quotes, and the
// stray check accepts that copy instead of blocking the prompt.
for (const [name, text] of [
  ["reference title on the next line", 'Read [guide][g].\n\n[g]: ./报告.md\n  "中文标题"'],
  ["a quoted Chinese UI string", "Change the dialog title to “确认删除？”."],
  ["a Chinese commit message argument", 'Run git commit -m "修复：登录页样式" and push.'],
]) {
  test(`quoted Chinese in English goes to the translator, which may keep it: ${name}`, async () => {
    assert.equal(needsTranslation(text), true, proseText(text));
    assert.equal(needsTranslation(text, { output: true }), true, proseText(text));
    let calls = 0;
    const result = await translatePrompt(text, { config, complete: (context) => { calls++; return answer(context.messages[0].content[0].text); } });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, text, "Kept quotes and every literal byte come back");
    assert.equal(calls, 1, "No repair pass: copied quotes are not stray Chinese");
  });
}

test("indented code holding Chinese is uncertain, so it goes to the translator", () => {
  for (const text of ["Read:\n\n        中文变量();", "Read:\n\n\t    中文变量();"]) {
    assert.deepEqual(splitLiterals(text).filter((part) => part.literal), []);
    assert.equal(needsTranslation(text), true);
    assert.equal(needsTranslation(text, { output: true }), true, "English prose outside it makes the answer English");
  }
});

test("quoted instructions containing a resource remain prose, not one opaque path", () => {
  const zh = "“请阅读 ./报告.md，然后解释原因。”";
  const en = "“Read ./报告.md and explain.”";
  assert.equal(needsTranslation(zh), true);
  assert.equal(needsTranslation(en), false);
  assert.equal(needsTranslation(en, { output: true }), true);
  assert.match(proseText(zh), /请阅读/);
  assert.match(proseText(en), /and explain/);
  assert.deepEqual(protectLiterals(zh).state.literals, [], "A Chinese path in running text is the translator's to keep");
});

for (const tag of ["code-example", "pre-config", "script-data", "style-guide", "code:example"]) {
  test(`ordinary custom HTML tag does not swallow prose: ${tag}`, () => {
    const text = `<${tag}>请检查</${tag}>\n然后解释。`;
    assert.equal(needsTranslation(text), true);
    assert.match(proseText(text), /请检查/);
    assert.match(proseText(text), /然后解释/);
    assert.deepEqual(protectLiterals(text).state.literals, [], "Neither tag is masked, and </tag> is not a path");
  });
}

test("self-closing code tags do not protect following prose", () => {
  assert.equal(needsTranslation('<code data-label="中文" />\n请解释。'), true);
});

test("a successful retranslation replaces an unsafe legacy cache entry", async () => {
  const history = createHistory();
  const original = "请检查 报告.md";
  history.put({ status: "translated", original, translated: "Inspect report.md", requestId: "legacy" });
  let calls = 0;
  for (let i = 0; i < 2; i++) {
    const result = await translatePrompt(original, { config, history, complete: (context) => {
      calls++;
      return answer(context.messages[0].content[0].text.replace("请检查", "Inspect"));
    } });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, "Inspect 报告.md");
    history.put({ status: "translated", original, translated: result.text });
  }
  assert.equal(calls, 1, "The second attempt must use the safe replacement, not retranslate again");
});
