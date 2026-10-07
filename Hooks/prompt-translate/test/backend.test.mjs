import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { completeWithPi } from "../pi/backend.mjs";
import { DEFAULTS } from "../shared/core.mjs";

const context = { systemPrompt: "Isolated translation rules", messages: [{ role: "user", content: [{ type: "text", text: "请检查 ; $(touch NEVER)\nprivate source" }] }] };
function fixture(t, code) {
  const dir = mkdtempSync(join(tmpdir(), "translation-backend-"));
  const binary = join(dir, "pi fixture.mjs");
  writeFileSync(binary, `#!${process.execPath}\n${code}\n`, { mode: 0o755 });
  const old = process.env.AGENT_TRANSLATE_PI;
  process.env.AGENT_TRANSLATE_PI = binary;
  t.after(() => { if (old === undefined) delete process.env.AGENT_TRANSLATE_PI; else process.env.AGENT_TRANSLATE_PI = old; rmSync(dir, { recursive: true, force: true }); });
}

test("Pi subprocess receives all isolation flags, model override, and source only on stdin", async (t) => {
  fixture(t, `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { realpathSync } from 'node:fs';
    const args = process.argv.slice(2);
    for (const flag of ['--no-session', '--no-extensions', '--no-mcp', '--no-tools', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--no-approve', '--offline']) assert.ok(args.includes(flag), flag);
    assert.equal(args[args.indexOf('--thinking') + 1], 'high');
    assert.equal(args[args.indexOf('--provider') + 1], 'fixture-provider');
    assert.equal(args[args.indexOf('--model') + 1], 'fixture-model');
    assert.equal(process.env.AGENT_TRANSLATE_DISABLE, '1');
    assert.equal(realpathSync(process.cwd()), realpathSync(tmpdir()));
    const input = readFileSync(0, 'utf8');
    assert.ok(input.includes('private source'));
    assert.ok(!args.some(arg => arg.includes('private source')));
    console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{type: 'text', text: 'Translated'}] } }));
  `);
  const result = await completeWithPi(context, { config: { ...DEFAULTS, thinkingLevel: "high", provider: "fixture-provider", model: "fixture-model" } });
  assert.equal(result.content[0].text, "Translated");
});

test("backend failure does not expose private stderr in the caller's transcript", async (t) => {
  fixture(t, "console.error('SECRET USER TEXT'); process.exit(42);");
  await assert.rejects(completeWithPi(context, { config: DEFAULTS }), (error) => {
    assert.match(error.message, /exited 42/);
    assert.ok(!error.message.includes("SECRET USER TEXT"));
    return true;
  });
});

test("backend malformed output fails instead of fabricating an assistant result", async (t) => {
  fixture(t, "console.log('not JSON'); console.log('{}');");
  await assert.rejects(completeWithPi(context, { config: DEFAULTS }), /no assistant response/);
});

test("backend oversized stdout is killed and rejected", async (t) => {
  fixture(t, "process.stdout.write('x'.repeat(9 * 1024 * 1024));");
  await assert.rejects(completeWithPi(context, { config: DEFAULTS }), /exceeded its limit/);
});

test("backend caller cancellation terminates a hanging subprocess", async (t) => {
  fixture(t, "setInterval(() => {}, 1000);");
  const controller = new AbortController();
  const pending = completeWithPi(context, { config: DEFAULTS, signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), 30);
  try { await assert.rejects(pending, /abort/i); } finally { clearTimeout(timer); }
});
