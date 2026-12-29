# 同步

[English](README.md) | 简体中文

> [!CAUTION]
> 本页由 Agent 编写，尚待人工审核。

本模块说明一台设备如何同步。它自己不传输任何内容，由 [`git-carrier`](../../platform/desktop/git-carrier/README.zh-CN.md) 和 Obsidian Sync 负责。约定见 [`src/contracts/sync.ts`](../../contracts/sync.ts)。

状态栏显示修改已经发出、仍在等待还是已经停止，也显示有几项等人决定。有文件未同步时显示数量，不显示同步时间；私有文件等有意留在这台设备上的文件不计入。没有使用 Git 的设备只在有冲突待核对时显示这一项。点按后打开同步页：先用一句话说明现在的情况，或者停下的原因和现在可以做什么。下面是等人决定的事：删除、两边都改过的文件，以及无法共享的本地提交，可选择**重新跟随**或**保留我的分支**。自动等待的文件和有意留在这台设备上的文件收起显示，各自写明原因。

- [`ways-out.ts`](ways-out.ts) 为每个 `StopCause` 写明由谁处理、怎样处理、用哪个按钮。文字写给不了解 Git 的人。缺少条目时无法通过类型检查。
- [`said.ts`](said.ts) 把状态变成文字，并说明每个留下的文件该由谁处理：人、Orbit，或者一条规则。
- `sync.changed` 表示应重新读取 `sync.status` 和 `sync.held`。短时间内的多次变化只通知一次。
- `sync.status.ownCommits` 为 `null`，或列出本地提交编号 `head`、不能共享的原因 `reason` 和是否已经选择保留分支 `kept`。把该 `head` 传给 `sync.keep-branch` 可停止询问，传给 `sync.follow-again` 可另存分支并重新跟随，不改动文件。选择过期时返回 `accepted: false`。
- 即使不用 Git，[同步冲突](../../contracts/conflict.ts)也会出现在同步页和收件箱里。[对比窗口](conflict/card.ts)展示两版内容。一次选择只对已核对的段落生效。位置或内容有变时请重新核对。手动修改后，可确认保留笔记现在的内容。离线时的选择不同，就会再次显示这项冲突。
- [冲突记录](conflict/records.ts)跟随已登记的文件，不会指向后来使用原名的文件。Pages 草稿只留在本机。替换前先保留原版。如果中途退出，[保存流程](conflict/choice.ts)会在完成选择前重新核对文件内容。
- `sync.choose` 不处理文件冲突，只对显示过的版本生效。返回 `accepted: false` 表示文件又变了，需要再看一次。

手机和平板没有 Git。`sync.status`、`sync.open` 和同步页在那里仍可使用；`sync.now`、`sync.held`、`sync.choose`、`sync.keep-branch` 和 `sync.follow-again` 会拒绝，并说明可以改用 Obsidian Sync。
