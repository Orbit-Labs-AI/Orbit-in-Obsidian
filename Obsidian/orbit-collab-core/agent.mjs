#!/usr/bin/env node
import { execFile as run } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const execFile = promisify(run);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const WAIT = 120000;
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json>\nObsidian must be running with its CLI and Orbit plugins enabled. decision.* goes to Orbit Decisions, notify.* to Orbit Notify, sync.* to Orbit Sync, everything else to Orbit Identity. Requests and results stay local: they pass through a private temporary folder that is removed afterwards. See CONTRACT.md.');
} else {
  try {
    const flags = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--vault', '--path', '--input'].includes(args[i]) || !args[i + 1] || flags[args[i]]) throw new Error('Use --help for the exact arguments.');
      flags[args[i]] = args[i + 1];
    }
    if (!flags['--vault'] || !flags['--path'] || !flags['--input']) throw new Error('All three named arguments are required.');
    const raw = await readFile(flags['--input'], 'utf8');
    if (Buffer.byteLength(raw) > 1048576) throw new Error('Request exceeds 1 MiB.');
    const request = JSON.parse(raw);
    if (!request || typeof request.operation !== 'string') throw new Error('A JSON operation is required.');
    const vault = `vault=${flags['--vault']}`;
    const { stdout: info } = await execFile('obsidian', [vault, 'vault', 'info=path'], { timeout: 15000, maxBuffer: 1048576 });
    const expected = await realpath(flags['--path']);
    const found = info.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('/')).at(-1);
    if (!found || await realpath(found) !== expected) throw new Error('Registered vault does not match --path; no request was sent.');
    const id = request.operation.startsWith('decision.') ? 'orbit-decisions' : request.operation.startsWith('notify.') ? 'orbit-notify' : request.operation.startsWith('sync.') ? 'orbit-sync' : 'orbit-identity';
    // The request and its result never travel in the CLI's code argument: the CLI drops a long argument, turns \n and \t
    // into real characters, can damage multibyte text and may return before a slow request ends. The argument carries
    // only the two file paths, base64-encoded; the host reads the request and writes the result (atomically) itself.
    const folder = await mkdtemp(path.join(tmpdir(), 'orbit-agent-'));
    try {
      const input = path.join(folder, 'request.json'), output = path.join(folder, 'result.json');
      await writeFile(input, JSON.stringify(request), { mode: 0o600 });
      const files = Buffer.from(JSON.stringify([input, output]), 'utf8').toString('base64');
      const code = `(async () => { const fs = require("fs"); const [input, output] = JSON.parse(Buffer.from(${JSON.stringify(files)}, "base64").toString("utf8")); let payload; try { const api = app.plugins.plugins[${JSON.stringify(id)}]?.api; if (!api?.request) throw new Error("Enable the current Orbit plugin version first."); payload = {ok:true,result:await api.request(JSON.parse(fs.readFileSync(input, "utf8")))}; } catch(error) { payload = {ok:false,error:error.message,code:typeof error.code === "string" ? error.code : ""}; } fs.writeFileSync(output + ".part", JSON.stringify(payload)); fs.renameSync(output + ".part", output); return "orbit-agent-done"; })()`;
      let failure = null;
      try { await execFile('obsidian', [vault, 'eval', `code=${code}`], { timeout: WAIT, maxBuffer: 16 * 1048576 }); }
      catch (error) { failure = error; }
      // The CLI may return before the host has finished: wait for the result file, not for the CLI's output.
      let text = null;
      for (const end = Date.now() + (failure ? 2000 : WAIT); text === null && Date.now() < end;) {
        try { text = await readFile(output, 'utf8'); } catch { await sleep(150); }
      }
      if (text === null) {
        if (failure) throw failure;
        throw new Error('The host returned no protocol result. Inspect Obsidian; do not blindly repeat a write.');
      }
      const payload = JSON.parse(text);
      // A plugin error may carry a machine-readable code (for example tie or stale); keep it next to the message.
      if (!payload.ok) throw Object.assign(new Error(payload.error), { code: typeof payload.code === 'string' ? payload.code : '' });
      console.log(JSON.stringify(payload.result ?? null, null, 2));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  } catch (error) {
    console.error(`Orbit agent request${error.code ? ` [${error.code}]` : ''}: ${error.message}`); process.exitCode = 1;
  }
}
