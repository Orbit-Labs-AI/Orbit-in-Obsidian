# 更新日志

[English](CHANGELOG.md) | 简体中文

Translator 的重要变化，按时间倒序排列。常规发布只提升版本号的最后一位；详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。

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
