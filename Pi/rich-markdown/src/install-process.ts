import { execFileSync, spawn } from 'node:child_process';

export interface InstallProcessOptions {
  cwd?: string;
  signal?: AbortSignal;
  timeout?: number;
  env?: NodeJS.ProcessEnv;
}

interface ProcessIdentity { pid: number; parent: number; group: number; started: string }

/** Read bounded IDs/start times only, never command arguments or environment. */
function processTable(): Map<number, ProcessIdentity> | undefined {
  try {
    const output = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,lstart='], {
      encoding: 'utf8', timeout: 1000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, LC_ALL: 'C' },
    });
    const found = new Map<number, ProcessIdentity>();
    for (const line of output.split('\n').slice(0, 16_384)) {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s*$/u.exec(line);
      if (!match) continue;
      const [pid, parent, group] = match.slice(1, 4).map(Number);
      if (![pid, parent, group].every(Number.isSafeInteger) || pid <= 1 || pid === process.pid || group <= 1) continue;
      found.set(pid, { pid, parent, group, started: match[4].replace(/\s+/gu, ' ') });
    }
    return found;
  } catch { return undefined; } // Unverifiable descendants must never be signalled from cached IDs.
}

function sameProcess(current: ProcessIdentity | undefined, original: ProcessIdentity): boolean {
  return current?.started === original.started && current.group === original.group;
}

function descendants(table: Map<number, ProcessIdentity>, root: number): Map<number, ProcessIdentity> {
  const children = new Map<number, ProcessIdentity[]>();
  for (const entry of table.values()) {
    const list = children.get(entry.parent) ?? [];
    list.push(entry);
    children.set(entry.parent, list);
  }
  const found = new Map<number, ProcessIdentity>();
  const pending = [root];
  for (let index = 0; index < pending.length; index++) {
    for (const child of children.get(pending[index]) ?? []) {
      if (child.pid === root || found.has(child.pid)) continue;
      found.set(child.pid, child);
      pending.push(child.pid);
    }
  }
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
    const initial = grouped && child.pid ? processTable()?.get(child.pid) : undefined;
    const root = initial?.parent === process.pid && initial.group === child.pid ? initial : undefined;
    let closed = false;
    let killed = false;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    const liveChild = () => !closed && child.exitCode === null && child.signalCode === null;
    // Brew uses separate groups; retain identities across reparenting, not bare PIDs.
    const tracked = new Map<number, ProcessIdentity>();
    const kill = (signal: NodeJS.Signals) => {
      const direct = () => { if (liveChild()) { try { child.kill(signal); } catch { /* Already exited. */ } } };
      if (!grouped || !root) { direct(); return; }
      const table = processTable();
      if (!table) { direct(); return; }
      const rootAlive = liveChild() && sameProcess(table.get(root.pid), root);
      // Never discover children beneath a recycled launcher PID.
      if (rootAlive) for (const [pid, entry] of descendants(table, root.pid)) tracked.set(pid, entry);
      for (const [pid, original] of tracked) if (!sameProcess(table.get(pid), original)) tracked.delete(pid);
      const verified = [...tracked.values(), ...(rootAlive ? [root] : [])];
      // A group needs a freshly verified leader. If it has exited, signal only
      // verified individual survivors, never its stale group number.
      const groups = new Set(verified.filter(entry => entry.pid === entry.group).map(entry => entry.group));
      const send = (pid: number) => { try { process.kill(pid, signal); } catch { /* Already exited. */ } };
      for (const group of groups) send(-group);
      for (const entry of verified) if (!groups.has(entry.group)) send(entry.pid);
    };
    const abort = () => {
      if (killed) return;
      killed = true;
      kill('SIGINT'); // Homebrew forwards Interrupt to its command's separate group.
      escalation = setTimeout(() => kill('SIGKILL'), 1000);
    };
    const timeout = setTimeout(abort, options.timeout ?? 15 * 60_000);
    options.signal?.addEventListener('abort', abort, { once: true });
    const cleanup = () => {
      closed = true;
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
