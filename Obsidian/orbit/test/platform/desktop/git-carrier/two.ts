import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import type { JoinConflicts } from "../../../../src/contracts/conflict.ts";
import { merge } from "../../../../src/shared/merge/index.ts";
import type { Guard } from "../../../../src/contracts/guard.ts";
import type { CarrierState } from "../../../../src/contracts/sync.ts";
import type { Clock } from "../../../../src/kernel/index.ts";
import { GitCarrier, type GitCarrierOptions } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { simpleGuard } from "./simple-guard.ts";
import { lab } from "../git/lab.ts";

export const clock = (ahead = 0): Clock => ({
  now: () => Date.now() + ahead,
  wait: (ms, signal) => new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, Math.min(ms, 2 ** 31 - 1));
    function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }
    signal.addEventListener("abort", done, { once: true });
  }),
  woke() {}, async frame() {}, async idle() {},
});

export function handClock() {
  let now = Date.now();
  const waits = new Set<{ at: number; done: () => void }>();
  const clock: Clock = {
    now: () => now,
    wait: (ms, signal) => new Promise<void>(resolve => {
      if (signal.aborted) return resolve();
      const one = { at: now + ms, done: () => { waits.delete(one); resolve(); } };
      waits.add(one);
      signal.addEventListener("abort", one.done, { once: true });
    }),
    woke() {}, async frame() {}, async idle() {},
  };
  return { clock, async pass(ms: number) {
    now += ms;
    for (const one of [...waits]) if (one.at <= now) one.done();
    await new Promise(setImmediate);
  } };
}

export function withoutRetryDelay(): Clock {
  const { clock } = handClock();
  return { ...clock, wait: (ms, signal) => ms <= 3_250 ? Promise.resolve() : clock.wait(ms, signal) };
}

export interface Side {
  readonly root: string;
  readonly device: string;
  readonly carrier: GitCarrier;
  readonly brought: string[];
  readonly clashes: { path: string; base: string | null; ours: string; theirs: string }[];
  readonly states: CarrierState[];
  write(path: string, text: string | Uint8Array): Promise<void>;
  read(path: string): Promise<string | null>;
  remove(path: string): Promise<void>;
  now(): Promise<CarrierState>;
  stop(): Promise<void>;
  git(...args: string[]): Promise<string>;
}

export type Setup = Partial<GitCarrierOptions> & { readonly guard?: Guard | null; readonly join?: JoinConflicts };

export async function shared(t: TestContext, first: Readonly<Record<string, string>> = { "Plan.md": "one\n" }, format: "sha1" | "sha256" = "sha1") {
  const sides: Side[] = [];
  t.after(() => Promise.all(sides.map(side => side.stop())));
  const { home, at } = await lab(t), server = join(home, "server.git"), seed = join(home, "seed");
  await at(home, "init", "-q", "--bare", "--object-format=" + format, "-b", "main", server);
  await at(home, "init", "-q", "--object-format=" + format, "-b", "main", seed);
  await at(seed, "remote", "add", "origin", server);
  for (const [path, text] of Object.entries(first)) {
    await mkdir(dirname(join(seed, path)), { recursive: true });
    await writeFile(join(seed, path), text);
  }
  await at(seed, "add", "-A");
  await at(seed, "commit", "-qm", "first");
  await at(seed, "push", "-q", "-u", "origin", "main");

  async function folder(name: string) {
    const root = join(home, name), device = join(home, name + " device"), road = join(home, name + " road");
    await symlink(server, road);
    await at(home, "clone", "-q", road, root);
    for (const [key, value] of [["user.name", name], ["user.email", name.toLowerCase() + "@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"], ["core.hooksPath", ".git/hooks"]]) await at(root, "config", key!, value!);
    await mkdir(device, { recursive: true });
    return { root, device };
  }

  async function open(name: string, { guard = simpleGuard, join: joined, ...options }: Setup = {}): Promise<Side> {
    const root = join(home, name), device = join(home, name + " device");
    const carrier = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => device, clock: clock(), ...options });
    const brought: string[] = [], clashes: Side["clashes"] = [], states: CarrierState[] = [], stop = new AbortController();
    const text = (bytes: Uint8Array) => Buffer.from(bytes).toString();
    const ended = carrier.start({
      brought: files => { for (const { path, gone } of files) brought.push(gone ? "-" + path : path); },
      join: joined ?? (async (batch, _, turn) => Promise.all(batch.map(async ({ path, base, ours, theirs }) => {
        if (ours.bytes && theirs.bytes) {
          const words = { base: base && text(base), ours: text(ours.bytes), theirs: text(theirs.bytes) };
          const combined = merge(path.endsWith(".canvas") ? "canvas" : "note", words);
          if (!combined.clashes.length) {
            const bytes = Buffer.from(combined.text);
            if (await turn?.land(path, bytes)) return { path, bytes, records: [] };
          }
          clashes.push({ path, ...words });
        } else if (base) {
          const bytes = ours.bytes ?? theirs.bytes;
          if (bytes && await turn?.land(path, bytes)) return { path, bytes, records: [] };
        }
        return { path, hold: "clash" as const };
      }))),
      proven() {}, state: now => { states.push(now); },
    }, stop.signal);
    carrier.use(true, guard);
    let over = false;
    const side: Side = {
      root, device, carrier, brought, clashes, states,
      async write(path, words) { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), words); },
      read: path => readFile(join(root, path), "utf8").catch(() => null),
      remove: path => rm(join(root, path)),
      async now() {
        const signal = AbortSignal.timeout(15_000);
        try {
          await carrier.now(signal);
        } catch (cause) {
          if (!signal.aborted) throw cause;
          const { phase, waiting, cause: reason, says } = carrier.state;
          throw new Error(`${name} sync timed out: ${phase}, ${waiting} waiting, ${reason ?? says?.en ?? "no reason reported"}`, { cause });
        }
        return carrier.state;
      },
      async stop() { if (over) return; over = true; stop.abort(); await ended; },
      git: (...args) => at(root, ...args),
    };
    sides.push(side);
    return side;
  }
  const add = async (name: string, options?: Setup) => { await folder(name); return open(name, options); };
  const road = {
    close: (name: string) => rm(join(home, name + " road")),
    reopen: (name: string) => symlink(server, join(home, name + " road")),
  };
  const there = async (path: string) => at(home, "--git-dir", server, "show", "main:" + path).catch(() => null);
  return { home, server, seed, at, folder, open, add, road, there };
}
