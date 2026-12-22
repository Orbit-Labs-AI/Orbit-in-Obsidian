# Orbit in Obsidian 仓库说明

[English](AGENTS.md) | 简体中文

本说明适用于整个仓库，也就是 Orbit in Obsidian 的两个版本：团队协作版（`orbit-collab`）和个人效率版（`orbit-personal`）。只改任务要求的内容；已有的提交和工作区里与任务无关的改动都要保留。几个会话可能共用一个检出目录，也可能切换它的分支：切换之前先提交或保存自己的工作，并且只提交自己的路径。

## 语言与文档

- 源码标识符、文件名、界面文字的键、提交说明、拉取请求标题和项目元数据用英文。界面文字以英文为键，配简体中文词条（`Obsidian/orbit-core/locales/`）；Orbit Split View、Diagrams 和 Orbit Cards 还在自己的代码旁成对保存两种文字。界面默认中文。
- `Obsidian/` 里的代码不写注释；规则写成测试标题、静态检查或运行时保护。
- 每个拉取请求、每条更新日志、每份发布说明和每份在用的文档，都先写英文，再完整译成简体中文：标题、条目、数字和链接都相同，在同一次提交里完成。文档成对存放：`<name>.md` 和 `<name>.zh-CN.md`；成员指南放在 `docs/human/en-US/` 和 `docs/human/zh-CN/` 下的同一路径；拉取请求和发布说明把中文写在英文下面（[模板](.github/pull_request_template.md)、[规则](CONTRIBUTING.zh-CN.md#语言与文档规则)）。仓库根目录和 `Obsidian/` 下的每个包都有这样一对 README。`docs/archive/` 不翻译，也不更新。
- 功能、行为、界面、命令、设置、插件 API 或 Agent 桥接有任何改动，都在同一轮里更新仓库文档（`docs/agent/`、`docs/human/en-US/`、`docs/human/zh-CN/`，以及受影响的包的 README）。先读 [docs/README.md](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/README.md)，并遵守 [documentation-maintenance.md](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/documentation-maintenance.md)（英文）。
- 必须保持原文的地方，保留非英文的测试样本、Unicode 匹配语法和用户数据。
- 修改文档或新增包之前，先读 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)。

## 分支、改动与发布

- 长期分支：`main`（只放已发布的版本）、`orbit-collab`（团队协作版：`Obsidian/orbit-core`、`Obsidian/orbit-collab-core` 和 10 个插件）和 `orbit-personal`（个人效率版，`Obsidian/orbit-personal`）。两条开发线通过 `scripts/sync-orbit-core.mjs` 共用同一份 `Obsidian/orbit-core/`；个人效率版有自己的存储和产品规则。长期分支只保留这几个，短期分支合并后就删除。
- 按[开发约定](Obsidian/orbit-collab-core/docs/development.md)（团队协作版，英文）和[个人效率版的开发指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/docs/development.md)（英文）开发：每一轮先找证据；并行工作之前先定契约；端到端测试在隔离环境里跑，绝不碰真实的知识库；然后安装，并写好中英文记录。
- 改动小而集中，经常提交，并写明要提交的路径；格式是 `<type>(<line>): <summary>`，末尾加上 `Assisted-by: <agent>:<model>`。已推送的提交不变基、不重置、不强制推送、不修补；合并提交要保留。
- 成员能看到的每项改动，在所属版本的更新日志里记录一次，写在 `## Unreleased` 下，写法见[更新日志的结构](docs/releases.zh-CN.md#更新日志)。
- 发布只升最后一位版本号，要改的清单文件见[发布流程](docs/releases.zh-CN.md)；维护者没有明确批准这个版本和这个版本号时，绝不升中间或第一位。运行 `node --test scripts/release-policy.test.mjs`，再用 `scripts/release-policy.mjs` 校验这次发布。这里没有 CI，所以把结果写进发布用的拉取请求。
- 发布用的拉取请求合并后，手工给它的合并提交打上标签 `orbit-collab-v<version>` 或 `orbit-personal-v<version>`，再发布 GitHub Release，附中英文说明。开发版可以发布为预发布版本，标签打在实际安装的那个提交上。标签绝不移动或重建。
- 插件 ID、文件夹名、包名和记录文件名保持不变，已安装的设备更新时不需要迁移。如果一个构建版本要等所有设备都更新后才能使用，它的更新日志要在“重大更新”里最先说明。

## 检查与安全

- 团队协作版：`node Obsidian/orbit-collab-core/build.mjs`、`node Obsidian/orbit-collab-core/build.mjs --check` 和 `node Obsidian/orbit-collab-core/test/run-suites.mjs`（这个版本的全部测试文件夹）。端到端场景只在隔离环境里运行（[测试指南](Obsidian/orbit-collab-core/docs/testing.md)，英文）。
- 个人效率版：`cd Obsidian/orbit-personal && npm run check && npm test`。先读[它的设计](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/docs/design.md)（英文）：只给一个人用，没有人员字段，没有 `@`，只有一个存储文件夹。两个版本都需要的修复，两边都要做，各在自己的分支上。
- 绝不在共享或个人的知识库里测试，绝不对真实的知识库打开 `obsidian://` 链接；任务没有要求时，绝不往知识库里安装。
- 如实报告结果，也写明跳过的和没有验证的检查（例如 Windows）。提交前运行 `git diff --check`。
- 不提交凭据、个人配置、提示词或回答的历史、会话日志或测试产物。保留 MIT 许可证和声明；包里的许可证和仓库元数据保持准确。
- GitHub 仓库：`Orbit-Labs-AI/Orbit-in-Obsidian`；检出目录的标准名称：`Orbit in Obsidian`（Orbit Labs 的本地文件夹名用空格，GitHub 上的名称保留连字符）。没有明确要求，不要改仓库的可见性。
