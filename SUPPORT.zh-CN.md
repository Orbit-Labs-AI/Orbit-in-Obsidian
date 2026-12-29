# 支持与求助

[English](SUPPORT.md) | 简体中文

本页帮助你找到合适的求助或反馈渠道，并说明 Orbit in Obsidian 当前的平台支持状态。提问与反馈均欢迎使用英文或简体中文。

## 选择渠道

| 你的需求 | 前往 |
| --- | --- |
| 了解安装与使用方式 | [文档索引](docs/README.zh-CN.md) 与 [开始使用 Orbit](docs/guide/start.zh-CN.md) |
| 报告可复现的缺陷 | [问题报告表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) |
| 提出功能建议或流程改进 | [功能建议表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=feature_request.yml) |
| 报告安全漏洞或数据泄露 | [安全策略](.github/SECURITY.md)（仅限私密渠道） |
| 请求私密联系方式（行为准则或一般事务） | [私密联系表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml) |
| 参与代码或文档贡献 | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) |

仓库已关闭空白议题，以便每份反馈都包含排查所需的上下文。

## 提交问题报告前

1. 在虚构测试仓库中复现问题，切勿使用存有真实私人笔记的个人或共享仓库。
2. 附上你的 Orbit 版本号（见设置 → 第三方插件）、Obsidian 版本号（按 `Obsidian/orbit/manifest.json` 最低要求为 1.15.0）、操作系统以及仓库同步方式（Git、Obsidian Sync、两者并用或均不使用）。
3. 发布前移除凭据、API 密钥、私人笔记内容、真实路径以及未经脱敏的日志。

## 平台支持状态

- 桌面端（当前优先）：macOS 已在桌面版 Obsidian 中验证。Windows 已配置自动化 Obsidian 应用检查工作流（`.github/workflows/windows-app.yml`），Windows 与 Linux 上的完整人工验证仍在扩展中。
- iPhone 与 iPad：列为下一阶段目标；CI 已运行移动端类型检查（`Obsidian/orbit/tsconfig.mobile.json`），真机验证尚未完成。
- Android：当前暂缓。

## 响应预期

本仓库由小团队维护。我们的目标是在 7 天内对问题报告和提问给出首次分诊回应。私密安全报告的响应目标单独列于 [.github/SECURITY.md](.github/SECURITY.md)。以上均为尽力而为的目标，并非商业服务承诺。
