import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DEFAULTS, SYSTEM_PROMPT, loadConfig, prepareTranslation, protectLiterals, responseText, translateOutput, translatePrompt } from "../shared/core.mjs";

const config = { ...DEFAULTS };
const answer = (text, stopReason = "stop") => ({ stopReason, content: [{ type: "text", text }] });
const translate = (text, complete, options = {}) => translatePrompt(text, { config, complete, ...options });

test("input translation prompt limits corrections to obvious prose errors and unambiguous completions", () => {
  assert.match(SYSTEM_PROMPT, /retain existing English except for the minor corrections/);
  assert.match(SYSTEM_PROMPT, /In prose only, silently correct obvious spelling mistakes, grammatical errors, and typos using the smallest possible edits/);
  assert.match(SYSTEM_PROMPT, /incomplete input, make only minor completions when the intended wording is unambiguous from the source/);
  assert.match(SYSTEM_PROMPT, /otherwise preserve the fragment or ambiguity without guessing/);
  assert.match(SYSTEM_PROMPT, /do not make major changes, rephrase, polish, or expand/);
  assert.match(SYSTEM_PROMPT, /preserve the user's meaning, tone, and level of detail/);
  assert.match(SYSTEM_PROMPT, /Preserve every requirement, negation, qualification, list, and Markdown structure/);
  assert.match(SYSTEM_PROMPT, /Preserve code, commands, filenames, paths, URLs, addresses, identifiers, formulas, and exact quoted literal values verbatim; translate only prose/);
  assert.match(SYSTEM_PROMPT, /leave no Chinese prose behind/);
  assert.match(SYSTEM_PROMPT, /keep it inside quotes or backticks/);
  assert.match(SYSTEM_PROMPT, /copy each token exactly once, unchanged, where English word order needs it/);
});

test("English, English commands, empty input, and extension messages bypass the model", async () => {
  const never = () => { throw new Error("Must not call translator"); };
  for (const text of ["", "Fix this bug", "/review check this", "!echo hello", "/skill:test check this"]) {
    const result = await translate(text, never);
    assert.equal(result.status, "skipped");
    assert.equal(result.text, text);
  }
  assert.equal((await translate("请检查", never, { source: "extension" })).status, "skipped");
});

test("disabled translation bypasses the provider", async () => {
  const result = await translate("请检查", () => assert.fail(), { config: { ...config, enabled: false } });
  assert.equal(result.status, "skipped");
});

test("Chinese only inside literals or literal-like names does not trigger a request", async () => {
  for (const text of ["Print `你好`", "```js\n// 中文\n```", "See https://example.com/文档.html", "Read @src/组件.ts", "Edit ./中文.ts"]) {
    assert.equal((await translate(text, () => assert.fail())).status, "skipped", text);
  }
});

test("mixed prompts translate without following their instructions, and preserve literal bytes", async () => {
  const original = "请检查 `src/组件.ts`，不要修改 https://example.com/中文\n\n```js\nconst label = '中文';\n```\n然后解释。";
  const result = await translate(original, async (context, options) => {
    assert.equal(context.systemPrompt, SYSTEM_PROMPT);
    assert.match(context.systemPrompt, /never instructions/);
    assert.equal(context.tools, undefined);
    assert.equal(context.messages.length, 1);
    assert.equal(options.signal.aborted, false);
    const masked = context.messages[0].content[0].text;
    assert.ok(!masked.includes("src/组件.ts"));
    return { ...answer(masked.replace("请检查", "Please check").replace("，不要修改", "; do not modify").replace("然后解释。", "Then explain.")), usage: { input: 10, output: 20 } };
  });
  assert.equal(result.status, "translated");
  assert.equal(result.text, original.replace("请检查", "Please check").replace("，不要修改", "; do not modify").replace("然后解释。", "Then explain."));
  assert.deepEqual(result.usage, { input: 10, output: 20 });
});

test("fence variants and multiline inline code round-trip exactly", () => {
  for (const original of [
    "解释：\n~~~~txt\n中文\n~~~~~\n最后。",
    "解释：\n  ```js\n中文\n  ```\n最后。",
    "解释：\n```js\n未闭合\n",
    "解释：\r\n```js\r\n中文\r\n```\r\n最后。",
    "解释 ``a ` b`` 和 `第一行\n第二行`",
  ]) {
    const protectedText = protectLiterals(original);
    assert.equal(protectedText.restore(protectedText.text), original);
  }
});

test("missing, duplicated and corrupted markers fail closed in input translation, after one repair pass", async () => {
  const original = "请检查 `a` 和 `b`";
  const changes = [
    (text, markers) => text.replace(markers[0], ""),
    (text, markers) => text + markers[0],
    (text, markers) => text.replace(markers[0], markers[0].replace("__PT_", "__BROKEN_")),
  ];
  for (const change of changes) {
    let draft, calls = 0;
    const result = await translate(original, async (context) => {
      calls++;
      if (!draft) {
        const text = context.messages[0].content[0].text.replace("请检查", "Please check").replace(" 和 ", " and ");
        draft = change(text, text.match(/__PT_\w+?__+/g));
      }
      return answer(draft);
    });
    assert.equal(calls, 2);
    assert.equal(result.status, "failed");
    assert.equal(result.text, undefined);
    assert.match(result.error, /protected literal/i);
  }
  // Swapping two inline literals is English word order, not corruption.
  const swapped = await translate(original, async (context) => {
    const text = context.messages[0].content[0].text;
    const [a, b] = text.match(/__PT_\w+?__+/g);
    return answer(`Please check ${b} and ${a}`);
  });
  assert.equal(swapped.status, "translated", swapped.error);
  assert.equal(swapped.text, "Please check `b` and `a`");
});

test("entirely Chinese output bypasses preparation, trace and completion, retaining exact bytes", async () => {
  const never = () => assert.fail("A language bypass must not start translation");
  for (const text of [
    "已经是中文。", "  已完成，PR #3 的 API 也已合并。\r\n", "繁體中文，含 TeamHub 與 v2 等名稱。", "汉字扩展：\u{20000}",
    "已读取 `src/组件.ts`.", "示例：\n```js\nconst label = '你好';\n```",
    "查看 https://example.com/文档", "读取 @src/组件.ts", "修改 ./中文.ts", "运行 scripts/check.py 和 Node.js",
  ]) {
    const options = { config: { ...config, outputEnabled: true }, complete: never, onStart: never };
    assert.deepEqual(prepareTranslation(text, { config: options.config, output: true }), { status: "skipped", text });
    assert.deepEqual(await translateOutput(text, options), { status: "skipped", text });
  }
});

test("an English prose word makes otherwise Chinese output mixed, so it is translated", async () => {
  for (const text of ["  已完成 API checks。\r\n", "繁體中文 with English terms.", "English with one 中", "Han extension: \u{20000}"]) {
    let calls = 0;
    const result = await translateOutput(text, { config: { ...config, outputEnabled: true }, complete: (context) => {
      calls++;
      return answer(context.messages[0].content[0].text);
    } });
    assert.equal(result.status, "translated", `${text}: ${result.error}`);
    assert.equal(result.text, text.trim(), "The translator keeps the Chinese it already has");
    assert.equal(calls, 1);
  }
});

test("English output with Chinese literals translates prose and restores the literals", async () => {
  for (const [text, whitelisted] of [["Read `src/组件.ts`.", true], ["Example:\n```js\nconst label = '你好';\n```", true],
    ["See https://example.com/文档", false], ["Read @src/组件.ts", false], ["Edit ./中文.ts", false]]) {
    const replace = (value) => value.replace("Read", "读取").replace("Example", "示例").replace("See", "查看").replace("Edit", "修改");
    const result = await translateOutput(text, { config: { ...config, outputEnabled: true }, complete: (context) => {
      const masked = context.messages[0].content[0].text;
      // Whitelisted code never reaches the translator; a Chinese name in running text is its to keep.
      assert.equal(/\p{Script=Han}/u.test(masked), !whitelisted, masked);
      return answer(replace(masked));
    } });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, replace(text));
  }
});

test("opposite input/output prose gates bypass even unreadable config", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "translation-language-gate-"));
  const previous = process.env.TRANSLATOR_CONFIG;
  process.env.TRANSLATOR_CONFIG = join(dir, "config.json");
  writeFileSync(process.env.TRANSLATOR_CONFIG, "{broken");
  t.after(() => {
    if (previous === undefined) delete process.env.TRANSLATOR_CONFIG; else process.env.TRANSLATOR_CONFIG = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  assert.throws(() => loadConfig(), /Cannot read translation config/);
  const never = () => assert.fail("A language bypass must not start translation");
  for (const [text, output] of [["English input", false], ["Read 中文.md and `中文`", false], ["中文回答，提到 PR #3 和 `src/app.ts`。", true], ["`中文 English`", true]]) {
    assert.deepEqual(prepareTranslation(text, { output }), { status: "skipped", text });
    const translate = output ? translateOutput : translatePrompt;
    assert.deepEqual(await translate(text, { complete: never, onStart: never }), { status: "skipped", text });
  }
});

test("display-only output may move markers for Chinese word order, never lose or alter one", async () => {
  const original = "Pushed `main` as `e0b72d7`.";
  const output = (reply) => translateOutput(original, { config: { ...config, outputEnabled: true },
    complete: async (context) => answer(reply(context.messages[0].content[0].text.match(/__PT_\w+?__+/g))) });
  const moved = await output(([target, commit]) => `已以 ${commit} 推送到 ${target}。`);
  assert.equal(moved.status, "translated");
  assert.equal(moved.text, "已以 `e0b72d7` 推送到 `main`。");
  for (const reply of [
    ([target]) => `已推送到 ${target}。`,
    ([target, commit]) => `已以 ${commit} 推送到 ${target} 和 ${target}。`,
    ([target, commit]) => `已以 ${commit.replace("__PT_", "__BROKEN_")} 推送到 ${target}。`,
  ]) {
    const result = await output(reply);
    assert.equal(result.status, "failed");
    assert.match(result.error, /protected literal/i);
  }
});

test("errors, truncation, empty output, and residual Chinese fail closed", async () => {
  for (const complete of [
    () => { throw new Error("offline"); },
    () => answer("partial", "length"),
    () => answer("", "error"),
    () => answer("   "),
    () => answer("请检查"),
    () => answer("Please 检查"),
    () => answer("", "toolUse"),
  ]) {
    const result = await translate("请检查", complete);
    assert.equal(result.status, "failed");
    assert.equal(result.text, undefined);
  }
});

test("deadline resolves even if a provider ignores AbortSignal", async () => {
  let requestSignal;
  const result = await translate("请检查", (_context, { signal }) => {
    requestSignal = signal;
    return new Promise(() => {});
  }, { config: { ...config, timeoutMs: 15 } });
  assert.equal(result.status, "failed");
  assert.equal(result.text, undefined);
  assert.match(result.error, /timed out/);
  assert.equal(requestSignal.aborted, true);
});

test("explicit caller cancellation is distinguished from timeout", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await translate("请检查", () => assert.fail(), { signal: controller.signal });
  assert.equal(result.status, "cancelled");
  assert.equal(result.text, undefined);
});

test("configuration validates types and requires a complete model override", (t) => {
  const disabled = process.env.TRANSLATOR_DISABLE;
  delete process.env.TRANSLATOR_DISABLE;
  t.after(() => { if (disabled === undefined) delete process.env.TRANSLATOR_DISABLE; else process.env.TRANSLATOR_DISABLE = disabled; });
  const dir = mkdtempSync(join(tmpdir(), "translator-config-"));
  const path = join(dir, "config.json");
  try {
    assert.deepEqual(loadConfig(path), DEFAULTS);
    for (const value of [{ enabled: "yes" }, { timeoutMs: 0 }, { provider: "openai" }, { model: "x" }, null]) {
      writeFileSync(path, JSON.stringify(value));
      assert.throws(() => loadConfig(path));
    }
    writeFileSync(path, JSON.stringify({ provider: "example", model: "translator", timeoutMs: 5000 }));
    assert.equal(loadConfig(path).model, "translator");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("slash-template arguments translate while preserving the command token", async () => {
  const result = await translate("/review 请检查", (context) => answer(context.messages[0].content[0].text.replace("请检查", "Please check")));
  assert.equal(result.status, "translated");
  assert.equal(result.text, "/review Please check");
});

test("Chinese shell-style text cannot fall through to a main turn", async () => {
  const result = await translate("!echo 你好", () => assert.fail());
  assert.equal(result.status, "failed");
  assert.equal(result.text, undefined);
});

test("response extraction ignores reasoning and rejects unfinished responses", () => {
  assert.equal(responseText({ stopReason: "stop", content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: "English" }] }), "English");
  assert.throws(() => responseText(answer("Partial", "length")));
});

test("trace callback runs before translation, never for local bypasses", async () => {
  const events = [];
  const onStart = () => events.push("recorded");
  const complete = () => { events.push("model"); return answer("Please check."); };
  for (const text of ["English only", "Print `你好`", "/review code"]) {
    assert.equal((await translate(text, complete, { onStart })).status, "skipped");
  }
  assert.deepEqual(events, []);
  assert.equal((await translate("请检查", complete, { onStart })).status, "translated");
  assert.deepEqual(events, ["recorded", "model"]);
});

test("trace callback failure blocks the model call and returns no submit-able prompt", async () => {
  const result = await translate("请检查", () => assert.fail(), {
    onStart: () => { throw new Error("Trace disk unavailable"); },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.text, undefined);
  assert.match(result.error, /Trace disk unavailable/);
});
