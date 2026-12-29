---
added: 2026-10-09
updated: 2026-12-30
---

# Orbit in Obsidian 发布流程

[English](releases.md) | 简体中文

本指南说明单一统一插件 Orbit in Obsidian（`orbit`）的版本号、检查、打包与发布方式。内容依据 `next` 分支上的 `scripts/release-draft.mjs`、`scripts/release-policy.mjs`、`Obsidian/installer/package-release.mjs` 和 `.github/workflows/draft-release.yml` 的实际代码，核查日期为 2026-12-30。

## 分支与标签

| 分支 | 用途 | 发布标签 |
| --- | --- | --- |
| `next` | 统一插件 `orbit` 的集成分支；功能与修复拉取请求面向它并以合并提交合入 | `origin/next` 第一父提交历史上的开发预发布标签 `orbit-v0.1.0-dev.<N>` |
| `main` | 仅存放已发布的稳定版本 | `main` 上双父合并提交上的正式标签 `orbit-v0.1.<N>` |

统一插件标签名以 `orbit-v` 开头，由 `scripts/release-draft.mjs` 中的 `releaseVersion` 核验。标签里的版本号决定所属分支线：含 `-dev.` 的版本属于 `next`，不含 `-dev.` 的版本属于 `main`。合并代码不会触发自动发布。`draft-release.yml` 只在针对一个已经存在的标签手动触发（`workflow_dispatch`）时运行，绝不创建、移动或删除标签。已发布的标签绝不移动、删除或重建。

历史分支 `orbit-collab` 和 `orbit-personal` 仅为旧版历史及其各自的旧版发布工具保留，不再承载统一插件的新开发。

## 版本策略

`Obsidian/orbit/manifest.json` 存放插件的唯一版本号，同时记录固定 ID `orbit`、显示名称和最低 Obsidian 版本（`1.15.0`）。`Obsidian/orbit/scripts/release.ts` 中的校验函数 `orbitVersion` 只接受以下两种格式：

- `0.1.<N>` 表示正式版，其中 `N` 为 `0` 或正整数（例如 `0.1.0`）；
- `0.1.<N>-dev.<M>` 表示开发预发布版，其中 `M` 为从 `1` 开始的正整数（例如 `0.1.0-dev.24`）。

形如 `0.2.0`、`0.1.0-rc.1`、`0.1.0-beta.1` 或 `0.1.0-dev.0` 的版本号目前都会校验失败。

常规正式版只把最后一位数字加 `1`。提高中间或首位数字，必须由 `@yhyfhgs` 在发布拉取请求上针对确切版本号书面批准（若新格式超出 `0.1.<N>`，还需同时扩展 `orbitVersion`）。对统一插件发布，`scripts/release-policy.mjs` 中的 `validateOrbitRelease` 还要求新版本严格高于当前提交已合入标签中 `orbit-v*` 与基准标签 `orbit-collab-v0.1.0-dev.23` 里的最高版本。同一修订号下，不带 dev 后缀的正式版本排在所有 `-dev.<M>` 预发布版本之上。

未经维护者另行批准，不得向 npm 或 Obsidian 社区插件目录发布。面向社区目录的构建必须省略使用数据上报代码（即默认不带 `--usage` 的构建；`--usage` 只允许与 `--distribution=direct` 同用），并且显示名称必须改为符合目录规定的获批名称，只在 `Obsidian/orbit/src/kernel/brand.ts` 的 `PRODUCT_NAME` 一处维护。目录命名限制与尚未关闭的公开前事项见[公开前发布门槛](../GOVERNANCE.zh-CN.md#公开前发布门槛)。

## 更新日志

统一插件的重要改动记录于根目录的 [CHANGELOG.md](../CHANGELOG.md) 与 [CHANGELOG.zh-CN.md](../CHANGELOG.zh-CN.md)，按时间倒序排列，遵循 Keep a Changelog 规范：

- `## [Unreleased]` 收集已合入 `next`、尚未进入打标签构建的内容。
- 正式版本小节的标题格式必须严格为 `## [<version>] — <YYYY-MM-DD>`（`orbitHeading` 接受破折号或连字符后接 ISO 日期，且版本号两侧的方括号不可省）。在定稿发布日期之前两文件该版本日期必须一致，且该标题下必须有非空正文。
- 按新增（Added）、变更（Changed）、修复（Fixed）、移除（Removed）和已知限制（Known limitations）分组。每条改动从使用者角度写一句平实完整的话，相关限制如实写出。旧版各插件的历史日志在“早期版本线”中链接保留，不再重复抄录。
- 面向用户的版本说明按双文件成对存放在 `docs/release-notes/<version>.md` 与 `docs/release-notes/<version>.zh-CN.md`，例如 [0.1.0-dev.24 发布说明](release-notes/0.1.0-dev.24.zh-CN.md)。按照仓库规则，GitHub Release 正文先放完整的英文原文，紧接下方放完整的简体中文译文，放在同一个发布页中。

截至 2026-12-30，两个根更新日志都已经写有 `## [0.1.0-dev.24] — 2026-12-30`，但尚不存在任何 `orbit-v*` 标签或 GitHub Release。因此这个日期目前只是预先写入源码的目标日期，并不代表已经打标签或发布。在发布拉取请求中把剩余未发布条目归入版本小节（或若确实仍未发布则留在 Unreleased），再据实确定日期。

## 发布检查

打标签之前，在仓库根目录对确切的发布提交运行以下检查：

```sh
npm run typecheck
npm run check:boundaries
npm run check:craft
npm run check:settings
npm run check:look
npm run check:budgets
npm run check:notices
npm run check:docs
npm run check:registry
npm run check:public
node Obsidian/orbit/scripts/docs.ts --check --release
node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs scripts/release-policy.test.mjs
git diff --check
```

关于这些命令能证明什么、还需要你补做什么：

- `npm run check:docs` 检查指南、入口页和已声明名称，但只有传入 `--release` 时才检查参考页新鲜度；上面单独列出的 `node Obsidian/orbit/scripts/docs.ts --check --release` 用来核对 `docs/reference/` 下的生成页与声明一致。若声明有改动，先运行 `npm run docs:reference` 和 `npm run docs` 并提交生成结果。
- `npm run check:public` 检查来源禁用引用与锁文件许可证、社区包与直接构建包的分发内容（默认构建不含遥测上报模块代码；`--usage` 构建包含它们）以及本地规则集。默认情况下它不传台账文件，因此不会检查改编文件 MIT 授权表。还应在仓库内的改编文件台账上运行 `node scripts/provenance-guard.mjs --ledger <ledger-file>` 直至通过（当前台账未关闭的问题见 [GOVERNANCE.md](../GOVERNANCE.zh-CN.md#公开前发布门槛)）。
- 确认 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`、`THIRD_PARTY_NOTICES.md` 和 `THIRD_PARTY_NOTICES.zh-CN.md` 均为最新（打包依赖或 `package-lock.json` 变化时运行 `npm run notices`）。
- `scripts/release-policy.test.mjs` 中的旧版发布策略测试仍保护 `orbit-collab`、`orbit-personal` 两条历史线和共享仓库路径。其中一条规则是：只改 `AGENTS.md` 这类文件的纯治理提交不能单独作为旧版发布；`AGENTS.zh-CN.md` 这类共享文件可以随发布一起改，但不能单独触发一次发布。
- 不要把被跳过的托管工作流运行当作通过。确认必需的 CI 与跨平台检查在发布提交上真实运行且全部通过，受保护改动在最终差异头上具有针对该提交头的审阅，发布说明里列出的真机结果都在具名包上真实执行过。在发布拉取请求中如实写明运行过的命令、真实结果和未验证的平台。

## 统一插件的发布草稿

### 源码与发布包验证

`scripts/release-draft.mjs` 有两种运行模式：

- `node scripts/release-draft.mjs source <tag>` 通过 `verifySource` 核验 Git 源码与更新日志状态：
  1. 标签以 `orbit-v` 开头，剩余部分是合法版本号；
  2. 当前检出的 `HEAD` 等于标签指向的提交（`refs/tags/<tag>^{commit}`）；
  3. 该提交位于 `refs/remotes/origin/next`（`-dev.` 版本）或 `refs/remotes/origin/main`（正式版）的第一父提交历史上；须先在本地拉取标签和远程分支，确保这两个引用存在且为最新；
  4. 在 `main` 上，标签必须指向一个有两个父提交的合并提交（不能是压缩合并或快进）；
  5. `Obsidian/orbit/manifest.json` 的 ID 为 `orbit`、显示名为产品名、版本号等于标签版本，版本号严格高于上一个基准标签，旧版 `suite.json` 清单相对该基准标签无改动，且两份更新日志都包含该版本的非空日期小节且日期一致。
- `node scripts/release-draft.mjs files <tag> <dir>` 核验打包后的发布目录。`verifyFiles` 要求文件集合严格相等：不能多文件、少文件、符号链接或空文件。文件清单如下：
  - 插件三个构建文件 `main.js`、`manifest.json`、`styles.css`，以及版本 `0.1.0-dev.24` 对应的插件压缩包 `orbit-0.1.0-dev.24.zip`（通用命名为 `orbit-<version>.zip`）；
  - 四个安装启动器：
    - `install.sh`、`install.ps1`、`Install-Orbit.command` 和 `Install-Orbit.cmd`
  - 离线安装包 `orbit-installer.zip` 和第三方声明 `THIRD_PARTY_NOTICES.txt`；
  - 描述文件 `release.json` 和校验清单 `SHA256SUMS`。

无论在哪个操作系统上核验，`verifyFiles` 都要求上面四个启动器文件全部存在且非空。在 `orbit-installer.zip` 内部，`offlineInstaller` 打包了全部四个启动器的离线版本，连同插件压缩包、第三方声明、`release.json` 和 `SHA256SUMS`，并为命令启动器和 shell 启动器保留 Unix 可执行权限。Windows 的命令脚本启动器调用同目录的 PowerShell 启动器，macOS 的命令脚本启动器调用同目录的 shell 启动器；各系统的具体启动器名称见[安装指南](install.zh-CN.md)。

`verifyFiles` 验证的远不止文件名，还包括完整性与确定性重建：

- `SHA256SUMS` 为除它自身以外的每个文件各列一行：64 位小写 SHA-256 十六进制值、两个空格、纯文件名；所列文件名集合与哈希必须与目录实际内容完全一致。
- `release.json` 的顶层键必须严格符合固定集合：结构版本号 `1`、插件 ID、名称、版本号、标签（`orbit-v<version>`）、取自 `manifest.json` 的 `minAppVersion`、由版本号是否含连字符决定的 `prerelease`、插件压缩包文件名，以及 `pluginFiles` 和其他所有资源各自的 `size` 与 `sha256`，不得多出任何键。
- 插件压缩包会在内存中根据目录里的三个插件文件重新打包，必须与目录里的压缩包逐字节一致；离线安装包同样会在内存中重建并比对逐字节一致。

### 本地打包规则

先用 `npm run build -- --out <build-dir>` 构建插件（默认构建不含遥测），再运行 `package-release.mjs`。传给 `--out` 的输出目录必须在所有 Git 工作区之外，并且要么尚不存在、要么完全是空目录：`packageRelease` 会拒绝位于仓库检出目录内的输出路径，并以排他创建方式写文件，绝不覆盖已有文件。`--label` 期待形如 `0.1.0-dev.24` 且与 `manifest.json` 一致的版本号。

```sh
TAG="orbit-v0.1.0-dev.24"
VERSION="${TAG#orbit-v}"
BUILD_DIR="$(mktemp -d)"
RELEASE_DIR="$(mktemp -d)/out"
npm run build -- --out "$BUILD_DIR"
node Obsidian/installer/package-release.mjs --edition orbit --label "$VERSION" --from "$BUILD_DIR" --out "$RELEASE_DIR"
node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"
```

上面命令中的 `mktemp -d` 会在 Git 检出目录之外创建临时文件夹。变量 `RELEASE_DIR` 指向的目录事先必须为空。检查完毕后请自行清理这些临时目录。

### GitHub 发布草稿工作流

工作流 [.github/workflows/draft-release.yml](../.github/workflows/draft-release.yml) 只有一个触发器：`workflow_dispatch`（手动分发）。仓库默认分支（GitHub 从此分支启动分发）和目标标签提交上都包含该工作流文件时才能运行。其任务级守卫要求仓库为 `Orbit-Labs-AI/Orbit-in-Obsidian`，且引用类型为标签。

在推送经过核验的附注标签之后（只推送该标签，绝不移动已有标签），可用 GitHub CLI 从命令行触发：

```sh
TAG="orbit-v0.1.0-dev.24"
gh workflow run draft-release.yml --ref "$TAG"
```

只读构建任务 `build` 在 `ubuntu-latest` 上使用 Node.js 26 执行以下步骤：

1. 安装依赖前先运行 `node scripts/release-draft.mjs source "$GITHUB_REF_NAME"`；
2. 使用 `npm ci --ignore-scripts --no-audit --no-fund` 安装，再运行 `npm run check:public`、`npm run check:notices`、`npm run typecheck`、`npm run check:boundaries`、`npm run check:craft` 和 `npm run check:budgets`；
3. 用 `npm run build -- --out "$BUILD_DIR"` 构建到运行器临时目录，调用 `package-release.mjs --edition orbit` 打包，最后用 `node scripts/release-draft.mjs files "$GITHUB_REF_NAME" "$RELEASE_DIR"` 核对精确产物。

随后发生什么取决于 GitHub API 返回的仓库私有标志（`github.event.repository.private`），与 YAML 中写的完全一致：

- **仓库为私有时：** 上述全部验证通过后，名为 `Require GitHub artifact attestations` 的步骤会因 `github.event.repository.private` 为真而执行，打印错误 `Private repositories on the free plan cannot attest artifacts. No draft was created.` 并以状态码 `1` 退出。因此任务在完成包验证后在 attest 步骤以失败结束，上传产物步骤被跳过，随后的 `draft` 任务不会运行。它不会生成草稿发布，也不会创建任何标签。（这是有意设计的非零退出，不是安静变绿的通过。）看到私有仓库上的 `draft-release.yml` 失败时，不要直接认定是打包验证失败，要看具体失败步骤的日志。
- **仓库为公开（或具备证明能力的计划）时：** 构建产物上传后，第二个任务 `draft` 在拥有 `contents: write`、`id-token: write` 和 `attestations: write` 权限下，以 `digest-mismatch: error` 下载产物。它通过 GitHub API 核对标签仍解析到 `$GITHUB_SHA`，用 `actions/attest` 为 `release/*` 生成证明（不写存储记录），第二次核对标签 SHA，然后运行 `gh release create`（带 `--draft`、`--verify-tag` 和 `--latest=false`；含 `-dev.` 的标签再加 `--prerelease`）。生成的草稿标题为 `$TAG`，正文只是简短的双语占位文字。维护者必须将正文补全为审阅过的完整双语发布说明，并人工确认发布。

在免费套餐私有仓库下，无法把 GitHub 构建证明与这个草稿工作流用作发布通道。私有期间的内部测试应在 Git 之外的目录本地打包，经验证后仅通过蜂群内部私有渠道分发；绝不能把未验证的本地构建附加到公开发布上。

## 手动发布步骤

1. 选定确切提交。开发预发布选取 `next` 第一父提交历史上的提交。正式版将发布拉取请求以合并提交合入 `main`（禁止压缩或变基），并确认它恰好有两个父提交。
2. 补全该版本的双语更新日志小节，确保日期一致且正文非空；确认 `Obsidian/orbit/manifest.json` 版本号一致；把定稿的双语发布说明放到 `docs/release-notes/` 下。确认发布拉取请求记录了发布检查、来源台账结果、受保护差异的提交头审阅，以及真实平台验证结果。
3. 拉取标签和远程跟踪分支，确保本地存在 `origin/next` 或 `origin/main` 以及基准标签，然后在确切提交上创建附注标签，并只推送这一个标签：

   ```sh
   TAG="orbit-v0.1.0-dev.24"
   COMMIT="0123456789abcdef0123456789abcdef01234567"
   git fetch origin --tags
   git tag -a "$TAG" "$COMMIT" -m "Orbit in Obsidian ${TAG#orbit-v}"
   git push origin "refs/tags/$TAG"
   node scripts/release-draft.mjs source "$TAG"
   ```

   实际执行时请把 `COMMIT` 换成真实的 40 位提交 SHA，不要把示例占位值粘进真实命令。

4. 验证安装包。在 Git 之外的新目录本地打包并用 `files` 模式核验；仓库公开后，也可针对标签运行 `draft-release.yml`，并在发布前检查其验证过的构建产物。交给测试者的 `orbit-installer.zip` 及每个文件，都应与同一次发布中的 `SHA256SUMS` 核对 SHA-256；公开仓库已有 GitHub 构建证明时，再用 `gh attestation verify` 对照仓库 `Orbit-Labs-AI/Orbit-in-Obsidian` 验证。
5. 发布 GitHub Release：正文先放完整英文发布说明，紧接下方放完整简体中文，内容取自 `docs/release-notes/<version>.md` 与 `docs/release-notes/<version>.zh-CN.md`。附上 `SHA256SUMS` 中列出的全部文件以及 `SHA256SUMS` 本身。版本含 `-dev.` 的构建必须勾选 **预发布（pre-release）**，不要把开发构建标为 GitHub 的 **latest** 正式版。
6. 在 `main` 上完成正式版发布后，将 `main` 合并回 `next`，使版本和更新日志记录保持一致。绝不移动、删除或重建已发布标签；若某个已打包发布有问题，经维护者批准后将该 GitHub Release 撤回或做相应标注，并以更高版本号另发新版本。

## 旧版本

在 `0.1.0-dev.24` 之前，Orbit 分为 `orbit-collab` 和 `orbit-personal` 两条独立插件线发布。这些分支、插件文件夹和更新日志为历史查阅、迁移读取器以及旧版发布策略检查（`scripts/release-policy.mjs` 和 `node --test scripts/release-policy.test.mjs`）保留。

- **早期团队套件（`orbit-collab`，10 个插件）：** 使用 `orbit-collab-v` 标签前缀，最高发布至 `0.1.0-dev.23`（2026-12-23 发布，GitHub 预发布），标签为 `orbit-collab-v0.1.0-dev.23`（它也是首个统一插件发布的版本基线）。十个插件 ID 为 `orbit-identity`、`orbit-board`、`orbit-decisions`、`orbit-comments`、`orbit-notify`、`orbit-sync`、`orbit-projects`、`orbit-tweet-card`、`orbit-split-explorer` 和 `orbit-diagrams`。历史更新日志见 [Obsidian/orbit-collab-core/CHANGELOG.md](../Obsidian/orbit-collab-core/CHANGELOG.md)。更早来自 `Orbit-Labs-AI/Orbit-Tools` 的仓库历史保存在 `docs/archive/repository-history.md`，并收录于[归档索引](archive/README.zh-CN.md)。
- **早期个人版（`orbit-personal`，8 个插件）：** 使用 `orbit-personal-v` 标签前缀，最高发布至 `0.0.12`（2026-12-23），最新标签为 `orbit-personal-v0.0.12`。八个插件 ID 为 `orbit-personal`、`orbit-board`、`orbit-notify`、`orbit-split-explorer`、`orbit-diagrams`、`orbit-pdf`、`orbit-projects` 和 `orbit-tweet-card`。当前检出的 `Obsidian/orbit-personal/CHANGELOG.md` 快照只记录到 `0.0.8`；`0.0.12` 的说明在 `orbit-personal` 分支上（见 [orbit-personal 分支上的 CHANGELOG.md](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md)）。
- **早期 `0.2.0` 实验分支：** 标签 `orbit-team-v0.2.0-dev.1`（2026-12-13）仅作历史参考保留。它不是统一插件 `orbit` 的发布线，也不是 `orbit-v` 标签的基准。

### orbit-collab 的版本号

此锚点保留给 `Obsidian/orbit-collab-core/` 和 `docs/archive/` 下的历史链接。在 `0.1.0-dev.24` 之前，`Obsidian/orbit-collab-core/suite.json` 记录团队套件版本，而 10 个插件各自在 `package.json` 与 `manifest.json` 中维护自己的版本号，`orbit-identity` 同时携带套件版本号和构建日期。统一插件的现行开发只使用 `Obsidian/orbit/manifest.json` 中的插件版本号；已退休文件夹里各插件的版本号均已冻结。

### 更新当天

此锚点保留给已归档维护者指南（现位于 `docs/archive/legacy-dev23/`）中的历史链接。早期 `orbit-collab` 通过发布记录与插件构建信任清单协调各设备升级。统一 `orbit` 插件应先核对安装包校验值，按[更新与迁移](update.zh-CN.md)执行切换或升级，用 **维护** → **版本与更新** → **检查更新** 做带校验的更新检查（见[维护者指南](guide/lead-care.zh-CN.md)），并把涉及格式升级的团队更新安排在同一天完成。
