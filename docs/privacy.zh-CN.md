# Orbit in Obsidian 中的隐私与数据

[English](privacy.md) | 简体中文

Orbit in Obsidian 在本地优先保存你的笔记和记录。笔记始终是仓库里的普通 Markdown 文件；Orbit 自身的结构化记录保存在仓库内 `Orbit-Ob/log/` 下的只追加事件日志中。哪些数据会离开这台设备，取决于你选择的同步方式、你同意使用的模型服务商、构建包是否包含可选的使用数据上报模块，以及你明确连接了哪些外部程序。

本页描述 2026-12-30 在 `next` 分支代码中实现的实际行为。当产品决策与当前实现不一致时，两者都会如实写明。

## 数据存放位置

| 数据 | 存放位置 | 如何流动 |
| --- | --- | --- |
| 笔记、附件与笔记正文 | 仓库中的普通 Markdown 文件和附件 | 由你选择的仓库传输方式携带：不同步、Obsidian Sync 或 Git。 |
| 共享结构化记录（任务、评论、决策、审阅、设置） | 仓库内 `Orbit-Ob/log/` 下的只追加事件日志；可读的派生页面 `Orbit-Ob/Tasks.md` 与 `Orbit-Ob/README.md` | 权威数据是事件日志而非可读任务页。需要同步的记录随仓库传输载体流动。 |
| 个人空间中的私密文件与私密记录 | 通过 `PrivateFolder` 写入私有存储路径（需要随载体携带时为仓库磁盘上的 `Orbit-Ob/private/`，否则为本机存储） | `PrivateFolder` 报告的可达范围为 `this-device` 或 `my-devices`。只有当载体支持且私有备份纳入设置允许时，个人仓库的私密内容才会传到你的其他设备。 |
| 共享或团队空间中的私密内容 | 当载体为共享同步或 Obsidian Sync 时，Orbit 把私密路径写入这台设备上的本地 IndexedDB 数据库 `orbit:profile`，并显示一次提示：“这个仓库由团队共享。私密内容仅保存在这台设备上。” | 在这条路径上不写入共享仓库记录或 Git，只留在本机，不发送给其他成员。 |
| 设备身份、已确认设备密钥与本机草稿 | 仓库文件之外的 IndexedDB 数据库 `orbit:profile`（对象存储 `local`，键按仓库配置镜像前缀区分） | 绑定在本台设备上。仓库同步和 Git 拉取不会删掉它，但清除 Obsidian 应用存储或换用全新配置档案会删掉它。 |
| API 密钥与已保存密钥 | 通过 `src/platform/services/secrets.ts` 中的 `createObsidianSecrets` 使用 Obsidian 密钥存储（`app.secretStorage`） | 密钥 ID 是由 SHA-256 推导、以 `orbit-` 开头的名称。Orbit 不把密钥写进仓库文件或 Orbit 同步记录。 |
| `@Pi` 和 AlphainO 使用的 Pi 订阅配置档案 | 电脑上仓库之外的独立 Pi 配置目录 | 由每个档案自己的 Pi 登录文件管理；Orbit 用该档案启动 Pi，令牌留在 Pi 那里。 |
| 模型账号元数据、同意记录、服务器与用量 | 设备作用域集合（`auth.accounts` 中的账号为设备作用域，另有 `model.payers`、`model.consents`、`model.servers` 和 `model.exchanges`） | 声明为 `place: "device"`；元数据留在本机，且归在这台设备上创建它的本人所有。密钥值始终留在密钥存储中。 |

关于这些存放位置的几点重要限制：

- IndexedDB 不是备份。由于设备身份、设备信任名单以及共享仓库中的私密记录存放在 IndexedDB（`orbit:profile`）而不是仓库文件夹里，把仓库文件夹复制或 Git 克隆到另一台电脑并不会带上它们。清除 Obsidian 的 IndexedDB 或站点数据、使用磁盘清理工具，或换到新的操作系统用户配置，都可能把它们抹掉。本地存储被清除后，重新选择你原来的名字只会把过去工作的署名重新关联到你，无法恢复私密记录、密钥或本地草稿。
- 密钥存储的作用域。`app.secretStorage` 属于 Obsidian，而非 Orbit 独占。正如 `src/modules/forge/connection/page.ts` 中 GitHub 连接弹窗所说明的，保存在这里的密钥可能被同一仓库中的其他插件读取。当密钥存储不可用，或在你选择了“仅本次会话”密钥选项时，会话密钥只留在内存中，Orbit 卸载后即消失。在 Orbit 中删除密钥只会删除这台设备密钥存储中的副本，不会删除服务商网站上的密钥；若怀疑密钥泄露，也请前往服务商网站吊销或删除。
- 不要手工修改记录文件。Orbit 运行期间不要编辑、重命名或删除 `Orbit-Ob/` 下的文件。导入时，旧版 `Orbit/` 中被识别的记录只会复制一次到 `Orbit-Ob/`，原文件保留作备份；`Orbit/` 中无关的文件不会被移动。

## 团队 Git 排除与共享边界

团队空间在电脑上使用 Git 同步。在 Git 团队中写入私密记录之前，Orbit 同时执行文件跳过规则和严格的 Git 历史证明检查。

Git 同步与私有整理跳过的文件夹。任意层级下名为 `private`（不区分大小写）、`私有` 或 `私人` 的文件夹，以及 `Orbit-Ob/private/` 和旧版 `Orbit/private/`，都按私密目录处理。Git 同步时还会跳过以点开头的隐藏文件与隐藏文件夹、被 Git 忽略的文件、大于 50 MB 的文件，以及经 Git LFS 或 Git 过滤器转换的文件。文件夹末尾多出的空格或点号不会让它变成公开目录。跳过规则和 Git 排除都不会删除此前已经推送到远程的副本。

Git 团队中写入私密内容前的严格证明。在没有共享同步的 Git 团队中，`PrivateFolder` 写入私密数据前会调用 `src/platform/desktop/git/private.ts` 中的 `provePrivateFolder` 检查两个私有目录，只有以下全部成立才返回 `excluded`：

1. 带 `--no-index` 的 `git check-ignore` 命中每个私有目录，且对应的忽略模式明确指向 `private` 或该私有目录路径（宽泛通配规则不算通过）；
2. `git ls-files --cached` 显示两个私有目录均未被 Git 跟踪；
3. 仓库不是浅克隆（`--is-shallow-repository` 返回 `false`）；
4. `git rev-list --all --reflog --full-history` 找不到任何涉及这两个私有目录的提交或引用日志记录。

如果只是缺少忽略规则，且索引和历史中都没有这两个目录的任何内容，Orbit 会自动补上规则：在这台电脑的 Git 目录里，向 `info/exclude` 写入一个标记区块；Git 不会提交或共享这个文件。随后重新执行同一套检查。如果仍有任何一项检查失败或结果未知，该 Git 团队中的私密内容写入就会被拒绝，并提示未写入任何私密内容。请保留完整克隆，不要破坏 Orbit 管理的忽略规则。

托管的 `.gitignore` 区块。设置 Git 实时备份或共享 Obsidian 文件备份时，Orbit 会在 `.gitignore` 中写入从 `# BEGIN Orbit Sync: shared Obsidian files` 到 `# END Orbit Sync` 的标记区块（写入前先通过保护模块备份原文件）。该区块忽略私有目录和 `.obsidian/` 的大部分内容，只放行明确列出的共享 Obsidian 配置文件、已启用插件的构建文件、当前主题和已启用的 CSS 片段。不要把整个 `Orbit-Ob/` 加入忽略规则：共享记录需要 `Orbit-Ob/log/` 正常同步；若 `Orbit-Ob` 被 Git 忽略，预检会阻止切换。

自动整理 Git 忽略文件。在电脑上通过 Git 同步的团队中，设备设置 `guard.private-sort`（**整理 Git 忽略文件**）默认启用。在 Git 同步周期里，Orbit 会把散落的 Git 忽略文件按原有相对路径移动进私有目录（默认 `Orbit-Ob/private`，或同时被 Git 忽略的配置项 `guard.private-folder`）。把共享文件移入私有或 Git 忽略目录会移除它的共享副本但保留本地源文件；它不会删除此前已推送到远程服务器的副本。

私密写入隔离与保留版本。

- 私密文件读写经过 `privateFiles`：对于回复可能被共享的 Agent 运行，以及非记录所有者本人，都会拒绝读写。同一笔事务同时包含私密和共享修改时，会返回错误码 `private` 并提示分开保存。
- 私密文件名与本地整理结果受调用方的私密读取范围约束：没有该范围的外部调用方无法枚举私密文件名。
- 在替换文件或合并传入修改之前，Orbit 会把先前版本保留在本机 IndexedDB（`private/versions/`）中 30 天，上限为 512 MiB 或 20,000 个版本（见 `src/platform/host/versions.ts`）。保留版本永不同步。如果新副本会超出这些上限，Orbit 会以 `full` 拒绝写入（“没有足够空间再保留一份 30 天的副本，这个文件尚未替换。”），而不是在没有本地备份的情况下覆盖文件。在这条路径上，Orbit 不会自动淘汰较新的快照来腾出空间。
- 删除或归档记录只是在当前视图中隐藏它，不会从只追加日志、本地保留版本或 Git 历史中抹去早先的文字。在把已有仓库接入团队前，Orbit 会提醒：任何能拿到你仓库或其 Git 历史副本的人，都能看到文件夹或历史中已有的私有目录副本。

成员与设备管理能撤销什么、不能撤销什么。在 Orbit 中确认或移除设备控制的是信任与 Agent 请求权限，不是文件系统访问权。在 Orbit 中移除某个成员或设备后，该设备在移除同步后不能再向你的 Agent 发请求，但那台机器上已经存在的仓库副本仍保留在它手上。要阻止后续同步和读取，还必须同时在 GitHub 上撤销其仓库权限，或在 Obsidian Sync 账户中移除其设备访问，必要时轮换共享密钥。同样，已共享到团队的文字即使后来在视图中删除，仍可能留在 Git 历史里。

## AlphainO、模型服务商与披露确认门

在 AlphainO 向模型服务商发送文本之前，Orbit 要求有一条绑定到确切去向、账号、模型和价格的人工同意记录。

披露说明。打开 **内容发给谁**（弹窗 `model.terms`，或在“Agent”页点击 **查看并决定**），可以看到服务商、模型、目标地址、付费账号、每百万 Token 的价格（或标明价格未知）以及你设置的限额。说明中还会写明相关的转发路由或套餐额度；对于 Google，还会注明由于 Orbit 无法判断密钥所属套餐层级，免费层级下 Google 可能会用收到的内容改进其产品。

仅限本人授予、严格匹配与随时撤回。

- 授予同意会调用 `model.create-consent`，该操作声明为 `agent: "never"`。Agent 不能替你点击同意，不能替你选择由哪个账号付费，也不能把订阅登录码粘贴进 API 密钥输入框。
- 输入参数带有你读过的说明文本的编号 `notice`。如果读完说明后去向、账号、密钥、模型或价格发生变化，`model.create-consent` 会以 `changed` 拒绝，要求重新阅读，并显示你上次读到的内容。
- 同意记录存放在 `model.consents` 中，声明为 `place: "device"`，并由 `src/shared/model/profiles.ts` 中的 `belongsTo` 匹配到这台设备和本人（或归属于你的已关联设备身份）。同意按用途类型（`work`，例如回答问题或搜索）以及具体账号、模型分别记录。
- 你本人或 Agent 都可以通过 `model.delete-consent`（**不再发送**）撤回某个用途或某个账号全部用途的同意。撤回会立即停止新请求；`src/platform/services/access.ts` 中的实时监听器在同意记录变化或被删除时，也会中止或关闭正在进行中的网络请求。

允许发到网络上的内容。

- 检查模型服务器（`model.check-server`）只允许向服务器的 `/models` 路径发出不带请求体的 `GET` 请求。它只列出可选模型，不发送笔记文字，也不授予发送提示词的权限。
- 实际模型请求必须同时通过同意检查和 `model.reserve-request`；`src/platform/services/access.ts` 中的 `DeviceAccess` 只允许通过 Orbit 的模型工作线程路由向已同意服务器的源地址发送请求，且只放行许可的请求头。`src/shared/model/routes.ts` 中的每条内置服务商路由在请求离开前都会用 `route.read`（经 `outgoing` 调用）解析并校验请求体：
  - 在带存储字段的 OpenAI 兼容 Responses 与聊天接口中，请求必须令 `store` 为 false，使用约定流式格式，并且只包含允许的消息、工具和推理字段。
  - 内联图片只接受 `data:` 地址或 base64 图像数据。外部图片网址、`file_id`、`file_url` 和远程文档引用都会被路由校验器拒绝（返回 `null`），Orbit 因而不会发送它们。
  - 如果所选模型无法通过 `route.cut` 改写请求体来落实你的 **单次回答 Token 上限**（`model.longest-answer`，默认 16,000 个 Token；设为 `0` 则交由模型决定），请求不会发出。

费用上限与用量记录。请求发出前，`model.reserve-request` 会按公开价格预留其最高估算费用。设备设置 `model.month-limit` 默认每月估算 20 美元（`0` 表示不限制）。可能把本月估算费用推过上限的请求会在发送前以 `month-limit` 拒绝。发送后被中断或缺少完整用量计数的请求会按最高估算保留。发往你自己模型服务器的请求不受此上限拦截。价格未知的服务不会计入美元总额，也不会瞎猜价格。这些数字是本机估算，不是服务商账单；可通过 `model.list-usage` 查看。

账号与订阅方式。AlphainO 的直接账号（`auth.accounts`）只接受 `api-key` 方式。密钥通过请求服务商模型列表来检查（在移动端 Anthropic 会自动加上浏览器直连请求头）。内置直接路由覆盖 Anthropic、Google、OpenAI、DeepSeek、Moonshot AI（月之暗面）、MiniMax、xAI、OpenRouter、Groq、Mistral，以及自建的 OpenAI 兼容模型服务。在电脑上还可以接入外部 Pi（已用 Pi 1.12 测试），由它登录 ChatGPT（Codex）、GitHub Copilot 或 Google AI Ultra 订阅。`@Pi` 通过它回答；选用它的模型后，AlphainO 也用它回答你本人在这台电脑上的提问。这些配置档案位于仓库之外，登录信息留在 Pi 那里，Pi 未登录时也不会自动改扣 API 密钥。

搜索向量与排序模型。电脑上的本地语义搜索只有在审阅 Apache 2.0 许可证和文件大小并接受下载后才会下载 EmbeddingGemma 2；下载前会预留额外的 512 MiB 可用磁盘空间，并拒绝把缓存放进仓库内部或符号链接指向的位置。电脑上没有 llama.cpp 时，Orbit 会随模型一起下载官方构建 llama.cpp b13805（MIT），校验 SHA-256 并保存在仓库外；这个构建不会自行更新，没有对应系统构建时本机模型无法运行。语义搜索和排序模型也可以改用 Google API 账号或你自己的模型服务器；每项用途单独征求同意，更换模型或付费账号会撤回待生效的许可。在手机和平板电脑上，Orbit 搜索文字、名称和拼音，而不加载向量模型。

MCP、命令行与 Agent 工具。外部 Agent 拿不到数据库的直接访问权。在 AlphainO 内部和通过 MCP 调用时，Orbit 只暴露三个工具（`help`、`read` 和 `change`），它们统一路由到已声明的操作，执行相同的权限级别（`agent: "may"`、`agent: "asks"`、`agent: "never"`）、版本检查（`expect`）、幂等键以及 Orbit 窗口中的方案审批。详见下方的[外部程序访问](#外部程序访问)。

## 外部程序访问

在电脑上，你可以在 **Agent** → **其他程序**（设置区块 `tool.programs`，连接弹窗 `tool.connect`）下，通过 MCP 或命令行接入 Claude Code、Codex、Pi 等外部程序：

- 每个接入的程序在 `tool.accesses` 中拥有自己具名的访问记录和独立密钥。本地 HTTP 监听只绑定在 `127.0.0.1`，只响应 `/mcp` 上的 `POST` 请求；凡带有浏览器 `Origin` 请求头或无法识别的 `Host` 请求头一律返回 403，请求体超过 1 MiB 则返回 413。
- 令牌通过存储的哈希值以常量时间比较校验（见 `src/modules/tool/outside/index.ts`）。断开或删除该访问记录即吊销对应密钥。按运行启动的程序也可以拿到临时的会话 URL 和密钥，运行结束后即失效。
- 外部调用统一进入 `outside`，并标记来源为 `program`、`command-line` 或 `link`。对于要求先确认的操作，聊天里的同意不算数：Orbit 会弹出方案确认窗口，而网页链接永远不会被当作本人批准。
- 手机和平板电脑不提供 MCP 入口。桌面端命令行入口 `obsidian orbit:request request=<ticket>` 接收不超过 1 MiB 的暂存 JSON 请求票据，核对目标仓库路径，运行已声明的操作，并以原子方式写出回复文件。

## 使用数据

Orbit 的使用数据功能是一个可选的构建期模块，默认不发送：你自己打开以后才会发送。

哪些构建包含上报模块。只有在 `ORBIT_USAGE` 为 true 时，遥测模块才会被链接进插件（见 `src/main.ts` 与 `src/modules/usage.ts`）。不带参数运行 `npm run build` 时，`Obsidian/orbit/scripts/build.ts` 默认关闭使用数据上报，`Obsidian/orbit/scripts/distribution.ts` 中的 `checkDistribution` 会验证生成的社区包中不含：

- 来自 `src/modules/telemetry/` 的任何文件；
- 任何 `telemetry.send` 或 `telemetry.sent` 字符串，或 `modules/telemetry` 路径字符串；
- 接收服务器地址、`/v1/days` 路由字符串或任何遥测上传网址。

`draft-release.yml` 和 `next-package.yml` 都调用不带 `--usage` 的 `npm run build`，因此这两个工作流产出的包完全不含使用数据上报模块、对应开关，也不含打包进包的遥测指南章节。传入 `--usage`（只允许与 `--distribution=direct` 一起使用）才会产出一个包含上报模块和设置项的直接构建包。`npm run check:public` 会执行这项分发检查，并已于 2026-12-30 在主干提交 `16bc2020376` 上通过。

带 `--usage` 的直接构建包中的行为。设置 `telemetry.send`（id 为 `telemetry.send`，标签为 **发送使用数据**）的默认值是 false（`src/contracts/telemetry.ts` 中 `normal: false`）。只有同时满足以下条件，发送器才开始统计或发送：

1. 首页窗口在这台设备上记录了该设置已经向用户说明过（`config.start` 的 `told` 包含 `telemetry.send`）；
2. 该开关已启用且未被策略锁定；
3. 生效值的来源是本人或这台设备（`choice.from` 为 `"person"` 或 `"device"`），而非远程脚本或未经确认的修改；
4. 环境检测与网络服务检查都判断设备当前联网。

关闭 **发送使用数据** 会立即生效：中止正在进行的请求、停止统计新操作、清除日志中未发送的计数、在再次投递前先保存清理后的状态，并删除未发送的积压行。Agent 要修改该开关必须先征求本人同意（设置声明为 `agent: "asks"`）。

当前源码中的接收地址与传输方式。在此提交上，`Obsidian/orbit/scripts/build.ts` 中的常量 `receiver` 是 `http://127.0.0.1:8411`。发送器向该地址加上 `route`（即 `/v1/days`）发送 `POST` 请求，内容类型为 `text/plain;charset=UTF-8`。由于目标是回环地址，用未修改的源码编译出的包只能发给同一台电脑上监听 8411 端口的进程；它无法上传到 Mac mini 或远程域名。以后如果改用公网接收地址，必须使用 HTTPS，否则内容会以明文传输。

单条每日消息的确切字段。每条消息对应一台设备上一个版本的一个 UTC 日期，每次发送前都会用 `src/shared/usage.ts` 中的 `check` 校验（服务端也用同一结构校验）：

| 字段 | 类型与含义 |
| --- | --- |
| `v` | 结构版本号 `1`。 |
| `id` | 每条消息新生成的 128 位随机值；不关联不同消息或日期之间的身份。 |
| `day` | 被统计日期的 UTC 日历日。 |
| `version` | Orbit 构建版本号字符串。 |
| `app` | 去掉最后一位数字段后的 Obsidian 版本号。 |
| `system` | `mac`、`windows`、`linux`、`ios`、`android` 或 `other` 之一。 |
| `workspace` | 空间类型：`solo` 或 `team`。 |
| `carrier` | 宿主报告的仓库载体：`none`、`git` 或 `obsidian-sync`。 |
| `notes` | 笔记数量的粗粒度档位 `0` 到 `4`，分界值为 0、100、1,000、10,000 和 100,000（取自宿主索引计数，从不扫描笔记正文）。 |
| `first` | 三个布尔值（`day`、`week`、`month`），标记这是否为本设备在该 UTC 日、从周一开始的一周或该自然月内首次被统计的消息。 |
| `uses` | 按已声明操作 ID 和调用者（`person`、`agent` 或 `itself`）分组：四个耗时分桶（低于 0.1 秒、低于 1 秒、低于 10 秒、10 秒及以上）各自的次数档位、最多 4 个最高频拒绝码（只有错误码，不含拒绝说明文字），以及本月首次出现标记。 |
| `errors` | 每天最多 20 条非预期错误记录（普通业务拒绝不计为错误）。每条记录用 `in` 标明已注册操作名、模块名或 `orbit`，用 `kind` 标明 12 种固定 JavaScript 错误类名之一（不含错误消息正文），用 `at` 列出最多 8 个只取自 `plugin:orbit` 打包帧的 `line:column` 位置（不含函数名和源文件路径），用 `times` 给出次数档位，用 `fresh` 给出是否首次出现。 |

次数档位取自下界 0、1、2、6、21 和 101，因此超过阈值后的精确调用次数以区间档位上报（配合受限的 `fresh` 首次出现标记和耗时分桶）。序列化后的消息必须先通过结构与大小校验且不超过 65,536 字节，才会发起任何网络请求。

发送时间、重试、保留期限与查看方式。

- 发送发生在 UTC 一天结束之后，外加最多 1 小时的随机抖动，且只在联网并开启时进行。临时失败后的重试间隔依次为 1、4、16、24 小时。遇到重定向响应时不会跟随跳转到别的地址。
- 本机对排队中的某一天最多重试保留 14 天。HTTP `204` 记为已发送；`400` 或 `413` 在本地记为被拒收；`410` 表示该版本已被服务端终止支持，设备会停止发送该构建版本直到更新。其他状态码（如 `429` 或 `503`）留待稍后重试。
- 本地每日记录（已发送、等待发送、可能已送达、被拒收）在结清后在设备上保留 30 天，日志列表总数上限为 90 天。
- 若要查看确切载荷，请在包含遥测模块的构建包中打开 Orbit 设置里的 **维护**，使用 **看看发送过什么**（设置区块 `telemetry.sent`，弹窗 `telemetry.messages`）。它会列出每天的状态和逐字一致的消息正文，包括最近 30 天内已结清的消息、待发送内容和今天的计数。操作 `telemetry.list-messages` 返回相同的 `body` 字符串，Agent 也可在完全不联网的情况下调用它。仅仅查看内容不会触发发送。

## 相关页面

- [SUPPORT.md](../SUPPORT.zh-CN.md)：平台状态与诊断报告导出（操作 `system.copy-report`）。
- [故障排查](troubleshooting.zh-CN.md) 与 [常见问题](faq.zh-CN.md)。
- [模型与账号指南](guide/models.zh-CN.md) 与 [让电脑保持同步](guide/devices.zh-CN.md)。
