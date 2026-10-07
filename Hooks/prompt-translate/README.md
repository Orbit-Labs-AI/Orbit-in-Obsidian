# Prompt Translate

**用中文表达需求，向主模型提交英文；需要时，把模型回答翻译成中文供阅读。**

Prompt Translate 是 [Orbit Tools](../../README.md) 中的双向翻译 hook，支持 **Pi** 和 **Claude Code Mods**。它将翻译请求与主对话分开：输入译文可以替换实际提交的提示词，输出译文则只显示和本地保存，不进入主模型上下文。

- 源码目录：`Orbit Tools/Hooks/prompt-translate/`
- 默认：**输入翻译、历史复用开启**；语言附加要求、输出回译关闭。
- 依赖：**Node.js ≥ 22.19**；已安装并配置好模型 / 认证的 Pi。没有需要另外安装的 npm 依赖。
- 已验证宿主：**Pi 1.0.4、Claude Code 2.1.292**。Claude 接入依赖该版本提供的 Mods API；不要把旧版普通 hooks 当作等价替代。

## 目录

- [功能与工作方式](#功能与工作方式)
- [安装与接入](#安装与接入)
- [日常使用：命令与快捷键](#日常使用命令与快捷键)
- [完整配置参考](#完整配置参考)
- [独立 CLI 与集成接口](#独立-cli-与集成接口)
- [数据保存与隐私](#数据保存与隐私)
- [限制与故障排查](#限制与故障排查)
- [测试与代码结构](#测试与代码结构)
- [卸载](#卸载)

## 功能与工作方式

### 一张表看懂

| 能力 | 默认状态 | 行为 |
|---|---|---|
| 输入翻译 | 开启 | 中文正文先翻译成英文，再交给主模型；英文和字面量中的中文可以本地跳过 |
| 历史译文复用 | 开启 | 再次提交完全相同的原文时，直接使用已保存译文，不重复调用翻译模型 |
| 输入翻译开关 | 可随时切换 | 关闭后，直接发送用户原文，也不附加语言要求 |
| 语言附加要求 | 关闭 | 在成功的输入译文后附加“英文推理、中文最终回答”的英文指令 |
| 最终输出回译 | 关闭 | 将模型已经生成的最终可见文本翻译为中文，另行显示，不替换原始回答 |
| 本地双语记录 | 自动 | 保存原文、译文、实际提交文本及请求元数据，用于检查和恢复 |

### 输入和输出走不同的路径

```text
用户原文
  ├─ 输入翻译关闭 ──────────────────────────────→ 主模型收到原文
  ├─ 英文 / 仅字面量含中文 ─────────────────────→ 主模型收到原文
  └─ 需要翻译的中文正文
       ├─ 历史命中 → 直接复用英文译文
       └─ 历史未命中 → 独立翻译请求
                         ↓
              双语预览 + 可选的语言附加要求
                         ↓
                    主模型收到英文

主模型最终回答 ────────────────────────────────→ 原始回答保持不变
  └─ 输出回译开启且存在需翻译的正文
       → 独立翻译请求 → 中文译文仅显示、本地保存，不送回主模型
```

**输入翻译失败会阻止该次提交**，不会自动回退为发送中文原文。需要直接发原文时，请显式关闭输入翻译。**输出回译失败则保留原始回答**，不会让主模型重新生成。

### 保留历史，同时减少模型调用

hook 不替换输入编辑器、不改写用户输入历史，也不把英文译文填回输入框。译文有自己的独立历史。

复用依据是“**完整原文 + 翻译规则版本**”：

- 空格、换行和标点都参与匹配；编辑过的提示词不算同一个输入。
- 成功译文可跨会话复用，Pi 与 Claude 共享同一配置目录下的译文历史。
- 翻译失败、被截断或未完成的结果不会作为成功缓存。
- 附加语言要求在缓存命中后再拼接，不会重复叠加，也不会因切换这个选项而重新翻译。
- 更换主模型不会自动作废旧译文；有版本标记的缓存按翻译规则版本隔离。缺少标记的旧 Pi 记录仍可兼容导入或从活动分支复用。
- 每次复用仍保存新的提交轨迹，并标记 `reused: true`，不重复记为一次新的翻译用量。

### 代码和字面量保护

翻译前会遮蔽、翻译后会校验并原样恢复：

- Markdown 代码块与行内代码；
- HTTP / HTTPS URL；
- 明确的 `@file` 引用；
- `/`、`./`、`../`、`~/` 开头的路径。

其他必须保持原样的字符串、裸相对路径，请放进反引号，例如：

```text
请检查 `src/组件.ts`，保留字符串 `你好`，不要修改文件。
```

如果模型遗漏、修改或重排了保护标记，输入翻译会失败并阻止提交。图片继续由宿主转交主模型，不送给翻译模型；本工具不做 OCR，也不翻译附件文件的内容。

## 安装与接入

### 1. 准备源码和本地配置

以下命令以仓库放在 `~/Projects/Orbit Tools` 为例。路径包含空格，务必保留引号：

```sh
HOOK="$HOME/Projects/Orbit Tools/Hooks/prompt-translate"

# 只在配置不存在时创建，不覆盖自己的已有设置。
if [ ! -f "$HOOK/config.json" ]; then
  cp "$HOOK/config.example.json" "$HOOK/config.json"
fi
```

`config.example.json` 是提交到 Git 的默认示例；实际使用的 `config.json` 被 Git 忽略。未创建配置文件时，代码也会使用内置默认值。

先确认 Pi 已能通过自己的模型配置和认证正常调用模型。即使只给 Claude Code 使用，本工具的翻译后端仍然是 Pi；不需要把 API 密钥复制到本目录。

### 2. 建立稳定的加载入口

推荐让旧的全局安装路径指向仓库源码，使现有设置、Claude worker 和命令行入口都保持稳定：

```sh
mkdir -p "$HOME/.agents/hooks" "$HOME/.local/bin"
ln -s "$HOOK" "$HOME/.agents/hooks/prompt-translate"
ln -s "$HOME/.agents/hooks/prompt-translate/control.mjs" \
  "$HOME/.local/bin/agent-translate"
```

**这些链接只需创建一次。已有同名目录或链接时不要强制覆盖；先检查其指向。** `~/.local/bin` 应在 `PATH` 中，否则使用完整路径调用 `agent-translate`。

本机从旧目录迁移到 Orbit Tools 时，已经建立：

```text
~/.agents/hooks/prompt-translate
    → ~/Projects/Orbit Tools/Hooks/prompt-translate
```

源码只有仓库中这一份；原有配置和译文历史已保留，旧入口继续有效。Node 入口支持通过目录符号链接执行。

### 3. 接入 Pi

在 `~/.pi/agent/settings.json` 的**现有** `extensions` 数组中加入下面一项，不要覆盖整个设置文件：

```json
{
  "extensions": ["~/.agents/hooks/prompt-translate/pi.ts"]
}
```

已在运行的 Pi 中执行 `/reload`；新会话会自动加载。也可以直接配置仓库中的 `pi.ts` 绝对路径，但不要同时注册两个指向同一扩展的入口。

### 4. 接入 Claude Code

```sh
mkdir -p "$HOME/.claude/skills"
ln -s "$HOME/.agents/hooks/prompt-translate/claude-code" \
  "$HOME/.claude/skills/local-translation"
```

启动新会话，并检查：

```sh
claude plugin details local-translation
```

正常会识别为 `local-translation@skills-dir`。这是一个带 hooks 模块的**插件目录**，不是把译文插入提示词的普通 skill。第二个 Claude 账号应在其配置目录的 `skills/` 下使用同样入口；如果两账号共享 `skills/` 目录，只需安装一次。

临时开发加载也可以使用：

```sh
claude --plugin-dir "$HOOK/claude-code"
```

选择一种加载方式即可，不要在已经自动发现插件的账号中再重复用 `--plugin-dir` 加载。Mods API 的实现说明与兼容性细节见 [Claude 专项文档](claude-code/README.md)。

## 日常使用：命令与快捷键

### 会话内开关

| 功能 | Pi / Claude 通用命令 | Pi 快捷键 | Claude 按钮热键 |
|---|---|---|---|
| 输入翻译 | `/translate [on\|off\|toggle\|status]` | **Ctrl+Alt+T** | **1** |
| 附加语言要求 | `/translate-language [on\|off\|toggle\|status]` | **Ctrl+Alt+L** | **2** |
| 输出回译 | `/translate-output [on\|off\|toggle\|status]` | **Ctrl+Alt+Y** | **3** |

- 不带参数等同于 `toggle`；`status` 只查询，不切换。
- `/translate status` 会显示三个开关；Claude 还提供 `/translation-status`。
- 命令和按钮不会启动主模型调用，不改写输入框内容。
- 三个开关独立：可以关闭输入翻译，同时继续回译输出。
- 修改作用于之后的输入 / 最终回答处理边界，不追溯改写已经发生的对话。

**Claude 的快捷键方式与 Pi 不同**：输入框为空时，按数字并稍停；或先按 **Ctrl+X，再按 Tab** 聚焦输入框上方按钮区，然后按 1 / 2 / 3。按钮也支持鼠标点击。当前 Mods API 没有任意自定义全局 Ctrl 组合键的注册接口，因此没有覆盖用户现有键位。调查问卷占据按钮区或按钮区隐藏时，请使用命令。

例如，保留输入翻译，同时开启语言要求和输出回译：

```text
/translate-language on
/translate-output on
```

需要临时发送原文时，先执行 `/translate off`，发送提示词，再用 `/translate on` 恢复。

### 修改全局默认值

`agent-translate` 只管理配置，不负责接收和翻译提示词：

```sh
agent-translate                         # 等同于 status
agent-translate status
agent-translate input on
agent-translate language on
agent-translate output off
agent-translate cache off
```

完整语法：

```text
agent-translate status
agent-translate <input|language|output|cache> [on|off|toggle|status]
```

指定功能但不指定动作时，默认切换。它修改本地 `config.json`，不修改其他配置字段；会话内命令产生的覆盖值优先于这些全局默认值。

## 完整配置参考

### `config.json` 的全部字段

配置在相关操作时按需读取，修改后通常不需要重载扩展。默认配置如下：

```json
{
  "enabled": true,
  "cacheEnabled": true,
  "appendLanguageInstruction": false,
  "outputEnabled": false,
  "provider": null,
  "model": null,
  "timeoutMs": 30000
}
```

| 字段 | 类型 / 允许值 | 默认值 | 作用 |
|---|---|---|---|
| `enabled` | `boolean` | `true` | 输入翻译总开关。关闭后原文直通，且不添加语言附加要求；不影响输出回译 |
| `cacheEnabled` | `boolean` | `true` | 允许复用成功的输入译文。关闭时也不从 Pi 当前分支的旧翻译记录复用；不会删除已有历史 |
| `appendLanguageInstruction` | `boolean` | `false` | 仅在成功翻译或复用的输入译文后拼接下面的语言要求 |
| `outputEnabled` | `boolean` | `false` | 独立开启最终可见文本的中文回译；不改写主模型原始回答 |
| `provider` | 非空字符串或 `null` | `null` | Pi 中已配置的翻译 provider 名称。必须与 `model` 同时指定或同时为 `null` |
| `model` | 非空字符串或 `null` | `null` | 对应 provider 中已配置的模型 ID。输入和输出翻译共用此选择，不修改主模型 |
| `timeoutMs` | 整数，`1`–`120000` 毫秒 | `30000` | 单次独立翻译请求的超时。使用独立 Pi 子进程时包含其启动时间；不是主 agent 整轮工作的时限 |

`provider` 和 `model` 都为 `null` 时：

- **Pi 扩展**使用当前会话选中的 Pi 模型。
- **Claude worker / 独立 CLI**使用 Pi 的全局默认模型，而不是 Claude 当前对话的模型。

可以指定已配置的快速模型以降低延迟和成本；请填写真实存在的 provider 名称和模型 ID。布尔字段必须使用 JSON 的 `true` / `false`，不能使用字符串 `"true"`。无效的类型、超时范围或不完整的模型覆盖会报错。

### 语言附加要求的准确内容

```text
Use English for intermediate reasoning. Write your final response in Simplified Chinese.
```

它是代码中的固定文本，目前没有自定义模板参数。它只附加到**成功的英文输入译文**后：英文直通、仅字面量包含中文、输入翻译关闭时都不会附加。

记录中的 `translated` 是未加后缀的译文，`submitted` 是加完后缀的实际提交文本。这是一项提示约定，不能保证服务商隐藏推理的实际语言，也不要求模型公开 chain-of-thought；不会修改 agent 的 thinking level。

### 配置覆盖顺序

从低到高：

1. 代码内置默认值；
2. `config.json`，或环境变量指定的配置文件；
3. 当前会话的三个模式开关；
4. `AGENT_TRANSLATE_DISABLE=1`，强制关闭输入翻译。

会话模式只覆盖 `enabled`、`appendLanguageInstruction`、`outputEnabled`。缓存、模型和超时仍来自配置文件。Pi 的模式跟随会话活动分支保存；Claude 按 session ID 保存，避免新会话继承另一个会话的临时开关。

### 环境变量

| 变量 | 默认 / 用法 | 影响范围 |
|---|---|---|
| `AGENT_TRANSLATE_CONFIG` | 未设置时读取源码目录旁的 `config.json`；建议填写绝对路径 | 选择共享配置文件，也决定相邻的 `history/`、`claude-sessions/` 目录位置；不会搬迁已有数据 |
| `AGENT_TRANSLATE_PI` | 未设置时优先 `~/.pi/agent/bin/pi`，否则使用 `PATH` 中的 `pi` | 为独立 CLI / Claude worker 指定 Pi 可执行文件；Pi 扩展使用进程内模型调用，不用这个变量 |
| `AGENT_TRANSLATE_DISABLE` | 值为 `1` 时强制关闭输入翻译 | 优先于会话开关；不会关闭独立的输出回译 |
| `AGENT_TRANSLATE_NO_PERSIST` | Claude 中设为 `1` 时，关闭本工具的共享译文缓存、侧写轨迹持久化与模式存储写入 | 与 Claude 的 `--no-session-persistence` 一起使用；不替代宿主自己的持久化设置。Pi 的 `--no-session` 已单独处理 |
| `PI_SDK_PATH` | 可选，指向 Pi SDK 的 `dist/index.js` | 仅用于 Pi 集成测试；未指定时尝试发现本机 managed Pi 安装 |
| `KEEP_TRANSLATION_TEST` | 值为 `1` 时保留 Claude 集成测试临时目录 | 仅用于调试测试；正常测试会清理临时目录 |

`HOME` 也是 Claude 插件定位默认 worker 的基础。这里列出的变量不包含 Pi / Claude 本身的认证和宿主配置变量；这些仍由对应宿主管理。

### Claude 插件参数

插件只有一个额外选项：

| 参数 | 类型 | 默认值 | 作用 |
|---|---|---|---|
| `bridgePath` | 字符串 | `""` | 留空时使用 `$HOME/.agents/hooks/prompt-translate/bridge.mjs`；可改为任意安装位置的 worker **绝对路径** |

例如，在已通过 `skills/` 安装的插件中修改它：

```sh
printf '%s\n' '{"bridgePath":"/absolute/path/to/Orbit Tools/Hooks/prompt-translate/bridge.mjs"}' |
  claude plugin configure local-translation@skills-dir --values-stdin
```

使用稳定目录链接时无需设置。通过 `--plugin-dir` 加载的插件 ID 是 `local-translation@inline`，不是 `@skills-dir`。修改插件参数后重启 / 重新加载插件。

## 独立 CLI 与集成接口

### 文本 / JSON 翻译 CLI

```sh
# stdout：翻译后的文本；stderr：双语预览。
printf '%s' '请解释这个函数，不要修改文件。' |
  node "$HOME/.agents/hooks/prompt-translate/cli.mjs"

# stdout 只输出 JSON，便于其他客户端接入。
printf '%s' '请检查代码。' |
  node "$HOME/.agents/hooks/prompt-translate/cli.mjs" --json

node "$HOME/.agents/hooks/prompt-translate/cli.mjs" --help
```

| 结果 | 退出码 | 返回内容 |
|---|---|---|
| 翻译成功 | `0` | `status: "translated"`，包含 `text`，可带 `usage` |
| 本地跳过 / 显式关闭 | `0` | `status: "skipped"`，`text` 为原文 |
| 翻译失败 / 取消 | 非零 | JSON 结果不提供可提交的 `text`；纯文本模式不向 stdout 输出提示词 |

**调用方必须先检查退出码与状态，再提交文本**，不要盲目把翻译命令的管道接到 agent。CLI 是最小预提交适配器：本身不维护宿主会话历史、不附加语言后缀，也不执行输出回译；完整体验由 Pi / Claude 集成提供。

### Claude JSON worker

`bridge.mjs` 是插件内部使用的 JSON-stdin / JSON-stdout worker，通常无需手动调用。它复用同一翻译核心、历史和 Pi 后端。

| 输入字段 | 必填条件 | 说明 |
|---|---|---|
| `operation` | 必填 | `config`、`input` 或 `output` |
| `text` | `input` / `output` 时必填 | 当前要翻译的原文，不是整个会话 |
| `sessionId` | `input` / `output` 时必填 | 1–80 个英文字母、数字、`_`、`-`，用于本地会话轨迹归属 |
| `modes` | 可选 | 只接受三个布尔覆盖：`enabled`、`appendLanguageInstruction`、`outputEnabled` |
| `source` | 可选 | 输入来源标签，仅记录 |
| `imageCount` | 可选 | 附件数量，仅记录，不传入附件内容 |
| `turnId` | 可选 | 将输出翻译关联到对应的主模型回合 |

`config` 返回有效配置和是否允许本工具持久化；其他操作返回翻译状态，并在实际翻译或失败时携带记录数据 `data`。失败不得回退提交原文。开发自己的宿主时，也可直接调用 `core.mjs` 导出的 `translatePrompt` / `translateOutput`，自行注入独立模型调用与记录逻辑。

## 数据保存与隐私

### 什么会发给模型？

| 内容 | 独立翻译模型 | 主模型 |
|---|---|---|
| 需要翻译的当前中文提示词 | 是；字面量先遮蔽 | 正常翻译路径只收到英文结果；关闭输入翻译时收到原文 |
| 历史命中的输入 | 不再调用翻译模型 | 收到已保存的英文译文 |
| 可选语言要求 | 不需要重新翻译 | 开启时附在英文输入译文后 |
| 回译所需的最终可见回答 | 输出回译开启且需要翻译时发送 | 仍保留自己的原始回答 |
| 仅供阅读的中文输出译文 | 翻译模型生成的结果 | **不自动加入上下文** |
| 主对话历史、工具结果、隐藏思考块 | 不作为翻译请求的上下文发送 | 仍由主 agent 按原有逻辑管理 |

Claude / CLI 的独立 Pi 子进程禁用工具、扩展、MCP、skills、提示模板、上下文文件和会话持久化，并关闭其推理模式；不会递归启动 Claude，也不会解析或复制认证文件。Pi 扩展使用独立的模型请求，不继承主会话的 thinking level。

上下文隔离指正常的自动消息链路，不是文件访问权限隔离。用户如果主动要求 agent 读取本地日志，日志当然仍可成为该次工具读取的内容。

### 保存在哪里？

| 位置 | 内容 | Git 状态 |
|---|---|---|
| hook 的 `config.json` | 个人默认设置 | 忽略 |
| 配置目录旁的 `history/input.jsonl` | 成功原文 → 英文译文、规则版本与来源 | 默认位置被忽略 |
| 配置目录旁的 `claude-sessions/<session-id>.jsonl` | Claude 双语输入 / 输出、实际提交内容、时间戳、用量和关联 ID | 默认位置被忽略 |
| Pi 原生会话 JSONL | `prompt-translation`、`output-translation`、模式等非上下文 custom entries | 位于宿主会话目录，不在本仓库 |
| Pi 会话文件旁的 `prompt-translations/`、`output-translations/` | 每个会话的写前日志与处理结果 | 位于宿主会话目录，不在本仓库 |
| Claude 原生 transcript | 双语 system / informational 通知与原始主对话 | 位于宿主会话目录，不在本仓库 |
| Claude 私有插件 store | 按 session ID 保存的模式覆盖值 | 位于宿主插件目录，不在本仓库 |

这些记录包含**明文**提示词和回答。新建的缓存 / 日志目录权限为 `0700`，文件为 `0600`，日志追加会刷盘。自定义 `AGENT_TRANSLATE_CONFIG` 后，如把运行记录放进另一个仓库，请自行添加相应忽略规则。

- `started` 而没有结果，表示翻译被中断或未完成。
- `translated` 只表示翻译完成，不表示后续主 agent 整轮完成，也不保证另一个插件接受了提交。
- Pi 可能在首个对话消息前不创建原生会话文件；失败的第一次输入仍可留在侧写日志中。
- Pi `--no-session` 不写外部日志，仅使用内存缓存。Claude 的 Mods API 无法读取 `--no-session-persistence` 这个 CLI 开关，因此还需同时设置 `AGENT_TRANSLATE_NO_PERSIST=1`。

### 导入旧译文、清缓存和删除数据

```sh
# 导入本机默认 Pi 会话目录中的旧双语记录；不会修改原会话。
node "$HOME/.agents/hooks/prompt-translate/import-history.mjs"

# 或明确指定另一个 Pi 会话目录。
node "$HOME/.agents/hooks/prompt-translate/import-history.mjs" "/absolute/path/to/pi/sessions"
```

导入是幂等的，不会重复添加已有成功译文。删除 `history/input.jsonl` 可清除共享缓存，但 Pi 当前分支仍可能保留旧译文；若要强制新翻译，使用 `agent-translate cache off`。

**删除一个宿主会话不会自动删除侧写日志和共享缓存副本。** 要彻底清除某段输入，应同时处理这些副本。卸载插件也不会自动删除数据。升级 / 迁移不会追溯删除旧会话中原本就已进入主模型上下文的中文消息。

## 限制与故障排查

| 现象 / 问题 | 原因或处理方法 |
|---|---|
| 输入翻译失败，提示没有发送 | 检查 Pi 登录、provider / model、网络和超时；修复后重试。确需直发原文时使用 `/translate off` |
| 修改全局配置后，会话行为没有改变 | 当前会话可能有覆盖值；用会话命令显式调整，或在新会话中使用新默认值 |
| 输出已经是中文，还偶尔调用回译 | 检测的是未保护正文中的拉丁字符；中文中夹带英文术语也可能触发 |
| Claude 没有 `/translation-status` | 检查插件是否加载以及版本；安全模式、bare 模式、禁用 hooks、工作区信任或组织策略可能阻止 Mods |
| Claude 插件清单显示 `Hooks (0)` | 清单可能只统计旧式 settings hooks；使用 `claude plugin validate` 查看模块注册的事件 |
| 快捷键没反应 | Pi 取决于终端是否上报对应组合键；Claude 需空输入框或聚焦按钮区。命令可以作为替代 |
| 迁移后出现空 stdout / worker JSON 错误 | 检查旧链接指向、`bridgePath` 与 Node 入口版本；本实现已为目录符号链接补充入口判断与测试 |
| 模板展开或其他插件后来又加入中文 | 本 hook 处理的是自己接收到的输入，不改写后续模板 / 工具 / 其他插件产生的全部内容 |

其他边界：

- 输入检测基于 Han 字符，日文汉字也可能匹配；不是通用语言分类器。
- 输出回译处理完整的最终可见文本，不翻译隐藏思考块、工具调用或中途被截断的回答。每次需要回译时通常会额外产生一次模型调用。
- 普通 `UserPromptSubmit.additionalContext` 不能替换原提示词；本项目没有提供把中文原文和英文译文一起塞入上下文的伪替代方案，也没有安装 Codex hook。
- Claude 2.1.292 在 `-p` 模式下，仅在 `turn.complete` 追加通知可能错过最后一次落盘。本插件在完整的 provider `end_turn` 结束后、最后落盘前追加，并原样转发输出流。无 provider step 的特殊合成回答仍使用 fallback；其侧写日志持久化，原生通知是否落盘受宿主边界影响，详见 [Claude 专项说明](claude-code/README.md)。
- 本工具使用宿主当前权限，并非沙箱；隔离翻译请求不等于隔离文件系统权限。

## 测试与代码结构

```sh
cd "$HOME/Projects/Orbit Tools/Hooks/prompt-translate"
npm test
npm run test:claude
```

测试全部使用本地 fixture，不调用付费模型。覆盖内容包括：字面量保护、超时 / 取消、失败阻断、旧译文导入、准确缓存匹配、模式切换、真实 Pi / Claude 请求、会话恢复后的上下文隔离，以及包含空格和符号链接的安装路径。

没有安装 Pi SDK 或 Claude 时，对应的 Node 集成测试会跳过，不能把“跳过”当作已验证该宿主。`test:claude` 需要实际安装 Claude；其 2.1.292 原生测试 kit 尚不能 stub `$.session.append`，该部分由真实二进制 + 本地 HTTP 服务测试覆盖。

| 文件 / 目录 | 职责 |
|---|---|
| `core.mjs` | 检测、字面量保护、翻译规则、超时、输入 / 输出翻译接口 |
| `history.mjs`、`import-history.mjs` | 成功译文缓存、旧记录导入 |
| `trace.mjs`、`preview.mjs` | Pi 侧写轨迹、显示格式 |
| `pi.ts`、`pi-input.mjs`、`pi-output.mjs`、`pi-controls.mjs` | Pi 事件、渲染、三个开关 |
| `cli.mjs` | 独立预提交翻译与隔离 Pi 子进程 |
| `bridge.mjs` | Claude 使用的 JSON worker |
| `control.mjs` | `agent-translate` 配置命令 |
| `claude-code/` | Mods 插件、原生测试、API 实现说明 |
| `test/` | 离线单元及真实宿主集成测试 |
| `config.example.json` | 可提交、可复制的完整默认配置 |

Claude 加载插件时会生成 `.claude-plugin/types/` 声明文件；它们由本机版本决定，不提交到 Git，也无需从其他机器复制。

## 卸载

1. Pi：从设置的 `extensions` 中移除此扩展入口，然后执行 `/reload`。
2. Claude：移除对应账号 `skills/local-translation` 的**符号链接**，然后重启。
3. 不再需要全局命令时，移除 `~/.local/bin/agent-translate` 的符号链接。
4. 确认没有其他宿主还使用它之后，再决定是否移除稳定入口 `~/.agents/hooks/prompt-translate`。

这些步骤不删除源码、配置、缓存或轨迹。不要为了卸载而直接删除仍被其他宿主使用的仓库目录；需要清理数据时，请按上面的存储表分别处理。
