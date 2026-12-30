import type { Name } from "../kernel/index.ts";

export const guardTeamPlatforms = {
  "guard.found-team": {
    mobile: "no: Setting up a team workspace needs a computer with Git.",
  },
  "guard.git-attributes": {
    mobile: "no: .gitattributes and Git binary-filter checks run only on a computer with Git.",
  },
  "guard.git-hook": {
    mobile: "no: Git pre-commit hooks run only on a computer with Git.",
  },
  "guard.hand-over-maintainers": "all",
  "guard.hold-unverified-config": {
    mobile: "another way: Orbit's own team settings use signed Orbit records on every device; Git-synced .obsidian settings and builds are held only on computers with Git.",
  },
  "guard.install-personal-preflight": {
    mobile: "no: Command-line installers run on macOS, Windows and Linux; Obsidian on phone and tablet checks the vault at startup.",
  },
  "guard.install-team-vault": {
    mobile: "no: Command-line installers run on macOS, Windows and Linux; install on phone and tablet through Obsidian's plugin folder or Obsidian Sync.",
  },
  "guard.maintainer-chain": "all",
  "guard.maintainer-signatures": {
    mobile: "no: SSH commit signing and Git signature verification run only on a computer with Git; phone and tablet verify maintainer acts through signed device keys.",
  },
  "guard.private-sort": {
    mobile: "no: Automatic sorting of Git-ignored files runs only on a computer with Git.",
  },
  "guard.protected-paths": "all",
  "guard.top-level-folders": "all",
  "guard.unapproved-plugins": {
    mobile: "no: Git-synced plugin builds are checked only on computers with Git; Obsidian Mobile installs plugins directly through Obsidian.",
  },
  "guard.unverified-device": "all",
} as const;

export const guardReasons = {
  rights: { zh: "当前无权修改，内容已留在本机。获权后会自动同步，也可采用另一版本。", en: "You cannot edit this yet. Your work stays here and syncs when you have access. You can also take the other version." },
  "incoming-rights": { zh: "收到的修改不符合编辑规则，本地内容未被替换。请负责人对比后退回或采用。", en: "An arriving change goes against the edit rules. Your local text was not replaced. Whoever looks after this place can compare and take it back or keep it." },
  "rights-pending": { zh: "正在核对编辑规则，收到的版本暂候处理，本地内容未被替换。", en: "The edit rules are still being checked. The arriving version waits, and your local text was not replaced." },
  "rights-unread": { zh: "这项修改对应的编辑规则记录缺失或无法读取，收到的版本暂候处理，本地内容未被替换。", en: "The record of the edit rules for this change is missing or can't be read. The arriving version waits, and your local text was not replaced." },
  private: { zh: "这个文件在私有文件夹里。要共享它，请先移出该文件夹。", en: "This file is private. Move it out of the private folder to share it." },
  excluded: { zh: "Git 已忽略这个文件。要共享它，请先修改忽略规则。", en: "Git ignores this file. Change the ignore rules to share it." },
  "shared-before": { zh: "这个文件以前共享过。已停止同步，请移除远端副本并检查历史记录。", en: "This file was shared before. Sync has stopped for it. Remove the remote copy and check the history." },
  unknown: { zh: "无法确定这个文件是否可共享。请检查私有文件夹设置和 Git 忽略规则，再重试。", en: "Sharing is uncertain. Check the private folder and Git ignore rules, then retry." },
  many: { zh: "这批删除或回退超过限额，请核对后确认或恢复。", en: "This batch exceeds the limit for deletions or reversions. Check the files and confirm or restore." },
  unexpected: { zh: "无法确认共享记录已保留，请检查后确认删除或恢复。", en: "A shared record may be lost. Check the deletions and confirm or restore the files." },
  restore: { zh: "已保留现有版本。请完成同步以恢复缺失的副本。", en: "The surviving version is safe. Finish syncing to restore the missing copy." },
} as const satisfies Record<string, Name>;

export type GuardReason = keyof typeof guardReasons;

export const guardTeamReasons = {
  ...guardReasons,
  protected: {
    zh: "这个路径受维护者保护，已保留这台设备上的版本并暂不同步。",
    en: "Maintainers protect this path. Your local version is kept aside and not synced.",
  },
  "top-level": {
    zh: "一级文件夹和根目录内容仅维护者可增删或改名，已留在这台设备。",
    en: "Only maintainers can change top-level folders and vault-root items. This stays on your device.",
  },
  "team-file": {
    zh: "团队配置文件或构建须由维护者提交，已留在这台设备。",
    en: "Team settings and builds must come from a maintainer. This file waits on your device.",
  },
  "unverified-device": {
    zh: "这台设备尚未验证团队维护者，受保护修改暂留在这台设备，普通笔记照常同步。",
    en: "This device has not verified the team’s maintainers yet. Protected edits wait here while ordinary notes sync.",
  },
  attributes: {
    zh: ".gitattributes 会改写这个二进制文件，已暂不同步。",
    en: ".gitattributes would rewrite this binary file, so it waits on this device.",
  },
  unsigned: {
    zh: "团队要求维护者签名，但当前无法用 SSH 密钥签名，团队文件暂留在这台设备。",
    en: "The team requires signed maintainer edits, but Git could not sign with your SSH key. Team files wait here.",
  },
} as const satisfies Record<string, Name>;

export type GuardTeamReason = keyof typeof guardTeamReasons;

export const protectionLimits = { maxEntries: 200, maxLength: 200, maxSigners: 100 } as const;

export const fallbackProtection = Object.freeze({
  paths: Object.freeze([
    "AGENTS.md", "README.md", ".agents/", ".github/", ".gitignore", ".gitattributes", ".ignore", ".split-explorer",
    "guides/", "memory/", "templates/", "tools/",
  ]),
  allow: Object.freeze([
    "memory/members/{login}.md", "memory/members/{login}/",
    "memory/members/{person}.md", "memory/members/{person}/",
  ]),
  topLevel: false,
  gitHook: false,
});

export function validProtectionEntry(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > protectionLimits.maxLength) return false;
  if (value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return false;
  return value.replace(/\/$/, "").split("/").every(part => part && part !== "." && part !== "..");
}

export const isGitattributes = (path: string): boolean => /(?:^|\/)\.gitattributes$/i.test(path.replaceAll("\\", "/"));

export const guardTeamOldRights = {
  "guard.maintainers": { members: "remove", logins: "remove" },
  "guard.protected": { allow: "remove", topLevel: [false, true], gitHook: [false, true] },
  "guard.signers": { active: [true, false] },
  "guard.approved-builds": { assets: "remove" },
} as const;

export const pinMethods = {
  "first-use": { zh: "首次自动固定", en: "Pinned on first use" },
  activation: { zh: "维护者首次签名激活", en: "Activated by maintainer signature" },
  advance: { zh: "预先输入的指纹", en: "Pre-pinned fingerprint" },
  confirmed: { zh: "本人手动确认", en: "Confirmed by person" },
  advanced: { zh: "由已信任密钥签名推进", en: "Advanced by signed update" },
} as const satisfies Record<string, Name>;
export type PinMethod = keyof typeof pinMethods;

export const heldConfigReasons = {
  untrusted: { zh: "不是由已验证维护者提交", en: "Not written by a verified maintainer" },
  manifest: { zh: "文件校验值与批准列表不一致", en: "File digests do not match the approved build list" },
  unverified: { zh: "当前无法核对作者或签名", en: "Author or signature could not be verified" },
  "load-failed": { zh: "这个构建在当前版本 Obsidian 上未能启动", en: "This build failed to start on this Obsidian version" },
  waiting: { zh: "等待重新加载后生效", en: "Waiting for reload to take effect" },
} as const satisfies Record<string, Name>;
export type HeldConfigReason = keyof typeof heldConfigReasons;

export const signerStates = {
  off: { zh: "未启用签名要求", en: "Signing not required" },
  pinned: { zh: "已固定并验证通过", en: "Pinned and verified" },
  ambiguous: { zh: "存在多个无关的初始密钥版本，请确认要信任的密钥", en: "Multiple unrelated initial key versions exist; confirm which key to trust" },
  unmatched: { zh: "没有版本包含这台设备固定的密钥指纹", en: "No version lists the pinned key fingerprint" },
  missing: { zh: "无法读取已固定的密钥版本", en: "Could not read the pinned key version" },
  untrusted: { zh: "分支顶端存在未经信任的新密钥", en: "An untrusted key appears at the branch tip" },
} as const satisfies Record<string, Name>;
export type SignerState = keyof typeof signerStates;
