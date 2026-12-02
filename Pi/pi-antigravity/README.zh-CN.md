# Pi Antigravity

[English](./README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Pi](https://img.shields.io/badge/host-Pi%201.5%2B-8A2BE2)](#运行要求)

**Orbit Labs 维护的 Pi Antigravity Provider 插件：支持实时回合中（mid-turn）steering 注入、codemode/MCP 工具桥接与完整的 `/model` 模型选择。**

Pi Antigravity（`@orbit-labs-ai/pi-antigravity`）在 Pi 中通过官方 Antigravity ACP 服务（`agy acp`，默认）或 `stream-json` 引擎注册 `antigravity/*` 模型。插件通过本地回环认证 MCP 服务将 Pi 工具（包括 `codemode`、扩展工具与内置 MCP 工具）桥接给 `agy`，并在工具调用返回时**实时注入** Pi 的 steering 消息，而不是等上一轮回答完全结束后才补发。

> **上游来源与跟踪策略**：基于 `@estebanforge/pi-antigravity-bridge@1.17.2`（MIT）分支独立维护，不再全量跟随上游直接覆盖更新，而是持续跟踪上游提交并按需选择性移植修复；详见 [docs/upstream.md](docs/upstream.md)（英文）。

## 相对上游 1.17.2 的核心改进

- **实时回合中 steering 注入**：当 Pi 在桥接工具返回后立即 drain 你的 steering prompt 时，插件会将 steering 文本（追加在工具输出末尾，避免超大输出被中间截断时丢失）及用户附带的图片直接写入正在返回的 MCP `CallToolResult`。`agy` 在紧接着的下一步推理就能立即看到并遵守 steering 指令，最终合并输出**单一、完整的回答**，不再出现“先写完旧答案、结束后再起第二轮零散回答”的撕裂现象。
- **慢工具轮询与本地桥接工具无缝投递**：运行超过 ~20 秒并升级为轮询的工具会在 `bridge_poll_result`、`bridge_tool_info`、`activate_skill` 或升级回执返回时立刻附带待投递的 steering 消息；仅包含审批门禁（approval park）且后续未调用任何桥接工具的极端场景仍会无损回落到回合结束后补发。
- **边界与游标健壮性**：修复 dead-turn 同时存在滞后工具结果（`late`）与 steering 消息时的重复投递问题；在会话压缩（`session_compact`）时重置 steering 游标，并在 `/tree`、`/fork`、`/compact` 导致历史缩短时自动清理过期游标。
- **Orbit Labs 独立目录与无损迁移**：配置与会话绑定默认存放在 `~/.pi/agent/pi-antigravity/`，日志存放在 `~/.pi/extensions-data/orbit-labs-ai/pi-antigravity/logs/`。首次加载时会自动从旧版 `~/.pi/agent/antigravity-bridge/` 单向无损复制 `config.json`、`models-cache.json` 与 `sessions.json`，不覆盖目标已有文件，也不删除旧目录。
- **严格 TypeScript 与 `pi-lens` 零警告加固**：全包所有源码与文档均通过严格 `tsc` 检查及 `pi-lens` 0 error / 0 warning 校验。

## 运行要求

- **Node.js**：`>= 22.19.0`
- **Pi**：`@earendil-works/pi-coding-agent` `>= 1.5.1`（已在 Pi `1.7.0` 验证）
- **Antigravity CLI**：已安装并登录 `agy`（`agy --version`，已在 `1.5.21` 验证）

## 安装与快速开始

建议将生产运行的插件副本放在独立目录（不要直接指向频繁切换分支的 Git 工作区），例如 `~/.local/share/orbit-tools/pi-antigravity-0.0.2`。

### 方式一：本地版本化快照安装（Orbit Tools 推荐）

```sh
mkdir -p ~/.local/share/orbit-tools/pi-antigravity-0.0.2
# 从 Orbit Tools 0.0.2 发布版或检出目录复制 Pi/pi-antigravity 后执行：
cd ~/.local/share/orbit-tools/pi-antigravity-0.0.2
npm ci --omit=dev --ignore-scripts --legacy-peer-deps
```

在 `~/.pi/agent/settings.json` 的 `packages` 数组中登记该路径，并移除原有的 `npm:@estebanforge/pi-antigravity-bridge`（避免同时加载两个 Antigravity provider 冲突）：

```json
{
  "packages": [
    "/Users/<你的用户名>/.local/share/orbit-tools/pi-antigravity-0.0.2"
  ]
}
```

### 方式二：npm 安装

```sh
pi install npm:@orbit-labs-ai/pi-antigravity@0.0.2
```

重启 Pi 或执行 `/reload`，通过 `/model` 选择 `antigravity/*` 模型，或运行 `/agy doctor` 查看状态。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `/agy` | 打开交互式设置面板 |
| `/agy doctor` | 查看引擎、CLI 版本、配置路径、桥接统计与告警 |
| `/agy engine acp\|stream-json` | 切换底层引擎（下次启动 Pi 生效） |
| `/agy bridge all\|mcp\|codemode\|none` | 控制通过回环 MCP 暴露给 `agy` 的 Pi 工具集合 |
| `/agy mode accept-edits\|plan` | 切换 Antigravity 执行模式 |
| `/agy thinking low\|medium\|high\|xhigh` | 设置 `AskAntigravity` 默认思考档位 |
| `/agy digest on\|off` | 开关跨 provider / 压缩后的上下文摘要交接 |
| `/agy system-prompt on\|off` | 开关新会话首轮发送 Pi 系统提示与 `AGENTS.md` |
| `/agy clear` | 清空 Pi 与 Antigravity 的会话绑定记录 |

## 配置文件

运行时配置位于 `<agentDir>/pi-antigravity/config.json`（默认 `~/.pi/agent/pi-antigravity/config.json`）。示例：

```json
{
  "engine": "acp",
  "mode": "accept-edits",
  "handoff": "digest",
  "readOnly": false,
  "skipPermissions": true,
  "defaultModel": "gemini-4-neon",
  "defaultThinking": "xhigh",
  "askTool": true,
  "webTools": false,
  "bridgeTools": "codemode",
  "digest": true,
  "systemPrompt": true,
  "inactivityTimeoutMin": 5,
  "approvals": {
    "gateMode": "auto",
    "mode": "ask"
  },
  "acp": {
    "usageEstimate": "estimate",
    "sessionTimeoutMs": 20000,
    "sessionRetryOnTimeout": false
  }
}
```

常用环境变量覆盖：`AGY_ENGINE`、`AGY_MODE`、`AGY_BRIDGE_TOOLS`、`AGY_HANDOFF`、`AGY_SKIP_PERMISSIONS`、`AGY_READONLY`、`AGY_DEFAULT_MODEL`、`AGY_DEFAULT_THINKING`、`AGY_DEBUG=1`、`PI_CODING_AGENT_DIR`。

## 数据位置、网络访问与隐私

- **状态与缓存**：`~/.pi/agent/pi-antigravity/{config.json,sessions.json,models-cache.json}`（`0600` 权限、原子写入）。
- **ACP 隔离主目录**：`~/.pi/agent/pi-antigravity/acp-homes/`（每会话临时目录，退出时清理）。
- **按日日志**：`~/.pi/extensions-data/orbit-labs-ai/pi-antigravity/logs/<YYYY-MM-DD>.ndjson`（默认仅记录错误；自动脱敏密钥与 token；保留 14 天）。
- **网络与模型访问**：模型推理由本机已登录的 `agy` CLI 执行；MCP 桥接服务仅监听 `127.0.0.1` 并校验每进程随机生成的 `x-bridge-token` 请求头。
- **失败策略**：未认证的 MCP 请求、已隐藏/未激活的 Pi 工具以及未经批准的受控原生工具调用均采用 fail-closed 拒绝策略。

## 开发、测试与验证

在 `Pi/pi-antigravity` 目录执行：

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm run typecheck
npm test
npm audit --omit=dev
```

- `npm run typecheck` 自动解析已安装的 Pi SDK（通过 `PI_SDK_PATH` 或 `~/.pi/agent/install/current-version`）并对 `src/` 与 `extensions/` 执行严格 TypeScript 检查。
- `npm run link-host-types` 把该 Pi SDK 及其附带的类型包链接到 `node_modules/`，让编辑器或语言服务器通过 `tsconfig.json` 解析宿主导入。这些链接只在本机，Git 会忽略；`npm ci` 会删除它们，之后请重新运行。
- `npm test` 运行离线自动化测试，覆盖实时 mid-turn steering 注入（`test/steering.test.mjs`）、运行时/schema 克隆/配置迁移（`test/runtime.test.mjs`）及打包与文档完整性检查（`test/package.test.mjs`），不触发付费模型调用。
- **已知边界**：当 `agy` 仅使用内部思考或原生工具完成整个回合、未触发任何 Pi 桥接工具调用时，Pi 会像对待其他所有 provider 一样将 steering 消息排队至本轮结束；只要触发了桥接工具往返，Pi 在工具返回后排入的 steering 消息都会实时回合中注入。

## 卸载与清理

1. 从 `~/.pi/agent/settings.json` 中移除该插件路径（或 `npm:@orbit-labs-ai/pi-antigravity`），然后重启 Pi 或执行 `/reload`。
2. 删除本地安装目录 `~/.local/share/orbit-tools/pi-antigravity-0.0.2`。
3. 如需清理状态与日志，可删除 `~/.pi/agent/pi-antigravity/` 与 `~/.pi/extensions-data/orbit-labs-ai/pi-antigravity/`。

## 许可证

MIT — 见根目录 [LICENSE](../../LICENSE) 与本包 [LICENSE](LICENSE)。
