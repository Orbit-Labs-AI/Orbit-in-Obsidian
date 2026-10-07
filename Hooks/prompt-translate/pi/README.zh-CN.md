# Pi 适配器

[English](README.md) | 简体中文

所有 Pi hook 代码都放在本目录。入口是 **`index.ts`**，不再是 `../pi.ts`。共享翻译规则位于 `../shared/`；本目录只负责 Pi 注册、事件处理、分支历史、会话轨迹，以及可选的 Pi 子进程后端。

## 安装与加载

```sh
cd "$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
./install.sh --agent pi
```

安装器会合并已有的个人 `settings.json`：

```json
{
  "extensions": ["/absolute/HOME/.agents/hooks/prompt-translate/pi/index.ts"]
}
```

这只是注册条目的示例，**不是覆盖整个设置文件的命令**。使用 `--pi-dir` / `PI_CODING_AGENT_DIR` 可以选择非默认 agent 目录。安装器在修改前备份设置、保留其他扩展，并迁移已知的旧 `pi.ts` 注册；不会修改项目级注册。

源码或注册变化后，执行 `/reload` 或重启 Pi，再用 `/translate status` 确认加载。仅配置内容的变化会在每次请求时读取，无需重载。

开发时可用 `pi -e /path/to/pi/index.ts` 单独加载此入口；不要同时在其他位置重复注册。包清单同样只暴露 `./pi/index.ts`。Pi 提供 SDK 和 TUI 依赖，不需要执行 npm install。

## 模块职责

| 模块 | 职责与边界 |
|---|---|
| `index.ts` | 自定义记录渲染、控制命令、`input` / `turn_end` 事件注册 |
| `input.mjs` | 翻译或复用输入、请求前写日志、保留图片、替换或阻止提交 |
| `output.mjs` | 只处理完整的公开最终回答；仅显示和记录，不替换回答或再次提交 |
| `controls.mjs` | 三组命令与快捷键，根据活动分支恢复模式 |
| `history.mjs` | 当前分支的旧记录适配与共享的版本化精确缓存 |
| `trace.mjs` | 会话旁路日志，不直接写入 Pi 原生会话文件 |
| `model.mjs` | 翻译模型与 thinking level：会话模型及截断后的 `thinkingLevel` |
| `backend.mjs` | 供独立 CLI / Claude 可选 Pi 后端使用的隔离 Pi 子进程 |

输入失败时返回 `action: "handled"`，UI、存储或运行时错误也不例外，否则 Pi 默认的扩展异常处理可能放行原文。成功时返回 `action: "transform"`，携带英文提示词和未修改的图片。双语内容放在不参与模型上下文的 custom entries 中。TUI 显示完整原文与译文；RPC 接收通知；无界面模式的预览写入 stderr，不污染协议 stdout。

翻译使用独立的 `ctx.modelRegistry.streamSimple` 请求，不包含主对话历史或工具，不带缓存会话，也不做 provider 重试。它使用每次请求时读取的会话当前模型，thinking level 取共享的 `thinkingLevel`（默认 `medium`），而不是会话自身的设置：会话模型为 `max` 时，翻译使用同一模型的 `medium`。该档位会按模型支持的档位截断，方式与 Pi 截断会话档位相同；不支持 reasoning 的模型不发送 reasoning 选项。可选的 `provider` / `model` 只覆盖翻译模型，不改变主模型。语言附加要求与输出翻译开关相互独立。

输出处理会忽略工具调用、隐藏思考、未完成或中断的回答，以及非 assistant 消息。通过消息 ID 在当前分支去重。失败时保留原始最终回答；会话切换会使尚未完成的翻译结果失效。

`--no-session` 模式只使用内存。持久会话即使尚未创建第一条原生对话记录，也会生成写前旁路日志。不修改输入框及其历史，也不直接修改模型可见的会话消息。

## 验证

```sh
node --test test/pi-input.test.mjs test/pi-output.test.mjs test/pi-integration.test.mjs
```

从工具包根目录运行。集成测试使用真实 Pi SDK、安装器生成的设置条目、隔离的 agent 目录和本地 HTTP 模型 fixture，检查真实请求、渲染、缓存复用、磁盘恢复、模式恢复、输出隔离，以及首次输入失败时的日志持久化。

缺少 SDK 时会明确跳过，不能算作验证通过。Pi 不在 managed 安装布局时，可设置 `PI_SDK_PATH`。

配置、隐私和限制详见[共享使用指南](../README.zh-CN.md)、[架构说明](../docs/architecture.md)和[完整测试矩阵](../docs/testing.md)。后两份技术文档使用英文维护。

## 许可证

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors。
