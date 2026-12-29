import type { StopCause } from "../../contracts/sync.ts";
import type { Words } from "../../ui/index.ts";

export type Step = "again" | "on" | "off" | "follow";
export interface WayOut {
  /** Who gets it going: the person here, somebody who knows the repository, or nobody because it goes on by itself. */
  readonly by: "you" | "helper" | "nobody";
  readonly does: Words;
  readonly step?: Step;
}

export const steps: Readonly<Record<Step, Words>> = {
  again: ["再试一次", "Try again"],
  on: ["用 Git 同步这个仓库", "Sync this vault through Git"],
  off: ["在这台设备上不用 Git", "Stop using Git on this device"],
  follow: ["改用现在的分支", "Use the present branch"],
};

const helper = (zh: string, en: string): WayOut => ({ by: "helper", does: [zh, en], step: "again" });
const alone = (zh: string, en: string, step?: Step): WayOut => ({ by: "nobody", does: [zh, en], ...step && { step } });
const you = (zh: string, en: string, step: Step = "again"): WayOut => ({ by: "you", does: [zh, en], step });

export const waysOut: Readonly<Record<StopCause, WayOut>> = {
  off: you("打开后，这台电脑会发出修改，并收取别处的修改。", "Once it is on, this computer sends its changes and brings in those of others.", "on"),
  "no-git": you("从 git-scm.com 安装 Git，然后再试一次。", "Install Git from git-scm.com, then try again."),
  "too-old": you("从 git-scm.com 安装新版 Git，然后再试一次。", "Install the current Git from git-scm.com, then try again."),
  "not-repository": helper("先要有人把这个文件夹连到 GitHub 这样的服务器。没有服务器也想在多台设备上使用，可以改用 Obsidian Sync。", "Somebody has to connect this folder to a server such as GitHub first. To use several devices without one, choose Obsidian Sync."),
  subfolder: helper("请熟悉这个仓库的人为这些笔记单独建一个 Git 仓库，或改用 Obsidian Sync。", "Ask somebody who knows the repository to give these notes a repository of their own, or choose Obsidian Sync."),
  shallow: helper("请熟悉这个仓库的人补全它的历史。", "Ask somebody who knows the repository to complete its history."),
  "no-remote": helper("请熟悉这个仓库的人告诉它该发往哪里。", "Ask somebody who knows the repository to set where it sends to."),
  "no-branch": helper("请熟悉这个仓库的人先把它发到服务器一次。", "Ask somebody who knows the repository to send it to the server once."),
  "no-author": helper("Git 要在每次修改上写明作者。请熟悉 Git 的人在这台电脑上填好你的名字和邮箱。", "Git writes an author on every change. Ask somebody who knows Git to enter your name and email on this computer."),
  detached: helper("有人在这里打开了一个旧版本。请对方切换回平时用的分支。", "Somebody opened an old version here. Ask them to switch back to the usual branch."),
  moved: you("如果是有意更换的，就改用现在的分支。如果不是，请换过它的人切换回去。", "If that was on purpose, use the present branch. If it wasn't, ask whoever changed it to switch back.", "follow"),
  "separate-history": helper("这个文件夹和服务器上的可能不是同一个仓库。请熟悉这个仓库的人核对地址。", "This folder and the one on the server may be different vaults. Ask somebody who knows the repository to check the address."),
  rewritten: helper("请改写历史的人说明原因，并核对这里有没有还没发出的内容。", "Ask whoever rewrote it for the reason, and whether anything here hasn't been sent yet."),
  "checked-out": you("请先在另一个工作树切换到其他分支，再重试。", "Switch to a different branch in the other worktree, then try again."),
  unfinished: you("如果你正在另一个 Git 程序里操作，请在那里完成或取消。如果不是你做的，请把详情发给熟悉这个仓库的人。", "If you are using another Git program, finish or cancel there. If it wasn't you, send the details to somebody who knows the repository."),
  conversion: helper("请熟悉这个仓库的人关闭自动转换换行符。", "Ask somebody who knows the repository to switch off the conversion of line endings."),
  signs: helper("请熟悉这个仓库的人为它关闭签名，或继续用平时的 Git 程序发送。", "Ask somebody who knows the repository to switch off signing for it, or go on sending with your usual Git program."),
  hooks: helper("请继续用平时的 Git 程序发送，或请熟悉这个仓库的人移除这些检查。", "Go on sending with your usual Git program, or ask somebody who knows the repository to remove these checks."),
  addresses: helper("请熟悉这个仓库的人把两个地址改成同一个。", "Ask somebody who knows the repository to make both addresses the same."),
  ownership: helper("请用平时的系统账号打开 Obsidian，或请管理这台电脑的人把文件夹转到你的账号下。", "Open Obsidian with your usual system account, or ask whoever manages this computer to give you the folder."),
  damaged: helper("不要删除这个文件夹，笔记仍然可以正常使用。请熟悉 Git 的人修复仓库。", "Don't delete the folder; your notes still work. Ask somebody who knows Git to repair the repository."),
  "no-space": you("清理出一些磁盘空间，然后再试一次。", "Free some disk space, then try again."),
  authentication: you("在平时用的 Git 程序（例如 GitHub Desktop）里登录，然后再试一次。", "Sign in with your usual Git program, such as GitHub Desktop, then try again."),
  forbidden: you("请仓库的管理者给你写入权限，然后再试一次。", "Ask whoever runs the repository for the right to write, then try again."),
  "hook-refused": helper("请把详情发给仓库的管理者，请对方修改内容或规则。", "Send the details to whoever runs the repository; the content or the rule has to change."),
  rejected: alone("不用做什么。", "There is nothing to do."),
  offline: alone("恢复联网后会自动继续。", "It goes on by itself once you are connected.", "again"),
  timeout: alone("Orbit 会自动重试。", "Orbit tries again by itself.", "again"),
  "old-sync": you("在 Obsidian 设置的“第三方插件”里停用 Orbit Sync，然后再试一次。", "Disable Orbit Sync under Community plugins in Obsidian's settings, then try again."),
  second: you("想继续用 Obsidian Sync，就在这台设备上停用 Git。想用 Git，就在 Obsidian 设置的“核心插件”里停用“同步”。", "To keep Obsidian Sync, stop using Git on this device. To use Git, switch Sync off under Core plugins in Obsidian's settings.", "off"),
  plugins: you("重新启动 Obsidian，然后再试一次。", "Restart Obsidian, then try again."),
  unguarded: alone("保护模块启动后会自动继续。如果一直不动，请在 Orbit 设置里检查“保护”是否已启用。", "It goes on once protection has started. If it doesn't, check in Orbit's settings that Protection is enabled."),
  policy: alone("不用做什么。", "There is nothing to do."),
  "name-clash": helper("请让能修改远端仓库的人把下列冲突的名称改成不同的名字，然后点“立即同步”。", "Ask someone who can change the repository on the server to give the conflicting files or folders below different names. Then choose Sync now."),
  "unread-log": alone("检查未同步的记录文件和磁盘空间。Orbit 会重试。", "Check the held record files and available disk space. Orbit will retry.", "again"),
  locked: alone("完成那边的操作或关闭另一个 Obsidian 窗口后，会自动继续。", "It goes on once the other program is done or the other Obsidian window is closed.", "again"),
  volume: helper("将仓库和 Git 目录放在同一块支持硬链接的磁盘上，再试一次。", "Keep the vault and Git directory on the same volume with hard link support, then retry."),
  owner: you("关闭打开了同一个仓库的其他 Obsidian，然后再试一次。如果还不行，重新启动电脑。", "Close any other Obsidian that has this vault open, then try again. If that doesn't help, restart the computer."),
  held: alone("不用做什么。", "There is nothing to do."),
  unknown: alone("Orbit 会自动重试。如果反复出现，请把详情发给帮你维护 Orbit 的人。", "Orbit tries again by itself. If it keeps happening, send the details to whoever helps you with Orbit.", "again"),
};
