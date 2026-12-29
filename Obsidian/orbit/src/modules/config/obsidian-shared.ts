import { Refusal, updateSettings, type Json, type Line, type Lines, type Stay, type Tx } from "../../kernel/index.ts";
import {
  appearanceState,
  keepOwnAppearance,
  revertAppearance,
  saveAppearanceState,
  sharedObsidian,
  shareObsidianFile,
} from "../../contracts/config.ts";
import {
  applyAppearance,
  classifyObsidianPath,
  diffAppearance,
  mergeHotkeys,
  normalizeAppearanceOverrides,
  normalizeObsidianRelative,
  scrubSharedObject,
} from "../../shared/config-policy.ts";
import { sameValue, SettingLoop } from "../../shared/setting-loop.ts";

export interface ObsidianFilesPort {
  readonly configDir: string;
  read(path: string): Promise<string | undefined>;
  write(path: string, content: string): Promise<void>;
  remove(path: string): Promise<void>;
  list(folder: string): Promise<readonly string[]>;
}

const formatJson = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

function parseJsonObject(text: string): Record<string, Json> | null {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, Json> : null;
  } catch {
    return null;
  }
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
  input: { readonly overrides?: Json | null; readonly base?: Json | null; readonly hotkeysBase?: Json | null },
) {
  const existing = tx.get(appearanceState, "here");
  const next = {
    overrides: input.overrides !== undefined ? input.overrides : existing?.overrides ?? null,
    base: input.base !== undefined ? input.base : existing?.base ?? null,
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
  readonly #loop = new SettingLoop(3, 3_600_000);

  constructor(options: ObsidianConfigSyncOptions) {
    this.#stay = options.stay;
    this.#files = options.files;
    this.#role = options.role;
    this.#now = options.now;
    this.#report = options.report;
  }

  watch(): () => void {
    const stopShared = this.#stay.live(sharedObsidian, {}, () => {});
    const stopState = this.#stay.live(appearanceState, {}, () => {});
    return () => { stopShared(); stopState(); };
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
          zh: `由于本机反复改回，“${rel}”已暂停同步。`,
        }));
      }
      return false;
    }
    await this.#files.write(this.#fullPath(rel), next);
    this.#loop.commit(rel, { before: current ?? null, value: next }, now);
    return true;
  }

  async reconcile(): Promise<{ readonly updated: readonly string[]; readonly held: readonly string[] }> {
    if (this.#stay.workspace.kind !== "team") return { updated: [], held: [] };
    const rows = [...this.#stay.all(sharedObsidian)];
    const updated: string[] = [];
    const keepOwn = this.#stay.setting(keepOwnAppearance);
    const state = this.#stay.get(appearanceState, "here");

    for (const row of rows) {
      if (row.content === null) continue;
      const full = this.#fullPath(row.path);
      const localText = await this.#files.read(full);

      if (row.path === "appearance.json") {
        const teamObj = parseJsonObject(row.content);
        if (!teamObj) continue;
        const localObj = localText ? parseJsonObject(localText) : null;
        let overrides = normalizeAppearanceOverrides(state?.overrides ?? null);
        if (keepOwn) {
          const baseTeam = state?.base && typeof state.base === "object" && !Array.isArray(state.base) ? state.base : teamObj;
          if (localObj) {
            const derived = diffAppearance(localObj, baseTeam);
            if (derived) overrides = derived;
          }
          await this.#stay.call(saveAppearanceState, { overrides: overrides as unknown as Json | null, base: teamObj });
        } else if (state?.overrides !== null) {
          overrides = null;
          await this.#stay.call(saveAppearanceState, { overrides: null, base: teamObj });
        }
        const merged = applyAppearance(teamObj, overrides, keepOwn);
        const nextText = formatJson(merged);
        if (await this.#writeGuarded(row.path, localText, nextText)) updated.push(row.path);
        continue;
      }

      if (row.path === "hotkeys.json") {
        const teamKeys = parseJsonObject(row.content);
        if (!teamKeys) continue;
        const localKeys = localText ? parseJsonObject(localText) ?? {} : {};
        const prevBase = state?.hotkeysBase && typeof state.hotkeysBase === "object" && !Array.isArray(state.hotkeysBase)
          ? state.hotkeysBase as Record<string, Json>
          : {};
        const merged = mergeHotkeys(localKeys, teamKeys, prevBase);
        await this.#stay.call(saveAppearanceState, { hotkeysBase: teamKeys });
        const nextText = formatJson(merged);
        if (await this.#writeGuarded(row.path, localText, nextText)) updated.push(row.path);
        continue;
      }

      if (await this.#writeGuarded(row.path, localText, row.content)) updated.push(row.path);
    }
    return { updated, held: this.#loop.heldKeys() };
  }
}
