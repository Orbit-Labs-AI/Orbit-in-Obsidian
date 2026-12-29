# 安装 Orbit in Obsidian

[English](install.md) | 简体中文

Orbit in Obsidian 以单个插件同时支持个人仓库和团队仓库。本页说明环境要求、文件放置位置、各平台的单一安装路径、验证方法以及回退方式。安装完成后的第一步操作见[开始使用 Orbit](guide/start.zh-CN.md)。

> 测试版说明（版本见 `Obsidian/orbit/manifest.json`，测试包 `b845c33c1`）：此测试包只能装进新建的空测试仓库，不要装进存有真实笔记的仓库。当前版本尚未完成、尚未正式发布，也暂不会导入旧插件的任务、评论和设置。请不要与旧版 Orbit 插件放在同一个仓库里。

## 环境要求

- Obsidian `1.15.0` 或更新版本（`manifest.json` 中声明的 `minAppVersion`）。
- 发布包或测试压缩包，解压后得到一个 `orbit` 文件夹，里面正好有三个文件：`main.js`、`manifest.json` 和 `styles.css`。
- 使用 AlphainO 时需要 Anthropic、OpenAI 或 Google 的 API 密钥。目前不支持使用订阅账号（Claude、ChatGPT、Google AI Ultra）登录。

安装当前第五个测试包（测试包 `b845c33c1`）前，可先核对文件大小和 SHA-256 校验值：

| 文件 | 大小（字节） | SHA-256 |
| --- | --- | --- |
| 第五个测试包（`b845c33c1`） | zip | `2a488bdd71415bcb431a6e9b2567c31241e359e9831118574891a74034d9445e` |
| `orbit/main.js` | 3,968,821 | `f20c9ebf9a013db4484c76356632530bf917aa8d1d0e195720f016cd084d68da` |
| `orbit/manifest.json` | 291 | `86355f4d5c13a2fd2a020b1ca416b08d576bb7dcc6fe40127dfe44e1cf5051ec` |
| `orbit/styles.css` | 180,824 | `e8276d07848b8eac5694092cb83aa7ff0cfedeaeb9efef556cfaed6d1a6a87cd` |

## 文件放置位置

把解压得到的整个 `orbit` 文件夹放进测试仓库的插件目录里。不要多套一层父文件夹，也不要只复制散落的三个文件。

```text
Orbit Test/
├── .obsidian/
│   └── plugins/
│       └── orbit/
│           ├── main.js
│           ├── manifest.json
│           └── styles.css
└── Welcome.md
```

启用 Orbit 并写入数据后，Orbit 会在 `Orbit Test/Orbit/` 中保存记录。你的笔记仍然是仓库里的普通 Markdown 文件。

## 各平台验证状态

| 平台 | 测试包 `b845c33c1` 状态 | 说明 |
| --- | --- | --- |
| macOS | 已在 Obsidian `1.16.2` 走查 | 已用中英文核对安装、笔记、看板、评论、导出与重启。访达打开插件文件夹和系统保存弹窗未做人工点击核对。 |
| Windows | 已在 Obsidian `1.16.2` 走查核心路径 | 已核对全新安装、重启保留中文笔记、看板列表和分列视图、子任务、前置任务、撤销（`Ctrl+Z`）以及强行退出后重启。显示隐藏文件夹开关、导出 PDF/Word 中文字体、高对比度和显示缩放尚未核对。 |
| Linux | 仅跑过自动化测试 | 尚未在真实的 Linux 桌面版 Obsidian 中完整走查。 |
| iPhone 与 iPad | 尚未在真机走查 | 下文提供经由 Obsidian Sync 或同步文件夹的安装路径；真机环境、中文输入法、触摸手势与导出尚未核对。 |
| Android | 尚未在真机测试 | 目前仅在 Android 15 模拟器（Obsidian `1.16.2` APK）上检查过，且存在界面遮挡缺陷。不要把模拟器结果当作真机验证。 |

## 在 macOS 上安装

1. 打开 Obsidian，点击左下角仓库名称，选择管理仓库…。在新建仓库旁点创建，命名为 `Orbit Test`，位置选在其他仓库之外的普通文件夹，然后点创建仓库。
2. 点击左下角齿轮打开设置，进入第三方插件，退出受限模式（如提示，点启用第三方插件）。
3. 在已安装插件右侧点文件夹图标（打开插件文件夹）。访达会打开 `Orbit Test` 中的 `.obsidian/plugins/`。若手动浏览，可在访达按 <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> 显示以点开头的文件夹。
4. 把解压得到的整个 `orbit` 文件夹放进 `.obsidian/plugins/`，确认存在 `.obsidian/plugins/orbit/manifest.json`。
5. 回到 Obsidian，点击已安装插件旁的环形箭头（重新加载插件），找到 Orbit in Obsidian 并打开右侧开关，然后关闭设置。
6. 此时会弹出小窗口 Orbit 可以用了（英文界面为 “Orbit is ready”）。在 Orbit 自己的外观和当前 Obsidian 主题之间做好选择（浅色与深色模式跟随 Obsidian），再点开始使用（“Start”）。该窗口只出现一次；按 <kbd>Esc</kbd> 可保留当前外观。

解压前可在 macOS 终端核对校验值：

```sh
shasum -a 256 orbit-<version>-b845c33c1.zip
```

## 在 Windows 上安装

1. 打开 Obsidian，点击左下角仓库名称，选择管理仓库…，在其他仓库之外新建一个空仓库 `Orbit Test`。
2. 打开左下角齿轮进入设置，选择第三方插件，退出受限模式。
3. 在已安装插件右侧点文件夹图标，在文件资源管理器中打开 `.obsidian\plugins\`。若手动浏览，先在资源管理器打开查看 → 显示 → 隐藏的项目以显示 `.obsidian`。
4. 把解压得到的 `orbit` 文件夹复制进 `.obsidian\plugins\`，确认 `main.js`、`manifest.json` 和 `styles.css` 直接位于 `.obsidian\plugins\orbit\` 内。
5. 回到 Obsidian，点击已安装插件旁的重新加载图标，打开 Orbit in Obsidian 开关，然后关闭设置。
6. 出现 Orbit 可以用了（“Orbit is ready”）后，在 Orbit 自己的外观和当前 Obsidian 主题之间做好选择（浅色与深色模式跟随 Obsidian），再点开始使用（“Start”）。Windows 上快捷键使用 <kbd>Ctrl</kbd> 替代 <kbd>Cmd</kbd>（例如命令面板为 <kbd>Ctrl</kbd>+<kbd>P</kbd>，撤销为 <kbd>Ctrl</kbd>+<kbd>Z</kbd>）。

解压前可在 PowerShell 核对校验值：

```powershell
Get-FileHash .\orbit-<version>-b845c33c1.zip -Algorithm SHA256
```

## 在 Linux 上安装

步骤与 Windows 相同。在文件管理器中开启显示隐藏文件（通常为 <kbd>Ctrl</kbd>+<kbd>H</kbd>）以查看 `.obsidian/plugins/orbit/`，命令面板使用 <kbd>Ctrl</kbd>+<kbd>P</kbd>。目前 Linux 上仅完成了自动化检查，真实桌面应用尚未完整走查。

## 在 iPhone 与 iPad 上安装

目前尚未在真实的 iPhone 或 iPad 上完整走查。请只使用可丢弃的测试仓库，不要使用个人真实仓库。

### 路径 A：通过 Obsidian Sync（个人仓库推荐）

Obsidian Sync 仅适用于个人仓库（团队空间要求在桌面端使用 Git）。

1. 先按上文 macOS 或 Windows 步骤在可丢弃的 `Orbit Test` 仓库完成安装，确认能正常启动。
2. 将桌面端 `Orbit Test` 连接到一个独立的、可丢弃的 Obsidian Sync 远程仓库。
3. 在 iPhone 或 iPad 上打开 Obsidian，新建或连接同名本地仓库 `Orbit Test`，并连接到同一个可丢弃的远程仓库。
4. 在桌面端和移动端的设置 → 同步中，同时开启：
   - 已安装的第三方插件（以及已启用的第三方插件），以便 `.obsidian/plugins/orbit/` 同步到移动设备；
   - 同步其他所有类型（英文 Sync all other types），以便 `Orbit/` 中的 Orbit 记录能够同步。
5. 等待同步完成后，打开设置 → 第三方插件，退出受限模式，必要时重新加载并打开 Orbit in Obsidian。
6. 如果 Orbit 询问是否复用之前的设备（Use previous device），请先停止操作，不要在测试设备上确认。

### 路径 B：通过同步文件夹

如果使用文件夹同步工具而非 Obsidian Sync 同步测试仓库（例如本地测试目录所在的 iCloud Drive），请确认工具会同步以点开头的隐藏文件夹，保证 `.obsidian/plugins/orbit/` 完整到达移动设备。随后在 Obsidian 中打开该仓库，在设置 → 第三方插件退出受限模式并启用 Orbit in Obsidian。

在 iPhone 或 iPad 上打开命令面板时，可从笔记区域顶部下拉，或点击移动端工具栏里的命令面板图标，然后搜索 `orbit`。具体按钮位置取决于你的 Obsidian 移动端工具栏设置。

## Android

Android 开发与测试当前暂缓，且 Android 版 Orbit 尚未在真机上测试。目前只在 Android 15 模拟器（官方 Obsidian `1.16.2` APK）上做过检查。已知待修复的移动端问题包括：系统状态栏和 Obsidian 悬浮栏遮挡弹窗、任务弹窗被右侧边栏挡住、窄屏底部按钮被悬浮导航栏遮挡，以及清除 WebView 存储会导致重新生成设备编号。在真机验证完成前，请勿将 Android 作为正式使用环境。

## 确认安装成功

在桌面端测试仓库按顺序核对以下五项：

1. 按 <kbd>Cmd</kbd>+<kbd>P</kbd>（macOS）或 <kbd>Ctrl</kbd>+<kbd>P</kbd>（Windows 与 Linux），输入 `orbit`，命令面板中会出现 Orbit 的命令。
2. 运行打开看板（“Open the board”），点新建任务（“New task”），输入标题并点新建（“Create”）。
3. 完全退出 Obsidian 后重新打开 `Orbit Test`，再次打开看板，确认任务依然存在。
4. 打开设置 → Orbit in Obsidian，确认设置首页能够打开，并显示搜索框与功能（“Features”）列表。
5. 查看磁盘上的仓库目录：原有 Markdown 笔记保持原样，测试仓库内已生成 `Orbit/` 文件夹。

## 回退与卸载

- 暂时停用 Orbit：在设置 → 第三方插件中关闭 Orbit in Obsidian。Markdown 笔记保持不变，保存在 `Orbit/` 中的任务、评论和决策在重新启用后会回到界面中。
- 先移除模型账号：如果连接过 Anthropic、OpenAI 或 Google 的 API 密钥，先在设置 → Orbit in Obsidian → Agent 中移除账号，再删除测试仓库。移除操作会从这台设备的钥匙串中删除密钥；如不再需要该密钥，请在服务商后台另外吊销。
- 从测试仓库删除插件：退出 Obsidian，删除 `.obsidian/plugins/orbit/`。如需同时清除测试数据，关闭测试仓库并删除整个 `Orbit Test` 文件夹。Obsidian 会在这台设备上保留一小份该仓库的 WebView 本地数据；你的其他仓库不受影响。

## 相关页面

- [开始使用 Orbit](guide/start.zh-CN.md) — 安装后的前五项操作。
- [更新与迁移](update.zh-CN.md) — 从旧测试包更新，以及从旧版多插件迁移的说明。
- [隐私与数据](privacy.zh-CN.md) — 数据保存位置、使用数据说明以及发送给模型服务商的内容。
- [故障排查](troubleshooting.zh-CN.md) — 按可见症状查找解决方法。
