# Translator for Pi

[English](README.md) | 简体中文

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/translator?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/translator)

本目录是 [Translator](../README.zh-CN.md) 的 Pi 适配器：一个入口为 **`index.ts`** 的 Pi 扩展。安装方法、全部设置和隐私说明见[主指南](../README.zh-CN.md)。本页说明该扩展在 Pi 中的行为及其组织方式。

所有 Pi 专属代码都在这里；共享的翻译规则位于 `../shared/`。本目录只负责 Pi 注册、事件处理、分支历史、会话日志，以及可选的 Pi 子进程后端。

## 功能

- **输入 hook。** `input` handler 翻译中文提示词，并把英文连同你的图片一起返回。任何失败（包括存储或 UI 错误）都会拦下提示词，而不是发送原文。
- **回答翻译。** 开启 Output 后，`turn_end` handler 翻译每个完整的最终回答，并把中文作为一条独立条目添加在回答之后。回答本身从不被替换或重新提交。
- **双语卡片。** 每次翻译都是一条会话条目，无论折叠还是展开，都同时显示原文和译文。模型从不读取这些条目。
- **设置面板。** `/translator` 打开紧凑的原生面板，包含 Input、Instruction、Output、Model（可搜索）和 Thinking；按 `?` 查看所选行的说明。
- **开关栏与快捷键。** 编辑器下方的开关栏显示 Input、Instruction 和 Output；fullscreen 模式下可点击，也可按 Ctrl+Alt+T、L 或 Y。Ctrl+Alt+C 取消两个方向上待处理的翻译。
- **分支设置。** 设置按对话分支保存，并随树导航、重载和恢复会话生效。
- **隔离请求。** 每次翻译都是一个单独的 `streamSimple` 请求，不带历史记录、工具或重试，使用会话模型或固定的模型，并采用翻译器自己的思考档位。
- **日志。** 每次翻译在调用模型之前就记入会话文件旁的日志，因此即使第一条提示词失败也会留下记录。

## 安装与加载

在 `translator` 目录中运行：

```sh
./install.sh --agent pi
```

安装器会把扩展加入 Pi `settings.json` 的 `extensions` 列表，并保留其他所有内容：

```json
{
  "extensions": ["/absolute/HOME/.agents/hooks/translator/pi/index.ts"]
}
```

这里展示的是安装器添加的条目，而不是用来覆盖你设置文件的内容。`--pi-dir` 或 `PI_CODING_AGENT_DIR` 可以选择非默认的 agent 目录。安装器会在修改前备份设置、保留你的其他扩展，并迁移已知的旧 `pi.ts` 注册；不会修改项目级注册。

修改源码或注册方式后，执行 `/reload` 或重启 Pi；用 `/translator status` 确认扩展已加载。在此之前，正在运行的 Pi 会完整保留已加载的版本：磁盘上的更新从不与它混用。Pi 只允许命令重新加载扩展，因此扩展无法自行应用更新。只修改配置文件时，下一次请求就会生效。

开发时只加载此入口：运行 `pi -e /path/to/orbit-tools/Hooks/translator/pi/index.ts`，同时不要在其他地方重复注册。包清单同样只暴露 `./pi/index.ts`。Pi 提供 SDK 和 TUI 依赖，因此无需用 npm 安装任何内容。

入口通过 Pi 的同步 jiti loader 加载本地依赖图，因此 `/reload` 会刷新深层 `.mjs` 和入口本身，不复用 Node 原生 ESM 缓存。宿主 SDK / TUI 的共享模块身份保持不变。

## 在 Pi 中使用

**`/translator` 是唯一的翻译斜杠命令。** 在 TUI 中不带参数时，打开紧凑的原生设置面板：**Input**（输入）、**Instruction**（语言要求）、**Output**（输出）、**Model**（翻译模型）和 **Thinking**（思考档位）。默认视图共九行：简短标题、五项控件和一行按键提示。ON/OFF 标记突出开关状态；解析后的模型在同一行显示，思考档位仅在实际生效值不同时显示箭头，例如 `max → high` 或 `medium → off`。无需展开帮助，也能看到锁定和模型不可用状态。

使用 **↑/↓** 移动、**Enter/Space** 修改、**Esc** 关闭；修改立即生效。按 **?** 显示或隐藏当前选项的说明，包括思考档位差异的原因；也可用 `/translator status` 查看完整状态。面板使用 Pi 的 `SettingsList`，以及可搜索的 `SelectList` / `Input` 模型选择器，提供 **Follow session** 和可用的注册表模型。在模型选择器内，`?` 是普通搜索字符，**Esc** 返回设置列表。关闭面板会恢复编辑器焦点，不改变草稿。

```text
/translator
/translator status
/translator help
/translator input [on|off|toggle|status]
/translator instruction [on|off|toggle|status]
/translator output [on|off|toggle|status]
/translator model [follow|provider/model]
/translator thinking [low|medium|high|xhigh|max]
```

三个开关子命令不带值时切换状态；`model`、`thinking` 不带值时只报告设置。无效参数和未知模型 ID 不改变已保存的设置。配置过程不调用模型，也从不改变主模型或其思考档位。模型固定值作用于两个翻译方向；`model follow` 覆盖文件固定值，并跟随后续主模型切换。思考档位独立（默认 `medium`），不继承主对话设置。更换模型或思考档位后，仍可复用有效的输入缓存；要强制使用新译文比较，请关闭缓存。

- **原有控制项。** fullscreen 模式下点击输入框下方的 **Input**、**Instruction**、**Output**。**Ctrl+Alt+T/L/Y** 保留输入 / 语言要求 / 输出切换功能，在设置面板内也可使用。面板、命令、快捷键和按钮栏共享实时状态。按钮栏支持换行，不抢占草稿或焦点；regular 模式使用键盘控制。RPC / JSON / print 不创建终端控件或面板；无参数命令改为显示状态和帮助。全局默认值在输入 / agent 边界刷新；选择模型会刷新翻译器信息。强制关闭的输入显示为锁定；配置不可读时禁用旧控制状态。
- **范围。** 五项设置均为文件默认值之上的分支级覆盖，在树导航、重载和恢复会话时还原；新会话从文件默认值开始。`--no-session` 只在内存中保存。不会编辑共享配置或主模型设置。分支 / 会话变化会关闭面板并使旧回调失效。修改作用于后续翻译，不改变正在进行的请求快照。
- **取消输入和输出翻译。** **Ctrl+Alt+C** 取消两个方向，包括同时进行的请求，以及面板获得焦点时。取消输入后不提交原文或译文；取消输出后保留已完成的原回答。快捷键不改变设置，也不关闭后续翻译。没有用于取消的斜杠命令或子命令。
- **你的提示词。** 每个被翻译的提示词都会记录为一条对话条目，无论折叠还是展开，都显示完整的原文和英文。Pi 工作期间发送的 steering 和 follow-up 消息也会得到同样的条目。模型不会读取这些条目。
- **回答。** 开启回答翻译后，翻译进行期间状态栏显示 `Translator · Output: translating to Chinese…`，完成后中文会作为一条独立条目显示在回答之后。
- **失败与其他模式。** 失败以警告形式显示。RPC 模式下，记录以通知形式发送；没有 UI 时，预览写入标准错误，从不写入协议的标准输出。

宿主提供 `ctx.signal` 时，handler 会将它与自身取消 signal 合并。idle 输入预处理期间的普通 SDK / RPC `abort()` 不能可靠地替代快捷键；回归套件将这一限制与成功的取消检查分开记录。树导航、重载和 shutdown 会使输入和输出工作失效，并阻止迟到写入。直接调用 SDK dispose 会阻止迟到结果，但请求可能持续至完成或超时。Pi 1.0.4 和 1.1.0 上的检查对真实 SDK 请求调用已注册的快捷键 handler；不宣称验证了物理 Escape 键或实际按键传递。

## 工作原理

| 模块 | 职责 |
|---|---|
| `index.ts` | 入口：记录的渲染器、控制项，以及 `input` 和 `turn_end` 事件处理 |
| `input.mjs` | 翻译或复用输入，在调用模型前写入日志，保留图片，替换或拦下提示词 |
| `output.mjs` | 只翻译完整、公开的最终回答；负责显示和记录，从不替换或重新提交回答 |
| `controls.mjs` | 统一命令、按钮 / 快捷键操作、经校验的分支设置，以及面板 / 控件生命周期 |
| `settings.mjs` | 原生五项设置面板、可搜索的注册表模型选择器，以及实际思考档位反馈 |
| `widget.mjs` | 输入框下方开关布局、主题、换行和原生鼠标命中判断 |
| `history.mjs` | 活动分支上的旧记录，以及共享的、带版本的精确匹配缓存 |
| `trace.mjs` | 保存在会话旁的日志；从不写入 Pi 的原生会话文件 |
| `model.mjs` | 选择翻译模型：会话模型，以及按模型能力限制后的 `thinkingLevel` |
| `backend.mjs` | 隔离的 Pi 子进程，供命令行工具和 Claude Code 的可选 Pi 后端使用 |

**输入。** 翻译因任何原因失败时（包括 UI、存储或运行时错误），handler 都返回 `action: "handled"` 以拦下提示词；否则 Pi 对扩展错误的常规处理可能会放行原文。成功时返回 `action: "transform"`，携带英文提示词和原始图片。双语记录写入不进入模型上下文的 custom entries。

**翻译请求。** 每次翻译都是一个独立的 `ctx.modelRegistry.streamSimple` 请求，不带对话历史、工具和缓存会话，也不做服务商重试。它使用实际生效的分支 / 文件模型固定值，或在跟随模式下逐次读取会话当前模型。翻译器的 `thinkingLevel`（默认 `medium`，可用 `/translator thinking` 覆盖）独立于主会话档位：没有覆盖时，会话为 `max`，翻译仍请求 `medium`。Pi 将其限制到模型支持范围，不支持推理的模型不接收推理选项。固定模型不可用时会失败，而不是静默切换到主模型。模型固定值和思考档位的修改均不调用 Pi 主模型的设置方法。语言附加要求和回答翻译仍是独立开关。

**语言判断。** 两个方向在配置 / 历史 / 模型操作前判断，判断对象是排除已遮蔽字面量、引号内中文字符串和类代码名称后剩余的文本。输入在仍含中文正文或提示词没有英文单词时翻译；输出在含英文正文且不含中文正文时翻译。共享扫描器只遮蔽确定不是正文的内容，并逐字节恢复；不确定的内容交给翻译器。遗留中文正文或丢失占位符的译稿会修复一次，仍失败则拦下提示词。缓存输入也须通过同样的检查。详见[本地保护的内容](../README.zh-CN.md#本地保护的内容)。

**后端隔离。** 可选 CLI 子进程除禁用上下文文件、工具、扩展、MCP 和持久化，还显式传入 `--append-system-prompt ""` 以取代 APPEND_SYSTEM 自动发现。

**回答。** 回答翻译会忽略工具调用、隐藏思考、未完成或被中断的回答，以及所有非 assistant 消息。消息 ID 防止在活动分支上重复翻译。失败时保留原回答；切换会话会丢弃尚未完成的翻译。

**存储。** 使用 `--no-session` 时，所有内容只保存在内存中。设置通过不进入上下文的 `translation-mode` 条目保存为字段补丁，而不是文件默认值的快照：旧布尔条目仍有效，模型修改以原子的 `provider` / `model` 对保存，`follow` 保存为 `null` / `null`。格式错误的补丁整条忽略。持久会话即使在 Pi 写入第一条原生对话行之前，也会获得翻译写前日志。本扩展从不修改输入框及其历史，也从不修改模型可见的消息。

## 验证

在 `translator` 目录中运行：

```sh
node --test test/pi-*.test.mjs test/backend.test.mjs
```

集成测试使用真实的 Pi SDK、安装器生成的设置条目、隔离的 agent 目录和本地 HTTP 模型 fixture。它检查实际发出的请求、渲染器、缓存复用、从磁盘恢复、分支设置恢复、两个方向中仅影响翻译器的模型 / 思考档位覆盖、回答的隔离，以及首次输入失败时写入的日志。缺少 SDK 时，测试会跳过并注明，这不算通过。Pi 不在常规 managed 布局中时，请设置 `PI_SDK_PATH`。

额外回归通过实际 fullscreen 渲染器检查原始鼠标事件、草稿焦点、窄布局、分支变化及运行中源码升级。原生设置组件的测试覆盖紧凑布局、按需帮助、模型搜索、键盘 / 焦点和鼠标路由、五个思考选项、同一行内的请求 / 实际生效档位反馈、快捷键同步、环境锁、Unicode、主题切换、CSI-u 问号输入、搜索选择稳定性和过期回调。真实 TUI fixture 在编辑器槽位挂载面板，并验证调整窗口大小后的鼠标路由。真实 SDK 测试在不改变主会话的前提下检查固定 / 跟随模型的请求及档位限制，并暂停本地翻译响应，验证 Ctrl+Alt+C 取消输入、输出和两者同时进行的请求。重载 / dispose / 会话替换会拒绝迟到结果；另有回归记录普通 idle 输入 abort 的限制。真实 CLI 请求验证不包含合成的全局 / 祖先目录指令。这些不等同物理终端测试。它们在 Pi 1.0.4 和 1.1.0 上均通过；结果见验证记录。

配置、隐私和限制详见[主指南](../README.zh-CN.md)、[架构](../docs/architecture.md)（英文）和[测试矩阵](../docs/testing.md)（英文）。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors。
