---
added: 2026-12-29
updated: 2026-12-29
---

# 路线图

[English](ROADMAP.md) | 简体中文

本路线图只列出 Orbit in Obsidian 尚未完成的计划，不承诺未经确认的发布日期。具体进度见 GitHub 里程碑 [0.1.0-dev.24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)。

## 当前

- 在建议用户升级前，核对导入后是否保留了讨论、设置和指向改名笔记的链接（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)、[#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)、[#32](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/32)、[#40](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/40)）。
- 核实谁能管理团队仓库和修改规则，共享仓库时如何处理私人路径，以及移除记录后还留下哪些副本（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)、[#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)、[#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)）。
- 在 Windows 与 Linux 电脑端验证统一插件，完成 macOS 与双设备走查（AlphainO 真实云端服务商测试、共享团队对话、跨设备 Agent 唤醒、笔记历史及旧版迁移），并修复其余高优先级缺陷（[#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)、[#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)、[#45](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/45)、[#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)、[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 对比 `0.1.0-dev.23` 实测启动速度、内存和空闲开销，并完成公开发布前核查（[#30](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/30)、[#31](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/31)、[#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)）。

## 下一步

- 完成 iPhone 与 iPad 真机测试（[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 在服务商允许的范围内评估 AlphainO 订阅登录，和已有的 Pi 订阅账号分开处理（[#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)、[#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)）。
- 测试更多使用 Agent 工具和多个 Agent 协作的场景（[#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)、[#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43)、[#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)）。
- 核对直发版是否只在展示说明并征得同意后统计使用数据，以及社区版是否完全不含发送模块（[#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)）。

## 后续

- 设计稿审阅通过后，逐步实现新规划的工作区模块（[#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)）。
- 按 Obsidian 社区插件目录政策调整显示名称（目录政策禁止上架插件名称包含“Obsidian”）并验证无遥测社区构建后，准备提交上架申请（[#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)、[#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)）。

## 暂不计划

- 继续维护相互独立的团队版与个人版插件包，或单独的子插件安装脚本（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 支持 Obsidian `1.14` 及更早版本，或自动迁移不受支持的 `0.0.1` 旧存储格式（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 现阶段推进 Android 开发与验证；先保 macOS、Windows 与 Linux 电脑端，再跟进 iPhone 与 iPad（[#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)）。
- 允许 Agent 代人作出最终审阅结论或不可逆决定（[#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)）。
- 沿用归档的 `0.2.0` 试验分支架构（[#48](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/48)）。
