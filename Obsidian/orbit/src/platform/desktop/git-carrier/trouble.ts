import type { CarrierState } from "../../../contracts/sync.ts";
import type { Name } from "../../../kernel/index.ts";
import { GitError, type FailureKind } from "../git/index.ts";

type Phase = CarrierState["phase"];
const again: Name = { zh: "Orbit 会稍后重试", en: "Orbit tries again later" };

const troubles = {
  off: ["not-set-up", { zh: "这台设备未启用 Git 同步", en: "Git is switched off on this device" }],
  "no-remote": ["not-set-up", { zh: "这个仓库的当前分支没有对应的远端分支", en: "The current branch of this vault's repository has no branch on a server" }],
  "no-author": ["not-set-up", { zh: "Git 还不知道你的名字和邮箱，请先设置 user.name 和 user.email", en: "Git doesn't know your name and email yet; set user.name and user.email" }],
  "no-branch": ["not-set-up", { zh: "远端还没有这个分支，请先用 Git 推送一次", en: "The server doesn't have this branch yet; push it once with Git" }],
  unguarded: ["stopped", { zh: "这个版本还不能检查哪些文件可以离开这台设备，所以不用 Git 同步", en: "This version can't check yet what may leave this device, so Git doesn't carry the vault" }],
  "name-clash": ["stopped", { zh: "远端有两个名称在这台设备上会指向同一文件。请查看未同步的文件，改名后再试", en: "Two names on the server refer to the same file on this device. Check the held files and rename one before retrying" }],
  "unread-log": ["paused", { zh: "Orbit 有收到的记录还没能写入或读取。本轮没有发出任何文件，以免沿用旧的共享规则", en: "An incoming Orbit record could not be saved or read. Nothing was sent under the old sharing rules" }],
  policy: ["paused", { zh: "同步保护规则已修改，Orbit 将按新规则重新检查", en: "Sync protection changed. Orbit will check the files again" }],
  plugins: ["stopped", { zh: "无法读取已启用的社区插件列表，请先在 Obsidian 中检查", en: "The enabled plugin list is unreadable. Check it in Obsidian before syncing" }],
  unfinished: ["stopped", { zh: "Git 操作尚未完成，请先完成操作或解决冲突", en: "Finish the Git operation or resolve its conflicts before syncing" }],
  conversion: ["stopped", { zh: "这个仓库自动转换换行符，Orbit 无法确认要共享的原始字节", en: "Git converts line endings here. Orbit cannot verify the exact bytes to share" }],
  "old-sync": ["stopped", { zh: "旧的 Orbit Sync 插件还在运行，请先停用它", en: "The old Orbit Sync plugin is still switched on; switch it off first" }],
  second: ["stopped", { zh: "Obsidian Sync 已在同步这个仓库，两种方式不能同时使用", en: "Obsidian Sync already carries this vault, and two carriers would double its text" }],
  detached: ["stopped", { zh: "仓库当前不在任何分支上", en: "The repository isn't on a branch" }],
  moved: ["stopped", { zh: "仓库换了分支或远端地址。请切换回去；要改用现在的，请在这里关闭再打开 Git 同步", en: "The repository is on another branch or address than before. Switch back, or switch Git off and on here to follow this one" }],
  signs: ["stopped", { zh: "这个仓库要求签名提交，Orbit 还不能签名", en: "This repository signs its commits, which Orbit can't do yet" }],
  hooks: ["stopped", { zh: "这个仓库有自己的提交或推送检查，Orbit 不会绕过这些检查", en: "This repository has its own checks for commits or pushes (hooks), and Orbit doesn't pass them over" }],
  addresses: ["stopped", { zh: "这个仓库的收取地址和推送地址不同，Orbit 还不支持", en: "This repository fetches from one address and pushes to another, which Orbit can't follow yet" }],
  "separate-history": ["stopped", { zh: "这里与远端没有共同的提交，请检查连接的仓库和分支", en: "There is no shared commit. Check the repository and branch you connected" }],
  volume: ["stopped", { zh: "这块磁盘不支持硬链接，或仓库与 Git 目录位于不同磁盘，无法安全安装文件", en: "This volume does not support hard links, or the vault and Git directory are on different volumes. Orbit cannot install files safely" }],
  owner: ["stopped", { zh: "无法确认同步锁的拥有者，请关闭其他窗口，再检查 Git 目录里的锁文件", en: "Cannot identify the sync lock owner. Close other windows and check the lock in the Git directory" }],
  rewritten: ["stopped", { zh: "远端的历史被改写了，Orbit 没有修改这里的任何文件", en: "The history on the server was rewritten; Orbit has changed no file here" }],
  locked: ["paused", { zh: "另一个程序正在使用这个仓库", en: "Another program is using this repository" }],
  held: ["paused", { zh: "正在进行较大的修改，完成后继续", en: "A larger change is under way; Orbit goes on when it is done" }],
} as const satisfies Record<string, readonly [Phase, Name]>;
export type TroubleKind = keyof typeof troubles;

const git: Partial<Record<FailureKind, readonly [Phase, Name]>> = {
  "checked-out": ["stopped", { zh: "另一个工作树也检出了这个分支，当前分支和暂存区保持原样", en: "Another worktree has this branch checked out. The branch and index have not moved" }],
  "no-git": ["not-set-up", { zh: "找不到可用的 Git。请核对程序路径，或清空路径让 Orbit 自动查找", en: "No usable Git program was found. Check the path or clear it to search automatically" }],
  "too-old": ["not-set-up", { zh: "Git 版本太旧，需要 2.46 或更高版本", en: "Git is too old; version 2.46 or newer is needed" }],
  subfolder: ["not-set-up", { zh: "这个仓库位于更大的 Git 仓库内。请打开根目录，不要在里面另建 Git 仓库", en: "This vault is inside a larger Git repository. Open its root instead of creating another repository inside it" }],
  "not-repository": ["not-set-up", { zh: "这个仓库文件夹不是 Git 仓库", en: "The folder of this vault isn't a Git repository" }],
  shallow: ["not-set-up", { zh: "这是浅克隆，请先运行 git fetch --unshallow", en: "This clone lacks its older history; run git fetch --unshallow first" }],
  offline: ["offline", { zh: "连接不到远端，修改先保留在这里", en: "The server can't be reached; changes wait here" }],
  timeout: ["offline", { zh: "远端没有及时回应，修改先保留在这里", en: "The server didn't answer in time; changes wait here" }],
  authentication: ["stopped", { zh: "远端要求重新登录，请先在终端或 Git 客户端登录", en: "The server asks you to sign in; do that in a terminal or your Git program" }],
  forbidden: ["stopped", { zh: "你没有向这个仓库推送的权限", en: "You may not push to this repository" }],
  "hook-refused": ["stopped", { zh: "远端的规则拒绝了这次推送，修改先保留在这里", en: "A rule of the server refused the push; the changes stay here" }],
  rejected: ["working", { zh: "别人正在频繁推送，Orbit 会稍后重试", en: "Others are pushing right now; Orbit tries again shortly" }],
  locked: troubles.locked,
  "no-space": ["failed", { zh: "磁盘空间不足", en: "The disk is full" }],
  ownership: ["stopped", { zh: "这个文件夹属于另一个系统账号，Git 不信任它", en: "The folder belongs to another account, so Git doesn't trust it" }],
  damaged: ["failed", { zh: "这个 Git 仓库有损坏或缺少的对象", en: "This Git repository has damaged or missing objects" }],
};

export class Trouble extends Error {
  readonly kind: TroubleKind;
  constructor(kind: TroubleKind) { super("Carrier: " + kind); this.name = "Trouble"; this.kind = kind; }
}

function words(error: unknown): string {
  let raw = "";
  if (error instanceof GitError) raw = [error.kind, error.detail.trim()].filter(Boolean).join(" ");
  else if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    raw = typeof code === "string" ? code : "";
  }
  const text = raw
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|glpat-[A-Za-z0-9_-]+|Bearer\s+\S+)\b/gi, " ")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+|\b[\w.-]+@[^\s:]+:\S+|\S*[\\/]\S*/gi, " ")
    .replace(/[\\/"'`@]+/g, " ").replace(/[^A-Za-z0-9 .,_=:()+-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return text ? " (" + text + ")" : "";
}

export function explained(error: unknown): readonly [Phase, Name] {
  if (error instanceof Trouble) return troubles[error.kind];
  const known = error instanceof GitError ? git[error.kind] : undefined;
  if (known) return known;
  const detail = words(error);
  return ["failed", { zh: "同步没有完成。" + again.zh + detail, en: "Sync didn't finish. " + again.en + detail }];
}
