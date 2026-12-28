# 面向模块的宿主服务

[English](README.md) | 简体中文

> [!CAUTION]
> 本开发指南由智能体编写，尚待人工审阅。

模块通过 [contract.ts](contract.ts) 中的服务令牌调用 `context.use(service)` 和 `context.has(service)` 获取设备能力，并通过 `context.hear(signal, handler)` 或 `stay.on(signal, handler)` 订阅宿主信号（`filesChanged`、`surroundingsChanged`、`leaving`）。所有依赖 Node 或 Electron 的代码都位于 [`src/platform/desktop/`](../desktop/)，且仅在桌面端通过字面量动态 `import()` 加载。

## 服务可用性与缺失提示

| 服务 | 桌面端 | 手机端 | 缺失时向用户展示的提示（English / 简体中文） |
| --- | --- | --- | --- |
| `files` | 支持（Obsidian 笔记库与内存索引） | 支持（Obsidian 笔记库与内存索引） | Vault files are not available on this device. / 当前设备无法访问笔记库文件。 |
| `surroundings` | 支持（所有窗口、主题、字号、时区、减弱动态效果、网络、同步方式） | 支持（窗口、主题、字号、时区、减弱动态效果、网络、同步方式） | Window surroundings are not available on this device. / 当前设备无法读取窗口环境信息。 |
| `net` | 支持（Node HTTP/HTTPS 流式读取、全局限流、总开关） | 支持（Obsidian `requestUrl`、全局限流、总开关） | Network access is not available on this device. / 此设备当前无法访问网络。 |
| `secrets` | 支持（Obsidian `secretStorage` / 系统钥匙串） | 支持（Obsidian `secretStorage` / 设备钥匙串） | Secure key storage is not available on this device. / 此设备不支持安全密钥存储。 |
| `processes` | 支持（启动计数、并发限制、中止与卸载时清理进程组） | 不支持 | Running external programs is only available on desktop. / 仅桌面端支持运行外部程序。 |
| `workers` | 支持（由 `main.js` 创建 Blob 模块工作线程，上限 4） | 支持（由 `main.js` 创建 Blob 模块工作线程，上限 2） | Background workers are not available on this device. / 此设备不支持后台工作线程。 |
| `clipboard` | 支持（Electron 剪贴板并回退至 Web Clipboard） | 支持（WebView 支持时使用 Web Clipboard） | Clipboard access is not available on this device. / 此设备不支持写入剪贴板。 |
| `saveAs` | 支持（通过 `borrowed` 调用 Electron 保存对话框并原子写入） | 仅在 WebView 提供保存文件选择器时支持，否则缺失 | Saving a file to another folder is not available on this device. / 此设备不支持将文件另存到其他位置。 |
| `printing` | 支持（隐藏 Electron 窗口渲染 PDF，仅桌面端） | 不支持 | PDF printing is only available on desktop. / 仅桌面端支持 PDF 打印。 |

## 信号与保证

- `filesChanged`：将突发事件（例如一次拉取带来的 200 个文件）合并为一条信号，并将文件夹重命名（无论在 Obsidian 内完成，还是由外部程序以删除加新建方式完成）折叠为一条 `moved` 记录。`all()` 与 `get()` 直接从内存返回。`write(path, seen, text)` 在按路径串行化的锁内比对 `seen` 后再写入。除非观测到该路径上受信任的编辑器输入事件，否则 `origin` 绝不会标记为 `"typed"`。
- `surroundingsChanged`：通过 `css-change`、body 类名与样式监听、`prefers-reduced-motion`、`online`/`offline`、`languagechange`、`clock.woke` 以及所有弹出窗口（`window-open`/`window-close`）响应变化，不使用轮询。
- `leaving`：在 Obsidian `quit`、`window-close`、`pagehide`、`freeze` 以及隐藏态 `visibilitychange` 时触发。所有监听者共享 2 秒上限；挂起或抛错的监听者不会阻塞退出。
- `secrets`：通过 SHA-256 将每个密钥名映射为 `orbit-` 加 56 位十六进制字符的标识，绝不在错误或日志中暴露密钥内容或底层原始报错。
- 借用的 Obsidian 未公开内部接口统一登记在 [`src/platform/borrowed.ts`](../borrowed.ts)，仅在启动时检查一次（包括用于切换主题的 `app.customCss`）。缺失任一项时仅停用对应功能并给出双语提示。

## 统一的桌面进程运行器

`Processes`（[`src/platform/desktop/processes.ts`](../desktop/processes.ts)）作为桌面端唯一的进程运行器保留。它继承了 `core/git` 已验证的进程组清理机制（`detached`、`SIGTERM` 升级至 `SIGKILL`、Windows `taskkill`、退出兜底）、启动与字节计数、并发上限和输出限制，同时提供 `run()` 与交互式流式 `open()`，可供 Git、命令行工具及外部智能体使用。`core/git` 中的 Git 库在 `Processes` 之上仅保留 Git 专用参数、受控环境变量、stderr 错因分类与进度解析。

## 验证方式

- 离线测试与测试替身：[`test/kit/services/`](../../../test/kit/services/) 与 [`test/platform/services/`](../../../test/platform/services/)。
- 隔离 Obsidian 桌面端与手机模拟测试：[`test/platform/services/obsidian.mjs`](../../../test/platform/services/obsidian.mjs)。
