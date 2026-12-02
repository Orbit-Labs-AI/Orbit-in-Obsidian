import { lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverHost } from './host-discovery.mjs';

// Links the Pi SDK and its TUI that `npm run check` type-checks against into node_modules/, so an
// editor or language server resolves the host-provided imports through tsconfig.json as well. The
// links are local and ignored by Git; `npm ci` removes them, so run this again after it.
const root = fileURLToPath(new URL('..', import.meta.url));
const { sdkPath, tuiPath } = discoverHost();
// Each entry is <package>/dist/index.js; the package folder is two levels up.
const hosts = [['@earendil-works/pi-coding-agent', sdkPath], ['@earendil-works/pi-tui', tuiPath]];

for (const [name, entry] of hosts) {
  const path = join(root, 'node_modules', ...name.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  let replace = true;
  try {
    replace = lstatSync(path).isSymbolicLink();
  } catch {
    // The link does not exist yet.
  }
  if (!replace) continue;
  rmSync(path, { force: true });
  symlinkSync(dirname(dirname(entry)), path, 'dir');
}
process.stdout.write(`Linked ${hosts.length} host packages from ${dirname(dirname(sdkPath))} into node_modules/\n`);
