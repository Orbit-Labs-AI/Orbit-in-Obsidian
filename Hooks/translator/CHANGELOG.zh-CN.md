# 更新日志

[English](CHANGELOG.md) | 简体中文

Translator 的重要变化，按时间倒序排列。常规发布只提升版本号的最后一位；详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。

## 0.6.15 — 2026-10-15

### 修复

- **在 Claude Code 桌面应用中，Claude 工作期间发送的提示词的原文不再消失。** 轮次进行中发送的提示词，要到 Claude 在下一个工具边界读取它时才翻译；随后桌面应用显示英文，你输入的中文就从气泡中消失了。以前要等 Claude Code 把这条提示词的行写入会话文件后，原文才绘制在下方，而耗时较长的步骤会推迟这次写入，常常一直推迟到本轮结束。现在提示词一被读取，原文就绘制出来，任务仍在运行时即可看到，本轮结束后也保留。与 Pi 相同，按提示词显示的确切文本识别；相同的英文来自两条不同原文时，两条都不绘制，而不是猜测。Pi 原本就在提示词的行送达后立即显示原文，没有改动；新增的真实 Pi 测试确认长任务期间也是如此。

### 说明

- 这是常规补丁 **0.6.15**，详见其[验证记录](docs/testing.md#verification-record-for-0615)（英文）。翻译行为、扫描规则和缓存契约均不变，现有缓存和设置继续有效，安装链接也无需更改。桌面应用的会话不会自行重新加载 mod：更新实际安装副本后，新建会话，或在仍运行 0.6.14 的会话中执行 `/reload-plugins`。Pi 部分没有变化。

## 0.6.14 — 2026-10-14

### 修复

- **Claude Code 不再因翻译回复被截断而拦下提示词。** 自 2026-10-14 起，Opus 5.5 的安全防护会在中途停止部分翻译回复，即使是普通提示词也会遇到：一条只提到几个中文文件名的英文提示词每次都以 `Translation incomplete: missing completion marker` 失败，部分回答也因此缺少中文。Claude Code 的 `$.model.complete` 把这样的回复当作正常回答返回，也不说明停止原因，只有缺失的结束标记能看出来。现在同一个遮蔽后的请求会再发给另一个模型系列一次（Sonnet；如果翻译器本身已是 Sonnet 模型，则改用 Haiku），以这次的回答为最终结果。第一次回复就完成的翻译仍只调用一次模型，也仍然没有审核或修复调用。记录在 `model` 中写明实际完成翻译的模型，在 `fallbackFrom` 中写明被截断的模型，`usage` 包含两次回复的用量。如果后备请求也被截断，则不发送任何内容，消息会写明两个模型：`Translation incomplete: the reply stopped before its completion marker (claude-opus-5-5, then sonnet)`。Pi 后端不变。

### 说明

- 这是常规补丁 **0.6.14**，详见其[验证记录](docs/testing.md#verification-record-for-0614)（英文）。扫描规则、提示词和缓存契约均不变，现有缓存和设置继续有效，安装链接也无需更改。更新实际安装副本后，新建 Claude Code 会话，或在仍运行 0.6.13 的会话中执行 `/reload-plugins`：在仍运行旧 mod 的会话里，新 worker 请求的后备调用会像以前一样拦下提示词。Pi 部分没有变化。

## 0.6.13 — 2026-10-14

### 新增

- **在会话开始之前，Claude Code 桌面应用的菜单中就有 `/translator`。** 桌面应用在一次关闭所有 hook 的简短 Claude Code 运行中列出新会话的斜杠命令，因此 mod 在会话开始时注册的命令从未出现在那里，而 skill 和插件命令都会出现。现在，mod 旁边的 `SKILL.md` 通过安装器创建的 `skills/` 链接列出 `/translator`，无需运行任何代码。在新会话的空白界面上选择它，它会作为第一条消息发出：会话随之启动，mod 在不调用模型的情况下回答，设置面板打开，Input、Instruction 和 Output 按钮行随之出现。桌面应用仍然要等会话的第一条消息发送时才启动 Claude Code，因此在此之前任何 mod 都无法显示按钮行。

### 变更

- **通过 `skills/` 链接，`/translator` 成为由 mod 回答的 skill。** Claude Code 把 `SKILL.md` 当作你自己的 `/translator` 读取，因此会拒绝 mod 对同名命令的注册。mod 自己回答该 skill 的每一次运行，包括失败的情况（`Translator: settings unavailable (…)`），因此 skill 的文本从不会发给模型，模型也从不会获得该 skill（`disable-model-invocation`）。因此，在 Claude 工作期间于终端中输入的 `/translator` 会像其他 skill 一样在当前轮次结束后运行，而不再立即运行；按钮行仍随时可用。`--plugin-dir` 副本保持不变：清单中的 `"skills": []` 让 Claude Code 在那里不读取 `SKILL.md`，`/translator` 由 mod 自行注册。
- **禁用 hooks 时**（`disableAllHooks`），`/translator` 现在也会列出，模型会回复说 Translator 没有运行，而不是提示命令不存在。safe 和 bare 模式还会跳过你的 skills，因此那里仍然没有 `/translator`。

### 说明

- 这是常规补丁 **0.6.13**，详见其[验证记录](docs/testing.md#verification-record-for-0613)（英文）。翻译行为、扫描规则和缓存契约均不变，现有缓存和设置继续有效。更新实际安装副本后，新建 Claude Code 会话，或在仍运行 0.6.12 的会话中执行 `/reload-plugins`。Pi 部分没有变化。
- 安装链接无需更改：现有的 `skills/translator` 链接就会让 `SKILL.md` 生效。安装器现在也要求源码中存在 `claude-code/SKILL.md`。桌面应用会把命令列表保留一段时间，因此更新后，`/translator` 可能要过几分钟或重启桌面应用，才会出现在新会话的菜单中。

## 0.6.12 — 2026-10-14

### 变更

- **默认不再限制翻译时长。** `timeoutMs` 的默认值改为 `null`，即不设时限：长回答不会再在 30 秒后被中断，翻译会一直运行到完成或被你取消（Claude Code 中按 **Cancel translation**，快捷键 **4**；Pi 中按 **Ctrl+Alt+C**）。Claude Code 原生后端调用 `$.model.complete` 时不再附带时限，mod 也不再在 125 秒后停止翻译 worker，因此 Pi 后端的翻译同样不会被中断。提供方仍会在约十分钟后结束单次原生回复。填写 `1` 到 `120000` 的数字仍可为每个请求设置时限。配置文件中若写有 `"timeoutMs": 30000`（`config.example.json` 原先如此），会继续沿用该时限，直到删除该字段或改为 `null`。
- **内部更简洁，行为不变。** 删除 0.6.10 取消译后审查后遗留的代码：扫描器的离线检查辅助函数（Claude Code 的生成副本中也一并删除）、原生 continuation 中无人读取的模型字段及其修复票据检查，以及一个清除状态行的空操作（没有任何已发布的 mod 设置过状态行）。共享的翻译函数只运行一次语言门槛，不再运行两次；配置路径、输入锁和 Pi 条目类型各通过一个辅助函数读取；Pi 的输入和输出共用预览代码；宿主文本中的名称和思考档位取自共享的功能定义。扫描规则、缓存契约、提示词、设置和已存记录均不变，现有缓存和会话照常可用。

### 修复

- `node cli.mjs --help` 会显示实际使用的配置文件。此前它总是显示 `~/.agents/hooks/translator/config.json`，这对 npm 安装（配置位于 `~/.agents/translator/`）以及设置了 `TRANSLATOR_CONFIG` 的情况都不正确。

### 说明

- 这是常规补丁 **0.6.12**，详见其[验证记录](docs/testing.md#verification-record-for-0612)（英文）。扫描规则和缓存契约不变，现有缓存继续有效。除上述 `timeoutMs` 默认值外，行为不变。安装链接无需更改。更新实际安装副本后，在 Pi 执行 `/reload`；仍运行旧代码的 Claude Code 会话执行 `/reload-plugins`。若要去掉沿用的 `30000` 时限，请在重载后删除该字段或改为 `null`：0.6.11 及更早版本不接受 `null`。

## 0.6.11 — 2026-10-14

### 新增

- **在 Claude Code 桌面应用中，于第一条提示词之前设置。** 对于项目会话，桌面应用要等第一条消息发送时才启动 Claude Code，因此 mod 无法在新会话的空白界面上绘制 Input、Instruction 和 Output 按钮行。Claude Code 指南和故障排查表现在说明了这一点及应对方法：把 `/translator status` 或某个设置命令（例如 `/translator input off`）作为第一条消息发送。mod 会在不调用模型的情况下回答，按钮行随之出现。Translator 的行为没有变化。

### 说明

- 这是常规补丁 **0.6.11**，只更新文档：代码与 0.6.10 相同，因此 [0.6.10 验证记录](docs/testing.md#verification-record-for-0610)（英文）仍然适用。无需更改配置或安装链接，正在运行的会话也无需重载。

## 0.6.10 — 2026-10-12

### 修复

- **Claude Code 调回中文，再重放英文。** Up / Down 调回有已知且无歧义原文的历史草稿时，会恢复中文，不改写 Claude 的历史文件，也不改变原本已同步的 transcript 展示。原样发送时直接重放已保存的译文，不调用模型，即使自动缓存关闭或记录采用旧缓存契约也如此；编辑过的文本走正常翻译。普通键入 / 粘贴及其他插件填充不会被改写。仅终端的输入框检查在有草稿和已知原文时于本地运行；近期共享 / 会话历史及仅内存重载状态提供这些文本对。
- **原文只在送达之后显示。** Pi 现在等待译文真正经过用户消息生命周期并保存对应行，再在该行之后显示一次原文，仅供展示。翻译完成、缓存命中以及 steer / follow-up 入队，不再提前发布可能被中间工具调用埋掉的卡片、RPC 通知或 stderr 预览。Claude Code 原本已同步的提示词行 / 原文展示保持不变；Pi 现在与该体验一致。失败仍立即显示，日志及已开启的缓存仍在提交前写入。
- **保守关联送达。** Pi 在导航、重载或替换会话时丢弃待显示关联，不从历史重放。精确文本 / 图片匹配和当前消息身份避免无关行继承原文。公开 API 没有输入到队列项的 ID，因此原文关联有歧义，或内容被改写 / 规范化时，可能省略卡片而不猜测；日志 / 缓存仍保留。送达后的展示错误不能再声称提示词未发送。

### 变更

- **同一个预检扫描器保护两个方向。** 确定的文件名（包括 `报告.md` 这样的裸中文文件名）、路径和类字面量标识符 / 设置 / 提及，现在与代码、公式和链接一起，在输入和输出翻译前被识别并遮蔽。翻译后恢复原始字节，不再依赖模型保留那些仅被语言判断识别出的名称。有歧义的正文仍交给模型；引号内的中文正文仍可翻译。
- **纯字面量文本不产生翻译请求或日志。** 只有已识别字面量的输入和输出会在本地跳过，即使完全没有另一种语言的正文。普通的 `OK` 输出仍会翻译，也不会用一概排除名称或中文字符占比的规则隐藏真正的混合语言正文。
- **一次 completion，没有 AI 审核或修复。** 每次新执行的输入翻译或每个需要翻译的输出分段只进行一次 completion，Claude 原生后端和通过 Pi 翻译的长回答同样如此。语言判断只发生在翻译之前：不再因翻译后遗留中文或没有汉字而拒绝，不做语言 / 语义审核，也没有修复调用。字面量内容不能触发语言拒绝。
- **保留回复及恢复过程的安全措施。** 回复必须完成且非空；Claude 原生后端仍要求末尾标记。恢复字面量前，仍检查占位符精确次数及受保护输入代码块的顺序。失败时拦下输入或保留原回答，取消仍会阻止迟到结果发布。这些是结构性防护，不保证语义质量：通过检查的结果仍可能译错或未被翻译。
- **缓存复用检查原文字面量，不检查语言。** 缓存键仍为精确原文加扫描器 / 提示词契约。非空的当前候选和没有版本标记的旧候选，仅检查原文字面量的字节 / 次数完整性，不检查顺序、语言或语义质量。契约升级会隔离旧的带版本条目，不删除历史；修改了字面量的候选会触发重新翻译。

### 说明

- 这是常规补丁 **0.6.10**。无需更改配置或安装链接。更新实际安装副本后，在 Pi 执行 `/reload`；仍运行旧代码的 Claude Code 会话执行 `/reload-plugins`。原本命中的旧版带版本缓存现在可能需要重新翻译，无需手动清空缓存。
- 已在 Pi 1.1.0 和 Claude Code 2.1.296 上离线验证：**1,013 项 Node 测试和 48 项 Claude 插件测试通过，无跳过项**。真实 Pi 队列与 Claude 终端历史 / 重放回归使用本地合成模型 fixture。命令及仍存在的宿主 / 版本边界见[验证记录](docs/testing.md#verification-record-for-0610)（英文）。

## 0.6.9 — 2026-10-11

### 修复

- **中文技术回答不再为相同译文重复付费。** 输出判断在原有缩写 / 标识符识别之外，新增精确匹配且区分大小写的名称及标签 `Markdown`、`Mermaid`、`Downloads`、`Token`、`Tokens`。中文交付说明、链接、表格及文件保存摘要若仅包含这些术语，会在模型 / 配置 / 历史 / 日志 / UI 操作前跳过。Pi、Claude 的两个后端及其插件内生成的判断逻辑共享此修复。
- **保留真正中英混合文本的翻译。** 判断不按中文字符占比，也不会一概排除首字母大写的单词。英文正文、未识别的普通单词名称、没有中文正文的回答仍沿用原翻译路径。输入判断、字面量保护、失败时拦下提示词，以及有效输入缓存保持不变。
- **纠正 Pi 语言判断文档。** 引号内中文输入仍是正文，回答存在中文时仍会翻译其中的英文正文；旧适配器文档描述的是已过时的判断方式。

### 从 0.6.8 升级

- 下载 GitHub 发布附件 `orbit-labs-ai-translator-0.6.9.tgz`，执行 `npm install -g --ignore-scripts /path/to/orbit-labs-ai-translator-0.6.9.tgz` 安装，或更新稳定的发布版 checkout。本次发布不代表已发布到 npm registry。已有配置、安装链接及输入历史继续有效，无需清空缓存或调整开关。
- 更新实际安装副本后，在 Pi 执行 `/reload`；仍使用旧代码的 Claude Code 会话执行 `/reload-plugins`。只更新开发 checkout，不会更新另行安装的 npm 包。

## 0.6.8 — 2026-10-11

### 修复

- **Pi 网关 / 自动执行隔离。** 启动器现在可仅在 Pi 子进程环境中设置 `TRANSLATOR_PI_BYPASS=1`，在注册 hook、控制项或读取配置前跳过整个 Translator 扩展。任务输入和最终回答都保持不变，不产生翻译请求、语言附加要求或新翻译记录。翻译服务故障、无效配置及已保存的分支开关，不会阻塞这些明确退出翻译的任务。普通 Pi 聊天和 Claude Code 保持不变；`TRANSLATOR_DISABLE=1` 仍只关闭输入翻译。启动器和已安装的 Translator 都必须支持新标记，无需修改全局设置。

### 从 0.6.7 升级

- 本版通过 GitHub 分发。下载发布附件 `orbit-labs-ai-translator-0.6.8.tgz`，执行 `npm install -g --ignore-scripts /path/to/orbit-labs-ai-translator-0.6.8.tgz` 安装，或更新稳定的发布版 checkout。保留已有链接、配置和历史；之后重载正在运行的 Pi 会话。本次 GitHub 发布不代表已发布到 npm registry。
- 部署 WeChat Gateway 0.2.7 前先安装 Translator 0.6.8。Gateway 0.2.7 会自动传入进程级标记，旧网关不会。无需导出全局环境变量或修改设置。

## 0.6.7 — 2026-10-10

在 Pi 中，长回答现在也能译成中文：几千个字符的回答不会再以 `Translation timed out` 失败。

### 修复

- **Pi：长回答翻译超时。** Translator 用一个请求发送整个回答，而 `timeoutMs`（默认 30 秒）限制的是每个请求，因此几千个字符的回答会以 `Output translation unavailable: Translation timed out` 失败，短回答则正常。现在，超过 2,000 个字符的回答会分成长度大致相等的几部分翻译，最多同时进行四部分，每部分是一个有自己时限的请求，中文再按原顺序拼接。切分点位于段落之间，或很长的块内的行与行之间，从不在代码内部。7,000 个字符的回答现在所需时间与 2,000 个字符的回答相当，这也缩短了 Pi 结束本轮之前的等待。某一部分失败时，警告会指明是哪一部分（`part 2 of 4`），回答保持不变。
- **Pi：状态栏可能一直显示。** 需要修复一次的回答翻译完成后，`Translator · Output: translating to Chinese…` 仍留在状态栏中。现在回答处理完毕时它会清除。

### 变更

- Claude Code 的 Pi 后端（`claudeBackend: "pi"`）同样分部分翻译长回答。Claude Code 原生后端仍用一个请求翻译整个回答。

### 从 0.6.6 升级

- **克隆**：在 `main` 上执行 `git pull`，然后在正在运行的 Pi 会话中执行 `/reload`。
- **npm**：执行 `npm install -g @orbit-labs-ai/translator@latest`，然后在正在运行的 Pi 会话中执行 `/reload`。

## 0.6.6 — 2026-10-10

在 Claude Code 桌面应用中，Translator 现在显示与终端相同的内容：提示词显示实际发送的英文，下方显示一次你的中文，每个回答下方显示中文译文；Claude 工作期间你发送的提示词也是如此。

### 修复

- **桌面应用：提示词行显示了两遍中文。** 桌面应用根据自己保存的已发送内容副本绘制提示词，因此这一行显示你的中文，下方绘制的原文又重复一遍，而模型读到的英文哪里都没有显示。现在，显示原文的行会改为显示实际发送的提示词，与终端中这一行显示的一致，原文仍绘制在它下方。
- **桌面应用：回答下方没有中文。** 桌面应用按 API 消息命名回答的文本块（`<message id>-t<n>`），而 Translator 把译文关联到 transcript 中的行。现在它从会话的 transcript 中读取桌面应用的 ID，把中文也绘制在那个块下方，并且只绘制在文本与所关联行完全相同的块下方。
- **桌面应用：轮次进行中发送的提示词下方没有原文。** 并入正在运行轮次的提示词会保存为一个有新 ID 的行，而桌面应用保留的是它发送该提示词时使用的 ID，这一行把它记录为 `source_uuid`。现在原文也会绘制在这个 ID 下。

### 变更

- 更新之前翻译过的行，会在桌面应用第一次显示该会话的某一行时重新绘制，恢复会话或 mod 重新加载之后也是如此；如果这次查找失败，30 秒后的某次绘制会再试一次。终端没有变化，模型读到的任何内容也没有变化。
- worker 新增只读的 `ids` 操作，它按会话 ID 查找会话的 transcript，并且只解析需要的行；journal 返回的显示行现在也包含实际发送的提示词。

### 从 0.6.5 升级

- **克隆**：在 `main` 上执行 `git pull`。正在运行的终端会话会自行加载新版本；在桌面应用的会话中，执行 `/reload-plugins` 或新建一个会话。Pi 没有变化。
- **npm**：执行 `npm install -g @orbit-labs-ai/translator@latest`。如果某个 Claude Code 会话（例如桌面应用中的会话）仍在运行旧版本，执行一次 `/reload-plugins`。

## 0.6.5 — 2026-10-10

### 新增

- 新增 `pi-package` npm 关键词，使发布后的软件包符合 Pi 官方软件包目录的发现条件。翻译行为不变。

## 0.6.4 — 2026-10-09

在 Pi 中，Translator 的卡片现在只显示中文，并按 Markdown 渲染，屏幕上不再重复显示同样的内容。

### 变更

- **Pi 卡片只显示对话记录中没有的内容。** 翻译后提示词之前的卡片现在只显示你的中文原文：提示词本身显示的就是实际发送的英文，包括附加的指令。回答之后的卡片只显示中文译文：英文回答就在它上方。被拦下的提示词，其卡片仍显示原因和你的原文。展开卡片（Ctrl+O）可查看翻译模型、历史复用和追踪信息。
- **Pi 卡片渲染 Markdown。** 卡片中的链接、路径、行内代码、代码块和列表，现在用 Pi 自己的 Markdown 渲染器和主题绘制，而不是原始文本。

### 从 0.6.3 升级

- **克隆**：在 `main` 上执行 `git pull`，然后在 Pi 中执行 `/reload`。
- **npm**：执行 `npm install -g @orbit-labs-ai/translator@latest`，然后在 Pi 中执行 `/reload`。
- Claude Code 没有变化。Pi 会话中已有的卡片也会按新方式显示。

## 0.6.3 — 2026-10-09

现在只要提示词或回答不是完全的单一语言，Translator 就会翻译，中英混排的内容不再被漏翻。

### 亮点

- **混合回答也有中文译文。** 在正文中提到中文名称或词语（如表格单元格或标签）的英文回答，现在也会翻译供你阅读。只有本来就完全是中文的回答才跳过；缩写、驼峰名称、版本号、提及、链接和路径都不算英文。
- **英文提示词中引号内的中文会被翻译。** 只有排除代码、公式、链接、路径和名称后完全是英文的提示词才原样发送。翻译器仍可以原样保留引号内的值。

### 从 0.6.2 升级

- **克隆**：在 `main` 上执行 `git pull`。正在运行的 Claude Code 会话会自行加载新版本；在 Pi 中执行 `/reload`。
- **npm**：执行 `npm install -g @orbit-labs-ai/translator@latest`，然后在 Pi 中执行 `/reload`。如果某个 Claude Code 会话仍在运行旧版本，执行一次 `/reload-plugins`。
- 字面量规则有变化，0.6.2 缓存的译文不再复用：升级后第一次发送相同的提示词会重新翻译。

### 修复

- **混合回答没有被翻译。** 输出翻译会跳过代码之外含有任何中文正文的回答，即使只是英文表格里的一个标签。现在只有不再剩下任何英文正文时才跳过。
- **引用中文的提示词没有被翻译。** 引号内的中文被当作字面量，因此引用了中文正文的英文提示词会以中文到达模型。现在引号内的中文算作正文；翻译器会把字面值保留在引号中，校验也接受这样的原样复制。
- **不确定的名称让语言判断漏看了正文。** 只是看起来像名称的文本以前会被排除：紧贴拉丁字母的中文（`请查看data.csv`、`…/docs然后`），用 `：` 或 `、` 连着名称的中文（`问题：src/app.ts`），以中文结尾的链接或路径（`https://example.com/文档里的第三节`、`D:\备份里面`），后面接着写成句子的提及，本地部分是中文的邮箱地址，以及只用斜杠或 `#` 连接的写法（`English/中文`、`src/组件/按钮`、`问题#3`）。现在语言判断把它们当作正文并翻译。
- **斜杠后的单词被当作路径遮蔽。** 在 `项目/Orbit` 或 `前端/backend` 中，从斜杠开始的部分会被当作绝对路径保护起来，翻译器只能看到半个短语。现在紧跟中文的斜杠只有后面还有一个斜杠时才算路径开头。
- **放在引号中的保留名称可能拦下提示词。** 翻译器保留了 `docs/中文指南` 这样的中文名称、但把它放进反引号或 ASCII 引号时，翻译后的校验会把它报告为未翻译的中文。
- **很长的标点或字母串会拖慢语言判断。** 100,000 字符的这类内容以前每次判断会让提示词或回答等上四到七秒；现在只需几毫秒。

### 变更

- 用到普通英文单词（即使是 `Orbit` 这样的产品名）的中文回答现在也会附上中文译文。缩写、驼峰名称、点文件、版本号、链接和路径仍不算英文。
- 字面量规则版本改为 `literal-whitelist-v5`。

## 0.6.2 — 2026-10-09

更新不再打断正在运行的 Claude Code 会话；Claude 工作期间发送的提示词也会显示原文。

### 亮点

- **轮次进行中发送的提示词也显示原文。** 在 Claude Code 中，轮次运行期间发送的提示词现在和其他提示词一样，会在下方绘制你的中文原文，恢复会话后也会重新绘制。这包括用 Ctrl+X Ctrl+S（或 Ctrl+Enter）插入正在运行的轮次，以及按 Enter 排队到下一轮。
- **更新无需重启即可生效。** Translator 的文件变化时，Claude Code 会自动重新加载它，有时就在轮次进行中。该轮的回答仍只翻译一次并绘制在回答下方，设置和尚未显示的原文也会在重新加载后保留。无需重启、`/reload-plugins` 或重新链接。

### 从 0.6.1 升级

- **克隆**：在 `main` 上执行 `git pull`。正在运行的 Claude Code 会话会自行加载新版本；在 Pi 中执行 `/reload`。
- **npm**：执行 `npm install -g @orbit-labs-ai/translator@latest`，然后在 Pi 中执行 `/reload`。如果某个 Claude Code 会话仍在运行旧版本，执行一次 `/reload-plugins`。

### 修复

- **Claude Code：轮次进行中发送的提示词下方没有原文。** Claude Code 要等 Translator 把这类提示词交出去之后才保存它：并入正在运行的轮次，或在它自己的轮次开始时。而 Translator 在这一行出现之前就丢掉了译文。现在它会保留每条译文，直到保存该译文的那一行出现，能识别两种行，并为恢复会话链接该行。
- **Claude Code：轮次中途更新后中文回答缺失。** 轮次运行期间 Translator 的文件发生变化，而 Claude Code 在轮次结束前就重新加载了它（例如因为使用了 `/translator`）时，回答会被翻译两次，却哪一份都没有绘制。现在新旧两份副本通过会话共享所需信息：回答只翻译一次、完成绘制并为恢复会话建立链接。
- **Claude Code：每份 mod 副本都运行自己的 worker。** mod 现在运行与它同目录的 `bridge.mjs`，而不是 `~/.agents/hooks/translator` 下的那一份，因此用 `--plugin-dir` 加载的开发副本或移动过的安装不会与另一个版本的 worker 配对。`bridgePath` 选项仍然优先。
- **Claude Code：来自其他版本的设置会被忽略，不再报错。** 由更旧或更新的 mod 副本保存、本版本不认识的会话设置，不会再让该会话停止翻译。
- **Claude Code：仅内存设置在重新加载后保留。** 设置 `TRANSLATOR_NO_PERSIST=1` 时，会话设置现在会在 mod 重新加载后保留，仍只保存在内存中。

### 变更

- **说明更新如何到达正在运行的 agent。** agent 加载已安装副本中的内容，因此会切换分支的 checkout（例如本仓库的各工具分支）会同时改变所有正在运行的 agent：日常使用请安装发布的 npm 包，开发用的 checkout 只用于测试。文件变化时 Claude Code 会重新加载 mod；正在运行的 Pi 会一直使用已加载的版本，直到执行 `/reload`，因为 Pi 只允许命令重新加载扩展。

## 0.6.1 — 2026-10-09

统一名称，翻译更精准，原始提示词始终可见。

### 亮点

- **统一名称：Translator。** npm 包、Claude Code 插件、命令、环境变量以及三项功能（Input、Instruction、Output）在 Pi 和 Claude Code 上使用相同的名称。
- **不再出现翻译一半的提示词。** 本地只保护确定不是正文的内容，其余内容都交给翻译器；发送前的检查会拦下任何遗留的中文。
- **看得到你写了什么。** Claude Code 在英文提示词下方绘制你的中文原文（仅供显示），恢复会话后也会重新绘制。
- **一个设置命令。** `/translator` 在两个 agent 上都会打开设置面板，其中包括只作用于翻译器的模型和思考档位。

### 从 0.6.0 升级

所有名称都已更改，安装器不会删除 0.6.0 的条目。请执行一次以下步骤：

1. 删除旧条目：`~/.agents/hooks/prompt-translate` 和 `~/.local/bin/agent-translate` 链接、每个 Claude Code 账号中的 `skills/local-translation` 链接，以及 Pi `settings.json` 中的 `…/prompt-translate/pi/index.ts` 条目。
2. **克隆**：执行 `git pull`，然后把 `config.json`、`history/` 和 `claude-sessions/` 从 `Hooks/prompt-translate/` 移到 `Hooks/translator/`；Git 不会移动被忽略的文件。**npm**：执行 `npm uninstall -g @orbit-labs-ai/prompt-translate` 和 `npm install -g @orbit-labs-ai/translator`，然后把 `~/.agents/prompt-translate/` 中的内容移到 `~/.agents/translator/`。
3. 重新运行安装器：在克隆目录中运行 `./install.sh`，或运行 `translator install`。
4. 把所有 `AGENT_TRANSLATE_*` 环境变量改名为 `TRANSLATOR_*`。
5. 重启 Claude Code，并重载 Pi。

详细说明见 [README](README.zh-CN.md#从早期版本升级)。

### 新增

- **`/translator` 设置面板**，两个 agent 都有，包含 Input、Instruction、Output、Model 和 Thinking：
  - **Pi**：紧凑的原生列表，带可搜索的模型选择器，按 `?` 查看帮助。
  - **Claude Code**：每行都有热键的面板（`1` `2` `3`、`m`、`t`、`i`、Esc），无需 Tab 导航。
- **只作用于翻译器的模型和思考档位**，按 Pi 分支或 Claude Code 会话设置（`/translator model …`、`/translator thinking …`），从不改变主对话的模型。
- **提示词下方显示原文。** Claude Code 在英文提示词下方绘制你的中文原文，标注 `Translator · Input · original · display only`。模型从不读取它。
- **重启后仍能看到绘制内容。** Claude Code 在会话 journal 中记录每条译文显示在哪一 transcript 行，重启或恢复会话后会重新绘制原文和中文回答。此前，中文回答在重启后会消失。
- **Claude Code 中的取消按钮。** 翻译进行中会出现 **Cancel translation** 按钮（按键 4）。
- **每次翻译后都有检查。** 每个受保护的字面量都必须原样出现且只出现一次，并且不得残留中文正文。未通过检查的译稿有一次修复机会；再次失败则拦下提示词，错误信息会指出残留的中文。
- **高难度测试语料。** 43 条提示词和 5 条回答把中文与 URL、代码、公式和符号混在一起，在两个 agent 上都会运行。`npm run eval:live` 可用真实模型运行这些语料；它会产生付费调用，因此需要手动执行。

### 变更

- **改名为 Translator：**

  | 0.6.0 | 0.6.1 |
  |---|---|
  | npm 包 `@orbit-labs-ai/prompt-translate` | `@orbit-labs-ai/translator` |
  | npm 安装命令 `prompt-translate` | `translator install` |
  | `agent-translate input\|language\|output\|cache` | `translator input\|instruction\|output\|cache` |
  | Claude Code 插件 `local-translation` | `translator` |
  | `/translate`、`/translate-language`、`/translate-output`、`/translation-status`、`/translate-cancel` | `/translator` 及其子命令 |
  | `AGENT_TRANSLATE_CONFIG`、`…_DISABLE`、`…_NO_PERSIST`、`…_PI` | `TRANSLATOR_CONFIG`、`…_DISABLE`、`…_NO_PERSIST`、`…_PI` |
  | `~/.agents/hooks/prompt-translate` 和 npm 数据目录 `~/.agents/prompt-translate/` | `~/.agents/hooks/translator` 和 `~/.agents/translator/` |
  | Pi 按钮 `Input EN`、`Language`、`Output ZH` | Input、Instruction、Output |

- **本地保护改为白名单。** 只遮蔽代码、公式、URL、邮箱、显式路径和 Markdown 链接目标。正文中的中文文件名、JSON、HTML 属性和引号内的字符串现在都交给翻译器；需要原样保留的文本请用反引号包起来。
- **语序。** 翻译器可以移动较短的字面量，以符合英文语序；代码块保持原有顺序。
- **请求更省。** 占位符长度不到原来的一半（`__PT_` 后接 8 位十六进制数，而不是 32 位）。
- **重新翻译一次。** 新规则会把旧的缓存条目搁置，因此每条提示词在第一次发送时会重新翻译。
- **Claude Code 的状态显示更安静。** 状态现在位于输入框下方提示行的末尾，例如 `Translator · Input + Output`。不再有带警告符号的固定状态行。
- **Pi**：Ctrl+Alt+C 现在也会取消待处理的回答翻译，而不仅是输入翻译。

### 修复

- 紧贴中文的 URL（例如 `请阅读https://…`）不再把这段中文藏起来，`请阅读` 会被正常翻译。
- Pi 会在切换分支之前取消待处理的翻译，迟到的结果不会落到新分支上。

### 移除

- `/translate-cancel` 命令。请在 Pi 中使用 Ctrl+Alt+C，或在 Claude Code 中使用按键 4。

## 0.6.0 — 2026-10-08

- **识别字面量的语言判断。** 仅有中文文件名或路径时，不再触发输入翻译，也不再阻止英文回答被翻译。
- **Pi**：
  - 编辑器下方的开关栏
  - 升级后执行 `/reload` 也能正确加载
  - 可用 `/translate-cancel` 和 Ctrl+Alt+C 取消待处理的输入翻译
- **Claude Code**：
  - 中文回答按保存的回复 ID 关联，从不按重复的文本关联
  - 同一会话中重叠的设置修改会逐个处理
- **更安全的文件写入**：
  - 安装器会锁定文件、保留符号链接和权限、在写入前再次检查改动，并保留恢复用的备份
  - 损坏的缓存记录会被拒绝

## 0.5.0 — 2026-10-08

首个 npm 版本，包名为 `@orbit-labs-ai/prompt-translate`，安装命令为 `prompt-translate`。它为 Pi 和 Claude Code 提供：

- 通过隔离请求翻译输入，失败时保守处理
- 可选的仅供显示的中文回答，在 Claude Code 中绘制在回复下方
- 可选的语言要求
- 精确匹配的输入缓存
- 本地双语记录
- 原生 Claude Code 后端
- 使用会话当前的模型和独立的思考档位（默认 `medium`）进行翻译

通过 npm 安装时，数据保存在 `~/.agents/prompt-translate/`。

更早的工作见 Git 历史。
