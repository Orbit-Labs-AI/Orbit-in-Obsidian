# Prompt Translate for Claude Code

[English](README.md) | 简体中文

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)

本目录是 [Prompt Translate](../README.zh-CN.md) 的 Claude Code 适配器，以名为 **`local-translation`** 的 Claude Code mod 形式提供。安装方法、全部设置和隐私说明见[主指南](../README.zh-CN.md)。本页说明该 mod 在 Claude Code 中的行为，以及背后的设计决定。

## 环境要求

- **Claude Code 2.1.292 或更高版本**，提供本 mod 使用的 Mods API。已在 2.1.292 上验证。
- **Node.js 22.19 或更高版本。**
- **完整的 `prompt-translate` 目录**，而不只是本文件夹：worker（`bridge.mjs`）会导入 `../shared/`。
- **不需要** Pi。默认的原生后端通过 Claude Code 自身隔离的 `$.model.complete` API 翻译，不复制凭据，也不另外启动 Claude 进程。

## 安装

在 `prompt-translate` 目录中运行 `./install.sh --agent claude`，或直接运行 `./install.sh` 让它自动选择。安装器会把 mod 链接到 Claude Code 的用户 `skills/` 目录：

```text
<claude-config>/skills/local-translation  ->  ~/.agents/hooks/prompt-translate/claude-code
~/.agents/hooks/prompt-translate          ->  克隆目录中的 prompt-translate 目录
```

除非传入 `--claude-dir` 或设置了 `CLAUDE_CONFIG_DIR`，`<claude-config>` 默认为 `~/.claude`。要在另一个 Claude Code 账号中使用本 mod，用该账号的目录再运行一次安装器；每个账号各有一个指向同一份源码的链接。

然后启动新的 Claude Code 会话并检查：

- `/translation-status` 显示三个开关。
- `claude plugin details local-translation` 显示 `local-translation@skills-dir`。其中的“Hooks (0)”只统计 classic settings hooks；`claude plugin validate` 会列出 mod 的事件。

无需修改其他任何设置：settings hooks、指令、权限规则、模型设置和快捷键都保持不变。

开发时为单个会话加载本 mod：

```sh
claude --plugin-dir /path/to/orbit-tools/Hooks/prompt-translate/claude-code
```

每次只使用一种加载方式：账号已经通过 `skills/` 链接发现本插件时，不要再加 `--plugin-dir`。如果 worker 放在非常规位置，请把插件选项 `bridgePath` 设为 `claude-code/bridge.mjs` 的绝对路径。旧的、指向原顶层 `bridge.mjs` 的非空 `bridgePath` 必须更新。

## 使用

- **命令。** `/translate`、`/translate-language` 和 `/translate-output` 接受 `on`、`off`、`toggle` 或 `status`；不带参数时切换状态。`/translation-status` 显示全部三个开关。
- **按钮行。** 输入框上方的按钮行显示 **Input**、**EN→ZH instruction** 和 **Chinese output** 三个按钮，按键分别为 **1**、**2**、**3**。输入框为空时按数字并稍停，或先按 **Ctrl+X，再按 Tab** 聚焦按钮行。这些是受支持的按钮热键，不是自定义快捷键，不会替换任何全局 Ctrl 快捷键或已有绑定。按钮行被折叠、隐藏或被调查问卷占据时，请使用命令。
- **你会看到什么。**
  - 每个被翻译的提示词都会生成一条 `[Prompt translation · …]` 通知，包含原文和英文。Claude Code 在 transcript 视图（Ctrl+O）中显示这些通知，默认视图中不显示。
  - 无法翻译的提示词会被丢弃，并显示 `Prompt NOT sent: …` 消息。
  - 开启回答翻译后，中文会直接显示在每个最终回答下方，标注为 `Chinese translation · display only`。同样的文本也保存在一条 `[Chinese output translation · display only]` 通知中。
  - 回答翻译失败时会显示一条简短的提示（toast），回答本身保持不变。

缓存、配置、存储位置、语言附加要求、`agent-translate` 命令和不持久化选项，见[主指南](../README.zh-CN.md)。

同一 mod 实例内，按 session 串行处理控制项的读改写和刷新，包括仅内存模式。重叠开关保留双方修改；更新失败不会阻塞后续操作，会话变化使旧操作 / 状态刷新失效。这不是跨进程 store 锁。

## 工作原理

### 翻译后端

- **`claudeBackend: "native"`**（默认）。worker 准备遮蔽后的请求和内存中的 continuation；mod 调用 `$.model.complete`，再把 `finish` 发回 worker，由 worker 校验回复、恢复字面量并保存结果。mod 每次请求都会读取 `$.session.model()`，因此翻译跟随会话当前模型，包括 `/model` 切换；设置 `claudeModel` 则固定使用一个模型。两者都不可用时，输入会被阻止。在会话模型更新（0.4.0）之前加载的 mod 不会发送模型，worker 会阻止其输入，并提示重启 Claude Code。`$.model.complete` 不带工具，也不带对话历史。**不要把它换成 `$.model.fork`**，后者会继承 transcript。
- **`claudeBackend: "pi"`。** 改用旧的隔离 Pi 子进程后端。只有这个模式需要 Pi，也只有它使用共享的 `provider` / `model` 覆盖配置。

原生 completion 以 `thinkingLevel` 作为 effort（默认 `medium`，而不是会话自身的 effort），输出上限 32,000 tokens（与思考共用），并使用配置的超时。`$.session.model()` 返回主循环模型解析后的 ID（`opus` 变为 `claude-opus-5-5`，`opus[1m]` 变为 `claude-opus-5-5[1m]`），`$.model.complete` 可以直接接受；这一点已在 2.1.292 上通过本地 fixture 核验。由于 completion 结果不说明回复停止的原因，每个请求都带有一个随机结束标记，缺少标记的回复会被视为不完整或被截断而拒绝。worker 在保存或提交译文前移除标记。API、worker 或校验失败都会阻止输入，失败的回复从不缓存，continuation 也从不写入磁盘。

### 排除字面量的本地判断

两个方向在读取模型 / 模式或启动 worker 前排除已识别字面量，再判断正文。输入须含 Han 正文；输出须含 Latin 正文且无 Han 正文。中文或混排正文使输出跳过，但中文文件名、路径和代码不会阻止英文正文回译。空输出或仅含字面量的输出跳过。标记严格恢复，拒绝不安全的旧缓存。详见[受保护的字面量](../README.zh-CN.md#受保护的字面量)。

沙箱禁止导入插件外文件，因此导入从纯共享扫描器逐字节生成的 `hooks/literals.js`。修改源码后运行 `npm run sync:literals`，用 `npm run check:literals` 只读检查一致性。Node worker 直接使用共享源码。

### 改写提交的提示词

```js
on('prompt.submit', async ($, e, next) => {
  // Translate before calling next; the original remains in editor history.
  return next({ ...e, text: english })
}).catch(() => ({ drop: 'Prompt NOT sent: translation unavailable' }))
```

`prompt.submit` 是一个事件；`$.prompt.submit(...)` 是另一个会提交**新提示词**的方法，本 mod 不使用它。改写时，附件、已有的 `context`、来源和队列标志都保持不变。只翻译来自输入框、SDK 或 print 模式以及远程控制的提示词；来自其他插件、peer agent、通知、定时任务和 subagent 的提示词原样通过。

没有任何 handler 会修改你的提示词历史，也不会填充或提交输入框。调出的历史提示词由独立的精确文本缓存处理。在原生 transcript 中，你的消息保存的是实际提交的英文；原文保存在通知和本地日志中。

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

这里的 `system` 行是 **transcript 通知**，不是给模型的系统提示词。引擎为它分配 ID，并将它作为 informational 行存入原生 JSONL。`user` 行虽然像其他非手动输入一样不显示为输入，但仍会**发送给模型**，因此本 mod 从不追加这种行。每个被存储的行都会经过 `session.append` 事件，该事件可以改写行内容，从而改变上下文；本 mod 只用它记录哪些行包含回复文本（见[绘制中文回答](#绘制中文回答)），并原样转发每一行。

通知包含完整的原文和译文、存在时附加的实际提交要求，以及与本地私有日志对应的请求 ID 和路径。通知如何显示由宿主决定：2.1.292 将其存为 `info` 级别的行，终端只在 transcript 视图（Ctrl+O）中或使用 `--verbose` 时绘制它们。翻译记录只使用原生通知，从不使用会被截断的 `$.ui.log` 行；中文回答另行绘制。

### 翻译最终回答

`turn.complete.answer` 是最终的**可见**文本，不是隐藏思考。但在 2.1.292 中，只在 `turn.complete` 追加的通知可能赶不上 `-p`（print）模式的最后一次 transcript 刷盘，真实二进制的集成测试发现了这个问题。因此正常路径用异步生成器包裹 `turn.step`：

1. `yield* next(e)` 原样转发每个 chunk，并获得完整结果。
2. 只翻译主循环中回答非空、无工具调用、输出已开启且排除字面量后正文符合条件的 `end_turn`。
3. 先在回答下方绘制中文（见下一节），再**在宿主最后一次刷盘前**追加为通知。
4. 原样返回原始结果。

`turn.complete` 是没有 provider step 的回合使用的去重 fallback。它的回答只是回复的最后一个文本行，而 step 的回答会合并全部文本行，因此只有没有任何 step 处理过的回合才会运行 fallback。因中文正文而跳过也算已处理，不能让英文末行触发第二次局部翻译。它的日志记录是持久的，但其通知能否进入原生 transcript 取决于宿主。本 mod 从不伪造 transcript ID，不直接写入 Claude Code 正在使用的 JSONL，也不为此修改 assistant 内容。

### 绘制中文回答

由于通知在默认视图中不显示，本 mod 还会把译文直接绘制在回答下方：

1. `session.append` 上针对 door `response` 的 hook 记录主循环存储的每个文本行的 ID，并原样转发每一行。
2. 翻译成功后写入 mod 的会话 `$.state` family `answers`，仅以最后一个已存储文本行的 UUID 为键（`row:<uuid>`）。不使用文本哈希：`Done.` 等重复结尾不能识别整段回答。没有可靠 UUID 时（包括合成 fallback 回合），只使用原生通知。该 family 声明在 `types/index.d.ts` 中，并由 `plugin.json` 引用。
3. `AssistantMessage` 上的 `ui.render` hook 在绘制时读取该 family，因此写入会重绘这一行：先是引擎自身的绘制，再是一行淡色的 `Chinese translation · display only` 和以 Markdown 绘制的译文。

由多个文本行组成的回复只在最后一行下方显示译文；摘要行从不显示。改变的只是绘制：存储的回复、transcript 和模型上下文仍保留英文回答。绘制内容保存在会话状态中，因此在新进程中恢复的会话会以英文显示之前的回答，它们的通知仍在 transcript 视图中。关闭回答翻译会停止新的翻译；已经绘制的回答保留其译文。

任何错误都会保留已完成的原始回答。每个回答每轮只尝试一次，因此通知失败不会通过 fallback 引发第二次翻译。

## 限制与信任

- 在受支持的版本中，Mods 默认开启。`--safe-mode`、`--bare`、`disableAllHooks`、未受信任的工作区或受管理策略都可能禁用本插件；宿主拒绝加载时，插件无法强制执行翻译。新安装后，请先用 `/translation-status` 确认再依赖它。不需要旧的早期访问开关 `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`。
- 本 mod 可以启动固定的 Node worker、读写自身的本地翻译记录，并使用 Claude Code 的隔离 completion API（显式配置时也可使用 Pi 的服务商）。这不是沙箱。提示词以 JSON 形式通过标准输入传给 worker，从不经过 shell 插值或进程参数，主对话也从不传给 worker。
- 使用 `--no-session-persistence` 时，还要设置 `AGENT_TRANSLATE_NO_PERSIST=1`，让 mod 不写入历史、日志和开关存储；mod 无法读取该命令行参数。无界面宿主自行决定如何显示通知；本地记录和主上下文隔离仍然有效。

## API 参考

- [Mods 概览](https://code.claude.com/docs/en/plugins/mods/overview)
- [Mods 事件和方法](https://code.claude.com/docs/en/plugins/mods/reference)
- [获取当前版本的类型声明](https://code.claude.com/docs/en/plugins/mods/create#get-the-types-for-your-build)
- [UI 与按钮键盘规则](https://code.claude.com/docs/en/plugins/mods/interface)
- [测试 mod](https://code.claude.com/docs/en/plugins/mods/test)
- [Classic hooks](https://code.claude.com/docs/en/hooks#userpromptsubmit)

公开的声明可能落后于已安装的二进制版本。本 mod 依据本地生成的 **2.1.292 声明** `.claude-plugin/types/claude-code/index.d.ts` 编写，并通过对本地 fixture 的真实请求核验。这些自动生成的声明被 Git 忽略，不属于源码；Claude Code 会重新生成它们。

## 验证与移除

在 `prompt-translate` 目录中运行：

```sh
npm run check:literals
claude plugin validate ./claude-code
claude plugin test ./claude-code
node --test test/claude-integration.test.mjs
```

这些命令都不调用托管模型。最后一条命令让真实的 Claude Code 二进制在两种后端下访问 HTTP fixture：Pi 后端连接一个假 Pi 进程，原生后端使用 Claude Code 真实的 completion API，并刻意让 Pi 不可用。它检查通知、模型收到的英文、缓存复用、失败阻止以及恢复会话后的隔离。原生模式通过安装器在临时 home 中创建的 skills 链接发现插件，因此测试的始终是本克隆，而不是另一份已安装的副本。mod test kit 覆盖命令、按钮行和译文回答的绘制；它尚不支持 2.1.292 新增的 `$.session.append` 方法的 stub。详见[测试矩阵](../docs/testing.md)（英文）。

真实 fixture 还会核对多文本块消息 UUID 与显示状态。原生和 Node 回归覆盖重复回答结尾、并发开关、失败更新及会话切换，不调用付费模型。

要移除本 mod，删除每个账号 `skills/` 目录下的 `local-translation` 链接，然后重启 Claude Code。如果 Pi 仍在使用共享的 `prompt-translate` 目录，请保留它。本地记录和缓存不会被自动删除。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors。
