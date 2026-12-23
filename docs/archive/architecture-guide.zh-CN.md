---
added: 2026-11-15
updated: 2026-12-23
origin: agent
status: review
---

# 分层架构与安全信任模型

[English](../../en-US/orbit-collab/architecture.md) | 简体中文 · [架构与契约规范（英文）](../../../agent/orbit-collab/architecture-and-contracts.md)

> [!CAUTION]
> 本文由 Agent 根据已核实的 Orbit in Obsidian 团队协作版 0.1.0-dev.20 源码整理更新，待人工审阅确认。

**Orbit in Obsidian 团队协作版** 的工程设计围绕两个在传统协作软件中难以兼顾的目标展开：**毫秒级响应的本地纯文本所有权**，以及**结构化、可防篡改的多人协同治理**。本文将说明三层架构如何在十款插件之间保持高内聚与松耦合、本地优先的 Git 事件存储如何消除并发冲突，以及默认拒绝（Fail-Closed）的安全边界如何保护共享知识库与外部代码仓库。

## 三层模块化架构

Orbit in Obsidian 如何在十款团队协作插件与独立的个人版产品线之间复用界面组件、解析器与构建工具，同时避免演变为臃肿的单体代码库？仓库将职责严格划分为自下而上的三个层级。

```mermaid
flowchart TB
    accTitle: Orbit in Obsidian 团队协作版三层模块架构图
    accDescr: 展示底层的 Orbit Core 同时支撑协作分支的 Orbit Collab Core 与独立分支的 Orbit in Obsidian 个人效率版（两者共用同一份 Orbit Core），再由 Orbit Collab Core 协调上层十款业务插件。

    subgraph Layer1["第一层：共享基础层"]
        Core["Orbit Core（运行时、UI 组件与图表、统计面板、任务图、分栏视图核心、存储、Markdown、样式与打包器）"]
    end

    subgraph Layer2["第二层：协作协调层"]
        CollabCore["Orbit Collab Core（套件清单、存储布局、合并规则与 Agent 路由）"]
    end

    subgraph Layer3["第三层：十大业务插件"]
        Identity["Orbit Identity"]
        Sync["Orbit Sync"]
        Explorer["Orbit Split View"]
        Workflows["Board / Comments / Decisions / Notify"]
        Projects["Orbit Projects"]
        Content["Diagrams / Orbit Cards"]
    end

    Personal["Orbit in Obsidian 个人效率版（独立分支，共用同一份 Orbit Core）"]

    Core --> CollabCore
    Core --> Personal
    CollabCore --> Identity
    CollabCore --> Sync
    CollabCore --> Explorer
    CollabCore --> Workflows
    CollabCore --> Projects
    CollabCore --> Content
```

每一层仅允许向下单向依赖，既保证底层界面与存储优化能惠及所有插件，又从根源上杜绝了循环依赖。

**Orbit Core** 内部的文件夹也按同样的思路排列：最下面是词条和样式，往上依次是运行基础（启动、调度、语言），文件、Git 与任务图，笔记正文，界面控件，统计与团队记录。评论、项目和文件浏览器在最上面，彼此互不使用。新代码要是打乱这个顺序，测试会拦下来，例如下层用到上层、几个部分互相依赖成一圈，或一个插件读取另一个插件的私有数据。

### 1. Orbit Core（共享基础层）

最底层是 **Orbit Core**，一套零第三方运行时依赖的基础设施库，仅调用 Node 内置模块与 Obsidian 桌面端原生接口。它提供 CommonJS 单文件打包器、运行期能力注册总线、带休眠唤醒校准的结构化诊断模块、原子文件写入工具、安全脱敏的 Markdown 渲染器、活跃度评分数学模型、多语言词典以及模块化设计系统样式表。

从 0.1.0-dev.10 起，团队套件与 Orbit in Obsidian 个人效率版都要显示的几大部件也只在 Orbit Core 中保留一份：**Orbit Split View** 的文件浏览核心及其样式表、统计面板及其小组件和图表、任务依赖图。团队套件通过轻量适配层把团队数据接入这些部件，Orbit in Obsidian 个人效率版也通过自己的适配层接入。因此，对这些部件的一次修复或提速，会随两个版本的下一次构建同时生效；同步脚本（`scripts/sync-orbit-core.mjs`）保证两个分支上的 `Obsidian/orbit-core/` 目录逐字节一致。

### 2. Orbit Collab Core（协作协调层）

中间层是 **Orbit Collab Core**。它并非安装在 Obsidian 内的第十一款插件，而是编译期与命令行层的协调中枢：负责维护统一版本号的套件清单、第二代协作目录存储规范、正文与 YAML 三路合并辅助逻辑，以及供本地 AI Agent 调用的命令行桥接路由。

### 3. 十大业务插件与 Orbit in Obsidian 个人效率版边界

最上层是十款独立安装的 Obsidian 插件。每款插件均由模块化源码直接打包为单一脚本，不引入任何外部 npm 运行时包。与此同时，**Orbit in Obsidian 个人效率版** 位于独立产品分支，直接复用同一份 **Orbit Core** 为单人知识库提供轻量插件，将团队花名册与多人同步逻辑彻底隔离在个人版产物之外。

## 高内聚与松耦合机制

### 基于能力总线的运行期解耦

Orbit 插件通过公开接口协作，不会直接引用其他插件的源码。更新时，如果对方插件还没重新加载，调用方仍可沿用旧接口。各插件还可以通过 Obsidian 应用实例上的只读能力总线（`app.orbit`）共享功能：

- **明确的提供方所有权**：当 **Orbit Identity** 或 **Orbit Comments** 启动时，会向能力总线注册带版本号的领域接口，并在卸载时主动注销；运行期间不允许其他插件静默覆盖已注册的能力。
- **诚实暴露缺失态而非伪造空桩**：若某款可选插件被停用，查询对应能力会直接返回空值而非虚假的静默空函数。其余插件据此隐藏联动按钮或展示清晰的只读提示，绝不触发未捕获异常。
- **零阻塞启动**：插件加载时只注册视图、命令与菜单。知识库索引扫描、Git 状态读取与网络请求等待启动的共享节点（Identity 识别出当前账号、读完日志和工作区，Orbit Sync 完成第一轮同步，以及 Obsidian 空闲），面板先显示本设备上次保存的内容，再在后台更新。在隔离测试环境中，用 120 篇笔记的库、**Orbit Notify** 面板可见时重新加载，0.36 秒后工作区就能响应操作，0.1.0-dev.11 要 10.2 秒；库越大，用时越长。

### 独立自包含的样式层注入

停用任何一个插件都不应让其余面板失去样式。**Orbit Core** 打包器会在构建阶段分析每款插件引用的界面模块，打包它所需的共享样式层——设计令牌、浮层、控件、结构组件、图表、选择器、列表、差异视图与时间线。运行时每个窗口只有一份组件样式表：第一个插件加载时加入最基础的几层，其余各层在界面第一次需要时加入；每个插件包都带有套件的构建标记，两个构建同时存在时保留较新构建的样式。无论十款插件全量启用还是单独安装其中一款，界面视觉表现均完整一致。

## 本地优先的 Git 事件日志与无冲突收敛

当多名成员与 Agent 在离线或高并发状态下同时创建任务、回复批注、标记通知已读时，Orbit in Obsidian 团队协作版如何避免每次推送都陷入 Git 合并冲突？答案在于“追加式事件分片 + 个人单调状态文件 + 本机缓存隔离”的三级存储设计。

```mermaid
flowchart LR
    accTitle: 共享协作存储与本机私有状态分层图
    accDescr: 展示成员与智能体的操作经由 Orbit Identity 及各插件接口写入同步的 Markdown 文稿、追加式协作记录与个人状态文件，而凭据与高频缓存严格留在本机私有存储。

    Actor["团队成员或 AI Agent"] --> Router["Orbit Identity 与各插件接口"]
    Router --> Notes["知识库 Markdown 文稿"]
    Router --> Store["Collaboration/log 与 records（事件、归档包、标记、决策引用）"]
    Router --> MemberState["Collaboration/state/accounts/登录名（跨设备状态文件）"]
    Router --> LocalTier["本机私有存储（系统钥匙串、本机 API 地址、.git 与忽略缓存）"]
    Notes --> GitBranch["共享 Git 分支（collab）"]
    Store --> GitBranch
    MemberState --> GitBranch
```

团队共享知识通过 Git 自动收敛，而敏感凭据、机器专属地址与高频缓存始终留在本机。

### 追加式协作事件与分片存储

Orbit Identity 不会在每次勾选任务或回复批注时重写同一个庞大的 JSON 数据库文件，而是将结构化协作记录拆分为 `Collaboration/log/` 与 `Collaboration/records/` 下的按月事件文件、历史打包文件、无正文状态标记与决策引用页。不同成员在各自设备上的并发操作落在独立文件上，后台拉取时即可由 Git 自然合并。

### 跨设备单调合并的个人状态

如果开机后发现已读标记不见了，先核对系统的日期和时间。如果本机时钟比标记上的时间慢了一天多，Orbit 会暂时隐藏标记，不会删除。校准时钟后，重新打开收件箱就能看到这些标记。后来改过的稍后提醒和标签页选择仍以你的新选择为准。

当你在台式机上读完通知、随后打开笔记本电脑时，收件箱状态通过 `Collaboration/state/accounts/<登录名>/` 保持一致。每台设备只写入各自的无正文回执小文件（如通知已读状态、提醒回执与打开的标签页记录），**Orbit Identity** 与 **Orbit Notify** 读取时按最新时间戳自动合并，既不会引发多机写入冲突，又保证跨设备状态只进不退。

如果本机或其他设备的状态文件暂时被占用，Orbit 会保留原有记录，稍后自动重试。收件箱里已经显示的条目不会消失，你也不用把读过的通知再标一次已读。

退出 Obsidian 时，Orbit 会把尚未保存的已读标记、待办归档状态、稍后提醒、标签页变动、白板移动和诊断记录写到本机，合计最多等 3 秒。退出不会触发强制推送。

### 共享配置与本机存储严格分离

由于团队知识库常会同步插件配置目录，Orbit in Obsidian 团队协作版严格划定了配置数据的存放边界：

- **知识库共享文件**：`Tools/obsidian/` 下的同步策略、目录权限规则、受保护路径与代码仓库绑定关系，`Collaboration/` 下的协作记录，以及不含敏感信息的默认开关（例如默认启用“自动”凭据匹配模式）。
- **系统钥匙串与知识库本机存储**：按成员登录名隔离保存个人 GitHub 令牌、经人工确认的企业版 GitHub 接口地址，以及按账号区分的多账号匹配偏好。
- **Git 本机目录与忽略缓存**：同步锁、权限暂存记录与日常性能指标日志存放在 `.git/orbit-sync/` 内，**Orbit Projects** 的 GitHub 本机存储（`snapshots/`）、**Identity** 的解析缓存与活跃度统计缓存（`stats-cache/days-v1.json`）保存在被 Git 忽略的插件本地目录中；仅有需要排查的告警与错误会在脱敏路径与凭据后写入共享诊断日志。

## 安全防线与默认拒绝的信任模型

Orbit in Obsidian 团队协作版如何防止误改受保护的规范文档、避免共用设备上的 GitHub 账号串用，并阻断外部拉取请求中的恶意脚本？所有写入链路均遵循**默认拒绝（Fail-Closed）**的校验机制。

```mermaid
sequenceDiagram
    accTitle: 默认拒绝的写入与外发核验时序图
    accDescr: 展示成员或智能体请求修改或发布页面时，先核验身份与目录归属规则，提交期拦截越权改动，并在外发拉取请求前核验成员专属凭据与清洗内容。

    participant User as 成员或 Agent
    participant Identity as Orbit Identity
    participant Sync as Orbit Sync
    participant Projects as Orbit Projects

    User->>Identity: 请求修改知识库文件或外发文档
    Identity-->>User: 核验当前 Git 登录名与目录权限规则
    alt 目标路径受保护或无写入权限
        Identity-->>User: 直接拒绝写入（默认拒绝）
        Sync->>Sync: 提交期拦截越权改动并转入本机暂存
    else 目标路径允许写入
        User->>Sync: 保存文稿并触发后台同步
        Sync->>Sync: 校验远端提交签名与插件脚本 SHA-256 哈希
        User->>Projects: 将定稿文档发布为 GitHub 拉取请求
        Projects->>Projects: 核验当前成员专属凭据并脱敏清洗 Markdown 与 HTML
    end
```

任何改动在进入共享 `collab` 分支或发往外部 GitHub 仓库之前，都必须先通过身份与路径权限双重核验。

### Git 签名核验与插件产物校验

- **按每个提交当时的维护者判断**：**Orbit Sync** 按写入文件的那个提交当时有效的维护者名单，判断团队 Obsidian 设置和插件文件的每一处修改，合并提交不算；团队保存 `Tools/obsidian/allowed_signers` 之后，维护者的提交还必须通过 SSH 签名校验，且签名密钥对应的主体必须是这位维护者本人。拉取的更改如果会给已跟踪的名字带来第二种写法（大小写、Unicode 形式、Windows 短文件名），在 Git 写入任何内容之前就会被拒绝。
- **热重载哈希校验**：当后台拉取检测到插件脚本更新时，**Orbit Sync** 会在重新加载进 Obsidian 进程前比对 `main.js` 的 SHA-256 摘要，防止损坏或异常改动的脚本直接执行。
- **保留已运行的版本**：校验失败或无法校验时绝不删除文件、也不关闭插件：本设备保留拉取之前使用的版本，暂不提交该文件并报告。

### 目录权限、私有隔离与内容脱敏

- **越权写入默认拦截**：核心规范目录、公共模板、工具脚本及其他成员的个人记忆档案对非维护者默认只读；若磁盘文件被外部编辑器误改，**Orbit Sync** 会在提交前将其暂存隔离，绝不混入共享分支。
- **私有目录自动隔离**：`私有/` 目录下的所有内容自动排除在 Agent 检索、通知统计与 Git 追踪之外；`Archive/` 归档目录同样默认不参与自动扫描，仅在人工明确指定文件时按需读取。
- **按成员隔离凭据与外部内容清洗**：**Orbit Projects** 严格按当前知识库成员登录名读取对应的 GitHub 凭据，连接非官方 API 域名时强制弹窗确认；渲染外部 GitHub 议题与评论时采用白名单 DOM 构建（严禁直接拼接原始 HTML），外发笔记生成拉取请求时自动剥离内部属性与私有链接。
