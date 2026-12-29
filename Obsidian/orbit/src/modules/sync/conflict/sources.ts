import type { ConflictVersion, Divergence, Landing } from "../../../contracts/conflict.ts";
import { registerChanged, type FileKey, type FileRegister } from "../../../contracts/document.ts";
import { getVersion, historyModule, listVersions } from "../../../contracts/history.ts";
import { filesChanged, Refusal, type Context, type Speaker } from "../../../kernel/index.ts";
import type { JoiningFiles } from "./join.ts";

type Candidate = { from: string; path: string; moved?: FileKey };
type Compare = (entry: Divergence, who: Speaker, current?: (created?: FileKey) => boolean) => Promise<Landing>;
type Permit = (paths: readonly string[], signal: AbortSignal) => (() => boolean) | undefined;
const encoder = new TextEncoder();

function copyOf(path: string) {
  const hit = /^(.+) \(Conflicted copy [^/\\\r\n]+ (\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\)\.md$/.exec(path);
  if (!hit) return;
  const [, stem, year, month, day, hour, minute] = hit;
  const stamp = `${year}-${month}-${day}T${hour}:${minute}:00.000Z`;
  const time = Date.parse(stamp);
  if (Number.isFinite(time) && new Date(time).toISOString() === stamp) return stem + ".md";
}

async function ancestor(context: Context, candidate: Candidate, caller: Speaker) {
  if (!context.isOn(historyModule) || ![candidate.path, candidate.from].every(path => caller.may(listVersions, { path }).yes)) return null;
  const list = async (path: string) => (await caller.call(listVersions, { path, from: ["obsidian-sync"], most: 32 })).out.versions;
  const [here, there] = await Promise.all([list(candidate.path), list(candidate.from)]);
  const same = here.find(one => one.source === "obsidian-sync" && (one.path === candidate.path || one.path === candidate.from) &&
    there.some(other => one.id === other.id && other.source === one.source && one.path === other.path));
  if (!same) return null;
  const read = async (path: string) => (await caller.call(getVersion, { path, version: same.id })).out.text;
  const [a, b] = await Promise.all([read(candidate.path), read(candidate.from)]);
  return a === b ? { id: same.id, bytes: encoder.encode(a) } : null;
}

export function sources(context: Context, files: JoiningFiles, register: () => FileRegister | undefined, permitted: Permit, compare: Compare) {
  const pending = new Map<string, Candidate>(), recent = new Set<string>(), done = new Map<string, string>();
  const atTarget = new Map<string, Set<Candidate>>();
  function forget(from: string) {
    const candidate = pending.get(from);
    if (!candidate) return;
    const group = atTarget.get(candidate.path)!;
    group.delete(candidate);
    if (!group.size) atTarget.delete(candidate.path);
    pending.delete(from);
    done.delete(from);
  }
  function track(candidate: Candidate) {
    forget(candidate.from);
    pending.set(candidate.from, candidate);
    const group = atTarget.get(candidate.path) ?? new Set();
    group.add(candidate);
    atTarget.set(candidate.path, group);
  }
  const remember = (path: string) => {
    recent.delete(path);
    recent.add(path);
    if (recent.size > 256) recent.delete(recent.values().next().value!);
  };

  async function assess(candidate: Candidate, caller: Speaker) {
    const { from, path, moved } = candidate, { signal, by } = caller;
    let key = register()?.keyOf(path);
    const stillHere = () => {
      const index = register();
      if (!index || index.keyOf(path) !== key || pending.get(from) !== candidate) return false;
      const other = index.keyOf(from);
      if (!moved) return !other || !key || !index.same(other, key);
      const state = index.about(moved);
      return !!key && index.same(key, moved) && state.is === "here" && state.path === path && (!other || index.same(other, moved));
    };
    if (!stillHere()) return;
    const allowed = permitted([path, from], signal);
    if (!allowed || !stillHere()) return;
    const inspect = (target: string) => files.inspect(target, by, signal);
    const [ours, theirs] = await Promise.all([inspect(path), inspect(from)]);
    if (!ours.bytes || !theirs.bytes || ours.sum === theirs.sum || !allowed() || !stillHere()) return;
    const fingerprint = (left: string) => JSON.stringify([key, path, left, theirs.sum]);
    if (done.get(from) === fingerprint(ours.sum)) return;
    const trusted = !!moved || files.syncCopy?.(path) === true;
    const base = trusted ? await ancestor(context, candidate, caller) : null;
    const valid = (created?: FileKey) => {
      key ??= created;
      return allowed() && stillHere();
    };
    const current = async (target: string, seen: ConflictVersion) => valid() && (await inspect(target)).sum === seen.sum;
    if (!await current(path, ours) || !await current(from, theirs)) return;
    const result = await compare({ path, generation: base?.id ?? "sync-copy", base: base?.bytes ?? null, ours, theirs }, caller, valid);
    if ("hold" in result) throw new Refusal("waiting", {
      en: `Both versions of ${path} are still here. Retry after the sync issue clears.`,
      zh: `${path} 的两版内容均已保留。同步问题解决后请重试。`,
    });
    if (!valid()) return;
    if (!base || !result.bytes || result.bytes.length === ours.bytes.length && result.bytes.every((value, i) => value === ours.bytes[i])) {
      done.set(from, fingerprint(ours.sum));
      return;
    }
    if (!await current(from, theirs) || !await current(path, ours) || !valid()) return;
    if (!await files.replace(path, ours, result.bytes, by, signal)) return;
    const after = await inspect(path);
    if (after.bytes && after.bytes.length === result.bytes.length && after.bytes.every((value, i) => value === result.bytes![i])) done.set(from, fingerprint(after.sum));
  }

  const check = async (candidates: Set<Candidate>, from: Speaker) => {
    if (!candidates.size) return;
    await context.work.run({ keys: ["conflict-join"], from, signal: from.signal }, async caller => {
      for (const one of candidates) await assess(one, caller);
    });
  };
  context.hear(registerChanged, async ({ moved }, caller) => {
    const candidates = new Set<Candidate>();
    for (const { from, to: path, key } of moved) {
      if (!/\.md$/i.test(path) || from === path) continue;
      const candidate = { from, path, moved: key };
      for (const previous of atTarget.get(from) ?? []) {
        if (previous.moved === key) track({ ...previous, path });
      }
      track(candidate);
      if (recent.has(from)) candidates.add(candidate);
    }
    await check(candidates, caller);
  });
  context.hear(filesChanged, async ({ files: changed }, caller) => {
    const candidates = new Set<Candidate>();
    for (const { path, is, origin } of changed) {
      if (is === "deleted") {
        recent.delete(path);
        done.delete(path);
        if (!pending.get(path)?.moved) forget(path);
        continue;
      }
      if (origin.is !== "carrier" && origin.is !== "other") continue;
      remember(path);
      const original = copyOf(path);
      if (original && !pending.has(path)) track({ from: path, path: original });
      const matching = pending.get(path);
      if (matching) candidates.add(matching);
      for (const item of atTarget.get(path) ?? []) if (recent.has(item.from)) candidates.add(item);
    }
    await check(candidates, caller);
  });
}
