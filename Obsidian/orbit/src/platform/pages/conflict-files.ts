import { isOrbitRoot, taskPage } from "../../shared/orbit-root.ts";
import type { App } from "obsidian";
import { checksum, conflictHelp, type ConflictFiles, type ConflictVersion, type JoinConflicts } from "../../contracts/conflict.ts";
import { portable, type Guard } from "../../contracts/guard.ts";
import { digest, Refusal, type Pages } from "../../kernel/index.ts";
import type { Protection } from "../host/protection.ts";
import { readVaultBytes } from "../services/files.ts";
import { watchCopies } from "../obsidian-sync/borrowed.ts";
import { canvasTurn, watchCanvases } from "./canvas.ts";
import type { ClashStore } from "./clash.ts";
import { bare } from "./text.ts";

const encode = new TextEncoder(), decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const note = /\.(md|markdown)$/i, board = /\.canvas$/i;
const same = (a: Uint8Array | null, b: Uint8Array | null) => a === b || !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
const denied = () => new Refusal("denied", conflictHelp.denied);
const changed = () => new Refusal("stale", conflictHelp.changed);
const busy = () => new Refusal("busy", conflictHelp.busy);

function checkPath(path: string) {
  if (!path || !path.isWellFormed() || path.split("/").some(part => !portable(part) || part.startsWith(".")) ||
      (isOrbitRoot(path.split("/", 1)[0]!) || /^Collaboration\//i.test(path)) && path !== taskPage) throw denied();
}

function bounded(text: string, room: number) {
  let out = "";
  for (const char of text) {
    room -= encode.encode(char).length;
    if (room < 0) break;
    out += char;
  }
  return out;
}

function copyName(path: string, version: ConflictVersion, index: number) {
  const start = path.lastIndexOf("/") + 1, dir = path.slice(0, start);
  const dot = path.lastIndexOf("."), ext = dot > start ? path.slice(dot) : "";
  const who = (version.by.person || version.by.device || "").normalize("NFC").replace(/[\\/:*?"<>|\p{Cc}]/gu, "").trim();
  const at = version.by.at?.slice(0, 16).replace("T", " ").replace(":", "") ?? version.sum!.slice(0, 12);
  const suffix = " (conflict " + (who ? bounded(who, 48) + " " : "") + at + (index ? " " + (index + 1) : "") + ")" + ext;
  const stem = bounded(path.slice(start, ext ? dot : undefined), 240 - encode.encode(dir + suffix).length);
  if (!stem) throw denied();
  return dir + stem + suffix;
}

export function noteBackups(protection: Protection) {
  const held = new Map<string, Set<Uint8Array>>();
  return {
    backed(path: string, bytes: Uint8Array) {
      const copies = held.get(path) ?? new Set();
      held.set(path, copies);
      copies.add(bytes);
      return () => { copies.delete(bytes); if (!copies.size) held.delete(path); };
    },
    protection: {
      ...protection,
      async keep(path, bytes, reason) {
        if (reason === "module" && [...held.get(path) ?? []].some(before => same(before, bytes))) return;
        await protection.keep(path, bytes, reason);
      },
    } satisfies Protection,
  };
}

interface Host {
  readonly app: App;
  readonly pages: Pages;
  readonly clashes: Pick<ClashStore, "all" | "remove">;
  readonly signal: AbortSignal;
  now(): number;
  check(path: string): void;
  backed?: NonNullable<ConflictFiles["backed"]>;
}

export interface ConflictAccess extends ConflictFiles {
  readonly join: JoinConflicts;
}

export function conflictAccess(host: Host): ConflictAccess {
  const { app: { vault, workspace }, pages, clashes } = host;
  let active: { join: JoinConflicts; guard: () => Guard | undefined; changed: () => void; signal: AbortSignal } | undefined;
  let trusted: ReturnType<typeof watchCopies> | undefined;
  const files = new Map<string, Promise<unknown>>();

  function live(path: string, signal: AbortSignal) {
    checkPath(path);
    const policy = active?.guard(), generation = policy?.generation, owner = active;
    if (!owner || !policy) throw denied();
    return () => {
      signal.throwIfAborted();
      owner.signal.throwIfAborted();
      if (owner !== active || policy !== owner.guard() || generation !== policy.generation || policy.privacy(path) === "unknown") throw denied();
      host.check(path);
      return policy;
    };
  }

  const inspect: ConflictFiles["inspect"] = async (path, by, signal) => {
    const check = live(path, signal);
    check();
    const file = vault.getFileByPath(path);
    const source = { person: null, at: null, device: null };
    if (!file) {
      if (await vault.adapter.exists(path)) throw busy();
      return { by: source, sum: null, bytes: null };
    }
    let bytes = await readVaultBytes(vault, file);
    if (note.test(path)) {
      if (pages.panes(path).some(pane => pane.composing)) throw busy();
      const raw = await pages.turn(path, { is: "orbit", by, module: "sync" }, now => ({ write: null, then: () => now.raw }), signal);
      if (raw === null) throw busy();
      const mark = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
      bytes = encode.encode(mark ? "\uFEFF" + bare(raw) : raw);
    } else if (board.test(path)) {
      const turn = canvasTurn(workspace, path, decode.decode(bytes));
      bytes = encode.encode(turn.live);
    }
    const sum = await checksum(bytes);
    check();
    if (file.path !== path) throw changed();
    return { by: source, bytes, sum };
  };

  const preserve: ConflictFiles["preserve"] = async (path, version, signal, permit) => {
    const allowed = live(path, signal);
    allowed();
    const bytes = version.bytes?.slice();
    if (!bytes || await checksum(bytes) !== version.sum) throw changed();
    for (let i = 0; i < 32; i++) {
      const name = copyName(path, version, i);
      const check = live(name, signal);
      if (permit && !await permit(name)) throw denied();
      if (allowed().privacy(path) !== check().privacy(name)) throw denied();
      if (await vault.adapter.exists(name, false)) {
        const existing = vault.getFileByPath(name);
        if (existing?.path === name && same(bytes, await readVaultBytes(vault, existing))) {
          check(); allowed();
          return { path: name, sum: version.sum };
        }
        continue;
      }
      if (allowed().privacy(path) !== check().privacy(name)) throw denied();
      try { await vault.createBinary(name, bytes.buffer); }
      catch (error) { if (await vault.adapter.exists(name)) continue; throw error; }
      const saved = vault.getFileByPath(name);
      if (!saved || !same(bytes, await readVaultBytes(vault, saved))) throw changed();
      check(); allowed();
      return { path: name, sum: version.sum };
    }
    throw busy();
  };

  const replace: ConflictFiles["replace"] = async (path, seen, next, by, signal, review) => {
    const rule = live(path, signal);
    const check = () => { review?.check(); return rule(); };
    const before = seen.bytes?.slice() ?? null, after = next?.slice() ?? null;
    if (files.has(path)) throw busy();
    const run = async () => {
      check();
      const current = await inspect(path, by, signal);
      if (current.sum !== seen.sum || !same(before, current.bytes)) return false;
      if (same(before, after)) return true;
      const file = vault.getFileByPath(path);
      if (!!file !== !!before) return false;
      if (before && !review?.guardKept) await check().beforeWrite(path, before, "merge");
      check();
      if (!file && after) {
        if (await vault.adapter.exists(path, false)) return false;
        check();
        await vault.createBinary(path, after.buffer);
      } else if (file && before) {
        if (note.test(path) && after) {
          const release = host.backed?.(path, before);
          try {
            const expected = bare(decode.decode(before)), wanted = decode.decode(after);
            const saved = await pages.turn(path, { is: "orbit", by, module: "sync" }, now => {
              check();
              if (file.path !== path || bare(now.raw) !== expected || now.panes.some(pane => pane.composing)) throw changed();
              return { write: wanted, then: yes => yes };
            }, signal);
            if (!saved) return false;
          } finally { release?.(); }
        } else {
          const disk = await readVaultBytes(vault, file);
          const turn = board.test(path) ? canvasTurn(workspace, path, decode.decode(disk)) : undefined;
          if (!same(before, turn ? encode.encode(turn.live) : disk) || file.path !== path) return false;
          check();
          if (!after) {
            if (turn?.open || pages.panes(path).length || !same(before, disk)) throw busy();
            await vault.trash(file, true);
          } else if (turn) {
            const text = decode.decode(after);
            await vault.process(file, raw => {
              check();
              if (file.path !== path || raw !== decode.decode(disk) || !turn.ready()) throw changed();
              return text;
            });
            turn.show(text);
          } else await vault.modifyBinary(file, after.buffer);
        }
      } else return false;
      check();
      return same((await inspect(path, by, signal)).bytes, after);
    };
    const writing = run();
    files.set(path, writing);
    try { return await writing; }
    finally { files.delete(path); }
  };

  return {
    inspect, preserve, replace, ...(host.backed && { backed: host.backed }),
    local: async signal => { signal.throwIfAborted(); return clashes.all(); },
    async dismissLocal(id, binding, signal) {
      if (!/^[\da-f-]{36}$/i.test(id)) throw denied();
      const found = (await clashes.all()).find(raw => {
        try { return JSON.parse(raw)?.id === id; }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; return false; }
      });
      if (!found) return;
      if (digest(found) !== binding) throw changed();
      signal.throwIfAborted();
      await clashes.remove(id);
      active?.changed();
    },
    async beside(first, second, signal) {
      if (first.path === second.path) throw changed();
      const verify = async ({ path, sum }: typeof first) => {
        const check = live(path, signal);
        check();
        const file = vault.getFileByPath(path);
        if (!file || await checksum(await readVaultBytes(vault, file)) !== sum) throw changed();
        return () => {
          check();
          if (file.path !== path || vault.getFileByPath(path) !== file) throw changed();
          return file;
        };
      };
      const [left, right] = await Promise.all([verify(first), verify(second)]);
      const a = left(), b = right();
      const start = workspace.getLeaf("tab");
      await start.openFile(a);
      signal.throwIfAborted();
      if (right() !== b) throw changed();
      workspace.setActiveLeaf(start);
      await workspace.getLeaf("split", "vertical").openFile(b);
    },
    syncCopy: path => trusted?.has(path) ?? false,
    connect(join, changed, guard = () => undefined) {
      host.signal.throwIfAborted();
      if (active) throw busy();
      const life = new AbortController();
      const signal = AbortSignal.any([host.signal, life.signal]);
      active = { join, changed, signal, guard };
      trusted = watchCopies(host.app, host.now);
      const release = watchCanvases(workspace, () => changed());
      const stop = () => {
        active = undefined;
        trusted?.stop();
        trusted = undefined;
        release();
      };
      signal.addEventListener("abort", stop, { once: true });
      return () => life.abort();
    },
    async join(batch, signal, turn) {
      if (!active) return batch.map(({ path }) => ({ path, hold: "clash" as const, ...(turn && { retry: true as const }) }));
      return active.join(batch, AbortSignal.any([signal, active.signal]), turn);
    },
  };
}
