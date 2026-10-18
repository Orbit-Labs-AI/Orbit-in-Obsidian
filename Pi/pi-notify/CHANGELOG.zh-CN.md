# 更新日志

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
