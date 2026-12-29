# 更新与迁移 Orbit in Obsidian

[English](update.md) | 简体中文

以下步骤仅适用于可丢弃的测试仓库。如果你正在使用旧版的多个独立插件，操作前请先阅读[从旧版多插件迁移](#从旧版多插件迁移)。

> [!CAUTION]
> 在所有测试设备上暂停同步并退出 Obsidian。将整个测试仓库连同 `.obsidian/` 一起复制到同步范围外的独立位置，保留原来的安装包。仓库副本不包含仅保存在设备上的草稿和密钥。需要保留的草稿请另行保存。

## 更新单个插件

1. [校验并解压](install.zh-CN.md#环境要求)新的 `orbit-installer.zip`，每次都使用新目录，不要混用不同版本的文件。如需先查看安装计划，请按[预演说明](install.zh-CN.md#预览修改或指定路径)操作。
2. macOS 上双击 `Install-Orbit.command`，Windows 上双击 `Install-Orbit.cmd`。Linux 上在解压后的目录中运行 `bash ./install.sh`。核对已有测试仓库的路径后确认，或输入对应编号。安装程序会替换 `.obsidian/plugins/orbit/` 下的 `main.js`、`manifest.json` 和 `styles.css`，启用 `orbit`，保留 `data.json`。
3. 重新打开仓库。在“设置 → 第三方插件”中核对版本，再打开看板，对照备份核对任务、评论和设置。恢复同步前请逐台检查设备。

如果你[手动安装或从源码构建](install.zh-CN.md#手动安装)，请退出 Obsidian 后仅替换上述三个文件，保留插件文件夹和 `data.json`。导入记录前，请查看本次构建的[已知问题](release-notes/0.1.0-dev.24.zh-CN.md#已知问题与尚未完成的内容)。

### 记录如何迁移

安装程序不会修改 `Orbit/` 或 `Orbit-Ob/`。新版插件启动时，会在每台设备上执行一次迁移，只将 `Orbit/` 中能确认为 Orbit 记录的文件复制到 `Orbit-Ob/`，并保留原件作为备份。不要给整个文件夹改名，`Orbit/` 中无关的笔记会留在原处。

如果目标位置的文件内容不同，Orbit 会保留两个版本。共享前，请对照提示中的两条路径核对文件。如果记录无法读取，请恢复可读取的副本，重新加载 Orbit。如果私密文件暂未迁移，请确认 Git 和共享同步都已排除 `Orbit/private/` 和 `Orbit-Ob/private/`，再在电脑上重新加载 Orbit 重试。

## 从旧版多插件迁移

新的 `orbit` 插件取代了原协作版和个人版的多插件组合。安装插件不会自动转换所有历史数据，也不会替你切换同步服务。真实仓库请继续使用现有配置，等发布说明明确支持你的迁移方式后再操作。

1. 要演练迁移，请使用只有虚构记录的隔离测试仓库。插件列表只保留在本机，断开测试仓库与共享远程仓库的连接。修改前，记下当前已启用的插件。
2. 保持旧版 Orbit 插件启用（包括已安装的 `orbit-sync`），按上文运行安装程序：安装程序会安装并启用 `orbit`，不改动旧插件、旧插件文件夹、它们的 `data.json` 以及它们在 `community-plugins.json` 中的位置。打开 Obsidian，点击状态栏的**新版 Orbit 已暂停，查看切换方式**（手机上点击常驻提示）；如果团队通过 Orbit Sync 共享插件列表，安装程序会保持该共享列表不变并明确提示，请先停止共享启用中的插件列表（或由维护者统一推出 Orbit），再启用 Orbit。
3. 如果安装程序识别出团队仓库，即使是预演也会停止。仅限维护者加上 `--team-vault` 或 `-TeamVault` 重新预演，并在正式安装时保留该参数。团队空间必须使用 Git，Obsidian Sync 仅供个人仓库使用。
4. Orbit 启动后，如果命令面板中有“查看旧版插件”，请运行它。点“只检查”，核对数量，确定要继续时再点“导入旧记录”。在“需要核对”中查看无法读取或有冲突的记录。导入会保留源文件，不会跟踪旧插件后续的修改。如果找不到这些选项，请停下，不要手动搬移文件。

### 旧版本

旧的团队插件组合发布过 `0.1.0-dev.20` 至 `0.1.0-dev.23`（十个插件），旧的个人插件组合发布到 `0.0.12`（八个插件）；两者都由统一插件取代。多个下载包都标有 `0.1.0-dev.24`。请对照发布页的 `SHA256SUMS` 核对所下载的压缩包，再查看[测试构建](release-notes/0.1.0-dev.24.zh-CN.md#验证状态)，确认实际测试了哪些内容。

### Orbit 识别的旧版插件

统一插件会识别以下旧插件 ID（见 `Obsidian/orbit/src/modules/transfer/plugins.ts`）：

| 原先组合 | 插件 ID |
| --- | --- |
| 原协作版组合（`orbit-collab`） | `orbit-identity`、`orbit-board`、`orbit-decisions`、`orbit-comments`、`orbit-notify`、`orbit-sync`、`orbit-projects`、`orbit-tweet-card`、`orbit-split-explorer`、`orbit-diagrams` |
| 原个人版组合（`orbit-personal`） | `orbit-personal`、`orbit-board`、`orbit-notify`、`orbit-split-explorer`、`orbit-diagrams`、`orbit-pdf`，以及可选的 `orbit-projects` 和 `orbit-tweet-card` |
| 已停用的更早 ID | `orbit-service`、`orbit-core-service` |

## 回退或卸载

如果安装失败，请保持 Obsidian 关闭。安装程序会尝试还原它修改过的文件。如提示未能全部还原，请保留报错信息中列出的备份目录。这份临时备份不能替代完整的仓库备份。

要撤销已完成的升级，请将更新后的仓库单独保留，恢复升级前的仓库副本及配套插件。要回到旧版多插件组合，请使用该副本中原有的已启用插件列表。不要让旧插件读写新版记录。安装程序不会重新启用旧插件。

要安装较早版本的单个插件，请使用该版本已校验的离线安装包，在与其兼容的测试副本上操作。预演时加上 `--downgrade` 或 `-Downgrade`，核对版本后，仅去掉 `--dry-run` 或 `-DryRun` 再执行。降级参数允许用旧版程序文件替换新版文件，不能撤销数据迁移。

要卸载插件，请退出 Obsidian，在解压后的安装目录中，把示例路径换成测试仓库的路径并运行对应命令：

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --uninstall --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -Uninstall -DryRun
```

核对移除清单后，仅去掉 `--dry-run` 或 `-DryRun` 再执行，即可删除三个程序文件，并从 `.obsidian/community-plugins.json` 中移除 `orbit`。`data.json` 中的设置、Markdown 笔记、`Orbit/` 和 `Orbit-Ob/` 都会保留。如果识别出团队仓库，即使加上 `--team-vault` 或 `-TeamVault`，安装程序也会拒绝卸载。请联系维护者管理该仓库的插件。

## 相关页面

- [安装 Orbit in Obsidian](install.zh-CN.md) — 新建测试仓库安装步骤与校验值。
- [故障排查](troubleshooting.zh-CN.md) — Orbit 在旧插件旁保持休眠时的处理方法。
- [旧版多插件指南（归档参考）](guide/earlier.zh-CN.md) — 旧插件代码仍在仓库期间保留的历史参考。
