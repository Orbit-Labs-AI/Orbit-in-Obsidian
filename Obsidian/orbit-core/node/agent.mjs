#!/usr/bin/env node
import { execFile as run, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, resolve, win32 } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const { stableCode } = createRequire(import.meta.url)('../runtime/request-errors.js');
const defaultExecFile = promisify(run);
const defaultSleep = ms => new Promise(resolvePromise => setTimeout(resolvePromise, ms));
const WAIT = 120000;
const DEFER_CLEANUP_MS = 60000;
export const STAGING_SAFETY_WARNING = 'The host returned no protocol result. Inspect Obsidian; do not blindly repeat a write.';

export const asciiJson = value => JSON.stringify(value).replace(/[^\x20-\x7e]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function isAbsolutePathLine(line) {
  if (typeof line !== 'string' || !line) return false;
  return posix.isAbsolute(line) || win32.isAbsolute(line);
}

export function pluginIdForOperation(operation, mode = 'auto') {
  const op = String(operation || '');
  if (op.startsWith('notify.')) return 'orbit-notify';
  if (op.startsWith('projects.')) return 'orbit-projects';
  if (op.startsWith('cards.')) return 'orbit-tweet-card';
  if (mode === 'personal') return 'orbit-personal';
  if (op.startsWith('decision.')) return 'orbit-decisions';
  if (op.startsWith('sync.')) return 'orbit-sync';
  return 'orbit-identity';
}

function resolveAutoFallbackExpr(operation, mode) {
  if (mode !== 'auto') return JSON.stringify(pluginIdForOperation(operation, mode));
  const op = String(operation || '');
  if (op.startsWith('notify.')) return '"orbit-notify"';
  if (op.startsWith('projects.')) return '"orbit-projects"';
  if (op.startsWith('cards.')) return '"orbit-tweet-card"';
  if (op.startsWith('decision.')) return '(plugins["orbit-decisions"] ? "orbit-decisions" : "orbit-personal")';
  if (op.startsWith('sync.')) return '(plugins["orbit-sync"] ? "orbit-sync" : "orbit-personal")';
  return '(plugins["orbit-identity"] ? "orbit-identity" : "orbit-personal")';
}

export function buildEvalCode({ operation, mode = 'auto', copyPath, resultPath, sha256, marker = '__ORBIT_RESULT__' }) {
  const targetExpr = resolveAutoFallbackExpr(operation, mode);
  return `(async () => { const fs = window.require("fs"); let payload; try { const plugins = app?.plugins?.plugins || {}; const id = ${targetExpr}; const api = plugins[id]?.api; if (!api?.request) throw Object.assign(new Error("Enable the current Orbit plugin version first."), { code: "PLUGIN_DISABLED" }); const bytes = await fs.promises.readFile(${asciiJson(copyPath)}); if (window.require("crypto").createHash("sha256").update(bytes).digest("hex") !== ${JSON.stringify(sha256)}) throw Object.assign(new Error("Obsidian read a different request than the bridge sent (SHA-256 mismatch); nothing was done."), { code: "damaged" }); payload = { ok: true, result: await api.request(JSON.parse(new TextDecoder().decode(bytes))) }; } catch (error) { const message = error instanceof Error ? error.message : String(error ?? "Unknown error"); const code = error && typeof error === "object" && typeof error.code === "string" ? error.code : ""; const detail = error && typeof error === "object" && typeof error.detail === "string" ? error.detail : ""; payload = { ok: false, error: message, code, detail }; } try { await fs.promises.writeFile(${asciiJson(`${resultPath}.part`)}, JSON.stringify(payload)); await fs.promises.rename(${asciiJson(`${resultPath}.part`)}, ${asciiJson(resultPath)}); } catch { /* The bridge gave up and removed the folder. */ } return ${JSON.stringify(marker)}; })()`;
}

function scheduleDeferredCleanup(dir, delayMs = DEFER_CLEANUP_MS) {
  if (!dir) return;
  try {
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        'import { rm } from "node:fs/promises"; const dir = process.env.ORBIT_CLEANUP_DIR; const ms = Number(process.env.ORBIT_CLEANUP_DELAY_MS) || 60000; setTimeout(() => { rm(dir, { recursive: true, force: true }).catch(() => {}); }, ms);',
      ],
      {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, ORBIT_CLEANUP_DIR: dir, ORBIT_CLEANUP_DELAY_MS: String(delayMs) },
        windowsHide: true,
      },
    );
    child.unref?.();
  } catch {
  }
}

function helpText(defaultMode) {
  if (defaultMode === 'personal') {
    return 'Usage: node agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json>\nObsidian must be running with its CLI and the Orbit plugins enabled. notify.* goes to Orbit Notify, projects.* to Orbit Projects, everything else to Orbit in Obsidian Personal. The request (UTF-8, at most 1 MiB) reaches Obsidian as a private temporary copy whose SHA-256 Obsidian checks, and the result returns as a file in the same folder; no request or result text passes through the CLI. Requests and results stay local.';
  }
  return 'Usage: node agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json> [--mode collab|personal|auto]\nObsidian must be running with its CLI and Orbit plugins enabled. decision.* goes to Orbit Decisions, notify.* to Orbit Notify, sync.* to Orbit Sync, projects.* to Orbit Projects, everything else to Orbit Identity (or Orbit in Obsidian Personal in personal mode). The request (UTF-8, at most 1 MiB) reaches Obsidian as a private temporary copy whose SHA-256 Obsidian checks, and the result returns as a file in the same folder; no request or result text passes through the CLI. Requests and results stay local. See CONTRACT.md.';
}

export function bridgeError(message, code, detail = '') {
  return Object.assign(new Error(message), { code, ...(detail && detail !== code ? { detail } : {}) });
}

export function normalizeFailureReason(error) {
  if (!error) return '';
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export async function runAgentBridge({
  argv = process.argv.slice(2),
  defaultMode = 'auto',
  waitMs = WAIT,
  pollMs = 150,
  failureGraceMs = 2000,
  deferCleanupMs = DEFER_CLEANUP_MS,
  execFile = defaultExecFile,
  sleep = defaultSleep,
  readFileFn = readFile,
  writeFileFn = writeFile,
  mkdtempFn = mkdtemp,
  realpathFn = realpath,
  rmFn = rm,
  deferCleanup = null,
  log = line => console.log(line),
} = {}) {
  if (argv.includes('--help')) {
    log(helpText(defaultMode));
    return null;
  }

  let staging = '';
  let evalDispatched = false;
  let resultRead = false;

  try {
    const flags = {};
    for (let i = 0; i < argv.length; i += 2) {
      const key = argv[i], val = argv[i + 1];
      if (!['--vault', '--path', '--input', '--mode'].includes(key) || !val || flags[key]) {
        throw bridgeError('Use --help for the exact arguments.', 'INVALID_ARGUMENT');
      }
      flags[key] = val;
    }
    if (!flags['--vault'] || !flags['--path'] || !flags['--input']) {
      throw bridgeError('All three named arguments are required.', 'INVALID_ARGUMENT');
    }
    const mode = flags['--mode'] || defaultMode;
    if (!['auto', 'collab', 'personal'].includes(mode)) {
      throw bridgeError('Invalid --mode; expected collab, personal, or auto.', 'INVALID_ARGUMENT');
    }

    const bytes = await readFileFn(flags['--input']);
    if (bytes.length > 1048576) throw bridgeError('Request exceeds 1 MiB.', 'INVALID_ARGUMENT');

    let raw;
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw bridgeError('Request is not valid UTF-8; no request was sent.', 'INVALID_ARGUMENT'); }

    let request;
    try { request = JSON.parse(raw); }
    catch (error) { throw bridgeError(`The request is not JSON: ${normalizeFailureReason(error)}`, 'INVALID_ARGUMENT'); }
    if (!request || typeof request.operation !== 'string') throw bridgeError('A JSON operation is required.', 'INVALID_ARGUMENT');

    const vault = `vault=${flags['--vault']}`;
    let info;
    try { ({ stdout: info } = await execFile('obsidian', [vault, 'vault', 'info=path'], { timeout: 15000, maxBuffer: 1048576 })); }
    catch (error) { throw bridgeError(`The Obsidian CLI did not answer: ${normalizeFailureReason(error)}`, 'TRANSPORT_ERROR', typeof error?.code === 'string' ? error.code : error?.killed ? 'ETIMEDOUT' : ''); }

    const safeRealpath = async target => {
      try { return await realpathFn(target); }
      catch { return win32.isAbsolute(target) ? win32.normalize(target) : resolve(target); }
    };

    const expected = await safeRealpath(flags['--path']);
    const found = String(info || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(isAbsolutePathLine)
      .at(-1);

    const actual = found ? await safeRealpath(found) : '';
    const samePath = actual && (actual === expected || (win32.isAbsolute(actual) && win32.isAbsolute(expected) && actual.toLowerCase() === expected.toLowerCase()));
    if (!samePath) {
      throw bridgeError('Registered vault does not match --path; no request was sent.', 'INVALID_ARGUMENT');
    }

    staging = await mkdtempFn(join(tmpdir(), 'orbit-agent-'));
    const copy = join(staging, 'request.json');
    const result = join(staging, 'result.json');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFileFn(copy, bytes, { mode: 0o600, flag: 'wx' });

    const code = buildEvalCode({
      operation: request.operation,
      mode,
      copyPath: copy,
      resultPath: result,
      sha256,
    });

    let failure = null;
    evalDispatched = true;
    try {
      await execFile('obsidian', [vault, 'eval', `code=${code}`], { timeout: waitMs, maxBuffer: 16 * 1048576 });
    } catch (error) {
      failure = error;
    }

    let text = null;
    const waitUntil = Date.now() + (failure ? failureGraceMs : waitMs);
    do {
      try { text = await readFileFn(result, 'utf8'); }
      catch { if (Date.now() < waitUntil) await sleep(pollMs); }
    } while (text === null && Date.now() < waitUntil);

    if (text === null) {
      const detail = normalizeFailureReason(failure);
      const message = detail ? `${STAGING_SAFETY_WARNING} (${detail})` : STAGING_SAFETY_WARNING;
      const errorCode = failure && typeof failure === 'object' && typeof failure.code === 'string'
        ? failure.code
        : failure?.killed ? 'ETIMEDOUT' : '';
      throw Object.assign(bridgeError(message, 'TRANSPORT_ERROR', errorCode), { cause: failure || undefined });
    }

    resultRead = true;
    const payload = JSON.parse(text);
    if (!payload.ok) {
      const original = typeof payload.code === 'string' ? payload.code : '';
      const detail = typeof payload.detail === 'string' && payload.detail ? payload.detail : original;
      throw bridgeError(typeof payload.error === 'string' ? payload.error : String(payload.error ?? 'Unknown error'), stableCode(original) || 'FAILED', detail);
    }
    const output = payload.result ?? null;
    log(JSON.stringify(output, null, 2));
    return output;
  } finally {
    if (staging) {
      if (evalDispatched && !resultRead) {
        if (typeof deferCleanup === 'function') await deferCleanup(staging);
        else scheduleDeferredCleanup(staging, deferCleanupMs);
      } else {
        await rmFn(staging, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}

export async function runCli(defaultMode = 'auto') {
  try {
    await runAgentBridge({ defaultMode });
  } catch (error) {
    const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code ? ` [${error.code}${typeof error.detail === 'string' && error.detail ? `/${error.detail}` : ''}]` : '';
    const message = normalizeFailureReason(error);
    console.error(`Orbit agent request${code}: ${message}`);
    process.exitCode = 1;
  }
}

export function isMainModule(moduleUrl, entry = process.argv[1]) {
  if (typeof entry !== 'string' || !entry) return false;
  const real = target => { try { return realpathSync(target); } catch { return target; } };
  let modulePath;
  try { modulePath = real(fileURLToPath(moduleUrl)); } catch { return false; }
  return modulePath === real(resolve(entry));
}

if (isMainModule(import.meta.url)) {
  await runCli('auto');
}
