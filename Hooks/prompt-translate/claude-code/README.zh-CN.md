# local-translation — Claude Code mod

[English](README.md) | 简体中文

这是 [Orbit Tools](../../../README.zh-CN.md) 中 [Prompt Translate hook](../README.zh-CN.md) 的 Claude 适配器。权威源码位于本仓库的 `Hooks/prompt-translate/claude-code/`。共享指南包含安装步骤、完整配置和数据保留规则；本页说明 Claude 专属 API 及兼容性设计。

已验证 **Claude Code 2.1.292**。需要该版本的 Mods API、Node >=22.19，以及本目录的 `bridge.mjs` 和 `../shared/`。默认原生后端使用 Claude 自身隔离的 `$.model.complete` API：**不需要 Pi**。不复制凭据，也不递归启动 Claude 子进程。

在工具包根目录执行 `./install.sh --agent claude` 安装；也可执行 `./install.sh`，自动选择唯一已安装的 agent，或在两者都有时交互选择。其他账号通过 `CLAUDE_CONFIG_DIR` 或 `--claude-dir` 指定。完整目录与协议见[架构及 worker 协议](../docs/architecture.md)（英文）。

## 本机安装布局

稳定路径 `~/.agents/hooks/prompt-translate` 是指向 `~/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate` 的目录符号链接。迁移后下列现有链接仍可使用；`.agents/` 中没有第二份源码：

```text
~/.claude/skills/local-translation          -> ~/.agents/hooks/prompt-translate/claude-code
~/.claude-account2/skills/local-translation -> 同一个插件
```

启动新的 Claude 会话。Claude 会发现用户 `skills/` 目录中的插件；`claude plugin details local-translation` 应显示 `local-translation@skills-dir`。列表中的 “Hooks (0)” 统计的是 classic settings hooks，不是 hooks 模块；`claude plugin validate` 会列出 mod 事件。不需要修改现有 settings hooks、指令、权限规则、模型设置或快捷键。

开发或显式单会话加载：

```sh
HOOK="$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
claude --plugin-dir "$HOOK/claude-code"
```

每次只使用一种加载方式。若账号已经通过用户目录链接发现该插件，不要再同时使用 `--plugin-dir`。`~/.agents/hooks/prompt-translate/` 必须提供完整工具包，而不只是本插件目录，因为 Node worker 还会导入共享模块。也可把 `bridgePath` 配成 `claude-code/bridge.mjs` 的绝对路径。指向旧根目录 `bridge.mjs` 的非空覆盖值必须手动更新。

命令：`/translate`、`/translate-language`、`/translate-output`，参数为 `on|off|toggle|status`；`/translation-status` 显示全部模式。不带参数时切换状态。输入框上方按钮区依次提供 **1**、**2**、**3** 三个热键。输入框为空时按数字并稍停，或先 **Ctrl+X，再 Tab** 聚焦按钮区，然后按数字。它们是受支持的按钮热键，不是自造的 custom keybinding ID。不覆盖全局 Ctrl 快捷键或用户已有绑定；按钮区被折叠、隐藏或被调查问卷占据时，仍可使用命令。

缓存语义、配置、精确存储位置、语言附加要求、全局 `agent-translate` 命令和不持久化选项，见[共享指南](../README.zh-CN.md)。

## 独立翻译后端

- `claudeBackend: "native"`（默认）：worker 准备遮蔽后的请求及内存 continuation，mod 调用 `$.model.complete`，再发送 `finish` 给 worker 校验、恢复字面量并保存。mod 每次请求都会读取 `$.session.model()`，因此翻译跟随会话当前模型，包括 `/model` 切换；设置 `claudeModel` 则固定使用该模型。两者都不可用时阻止输入。更新 checkout 后须重启 Claude Code：此次变更前加载的 mod 不会发送模型，worker 会阻止其输入并提示重启。该 API 不包含工具或对话历史；**不能替换为 `$.model.fork`**，后者会继承 transcript。
- `claudeBackend: "pi"`：显式使用旧的隔离 Pi 子进程后端。只有这个模式依赖 Pi，并使用共享的 `provider` / `model` 覆盖配置。

原生 completion 以 `thinkingLevel` 作为 effort（默认 `medium`，而非会话自身的 effort），输出上限 32000 tokens（与 thinking 共用），并使用配置的超时。`$.session.model()` 返回主循环模型解析后的 ID（`opus` → `claude-opus-5-5`，`opus[1m]` → `claude-opus-5-5[1m]`），`$.model.complete` 可直接接受；已在 2.1.292 上通过本地 fixture 核验。API 不提供 provider stop reason，因此每个请求必须有随机末尾完成标记，以拒绝不完整或截断的回复。worker 在保存或提交前移除标记。API、worker 或校验失败都会阻止输入，不缓存失败结果。continuation 不会落盘成额外票据。

## 已验证的关键 API 区别

官方参考：

- [Mods 概览](https://code.claude.com/docs/en/plugins/mods/overview)
- [Mods 事件和方法](https://code.claude.com/docs/en/plugins/mods/reference)
- [为已安装版本生成声明](https://code.claude.com/docs/en/plugins/mods/create#get-the-types-for-your-build)
- [UI 与按钮键盘规则](https://code.claude.com/docs/en/plugins/mods/interface)
- [测试 mod](https://code.claude.com/docs/en/plugins/mods/test)
- [Classic hooks](https://code.claude.com/docs/en/hooks#userpromptsubmit)

公开 GitHub 声明可能落后于本机二进制版本。实现使用本地为 **2.1.292 生成的声明** `.claude-plugin/types/claude-code/index.d.ts`，并通过真实宿主与本地 fixture 请求核验。

### 改写提交的提示词

```js
on('prompt.submit', async ($, e, next) => {
  // Translate before calling next; the original remains in editor history.
  return next({ ...e, text: english })
}).catch(() => ({ drop: 'Prompt NOT sent: translation unavailable' }))
```

`prompt.submit` 是事件；`$.prompt.submit(...)` 是另一个会提交**新提示词**的方法，本工具不使用它。改写时保留 attachments、现有 `context`、origin 和队列标志。只翻译输入框、SDK/print 和远程控制产生的用户提交；其他插件、peer agents、通知、定时任务和 subagents 均绕过。

没有 handler 会改写用户历史，或填充/提交编辑器。再次提交历史提示词时使用独立的精确文本翻译缓存。原生 transcript 中的用户消息保存实际提交的英文，中文原文保存在 system notice 和本地日志中。

Claude mod 抛出异常且没有 `.catch` 时会被跳过，即 fail-open。因此本 mod 在调用 `next` **之前**发生翻译、worker 执行、本地记录或预览失败时，明确丢弃该次输入。不会用 `additionalContext` 附加译文来代替失败处理，因为那会让中文原文仍进入模型上下文。

### 持久化仅供显示的记录

生成的 `SessionAppendArgs` 声明明确区分：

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

这里的 `system` 是 **transcript 通知**，不是 LLM system instruction。它由引擎分配 UUID，并作为 informational row 写入原生 JSONL。追加 `user` 消息即使没有普通用户输入的外观，也**会发给模型**，所以不能使用。名称相近的 `session.append` 事件用于改写现有存储行，可能改变上下文；本工具也不使用它替换主 assistant 输出。

双语通知包含完整原文、译文、启用时的实际提交后缀，以及与私有 sidecar 对应的请求 ID/路径。通知折叠与显示方式由宿主控制：2.1.292 把通知存为 `info` 级别的行，终端只在 ctrl+o transcript 视图或 `--verbose` 下绘制它。全文保存在原生 session 和日志中。翻译记录仅使用原生 system notices，不使用可能截断内容的 `$.ui.log`；中文回答另行绘制（见下文）。

### 最终输出翻译与已发现的宿主边界

`turn.complete.answer` 是最终**可见文本**，不是隐藏思考。但在 2.1.292 中，如果只在该事件追加 system notice，可能赶不上 `-p` 的最后一次 transcript 刷盘。真实集成测试发现了这个问题。

正常路径因此用异步生成器包裹 `turn.step`：

1. `yield* next(e)` 原样转发所有 chunk，并获得完整结果。
2. 只翻译主循环的 `end_turn`，要求回答非空且没有工具调用。
3. 先在回答下方绘制中文（见下一节），再在**宿主最后一次刷盘前**将译文追加为 system notice。
4. 原样返回原始结果。

`turn.complete` 是没有 provider step 时的去重 fallback。它的回答只是回复的最后一个文本行，而 step 的回答会合并全部文本行，因此只有没有任何 step 翻译过的回合才会运行它。sidecar 仍然持久化，但这类合成回合中原生 notice 的持久化受宿主边界限制。mod 不伪造 transcript ID、不直接写 Claude 的活动 JSONL，也不修改 assistant 内容来绕过该问题。

### 绘制中文回答

由于通知在终端默认视图中不显示，mod 还会把译文直接绘制在回答下方：

1. `session.append` 上针对 door `response` 的 hook 记录主循环存储的每个文本行的 id，并原样转发每一行。
2. 翻译成功后写入 mod 的会话 `$.state` family `answers`：一份以最后一个文本行的 id 为键（`row:<uuid>`），一份以回答文本的哈希为键（`text:<length>:<FNV-1a>`），后者供 fallback 路径使用。该 family 声明在 `types/index.d.ts` 中，并在 `plugin.json` 里引用。
3. `AssistantMessage` 上的 `ui.render` hook 在绘制时读取该 family，因此写入会重绘这一行：先是引擎自身的绘制，再是一行淡色的 `Chinese translation · display only` 和以 Markdown 绘制的译文。

由多个文本行组成的回复只在最后一行下方显示译文；摘要行不显示。改变的只是绘制：存储的回复、transcript 和模型上下文仍保留英文回答。绘制内容保存在会话状态中，因此在新进程中恢复的会话会以英文显示此前的回答，其通知仍可在 ctrl+o 中查看。关闭输出翻译会停止新的翻译；已绘制的回答保留其译文。

任何错误都保留已完成的原始回答。每个回答每轮只尝试一次，通知失败不会通过 fallback 再次触发翻译。

## 限制与信任

当前支持版本默认启用 Mods。`--safe-mode`、`--bare`、`disableAllHooks`、未受信任工作区或受管理策略可能禁用插件。宿主拒绝加载时，插件不能强制执行翻译；新安装应先检查 `/translation-status`。不需要旧的早期访问开关 `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`。

mod 有权启动固定的 Node worker、读写自身本地翻译记录，以及调用 Claude 的隔离 completion API；显式配置 Pi 时则使用 Pi provider。这不是安全沙箱。提示词经 JSON stdin 传入，不参与 shell 插值或进程参数。主对话从不传给 worker。

使用 `--no-session-persistence` 时，还要设置 `AGENT_TRANSLATE_NO_PERSIST=1`，阻止本工具的外部历史、日志和模式存储写入；mod 无法读取该宿主 CLI 标志。无界面宿主可能自行决定如何显示 system notices，但本地记录与主上下文隔离边界不变。

## 验证与移除

```sh
HOOK="$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
claude plugin validate "$HOOK/claude-code"
claude plugin test "$HOOK/claude-code"
node --test "$HOOK/test/claude-integration.test.mjs"
```

这些测试不调用托管模型。最后一条命令让真实 Claude 二进制在两个后端模式下访问 HTTP fixture：可选 Pi 后端使用假进程，原生后端使用 Claude 实际 completion API，同时明确让 Pi 不可用。测试检查原生 notices、模型接收英文、缓存复用、失败阻止，以及会话恢复后的隔离。原生模式通过临时 HOME 中安装器真正创建的 skills 链接发现插件。测试针对当前 checkout，不使用另一个已安装副本。详见[测试矩阵](../docs/testing.md)（英文）。

自动生成的 `.claude-plugin/types/` 声明被 Git 忽略，可由 Claude 重新生成，不随源码分发。内置 mod test kit 覆盖命令、键盘按钮和译文回答的绘制，但在 2.1.292 中尚不支持新 `$.session.append` 方法的 stub。

移除时，取消每个账号 `skills/` 下的 `local-translation` 符号链接并重启。如果 Pi 仍使用共享翻译器，不要删除共享目录。本地记录和缓存不会自动清除。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors。
