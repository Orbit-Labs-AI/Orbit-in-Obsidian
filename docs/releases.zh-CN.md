---
added: 2026-10-09
updated: 2026-12-29
---

# Orbit in Obsidian 的发布

[English](releases.md) | 简体中文

供维护者和他们的 Agent 使用：版本号怎样编，更新日志写什么，发布怎样检查、怎样公开。

## 分支与改动的归属

| 版本 | 分支 | 文件夹 | 版本号与标签 |
| --- | --- | --- | --- |
| 团队协作版，发布时名为 Orbit in Obsidian Team | `orbit-collab` | `Obsidian/orbit-core` 和它的测试工具包 `Obsidian/orbit-testkit`（都由两个版本共用）、`Obsidian/orbit-collab-core`、它的 `plugins.mjs` 列出的 10 个插件，以及安装程序 `Obsidian/install.sh` 和 `Obsidian/installer/` | 套件有一个版本号，每个插件也各有一个（[规则](#orbit-collab-的版本号)）；`orbit-collab-v<suite version>` |
| 个人效率版，发布时名为 Orbit Personal | `orbit-personal` | `Obsidian/orbit-personal` | 只有一个版本号；`orbit-personal-v<version>` |

`main` 是默认分支，只放已发布的版本。小而完整的改进要经常提交到所属版本的开发线；主题分支从开发线建立，再合回这条线。成员能看到的改动写进所属版本的更新日志，放在 `## Unreleased` 下（[更新日志](#更新日志)）。开发线准备好之后，从它向 `main` 提一个版本发布拉取请求，用合并提交合入。公开发布之后，把 `main` 合回这条开发线。每个版本的文件夹只在它自己的开发线上修改，开发统一插件时在 `next` 上修改：一次发布绝不混入两个版本的工作。

`Obsidian/orbit-core/` 和它的测试要加载的 `Obsidian/orbit-testkit/` 在两条开发线上相同，以 `orbit-collab` 上的为准。在 `orbit-personal` 上运行 `node scripts/sync-orbit-core.mjs --from orbit-collab` 就会把两者都取来；加上 `--check` 时，脚本不改任何文件，两边不同就报错。个人效率版有自己的存储和产品规则。

两条开发线都发布到 `main`，所以另一个版本的发布可能已经改动过它。准备发布之前，先把 `origin/main` 合入开发线。这时两份共享核心会冲突，保留开发线自己的那一份：

```sh
git merge --no-commit --no-ff origin/main
git restore --source=HEAD --staged --worktree -- Obsidian/orbit-core Obsidian/orbit-testkit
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

[持续集成](../CONTRIBUTING.zh-CN.md#检查面向-next-的改动)检查向 `next` 提交的拉取请求，不会打标签或发布版本。发布前的本地检查要单独执行，把命令和结果写进发布用的拉取请求，先写英文，再给出完整的中文。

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

## 统一插件的发布草稿

只有维护者指定已有标签并手动触发时，[草稿工作流](../.github/workflows/draft-release.yml)才会运行。合并不会触发它，它也不会创建或移动标签。默认分支和带标签的提交中都须有这份工作流。标签格式为 `orbit-v<version>`，其中 `<version>` 与 `orbit` 清单里的版本号一致。开发版标签应指向 `next` 第一父提交链上的提交，正式版标签须指向 `main` 上的合并提交。

本地构建会检查插件 ID、名称和版本号格式。发布草稿的版本号还必须高于当前提交历史中最新的 Orbit 发布版本。首次发布统一插件时，以 `orbit-collab-v0.1.0-dev.23` 为基准。同一版本的正式版高于所有开发版。两个旧版套件的清单须保持不变；`Obsidian/orbit-collab-core/CHANGELOG.md` 和 `Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md` 都要为该版本写明更新内容并标注相同的日期。标为“准备中”时可以在本地构建，但不能生成发布草稿。

在本地核对标签后，运行 `gh workflow run draft-release.yml --ref "$TAG"`。只读构建任务核对标签，按锁文件安装依赖且不执行安装脚本，检查类型、模块边界和预算，将插件构建到工作树之外的临时目录，运行 `node Obsidian/installer/package-release.mjs --edition orbit --label "$VERSION" --from "$BUILD_DIR" --out "$RELEASE_DIR"` 打包发布文件，再用 `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"` 核验打包目录。在本地用 `node scripts/release-draft.mjs source "$TAG"` 和 `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"` 预先执行相同的保护检查。只接受完整的打包发布文件集：`main.js`、`manifest.json`、`styles.css`、`orbit-<version>.zip`、四个安装程序（`install.sh`、`install.ps1`、`Install-Orbit.command`、`Install-Orbit.cmd`）、两份安装程序压缩包（`orbit-installer-macos-linux.zip`、`orbit-installer-windows.zip`）、`release.json` 和 `SHA256SUMS`。

[GitHub 构建证明](https://github.com/actions/attest/tree/v4.2.2#usage)适用于公开仓库，私有仓库则需要 Enterprise Cloud。仓库仍为免费套餐下的私有仓库时，工作流在验证后停止，不生成草稿。公开后，由单独的任务在生成文件证明前和创建草稿前分别确认 `refs/tags/$TAG` 仍指向同一提交。手工发布前请检查每个文件，用 `gh attestation verify main.js --repo Orbit-Labs-AI/Orbit-in-Obsidian` 核实来源，补全双语发布说明。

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

## 更新当天

团队从自己的知识库得到新的构建版本：维护者把文件提交进去，Orbit Sync 在几分钟内把它们带到每台电脑。正式发布和开发版都是这样。这一天，其他每台电脑上运行的还是原来的构建版本，新文件能不能用由它来判断。新版本修好的问题，在那里还不起作用；起作用的是下面这些步骤的顺序。

[发布检查](#发布检查)都通过，并且按[测试指南](../Obsidian/orbit-collab-core/docs/testing.zh-CN.md)从团队现在的构建版本跑过 `upgrade` 场景之后，再开始。下文的 `<checkout>` 是所发布提交的检出目录，`<branch>` 是知识库同步的分支，`<release>` 是你在第 2 步做的提交。如果两边都有新的提交，Git 因此拒绝拉取或推送，就运行 `git pull --no-rebase --no-edit`，再接着做。

1. 在维护者的其他每台电脑上点击**立即同步**，等状态栏显示出时间，再退出 Obsidian。到第 4 步之前都不要打开它。只有维护者的电脑会发出插件文件。那里的旧版本如果误以为新文件不对，就会换回自己的文件，重启之后再把它们发给整个团队。
2. 这台电脑上的 Obsidian 也退出。在知识库的文件夹里取回最新的内容，再放入新的构建版本：

   ```sh
   git pull --ff-only
   node "<checkout>/Obsidian/orbit-collab-core/install.mjs" . --replace
   ```

   把新文件的校验和写进[构建清单](agent/orbit-collab/contract/team-files.zh-CN.md#构建版本)，再加上一条[发布记录](agent/orbit-collab/contract/notifications.zh-CN.md#版本发布)，这样每位成员的收件箱里都会出现这个版本。下面的循环列出校验和不在任何清单里的文件，所以它应当什么都不输出：

   ```sh
   for file in .obsidian/plugins/orbit-*/{main.js,manifest.json,styles.css}; do
     grep -q "$(shasum -a 256 "$file" | cut -c1-64)" Tools/obsidian/*-plugins.json || echo "$file"
   done
   ```

   把它们全部放进一个提交：

   ```sh
   git add '.obsidian/plugins/orbit-*' 'Tools/obsidian/*-plugins.json' Collaboration/records/releases
   git commit -m "feat(orbit): install <version>"
   git show --stat
   ```

   这个提交里只有构建文件、清单和发布记录，没有别的。尤其不要在同一次推送里改动 `sync.json`：旧版本可能因此拒收所有新文件，直到 Obsidian 重启。确认无误之后，运行 `git push`。
3. 在这台电脑上启动 Obsidian，看三个地方。有哪里不对，先弄好再往下做，或者[退回](#退回)。
	- 同步状态的**团队设置**下没有提到任何插件。
	- 在 Orbit Identity 的设置里，**成员的 Orbit 版本**显示这台电脑已经是新的构建版本。
	- `git log --stat` 显示这台电脑在那之后自己发出了什么。`Collaboration/catalog.json` 是正常的。`Tools/` 或 `.obsidian/` 里的其他改动都要查清楚，因为整个团队都会收到。
4. 在维护者的其他每台电脑上，先不要打开 Obsidian，在知识库里运行 `git pull --ff-only`。然后启动 Obsidian，像第 3 步那样看一遍。几周以后才开机的电脑，也要这样做。
5. 收件箱里出现新版本之后，请每位成员重启一次 Obsidian。指南里写了[他们会看到什么](human/zh-CN/orbit-collab/updates.md)。不重启的话，一直开在面前的插件会停在旧版本，最后才加载的 Orbit Sync 也一样。
6. 一小时后和第二天，各看一次团队用的是不是还是你的文件：

   ```sh
   git fetch
   git diff --stat <release> origin/<branch> -- '.obsidian/plugins/orbit-*' 'Tools/obsidian/*-plugins.json'
   ```

   它应当什么都不输出。如果列出了文件，就是维护者有一台电脑在第 4 步之前启动过，发出了旧文件：在那里退出 Obsidian。这台电脑上也退出，运行 `git pull --ff-only` 和 `git checkout <release> -- '.obsidian/plugins/orbit-*' 'Tools/obsidian/*-plugins.json'`，提交并推送。然后在那台电脑上做第 4 步。已经有新版本的设备，在这期间一直用新版本。

   **成员的 Orbit 版本**显示哪些设备落在后面。它写的是 Orbit Identity 的构建版本，而 Orbit Identity 最先加载。有设备一直没有更新，就在那里再重启一次 Obsidian；还是不行，就在那里做第 4 步。

### 退回

问题不大时，修好它，发布下一个构建版本：退回意味着所有人都要再经历这样的一天。确实要退回时：

1. 请每个人关掉在其他程序（例如 Word）里打开的知识库文件，再点击**立即同步**。一直等到谁的同步状态里都没有**团队的新版还没能存到这台设备上：文件正被别的程序打开，或者这台设备无法创建它；Orbit 同步会自动重试**。旧版本可能不知道有这样的文件在等。它会发出旧文件，别人的修改就没有了。
2. 把这 6 步再做一遍。第 2 步什么也不安装：拉取之后运行 `git revert --no-edit <release>`，然后推送。旧文件和它们的校验和一起回来，发布记录随之去掉。到第 6 步时，`<release>` 就是这个新提交。
3. 之后哪里的状态栏显示**同步已暂停**，就在那里运行**恢复同步**。同步状态里显示**残留的 Git 锁文件阻止了同步**的，是旧版本到达时正好关掉了 Obsidian：在那里点**删除残留的锁文件**。

大家写的内容都会留下。如果某台电脑上的 Orbit Sync 已经不能工作，旧版本不会自己到那里：在那里做第 4 步。标签和 GitHub Release 也留下；在说明里写明这个构建版本已经退回。

## 旧版本

两个版本以前都在 `Orbit-Labs-AI/Orbit-Tools` 里开发。`orbit-collab-v0.0.9` 和 `orbit-personal-v0.0.8` 及更早的发布，还有 `orbit-collab-v0.1.0-dev.17` 及更早的预发布，都在[那个仓库的发布页](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases)上。它们的标签和提交也在本仓库里，哈希相同。那时的提交说明里写的拉取请求编号，指的是那个仓库的拉取请求：打开 `https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/<number>`。

直到 0.1.0-dev.22，Orbit Sync 一重启就忘记自己换回过哪些插件文件；构建版本和改动过的 `sync.json` 在同一次推送里到达时，它会拒收构建版本；它也不知道一次拉取里还有哪些文件在等。按[更新当天](#更新当天)的步骤做，这三点都能避开。
