import { execFileSync, spawn } from 'node:child_process';

export interface InstallProcessOptions {
  cwd?: string;
  signal?: AbortSignal;
  timeout?: number;
  env?: NodeJS.ProcessEnv;
}

/** Snapshot only numeric process relationships, never command arguments or environment. */
function descendants(root: number): Map<number, number> {
  const found = new Map<number, number>();
  try {
    const output = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,pgid='], {
      encoding: 'utf8', timeout: 1000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const children = new Map<number, { pid: number; group: number }[]>();
    for (const line of output.split('\n').slice(0, 16_384)) {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/u.exec(line);
      if (!match) continue;
      const [, pid, parent, group] = match.map(Number);
      if (pid <= 1 || pid === process.pid) continue;
      const list = children.get(parent) ?? [];
      list.push({ pid, group });
      children.set(parent, list);
    }
    const pending = [root];
    for (let index = 0; index < pending.length; index++) {
      for (const child of children.get(pending[index]) ?? []) {
        if (child.pid === root || found.has(child.pid)) continue;
        found.set(child.pid, child.group);
        pending.push(child.pid);
      }
    }
  } catch { /* Minimal systems may lack ps; the owned group and SIGINT forwarding still apply. */ }
  return found;
}

/** No shell, terminal input, captured installer output, or persistent logs. */
export function runInstallCommand(command: string, args: string[], options: InstallProcessOptions = {}): Promise<{ code: number; killed: boolean }> {
  if (options.signal?.aborted) return Promise.resolve({ code: -1, killed: true });
  return new Promise((resolve, reject) => {
    const grouped = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd: options.cwd, shell: false, detached: grouped, stdio: 'ignore',
      env: { ...process.env, ...options.env, NONINTERACTIVE: '1', HOMEBREW_NO_AUTO_UPDATE: '1',
        HOMEBREW_NO_ANALYTICS: '1', HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_SUDO: '1' },
    });
    let killed = false;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    // Brew gives commands their own process groups. Retain those observed before
    // interrupting the launcher, so its early exit does not orphan known children.
    const tracked = new Map<number, number>();
    const snapshot = () => {
      if (grouped && child.pid) for (const [pid, group] of descendants(child.pid)) tracked.set(pid, group);
    };
    const kill = (signal: NodeJS.Signals) => {
      const send = (pid: number) => { try { process.kill(pid, signal); } catch { /* Already exited. */ } };
      if (!grouped || !child.pid) { try { child.kill(signal); } catch { /* Already exited. */ } return; }
      const groups = new Set([child.pid]);
      for (const [pid, group] of tracked) if (pid === group) groups.add(group);
      for (const group of groups) send(-group);
      for (const [pid, group] of tracked) if (!groups.has(group)) send(pid);
    };
    const abort = () => {
      if (killed) return;
      killed = true;
      snapshot();
      kill('SIGINT'); // Homebrew forwards Interrupt to its command's separate group.
      escalation = setTimeout(() => { snapshot(); kill('SIGKILL'); }, 1000);
    };
    const timeout = setTimeout(abort, options.timeout ?? 15 * 60_000);
    options.signal?.addEventListener('abort', abort, { once: true });
    const cleanup = () => {
      clearTimeout(timeout);
      if (killed) kill('SIGKILL');
      clearTimeout(escalation);
      options.signal?.removeEventListener('abort', abort);
    };
    child.once('error', () => { cleanup(); reject(new Error('The installation command could not be started.')); });
    child.once('close', code => { cleanup(); resolve({ code: code ?? -1, killed }); });
    if (options.signal?.aborted) abort();
  });
}
