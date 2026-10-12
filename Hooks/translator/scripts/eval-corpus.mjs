#!/usr/bin/env node
// Opt-in live evaluation: runs the hard-prompt corpus through a REAL translator
// model and reports completion/literal integrity, not language quality. It makes
// paid calls, so it never runs in `npm test`. The model is Pi's (tool-less, as for
// Claude's optional Pi backend): its configured default, or --provider/--model.
//
//   node scripts/eval-corpus.mjs [--provider P --model M] [--thinking low] [--only id,id]
import { DEFAULTS, translateOutput, translatePrompt, validateConfig } from "../shared/core.mjs";
import { splitLiterals } from "../shared/literals.mjs";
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
    rows.push({ direction, id: item.id, status: result.status, calls, seconds: (Date.now() - started) / 1000,
      ok: ["translated", "skipped"].includes(result.status) && kept, error: result.error, text: result.text, reference: item[target] });
    const row = rows.at(-1);
    console.log(`${row.ok ? "PASS" : "FAIL"} ${direction} ${item.id} · ${calls} call(s) · ${row.seconds.toFixed(1)}s${row.error ? ` · ${row.error}` : ""}`);
    if (row.text !== undefined && row.text !== row.reference) console.log(`  got:       ${JSON.stringify(row.text)}\n  reference: ${JSON.stringify(row.reference)}`);
  }
}
const passed = rows.filter((row) => row.ok).length;
console.log(`\n${passed}/${rows.length} completed with source literals intact.`);
console.log("Reference differences are informational; no language review or repair call runs.");
process.exitCode = passed === rows.length ? 0 : 1;
