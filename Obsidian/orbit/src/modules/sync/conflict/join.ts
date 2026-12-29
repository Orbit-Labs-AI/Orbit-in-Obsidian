import {
  conflictLimits, type ConflictFiles, type ConflictIssue, type ConflictLedger, type ConflictVersion, type Divergence,
  type JoinConflicts, type Landing,
} from "../../../contracts/conflict.ts";
import { ensureFile, fileRegister, type FileKey, type FileRegister } from "../../../contracts/document.ts";
import { transferGuard, type Guard } from "../../../contracts/guard.ts";
import { files as vaultFiles, Refusal, type Context, type Key, type Speaker } from "../../../kernel/index.ts";
import { merge, type Kind } from "../../../shared/merge/index.ts";
import { sources } from "./sources.ts";
import { taskPage, taskVersions } from "./tasks.ts";

const lines = new Set(("js mjs cjs ts tsx jsx css scss less py sh bash zsh ps1 bat cmd rb go rs java kt swift c h cc cpp hpp cs php pl lua r sql " +
  "yml yaml toml ini cfg conf html htm xml svg vue svelte lock gitignore gitattributes editorconfig env base").split(" "));
const store = /^(?:Orbit|Collaboration|Agent\/collaboration)\//i;
const changed = () => new Refusal("changed", { en: "Both versions are kept. Check the file again.", zh: "两版内容均已保留，请重新核对文件。" });
const fits = (s: string) => s.isWellFormed() && encoder.encode(s).length <= conflictLimits.passage;
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export async function checksum(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}
function words(bytes: Uint8Array | null) {
  if (bytes === null || bytes.includes(0)) return null;
  try { return decoder.decode(bytes); } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}
function kind(path: string): Kind {
  const extension = path.split(".").at(-1)!.toLowerCase();
  if (extension === "canvas" || extension === "json") return extension;
  return extension === "md" ? "note" : lines.has(extension) ? "lines" : "text";
}
function freeze(version: ConflictVersion): ConflictVersion {
  return { ...version, ...(version.bytes && { bytes: version.bytes.slice() }), by: { ...version.by },
    ...(version.copy && { copy: { ...version.copy } }) } as ConflictVersion;
}
function snapshot(row: Divergence): Divergence {
  return { ...row, base: row.base?.slice() ?? null, ours: freeze(row.ours), theirs: freeze(row.theirs) };
}
function order(a: ConflictVersion, b: ConflictVersion) {
  if (!a.bytes || !b.bytes) return a.bytes ? -1 : b.bytes ? 1 : 0;
  const n = Math.min(a.bytes.length, b.bytes.length);
  for (let i = 0; i < n; i++) if (a.bytes[i] !== b.bytes[i]) return a.bytes[i]! - b.bytes[i]!;
  return a.bytes.length - b.bytes.length;
}

export type JoiningFiles = Pick<ConflictFiles, "preserve" | "inspect" | "replace" | "syncCopy">;
export function join(context: Context, ledger: Pick<ConflictLedger, "save">, files: JoiningFiles): JoinConflicts {
  let guard: Guard | undefined, register: FileRegister | undefined;
  context.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  context.items(fileRegister, items => { register = items.find(item => item.module === "document")?.code; });

  function permitted(paths: readonly string[], signal: AbortSignal) {
    const rule = guard, generation = rule?.generation;
    const valid = () => !signal.aborted && !!rule && rule === guard && rule.generation === generation &&
      paths.every(path => rule.privacy(path) === "shared");
    return valid() ? valid : undefined;
  }

  async function one(entry: Divergence, caller: Speaker, current?: (created?: FileKey) => boolean): Promise<Landing> {
    const { path, generation, base, ours, theirs } = entry;
    const signal = caller.signal;
    signal.throwIfAborted();
    const [a, b] = order(ours, theirs) <= 0 ? [ours, theirs] : [theirs, ours];
    const hold = { path, hold: "clash" } as const;
    const ready = (bytes: Uint8Array | null, records: Key<"conflict">[] = []): Landing => ({ path, bytes, records });
    const allowed = permitted([path], signal);
    if (!allowed || !generation) return hold;
    for (const side of [a, b]) if (side.bytes && await checksum(side.bytes) !== side.sum) return hold;
    if (!allowed()) return hold;
    if (a.sum === b.sum) return ready(a.bytes);
    if (store.test(path) && path !== taskPage) return hold;
    const original = words(base), first = words(a.bytes), second = words(b.bytes);
    const binary = /\.excalidraw\.md$/i.test(path) || !!a.bytes && first === null || !!b.bytes && second === null ||
      !!base && original === null || [first, second].some(text => text && /^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\n/.test(text));
    const common = base && await checksum(base);
    if (!allowed()) return hold;
    if (common && (common === a.sum || common === b.sum)) return ready(common === a.sum ? b.bytes : a.bytes);
    const triple = !binary && original !== null && first !== null && second !== null
      ? path === taskPage ? taskVersions(original, first, second) : { base: original, ours: first, theirs: second } : null;
    if (path === taskPage && !triple) return hold;
    const result = triple ? merge(kind(path), triple) : null;
    const joined = result?.origin === "given" ? result : null;
    const bytes = joined ? encoder.encode(joined.text) : a.bytes;
    if (joined && !joined.clashes.length) return ready(bytes);
    let file = register?.keyOf(path) ?? null;
    if (!file && !store.test(path) && context.has(vaultFiles)) {
      const target = context.use(vaultFiles, caller).get(path);
      if (target && !target.folder) {
        if (!register || !allowed() || current && !current()) return hold;
        file = (await caller.call(ensureFile, { path })).out.file;
        if (current && !current(file)) return hold;
      }
    }
    const stable = () => allowed() && (!current || current()) && (register?.keyOf(path) ?? null) === file;
    const group = [generation, file ?? path, common, a.sum, b.sum];
    const records: Key<"conflict">[] = [];
    const save = async (issue: ConflictIssue, at: unknown) => {
      const conflict: Key<"conflict"> = `conflict:${await checksum(encoder.encode(JSON.stringify([...group, at])))}`;
      if (!stable()) throw changed();
      await ledger.save({ conflict, path, issue }, caller);
      records.push(conflict);
    };
    async function complete(side: ConflictVersion, text: string | null, copyNeeded: boolean): Promise<ConflictIssue["first"]> {
      if (!side.bytes) return { by: side.by, sum: null, words: null, copy: null };
      if (!stable()) throw changed();
      const copy = side.copy ?? (copyNeeded ? await files.preserve(path, side, signal) : null);
      if (copy) {
        const permittedCopy = permitted([copy.path], signal);
        if (!permittedCopy || copy.path === path || copy.sum !== side.sum) throw changed();
        const saved = await files.inspect(copy.path, caller.by, signal);
        if (!saved.bytes || await checksum(saved.bytes) !== side.sum || !permittedCopy()) throw changed();
      }
      return { by: side.by, sum: side.sum, words: copyNeeded ? null : text, copy };
    }
    let whole = !joined;
    if (joined) for (const clash of joined.clashes) {
      if (records.length === conflictLimits.perFile - 1 && joined.clashes.length > conflictLimits.perFile ||
          ![clash.base, clash.ours, clash.theirs, clash.quote].every(fits)) { whole = true; break; }
      const { reason, quote, prefix, suffix, line, from, to, pointer, repeat } = clash;
      const anchor = { reason, quote, prefix, suffix, line, from, to, ...(pointer && { pointer }),
        ...(repeat && { repeat: { index: repeat[0], count: repeat[1] } }) };
      const side = (source: ConflictVersion, words: string) => ({ by: source.by, sum: source.sum, words, copy: null });
      await save({ kind: clash.kind, file, first: side(a, clash.ours), second: side(b, clash.theirs), base: clash.base, anchor },
        pointer ?? [from, to, repeat ?? null]);
    }
    if (whole) {
      const copy = binary || !!joined || ![first, second, original].every(text => text === null || fits(text));
      const reason = !base ? "missing" : result?.origin === "unrelated" ? "unrelated" : "unsafe";
      const anchor = !copy && first !== null ? { reason, quote: first, prefix: "", suffix: "", from: 0, to: first.length, line: 0 } as const : null;
      await save({ file, kind: !b.bytes ? "deleted" : copy ? "binary" : "text", anchor,
        base: original !== null && fits(original) ? original : null, first: await complete(a, first, copy), second: await complete(b, second, copy) }, "whole");
    }
    return stable() ? ready(bytes, records) : hold;
  }

  sources(context, files, () => register, permitted, one);
  return (batch, signal) => {
    const pending = batch.map(snapshot);
    return context.work.run({ keys: ["conflict-join"], signal }, async caller => {
      const done: Landing[] = [];
      for (const entry of pending) {
        if (done.length) await context.work.breathe(caller);
        try { done.push(await one(entry, caller)); }
        catch {
          caller.signal.throwIfAborted();
          done.push({ path: entry.path, hold: "clash" });
        }
      }
      return done;
    });
  };
}
