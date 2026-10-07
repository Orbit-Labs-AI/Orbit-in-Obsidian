# Prompt Translate

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](#安装与接入)

**用中文表达需求，向主模型提交英文；需要时，把模型回答翻译成中文供阅读。**

[Orbit Tools](../../README.zh-CN.md) 的双向翻译 hook，支持 **Pi** 和 **Claude Code Mods**。输入译文替换实际提交的提示词，输出译文只显示和保存，不进入主模型上下文。

- 默认：输入翻译、历史复用开启；语言附加要求、输出回译关闭。翻译使用会话当前模型，thinking level 为 `medium`。
- Node.js **≥22.19**；已验证 Pi **1.0.4**、Claude Code **2.1.292**。
- **两个 agent 可以独立使用**：Pi 使用自己的模型；Claude 默认使用自己的隔离 completion API，**不再必须安装 Pi**。Claude 也可显式选择旧 Pi 后端。
- 没有 npm 运行依赖；安装器不下载 agent、不复制认证、不调用付费模型。

## 文档导航

- [安装与接入](#安装与接入)
- [功能与工作方式](#功能与工作方式)
- [命令与快捷键](#命令与快捷键)
- [完整配置参考](#完整配置参考)
- [CLI 与集成接口](#cli-与集成接口)
- [数据保存与隐私](#数据保存与隐私)
- [测试](#测试)
- [故障排查与限制](#故障排查与限制)
- [卸载](#卸载)
- [详细目录与架构规范](docs/architecture.md)
- [测试矩阵、验证结果与边界](docs/testing.md)
- [Pi 专项说明](pi/README.zh-CN.md) / [Claude 专项说明](claude-code/README.zh-CN.md)
- [许可证](#许可证)

## 安装与接入

### 一键安装

在下载 / 克隆仓库后运行：

```sh
cd "$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
./install.sh
```

也可从任意目录执行：

```sh
bash "$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate/install.sh"
```

| 本机检测结果 | 默认动作 |
|---|---|
| 只有 Pi | 自动安装 Pi hook，不修改 Claude 目录 |
| 只有 Claude Code | 自动安装 Claude hook；默认原生后端不依赖 Pi |
| 两者都有 | 交互选择 `1` Pi / `2` Claude / `3` 两者 / `0` 取消 |
| 两者都没有 | 报错，退出码 `1`；不创建配置、链接、备份或安装目录 |

检测 `PATH` 中可执行文件，并兼容 Pi 的 `~/.pi/agent/bin/pi`、Claude 的 `~/.local/bin/claude` / `~/.claude/local/claude`。通过 `--version` 检查所选宿主版本；不把仅有配置目录误判为已安装。低于上述已支持版本、版本无法识别时拒绝安装。未选择的宿主不会被安装或升级。

### 非交互安装、预览与自定义目录

```sh
./install.sh --agent pi                 # 只安装 Pi
./install.sh --agent claude             # 只安装 Claude
./install.sh --agent both               # 两者都必须存在
./install.sh --yes                      # 两者存在时选两者；只有一个时仍选那个
./install.sh --agent both --dry-run     # 只打印计划，不写文件
./install.sh --help

# 第二个 Claude 账号；不修改默认账号目录
./install.sh --agent claude --claude-dir "$HOME/.claude-account2"

# 非默认 Pi 配置目录
./install.sh --agent pi --pi-dir "/absolute/path/to/pi-agent"
```

无 TTY 且两者都存在时，必须显式使用 `--agent` 或 `--yes`，不会擅自选择。`--yes` **不**绕过冲突和版本检查。

目录优先级：CLI `--pi-dir` / `--claude-dir` → `PI_CODING_AGENT_DIR` / `CLAUDE_CONFIG_DIR` → 默认目录。`AGENT_TRANSLATE_CONFIG` 可指定翻译配置文件；请使用绝对路径，并确保后续宿主进程也设置该变量。

安装器面向 macOS / Linux，当前实际验证平台为 macOS；Windows 安装被明确拒绝。需要 `node` 在 `PATH` 中，不需要 `sudo`。

### 安装器具体会做什么

1. 检查 Node、宿主版本、源码完整性及所有待修改路径；遇到冲突先报错，不半装另一个 agent。
2. 建立稳定目录链接与全局管理命令：
   ```text
   ~/.agents/hooks/prompt-translate → 当前源码目录
   ~/.local/bin/agent-translate     → 稳定目录/control.mjs
   ```
3. 仅当翻译配置不存在时，从 `config.example.json` 创建 `config.json`，权限 `0600`。已有偏好、历史与日志不覆盖。
4. Pi：合并现有 `settings.json` 的 `extensions` 数组，注册 `稳定目录/pi/index.ts`。保留其他字段 / 扩展，迁移并去重已知旧 `pi.ts` 注册。
5. Claude：建立 `<claude-dir>/skills/local-translation → 稳定目录/claude-code`。不修改普通 settings hooks，也不替换已有同名插件。
6. Pi 设置改变前保存**原始字节备份** `settings.json.prompt-translate.bak.<时间>.<随机值>`；设置文件原权限和已有文件符号链接保留。
7. 重复安装无变化；中途文件操作失败会回滚本次写入。不会强制覆盖无关文件、目录或冲突链接；设置在计划后发生变化时中止。

源码通过链接加载，**安装后不要删除仓库目录**。如果需要移动 checkout，须同步更新 `~/.agents/hooks/prompt-translate` 的链接目标及任何直接引用旧绝对路径的注册或环境变量，并重载 Pi / 重启 Claude；仓库内已有配置、历史与日志须原样保留，外部自定义数据路径无需随源码搬迁。存在旧实体安装目录或指向另一 checkout 的链接时，安装器会拒绝覆盖；请先备份配置 / 数据并手动解决冲突。

完成后：

- Pi：`/reload` 或重启，执行 `/translate status`。
- Claude：重启，执行 `/translation-status`；`claude plugin details local-translation` 应识别为 `local-translation@skills-dir`。
- 将 `~/.local/bin` 加入 `PATH` 后可运行 `agent-translate`；安装器不改 shell 启动文件。

### 从旧目录结构升级

旧 Pi 根目录 `pi.ts` 已移至 **`pi/index.ts`**；所有 Pi 实现均在 `pi/` 内，不保留根目录 hook shim。运行安装器会迁移当前所选 Pi 配置中的旧路径。其他手动注册、项目级配置、外部调用方须自行更新。

Claude 插件目录仍为 `claude-code/`，worker 从根目录移至 **`claude-code/bridge.mjs`**。默认插件参数无需调整；如果曾手动配置非空 `bridgePath`，须将它改为新 worker 的绝对路径。公共 `cli.mjs`、`control.mjs`、`import-history.mjs` 命令路径保留。

Claude 新默认是 `claudeBackend: "native"`。希望继续使用已有 Pi 翻译模型时，在原配置中加入 `"claudeBackend": "pi"`；安装器不会替你覆盖已有选择。

开发时可临时加载：`pi -e "$HOOK/pi/index.ts"` 或 `claude --plugin-dir "$HOOK/claude-code"`。不要同时以两个入口加载同一集成。

## 功能与工作方式

```text
用户原文
  ├─ 输入关闭 / 英文 / 仅字面量含中文 ──────────→ 原文交给主模型
  └─ 需翻译的中文正文
       ├─ 完整原文 + 规则版本命中历史 → 复用译文
       └─ 独立翻译请求 → 校验 / 恢复字面量
                            ↓
                 双语预览 + 可选语言要求 → 英文交给主模型

主模型最终可见回答 ──────────────────────────→ 原始回答保持不变
  └─ 输出回译开启 → 独立请求 → 中文译文仅显示 / 保存，不送回主模型
```

**输入翻译失败会阻止该次提交**，不会回退为发送中文。需要直发时，显式执行 `/translate off`。**输出翻译失败只保留原回答**，不触发重写或主模型重试。

### 轻微纠错，不改写

输入翻译提示词允许对正文中明显的拼写、语法错误、错别字、笔误做**最小纠正**。残缺输入仅在原文能明确确定缺漏措辞时轻微补全，否则保留片段或歧义，不猜测。

不得大幅修改、改写、润色或扩写；保留原意、语气、细节、否定、约束、列表和 Markdown。此规则仅作用于实际进行的输入翻译：**纯英文仍跳过**，输出回译规则不变。提示词约束不是对真实模型每次纠错质量的形式化保证。

### 字面量保护

翻译前遮蔽、翻译后校验每个标记恰好出现一次且未被修改（输入还须保持原顺序）并原样恢复：代码块、行内代码、HTTP(S) URL、`@file` 引用、`/` / `./` / `../` / `~/` 开头的路径。

其他必须逐字保持的字符串和裸相对路径请放在反引号中：

```text
请检查 `src/组件.ts`，保留字符串 `你好`，不要修改文件。
```

标记缺失、重复或被修改均使翻译失败，输入翻译中的标记重排也会失败；仅供显示的输出译文可按中文语序移动标记。图片由宿主原样交给主模型，不送去翻译；不做 OCR 或附件内容翻译。

### 历史复用

- 匹配完整原文和 `SYSTEM_PROMPT` 衍生的规则版本；空格、换行和标点均参与匹配，不模糊匹配。
- 只复用成功结果；截断、取消、失败不缓存。改翻译规则自动隔离有版本的旧缓存。
- Pi / Claude 共享同一配置目录下的成功输入缓存。换主模型 / 翻译后端不自动废除缓存。
- 语言后缀在缓存命中后拼接，不重复叠加；复用记录标记 `reused`，不重复计量用量。
- 不改编辑器内容或用户输入历史。Pi 只复用当前活动分支，不读已放弃分支。
- 无版本标记的旧 Pi 记录仍可导入 / 从当前分支复用；需要强制新翻译时关闭缓存。

## 命令与快捷键

| 功能 | Pi / Claude 命令 | Pi 快捷键 | Claude 按钮热键 |
|---|---|---|---|
| 输入翻译 | `/translate [on\|off\|toggle\|status]` | Ctrl+Alt+T | 1 |
| 英文推理 / 中文最终回答附加要求 | `/translate-language [on\|off\|toggle\|status]` | Ctrl+Alt+L | 2 |
| 最终输出回译 | `/translate-output [on\|off\|toggle\|status]` | Ctrl+Alt+Y | 3 |

无参数等同 `toggle`，`status` 不修改状态；Claude 另有 `/translation-status`。三个开关独立，命令不启动主模型调用。Pi 状态跟随活动分支，Claude 状态按 session ID 隔离。

Claude：输入框为空时按数字并稍停，或 **Ctrl+X，再 Tab** 聚焦上方按钮区后按数字；也支持鼠标。调查问卷占据 / 隐藏按钮区时使用命令。不覆盖用户的全局键位。

全局默认值：

```sh
agent-translate                        # status
agent-translate input on
agent-translate language on
agent-translate output off
agent-translate cache off
# agent-translate <input|language|output|cache> [on|off|toggle|status]
```

仅修改指定字段；会话内模式覆盖优先。不负责翻译文本，不改其他 agent 设置。

## 完整配置参考

`config.json`（Git 忽略），缺省时采用内置默认值：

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

| 字段 | 类型 / 默认值 | 作用 |
|---|---|---|
| `enabled` | boolean / `true` | 输入总开关；关闭时原文直通且无语言后缀 |
| `cacheEnabled` | boolean / `true` | 成功输入历史复用；关闭不删除历史 |
| `appendLanguageInstruction` | boolean / `false` | 仅成功输入译文附加语言要求 |
| `outputEnabled` | boolean / `false` | 仅显示的最终输出回译 |
| `provider`, `model` | 非空字符串或 `null`，默认均 `null` | **Pi 后端**模型覆盖；须同时指定或同时为 `null` |
| `claudeBackend` | `"native"` / `"pi"`，默认 `"native"` | Claude 使用自身 completion API，或显式使用已安装 Pi |
| `claudeModel` | 非空字符串或 `null` / `null` | Claude 原生翻译模型。`null` 跟随会话当前模型，包括 `/model` 切换；填写别名或完整 ID 则固定使用该模型，并受 Claude 模型允许列表检查 |
| `thinkingLevel` | `"low"`、`"medium"`、`"high"`、`"xhigh"`、`"max"` / `"medium"` | 翻译的 thinking level，独立于会话自身的设置：Claude 为 effort，Pi 为 reasoning level |
| `timeoutMs` | 整数 `1`–`120000` / `30000` | 隔离翻译请求上限；Pi 子进程模式包含启动时间 |

默认情况下，两个宿主都使用**会话当前选择的模型**翻译，但 thinking level 取 `thinkingLevel`，而不是会话自身的设置：会话为 `max` 时，翻译使用同一模型的 `medium`。每次请求都会重新读取模型，因此会话中途切换模型时翻译模型也随之切换。Pi 侧会按模型支持的档位截断 `thinkingLevel`，方式与 Pi 截断会话自身档位相同；不支持 reasoning 的模型不发送 reasoning 选项。Claude 对不接受 effort 的模型会忽略该参数。

Pi 的 `provider` / `model` 覆盖只替换 Pi 翻译所用的会话模型。独立 CLI 与 Claude 的 Pi 后端没有会话模型，使用 **Pi 全局默认模型**（或上述覆盖），并以 `thinkingLevel` 作为 `--thinking`。Claude 原生模式忽略 Pi 的 `provider` / `model`，仅在设置了 `claudeModel` 时使用它，不会复制 Pi 的凭据。

Claude 原生调用无工具、无历史，effort 取 `thinkingLevel`，输出上限 32000 tokens（与 thinking 共用）；API 不暴露 stop reason，因此必须收到请求专属的末尾完成标记才接受结果，防止截断译文进入主模型。标记在显示 / 缓存前移除。超长翻译可能失败，须拆分输入或显式使用 Pi 后端，不会提交半截结果。

语言后缀固定为：

```text
Use English for intermediate reasoning. Write your final response in Simplified Chinese.
```

只附加到成功翻译 / 复用的输入；英文直通、仅字面量含中文、输入关闭时不附加。`translated` 为纯译文，`submitted` 为实际带后缀文本。它不修改 thinking level，也不要求模型公开隐藏推理。

配置优先级：内置默认 → 配置文件 → 当前会话三个模式覆盖 → `AGENT_TRANSLATE_DISABLE=1` 强制关闭输入。配置按请求读取，无需为配置文件变化重载；**代码 / 路径变化需要重载或重启**。

### 环境变量与插件选项

| 变量 / 参数 | 用法 |
|---|---|
| `AGENT_TRANSLATE_CONFIG` | 翻译配置绝对路径，同时决定相邻历史 / Claude 侧写日志位置 |
| `AGENT_TRANSLATE_DISABLE=1` | 强制关闭输入，优先于会话覆盖；不关闭输出 |
| `AGENT_TRANSLATE_NO_PERSIST=1` | Claude 不写本工具的历史、侧写日志、模式 store；模式留在内存。应与 Claude `--no-session-persistence` 一起用 |
| `AGENT_TRANSLATE_PI` | 显式 Pi 可执行路径，仅独立 CLI / Claude 的 Pi 后端使用 |
| `PI_CODING_AGENT_DIR` | Pi 自身配置目录；安装器遵循此目录 |
| `CLAUDE_CONFIG_DIR` | Claude 自身配置目录；安装器遵循此目录 |
| `HOME` | 稳定源码链接、命令及默认 agent 目录的基础 |
| `PI_SDK_PATH` | 测试用 Pi SDK `dist/index.js` 路径；默认发现 managed 安装 |
| `KEEP_TRANSLATION_TEST=1` | 保留 Claude 集成测试临时目录供调试 |
| Claude 插件 `bridgePath` | 默认空，使用 `$HOME/.agents/hooks/prompt-translate/claude-code/bridge.mjs`；非默认安装可配置 worker 绝对路径 |

`bridgePath` 配置示例（安装方式不同会改变插件 ID）：

```sh
printf '%s\n' '{"bridgePath":"/absolute/path/to/prompt-translate/claude-code/bridge.mjs"}' |
  claude plugin configure local-translation@skills-dir --values-stdin
```

不在原生 Claude completion 中读取 Pi 配置 / 认证；需要 Pi 后端时，仍由 Pi 自己管理认证。安装器不验证付费模型登录，安装后须确认相应 agent 本身能正常工作。

## CLI 与集成接口

公共 CLI 路径保留，**独立 CLI 仍需要 Pi**；只有 Claude 插件内部可用 Claude 原生 completion：

```sh
HOOK="$HOME/.agents/hooks/prompt-translate"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs" --json
node "$HOOK/cli.mjs" --help
```

纯文本模式：stdout 为可提交文本、stderr 为双语预览。JSON 模式 stdout 只有 `{status,text?,error?,usage?}`。成功 / 本地跳过退出 `0`；失败 / 取消退出非零，**没有可提交的 `text`**。调用方必须检查状态与退出码，不能盲目管道提交。CLI 不附加后缀、不维护宿主会话历史、不进行输出回译。

开发其他宿主时，调用 `shared/core.mjs` 的 `translatePrompt` / `translateOutput`，注入独立 completion 与持久化逻辑。输入失败必须阻断。输出译文不得写入主模型上下文。

Claude 内部 JSON worker 为 `claude-code/bridge.mjs`：`config` 查询、`input` / `output` 准备或完成翻译、`finish` 校验原生 completion。原生模式可能先返回 `prepared`，**不是可提交结果**；插件须调用隔离 completion，再将 continuation / response 送回 `finish`。完整协议与依赖方向见[架构文档](docs/architecture.md)。

## 数据保存与隐私

| 位置 | 内容 |
|---|---|
| 配置目录旁 `history/input.jsonl` | 成功原文 → 英文译文、规则版本、来源；Pi / Claude 共用 |
| 配置目录旁 `claude-sessions/<session-id>.jsonl` | Claude 输入 / 输出的写前记录、译文、提交文本、翻译模型与 thinking level、用量、关联 ID |
| Pi 原生会话 JSONL | 非上下文 custom entries：双语记录及模式 |
| Pi 会话文件旁 `prompt-translations/`、`output-translations/` | 本工具拥有的写前日志与结果；不直接写宿主 JSONL |
| Claude 原生 transcript | 双语 system / informational notices；不是模型系统提示词 |
| Claude 私有插件 store | 按 session ID 隔离的三个模式覆盖 |

这是**明文记录**。新建日志目录 `0700`、文件 `0600`，追加会刷盘；默认位置被 Git 忽略。自定义配置 / 日志放到其他仓库时须自行加忽略规则。

独立翻译只接收当前待译文本（代码等先遮蔽），不接收主对话历史、工具结果、隐藏思考或图片。模型服务正常接收这些翻译请求；本地隔离不等于不发网络。输出原文始终保持在主对话中，中文回译仅显示 / 保存。

Pi `--no-session` 只保留内存记录与缓存。Claude 须同时使用 `--no-session-persistence` 和 `AGENT_TRANSLATE_NO_PERSIST=1`；Mods 无法读取前一个 CLI 开关。原生 completion continuation 只在 worker / 插件间通过内存及 stdin 传递，不落盘为额外票据。

`started` 无结果代表中断；`translated` 不代表主模型整轮成功。删除宿主会话不自动删除侧写 / 缓存。卸载、升级均不自动删除这些数据。

旧记录导入：

```sh
node "$HOOK/import-history.mjs"                  # 默认 ~/.pi/agent/sessions
node "$HOOK/import-history.mjs" "/path/to/sessions"
```

导入幂等、不修改原会话。删除共享 `history/input.jsonl` 不会删除 Pi 当前分支旧记录；强制重译用 `agent-translate cache off`。上下文隔离不是文件权限沙箱：用户主动让 agent 读取本地日志时，日志可进入那次工具上下文。

## 测试

```sh
npm test                 # Node 单元测试 + 真实 Pi / Claude 的本地 HTTP 集成
npm run test:claude      # 原生插件校验 + Claude Mods 测试
npm run test:all         # 以上两项；完整验证需两个宿主
npm run test:coverage    # Node 实现模块覆盖率，范围见测试文档
bash -n install.sh
```

所有模型响应由本地 fixture 提供，不调用付费模型。安装测试在临时 HOME / checkout 内运行，覆盖检测的全部四种组合、交互选择、幂等、路径含空格、迁移、冲突、损坏配置、备份及回滚。真实宿主测试会实际加载**安装器建立的入口**。

缺少 Pi SDK / Claude 时对应 Node 集成测试会明确跳过，**跳过不是已验证**。原生 Claude 测试需已安装该宿主。完整测试矩阵、实际结果、未覆盖的真实网络 / 模型质量边界见 [docs/testing.md](docs/testing.md)。

## 故障排查与限制

| 现象 | 处理 |
|---|---|
| 安装器找不到宿主 | 检查 `PATH`、可执行权限和 `pi --version` / `claude --version`；配置目录存在不等于安装完成 |
| 安装器提示冲突 | 检查同名实体目录 / 链接，不要强制覆盖；先备份再选择保留或迁移 |
| 安装后 Pi 仍找旧 `pi.ts` | 为实际使用的 `--pi-dir` 重新运行安装器；检查额外的项目级 / 命令行注册 |
| Claude worker 找不到 | 默认路径已改为 `claude-code/bridge.mjs`；检查非空 `bridgePath` 旧覆盖值 |
| 翻译失败，输入被阻止 | 检查所选后端登录、模型、超时、网络；确需直发时 `/translate off` |
| Claude 原生模型不可用 | 固定一个允许的 `claudeModel`，或明确选择 `claudeBackend: "pi"` 并安装 / 配置 Pi |
| `Prompt NOT sent: The loaded translation mod is out of date` | Claude Code 运行期间更新了 checkout；重启 Claude Code（所有使用该链接的账号） |
| 翻译变慢或超时 | 翻译使用会话模型及 `thinkingLevel`；可调大 `timeoutMs`、把 `thinkingLevel` 降为 `low`，或固定更快的 `claudeModel` / Pi `provider` + `model` |
| Claude 提示 incomplete / missing completion marker | 可能截断或模型不遵循格式；输入未提交，拆分重试或换后端 |
| 全局配置似乎无效 | 会话模式覆盖优先；查看 `/translate status` / `/translation-status` |
| 快捷键无效 | Pi 取决于终端组合键上报；Claude 需空输入或聚焦按钮区；用命令替代 |
| 输出含中文仍偶尔请求回译 | 检查的是未保护正文中的拉丁字符；夹带英文术语也可能触发 |
| Claude 列出 Hooks (0) | 清单可能只统计 classic hooks；用 `claude plugin validate` 查看 mod 事件 |

边界：Han 检测可能匹配日文汉字；不翻译隐藏思考、工具调用或未完成回答；其他模板 / 插件在此 hook 后添加的文本不在保证内。普通 `UserPromptSubmit.additionalContext` 不能安全替换原输入，本工具不提供这种伪替代，也没有 Codex hook。

Claude safe/bare 模式、禁用 hooks、工作区信任或组织策略可阻止插件加载。2.1.292 的输出 notice 在 `turn.step` 完成后、宿主落盘前追加；无 provider step 的特殊合成回合使用去重 fallback，原生 notice 是否落盘仍受宿主边界限制，详见 Claude 专项文档。

## 卸载

1. Pi：从实际 agent 目录 `settings.json` 的 `extensions` 中移除本工具的 `pi/index.ts` 条目，然后 `/reload` / 重启。
2. Claude：移除对应账号 `skills/local-translation` 的**符号链接**，然后重启。
3. 不再需要时移除 `~/.local/bin/agent-translate` 链接。
4. 确认没有其他宿主使用后，才移除 `~/.agents/hooks/prompt-translate` 链接或源码。

不直接删除整个 agent 配置目录，不把设置备份整体覆盖回已经有新修改的设置。上述步骤不会删除配置、译文历史或日志；按存储表单独清理数据。

## 文档维护

本指南须与 [README.md](README.md) 英文版同步维护。所有未来新增工具同样必须提供完整中英文 README；规范见 [CONTRIBUTING.md](../../CONTRIBUTING.md)（英文）。

## 许可证

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。
