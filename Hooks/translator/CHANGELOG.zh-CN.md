# 更新日志

[English](CHANGELOG.md) | 简体中文

Translator 的重要变化，按时间倒序排列。常规发布只提升版本号的最后一位；详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。

## 0.6.1 — 2026-10-09

统一名称，翻译更精准，原始提示词始终可见。

### 亮点

- **统一名称：Translator。** npm 包、Claude Code 插件、命令、环境变量以及三项功能（Input、Instruction、Output）在 Pi 和 Claude Code 上使用相同的名称。
- **不再出现翻译一半的提示词。** 本地只保护确定不是正文的内容，其余内容都交给翻译器；发送前的检查会拦下任何遗留的中文。
- **看得到你写了什么。** Claude Code 在英文提示词下方绘制你的中文原文（仅供显示），恢复会话后也会重新绘制。
- **一个设置命令。** `/translator` 在两个 agent 上都会打开设置面板，其中包括只作用于翻译器的模型和思考档位。

### 从 0.6.0 升级

所有名称都已更改，安装器不会删除 0.6.0 的条目。请执行一次以下步骤：

1. 删除旧条目：`~/.agents/hooks/prompt-translate` 和 `~/.local/bin/agent-translate` 链接、每个 Claude Code 账号中的 `skills/local-translation` 链接，以及 Pi `settings.json` 中的 `…/prompt-translate/pi/index.ts` 条目。
2. **克隆：**执行 `git pull`，然后把 `config.json`、`history/` 和 `claude-sessions/` 从 `Hooks/prompt-translate/` 移到 `Hooks/translator/`；Git 不会移动被忽略的文件。**npm：**执行 `npm uninstall -g @orbit-labs-ai/prompt-translate` 和 `npm install -g @orbit-labs-ai/translator`，然后把 `~/.agents/prompt-translate/` 中的内容移到 `~/.agents/translator/`。
3. 重新运行安装器：在克隆目录中运行 `./install.sh`，或运行 `translator install`。
4. 把所有 `AGENT_TRANSLATE_*` 环境变量改名为 `TRANSLATOR_*`。
5. 重启 Claude Code，并重载 Pi。

详细说明见 [README](README.zh-CN.md#从早期版本升级)。

### 新增

- **`/translator` 设置面板**，两个 agent 都有，包含 Input、Instruction、Output、Model 和 Thinking：
  - **Pi：**紧凑的原生列表，带可搜索的模型选择器，按 `?` 查看帮助。
  - **Claude Code：**每行都有热键的面板（`1` `2` `3`、`m`、`t`、`i`、Esc），无需 Tab 导航。
- **只作用于翻译器的模型和思考档位**，按 Pi 分支或 Claude Code 会话设置（`/translator model …`、`/translator thinking …`），从不改变主对话的模型。
- **提示词下方显示原文。** Claude Code 在英文提示词下方绘制你的中文原文，标注 `Translator · Input · original · display only`。模型从不读取它。
- **重启后仍能看到绘制内容。** Claude Code 在会话 journal 中记录每条译文显示在哪一 transcript 行，重启或恢复会话后会重新绘制原文和中文回答。此前，中文回答在重启后会消失。
- **Claude Code 中的取消按钮。** 翻译进行中会出现 **Cancel translation** 按钮（按键 4）。
- **每次翻译后都有检查。** 每个受保护的字面量都必须原样出现且只出现一次，并且不得残留中文正文。未通过检查的译稿有一次修复机会；再次失败则拦下提示词，错误信息会指出残留的中文。
- **高难度测试语料。** 43 条提示词和 5 条回答把中文与 URL、代码、公式和符号混在一起，在两个 agent 上都会运行。`npm run eval:live` 可用真实模型运行这些语料；它会产生付费调用，因此需要手动执行。

### 变更

- **改名为 Translator：**

  | 0.6.0 | 0.6.1 |
  |---|---|
  | npm 包 `@orbit-labs-ai/prompt-translate` | `@orbit-labs-ai/translator` |
  | npm 安装命令 `prompt-translate` | `translator install` |
  | `agent-translate input\|language\|output\|cache` | `translator input\|instruction\|output\|cache` |
  | Claude Code 插件 `local-translation` | `translator` |
  | `/translate`、`/translate-language`、`/translate-output`、`/translation-status`、`/translate-cancel` | `/translator` 及其子命令 |
  | `AGENT_TRANSLATE_CONFIG`、`…_DISABLE`、`…_NO_PERSIST`、`…_PI` | `TRANSLATOR_CONFIG`、`…_DISABLE`、`…_NO_PERSIST`、`…_PI` |
  | `~/.agents/hooks/prompt-translate` 和 npm 数据目录 `~/.agents/prompt-translate/` | `~/.agents/hooks/translator` 和 `~/.agents/translator/` |
  | Pi 按钮 `Input EN`、`Language`、`Output ZH` | Input、Instruction、Output |

- **本地保护改为白名单。** 只遮蔽代码、公式、URL、邮箱、显式路径和 Markdown 链接目标。正文中的中文文件名、JSON、HTML 属性和引号内的字符串现在都交给翻译器；需要原样保留的文本请用反引号包起来。
- **语序。** 翻译器可以移动较短的字面量，以符合英文语序；代码块保持原有顺序。
- **请求更省。** 占位符长度不到原来的一半（`__PT_` 后接 8 位十六进制数，而不是 32 位）。
- **重新翻译一次。** 新规则会把旧的缓存条目搁置，因此每条提示词在第一次发送时会重新翻译。
- **Claude Code 的状态显示更安静。** 状态现在位于输入框下方提示行的末尾，例如 `Translator · Input + Output`。不再有带警告符号的固定状态行。
- **Pi：**Ctrl+Alt+C 现在也会取消待处理的回答翻译，而不仅是输入翻译。

### 修复

- 紧贴中文的 URL（例如 `请阅读https://…`）不再把这段中文藏起来，`请阅读` 会被正常翻译。
- Pi 会在切换分支之前取消待处理的翻译，迟到的结果不会落到新分支上。

### 移除

- `/translate-cancel` 命令。请在 Pi 中使用 Ctrl+Alt+C，或在 Claude Code 中使用按键 4。

## 0.6.0 — 2026-10-08

- **识别字面量的语言判断。** 仅有中文文件名或路径时，不再触发输入翻译，也不再阻止英文回答被翻译。
- **Pi：**
  - 编辑器下方的开关栏
  - 升级后执行 `/reload` 也能正确加载
  - 可用 `/translate-cancel` 和 Ctrl+Alt+C 取消待处理的输入翻译
- **Claude Code：**
  - 中文回答按保存的回复 ID 关联，从不按重复的文本关联
  - 同一会话中重叠的设置修改会逐个处理
- **更安全的文件写入：**
  - 安装器会锁定文件、保留符号链接和权限、在写入前再次检查改动，并保留恢复用的备份
  - 损坏的缓存记录会被拒绝

## 0.5.0 — 2026-10-08

首个 npm 版本，包名为 `@orbit-labs-ai/prompt-translate`，安装命令为 `prompt-translate`。它为 Pi 和 Claude Code 提供：

- 通过隔离请求翻译输入，失败时保守处理
- 可选的仅供显示的中文回答，在 Claude Code 中绘制在回复下方
- 可选的语言要求
- 精确匹配的输入缓存
- 本地双语记录
- 原生 Claude Code 后端
- 使用会话当前的模型和独立的思考档位（默认 `medium`）进行翻译

通过 npm 安装时，数据保存在 `~/.agents/prompt-translate/`。

更早的工作见 Git 历史。
