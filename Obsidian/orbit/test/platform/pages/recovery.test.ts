import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { App, EventRef, TAbstractFile, TFile } from "obsidian";
import { Refusal } from "../../../src/kernel/index.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { OriginTracker } from "../../../src/platform/services/index.ts";
import {
  createObsidianPages,
  deviceClashes,
  deviceJournal,
  type ObsidianPagesController,
  type Origin,
} from "../../../src/platform/pages/index.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const ORBIT: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };
const never = () => new AbortController().signal;
const utf8 = (text: string) => new TextEncoder().encode(text);
const fromUtf8 = (bytes: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

class MemoryLocal implements Local {
  readonly data = new Map<string, unknown>();

  async read(keys: readonly string[]): Promise<ReadonlyMap<string, unknown>> {
    const out = new Map<string, unknown>();
    for (const key of keys) if (this.data.has(key)) out.set(key, this.data.get(key));
    return out;
  }

  async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []): Promise<void> {
    for (const key of remove) this.data.delete(key);
    for (const [key, value] of put) this.data.set(key, value);
  }

  async keys(prefix: string): Promise<readonly string[]> {
    return [...this.data.keys()].filter(key => key.startsWith(prefix));
  }

  recoveryKeys(): string[] {
    return [...this.data.keys()].filter(key => key.startsWith("private/pages-recovery/"));
  }
}

interface CrashEnv {
  readonly disk: Map<string, Uint8Array>;
  readonly local: MemoryLocal;
  readonly versions: { path: string; id: string; text: string }[];
  excluded: (path: string) => boolean;
  keepFault: Error | null;
  processHook: ((file: TFile, fn: (data: string) => string, orig: () => string) => Promise<void> | void) | null;
  writeBinaryHook: ((path: string, bytes: Uint8Array, orig: () => void) => Promise<void> | void) | null;
  start(): { readonly ctrl: ObsidianPagesController; readonly dispose: () => void };
}

function createCrashEnv(): CrashEnv {
  const disk = new Map<string, Uint8Array>();
  const local = new MemoryLocal();
  const env: CrashEnv = {
    disk,
    local,
    versions: [],
    excluded: path => path.startsWith("Protected/"),
    keepFault: null,
    processHook: null,
    writeBinaryHook: null,
    start() {
      const world = new World(7);
      const device = new Device(world, []);
      const lifetime = new AbortController();
      const origins = new OriginTracker(device.clock);
      const fileObjects = new Map<string, TFile>();
      const vaultListeners = new Map<string, Set<(...args: unknown[]) => void>>();
      const wsListeners = new Map<string, Set<(...args: unknown[]) => void>>();

      const ensureFile = (path: string): TFile => {
        let f = fileObjects.get(path);
        if (!f) {
          f = { path, name: path.split("/").at(-1) ?? path, stat: { size: 0, mtime: 0 } } as unknown as TFile;
          fileObjects.set(path, f);
        }
        return f;
      };

      const app = {
        vault: {
          adapter: {
            exists: async (p: string) => disk.has(p) || [...disk.keys()].some(k => k.startsWith(p + "/")),
            mkdir: async (_p: string) => {},
            remove: async (p: string) => {
              disk.delete(p);
              fileObjects.delete(p);
            },
            readBinary: async (p: string) => {
              const bytes = disk.get(p);
              if (!bytes) throw Object.assign(new Error("ENOENT: " + p), { code: "ENOENT" });
              return new Uint8Array(bytes).buffer;
            },
            writeBinary: async (p: string, buf: ArrayBuffer) => {
              const bytes = new Uint8Array(buf);
              const commit = () => {
                disk.set(p, new Uint8Array(bytes));
                ensureFile(p);
              };
              if (env.writeBinaryHook) await env.writeBinaryHook(p, bytes, commit);
              else commit();
            },
            read: async (p: string) => {
              const bytes = disk.get(p);
              if (!bytes) throw Object.assign(new Error("ENOENT: " + p), { code: "ENOENT" });
              return fromUtf8(bytes);
            },
          },
          getAbstractFileByPath: (p: string): TAbstractFile | null => (disk.has(p) ? ensureFile(p) : null),
          readBinary: async (f: TFile) => {
            const bytes = disk.get(f.path);
            if (!bytes) throw Object.assign(new Error("ENOENT: " + f.path), { code: "ENOENT" });
            return new Uint8Array(bytes).buffer;
          },
          read: async (f: TFile) => {
            const bytes = disk.get(f.path);
            if (!bytes) throw Object.assign(new Error("ENOENT: " + f.path), { code: "ENOENT" });
            return fromUtf8(bytes).replace(/^\uFEFF/, "");
          },
          create: async (p: string, data: string) => {
            disk.set(p, utf8(data));
            return ensureFile(p);
          },
          process: async (f: TFile, fn: (data: string) => string) => {
            const run = () => {
              const bytes = disk.get(f.path);
              if (!bytes) throw Object.assign(new Error("ENOENT: " + f.path), { code: "ENOENT" });
              const found = fromUtf8(bytes);
              const next = fn(found);
              if (next !== found) disk.set(f.path, utf8(next));
              return next;
            };
            if (env.processHook) {
              await env.processHook(f, fn, run);
              return fromUtf8(disk.get(f.path) ?? new Uint8Array());
            }
            return run();
          },
          on: (name: string, fn: (...args: unknown[]) => void): EventRef => {
            let set = vaultListeners.get(name);
            if (!set) { set = new Set(); vaultListeners.set(name, set); }
            set.add(fn);
            return { map: vaultListeners, name, fn } as unknown as EventRef;
          },
          offref: (ref: EventRef) => {
            const r = ref as unknown as { map: Map<string, Set<(...args: unknown[]) => void>>; name: string; fn: (...args: unknown[]) => void };
            r.map?.get(r.name)?.delete(r.fn);
          },
        },
        workspace: {
          getLeavesOfType: () => [],
          iterateAllLeaves: () => {},
          getActiveViewOfType: () => null,
          on: (name: string, fn: (...args: unknown[]) => void): EventRef => {
            let set = wsListeners.get(name);
            if (!set) { set = new Set(); wsListeners.set(name, set); }
            set.add(fn);
            return { map: wsListeners, name, fn } as unknown as EventRef;
          },
          offref: (ref: EventRef) => {
            const r = ref as unknown as { map: Map<string, Set<(...args: unknown[]) => void>>; name: string; fn: (...args: unknown[]) => void };
            r.map?.get(r.name)?.delete(r.fn);
          },
        },
      } as unknown as App;

      const ctrl = createObsidianPages({
        app,
        mobile: true,
        clock: device.clock,
        emit: () => {},
        signal: lifetime.signal,
        origins,
        clashes: deviceClashes(() => local),
        journal: deviceJournal(() => local),
        protection: {
          excluded: path => env.excluded(path),
          check(path) {
            if (env.excluded(path)) throw new Refusal("forbidden", { en: "Protected folder", zh: "受保护文件夹" });
          },
          keep: async (path, bytes, reason) => {
            if (env.keepFault) throw env.keepFault;
            if (reason === "restore") {
              const id = String(env.versions.length);
              env.versions.push({ path, id, text: fromUtf8(bytes) });
              return id;
            }
          },
        },
        keptAside: () => {},
        outlived: () => {},
      });

      return {
        ctrl,
        dispose() {
          lifetime.abort();
          ctrl.dispose();
        },
      };
    },
  };
  return env;
}

describe("Pages crash-safe recovery journal", () => {
  it("never moves a confirmed note from the last profile into the current one", async () => {
    const first = new MemoryLocal(), second = new MemoryLocal();
    let active = first;
    const journal = deviceJournal(() => active);
    const id = await journal.begin({ at: 1, path: "secret.md", kind: "text", was: "before", wanted: "private" });
    await journal.complete(id, { ctime: 1, mtime: 2 });
    active = second;
    assert.deepEqual(await journal.all(), []);
    await journal.move("secret.md", "renamed.md");
    assert.equal(second.data.size, 0);
    active = first;
    assert.deepEqual((await journal.all()).map(entry => [entry.path, entry.was]), [["secret.md", "private"]]);
  });

  it("rolls a failed verification back on the device where the write began", async t => {
    const first = new MemoryLocal(), second = new MemoryLocal();
    let active = first;
    const journal = deviceJournal(() => active);
    t.mock.method(first, "read", async () => {
      active = second;
      return new Map();
    });
    await assert.rejects(journal.begin({ at: 1, path: "secret.md", kind: "text", was: "a", wanted: "b" }), /verify/);
    assert.deepEqual(first.recoveryKeys(), []);
    assert.equal(second.data.size, 0);
  });

  it("restores full original text and clears recovery record after a 0-byte mid-write crash", async () => {
    const env = createCrashEnv();
    const path = "Notes/closed.md";
    const original = "# Plan\n\nThe coast retreats two metres a year.\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.processHook = (file, fn) => {
      const next = fn(fromUtf8(env.disk.get(file.path)!));
      assert.ok(next.includes("updated"));
      assert.equal(env.local.recoveryKeys().length, 1);
      env.disk.set(file.path, new Uint8Array(0));
      first.dispose();
      throw new Error("SIGKILL_SIMULATED");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "updated\n", then: saved => saved }), never()),
      /SIGKILL_SIMULATED/,
    );
    assert.equal(env.disk.get(path)!.byteLength, 0);
    assert.equal(env.local.recoveryKeys().length, 1);

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(report.cleared, 1);
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("restores full original text with BOM and CRLF after a truncated prefix crash including mid-UTF8 CJK cut", async () => {
    const env = createCrashEnv();
    const path = "Notes/cjk.md";
    const original = "\uFEFF# 海岸线记录\r\n\r\n每年后退两米。\r\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.processHook = (file, fn) => {
      const next = fn(fromUtf8(env.disk.get(file.path)!));
      const encoded = utf8(next);
      env.disk.set(file.path, encoded.slice(0, 11));
      first.dispose();
      throw new Error("SIGKILL_TRUNCATED");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "补充一段文字。\r\n", then: saved => saved }), never()),
      /SIGKILL_TRUNCATED/,
    );
    assert.equal(env.disk.get(path)!.byteLength, 11);
    assert.equal(env.local.recoveryKeys().length, 1);

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("restores a truncated prefix of the former text even when target text starts differently", async () => {
    const env = createCrashEnv();
    const path = "Notes/former-prefix.md";
    const original = "Alpha line one\nAlpha line two\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.processHook = (file, fn) => {
      fn(fromUtf8(env.disk.get(file.path)!));
      env.disk.set(file.path, utf8("Alpha line"));
      first.dispose();
      throw new Error("SIGKILL_FORMER_PREFIX");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, () => ({ write: "Zebra replacement\n", then: saved => saved }), never()),
      /SIGKILL_FORMER_PREFIX/,
    );

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("restores a note left missing on disk when killed during rewrite", async () => {
    const env = createCrashEnv();
    const path = "Notes/missing.md";
    const original = "# Missing mid-write\n\nKeep these words.\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.processHook = (file, fn) => {
      fn(fromUtf8(env.disk.get(file.path)!));
      env.disk.delete(file.path);
      first.dispose();
      throw new Error("SIGKILL_MISSING");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "more\n", then: saved => saved }), never()),
      /SIGKILL_MISSING/,
    );
    assert.equal(env.disk.has(path), false);
    assert.equal(env.local.recoveryKeys().length, 1);

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("does not overwrite completed new text when crash happened after disk write succeeded", async () => {
    const env = createCrashEnv();
    const path = "Notes/completed.md";
    const original = "# Before\n\nOld body.\n";
    const updated = "# Before\n\nNew completed body.\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.processHook = (file, _fn, orig) => {
      orig();
      first.dispose();
      throw new Error("SIGKILL_AFTER_WRITE");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, () => ({ write: updated, then: saved => saved }), never()),
      /SIGKILL_AFTER_WRITE/,
    );
    assert.equal(fromUtf8(env.disk.get(path)!), updated);
    assert.equal(env.local.recoveryKeys().length, 1);

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, []);
    assert.equal(report.cleared, 1);
    assert.equal(fromUtf8(env.disk.get(path)!), updated);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("does not clobber a legitimate later external edit or intentional empty write", async () => {
    const env = createCrashEnv();
    const editedPath = "Notes/edited-later.md";
    const emptiedPath = "Notes/emptied.md";
    env.disk.set(editedPath, utf8("Old content\n"));
    env.disk.set(emptiedPath, utf8("Will be emptied\n"));

    const first = env.start();
    env.processHook = (file, fn, orig) => {
      if (file.path === editedPath) {
        fn(fromUtf8(env.disk.get(file.path)!));
        env.disk.set(file.path, utf8("Brand new edit written by user in another app\n"));
        first.dispose();
        throw new Error("SIGKILL_PRE_CLEAR");
      }
      orig();
      first.dispose();
      throw new Error("SIGKILL_AFTER_EMPTY");
    };

    await assert.rejects(
      first.ctrl.service.turn(editedPath, ORBIT, () => ({ write: "Orbit change\n", then: saved => saved }), never()),
      /SIGKILL_PRE_CLEAR/,
    );

    const middle = env.start();
    await assert.rejects(
      middle.ctrl.service.turn(emptiedPath, ORBIT, () => ({ write: "", then: saved => saved }), never()),
      /SIGKILL_AFTER_EMPTY/,
    );
    middle.dispose();

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, []);
    assert.equal(report.cleared, 2);
    assert.deepEqual(report.kept, []);
    assert.equal(env.versions[0]?.path, editedPath);
    assert.equal(fromUtf8(env.disk.get(editedPath)!), "Brand new edit written by user in another app\n");
    assert.equal(fromUtf8(env.disk.get(emptiedPath)!), "");
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("leaves no stale recovery records after normal write, no-op, changed refusal, protected refusal, or keep failure", async () => {
    const env = createCrashEnv();
    const path = "Notes/clean.md";
    const protectedPath = "Protected/secret.md";
    env.disk.set(path, utf8("v1\n"));
    env.disk.set(protectedPath, utf8("protected\n"));

    const run = env.start();
    const saved = await run.ctrl.service.turn(path, ORBIT, () => ({ write: "v2\n", then: ok => ok }), never());
    assert.equal(saved, true);
    assert.equal(fromUtf8(env.disk.get(path)!), "v2\n");
    assert.equal(env.local.recoveryKeys().length, 0);

    const noop = await run.ctrl.service.turn(path, ORBIT, () => ({ write: null, then: ok => ok }), never());
    assert.equal(noop, true);
    assert.equal(env.local.recoveryKeys().length, 0);

    const same = await run.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw, then: ok => ok }), never());
    assert.equal(same, true);
    assert.equal(env.local.recoveryKeys().length, 0);

    await assert.rejects(
      run.ctrl.service.turn(protectedPath, ORBIT, () => ({ write: "hacked\n", then: ok => ok }), never()),
      /Protected folder/,
    );
    assert.equal(env.local.recoveryKeys().length, 0);

    env.keepFault = new Refusal("full", { en: "No room", zh: "没有空间" });
    await assert.rejects(
      run.ctrl.service.turn(path, ORBIT, () => ({ write: "v3\n", then: ok => ok }), never()),
      /No room/,
    );
    env.keepFault = null;
    assert.equal(env.local.recoveryKeys().length, 0);

    env.processHook = () => {
      env.disk.set(path, new Uint8Array());
      throw new Refusal("changed", { en: "Changed", zh: "已变化" });
    };
    await assert.rejects(
      run.ctrl.service.turn(path, ORBIT, () => ({ write: "v3\n", then: ok => ok }), never()),
      /Changed/,
    );
    env.processHook = null;
    assert.equal(env.local.recoveryKeys().length, 0);
    run.dispose();
    const next = env.start();
    await next.ctrl.recover();
    assert.equal(env.disk.get(path)!.length, 0);
    next.dispose();
  });

  it("recovers carrier writeBytes overwrites of existing non-empty notes and clears record on success", async () => {
    const env = createCrashEnv();
    const path = "Notes/carrier.md";
    const original = "Carrier before\n";
    const next = "Carrier after with more bytes\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.writeBinaryHook = (p, _bytes) => {
      assert.equal(env.local.recoveryKeys().length, 1);
      env.disk.set(p, new Uint8Array(0));
      first.dispose();
      throw new Error("SIGKILL_CARRIER");
    };

    await assert.rejects(
      first.ctrl.note(path, now => now !== null && fromUtf8(now) === original, utf8(next)),
      /SIGKILL_CARRIER/,
    );
    assert.equal(env.disk.get(path)!.byteLength, 0);
    assert.equal(env.local.recoveryKeys().length, 1);

    env.writeBinaryHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);

    const ok = await second.ctrl.note(path, now => now !== null && fromUtf8(now) === original, utf8(next));
    assert.equal(ok, true);
    assert.equal(fromUtf8(env.disk.get(path)!), next);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("keeps private note recovery strictly device-local with zero files written into vault paths", async () => {
    const env = createCrashEnv();
    const path = "Private/diary.md";
    const secret = "Top secret private diary entry\n";
    env.disk.set(path, utf8(secret));

    const first = env.start();
    const seenVaultPaths = new Set<string>();
    env.processHook = (file, fn) => {
      fn(fromUtf8(env.disk.get(file.path)!));
      for (const k of env.disk.keys()) seenVaultPaths.add(k);
      env.disk.set(file.path, new Uint8Array(0));
      first.dispose();
      throw new Error("SIGKILL_PRIVATE");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "second line\n", then: ok => ok }), never()),
      /SIGKILL_PRIVATE/,
    );
    assert.deepEqual([...seenVaultPaths], [path]);
    assert.equal(env.local.recoveryKeys().length, 1);
    const nonDevice = deviceJournal(() => projection());
    await assert.rejects(
      nonDevice.begin({ path, kind: "text", was: secret, wanted: secret + "x", at: 1 }),
      /device storage/,
    );

    env.processHook = null;
    const second = env.start();
    await second.ctrl.recover();
    assert.deepEqual([...env.disk.keys()], [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), secret);
    second.dispose();
  });

  it("respects protection.check during startup recovery without crashing or writing into excluded folders", async () => {
    const env = createCrashEnv();
    const path = "Notes/became-protected.md";
    const original = "Important note\n";
    env.disk.set(path, utf8(original));

    const first = env.start();
    env.processHook = (file, fn) => {
      fn(fromUtf8(env.disk.get(file.path)!));
      env.disk.set(file.path, new Uint8Array(0));
      first.dispose();
      throw new Error("SIGKILL_BEFORE_PROTECT");
    };

    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "edit\n", then: ok => ok }), never()),
      /SIGKILL_BEFORE_PROTECT/,
    );

    env.processHook = null;
    env.excluded = p => p === path;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, []);
    assert.deepEqual(report.skipped, [path]);
    assert.equal(env.disk.get(path)!.byteLength, 0);
    second.dispose();
  });

  it("protects rapid streamed rewrites of one note and recovers the last intact version across crash", async () => {
    const env = createCrashEnv();
    const path = "Notes/stream.md";
    env.disk.set(path, utf8("# Answer\n\n"));

    const first = env.start();
    for (let i = 1; i <= 25; i++) {
      const streamOk: boolean | null = await first.ctrl.service.turn(
        path,
        ORBIT,
        now => ({ write: now.raw + `chunk-${i} `, then: saved => saved }),
        never(),
      );
      assert.equal(streamOk, true);
    }
    const intactBeforeCrash = fromUtf8(env.disk.get(path)!);
    assert.ok(intactBeforeCrash.includes("chunk-25"));
    assert.equal(env.local.recoveryKeys().length, 0);

    env.processHook = (file, fn) => {
      fn(fromUtf8(env.disk.get(file.path)!));
      env.disk.set(file.path, new Uint8Array(0));
      first.dispose();
      throw new Error("SIGKILL_MID_STREAM");
    };
    await assert.rejects(
      first.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "chunk-26 ", then: saved => saved }), never()),
      /SIGKILL_MID_STREAM/,
    );
    assert.equal(env.disk.get(path)!.byteLength, 0);

    env.processHook = null;
    const second = env.start();
    const report = await second.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), intactBeforeCrash);
    assert.equal(env.local.recoveryKeys().length, 0);
    second.dispose();
  });

  it("keeps recovery record when in-memory mend also fails, clears it when mend succeeds, and never blocks normal writes", async () => {
    const env = createCrashEnv();
    const path = "Notes/torn-mend.md";
    const original = "Original line one\nOriginal line two\n";
    env.disk.set(path, utf8(original));

    const run = env.start();
    let calls = 0;
    env.processHook = (file, fn) => {
      calls++;
      if (calls === 1) {
        const next = fn(fromUtf8(env.disk.get(file.path)!));
        env.disk.set(file.path, utf8(next.slice(0, 8)));
        throw new Error("ENOSPC_WRITE");
      }
      throw new Error("ENOSPC_MEND");
    };
    await assert.rejects(
      run.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "added\n", then: ok => ok }), never()),
      /ENOSPC_WRITE/,
    );
    assert.equal(fromUtf8(env.disk.get(path)!), "Original");
    assert.equal(env.local.recoveryKeys().length, 1);

    env.processHook = null;
    run.dispose();
    const restarted = env.start();
    const report = await restarted.ctrl.recover();
    assert.deepEqual(report.recovered, [path]);
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);

    let cutOnce = true;
    env.processHook = (file, fn, orig) => {
      if (cutOnce) {
        cutOnce = false;
        const next = fn(fromUtf8(env.disk.get(file.path)!));
        env.disk.set(file.path, utf8(next.slice(0, 6)));
        throw new Error("ENOSPC_ONCE");
      }
      orig();
    };
    await assert.rejects(
      restarted.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "try1\n", then: ok => ok }), never()),
      /ENOSPC_ONCE/,
    );
    assert.equal(fromUtf8(env.disk.get(path)!), original);
    assert.equal(env.local.recoveryKeys().length, 0);

    env.processHook = null;
    const ok = await restarted.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "try2\n", then: saved => saved }), never());
    assert.equal(ok, true);
    assert.equal(fromUtf8(env.disk.get(path)!), original + "try2\n");
    assert.equal(env.local.recoveryKeys().length, 0);
    restarted.dispose();
  });

  it("accepts an appended answer only once when another plugin stamps an updated property on save", async () => {
    const env = createCrashEnv();
    const path = "Notes/stamped.md";
    const original = "---\ntitle: Log\n---\nQuestion\n";
    env.disk.set(path, utf8(original));
    const run = env.start();
    env.processHook = (file, _work, save) => {
      env.disk.set(file.path, utf8(save().replace("title: Log", "title: Log\nupdated: today")));
    };
    const saved = await run.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "Answer\n", then: ok => ok }), never());
    assert.equal(saved, true);
    assert.equal(fromUtf8(env.disk.get(path)!), "---\ntitle: Log\nupdated: today\n---\nQuestion\nAnswer\n");
    assert.equal(env.local.recoveryKeys().length, 0);
    run.dispose();
  });

  it("keeps uncertain notes newest first with exact restore ids, retaining the journal if guard storage is full", async () => {
    const env = createCrashEnv();
    const journal = deviceJournal(() => env.local);
    const was = "\uFEFF# Heading\r\nFull text\r\n";
    for (const [at, path] of ["Earlier.md", "Later.md"].entries()) {
      env.disk.set(path, utf8("\uFEFF# Heading\r\n"));
      await journal.begin({ at, path, kind: "text", was, wanted: was + "More", file: { ctime: 1, mtime: 2 } });
    }
    const run = env.start();
    env.keepFault = new Error("full");
    const failed = await run.ctrl.recover();
    assert.equal(failed.skipped.length, 2);
    assert.equal(env.local.recoveryKeys().length, 2);
    env.keepFault = null;
    const report = await run.ctrl.recover();
    assert.deepEqual(report.kept.map(({ path, id }) => ({ path, id })), [{ path: "Later.md", id: "0" }, { path: "Earlier.md", id: "1" }]);
    assert.deepEqual(env.versions.map(item => item.text), [was, was]);
    assert.equal(env.local.recoveryKeys().length, 2);
    await report.kept[0]!.told();
    assert.equal(env.local.recoveryKeys().length, 1);
    await report.kept[1]!.told();
    assert.equal(env.local.recoveryKeys().length, 0);
    assert.equal(fromUtf8(env.disk.get("Later.md")!), "\uFEFF# Heading\r\n");
    run.dispose();
  });

  it("never drops a confirmed copy because a cut, a replacement or a missing path changed its stamp", async () => {
    for (const raw of ["", "\0\0", "# Heading\n", null]) {
      const env = createCrashEnv(), path = "Changed.md";
      const journal = deviceJournal(() => env.local);
      const wanted = "# Heading\nAnswer\n";
      const id = await journal.begin({ at: 42, path, kind: "text", was: "# Heading\n", wanted });
      await journal.complete(id, { ctime: 41, mtime: 42 });
      if (raw !== null) env.disk.set(path, utf8(raw));
      const run = env.start();
      const result = await run.ctrl.recover();
      const alert = raw !== null && !raw.replaceAll("\0", "");
      assert.equal(result.kept.length, Number(alert));
      assert.equal(env.versions[0]?.text, wanted);
      assert.equal(env.disk.has(path) ? fromUtf8(env.disk.get(path)!) : null, raw);
      assert.equal((await journal.all()).length, Number(alert));
      if (alert) await result.kept[0]!.told();
      assert.equal((await journal.all()).length, 0);
      run.dispose();
    }
  });

  it("a day editing the beginning, middle and end of ten confirmed notes causes no recovery prompt", async () => {
    const env = createCrashEnv();
    const journal = deviceJournal(() => env.local);
    const wanted = "one\ntwo\nthree\n";
    const edits = ["new\ntwo\nthree\n", "one\nnew\nthree\n", "one\ntwo\nnew\n"];
    for (let at = 0; at < 10; at++) {
      const path = "Day" + at + ".md";
      const id = await journal.begin({ at, path, kind: "text", was: "one\n", wanted });
      await journal.complete(id, { ctime: at, mtime: at });
      env.disk.set(path, utf8(edits[at % edits.length]!));
    }
    const run = env.start();
    const report = await run.ctrl.recover();
    assert.deepEqual(report.kept, []);
    assert.deepEqual(report.recovered, []);
    assert.equal(report.cleared, 10);
    assert.equal(env.versions.length, 0);
    assert.equal((await journal.all()).length, 0);
    run.dispose();
  });

  it("refuses to touch the disk unless a separate read confirms the entire journal record", async () => {
    for (const kind of ["text", "carrier"]) {
      const env = createCrashEnv();
      const path = "Notes/verify.md";
      env.disk.set(path, utf8("previous words"));
      const run = env.start();
      const commit = env.local.write.bind(env.local);
      env.local.write = (put, remove) => commit(
        new Map([...put.keys()].map(key => [key, "incomplete record"])),
        remove,
      );
      const replace = kind === "text"
        ? run.ctrl.service.turn(path, ORBIT, () => ({ write: "new", then: ok => ok }), never())
        : run.ctrl.note(path, () => true, utf8("new"));
      await assert.rejects(replace, /recovery record/);
      assert.equal(fromUtf8(env.disk.get(path)!), "previous words");
      assert.equal(env.local.recoveryKeys().length, 0);
      run.dispose();
    }
  });

  it("does not rewrite identical carrier bytes or overwrite a sync edit during the journal commit", async () => {
    const env = createCrashEnv();
    const path = "Notes/carrier.md";
    const original = utf8("same");
    env.disk.set(path, original);
    const run = env.start();
    const seesOriginal = (now: Uint8Array | null) => now !== null && fromUtf8(now) === "same";
    let writes = 0;
    env.writeBinaryHook = (_path, _bytes, write) => { writes++; write(); };
    assert.equal(await run.ctrl.note(path, seesOriginal, original), true);
    assert.equal(writes, 0);
    const commit = env.local.write.bind(env.local);
    env.local.write = async (put, remove) => {
      await commit(put, remove);
      if (put.size) env.disk.set(path, utf8("newer edit"));
    };
    assert.equal(await run.ctrl.note(path, seesOriginal, utf8("replacement")), false);
    assert.equal(writes, 0);
    assert.equal(fromUtf8(env.disk.get(path)!), "newer edit");
    assert.equal(env.local.recoveryKeys().length, 0);
    run.dispose();
  });

  it("retires an earlier torn write on a successful retry before a person empties the note", async () => {
    const env = createCrashEnv();
    const path = "Notes/retry.md";
    const original = "Original words\n";
    env.disk.set(path, utf8(original));
    const run = env.start();
    let attempts = 0;
    env.processHook = (file, work) => {
      if (!attempts++) {
        work(fromUtf8(env.disk.get(file.path)!));
        env.disk.set(file.path, new Uint8Array());
      }
      throw new Error("ENOSPC");
    };
    const turn = () => run.ctrl.service.turn(path, ORBIT, now => ({ write: now.raw + "more", then: saved => saved }), never());
    await assert.rejects(turn(), /ENOSPC/);
    assert.equal(env.local.recoveryKeys().length, 1);
    env.processHook = null;
    assert.equal(await turn(), true);
    assert.equal(fromUtf8(env.disk.get(path)!), original + "more");
    assert.equal(env.local.recoveryKeys().length, 0);
    run.dispose();
    env.disk.set(path, new Uint8Array());
    const restarted = env.start();
    await restarted.ctrl.recover();
    assert.equal(env.disk.get(path)!.byteLength, 0);
    restarted.dispose();
  });

  it("updates an open pane that loaded 0 bytes before startup recovery runs and follows renames", async () => {
    const world = new World(9);
    const device = new Device(world, []);
    const kit = new MemoryPages({ clock: device.clock, restMs: 50, composePollMs: 10 });
    const oldPath = "Notes/open-crash.md";
    const newPath = "Notes/open-renamed.md";
    const original = "# Open Note\n\nRecovered words.\n";
    kit.seed(oldPath, "");
    await kit.journal.begin({
      path: oldPath,
      kind: "text",
      was: original,
      wanted: original + "more\n",
      at: device.clock.now(),
    });
    kit.rename(oldPath, newPath);
    await kit.engine.settled();
    const pane = kit.openPane(newPath);
    assert.equal(pane.text, "");

    const report = await kit.engine.recover();
    assert.deepEqual(report.recovered, [newPath]);
    assert.equal(kit.readRaw(newPath), original);
    assert.equal(pane.text, original);
    assert.equal((await kit.journal.all()).length, 0);
    kit.dispose();
  });
});
