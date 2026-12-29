# 面向模块的宿主服务

[English](README.md) | 简体中文

> [!CAUTION]
> 本开发指南由 Agent 编写，尚待人工审阅。

服务令牌及其类型在 [`src/contracts/services.ts`](../../contracts/services.ts) 中声明；`files`、`filesChanged` 和 `leaving` 来自内核。模块在契约或操作的 `uses` 中列出所需的每项服务，然后通过 `context.use(service)` 获取；`context.has(service)` 说明该服务是否可用。除 `files` 外，未在任何 `uses` 中列出的服务会以 `off` 拒绝。服务句柄与请求者同时失效：请求者是模块本身，或 `context.use(service, turn)` 中的那一次操作。关闭模块会结束它发起的请求、进程、工作线程和打印；此后保留的句柄会回答 `off`，在其他模块持有的贡献内容中也是如此。内核对真实服务和测试替代品一视同仁。模块通过 `context.hear(signal, handler)` 或 `stay.on(signal, handler)` 订阅宿主信号（`filesChanged`、`surroundingsChanged`、`leaving`）。所有依赖 Node 或 Electron 的代码都位于 [`src/platform/desktop/`](../desktop/)，且仅在桌面端通过字面量动态 `import()` 加载。

## 服务可用性与缺失提示

| 服务 | 桌面端 | 手机端 | 缺失时向用户展示的提示（English / 简体中文） |
| --- | --- | --- | --- |
| `files` | 支持（Obsidian 笔记库与内存索引，`notes` 随文件变动更新 Markdown 笔记数） | 支持（Obsidian 笔记库与内存索引，`notes` 随文件变动更新 Markdown 笔记数） | Vault files are not available on this device. / 当前设备无法访问笔记库文件。 |
| `surroundings` | 支持（电脑、所有窗口、主题、字号、时区、减弱动态效果、网络、同步方式、操作系统、Obsidian 主版本号与次版本号） | 支持（手机或平板、窗口、主题、字号、时区、减弱动态效果、网络、同步方式、操作系统、Obsidian 主版本号与次版本号） | Window surroundings are not available on this device. / 当前设备无法读取窗口环境信息。 |
| `net` | 支持（Node HTTP/HTTPS 流式读取、全局限流、总开关） | 仅支持 WebView 和服务器跨域策略允许的、可取消的 `fetch` 流式请求 | Network access is not available on this device. / 此设备当前无法访问网络。 |
| `web` | 逐跳核实地址的公网 HTTPS 请求 | 使用 Obsidian 的 `requestUrl`，检查范围见下文 | Public web pages are unavailable on this device. / 此设备无法访问公开网页。 |
| `secrets` | 支持（Obsidian `secretStorage` / 系统钥匙串） | 支持（Obsidian `secretStorage` / 设备钥匙串） | Secure key storage is not available on this device. / 此设备不支持安全密钥存储。 |
| `processes` | 支持（启动计数、并发限制、中止与卸载时清理进程组） | 不支持 | Running external programs is only available on desktop. / 仅桌面端支持运行外部程序。 |
| `workers` | 支持（由 `main.js` 创建 Blob 模块工作线程，上限 4） | 支持（由 `main.js` 创建 Blob 模块工作线程，上限 2） | Background workers are not available on this device. / 此设备不支持后台工作线程。 |
| `clipboard` | 支持（Electron 剪贴板并回退至 Web Clipboard） | 支持（WebView 支持时使用 Web Clipboard） | Clipboard access is not available on this device. / 此设备不支持写入剪贴板。 |
| `saveAs` | 支持（通过 `borrowed` 调用 Electron 保存对话框并原子写入） | 仅在 WebView 提供保存文件选择器时支持，否则缺失 | Saving a file to another folder is not available on this device. / 此设备不支持将文件另存到其他位置。 |
| `propertyHost`（位于 `src/contracts/property.ts`） | 支持（已打开笔记的 Obsidian 属性区） | 支持（相同） | Properties cannot be read here. / 当前无法读取笔记属性。 |
| `printing` | 支持（隐藏 Electron 窗口渲染 PDF） | 支持（Obsidian 1.16 及以上版本通过原生打印导出单篇笔记，不返回 PDF 字节） | PDF printing requires desktop Obsidian or Obsidian 1.16 or newer on mobile. / PDF 打印需要桌面端 Obsidian，或移动端 1.16 及以上版本的 Obsidian。 |
| `privateFiles` | 支持（与私密日志同位，原子写入 `.bin`，读取校验 SHA-256） | 支持（经 Obsidian `DataAdapter` 二进制写入或按用户隔离的本机存储） | This device can’t keep private files yet. / 这台设备暂时不能保存私密文件。 |

## 信号与保证

- 只有 `document` 可以使用 `host.local-notes`。它观察 Obsidian 自带的新建 Markdown 笔记操作，不根据仓库的一般变更判断来源。只有在该次调用期间创建并由它返回的空白文件才符合条件。检查时会核对当前文件对象、大小和修改时间，并重新检查模板文件夹。即使原生方法不可用，Orbit 自己的新建笔记操作仍然可用。

- 声明 `uses` 并不允许联网或启动程序。此设备上必须已有相应的密钥或连接、明确选择了允许加载网页，或已经检查过该程序。移除密钥或关闭相应开关，正在执行的请求也会停止。支持发送使用数据的版本，必须先在首页展示开关，且报告只能发往指定的接收端。
- 点按属于本次操作，不能写进输入。在外部操作的处理函数中，用 `context.use(saveAs, turn).save(name, bytes)` 保存一个文件。同一次点按不能再加载另一个网页或保存另一个文件。
- 对笔记中的链接，使用 `context.use(web, turn).fetch({ url, kind, most }, signal)`。服务只接受使用 443 端口的 HTTPS 请求，不接受调用方提供的标头、Cookie 或凭据。`head` 上限为 512 KiB，`page` 为 2 MiB，`picture` 为 8 MiB。读取网页头部时，遇到 HTML 头部结尾或达到上限就停止。页面或图片超限则报错。最多同时处理 6 个请求，每台主机最多 2 个。总时限 15 秒，包括排队和最多 5 次跳转；每次连接最多 8 秒。关闭网络会取消进行中的请求和排队的任务。
- 在桌面端，Orbit 逐跳检查，拒绝非公网地址和本机网络接口所在子网的地址。直连时，本地 DNS 解析服务能看到主机名。如果它返回了合成地址，或者 Chromium 选择了代理，Orbit 会通过 HTTPS 向 Cloudflare 查询，服务不可用时再问阿里公共 DNS（每个服务限时 2.5 秒）。使用代理时，Orbit 不会在本地解析网站域名，DNS 查询和网页请求都经由同一个代理。解析服务能看到主机名，看不到网页路径和笔记。Orbit 会检查两种地址族，收到内网地址就拒绝，不再询问其他解析服务。
- `route` 逐跳记录连接方式：`direct`（直连）、`verified`（通过加密 DNS 核实后直连）、`http` 或 `socks5`。代理路由的 `-verified` 后缀表示 Orbit 查询了解析服务。代理能看到核实过的 IP、TLS 主机名、连接时间和流量大小。网站会收到路径和查询参数，不会收到网址片段。Orbit 按原主机名校验证书。VPN 或代理仍可改变流量去向，只匹配域名的代理规则可能无法识别使用 IP 地址的隧道。在 Chromium 之外手动测试一个公开网页时，请用自己的代理地址运行 `node Obsidian/orbit/scripts/check-web.ts "PROXY 127.0.0.1:7890" https://example.org/`。不传参数时使用直连。
- 在手机上，`needsPress` 为真，X 和 GitHub 也不例外。用户操作前只显示普通链接。内核核实此次点按，只允许本次调用使用一次。每次点按只加载一个网址，不额外加载图片。Obsidian 的 `requestUrl` 不提供 DNS 结果和自动跳转信息，因此页面可能跳转到内网地址。Orbit 可以停止等待，但无法取消底层传输，也无法在收到响应前限制内存占用。`route` 为 `phone`，`unchecked` 会说明这些限制。拒绝请求时，`detail` 会记录连接方式，不包含网址。
- 第一次直接改名前，用移动的笔记及链接到它们的笔记的原路径调用 `rememberLinks(app, paths)`。由 Obsidian 的索引确定目标，即使笔记重名也能区分。最后一次移动后，调用 `updateLinks(app, moves, { remembered, notes })`，传入这份快照，也可以用新路径限定处理范围。重试时沿用同一份快照。在 `unrepaired` 中查看未能修复的链接。归档笔记自身的链接会跟随移动，其他被排除的笔记保持原样。由 Obsidian 自己改名时，仍会更新被排除的笔记。打开的笔记通过 Pages 保存，打开的白板通过其视图保存。
- `filesChanged` 将一次拉取 200 个文件这类密集变更合并通知。每项移动都给出整批变更前后的路径。所有原路径都要在同一份变更前的索引中查找，包括两个文件互换名称的情况。布局就绪时的笔记库索引是初始状态，不作为新建事件发布。如果此时内核还在启动，之后收到的每批变更只补发一次。明确的文件夹重命名只记录一次移动；删除和新建仍分别记录，即使每个子文件的名称和大小都相同。只有一批变更中的每次修订都完全来自笔记自身编辑器内可核实的键盘操作，且各次修订与对应的保存文本一致时，才标记为 `typed`。输入法组字、回车、删除和撤销这些操作都算键入。取消的输入、粘贴的文本和来源不明的修改都不会唤醒 Agent。
- `files.move(from, to, { links: "stay" })` 只移动文件或文件夹。归档时使用此方式，保留其他笔记中的原有链接。不传该选项时，Obsidian 按个人设置处理链接。
- `files.all()` 和 `get()` 查询内存索引。`write(path, seen, text)` 用 `Vault.create` 创建不存在的文件，用 `Vault.process` 在同一步骤中比对和替换内容。其他人先保存了修改时返回 `false`。不会直接调用适配器无条件覆盖未索引的文件。请通过 docmodel 编辑 Markdown。操作中使用 `context.use(files, turn)`，让写入记录模块和执行者，并确保取消后不能开始写入。
- 手机上，`net` 边读取边检查字节数，超过上限就取消响应，直至取消完成才释放并发名额。如果 WebView 不支持可中止的流式传输，请求会被拒绝，并提示“此手机不支持在下载过程中停止传输或检查响应大小。”不会改用不受限的下载方式重试。
- 响应跳转到另一个源时，桌面端的 `net` 只带上 `accept`、`accept-language` 和 `content-type`，其他标头只发给调用者指定的主机。手机的 WebView 不会透露跳转目标，因此只要请求带有其他标头，遇到第一次跳转就会被拒绝，即使目标仍在同一主机。只带这三种标头的请求在两端都会跟随跳转。
- `net.open(request, signal)` 接受与 `fetch` 相同的请求，收到响应标头后立即返回 `{ status, headers, out }`。电脑、平板和手机上的 `out` 都在收到每段内容时给出这一段，不等整个回答结束。如果服务商一次发完，就一次读完。状态码为 400 及以上的响应总是一次给出，没有正文的响应立即结束。如果 `content-length` 超过 `most`，收到标头时就会拒绝。总开关、大小上限（`most`，最多 20 MB）和六个并发名额与 `fetch` 共用；打开的响应会占用名额，直到响应结束、读取方退出循环或 `signal` 中止。
- `net.open` 的正文可以是一个函数。有空余名额并核对过 `signal` 之后，才会调用它一次；从得到正文到发出请求，其间不再等待。必须在最后一刻作出决定的一方，就在这里决定。如果函数抛出拒绝，调用会以这条拒绝结束并带有 `sent: false`，名额随即释放。
- `net.open` 不跟随跳转。只有未能建立连接时，拒绝结果才带有 `sent: false`；没有此标记，就表示服务器可能已经收到请求。手机在请求开始后无法判断，因此其失败结果不带此标记。
- 等待服务器数据时，如果 5 分钟没有收到任何字节，或总时长达到 30 分钟，`fetch` 和 `open` 都会以 `too-long` 结束。始终无人开始读取的响应，也会在这 5 分钟后关闭。
- `surroundings.platform` 决定当前设备可用的方式。`system` 和 `macKeys` 区分 iPad 与 Android 平板；分屏不会改变 `form`。内核将两类移动设备都归为 `phone`。页面、服务与存储共用一个时钟。恢复运行、获得焦点、恢复可见和重新联网等事件接连发生时，时钟在窗口可见后只唤醒一次。
- `surroundingsChanged`：通过 `css-change`、body 类名与样式监听、`prefers-reduced-motion`、`online`/`offline`、`languagechange`、`clock.woke` 以及所有弹出窗口（`window-open`/`window-close`）响应变化，不使用轮询。
- `leaving`：在 Obsidian `quit`、`window-close`、`pagehide`、`freeze` 以及隐藏态 `visibilitychange` 时触发。直接监听者、内核订阅者和进行中的写入共用 3 秒期限。即使某个监听者挂起，其他保存操作仍会立即启动。
- `secrets`：通过 SHA-256 将每个密钥名映射为 `orbit-` 加 56 位十六进制字符的标识，绝不在错误或日志中暴露密钥内容或底层原始报错。
- `propertyHost`：`draw` 在一项属性的行里放入一个元素；Obsidian 每次重画这一行后，都会把同一个元素放回去。其间 Obsidian 自己的输入框不显示；绘制结束、出错或不再接管这个值时，它就恢复。`drawTitle` 只在笔记没有显示这项属性、且标题栏有空间时，才出现在标题栏末尾。`follow` 在笔记保存之前就能得知修改；`values` 和 `changed` 说的是已保存的笔记。`kinds` 需要 Obsidian 1.16；更早的版本由 Obsidian 自己选择输入框。
- 借用的 Obsidian 未公开内部接口统一登记在 [`src/platform/borrowed.ts`](../borrowed.ts)，仅在启动时检查一次（包括用于切换主题的 `app.customCss`）。接口缺失或调用时抛错都只影响对应功能。如果读取字号偏好失败，就从窗口样式获取字号。

## 统一的桌面进程运行器

`Processes`（[桌面端实现](../desktop/processes.ts)）的 `run()` 和交互式 `open()` 共用并发名额和未读取输出的大小上限。主进程退出后，先停止其辅助进程，再等待输出管道关闭。程序只接收系统路径、临时目录和语言环境变量。显式指定环境时，只能设置 `LANG` 和 `LC_ALL`。Git 提供自己的环境变量白名单、参数、错误分类和进度解析。

请选择安装在仓库外的 Agent 可执行文件。如果 Windows 安装包只提供 `.cmd` 或 `.bat` 快捷方式，请改选它实际启动的 `.exe` 或 Node.js 入口文件（`.js`、`.mjs` 或 `.cjs`）。Orbit 按原样传递参数，不运行命令行字符串或内联脚本。在 Windows 上，Orbit 用系统自带的 .NET Framework 编译器（`csc.exe`）准备专用作业，关闭作业时终止其中的所有进程。编译器不可用时，程序不会启动。在 macOS 和 Linux 上，每次运行都有独立的进程组。

## 验证方式

- 离线测试与测试替身：[`test/kit/services/`](../../../test/kit/services/) 与 [`test/platform/services/`](../../../test/platform/services/)。
- 隔离的桌面端与手机模拟环境：[服务检查](../../../test/platform/services/obsidian.mjs)、[并发保存、输入、工作线程及卸载](../../../test/platform/services/device-races.mjs)，以及[使用服务时被关闭的模块](../../../test/platform/services/module-off.mjs)。
