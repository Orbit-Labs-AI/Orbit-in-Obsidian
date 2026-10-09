import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { DEFAULTS, LANGUAGE_INSTRUCTION, canReuseTranslation, protectLiterals, translateOutput, translatePrompt } from "../shared/core.mjs";
import { needsTranslation, splitLiterals, strayHan } from "../shared/literals.mjs";
import { runBridge } from "../claude-code/bridge.mjs";
import { createInputHandler } from "../pi/input.mjs";
import { createOutputHandler } from "../pi/output.mjs";
import { INPUT_CASES, OUTPUT_CASES, OUTPUT_SKIPS } from "./fixtures/hard-prompts.mjs";
import { maskedSource, referenceTranslator } from "./fixtures/reference-translator.mjs";

// The corpus runs through every path a prompt takes: the whitelist, the shared
// core, Pi's input/output handlers, the Claude worker's native protocol, and the
// Claude mod wired to that worker in-process. The model is a deterministic
// reference translator; the real binaries run a sample in the integration tests.
const dir = mkdtempSync(join(tmpdir(), "translator-corpus-"));
const configPath = join(dir, "config.json");
Object.assign(process.env, { TRANSLATOR_CONFIG: configPath, TRANSLATOR_DISABLE: "0", TRANSLATOR_NO_PERSIST: "1", TRANSLATOR_PI: "/no-pi-installed" });
const writeConfig = (values = {}) => writeFileSync(configPath, JSON.stringify({ cacheEnabled: false, outputEnabled: true, ...values }));
writeConfig();
after(() => rmSync(dir, { recursive: true, force: true }));

const config = Object.freeze({ ...DEFAULTS, cacheEnabled: false, outputEnabled: true });
const toEnglish = referenceTranslator(INPUT_CASES, "english");
const toChinese = referenceTranslator(OUTPUT_CASES, "chinese");
const answer = (text) => ({ stopReason: "stop", content: [{ type: "text", text }] });
const messageText = (context) => context.messages[0].content[0].text;
const isRepair = (context) => context.systemPrompt.includes("fixing a draft");
const EXPLICIT = /^(?:`|~~~|```|\$|\\[([]|\[|\(|<(?:pre|code|script|style)|["'“‘])/u;

test("the corpus is large and varied enough to mean something", () => {
  assert.ok(INPUT_CASES.length >= 40);
  assert.equal(new Set(INPUT_CASES.map((item) => item.id)).size, INPUT_CASES.length);
  assert.ok(INPUT_CASES.filter((item) => item.literals.length === 0).length >= 10, "Many cases are the translator's alone");
  assert.ok(INPUT_CASES.filter((item) => item.literals.length > 1).length >= 6, "Many cases mask several literals");
});

for (const item of INPUT_CASES) {
  test(`corpus whitelist and gates: ${item.id}`, () => {
    const literals = splitLiterals(item.source).filter((part) => part.literal).map((part) => part.text);
    assert.deepEqual(literals, item.literals, "Exactly the listed spans are masked");
    for (const value of literals) assert.ok(EXPLICIT.test(value) || !/\p{Script=Han}/u.test(value), `A masked span never swallows prose: ${value}`);
    assert.equal(needsTranslation(item.source), true);
    assert.equal(needsTranslation(item.english), Boolean(item.uncertainChinese),
      "The reference reads as English, unless it keeps Chinese the gate reads as prose");
    assert.deepEqual(strayHan(item.english, { kept: item.source }), [], "The reference keeps Chinese only as copied literals");
    assert.equal(canReuseTranslation(item.source, item.english), true);
    const { text, restore } = protectLiterals(item.source);
    assert.equal(restore(text), item.source);
    for (const value of literals) assert.equal(text.includes(value), false, "No masked byte reaches the translator");
  });

  test(`corpus core: perfect, flawed-then-repaired, and echoed translations: ${item.id}`, async () => {
    const perfect = await translatePrompt(item.source, { config, complete: (context) => answer(toEnglish(messageText(context))) });
    assert.equal(perfect.status, "translated", perfect.error);
    assert.equal(perfect.text, item.english);
    assert.notEqual(perfect.repaired, true);

    // A draft that leaves one Chinese phrase behind gets exactly one repair pass.
    const [leftover] = strayHan(item.source);
    const contexts = [];
    const repaired = await translatePrompt(item.source, { config, complete: (context) => {
      contexts.push(context);
      const reference = toEnglish(messageText(context));
      return answer(isRepair(context) ? reference : `${leftover} ${reference}`);
    } });
    assert.equal(repaired.status, "translated", repaired.error);
    assert.equal(repaired.text, item.english);
    assert.equal(repaired.repaired, true);
    assert.equal(contexts.length, 2);
    assert.match(messageText(contexts[1]), /^Note: Chinese left untranslated: /u);

    // An untranslated echo is never accepted, not even after the repair pass.
    let echoes = 0;
    const echoed = await translatePrompt(item.source, { config, complete: (context) => { echoes++; return answer(maskedSource(messageText(context))); } });
    assert.equal(echoes, 2);
    assert.equal(echoed.status, "failed");
    assert.match(echoed.error, /^Chinese left untranslated: /u);
    assert.equal(Object.hasOwn(echoed, "text"), false);
  });

  test(`corpus on Pi: the input handler submits the reference: ${item.id}`, async () => {
    const entries = [];
    const ctx = {
      model: { provider: "test", id: "translator", reasoning: true }, mode: "rpc", hasUI: false,
      sessionManager: { getSessionFile: () => undefined, getSessionId: () => "corpus", getLeafId: () => null, getBranch: () => [] },
      ui: { notify() {}, setStatus() {} },
      modelRegistry: {
        find: (provider, id) => ({ provider, id }),
        streamSimple: (_model, context) => ({ result: async () => answer(toEnglish(messageText(context))) }),
      },
    };
    const handle = createInputHandler({ appendEntry: (...args) => entries.push(args) }, { getConfig: () => ({ ...config, appendLanguageInstruction: true }) });
    const result = await handle({ text: item.source, source: "interactive", images: [] }, ctx);
    assert.deepEqual(result, { action: "transform", text: `${item.english}\n\n${LANGUAGE_INSTRUCTION}`, images: [] });
    assert.equal(entries.at(-1)[1].original, item.source, "The original stays on the display-only card");
    assert.equal(entries.at(-1)[1].translated, item.english);
  });

  test(`corpus on Claude: the worker's native protocol returns the reference: ${item.id}`, async () => {
    const prepared = await runBridge({ operation: "input", sessionId: "corpus-session", model: "claude-corpus", text: item.source, modes: {} });
    assert.equal(prepared.status, "prepared");
    for (const value of item.literals) assert.equal(prepared.request.prompt.includes(value), false);
    const marker = prepared.continuation.endMarker;
    const result = await runBridge({ operation: "finish", sessionId: "corpus-session", continuation: prepared.continuation,
      response: { isAnswered: true, text: `${toEnglish(prepared.request.prompt)}\n${marker}` } });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, item.english);
  });
}

// The Claude mod with the real worker in-process: prompt.submit → worker →
// $.model.complete → worker → next({ text }), exactly as in Claude Code.
let instance = 0;
async function claudeMod({ model } = {}) {
  const { register } = await import(`../claude-code/hooks/register.js?corpus=${++instance}`);
  const hooks = [];
  const on = (event, match, run) => {
    if (typeof match === "function") { run = match; match = {}; }
    const hook = { event, match, run };
    hooks.push(hook);
    return { catch: (handle) => { hook.handle = handle; } };
  };
  const h = { completions: [], notices: [] };
  const work = async (stdin) => JSON.stringify(await runBridge(JSON.parse(stdin)));
  const $ = {
    env: { get: async (name) => name === "TRANSLATOR_NO_PERSIST" ? "1" : dir },
    session: {
      id: async () => "corpus-session",
      model: async () => "claude-corpus",
      append: async ({ message }) => { h.notices.push(message); return { uuid: `notice-${h.notices.length}` }; },
    },
    store: { get: async () => undefined, set: async () => {} },
    state: { get: async () => ({ value: undefined, version: 0 }), set: async () => ({ isSet: true, version: 1 }) },
    command: { register: async () => {} },
    clock: { after: (ms, run) => { const timer = setTimeout(run, ms); timer.unref(); return { cancel: () => clearTimeout(timer) }; } },
    model: { complete: async (request) => {
      h.completions.push(request);
      const marker = request.system.match(/__TRANSLATION_END_[a-f0-9]{32}__/u)[0];
      return { isAnswered: true, text: `${(model || toEnglish)(request.prompt, h.completions.length)}\n${marker}` };
    } },
    ui: { invalidate: () => {}, toast: async () => {}, status: async () => {} },
    process: {
      run: async (_argv, { stdin }) => ({ stdout: await work(stdin), exitCode: 0 }),
      spawn: ({ input }) => {
        let yielded = false;
        return {
          result: Promise.resolve(),
          next: async () => yielded ? { done: true, value: { code: 0, signal: null } }
            : (yielded = true, { done: false, value: { stream: "stdout", text: await work(input) } }),
          return: async () => ({ done: true, value: { code: null, signal: "SIGTERM" } }),
        };
      },
    },
  };
  register(on, { bridgePath: "/corpus-bridge.mjs" });
  const submit = hooks.find((hook) => hook.event === "prompt.submit");
  h.submit = async (text) => {
    let sent;
    const next = Object.assign(async (e) => { next.called = true; sent = e; return { text: e.text }; }, { called: false });
    const e = { text, origin: { kind: "composer" } };
    let result;
    try { result = await submit.run($, e, next); } catch { result = await submit.handle($, e, next); }
    return { result, sent };
  };
  return h;
}

test("corpus on the Claude mod: every prompt reaches the main model as the reference English", async () => {
  const h = await claudeMod();
  for (const item of INPUT_CASES) {
    const { sent, result } = await h.submit(item.source);
    assert.equal(result.drop, undefined, `${item.id}: ${result.drop}`);
    assert.equal(sent?.text, item.english, item.id);
  }
  assert.equal(h.completions.length, INPUT_CASES.length, "One isolated completion per prompt");
  assert.ok(h.completions.every((request) => request.model === "claude-corpus"));
});

test("corpus on the Claude mod: a flawed first draft is repaired, an echo is dropped", async () => {
  const flawed = await claudeMod({ model: (prompt) => prompt.startsWith("Note: ") ? toEnglish(prompt) : `请注意 ${toEnglish(prompt)}` });
  const item = INPUT_CASES.find((entry) => entry.id === "screenshot-url-glued");
  const repaired = await flawed.submit(item.source);
  assert.equal(repaired.sent?.text, item.english);
  assert.equal(flawed.completions.length, 2);
  assert.match(flawed.completions[1].prompt, /^Note: Chinese left untranslated: 请注意/u);

  const echo = await claudeMod({ model: (prompt) => maskedSource(prompt) });
  const dropped = await echo.submit(item.source);
  assert.equal(dropped.sent, undefined, "Nothing reaches the main model");
  assert.match(dropped.result.drop, /Prompt NOT sent: Chinese left untranslated: 请阅读/u);
  assert.equal(echo.completions.length, 2);
});

test("corpus on the Claude mod: the Instruction line follows the reference", async (t) => {
  writeConfig({ appendLanguageInstruction: true });
  t.after(() => writeConfig());
  const h = await claudeMod();
  const item = INPUT_CASES.find((entry) => entry.id === "inline-math");
  assert.equal((await h.submit(item.source)).sent.text, `${item.english}\n\n${LANGUAGE_INSTRUCTION}`);
});

for (const item of OUTPUT_CASES) {
  test(`corpus output on core, Pi and the Claude worker: ${item.id}`, async () => {
    assert.deepEqual(splitLiterals(item.source).filter((part) => part.literal).map((part) => part.text), item.literals);
    assert.equal(needsTranslation(item.source, { output: true }), true);
    const core = await translateOutput(item.source, { config, complete: (context) => answer(toChinese(messageText(context))) });
    assert.equal(core.status, "translated", core.error);
    assert.equal(core.text, item.chinese);

    const entries = [];
    const ctx = {
      mode: "rpc", hasUI: false, model: { provider: "host", id: "main", reasoning: true },
      ui: { notify() {}, setStatus() {} },
      sessionManager: { getSessionId: () => "corpus", getSessionFile: () => undefined, getLeafId: () => "leaf", getBranch: () => entries },
      modelRegistry: { find: (provider, id) => ({ provider, id }), streamSimple: (_model, context) => ({ result: async () => answer(toChinese(messageText(context))) }) },
    };
    const handle = createOutputHandler({ appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }) }, { getConfig: () => config });
    const message = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: item.source }] };
    await handle({ outcome: "completed", message, messageEntryId: "answer" }, ctx);
    assert.equal(entries.at(-1).data.translated, item.chinese);
    assert.equal(message.content[0].text, item.source, "The answer itself is never changed");

    const prepared = await runBridge({ operation: "output", sessionId: "corpus-session", model: "claude-corpus", text: item.source });
    assert.equal(prepared.status, "prepared");
    const result = await runBridge({ operation: "finish", sessionId: "corpus-session", continuation: prepared.continuation,
      response: { isAnswered: true, text: `${toChinese(prepared.request.prompt)}\n${prepared.continuation.endMarker}` } });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.data.translated, item.chinese);
  });
}

test("corpus output: entirely Chinese answers need no display translation", async () => {
  for (const text of OUTPUT_SKIPS) {
    assert.equal(needsTranslation(text, { output: true }), false, text);
    assert.deepEqual(await translateOutput(text, { config, complete: () => assert.fail(text) }), { status: "skipped", text });
  }
});
