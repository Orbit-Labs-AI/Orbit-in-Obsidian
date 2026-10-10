import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULTS, OUTPUT_PART_LENGTH, outputParts, protectLiterals, translateOutput } from "../shared/core.mjs";

const config = { ...DEFAULTS, outputEnabled: true };
const answer = (text, usage) => ({ stopReason: "stop", content: [{ type: "text", text }], ...(usage && { usage }) });
const source = (context) => context.messages[0].content[0].text;
const markers = (text) => text.match(/__PT_[a-f0-9]{8}_\d+__/gu) || [];
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});
// A request that only ends when its signal aborts it.
const hang = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
// A stand-in translation that keeps markers, Markdown and layout.
const toChinese = (text) => text.replace(/Paragraph (\d+)/gu, "第 $1 段").replaceAll("explains", "说明");
const paragraph = (n) => `Paragraph ${n} explains \`step_${n}.sh\` in detail: ${"the reason and the result. ".repeat(12).trim()}`;
const paragraphs = (count, from = 1) => Array.from({ length: count }, (_, i) => paragraph(from + i)).join("\n\n");
const joined = (parts) => parts.map(({ text, separator }) => text + separator).join("");
// About 7,000 characters with code, like the answer in the report.
const longAnswer = ["# Summary", paragraphs(8),
  "```sh\nnpm test\n\n# A blank line inside a fence is never a cut.\nnpm run test:all\n```", paragraphs(10, 9)].join("\n\n");

test("a long answer is translated in parts when one request would outlast timeoutMs", async () => {
  assert.ok(longAnswer.length > 6000);
  const requests = [];
  let active = 0, most = 0;
  const result = await translateOutput(longAnswer, {
    // Each request's deadline is 1 s; writing this answer in one request takes the model 1.7 s.
    config: { ...config, timeoutMs: 1000 },
    complete: async (context, { signal }) => {
      const text = source(context);
      requests.push(text);
      most = Math.max(most, ++active);
      try {
        await sleep(text.length / 4, signal);
        return answer(toChinese(text));
      } finally { active--; }
    },
  });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, toChinese(longAnswer));
  assert.equal(requests.length, 4);
  assert.ok(requests.every((text) => text.length <= OUTPUT_PART_LENGTH));
  assert.ok(!requests.some((text) => text.includes("blank line inside a fence")), "Code stays masked");
  assert.equal(most, 4, "The parts run at the same time");
});

test("an answer that fits one part keeps its single request, byte for byte", async () => {
  const text = `  ${paragraphs(4)}\n`;
  const requests = [];
  const result = await translateOutput(text, { config, complete: (context) => {
    requests.push(source(context));
    return answer(toChinese(source(context)));
  } });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, toChinese(text).trim());
  assert.equal(requests.length, 1);
  // The whole masked answer, untrimmed, as before.
  assert.equal(requests[0].replace(/__PT_[a-f0-9]{8}_\d+__/gu, "`code`"), text.replace(/`step_\d+\.sh`/gu, "`code`"));
});

test("parts are cut at blank lines, then at line breaks, and join back exactly", () => {
  const list = Array.from({ length: 60 }, (_, i) => `- Item ${i} explains a step.\n  - Nested detail ${i} with more words.`).join("\n");
  for (const text of [
    paragraphs(6), protectLiterals(longAnswer).text, list,
    `Intro line.\r\n\r\n${paragraphs(7).replaceAll("\n", "\r\n")}`,
    `Table:\n\n| Name | Meaning |\n|---|---|\n${Array.from({ length: 80 }, (_, i) => `| row${i} | Explains row ${i}. |`).join("\n")}\n\nDone.`,
    `Start.\n\n${"word ".repeat(700).trim()}\n\nEnd.`,
  ]) {
    const parts = outputParts(text);
    assert.equal(joined(parts), text);
    assert.ok(parts.length > 1);
    for (const { text: part } of parts) {
      assert.equal(part, part.trim(), "No part starts or ends with whitespace, so trimming loses no indentation");
      assert.ok(part.length <= OUTPUT_PART_LENGTH || !part.includes("\n"), "Only a single line may exceed the limit");
    }
  }
  // A long tight list is cut between lines; the nested indentation stays in the cut.
  const listParts = outputParts(list);
  assert.ok(listParts.slice(0, -1).every(({ separator }) => /^\n(?: {2})?$/u.test(separator)));
  // A single line longer than the limit stays whole.
  assert.ok(outputParts(`Start.\n\n${"word ".repeat(700).trim()}\n\nEnd.`).some(({ text }) => text.length > OUTPUT_PART_LENGTH));
  // Short text is one part.
  assert.deepEqual(outputParts("Short."), [{ text: "Short.", separator: "" }]);
});

test("a failing part fails the answer, names the part and stops the others", async () => {
  const text = paragraphs(40);
  assert.equal(outputParts(protectLiterals(text).text.trim()).length, 8);
  const signals = [];
  const result = await translateOutput(text, { config, complete: async (context, { signal }) => {
    signals.push(signal);
    if (signals.length !== 2) return hang(signal);
    await sleep(1);
    throw new Error("offline");
  } });
  assert.equal(result.status, "failed");
  assert.equal(result.error, "offline (part 2 of 8)");
  assert.equal(signals.length, 4, "No part starts after a failure");
  assert.ok(signals.every((signal) => signal.aborted), "Parts still running are stopped");
});

test("each part has its own deadline, even when a provider ignores its signal", async () => {
  let ignored;
  const result = await translateOutput(paragraphs(12), { config: { ...config, timeoutMs: 30 }, complete: (context, { signal }) => {
    if (source(context).includes("Paragraph 1 ")) {
      ignored = signal;
      return new Promise(() => {});
    }
    return answer(toChinese(source(context)));
  } });
  assert.equal(result.status, "failed");
  assert.match(result.error, /^Translation timed out \(part 1 of \d\)$/u);
  assert.equal(ignored.aborted, true);
});

test("cancellation stops every part and names none", async () => {
  const controller = new AbortController();
  const signals = [];
  const pending = translateOutput(paragraphs(40), { config, signal: controller.signal, complete: (_context, { signal }) => {
    signals.push(signal);
    if (signals.length === 4) setImmediate(() => controller.abort(new Error("Output translation cancelled")));
    return hang(signal);
  } });
  const result = await pending;
  assert.equal(result.status, "cancelled");
  assert.doesNotMatch(result.error, /part/u);
  assert.equal(signals.length, 4);
  assert.ok(signals.every((signal) => signal.aborted));
});

test("a part that drops a marker is repaired alone, and usage adds up", async () => {
  const requests = [];
  const usage = { input: 10, output: 20, cost: { input: 0.25, total: 0.5 } };
  const result = await translateOutput(paragraphs(12), { config, complete: (context) => {
    const text = source(context);
    requests.push(context);
    if (/fixing a draft/u.test(context.systemPrompt)) {
      const [, , draftSource] = text.match(/^Note: (.*)\n\nSource:\n([\s\S]*)\n\nDraft:\n/u);
      return answer(toChinese(draftSource), usage);
    }
    // The first part's first draft loses its first marker.
    if (text.includes("Paragraph 1 ")) return answer(toChinese(text).replace(markers(text)[0], ""), usage);
    return answer(toChinese(text), usage);
  } });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, toChinese(paragraphs(12)));
  assert.equal(result.repaired, true);
  const repairs = requests.filter((context) => /fixing a draft/u.test(context.systemPrompt));
  assert.equal(repairs.length, 1);
  assert.match(source(repairs[0]), /^Note: Translator changed, omitted, or duplicated protected literals/u);
  assert.ok(source(repairs[0]).includes("Paragraph 1 ") && !source(repairs[0]).includes("Paragraph 12 "), "Only that part is sent again");
  const parts = requests.length - 1;
  // As with a single request, a repaired part reports the usage of its repair.
  assert.deepEqual(result.usage, { input: 10 * parts, output: 20 * parts, cost: { input: 0.25 * parts, total: 0.5 * parts } });
});

test("a part may come back without Chinese, but the joined translation may not", async () => {
  const log = Array.from({ length: 40 }, (_, i) => `ERROR at worker.run (src/worker.js:${i + 1}) after retry ${i}`).join("\n");
  const text = `${paragraphs(6)}\n\n${log}`;
  // The translator rightly keeps an unfenced log as it is.
  const keepLog = (part) => part.startsWith("ERROR") ? part : toChinese(part);
  const result = await translateOutput(text, { config, complete: (context) => answer(keepLog(source(context))) });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, `${toChinese(paragraphs(6))}\n\n${log}`);
  let calls = 0;
  const english = await translateOutput(text, { config, complete: (context) => {
    calls++;
    return answer(source(context));
  } });
  assert.equal(english.status, "failed");
  assert.equal(english.error, "Output translation contains no Chinese prose");
  assert.equal(calls, outputParts(protectLiterals(text).text.trim()).length, "The joined check makes no repair call");
});

test("a part with no English prose is kept without a request", async () => {
  const chinese = Array.from({ length: 120 }, (_, i) => `第 ${i} 段已经是中文，包含 \`src/组件${i}.ts\` 这样的名称和足够长的说明文字。`).join("\n\n");
  const text = `${paragraphs(6)}\n\n${chinese}`;
  const requests = [];
  const result = await translateOutput(text, { config, complete: (context) => {
    requests.push(source(context));
    return answer(toChinese(source(context)));
  } });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, `${toChinese(paragraphs(6))}\n\n${chinese}`);
  assert.ok(requests.length > 0);
  assert.ok(requests.length < outputParts(protectLiterals(text).text.trim()).length);
  assert.ok(requests.every((request) => request.includes("Paragraph")), "Chinese parts are not sent");
});
