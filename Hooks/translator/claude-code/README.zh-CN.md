# Translator for Claude Code

[English](README.md) | 简体中文

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/translator?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/translator)

本目录是 [Translator](../README.zh-CN.md) 的 Claude Code 适配器，以名为 **`translator`** 的 Claude Code mod 形式提供。安装方法、全部设置和隐私说明见[主指南](../README.zh-CN.md)。本页说明该 mod 在 Claude Code 中的行为，以及背后的设计决定。

## 功能

- **改写提示词。** `prompt.submit` hook 翻译来自输入框、SDK、print 模式和远程控制的中文提示词，并把英文传下去。来自其他插件、子 agent、通知和定时任务的提示词直接放行。翻译失败时，提示词会被丢弃并显示 `Prompt NOT sent: …`。
- **提示词下方显示原文。** 你的提示词行显示模型收到的英文，中文原文绘制在其下方；Claude 工作期间你发送的提示词也是如此，在终端和 Claude Code 桌面应用中都一样。这只是绘制内容，从不进入任何请求。
- **中文回答。** 开启 Output 后，每个最终回答的中文译文绘制在回答下方，在终端和桌面应用中都一样。保存的回复仍是英文。
- **恢复后重新绘制。** 每处绘制都在会话的本地 journal 中关联到对应的 transcript 行，因此重启或恢复的会话会重新绘制。
- **会话运行期间的更新。** mod 的文件变化时，Claude Code 会重新加载它，即使在轮次进行中。翻译不会中断：轮次跨越重新加载的回答也只翻译一次并完成绘制。
- **设置面板。** `/translator` 打开一个每行都有热键的面板：`1` `2` `3` 切换 Input、Instruction 和 Output，`m` 和 `t` 切换模型和思考档位，`i` 编辑模型 ID，Esc 关闭。
- **像你自己的 skill 一样列出。** 通过安装器创建的 `skills/` 链接，Claude Code 还会读取 mod 旁边的 `SKILL.md`，因此在任何 hook 运行之前，`/translator` 就已出现在斜杠菜单中，包括桌面应用中新会话的菜单。该命令仍由 mod 自己回答，也从不提供给模型。
- **按钮行。** 输入框上方有 Input、Instruction 和 Output 按钮（按键 1–3）；翻译进行中还会出现 **Cancel translation**（按键 4）。
- **安静的状态显示。** 输入框下方提示行的末尾显示简短状态，例如 `Translator · Input + Output` 或 `Translator · Input: translating…`。
- **原生翻译。** 每次新执行的输入或输出翻译只调用一次隔离的 `$.model.complete`，没有工具、历史记录、第二个 Claude 进程、AI 审核或修复调用；结束标记用于检查完成边界，在结束标记前被截断的回复会再向另一个模型请求一次。另可选用 Pi 后端，长回答中每个需要翻译的输出分段只进行一次 completion。
- **共享预检。** 两个方向都在调用模型前，由共享扫描器识别确定的字面量，包括未加引号的中文文件名、路径、标识符 / 设置和提及，并检查剩余正文。纯字面量输入 / 输出跳过，不调用翻译模型、不写翻译日志。引号内的中文正文仍可翻译；普通的 `OK` 输出会翻译。
- **记录。** 每次翻译还会生成一条模型从不读取的 transcript 通知，并在本地 journal 中记一行。Claude Code 原有的提示词行与原文同步展示时机保持不变。

## 环境要求

- **Claude Code 2.1.292 或更高版本**，这是安装器对本 mod 所用 Mods API 的最低要求。0.6.15 已在 **2.1.299** 上测试，包括真实终端和桌面界面 fixture；桌面界面和 skill 菜单 fixture 还在桌面应用自带的 **2.1.295** 上运行过。早期记录覆盖 **2.1.293**、**2.1.294** 和 **2.1.296**，但本补丁未重测这些旧版本；详见[验证记录](../docs/testing.md#verification-record-for-0615)（英文）。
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
|---|---|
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
- **按钮行。** 输入框上方的原有按钮行保留 **Input**、**Instruction**、**Output**，按键分别为 **1**、**2**、**3**，并与面板和命令保持同步。输入框为空时按数字并稍停，或先按 **Ctrl+X，再按 Tab** 聚焦按钮行；也可点击。这些是原生按钮热键，不是自定义快捷键：不会替换任何全局 Ctrl 快捷键或已有绑定。按钮行被折叠、隐藏或被调查问卷占据时，使用直接设置子命令。
- **你会看到什么。**
  - 提示词所在行显示模型收到的英文，你的中文原文直接绘制在其下方，标注为 `Translator · Input · original · display only`。这只是绘制：存储的行和模型上下文中都是英文。
  - 每个被翻译的提示词还会生成一条 `[Translator · Input · …]` 通知，包含原文和英文。Claude Code 在 transcript 视图（Ctrl+O）中显示这些通知，默认视图中不显示。
  - 无法翻译的提示词会被丢弃，并显示 `Prompt NOT sent: …` 消息。
  - 开启回答翻译后，中文会直接显示在每个最终回答下方，标注为 `Translator · Output · display only`。同样的文本也保存在一条 `[Translator · Output · display only]` 通知中。
  - 输入框下方的灰色提示行末尾显示简短状态：已开启的开关（`Translator · Input + Output`，或 `Translator · off`），翻译进行中时显示 `Translator · Input: translating…`。它取代了固定状态行；Claude Code 绘制固定状态行时会带警告符号和插件名。
  - 回答翻译失败时会显示一条简短的提示（toast），回答本身保持不变。

缓存、配置、存储位置、语言附加要求、`translator` 命令和不持久化选项，见[主指南](../README.zh-CN.md)。

五项设置均为按 **session ID** 存储的覆盖值，不是全局偏好。未指定的字段继承文件默认值；新会话从默认值开始，恢复相同 ID 会还原已保存的覆盖值。设置 `TRANSLATOR_NO_PERSIST=1` 时，五项都改为只保存在内存中。面板、命令或按钮均不能绕过环境变量的输入禁用锁。同一 mod 实例内，所有控制项按会话串行读改写并刷新。重叠修改均会保留；更新失败不会阻塞后续操作，会话变化使旧面板 / 按钮操作和状态刷新失效。这不是跨进程 store 锁。

### 取消翻译

只有输入或输出翻译待处理时，输入框上方按钮行及已打开的设置面板才会显示原生热键为 **4** 的 **Cancel translation** 按钮。输入框为空时按 **4** 并稍停；否则依次按 **Ctrl+X、Tab、4** 聚焦并触发按钮行，或直接点击按钮。**没有用于取消的斜杠命令或子命令**，也不拦截任意 Ctrl 快捷键。原有 **1/2/3** 按钮功能不变。

在翻译期间取消，会阻止原始输入和译后输入的提交。对于输出，保留已完成的原回答，不发布该次取消翻译的迟到结果。完整结果开始发布后，按钮即消失：宿主 state / 通知写入不可回滚，取消不是撤销操作。记录完成后，原生 abort 仍会检查并阻止输入提交。取消不改变设置，也不关闭后续翻译。mod 为每次翻译维护独立 controller，监听宿主 dispatch signal 和 `turn.abort`，并在会话刷新时取消旧会话工作。原生 completion 接收 abort signal；关闭 worker 流也会终止可选的 Pi 子进程。被取消的输出不会通过 fallback handler 重试。

证据范围有明确限制：原生 test kit / Node 测试检查两个方向的取消按钮、dispatch signal、会话变化和迟到结果。真实 Claude Code **2.1.294** fixture 验证了两种后端在**输出**待处理时的 `turn.abort`，包括原生 HTTP 连接关闭和 Pi 子进程终止。这不等于验证了各宿主阶段的物理 Escape 键路由；设置面板的 close-on-Escape 行为只是关闭 UI，不是翻译取消绑定。

## 工作原理

### 翻译后端

- **`claudeBackend: "native"`**（默认）。worker 准备遮蔽后的请求和内存中的 continuation；mod 调用一次 `$.model.complete`，再把 `finish` 发回 worker，由 worker 检查完成边界和字面量恢复安全、恢复字面量并保存结果。`finish` 返回结果或失败。唯一的例外是缺少结束标记的回复：这说明回复被截断了（达到输出上限，或模型的安全防护中途停止了回复；自 2026-10-14 起，Opus 5.5 的安全防护会在中途停止部分翻译）。这时 `finish` 会为另一个模型系列（Sonnet；如果翻译器本身已是 Sonnet 模型，则改用 Haiku）再准备一次同样的遮蔽请求，由 mod 发起第二次 completion。这次的回答为最终结果，mod 拒绝第三次请求。记录在 `model` 中写明实际完成翻译的模型，在 `fallbackFrom` 中写明被截断的模型。mod 每次请求都会读取 `$.session.model()`，因此翻译跟随当前模型，包括 `/model` 切换，除非文件中的 `claudeModel` 或会话的 `/translator model` 固定值覆盖它。显式的会话 `follow` 会清除实际使用的文件固定值，但不编辑文件。两者都不可用时，输入会被阻止。在会话模型更新（0.4.0）之前加载的 mod 不会发送模型，worker 会阻止其输入，并提示重启 Claude Code。`$.model.complete` 不带工具，也不带对话历史。**不要把它换成 `$.model.fork`**，后者会继承 transcript。
- **`claudeBackend: "pi"`。** 改用隔离 Pi 子进程后端。只有这个模式需要 Pi。文件中的 `provider` / `model` 默认值可由会话命令 `/translator model provider/model` 覆盖；`follow` 清除这两个字段，改用 Pi 配置的默认模型。会话思考档位覆盖值作为 `--thinking` 传入。

原生 completion 以翻译器实际采用的 `thinkingLevel` 作为 effort（文件默认 `medium`，或 `/translator thinking` 覆盖值；从不使用主会话自身的 effort），输出上限 32,000 tokens（与思考共用）；除非设置了 `timeoutMs`，否则不设时限。面板 / 状态报告请求的思考档位；宿主处理模型支持情况，对不接受 effort 的模型省略该值。`$.session.model()` 返回主循环模型解析后的 ID（`opus` 变为 `claude-opus-5-5`，`opus[1m]` 变为 `claude-opus-5-5[1m]`），`$.model.complete` 可以直接接受；这一点已在 2.1.292 上通过本地 fixture 核验。由于 completion 结果不说明回复停止的原因，每个请求都带有一个随机结束标记，缺少标记的回复会被视为不完整或被截断而拒绝。worker 在保存或提交译文前移除标记。API、worker 或校验失败都会阻止输入，失败的回复从不缓存，continuation 也从不写入磁盘。

### 字面量预检与回复安全

两个后端的语言判断都**只在翻译前**运行，早于读取模型 / 模式或启动 worker。同一个共享扫描器识别确定的代码、公式、链接、文件名（包括裸写的 `报告.md`）、路径和类字面量标识符 / 设置 / 提及。语言判断排除这些区间，需要翻译时也会在请求中遮蔽它们。不再剩余中文正文的输入原样通过；没有英文正文需要翻译的输出跳过。纯字面量文本在两个方向都跳过，不产生翻译请求或日志。有歧义的正文仍交给模型，引号内的中文正文仍可翻译。精确匹配且区分大小写的技术名称 / 标签 `Markdown`、`Mermaid`、`Downloads`、`Token`、`Tokens`，仍不会让其余全为中文的回答被当作英文。这份输出分类列表不会一概排除首字母大写的词，也不按中文字符占比判断；真正的英文正文和普通的 `OK` 输出仍会翻译。详见[本地语言判断](../README.zh-CN.md#本地语言判断)和[本地保护的内容](../README.zh-CN.md#本地保护的内容)。

这次 completion（或它唯一的一次后备请求）之后，worker 要求回复完成且非空、原生模式的末尾标记有效、占位符次数精确，输入还须保持受保护代码块的顺序，之后才恢复原始字节。失败时拦下输入或保留原回答。翻译后没有语言或语义检查，也没有 AI 审核或修复调用，Pi 后端的长输出分段同样如此。字面量内容不能触发语言拒绝。通过检查的结果仍可能不准确、未被翻译或使用错误的语言；这些结构性防护不保证语义质量。

输入缓存键为精确原文加扫描器 / 提示词契约。0.6.10 的契约升级会隔离旧的带版本条目。非空缓存候选（包括没有版本标记的旧记录）只须保留原文字面量的字节和出现次数，不重新检查其顺序、语言或语义。修改了字面量的候选会触发重新翻译。

沙箱禁止导入插件外文件，因此导入从纯共享扫描器逐字节生成的 `hooks/literals.js`。修改源码后运行 `npm run sync:shared`，用 `npm run check:shared` 只读检查一致性。Node worker 直接使用共享源码。

### 列出 `/translator`

`/translator` 有两处声明，这样在没有任何 hook 运行时生成的命令列表里也有它：

- **mod 的命令。** `session.start` 用 `$.command.register` 注册它（`hooks/settings.js` 中的 `COMMAND_SPEC`），在轮次进行中输入时立即运行。
- **`SKILL.md`**，名称、描述和参数提示与上面相同（由测试保持一致），并设置 `disable-model-invocation: true`，因此从不提供给模型。Claude Code 通过 `skills/` 链接把它当作你自己的一个 skill 读取。若以插件方式加载（`--plugin-dir`），Claude Code 会把它当作插件自身的 skill `/translator:translator` 读取，并带有别名 `/translator`，从而占用命令名；清单中的 `"skills": []` 避免了这种情况。

桌面应用需要这个文件：它在一次设置了 `disableAllHooks` 的简短 stream-json 运行中列出新会话的斜杠命令，而那里 `session.start` 从不运行。在列出该 skill 的会话中，Claude Code 会拒绝 mod 的注册（`it is the user's /translator`），`session.start` 则继续加载设置并恢复各行的绘制。`translator` 上的 `command.run` hook 回答每一次运行，因此引擎从不运行该 skill（否则其文本会发给模型）；出于同样的原因，它的 `.catch` 会以 `Translator: settings unavailable (…)` 回答失败。这段文本只在 Claude Code 读取你的 skills 却不运行 mod 时才有作用，例如禁用了 hooks（`disableAllHooks`）时：它要求模型说明 Translator 没有运行。safe 和 bare 模式同样会跳过你的 skills。

### 改写提交的提示词

```js
on('prompt.submit', async ($, e, next) => {
  // Translate before calling next; the original remains in editor history.
  return next({ ...e, text: english })
}).catch(() => ({ drop: 'Prompt NOT sent: translation unavailable' }))
```

`prompt.submit` 是一个事件；`$.prompt.submit(...)` 是另一个会提交**新提示词**的方法，本 mod 不使用它。改写时，附件、已有的 `context`、来源和队列标志都保持不变。只翻译来自输入框、SDK 或 print 模式以及远程控制的提示词；来自其他插件、peer agent、通知、定时任务和 subagent 的提示词原样通过。

没有任何 handler 会改写 Claude 的历史文件或提交输入框。在终端中，通过 `$.prompt.read` / `$.prompt.fill` 将已知的英文历史草稿恢复为中文原文；普通键入 / 粘贴和其他插件的填充被排除。未修改的调回原文会在确认原文字面量完整后显式重放其保存的译文，即使自动缓存关闭或记录使用旧契约也如此。编辑过的原文走正常翻译流程。当前 Input 开关和语言要求设置仍然生效。在原生 transcript 中，你的消息保存的是实际提交的译文；原文以仅供显示的方式绘制在其下方，并保存在通知和本地日志中。

Claude 2.1.296 的 Up / Down 历史导航不会触发 `prompt.edit`。只有终端草稿和已知原文同时存在时，才每 150 ms 在本地检查输入框；不发起模型请求，草稿清空或会话结束时停止。`prompt.edit` 和 `prompt.fill` 标记用户 / 插件修改，避免被误认为历史导航；第二次草稿 / 修订号检查拒绝过期填充。原生方向键绑定不变。近期共享历史和会话行提供持久化文本对；会话 `recall` 状态中的最多 250 对可跨插件重载保留，包括仅内存模式。缺失或有歧义的原文保持存储形式，不猜测。此功能仅限终端，不是桌面 / 无界面编辑器功能。详见[调回原始提示词](../README.zh-CN.md#调回原始提示词)。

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

这里的 `system` 行是 **transcript 通知**，不是给模型的系统提示词。引擎为它分配 ID，并将它作为 informational 行存入原生 JSONL。`user` 行虽然像其他非手动输入一样不显示为输入，但仍会**发送给模型**，因此本 mod 从不追加这种行。每个被存储的行都会经过 `session.append` 事件，该事件可以改写行内容，从而改变上下文；本 mod 只用它记录哪些行包含回复文本、哪一行是被翻译的提示词（见[绘制中文回答](#绘制中文回答)和[绘制原始提示词](#绘制原始提示词)），并原样转发每一行。

通知包含完整的原文和译文、存在时附加的实际提交要求，以及与本地私有日志对应的请求 ID 和路径。通知如何显示由宿主决定：2.1.292 将其存为 `info` 级别的行，终端只在 transcript 视图（Ctrl+O）中或使用 `--verbose` 时绘制它们。翻译记录只使用原生通知，从不使用会被截断的 `$.ui.log` 行；中文回答另行绘制。

### 翻译最终回答

`turn.complete.answer` 是最终的**可见**文本，不是隐藏思考。但在 2.1.292 中，只在 `turn.complete` 追加的通知可能赶不上 `-p`（print）模式的最后一次 transcript 刷盘，真实二进制的集成测试发现了这个问题。因此正常路径用异步生成器包裹 `turn.step`：

1. `yield* next(e)` 原样转发每个 chunk，并获得完整结果。
2. 只翻译主循环中回答非空、无工具调用、输出已开启的 `end_turn`，并且只有预检排除字面量后发现有英文正文需要翻译时才翻译。纯字面量回答也跳过。
3. 先在回答下方绘制中文（见下一节），再**在宿主最后一次刷盘前**追加为通知。
4. 原样返回原始结果。

`turn.complete` 是没有 provider step 的回合使用的去重 fallback。它的回答只是回复的最后一个文本行，而 step 的回答会合并全部文本行，因此只有没有任何 step 处理过的回合才会运行 fallback。预检跳过的回答也算已处理，单独看会被当作英文的末行（如 `OK`）不能触发第二次局部翻译。它的日志记录是持久的，但其通知能否进入原生 transcript 取决于宿主。本 mod 从不伪造 transcript ID，不直接写入 Claude Code 正在使用的 JSONL，也不为此修改 assistant 内容。

### 绘制中文回答

由于通知在默认视图中不显示，本 mod 还会把译文直接绘制在回答下方：

1. `session.append` 上针对 door `response` 的 hook 记录主循环存储的每个文本行的 ID，并把当前轮次的最后一行也保存在会话的 `$.state` 中（见[会话运行期间的更新](#会话运行期间的更新)），然后原样转发每一行。
2. 翻译成功后写入 mod 的会话 `$.state` family `answers`，仅以最后一个已存储文本行的 UUID 为键（`row:<uuid>`）。不使用文本哈希：`Done.` 等重复结尾不能识别整段回答。没有可靠 UUID 时（包括合成 fallback 回合），只使用原生通知。该 family 声明在 `types/index.d.ts` 中，并由 `plugin.json` 引用。
3. `AssistantMessage` 上的 `ui.render` hook 在绘制时读取该 family，因此写入会重绘这一行：先是引擎自身的绘制，再是一行淡色的 `Translator · Output · display only` 和以 Markdown 绘制的译文。

由多个文本行组成的回复只在最后一行下方显示译文；摘要行从不显示。改变的只是绘制：存储的回复、transcript 和模型上下文仍保留英文回答。关闭回答翻译会停止新的翻译；已经绘制的回答保留其译文。该行的 ID 还会在会话日志中与译文关联，因此恢复的会话会重新绘制它（见下一节）。

任何错误都会保留已完成的原始回答。每个回答每轮只尝试一次，因此通知失败不会通过 fallback 引发第二次翻译。

### 绘制原始提示词

模型收到实际提交的译文，而不是另一份原文副本，但你仍应看到自己写的内容：

1. `prompt.submit` 在传出英文之前，让这次翻译等待它的行：保存在本模块副本中，也保存在会话的 `$.state` family `waiting` 中。
2. `session.append` hook 看到保存了该英文的行后，把原文写入 `$.state` family `prompts`，以该行 ID 为键（`row:<uuid>`），并原样转发这一行。
3. `UserMessage` 上的 `ui.render` hook 先绘制引擎自身的行，再绘制一行淡色的 `Translator · Input · original · display only` 和中文原文。

这一行可能在 `prompt.submit` 返回很久之后才被保存；`prompt.submit` 返回只说明提示词已进入会话或已排队。轮次运行期间发送的提示词有两种保存方式：

- **并入正在运行的轮次**，成为一行 `queued_command`，其文本用引擎自己的若干行包住英文。用 Ctrl+X Ctrl+S 或 Ctrl+Enter 发送、或在工具调用边界按 Enter 时就是这样；在 2.1.294 上这一行经由 door `delivery` 到达，mod 按名称匹配它，不论经由哪个 door。
- **作为下一轮自己的提示词行**（door `prompt`），当本轮先结束时。

两种行都要求英文占满该行文本中的完整行才算匹配，从不匹配更长提示词中的一部分。译文会一直等待到它的行被保存，每个会话最多保留 20 条；如果下层插件丢弃了该提示词，译文也会被丢弃。作为安全网，对于以这里无法识别的形式保存的行，只要它是用户发出的提示词行、且显示的正好是某条等待中译文的英文，也会在下方绘制原文。

原文从不进入存储的行、transcript 中面向模型的文本或任何请求。

**随会话保存。** `$.state` 只在 Claude Code 运行期间存在，因此每个已绘制的行还会在会话日志（`claude-sessions/<session-id>.jsonl`，在双语记录旁的 `linkedRow` 记录）中与译文关联。会话启动或恢复时，mod 向 worker 读取这些关联，重新绘制原始提示词和中文回答，在桌面应用中也是如此（见下一节）。仅内存模式（`TRANSLATOR_NO_PERSIST=1`）不保存关联，重启后不会重新绘制。

### 在桌面应用中

Claude 桌面应用的 Code 标签页以无界面方式运行会话，并作为 `desktop` 界面请求会话绘制它显示的每一行。桌面应用根据自己保存的对话副本绘制各行，并用自己的 ID 命名它们，因此上面的绘制在那里需要三处补充：

- **提示词行显示英文。** 桌面应用根据你发送的内容绘制提示词，因此它的行会显示你的中文，下方又绘制同样的原文。当某一行显示的是原文时，mod 改为交给它实际发送的提示词，即模型读到的英文（连同其中的说明），与终端中这一行显示的一致。已经显示英文的行（例如桌面应用从 transcript 重新打开的会话）保持不变。
- **在桌面应用的 ID 下找到回答。** 桌面应用把回答的文本块命名为 `<API message id>-t<n>`，而 mod 看不到这个 ID：它以行的 UUID 作为译文的键。worker 从会话自己的 transcript 中读取消息 ID（按会话 ID 在 Claude Code 的 `projects/` 目录下查找，只读取），译文也会绘制在桌面应用的 ID 下。桌面应用如何计算 `n` 没有文档说明，因此两种计数都会使用：消息中的文本块，以及消息中的所有块；译文只绘制在文本与其关联行完全相同的那个块下方。
- **在发送时的 ID 下找到轮次进行中发送的提示词。** 并入正在运行轮次的提示词会保存为一行有自己 ID 的 `queued_command`，而桌面应用保留的是它发送该提示词时使用的 ID；这一行把它记录为 `source_uuid`。worker 从 transcript 中读取它，原文也会绘制在这个 ID 下。引擎要等到下一次保存会话时才把并入的这一行写进 transcript，而一个耗时较长的步骤可能把保存推迟到整轮结束，因此在此之前按文本绘制这一行：显示的正好是以这种方式并入的提示词的英文（或原文）时，原文会立即绘制在下方。不同原文得到相同英文属于有歧义的情况，不绘制原文，与 Pi 相同。每个步骤结束时都会再次查询该 ID。等到下一轮才运行的提示词以桌面应用的 ID 保存，无需其他处理。

桌面应用已连接时，worker 会在一行刚关联后立即查找这些 ID，在引擎写入该行之前最多查八次，每次间隔半秒。此外，它还会为所有已关联的行查找一次：在桌面应用已连接时恢复这些行，或者桌面应用第一次在某个会话中绘制行时，这也覆盖了恢复的会话和 mod 的重新加载；查找失败时，30 秒后的某次绘制会再试一次。它只读取 assistant 行和提到所查行的行，因此很长的 transcript 也花费不多。它们和其他显示记录一样，以显示它们的行的 ID 为键，从不以文本为键。桌面应用自身对这些行的绘制、Claude 移动应用和 VS Code 扩展均未测试。

**桌面应用运行期间的更新。** 根据 Claude Code 的 mod 参考文档，只有为桌面应用运行的会话设置了 `CLAUDE_CODE_PLUGIN_DIR_WATCH=1` 时，它们才会监视 mod 的文件夹。更新之后，请在正在运行的会话中执行 `/reload-plugins`，或者新建一个会话。

**第一条消息之前。** 对于项目文件夹中的会话，桌面应用要等你发送该会话的第一条消息时才启动 Claude Code；新会话的斜杠命令列表则来自一次关闭所有 hook 的简短 Claude Code 运行。第一条消息之前没有任何 mod 在运行，但 `SKILL.md` 让 `/translator` 出现在这个列表中。在新会话的空白界面上选择它（单独使用，或带上 `input off` 之类的设置），作为第一条消息发送：会话随之启动，mod 会自行回答，不调用模型，也不翻译。`/translator` 打开设置面板，设置命令对之后的提示词生效，Input、Instruction 和 Output 按钮行随之出现。在这条消息之前会话尚未运行，因此按钮行无法出现在空白界面上。桌面应用会把命令列表保留一段时间：更新后，`/translator` 可能要过几分钟或重启桌面应用才会出现。要改变每个新会话的初始设置，请编辑文件默认值（`config.json`）。

### 会话运行期间的更新

agent 直接从你的克隆或安装目录加载 mod，因此更新、`git pull` 或切换分支都会改变正在运行的会话下的文件。随后 Claude Code 会重新加载模块：在当前轮次结束时，或在本插件注册的命令或工具（例如 `/translator`）即将运行时提前进行。重新加载会得到一份变量全新的模块副本。旧副本把正在运行的 hook 执行完，之后的所有事件都交给新副本。worker（`bridge.mjs` 及 `../shared/`）每次请求都重新启动，因此始终运行磁盘上的文件。

翻译会跨越这次切换继续进行：

- **两份副本都需要的信息保存在会话的 `$.state` 中**，每个会话一个成员：等待提示词行的译文（`waiting`）、当前轮次最后一个回复行（`reply`，每轮开始时清空）、最近一次被接手翻译的回答（`handled`），以及设置 `TRANSLATOR_NO_PERSIST=1` 时的会话设置（`memory`）。如果某个回答的 step 在旧副本中运行，而新副本保存了它的回复行并收到 `turn.complete`，这个回答仍只翻译一次，并绘制在它的行下方。
- **每份副本运行自己的 worker**，即插件目录（`$.plugin.root`）中的 `bridge.mjs`，除非 `bridgePath` 选项指定了其他路径。
- **worker 接受旧副本发送的内容。** 如果 Claude Code 拒绝重新加载（`reload failed, the previous version stays loaded`），之前的副本会通过更新后的 worker 继续翻译。由其他版本保存的会话设置会被忽略，而不是报错。
- **写入 journal 的关联会被等待完成**，因此 hook 返回后即停止的副本不会丢失恢复会话时用于重新绘制的记录。

同一次 dispatch 中对 `$.state` 的所有读取都看到第一次读取时的状态。因此 `turn.step` hook 在 step 结束前不读取任何内容，到那时它的回复行已经保存。

## 限制与信任

- 在受支持的版本中，Mods 默认开启。`--safe-mode`、`--bare`、`disableAllHooks`、未受信任的工作区或受管理策略都可能禁用本插件；宿主拒绝加载时，插件无法强制执行翻译。禁用 hooks 时，`/translator` 只来自 `SKILL.md`，模型会回复说 Translator 没有运行；safe 和 bare 模式还会跳过你的 skills，因此那里没有 `/translator`。新安装后，请先用 `/translator status` 确认再依赖它。不需要旧的早期访问开关 `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`。
- 本 mod 可以启动固定的 Node worker、读写自身的本地翻译记录，并使用 Claude Code 的隔离 completion API（显式配置时也可使用 Pi 的服务商）。这不是沙箱。提示词以 JSON 形式通过标准输入传给 worker，从不经过 shell 插值或进程参数，主对话也从不传给 worker。
- 使用 `--no-session-persistence` 时，还要设置 `TRANSLATOR_NO_PERSIST=1`，让 mod 不写入历史、日志和设置存储；mod 无法读取该命令行参数。无界面宿主自行决定如何显示通知；本地记录和主上下文隔离仍然有效。

## API 参考

- [Mods 概览](https://code.claude.com/docs/en/plugins/mods/overview)
- [Mods 事件和方法](https://code.claude.com/docs/en/plugins/mods/reference)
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
node --test test/bridge.test.mjs test/claude-safety-regression.test.mjs test/claude-integration.test.mjs test/claude-cancellation.test.mjs test/claude-live-session.test.mjs test/claude-tui.test.mjs test/claude-desktop.test.mjs test/claude-skill.test.mjs test/corpus-hosts.test.mjs
```

这些命令都不调用托管模型。最后一条命令让真实的 Claude Code 二进制在两种后端下访问 HTTP fixture：Pi 后端连接一个假 Pi 进程，原生后端使用 Claude Code 真实的 completion API，并刻意让 Pi 不可用。它检查通知、模型收到的英文、缓存复用、失败阻止以及恢复会话后的隔离。原生模式通过安装器在临时 home 中创建的 skills 链接发现插件，因此测试的始终是本克隆，而不是另一份已安装的副本。mod test kit 覆盖统一命令、原生五项设置面板、同步按钮行、仅待处理时显示的按键 4、提示行状态，以及译文回答的绘制。语料测试会把最难的中英混合提示词送入真实二进制。test kit 对 `$.session.append` 的限制由真实二进制的通知 / 恢复测试覆盖，而不是伪造 stub。详见[测试矩阵](../docs/testing.md)（英文）。

另有两项真实二进制测试覆盖更新和轮次进行中发送的提示词。`claude-live-session.test.mjs` 在一份 mod 副本上保持一个无界面会话（`--input-format stream-json`，并设置 `CLAUDE_CODE_PLUGIN_DIR_WATCH=1`），且不创建任何 `~/.agents` 链接。它检查轮次进行中发送的提示词关联到保存它们的行，以及修改 mod 会在两轮之间重新加载它，同时翻译继续进行。`claude-tui.test.mjs` 通过 tmux 驱动真实的终端界面：轮次进行中的 Ctrl+X Ctrl+S 和 Enter、由 `/translator` 在轮次中途触发的重新加载，以及在新进程中 `--resume`。未安装 tmux 时会跳过并说明原因。

`claude-desktop.test.mjs` 以桌面应用的方式驱动一个无界面会话：它作为 `desktop` 界面连接，并用桌面应用使用的 props 和 ID 请求绘制各行。它检查显示中文的提示词行会被交给英文，下方只绘制一次原文；中文回答绘制在 `<message id>-t<n>` 下，先思考再回答的消息也是如此，且不会绘制在其他块下；轮次进行中发送的提示词在它发送时的 ID 下绘制原文，桌面应用按自己的中文副本绘制它时也会得到英文；并入耗时较长轮次的提示词在该轮下一个步骤仍在运行时就显示原文；以及这些在 `--resume` 后都会重新出现。要测试其他 Claude Code 二进制（例如桌面应用自带的版本），把一个运行它的 `claude` 放在 `PATH` 最前面。

`claude-skill.test.mjs` 像安装器那样把 mod 链接进 skills 文件夹，并像桌面应用为新会话所做的那样在关闭所有 hook 的情况下列出命令：`/translator` 恰好出现一次，来自 `SKILL.md`，名称、描述和提示都与 mod 一致。作为新会话的第一条消息发送时，`/translator` 打开设置面板，按钮行显示文件中的设置，且没有模型请求；随后一条设置命令会改变按钮行；普通提示词的请求会向模型提供另一个 skill，但从不提供 `/translator`；会话的调试日志中没有 mod 被跳过的 hook。用 `--plugin-dir` 加载同一副本时，只列出 mod 自己的 `/translator`。一项 Node 检查确保 `SKILL.md` 与 `COMMAND_SPEC` 一致，并确保清单中的 `"skills": []` 仍在。

真实 fixture 还会核对多文本块消息 UUID 与显示状态、两个方向的固定 / 跟随模型及思考档位请求、主模型 / 配置未被修改、恢复会话时设置还原，以及新会话的默认值。原生和 Node 回归覆盖格式错误的设置、环境锁、面板 / 命令 / 按钮同步更新、持久化与仅内存队列、失败更新、过期会话回调及重复回答结尾。取消测试覆盖 worker / model / finish 待处理阶段及迟到结果的丢弃；单独的真实宿主 abort fixture 验证两种后端的输出取消。这些 fixture 不调用付费模型。[0.6.15 验证记录](../docs/testing.md#verification-record-for-0615)（英文）报告 1,024 项 Node 测试和 56 项原生插件测试通过，无跳过项，覆盖预检、单次 completion 安全、历史原文调回与重放、字面量完整性，以及保持不变的同步 transcript 展示。

要移除本 mod，删除每个账号 `skills/` 目录下的 `translator` 链接，然后重启 Claude Code。如果 Pi 仍在使用共享的 `translator` 目录，请保留它。本地记录和缓存不会被自动删除。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors。
