---
added: 2026-10-09
updated: 2026-12-29
---

# Orbit in Obsidian 发布流程

[English](releases.md) | 简体中文

本页说明 Orbit in Obsidian 的版本号规则、发布检查、草稿构建与手动发布流程，适用于 `Obsidian/orbit/` 下的单一统一插件。

## 分支与标签

| 分支 | 用途 | 标签格式 |
| --- | --- | --- |
| `next` | 统一 `orbit` 插件的集成分支 | 位于第一父提交历史上的 `orbit-v<version>` 预发布标签 |
| `main` | 仅存放已发布的稳定版本 | 位于双父合并提交上的 `orbit-v<version>` 标签 |

日常开发通过经审阅的拉取请求合入 `next`。稳定版本通过合并提交合入 `main`（禁止压缩或变基合并），发布后将 `main` 合并回 `next`。更新日志与发布说明须在同一个拉取请求中先写英文，再完整译成简体中文。

## 版本策略

插件清单（`Obsidian/orbit/manifest.json`）存放 Orbit in Obsidian 的唯一版本号。开发预览版在目标版本号后加 `-dev.<N>` 后缀；常规稳定发布仅将修订号加一。若要提升次版本号或主版本号，必须由维护者（`yhyfhgs`）在发布拉取请求上明确书面批准。

未经维护者另行批准，不得向 npm 或 Obsidian 社区插件目录发布。面向社区目录的构建必须关闭使用数据上报（不启用 `--usage`），并在 `Obsidian/orbit/src/kernel/brand.ts` 中修改显示名称，以符合社区目录政策。

## 更新日志

统一插件的所有重要改动均记录在仓库根目录的 [CHANGELOG.md](../CHANGELOG.md) 与 [CHANGELOG.zh-CN.md](../CHANGELOG.zh-CN.md) 中，按时间倒序排列，遵循 Keep a Changelog 格式：

- `## [Unreleased]` 收集已合入 `next` 但尚未打标签发布的内容。
- 每个版本小节使用 `## [<version>] — <YYYY-MM-DD>`（未打标签前写“准备中”），按新增、变更、修复、移除和已知限制分组。
- 每条改动从使用者角度写一句平实完整的话。早期各独立插件的历史日志通过“早期版本线”链接保留，不重复抄录。
- 面向用户的版本说明存放在 `docs/release-notes/<version>.md` 与 `docs/release-notes/<version>.zh-CN.md`。

## 发布检查

打标签前，在仓库根目录针对待发布提交运行以下检查：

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
node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs
```

确认 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`、`THIRD_PARTY_NOTICES.md` 与 `THIRD_PARTY_NOTICES.zh-CN.md` 均为最新（修改打包依赖或 `package-lock.json` 后运行 `npm run notices`）。同时确认发布说明中列出的真机验证与风险复审已实际完成；不得把未验证的平台或仅用替身完成的测试写成已通过。

## 统一插件的发布草稿

手动工作流 [.github/workflows/draft-release.yml](../.github/workflows/draft-release.yml) 仅在维护者针对已有 `orbit-v<version>` 标签手动触发时运行；它不会在合并时自动执行，也不会创建或移动标签。默认分支和目标标签提交上都必须包含该工作流文件。

本地构建会检查插件 ID、名称和版本号格式。打包前，`scripts/release-draft.mjs` 还会核验 `Obsidian/orbit/manifest.json` 与标签一致、版本号高于当前提交历史中最新的 Orbit 发布版本（首次发布统一插件前以团队版最后一个开发版本为基准，同一版本的正式版高于所有开发版）、两个旧版套件清单未改动，以及根目录的 `CHANGELOG.md` 与 `CHANGELOG.zh-CN.md` 均包含相同日期且非空的 `## [<version>] — <YYYY-MM-DD>` 段落（拒绝“准备中”）。在本地用 `node scripts/release-draft.mjs source "$TAG"` 和 `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"` 预先执行相同的保护检查。

推送核验后的标签后，执行：

```sh
gh workflow run draft-release.yml --ref "$TAG"
```

只读构建任务会核对标签提交、在不执行安装脚本的前提下按锁文件安装依赖、运行类型、边界和体积预算检查，将 `Obsidian/orbit/` 构建到工作区外的临时目录，调用 `Obsidian/installer/package-release.mjs` 打包，再用 `scripts/release-draft.mjs` 核对产物清单：

- `main.js`、`manifest.json`、`styles.css` 与 `orbit-<version>.zip`
- `install.sh`、`install.ps1`、`Install-Orbit.command` 与 `Install-Orbit.cmd`
- `orbit-installer.zip` 与 `THIRD_PARTY_NOTICES.txt`
- `release.json` 与 `SHA256SUMS`

可在本地运行 `node scripts/release-draft.mjs source "$TAG"` 和 `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"` 预览相同检查。

GitHub 构建证明（attestation）要求仓库公开，或私有仓库处于 Enterprise Cloud 计划。在当前免费私有仓库状态下，工作流完成验证后会正常停止，不生成草稿。仓库公开后，独立任务会再次核对标签指向同一提交，生成构建证明并创建发布草稿。

## 手动发布步骤

1. 确认目标提交的所有发布检查、双语文档与真机验证结果已记录。
2. 稳定发布须以合并提交（禁止压缩或变基）合入 `main`，并确认该提交恰好有两个父提交；开发预发布须选用 `next` 第一父提交历史上已核验的提交。
3. 在该精确提交上创建附注标签 `orbit-v<version>`，并仅推送该标签：

   ```sh
   TAG="orbit-v<version>"
   TITLE="Orbit in Obsidian <version>"
   git tag -a "$TAG" "$COMMIT" -m "$TITLE"
   git push origin "refs/tags/$TAG"
   ```

4. 仓库公开时针对 `$TAG` 触发 `draft-release.yml`，或在本地用 `Obsidian/installer/package-release.mjs` 打包，逐个检查文件并核对 `SHA256SUMS`（有构建证明时运行 `gh attestation verify main.js --repo Orbit-Labs-AI/Orbit-in-Obsidian`）。
5. 使用 `docs/release-notes/<version>.md` 与 `docs/release-notes/<version>.zh-CN.md` 的双语内容发布 GitHub Release；带 `-dev.<N>` 的构建标记为预发布。
6. 禁止移动、删除或重建已发布的标签。

## 旧版本

在 `0.1.0-dev.24` 之前，Orbit 分为 `orbit-collab` 与 `orbit-personal` 两条独立插件线。相关文件保留作历史参考，并由旧版发布策略检查（`scripts/release-policy.mjs` 与 `node --test scripts/release-policy.test.mjs`）覆盖。

- 早期团队套件（`orbit-collab`，10 个插件）：使用 `orbit-collab-v` 标签前缀，发布至 `0.1.0-dev.23`（2026-12-23）。历史日志见 [Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md](../Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)。从 `Orbit-Labs-AI/Orbit-Tools` 迁入的历史记录归档于 `docs/archive` 下的 repository-history.md。
- 早期个人版（`orbit-personal`，8 个插件）：使用 `orbit-personal-v` 标签前缀，发布至 `0.0.12`（2026-12-23）。当前分支保留的日志快照至 `0.0.8`：[Obsidian/orbit-personal/CHANGELOG.zh-CN.md](../Obsidian/orbit-personal/CHANGELOG.zh-CN.md)；`0.0.12` 保留在 `orbit-personal` 分支上。
- 早期 `0.2.0` 试验分支：标签 `orbit-team-v0.2.0-dev.1`（2026-12-13）仅作历史参考。

### orbit-collab 的版本号

保留给 `Obsidian/orbit-collab-core/` 与 `docs/archive/` 中历史链接的锚点。在 `0.1.0-dev.24` 之前，`Obsidian/orbit-collab-core/suite.json` 记录套件版本，10 个插件各自在 `package.json` 与 `manifest.json` 中维护版本号，`orbit-identity` 携带套件版本号与构建日期。当前开发不再使用独立的套件或子插件版本。

### 更新当天

保留给 `docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/maintainers.md` 中历史链接的锚点。早期 `orbit-collab` 套件通过发布记录与插件构建信任清单协调团队升级。统一 `orbit` 插件的切换步骤见 [docs/guide/earlier.zh-CN.md](guide/earlier.zh-CN.md)。
