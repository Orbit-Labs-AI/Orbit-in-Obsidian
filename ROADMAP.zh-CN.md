---
added: 2026-12-29
updated: 2026-12-29
---

# 路线图

[English](ROADMAP.md) | 简体中文

本路线图按面向使用者的结果列出计划，不承诺未经确认的发布日期。具体进度见 GitHub 里程碑 [0.1.0-dev.24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)。

截至 2026-12-29（提交 `a512d0133`）的模块覆盖统计：65 个模块中，36 个已在真实 Obsidian 走查，11 个已进入安装包，16 个已在分支完成构建，0 个仅停留在设计阶段，2 个尚未开始；1,270 项旧功能中，包内已声明 752 项，测试覆盖 692 项，走查实测 300 项，已确认移除 35 项，待完成 483 项。

## 当前

- 用单一插件覆盖个人仓库与团队仓库，并补齐旧版任务、评论与设置的迁移能力（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 团队空间要求使用 Git，个人仓库支持 Obsidian Sync、可选 Git 同步与实时备份、两者并用或完全不同步（[#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)）。
- 将全部功能迁为统一内核上的可插拔模块，并维护完整的功能与术语登记表（[#26](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/26)、[#27](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/27)、[#28](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/28)、[#29](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/29)）。
- 完成统一设置分页、共享组件库、富文本输入框、看板视图、依赖图以及多尺寸界面核查（[#33](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/33)、[#34](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/34)、[#35](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/35)、[#36](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/36)、[#40](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/40)、[#41](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/41)）。
- 使用真实模型服务商接口实测 AlphainO，在下一个预览包发布前核验已合入 `next` 的私密提示词修复（`dcbbe5a208`），并清查修复高优先级问题（[#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)、[#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)）。
- 完成对外文档、协作规范、CI 检查与公开发布准备（[#39](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/39)、[#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)）。

## 下一步

- 优先完成 Windows 电脑端验证，随后开展 iPhone 与 iPad 真机测试（[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 将 Markdown 导出接入 PDF 与 Word 导出弹窗，把分栏文件列表、链接卡片、笔记属性和写作检查规则并入安装包，并在真实 Obsidian 中走查笔记历史（[#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)、[#32](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/32)）。
- 补齐其余日历与统计视图、消息板以及动态记录（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)、[#40](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/40)）。
- 完成 AlphainO 对话页走查，通过 Pi Durable 及受支持的 Pi 模型与登录集成支持每位成员配置多个本地订阅与 API 账号（密钥与凭据始终保存在仓库、提示词、日志与同步之外），并将全库检索、嵌入内容块以及可供 Agent 调用的模块工具并入安装包（[#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)、[#39](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/39)、[#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)、[#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43)）。
- 验证共享团队对话中每位成员各自的本地 Agent（按成员去重，且不追溯公开已有私密对话或附件）、跨设备的消息板与 Git Agent 唤醒、多维度记忆以及日志与状态视图（[#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)、[#45](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/45)）。
- 启用仅统计使用情况、不含任何笔记内容的可关闭数据上报服务，并保持社区目录构建完全不含该代码（[#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)）。
- 扩展可拆分、按影响面选择的测试体系，并对比旧版本如实测量启动速度、内存和空闲开销（[#30](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/30)、[#31](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/31)）。

## 后续

- 设计稿审阅通过后，逐步实现新规划的工作区模块（[#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)）。
- 按 Obsidian 社区插件目录政策调整显示名称（目录政策禁止上架插件名称包含“Obsidian”）并验证无遥测社区构建后，准备提交上架申请（[#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)、[#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)）。
- 在核心模块迁移稳定后，支持引用、笔记模板、本地语义检索（默认采用首次使用时下载的 EmbeddingGemma 2，遵守其许可、完整性与磁盘上限，并可选远程向量嵌入与 Jev 级评分）与更丰富的嵌入块（[#36](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/36)、[#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)）。

## 暂不计划

- 继续维护相互独立的团队版与个人版插件包，或单独的子插件安装脚本（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 支持 Obsidian `1.14` 及更早版本，或自动迁移不受支持的 `0.0.1` 旧存储格式（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 现阶段推进 Android 开发与验证；先保 macOS 与 Windows 电脑端，再跟进 iPhone 与 iPad（[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 允许 Agent 代人作出最终审阅结论或不可逆决定（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 沿用归档的 `0.2.0` 试验分支架构（[#48](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/48)）。
