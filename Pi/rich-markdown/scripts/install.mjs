#!/usr/bin/env node
import { constants, accessSync, existsSync, lstatSync, statSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { discoverHost } from './host-discovery.mjs';

const NAME = 'fhgs-pi-rich-markdown';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILES = ['index.ts', 'package.json', 'package-lock.json', 'tsconfig.json', 'install.sh',
  'README.md', 'README.zh-CN.md', 'CHANGELOG.md', 'CHANGELOG.zh-CN.md', '.gitignore'];
const DIRS = ['src', 'assets', 'scripts', 'docs', 'test'];
const HELP = `Rich Markdown guided installer (Node.js 22.19+, Pi with compatible runtime APIs)
Usage: ./install.sh [--check] [--yes] [--with-ghostty | --without-ghostty] [--dir PATH]
  --check             Inspect only: no writes, network, commands, or prompts.
  --yes               Approve the plugin copy, pinned dependencies, and personal registration.
  --with-ghostty      Separately approve optional Ghostty installation if it is needed and supported.
  --without-ghostty   Skip the optional terminal offer.
  --dir PATH          Fresh stable directory outside Git (default: <agent-dir>/local/rich-markdown-<version>).
No terminal installation occurs on plugin load or from --yes alone. Non-interactive use requires --yes.
Already installed Ghostty or Kitty is reused. Homebrew itself and other Pi plugins are never installed.`;

export function parseOptions(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--check') options.check = true;
    else if (arg === '--yes') options.yes = true;
    else if (arg === '--with-ghostty') options.ghostty = true;
    else if (arg === '--without-ghostty') options.withoutGhostty = true;
    else if (arg === '--dir' && args[i + 1] && !args[i + 1].startsWith('--')) options.directory = args[++i];
    else throw new Error(`Unknown or incomplete option: ${JSON.stringify(arg)}. Use --help.`);
  }
  if (options.ghostty && options.withoutGhostty) throw new Error('Choose --with-ghostty or --without-ghostty, not both.');
  return options;
}

export function supportedNode(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || major === 22 && minor >= 19;
}

function readText(file, maximum = 2 * 1024 * 1024) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > maximum) throw new Error(`Expected a bounded regular file: ${JSON.stringify(file)}`);
  return readFileSync(file, 'utf8');
}
function json(file) {
  try { return JSON.parse(readText(file).replace(/^\uFEFF/u, '')); }
  catch { throw new Error(`Could not read package metadata: ${JSON.stringify(file)}`); }
}
function digest(file) { return createHash('sha256').update(readFileSync(file)).digest('hex'); }
function localPath(value, base, home) {
  // Pi accepts local file URLs. Decode before the local/UNC checks, never fetch a URL.
  if (typeof value === 'string' && value.startsWith('file://')) value = fileURLToPath(value);
  if (typeof value !== 'string' || !value || /[\x00-\x1f\x7f-\x9f\\]/u.test(value) || value.startsWith('//')) {
    throw new Error('Use a local path without control characters or network/UNC syntax.');
  }
  let expanded = value;
  if (value === '~') expanded = home;
  else if (value.startsWith('~/')) expanded = join(home, value.slice(2));
  return resolve(base, expanded);
}
function samePath(a, b) {
  try { return realpathSync(a) === realpathSync(b); } catch { return resolve(a) === resolve(b); }
}
function canonicalDestination(destination) {
  let existing = destination;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  return resolve(realpathSync(existing), relative(existing, destination));
}
export function findNpm(env = process.env) {
  const path = typeof env.PATH === 'string' && env.PATH.length <= 32768 ? env.PATH : '';
  for (const directory of new Set([...path.split(':', 64), dirname(process.execPath)])) {
    if (!isAbsolute(directory) || directory.startsWith('//') || /[\x00-\x1f\x7f-\x9f]/u.test(directory)) continue;
    const candidate = join(directory, 'npm');
    try { if (statSync(candidate).isFile()) { accessSync(candidate, constants.X_OK); return candidate; } } catch { /* Try next absolute location. */ }
  }
  throw new Error('npm was not found. Use the npm supplied by your Node.js installation; no package manager is installed automatically.');
}
function packageDirectory(path) {
  try { if (statSync(path).isDirectory()) return path; } catch { /* A missing entry file can still have package metadata. */ }
  return /\.(?:ts|[cm]?js)$/u.test(path) ? dirname(path) : path;
}
function inGit(directory) {
  for (let path = resolve(directory); ; path = dirname(path)) {
    if (existsSync(join(path, '.git'))) return true;
    if (path === dirname(path)) return false;
  }
}

/** Copy only the package, never node_modules, Git metadata, settings, or task logs. */
export function bundleFiles(root) {
  const files = [];
  function add(name, from = join(root, name)) {
    const stat = lstatSync(from);
    if (stat.isDirectory()) {
      for (const child of readdirSync(from).sort()) add(`${name}/${child}`, join(from, child));
    } else {
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('Source bundle contains a symlink, special file, or oversized file.');
      files.push({ name, from, hash: digest(from), mode: stat.mode & 0o777 });
    }
  }
  for (const name of [...FILES, ...DIRS]) if (existsSync(join(root, name))) add(name);
  add('LICENSE', existsSync(join(root, 'LICENSE')) ? join(root, 'LICENSE') : resolve(root, '../../LICENSE'));
  return files;
}

export function bundleMatches(target, files) {
  try {
    if (!lstatSync(target).isDirectory()) return false;
    // Target-parent aliases are supported; links within the bundle are not.
    const root = realpathSync(target);
    return files.every(file => {
      const parts = file.name.split('/');
      if (parts.some(part => !part || part === '.' || part === '..')) return false;
      let path = root;
      for (const [index, part] of parts.entries()) {
        path = join(path, part);
        const stat = lstatSync(path);
        if (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) return false;
        const fromRoot = relative(root, realpathSync(path));
        if (!fromRoot || fromRoot === '..' || fromRoot.startsWith('../') || isAbsolute(fromRoot)) return false;
      }
      return digest(path) === file.hash;
    });
  } catch { return false; }
}

/** Read installed metadata, not executable package code. Missing peers are intentional. */
export function missingDependencies(target, lock, platform = process.platform, arch = process.arch) {
  const missing = [];
  for (const [name, entry] of Object.entries(lock.packages ?? {})) {
    if (!name || entry.dev || entry.optional || entry.peer) continue;
    if (!name.startsWith('node_modules/') || name.split('/').some(part => part === '..' || part === '.')) {
      throw new Error('Unsupported package-lock path.');
    }
    try { if (json(join(target, name, 'package.json')).version !== entry.version) missing.push(name); }
    catch { missing.push(name); }
  }
  const nativePrefix = `node_modules/@resvg/resvg-js-${platform}-${arch}`;
  const native = Object.keys(lock.packages ?? {}).filter(name => name === nativePrefix || name.startsWith(`${nativePrefix}-`));
  if (!native.some(name => {
    try { return json(join(target, name, 'package.json')).version === lock.packages[name].version; } catch { return false; }
  })) missing.push('native Resvg rasterizer');
  for (const name of ['pi-coding-agent', 'pi-tui']) {
    if (existsSync(join(target, 'node_modules/@earendil-works', name))) {
      throw new Error('The target contains duplicate Pi peers. Choose a fresh directory; the installer will not delete that tree.');
    }
  }
  return missing;
}

export function parseSettings(raw) {
  let value;
  try { value = raw === undefined ? {} : JSON.parse(raw.replace(/^\uFEFF/u, '')); }
  catch { throw new Error('Personal Pi settings are malformed; nothing will be overwritten.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.packages !== undefined && !Array.isArray(value.packages)) {
    throw new Error('Personal Pi settings are malformed; nothing will be overwritten.');
  }
  if ((value.packages ?? []).length > 512 || (value.packages ?? []).some(entry =>
    typeof entry !== 'string' && !(entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.source === 'string'))) {
    throw new Error('Personal package declarations are unsupported; review them manually.');
  }
  return value;
}

function knownLocalPackage(source, agentDir, home) {
  if (!source.startsWith('file://') && /^[a-z][\w+.-]*:/iu.test(source)) return undefined;
  try {
    const path = localPath(source, agentDir, home);
    return json(join(packageDirectory(path), 'package.json')).name === NAME ? path : undefined;
  } catch { return undefined; }
}

export function rejectExplicitExtension(settings, agentDir, home) {
  if (settings.extensions === undefined) return;
  if (!Array.isArray(settings.extensions) || settings.extensions.length > 512 || settings.extensions.some(item => typeof item !== 'string')) {
    throw new Error('Personal extension declarations are unsupported; review them manually.');
  }
  for (const source of settings.extensions) {
    if (/^[-!]/u.test(source)) continue;
    if (knownLocalPackage(source.replace(/^\+/u, ''), agentDir, home)) {
      throw new Error('A personal extensions entry already loads Rich Markdown. Migrate that entry manually before adding a package registration; no duplicate will be installed.');
    }
  }
}

export function richRegistrations(settings, agentDir, home) {
  const found = [];
  for (const [index, entry] of (settings.packages ?? []).entries()) {
    const source = typeof entry === 'string' ? entry : entry.source;
    const path = knownLocalPackage(source, agentDir, home);
    const own = Boolean(path) || source === `npm:${NAME}` || source.startsWith(`npm:${NAME}@`);
    if (own) found.push({ index, entry, source, path });
  }
  if (found.length > 1) throw new Error('Multiple personal Rich Markdown registrations exist. Resolve the duplicates before installing.');
  return found;
}

/** Compute from the latest settings under Pi's own lock, preserving other packages and resource filters. */
export function registerPackage({ storage, target, agentDir, home, expected }) {
  let backup;
  let changed = false;
  storage.withLock('global', raw => {
    const settings = parseSettings(raw);
    rejectExplicitExtension(settings, agentDir, home);
    const current = richRegistrations(settings, agentDir, home);
    if (JSON.stringify(current.map(item => item.entry)) !== JSON.stringify(expected.map(item => item.entry))) {
      throw new Error('Rich Markdown registration changed during installation. Rerun to review the new plan.');
    }
    const previous = current[0];
    if (previous?.path && samePath(previous.path, target)) return undefined;
    const packages = [...(settings.packages ?? [])];
    if (previous) packages[previous.index] = typeof previous.entry === 'string' ? target : { ...previous.entry, source: target };
    else packages.push(target);
    if (raw !== undefined) {
      const directory = join(agentDir, 'backups');
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      backup = join(directory, `rich-markdown-install-${randomUUID()}.json`);
      writeFileSync(backup, raw, { mode: 0o600, flag: 'wx' });
    }
    changed = true;
    return JSON.stringify({ ...settings, packages }, null, 2) + '\n';
  });
  return { changed, backup };
}

async function ask(question, signal) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^(?:y|yes)$/iu.test((await input.question(`${question} [y/N] `, { signal })).trim()); }
  finally { input.close(); }
}

export async function install(options, dependencies = {}) {
  const { root = ROOT, home = homedir(), env = process.env, log = console.log, signal,
    host = discoverHost, platform = process.platform } = dependencies;
  const confirm = dependencies.confirm ?? (question => ask(question, signal));
  const checkCancellation = () => { if (signal?.aborted) throw new Error('Installer cancelled. Any completed package-manager changes are retained.'); };
  checkCancellation();
  if (!supportedNode(process.versions.node)) throw new Error('Node.js 22.19 or newer is required. No runtimes are installed automatically.');
  if (!['darwin', 'linux'].includes(platform)) throw new Error('The guided installer supports macOS/Linux only; use the documented manual installation.');
  const { inspectTerminalSetup } = await import('../src/setup.ts');
  const { offerTerminalInstallation, installationCommand } = await import('../src/setup-install.ts');
  const { runInstallCommand } = await import('../src/install-process.ts');
  const inspect = dependencies.inspect ?? (() => inspectTerminalSetup({ platform, home, env }));
  const run = dependencies.run ?? runInstallCommand;
  const manifest = json(join(root, 'package.json'));
  const lock = json(join(root, 'package-lock.json'));
  if (manifest.name !== NAME || !/^\d+\.\d+\.\d+$/u.test(manifest.version) || lock.version !== manifest.version ||
      lock.packages?.['']?.version !== manifest.version ||
      JSON.stringify(lock.packages?.['']?.dependencies) !== JSON.stringify(manifest.dependencies)) {
    throw new Error('The source manifest and pinned lockfile do not match.');
  }
  const resolvedHost = host({ env, home, from: pathToFileURL(join(root, 'package.json')).href });
  const agentDir = localPath(env.PI_CODING_AGENT_DIR ?? join(home, '.pi/agent'), process.cwd(), home);
  const target = canonicalDestination(localPath(options.directory ?? join(agentDir, `local/rich-markdown-${manifest.version}`), process.cwd(), home));
  if (inGit(target)) throw new Error('Choose a stable installation directory outside every Git checkout.');
  const fromSource = relative(realpathSync(root), target);
  if (fromSource && fromSource !== '..' && !fromSource.startsWith('../') && !isAbsolute(fromSource)) {
    throw new Error('Choose a stable directory outside the source package, not a nested copy.');
  }
  const files = bundleFiles(root);
  const existed = existsSync(target);
  if (existed && !bundleMatches(target, files)) throw new Error('The target already contains a different or incomplete source copy. Nothing will be overwritten; choose a fresh --dir.');
  const settingsPath = join(agentDir, 'settings.json');
  const before = parseSettings(existsSync(settingsPath) ? readText(settingsPath) : undefined);
  rejectExplicitExtension(before, agentDir, home);
  const expected = richRegistrations(before, agentDir, home);
  const missing = missingDependencies(target, lock, platform);
  if (missing.length && expected[0]?.path && samePath(packageDirectory(expected[0].path), target)) {
    throw new Error('The registered installation has incomplete dependencies. Choose a fresh --dir instead of modifying a potentially running copy.');
  }
  if (missing.length && existsSync(join(target, 'node_modules')) && lstatSync(join(target, 'node_modules')).isSymbolicLink()) {
    throw new Error('The target links to another dependency tree. Choose a fresh --dir; linked dependencies are not repaired in place.');
  }
  const npm = missing.length ? dependencies.npm ?? findNpm(env) : undefined;
  const terminal = await inspect();
  const hostVersion = json(join(dirname(resolvedHost.sdkPath), '../package.json')).version;
  log(`Rich Markdown ${manifest.version}; Node ${process.versions.node}; Pi SDK ${hostVersion} detected.`);
  log('Pi version numbers do not gate support. Runtime API checks and conflict detection determine compatibility when the plugin loads.');
  log(`Stable copy: ${JSON.stringify(target)} (${existed ? 'matching source already present' : 'new directory'}).`);
  log(`Renderer dependencies: ${missing.length ? `${missing.length} missing/incompatible; install from package-lock.json` : 'installed; skip dependency installation'}. No other Pi plugins are required.`);
  log(`Personal registration: ${expected.length ? 'reuse or replace only the existing Rich Markdown entry; retain its filters' : 'add one Rich Markdown entry'}.`);
  log(terminal.reason);
  if (terminal.terminals.length) log(`Installed compatible terminals: ${terminal.terminals.map(item => item.name).join(', ')}.`);
  if (terminal.install) log(`Optional terminal: ${installationCommand(terminal.install)} (separate consent).`);
  else for (const line of terminal.guidance) log(line);
  if (options.check) { log('Check only: no files, settings, applications, or dependencies were changed.'); return { status: 'checked' }; }
  if (!options.yes && !await confirm('Install this stable copy, its required dependencies, and its personal Pi registration?')) {
    log('Plugin installation cancelled. Non-interactive installation requires --yes; Ghostty needs separate consent.');
    return { status: 'cancelled' };
  }
  // Optional approval belongs to this invocation only. --yes never grants it.
  const wantGhostty = !options.withoutGhostty && (options.ghostty || Boolean(terminal.install) && !options.yes &&
    await confirm(`Also install optional Ghostty with ${installationCommand(terminal.install)}? This downloads an external app and may install Homebrew dependencies`));
  checkCancellation();
  if (!existed) {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    mkdirSync(target, { mode: 0o700 });
    for (const file of files) {
      const destination = join(target, file.name);
      mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      copyFileSync(file.from, destination, constants.COPYFILE_EXCL);
    }
  }
  if (!bundleMatches(target, files)) throw new Error('The package source changed during installation. Pi registration is unchanged; choose a fresh copy.');
  if (missing.length) {
    log('Installing pinned renderer dependencies (up to 15 minutes; no lifecycle scripts or duplicate Pi peers).');
    const result = await run(npm, ['ci', '--omit=dev', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund'], { cwd: target, env, signal });
    if (result.code !== 0 || result.killed || missingDependencies(target, lock, platform).length) {
      throw new Error('Dependency installation failed. Pi registration is unchanged. The stable directory is retained for inspection; retry there or choose a fresh --dir.');
    }
  }
  checkCancellation();
  log('Checking the installed rasterizer with a synthetic formula; no model request.');
  const smoke = await run(process.execPath, ['--input-type=module', '-e',
    "const {typesetCells}=await import('./src/math-worker.mjs'); const result=typesetCells({source:'x^2',foreground:'#ffffff',mode:'display',cellWidthPx:9,cellHeightPx:18,maxColumns:40,maxRows:8}); if(Buffer.from(result.data,'base64').subarray(1,4).toString()!=='PNG')process.exit(1);"], { cwd: target, env, signal, timeout: 30_000 });
  if (smoke.code !== 0 || smoke.killed) throw new Error('The installed rasterizer failed its smoke check. Pi registration is unchanged.');
  if (!bundleMatches(target, files)) throw new Error('The stable source changed during verification. Pi registration is unchanged.');
  checkCancellation();
  mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  // Ensure Pi's storage takes the existing-file lock, including on a first installation.
  try { writeFileSync(settingsPath, '{}\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  readText(settingsPath); // Refuse symlinks/special files before Pi writes this personal file.
  const storage = dependencies.storage ?? new (await import(pathToFileURL(join(dirname(resolvedHost.sdkPath), 'core/settings-manager.js')).href)).FileSettingsStorage(root, agentDir);
  checkCancellation();
  const registered = registerPackage({ storage, target, agentDir, home, expected });
  log(registered.changed ? 'Registered one stable Rich Markdown package; other settings and package filters are preserved.' : 'Already registered; no settings write needed.');
  if (registered.backup) log(`Private settings backup: ${JSON.stringify(registered.backup)}`);
  if (wantGhostty) {
    const result = await offerTerminalInstallation({ inspect, run, signal,
      confirm: async recipe => Boolean(terminal.install && JSON.stringify(recipe) === JSON.stringify(terminal.install)),
      progress: () => log('Installing optional Ghostty (up to 15 minutes; no automatic Homebrew update).'),
    });
    log(result.message);
    for (const line of result.report.guidance) log(line);
  } else log('Optional terminal installation skipped. You can later run /rich-markdown setup install.');
  log('Run /reload in Pi, then /rich-markdown setup and /rich-markdown demo math. Installing a terminal does not move this session into it.');
  return { status: 'installed', target, ...registered };
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.help) console.log(HELP);
    else {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      process.on('SIGINT', cancel);
      process.on('SIGTERM', cancel);
      try { await install(options, { signal: controller.signal }); }
      finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
    }
  } catch (error) {
    // Do not print child-process output, settings, or credentials from registry errors.
    console.error(`Rich Markdown installer: ${error instanceof Error ? error.message : 'installation failed'}`);
    process.exitCode = 1;
  }
}
