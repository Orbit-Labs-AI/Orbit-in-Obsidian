# pi-notify

[English](./README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

默认请求 macOS **通知中心横幅**，让智能体或脚本在准备就绪时提醒你，而不是
弹出居中的窗口。macOS 通常在右上角显示横幅；**权限、专注模式、通知样式、
位置和持续时间均由操作系统控制**，不是本工具可以决定的。请求成功不代表
通知一定出现。工具不会自动回退到对话框。

独立的[宿主无关 CommonJS 模块](shared/notification.js)通过公开的 Web
Notification API 为桌面应用提供同样的非模态通知方式，可用于 macOS/Windows
上的轻量 Obsidian 适配器。它不运行 Python CLI，也不依赖 Pi、Obsidian 或
Electron API。

## 环境要求

- CLI：macOS 12+、Python 3.10+，仅使用标准库。使用固定系统路径
  `/usr/bin/osascript`；仅在指定 `--sound` 时使用 `/usr/bin/afplay`。
- Pi 适配器：CLI 已加入 `PATH`，Pi 提供 `agent_settled`、`ctx.hasUI` 和
  `ctx.mode` API。已通过真实扩展加载器／事件运行器验证 Pi 1.6.1 兼容性；
  早期对 Pi 1.3.0 文档与类型声明的检查仍保留为历史证据。
- 共享模块：桌面宿主提供公开的 Web `Notification` 构造函数、静态
  `permission` 属性，以及用于显式请求权限的现代 Promise 版
  `requestPermission()` 方法。无运行时依赖。
- JavaScript 测试：Node.js 22.19+。默认离线测试无需安装依赖或 Pi SDK。
  独立的 `test:host` 套件要求已安装 Pi 1.6.1 SDK。
  CLI 的 `--dry-run` 也可以在非 macOS 宿主上运行。

## 安装与升级

**0.0.8 发布版**（`pi-notify-v0.0.8`）沿用 Pi 1.6.1 适配器，通知行为
与设置不变。请使用该标签源码作为经过审阅的稳定副本，不要指向会切换工具
分支的检出目录。在该副本的仓库根目录执行：

```sh
ln -s "$PWD/Pi/pi-notify/pi_notify.py" /usr/local/bin/pi-notify
chmod +x "$PWD/Pi/pi-notify/pi_notify.py"
```

目标目录必须可写并已加入 `PATH`。也可以把 `pi_notify.py` 以 `pi-notify`
为名复制到 `PATH` 中用户可写的目录，并赋予执行权限。无需安装其他组件。

现有副本不会自动更新。升级时请同时替换已安装的 CLI 副本和 Pi 扩展副本。
新版扩展显式指定 `--mode banner`，即使已安装的旧版 CLI 仍默认使用对话框，
也会请求横幅。

## 快速上手

```sh
# 查看默认计划，不发送真实通知：
pi-notify "构建完成" --title "CI" --dry-run

# 请求系统横幅，可选独立提示音和终端铃声：
pi-notify "构建完成" --title "CI" --sound --bell
```

第二条命令请求通知中心通知（通常归属于 Script Editor），通过 `afplay`
播放一次 Glass，并写出终端铃声。它不会打开居中提醒窗口。Dock 图标弹跳等
行为取决于终端设置；Pi 扩展会捕获子进程的 stdout，因此扩展的 `--bell`
不会转发到终端。

## 用法

```text
pi-notify MESSAGE [--title TITLE] [--mode MODE] [--timeout SECONDS]
                  [--sound [NAME]] [--bell] [--dry-run]
```

| 选项 | 默认值 | 行为 |
| --- | --- | --- |
| `MESSAGE` | — | 必填正文。以 `-` 开头的正文前请加 `--`。 |
| `--title` | `pi-notify` | 标题。标题以 `-` 开头时使用 `--title=VALUE`。 |
| `--mode` | `banner` | `banner`：请求通知中心通知；`dialog`：显式选择居中提醒；`both`：显式请求两者；`silent`：仅声音/铃声。 |
| `--timeout` | `15` | 对话框自动关闭秒数，限制为 1–300。不能控制横幅持续时间。 |
| `--sound [NAME]` | 关 | 通过 `afplay` 播放一次 `/System/Library/Sounds/NAME.aiff`；单独的 `--sound` 使用 `Glass`。名称以 ASCII 字母开头，最多 64 个 ASCII 字母、数字、空格、`_` 或 `-`；不接受路径。 |
| `--bell` | 关 | 写出终端铃声。Terminal.app 的 设置 > 描述文件 > 高级 > 铃声 控制 Dock 弹跳。 |
| `--dry-run` | 关 | 只打印计划，不启动子进程、不检查提示音文件、不执行桌面操作。 |

文本作为子进程参数传递，不拼接为 shell 命令或 AppleScript 源码。拒绝 NUL
字符。执行顺序为横幅、提示音、铃声、对话框，只包含明确选择的动作。

### 示例

```sh
# 默认是通知中心横幅，而不是居中弹窗：
pi-notify "等待输入" --title "Pi"

# 显式请求横幅，并播放一次提示音：
pi-notify "备份完成" --mode banner --sound Hero

# 居中对话框仍可显式选择，可能获取焦点：
pi-notify "需要审阅" --mode dialog --timeout 15

# 仅提示音和终端铃声，不请求视觉通知：
pi-notify "测试通过" --mode silent --sound Ping --bell
```

## 配合 Pi 使用

[examples/pi-notify-extension.ts](examples/pi-notify-extension.ts) 仅在一轮运行
完全结束（`agent_settled`）后以 **`--mode banner`** 调用 CLI，不在每次底层
`agent_end` 后提醒。标题标识会话目录（`Pi · <文件夹>`）。已中断的运行
（包括已取消的上下文信号）、无界面的 print/JSON 运行、没有 UI 的上下文，
以及标记了 `PI_SUBAGENT_CHILD=1` 的子进程均保持静默。主 TUI/RPC 会话仍会
请求通知。未标记且对外声称具有主会话 UI 的子进程无法区分；子进程启动器
必须设置标记或提供无界面上下文。

将示例复制到 `~/.pi/agent/extensions/notify.ts` 后重启 Pi。仅加载扩展不会
启动进程。扩展使用 `execFile` 和独立参数，不经过 shell，超时为 25 秒，
输出限制为 8 KiB。CLI 失败显示为长度受限的 Pi 内部警告，绝不回退为桌面
模态窗口。系统在请求成功后静默抑制显示的情况无法检测。对于 RPC，桌面
请求发生在 **Pi 进程所在的机器**，不会自动出现在远程 RPC 客户端的桌面；
警告通过 RPC UI 协议发送，客户端可以忽略。

## 共享桌面模块

唯一源文件是 **`shared/notification.js`**。相邻的
[`package.json`](shared/package.json) 在本工具的 ESM 包中将其标记为
CommonJS。协作构建器生成并核对 Obsidian 本地镜像，再打包到
[Orbit Notify](../../Obsidian/orbit-notify/README.zh-CN.md)。模块收集器仍限定在
Obsidian 根目录，显式生成步骤读取此唯一源文件，不要维护第二份手写实现。
Orbit Notify 提供基于 Identity 的本地 Git 到达／扫描后提醒、侧栏收件箱、
延后和设备本地去重。需要独立安装、匹配的 Identity 和系统权限；本模块本身
不是已安装插件。

```js
const { createNotifier } = require("./shared/notification.js");

// 在桌面渲染进程中使用，不是在 Electron 主进程中：
const notifier = createNotifier({
  Notification: globalThis.Notification,
  onError: ({ status, message }) => console.warn(status, message),
});

// 尚未授权时，只能从明确的用户手势触发：
// await notifier.requestPermission();

const result = notifier.notify({
  title: "任务已更新",
  body: "打开任务查看变更。",
  tag: "task-42",
  onClick: () => { /* 宿主适配器打开相应视图或使其获得焦点。 */ },
});
// result.ok && result.status === "submitted" 不代表通知已经显示。
// result.close() 释放此请求；插件卸载时调用 notifier.dispose()。
```

### 模块契约（不是送达保证）

- `createNotifier({ Notification, onError? })` 在导入时不会产生全局或桌面
  副作用。注入公开的 **Web** Notification 构造函数；不要使用 Electron
  主进程的 Notification、`remote` 或私有 API。
- `notify({ title?, body?, tag?, onClick? })` 从不隐式请求权限。构造成功时
  返回 `{ ok: true, status: "submitted", close() }`，否则返回
  `{ ok: false, status, message }`。失败状态为 `unsupported`、
  `permission-default`、`permission-denied`、`invalid`、`error` 和 `disposed`。
- `requestPermission()` 是必须由用户手势显式触发的异步操作，返回
  `{ ok: true, status: "granted" }` 或上述失败结构。它不发送通知，不对
  已拒绝的权限重复提示，也不绕过系统设置。每次 `notify()` 都会重新
  检查权限。
- 标题/正文/标签分别限制为 **120/500/128 个 Unicode 码点**；控制字符
  替换为空格，去掉首尾空白，空标题变为 `Notification`。文本按字面传递；
  不转发其他原生选项（图标、URL、数据、持久交互等）。
- `onClick()` 最多执行一次，关闭并释放通知，可以返回 Promise。是否聚焦
  窗口或打开文档由适配器决定。`onError(failure)` 接收即时失败和后续的
  宿主/点击错误；同步异常与回调 Promise 拒绝都被安全处理。诊断不包含
  通知文本或宿主的原始异常。
- `close()` 和 `dispose()` 清除处理器并请求原生关闭；`dispose()` 可重复
  调用，会阻止后续发送和回调，但不能取消已经打开的系统权限提示。最多
  保留 **32** 个活动通知，超过限制时关闭并释放最旧的通知。不保证清除
  操作系统中的通知历史。
- 无 shell/进程回退、Electron 依赖、居中对话框、网络请求、持久化或隐藏
  重试。不支持的宿主会安全拒绝操作。

协议测试使用注入的模拟对象，**不使用 Obsidian、macOS 或 Windows 桌面服务**。
真实桌面渲染进程中，应用提供 API，操作系统决定呈现：macOS 横幅通常位于
右上角，Windows 通知的位置和样式遵循 Windows 设置。应用身份、权限、
专注/勿扰模式、点击事件送达和真实可见性需要单独的真实宿主验证。模块不能
强制这些行为，也不声称已经有可用的 Obsidian 安装。

## 数据、网络与隐私

两种实现均不持久化数据，也不发起网络或模型请求。CLI 使用本地系统服务并
读取所选的系统提示音文件。共享模块只向注入的宿主传递长度受限的标题、
正文和标签；点击回调与应用事件过滤由适配器负责。系统通知历史和锁屏预览
可能保留或暴露文本。请勿发送机密；Pi 适配器只发送静态消息和工作目录
**名称**，不发送回答或提示词。消费方应用可能记录诊断回调。

## 失败行为与排查

CLI 退出码：**0** 表示所有选择的命令执行成功（或 dry-run 完成），**1** 表示
宿主/依赖/执行失败，**2** 表示参数无效。退出码 0 也不是送达确认。缺少
可执行文件、缺少提示音、启动错误、非零退出和超时会写入 stderr；其他明确
选择的动作仍会执行。没有自动重试或对话框回退。

与旧版的分离执行不同，CLI 会等待每条命令：横幅或提示音最多 10 秒；明确
选择的对话框最多等待其超时时间再加 10 秒。Pi 异步启动 CLI，因此不会在
等待期间阻塞运行结束处理器。超时后的送达状态未知，请求可能已经到达系统。

如果请求成功但没有显示，请检查 系统设置 > 通知（CLI 通常对应 **Script
Editor**，共享模块对应实际桌面应用），允许通知，按需选择横幅，并检查
专注/勿扰模式和锁屏设置。系统归属可能随启动上下文变化。pi-notify 无法
检查或覆盖这些设置。提示音是独立动作，即使横幅被系统抑制也可能播放。

## 测试

在 `Pi/pi-notify` 目录中运行，无需安装任何组件：

```sh
npm test                                      # 全部三个离线套件
python3 -m unittest discover -s test -v        # 仅 CLI
npm run test:extension                        # 仅 Pi 扩展
npm run test:notification                     # 仅共享 CommonJS 模块
```

CLI 测试模拟子进程和提示音文件，覆盖缺少依赖、失败、超时、参数解析、
仅以数据传递的 AppleScript 参数、dry-run 计划、显式选择的对话框及不回退
行为。扩展测试直接导入 TypeScript 示例并模拟执行，覆盖显式横幅参数、
通知抑制和诊断。模块测试注入模拟构造函数，覆盖权限、长度受限的 Unicode
文本、错误、点击和释放，不调用宿主 API。

运行额外的 Pi 1.6.1 兼容套件时，显式选择 SDK：

```sh
PI_SDK_PATH="/absolute/path/to/@earendil-works/pi-coding-agent/dist/index.js" npm run test:host
```

该套件在临时配置环境中，通过 Pi 真实加载器和事件运行器加载实际适配器，
使用合成的运行结束事件及模拟 CLI 执行。覆盖 TUI/RPC、无界面／无 UI／已中断
的通知抑制、子进程标记、长度受限的失败警告、异步完成、真实上下文失效及
新替代运行时。SDK 缺失或不兼容 时失败，不跳过；默认 `npm test` 仍不依赖
SDK。不会运行完整智能体任务、真实子智能体启动器或桌面通知投递。

编辑器或语言服务器需要类型时，运行 `npm run link-host-types`：它把已安装的
Pi SDK 及其附带的类型包链接到 `node_modules/`，使 `tsconfig.json` 用真实宿主
声明检查 TypeScript 示例。这些链接只在本机，Git 会忽略。

**本地验证（2026-10-23，macOS，Node.js 26.12.0）：**`npm test` 通过
24 项 Python CLI、21 项扩展及 27 项共享模块测试；`npm run test:host` 通过
另外 8 项 Pi 1.4.0 检查。零跳过，无需修改运行时适配器。

测试不会发送真实通知、打开对话框、播放声音、响实际终端铃声、安装插件
或调用模型。默认套件是协议／单元检查，额外宿主套件验证加载器／运行器契约，
而非 Pi／子智能体／Obsidian 或 macOS／Windows 的送达与位置。旧版对话框行为曾在 macOS 14/Python 3.15
上手动检查；那不能证明新的横幅默认行为或共享模块已经验证。

## 卸载

```sh
rm /usr/local/bin/pi-notify         # 或所选 PATH 目录中的副本
rm ~/.pi/agent/extensions/notify.ts # 如果安装过 Pi 扩展
```

使用该模块的桌面插件必须在卸载时调用 `dispose()`，并通过自己的卸载流程
移除打包副本。pi-notify 不写入需要清理的配置或数据文件；系统通知历史和
设置需另行管理。

## 许可证

[MIT](../../LICENSE)
