---
added: 2026-12-29
updated: 2026-12-29
---

# 路线图

[English](ROADMAP.md) | 简体中文

本路线图只列出 Orbit in Obsidian 尚未完成的计划，不承诺未经确认的发布日期。具体进度见 GitHub 里程碑 [0.1.0-dev.24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)。

## 当前

- 将其余已实现、正等待并入安装包的功能落地：分栏文件列表、链接卡片、笔记属性、导出窗口中的 Markdown 导出、完整的日历与统计页面、动态记录、内置使用指南阅读器，以及清理与诊断工具（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)、[#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)、[#32](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/32)、[#40](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/40)）。
- 补齐剩余的协作与安全接线：团队笔记归档/删除/恢复的路径规则、跨传输通道的受保护与锁定笔记编辑器只读限制、弹窗内自动切换旧插件、未明确指定私有目录的团队防护加固，以及编辑已发评论、评论回应、页边评论与选区原文并排对比（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)、[#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)、[#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)）。
- 在 Windows 与 Linux 电脑端验证统一插件，完成 macOS 与双设备走查（AlphainO 真实云端服务商测试、共享团队对话、跨设备 Agent 唤醒、笔记历史及旧版迁移），并修复其余高优先级缺陷（[#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)、[#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)、[#45](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/45)、[#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)、[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 对比 `0.1.0-dev.23` 实测启动速度、内存和空闲开销，并完成公开发布前核查（[#30](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/30)、[#31](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/31)、[#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)）。

## 下一步

- 完成 iPhone 与 iPad 真机测试（[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 在现有远程向量嵌入与重排之外，新增默认采用 EmbeddingGemma 2 的本机离线语义搜索（首次使用时下载，遵守其许可、完整性与磁盘上限）（[#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)）。
- 在服务商登记与政策允许后，通过 Pi Durable 及受支持的 Pi 模型与登录集成支持每位成员配置多个本地订阅与 API 登录账号，所有密钥与凭据始终保存在仓库、提示词、日志与同步之外（[#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)、[#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)）。
- 新增自动工作流规则（`flow`），并扩展 Agent 工具与多 Agent 协作走查（[#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)、[#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43)、[#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)）。
- 面向直接下载的构建启用可关闭、不含任何笔记内容的使用情况上报服务，同时保持社区目录构建完全不含该代码（[#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)）。

## 后续

- 设计稿审阅通过后，逐步实现新规划的工作区模块（[#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)）。
- 按 Obsidian 社区插件目录政策调整显示名称（目录政策禁止上架插件名称包含“Obsidian”）并验证无遥测社区构建后，准备提交上架申请（[#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)、[#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)）。

## 暂不计划

- 继续维护相互独立的团队版与个人版插件包，或单独的子插件安装脚本（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 支持 Obsidian `1.14` 及更早版本，或自动迁移不受支持的 `0.0.1` 旧存储格式（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 现阶段推进 Android 开发与验证；先保 macOS、Windows 与 Linux 电脑端，再跟进 iPhone 与 iPad（[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 允许 Agent 代人作出最终审阅结论或不可逆决定（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 沿用归档的 `0.2.0` 试验分支架构（[#48](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/48)）。
