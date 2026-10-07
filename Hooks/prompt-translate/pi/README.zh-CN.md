# Prompt Translate for Pi

[English](README.md) | 简体中文

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)

本目录是 [Prompt Translate](../README.zh-CN.md) 的 Pi 适配器：一个入口为 **`index.ts`** 的 Pi 扩展。安装方法、全部设置和隐私说明见[主指南](../README.zh-CN.md)。本页说明该扩展在 Pi 中的行为及其组织方式。

所有 Pi 专属代码都在这里；共享的翻译规则位于 `../shared/`。本目录只负责 Pi 注册、事件处理、分支历史、会话日志，以及可选的 Pi 子进程后端。

## 安装与加载

在 `prompt-translate` 目录中运行：

```sh
./install.sh --agent pi
```

安装器会把扩展加入 Pi `settings.json` 的 `extensions` 列表，并保留其他所有内容：

```json
{
  "extensions": ["/absolute/HOME/.agents/hooks/prompt-translate/pi/index.ts"]
}
```

这里展示的是安装器添加的条目，而不是用来覆盖你设置文件的内容。`--pi-dir` 或 `PI_CODING_AGENT_DIR` 可以选择非默认的 agent 目录。安装器会在修改前备份设置、保留你的其他扩展，并迁移已知的旧 `pi.ts` 注册；不会修改项目级注册。

修改源码或注册方式后，执行 `/reload` 或重启 Pi；用 `/translate status` 确认扩展已加载。只修改配置文件时，下一次请求就会生效。

开发时只加载此入口：运行 `pi -e /path/to/orbit-tools/Hooks/prompt-translate/pi/index.ts`，同时不要在其他地方重复注册。包清单同样只暴露 `./pi/index.ts`。Pi 提供 SDK 和 TUI 依赖，因此无需用 npm 安装任何内容。

## 在 Pi 中使用

- **开关。** 使用 `/translate`、`/translate-language` 和 `/translate-output`，参数为 `on`、`off`、`toggle` 或 `status`；也可使用快捷键 **Ctrl+Alt+T**、**Ctrl+Alt+L** 和 **Ctrl+Alt+Y**。开关状态跟随当前活动的对话分支。
- **你的提示词。** 每个被翻译的提示词都会记录为一条对话条目，无论折叠还是展开，都显示完整的原文和英文。模型不会读取这些条目。
- **回答。** 开启回答翻译后，翻译进行期间状态栏显示 “Translating final output to Chinese…”，完成后中文会作为一条独立条目显示在回答之后。
- **失败与其他模式。** 失败以警告形式显示。RPC 模式下，记录以通知形式发送；没有 UI 时，预览写入标准错误，从不写入协议的标准输出。

## 工作原理

| 模块 | 职责 |
|---|---|
| `index.ts` | 入口：记录的渲染器、控制项，以及 `input` 和 `turn_end` 事件处理 |
| `input.mjs` | 翻译或复用输入，在调用模型前写入日志，保留图片，替换或拦下提示词 |
| `output.mjs` | 只翻译完整、公开的最终回答；负责显示和记录，从不替换或重新提交回答 |
| `controls.mjs` | 三个命令和快捷键；根据活动分支重建开关状态 |
| `history.mjs` | 活动分支上的旧记录，以及共享的、带版本的精确匹配缓存 |
| `trace.mjs` | 保存在会话旁的日志；从不写入 Pi 的原生会话文件 |
| `model.mjs` | 选择翻译模型：会话模型，以及按模型能力限制后的 `thinkingLevel` |
| `backend.mjs` | 隔离的 Pi 子进程，供命令行工具和 Claude Code 的可选 Pi 后端使用 |

**输入。** 翻译因任何原因失败时（包括 UI、存储或运行时错误），handler 都返回 `action: "handled"` 以拦下提示词；否则 Pi 对扩展错误的常规处理可能会放行原文。成功时返回 `action: "transform"`，携带英文提示词和原始图片。双语记录写入不进入模型上下文的 custom entries。

**翻译请求。** 每次翻译都是一个独立的 `ctx.modelRegistry.streamSimple` 请求，不带对话历史、工具和缓存会话，也不做服务商重试。它使用每次请求时重新读取的会话当前模型，思考档位取共享的 `thinkingLevel`（默认 `medium`），而不是会话自身的档位：会话为 `max` 时，翻译使用同一模型的 `medium`。该档位会被限制在模型支持的范围内，方式与 Pi 限制会话档位相同；不支持推理的模型不会收到推理选项。可选的 `provider` / `model` 覆盖只选择翻译模型，从不改变主模型。语言附加要求和回答翻译是相互独立的开关。

**回答。** 回答翻译会忽略工具调用、隐藏思考、未完成或被中断的回答，以及所有非 assistant 消息。消息 ID 防止在活动分支上重复翻译。失败时保留原回答；切换会话会丢弃尚未完成的翻译。

**存储。** 使用 `--no-session` 时，所有内容只保存在内存中。持久会话即使在 Pi 写入第一条原生对话行之前，也会获得写前日志。本扩展从不修改输入框及其历史，也从不修改模型可见的消息。

## 验证

在 `prompt-translate` 目录中运行：

```sh
node --test test/pi-input.test.mjs test/pi-output.test.mjs test/pi-integration.test.mjs
```

集成测试使用真实的 Pi SDK、安装器生成的设置条目、隔离的 agent 目录和本地 HTTP 模型 fixture。它检查实际发出的请求、渲染器、缓存复用、从磁盘恢复、开关状态恢复、回答的隔离，以及首次输入失败时写入的日志。缺少 SDK 时，测试会跳过并注明，这不算通过。Pi 不在常规 managed 布局中时，请设置 `PI_SDK_PATH`。

配置、隐私和限制详见[主指南](../README.zh-CN.md)、[架构](../docs/architecture.md)（英文）和[测试矩阵](../docs/testing.md)（英文）。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors。
