# Translator for Claude Code

[English](./README.md) | 简体中文

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/translator?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/translator)

本目录是 [Translator](../README.zh-CN.md) 的 Claude Code 适配器，以名为 **`translator`** 的 Claude Code mod 形式提供。安装方法、全部设置和隐私说明见[主指南](../README.zh-CN.md)。本页说明该 mod 在 Claude Code 中的行为，以及背后的设计决定。

## 功能

- **翻译提示词。** `prompt.submit` hook 翻译你写的中文提示词，来源包括输入框、SDK、print 模式、远程控制、定时任务，以及以你的名义发送提示词的插件；随后让你键入的文本进入：`session.append` hook 把该行保存为英文，模型只读到这份英文，而 Claude Code 自己的提示词历史保留你的中文。该提示词 hook 直接放行其他插件的提示词、子 agent 消息、通知和斜杠命令行；专门的任务 hook 见下文。翻译失败时，提示词会被丢弃并显示 `Prompt NOT sent: …`。
- **提示词下方显示原文。** 你的提示词行显示模型收到的英文，中文原文绘制在其下方；Claude 工作期间你发送的提示词也是如此，在终端和 Claude Code 桌面应用中都一样。这只是绘制内容，从不进入任何请求。
- **中文回答。** 开启 Output 后，每个最终回答的中文译文绘制在回答下方，在终端和桌面应用中都一样。普通回答在轮次结束后翻译；伴随 `AskUserQuestion` 或 `ExitPlanMode` 的文本则在等待选择时翻译。问题和选项的译文单独绘制在保持原样的原生问题框上方，仅供显示。存储的回复、选项值和权限决定均不改变。
- **子 agent 任务与报告。** Input 还会在 `agent.spawn` 翻译中文任务提示词，包括嵌套、后台 agent 和队友，并在 `session.send` 翻译父循环发给子 agent 的后续任务。Output 翻译已完成的子 agent 报告，仅供显示：子 agent 的 transcript 行、匹配的 Agent 结果行和匹配的后台通知均可显示译文。返回给父 agent 的原始结果从不翻译或替换。
- **恢复后重新绘制。** 每处绘制都在会话的本地 journal 中关联到对应的 transcript 行，因此重启或恢复的会话会重新绘制；以新的 session ID 继续的对话（`/branch`、`--fork-session`、`← for agents`、桌面应用的 Rewind 或 Fork）也会。
- **会话运行期间的更新。** mod 的文件变化时，Claude Code 会重新加载它，即使在轮次进行中。翻译不会中断：轮次或翻译跨越重新加载的回答也只翻译一次并完成绘制。
- **设置面板。** `/translator` 打开一个每行都有热键的面板：`1` `2` `3` 切换 Input、Instruction 和 Output，`m` 和 `t` 切换模型和思考档位，`i` 编辑模型 ID，Esc 关闭。
- **像你自己的 skill 一样列出。** 通过安装器创建的 `skills/` 链接，Claude Code 还会读取 mod 旁边的 `SKILL.md`，因此在任何 hook 运行之前，`/translator` 就已出现在斜杠菜单中，包括桌面应用中新会话的菜单。该命令仍由 mod 自己回答，也从不提供给模型。
- **按钮行。** 输入框上方有 Input、Instruction 和 Output 按钮；翻译进行中还会出现 **Cancel translation**。它们没有按键，因此在输入框中键入的数字从不会按下它们。
- **安静的状态显示。** 输入框下方提示行的末尾显示简短状态，例如 `Translator · Input + Output` 或 `Translator · Input: translating…`。
- **原生翻译。** 每次新执行的输入翻译或每个回答分段调用隔离的 `$.model.complete`，API / 传输、空 / 不完整回复或超时最多重试一次，没有工具、历史记录、第二个 Claude 进程、AI 审核或修复调用；长回答的各部分最多四个同时发出。结束标记用于检查完成边界；在结束标记前被截断的回复，或过载、不可用的模型未能给出的回复，会再向另一个模型系列请求一次。另可选用 Pi 后端；回复失败向同一模型重试一次，拒绝后则换模型系列。取消和本地配置 / 存储 / 字面量错误不重试。
- **共享预检。** 两个方向都在调用模型前，由共享扫描器识别确定的字面量，包括未加引号的中文文件名、路径、标识符 / 设置和提及，并检查剩余正文。纯字面量输入 / 输出跳过，不调用翻译模型、不写翻译日志。引号内的中文正文仍可翻译；普通的 `OK` 输出会翻译。
- **记录。** 每次翻译还会生成一条模型从不读取的 transcript 通知，并在本地 journal 中记一行。Claude Code 原有的提示词行与原文同步展示时机保持不变。

## 环境要求

- **Claude Code 2.1.292 或更高版本**，仍为安装器现有的最低要求。**0.7.3** 于 **2026-10-29** 使用隔离的本地 fixture 在 CLI **2.1.312** 上验证，不调用付费模型，详见 [0.7.3 记录](../docs/testing.md#verification-record-for-073)（英文）。Claude 运行时行为和设置不变。0.7.2 新增的 `/translator usage` 命令及其辅助收据契约仅属于 Pi。0.7.0 的 CLI **2.1.302** 和桌面引擎 **2.1.299**（应用 **2.42304.0**）结果保留为历史记录，本次未重测桌面引擎。可选的 `agent.spawn` 和 `session.send` 注册带有保护；宿主不支持时不会禁用普通翻译，但对应的任务输入路径需要宿主提供这些事件。本次未重新验证旧的最低版本；[早期验证记录](../docs/testing.md#verification-record-for-0616)（英文）仍为历史记录。
- **Node.js 22.19 或更高版本。**
- **完整的 `translator` 目录**，而不只是本文件夹：worker（`bridge.mjs`）会导入 `../shared/`。
- **不需要** Pi。默认的原生后端通过 Claude Code 自身隔离的 `$.model.complete` API 翻译，不复制凭据，也不另外启动 Claude 进程。

## 安装

在 `translator` 目录中运行 `./install.sh --agent claude`，或直接运行 `./install.sh` 让它自动选择。安装器会把 mod 链接到 Claude Code 的用户 `skills/` 目录：

```text
<claude-config>/skills/translator  ->  ~/.agents/hooks/translator/claude-code
~/.agents/hooks/translator          ->  克隆目录中的 translator 目录
```

除非传入 `--claude-dir` 或设置了 `CLAUDE_CONFIG_DIR`，`<claude-config>` 默认为 `~/.claude`。要在另一个 Claude Code 账号中使用本 mod，用该账号的目录再运行一次安装器；每个账号各有一个指向同一份源码的链接。

然后启动新的 Claude Code 会话并检查：

- `/translator status` 显示三个开关，以及翻译模型和思考档位；`/translator` 打开原生设置面板。
- 输入 `/` 时会列出 `/translator`：Claude Code 把 mod 的 `SKILL.md` 当作你自己的一个 skill 读取。
- `claude plugin details translator` 显示 `translator@skills-dir`。其中的“Hooks (0)”只统计 classic settings hooks；`claude plugin validate` 会列出 mod 的事件。

无需修改其他任何设置：settings hooks、指令、权限规则、模型设置和快捷键都保持不变。

开发时为单个会话加载本 mod：

```sh
claude --plugin-dir /path/to/orbit-tools/Hooks/translator/claude-code
```

每次只使用一种加载方式：账号已经通过 `skills/` 链接发现本插件时，不要再加 `--plugin-dir`。以这种方式加载时，该文件夹不属于你自己的 skills；清单中的 `"skills": []` 让 Claude Code 不把 `SKILL.md` 当作插件自身的 skill 读取，`/translator` 由 mod 自行注册。mod 运行它自身目录中的 worker `claude-code/bridge.mjs`，因此开发副本从不运行已安装副本的 worker。如果 worker 放在非常规位置，请把插件选项 `bridgePath` 设为它的绝对路径；旧的、指向原顶层 `bridge.mjs` 的非空 `bridgePath` 必须更新。

## 使用

**`/translator` 是唯一的翻译斜杠命令。** 不带参数时，打开分为两组的原生 `Pane`。**Switches**（开关）列出 **Input**（输入）、**Instruction**（语言要求）、**Output**（输出），每行显示状态和一行说明。**Translation model**（翻译模型）列出 **Model**（模型）、**Thinking**（思考档位）和 **Model ID**（模型 ID）输入框。每一行都有热键，因此面板不需要 Tab 导航：

| 按键 | 操作 |
| --- | --- |
| `1` `2` `3` | 切换 Input、Instruction、Output |
| `m` | 切换到下一个模型：跟随会话、`haiku`、`sonnet`、`opus`（Pi 后端：跟随 Pi 配置的默认模型） |
| `t` | 切换到下一个思考档位：`low` → `max`，之后回到 `low` |
| `i` | 跳到 Model ID 输入框；输入别名、完整 ID 或 `provider/model`（Pi 后端），然后按 Enter |
| `4` | 取消正在进行的翻译（仅在有翻译进行时显示） |
| ↑ ↓ · Enter · Esc | 在各行之间移动 · 按下当前行 · 关闭 |

修改立即作用于后续翻译；快速连续按键时，会从已保存的值逐步切换。若无法放置面板，命令会报告原因并引导使用子命令。

通过 `skills/` 链接安装时，`/translator` 是 `SKILL.md` 列出的 skill，由 mod 回答。Claude Code 像运行你的其他 skill 一样运行它：在 Claude 工作期间于终端中输入时，它会在当前轮次结束后运行。按钮行随时可用。使用 `--plugin-dir` 加载的副本会自行注册 `/translator`，作为立即运行的命令。

```text
/translator
/translator status
/translator help
/translator input [on|off|toggle|status]
/translator instruction [on|off|toggle|status]
/translator output [on|off|toggle|status]
/translator model [follow|MODEL]
/translator thinking [low|medium|high|xhigh|max]
```

三个开关子命令不带值时切换状态；其 `status` 操作只读。`model`、`thinking` 不带值时只报告设置。原生后端的 `MODEL` 使用别名 / 完整 ID；`claudeBackend: "pi"` 则使用 `provider/model`。无效语法在写入存储前被拒绝。保存模型时不探测可用性：后端在翻译时检查可用性和允许列表；模型不可用会阻止输入，而不是退回发送原文。

- **仅影响翻译器。** 模型和思考档位作用于两个翻译方向，从不影响主对话的模型或思考档位。`model follow` 显式覆盖文件中的固定值：原生模式跟随当前 Claude 模型，包括后续 `/model` 切换；Pi 后端使用 **Pi 配置的默认模型**，不是 Claude 会话模型。思考档位保持独立（默认 `medium`）；`follow` 不改变它。任何设置操作都不调用模型，也不编辑共享配置。正在进行的翻译保留其设置快照。更换翻译模型或思考档位后仍会复用有效输入缓存；要强制获得新译文，请关闭缓存。
- **按钮行。** 输入框上方的按钮行包含 **Input**、**Instruction** 和 **Output**，与面板和命令保持同步。这些按钮没有热键：在空输入框中键入数字并稍停后，Claude Code 会按下对应的按钮行按钮，因此以 `1`、`2` 或 `3` 开头的提示词过去会为该会话关闭某项功能。请点击按钮，或按 **Ctrl+X，再按 Tab** 移到按钮行后按 Enter；设置面板保留自己的按键。不会替换任何全局 Ctrl 快捷键或已有绑定。按钮行被折叠、隐藏或被调查问卷占据时，使用直接设置子命令。
- **你会看到什么。**
  - 提示词所在行显示模型收到的英文，你的中文原文直接绘制在其下方，标注为 `Translator · Input · original · display only`。这只是绘制：存储的行和模型上下文中都是英文。
  - 每个被翻译的提示词还会生成一条 `[Translator · Input · …]` 通知，包含原文和英文。Claude Code 在 transcript 视图（Ctrl+O）中显示这些通知，默认视图中不显示。
  - 无法翻译的提示词会被丢弃，并显示 `Prompt NOT sent: …` 消息。
  - 开启回答翻译后，中文会直接显示在每个最终回答下方，标注为 `Translator · Output · display only`。同样的文本也保存在一条 `[Translator · Output · display only]` 通知中。
  - 输入框下方的灰色提示行末尾显示简短状态：已开启的开关（`Translator · Input + Output`，或 `Translator · off`），翻译进行中时显示 `Translator · Input: translating…`。它取代了固定状态行；Claude Code 绘制固定状态行时会带警告符号和插件名。
  - 回答翻译失败时会显示一条简短的提示（toast），回答本身保持不变。

缓存、配置、存储位置、语言附加要求、`translator` 命令和不持久化选项，见[主指南](../README.zh-CN.md)。

五项设置均为按 **session ID** 存储的覆盖值，不是全局偏好。未指定的字段继承文件默认值；新会话从默认值开始，恢复相同 ID 会还原已保存的覆盖值。worker 通过 `loadConfig(undefined, 'claude')` 加载 Claude 专属默认值：内置默认值、旧的顶层字段、`hosts.claude`、当前会话设置依次覆盖，`TRANSLATOR_DISABLE=1` 仍最后生效。`hosts.pi` 不影响 Claude，原有平面配置文件仍然有效。独立的 `translator --host claude` 命令管理这些默认值；`/translator` 仍只改变当前会话。设置 `TRANSLATOR_NO_PERSIST=1` 时，五项都改为只保存在内存中。面板、命令或按钮均不能绕过环境变量的输入禁用锁。同一 mod 实例内，所有控制项按会话串行读改写并刷新。重叠修改均会保留；更新失败不会阻塞后续操作，会话变化使旧面板 / 按钮操作和状态刷新失效。这不是跨进程 store 锁。

### 取消翻译

输入或输出翻译进行期间，输入框上方按钮行和已打开的设置面板中会出现 **Cancel translation** 按钮，设置面板中它的按键为 **4**。它在模型调用开始时或稍等片刻后才显示，因此关闭的方向或命中缓存的提示词不会让它一闪而过。点击它，或按 **Ctrl+X，再按 Tab** 移到按钮行。**没有用于取消的斜杠命令或子命令**，也不拦截任意 Ctrl 快捷键。

在翻译期间取消，会阻止原始输入和译后输入的提交。对于输出，保留已完成的原回答，不发布该次取消翻译的迟到结果。完整结果开始发布后，按钮即消失：宿主 state / 通知写入不可回滚，取消不是撤销操作。记录完成后，原生 abort 仍会检查并阻止输入提交。取消不改变设置，也不关闭后续翻译。mod 为每次翻译维护独立 controller，并在会话刷新时取消旧会话工作。提示词的翻译还会随其 `prompt.submit` dispatch 一起停止，而打断（Esc、桌面应用的 Stop 或 Send now）会放弃这次 dispatch；此时，本轮进行中输入的提示词会不经翻译交给下层，因此它留在队列中，由引擎再次提交（2.1.295）或自行保留（2.1.300），而 Cancel 和会话变化会丢弃它。有界面绘制会话时，已完成回答的翻译独立运行（选择 step 在用户回答前启动），只会因 Cancel 而停止：打断、会话变化，或插件对之后某一轮调用 `$.turn.abort`，都不影响它，mod 也不再 hook `turn.abort`。在没有界面的运行中（`-p`、SDK），会话启动时建立的事件驱动输出 runner 让翻译不属于 step 的中止生命周期。通常 step 会等待，以便退出前保存原生通知；普通中断只释放等待，不取消输出任务。宿主仍可能等独立 completion 完成后才接收下一条提示词。明确 Cancel 会中止原生 completion 或终止可选 Pi 子进程。被取消的输出不会通过 fallback handler 重试。

原生 test kit / Node 测试检查两个方向的取消按钮、dispatch signal、会话变化和迟到结果，并检查在轮次结束后翻译的回答不受打断影响、完成后会绘制。真实 Claude Code fixture 检查两个后端的明确取消；另有不连接界面的真实 stream-json 测试，在回答翻译待处理时中断，观察完成日志恰好一次，并验证后续模型上下文保持不变。物理 Escape 键路由未经测试；设置面板的 close-on-Escape 行为只是关闭 UI，不是翻译取消绑定。

## 工作原理

### 翻译后端

- **`claudeBackend: "native"`**（默认）。worker 准备遮蔽后的请求（提示词一个，长回答每部分一个）和内存中的 continuation；mod 为每个请求调用 `$.model.complete`，最多四个同时进行，再把回复连同 `finish` 发回 worker。worker 检查完成边界和字面量恢复安全、恢复字面量、拼接各部分并保存结果。`finish` 返回结果或失败。唯一的例外是缺少结束标记的回复，这说明回复被截断了（达到输出上限，或模型的安全防护中途停止了回复；自 2026-10-14 起，Opus 5.5 的安全防护会在中途停止部分翻译），或者模型未能给出的回复（API / 传输错误、空回复、只含标记的回复或已配置的请求超时）：这时 `finish` 会为另一个模型系列（Sonnet；如果翻译器本身已是 Sonnet 模型，则改用 Haiku）再准备一次这些请求，由 mod 发起这一轮 completion。这一轮的回答为最终结果，mod 拒绝第三轮。记录在 `model` 中写明实际完成翻译的模型，在 `fallbackFrom` 中写明第一个模型。请求超过 `timeoutMs` 时，虽然翻译仍在进行，它也会以 `aborted` 返回；mod 把它报告为超时，worker 先重试一次，再在最终失败时报告 `Translation timed out`。mod 每次请求都会读取 `$.session.model()`，因此翻译跟随当前模型，包括 `/model` 切换，除非文件中的 `claudeModel` 或会话的 `/translator model` 固定值覆盖它。显式的会话 `follow` 会清除实际使用的文件固定值，但不编辑文件。两者都不可用时，输入会被阻止。在会话模型更新（0.4.0）之前加载的 mod 不会发送模型，worker 会阻止其输入，并提示重启 Claude Code。`$.model.complete` 不带工具，也不带对话历史。**不要把它换成 `$.model.fork`**，后者会继承 transcript。
- **`claudeBackend: "pi"`。** 改用隔离 Pi 子进程后端。只有这个模式需要 Pi。文件中的 `provider` / `model` 默认值可由会话命令 `/translator model provider/model` 覆盖；`follow` 清除这两个字段，改用 Pi 配置的默认模型。会话思考档位覆盖值作为 `--thinking` 传入。Pi 报告为拒绝的回复，会在给出回复的提供方处按名称再向另一模型系列请求一次（`sonnet`；拒绝的是 Sonnet 模型时改用 `haiku`），日志会记下该模型。

每个分段最多两次插件层 completion 尝试，包括降低被拒绝的 token 上限。这不是 HTTP 次数上限：Claude 内部会重试某些传输故障；真实 fixture 观察到第一次 completion 中三个失败 HTTP 请求，再加一次成功后备请求。明确取消、本地配置 / 允许列表 / 存储错误及字面量恢复失败均不重试。Pi 后端对 API / 传输、空 / 不完整回复及超时向同一模型重试一次；拒绝才换模型系列，共用同一预算。

原生 completion 以翻译器实际采用的 `thinkingLevel` 作为 effort（文件默认 `medium`，或 `/translator thinking` 覆盖值；从不使用主会话自身的 effort），输出上限 32,000 tokens（与思考共用；当 `$.model.complete` 拒绝 32,000 并给出更低的上限时，改用模型自身的上限）；除非设置了 `timeoutMs`，否则不设时限。除非固定了翻译模型，回答交给回答该 step 的模型翻译（`TurnStepInput.model`；引擎发生回退时为回退模型）。面板 / 状态报告请求的思考档位；宿主处理模型支持情况，对不接受 effort 的模型省略该值。`$.session.model()` 返回主循环模型解析后的 ID（`opus` 变为 `claude-opus-5-5`，`opus[1m]` 变为 `claude-opus-5-5[1m]`），`$.model.complete` 可以直接接受；这一点已在 2.1.292 上通过本地 fixture 核验。由于 completion 结果不说明回复停止的原因，每个请求都带有一个随机结束标记，缺少标记的回复会被视为不完整或被截断而拒绝。worker 在保存或提交译文前移除标记。API、worker 或校验失败都会阻止输入，失败的回复从不缓存，continuation 也从不写入磁盘。

### 字面量预检与回复安全

两个后端的语言判断都**只在翻译前**运行，早于读取模型 / 模式或启动 worker。同一个共享扫描器识别确定的代码、公式、链接、文件名（包括裸写的 `报告.md`）、路径和类字面量标识符 / 设置 / 提及。语言判断排除这些区间，需要翻译时也会在请求中遮蔽它们。不再剩余中文正文的输入原样通过；没有英文正文需要翻译的输出跳过。纯字面量文本在两个方向都跳过，不产生翻译请求或日志。输入仍保守处理，包括引号内中文正文。输出额外遮蔽紧贴中文的 ASCII 资源、上下文技术名称 / 标签，以及直接夹在汉字正文之间、允许空格的单个首字母大写名称。已有中文源文本单元受保护并逐字节恢复，不再重发。若至少 80 个未遮蔽汉字、其余全为中文的正文前，只有不超过 12 个英文单词的引言，则跳过；实质英文、英文结尾和单独的 `OK` 仍翻译。英文单元仍批量发送，不是每行调用一次。详见[本地语言判断](../README.zh-CN.md#本地语言判断)和[本地保护的内容](../README.zh-CN.md#本地保护的内容)。

这次 completion（或它唯一的一次后备请求）之后，worker 要求回复完成且非空、原生模式的末尾标记有效、占位符次数精确，输入还须保持受保护代码块的顺序，之后才恢复原始字节。失败时拦下输入或保留原回答。翻译后没有语言或语义检查，也没有 AI 审核或修复调用，Pi 后端的长输出分段同样如此。字面量内容不能触发语言拒绝。通过检查的结果仍可能不准确、未被翻译或使用错误的语言；这些结构性防护不保证语义质量。

输入缓存键为精确原文加扫描器 / 提示词契约。0.7.0 的 `literal-whitelist-v9` 契约升级会隔离旧的带版本条目。非空缓存候选（包括没有版本标记的旧记录）只须保留原文字面量的字节和出现次数，不重新检查其顺序、语言或语义。修改了字面量的候选会触发重新翻译。

沙箱禁止导入插件外文件，因此导入从纯共享扫描器逐字节生成的 `hooks/literals.js`。修改源码后运行 `npm run sync:shared`，用 `npm run check:shared` 只读检查一致性。Node worker 直接使用共享源码。

### 列出 `/translator`

`/translator` 有两处声明，这样在没有任何 hook 运行时生成的命令列表里也有它：

- **mod 的命令。** `session.start` 用 `$.command.register` 注册它（`hooks/settings.js` 中的 `COMMAND_SPEC`），在轮次进行中输入时立即运行。
- **`SKILL.md`**，名称、描述和参数提示与上面相同（由测试保持一致），并设置 `disable-model-invocation: true`，因此从不提供给模型。Claude Code 通过 `skills/` 链接把它当作你自己的一个 skill 读取。若以插件方式加载（`--plugin-dir`），Claude Code 会把它当作插件自身的 skill `/translator:translator` 读取，并带有别名 `/translator`，从而占用命令名；清单中的 `"skills": []` 避免了这种情况。

桌面应用需要这个文件：它在一次设置了 `disableAllHooks` 的简短 stream-json 运行中列出新会话的斜杠命令，而那里 `session.start` 从不运行。在列出该 skill 的会话中，Claude Code 会拒绝 mod 的注册（`it is the user's /translator`），`session.start` 则继续加载设置并恢复各行的绘制。`translator` 上的 `command.run` hook 回答每一次运行，因此引擎从不运行该 skill（否则其文本会发给模型）；出于同样的原因，它的 `.catch` 会以 `Translator: settings unavailable (…)` 回答失败。这段文本只在 Claude Code 读取你的 skills 却不运行 mod 时才有作用，例如禁用了 hooks（`disableAllHooks`）时：它要求模型说明 Translator 没有运行。safe 和 bare 模式同样会跳过你的 skills。

### 翻译提交的提示词

```js
on('prompt.submit', async ($, e, next) => {
  // Translate first, then let the typed text enter: Claude Code saves it in its
  // prompt history. Its stored row becomes the English (session.append below).
  return next(e)
}).catch(() => ({ drop: 'Prompt NOT sent: translation unavailable' }))
on('session.append', { door: 'prompt' }, ($, e, next) => next(withEnglish(e)))
```

`prompt.submit` 是一个事件；`$.prompt.submit(...)` 是另一个会提交**新提示词**的方法，本 mod 不使用它。提示词的附件、`context`、来源和队列标志都保持不变。翻译的是用户本人写的提示词：来自输入框、SDK 或 print 模式、远程控制、定时任务和 `/loop`，以及插件以 `asUser` 提交的提示词。来自其他插件、peer agent、通知和 subagent 的提示词原样通过，引擎作为命令、skill 或模板运行的行（2.1.300 上的 `e.command`，或 `$.command.list()` 列出的 `/name`）也一样：Claude Code 从不应用对命令行的改写。只是以斜杠开头的行，例如路径或输错的命令，会被翻译。桌面应用以完整块形式加在提示词开头或结尾的上下文（`system-reminder`、`widget_context_hint` 等）不参与翻译。

译文准备好后，提示词等待它的行（见[绘制原始提示词](#绘制原始提示词)），`next(e)` 传下去的是你**键入的**文本，因此 Claude Code 在它自己的提示词历史中记录你的中文。随后，提示词行的 `session.append` hook（door `prompt`，以及名为 `queued_command` 的行）在该行保存之前，把行中每个等待中的原文换成其英文：内容就是原文的文本块，或占满完整行的原文（`queued_command` 会包住它的提示词；引擎可能合并多条），按长度从长到短替换。`next({ ...e, message })` 改写的内容会“在之后被存储和发送”，因此模型和 transcript 只读到英文。空闲时提交的提示词在其自身的提交运行期间，此时保存的行就是这条提示词的行，即使下层 hook 改变了它的文本；无论原文出现在行中何处都会被替换。被下层 hook 改写的排队提示词，按实际进入的文本匹配。内容分布在多个文本块中的 SDK 消息会变成一个英文文本块。并入正在运行轮次、附带图片的提示词是例外：引擎不保留对带媒体的行的改写，因此由 `prompt.submit` 把英文交给下层，Claude Code 的历史中保留的也是这份英文，直到下次启动时恢复（见下文）。如果空闲提示词自身提交时保存的行没有换成英文，或者保存后的行仍显示原文，保存这一行的副本会显示一条 toast，说明模型可能会读到键入的原样文本，并且不绘制原文。`classic.UserPromptSubmit` hook 也会把英文交给设置中的 `UserPromptSubmit` 钩子。

因此提示词历史无需额外处理：Up / Down 和 Ctrl+R 显示你键入的内容。早期版本保存的、或上述附带图片的提示词留下的译文英文行，会在文件本身中恢复：每份模块副本在 `session.start` 时执行一次，worker 在 Claude Code 写入该文件时所用的锁（`history.jsonl.lock`）下，把文本恰好是其会话在前后十分钟内翻译的某条提示词英文的每一行，换成该提示词的原文。在 Esc 取消已发送的提示词后和回退之后，引擎仍会把已发送提示词存储的英文放回输入框，事先没有任何 hook；每当输入框从空变为有草稿时，会用一次 `$.prompt.read` 和一次 `$.prompt.fill` 换入已知原文，因此英文仍可能显示一帧。它从不改动你键入的文本（`prompt.edit` 会标记它），且仅限终端。这些文本对来自本会话的翻译；对于尚未恢复的行，还来自输入缓存中你最近翻译过的提示词。未修改的调回原文会在确认原文字面量完整后重放其保存的译文，即使自动缓存关闭或记录使用旧契约也如此；编辑过的提示词走正常翻译流程。当前 Input 开关和语言要求设置仍然生效。在原生 transcript 中，你的消息保存的是实际提交的译文；原文以仅供显示的方式绘制在其下方，并保存在通知和本地日志中。详见[提示词历史保留你的中文](../README.zh-CN.md#提示词历史保留你的中文)。

Claude Code 会跳过没有 `.catch` 且抛出异常的 mod hook，这会让原始提示词直接通过。因此，本 mod 的输入 handler 在**调用 `next` 之前**发生翻译、worker、本地记录或预览失败时，会明确丢弃该提示词。它从不以 `additionalContext` 附加译文来应对失败，因为那样中文原文仍会留在模型上下文中。

### 模型从不读取的记录

自动生成的 `SessionAppendArgs` 声明区分了两种行：

```ts
message: {
  type: 'user' | 'system';
  content: ApiContentBlock[];
}
// user: the model reads it
// system: a notice the model never reads; exactly one text block
```

因此安全的追加方式是：

```js
await $.session.append({
  message: { type: 'system', content: [{ type: 'text', text: bilingualRecord }] }
})
```

这里的 `system` 行是 **transcript 通知**，不是给模型的系统提示词。引擎为它分配 ID，并将它作为 informational 行存入原生 JSONL。`user` 行虽然像其他非手动输入一样不显示为输入，但仍会**发送给模型**，因此本 mod 从不追加这种行。每个被存储的行都会经过 `session.append` 事件，该事件可以改写行内容，从而改变上下文；本 mod 用它记录哪些行包含回复文本（这些行原样转发），并把用户本人的提示词行保存为英文（见[翻译提交的提示词](#翻译提交的提示词)、[绘制中文回答](#绘制中文回答)和[绘制原始提示词](#绘制原始提示词)）。

通知包含完整的原文和译文、存在时附加的实际提交要求，以及与本地私有日志对应的请求 ID 和路径。通知如何显示由宿主决定：2.1.292 将其存为 `info` 级别的行，终端只在 transcript 视图（Ctrl+O）中或使用 `--verbose` 时绘制它们。翻译记录只使用原生通知，从不使用会被截断的 `$.ui.log` 行；中文回答另行绘制。

### 翻译最终回答

`turn.complete.answer` 是最终的**可见**文本，不是隐藏思考，但它只是最后一个文本行。因此正常路径用异步生成器包裹 `turn.step`：

1. `yield* next(e)` 原样转发每个 chunk，并获得完整结果。
2. 主循环中回答非空、没有工具调用并结束本轮的 step 即为回答。工具调用**只有** `AskUserQuestion` 和 / 或 `ExitPlanMode` 的 step 也符合条件；普通工具过程文本，以及同时包含选择和实际操作工具的 step 仍会跳过。在输出上限处被截断的 step（`max_tokens`、`model_context_window_exceeded`）会由引擎继续，它的文本和行会带入下一个 step，两者作为一个整体翻译；拒绝（引擎同样会继续）则被丢弃。每个 step 按其轮次和序号只接手一次，因此被 Stop hook 继续的轮次，即使文本重复，下一个回答也会被翻译。随后，预检跳过没有英文正文需要翻译的回答。
3. 有界面绘制该会话时（`$.session.surfaces()` 列出终端或桌面应用），step 把回答排入队列，并立即原样返回结果：本轮结束，排队的提示词和通知继续进行，打断时也没有可取消的东西。翻译在 `turn.complete` 时开始，打断不会结束其 dispatch，会话变化也不会停止它。每个会话的翻译依次进行。译文准备好后，中文绘制在回答下方（见下一节），并追加为通知。一次性的 `-p` 运行或没有界面的 SDK 宿主会先退出，因此在那里 step 等待会话持有的输出 runner；普通中断只释放等待，不取消任务。
4. 选择 step 通过公开的 `$.clock.after` 回调在 `turn.complete` 之前启动待处理任务，因此等待用户选择不会阻止翻译。有界面连接时，问题框从不等待显示翻译。待处理任务的更新使用带 `ifVersion` 的 `$.state.set`，遇到过期快照会重试，避免并行子 agent 完成事件和选择覆盖彼此排队的工作。
5. 被接手的回答在翻译完成前保存在会话的 `$.state`（`pending`）中，因此重新加载产生的 mod 副本（重新加载会结束旧副本的工作）会再次翻译它：在 `session.start` 时，或者对于在本轮最后一个 step 期间发生的重新加载，在 `turn.complete` 时。

`turn.complete` 是去重 fallback，用于本副本没有看到 provider step 的回合；它还会处理轮次结束时仍没有续写的截断回答。预检跳过的回答也算已接手，单独看会被当作英文的末行（如 `OK`）不能触发第二次局部翻译。本 mod 从不伪造 transcript ID，不直接写入 Claude Code 正在使用的 JSONL，也不修改 assistant 内容。

### 子 agent 输入与仅供显示的输出

Input 开启时，英文任务指令也会获得**仅供显示的中文预览**，即使 Output 关闭。提交的文本仍逐字节保持英文原样，不加语言后缀。中文指令先译为英文再交付；混合任务另外将英文正文译成显示译文，同时保护已有中文段落。任务预览不采用回答的简短英文引言豁免。预览可能需要独立的 completion，受 Input / 环境锁控制，绝不进入输入缓存或用户历史回填。原始任务、实际提交的英文和中文预览在日志 / state 中分别保留。显示翻译失败时警告并保留有效英文；取消仍阻止派发。任务启动行显示预览；可明确识别的后续任务还有原生通知，并在已完成的 Agent 结果旁显示最新子任务注释。用户自己的历史保留中英文原文。
`agent.spawn` 只修改任务的 `prompt`，使用与普通输入相同的 Input / Instruction、模型、思考档位、缓存和失败时拦截的 worker。agent 类型、描述、标识、后台标志、目录、工具和权限保持不变。任务翻译失败或被取消时，在启动前返回 `deny`。`session.send` 只在接收方恰好是发送循环的一个已知本地子 agent 时翻译后续任务（依据 `$.agent.list()`、`parentId` 或已保存的精确 spawn 结果身份）；这覆盖实际 `SendMessage` 恢复已完成子 agent 的路径，包括会话进程重启后。名称匹配多个 agent、peer / 外部会话消息，以及子 agent 发给父循环的报告均保持原样。这些 hook 不会改写任意 skill 文本、系统提示词、历史、附件或工具结果。

宿主声明为不可改写的工作流 agent 提示词无法安全翻译：Input 开启且该提示词需要翻译时，会说明原因并拒绝启动，而不是悄悄发送原文。远程工作流子 agent 若不向本地引擎提供完成事件，就没有本地输出翻译。缺少可选 hook 属于兼容性边界，不能据此声称任务已翻译。

输出方面，子 agent 的 `turn.step` chunk 和结果原样通过。只翻译成功且未中止的 `turn.complete.answer`：这是包含宿主安全警告的**实际交付报告**，不是宿主审核前的原始模型文本。`next(e)` 及其返回的 `text` 均保持原样。不会改写任何 `tool_result`、`session.receive`、Agent 返回值或通知正文，也不会把译后回答作为新提示词提交。

回复行、去重和租约均包含子 agent 标识和轮次。并行子 agent、重复结尾和恢复后的子 agent 轮次不会占用彼此的行。最终报告保存在仅供显示的 `tasks` state family 中；可在匹配的已完成 Agent / Task 结果或后台通知下绘制，匹配同时要求 agent ID 和报告文本一致。已中止、失败、不相关或只有摘要的行不会猜测关联译文。界面无法识别对应行时，原生 system 通知仍可查看。日志会恢复任务 / 选择的显示标识，不伪造 transcript UUID；仅内存模式退出后不会恢复。这些记录沿用主指南中已有的明文存储和提供方隐私边界。

### 绘制中文回答

由于通知在默认视图中不显示，本 mod 还会把译文直接绘制在回答下方：

1. `session.append` 上针对 door `response` 的 hook 记录主循环存储的每个文本行的 ID，并把当前轮次的最后一行也保存在会话的 `$.state` 中（见[会话运行期间的更新](#会话运行期间的更新)），然后原样转发每一行。
2. 翻译成功后写入 mod 的会话 `$.state` family `answers`，仅以最后一个已存储文本行的 UUID 为键（`row:<uuid>`）。不使用文本哈希：`Done.` 等重复结尾不能识别整段回答。没有可靠 UUID 时（包括合成 fallback 回合），只使用原生通知。该 family 声明在 `types/index.d.ts` 中，并由 `plugin.json` 引用。
3. `AssistantMessage` 上的 `ui.render` hook 在绘制时读取该 family，因此写入会重绘这一行：先是引擎自身的绘制，再是一行淡色的 `Translator · Output · display only` 和以 Markdown 绘制的译文。

由多个文本行组成的回复只在最后一行下方显示译文；摘要行从不显示。改变的只是绘制：存储的回复、transcript 和模型上下文仍保留英文回答。`AskUserQuestion` 的附注使用纯 `Text`，放在恰好一个原生对话框引用上方：较旧的桌面引擎不接受问题框周围的 Markdown。选项标签和值从不改写。`ExitPlanMode` 不是 render site；只翻译其伴随回答，不改变权限提示或计划批准控件。关闭回答翻译会停止新的翻译；已经绘制的回答保留其译文。该行的 ID 还会在会话日志中与译文关联，因此恢复的会话会重新绘制它（见下一节）。

任何错误都会保留已完成的原始回答。每个回答每轮只尝试一次，因此通知失败不会通过 fallback 引发第二次翻译。

### 绘制原始提示词

模型收到实际提交的译文，而不是另一份原文副本，但你仍应看到自己写的内容：

1. `prompt.submit` 在传出提示词之前，让这次翻译等待它的行：保存在本模块副本中，也保存在会话的 `$.state` family `waiting` 中。
2. `session.append` hook 看到包含原文的行后，把它保存为英文（见[翻译提交的提示词](#翻译提交的提示词)），并把原文写入 `$.state` family `prompts`，以该行 ID 为键（`row:<uuid>`）。
3. `UserMessage` 上的 `ui.render` hook 先绘制引擎自身的行，再绘制一行淡色的 `Translator · Input · original · display only` 和中文原文。

这一行可能在 `prompt.submit` 返回很久之后才被保存；`prompt.submit` 返回只说明提示词已进入会话或已排队。轮次运行期间发送的提示词有两种保存方式：

- **并入正在运行的轮次**，成为一行 `queued_command`，其文本用引擎自己的若干行包住提示词。用 Ctrl+X Ctrl+S 或 Ctrl+Enter 发送、或在工具调用边界按 Enter 时就是这样；在 2.1.294 上这一行经由 door `delivery` 到达，mod 按名称匹配它，不论经由哪个 door。它的 `attachment.prompt` 与队列一样保留你键入的内容；模型读取的渲染文本则是英文。
- **作为下一轮自己的提示词行**（door `prompt`），当本轮先结束时。

两种行都要求原文占满该行文本中的完整行才算匹配，从不匹配更长提示词中的一部分；由于按你键入的内容匹配行，不同原文得到相同英文也不再造成混淆。译文会一直等待到它的行被保存，每个会话最多保留 20 条；如果下层插件丢弃了该提示词，译文也会被丢弃。作为安全网，对于以这里无法识别的形式保存的行，只要它是用户发出的提示词行、且显示的正好是某条等待中译文的英文，也会在下方绘制原文。

原文从不进入存储的行、transcript 中面向模型的文本或任何请求。

**随会话保存。** `$.state` 只在 Claude Code 运行期间存在，且每个会话各有一份，因此每个已绘制的行还会在会话日志（`claude-sessions/<session-id>.jsonl`，在双语记录旁的 `linkedRow` 记录；回答的关联随其译文一起写入）中与译文关联。会话结束时，引擎会清空每个插件的 `$.state`，因此每次访问会话时，mod 都会加载其设置并向 worker 读取关联：在 `session.start` 时；在 `classic.SessionStart` 时，等到 `$.session.id()` 指向它所携带的会话之后（进程内的 `/resume` 和 `/branch` 会在 ID 切换之前运行它）；或者在尚未加载的会话第一次绘制提示行或桌面绘制时。恢复失败时，30 秒后的某次绘制会重试。行 ID 在分叉后保持不变，因此 worker 还会返回对话所继续的会话中的行，这个会话由 transcript 指明（`/branch` 各行上的 `forkedFrom`、复制行的 session ID、`← for agents` 之后父会话中的 `continued-in` 记录），从新到旧，总量不超过 3 MiB。transcript 没有指明来源会话的分叉（`--fork-session`、桌面应用的 Rewind，其 transcript 要到第一条提示词时才写入），通过它绘制的行与来源会话关联：没有绘制的行会发给 worker，由它在项目中查找哪个会话的日志关联过其中某一行，最多查询三次。找到的会话提供它的行；新会话自己没有 Translator 设置时，也沿用它的设置。仅内存模式（`TRANSLATOR_NO_PERSIST=1`）不保存关联，重启后不会重新绘制。

### 在桌面应用中

Claude 桌面应用的 Code 标签页以无界面方式运行会话，并作为 `desktop` 界面请求会话绘制它显示的每一行。桌面应用根据自己保存的对话副本绘制各行，并用自己的 ID 命名它们，因此上面的绘制在那里需要三处补充：

- **提示词行显示英文。** 桌面应用根据你发送的内容绘制提示词，因此它的行会显示你的中文，下方又绘制同样的原文。当某一行显示的是原文时，mod 改为交给它实际发送的提示词，即模型读到的英文（连同其中的说明），与终端中这一行显示的一致。已经显示英文的行（例如桌面应用从 transcript 重新打开的会话）保持不变。
- **在桌面应用的 ID 下找到回答。** 桌面应用把回答的文本块命名为 `<API message id>-t<n>`，而 mod 看不到这个 ID：它以行的 UUID 作为译文的键。worker 从会话自己的 transcript 中读取消息 ID（按会话 ID 在 Claude Code 的 `projects/` 目录下查找，只读取），译文也会绘制在桌面应用的 ID 下。桌面应用如何计算 `n` 没有文档说明，因此两种计数都会使用：消息中的文本块，以及消息中的所有块；译文只绘制在文本与其关联行完全相同的那个块下方。
- **在发送时的 ID 下找到轮次进行中发送的提示词。** 并入正在运行轮次的提示词会保存为一行有自己 ID 的 `queued_command`，而桌面应用保留的是它发送该提示词时使用的 ID；这一行把它记录为 `source_uuid`。worker 从 transcript 中读取它，原文也会绘制在这个 ID 下。引擎要等到下一次保存会话时才把并入的这一行写进 transcript，而一个耗时较长的步骤可能把保存推迟到整轮结束，因此在此之前按文本绘制这一行：显示的正好是以这种方式并入的提示词的英文（或原文）时，原文会立即绘制在下方。不同原文得到相同英文属于有歧义的情况，不绘制原文，与 Pi 相同。每个步骤结束时都会再次查询该 ID。等到下一轮才运行的提示词以桌面应用的 ID 保存，无需其他处理；引擎在一个最终 step 期间合并的多条提示词只翻译一次，记在最后一条的 ID 下，那个气泡会绘制它们所有的原文，之前的气泡则不绘制。

已关联的行在一个短列表（最近 500 个）中等待，直到 worker 找到这些 ID：一行刚关联后立即查询，最多八次，每次间隔半秒；之后每当主循环的一轮开始或一个 step 结束时再查询，桌面应用绘制时也会查询（最多每 30 秒一次）。恢复的行同样加入这个列表，这覆盖了恢复的会话、分叉和 mod 的重新加载；桌面应用断开期间关联的行，也会在它重新连接时被找到供其绘制。查询十次后仍找不到的行（例如借给分叉的其他会话的行）会被丢弃。worker 只读取 assistant 行和提到所查行的行，并且只拼接一次长行的各个片段，因此很长的 transcript 也花费不多。它们和其他显示记录一样，以显示它们的行的 ID 为键，从不以文本为键。桌面应用自身对这些行的绘制、Claude 移动应用和 VS Code 扩展均未测试。官方 Mods 文档现已说明 VS Code 扩展从 2.1.299 起支持绘制，但这不代表本项目已完成视觉验收。手机 / 网页 Remote Control 在本地主机运行 hook；官方文档只承诺在本地终端显示绘制内容，不承诺手机或网页客户端显示。

**桌面应用运行期间的更新。** 根据 Claude Code 的 mod 参考文档，只有为桌面应用运行的会话设置了 `CLAUDE_CODE_PLUGIN_DIR_WATCH=1` 时，它们才会监视 mod 的文件夹。更新之后，请在正在运行的会话中执行 `/reload-plugins`，或者新建一个会话。

**第一条消息之前。** 对于项目文件夹中的会话，桌面应用要等你发送该会话的第一条消息时才启动 Claude Code；新会话的斜杠命令列表则来自一次关闭所有 hook 的简短 Claude Code 运行。第一条消息之前没有任何 mod 在运行，但 `SKILL.md` 让 `/translator` 出现在这个列表中。在新会话的空白界面上选择它（单独使用，或带上 `input off` 之类的设置），作为第一条消息发送：会话随之启动，mod 会自行回答，不调用模型，也不翻译。`/translator` 打开设置面板，设置命令对之后的提示词生效，Input、Instruction 和 Output 按钮行随之出现。在这条消息之前会话尚未运行，因此按钮行无法出现在空白界面上。桌面应用会把命令列表保留一段时间：更新后，`/translator` 可能要过几分钟或重启桌面应用才会出现。若要独立于 Pi 设置每个新会话的默认值，请在 shell 中使用 `translator --host claude input on`、`translator --host claude output on`、`translator --host claude model sonnet` 或 `translator --host claude thinking low`。`instruction` 和 `cache` 也支持。`model follow` 显式覆盖共同固定值；`inherit` / `reset` 恢复继承。这些命令编辑 `config.json` 中的 `hosts.claude`；`/translator` 仍只修改会话。见[默认值命令](../README.zh-CN.md#新会话的默认设置)。

### 会话运行期间的更新

agent 直接从你的克隆或安装目录加载 mod，因此更新、`git pull` 或切换分支都会改变正在运行的会话下的文件。随后 Claude Code 会重新加载模块：在当前轮次结束时，或在本插件注册的命令或工具（例如 `/translator`）即将运行时提前进行。重新加载会得到一份变量全新的模块副本。旧副本把正在运行的 hook 执行完，之后的所有事件都交给新副本。worker（`bridge.mjs` 及 `../shared/`）每次请求都重新启动，因此始终运行磁盘上的文件。

翻译会跨越这次切换继续进行：

- **两份副本都需要的信息保存在会话的 `$.state` 中**，按会话区分；子 agent 回复行和已处理轮次还包含 agent / 轮次标识：等待提示词行的译文（`waiting`）、当前轮次最后一个回复行（`reply`，主循环每轮开始时清空）、已被接手翻译的回答 step（`handled`）、已接手但尚未翻译的回答（`pending`，由新副本接着完成），以及设置 `TRANSLATOR_NO_PERSIST=1` 时的会话设置（`memory`）。如果某个回答的 step 在旧副本中运行，而新副本保存了它的回复行并收到 `turn.complete`，这个回答仍只翻译一次，并绘制在它的行下方。
- **每个回答只由一份副本翻译。** 翻译回答之前，副本先取得该回答的租约：一个 worker 进程在系统临时目录中为它持有一个锁文件（以会话和回答的哈希命名），直到副本释放它，或副本卸载、宿主结束该进程为止。新副本处理一个旧副本仍在翻译的回答时，会等待这个租约：如果旧副本已经译完，就跳过该回答；如果旧副本先停止了，就由新副本翻译。
- **每份副本运行自己的 worker**，即插件目录（`$.plugin.root`）中的 `bridge.mjs`，除非 `bridgePath` 选项指定了其他路径。
- **worker 接受旧副本发送的内容。** 如果 Claude Code 拒绝重新加载（`reload failed, the previous version stays loaded`），之前的副本会通过更新后的 worker 继续翻译。由其他版本保存的会话设置会被忽略，而不是报错。
- **写入 journal 的关联在主循环 step 结束前完成**，不挡在发往模型的路径上，因此 hook 返回后即停止的副本不会丢失恢复会话时用于重新绘制的记录。

同一次 dispatch 中对 `$.state` 的所有读取都看到第一次读取时的状态。因此 `turn.step` hook 在 step 结束前不读取任何内容，到那时它的回复行已经保存。

## 限制与信任

- 在受支持的版本中，Mods 默认开启。`--safe-mode`、`--bare`、`disableAllHooks`、未受信任的工作区或受管理策略都可能禁用本插件；宿主拒绝加载时，插件无法强制执行翻译。禁用 hooks 时，`/translator` 只来自 `SKILL.md`，模型会回复说 Translator 没有运行；safe 和 bare 模式还会跳过你的 skills，因此那里没有 `/translator`。新安装后，请先用 `/translator status` 确认再依赖它。不需要旧的早期访问开关 `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`。
- 本 mod 可以启动固定的 Node worker、读写自身的本地翻译记录、按上文所述在 Claude Code 的提示词历史文件中恢复原文，并使用 Claude Code 的隔离 completion API（显式配置时也可使用 Pi 的服务商）。这不是沙箱。提示词以 JSON 形式通过标准输入传给 worker，从不经过 shell 插值或进程参数，主对话也从不传给 worker。
- 使用 `--no-session-persistence` 时，还要设置 `TRANSLATOR_NO_PERSIST=1`，让 mod 不写入历史、日志和设置存储，也不改动 Claude Code 的提示词历史；mod 无法读取该命令行参数。只有不含文本的回答租约仍使用系统临时目录。无界面宿主自行决定如何显示通知；本地记录和主上下文隔离仍然有效。

## API 参考

- [Mods 概览](https://code.claude.com/docs/en/plugins/mods/overview)
- [Mods 事件和方法](https://code.claude.com/docs/en/plugins/mods/reference)
- [事件契约](https://code.claude.com/docs/en/plugins/mods/events)和 [API 契约](https://code.claude.com/docs/en/plugins/mods/api)
- [获取当前版本的类型声明](https://code.claude.com/docs/en/plugins/mods/create#get-the-types-for-your-build)
- [UI 与按钮键盘规则](https://code.claude.com/docs/en/plugins/mods/interface)
- [测试 mod](https://code.claude.com/docs/en/plugins/mods/test)
- [Classic hooks](https://code.claude.com/docs/en/hooks#userpromptsubmit)

公开的声明可能落后于已安装的二进制版本。本 mod 依据 Claude Code 在本地生成的声明 `.claude-plugin/types/claude-code/index.d.ts` 编写，并通过对本地 fixture 的真实请求核验；每个版本测试过的 Claude Code 版本见[验证记录](../docs/testing.md)（英文）。这些自动生成的声明被 Git 忽略，不属于源码；Claude Code 会重新生成它们。

## 验证与移除

在 `translator` 目录中运行：

```sh
npm run check:shared
claude plugin validate ./claude-code
claude plugin test ./claude-code
node --test test/bridge.test.mjs test/claude-safety-regression.test.mjs test/claude-integration.test.mjs test/claude-cancellation.test.mjs test/claude-live-session.test.mjs test/claude-tui.test.mjs test/claude-desktop.test.mjs test/claude-tasks.test.mjs test/claude-skill.test.mjs test/corpus-hosts.test.mjs
```

这些命令都不调用托管模型。最后一条命令让真实的 Claude Code 二进制在两种后端下访问 HTTP fixture：Pi 后端连接一个假 Pi 进程，原生后端使用 Claude Code 真实的 completion API，并刻意让 Pi 不可用。它检查通知、模型收到的英文、缓存复用、失败阻止以及恢复会话后的隔离。原生模式通过安装器在临时 home 中创建的 skills 链接发现插件，因此测试的始终是本克隆，而不是另一份已安装的副本。mod test kit 覆盖统一命令、原生五项设置面板、没有热键的同步按钮行、仅在翻译进行时显示的 Cancel 按钮、提示行状态，以及译文回答的绘制。语料测试会把最难的中英混合提示词送入真实二进制。test kit 对 `$.session.append` 的限制由真实二进制的通知 / 恢复测试覆盖，而不是伪造 stub。详见[测试矩阵](../docs/testing.md)（英文）。

另有两项真实二进制测试覆盖更新和轮次进行中发送的提示词。`claude-live-session.test.mjs` 在一份 mod 副本上保持一个无界面会话（`--input-format stream-json`，并设置 `CLAUDE_CODE_PLUGIN_DIR_WATCH=1`），且不创建任何 `~/.agents` 链接。它检查轮次进行中发送的提示词关联到保存它们的行，以及修改 mod 会在两轮之间重新加载它，同时翻译继续进行。`claude-tui.test.mjs` 通过 tmux 驱动真实的终端界面：轮次进行中的 Ctrl+X Ctrl+S 和 Enter、由 `/translator` 在轮次中途触发的重新加载，以及在新进程中 `--resume`。未安装 tmux 时会跳过并说明原因。

`claude-desktop.test.mjs` 以桌面应用的方式驱动一个无界面会话：它作为 `desktop` 界面连接，并用桌面应用使用的 props 和 ID 请求绘制各行。它检查显示中文的提示词行会被交给英文，下方只绘制一次原文；中文回答绘制在 `<message id>-t<n>` 下，先思考再回答的消息也是如此，且不会绘制在其他块下；轮次进行中发送的提示词在它发送时的 ID 下绘制原文，桌面应用按自己的中文副本绘制它时也会得到英文；并入耗时较长轮次的提示词在该轮下一个步骤仍在运行时就显示原文；以及这些在 `--resume` 后都会重新出现。要测试其他 Claude Code 二进制（例如桌面应用自带的版本），把一个运行它的 `claude` 放在 `PATH` 最前面。

`claude-tasks.test.mjs` 让两个真实子 agent 并行访问 localhost，分别覆盖前台和后台运行；SDK 权限响应器只批准这两个不带工具的合成子 agent。它保持一个真实 `AskUserQuestion` 待选择，要求选择之前就出现译文，检查父模型请求中的子结果保持原样且没有显示译文，验证远程 `AskUserQuestion` / `ToolResult` / 通知绘制，并在恢复会话后重绘问题。它还检查包含混合文字文件名的英文任务逐字节交付、恢复前后 `ToolUse` 上的中文任务预览、不重复执行子代理翻译，以及用户中英文历史原文。不会禁用宿主安全机制或修改引擎。原生和 Node 测试还覆盖 `ExitPlanMode` step、嵌套 / 队友任务输入、父子后续消息路由、失败 / 取消、可选事件拒绝、并行标识、重载和重复子轮次。真实引擎测试还覆盖进程重启前后对已完成子代理的 `SendMessage`、有无中断时待选择的 `AskUserQuestion` / `ExitPlanMode`，以及 API 错误、传输丢失、超时、空 / 仅标记和截断回复的重试。远程云工作流和人工应用视觉验收仍未验证。

`claude-skill.test.mjs` 像安装器那样把 mod 链接进 skills 文件夹，并像桌面应用为新会话所做的那样在关闭所有 hook 的情况下列出命令：`/translator` 恰好出现一次，来自 `SKILL.md`，名称、描述和提示都与 mod 一致。作为新会话的第一条消息发送时，`/translator` 打开设置面板，按钮行显示文件中的设置，且没有模型请求；随后一条设置命令会改变按钮行；普通提示词的请求会向模型提供另一个 skill，但从不提供 `/translator`；会话的调试日志中没有 mod 被跳过的 hook。用 `--plugin-dir` 加载同一副本时，只列出 mod 自己的 `/translator`。一项 Node 检查确保 `SKILL.md` 与 `COMMAND_SPEC` 一致，并确保清单中的 `"skills": []` 仍在。

真实 fixture 还会核对多文本块消息 UUID 与显示状态、两个方向的固定 / 跟随模型及思考档位请求、主模型 / 配置未被修改、恢复会话时设置还原，以及新会话的默认值。原生和 Node 回归覆盖格式错误的设置、环境锁、面板 / 命令 / 按钮同步更新、持久化与仅内存队列、失败更新、过期会话回调及重复回答结尾。取消测试覆盖 worker / model / finish 待处理阶段及迟到结果的丢弃；单独的真实宿主 fixture 区分两种后端的明确输出取消与普通无界面中断。这些 fixture 不调用付费模型。[0.7.3 验证记录](../docs/testing.md#verification-record-for-073)（英文）记录 CLI 2.1.312 上的完整套件，包括 **61 项原生插件测试**，零失败／跳过。缺少图标警告和 marketplace 建议仍为非阻塞项；这不代表 marketplace 验收或注册表发布。[0.7.0 验证记录](../docs/testing.md#verification-record-for-070)（英文）保留此前 CLI 及自带桌面引擎证据；0.7.2 和 0.7.3 均未重跑该引擎，也未进行人工 GUI 验收。

要移除本 mod，删除每个账号 `skills/` 目录下的 `translator` 链接，然后重启 Claude Code。如果 Pi 仍在使用共享的 `translator` 目录，请保留它。本地记录和缓存不会被自动删除。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs。
