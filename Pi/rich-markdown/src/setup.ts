import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { posix } from 'node:path';

export interface TerminalSetup {
  platform: NodeJS.Platform;
  terminals: { name: 'Ghostty' | 'Kitty'; path: string }[];
  /** An environment hint, not a graphics probe or a check of Pi's image settings. */
  usingCapableTerminal: boolean;
  brew?: string;
  reason: string;
  /** A recipe only: the caller must obtain explicit consent before executing it. */
  install?: { command: string; args: string[] };
  guidance: string[];
}

export interface TerminalSetupOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Overrides the regular-file plus X_OK probe; must not execute the candidate. */
  isExecutable?: (path: string) => Promise<boolean>;
}

const GUIDE = 'https://ghostty.org/docs/install/binary';

function absolutePath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && posix.isAbsolute(value) &&
    !value.startsWith('//') && !/[\x00-\x1f\x7f-\x9f]/u.test(value);
}

async function executableFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch { return false; }
}

/** Inspect only named executables. Never launch apps, run commands, or read configuration. */
export async function inspectTerminalSetup(options: TerminalSetupOptions = {}): Promise<TerminalSetup> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const text = (key: string): string => {
    const value = env[key];
    return typeof value === 'string' ? value : '';
  };
  // Malformed but present SSH/multiplexer markers are treated conservatively.
  const present = (key: string): boolean => env[key] != null && env[key] !== '';
  const program = text('TERM_PROGRAM').toLowerCase();
  const term = text('TERM').toLowerCase();
  const multiplexed = present('TMUX') || present('STY') || /^(?:tmux|screen)/u.test(term) ||
    program === 'tmux' || program === 'screen';
  const remote = ['SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY'].some(present);
  const supported = platform === 'darwin' || platform === 'linux';
  // A named different terminal takes precedence over possibly inherited markers.
  const rexHint = program === 'rex' || !program && term === 'xterm-rex';
  const capableHint = program === 'ghostty' || program === 'kitty' || rexHint || !program && (
    term === 'xterm-ghostty' || term === 'xterm-kitty' || /^\d+$/u.test(text('KITTY_WINDOW_ID')) ||
    absolutePath(text('GHOSTTY_RESOURCES_DIR')));
  const result: TerminalSetup = {
    platform, terminals: [], usingCapableTerminal: supported && !multiplexed && capableHint,
    reason: '', guidance: [],
  };
  const probe = options.isExecutable ?? executableFile;
  const firstExecutable = async (paths: string[]): Promise<string | undefined> => {
    for (const path of new Set(paths)) {
      if (!absolutePath(path)) continue;
      try { if (await probe(path) === true) return path; } catch { /* Unavailable candidate. */ }
    }
    return undefined;
  };

  if (supported) {
    // At most 64 PATH fields, 32,768 characters total, 4096 per candidate. No relative/UNC paths.
    const path = text('PATH');
    const directories = path.length <= 32768 ? [...new Set(path.split(':', 64)
      .filter(absolutePath).map(directory => posix.normalize(directory)))] : [];
    const appRoots = ['/Applications'];
    if (platform === 'darwin') {
      const home = options.home ?? (text('HOME') || homedir());
      if (absolutePath(home)) appRoots.push(posix.join(home, 'Applications'));
    }
    for (const name of ['Ghostty', 'Kitty'] as const) {
      const binary = name.toLowerCase();
      const candidates = directories.map(directory => posix.join(directory, binary));
      if (platform === 'darwin') {
        const bundles = name === 'Ghostty' ? ['Ghostty.app'] : ['kitty.app', 'Kitty.app'];
        for (const root of appRoots) for (const bundle of bundles) {
          candidates.push(posix.join(root, bundle, 'Contents/MacOS', binary));
        }
      }
      const path = await firstExecutable(candidates);
      if (path) result.terminals.push({ name, path }); // Report only the first location per terminal.
    }
    if (platform === 'darwin') {
      const brew = await firstExecutable([
        ...directories.map(directory => posix.join(directory, 'brew')),
        '/opt/homebrew/bin/brew', '/usr/local/bin/brew',
      ]);
      if (brew) result.brew = brew;
    }
  }

  if (multiplexed) {
    result.guidance.push('Rich Markdown uses text math in tmux/screen. Run Pi directly in Ghostty or Kitty outside the multiplexer.');
  }
  if (program === 'apple_terminal') {
    result.guidance.push('Apple Terminal cannot display these graphics; installing another terminal does not change it. Do not force PI_IMAGE_PROTOCOL.');
  }
  if (remote) {
    result.reason = 'SSH session: no desktop terminal installation is offered on this remote host.';
    result.guidance.push('If needed, install Ghostty or Kitty on your local desktop, not the SSH host, then reconnect from that terminal.');
  } else if (!supported) {
    result.reason = 'This platform has no supported automatic desktop terminal setup.';
    result.guidance.push('Consult the official guide for platform availability; use a supported macOS/Linux desktop. No installation is planned here.');
  } else if (result.usingCapableTerminal) {
    result.reason = rexHint
      ? 'The environment identifies a direct Rex session; no installation is needed.'
      : 'The environment identifies a direct Ghostty or Kitty session; no installation is needed.';
    result.guidance.push('Rendering still depends on actual graphics support and Pi image settings; environment detection alone is not a guarantee.');
  } else if (result.terminals.length) {
    result.reason = 'Ghostty or Kitty is already installed; no additional terminal installation is needed.';
  } else if (platform === 'darwin' && result.brew) {
    result.reason = 'No Ghostty or Kitty executable was found in the checked locations; Homebrew is available.';
    result.install = { command: result.brew, args: ['install', '--cask', 'ghostty'] };
    result.guidance.push('Installing Ghostty is optional and requires explicit consent. The Homebrew cask repackages the official signed DMG.');
  } else if (platform === 'darwin') {
    result.reason = 'No Ghostty or Kitty executable or Homebrew was found in the checked locations.';
    result.guidance.push('Install Ghostty manually from the official signed macOS DMG if desired; this planner does not install Homebrew.');
  } else {
    result.reason = 'No Ghostty or Kitty executable was found in the checked PATH locations.';
    result.guidance.push('On Linux, choose a distro/community package using the official guide; packages and support vary. No repositories are added and no sudo command is run.');
  }
  if (supported && !remote && !result.usingCapableTerminal) {
    result.guidance.push('Open Ghostty or Kitty yourself, return to the same folder, and run pi --continue outside tmux/screen.');
  }
  if (multiplexed) result.reason = `This session is inside tmux/screen. ${result.reason}`;
  result.guidance.push(`Official Ghostty installation guide: ${GUIDE}`);
  return result;
}
