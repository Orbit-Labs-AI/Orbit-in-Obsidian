# Rich Markdown for Pi

[English](README.md) | 简体中文

**Rich Markdown（richmd）0.0.5** 为 **Pi 1.3.0** 提供更丰富的 Markdown 和本地 LaTeX 排版，在回答仍流式输出时即可渲染已经闭合的公式。它不修改 Pi 的安装源码，不重写消息、已保存会话或工具结果。默认启用、可关闭的提示词规则要求模型使用 LaTeX，而非 Unicode／纯文本替代公式。渲染不调用模型，也不使用云服务。

**要在 TUI 中显示类似数学文档的排版公式，请直接在 Ghostty 或 Kitty 中运行 Pi。Apple Terminal 无法显示这些像素，Pi 设置不能为它添加图像协议。** 正文仍是终端文字，不会变为浏览器的比例字体。其他终端保留可读的结构化文本，并可显式打开私密浏览器预览。

## 要求与安装

要求 **Node.js 22.19+**，且 **Pi SDK/TUI 必须恰好为 1.3.0**。带保护、可恢复的适配器使用少量私有 Markdown API；其他 Pi 版本会保留原生渲染并显示警告。Pi 提供 peer 依赖，不要另装第二套 SDK/TUI。依赖固定在 `package-lock.json`；不需要构建、系统 TeX、浏览器引擎或依赖生命周期脚本。

在 Orbit-Tools 仓库中进行单次试用，确保没有同时加载另一份 Rich Markdown：

```sh
npm --prefix Pi/rich-markdown ci --ignore-scripts --legacy-peer-deps
pi -e ./Pi/rich-markdown/index.ts
```

长期使用时，将标签快照安装到**切换分支的工作副本之外**的新稳定目录。在仓库根目录获取发布标签后运行：

```sh
(
  set -eu
  install_dir="$HOME/.local/share/pi-extensions/rich-markdown-0.0.5"
  test ! -e "$install_dir" || { printf 'Choose a new installation directory.\n' >&2; exit 1; }
  git rev-parse --verify 'rich-markdown-v0.0.5^{commit}' >/dev/null
  mkdir -p "$install_dir"
  git archive rich-markdown-v0.0.5 Pi/rich-markdown | tar -x -C "$install_dir" --strip-components=2
  git show rich-markdown-v0.0.5:LICENSE > "$install_dir/LICENSE"
  npm --prefix "$install_dir" ci --ignore-scripts --legacy-peer-deps
  pi install "$install_dir"
)
```

`pi install` 只登记个人本地包，不发布任何内容。**升级时，先测试新副本，再只替换已有 Rich Markdown 包条目。不要同时登记两份、覆盖整个设置文件，或覆盖正在使用的源码目录。** 保留旧副本以便回滚。运行 `/reload` 或重启 Pi 后，新登记才生效。本工具不发布到 npm。

## 命令与配置

```text
/rich-markdown status
/rich-markdown setup
/rich-markdown demo
/rich-markdown demo math
/rich-markdown demo blocks
/rich-markdown source
/rich-markdown preview
/rich-markdown preview demo
/rich-markdown export
/rich-markdown export demo
/rich-markdown on
/rich-markdown off
/rich-markdown math auto
/rich-markdown math text
/rich-markdown images on
/rich-markdown images off
/rich-markdown prompt on
/rich-markdown prompt off
/rich-markdown clear-images
```

- `status`：显示渲染器、协议、单元格尺寸、回退原因、保留图像数量、队列／失败数和最近 worker 任务耗时。耗时是客户端任务时间，不是端到端保证。
- `setup`：提供终端相关建议，**不修改任何设置**。在 Apple Terminal 中解释 Ghostty／Kitty 的要求。不要在不支持的终端强制 `PI_IMAGE_PROTOCOL`；Pi 设置优先于环境变量。
- `demo`、`demo math`、`demo blocks`：仅显示合成示例，包括高斯积分、巴塞尔级数、小角近似、矩阵、代码、Mermaid 和粉／蓝／绿背景；不请求模型，也不进入模型上下文。
- `source`：在 Pi 原生编辑器中打开最后一条已完成助手回答的原始 Markdown／LaTeX，以便选择和复制。编辑结果丢弃，不发送任何内容。这是选择栅格占位符之外的源码复制方式。
- `preview`／`export`：**只从最后一条已完成助手回答**生成私密临时 HTML，排除用户消息、思考和工具。macOS 上 `preview` 还会打开文件，其他平台显示路径；`demo` 改用合成内容。这不是永久导出。
- `on`／`off`：启用 Rich Markdown 或恢复原生渲染。`math auto` 在支持时使用图像；`math text`（兼容别名 `math unicode`）选择文本公式。
- `images on|off`：显式保存 Pi 原生 `terminal.showImages` 设置并**重新加载 Pi**，使原生图像组件与插件保持一致。忙碌／压缩中的会话会在保存前拒绝该命令，请空闲后重试。其他命令不改变该偏好。
- `prompt on|off`：控制交互式 TUI 轮次中的一条稳定 LaTeX 指引，要求行内使用 `$...$`、独立公式使用 `$$...$$`。它无法强制模型遵守，也不会重写已有回答；不会把代码、货币或普通符号猜测为公式。
- `clear-images`：释放插件拥有的 Kitty 图像，并在下一次渲染时重新上传，适用于外部终端清屏后的恢复。

偏好位于 `<agent-dir>/rich-markdown.json`，通常为 `~/.pi/agent/rich-markdown.json`；默认 `enabled: true`、`math: "auto"`、`prompt: true`。已有的 `math: "unicode"` 配置继续有效。遵守 Pi 的 `terminal.showImages`、`markdown.mermaid`、主题和项目信任设置。RPC、JSON 和 print 模式既不安装渲染钩子，也不添加提示词规则。

## 渲染与终端支持

| 终端路径 | 行内 LaTeX | 独立 LaTeX |
| --- | --- | --- |
| 直接运行的 Ghostty／Kitty | 可读时使用基线对齐的单行图像 | 居中图像，支持引用、列表及真实自定义／Translator 卡片 |
| 其他 Kitty 协议终端 | 文本 | 顶层、无背景块中的原生图像 |
| iTerm2 协议、普通模式 | 文本 | 顶层、无背景块中的原生图像 |
| iTerm2 协议、全屏模式 | 文本 | 文本；Pi 在全屏中禁用此协议 |
| Apple Terminal、tmux／screen、不支持的路径 | 文本 | 结构化文本或完整源码 |

这是按能力选择的路径，不保证所有终端版本表现相同。过高的行内公式保留文本，不会无限缩小；表格中的行内公式仍为文本。大型分式和矩阵应使用独立公式。原生换行会拆开的行内图像也会回退为文本。栅格图像不是可选择的数学文字，请用 `source` 或浏览器预览。终端自己的滚动历史已经打印，无法追溯修复。像素外观、字体变化和 GPU 行为仍需真实终端验证。

已闭合的 `$...$`、`\(...\)`、`$$...$$`、`\[...\]` 和 **闭合的** `math` 围栏可在回答结束前渲染。未闭合内容保持可读，不为瞬时前缀排队。普通代码（包括 `tex`／`latex` 围栏）保持字面内容。不会安装第二套终端渲染器或修改 Pi 源码。

MathJax 在有资源限制的 worker 中产生 SVG 路径，Resvg 在严格匹配终端单元格的画布上生成透明 PNG，通常为双倍密度。几何信息与受宽度／主题影响的栅格分开缓存。worker 完成后以 32 毫秒窗口合并重绘请求，这不是固定延迟保证；没有轮询会话的计时器。支持图像的会话预热 worker，纯文本会话不承担这项启动成本。等待图像时先显示文本，完成后原位升级。

Kitty Unicode 占位单元格携带图像网格及会话内稳定的图像 ID。像素通过**已有的宿主终端写入接口，在帧之后上传**，而不是嵌入可见 Markdown 行，因此保留换行和卡片背景。可恢复的实例级观察器处理相同尺寸的清屏、强制重绘、停止／启动恢复及几何变化。上传去重，只删除自身拥有的 ID；达到预算后拒绝新增图像，而不是驱逐仍被缓存行引用的像素。不使用下划线颜色 SGR 编码，避开 Pi 1.3.0 ANSI 跟踪器的不兼容。详见[渲染设计与研究（英文）](docs/rendering.md)。

## 公式之外的富 Markdown

- 六级标题、嵌套列表／任务和保留序号；带边框、对齐、可换行的表格，在窄屏转为逐条记录。
- 带语言标签的边框式语法高亮代码，保留缩进、连续空格、空行和字面内容。
- 原生强调、删除线、引用和分隔线；支持时使用安全的 OSC 8 链接，否则显示目标。不激活可执行链接协议；原始 HTML 作为源码显示，不执行。
- Markdown、Box 和 Text 区域的整行背景，包括留白、嵌套背景、重置，以及缓存／主题／尺寸变化后的重绘。**不会**将普通 Text／日志重新解释为 Markdown；原生图像预留行不受影响。
- 仅显示时恢复简短翻译 CJK 冒号标签，如 `**说明：**正文` 和 `**说明： **正文`；保留代码、转义、较长分隔符、token 和已存源码。推荐可移植写法 `**说明**：正文` 或 `**说明：** 正文`。
- 结构化文本公式使用 KaTeX 公共 MathML，支持分式、根式、上下标、极限、矩阵、分段和对齐。不支持的语义保留原生／紧凑／源码回退，不丢弃符号含义。整体居中而非逐行居中，不会把二维分式随意折行。
- 完整且受支持的 Mermaid 流程、时序、类、状态和实体图可在终端显示；未闭合、流式、不支持、有警告或超限图保留源码。遵守 Pi 原生 Mermaid 模式，浏览器预览支持更多类型。
- 独立的本地／嵌入式 PNG/JPEG/GIF 引用可生成 ANSI 半块缩略图，GIF 取首帧；远程、行内、不支持、全透明或失败图像保留引用。TUI 不发起网络请求。WebP／APNG 不作为 TUI 缩略图；预览可以嵌入受支持的 WebP。

## 隐私与资源限制

公式源码和 TUI 栅格保留在内存中，另会通过图形字节流发往终端；不会加入消息或主动记录／保存。终端日志、滚动历史和终端自身的图像缓存不受插件控制。worker 诊断被丢弃。渲染器不是操作系统沙箱。

自动本地缩略图被限制在工作目录内。不支持的平台和网络／UNC 路径在**任何文件系统访问之前**拒绝。检查符号链接及实际打开的描述符：macOS 使用 `/usr/sbin/lsof`，Linux 使用 `/proc/self/fd`；缺少验证时保留引用。拒绝 FIFO／非普通文件。包括原生 Windows 在内的不支持平台不会读取无法验证的本地图像。

浏览器预览必须显式调用。远程图像要求**每次预览单独确认**，提示显示主机名而非私密查询参数。批准仅允许有上限的公共 HTTPS 请求／重定向，不发送会话；URL 自身仍可能携带敏感参数。拒绝凭据、自定义端口、局域网／回环／链路本地地址和不安全协议；固定 DNS 结果并重新验证每次跳转。不转发 Cookie、认证头或 Referer。

HTML 嵌入本地字体、KaTeX CSS、Highlight.js 和 Mermaid，不使用 CDN。CSP 阻止外部连接、框架、表单和任意脚本；仅允许带 nonce 的内置 Mermaid 以严格模式运行，不启用初始化指令、点击处理器或外部图标包。不加载外部 SVG／HTML 图像。主动点击普通链接仍会访问目标。标题 slug 处理重复项，预览包含目录和脚注。

资源上限包括：

- 数学：8,192 字符源码、每次组件渲染最多 64 个图像请求、排队／活跃任务共 32 个和 256 KB 请求存储、每任务五秒期限、最多一个活跃或退出中的 worker。worker 损坏或连续三次超时后，重载前不再启动新 worker。
- SVG 几何：128 项／4 MB／4,096 次尝试。栅格：96 项／16 MB／4,096 次尝试。已驱逐／失败请求不会因重绘无限重试。Kitty 传输：保留 128 张图／16 MB 编码数据／3,200 万解码像素，最多 4,096 个 ID 键。PNG 不超过 2 MB／400 万像素；单元格画布每边不超过 4,096 像素，独立公式最多 32 行。
- 结构化数学：源码 2,048 字符、1,024 节点、深度 48、256 × 64 单元格、8,192 个占用单元格及累计工作预算；128 个缓存结果／约 512 KiB。终端 Mermaid：8,192 字符／160 源码行，128 项缓存／约 2 MB。
- 缩略图：输入 8 MiB、400 万像素、最长边 8,192；输出最多 64 × 40 像素／20 行，不放大。八个任务／24 MiB 请求文本、五秒期限、96 项缓存／512 KiB RGBA、4,096 次尝试。同路径文件及失败／驱逐结果只在重载后重试。
- 预览：256 KB Markdown，128 个公式、每个最多 8,192 字符；24 个图表、每个最多 50,000 字符／500 条边；12 个不同图像、每个 8 MB／包含重复引用在内共 24 MB；网络总期限 20 秒、单次五秒、最多两次跳转。

预览目录权限为 `0700`、HTML 文件 `0600`；最多保留八份，正常重载／关闭时删除。崩溃可能留下临时文件；浏览器内存／历史和用户另存副本不由插件清理。

## 验证

```sh
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check
npm test
npm audit --omit=dev
```

完整测试要求 macOS／Linux、恰好为 1.3.0 的 Pi SDK/TUI 和仓库中的 Translator 卡片。宿主发现不依赖作者的主目录。`PI_SDK_PATH` 指向目标 SDK 的 `dist/index.js`，TUI 从同一安装解析；独立副本还需设置 `PI_TRANSLATOR_CARD_PATH` 指向 Translator 的 `pi/card.mjs`。缺依赖会**失败**，不会静默跳过。类型检查在内存中解析声明，不生成宿主文件。不支持原生 Windows 完整测试；使用 mock 测试其无文件系统回退，不访问真实网络共享。

测试使用合成内容、隔离配置、真实 Pi 组件／扩展加载、xterm 单元格模拟及模拟 HTTPS，不使用凭据或付费模型调用。覆盖流式闭合、真实自定义／Translator 卡片、源码不变、字面代码、源码复制／提示词控制、图像偏好重载、换行／ANSI 属性、两种 TUI 模式、相同尺寸重绘／恢复、缩放／覆盖层、缓存／worker 限制、目录范围／SSRF、预览授权及清理。实际数量和未完成的平台检查见发布说明；自动协议／单元格测试**不能**证明真实图像质量或浏览器外观。

运行 `node scripts/benchmark.mjs` 可测量合成公式从闭合到出现占位符的耗时，经过真实助手组件、worker 和 32 毫秒重绘调度，不包含终端传输／GPU。可选合成图：`node test/kitty-proof.mjs` 将实际传输的 PNG 合成为单元格网格；`FORCE_COLOR=3 node test/render-proof.mjs` 生成文本单元格图（可加 `--math`／`--inline`）。两者打印私密临时目录，结束后自行删除；它们不是实时截图，系统字体回退可能不同于终端。请在 Ghostty／Kitty 和 Apple Terminal 中人工检查全部演示，并在浏览器检查 `preview demo`。如果浏览器工具阻止本地文件，不要启动服务器绕过限制。

## 版本、回滚与移除

0.0.4 是首次仓库源码发布。更早的本地序列 **0.0.1 → 0.0.2 → 0.0.3** 只是记录的历史，不是可独立恢复的 Git 发布。参见[更新日志](CHANGELOG.zh-CN.md)及[导入来源（英文）](docs/provenance.md)。开发分支为 `rich-markdown`，发布标签为 `rich-markdown-v<version>`。保留包身份、命令和持久化条目 ID。依赖／Pi 版本独立于插件版本，旧演示条目不迁移。

使用 `off` 可立即回退为原生渲染。回滚时只登记上一稳定包路径并重新加载。卸载稳定副本运行 `pi remove /absolute/path/to/that/copy`，再 `/reload`；旧式 `local/rich-markdown` 只需从 Pi 设置移除对应条目。卸载后可按需删除该包目录和 `<agent-dir>/rich-markdown.json`，不要删除其他扩展、设置或会话。崩溃后先检查遗留的 `pi-rich-preview-` 临时目录再删除。已保存的合成演示条目保留。

## 许可证

[MIT](../../LICENSE)。依赖许可证与声明随各包保留。[设计参考（英文）](docs/rendering.md#prior-art-and-licenses)注明相关 Pi 扩展和图形规范；本包不安装、也不依赖这些可能冲突的渲染器。
