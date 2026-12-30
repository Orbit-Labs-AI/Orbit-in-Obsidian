# 更新与迁移 Orbit in Obsidian

[English](update.md) | 简体中文

先在“设置 → 第三方插件”里看看仓库现在装的是什么：

- 有 Orbit in Obsidian：[更新它](#更新单个插件)。
- 有几个早期的 Orbit 插件，例如 Orbit Board：[换成单个插件](#从旧版多插件迁移)。
- 想回到较早的版本，或者不再使用 Orbit：[回退或卸载](#回退或卸载)。

> [!CAUTION]
> 这个开发版能不能完整接管已有的仓库，还没有得到证实。请在测试仓库里操作，或者把仓库完整复制一份再操作，存有真实笔记的仓库先不要动。

只想卸载旧个人版插件？请看[清理旧版个人插件，保留笔记和附件](remove-personal.zh-CN.md)。

## 开始之前

在使用这个仓库的每台设备上暂停同步，退出 Obsidian。把整个仓库连同 `.obsidian/` 复制到不参与同步的地方，并留着现在这个版本的安装包。Orbit 存放在各台设备上、不在仓库里的内容，副本里没有，例如草稿、密钥和[共享仓库里的私密内容](privacy.zh-CN.md#数据存放位置)。还用得着的草稿，请先存成笔记。

## 更新单个插件

1. 把新的 `orbit-installer.zip` [核对并解压](install.zh-CN.md#核对下载的文件)到一个新文件夹，不同版本的文件不要混在一起。想先知道会改什么，可以[预演](install.zh-CN.md#预览修改或指定路径)一次。
2. macOS 上双击 `Install-Orbit.command`，Windows 上双击 `Install-Orbit.cmd`，Linux 上运行 `bash ./install.sh`，然后选择仓库。安装程序会替换 `.obsidian/plugins/orbit/` 里的 `main.js`、`manifest.json` 和 `styles.css`，保留 `data.json` 里的设置。
3. 打开仓库，在“设置 → 第三方插件”里核对版本，再对照副本检查任务、评论和设置。每台设备都检查过，再恢复同步。

不用安装程序时，请在 Obsidian 关闭的情况下手动替换这三个文件，保留文件夹和 `data.json`。有几个下载包的版本号都是 `0.1.0-dev.24`，只有校验值能把它们区分开。

## 从旧版多插件迁移

插件 `orbit` 取代了十个团队插件（`0.1.0-dev.20` 到 `0.1.0-dev.23`）和八个个人插件（到 `0.0.12` 为止）。只要其中一个还开着，Orbit 就保持休眠，新旧插件不会同时写入。旧插件、它们的设置和记录都原样保留，你可以随时换回去。切换要在电脑上做，手机和平板改不了插件列表。

> [!WARNING]
> 以下步骤适用于只有你一个人使用的仓库。用过 `0.1.0-dev.23` 的团队不能在原仓库中直接切换，即使删除维护者名单，Git 历史里也仍有记录。可以继续使用原版本并保留备份；如果要重新建立团队，请将原 Git 仓库存档，只把要分享的笔记复制到新的 Git 仓库，并在每台电脑上全新安装 Orbit。

安装程序认出这是团队的仓库时，会询问 `Install anyway? [y/N]`，预演时也一样，输入 `y` 或 `yes` 才会继续。加了 `--yes` 或 `-Yes` 就无法询问，它会停下来，除非同时加上 `--team-vault` 或 `-TeamVault`。只有维护者才应该同意，或者使用这个参数；用过 `0.1.0-dev.23` 的团队仓库请不要继续。

1. 断开仓库副本与共享远程仓库的连接，记下哪些插件是开着的。每台电脑要有自己的插件列表：在 Obsidian Sync 里关掉“第三方插件启用情况”。只要这份列表还在共享，Orbit 就不会切换。
2. 旧插件继续开着，像更新时一样运行安装程序。它会加入 `orbit`，不改动旧插件。如果仓库通过 Git 共享 `.obsidian/community-plugins.json`，安装程序不会动这份列表，并会说明这一点；请先停止共享，然后再启用 `orbit`。
3. 打开仓库，点状态栏的**新版 Orbit 已暂停，查看切换方式**。窗口**切换 Orbit 插件**会写明还缺什么。什么都不缺时，点**切换并重新加载**。旧插件和 Obsidian Git 随后在这台电脑上关闭，Orbit 开始工作。
4. 如果以前由 Git 传送仓库，请在每台电脑的**同步与备份**里打开 **Git 同步**。切换以后它是关着的，打开之前不会发送也不会取回任何内容。
5. 从命令面板运行**查看旧版插件**，点**只检查**，看过**需要核对**里的内容，再点**导入旧记录**；没有发出去的草稿，用**导入本机旧草稿**取回。旧插件在这之后写的内容，Orbit 不会再读。

以前的决策和投票不会带过来，它们的文件留在原处，仍然可以读。[其他要注意的事](release-notes/0.1.0-dev.24.zh-CN.md#从-dev23-或个人版-0012-换过来)列在发布说明里；哪些内容会带过来、每条提示是什么意思，见[从旧版本换过来](guide/earlier.zh-CN.md)。

### 记录如何迁移

安装程序不动 `Orbit/` 和 `Orbit-Ob/`。Orbit 在一台设备上第一次启动时，会把 `Orbit/` 里能认出是自己的记录复制到 `Orbit-Ob/`，原件留作备份。这只做一次；没能读出来的，下次启动时再试。你放在 `Orbit/` 里的笔记留在原处，所以不要给这个文件夹改名。

如果新位置上已经有一个内容不同的文件，Orbit 两个都保留，并写明两条路径；共享仓库之前，请先比较它们。如果有记录读不出来，请放回一份能读的副本，再重新加载 Orbit。如果私密文件没有复制过来，请确认 Git 和共享同步都不包含 `Orbit/private/` 和 `Orbit-Ob/private/`，再在电脑上重新加载 Orbit。

### Orbit 识别的旧版插件

| 原来的组合 | 插件 ID |
| --- | --- |
| 团队（`orbit-collab`） | `orbit-identity`、`orbit-board`、`orbit-decisions`、`orbit-comments`、`orbit-notify`、`orbit-sync`、`orbit-projects`、`orbit-tweet-card`、`orbit-split-explorer`、`orbit-diagrams` |
| 个人（`orbit-personal`） | `orbit-personal`、`orbit-board`、`orbit-notify`、`orbit-split-explorer`、`orbit-diagrams`、`orbit-pdf`，以及可选的 `orbit-projects` 和 `orbit-tweet-card` |
| 更早停用的 | `orbit-service`、`orbit-core-service` |

## 回退或卸载

### 安装失败时

不要打开 Obsidian。安装程序会尽量把改过的文件放回去。如果它说没有全部放回，请留着提示里写明的备份文件夹；里面只有这几个文件，不能代替仓库的副本。

### 回到以前的状态

把更新后的仓库放在一边，打开更新之前的副本和它配套的插件。如果是从几个插件换过来的，就启用当初记下的那些。不要让旧插件去处理新的记录。

想用单个插件的较早版本，请拿那个版本的安装包，在与它相配的仓库副本上操作，预演时加上 `--downgrade` 或 `-Downgrade`。核对版本以后，去掉 `--dry-run` 或 `-DryRun` 再运行一次。这样只换回程序，已经转换过的记录不会变回去。

### 卸载

退出 Obsidian，在解压出来的安装文件夹里运行对应系统的命令，把路径换成你的仓库：

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --uninstall --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -Uninstall -DryRun
```

核对清单以后，去掉 `--dry-run` 或 `-DryRun` 再运行一次。它会删除三个程序文件，并从 `.obsidian/community-plugins.json` 里去掉 `orbit`。笔记、`data.json` 里的设置、`Orbit/` 和 `Orbit-Ob/` 都会留下。遇到团队的仓库，即使加上 `--team-vault` 或 `-TeamVault`，安装程序也不会卸载，请找维护者处理。

### 连同密钥和记录一起删除

卸载以后，API 密钥还在 Obsidian 的密钥存储里，设备身份和 Orbit 放在仓库以外的私密内容也还在。要把它们也删掉：

1. 卸载之前，在 Orbit 设置里打开 **Agent** → **模型和账号**，在每个账号上点**移除**并确认。密钥删不掉时，点**再移除一次**，直到这个账号消失。再到 **GitHub** 页点**断开连接**，并在 **Agent** → **高级设置** → **其他程序**里对每个程序点**断开**。如果某个密钥在别处也用过，请到服务商的网站上吊销它。
2. 如果用 Pi 登录过订阅，请在同一处打开**其他 Agent 程序**，在终端里运行那里显示的退出命令。命令对应正在使用的档案；要退出另一个，先对它点**选择并检查**。登录信息在你的用户文件夹里，所在文件夹的名称以 `.orbit-pi-` 开头；退出以后可以删除这些文件夹。
3. 卸载以后，删除 `.obsidian/plugins/orbit/`，设置就在里面；不再需要那些任务、评论和决策，就删除 `Orbit-Ob/`。如果仓库只是用来测试的，可以整个删除。
4. 设备身份、草稿和仓库以外的私密内容，存放在 Obsidian 的数据库 `orbit:profile`（IndexedDB）里。删除它，用这个 Obsidian 打开的所有仓库都会失去这些内容。
