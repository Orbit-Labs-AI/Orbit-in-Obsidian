---
added: 2026-10-09
updated: 2026-12-30
---

# Orbit in Obsidian 发布流程

[English](releases.md) | 简体中文

合入拉取请求不会自动发布 Orbit。给内部测试人员提供安装包，按[本地打包规则](#本地打包规则)构建并验证即可。正式发布前，先核对发布提交，再验证标签和安装包。草稿经审阅后，由维护者确认发布。

## 分支与标签

| 版本 | 标签 | 标签必须指向的提交 |
| --- | --- | --- |
| 开发预发布版 | `orbit-v0.1.<N>-dev.<M>` | 沿 `origin/next` 的第一父提交向前追溯能找到的提交 |
| 正式版 | `orbit-v0.1.<N>` | 沿 `origin/main` 的第一父提交向前追溯能找到的合并提交，且恰有两个父提交 |

功能和修复的拉取请求合入 `next`。只有正式版的发布拉取请求才合入 `main`。要保留合并提交；正式版不能用压缩合并、变基或快进合并。已经发布的标签不能移动、删除或重建。

## 版本策略

`Obsidian/orbit/manifest.json` 记录插件 ID `orbit`、显示名称、版本号及最低 Obsidian 版本（`1.15.0`）。[版本校验程序](../Obsidian/orbit/scripts/release.ts)只接受：

- `0.1.<N>`，其中 `N` 为 `0` 或正整数，例如 `0.1.0`；
- `0.1.<N>-dev.<M>`，其中 `M` 是从 `1` 开始的正整数，例如 `0.1.0-dev.24`。

`0.2.0`、`0.1.0-rc.1`、`0.1.0-beta.1` 和 `0.1.0-dev.0` 都不能通过检查。常规正式版只把最后一段数字加 `1`。提高第一段或第二段数字前，要由 `@yhyfhgs` 在发布拉取请求中书面批准具体版本号，并更新 `orbitVersion`。

[发布规则](../scripts/release-policy.mjs)要求新版本高于所有已合入的 `orbit-v*` 标签，也高于基准标签 `orbit-collab-v0.1.0-dev.23`。修订号相同时，正式版高于所有带 `-dev.<M>` 后缀的版本。

发布到 npm 或 Obsidian 社区插件目录需要维护者另行批准。只有直接分发的构建（`--distribution=direct`）可以使用 `--usage`。申请上架前，请核对[名称、使用数据及其他公开发布要求](../GOVERNANCE.zh-CN.md#公开前发布门槛)。

## 更新日志

[CHANGELOG.md](../CHANGELOG.md) 与 [CHANGELOG.zh-CN.md](../CHANGELOG.zh-CN.md) 同步更新，遵循 Keep a Changelog 规范，最新版本在前。

- 下一批修改首次合入 `next` 时，在最新版本上方添加 `## Unreleased`。从用户角度说明每项可见修改，只记一次，按新增、变更、修复、移除或已知限制分组。早期版本只放链接，不重复抄录。
- 提交发布拉取请求时，只把本次发布的条目移到 `## [<version>] — <YYYY-MM-DD>` 下。保留版本号两侧的方括号，两份文件日期相同、正文非空。`orbitHeading` 也接受用连字符替代破折号。
- 把发布说明写入 `docs/release-notes/<version>.md` 和 `docs/release-notes/<version>.zh-CN.md`。示例见 [0.1.0-dev.24 发布说明](release-notes/0.1.0-dev.24.zh-CN.md)。

2026-12-30 核对时，两份文件的首个版本标题都是 `## [0.1.0-dev.24] — 2026-12-30`，没有 Unreleased 小节，当时也没有 `orbit-v*` 标签。更新日志里写了日期，不能据此认定版本已经发布。

## 发布检查

打标签前，在选定的发布提交上，按[验证命令表](contributing-checks.zh-CN.md#验证命令)依次运行从 `npm run typecheck` 到 `npm run check:notices` 的静态检查。再在 Git 仓库根目录运行：

```sh
npm run --silent check:public -- --json
node Obsidian/orbit/scripts/docs.ts --check --release
node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs scripts/release-policy.test.mjs
git diff --check
```

保存第一条命令输出的 JSON。该命令默认核对改编文件台账 `docs/provenance.md`，同时检查禁用引用、锁文件中的许可证、社区包和直接分发包，以及本地分支规则集。它不会启用远程保护。

`--release` 还会检查生成的参考页是否与声明一致。若不一致，运行 `npm run docs:reference` 和 `npm run docs`。打包依赖或 `package-lock.json` 有变化时，运行 `npm run notices` 更新 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` 和根目录下的 `THIRD_PARTY_NOTICES.md` 双语文件。提交修正后，重新验证新提交。

在发布拉取请求中写明实际运行的命令、结果、台账核查结论、[受保护修改的批准记录](../GOVERNANCE.zh-CN.md#受保护与高风险的修改)，并列出未验证的平台。每项真机测试都要注明所用的安装包。必需的托管持续集成和跨平台检查须在这一提交上实际运行并通过。跳过不算通过。

## 本地打包规则

按清单中的版本号填写标签名。本地试包只需要标签名，安装包检查不会核验 Git 历史。请在所有 Git 工作树之外新建临时目录。输出目录必须为空或尚不存在。打包程序以独占方式创建文件，不覆盖已有文件。

```sh
TAG="orbit-v0.1.0-dev.24"
VERSION="${TAG#orbit-v}"
BUILD_DIR="$(mktemp -d)"
RELEASE_DIR="$(mktemp -d)/out"
npm run build -- --out "$BUILD_DIR" &&
node Obsidian/installer/package-release.mjs --edition orbit --label "$VERSION" --from "$BUILD_DIR" --out "$RELEASE_DIR" &&
node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"
```

默认构建不含使用数据发送模块。把安装包交给测试人员前，先检查 `$RELEASE_DIR` 中的文件。用完后清理临时目录。

### 安装包检查的内容

所有平台都要通过[发布包校验程序](../scripts/release-draft.mjs)的检查。目录中只能有下列非空普通文件，不能有符号链接，也不能缺少或多出文件。

| 内容 | 文件 |
| --- | --- |
| 插件及压缩包 | `main.js`、`manifest.json`、`styles.css`、`orbit-<version>.zip` |
| 启动脚本 | `install.sh`、`install.ps1`、`Install-Orbit.command`、`Install-Orbit.cmd` |
| 离线安装包与声明 | `orbit-installer.zip`、`THIRD_PARTY_NOTICES.txt` |
| 元数据与校验清单 | `release.json`、`SHA256SUMS` |

- 除校验清单自身外，每个文件占一行，依次为 64 位小写十六进制 SHA-256 值、两个空格、不带路径的文件名。文件名和校验值必须与目录中的文件完全一致。
- 描述文件必须严格符合格式版本 `1`：插件 ID、名称、版本号、标签、清单中的 `minAppVersion`、由版本后缀决定的 `prerelease`、压缩包文件名，以及所列插件文件和资源的 `size` 与 `sha256`。多出字段也会失败。
- 两个压缩包都会在内存中重建，再逐字节比对。插件压缩包包含三个构建文件。离线安装包包含插件压缩包、离线启动脚本、第三方声明、描述文件和校验清单。Windows 启动脚本调用 PowerShell，macOS 启动脚本调用 shell 脚本。命令脚本和 shell 脚本保留 Unix 执行权限。

## 手动发布步骤

### 推送前验证标签

在干净的工作树中检出已审阅的提交。将 `COMMIT` 设为该提交完整的 40 位 SHA，将 `TAG` 设为已批准的标签名。获取远程分支和标签，确认检出的提交无误，再在本地创建附注标签。

```sh
git fetch origin --tags &&
test "$(git rev-parse HEAD)" = "$COMMIT" &&
git tag -a "$TAG" "$COMMIT" -m "Orbit in Obsidian ${TAG#orbit-v}" &&
node scripts/release-draft.mjs source "$TAG"
```

任一命令失败就停下。源码检查比对标签和 `HEAD`，核对分支和父提交、清单中的 ID、名称和版本号，并检查版本顺序和两份更新日志中的日期与正文。旧版 `suite.json` 清单须与上一个基准标签中的一致。

### GitHub 发布草稿工作流

在私有 Git 仓库中，[工作流](../.github/workflows/draft-release.yml)会在安装包验证成功后主动报错。先看失败的是哪一步，再判断是否打包出错。工作流在 `Require GitHub artifact attestations` 步骤以状态码 `1` 退出，不上传文件，也不生成草稿。内部测试请在本地打包。不要将未经验证的安装包附在公开的发布页上。

公开发布时，确认默认分支（`main`）和目标标签所指的提交都包含工作流文件。工作流仅接受 `Orbit-Labs-AI/Orbit-in-Obsidian` 中手动触发的 `workflow_dispatch`，且 `GITHUB_REF_NAME` 必须是标签名。工作流不创建标签。获得批准后，只推送已经验证的标签，再启动工作流：

```sh
git push origin "refs/tags/$TAG" &&
gh workflow run draft-release.yml --ref "$TAG"
```

只读的 `build` 任务在 `ubuntu-latest` 上使用 Node.js 26：

1. 安装依赖前验证标签和源码。
2. 运行 `npm ci --ignore-scripts --no-audit --no-fund`，然后检查公开发布条件、许可声明、类型、导入边界、注册表、代码质量和构建产物。
3. 在临时目录中构建，用 `package-release.mjs --edition orbit` 打包，核对文件。Git 仓库公开时，上传构建产物。

`draft` 任务拥有 `contents: write`、`id-token: write` 和 `attestations: write` 权限，依次执行以下步骤：

1. 以 `digest-mismatch: error` 下载构建产物，检查标签是否仍指向 `$GITHUB_SHA`。
2. 对 `release/*` 运行 `actions/attest`，不写入存储记录，然后再次检查标签。
3. 运行 `gh release create`，传入 `--draft`、`--verify-tag` 和 `--latest=false`。标签含 `-dev.` 时再加 `--prerelease`。草稿标题是标签名，双语正文只是占位文字。

### 发布已审阅的草稿

1. 检查已验证的构建产物。交给测试人员之前，用同次发布的 `SHA256SUMS` 逐一核对文件，包括 `orbit-installer.zip`。有公开构建证明时，用 `gh attestation verify` 对照 `Orbit-Labs-AI/Orbit-in-Obsidian` 验证。
2. 附上清单中的所有文件和校验清单本身。用审阅过的完整英文发布说明替换占位文字，下方附完整简体中文。开发版标为预发布，不得标为最新正式版。获得批准后再发布。
3. 正式版发布后，将 `main` 合并回 `next`。发布有误时，经维护者批准后撤回或标明问题，再用更高版本号重新发布。保留原标签不动。

## 旧版本

在 `0.1.0-dev.24` 之前，Orbit 沿两个分支分别发布。保留这两个分支、插件目录及更新日志，用于读取旧记录、查阅历史和验证旧版发布规则。`AGENTS.md` 等共享文件可随旧版发布一起修改，但只改治理文件不能触发发布。

- `orbit-collab` 分支上的[团队套件](../Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)最后一次发布是 2026-12-23 的 GitHub 预发布版 `orbit-collab-v0.1.0-dev.23`。10 个插件为 `orbit-identity`、`orbit-board`、`orbit-decisions`、`orbit-comments`、`orbit-notify`、`orbit-sync`、`orbit-projects`、`orbit-tweet-card`、`orbit-split-explorer` 和 `orbit-diagrams`。更早的 `Orbit-Labs-AI/Orbit-Tools` 历史保存在 `docs/archive/repository-history.md`。
- `orbit-personal` 分支上的个人版最后一次发布是 2026-12-23 的 `orbit-personal-v0.0.12`。8 个插件为 `orbit-personal`、`orbit-board`、`orbit-notify`、`orbit-split-explorer`、`orbit-diagrams`、`orbit-pdf`、`orbit-projects` 和 `orbit-tweet-card`。本地 `Obsidian/orbit-personal/CHANGELOG.md` 只记录到 `0.0.8`；`0.0.12` 见[该分支的更新日志](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md)。
- 实验标签 `orbit-team-v0.2.0-dev.1`（2026-12-13）仅保留作历史记录，不作为 `orbit-v` 发布的版本基准。

### orbit-collab 的版本号

`Obsidian/orbit-collab-core/suite.json` 记录团队套件版本。各插件在 `package.json` 和 `manifest.json` 中记录各自的版本，`orbit-identity` 还记录套件版本和构建日期。这些版本号不再更新。

### 更新当天

旧套件依靠发布记录和可信构建清单协调更新。使用现行 Orbit 时，先核对校验值，再按[更新与迁移](update.zh-CN.md)操作。涉及格式升级时，按[团队更新清单](maintainers.zh-CN.md#更新与版本协同)安排在同一天完成。
