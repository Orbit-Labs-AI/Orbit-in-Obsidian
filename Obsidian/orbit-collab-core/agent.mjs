#!/usr/bin/env node
import { execFile as run } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const execFile = promisify(run);
// Obsidian's CLI server decodes its socket input piece by piece (8 KiB on macOS), so a character split between two pieces
// arrives as U+FFFD. The request therefore never travels through the CLI: the eval code is ASCII only and has Obsidian read
// a private copy of the request, whose SHA-256 it checks before the plugin sees the request.
const ascii = value => JSON.stringify(value).replace(/[^\x20-\x7e]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json>\nObsidian must be running with its CLI and Orbit plugins enabled. decision.* goes to Orbit Decisions, notify.* to Orbit Notify, sync.* to Orbit Sync, everything else to Orbit Identity. The request (UTF-8, at most 1 MiB) reaches Obsidian as a private temporary copy whose SHA-256 Obsidian checks; no request text passes through the CLI. Requests and results stay local. See CONTRACT.md.');
} else {
  let staging = '';
  try {
    const flags = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--vault', '--path', '--input'].includes(args[i]) || !args[i + 1] || flags[args[i]]) throw new Error('Use --help for the exact arguments.');
      flags[args[i]] = args[i + 1];
    }
    if (!flags['--vault'] || !flags['--path'] || !flags['--input']) throw new Error('All three named arguments are required.');
    const bytes = await readFile(flags['--input']);
    if (bytes.length > 1048576) throw new Error('Request exceeds 1 MiB.');
    let raw;
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('Request is not valid UTF-8; no request was sent.'); }
    const request = JSON.parse(raw);
    if (!request || typeof request.operation !== 'string') throw new Error('A JSON operation is required.');
    const vault = `vault=${flags['--vault']}`;
    const { stdout: info } = await execFile('obsidian', [vault, 'vault', 'info=path'], { timeout: 15000, maxBuffer: 1048576 });
    const expected = await realpath(flags['--path']);
    const found = info.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('/')).at(-1);
    if (!found || await realpath(found) !== expected) throw new Error('Registered vault does not match --path; no request was sent.');
    const id = request.operation.startsWith('decision.') ? 'orbit-decisions' : request.operation.startsWith('notify.') ? 'orbit-notify' : request.operation.startsWith('sync.') ? 'orbit-sync' : 'orbit-identity';
    const marker = '__ORBIT_RESULT__';
    staging = await mkdtemp(join(tmpdir(), 'orbit-agent-'));
    const copy = join(staging, 'request.json'), sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(copy, bytes, { mode: 0o600, flag: 'wx' });
    const code = `(async () => { try { const api = app.plugins.plugins[${JSON.stringify(id)}]?.api; if (!api?.request) throw new Error("Enable the current Orbit plugin version first."); const bytes = await window.require("fs").promises.readFile(${ascii(copy)}); if (window.require("crypto").createHash("sha256").update(bytes).digest("hex") !== ${JSON.stringify(sha256)}) throw Object.assign(new Error("Obsidian read a different request than the bridge sent (SHA-256 mismatch); nothing was done."), { code: "damaged" }); return ${JSON.stringify(marker)} + JSON.stringify({ok:true,result:await api.request(JSON.parse(new TextDecoder().decode(bytes)))}); } catch(error) { return ${JSON.stringify(marker)} + JSON.stringify({ok:false,error:error.message,code:typeof error.code === "string" ? error.code : ""}); } })()`;
    const { stdout } = await execFile('obsidian', [vault, 'eval', `code=${code}`], { timeout: 120000, maxBuffer: 16 * 1048576 });
    const line = stdout.split(/\r?\n/).find(value => value.includes(marker));
    if (!line) throw new Error('The host returned no protocol result. Inspect Obsidian; do not blindly repeat a write.');
    let value = line.replace(/^=>\s*/, '').trim();
    if (value.startsWith('"')) value = JSON.parse(value);
    const payload = JSON.parse(value.slice(value.indexOf(marker) + marker.length));
    // A plugin error may carry a machine-readable code (for example tie or stale); keep it next to the message.
    if (!payload.ok) throw Object.assign(new Error(payload.error), { code: typeof payload.code === 'string' ? payload.code : '' });
    console.log(JSON.stringify(payload.result ?? null, null, 2));
  } catch (error) {
    console.error(`Orbit agent request${error.code ? ` [${error.code}]` : ''}: ${error.message}`); process.exitCode = 1;
  } finally {
    // The copy holds note text: remove it whether or not the request succeeded.
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}
