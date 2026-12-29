---
added: 2026-12-29
updated: 2026-12-30
---

# 路线图

[English](ROADMAP.md) | 简体中文

本路线图说明从当前统一开发构建走向公开测试版与 1.0 尚需完成的工作。它规定先后顺序和验收条件，不承诺具体日期；所列能力和检查均可追溯到代码、测试或已记录的决策。GitHub 上的进展统一在 [开发里程碑](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) 跟踪。

贯穿各阶段有一条版本号约束：`Obsidian/orbit/scripts/release.ts` 中的 `orbitVersion` 目前只接受 `0.1.<N>` 和 `0.1.<N>-dev.<M>` 两种格式。下文的“公开测试版”和“1.0”指产品成熟度阶段；若要发布名为 `0.1.0-beta.1` 或 `1.0.0` 的标签，必须先经维护者批准，修改该校验函数与发布策略。

## 当前：统一版 dev.24 集成

`0.1.0-dev.24` 用一个插件 `orbit` 取代原来的 10 个团队套件插件和 8 个个人版插件，底座是一个精简内核。插件清单要求 Obsidian 版本不低于 `1.15.0`。当前 `src/modules/*/features.ts` 声明了 63 个功能目录，而 `src/modules/index.ts` 向运行时接入了 57 个模块契约。完成本阶段，就是要消除声明、接入和实测行为之间的差距：

1. 合入并核对各模块迁移。将仍在进行中的模块分支合入 `next`，核对 63 个功能目录与 `src/modules/index.ts` 接入的模块契约，并根据声明重新生成 `docs/reference/`。验收证据是在 `next` 上通过 `npm run check:registry`、`npm run check:docs` 和 `npm run check:boundaries`，而不是分支存在本身。
2. 证明接管过程不丢数据。关闭正在跟踪的迁移与并发缺陷：[#127](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/127)（损坏或乱序的旧记录导致条目隐藏或重开）、[#120](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/120)（另一台设备移动笔记时产生的编辑仍停留在旧路径）以及 [#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)（传输方式与备份相互独立）。在虚构数据的副本上预演从 10 插件 dev.23 套件和 8 插件个人版 0.0.12 布局的接管，逐项核对设置、草稿、评论、审阅记录、任务日期以及重命名笔记的链接。参见[更新与迁移](docs/update.zh-CN.md)。
3. 在两台机器上验证四种同步与备份组合。在两台具有独立身份、使用虚构仓库的真实机器上，验证纯本地、Obsidian Sync、Git 同步（`sync.git`），以及 Obsidian Sync 配合 Git 实时备份（`git.backup`）。私密路径不进入团队 Git，共享仓库中的私密内容只留在原设备上。参见[隐私说明](docs/privacy.zh-CN.md)。
4. 完成首次进入模块的交互式引导。合入 `zone12/interactive-onboarding` 分支的模块浮动引导引擎与 14 个界面目录，提供 system.module-guides 设置以及 system.start-module-guide 和 system.reset-module-guides 操作。验证浮动卡片不会遮挡弹窗，不会破坏现有检查弹窗数量的测试，并在中英文和窄屏下行为正确。
5. 在启用遥测打包前确定策略。消除代码现状（`telemetry.send` 默认 false、回环接收地址 `http://127.0.0.1:8411`、发布工作流不传 `--usage`）与负责人关于 `fhxgs.cc` 接收服务器决定之间的差距。根据负责人最终确认的策略统一修改 `host.offline-default` 文字、默认值和[隐私说明](docs/privacy.zh-CN.md)，并验证社区构建不含上报模块。
6. 产出并验证候选发布包。在 `next` 上选定提交，记录发布检查与受保护修改的确切提交审阅结果，按[发布流程](docs/releases.zh-CN.md)构建并核验 `orbit-installer.zip` 和 `SHA256SUMS`，并在[发布说明](docs/release-notes/0.1.0-dev.24.zh-CN.md#验证状态)中如实写明预发布状态。

只有当核对过校验值的安装包能在 macOS 和 Windows 上干净地装入虚构测试仓库，dev.23 与个人版旧记录在一次性副本上完成迁移且结果经核对，AlphainO 能在人授予模型发送同意后回答一次原地 `@` 提问，并且托管 CI 真实运行而非全部跳过时，第一阶段才算完成。

## 下一阶段：公开测试版

仓库转为公开、外部用户能够安全安装并按文档复现环境后，进入公开测试版。

1. 关闭全部公开发布门槛。完成[公开前发布门槛](GOVERNANCE.zh-CN.md#公开前发布门槛)下的全部事项：提交仓库内并通过严格检查的来源台账与已归档 MIT 授权；在发布提交上通过 `npm run check:public`；确定负责人认可的遥测策略与可达接收地址（仅限直接构建包含上报的情况）；确定符合社区目录要求的名称方案；应用远程分支规则集并确保 CI 真实运行且全绿；密钥与路径扫描干净；取得 `@yhyfhgs` 对仓库转为公开的书面批准。
2. macOS 与 Windows 桌面公开测试，如实公布 Linux 证据。在干净的 macOS 和 Windows 机器以及托管 Windows 工作流上验证发布包。在[支持页面](SUPPORT.zh-CN.md#平台支持状态)公布确切的实测矩阵，写清 Linux 跑过哪些检查、没跑哪些，不要把存在某个平台的启动脚本当作平台验证证明。
3. 移动端公开测试范围。按负责人的实机检查清单在 iPhone 和 iPad 实体设备上验证行为，明确写出哪些功能在本地运行、哪些通过 Obsidian Sync 运行、哪些交给电脑完成。除非真实设备证据改变结论，向量语义搜索、本地模型服务、Git 子进程和多笔记合并 PDF 在测试期仍限定在桌面端。在负责人恢复之前，Android 保持暂停。
4. 扩展模型配置档案与登录方式。目前 AlphainO 的直接账号使用 API 密钥（`auth.accounts` 只接受 `api-key`）或自建模型服务；Pi 订阅在电脑上用于外部 `@Pi` 配置档案。只在服务商条款允许的前提下评估更多 Pi Durable 档案与登录集成，并坚持账号选择与模型发送同意仅由本人按档案决定。
5. 跨设备 Agent 请求与团队对话的稳定性。把双机验证扩展到离线投递、休眠唤醒、设备撤销、跨机器多 Agent 协作，以及不把私密上下文事后补发进团队共享对话的场景。跟踪 [#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43)（按正确身份与上下文呼叫 Agent）和 [#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)（在设备之间投递 Agent 请求）直到验证关闭。
6. 以实测数据报告性能与资源占用。在指定硬件上与团队版 `0.1.0-dev.23` 对比测量冷启动、空闲 CPU、内存占用和包体大小，公布实测比值与预算（#31）。“更快、更轻”的目标是方向，发布说明中只写实测数字。
7. 社区目录准备就绪。准备好不含遥测代码、使用获批目录展示名称的上架构建，并按照 [GOVERNANCE.md](GOVERNANCE.zh-CN.md) 和 [SUPPORT.md](SUPPORT.zh-CN.md) 运行公开的议题与拉取请求分诊。

## 更后阶段：1.0

1.0 意味着本地与团队数据格式以及面向 Agent 的公开接口开始承担稳定性承诺。

1. 稳定的数据与迁移契约。冻结 `Orbit-Ob/` 中有文档记录的记录结构，写明升级与降级行为，并公布哪些历史版本支持自动迁移、哪些需要中间版本过渡的书面策略。
2. 核心工作流完整且无试验性缺口。关闭任务、看板与因果依赖图、原文评论与锚点、仅限人做的审阅与决策、富文本与交互块、示意图、引用、卡片以及 PDF、Word、Markdown 导出中剩余的高风险问题；解决 [#41](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/41)（各尺寸视图与弹窗几何检查）跟踪的窄屏与尺寸缺陷。
3. 实体设备上验证平台矩阵。用正式发布包验证 macOS 和 Windows；在负责人本人的 iPhone 和 iPad 上按十步验收清单完成实测记录；按功能逐项写明移动端限制。
4. 稳定的外部 Agent 接口。让面向 MCP 的三个工具（`help`、`read` 和 `change`）、桌面端命令行入口 `obsidian orbit:request` 以及 `Obsidian/orbit/skills/` 下的双语技能形成版本化承诺，并写明弃用规则与权限错误码。
5. 经批准的版本号修改。只有在取得 `@yhyfhgs` 明确的版本号书面批准后，才同步修改 `orbitVersion`、发布策略测试与文档，使其允许目标 1.0 版本字符串（例如 `1.0.0`）。在 `main` 的合并提交上打正式标签，并发布双语文档。

## 不在计划中

- 继续分别维护团队版与个人版安装包、单插件安装器，或在同一仓库中同时运行两套写入者。
- 支持低于 `1.15.0` 的 Obsidian，或自动迁移最早的旧存储文件（如 `Orbit/store-v1.json` 和 `.orbit-personal-v1`）；预检会拒绝这些格式，要求先备份并走人工或中间步骤。
- 在负责人暂停决定仍然有效期间，开展 Android 主动开发或模拟器测试。
- 让 Agent 代替人投最终审阅结论、授予模型发送同意或确认批量删除。
- 照搬已终止的 `0.2.0` 实验分支架构；旧文档与代码仅作迁移和行为参照。
