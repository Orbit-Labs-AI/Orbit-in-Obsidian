---
added: 2026-12-23
---

# 维护者指南

[English](../../en-US/orbit-collab/maintainers.md) | 简体中文 · [契约](../../../agent/orbit-collab/contract/team-files.zh-CN.md)

> [!CAUTION]
> 本指南由 Agent 根据源码撰写，还没有人审阅过。

作为维护者，你替整个团队决定大家使用哪些插件、设置和规则，以及哪些文件只有维护者能改。这些事在你自己的 Obsidian 里完成，另外还要编辑 `Tools/obsidian/` 里的几个文件。Orbit Sync 把你的修改带到每台设备。其他人做同样的修改不算数。

## 建立团队知识库

1. 把知识库放进一个 Git 仓库，并在 GitHub 上有对应的分支。在知识库的文件夹里告诉 Git 你是谁：`git config user.email "<id>+<login>@users.noreply.github.com"`。
2. 在知识库里[安装 Orbit](index.md)，然后用 Obsidian 打开它。
3. 新建 `Tools/obsidian/sync.json`，写上你自己的 GitHub 登录名：

```json
{
  "schema": 1,
  "maintainers": ["alice"],
  "plugins": {
    "orbit-board": { "policy": "shared" },
    "orbit-comments": { "policy": "shared" }
  }
}
```

4. 点击**立即同步**。Orbit Sync 的设置里随后会显示**你负责维护团队设置：本设备上的更改会共享给所有人。** `.gitignore` 里多了一段内容，只放行 Obsidian 配置文件夹里要共享的文件。
5. Orbit Sync 从不自动加入新的隐藏文件夹，所以这个文件夹要手工共享一次：`git add .obsidian`、`git commit -m "Share the Obsidian settings"`、`git push`。
6. [保护](#保护文件和文件夹)只应由维护者修改的内容。

新成员克隆仓库，设置自己的 `user.email`，用 Obsidian 打开这个文件夹，并允许使用其中的插件。插件和设置都已经在里面。

## 共享设置

你在自己的 Obsidian 里做的修改，会随下一次同步带给所有人：

| 你修改 | 其他人 |
| --- | --- |
| Obsidian 的设置、主题、已开启的代码片段 | 会收到。成员仍可以让自己的设备有不同的外观 |
| 启用哪些插件 | 得到同一份清单。清单里没有的插件都会被关闭 |
| 侧边栏和功能区的顺序 | 下次启动 Obsidian 时收到，也可以用**应用团队布局**马上得到 |
| 某个插件的设置 | `sync.json` 写有这个插件时才会收到 |
| 快捷键、打开的标签页、侧边栏的宽度 | 保留各自的 |

在 `sync.json` 里，`policy` 决定共享一个插件的哪些设置：

| `policy` | 团队共享什么 |
| --- | --- |
| `shared` | 除 `local` 列出的以外，全部共享，例如 `"local": ["layout.width"]` |
| `keys` | 只共享 `keys` 列出的 |
| `local` | 什么都不共享 |

- 在这类插件的设置里，成员会看到**团队设置 · 由 {maintainers} 统一管理**。他们改了共享的设置，会被改回。
- 密码、令牌和你电脑上的路径不会共享。Orbit Sync 的设置里会列出它们。
- Orbit Sync 设置里的**立即共享本设备的插件设置**会一次写出所有共享设置。**立即应用团队设置**会把团队的设置重新应用到这台设备。
- 想让 Obsidian 每次启动都打开某个视图，可以加上例如 `"startup": [{ "view": "orbit-notify-inbox", "place": "right" }]`。

## 保护文件和文件夹

新建 `Tools/obsidian/protection.json`：

```json
{
  "schema": 1,
  "paths": ["AGENTS.md", "Guides/", "Memory/", "Tools/"],
  "allow": ["Memory/Members/{login}/"],
  "topLevel": true,
  "gitHook": false,
  "privateFolder": "私有"
}
```

| 条目 | 作用 |
| --- | --- |
| `paths` | 只有维护者能改这些文件和文件夹。文件夹以 `/` 结尾 |
| `allow` | 例外。`{login}` 代表成员自己的登录名 |
| `topLevel` | 写成 `true` 后，只有维护者能在知识库最上层增减文件和文件夹 |
| `gitHook` | 写成 `true` 后，成员用 `git commit` 提交这类修改时，Git 自己就会拒绝 |
| `privateFolder` | 一个从不离开设备的文件夹 |

- 务必保护 `Tools/`。成员在那里的修改本来就不算数，但有些文件会留着他们的修改，这样谁也看不出哪一份有效。
- 成员改了受保护的文件时，Orbit Sync 会把他的版本存到 `.git/orbit-sync/kept/`，恢复你的版本，并告诉他该联系谁。
- 私有文件夹也要写进 `.gitignore`。这样 Orbit Sync 会把 Git 忽略的文件移进去，团队移动文件夹时，它们就不会留在旧位置。
- 这个文件写错时，之前的版本继续有效；在你修好之前，每台设备都会指出这个文件。

## 指定文件夹的负责人

1. 在 Orbit Split View 里右键点击文件夹，选择**负责人与权限…**。对正在看的笔记，运行**本笔记的负责人与权限**。
2. 选择**负责人**，再选择谁可以编辑：**所有成员**、**仅负责人**或**指定成员**。然后点击**保存规则**。
3. 起初这些规则只是显示出来。等团队了解之后，在 Orbit Identity 的设置里打开**启用规则**。从那时起，无权编辑的成员只能阅读笔记。

- 成员如果仍然改了这类文件，例如用别的程序修改，改动会留在他的设备上。他可以用**申请编辑**给负责人发一个任务。
- 这能防止误改，不能防止阅读：每台设备上都有整个知识库。
- 手工使用 Git 的人，或者运行旧版 Orbit 的设备，仍然可能提交这类修改。这时 Orbit Sync 的状态会向你列出**越过编辑规则的提交**。不会撤回任何内容，由你决定怎样处理。

## 发布插件

团队得到的，就是你的知识库里的插件文件。

1. 把新文件放进去。更新 Orbit 时，先关闭 Obsidian，再带上 `--team-vault` 运行安装程序，在 Windows 上是 `-TeamVault`。其他插件直接在 Obsidian 里更新。
2. 如果 `Tools/obsidian/collaboration-plugins.json` 或 `Tools/obsidian/team-plugins.json` 写有这个插件，请填入新的校验和。在两者相符之前，新文件只留在你的设备上。
3. 文件和清单随下一次同步发出。每台设备在成员停下操作时加载新的版本。

有了这两份清单，每台设备运行的就正是你认可的版本。至少把 Orbit 的插件写进去：

```json
{
  "schema": 1,
  "plugins": {
    "orbit-board": {
      "assets": { "main.js": "<sha256>", "manifest.json": "<sha256>", "styles.css": "<sha256>" }
    }
  }
}
```

校验和用 `shasum -a 256 .obsidian/plugins/orbit-board/main.js` 得到，另外两个文件也一样；在 Windows 上用 `Get-FileHash`。

- 要退回旧版，请放回旧文件，同时改清单。只放回文件而不改清单，Orbit Sync 会恢复较新的版本。
- 新版本在某台设备上无法启动时，那台设备继续使用之前的版本，其他设备不受影响。
- `Collaboration/state/devices/` 里每台设备有一个小文件，写着它运行的版本。

## 给修改签名

凡是能推送的人，都可以在提交里写上你的名字。如果团队在意这一点，就使用签名：之后团队文件的修改只有带上你的密钥才算数。成员不需要密钥。

1. 在你的每台设备上，在知识库的文件夹里创建密钥，并告诉 Git：

```bash
ssh-keygen -t ed25519 -f ~/.ssh/orbit_signing
git config gpg.format ssh
git config user.signingkey ~/.ssh/orbit_signing.pub
git config commit.gpgsign true
ssh-keygen -lf ~/.ssh/orbit_signing.pub
```

2. 最后一行显示指纹 `SHA256:…`。当面或通过知识库以外的途径告诉每位成员。他们在 Orbit Sync 设置的**预先固定指纹**里输入它。
3. 新建 `Tools/obsidian/allowed_signers`，每个密钥写一行：先写你的登录名，再写 `namespaces="git"`，然后是 `.pub` 文件的内容，例如 `alice namespaces="git" ssh-ed25519 AAAA…`。
4. Orbit Sync 会给这个文件签名并发出。从这时起，没有你签名的修改不算数，在 github.com 上做的也一样。请在知识库里重做一次。
5. 在另一台设备的**维护者密钥**下，查看那里是不是你的指纹。

- 设备无法判断哪个密钥是你的时，会说明这一点，并且不接受团队文件的任何修改。成员核对指纹，在正确的那一个旁边点击**信任这个密钥**。笔记始终照常同步。
- 修改这个文件之前，先把它读完。别人加进去的行不算数，但你一修改，就等于认可了它。
- 增加设备或维护者时，加一行。更换密钥时，先加上新密钥的一行，再让 Git 使用新密钥，最后删掉旧的一行。
- 至少准备两个密钥。如果唯一的密钥丢了，每位成员都要手工信任新的密钥，你还要把团队文件重新提交一遍。
- 带密码的密钥必须放在 `ssh-agent` 里。Git 无法签名时，你对团队文件的修改会留在你的设备上。

## 更换维护者

在 `sync.json` 的 `maintainers` 里加上或去掉登录名。以前的维护者写的内容仍然有效。

- 至少有两位维护者，这样一位不在时，团队也能继续。
- 只在一台设备上改名单，等它同步完再改下一次。
- 使用签名时，新维护者的密钥要先写进 `allowed_signers`。

## 迁移协作存储

只有从 0.0 版本开始使用的知识库才需要：它的共享记录还在 `Agent/collaboration/` 里。由团队的拍板成员在 Orbit Identity 的设置里点击**迁移存储**。那里的列表会显示谁的设备还在运行旧版本，请等他们更新。迁移中途停下时，点击**完成迁移**。迁移时会发生什么，见[契约](../../../agent/orbit-collab/contract/store.zh-CN.md#迁移协作存储)。

## 清理

- **重建缓存并清理**会先列出它要做什么。由你处理的部分是**共享文件（维护者）**：它会删除早期版本和 180 天没有动静的设备在协作存储里留下的文件。
- **清理同步的本机文件**会删除 30 天以前另存的版本，以及其他一些内容。它只影响你的设备。

## 出现问题时

| 你看到 | 怎么做 |
| --- | --- |
| **{path} 无效（{detail}）；修复前不会应用团队设置。** | 修好这个文件。在此期间维护者不变 |
| **{plugin} 已在本机更新，但与团队清单不符；请先更新清单，再共享这个版本。** | 填入新的校验和 |
| **{plugin} 反复改回 {keys}，这些设置暂时只保留在本机；如果各设备的设置本来就不同，维护者可在 sync.json 中把这些键加入 local。** | 把这些设置加到 `local` 里 |
| **另一台设备在反复改写 .gitignore 中 Orbit Sync 管理的部分；请在维护者的每台设备上更新 Orbit Sync。** | 在你的其他设备上更新 Orbit |
| **团队要求维护者的提交必须签名，但这台设备上的 Git 没有配置 SSH 签名密钥，所以对团队设置和插件的更改先留在本设备上，等配置好密钥后再同步。** | 在这台设备上完成[给修改签名](#给修改签名)的第 1 步，并加上这个密钥 |
| **{path} 有两个版本，写的维护者不一样，目前由 {maintainers} 共同负责。请其中一位把名单改好并保存这个文件。** | 先商定名单，再由其中一位保存这个文件 |
| **本机无法确认这段历史的首份维护者名单，仍保留原名单。请联系维护者核对仓库历史。** | 查明是谁替换了历史，或者把另一个知识库合并了进来 |
| **远程的历史被改写了。Orbit 同步不会把旧的历史合并回去；请联系维护者，把这台设备切换到新的历史。** | 在 GitHub 上恢复原来的历史。做不到时，每个人先保存还没有推送的修改，再重新克隆知识库 |
| **远程找不到上游分支，你的更改会保留在本机，请联系维护者检查远程仓库。** | 在 GitHub 上恢复这个分支 |
| **同步已停止：{names} 只差大小写或写法。请维护者用 Git 删除其中一个名字；之后这台设备会自行恢复同步。** | 在 github.com 上删除两个文件中的一个 |
| **仓库里的 .gitattributes 会改动这个二进制文件；在修好 .gitattributes 之前，它只留在这台设备上** | 在 `.gitattributes` 里加一行，例如 `*.png binary` |
