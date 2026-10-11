// Load the real Pi extensions without credentials, a session or model calls.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-pi-host-'));
try {
  const env = { ...process.env, PI_CODING_AGENT_DIR: dir, PI_OFFLINE: '1' };
  for (const key of ['PI_SESSION_ID', 'PI_SESSION_FILE', 'PI_PROVIDER', 'PI_MODEL', 'PI_REASONING_LEVEL', 'PI_CODING_AGENT_SESSION_DIR']) delete env[key];
  const args = ['--offline', '--no-session', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--no-approve',
    '--extension', fileURLToPath(new URL('../src/pi-policy.mjs', import.meta.url)),
    '--extension', fileURLToPath(new URL('../src/pi-media-extension.ts', import.meta.url)),
    '--extension', fileURLToPath(new URL('../src/pi-conversation-extension.ts', import.meta.url)), '--help'];
  if (process.env.TRANSLATOR_EXTENSION) {
    if (!path.isAbsolute(process.env.TRANSLATOR_EXTENSION) || !fs.existsSync(process.env.TRANSLATOR_EXTENSION)) throw new Error('TRANSLATOR_EXTENSION must name an existing absolute Pi extension path');
    args.splice(args.length - 1, 0, '--extension', process.env.TRANSLATOR_EXTENSION);
    env.TRANSLATOR_PI_BYPASS = '1';
  }
  const result = spawnSync(process.env.PI_EXECUTABLE || 'pi', args, { cwd: dir, env, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0 || /(?:error|failed|cannot find)/i.test(result.stderr || '')) throw new Error('Pi extension loading failed; install a supported Pi CLI and use PI_EXECUTABLE if needed.');
  for (const flag of ['--wechat-model-source', '--wechat-media-dir', '--wechat-media-config', '--wechat-memory-context', '--wechat-control']) {
    if (!result.stdout.includes(flag)) throw new Error(`Pi did not register ${flag}`);
  }
  console.log('Real Pi loaded the runtime, media and conversational memory/control extensions offline; no model call, WeChat request or user configuration change.');
  if (process.env.TRANSLATOR_EXTENSION) console.log('The selected Translator entry also loaded with the gateway bypass enabled.');
} catch (error) {
  console.error(error.message); process.exitCode = 1;
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
