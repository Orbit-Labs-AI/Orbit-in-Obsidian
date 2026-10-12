import assert from "node:assert/strict";
import test from "node:test";
import { createRecall } from "../claude-code/hooks/recall.js";

const record = { original: "请检查", translated: "Please check.", submitted: "Please check.\n\nAnswer in Chinese." };

test("recall maps both translated and submitted history to exact originals", () => {
  const recall = createRecall();
  assert.equal(recall.hasRecords(), false);
  recall.remember(record);
  assert.equal(recall.hasRecords(), true);
  for (const text of [record.translated, record.submitted]) {
    const candidate = recall.candidate(text);
    assert.equal(candidate.original, record.original);
    assert.equal(candidate.text, text);
    assert.equal(recall.current(candidate, text), true);
  }
  assert.equal(recall.candidate("Unrelated English"), undefined);
  assert.equal(recall.candidate(record.original), undefined);
});

test("typing, pasting and programmatic fills cannot be mistaken for history", () => {
  const recall = createRecall();
  recall.remember(record);
  recall.edited(record.translated);
  assert.equal(recall.candidate(record.translated), undefined);
  recall.edited("");
  assert.equal(recall.candidate(record.translated).original, record.original);
  recall.edited(record.original);
  assert.equal(recall.candidate(record.submitted).original, record.original);
});

test("an intervening edit or changed draft invalidates a pending history fill", () => {
  const recall = createRecall();
  recall.remember(record);
  const candidate = recall.candidate(record.translated);
  assert.equal(recall.current(candidate, "A new draft"), false);
  recall.edited("A new draft");
  assert.equal(recall.current(candidate, record.translated), false, "Even an edit back to the same text is a new draft");
});

test("ambiguous translations never guess which Chinese original to restore", () => {
  const recall = createRecall();
  recall.remember(record);
  recall.remember(record);
  assert.equal(recall.candidate(record.translated).original, record.original);
  recall.remember({ ...record, original: "麻烦检查" });
  recall.remember(record);
  assert.equal(recall.candidate(record.translated), undefined);
  assert.equal(recall.candidate(record.submitted), undefined);
});

test("only an unchanged explicitly recalled draft selects a saved translation for sending", () => {
  const recall = createRecall();
  recall.remember(record);
  const candidate = recall.candidate(record.translated);
  recall.edited(record.original);
  recall.recalled(candidate);
  recall.edited(record.original); // A cursor-only edit keeps the selected source.
  assert.equal(recall.takeReplay(record.original), record);
  assert.equal(recall.takeReplay(record.original), undefined, "Replay selection is consumed once");
  recall.recalled(candidate);
  recall.edited(record.original + "，谢谢");
  assert.equal(recall.takeReplay(record.original + "，谢谢"), undefined);
  assert.equal(recall.takeReplay(record.original), undefined);
  recall.recalled(candidate);
  assert.equal(recall.takeReplay("Other input"), undefined);
});

test("recall ignores incomplete records and never grows without a bound", () => {
  const recall = createRecall();
  for (const value of [undefined, null, {}, { original: 4, translated: "test" }, { original: "" }, { original: "same", translated: "same" }]) recall.remember(value);
  assert.equal(recall.hasRecords(), false);
  for (let i = 0; i < 1002; i++) recall.remember({ original: `原文 ${i}`, translated: `Translation ${i}` });
  assert.equal(recall.candidate("Translation 0"), undefined);
  assert.equal(recall.candidate("Translation 1001").original, "原文 1001");
});
