# GitHub (`forge`)

[English](forge.md) | 简体中文 | [参考索引](README.zh-CN.md)

查看项目的议题和拉取请求，把它们和任务关联起来，并把笔记发布到 GitHub。

| 属性 | 值 |
| --- | --- |
| 模块 | `forge` |
| 依赖 | [`auth`](auth.zh-CN.md)、[`document`](document.zh-CN.md)、[`identity`](identity.zh-CN.md)、[`project`](project.zh-CN.md)、[`task`](task.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 34 全平台，4 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `forge.open` | 打开 GitHub | — | `forge.open` | — |
| `forge.open-connect` | 打开 GitHub 连接窗口 | — | `forge.open-connect` | — |
| `forge.publish-note` | 把这篇笔记发布到 GitHub | — | `forge.open-publish` | 打开笔记时 |

## 设置

### GitHub API 地址 (`forge.api-address`)

这台设备默认连接 https://api.github.com，仅在使用 GitHub Enterprise 或自建服务时才需修改地址。

| 属性 | 值 |
| --- | --- |
| 默认值 | `"https://api.github.com"` |
| 类型与范围 | `string (<= 200)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `"https://api.github.com"` | 这台设备连接的 GitHub 在 https://api.github.com。 |

### GitHub 连接方式 (`forge.auth-source`)

在这台电脑上选择登录 GitHub 的方式：自动识别、系统钥匙串中的访问令牌、GitHub 命令行工具（gh）或 Git 钥匙串。

| 属性 | 值 |
| --- | --- |
| 默认值 | `auto` (自动识别) |
| 类型与范围 | `auto` (自动识别)、`token` (保存的访问令牌)、`gh` (GitHub 命令行 (gh))、`git` (Git 钥匙串) |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `auto` (自动识别) | 这台设备自动选择连接 GitHub 的方式。 |
| `token` (保存的访问令牌) | 这台设备用保存的访问令牌连接 GitHub。 |
| `gh` (GitHub 命令行 (gh)) | 这台设备用 GitHub 命令行工具连接 GitHub。 |
| `git` (Git 钥匙串) | 这台设备用 Git 保存的登录信息连接 GitHub。 |

### 拉取请求动态通知 (`forge.pull-news`)

当你的 GitHub 拉取请求被合并、通过审阅、被要求修改或检查失败时发送通知。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 我的拉取请求有结果时，通知我。 |
| `false` | 我的拉取请求有结果时，不通知我。 |

### 自动检查 GitHub (`forge.watch-by-itself`)

使用 Orbit 期间，这台设备最多每 5 分钟检查一次 GitHub 审阅请求和拉取请求动态；关闭后只在打开 GitHub 页面或收件箱时检查。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备自动检查 GitHub 动态。 |
| `false` | 这台设备仅在打开 GitHub 页面或收件箱时检查动态。 |

## 操作

### 核对 GitHub 用户名 (`forge.account-match`)

核对已连接的 GitHub 账号与预期用户名是否一致，并报告是否已确认使用其他账号或仍有待确认账号。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `auth.github-match` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `expected` | `string (<= 100) \| null` | 是 | — |
| `connected` | `string (<= 100) \| null` | 是 | — |
| `pending` | `string (<= 100) \| null` | 是 | — |
| `matched` | `boolean` | 是 | — |
| `alternate` | `boolean` | 是 | — |

### 自动连接 GitHub (`forge.auto-connect`)

使用已保存的令牌；使用本机登录工具须本人点按确认。主动断开或等待身份核验时不自动连接。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets`、`processes` |
| 所属功能 | `auth.github-auto` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `connected` | `boolean` | 是 | — |
| `login` | `string (<= 100)` | 否 | — |
| `problem` | `enum (10)` | 否 | — |
| `waitingIdentity` | `boolean` | 是 | — |

### 更换 GitHub 连接 (`forge.change-account`)

立即停用旧连接。新令牌只能在窗口里填写。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `forge.account-pinned` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `old` | `boolean` | 否 | — |
| `discover` | `integer (>= 1)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `revision` | `integer (>= 1)` | 是 | — |

### 查看笔记会怎样发布 (`forge.check-note`)

给出将要公开的全文、留在这里的内容、每个文件的去处，以及现在能否发布。什么也不会发出。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets`、`files` |
| 所属功能 | `forge.publish-guard` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 笔记路径 |
| `as` | `enum: pull \| issue` | 否 | 作为拉取请求还是议题 |
| `repository` | `string (<= 200)` | 否 | — |
| `ticked` | `object` | 否 | — |
| `to` | `string (<= 255)` | 否 | 在 GitHub 仓库里的路径，以 .md 结尾 |
| `into` | `integer (>= 1)` | 否 | 更新哪个议题，或放进自己的哪个拉取请求；不写就是新建 |
| `title` | `string (<= 256)` | 否 | 议题或拉取请求的标题 |
| `message` | `string (<= 5000)` | 否 | 拉取请求的说明 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 是 | 笔记路径 |
| `account` | `object \| null` | 是 | — |
| `project` | `key(project) \| null` | 是 | — |
| `repositories` | `array<string (<= 200)> (<= 50)` | 是 | — |
| `as` | `enum: pull \| issue` | 是 | 作为拉取请求还是议题 |
| `repository` | `string (<= 200) \| null` | 是 | — |
| `base` | `string (<= 255) \| null` | 是 | — |
| `branch` | `string (<= 255) \| null` | 是 | — |
| `title` | `string (<= 256)` | 是 | — |
| `message` | `string (<= 5000)` | 是 | — |
| `ticked` | `object` | 是 | — |
| `text` | `string (<= 2000000) \| null` | 是 | 将要公开的全文；Agent 得到 null |
| `taken` | `array<object> (<= 20)` | 是 | 留在仓库里、不会随笔记公开的内容 |
| `files` | `array<object> (<= 101)` | 是 | — |
| `addresses` | `array<string (<= 2000)> (<= 1000)` | 是 | — |
| `notes` | `array<string (<= 1000)> (<= 100)` | 是 | 其内容也会公开的其他笔记 |
| `into` | `object \| null` | 是 | — |
| `pulls` | `array<object> (<= 100)` | 是 | 可以放进去的、自己未关闭的拉取请求 |
| `sameAs` | `object \| null` | 是 | — |
| `left` | `object \| null` | 是 | — |
| `stops` | `array<enum (9)> (<= 9)` | 是 | — |
| `sum` | `string (<= 64)` | 是 | 以上全部内容的摘要，确认时原样传回 |

### 查看 GitHub 上待处理的事 (`forge.check-requests`)

查询哪些拉取请求在请你审阅，以及你自己的拉取请求有什么变化，结果保存在这台设备上。五分钟内再次调用不会重新查询。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.alerts` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `asked` | `boolean` | 是 | 这次是否询问了 GitHub |
| `problem` | `enum (10)` | 否 | — |

### 清除这台设备的 GitHub 副本 (`forge.clear-copies`)

删除从 GitHub 读到的列表、条目和动态；连接、草稿和未确认的操作保留。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.clear-cache` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 复制 GitHub 链接 (`forge.copy-link`)

复制议题或拉取请求的网址。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `clipboard` |
| 所属功能 | `forge.copy-open` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | 是 | — |
| `number` | `integer (>= 1)` | 是 | — |
| `of` | `union (4)` | 否 | — |

#### 返回

无返回值。

### 在 GitHub 上评论 (`forge.create-comment`)

以本人的 GitHub 账号发表评论。只能由本人按下。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.comment` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | 议题或拉取请求的编号 |
| `text` | `string (<= 65536)` | 是 | 原样发出的文字（Markdown） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `comment` | `integer (>= 1)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 新建 GitHub 议题 (`forge.create-issue`)

在 GitHub 仓库里新建一个议题。只能由本人按下。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.new-item` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `title` | `string (<= 256)` | 是 | 议题标题 |
| `text` | `string (<= 65536)` | 是 | 原样发出的文字（Markdown） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `number` | `integer (>= 1)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 断开 GitHub 连接 (`forge.disconnect`)

立即结束当前 GitHub 会话，删除本机保存的访问令牌并停止自动连接，直到重新连接。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；依赖服务 `secrets` |
| 所属功能 | `auth.github-disconnect` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `revision` | `integer (>= 1)` | 是 | — |

### 查看连接的 GitHub 账号 (`forge.get-account`)

给出这台设备上连接的 GitHub 用户名、永久编号、确认时间和凭证来源，不含令牌；没有连接时返回 null。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `auth.github-consumers` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object \| null` | 是 | — |

### 查看远程分支的最新提交 (`forge.get-head`)

拉取前先问一次，比拉取省流量。没有连接、离线或接近限额时返回 null，拉取照常进行。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.remote-head` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `branch` | `string (<= 255)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `head` | `string (<= 64) \| null` | 是 | — |

### 查看拉取请求的文件和提交 (`forge.get-pull`)

一次给出一部分：文件差异、提交、检查或行上的讨论，连同它属于哪次提交。最多 1000 个文件，过大和二进制文件只列名称。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.item` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | — |
| `part` | `enum: files \| commits \| checks \| threads` | 是 | — |
| `mode` | `enum: open \| copy \| refresh` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `source` | `enum: live \| copy \| none` | 是 | — |
| `checked` | `integer (>= 0)` | 是 | — |
| `partial` | `boolean` | 是 | — |
| `problem` | `enum (10)` | 否 | — |
| `until` | `integer (>= 0)` | 否 | — |
| `head` | `string (<= 64) \| null` | 是 | — |
| `files` | `array<object> (<= 1000)` | 是 | — |
| `commits` | `array<object> (<= 1000)` | 是 | — |
| `checks` | `array<object> (<= 2000)` | 是 | — |
| `threads` | `array<object> (<= 500)` | 是 | — |

### 查看 GitHub 仓库的情况 (`forge.get-repository`)

给出默认分支、它的最新提交和检查，是否私有，以及连接的账号能否写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.health` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `mode` | `enum: open \| copy \| refresh` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `source` | `enum: live \| copy \| none` | 是 | — |
| `checked` | `integer (>= 0)` | 是 | — |
| `partial` | `boolean` | 是 | — |
| `problem` | `enum (10)` | 否 | — |
| `until` | `integer (>= 0)` | 否 | — |
| `branch` | `string (<= 255) \| null` | 是 | — |
| `head` | `string (<= 64) \| null` | 是 | — |
| `checks` | `enum: none \| unknown \| pending \| success \| failure` | 是 | — |
| `private` | `boolean` | 是 | — |
| `writes` | `boolean` | 是 | — |

### 查看 GitHub 身份就绪状态 (`forge.identity-gate`)

说明当前仓库是否正在等待已核验的身份就绪后再启用 GitHub 连接与发布。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `auth.wait-identity` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `waiting` | `boolean` | 是 | — |
| `reason` | `enum: ready \| unidentified \| stopped \| conflict` | 是 | — |
| `workspace` | `enum: solo \| team` | 是 | — |

### 从旧版存储接管：发布记录 (`forge.import-publications`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `forge.published-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：发布记录 (`forge.import-publications-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `forge.published-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 记下正在发往 GitHub 的操作 (`forge.keep-attempt`)

发出之前在这台设备上记下当时的情况。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.outbox` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `attempt` | `key(attempt)` | 是 | — |
| `mark` | `json` | 是 | — |

#### 返回

无返回值。

### 保存 GitHub 设备副本 (`forge.keep-copies`)

只在这台设备上保存当前连接读到的内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.snapshots` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `revision` | `integer (>= 1)` | 是 | — |

#### 返回

无返回值。

### 关联 GitHub 条目和任务 (`forge.link-task`)

指定任务，或按仓库和编号查找已有任务；没有时新建。等待的任务要到条目关闭或合并才能开始。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.create-task` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | 是 | — |
| `number` | `integer (>= 1)` | 是 | — |
| `project` | `key(project)` | 是 | — |
| `task` | `key(task)` | 否 | — |
| `wait` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `task` | `key(task)` | 是 | — |

### 查看已发布的笔记 (`forge.list-published`)

列出已发布的笔记、对应的议题或拉取请求，以及之后有没有修改。旧版留下的记录无法比较，显示为无法比较。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `forge.published-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `published` | `array<object> (<= 2000)` | 是 | — |

### 查看 GitHub 成员隔离状态 (`forge.member-scope`)

查看这台设备上当前成员独立的 GitHub 连接键、状态和本机副本数量，不含任何密钥。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `auth.per-member` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `isolated` | `boolean` | 是 | — |
| `storageKey` | `string (<= 120)` | 是 | — |
| `connected` | `boolean` | 是 | — |
| `copyCount` | `integer (>= 0)` | 是 | — |

### 合并拉取请求 (`forge.merge-pull`)

把屏幕上的那次提交合并到屏幕上的目标分支。两者之一有变化就停下。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.merge` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | 议题或拉取请求的编号 |
| `seen` | `object` | 是 | — |
| `method` | `enum: squash \| merge \| rebase` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `commit` | `string (<= 64)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 打开 GitHub (`forge.open`)

查看项目的拉取请求和议题。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.view` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 否 | — |
| `id` | `key(project)` | 否 | — |
| `path` | `string (<= 1000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 打开 GitHub 连接窗口 (`forge.open-connect`)

打开选择 GitHub 连接方式的窗口；Agent 调用时只提示本人打开。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `auth.github-connect` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 打开发布窗口 (`forge.open-publish`)

打开一篇笔记的发布窗口，可以预先填好选项。Agent 只能准备，由本人阅读后按下。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.publish-pr` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 否 | 笔记路径；不写就是正在看的笔记 |
| `as` | `enum: pull \| issue` | 否 | 作为拉取请求还是议题 |
| `repository` | `string (<= 200)` | 否 | — |
| `ticked` | `object` | 否 | — |
| `to` | `string (<= 255)` | 否 | 在 GitHub 仓库里的路径，以 .md 结尾 |
| `into` | `integer (>= 1)` | 否 | 更新哪个议题，或放进自己的哪个拉取请求；不写就是新建 |
| `title` | `string (<= 256)` | 否 | 议题或拉取请求的标题 |
| `message` | `string (<= 5000)` | 否 | 拉取请求的说明 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 发布到 GitHub (`forge.publish-note`)

发出刚才看过的方案，不多也不少。方案有任何变化就停下。只能由本人按下。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`secrets`、`files` |
| 所属功能 | `forge.publish-pr` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 是 | 笔记路径 |
| `as` | `enum: pull \| issue` | 否 | 作为拉取请求还是议题 |
| `repository` | `string (<= 200)` | 否 | — |
| `ticked` | `object` | 否 | — |
| `to` | `string (<= 255)` | 否 | 在 GitHub 仓库里的路径，以 .md 结尾 |
| `into` | `integer (>= 1)` | 否 | 更新哪个议题，或放进自己的哪个拉取请求；不写就是新建 |
| `title` | `string (<= 256)` | 否 | 议题或拉取请求的标题 |
| `message` | `string (<= 5000)` | 否 | 拉取请求的说明 |
| `sum` | `string (<= 64)` | 是 | 以上全部内容的摘要，确认时原样传回 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `publication` | `key(publication)` | 是 | — |
| `as` | `enum: pull \| issue` | 是 | 作为拉取请求还是议题 |
| `number` | `integer (>= 1)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `in-review` | 它还在等待审阅，通过后才能发布。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `no-destination` | 它所属的项目还没有 GitHub 仓库。 |
| `no-note` | 只能发布 Markdown 笔记。 |
| `not-yours` | 你不能修改这篇笔记，所以也不能发布。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `read-only` | 这个 GitHub 账号不能写入该 GitHub 仓库。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `signed-out` | 请先连接 GitHub。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `too-long` | 议题最多容纳 65536 个字符，请改为拉取请求。 |
| `unconfirmed` | 发布位置由非维护者改过，先由维护者确认。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 用表情回应 GitHub 条目 (`forge.react`)

加上或收回本人的一个表情。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.reactions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | 议题或拉取请求的编号 |
| `reaction` | `enum (8)` | 是 | — |
| `on` | `boolean` | 是 | 加上还是收回 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 查看 GitHub 议题和拉取请求 (`forge.read`)

按 owner/name 查看项目的仓库，指定编号可读正文和讨论。copy 只读设备副本；请留意副本时间、是否完整和错误原因。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net` |
| 所属功能 | `forge.lists` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | 是 | — |
| `number` | `integer (>= 1)` | 否 | — |
| `mode` | `enum: open \| copy \| refresh` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `source` | `enum: live \| copy \| none` | 是 | — |
| `checked` | `integer (>= 0)` | 是 | — |
| `partial` | `boolean` | 是 | — |
| `problem` | `enum (10)` | 否 | — |
| `until` | `integer (>= 0)` | 否 | — |
| `items` | `array<object> (<= 500)` | 是 | — |
| `conversation` | `array<object> (<= 200)` | 是 | — |

### 记录发布结果 (`forge.record-publication`)

记下哪篇笔记发布成了哪个议题或拉取请求。发布时自动调用；同一处再次发布只更新原记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `forge.publish-record` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 是 | 笔记路径 |
| `host` | `string (<= 200)` | 是 | — |
| `repository` | `string (<= 200)` | 是 | — |
| `as` | `enum: pull \| issue` | 是 | 作为拉取请求还是议题 |
| `number` | `integer (>= 1)` | 是 | — |
| `to` | `string (<= 1000)` | 否 | 在 GitHub 仓库里的路径；议题没有 |
| `ticked` | `object` | 否 | — |
| `login` | `string (<= 100)` | 是 | — |
| `sum` | `string (<= 64)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `publication` | `key(publication)` | 是 | — |

### 保存这次查看的结果 (`forge.remember-check`)

把一次 GitHub 查看读到的待审阅列表、自己的拉取请求动态和上次状态替换保存到这台设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `forge.alerts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `connection` | `integer (>= 1)` | 是 | — |
| `requests` | `array<object> (<= 200)` | 否 | — |
| `news` | `array<object> (<= 50)` | 否 | — |
| `pulls` | `array<object> (<= 500)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `changed` | `boolean` | 是 | — |

### 解决或重开代码讨论 (`forge.resolve-thread`)

把拉取请求里某一行上的讨论标为已解决，或重新打开。Agent 每次都要本人确认。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.threads` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | 议题或拉取请求的编号 |
| `title` | `string (<= 1024)` | 是 | 条目现在的标题；与 GitHub 上不同就不执行 |
| `thread` | `string (<= 256)` | 是 | 讨论编号，来自 forge.get-pull |
| `path` | `string (<= 1000)` | 是 | 它所在的文件；与 GitHub 上不同就不执行 |
| `line` | `integer (>= 0) \| null` | 是 | 它所在的行；该行已不在则为 null |
| `resolved` | `boolean` | 是 | 是否已解决 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 重试 GitHub 连接 (`forge.retry-connection`)

查看 GitHub 连接失败原因、限流或下次重试时间；传入 now 时立即重试暂时性失败。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `auth.github-retry` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `now` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `status` | `enum (9)` | 是 | — |
| `retryAt` | `integer (>= 0) \| null` | 是 | — |
| `attempts` | `integer (>= 0)` | 是 | — |
| `guidance` | `object` | 是 | — |

### 审阅拉取请求 (`forge.review-pull`)

对屏幕上的那次提交给出结论。之后有新提交、换了目标分支或已关闭，就不发出。自己的拉取请求只能评论，不能给出结论。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.review` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | 议题或拉取请求的编号 |
| `seen` | `object` | 是 | — |
| `verdict` | `enum: approve \| changes \| comment` | 是 | — |
| `text` | `string (<= 65536)` | 是 | 原样发出的文字（Markdown） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `integer (>= 1)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `no-words` | 请写明要修改什么。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `own` | 这是你自己的拉取请求。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

### 确认 GitHub 操作的结果 (`forge.settle-attempt`)

结果已经清楚，去掉这台设备上的记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `forge.outbox` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `attempt` | `key(attempt)` | 是 | — |

#### 返回

无返回值。

### 修改 GitHub 条目 (`forge.update-item`)

关闭或重新打开、标为可以审阅、加减标签、分配给自己或请人审阅。Agent 每次都要本人确认。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `net`、`secrets` |
| 所属功能 | `forge.actions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `object` | 是 | — |
| `repository` | `string (<= 200)` | 是 | GitHub 仓库，格式为 owner/name |
| `number` | `integer (>= 1)` | 是 | 议题或拉取请求的编号 |
| `title` | `string (<= 1024)` | 是 | 条目现在的标题；与 GitHub 上不同就不执行 |
| `change` | `union (5)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `already` | `boolean` | 是 | 本来就是这样 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `account` | GitHub 账号已更换或断开。没有发出任何内容。 |
| `changed` | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `denied` | GitHub 不允许这个账号在此执行这项操作。 |
| `gone` | 它已在 GitHub 上删除。 |
| `limited` | GitHub 暂时限制了请求。没有发出任何内容。 |
| `missing` | GitHub 上找不到它，或这个账号没有权限查看。 |
| `no-label` | 这个 GitHub 仓库里没有这个标签。 |
| `no-user` | GitHub 上没有这个用户。没有发出任何请求。 |
| `offline` | 当前离线。没有发出任何内容。 |
| `only-pull` | 只有拉取请求可以这样做。 |
| `refused` | GitHub 拒绝了这项操作。 |
| `stays-here` | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `unsure` | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `forge.account-pinned` | 更换账号时停止旧请求并清除副本 | `forge.change-account` | 立即停用旧连接。新令牌只能在窗口里填写。 |
| `forge.publish-record` | 保存发布记录并跟随笔记改名 | `forge.record-publication` | 记下哪篇笔记发布成了哪个议题或拉取请求。发布时自动调用；同一处再次发布只更新原记录。 |
| `forge.snapshots` | 打开时先读本机副本 | `forge.keep-copies` | 只在这台设备上保存当前连接读到的内容。 |
