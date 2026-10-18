# Pi Metrics

[English](README.md) | 简体中文

为 Pi 提供可观测的活动延迟、包含推理用量但**排除 TTFT 的解码速度估计**，以及快速、实时变化的近似已观测流速率。数值测量保存在 Pi 会话中。扩展不修改提示词、不包装 provider、不额外调用模型，也不尝试恢复模型的私有推理内容。

**版本：** `0.0.4`（[GitHub Release](https://github.com/Orbit-Labs-AI/orbit-tools/releases/tag/pi-metrics-v0.0.4)）；测量 schema 为 **2**。包保持 private，未发布到 npm。参见[更新日志](CHANGELOG.zh-CN.md)。

## 环境要求

- **Pi 1.1.0+**、**Node.js 22.19+**。
- Pi 提供 `@earendil-works/pi-coding-agent`、`@earendil-works/pi-ai` 和 `@earendil-works/pi-tui`，无需 `npm install` 或构建。
- 页脚需要交互式终端 UI。print、JSON、RPC 和 SDK 会话仍可记录数据。`/metrics` 通知需要支持 UI 的宿主，例如 TUI 或支持相应协议的 RPC 客户端。

## 快速开始

在**仓库根目录**运行，仅本次加载，不注册持久安装：

```sh
pi -e ./Pi/pi-metrics/index.ts
```

如需只记录、不替换页脚：

```sh
pi -e ./Pi/pi-metrics/index.ts --metrics-no-footer
```

加载本身不发送模型请求。日常提示词及 Pi 自身的后台工作仍遵循你的 provider 配置和计费规则。

## 持久本地安装

**不要从经常切换工具分支的 checkout 安装。** Pi 会直接加载本地包路径。请将工具复制到 Git 仓库外全新的稳定目录：

```sh
mkdir -p "$HOME/.local/share/orbit-tools" &&
mkdir "$HOME/.local/share/orbit-tools/pi-metrics" &&
cp -R ./Pi/pi-metrics/. "$HOME/.local/share/orbit-tools/pi-metrics/" &&
cp ./LICENSE "$HOME/.local/share/orbit-tools/pi-metrics/LICENSE" &&
pi install "$HOME/.local/share/orbit-tools/pi-metrics"
```

从仓库根目录运行。目标已存在时会故意失败。最后一步将本地目录注册到个人 Pi 设置，并非 npm 安装。新建会话，或在空闲时执行 `/reload`。不要再用 `-e` 同时加载第二份。

**更新：** 先检查现有安装，将新源码复制到另一个全新目录，再把旧包注册项替换为新路径。不要覆盖运行中会话使用的副本，也不要同时注册两版。旧副本在没有会话使用前应保留。更新是手动操作，不会自动从本分支拉取。若采用其他路径，移除时也应使用实际注册的路径。

## 命令与默认值

| 命令或参数 | 行为 |
|---|---|
| `/metrics` | 当前分支的活动／请求延迟均值、有效吞吐量及请求覆盖率。 |
| `/metrics details` | 在 Pi 原生编辑器中查看／复制所有当前页脚指标和扩展状态，包括隐藏的空闲状态。即使提交，编辑也会被丢弃，不发送任何内容；RPC 改用通知。 |
| `/metrics footer on` | 在 TUI 中启用／重新取得 Metrics 页脚。 |
| `/metrics footer off` | 关闭页脚，继续记录。 |
| `/metrics footer collapse` / `expand` | 选择单行或三行页脚，不停止记录。 |
| `/metrics footer toggle` / `Alt+M` | Metrics 拥有页脚时切换折叠／展开。 |
| `--metrics-no-footer` | 启动时不安装自定义页脚，默认 `false`；仍记录数据。 |

右侧的 **`[▾ Collapse]`／`[▸ Expand]`** 按钮可在支持鼠标的 Pi fullscreen 模式点击（已在 1.3.0 验证）；窄窗口显示 `[▾]`／`[▸]`。regular 模式保留终端原生鼠标选择，请用 `Alt+M` 或命令。如果终端不将 Alt 作为 Meta 发送，请使用命令。点击不会从提示词编辑器夺取键盘焦点。折叠／展开不会抢回已被其他扩展替换的页脚；需要时明确执行 `footer on`。

开关仅保存在内存中。新会话和重载默认**展开**，是否启用按 CLI 参数初始化；同一 runtime 内 off/on 保留所选布局。没有重置／删除记录命令，也没有单独的偏好设置文件。

### 页脚兼容性

Pi **只有一个自定义页脚槽位**。启用 Metrics 可以替换其他扩展的页脚。关闭 Metrics 时，仅在它仍拥有该槽位的情况下恢复 Pi 内置页脚，不恢复先前其他扩展的布局。如果已被其他扩展替换，关闭 Metrics 不会清除那个替代页脚。

其他扩展通过 `ctx.ui.setStatus()` 发布的文字会去除控制序列，不会从那些扩展中删除。默认只隐藏精确匹配的已知空闲键值对：`lsp` → `LSP: idle`，以及 `pi-background-task` → `0 bg tasks`。活跃及未知状态仍可显示，警告／错误文字优先；空闲状态仍可在 `/metrics details` 查看。Metrics 未拥有页脚时，详情会明确标明 Git 分支／扩展状态不可用。

无法组合多个自定义页脚布局。其他扩展应占用页脚时使用 `--metrics-no-footer`。不要为处理页脚冲突重置无关扩展。

## 阅读页脚

展开页脚**最多三行**，折叠后为**一行**。保留已有符号。当前目录采用**加粗的主题强调色**，作为视觉锚点；指标数值加粗，标签及模型／分支等信息较淡，组间间距统一。活跃扩展状态与末行共用空间，不额外增加行。宽终端展开示意：

```text
~/project · ⎇ feature/demo                                                provider/model · high  [▾ Collapse]
◷ TTFT 840ms obs   ↯ EFF TPS 38.4 tok/s · last   ⋯ OBS TPS ≈42.6 tok/s   ↗ IN 12k   ↙ OUT 2.1k
◫ CTX ━╌╌╌╌╌ 24.0% · 48k/200k   ◇ COST $0.012   ◈ CACHE R 8.2k · W 0 · HIT 40%
```

无活跃扩展状态时的折叠示意：

```text
~/project · ⎇ feature/demo                  ◫ CTX 24.0%   provider/model · high  [▸ Expand]
```

较窄终端以 `… +N` 标明省略的次要指标组数量，长值用省略号截断，可选标题信息直接隐藏，不换行。长目录的末尾仍保持可见。`/metrics details` 保留**所有**数值及完整状态文字；显示不全时可用它查看。折叠状态优先显示活跃／警告状态而非模型信息，并独立保留高上下文占用提示（70% 警告／90% 错误色），不会被长模型名称挤掉。极窄终端仍不可避免地截断文字。全部布局按 Unicode 终端列宽计算。

无需 Nerd Font。字体家族和字号由终端而非 Pi 控制；可选带有真实粗体字重的等宽字体，如 **JetBrains Mono** 或 **SF Mono**。本扩展只调整主题颜色、字重和间距，不修改终端配置，也不安装字体。

| 字段 | 含义 |
|---|---|
| 标题行 | 突出的当前目录、按空间显示的 Git 分支、会话名、选定 provider／model 和 thinking level，以及折叠按钮。最近实际响应模型不同时，完整详情始终另行标出。 |
| `TTFT … obs` | 本次活动首次**观测到**内容的时间。跨工具轮次和自动续接循环保持不变，不按每次 API 请求重新开始。 |
| `EFF TPS` | 已报告输出量／从首次观测到 token 至响应完成的时间，按活动内的请求汇总。用于估计解码速度；包含已报告推理 token，但排除每个请求的 TTFT、工具执行及请求间空隙。 |
| `last`／`pending`／`so far` | EFF TPS 保留上次估计，直到新的有效估计产生。当前活动覆盖不足时，保留值标为 `last`；只有尚无估计时才使用 `pending`。活动仍在进行时，已完成且符合条件的请求汇总标为 `so far`，而非最终值。 |
| `OBS TPS ≈` | 仅在实时滚动速率为正时显示：已暴露文本、思考及工具参数字符的近似到达速率。不可用、归零或响应结束时隐藏，不是隐藏推理速率。 |
| `IN`／`OUT` | **整个会话文件**的 Pi 原生输入／输出用量，包括废弃分支。输出已包含标准化后的推理用量。 |
| `CTX` | Pi 当前估计的上下文 token／容量及百分比；未知时用 `?`，包括压缩之后。 |
| `CACHE` | 整个会话的读／写缓存 token。`HIT` 为最近已定稿请求的 `cacheRead / (input + cacheRead + cacheWrite)`。 |
| `COST` | 按 Pi 保存的用量及配置价格累计的美元费用，不是账单或订阅余额。缺少费用不代表免费。 |

不可用的延迟／速率显示 `—`，不伪造零值；但 EFF TPS 有历史估计时会保留并标为 `last`，不活跃的 OBS TPS 则隐藏。用量／费用保留 Pi 的标准化数值，包括其零值默认值。失败、中止及 deferred 响应会标注。恢复的部分活动标为 incomplete，不显示最终有效速率。保存失败时显示警告／状态，并在事件处理边界通过 Pi 扩展错误机制报告，不向 JSON／RPC stdout 写入破坏协议的文字。

## 测量定义

### 可观测 TTFT 与活动边界

一次**活动**从首个 `agent_start` 开始，到 `agent_settled` 结束，包含其中的工具轮次、自动重试、压缩后的续接及队列工作。排队的 steering／follow-up 消息可能属于同一次活动，因此不一定对应一条键入提示词或 Pi 底层的一个 `turn`。

首个非空标准化 `thinking_delta`、`text_delta` 或 `toolcall_delta` 固定活动 TTFT。空 delta、开始标记及传输元数据不计入。首个思考、首个文本及首个工具参数时间分别记录。工具执行后，或同一未结束活动内再次触发 `agent_start` 续接时，不重置该时钟。

每个对话请求**也保留自身的时间信息**：从本扩展 `context_with_system` 处理器运行，到首次观测 delta 及 `message_end`。响应计时在工具执行前冻结；最终用量在 `turn_end` 获取，此时消息变换及工具结果已持久化。活动和请求使用同一单调时钟，保存的时长保留完整数值精度。ISO 墙钟起止时间另行保存，不能替代单调时钟计算时长。

这些是**客户端观测边界**，不是按下 Enter 后的延迟、首个 HTTP 字节时间或服务端首次生成 token 的时间。对应 hook 之前的工作不计入；区间内的认证、后续准备、传输、缓冲、provider 重试及观测开销均计入。若在活动／请求已开始后才接入，缺失的时间保持未知。

### 隐藏思考：能测量什么，不能测量什么

- 仅被 Pi 界面隐藏的思考仍产生标准化事件，可正常观测。
- provider 可能只暴露推理摘要，而非完整内部推理；这些摘要仅属于已观测流。
- 从未流式暴露的推理无法实时计数，也无法由本扩展确定其精确首 token／生成时间。
- Pi 标准化后的 **`usage.output` 包含 `usage.reasoning`**。推理属于子集，不能再次相加。即使没有暴露 delta，也保存最终输出总量，但 EFF TPS 要求观测到首个 token。
- 保留 Pi 提供的标准化推理计数，但缺失或零值不能证明没有思考：部分 Pi adapter 会把未提供的细分默认置零。`reasoningBreakdown` 明确区分 `positive` 和 `zero-or-unreported`。
- 无法将其中专属的**隐藏**推理 token 数和时长从已暴露摘要、prefill、排队等延迟中分离。因此 `hiddenReasoningTokens` 和 `hiddenReasoningMs` 明确为 `null`，不进行猜测。

计量依赖 provider 报告及 Pi／其他扩展的标准化结果。客户端指标无法恢复未报告的用量、未公开的推理文本或精确服务端解码时间。

### 有效 TPS

```text
streamMs = response completion time - first observed token time
request effective TPS = normalized output tokens / (streamMs / 1000)
activity effective TPS = sum(output tokens) / (sum(request streamMs) / 1000)
```

分母从**首次观测到非空思考、文本或工具参数 delta** 开始，到工具执行前的 `message_end` 结束。**每个请求**的全部初始等待（TTFT）都被排除，而非每次活动只排除一次。工具执行、请求间空隙及独立辅助模型工作也不计入。完整 `responseMs` 仍保存用于延迟分析，但不再作为 EFF TPS 的分母。

例如，初始等待 20 秒，随后在 5 秒流式阶段内报告 200 个输出 token，则为 **200 / 5 = 40 tok/s**，不是 200 / 25 = 8。只延长初始等待，不会改变 EFF TPS。

这是**基于客户端观测的解码速度估计**，不是精确的服务端解码速度或单 token 延迟。已报告输出仍包含推理；若 provider 在首次观测到 token 之前生成了隐藏推理，这些 token 仍在分子中，但对应初始时间被排除。例如，在上述 5 秒已观测区间内，用 1,200 个已报告 token（含 1,000 个隐藏推理 token）计算会得到 240 tok/s。因此隐藏推理、缓冲和完成阶段开销可能影响估算；不会推测或补回无法观测的隐藏时长。

请求只有在以 `stop`、`length` 或 `toolUse` 结束、输出用量为有效正数、首 token 至完成的时长已知且为正时才符合条件。推理／输出计数矛盾、缺少用量、错误、中止和 deferred 响应均不符合条件。若单个缓冲块到达后才完成响应，即使没有有意义的滚动 OBS 速率，也可计算 EFF TPS。只有用量而没有已观测 delta 的响应，或零长度流，无法提供新的 EFF TPS，不退回使用完整请求时间。零输出保守地视为不可用，因为 Pi 也用零表示缺失用量。

任何已开始请求尚未完成或不符合条件时，记录中的活动 EFF TPS 都不可用；覆盖计算不会悄悄排除失败请求。页脚会跨工具调用、新内容、续接请求及新活动保留**上次有效估计**，直到新的有效估计将其替换。当前覆盖不足时，`last` 表示这只是显示层保留值，并非当前活动的最终速率。若从未有过估计，EFF TPS 仍显示 `—`。

重载和分支导航仅从当前分支已定稿的请求记录重建保留值，包括后来变为不完整的活动中较早已完成且符合条件的请求前缀。不会将临时响应 checkpoint 当作已定稿历史；新会话不携带保留值。临时 `so far` 估计仍可能因最终消息变换而修正或撤回；只有有效的权威定稿估计才会替换保留值。该显示行为不改变保存的测量、有效性判定或计算公式。

`/metrics` 另外报告被覆盖请求的总输出量／已观测流总时长（即按流时长加权的速率），并明确给出**已覆盖／已记录**数量，不使用各请求速率的简单平均。历史或辅助原生用量不混入分子。Provider `durationMs` 另行保存，不替代该公式的分母。

### 近似已观测流 TPS

已观测文本、思考及工具参数的 **Unicode code point 数／4**（包括空白），除以最长为滚动 **2 秒**的已观测时间。窗口在请求开始处截断，而非在首个到达块处截断，避免夸大启动阶段速率。计数放入 **100 ms 桶**，边界桶会产生近似误差。至少需要两个非空 delta，且距离首个 delta 已过 250 ms。即使模型仍在隐藏推理，没有已暴露输出到达时，该速率也可能降为零。在获得正值估计前，页脚隐藏 OBS TPS；速率归零或响应结束时再次隐藏；已暴露输出恢复且滚动速率为正时重新显示。静默期间仍继续采样，零值样本仍保存在会话记录中。

采样／重绘间隔为 **250 ms**，受事件循环延迟影响。这不是真实 tokenization；语言、代码、emoji、JSON、摘要及批量到达都可能显著影响估算。`≈` 和独立的 `OBS` 标签是有意保留的，不据此外推隐藏 token 速率。

## 会话记录与隐私

所有数据以 Pi **custom entry** 保存，不进入模型上下文。默认位置为 `~/.pi/agent/sessions/` 或你配置的会话目录；`/session` 可定位当前文件。不创建额外数据库、指标文件、网络端点或遥测上传。使用 `--no-session` 或内存 SDK 会话时，数据仅留在内存中。

Schema 2 使用三种 entry：

| `customType` | 保存内容 |
|---|---|
| `orbit.pi-metrics.v2` | 权威定稿的请求，以 `messageEntryId`、`requestId`、`runId` 和请求序号关联。 |
| `orbit.pi-metrics.run.v2` | 活动开始／进度／最终汇总，`state` 区分 `running`、`settled`、`interrupted`。 |
| `orbit.pi-metrics.trace.v2` | `request_start`、`first_observation`、`samples`、临时 `response_checkpoint`、`request_interrupted` 及 `tool_start`／`tool_end` 事件。 |

新的请求／活动记录用 `throughputBasis: "reported_output_tokens/observed_stream_elapsed_seconds"` 标识 EFF TPS 公式。活动的 `coveredStreamMs` 是作为分母的流时长之和。`measuredRequestMs` 和 `coveredRequestMs` 仍保留完整请求时长用于分析，不用于吞吐量计算。采用完整请求时间口径的旧 schema 2 记录仍可读取。

记录保留所有可获得的数值测量：

- 活动／请求的可观测 TTFT、首文本／思考／工具参数、完整响应时间、已观测流区间、ISO 时间戳、计时／吞吐量定义及速率不可用原因。
- 请求／实际响应模型、provider／API、停止原因、provider 时长、开始时的 thinking level、白名单中的最终 Pi 用量／费用、标准化推理细分及明确未知的隐藏思考字段。
- 分类已观测字符数、delta 数、估算值及采样的时间戳／速率／累计字符数，包括静默等待期间的采样。
- 请求起止上下文快照、整个会话用量／费用、请求覆盖率及加权活动吞吐量。
- 每个工具的标识、名称、父 ID、请求 ID、起止偏移、时长及错误／完成状态。**并行／嵌套工具的墙钟时长按区间并集计算**，而非直接相加。Provider 重复使用的工具 ID 按请求区分。

**不降采样、不设历史上限：** 保留每一个实际产生的采样点。通常按 **128** 个一批（约 32 秒）追加，响应结束或有序中断时再刷新。`chunkIndex`、`firstSampleIndex`、`sampleCount`、`sampleChunks` 和 `samplesComplete` 使重建可以核验。按 `requestId` 查找匹配的 `samples` trace entry，以 `chunkIndex` 排序后连接，再追加定稿请求中的内联 `samples` 后备数据；不要重复连接临时 checkpoint 中的副本。实际采样时间戳会暴露定时器延迟／错过的触发机会；这不是逐 token 或每个 delta 的轨迹。

首次观测 checkpoint 在响应完成前保存精确的已观测延迟。响应 checkpoint 在工具完成前保留冻结的计时，但属于**临时结果**：`turn_end` 变换后的最终请求 entry 替代其用量。活动进度采用紧凑快照；`listsComplete: false` 表示省略完整 ID／工具列表，并非实际没有这些项。计数仍然可用，各工具的 trace entry 单独保存，活动结束／中断汇总则包含完整列表，避免反复复制不断增长的列表。

完整保留会使会话文件及 Pi 的内存历史逐渐增长。崩溃可能丢失当前未刷新的采样批次、最终用量或最终活动汇总；已有 checkpoint 仍可用，但不能补造缺失数据。中断或缺失边界会标为部分记录。存储失败会停止周期采样，避免未保存的缓冲无限增长，并标记捕获不完整。SDK runtime 被释放后无法再保存最终汇总；SDK 调用者应先 `await session.abort()`，再 `session.dispose()`。Pi 1.1 自身也可能在直接中途释放时报告缺少 assistant 条目的边界错误。

指标中不重复保存提示词、回复／思考文本、工具参数／结果、凭据或 provider 原始载荷。Pi 原生转录仍保留正常的对话数据。模型 ID、工具名、时间戳、token 和费用可能敏感，分享前应检查会话。“完整”指全部已捕获测量和 provider 提供的标准化用量，**不包括无法获得的模型内部推理**。

### 历史、分支与 schema 1

最近性能及汇总跟随当前分支；token／费用按 Pi 的整个会话口径累计，包括废弃分支、压缩、分支摘要、缓存保温及已报告的嵌套工具用量。这些辅助工作不获得对话请求计时，也不混入 EFF TPS。

现有 schema 1 和 schema 2 entry 原样保留。读取时使用保存的 **`streamMs`** 重算请求速率，不使用旧的缓存 `outputTps` 或完整 `responseMs`。旧 schema 2 活动速率从关联请求的流时长重建；若请求缺失或不符合条件，活动速率保持不可用，不沿用完整请求时间口径的旧速率。无法重建 schema 1 活动分组／TTFT，或被旧版降采样丢弃的点。不为安装前的请求回填时间。恢复／导航不会重复创建请求记录；选到 assistant 条目但不包含其后的指标 entry 时，不包含该定稿测量。

## 开发与测试

在仓库根目录运行：

```sh
npm --prefix Pi/pi-metrics test
npm --prefix Pi/pi-metrics run typecheck
npm --prefix Pi/pi-metrics run test:cli
```

测试使用合成时钟、隔离的本地 HTTP provider、真实 Pi SDK 及已安装包声明的 `bin.pi` 可执行文件。终端检查使用独立的 tmux server，不加载用户配置，并使用临时 HOME／agent／workspace／session 目录、环境变量白名单及离线模式。不使用付费模型、个人提示词或个人配置。配置隔离不是操作系统沙箱。

覆盖跨工具／内容／新活动保留 EFF TPS、新估计替换、按分支恢复且不改变覆盖判定、静默窗口内 OBS TPS 隐藏及恢复、不受 TTFT 影响的 EFF TPS、缺失／零长度流、历史完整请求速率转换、隐藏推理计算、UI 隐藏思考、跨工具／续接保持活动 TTFT、并行／嵌套工具、无损分块、临时／最终用量、旧版历史、错误、中止、SDK 释放和会话恢复。页脚回归还覆盖三行／单行高度上限、Unicode 与长路径、已知空闲过滤且不改变其他扩展状态、警告优先级、高上下文提示、折叠的所有权／释放及详情隔离。真实 CLI 检查覆盖稳定副本安装／移除、JSON、fullscreen／dark 与 regular／light 终端、鼠标折叠／展开、regular 模式键盘切换、原生详情取消／提交且不发送编辑内容、缩放、页脚共存／开关、禁用参数、嵌套源码重载及正常退出。

Pi 不可用时，宿主测试明确跳过。终端测试还需要 **macOS／Linux 上的 tmux**。应报告跳过，不能宣称完整通过。SDK 查找支持托管安装、npm 嵌套依赖及 pnpm 风格的 SDK／依赖符号链接。这些布局使用合成文件系统 fixture 验证，不代表分别测试了不同安装发行形式。

类型检查需要宿主 SDK 和现有 TypeScript 编译器；缺少时会失败，不会静默跳过。可选路径覆盖：

```sh
PI_SDK_PATH="/absolute/path/to/@earendil-works/pi-coding-agent/dist/index.js" \
PI_TSC_PATH="/absolute/path/to/typescript/lib/tsc.js" \
npm --prefix Pi/pi-metrics run typecheck
```

`PI_SDK_PATH` 指向文件而非目录；`PI_TSC_PATH` 指向编译器 JavaScript 入口，而非 shell wrapper。运行时不需要这两个设置。类型检查不生成构建产物。

**本机验证：** Unreleased 页脚 UI 改动在 macOS、Pi 1.3.0、Node.js 26.12.0 下通过 **69 项测试，无跳过**，严格 TypeScript 检查通过，包含隔离 tmux 的鼠标／键盘／详情检查。0.0.4 在 Pi 1.2.0、Node.js 26.8.2、tmux 3.7c 下通过 62 项测试，无跳过，严格 TypeScript 检查通过。0.0.3 及以前的版本在 Pi 1.1.0 上验证。

**验证边界：** 本机检查不是 CI 或真实 provider benchmark。桌面字体／配色、任意第三方页脚组合及其他宿主版本／平台仍需单独验收。Fixture 验证的是计算和生命周期行为，不是 provider 报告的准确性或服务端解码速度。

## 卸载

对于示例安装：

```sh
pi remove "$HOME/.local/share/orbit-tools/pi-metrics"
```

若路径不同，使用实际注册路径，再在空闲时重载或重启 Pi。单次加载则退出后不再传入 `-e`。移除只取消注册，不删除工具副本目录；确认没有会话使用后才能删除。**会话历史及指标保留**：卸载不改写会话、不清除用量／费用。删除会话是需要单独明确执行的操作。

## 许可证

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。稳定副本安装示例会将许可证一并复制。
