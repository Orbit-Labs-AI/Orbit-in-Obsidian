# pi-notify

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

从命令行可靠地发出 macOS 通知 —— 专为让 AI 智能体或长时间运行的脚本在
完成时提醒你而设计。

## 为什么需要它

在现代 macOS 上，通知中心可能静默吞掉 `osascript display notification`
（归属于 Script Editor）以及 terminal-notifier、alerter 等基于旧版
NSUserNotification 的工具发出的横幅：通知进了通知中心，却从不弹出。
pi-notify 默认的 `dialog` 模式完全绕过通知中心，在所有窗口之上弹出提醒
窗口，保证你一定看得到。

## 环境要求

- macOS 12 或更高版本（使用系统自带的 `/usr/bin/osascript` 与
  `/usr/bin/afplay`）
- Python 3.10 或更高版本，仅使用标准库

## 安装

```sh
# 在仓库检出目录中：
ln -s "$PWD/Pi/pi-notify/pi_notify.py" /usr/local/bin/pi-notify
chmod +x "$PWD/Pi/pi-notify/pi_notify.py"
```

或者把 `pi_notify.py` 以 `pi-notify` 为名复制到 `PATH` 中的任意目录。
无需安装任何其他依赖。

## 快速上手

```sh
pi-notify "构建完成" --title "CI" --sound --bell
```

屏幕最上层弹出提醒窗口，播放 Glass 提示音，并响终端铃声（Terminal.app
会弹跳 Dock 图标），15 秒后自动消失。

## 用法

```text
pi-notify MESSAGE [--title TITLE] [--mode MODE] [--timeout SECONDS]
                  [--sound [NAME]] [--bell] [--dry-run]
```

| 选项 | 默认值 | 行为 |
|---|---|---|
| `MESSAGE` | — | 通知正文（必填）。 |
| `--title` | `pi-notify` | 通知标题。 |
| `--mode` | `dialog` | `dialog`：顶层提醒窗口，自动关闭；`banner`：经 Script Editor 的通知中心横幅；`both`：两者；`silent`：仅声音/铃声。 |
| `--timeout` | `15` | 提醒窗口自动关闭的秒数（最小为 1）。 |
| `--sound [NAME]` | 关 | 播放 `/System/Library/Sounds` 中的系统提示音；单独的 `--sound` 使用 `Glass`。 |
| `--bell` | 关 | 响终端铃声。Terminal.app 在 设置 > 描述文件 > 高级 > 铃声 中开启 Dock 弹跳。 |
| `--dry-run` | 关 | 只打印将执行的动作，不实际执行。 |

成功时退出码为 `0`。缺少可执行文件或提示音文件时会在 stderr 打印警告，
其余动作照常执行。

### 示例

```sh
# 保证可见的提醒窗口加提示音（默认模式）
pi-notify "等待输入" --title "Pi" --sound

# 改用经典的通知中心横幅
pi-notify "备份完成" --mode banner --sound Hero

# 只要声音和 Dock 弹跳，不要窗口
pi-notify "测试通过" --mode silent --sound Ping --bell
```

## 配合 Pi 使用

`examples/pi-notify-extension.ts` 是一个 [Pi](https://github.com/earendil-works/pi)
扩展，在智能体一轮运行完全结束（`agent_settled`）时调用 `pi-notify`，
在面向用户的会话等待你操作时提醒。通知标题带会话所在文件夹名
（`Pi · <文件夹>`），多个 Pi 窗口并行时可直接区分。无界面的 print/JSON
运行、标记了 `PI_SUBAGENT_CHILD=1` 的子智能体，以及按 Escape 手动中断的
运行均不会触发通知。主 TUI 和 RPC 会话保留通知。把它复制到
`~/.pi/agent/extensions/notify.ts` 并重启 Pi 即可。如果已经安装过副本，
请用更新后的示例替换该副本，再重启 Pi。

## 数据、网络与隐私

pi-notify 不存储任何数据，除所选提示音外不读取任何文件，不发起任何
网络请求。通知完全由本机系统服务投递。

## 失败行为

所有系统命令均分离运行；`osascript` 或 `afplay` 失败不会阻塞或导致
调用方崩溃。在 `banner` 模式下，macOS 仍可能按 系统设置 > 通知 中
Script Editor 的条目吞掉横幅 —— 这正是默认使用 `dialog` 的原因。

## 测试

在 `Pi/pi-notify` 目录中运行：

```sh
npm test                                      # CLI 和 Pi 扩展测试
python3 -m unittest discover -s test -v        # 仅 CLI 测试
npm run test:extension                        # 仅 Pi 扩展测试
```

扩展测试还需要 Node.js 22.19 或更高版本。测试直接导入 TypeScript 示例，
并模拟进程执行；不需要 Pi SDK，不调用模型，也不发送真实通知。

测试完全离线：覆盖 AppleScript 引号转义、各模式与选项的 dry-run 计划、
依赖缺失警告，以及扩展的运行结束通知过滤。扩展测试覆盖主会话通知、
无界面运行与带标记子智能体的通知抑制，以及中断运行。测试不会弹出真实
窗口。CLI 此前已在 macOS 14（Sonoma）+ Python 3.15 上验证，包括提醒
窗口、提示音与铃声的交互检查。扩展过滤通过合成事件验证，未运行真实
子智能体进行验证。

## 限制

- 仅支持 macOS。
- 提醒窗口出现时会短暂获得焦点；如有打扰可改用 `--mode silent` 或
  `--mode banner`。
- `banner` 模式依赖通知中心的分应用设置，macOS 对 Script Editor 的
  设置并不总是生效。

## 卸载

```sh
rm /usr/local/bin/pi-notify        # 符号链接或副本
rm ~/.pi/agent/extensions/notify.ts  # 如果安装过 Pi 扩展
```

系统不会留下任何其他文件。

## 许可证

[MIT](../../LICENSE)
