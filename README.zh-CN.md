# Orbit Tools

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](Hooks/prompt-translate/README.zh-CN.md)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](CONTRIBUTING.md#language-and-documentation-policy)

**把实用的 AI 工具集中维护，让日常 agent 工作流更顺手。**

Orbit Tools 是 [Orbit Labs](https://github.com/Orbit-Labs-AI) 用于存放、整理和复用各类 AI 小工具的代码仓库。这里的工具围绕实际使用场景构建：改善与 AI 的交互、扩展 agent 的能力、减少重复操作，以及连接不同的开发环境。

每个工具都放在独立目录中，拥有自己的英文与简体中文 README、功能说明、安装方法、配置参考和测试。可以只使用其中一个工具，不需要把整个仓库接入你的工作流。

目前收录 **1 个工具**：支持 Pi 和 Claude Code 的双向翻译 hook。

## 获取仓库

团队仓库：[Orbit-Labs-AI/orbit-tools](https://github.com/Orbit-Labs-AI/orbit-tools)。访问需要相应的 GitHub 仓库权限。

推荐放在 Orbit Labs 工作区中，作为独立 Git 仓库维护：

```sh
mkdir -p "$HOME/Projects/Orbit Labs"
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git "$HOME/Projects/Orbit Labs/Orbit Tools"
cd "$HOME/Projects/Orbit Labs/Orbit Tools"
```

`Orbit Labs/` 只是容器目录，不在其根目录初始化 Git；安装示例沿用上述 checkout 路径。

## 工具目录

| 工具 | 类型 | 适用环境 | 解决的问题 | 文档 |
|---|---|---|---|---|
| **Prompt Translate** | 翻译 hook / agent 扩展 | Pi、Claude Code，以及需要预提交翻译的客户端 | 用中文表达需求、向主模型提交英文；复用历史译文；按需把回答翻译成中文，同时隔离主模型上下文 | [简体中文](Hooks/prompt-translate/README.zh-CN.md) · [English](Hooks/prompt-translate/README.md) |

### Prompt Translate：双向翻译，但不混淆对话上下文

代码目录：[`Hooks/prompt-translate/`](Hooks/prompt-translate/)

适合希望**用中文输入需求、让主模型接收英文提示词，并能方便地阅读中文结果**的用户。它不只是附加一段译文，而是分别处理“用户输入”“实际提交内容”和“仅供阅读的译文”。

已包含的能力：

- **自动翻译输入**：识别中文正文，通过独立请求翻译成英文；英文输入和仅代码、路径等字面量中的中文可以本地跳过。
- **保留原始输入历史**：不改写输入框历史。再次提交相同原文时直接复用历史译文，减少翻译模型调用。
- **保护代码与任务数据**：代码块、行内代码、URL 和明确路径使用占位符保护，翻译后校验并原样恢复。
- **三个独立开关**：输入翻译、附加“英文推理 / 中文最终回答”要求、最终输出回译，可分别启用或关闭；提供会话命令和快捷键。
- **仅供显示的中文回答**：保留主模型原始输出，另行展示中文译文；显示译文不作为新的用户或 assistant 消息进入主模型上下文。
- **完整的本地双语记录**：原文、译文和实际提交文本分别保存；输入失败时也尽可能留下可诊断的本地轨迹。
- **失败时不静默改变行为**：输入翻译失败会阻止该次提交，而不是悄悄发送原文；输出回译失败则保留原始回答。
- **跨环境复用**：Pi 扩展和 Claude Code Mods 插件共用翻译逻辑与成功译文缓存；两个宿主可独立使用自己的模型，Claude 不再必须安装 Pi；另有使用 Pi 后端的独立 JSON / 文本 CLI。
- **一键安装**：检测本机 agent；只有一个时自动选择，两者都有时交互选择，两者都没有则报错且不安装。支持 dry-run、旧路径迁移、备份和失败回滚。
- **离线验证**：测试使用本地模拟服务，检查真实主模型请求、会话恢复、译文缓存、快捷键和上下文隔离，不需要付费模型调用。

**默认行为**：输入翻译与历史复用开启；附加语言要求、输出回译关闭。首次使用请先阅读 [安装说明](Hooks/prompt-translate/README.zh-CN.md#安装与接入)，然后执行：

```sh
cd "Hooks/prompt-translate"
./install.sh
# ./install.sh --agent pi|claude|both
# ./install.sh --agent both --dry-run
```

安装完成后，可在 agent 中按需启用：

```text
/translate-language on
/translate-output on
```

> “不进入主模型上下文”不代表“不发送给任何模型”：待翻译的当前文本会发送给配置的翻译服务。原文和译文也会在本地以明文保存。具体的数据边界、存储位置和清理方法见 [工具文档](Hooks/prompt-translate/README.zh-CN.md#数据保存与隐私)。

## 仓库结构

```text
Orbit Tools/
├── README.md                         # 英文项目介绍与工具目录
├── README.zh-CN.md                   # 完整简体中文版本
├── LICENSE                          # MIT 许可证
├── CONTRIBUTING.md                  # 贡献指南与双语文档规范
├── AGENTS.md                        # coding agent 仓库维护规则
├── .gitignore                       # 通用的本地文件排除规则
└── Hooks/
    └── prompt-translate/
        ├── README.md                 # 英文使用指南与完整参数参考
        ├── README.zh-CN.md           # 完整简体中文版本
        ├── config.example.json       # 可提交的默认配置示例
        ├── install.sh                # 一键安装入口
        ├── scripts/install.mjs       # 检测、选择、计划、安装与回滚
        ├── shared/                   # 翻译规则、字面量、缓存、模式和预览
        ├── pi/                       # Pi 集成与中英文 README
        │   └── index.ts              # Pi 扩展入口
        ├── claude-code/              # Claude 集成与中英文 README
        │   ├── bridge.mjs            # JSON worker
        │   └── hooks/register.js     # Mods 事件入口
        ├── cli.mjs                   # 公共独立翻译 CLI
        ├── control.mjs               # agent-translate 默认配置命令
        ├── import-history.mjs        # 公共旧记录导入工具
        ├── docs/                     # 详细目录规范、测试矩阵与结果
        └── test/                     # 单元、安装器和真实宿主集成测试
```

Pi 与 Claude 的宿主专属代码放在平行目录中；共享层不注册任何宿主 hook。完整目录和依赖规范见 [architecture.md](Hooks/prompt-translate/docs/architecture.md)。

`config.json`、提示词历史、会话轨迹和 Claude 自动生成的类型声明属于本地运行数据，**不进入 Git**。工具源码统一位于本仓库；agent 配置目录中的入口可以通过符号链接引用它，避免维护多份代码。

## 如何选择和使用工具

1. 在上方工具目录中找到需要的工具。
2. 阅读该工具自己的 README，确认宿主版本、依赖及数据处理方式。
3. 只安装需要的集成，例如仅接入 Pi，或仅接入 Claude Code。
4. 从默认配置开始，再按需开启额外功能。

仓库顶层 README 只负责介绍项目和工具清单。具体命令、参数、兼容性限制与卸载方式都放在对应工具目录中，避免多处文档发生分歧。

## 开发与验证

当前翻译 hook 使用 Node.js，要求 **Node.js ≥ 22.19**，没有需要另外安装的 npm 依赖：

```sh
cd "Hooks/prompt-translate"
npm run test:all
npm run test:coverage
```

- `npm test`：共享逻辑、全部安装检测组合、迁移/回滚、Pi 集成、Claude 原生/可选 Pi 后端真实请求；未安装相应宿主时，相关集成测试会明确跳过，不能算作验证通过。
- `npm run test:claude`：校验 Claude 插件，并运行其原生 mod 测试；需要安装支持 Mods 的 Claude Code。
- `npm run test:all`：组合上述两项；完整验证需两个宿主。`npm run test:coverage` 报告指定 Node 实现模块的覆盖率。
- 测试不调用真实付费模型，不修改个人提示词历史；详细结果与未测试边界见 [testing.md](Hooks/prompt-translate/docs/testing.md)。

## 贡献与文档规范

源代码、注释、用户界面与命令行提示、技术文档和项目元数据默认使用英文。整个仓库、**所有现有与未来新增的小工具**，以及拥有独立 README 的宿主适配器，都必须同时提供：

- `README.md`：英文版，作为默认入口。
- `README.zh-CN.md`：完整简体中文版，不能只放跳转链接或摘要。

两种语言须在同一次变更中同步维护，并提供相互切换的链接。新增工具时，同时更新中英文仓库首页的工具目录。翻译示例、测试夹具和语言匹配语法中的中文是功能性数据，不能为了统一语言而改成英文。

完整检查清单见 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。沿用“**独立目录 + 中英文 README + 可运行的验证方式**”的组织方式。示例配置可以提交；凭据、个人设置、缓存和会话内容应保留在本地。

## 许可证

[MIT](LICENSE) © 2026 Orbit Labs contributors。
