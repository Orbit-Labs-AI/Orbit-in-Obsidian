import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { configure } from "../control.mjs";
import { appendRecord, CONTRACT, createHistory, readRecords } from "../shared/history.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "translation-controls-"));
  const old = process.env.AGENT_TRANSLATE_CONFIG, disabled = process.env.AGENT_TRANSLATE_DISABLE;
  const path = join(dir, "config.json");
  process.env.AGENT_TRANSLATE_CONFIG = path;
  delete process.env.AGENT_TRANSLATE_DISABLE;
  t.after(() => {
    if (old === undefined) delete process.env.AGENT_TRANSLATE_CONFIG; else process.env.AGENT_TRANSLATE_CONFIG = old;
    if (disabled === undefined) delete process.env.AGENT_TRANSLATE_DISABLE; else process.env.AGENT_TRANSLATE_DISABLE = disabled;
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, path };
}

test("global command changes every feature independently, preserves permissions/unknown fields, and makes status read-only", (t) => {
  const { path } = fixture(t);
  writeFileSync(path, '{"custom":"preserve","provider":"test","model":"fast"}\n', { mode: 0o640 });
  for (const [feature, field] of Object.entries({ input: "enabled", language: "appendLanguageInstruction", output: "outputEnabled", cache: "cacheEnabled" })) {
    configure([feature, "on"]);
    assert.equal(JSON.parse(readFileSync(path))[field], true);
    configure([feature, "off"]);
    assert.equal(JSON.parse(readFileSync(path))[field], false);
    configure([feature]);
    assert.equal(JSON.parse(readFileSync(path))[field], true);
    configure([feature, "toggle"]);
    assert.equal(JSON.parse(readFileSync(path))[field], false);
    const before = readFileSync(path, "utf8");
    configure([feature, "status"]); configure(["status"]); configure([]);
    assert.equal(readFileSync(path, "utf8"), before);
  }
  assert.equal(JSON.parse(readFileSync(path)).custom, "preserve");
  assert.equal(statSync(path).mode & 0o777, 0o640);
});

test("global command rejects malformed arguments without modifying config", (t) => {
  const { path } = fixture(t);
  writeFileSync(path, '{}\n');
  for (const args of [["unknown"], ["status", "on"], ["input", "bad"], ["input", "on", "extra"]]) assert.throws(() => configure(args));
  assert.equal(readFileSync(path, "utf8"), '{}\n');
});

test("cache tolerates torn/invalid JSON records but rejects incompatible, failed, empty, or unchanged entries", (t) => {
  const { dir } = fixture(t), path = join(dir, "history/input.jsonl");
  const store = createHistory(path);
  for (const data of [
    { original: "输入", translated: "Input", status: "failed" },
    { original: "输入", translated: "", status: "translated" },
    { original: "输入", translated: "输入", status: "translated" },
    { original: "输入", translated: "Input", status: "translated", contract: "obsolete" },
  ]) store.put(data);
  assert.equal(store.get("输入"), undefined);
  appendRecord(path, { status: "translated", original: "有效", translated: "Valid", contract: CONTRACT });
  writeFileSync(path, '\n{"torn"', { flag: "a" });
  appendRecord(path, { status: "translated", original: "后来", translated: "Later", contract: CONTRACT });
  assert.equal(readRecords(path).length, 2);
  assert.equal(store.get("有效").translated, "Valid");
  assert.equal(store.get("后来").translated, "Later");
});
