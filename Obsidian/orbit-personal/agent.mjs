#!/usr/bin/env node
import { execFile as run } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const execFile = promisify(run);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const WAIT = 120000;
// Obsidian's CLI server decodes its socket input piece by piece (8 KiB on macOS), so a character split between two pieces
// arrives as U+FFFD. The request therefore never travels through the CLI: the eval code is ASCII only and has Obsidian read
// a private copy of the request, whose SHA-256 it checks before the plugin sees the request. The result comes back the
// same way, as a file written last and atomically, because the CLI may also return before a slow request has ended.
const ascii = value => JSON.stringify(value).replace(/[^\x20-\x7e]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json>\nObsidian must be running with its CLI and Orbit plugins enabled. decision.* goes to Orbit Decisions, notify.* to Orbit Notify, sync.* to Orbit Sync, projects.* to Orbit Projects, everything else to Orbit Identity. The request (UTF-8, at most 1 MiB) reaches Obsidian as a private temporary copy whose SHA-256 Obsidian checks, and the result returns as a file in the same folder; no request or result text passes through the CLI. Requests and results stay local. See CONTRACT.md.');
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
    const id = request.operation.startsWith('decision.') ? 'orbit-decisions' : request.operation.startsWith('notify.') ? 'orbit-notify' : request.operation.startsWith('sync.') ? 'orbit-sync' : request.operation.startsWith('projects.') ? 'orbit-projects' : 'orbit-personal';
    const marker = '__ORBIT_RESULT__';
    staging = await mkdtemp(join(tmpdir(), 'orbit-agent-'));
    const copy = join(staging, 'request.json'), result = join(staging, 'result.json'), sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(copy, bytes, { mode: 0o600, flag: 'wx' });
    const code = `(async () => { const fs = window.require("fs"); let payload; try { const api = app.plugins.plugins[${JSON.stringify(id)}]?.api; if (!api?.request) throw new Error("Enable the current Orbit plugin version first."); const bytes = await fs.promises.readFile(${ascii(copy)}); if (window.require("crypto").createHash("sha256").update(bytes).digest("hex") !== ${JSON.stringify(sha256)}) throw Object.assign(new Error("Obsidian read a different request than the bridge sent (SHA-256 mismatch); nothing was done."), { code: "damaged" }); payload = {ok:true,result:await api.request(JSON.parse(new TextDecoder().decode(bytes)))}; } catch(error) { payload = {ok:false,error:error.message,code:typeof error.code === "string" ? error.code : ""}; } try { fs.writeFileSync(${ascii(result + '.part')}, JSON.stringify(payload)); fs.renameSync(${ascii(result + '.part')}, ${ascii(result)}); } catch { /* The bridge gave up and removed the folder. */ } return ${JSON.stringify(marker)}; })()`;
    let failure = null;
    try { await execFile('obsidian', [vault, 'eval', `code=${code}`], { timeout: WAIT, maxBuffer: 16 * 1048576 }); }
    catch (error) { failure = error; }
    // The CLI may return before the host has finished: the result file, not the CLI's output, is the answer.
    let text = null;
    for (const end = Date.now() + (failure ? 2000 : WAIT); text === null && Date.now() < end;) {
      try { text = await readFile(result, 'utf8'); } catch { await sleep(150); }
    }
    if (text === null) {
      if (failure) throw failure;
      throw new Error('The host returned no protocol result. Inspect Obsidian; do not blindly repeat a write.');
    }
    const payload = JSON.parse(text);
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
