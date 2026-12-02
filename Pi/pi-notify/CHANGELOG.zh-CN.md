# 更新日志

[English](./CHANGELOG.md) | 简体中文

## 0.0.9 — 2026-12-03

### 变更

- `package.json` 把 TypeScript 示例导入的 Pi SDK（`@earendil-works/pi-coding-agent`）声明为可选的 peer 依赖：它由 Pi 提供，npm 不会安装副本。通知行为和设置均不变。

## 0.0.8 — 2026-12-02

### 新增

- 新增 `npm run link-host-types` 和 `tsconfig.json`，让编辑器或语言服务器用已安装的 Pi SDK 检查 TypeScript 示例。

### 变更

- CLI 测试把 `subprocess.run` 的替身放在 `self.subprocess_run`，不再遮盖 `TestCase.run`；一项无效声音名称用例改用 `/etc/file`。`main()` 的横幅分支合并为一个条件。指南中的语言链接和表格符合仓库的 Markdown 规则。通知行为和设置均不变。

## 0.0.7 — 2026-11-27

### 变更

- 精简通知适配器。它仍在回合结算后请求一次横幅，并从界面错误提示中移除控制字符，不重试、不弹出对话框。

## 0.0.6 — 2026-11-27

### 变更

- 宿主测试现在验证 `PI_SDK_PATH` 指定的 SDK（包括 Pi 1.6.1），不再拒绝 1.4.0 以外的版本。适配器仍只监听原生 `agent_settled`，没有新增第二套通知机制。

## 0.0.5 — 2026-10-23

### 新增

- 新增独立的 `npm run test:host` 套件，通过 Pi 1.4.0 真实加载器、事件运行器
  及过期上下文保护验证已有适配器。需设置 `PI_SDK_PATH`；SDK 缺失或版本
  不符时失败，不跳过。CLI 执行使用模拟对象，不发送桌面通知或调用模型。
- 在两份 README 中记录兼容性检查及限制。默认离线测试仍不依赖 SDK；
  不改变运行时行为或已有安装。

## 0.0.4 — 2026-10-22

pi-notify 现在默认请求 macOS 通知中心原生横幅，不再弹出居中对话框；失败会
如实报告而不再被隐藏；并提供 Orbit Notify 复用的共享桌面通知模块。

### 变更

- 默认改为 macOS 通知中心横幅，不再使用居中对话框。`dialog` 和 `both`
  仍可显式选择，失败时绝不回退为对话框。macOS 通常在右上角显示横幅，
  但权限、专注模式、样式、位置和可见性均由系统控制，无法保证。
- Pi 示例显式请求 `--mode banner`，保留对中断、无界面和带标记子进程的
  通知抑制，并通过长度受限的 Pi 内部警告报告失败。RPC 请求作用于 Pi
  宿主所在的桌面。
- CLI 通过退出码 1 报告启动错误、缺少提示音、非零退出和超时，不再静默
  忽略。命令现在会在截止时间内等待完成；显式对话框超时限制为 1–300 秒。
  文本通过独立 AppleScript 参数传递，拒绝提示音路径，并仅通过 `afplay`
  播放一次提示音。

### 新增

- 新增 `shared/notification.js`，通过依赖注入提供 CommonJS Web Notification
  适配器，可用于 macOS/Windows 上的 Obsidian 等桌面宿主。支持显式权限
  请求、长度受限文本、点击/错误回调和释放，不使用 Electron 私有 API、
  shell 回退或对话框。宿主集成和实际系统送达仍需单独验证。
- 通过生成且检查一致性的打包方式，将这一唯一原生通知模块接入新增的
  Orbit Notify Obsidian 插件。Orbit Notify 读取 Identity 的同步提及／任务／
  决策提醒，其安装和系统权限仍需独立配置。
- 扩充离线 CLI/扩展测试，并将 `npm run test:notification` 纳入 `npm test`。
  同步更新双语指南，说明 API 契约、隐私、失败处理、升级步骤，以及协议
  测试与真实宿主验证的区别。

### 从 0.0.3 升级

- 升级时请替换已安装的 CLI 和扩展副本；新版扩展调用旧版 CLI 时也会请求
  横幅。

## 0.0.3 — 2026-10-18

- 示例 Pi 扩展不再为无界面的 print/JSON 运行或标记了
  `PI_SUBAGENT_CHILD=1` 的子智能体发送通知。主 TUI/RPC 会话运行结束后
  仍会提醒，中断运行保持静默。请用更新后的示例替换已安装的扩展副本，
  并重启 Pi 以应用修复。
- `npm test` 新增离线扩展回归测试，需要 Node.js 22.19 或更高版本。
  仅使用 Python 的 CLI 测试仍可单独运行。

## 0.0.2 — 2026-10-17

- 示例 Pi 扩展的通知标题现在带会话所在文件夹名（`Pi · <文件夹>`），
  多个 Pi 窗口并行时可直接区分；按 Escape 手动中断的运行不再触发通知。

## 0.0.1 — 2026-10-17

首次发布。

- `pi_notify.py` 命令行工具：`dialog`（默认）、`banner`、`both` 与 `silent`
  四种通知模式，支持 `--title`、`--timeout`、`--sound`、`--bell` 与
  `--dry-run` 选项。
- dialog 模式在所有窗口之上弹出可自动关闭的提醒窗口，完全绕过通知中心；
  在现代 macOS 上，通知中心可能静默吞掉 `osascript` 横幅与基于旧版
  NSUserNotification 的工具。
- 离线单元测试：`python3 -m unittest discover -s test -v`。
- 示例 Pi 扩展（`examples/pi-notify-extension.ts`），在智能体运行结束时
  发出通知。
