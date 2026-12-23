---
added: 2026-10-09
updated: 2026-12-23
---

# Orbit in Obsidian 的发布

[English](releases.md) | 简体中文

供维护者和他们的 Agent 使用：版本号怎样编，更新日志写什么，发布怎样检查、怎样公开。

## 分支与改动的归属

| 版本 | 分支 | 文件夹 | 版本号与标签 |
| --- | --- | --- | --- |
| 团队协作版，发布时名为 Orbit in Obsidian Team | `orbit-collab` | `Obsidian/orbit-core`（两个版本共用）、`Obsidian/orbit-collab-core`、它的 `plugins.mjs` 列出的 10 个插件、测试工具包 `Obsidian/orbit-testkit`，以及安装程序 `Obsidian/install.sh` 和 `Obsidian/installer/` | 套件有一个版本号，每个插件也各有一个（[规则](#orbit-collab-的版本号)）；`orbit-collab-v<suite version>` |
| 个人效率版，发布时名为 Orbit Personal | `orbit-personal` | `Obsidian/orbit-personal` | 只有一个版本号；`orbit-personal-v<version>` |

`main` 是默认分支，只放已发布的版本。小而完整的改进要经常提交到所属版本的开发线；主题分支从开发线建立，再合回这条线。成员能看到的改动写进所属版本的更新日志，放在 `## Unreleased` 下（[更新日志](#更新日志)）。开发线准备好之后，从它向 `main` 提一个版本发布拉取请求，用合并提交合入。公开发布之后，把 `main` 合回这条开发线。每个版本的文件夹只在它自己的开发线上修改：一次发布绝不混入两个版本的工作。

`Obsidian/orbit-core/` 在两条开发线上相同，以 `orbit-collab` 上的为准。在 `orbit-personal` 上运行 `node scripts/sync-orbit-core.mjs --from orbit-collab` 就会取来那一份；加上 `--check` 时，脚本不改任何文件，两边不同就报错。个人效率版有自己的存储和产品规则。

两条开发线都发布到 `main`，所以另一个版本的发布可能已经改动过它。准备发布之前，先把 `origin/main` 合入开发线。这时两份共享核心会冲突，保留开发线自己的那一份：

```sh
git merge --no-commit --no-ff origin/main
git restore --source=HEAD --staged --worktree -- Obsidian/orbit-core
```

其余冲突这样处理：每个版本的文件，以及它在 `TOOLS`（`scripts/release-policy.mjs`）里的条目，都取自它自己的开发线。然后提交这次合并。

## 版本号规则

常规发布只把最后一位加 1。功能多、提交多或时间久，都不是多升的理由。要升中间或第一位，只有 `yhyfhgs` 能批准，而且每次只批准一个版本的一个版本号（[里程碑的明确批准](#里程碑的明确批准)）。改动不兼容时，等这个决定，不要把它藏进常规发布。

个人效率版只有一个版本号，写在 `package.json`、`suite.json` 和 8 个插件各自的 `manifest.json` 里，发布时这 10 个文件一起升。团队协作版有多个版本号，规则见下一节。

两份更新日志里的 `## Unreleased` 都改成这次发布的带日期的一节，更早的各节保留。发布一个版本，绝不改动另一个版本的版本号。不向 npm 或 Obsidian 的社区插件市场发布；要这样做，得另外批准。

## `orbit-collab` 的版本号

- 套件的版本号写在 `Obsidian/orbit-collab-core/suite.json` 和同一文件夹的 `package.json` 里。常规发布把最后一位加 1。
- Orbit Identity 使用套件的版本号。它的常量 `BUILD`（`Obsidian/orbit-identity/src/plugin.js`）是发布日期，格式为 `YYYY.MM.DD`。两者合起来就是构建版本的名称，`<suite version>+<YYYY.MM.DD>`。每个打包文件里都有它，每台设备也把它写进协作存储里自己的设备记录。
- 其他 9 个插件有各自的版本号，写在各自的 `package.json` 和 `manifest.json` 里。每个打包文件都写有构建版本，所以每次发布套件，每个插件都会改变：每个插件都升到它在 `main` 上的版本号的下一个，只升最后一位。`main` 上还没有的插件，取 `TOOLS`（`scripts/release-policy.mjs`）里起始版本号的下一个。
- `suite.json` 描述一次发布：套件的名称、版本号和日期，以及每个插件的 ID 和版本号。

准备一次套件发布：

1. 把套件的版本号写进 `suite.json`、同一文件夹的 `package.json`，以及 Orbit Identity 的 `package.json` 和 `manifest.json`。把发布日期写进 `suite.json` 和 `BUILD`。
2. 在其他每个插件的 `package.json` 和 `manifest.json` 里升版本号。
3. 写更新日志。在套件的更新日志里，把 `## Unreleased` 改成带日期的一节，把最新开发版的条目移进各个分组，再从表格里删掉仍在准备中的那一行。在每个插件的更新日志里加上带日期的一节，写明随哪次套件发布，并链接到套件更新日志里的对应条目。
4. 运行 `node Obsidian/orbit-collab-core/build.mjs --sync-suite`。它把各插件的版本号写进 `suite.json`，并构建全部插件。
5. 提交，然后运行[发布检查](#发布检查)。

校验脚本 `scripts/release-policy.mjs` 会输出一个 `suite` 对象，里面有名称、版本号、日期、构建版本和各插件的版本号。把它抄进发布说明。使用这个套件的团队，还要把它抄进自己知识库的两处：一处是发布记录，Orbit Notify 据此把更新告诉每个成员；另一处是团队的插件构建清单，Orbit Sync 据此判断一个构建版本能否信任。

## 更新日志

套件、它的每个插件和个人效率版，都在自己的 `package.json` 旁边放 `CHANGELOG.md` 和 `CHANGELOG.zh-CN.md`，两种语言结构相同，最新的版本在最前。最上面的 `## Unreleased` 记录上次发布以来的改动。每次发布的标题是 `## <version> — <YYYY-MM-DD>`，校验脚本会在两份文件里找它。

- 每项改动只记录一次。团队协作版记在套件的更新日志（`Obsidian/orbit-collab-core/CHANGELOG.md`）里，条目以粗体的插件名开头，插件共用的部分写 `**Suite**`。插件自己的更新日志只列版本：每个带日期的小节写明随哪次套件发布，并链接到套件更新日志里的对应条目。
- 条目先写英文，再在同一次提交里完整译成中文：分节、条目和顺序相同，数字相同（[规则](../CONTRIBUTING.zh-CN.md#语言与文档规则)）。
- 每个版本先用一段话概括，再把改动分组。团队协作版的分组是重大更新、新功能、改进、问题修复、流程与规范、面向开发者与 Agent（Major changes, New features, Improvements, Fixes, Process, For developers and agents）；个人效率版的分组是亮点、新增、变更、修复、说明（Highlights, Added, Changed, Fixed, Notes）。
- 每条用一句话写成员现在看到什么，并保留成员能核对的数字。提交哈希和拉取请求编号只写在“面向开发者与 Agent”下。
- 分几个开发版完成的版本，用表格列出这些开发版：开发版、日期、发布、带来了什么。每个条目注明由哪些开发版带来，例如 `(dev.<N>)`。最新的开发版单独成一节，标题是 `### 开发版 <version>-dev.<N>（准备中）`，英文是 `### Development build <version>-dev.<N> (in preparation)`；开发版发出后，括号里换成日期。下一轮开始时，它的条目并入各个分组。后来的开发版修好了先前开发版弄坏的地方，就写进原来那一条，不另立一条。
- 一个版本系列结束时，它的各节原样移到旁边的 `CHANGELOG-<line>.md` 和 `CHANGELOG-<line>.zh-CN.md`，例如 `CHANGELOG-0.0.md`。新旧两份文件互相链接，`CHANGELOG.md` 只保留当前系列。

## 发布检查

提交这次发布的改动之后，从仓库根目录运行：

```sh
node --test scripts/release-policy.test.mjs
node scripts/release-policy.mjs --base origin/main --head HEAD --branch orbit-collab
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
```

个人效率版改用 `--branch orbit-personal`，并在 `Obsidian/orbit-personal` 里运行 `npm run check` 和 `npm test`，代替最后两条命令。

校验脚本从开发线与 `main` 最近的共同提交起算改动的文件，旧版本号则取自当前的 `main`。它会拒绝：

- 同时改动了两个版本的文件，有文件不属于任何一个版本，或者分支不是这个版本自己的分支；
- 版本号没有变、变小、是预发布版本号，或者最后一位的增加超过 1，除非是已获批准的里程碑；
- 清单文件互相矛盾，或者 `suite.json` 的名称、日期或插件列表不对；
- 插件的 `main.js`、`styles.css` 或 `manifest.json` 变了而版本号没变，或者反过来；
- 任何一种语言的更新日志里没有这个版本带日期的一节，或者这一节是空的。

这里没有 CI：GitHub Actions 是关闭的，所以不会自动检查、打标签或发布。本地检查就是发布的依据：把命令和结果写进发布用的拉取请求。和其他拉取请求一样，先写英文，再给出完整的中文。

### 里程碑的明确批准

要升中间或第一位的发布，拉取请求里必须有 `yhyfhgs` 的一条评论。整条评论就是下面这一行，写明这次发布的标签：

```text
Approve milestone: orbit-personal-v<version>
```

这条评论只批准这一个版本的这一个版本号，本身不会发布任何东西。它必须在合并之前就有，合并之后不能再修改。负责发布的 Agent 在合并前和打标签前，各通过 GitHub 的 API 读一次拉取请求的评论，只认这个账号写的、文字完全一致的评论。

Agent 绝不能自作主张写这条批准，也不能为了让检查通过而写。人和 Agent 共用一个 GitHub 账号时，看不出评论是谁写的，所以仍然需要维护者的明确指示。

确认评论之后，把其中的标签交给校验脚本：`MILESTONE_APPROVALS='["orbit-personal-v<version>"]'`。这个变量不能证明已获批准；没有评论时，只能在维护者同意的本地试运行里使用。常规发布不设置它。

### 规则的约束力

这些规则只是说明和本地检查。有人直接推送到 `main`、手工打标签，或者管理员越过规则时，不要指望 GitHub 会拦住；没有核实之前，不要说某项保护已经开启。

本地检查没有通过的发布不要合并。先分清是环境问题还是测试失败，再把真实情况写进拉取请求。绝不为了让发布继续而绕过没有通过的检查或缺少的批准、改写标签、强制推送 `main`，或者合并另一个版本的拉取请求。

## 手工发布

由合并发布拉取请求的 Agent 创建标签和 GitHub Release。绝不给未完成的提交打标签，也绝不在拉取请求合并之前发布一个版本；唯一的例外是[作为预发布公开的开发版](#作为预发布公开的开发版)。

1. 用合并提交合入发布拉取请求，不压缩，也不变基。
2. 确认 `main` 收到的正是这次合并，再以它的第一个父提交为基准校验。校验脚本会输出标签：

   ```sh
   git fetch origin
   MERGE=$(gh pr view <number> --json mergeCommit --jq .mergeCommit.oid)
   git merge-base --is-ancestor "$MERGE" origin/main
   git rev-list --parents -n 1 "$MERGE"   # the commit and exactly two parents
   node scripts/release-policy.mjs --base "$MERGE^1" --head "$MERGE" --branch orbit-personal
   ```

3. 给合并提交打标签，标签说明就写发布的标题，并且只推送这个标签：

   ```sh
   TAG="orbit-personal-v<version>"
   TITLE="Orbit Personal <version>"
   git tag -a "$TAG" "$MERGE" -m "$TITLE"
   git push origin "refs/tags/$TAG"
   ```

4. 把[发布文件](#发布文件)放进仓库外的文件夹（`$FILES`），把[发布说明](#发布说明)写进仓库外的文件（`$NOTES`），然后发布；如果标签比最新的发布更早，加上 `--latest=false`：

   ```sh
   gh release create "$TAG" "$FILES"/* --verify-tag --title "$TITLE" --notes-file "$NOTES"
   ```

5. 把已发布的 `origin/main` 合回开发线。

已有的标签绝不移动、删除或重建。要更正已经公开的发布，在 GitHub 上修改它的标题或说明，标签不动。

### 发布文件

团队协作版的发布带有一步安装程序要下载的全部文件。在标签所指提交的检出目录里，一条命令就能把它们写进 `$FILES`，这个文件夹必须是新的或者空的：

```sh
node Obsidian/installer/package-release.mjs --out "$FILES"
```

- 每个插件一个压缩包，`<plugin ID>-<suite version>.zip`：里面是以插件 ID 命名的文件夹，含 `main.js`、`manifest.json` 和 `styles.css`。
- 安装程序 `install.sh`、`install.ps1`、`Install-Orbit.command` 和 `Install-Orbit.cmd`，以及把它们打包而成的 `orbit-installer-macos-linux.zip` 和 `orbit-installer-windows.zip`。启动时不加选项，正式版本带的安装程序会安装最新的正式版本，开发版带的安装程序会安装它自己那一版。
- `SHA256SUMS`，记录其他每个文件的校验和。没有它，安装程序会拒绝这次发布。

个人效率版的发布只带一个压缩包，`orbit-personal-<version>.zip`，里面是构建好的插件和它们的安装程序；命令见 `orbit-personal` 上的[开发指南](../Obsidian/orbit-personal/docs/development.md#releasing)（英文）。

### 作为预发布公开的开发版

一条开发线朝里程碑推进时，用户收到的是开发版，不经过正式发布。`yhyfhgs` 提出要求时，这样的开发版也在 GitHub 上公开，标为预发布。它不是一次版本发布：

- 不升任何版本号，也不向 `main` 提拉取请求。不运行校验脚本：它本来就会拒绝预发布版本号和没有变化的版本号。
- 标签打在实际安装的那个构建版本的提交上，不打在更晚的提交上：`orbit-collab-v<milestone>-dev.<N>`，是附注标签，说明就写标题。只推送这个标签。和所有标签一样，它绝不移动、删除或重建。
- 标题是 `Orbit in Obsidian Team <milestone>-dev.<N>`。发布时加上 `--prerelease --latest=false`，让最新的正式版本仍然显示为最新发布。
- 用 `--label <milestone>-dev.<N>` 生成[发布文件](#发布文件)，写法要和标签里的完全一样，因为里面的安装程序找的就是那个标签。里面的插件保持上次发布的版本号；从文件名和 Identity 的 `BUILD` 才能看出是哪个开发版。
- [说明](#发布说明)的开头几行写明这是开发版，以及上一次正式发布的是哪个版本。“验证”部分写分支和提交，不写拉取请求，并说明没有运行校验脚本。
- 里程碑本身仍然需要[批准](#里程碑的明确批准)和版本发布拉取请求。

### 发布说明

标题和说明由负责发布的 Agent 自己写，依据是更新日志里带日期的一节和拉取请求；不要把更新日志原样贴过去。标题是 `Orbit in Obsidian Team <suite version>` 或 `Orbit Personal <version>`，和标签说明相同。说明按这个顺序写：

1. 用一句话写这次发布对用户意味着什么。团队协作版接着列出每个插件的版本号。
2. 各项改动，沿用所属版本更新日志的分组，并为读者重新组织文字。用户需要动手时，加上 `### Upgrading from <previous version>`。
3. `### Verification`：发布拉取请求和它的合并提交、每项本地检查及结果、跳过了什么，以及哪些还要由人来检查。绝不把本地检查说成 CI。
4. `## 简体中文`：上面各部分的完整翻译，要点、数字和链接都相同，标题用中文（`### 从 <上一版本> 升级`、`### 验证`）。

只写更新日志和拉取请求能证明的内容；不编造功能、数字或检查。

## 旧版本

两个版本以前都在 `Orbit-Labs-AI/Orbit-Tools` 里开发。`orbit-collab-v0.0.9` 和 `orbit-personal-v0.0.8` 及更早的发布，还有 `orbit-collab-v0.1.0-dev.17` 及更早的预发布，都在[那个仓库的发布页](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases)上。它们的标签和提交也在本仓库里，哈希相同。那时的提交说明里写的拉取请求编号，指的是那个仓库的拉取请求：打开 `https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/<number>`。
