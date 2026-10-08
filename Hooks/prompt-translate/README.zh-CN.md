# Prompt Translate

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](#环境要求)

**用中文写提示词，向模型发送英文；需要时，再把回答翻译成中文阅读。**

Prompt Translate 是面向 **Pi** 编程 agent 和 **Claude Code** 的翻译层。提交含中文正文的提示词时，它会通过一个独立、隔离的请求把提示词译成英文，再提交英文版本。开启回答翻译后，它还会把每个最终回答译成中文，显示在原回答之后。模型会收到译后的提示词；原始提示词和中文回答译文仅供显示，不进入模型上下文。

它是 [Orbit Tools](../../README.zh-CN.md) 的一部分。

## 目录

- [功能介绍](#功能介绍)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [使用方法](#使用方法)
- [翻译机制](#翻译机制)
- [配置](#配置)
- [数据与隐私](#数据与隐私)
- [安装详解](#安装详解)
- [命令行工具与其他宿主](#命令行工具与其他宿主)
- [故障排查](#故障排查)
- [已知限制](#已知限制)
- [卸载](#卸载)
- [开发与测试](#开发与测试)
- [延伸阅读](#延伸阅读)

## 功能介绍

例如，输入下面第一行（要求 agent 检查 `src/app.ts` 中的空指针问题，并且不要改动测试）时，模型收到的内容大致如第二行：

```text
你输入：        请检查 `src/app.ts` 中的空指针问题，不要修改测试。
模型收到：      Please check the null-pointer issue in `src/app.ts`; do not modify the tests.
```

- **提交前翻译。** 中文正文由单独的请求翻译，该请求只能看到当前提示词。英文提示词，以及中文只出现在代码或路径里的提示词，直接放行，不调用模型。
- **上下文互不混淆。** 你的原文和中文回答都作为仅供显示的记录保存；模型对话中只有它实际处理的英文。
- **保护代码与数据。** 代码块、行内代码、URL 和路径在翻译期间被遮蔽，翻译后逐字节恢复。
- **失败时保守处理。** 输入翻译失败时，提示词**不会**被发送；回答翻译失败时，原回答保持不变。
- **复用译文。** 再次提交完全相同的提示词时，直接复用之前的译文，不再调用模型。
- **三个独立开关。** 输入翻译、可选的“英文推理、中文回答”要求、回答翻译，均可按会话分别开关。
- **保留本地记录。** 原文、译文和实际提交的文本分别保存在本机，输入失败时也会留下诊断信息。
- **两个 agent 均可独立使用。** Pi 与 Claude Code 共用翻译规则和输入缓存，各自使用自己的模型；Claude Code 不需要 Pi。

## 环境要求

- **Node.js 22.19 或更高版本**，并可在 `PATH` 中以 `node` 调用。本工具没有 npm 依赖。
- 至少一个宿主：**Pi 1.0.4 或更高版本**，或 **Claude Code 2.1.292 或更高版本**。安装器要求这些版本，它们也是本工具已验证的版本。Claude Code 集成是基于该版本 Mods API 的 mod。
- **macOS 或 Linux。** 已在 macOS 上实际使用；不支持 Windows，安装器会拒绝在 Windows 上运行。不需要 `sudo`。
- agent 中已登录可用的模型。翻译使用 agent 自己的模型，因此走你平时的账号；安装器本身从不调用模型，也不接触凭据。

## 快速开始

1. 从 npm 安装本工具，然后运行它的安装器：

   ```sh
   npm install -g @orbit-labs-ai/prompt-translate
   prompt-translate
   ```

   或者克隆仓库，在克隆目录中运行安装器：

   ```sh
   git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
   cd orbit-tools/Hooks/prompt-translate
   ./install.sh
   ```

   安装器会查找本机的 Pi 和 Claude Code：只装了一个时直接配置它，两个都装了时询问使用哪个。`prompt-translate` 与 `./install.sh` 接受相同的选项，后者也可以在任意目录用完整路径运行；各选项见[安装详解](#安装详解)。请保留已安装的包或克隆下来的目录：agent 从这里加载本工具。

2. 重启 agent（Pi 中也可执行 `/reload`），然后确认工具已加载：

   - Pi：`/translate status`
   - Claude Code：`/translation-status`

3. 用中文输入提示词。输入翻译默认开启。

4. 可按需为当前会话开启另外两项功能：

   ```text
   /translate-output on      # 为每个最终回答显示中文译文
   /translate-language on    # 要求模型用英文推理、用中文作答
   ```

要修改新会话的默认值，使用 [`agent-translate`](#新会话的默认设置)。它安装在 `~/.local/bin` 中，该目录须在 `PATH` 里；安装器不会修改你的 shell 启动文件。

## 使用方法

### 命令与快捷键

| 功能 | 命令（Pi 与 Claude Code 通用） | Pi 快捷键 | Claude Code 按键 |
|---|---|---|---|
| 输入翻译 | `/translate [on\|off\|toggle\|status]` | Ctrl+Alt+T | 1 |
| “英文推理、中文回答”要求 | `/translate-language [on\|off\|toggle\|status]` | Ctrl+Alt+L | 2 |
| 回答翻译 | `/translate-output [on\|off\|toggle\|status]` | Ctrl+Alt+Y | 3 |

- 命令不带参数时切换开关；`status` 只报告状态。Claude Code 还提供 `/translation-status`，一次显示三个开关。
- 三个开关相互独立，执行命令不会启动任何模型调用。
- 开关作用于当前会话：Pi 按对话分支保存，Claude Code 按 session ID 保存。同一 Claude mod 会话内串行处理重叠开关操作，包括仅内存模式。
- Pi fullscreen 模式下可点击输入框下方的 **Input EN**、**Language**、**Output ZH**。按钮栏适应窄终端，不修改草稿或抢占焦点。regular 模式保留键盘控制；RPC / JSON / print 不创建终端控件。全局默认值在下一次输入 / agent 边界或重载时刷新；`AGENT_TRANSLATE_DISABLE=1` 会把输入显示为锁定关闭。
- 在 Claude Code 中，这些按键属于输入框上方的按钮行。输入框为空时按数字并稍停；或先按 **Ctrl+X，再按 Tab** 聚焦按钮行；也可以用鼠标。不会覆盖你自己的快捷键设置。按钮行被隐藏时（例如被调查问卷占据），请使用命令。

### 取消 Pi 待处理的翻译

使用 `/translate-cancel` 或 **Ctrl+Alt+C**。它取消待处理的输入翻译，阻止原文和译文提交，不改变模式。Pi 1.0.4 的输入预处理没有宿主操作 signal，因此普通 SDK / RPC `abort()` 在此阶段不可靠，也不宣称支持原生 Esc。重载 / 会话替换会阻止迟到结果。直接调用 SDK `dispose()` 也会阻止提交，但翻译请求可能继续到完成或超时。

### 你会看到什么

- **你的提示词。** 一条记录同时显示你的原文和实际提交的英文。Pi 中显示在对话视图里；Claude Code 中是一条 transcript 通知，在 transcript 视图（Ctrl+O）中可见。
- **回答译文。** Claude Code 会把中文直接绘制在英文回答下方，并标注 `Chinese translation · display only`。Pi 会在回答之后显示一条独立记录。两种情况下模型都不会读取译文。
- **失败。** 输入翻译失败时，提示词被拦下并说明原因。回答翻译失败时，会显示一条简短警告，回答本身保持不变。

### 新会话的默认设置

安装器会添加 `agent-translate` 命令，用于修改 `config.json` 中的默认值：

```sh
agent-translate                           # 显示当前默认值
agent-translate input on
agent-translate language on
agent-translate output off
agent-translate cache off
# agent-translate <input|language|output|cache> [on|off|toggle|status]
```

它只修改指定字段。并发命令在规范化的配置路径上串行读改写，保留符号链接、权限和未知字段。会话开关优先。它不翻译文本，也不修改其他 agent 设置；外部写入者也须遵守锁协议，才能避免丢失更新。

## 翻译机制

```text
你的提示词
  |-- 输入翻译关闭 / 英文 / 中文只在受保护字面量中 --> 原样发送
  `-- 中文正文
       |-- 相同原文、相同规则下翻译过 --> 复用该译文
       `-- 隔离的翻译请求 --> 校验并恢复受保护字面量
                                  |
                  给你看的记录 + 可选的语言附加要求
                                  |
                             英文发送给模型

模型的最终回答 ---------------------------------------> 保持不变
  |-- 遮蔽字面量后含中文正文 / 无拉丁字母正文 --> 原样保留，不翻译
  `-- 否则 + 回答翻译开启 --> 隔离请求 --> 中文仅显示并保存在本机
```

**输入翻译失败会拦下提示词**：本工具绝不会退而发送中文原文。确实要发送原文时，先执行 `/translate off`。**回答翻译失败会保留原回答**：不改写任何内容，也不让模型重新回答。

### 本地语言判断

两个方向都在翻译模型调用和记录之前，判断**排除已识别字面量后剩余的正文**。输入仅在正文仍含 Unicode Han 时翻译。输出仅在正文含 Latin 且不含 Han 时翻译：中文或中英混排正文会使整个回答跳过；只有文件名、路径或代码中含中文，不会阻止其余英文正文回译。空输出或仅含字面量的输出跳过。

`Read 报告.md` 作为输入跳过翻译，作为输出则可以回译，并保留文件名。`请检查 报告.md` 只翻译指令。普通引号或括号包裹的正文不会自动受到保护。

### 由哪个模型翻译

默认情况下，翻译使用**会话当前选择的模型**，每次请求都会重新读取，因此会话中途切换模型时，翻译模型也随之切换。翻译使用 `thinkingLevel` 设置（默认 `medium`），而不是会话自身的档位：会话为 `max` 时，翻译使用同一模型的 `medium`。

- **Pi** 会把档位限制在模型支持的范围内，方式与会话本身相同；不支持推理的模型不会收到推理选项。设置 `provider` 和 `model` 可以只为 Pi 翻译另选模型。
- **Claude Code** 默认使用自身的隔离 completion API；对不接受 effort 的模型会忽略该设置。设置 `claudeModel` 可固定一个模型。也可以设置 `claudeBackend: "pi"`，改由已安装的 Pi 翻译。

### 轻微纠错，不改写

输入翻译可以对正文中明显的拼写、语法或输入错误做**最小纠正**。只有原文能明确确定缺失的措辞时，才会补全残缺片段；否则保留片段或歧义。

翻译不得改写、润色、扩写或猜测。原意、语气、细节、否定、约束、列表和 Markdown 都会保留。这些规则只作用于被翻译的输入：英文提示词仍原样放行，回答翻译也不受影响。它们是给模型的指令，并不保证任何特定模型的翻译质量。

### 受保护的字面量

本地扫描器用随机占位符遮蔽已识别的字面量区间，校验返回的每个标记，再恢复原始字节。它识别有边界的语法，不是完整的 Markdown、HTML 或 shell 解析器：

| 形式 | 可识别的例子与边界 |
|---|---|
| 代码 | 反引号 / 波浪线围栏、引用块围栏、合法的未闭合围栏、精确反引号数量匹配的行内代码、段落边界的缩进代码。同一行的三反引号代码不会吞掉后续正文 |
| 文件与路径 | `报告.md`、显式 POSIX 路径、`@file`、Windows 盘符 / UNC 路径、`src/组件.ts` 等可识别的裸相对路径、引号包裹的含空格资源路径 |
| 网络资源 | scheme URI、`mailto:`、`www.`、邮箱和形如 IPv4 的地址 token |
| Markdown | 链接目标 / 标题、引用定义 / 标识符、脚注标识符和 wikilink；普通链接标签仍属于正文 |
| HTML | 标签 / 属性 / 注释，以及不透明的 `pre` / `code` / `script` / `style` 块；普通可见正文仍可翻译 |
| 结构化值 | 有效 JSON 对象 / 数组、定界数学表达式、带引号或单 token 的赋值 |

有歧义的目录名、全汉字斜杠短语、无分隔符嵌入的路径、原始命令和任意精确字符串，应使用反引号或围栏包裹。普通引号 / 括号本身不保护正文。两个方向的系统提示词也要求保留未识别的技术字面量，但仅靠指令不能保证字节不变。例如：

```text
请检查 `src/组件.ts`，保留字符串 `你好`，不要修改文件。
```

标记缺失、重复或被修改时翻译失败；输入翻译中的标记顺序被打乱也会失败。回答译文只用于显示，因此可以按中文语序移动标记。图片原样交给主模型，从不送去翻译；本工具不做 OCR，也不翻译附件内容。

Pi 和共享 worker 使用 `shared/literals.mjs`。Claude 沙箱无法导入插件外文件，因此使用 `claude-code/hooks/literals.js` 中生成的逐字节相同镜像。修改扫描器后运行 `npm run sync:literals`；`npm run check:literals` 只读检查一致性。不要维护两套算法。

### 译文复用

- 只有原文与规则版本**完全相同**时才复用缓存译文。空格、换行和标点都参与匹配，没有模糊匹配。
- 只缓存成功的译文；截断、取消或失败的结果从不缓存。翻译规则变化时，旧条目会自动被搁置。
- Pi 与 Claude Code 共用配置文件旁的缓存。更换主模型或翻译后端不会清空缓存。
- 命中缓存后才附加语言要求，不会重复附加。复用的记录标记为 `reused`，不会重复计算用量。
- 从不修改编辑器内容或提示词历史。Pi 只复用当前活动分支的记录，不读取已放弃的分支。
- 没有版本标记的旧 Pi 记录仍可导入或从当前分支作为候选，但每个候选都不得残留 Han 正文，并须保留当前规则识别的字面量字节、数量和顺序。不安全结果会触发重新翻译；安全的新结果替换缓存值，但不抹去旧日志。缓存契约同时版本化扫描器和输入提示词。要强制重新翻译，请关闭缓存。

## 配置

设置保存在工具目录中的 `config.json`；通过 npm 安装时，保存在 `~/.agents/prompt-translate/` 中。安装器从 `config.example.json` 生成该文件，Git 会忽略它。文件不存在时，使用以下内置默认值：

```json
{
  "enabled": true,
  "cacheEnabled": true,
  "appendLanguageInstruction": false,
  "outputEnabled": false,
  "provider": null,
  "model": null,
  "claudeBackend": "native",
  "claudeModel": null,
  "thinkingLevel": "medium",
  "timeoutMs": 30000
}
```

| 字段 | 类型与默认值 | 作用 |
|---|---|---|
| `enabled` | boolean，`true` | 输入翻译。关闭时原文原样发送，不附加语言要求 |
| `cacheEnabled` | boolean，`true` | 复用成功的输入译文。关闭不会删除历史 |
| `appendLanguageInstruction` | boolean，`false` | 为翻译或复用的输入附加语言要求 |
| `outputEnabled` | boolean，`false` | 把最终回答译成中文供显示 |
| `provider`、`model` | 非空字符串或 `null`，均为 `null` | **Pi 后端**的模型覆盖；须同时设置或同时为 `null` |
| `claudeBackend` | `"native"` 或 `"pi"`，`"native"` | Claude Code 使用自身 completion API 翻译，或改用已安装的 Pi |
| `claudeModel` | 非空字符串或 `null`，`null` | Claude Code 的翻译模型。`null` 跟随会话当前模型，包括 `/model` 切换；填写别名或完整 ID 则固定该模型，并受 Claude 模型允许列表约束 |
| `thinkingLevel` | `"low"`、`"medium"`、`"high"`、`"xhigh"` 或 `"max"`，`"medium"` | 翻译的思考档位，独立于会话自身设置：Claude Code 中为 effort，Pi 中为推理档位 |
| `timeoutMs` | `1` 到 `120000` 的整数，`30000` | 每个翻译请求的时限；Pi 子进程后端包含启动时间 |

设置按以下顺序生效，后者优先：内置默认值、配置文件、会话的三个开关，最后是 `AGENT_TRANSLATE_DISABLE=1`（强制关闭输入翻译）。配置文件在每次请求时读取，修改后无需重启；**代码或注册方式的变化需要重载或重启**。

Pi 的 `provider` 与 `model` 覆盖只改变 Pi 翻译所用的模型。独立命令行工具和 Claude Code 的 Pi 后端没有会话模型，因此使用 **Pi 的全局默认模型**（或上述覆盖），并以 `thinkingLevel` 作为 `--thinking`。Claude Code 原生后端忽略 Pi 覆盖，只在设置了 `claudeModel` 时使用它，也从不读取 Pi 的配置或凭据。使用 Pi 后端时，由 Pi 管理自己的登录。安装器不检查模型登录，安装后请确认 agent 本身能正常工作。

Claude Code 原生翻译不带工具和历史，以 `thinkingLevel` 作为 effort，输出上限 32,000 tokens（与思考共用）。由于 API 不报告回复停止的原因，每个请求都要求一个唯一的结束标记，缺少标记的回复会被拒绝，因此截断的译文永远不会到达模型。标记在显示或缓存前移除。很长的提示词可能翻译失败，请拆分或改用 Pi 后端。不会提交不完整的译文。

### 语言附加要求

该要求固定为：

```text
Use English for intermediate reasoning. Write your final response in Simplified Chinese.
```

它只附加到翻译或复用的输入上；英文提示词、中文只在受保护字面量中的提示词，以及关闭翻译时的输入都不附加。记录中 `translated` 只含译文，`submitted` 是实际发送的内容（含该要求）。它不改变思考档位，也不要求模型公开隐藏推理。

### 环境变量与插件选项

| 变量或选项 | 用途 |
|---|---|
| `AGENT_TRANSLATE_CONFIG` | 配置文件的绝对路径。输入缓存和 Claude Code 会话记录也随之移动，它们保存在配置文件旁 |
| `AGENT_TRANSLATE_DISABLE=1` | 无论会话开关如何都关闭输入翻译；不影响回答翻译 |
| `AGENT_TRANSLATE_NO_PERSIST=1` | Claude Code：不写入本工具的历史、会话记录和开关存储，开关只保存在内存中。应与 Claude Code 的 `--no-session-persistence` 一起使用 |
| `AGENT_TRANSLATE_PI` | Pi 可执行文件路径，仅供命令行工具和 Claude Code 的 Pi 后端使用 |
| `PI_CODING_AGENT_DIR` | Pi 的配置目录；安装器会遵循它 |
| `CLAUDE_CONFIG_DIR` | Claude Code 的配置目录；安装器会遵循它 |
| `HOME` | 安装链接、`agent-translate` 命令、默认 agent 目录以及 npm 安装数据目录的基准位置 |
| Claude Code 插件选项 `bridgePath` | 默认为空，即 `$HOME/.agents/hooks/prompt-translate/claude-code/bridge.mjs`。自定义安装时可设为 worker 的绝对路径 |

设置 `bridgePath` 的方法（插件 ID 取决于插件的安装方式）：

```sh
printf '%s\n' '{"bridgePath":"/absolute/path/to/prompt-translate/claude-code/bridge.mjs"}' |
  claude plugin configure local-translation@skills-dir --values-stdin
```

## 数据与隐私

**隔离不等于离线。** 每个翻译请求都会发送给你配置的模型服务商，内容是待翻译的文本，其中代码等受保护字面量已被遮蔽。请求中从不包含对话历史、工具结果、隐藏推理或图片。原回答始终保留在主对话中，它的中文译文只用于显示和保存。

本工具会在本机保存**明文记录**：

| 位置 | 内容 |
|---|---|
| 配置文件旁的 `history/input.jsonl` | 成功的译文（原文、英文、规则版本和来源），Pi 与 Claude Code 共用 |
| 配置文件旁的 `claude-sessions/<session-id>.jsonl` | Claude Code 输入与回答的写前记录：译文、实际提交的文本、翻译模型与思考档位、用量和请求 ID |
| Pi 自身的会话文件 | 模型不读取的条目：双语记录和开关状态 |
| Pi 会话文件旁的 `prompt-translations/` 和 `output-translations/` | 本工具自己的写前日志和结果；从不直接写入 Pi 的会话文件 |
| Claude Code 自身的 transcript | 双语通知，模型从不读取（它们不是系统提示词） |
| Claude Code 的私有插件存储 | 三个会话开关，按 session ID 保存 |

新建的日志目录权限为 `0700`，文件为 `0600`，每次追加都会刷入磁盘。默认位置已被 Git 忽略；如果把配置或日志放进其他仓库，请自行添加忽略规则。

不在磁盘上留下任何记录：

- **Pi：** `--no-session` 只在内存中保留记录和缓存。
- **Claude Code：** 同时使用 `--no-session-persistence` **和** `AGENT_TRANSLATE_NO_PERSIST=1`；mod 无法读取前一个命令行参数。Claude Code 的翻译请求只通过内存和标准输入在插件与 worker 之间传递，从不生成额外文件。

只有 `started` 而没有结果的记录表示翻译被中断。`translated` 只说明翻译本身成功，不代表模型的整轮回答成功。在 agent 中删除会话不会删除这些记录或缓存，升级和卸载也不会删除；请按上表自行清理。

不让译文进入模型上下文，并不等于把这些文件放进沙箱：如果你让 agent 读取本地日志，日志内容会像其他文件一样进入那次请求。

从旧 Pi 会话导入记录：

```sh
HOOK="$HOME/.agents/hooks/prompt-translate"
node "$HOOK/import-history.mjs"                    # 默认读取 ~/.pi/agent/sessions
node "$HOOK/import-history.mjs" "/path/to/sessions"
```

导入是幂等的，不会修改原会话。删除共享的 `history/input.jsonl` 不会移除 Pi 活动分支中的旧记录；要强制重新翻译，请执行 `agent-translate cache off`。

## 安装详解

### 会配置哪些 agent

| 检测结果 | 安装器的行为 |
|---|---|
| 只有 Pi | 配置 Pi，不触碰任何 Claude Code 目录 |
| 只有 Claude Code | 配置 Claude Code；它的默认后端不需要 Pi |
| 两者都有 | 询问：`1` Pi、`2` Claude Code、`3` 两者、`0` 取消 |
| 两者都没有 | 以退出码 `1` 结束，不创建任何配置、链接、备份或目录 |

安装器在 `PATH` 中查找可执行文件，并额外检查 Pi 的 `~/.pi/agent/bin/pi` 以及 Claude Code 的 `~/.local/bin/claude` 或 `~/.claude/local/claude`。它用 `--version` 检查所选 agent 的版本；仅有配置目录不算已安装。版本过旧或无法识别时拒绝安装；未选择的 agent 既不会被安装，也不会被升级。

### 选项

```sh
./install.sh --agent pi                 # 只配置 Pi
./install.sh --agent claude             # 只配置 Claude Code
./install.sh --agent both               # 两者都配置，两者都必须已安装
./install.sh --yes                      # 两者都有时选两者，否则选找到的那个
./install.sh --agent both --dry-run     # 只打印计划，不写入任何内容
./install.sh --help

# 另一个 Claude Code 账号，不改动默认账号
./install.sh --agent claude --claude-dir "$HOME/.claude-work"

# 非默认的 Pi 配置目录
./install.sh --agent pi --pi-dir "/absolute/path/to/pi-agent"
```

没有可交互的终端且两个 agent 都已安装时，必须传入 `--agent` 或 `--yes`；安装器不会擅自选择。`--yes` **不会**跳过冲突或版本检查。

配置目录按以下顺序确定：`--pi-dir` 和 `--claude-dir` 选项，然后是 `PI_CODING_AGENT_DIR` 和 `CLAUDE_CONFIG_DIR`，最后是默认目录。要把配置文件放在别处，请将 `AGENT_TRANSLATE_CONFIG` 设为绝对路径，并确保之后的每个 agent 进程也设置了它。

### 安装器会修改什么

1. 写入任何内容之前，先检查 Node、agent 版本、源码是否完整以及每个目标位置。只要有冲突就中止整个安装，不会只配置好一个 agent。
2. 创建指向源码的稳定链接和 `agent-translate` 命令：

   ```text
   ~/.agents/hooks/prompt-translate  ->  克隆目录中的 prompt-translate 目录
   ~/.local/bin/agent-translate      ->  ~/.agents/hooks/prompt-translate/control.mjs
   ```

3. 仅在没有配置时，从 `config.example.json` 创建 `config.json`，权限为 `0600`。已有设置、历史和日志从不被覆盖。
4. **Pi：** 把 `<稳定链接>/pi/index.ts` 加入 Pi `settings.json` 的 `extensions` 列表，保留其他所有字段和扩展。已知的旧 `pi.ts` 注册会被迁移并去重。
5. **Claude Code：** 创建链接 `<claude-dir>/skills/local-translation -> <稳定链接>/claude-code`。不修改你的 settings hooks，也不替换已有的同名插件。
6. 修改 Pi 设置前，保存一份**逐字节备份**，文件名为 `settings.json.prompt-translate.bak.<时间戳>.<随机值>`。文件权限和已有的符号链接都会保留。
7. 重复安装无变化。文件更新锁住规范化目标及 Pi 的逻辑设置路径，最终替换前再核对基线。检测到修改会中止安装。回滚失败时保留原始备份并报告恢复路径，不宣称已完整恢复。

锁只能协调遵守锁协议的写入者，不能约束任意编辑器；最终比较与 rename 不是操作系统级 compare-and-swap。避免并发修改宿主设置，尤其是首次创建或通过未知符号链接别名访问时。争用锁最多等待五秒。崩溃后应检查报错中的 `.lock`，确认没有活动写入者后再移除；安装器不会抢占未知锁。

### 移动或更新仓库副本

agent 通过这些链接加载本工具，因此**安装后不要删除克隆目录**。要移动它，请把 `~/.agents/hooks/prompt-translate` 指向新位置，更新所有直接引用旧绝对路径的注册或环境变量，然后重载 Pi 或重启 Claude Code。`config.json`、历史和日志随克隆目录一起移动；保存在自定义外部路径中的数据可以留在原处。安装器拒绝替换链接位置上已存在的实体目录，或指向另一个克隆的链接：请先备份配置和数据，再手动解决。

拉取更新后，请重载 Pi 或重启 Claude Code。如果 Claude Code 提示 `The loaded translation mod is out of date`，请重启它。

### 通过 npm 安装

`npm install -g @orbit-labs-ai/prompt-translate` 会把本工具放进 npm 的全局包目录，并添加 `prompt-translate` 命令；它运行与 `./install.sh` 相同的安装器，接受相同的选项。此时 `~/.agents/hooks/prompt-translate` 链接指向 npm 的全局目录。

npm 每次更新都会替换包目录，因此通过 npm 安装时，`config.json`、翻译缓存和 Claude Code 会话记录保存在 `~/.agents/prompt-translate/` 中，而不是源码旁边。

- **更新：** 运行 `npm install -g @orbit-labs-ai/prompt-translate@latest`，然后重载 Pi 或重启 Claude Code。链接仍然有效，无需再次运行安装器。
- **切换 Node.js 安装**（例如使用版本管理器）会改变 npm 的全局目录。请删除 `~/.agents/hooks/prompt-translate` 链接，在新的 Node.js 下安装本包，再运行一次 `prompt-translate`。
- **不要使用 `npx`：** 它从临时缓存运行包，因此安装器会拒绝在那里运行。

### 从早期版本升级

- Pi 的入口已从旧的顶层 `pi.ts` 移到 **`pi/index.ts`**，所有 Pi 代码现在位于 `pi/` 中，顶层不再保留兼容 shim。安装器会迁移它所管理的 Pi 设置中的旧路径；其他手动注册、项目级注册和外部调用方需要你自行更新。
- Claude Code 的 worker 已从顶层移到 **`claude-code/bridge.mjs`**。默认插件设置无需修改，但请更新任何自定义的非空 `bridgePath`。`cli.mjs`、`control.mjs` 和 `import-history.mjs` 的路径不变。
- Claude Code 现在默认使用 `claudeBackend: "native"`。若要继续通过 Pi 翻译，请在配置中加入 `"claudeBackend": "pi"`；安装器从不覆盖已有的选择。

## 命令行工具与其他宿主

独立命令可以在把文本交给任何 agent 之前先翻译它。**它需要 Pi**：Claude Code 原生后端只能在其插件内部使用。下面的中文示例意为“请检查代码”：

```sh
HOOK="$HOME/.agents/hooks/prompt-translate"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs" --json
node "$HOOK/cli.mjs" --help
```

纯文本模式下，待提交的文本写入标准输出，双语预览写入标准错误。JSON 模式下，标准输出只有 `{status,text?,error?,usage?}`。成功（包括本地直接放行）时退出码为 `0`；失败或取消时退出码非零，并且**没有可提交的文本**。调用方必须同时检查状态和退出码，不能把输出直接管道给 agent。该命令不附加语言要求，不维护会话历史，也不翻译回答。

要支持其他宿主，请调用 `shared/core.mjs` 中的 `translatePrompt` 和 `translateOutput`，并提供自己的隔离 completion 和存储。输入失败必须阻止提交，回答译文绝不能写入模型上下文。[架构文档](docs/architecture.md)（英文）记录了 Claude Code worker 协议和依赖规则。

## 故障排查

| 现象 | 处理方法 |
|---|---|
| 安装器找不到 agent | 检查 `PATH`、文件权限，以及 `pi --version` / `claude --version`。仅有配置目录不算已安装 |
| 安装器报告冲突 | 检查已有的文件、目录或链接，不要直接覆盖。先备份，再决定保留或迁移哪些内容 |
| Pi 仍引用旧的 `pi.ts` | 用你实际使用的 `--pi-dir` 重新运行安装器，并检查项目级或命令行中的注册 |
| Claude Code 找不到 worker | worker 现在是 `claude-code/bridge.mjs`；检查是否有旧的非空 `bridgePath` |
| 翻译失败，提示词被拦下 | 检查后端的登录、模型、超时和网络。只有确实想发送原文时才使用 `/translate off` |
| Claude Code 原生模型不可用 | 固定一个允许的 `claudeModel`，或设置 `claudeBackend: "pi"` 并配置 Pi |
| `Prompt NOT sent: The loaded translation mod is out of date` | Claude Code 运行期间克隆目录被更新。重启 Claude Code，包括其他使用同一链接的账号 |
| 翻译变慢或超时 | 翻译使用会话模型和 `thinkingLevel`。可以调大 `timeoutMs`、把 `thinkingLevel` 降为 `low`，或固定更快的 `claudeModel` 或 Pi `provider` 与 `model` |
| Claude Code 报告完成标记不完整或缺失 | 回复可能被截断或格式不对。内容没有被提交；请拆分提示词或更换后端 |
| 默认设置似乎不起作用 | 会话开关优先；用 `/translate status` 或 `/translation-status` 检查 |
| 快捷键没有反应 | Pi 依赖终端上报组合键；Claude Code 需要输入框为空或按钮行已聚焦。请改用命令 |
| 中文正文仍被送去翻译 | 重载 Pi 或重启 Claude Code 以加载新判断；现在中文正文会使整个回答跳过，即使夹带英文 |
| 含中文文件名的英文回答被翻译 | 这是预期行为：已识别字面量原样保留，不参与语言判断 |
| 需要取消 Pi 输入翻译 | 使用 `/translate-cancel` 或 Ctrl+Alt+C；Pi 1.0.4 输入预处理期间不要依赖普通 abort / Esc |
| 文件锁超时 / 回滚不完整 | 停止并发修改设置，检查报错中的锁和保留备份；不要移除活动锁或直接覆盖更新后的设置 |
| Claude Code 为插件显示“Hooks (0)” | 该计数只包含 classic settings hooks。运行 `claude plugin validate` 查看 mod 的事件 |

## 已知限制

- 中文检测依据汉字，因此日文汉字也会被识别。
- 从不翻译隐藏推理、工具调用和未完成的回答。其他模板或插件在本工具之后添加的文本，不在其保证范围内。
- classic `UserPromptSubmit` hook 无法安全地替换原始提示词（它的 `additionalContext` 只能追加文本），因此本工具不提供这种退路，也没有 Codex hook。
- Claude Code 的 safe 和 bare 模式、已禁用的 hooks、未受信任的工作区或组织策略，都可能阻止插件加载。新安装后，请先用 `/translation-status` 确认再依赖它。
- Claude Code 中绘制在回答下方的中文保存在会话状态里，因此在新进程中恢复的会话，之前的回答只显示英文；它们的通知仍在 transcript 视图中。
- 少数 Claude Code 回合在结束时没有常规的模型步骤。这些回答通过去重的 fallback 翻译，其 transcript 通知能否保存取决于宿主；详见 [Claude Code 适配器说明](claude-code/README.zh-CN.md)。

## 卸载

1. **Pi：** 从你所用 Pi 目录下 `settings.json` 的 `extensions` 中删除本工具的 `pi/index.ts` 条目，然后重载或重启 Pi。
2. **Claude Code：** 删除你配置过的每个账号下的 `skills/local-translation` **符号链接**，然后重启 Claude Code。
3. 不再需要时，删除 `~/.local/bin/agent-translate` 链接。
4. 确认没有其他 agent 仍在使用后，再删除 `~/.agents/hooks/prompt-translate` 链接或源码本身。
5. 如果是通过 npm 安装的，用 `npm uninstall -g @orbit-labs-ai/prompt-translate` 删除该包。

不要删除整个 agent 配置目录，也不要用旧的设置备份覆盖已经改动过的文件。以上步骤会保留你的配置、翻译历史和日志；请参照[数据与隐私](#数据与隐私)单独删除。

## 开发与测试

不安装、只为单个会话加载本工具：把 `HOOK` 设为 `prompt-translate` 目录，然后运行 `pi -e "$HOOK/pi/index.ts"` 或 `claude --plugin-dir "$HOOK/claude-code"`。不要同时通过两个入口加载同一个集成。

```sh
npm run check:literals   # 校验生成的 Claude 扫描器与共享源码一致
npm test                 # Node 测试，以及真实 Pi 与 Claude Code 对本地 HTTP fixture 的测试
npm run test:claude      # 校验 Claude Code 插件并运行它的 mod 测试
npm run test:all         # 以上两项；完整验证需要两个 agent 都已安装
npm run test:coverage    # Node 模块的覆盖率；范围另有说明
bash -n install.sh
```

测试中的所有模型回复都来自本地 fixture，因此测试从不产生付费调用。安装器测试在临时的 home 和克隆目录中运行，覆盖四种已安装 agent 的组合、交互选择、重复运行、含空格的路径、迁移、冲突、格式错误的设置、备份和回滚。真实 agent 测试加载的是**安装器创建的入口**。

缺少 Pi SDK 或 Claude Code 时，相应的集成测试会跳过并注明；**跳过的测试不等于通过**。两个变量便于调试：

- `PI_SDK_PATH`：Pi SDK 的 `dist/index.js` 路径，用于 Pi 不在常规 managed 布局中的情况。
- `KEEP_TRANSLATION_TEST=1`：保留 Claude Code 集成测试的临时目录。

[测试文档](docs/testing.md)（英文）列出了完整的测试矩阵、最近一次的记录结果，以及尚未验证的范围。

## 延伸阅读

- [Claude Code 适配器](claude-code/README.zh-CN.md)：mod 在 Claude Code 中的工作方式。
- [Pi 适配器](pi/README.zh-CN.md)：扩展在 Pi 中的工作方式。
- [架构](docs/architecture.md)（英文）：源码布局、依赖规则和 worker 协议。
- [测试](docs/testing.md)（英文）：测试矩阵、记录结果和边界。
- [贡献指南](../../CONTRIBUTING.md)（英文）：如何提出修改；中英文 README 同步维护。

## 许可证

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。
