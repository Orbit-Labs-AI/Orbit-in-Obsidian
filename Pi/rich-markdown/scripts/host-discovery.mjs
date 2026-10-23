import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire, globalPaths } from 'node:module';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PI_COMPATIBILITY, supportsPi } from '../src/compatibility.ts';
export { PI_VERSION } from '../src/compatibility.ts';
const SDK = '@earendil-works/pi-coding-agent';
const TUI = '@earendil-works/pi-tui';
const hostHelp = `Install Pi ${PI_COMPATIBILITY} and set PI_SDK_PATH to that installation's ${SDK}/dist/index.js. Required host tests are not skipped.`;

function inputPath(value, home) {
  if (value instanceof URL || value.startsWith('file:')) return fileURLToPath(value);
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return resolve(home, value.slice(2));
  return resolve(value);
}

function requireFile(path) {
  const file = realpathSync(path);
  if (!statSync(file).isFile()) throw new Error(`Not a regular file: ${path}`);
  return file;
}

// Pi's SDK has import-only exports. Search Node's package roots without using
// require.resolve(packageName), executing a CLI, or relying on flat siblings.
function packageEntry(from, name) {
  for (const root of createRequire(from).resolve.paths(name) ?? []) {
    // ESM does not search the legacy CommonJS global folders.
    if (globalPaths.includes(root)) continue;
    const directory = join(root, name);
    if (existsSync(join(directory, 'package.json'))) return join(directory, 'dist/index.js');
  }
}

function cliSdk(env) {
  const names = process.platform === 'win32' ? ['pi', 'pi.cmd', 'pi.exe'] : ['pi'];
  for (const directory of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      let cli;
      try { cli = requireFile(join(directory, name)); } catch { continue; }
      // npm/pnpm launchers can be symlinks into dist/ or dist/bundle/.
      for (let root = dirname(cli); ; root = dirname(root)) {
        try {
          const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
          if (manifest.name === SDK) return join(root, 'dist/index.js');
        } catch { /* Not a package root; keep walking toward the launcher root. */ }
        if (dirname(root) === root) break;
      }
      // npm command shims (not symlinks), including Windows global installs.
      const entry = packageEntry(cli, SDK);
      if (entry) return entry;
    }
  }
}

function sdkEntry({ env, home, from }) {
  if (env.PI_SDK_PATH !== undefined) {
    if (!env.PI_SDK_PATH.trim()) throw new Error('PI_SDK_PATH is empty; it must name dist/index.js.');
    return inputPath(env.PI_SDK_PATH, home);
  }
  const agentDirs = [
    ...(env.PI_CODING_AGENT_DIR ? [inputPath(env.PI_CODING_AGENT_DIR, home)] : []),
    join(home, '.pi/agent'),
  ];
  for (const agentDir of new Set(agentDirs)) {
    const install = join(agentDir, 'install');
    const marker = join(install, 'current-version');
    if (!existsSync(marker)) continue;
    const version = readFileSync(marker, 'utf8').trim();
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version)) {
      throw new Error(`Invalid Pi release marker: ${marker}`);
    }
    // Do not quietly select an older release if the active installation is
    // incompatible or incomplete. PI_SDK_PATH is the explicit escape hatch.
    return join(install, 'releases', version, 'node_modules', SDK, 'dist/index.js');
  }
  const entry = packageEntry(from, SDK) ?? cliSdk(env);
  if (!entry) throw new Error('Pi SDK not found in a managed installation, local node_modules, or on PATH.');
  return entry;
}

function inspectPackage(entry, name, expectedVersion) {
  const path = requireFile(entry);
  if (basename(path) !== 'index.js' || basename(dirname(path)) !== 'dist') {
    throw new Error(`Expected ${name}/dist/index.js, received ${path}`);
  }
  const manifestPath = join(dirname(dirname(path)), 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.name !== name) throw new Error(`Expected package ${name} at ${manifestPath}, found ${manifest.name}`);
  if (!supportsPi(manifest.version) || expectedVersion && manifest.version !== expectedVersion) {
    throw new Error(`Expected ${name} exactly ${expectedVersion ?? PI_COMPATIBILITY}, found ${manifest.version} at ${manifestPath}`);
  }
  return { path, version: manifest.version };
}

/** Resolve paths only: importing this helper never loads Pi or personal settings. */
export function discoverHost({ env = process.env, home = homedir(), from = import.meta.url } = {}) {
  try {
    const { path: sdkPath, version } = inspectPackage(sdkEntry({ env, home, from }), SDK);
    // Resolve from the real SDK path so pnpm stores and linked installs use the
    // SDK's own TUI, not a second copy in the extension's dependency tree.
    const tuiEntry = packageEntry(sdkPath, TUI);
    if (!tuiEntry) throw new Error(`Cannot resolve ${TUI} from the Pi SDK at ${sdkPath}`);
    const { path: tuiPath } = inspectPackage(tuiEntry, TUI, version);
    return { sdkPath, tuiPath };
  } catch (error) {
    throw new Error(`${error.message}\n${hostHelp}`, { cause: error });
  }
}

export function declarationPaths({ sdkPath, tuiPath }) {
  try {
    return Object.fromEntries([[SDK, sdkPath], [TUI, tuiPath]].map(([name, entry]) =>
      [name, [requireFile(entry.replace(/\.js$/, '.d.ts'))]]));
  } catch (error) {
    throw new Error(`Pi declaration files are missing: ${error.message}\n${hostHelp}`, { cause: error });
  }
}

/** The real Translator card is required regression coverage, never a stub/skip. */
export function resolveTranslatorCard({
  env = process.env,
  home = homedir(),
  repositoryCard = new URL('../../../Hooks/translator/pi/card.mjs', import.meta.url),
} = {}) {
  try {
    if (env.PI_TRANSLATOR_CARD_PATH !== undefined && !env.PI_TRANSLATOR_CARD_PATH.trim()) {
      throw new Error('PI_TRANSLATOR_CARD_PATH is empty.');
    }
    return requireFile(inputPath(env.PI_TRANSLATOR_CARD_PATH ?? repositoryCard, home));
  } catch (error) {
    throw new Error(`Translator card required for regression tests: ${error.message}\n` +
      'Use the repository Hooks/translator/pi/card.mjs, or set PI_TRANSLATOR_CARD_PATH to a standalone Translator installation\'s pi/card.mjs. These regressions are not skipped.',
    { cause: error });
  }
}
