import { createClock } from "./clock.mjs";
import { createMemoryDisk, openFolderDisk } from "./disk.mjs";
import { createDom } from "./dom.mjs";
import { createGitRunner } from "./git.mjs";
import { createNetwork } from "./network.mjs";
import { createObsidian } from "./obsidian.mjs";

const eventRefs = source => Object.values(source?._ ?? {}).flat();

export async function compose(options = {}) {
  const { git, vault, plugins = [] } = options;
  const clock = options.clock ?? vault?.clock ?? options.dom?.clock ?? options.disk?.clock ?? options.network?.clock ?? createClock();
  const network = options.network ?? createNetwork({ clock });
  if (network.clock !== clock) throw new Error("Network and host need the same clock");
  const supplied = options.disk ?? vault?.disk;
  if (git && supplied) throw new Error("Supply a Git lab or a disk, not both");
  const disk = supplied ?? (git
    ? openFolderDisk(git.clone(options.actor ?? "member"), { clock })
    : createMemoryDisk(options.files, { clock }));
  const runner = git && createGitRunner(disk.gate, { env: git.env, cwd: disk.base, now: clock.now });
  const builtins = runner ? { child_process: { execFile: runner.execFile }, ...options.builtins } : options.builtins;
  const dom = options.dom ?? createDom({ clock, platform: disk.platform });
  const before = dom.snapshot();
  const existing = new Set(eventRefs(vault));
  const host = createObsidian({ ...options, dom, disk, clock, network, builtins });
  const close = host.dispose;
  let disposing;

  async function dispose() {
    const issues = [];
    const attempt = async fn => {
      try { await fn(); } catch (error) { issues.push(error.message); }
    };
    await attempt(close);
    await attempt(() => clock.settle());
    const left = dom.leftovers(before);
    for (const name of ["vault", "workspace", "metadataCache", "viewRegistry"]) {
      for (const ref of eventRefs(host.app[name])) if (!existing.has(ref)) left.push(name + " listener for " + ref.name);
    }
    const scopes = host.openScopes();
    if (scopes.length) left.push(scopes.length + " key scope" + (scopes.length > 1 ? "s" : "") + " left open: " + scopes.flatMap(scope => scope.keys.map(({ modifiers, key }) => ((modifiers ?? "") + " " + (key ?? "any key")).trim())).join(", "));
    if (network.pending()) left.push(network.pending() + " HTTP requests");
    if (disk.openHandles()) left.push(disk.openHandles() + " file handles");
    if (disk.openWatchers()) left.push(disk.openWatchers() + " file watchers");
    if (runner?.running()) {
      left.push(runner.running() + " Git processes");
      runner.stopAll();
    }
    if (git) left.push(...git.locks().map(path => "Git lock " + path));
    await attempt(() => clock.assertIdle());
    await attempt(() => disk.faults.assertUsed());
    if (!supplied) await attempt(() => disk.dispose());
    if (!options.dom) dom.dispose();
    if (!options.clock && !options.dom && !supplied && !options.network) clock.dispose();
    issues.push(...left);
    if (issues.length) throw new Error("Test host teardown:\n" + issues.join("\n"));
  }

  Object.assign(host, { network, git, runner, dispose: () => disposing ??= dispose() });
  try {
    const entries = plugins.map(entry => typeof entry?.create === "function" ? { ...entry, Plugin: entry.create(host.obsidian) } : entry);
    await clock.until(host.start(entries));
    return host;
  } catch (error) {
    try { await host.dispose(); }
    catch (failure) { throw new AggregateError([error, failure], error.message + "\n" + failure.message); }
    throw error;
  }
}
