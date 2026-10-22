#!/usr/bin/env node
import { execFile as run } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, realpath } from 'node:fs/promises';
const execFile = promisify(run);
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json>\nObsidian must be running with its CLI and Orbit plugins enabled. decision.* goes to Orbit Decisions, notify.* to Orbit Notify, sync.* to Orbit Sync, everything else to Orbit Identity. Requests and results stay local. See CONTRACT.md.');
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
    const marker = '__ORBIT_RESULT__';
    const code = `(async () => { try { const api = app.plugins.plugins[${JSON.stringify(id)}]?.api; if (!api?.request) throw new Error("Enable the current Orbit plugin version first."); return ${JSON.stringify(marker)} + JSON.stringify({ok:true,result:await api.request(${JSON.stringify(request)})}); } catch(error) { return ${JSON.stringify(marker)} + JSON.stringify({ok:false,error:error.message,code:typeof error.code === "string" ? error.code : ""}); } })()`;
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
  }
}
