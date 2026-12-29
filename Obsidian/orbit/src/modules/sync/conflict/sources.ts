import { checksum, type ConflictVersion, type Divergence, type Landing } from "../../../contracts/conflict.ts";
import { registerChanged, type FileKey, type FileRegister } from "../../../contracts/document.ts";
import { getVersion, historyModule, listVersions } from "../../../contracts/history.ts";
import { files as vaultFiles, filesChanged, Refusal, type Context, type Speaker } from "../../../kernel/index.ts";
import type { CompareHooks, JoiningFiles } from "./join.ts";

type Candidate = { from: string; path: string; moved?: FileKey };
type Done = { key: FileKey | null; path: string; sum: string };
type Compare = (entry: Divergence, who: Speaker, hooks?: CompareHooks) => Promise<Landing>;
type Permit = (paths: readonly string[], signal: AbortSignal) => (() => boolean) | undefined;
const encoder = new TextEncoder();
const historyRefusals = new Set(["no-note", "gone", "too-large", "unreadable", "off"]);

function bytesEqual(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function copyOf(path: string) {
  const hit = /^(.+) \(Conflicted copy [^/\\\r\n]+ (\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\)\.md$/.exec(path);
  if (!hit) return;
  const [, stem, year, month, day, hour, minute] = hit;
  const stamp = `${year}-${month}-${day}T${hour}:${minute}:00.000Z`;
  const time = Date.parse(stamp);
  if (Number.isFinite(time) && new Date(time).toISOString() === stamp) return stem + ".md";
}

async function ancestor(context: Context, candidate: Candidate, caller: Speaker, ours: string, theirs: string) {
  if (!context.isOn(historyModule) || ![candidate.path, candidate.from].every(path => caller.may(listVersions, { path }).yes)) return null;
  try {
    const list = async (path: string) => (await caller.call(listVersions, { path, from: ["obsidian-sync"], most: 32 })).out.versions;
    const [here, there] = await Promise.all([list(candidate.path), list(candidate.from)]);
    const shared = here.filter(one => one.source === "obsidian-sync" && (one.path === candidate.path || one.path === candidate.from) &&
      there.some(other => one.id === other.id && other.source === one.source && one.path === other.path));
    if (!shared.length) return null;
    if (![candidate.path, candidate.from].every(path => caller.may(getVersion, { path, version: shared[0]!.id }).yes)) return null;
    const read = async (path: string, id: string) => (await caller.call(getVersion, { path, version: id })).out.text;
    let oldest: { id: string; bytes: Uint8Array } | null = null;
    for (const one of shared) {
      let a: string, b: string;
      try {
        [a, b] = await Promise.all([read(candidate.path, one.id), read(candidate.from, one.id)]);
      } catch (error) {
        if (caller.signal.aborted) throw error;
        if (error instanceof Refusal && historyRefusals.has(error.code)) continue;
        throw error;
      }
      if (a !== b) continue;
      const bytes = encoder.encode(a);
      oldest = { id: one.id, bytes };
      const sum = await checksum(bytes);
      if (sum !== ours && sum !== theirs) return oldest;
    }
    return oldest;
  } catch (error) {
    if (caller.signal.aborted) throw error;
    if (error instanceof Refusal && historyRefusals.has(error.code)) return null;
    throw error;
  }
}

export function sources(context: Context, files: JoiningFiles, register: () => FileRegister | undefined, permitted: Permit, compare: Compare) {
  const pending = new Map<string, Candidate>(), done = new Map<string, Done>();
  const atTarget = new Map<string, Set<Candidate>>();
  function retire(candidate: Candidate) {
    const group = atTarget.get(candidate.path);
    if (!group) return;
    group.delete(candidate);
    if (!group.size) atTarget.delete(candidate.path);
  }
  function activate(candidate: Candidate) {
    const group = atTarget.get(candidate.path) ?? new Set();
    group.add(candidate);
    atTarget.set(candidate.path, group);
  }
  function forget(from: string) {
    const candidate = pending.get(from);
    if (!candidate) return;
    retire(candidate);
    pending.delete(from);
    done.delete(from);
  }
  function track(candidate: Candidate) {
    const previous = pending.get(candidate.from);
    if (previous) retire(previous);
    pending.set(candidate.from, candidate);
    activate(candidate);
  }
  function absorbed(from: string, key: FileKey | undefined, path: string, sum: string, index: FileRegister) {
    const seen = done.get(from);
    if (!seen || seen.sum !== sum) return false;
    return seen.path === path || !!seen.key && !!key && index.same(seen.key, key, context);
  }
  function finish(candidate: Candidate, key: FileKey | undefined, sum: string) {
    done.set(candidate.from, { key: key ?? null, path: candidate.path, sum });
    retire(candidate);
  }
  const exists = (path: string, caller: Speaker) => {
    if (!context.has(vaultFiles)) return true;
    const vault = context.use(vaultFiles, caller);
    const normalized = path.normalize("NFC");
    const info = vault.get(path) ?? (normalized !== path ? vault.get(normalized) : undefined);
    return !!info && !info.folder;
  };

  async function assess(candidate: Candidate, caller: Speaker) {
    const { from, path, moved } = candidate, { signal, by } = caller;
    let key = register()?.keyOf(path, context);
    const stillHere = () => {
      const index = register();
      if (!index || index.keyOf(path, context) !== key || pending.get(from) !== candidate) return false;
      const other = index.keyOf(from, context);
      if (!moved) return !other || !key || !index.same(other, key, context);
      const state = index.about(moved, context);
      return !!key && index.same(key, moved, context) && state.is === "here" && state.path === path && (!other || index.same(other, moved, context));
    };
    if (!stillHere()) return;
    const allowed = permitted([path, from], signal);
    if (!allowed || !stillHere()) return;
    const inspect = (target: string) => files.inspect(target, by, signal);
    const [ours, theirs] = await Promise.all([inspect(path), inspect(from)]);
    if (!theirs.bytes || !allowed() || !stillHere()) return;
    const index = register();
    if (!index) return;
    if (absorbed(from, key, path, theirs.sum, index)) {
      retire(candidate);
      return;
    }
    activate(candidate);
    if (!ours.bytes) return;
    if (ours.sum === theirs.sum) {
      finish(candidate, key, theirs.sum);
      return;
    }
    const trusted = !!moved || files.syncCopy?.(path) === true;
    const base = trusted ? await ancestor(context, candidate, caller, ours.sum, theirs.sum) : null;
    const valid = (created?: FileKey) => {
      key ??= created;
      return allowed() && stillHere();
    };
    const current = async (target: string, seen: ConflictVersion) => valid() && (await inspect(target)).sum === seen.sum;
    if (!await current(path, ours) || !await current(from, theirs)) return;
    let didReplace = false;
    const applyTarget = async (next: Uint8Array | null) => {
      if (!await current(from, theirs) || !await current(path, ours) || !valid()) return false;
      if (!next || bytesEqual(next, ours.bytes)) return true;
      if (!await files.replace(path, ours, next, by, signal)) return false;
      didReplace = true;
      return true;
    };
    const rollbackTarget = async (written: Uint8Array) => {
      if (!didReplace) return;
      didReplace = false;
      try {
        const sum = await checksum(written);
        await files.replace(path, { by: ours.by, bytes: written, sum }, ours.bytes, by, signal);
      } catch {}
    };
    let result: Landing;
    try {
      result = await compare(
        { path, generation: base?.id ?? "sync-copy", base: base?.bytes ?? null, ours, theirs },
        caller,
        { current: valid, keepTarget: !base, apply: applyTarget, rollback: rollbackTarget },
      );
    } catch (error) {
      if (!signal.aborted && error instanceof Refusal && error.code === "changed") return;
      throw error;
    }
    if ("hold" in result || !valid()) return;
    finish(candidate, key, theirs.sum);
  }

  const check = async (candidates: Set<Candidate>, from: Speaker) => {
    if (!candidates.size) return;
    await context.work.run({ keys: ["conflict-join"], from, signal: from.signal }, async caller => {
      let failure: unknown;
      let failed = false;
      for (const one of candidates) {
        caller.signal.throwIfAborted();
        try { await assess(one, caller); }
        catch (error) {
          caller.signal.throwIfAborted();
          if (!failed) { failure = error; failed = true; }
        }
      }
      if (failed) throw failure;
    });
  };
  context.hear(registerChanged, async ({ moved }, caller) => {
    const candidates = new Set<Candidate>();
    for (const { from, to: path, key } of moved) {
      if (!/\.md$/i.test(path) || from === path) continue;
      for (const previous of [...pending.values()]) {
        if (previous.moved !== key || previous.path !== from) continue;
        const wasActive = atTarget.get(from)?.has(previous) ?? false;
        retire(previous);
        const next: Candidate = { ...previous, path };
        pending.set(previous.from, next);
        if (wasActive) {
          activate(next);
          if (exists(next.from, caller)) candidates.add(next);
        }
      }
      const candidate: Candidate = { from, path, moved: key };
      track(candidate);
      if (exists(from, caller)) candidates.add(candidate);
    }
    await check(candidates, caller);
  });
  context.hear(filesChanged, async ({ files: changed }, caller) => {
    const candidates = new Set<Candidate>();
    for (const { path, is, origin } of changed) {
      if (is === "deleted") {
        done.delete(path);
        const prior = pending.get(path);
        if (!prior?.moved) forget(path);
        else retire(prior);
        continue;
      }
      for (const item of atTarget.get(path) ?? []) {
        if (exists(item.from, caller)) candidates.add(item);
      }
      if (origin.is !== "carrier" && origin.is !== "other") continue;
      const original = copyOf(path);
      if (original && !pending.has(path)) track({ from: path, path: original });
      const matching = pending.get(path);
      if (matching) candidates.add(matching);
    }
    await check(candidates, caller);
  });
}
