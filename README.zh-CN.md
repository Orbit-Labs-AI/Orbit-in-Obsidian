# Orbit Tools

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](Hooks/prompt-translate/README.zh-CN.md)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](CONTRIBUTING.md#language-and-documentation-policy)

**为日常 AI agent 工作打造的小而实用的工具。**

Orbit Tools 是 [Orbit Labs](https://github.com/Orbit-Labs-AI) 出品的一组相互独立的小工具。每个工具解决 agent 工作流中的一个具体问题，例如让与 AI 的交互更顺畅、扩展 agent 的能力，或省去重复步骤。每个工具都有独立的目录、安装器、配置、测试，以及中英文文档，可以只使用其中一个，而不必引入其余部分。

## 工具

| 工具 | 功能 | 适用于 | 文档 |
|---|---|---|---|
| [Prompt Translate](Hooks/prompt-translate/) | 用中文写提示词，向模型发送英文；可选地以中文阅读每个回答。原始提示词和显示用译文不进入模型上下文 | Pi、Claude Code | [简体中文](Hooks/prompt-translate/README.zh-CN.md) · [English](Hooks/prompt-translate/README.md) |

### Prompt Translate

你用中文输入，agent 的模型收到清晰的英文。回答对模型而言仍是英文；需要的话，也会以中文显示给你。

- **提交前翻译。** 中文正文由单独的隔离请求翻译；英文原样放行。
- **上下文互不混淆。** 你的原文和中文回答都是仅供显示的记录，模型从不读取。
- **保护技术字面量。** 已识别的代码、文件名、路径、URL 和结构化值在翻译期间被遮蔽并逐字节恢复。语言判断只看剩余正文：仅中文文件名不会触发输入翻译，也不会阻止英文回答回译。
- **独立控制。** Pi 提供输入框下方可点击开关及显式输入翻译取消；Claude 按顺序处理会话内并发开关更新。
- **失败时保守处理。** 提示词无法翻译时不会被发送；回答无法翻译时，原回答保持不变。
- **复用已有成果。** 完全相同的提示词直接复用之前的译文，不再调用模型。

快速开始：

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Hooks/prompt-translate
./install.sh
```

然后重启 agent，并参阅 [Prompt Translate 使用指南](Hooks/prompt-translate/README.zh-CN.md#快速开始)了解命令和设置。

> 隔离不等于离线：待翻译的文本会发送给你配置的模型服务商，原文和译文以明文保存在本机。详见[数据与隐私](Hooks/prompt-translate/README.zh-CN.md#数据与隐私)。

## 仓库结构

```text
orbit-tools/
├── README.md、README.zh-CN.md   # 本概览的英文与简体中文版本
├── CONTRIBUTING.md              # 贡献方式与文档规范
├── AGENTS.md                    # 给在本仓库工作的 AI coding agent 的说明
├── LICENSE                      # MIT 许可证
└── Hooks/
    └── prompt-translate/        # Prompt Translate：源码、安装器、文档与测试
```

每个工具都自成一体，内部结构见各自的文档，例如 [Prompt Translate 架构](Hooks/prompt-translate/docs/architecture.md)（英文）。运行时数据，包括个人配置、翻译历史、会话日志和自动生成的类型声明，都保留在本机，并被 Git 忽略。

## 开发

Prompt Translate 需要 Node.js 22.19 或更高版本，没有需要安装的 npm 依赖：

```sh
cd Hooks/prompt-translate
npm run test:all
```

测试使用本地模型 fixture，从不产生付费模型调用。集成测试会运行本机安装的真实 Pi 和 Claude Code；缺少其中一个时，相应测试会跳过并如实报告为跳过，而不是通过。完整测试矩阵和最近一次结果见[测试文档](Hooks/prompt-translate/docs/testing.md)（英文）。

## 参与贡献

提交 issue 或 pull request 之前，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。简而言之：保持每个工具自成一体，附带可运行的测试，不把个人数据提交进仓库，并同步更新中英文文档。

## 许可证

[MIT](LICENSE) © 2026 Orbit Labs contributors。
