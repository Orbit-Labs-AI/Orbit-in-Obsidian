import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { discoverHost } from '../scripts/host-discovery.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));

// Pack a synthetic staging tree, never add privacy probes to the real checkout.
// npm is offline with empty configuration; no credential files or hooks are read.
test('npm tarball admits only explicit runtime, documentation and license files', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'pi-rich-package-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const stage = join(temp, 'source');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const allowed = manifest.files;
  assert.equal(new Set(allowed).size, allowed.length);
  for (const name of allowed) {
    assert.match(name, /^(?:[\w-]+\/)*[\w.-]+$/u, 'Allow exact relative files, not directories or globs');
    assert.ok(!name.split('/').some(part => part.startsWith('.')));
    assert.ok((await lstat(join(root, name))).isFile(), name);
    await mkdir(dirname(join(stage, name)), { recursive: true });
    await copyFile(join(root, name), join(stage, name));
  }
  assert.ok(allowed.includes('package.json'));
  assert.deepEqual(allowed.filter(name => name.startsWith('src/')).sort(),
    (await readdir(join(root, 'src'))).map(name => `src/${name}`).sort(), 'Ship every runtime module and worker');
  const probes = [
    '.npmrc', '.env', 'auth.json', 'settings.json', 'rich-markdown.json',
    '.git/config', '.pi/settings.json', '.pi/background-tasks/fixture.log',
    'sessions/fixture.jsonl', 'history/fixture.jsonl', 'logs/fixture.log',
    'test/fixture.test.mjs', 'scripts/fixture.mjs', 'coverage/index.html',
    'src/fixture.log', 'src/credentials.json', 'src/history.ts', 'src/unlisted.mjs',
    'docs/fixture.log', 'docs/history.md', 'assets/private.png', 'node_modules/unlisted/index.js',
    'package-lock.json', 'install.sh', 'tsconfig.json', 'fixture.tgz',
  ];
  const sentinel = 'SYNTHETIC_PACKAGE_PRIVACY_PROBE_NOT_A_SECRET';
  for (const name of probes) {
    await mkdir(dirname(join(stage, name)), { recursive: true });
    await writeFile(join(stage, name), name === '.npmrc' ? `# ${sentinel}\n` : sentinel);
  }
  const home = join(temp, 'home');
  const agent = join(temp, 'agent');
  await mkdir(home); await mkdir(agent);
  await writeFile(join(temp, 'user.npmrc'), '');
  await writeFile(join(temp, 'global.npmrc'), '');
  const env = {
    PATH: process.env.PATH, HOME: home, TMPDIR: temp,
    PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1',
    npm_config_userconfig: join(temp, 'user.npmrc'),
    npm_config_globalconfig: join(temp, 'global.npmrc'),
    npm_config_cache: join(temp, 'npm-cache'),
  };
  const { stdout } = await exec('npm', ['pack', '--json', '--ignore-scripts', '--offline', '--pack-destination', temp],
    { cwd: stage, env, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 });
  const [packed] = JSON.parse(stdout);
  assert.equal(packed.name, manifest.name);
  assert.equal(packed.version, manifest.version);
  assert.deepEqual(packed.bundled, []);
  assert.deepEqual(packed.files.map(file => file.path).sort(), [...allowed].sort());
  const tarball = join(temp, packed.filename);
  const listing = await exec('tar', ['-tzf', tarball], { env, timeout: 10_000 });
  assert.deepEqual(listing.stdout.trim().split('\n').sort(), allowed.map(name => `package/${name}`).sort());
  // A real node_modules path is essential: Node refuses native TypeScript
  // stripping there, even when the same worker succeeds in a source checkout.
  const unpacked = join(temp, 'node_modules', manifest.name);
  await mkdir(unpacked, { recursive: true });
  await exec('tar', ['-xzf', tarball, '--strip-components=1', '-C', unpacked], { env, timeout: 10_000 });
  for (const name of allowed) {
    const bytes = await readFile(join(unpacked, name));
    assert.deepEqual(bytes, await readFile(join(root, name)), `Packed bytes: ${name}`);
    assert.ok(!bytes.includes(sentinel), `Privacy probe leaked: ${name}`);
  }

  await t.test('extracted package loads through the selected real Pi host and runs local workers', async () => {
    const { sdkPath } = discoverHost();
    // Reuse only this checkout's locked libraries, not source files or a second Pi.
    // A separate release fixture verifies npm installation of the real tarball.
    await symlink(join(root, 'node_modules'), join(unpacked, 'node_modules'), 'dir');
    const result = await exec(process.execPath,
      [join(root, 'test/package-smoke.mjs'), unpacked, sdkPath],
      { cwd: home, env, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 });
    const { VERSION } = await import(pathToFileURL(sdkPath).href);
    assert.ok(result.stdout.includes(`Packed runtime, workers and registration checks passed on Pi ${VERSION}`));
  });
});
