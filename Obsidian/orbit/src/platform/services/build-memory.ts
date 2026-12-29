import { buildFiles, newer, versionPattern, type BuildFile, type Release } from "../../contracts/system-build.ts";
import { PRODUCT_NAME } from "../../kernel/brand.ts";
import { Refusal, type Stop } from "../../kernel/index.ts";
import { hash, random } from "../host/device.ts";

type Contents = Readonly<Record<BuildFile, string>>;
export interface Snapshot { readonly receipt: Release; readonly contents: Contents }
export interface Restoring { readonly failed: Release; readonly good: Snapshot }
type Mark = { version: string; tries: number; id: string };

export interface BuildStorage {
  load(): Promise<Snapshot | undefined>;
  save(snapshot: Snapshot): Promise<void>;
  read(name: BuildFile): Promise<string>;
  stage(name: BuildFile, content: string): Promise<void>;
  commit(name: BuildFile, before: string, after: string): Promise<void>;
  discard(name: BuildFile): Promise<void>;
  loadRestoring(): Promise<Restoring | undefined>;
  saveRestoring(value: Restoring | undefined): Promise<void>;
  supports(minimum: string): boolean;
  wait(ms: number): Promise<void>;
}

export interface Starts {
  serial<T>(run: () => Promise<T>): Promise<T>;
  io<T>(run: () => Promise<T>): Promise<T>;
  read(): Mark | undefined;
  write(value: Mark | undefined): void;
}

export function requireBuild(ok: unknown): asserts ok {
  if (!ok) throw new Refusal("stale", { zh: "程序文件不完整或已更改，未启动更新。", en: "The plugin files are incomplete or changed. The update was not started." });
}

const swapOrder: readonly BuildFile[] = ["main.js", "manifest.json", "styles.css"];
const undoOrder: readonly BuildFile[] = ["styles.css", "manifest.json", "main.js"];
const busy = ["EBUSY", "EPERM", "EACCES"];

async function describe(data: string) {
  requireBuild(typeof data === "string" && data.length);
  return { size: new TextEncoder().encode(data).length, sha256: await hash(data) };
}

async function matches(data: string, expected: { readonly size: number; readonly sha256: string }) {
  if (typeof data !== "string" || !data.length) return false;
  const file = await describe(data);
  return file.size === expected.size && file.sha256 === expected.sha256;
}

function checkManifest(contents: Contents, version: string, supports: BuildStorage["supports"]) {
  const manifest = JSON.parse(contents["manifest.json"]);
  requireBuild(manifest.id === "orbit" && manifest.name === PRODUCT_NAME && manifest.version === version &&
    versionPattern.test(version) && typeof manifest.minAppVersion === "string" && supports(manifest.minAppVersion));
  return manifest.minAppVersion as string;
}

export class BuildMemory {
  readonly #disk: BuildStorage;

  constructor(disk: BuildStorage) { this.#disk = disk; }

  async #retry<T>(work: () => Promise<T>): Promise<T> {
    for (let retry = 0; ; retry++) {
      try { return await work(); }
      catch (error) {
        if (retry === 3 || !busy.includes((error as { code?: string })?.code ?? "")) throw error;
        await this.#disk.wait(50 * 2 ** retry);
      }
    }
  }

  async #clear() {
    for (const name of buildFiles) await this.#disk.discard(name);
    await this.#disk.saveRestoring(undefined);
  }

  async #commit(name: BuildFile, before: string, after: string) {
    await this.#retry(async () => {
      requireBuild(await this.#disk.read(name) === before);
      await this.#disk.commit(name, before, after);
    });
  }

  async #put(name: BuildFile, before: string, after: string) {
    await this.#retry(() => this.#disk.stage(name, after));
    await this.#commit(name, before, after);
  }

  async #undo(failed: Contents, good: Contents, pending: readonly BuildFile[]) {
    for (const name of pending) await this.#disk.discard(name);
    for (const name of undoOrder) {
      if (!pending.includes(name)) continue;
      const now = await this.#disk.read(name);
      if (now !== good[name]) continue;
      await this.#put(name, good[name]!, failed[name]!);
    }
    let allFailed = true, allGood = true, other = false;
    for (const name of buildFiles) {
      const now = await this.#disk.read(name);
      const failedMatch = now === failed[name], goodMatch = now === good[name];
      if (!failedMatch) allFailed = false;
      if (!goodMatch) allGood = false;
      if (!failedMatch && !goodMatch) other = true;
    }
    if (other || allFailed || allGood) await this.#clear();
  }

  async capture(version: string): Promise<Snapshot> {
    const contents = {} as Record<BuildFile, string>, files = {} as Record<BuildFile, Release["files"][BuildFile]>;
    await Promise.all(buildFiles.map(async name => {
      contents[name] = await this.#disk.read(name);
      files[name] = await describe(contents[name]);
    }));
    const minAppVersion = checkManifest(contents, version, this.#disk.supports);
    return { contents, receipt: { version, minAppVersion, files } };
  }

  async check(receipt: Release, saved?: Contents) {
    const contents = {} as Record<BuildFile, string>;
    for (const name of buildFiles) {
      const data = saved ? saved[name] : await this.#disk.read(name);
      const file = await describe(data);
      requireBuild(file.size === receipt.files[name].size && file.sha256 === receipt.files[name].sha256);
      contents[name] = data;
    }
    requireBuild(checkManifest(contents, receipt.version, this.#disk.supports) === receipt.minAppVersion);
  }

  async keep(start: Snapshot) {
    await this.check(start.receipt, start.contents);
    await this.#disk.save(start);
  }

  async previous(failed: Snapshot, failures: number) {
    if (failures < 2) return;
    const good = await this.#disk.load();
    if (!good || !newer(failed.receipt.version, good.receipt.version)) return;
    await this.check(good.receipt, good.contents);
    return good;
  }

  async recover(): Promise<Snapshot | undefined> {
    const pending = await this.#disk.loadRestoring();
    if (!pending) {
      for (const name of buildFiles) await this.#disk.discard(name);
      return;
    }
    await this.check(pending.good.receipt, pending.good.contents);
    const contents = {} as Record<BuildFile, string>;
    const goodMatch = {} as Record<BuildFile, boolean>;
    const failedMatch = {} as Record<BuildFile, boolean>;
    let other = false;
    for (const name of buildFiles) {
      const data = await this.#disk.read(name);
      contents[name] = data;
      goodMatch[name] = await matches(data, pending.good.receipt.files[name]);
      failedMatch[name] = await matches(data, pending.failed.files[name]);
      if (!goodMatch[name] && !failedMatch[name]) other = true;
    }
    if (other) { await this.#clear(); return; }
    if (buildFiles.every(name => goodMatch[name])) {
      await this.check(pending.good.receipt);
      await this.#clear();
      return pending.good;
    }
    if (buildFiles.every(name => failedMatch[name])) {
      await this.#clear();
      return;
    }
    for (const name of swapOrder) {
      if (goodMatch[name]) continue;
      await this.#disk.discard(name);
      await this.#put(name, contents[name]!, pending.good.contents[name]!);
    }
    await this.check(pending.good.receipt);
    await this.#clear();
    return pending.good;
  }

  async restore(failed: Snapshot, failures: number) {
    const good = await this.previous(failed, failures);
    requireBuild(good);
    await this.check(failed.receipt, failed.contents);
    const current = {} as Record<BuildFile, string>;
    for (const name of buildFiles) {
      const now = await this.#disk.read(name);
      requireBuild(now === failed.contents[name] || now === good.contents[name]);
      current[name] = now;
    }
    const pending = swapOrder.filter(name => current[name] !== good.contents[name]);
    if (!pending.length) {
      for (const name of buildFiles) await this.#disk.discard(name);
      await this.check(good.receipt);
      return;
    }
    for (const name of pending) await this.#disk.discard(name);
    await this.#disk.saveRestoring({ failed: failed.receipt, good });
    try {
      for (const name of pending) await this.#retry(() => this.#disk.stage(name, good.contents[name]!));
      for (const name of pending) await this.#commit(name, failed.contents[name]!, good.contents[name]!);
      await this.check(good.receipt);
    } catch (error) {
      await this.#undo(failed.contents, good.contents, pending);
      throw error;
    }
    await this.#clear();
  }
}

type After = (ms: number, done: () => void) => Stop;
type Result = "stable" | "failed" | "closed" | "restoring";
export function observeLaunch(memory: BuildMemory, version: string, starts: Starts, offer: (restore: () => Promise<void>) => void, report: (error: unknown) => void, adopted?: (version: string) => void) {
  const state = starts.io(() => memory.recover()).then(async restored => {
    if (restored) {
      if (restored.receipt.version !== version) adopted?.(restored.receipt.version);
      return { snapshot: restored, version: restored.receipt.version };
    }
    return { snapshot: await memory.capture(version), version };
  }).then(value => ({ value }), error => ({ error }));
  const end = Promise.withResolvers<Result>();
  let cancel: Stop | undefined, ended = false;
  const finish = (result: Result) => {
    if (ended) return;
    ended = true;
    cancel?.();
    end.resolve(result);
  };
  const ready = async () => {
    const start = await state;
    if ("error" in start) throw start.error;
    return start.value;
  };
  const snapshot = async () => (await ready()).snapshot;
  const done = starts.serial(async () => {
    const { version: current } = await ready();
    const prior = starts.read();
    const tries = prior?.version === current && Number.isSafeInteger(prior.tries) && prior.tries > 0 ? Math.min(2, prior.tries) : 0;
    const mark = { version: current, tries: tries + 1, id: random(20) };
    starts.write(mark);
    const canOffer = async (count: number) => {
      if (count < 2) return;
      const failed = await snapshot();
      if (!await memory.previous(failed, count)) return;
      offer(() => {
        finish("restoring");
        return starts.serial(async () => {
          requireBuild(starts.read()?.id === mark.id);
          await starts.io(() => memory.restore(failed, count));
          starts.write(undefined);
        });
      });
    };
    if (tries >= 2) await canOffer(tries).catch(report);
    const result = await end.promise;
    if (result === "restoring") return;
    if (result === "closed") starts.write(prior);
    else if (result === "failed") {
      if (tries === 1) await canOffer(2);
    } else {
      try { await memory.keep(await snapshot()); }
      finally { starts.write(undefined); }
    }
  }).catch(report);
  return {
    snapshot, done,
    attached(after: After) {
      if (!ended && !cancel) cancel = after(30_000, () => finish("stable"));
    },
    failed() { finish("failed"); },
    close() { finish("closed"); },
  };
}
