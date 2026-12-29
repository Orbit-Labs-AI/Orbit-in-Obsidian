import type { pagePrivacy } from "../../contracts/document.ts";
import { panes, places, vaultRules, type GlobRule, type PaneConfig } from "../../contracts/split.ts";
import { digest, Refusal, type Change, type Context } from "../../kernel/index.ts";

export const privateRefusal = {
  code: "private-in-vault",
  says: { zh: "只有确认可共享的路径才能保存到仓库。", en: "Only paths confirmed as shared can be saved in the vault." },
} as const;

export const localNotice = {
  zh: "选中的路径未全部确认可共享，因此这次修改只保存在这台设备上。",
  en: "This change stays on this device because not every selected path is known to be shared.",
};

export const sharedKey = (path: string) => "split:" + digest(path);
const isKey = (id: string) => /^split:[0-9a-z]{20}$/.test(id);

export class Sharing {
  readonly team: boolean;
  readonly #context: Context;
  readonly #privacy: typeof pagePrivacy;

  constructor(context: Context, privacy: typeof pagePrivacy) {
    this.#context = context;
    this.#privacy = privacy;
    this.team = context.workspace?.kind !== "solo";
  }

  local(path: string, folder = false) {
    const workspace = this.#context.workspace;
    if (!workspace) return true;
    const value = this.#privacy(workspace, path);
    if (!this.team) return value === "private";
    return value !== "shared" || folder && this.#privacy(workspace, path + "/_") !== "shared";
  }

  key(path: string) { return this.team ? sharedKey(path) : path; }
  address(path: string) { return this.team ? { file: path } : {}; }
  rule(rule: GlobRule & { readonly original?: string | undefined }) {
    return [rule.pattern, rule.original].some(raw => raw !== undefined &&
      this.local(raw.replace(/^\/+|\/+$/g, ""), rule.foldersOnly));
  }
  hidden(line: string) { return this.local(line.trim().replace(/^!?\s*\/*|\/+$/g, ""), true); }
  pane(pane: PaneConfig) { return pane.folders.some(f => this.local(f.path, true)); }

  require(paths: readonly string[], rules: readonly GlobRule[] = [], hidden: readonly string[] = [], layout: readonly PaneConfig[] = []) {
    if (paths.some(p => this.local(p)) || rules.some(r => this.rule(r)) ||
        hidden.some(line => this.hidden(line)) || layout.some(p => this.pane(p))) {
      throw new Refusal(privateRefusal.code, privateRefusal.says);
    }
  }

  unsafe(change: Change): boolean {
    if (!this.team) return false;
    if (change.in === places.id) {
      if (!isKey(change.id)) return true;
      const prior = change.set.prior as { origin?: string } | null;
      if (prior?.origin && !isKey(prior.origin)) return true;
      if (Object.values(change.set).every(value => value === null || value === true)) return false;
      const path = change.set.file ?? this.#context.get(places, change.id)?.file;
      return typeof path !== "string" || this.local(path) || sharedKey(path) !== change.id;
    }
    for (const [field, value] of Object.entries(change.set)) {
      if (!value || field.startsWith("$")) continue;
      if (change.in === panes.id) {
        if (field.startsWith("panes/") && this.pane(value as PaneConfig)) return true;
        if (field === "alternatives" && (value as PaneConfig[]).some(p => this.pane(p))) return true;
      }
      if (change.in === vaultRules.id) {
        if (field.startsWith("hiddenExceptions/") && this.hidden(String(value))) return true;
        if (field === "patterns" && (value as GlobRule[]).some(r => this.rule(r))) return true;
        if (field === "legacy" && (value as { patterns: GlobRule[] }).patterns.some(r => this.rule(r))) return true;
        if (field === "alternatives" && (value as GlobRule[][]).some(group => group.some(r => this.rule(r)))) return true;
      }
    }
    return false;
  }
}
