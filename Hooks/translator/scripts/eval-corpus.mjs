#!/usr/bin/env node
// Opt-in live evaluation: runs the hard-prompt corpus through a REAL translator
// model and applies the same local checks as a live prompt. It makes paid model
// calls, so it never runs in `npm test`. The model is Pi's (tool-less, as for
// Claude's optional Pi backend): its configured default, or --provider/--model.
//
//   node scripts/eval-corpus.mjs [--provider P --model M] [--thinking low] [--only id,id]
import { DEFAULTS, translateOutput, translatePrompt, validateConfig } from "../shared/core.mjs";
import { splitLiterals, strayHan } from "../shared/literals.mjs";
import { completeWithPi } from "../pi/backend.mjs";
import { INPUT_CASES, OUTPUT_CASES } from "../test/fixtures/hard-prompts.mjs";

const args = process.argv.slice(2);
const option = (name) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
const only = option("only")?.split(",");
const config = validateConfig({ ...DEFAULTS, cacheEnabled: false, timeoutMs: 120000,
  provider: option("provider") ?? null, model: option("model") ?? null, thinkingLevel: option("thinking") ?? "low" });

const rows = [];
for (const [direction, cases, translate, target] of [["input", INPUT_CASES, translatePrompt, "english"], ["output", OUTPUT_CASES, translateOutput, "chinese"]]) {
  for (const item of cases.filter((entry) => !only || only.includes(entry.id))) {
    let calls = 0;
    const started = Date.now();
    const result = await translate(item.source, { config, complete: (context, options) => { calls++; return completeWithPi(context, options); } });
    const literals = splitLiterals(item.source).filter((part) => part.literal).map((part) => part.text);
    const kept = result.text !== undefined && literals.every((value) => result.text.includes(value));
    const stray = direction === "input" && result.text !== undefined ? strayHan(result.text, { kept: item.source }) : [];
    rows.push({ direction, id: item.id, status: result.status, calls, seconds: (Date.now() - started) / 1000,
      ok: result.status === "translated" && kept && !stray.length, error: result.error, text: result.text, reference: item[target] });
    const row = rows.at(-1);
    console.log(`${row.ok ? "PASS" : "FAIL"} ${direction} ${item.id} · ${calls} call(s) · ${row.seconds.toFixed(1)}s${row.error ? ` · ${row.error}` : ""}`);
    if (row.text !== undefined && row.text !== row.reference) console.log(`  got:       ${JSON.stringify(row.text)}\n  reference: ${JSON.stringify(row.reference)}`);
  }
}
const passed = rows.filter((row) => row.ok).length;
const repaired = rows.filter((row) => row.calls > 1).length;
console.log(`\n${passed}/${rows.length} passed the local checks; ${repaired} needed the repair pass.`);
console.log("A difference from the reference is not a failure: it marks wording to review by eye.");
process.exitCode = passed === rows.length ? 0 : 1;
