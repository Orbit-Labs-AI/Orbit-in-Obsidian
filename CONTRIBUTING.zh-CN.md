# 参与 Orbit in Obsidian 的开发

[English](CONTRIBUTING.md) | 简体中文

感谢你帮助改进 Orbit in Obsidian。每次改动只做一件事，保留已有的历史，并让每个包都有清楚的安装说明和能运行的测试。AI 编程 Agent 还要遵守 [AGENTS.zh-CN.md](AGENTS.zh-CN.md)。

## 报告问题

在 GitHub 上新建议题，用[问题报告](.github/ISSUE_TEMPLATE/bug_report.md)或[功能建议](.github/ISSUE_TEMPLATE/feature_request.md)的表单，英文或中文都可以。问题报告要写明：你期望什么、实际发生了什么、怎样重现；用的是哪个版本、版本号是多少（在 Obsidian 的“设置 → 第三方插件”里能看到每个插件的版本号）；操作系统和 Obsidian 的版本。不要粘贴凭据、私人知识库的笔记内容或个人配置，改用文字描述，或者先遮掉。

## 开发环境

需要 Node.js 22.19 或更高版本。没有要安装的 npm 依赖，测试也不需要网络。在 `orbit-collab` 分支上，从仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
git diff --check
```

在 `orbit-personal` 分支上：

```sh
cd Obsidian/orbit-personal
npm run check
npm test
```

插件在 Obsidian 里的表现，只在隔离的端到端测试环境里检查：它自己启动 Obsidian，用虚构的知识库（[测试指南](Obsidian/orbit-collab-core/docs/testing.md)，英文）；绝不在共享或个人的知识库里检查。[开发约定](Obsidian/orbit-collab-core/docs/development.md)（英文）说明各台设备先后更新时怎样保持兼容、哪些规则由测试把关，以及各项上限。

## 语言与文档规则

英文是源语言：标识符、文件名、分支名、提交说明、拉取请求标题和项目元数据只用英文。界面有两种语言，默认中文。

仓库里其他给人读的内容都有英文和简体中文两份，内容相同：

| 内容 | 英文 | 中文 |
| --- | --- | --- |
| 文档和 README | `<name>.md` | 旁边的 `<name>.zh-CN.md` |
| 成员指南 | `docs/human/en-US/` | `docs/human/zh-CN/` 下的同一路径 |
| 更新日志 | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| 拉取请求、发布说明和 `.github/` 里的模板 | 在前 | 在后，写在同一篇里 |

- 先写完英文，再全部译成简体中文：标题、列表项、表格行、数字、链接和代码块都相同，顺序也相同。摘要不算翻译。
- 两种语言在同一次提交里修改。拉取请求缺少中文，或者中文内容不全，就还不能审阅。
- 中文里的命令、设置和按钮，用中文界面上的叫法（`Obsidian/orbit-core/locales/`）。代码、路径和文件名保持原样。
- 标题下面紧跟另一种语言的链接。中文页链接到其他页面的中文版；没有中文版时，在链接后注明“（英文）”。
- 一件事只写在一处。页面只写现在成立的内容，其他页面链接过去。什么时候改了什么，写在更新日志里。
- `docs/archive/` 存放已经不成立的文档。这些文档不翻译、不更新，其他页面也不以它们为依据。
- 页面描述的行为、命令、默认值、要求、设置或限制有改动时，在同一次改动里更新页面（[文档维护规则](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/documentation-maintenance.md)，英文）。

作为回归测试或匹配数据的中文文本是有意保留的，必须逐字节保持不变。

## 设计与迭代准则

### 设计

- 核心只有一份，插件保持轻薄：共用的行为只写一次，放在 `Obsidian/orbit-core`（两个版本共用）或 `Obsidian/orbit-collab-core`（团队协作版）。插件注册自己的视图，绘制自己的界面，保存自己的记录。另一个版本需要的文件用同步脚本带过去，绝不手工复制。
- 事实只有一个来源：名称、措辞、默认值和上限都只定义一次；凡是生成的副本，都有检查拿它和来源比对。
- 各台设备之间保持兼容：成员更新的时间有先有后。每个构建版本都能读取上一个版本的记录，旧版本会忽略新格式而不报错；同一成员的几台设备都要写的内容，每台设备各写一个文件。例外要由维护者决定，并在更新日志的“重大更新”里最先说明。
- 拿不准就不放行：插件无法安全地完成工作时，停下来并说明原因，不悄悄换成别的做法。
- 没有隐藏的代价：没有明确的需要，不增加运行时依赖；测试使用本地样本，绝不调用付费模型。

### 迭代与发布

- `orbit-collab` 和 `orbit-personal` 是两个长期开发分支。从要修改的开发线建立主题分支，经常提交完整的改进，再合回这条开发线；合并后删除主题分支。
- 凡是改动行为、命令、配置或文档的拉取请求，都要在所属版本更新日志的 `## Unreleased` 下加上自己的条目，只记录一次，中英文都写（[更新日志的结构](docs/releases.zh-CN.md#更新日志)）。
- 只有测试过的版本发布拉取请求才能进入 `main`，每次只发布一个版本。版本号、维护者对里程碑的批准、检查、标签和发布说明，见[发布流程](docs/releases.zh-CN.md)。

## 提交之前

- 每次改动只做一件事；不改写已有的提交，不丢弃别人的本地改动。
- 用英文写清楚提交说明，提到贡献者时用 GitHub 账号。
- 拉取请求先写英文，再在下面给出完整的中文翻译，格式见模板。受影响的页面和更新日志在同一次提交里更新两种语言。
- 检查差异里有没有密钥、个人数据和临时文件。
- 运行适用的检查，如实报告结果，包括跳过的和没有验证的行为。

[拉取请求模板](.github/pull_request_template.md)里有同样的清单。

## 许可证

贡献的内容按仓库的 [MIT 许可证](LICENSE)提供。保留版权和许可声明，不要加入你无权按这些条款分发的内容。
