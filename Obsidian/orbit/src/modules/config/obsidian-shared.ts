import type { Actor, RecordChange } from "../../contracts/access.ts";
import { maintainers, type Maintainers } from "../../contracts/maintainers.ts";
import { Refusal, sameValue, scrubSharedObject, SettingLoop, updateSettings, type Json, type Line, type Lines, type May, type Of, type Stamp, type Stay, type Tx } from "../../kernel/index.ts";
import {
  appearanceState,
  keepOwnAppearance,
  revertAppearance,
  saveAppearanceState,
  sharedObsidian,
  shareObsidianFile,
  type ObsidianFilesPort,
} from "../../contracts/config.ts";
import {
  applyAppearance,
  classifyObsidianPath,
  diffAppearance,
  mergeHotkeys,
  normalizeObsidianRelative,
} from "./policy.ts";

const formatJson = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

const object = (value: unknown): Record<string, Json> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, Json> : undefined;

function parseJsonObject(text: string): Record<string, Json> | null {
  try {
    return object(JSON.parse(text)) ?? null;
  } catch {
    return null;
  }
}

export function mayChangeSharedObsidian(_change: RecordChange<typeof sharedObsidian>, by: Actor): May {
  if (by.maintains && !by.solo) return { yes: true };
  return {
    yes: false,
    code: "not-allowed",
    says: { en: "Only a maintainer can change team Obsidian settings.", zh: "只有维护者可以修改团队共享的 Obsidian 设置。" },
  };
}

export function shareObsidianHandler(tx: Tx, input: { readonly path: string; readonly content?: string | null }) {
  const rel = normalizeObsidianRelative(input.path);
  const kind = rel ? classifyObsidianPath(rel) : null;
  if (!rel || !kind) {
    throw new Refusal("invalid", {
      en: `"${input.path}" is not a shareable Obsidian settings file.`,
      zh: `“${input.path}”不是可共享的 Obsidian 设置文件。`,
    });
  }
  if (input.content === null || input.content === undefined) {
    if (tx.get(sharedObsidian, rel)) tx.change(sharedObsidian, rel, { content: null });
    return { path: rel, removed: [] as string[] };
  }
  let content = input.content;
  let removed: readonly string[] = [];
  if (kind.kind === "config") {
    let parsed: unknown;
    try { parsed = JSON.parse(input.content); }
    catch { throw new Refusal("invalid", { en: `"${rel}" is not valid JSON.`, zh: `“${rel}”不是有效的 JSON 文件。` }); }
    const scrubbed = scrubSharedObject(parsed);
    removed = scrubbed.removed;
    content = formatJson(scrubbed.value);
  }
  const existing = tx.get(sharedObsidian, rel);
  if (existing) tx.change(sharedObsidian, rel, { kind: kind.kind, content });
  else tx.create(sharedObsidian, { kind: kind.kind, content }, { key: rel });
  return { path: rel, removed: [...removed] };
}

export function saveAppearanceStateHandler(
  tx: Tx,
  input: Of<typeof saveAppearanceState.input>,
) {
  const existing = tx.get(appearanceState, "here");
  const next = {
    overrides: input.overrides !== undefined ? input.overrides : existing?.overrides ?? null,
    base: input.base !== undefined ? input.base : existing?.base ?? null,
    saved: input.saved !== undefined ? input.saved : existing?.saved ?? null,
    hotkeysBase: input.hotkeysBase !== undefined ? input.hotkeysBase : existing?.hotkeysBase ?? null,
  };
  if (existing) tx.change(appearanceState, "here", next);
  else tx.create(appearanceState, next, { key: "here" });
}

export function revertAppearanceHandler(tx: Tx) {
  tx.do(updateSettings, { set: { [keepOwnAppearance.id]: false }, for: "device" });
}

export function drawSharedPart(stay: Stay): Lines {
  return (_stay, show) => stay.live(sharedObsidian, {}, rows => {
    const names = rows.filter(row => row.content !== null).map(row => row.path).sort();
    const lines: Line[] = names.length
      ? [{
          kind: "says",
          id: "config.shared.summary",
          says: { zh: "团队共享了 {count} 项 Obsidian 设置（{list}）。", en: "The team shares {count} Obsidian settings files ({list})." },
          places: {
            count: { words: { zh: String(names.length), en: String(names.length) } },
            list: { words: { zh: names.join("、"), en: names.join(", ") } },
          },
        }]
      : [{
          kind: "says",
          id: "config.shared.empty",
          says: { zh: "团队还没有共享 Obsidian 设置文件。", en: "No Obsidian settings files are shared by the team yet." },
          places: {},
        }];
    show(lines);
  });
}

export function drawRevertAppearancePart(stay: Stay): Lines {
  return (_stay, show) => {
    const render = () => {
      const keepOwn = stay.setting(keepOwnAppearance);
      const hasTeam = stay.get(sharedObsidian, "appearance.json")?.content != null;
      if (!keepOwn || !hasTeam) {
        show([]);
        return;
      }
      show([{
        kind: "act",
        id: "config.revert-appearance.button",
        act: {
          by: revertAppearance,
          input: {},
          name: { zh: "恢复为团队外观", en: "Revert to team appearance" },
          icon: "rotate-ccw",
        },
      }]);
    };
    const stopA = stay.settings([keepOwnAppearance], render);
    const stopB = stay.live(sharedObsidian, {}, render);
    render();
    return () => { stopA(); stopB(); };
  };
}

export interface ObsidianConfigSyncOptions {
  readonly stay: Stay;
  readonly files: ObsidianFilesPort;
  readonly role: () => "maintainer" | "member";
  readonly now: () => number;
  readonly report: (where: string, error: unknown) => void;
}

export class ObsidianConfigSync {
  readonly #stay: Stay;
  readonly #files: ObsidianFilesPort;
  readonly #role: () => "maintainer" | "member";
  readonly #now: () => number;
  readonly #report: (where: string, error: unknown) => void;
  readonly #loop = new SettingLoop();
  #tail: Promise<void> = Promise.resolve();
  #authority: Maintainers | undefined;

  constructor(options: ObsidianConfigSyncOptions) {
    this.#stay = options.stay;
    this.#files = options.files;
    this.#role = options.role;
    this.#now = options.now;
    this.#report = options.report;
  }

  watch(): () => void {
    const stop = new AbortController(), signal = AbortSignal.any([stop.signal, this.#stay.signal]);
    let pending = false, hasState = false, hasShared = false, generation = 0;
    let unwatchAuthority: (() => void) | undefined;
    const detachAuthority = () => {
      unwatchAuthority?.();
      unwatchAuthority = undefined;
      this.#authority = undefined;
    };
    const refresh = () => {
      if (!hasState || !hasShared || pending || signal.aborted) return;
      pending = true;
      this.#tail = this.#tail.then(async () => {
        pending = false;
        if (!signal.aborted) await this.#apply(signal);
      }).catch(error => { if (!signal.aborted) this.#report("config.obsidian-shared", error); });
    };
    const bindAuthority = (service: Maintainers) => {
      if (signal.aborted) return;
      if (this.#authority === service) { refresh(); return; }
      detachAuthority();
      this.#authority = service;
      unwatchAuthority = service.watch(refresh);
      refresh();
    };
    const authority = this.#stay.items(maintainers, items => {
      const turn = ++generation;
      const item = items[0];
      if (!item) { detachAuthority(); return; }
      if (item.code) bindAuthority(item.code);
      else void item.load().then(loaded => {
        if (signal.aborted || turn !== generation) return;
        if (loaded) bindAuthority(loaded);
        else detachAuthority();
      }).catch(() => {
        if (turn === generation) detachAuthority();
      });
    });
    const state = this.#stay.live(appearanceState, {}, () => {
      if (hasState) return;
      hasState = true;
      refresh();
    });
    const shared = this.#stay.live(sharedObsidian, {}, () => { hasShared = true; refresh(); });
    const preference = this.#stay.settings([keepOwnAppearance], refresh);
    return () => { stop.abort(); detachAuthority(); authority(); state(); shared(); preference(); };
  }

  #fullPath(rel: string): string {
    return `${this.#files.configDir}/${rel}`;
  }

  #assertMaintainer(): void {
    if (this.#stay.workspace.kind !== "team") {
      throw new Refusal("invalid", { en: "Team Obsidian settings apply only in a team workspace.", zh: "仅团队空间支持共享 Obsidian 设置。" });
    }
    if (this.#role() !== "maintainer") {
      throw new Refusal("not-allowed", { en: "Only a team maintainer can share Obsidian settings.", zh: "只有团队维护者可以共享 Obsidian 设置。" });
    }
  }

  async shareFile(relPath: string): Promise<{ readonly path: string; readonly removed: readonly string[] }> {
    this.#assertMaintainer();
    const rel = normalizeObsidianRelative(relPath, this.#files.configDir);
    const kind = rel ? classifyObsidianPath(rel, this.#files.configDir) : null;
    if (!rel || !kind) {
      throw new Refusal("invalid", { en: `"${relPath}" cannot be shared.`, zh: `无法共享“${relPath}”。` });
    }
    const content = await this.#files.read(this.#fullPath(rel));
    const done = await this.#stay.call(shareObsidianFile, { path: rel, content: content ?? null });
    return done.out;
  }

  async shareAll(): Promise<{ readonly shared: readonly string[]; readonly removed: readonly string[] }> {
    this.#assertMaintainer();
    const listed = await this.#files.list(this.#files.configDir);
    const shared: string[] = [];
    const removed: string[] = [];
    for (const full of listed) {
      const rel = normalizeObsidianRelative(full, this.#files.configDir);
      if (!rel || !classifyObsidianPath(rel, this.#files.configDir)) continue;
      const result = await this.shareFile(rel);
      shared.push(result.path);
      removed.push(...result.removed);
    }
    return { shared, removed };
  }

  async #writeGuarded(rel: string, current: string | undefined, next: string): Promise<boolean> {
    if (sameValue(current, next)) return false;
    const now = this.#now();
    const plan = this.#loop.plan(rel, { current: current ?? null, next, allowNewValue: true }, now);
    if (!plan.allowed) {
      if (plan.newlyHeld) {
        this.#report("config.loop-stop", new Refusal("loop", {
          en: `Stopped syncing "${rel}" after repeated local reverts.`,
          zh: `由于这台设备反复改回，“${rel}”已暂停同步。`,
        }));
      }
      return false;
    }
    await this.#files.write(this.#fullPath(rel), next, current);
    this.#loop.commit(rel, { before: current ?? null, value: next }, now);
    return true;
  }

  reconcile() {
    const result = this.#tail.then(() => this.#apply(this.#stay.signal));
    this.#tail = result.then(() => {}, error => this.#report("config.obsidian-shared", error));
    return result;
  }

  #verified(path: string, last: Stamp): boolean {
    if (!this.#authority) return false;
    if (this.#authority.maintained(last) !== true) return false;
    const wrote = this.#stay.wrote(sharedObsidian, path, "content");
    return !wrote || this.#authority.maintained(wrote) === true;
  }

  async #apply(signal: AbortSignal) {
    const updated: string[] = [];
    const heldAuthority: string[] = [];
    if (this.#stay.workspace.kind === "team") for (const row of this.#stay.all(sharedObsidian)) {
      if (signal.aborted) break;
      if (row.content == null) continue;
      if (!this.#verified(row.path, row.$.last)) {
        heldAuthority.push(row.path);
        continue;
      }
      try {
        if (await this.#applyFile(row.path, row.kind, row.content, signal)) updated.push(row.path);
      } catch (error) {
        if (!signal.aborted) this.#report(this.#fullPath(row.path), error);
      }
    }
    return { updated, held: [...new Set([...this.#loop.heldKeys(), ...heldAuthority])] };
  }

  async #applyFile(path: string, kind: string, content: string, signal: AbortSignal): Promise<boolean> {
    if (normalizeObsidianRelative(path) !== path || classifyObsidianPath(path)?.kind !== kind) {
      throw new Refusal("invalid", "not a shared Obsidian settings path");
    }
    const local = await this.#files.read(this.#fullPath(path));
    signal.throwIfAborted();
    if (kind !== "config") return this.#writeGuarded(path, local, content);
    if (path === "community-plugins.json" || path === "core-plugins.json") {
      const listed = JSON.parse(content);
      if (local !== undefined) JSON.parse(local);
      return this.#writeGuarded(path, local, formatJson(scrubSharedObject(listed).value));
    }
    const team = parseJsonObject(content), mine = local === undefined ? undefined : parseJsonObject(local);
    if (!team || mine === null) throw new Refusal("invalid", {
      en: `Could not read ${path}. Its local copy and merge base were left unchanged.`,
      zh: `无法读取 ${path}。已保留这台设备上的文件和上次合并的版本。`,
    });
    const clean = scrubSharedObject(team).value;
    if (path !== "hotkeys.json" && path !== "appearance.json") {
      return this.#writeGuarded(path, local, formatJson({ ...mine, ...clean }));
    }
    const state = this.#stay.get(appearanceState, "here");
    let merged: Record<string, Json>, next: Of<typeof saveAppearanceState.input>;
    if (path === "hotkeys.json") {
      merged = mergeHotkeys(mine ?? {}, clean, object(state?.hotkeysBase) ?? {});
      next = { hotkeysBase: clean };
    } else if (this.#stay.setting(keepOwnAppearance)) {
      const saved = object(state?.saved);
      merged = saved && (!mine || sameValue(mine, state?.base)) ? saved : mine ?? applyAppearance(clean, state?.overrides, true);
      next = { base: clean, overrides: diffAppearance(merged, clean) as unknown as Json, saved: null };
    } else {
      if (mine && !state?.base && !sameValue(mine, clean)) await this.#stay.call(saveAppearanceState, { saved: mine });
      merged = clean;
      next = { base: clean, overrides: null };
    }
    signal.throwIfAborted();
    const changed = !sameValue(mine, merged);
    if (changed && !await this.#writeGuarded(path, local, formatJson(merged))) return false;
    signal.throwIfAborted();
    if (!state || Object.entries(next).some(([key, value]) => !sameValue(state[key as keyof typeof next], value))) {
      await this.#stay.call(saveAppearanceState, next);
    }
    return changed;
  }
}
