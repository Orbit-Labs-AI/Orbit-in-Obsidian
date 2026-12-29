# Orbit in Obsidian（开发包说明）

[English](README.md) | 简体中文

本页面向开发者和维护者，说明统一插件包 `orbit`（版本见 [`manifest.json`](manifest.json)）。产品概览、安装方式和使用指南见[仓库 README](../../README.zh-CN.md)。

`orbit` 插件可在 Obsidian `1.15.0` 及以上版本的桌面端和手机端加载。[宿主](src/platform/host/README.zh-CN.md)为每个仓库和应用配置文件的组合打开一个内核。你可以在[身份与设备](src/modules/identity/README.zh-CN.md)中核对设备的核对码，也可以保留草稿并重新开始。[设备服务](src/platform/services/README.zh-CN.md)说明了手机端不支持哪些功能，以及如何处理文件变动和退出。只有[模块清单](src/modules/index.ts)可以直接导入各模块。npm 仓库没有 `1.15` 版的类型声明，因此类型检查使用此前发布的 `1.14.4` 版，防止误用新版接口。

本机已安装的旧版 Orbit 插件处于启用状态时，统一插件保持暂停，只显示状态栏提示（手机端显示持续短提示）和[切换窗口](src/modules/transfer/README.zh-CN.md)，不会启动第二个看板或同步服务。切换后旧插件保留安装并保持关闭，位于设置 → 第三方插件中；重新启用任一旧插件时新版会自动暂停。

[Obsidian Sync](src/platform/obsidian-sync/README.zh-CN.md) 在“同步与备份”中显示这台设备的状态。新设备首次下载记录时，Orbit 会等待同步。下载停滞时，你可以直接启动。

[存储模块](src/kernel/store/README.zh-CN.md)单独保存私密内容。[文件登记](src/modules/document/README.zh-CN.md)会在分配编号前检查路径。

[内核](src/kernel/README.zh-CN.md)会逐项核对你同意的 Agent 方案。在窗口中点击一次最多可确认 50 项。已改变的方案需要重新审阅，不影响其余各项。

## 旧版本

确认接管后，Orbit 只读取旧记录，不改动原件。在团队中，只有维护者可以发起接管。各模块按照[读取约定](src/contracts/old-records.ts)向 `oldKinds` 提供读取器，只写入自己管理的记录集合。[任务读取器](src/modules/task/old/import.ts)会合并任务页、任务日志和整篇笔记作为任务时的权限。除非有任务引用，复选框仍留在笔记中。

[接管程序](src/modules/transfer/records/index.ts)依据日志继续上次的工作。后续接管逐字段比较查找文件、人员和项目前的原值与上次导入的原值，保留本地修改。请先核对冲突的修改和任务权限变更建议，再决定是否接受。读取器等待同步完成，每次也会检查 `Agent/collaboration/`。混合仓库中的笔记优先按团队版标记读取，不区分属性名的大小写。个人版任务仍能关联到同一篇笔记中的复选框。两个版本共用同一份项目对应表。最初只在任务里提到的项目，后来在旧项目文件中补全资料时仍保留原编号。本机报告分别统计现有、已删除、待处理和无法读取的记录，保留无法读取的原文及其位置，列出缺失记录但不删除。接管中断时也会留下报告。删除后发现的修改会列出供人核对，不会自动恢复。私密记录写入私密日志，并另列在本机报告中。共享记录的编号若已用于私密内容，只有执行接管的人能看到此问题。单条记录写入被拒不会中断其余记录的接管。接入接管对话框的工作另行处理。

## 私密笔记的评论

在个人工作区里，笔记只要位于任意层级名为 `Private`、`私有` 或 `私人` 的文件夹内，针对它新建的讨论、回复以及解决和重新打开讨论的操作就只写入私密记录。草稿保存在这台设备上。如果 Orbit 无法确认谁能看到笔记，就不会发送评论。

在团队工作区中，Orbit 还会检查团队设置的私有文件夹。私密讨论只保存在这台设备上。如果无法确认笔记是否共享，Orbit 会在能找到笔记时显示笔记名称并说明规则：位于私密文件夹内或被 Git 忽略的笔记不会共享。此时不会发送任何内容。

只有评论窗口可以保留或释放选中的原文。关闭空白评论时，选区随即释放。如果已经开始写评论，重启后原文仍会和草稿一起保存在本机。Agent 不能使用你的选区，但仍可引用自己读到的段落，并在原有权限范围内操作评论。删除讨论时，讨论会直接移入回收站，不再询问。点击“撤销”可以恢复整段讨论。

移动笔记不会公开私密讨论，也不能收回已经共享的内容。笔记转为私密或被删除后，原来有权限的人仍可删除或恢复早先共享的评论和讨论。这些操作只记录原来的编号，不会写入私密路径、标题或正文。旧讨论不能再回复或解决。笔记转为共享后，原来的私密讨论只能阅读。要按笔记现在的共享范围发表评论，请新建讨论。

## 与 AlphainO 的团队对话

选择**新建团队对话**，以自己的身份共享一段新的文字对话。只有你本机的 AlphainO 会回答，其他成员只能阅读，不能替你继续提问。私密对话、个人说明、草稿和文件不会复制过来。详见[别人看到你的什么](../../docs/guide/join.zh-CN.md#别人看到你的什么)。

## 尚未发送的文字

在评论、回复、标题或描述中输入的内容，每次改动都会立即保存到这台设备，不必先发送或保存。Obsidian 被结束或其网页视图崩溃后，文字会回到原来的输入框。输入法尚未完成的词，会以当时显示的字母恢复。Orbit 不会自动发送任何内容。

设备无法保存这些文字时，输入框会说明。你再次输入、离开输入框或应用转入后台时，Orbit 都会重试。如果两次改动只相隔几毫秒，而应用恰好在这一刻结束，后一次改动可能丢失。

评论、引文和笔记使用同一个 Markdown 解析器。代码中的标记仍按原文显示，无法识别的图片语法也不会加载远程图片。

草稿会一直保留，直到你发送或丢弃。如果设备暂时无法清除已发送的草稿，再次打开输入框时会重试删除。输入框关闭后，草稿在你使用 Orbit 满 90 天且期间未作修改时删除。设备时钟出错不会缩短这段时间。

## 个人工作区的决策

用“新建决策”记下问题，弹窗会保持打开。添加选项和各自的优缺点，选中一项或选择“写下别的决定”。可以写下理由，设定复盘日期。选项有变动时，请看过再选。理由草稿会跟着问题保留。按“作出决定”才会保存结果。

“重新决定”会让依赖该决策的任务重新等待。选好后，输入框会显示上次的理由。可以修改，也可以清空，让新决定不带理由。新决策可以源自或取代之前的决策。用“打开决策”搜索列表，或从归档和回收站恢复决策。

Agent 可以用 `decision.create` 和 `decision.update` 准备问题，用 `decision.get` 和 `decision.list` 查看决策。对于已经作出的决定，Agent 得请本人重新打开后才能修改。只有本人点按才能调用 `decision.conclude`，并且需要带上[决策契约](src/contracts/decision.ts)返回的措辞标识。调用 `decision.conclude` 时省略理由，就不会记录理由。任务可以把决策列为前置条件。[任务契约](src/contracts/task.ts)通过 `task.ties` 给任务和看板提供同一结果。

## 提交说明和任务历史

在验收通过之前，可以先阅读按钮旁的提交说明。退回后，原因会显示在同一处。点阅读全文可打开历史中的这条记录，还能滚动查看更早的修改，点采用这个值恢复单个字段。

Agent 调用 `task.get` 时，`said` 会给出当前的提交说明或原因。没有可见的说明时返回 `null`。说明被截短时，回答会标为 `partial`，可用 `detail.list-changes` 读取完整记录。

## 团队投票

在团队中，`decision.create` 会保存草稿。发起人可以指定投票人和拍板成员，设置截止时间和最低投票人数，允许自填答案，并选择单选或多选。未指定投票人时，所有成员都能投票。未指定拍板成员时，由发起人拍板。单选时可要求得票过半才算胜出。用 `decision.start` 开始投票。

`decision.get` 返回措辞、版本和计票结果。投票或撤回时应传入看到的措辞，并将看到的版本作为 `expect`。其他人同时投票不影响你提交选票。更正措辞会保留已有选票。换个问题重新投时，原来的答案仍可查看，原投票人会收到重新投票的提醒。同一人在两台离线设备上投票后，两端按内核记录的顺序确定一张有效选票，不比较设备时钟。两次投票都保留在历史里。

单选可以直接在收件箱里投票。投票、平票拍板和作出决定均须由本人确认，Agent 不能代劳。调用 `decision.conclude` 时，将看到的版本作为 `review`。达到最低投票人数后才能提前结束。投票进行中，发起人可以用 `decision.update` 设定或改动截止时间，投票人数不足的投票也能结束。截止后，计票会等其他设备两分钟。投票人数不足时，每次延长三天，最多延长三次。截止前投出、之后才送达的选票仍然有效，可能改变结果。成员可以用 `decision.object` 提出异议。发起人可以用 `decision.apply` 预览关联任务的改动，再确认这份方案。

无论结果由本人决定还是由选票得出，发起人重新打开之前，问题、选项和规则都不能改。原截止时间已过时，`decision.reopen` 需要新的 `closes`，写 `null` 表示不设截止时间。没有投过票的决策会回到草稿。`decision.conclude` 可以带上 `apply`，写明要开始、取消、交办或新建哪些任务，与决定一次写入。作出决定的人撤销一次就能全部收回，除非此后又另行落实过改动。选票和别人作出的决定不能撤销，发起人可以重新决定。无权查看某项决策的人，执行任何写入操作时只会得知找不到它。

## 重复任务

打开任务，依次选择“添加”和“重复”，应用前先看接下来的三个日期。“周一至周五”始终按星期计算。“每个工作日”按中国的法定节假日和调休上班日计算。某年的安排缺失时，Orbit 会提醒你，并暂按周一至周五计算那一年。选择“自定义”，可以按天、按周（指定星期）、按月（指定日期或最后一天）或按年重复。可以从截止日或完成日算起。没有截止日期时，第一次从完成日算起。

“完成”或“跳过本次”都最多生成一个后续任务，即使两台设备离线操作也是如此。后续任务沿用原任务的文字、人员、权限、项目和父任务，清单从未勾选状态开始。结果、讨论和原来的日期留在原任务上。撤销时两处一起撤销。重新打开后再完成，后续任务上的修改会保留，已经删除的后续任务不会恢复。取消任务会结束重复。笔记里带 🔁 的复选框仍由 Tasks 插件处理。

Agent 创建任务时不设置重复，设置或结束重复前先征求同意。调用 `task.set-repeat` 时传入 `tasks` 和 `repeat`，后者是[结构化规则](src/contracts/repeat.ts)或 `null`。例如，`{"from":"due","rule":{"frequency":"monthly","monthDay":-1,"onNonWorking":"previous-working-day","end":{"count":6}}}` 表示每月最后一个工作日，含本次共六次。只跳过一次时，调用 `task.skip`。后台定时器不会创建任务。

## 个人工作区的审阅

Agent 或用户通过命令、菜单调用 `review.submit` 发起审阅后，笔记顶部会出现一行无边框细线状态条，显示待审阅、已退回、已修改、已通过或通过后有修改。审阅绑定在[文件登记契约](src/contracts/document.ts)的持久编号上，改名与互换名称各自保留记录，副本不会继承通过状态。只有本人按键才能调用[审阅契约](src/contracts/review.ts)中的 `review.approve`、`review.send-back` 和 `review.reopen`。确认通过时会保存全文快照，即使脱离 Git 或在 Obsidian 外修改笔记，也会自动提示变更并可一键查看对比后再次通过。

在团队中，发起审阅的人可以指定席位，例如“研发 1 人”“维护 1 人”，每个席位由选定的成员、小组或团队维护者担任。一次通过只填一个席位，即使通过者能担任多个席位；是否填满所有席位由席位与已通过成员的最大匹配决定。本轮提交人、其 Agent 代为提交的人以及 Agent 都不占席位。每个席位显示由谁填上、还在等谁；只有能填上等待席位的人才会在收件箱收到这条审阅。正文改变后每个席位都要重新通过，要求修改则带同一组席位进入下一轮。没有席位的审阅仍按一人或所有人通过，旧审阅保留原来的单人通过规则（`review.check` 返回 `rule` 和 `seats`）。

## 统计

打开**统计**，点按图表下的数字，查看最近 7、30、90 或 365 天的变化。点按说明按钮可以查看计算方法。选中一天查看当天的数字，再点一次或按 Esc 键回到整个时段。展开图表下方的概况可以查看每日明细。在**更多**中选择**复制为 CSV** 或“全部数字”。后者打开完整的统计页，点按“自定义”可以调整顺序或隐藏项目。

“全部数字”中有写作来源、活跃文件夹和关键词。点按文件夹的条形可在文件列表里打开它。在“自定义”里还可以添加活跃时段、关联文件夹和活跃度。时段和关键词只统计这台设备上的写作。活跃度反映参与多少，旁边列出每日上限和各项得分。

统计页和 Agent 都通过 [`metrics.list`](src/contracts/metrics.ts) 读取数字。要对比最近两周的写作字数和完成的任务数，请指定 `days: 7`，指标选 `metrics.words` 和 `task.done`。只有前一周的统计完整时才显示对比。空白单元格或 `null` 表示没有统计到。转述结果时请带上 `coverage.says` 的说明。同一篇笔记即使改过好几天，在整个时段内也只算一篇。团队合计不含私密记录。

在团队中，点按时段说明里的“全体”可切换到“我”。只有维护者能在团队设置中开启按成员统计。开启后，可以直接选择姓名，也可以在“自定义”中添加成员活跃度。团队活跃度取各人得分的平均值，每个人从首次有记录那天算起。活跃时段只留在本机。关闭“写作计入团队统计”后，之后的写作统计仅自己可见。
## 笔记属性

在命令面板中选择“整理这篇笔记的属性”。例如，Orbit 将旧名称 `created` 改为 `added`，日期不变。遇到重名属性时，Orbit 会保留笔记原样，并提供跳到重复行的操作。

要预览一个文件夹或整个仓库的改动，请打开 Orbit 设置，在“维护”中选择“整理笔记属性…”。展开“高级”可指定文件夹并查看以往的整理记录。只有别处已经说明、且正文、查询和数据库都没用到的标签会默认选中。自设属性只有选中才会移除。在共享工作区中，只有团队维护者能批量整理。Orbit 会跳过排除的文件夹、归档和模板。

“停止”会暂停整理。再次打开窗口时，选择“继续”或“撤销”。如果应用意外退出，Orbit 会在下次启动时尝试继续一次。命令“撤销笔记属性整理…”会打开这台设备上的历史记录。Orbit 最多保留 50 次整理记录，包括从个人版接管的记录。之后改动过或再次整理过的笔记会保持原样。

在“文件”中选择由 Orbit 维护的属性。在个人工作区，Orbit 只会为已有属性的笔记更新日期，不会添加人员。在团队中，正文的改动保留下来后，Orbit 才会记录作者和日期。正文恢复原样时，只撤回 Orbit 写入的内容。也可以在笔记里选择作者和审阅人。转交所有权会改变谁有权再次转交这篇笔记，因此转交给别人前 Orbit 会请你确认。

## 界面语言

打开设置，依次选择 Orbit in Obsidian 和通用。点击第一句话里带下划线的语言。Orbit 默认跟随 Obsidian，也可以选简体中文或英文。这个选择只对你生效，不影响队友。已打开的视图、菜单和弹窗会立即切换，草稿不会关闭。笔记不会被翻译，导出时使用笔记的语言。

## 在各处之间走动

点 Orbit 的页面标题就能看到可以去的地方和设置，当前页面旁边有对勾。点一下，就在同一个标签页里换页；用 Obsidian 的“返回”会回到原来的页面，筛选和布局都在。已固定的标签页不会被换掉，会另开一个。按住 Cmd（Windows 和 Linux 上是 Ctrl）或用鼠标中键时，由 Obsidian 决定在哪里打开。手机和平板没有状态栏，用页面标题和命令可以到达同样的地方。列表页的“更多”里有搜索，放不下的视图切换也在这里。状态栏里的 *Orbit* 随时打开同一份位置菜单，Obsidian 隐藏功能区时也能用。命令和功能区图标会先切到当前窗口里已打开的页面，没有就切到最近用过的那个，再没有才新开标签页，绝不替换笔记。

## 本地按意思查找

装有 `llama-embedding` 的电脑可在[模型和账号](../../docs/guide/models.zh-CN.md)中使用 Google 的 EmbeddingGemma 2 文本模型。下载前先查看许可和所需空间。搜索词和允许查找的段落只在本机处理。按文字查找无需下载。

## 从电脑发送请求

在源码中的本包目录下运行 `node agent.mjs --vault "My vault" --path "/absolute/path/to/My vault" --input request.json`。使用与构建时相同的 Node 版本，并启用 Obsidian 命令行。[宿主](src/platform/host/README.zh-CN.md#外部请求)会核对注册的仓库和已打开的仓库的实际路径。如果 Orbit 请你决定，在该仓库中回答。超时不代表修改失败。把返回的凭据交给 `--became` 查询，不要重复发送。

## 构建与测试

[在 Obsidian 中检查触摸操作](test/e2e/README.zh-CN.md)介绍如何运行手机或平板检查，以及如何为模块添加步骤。

在仓库根目录用 Node.js 22.19 或更高版本及 npm 运行以下命令。测试直接运行 TypeScript 源文件。严格类型检查启用了 `noUncheckedIndexedAccess`。即使桌面端的依赖引用了 Node 类型，手机端的检查仍会排除 Node 全局变量。

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:boundaries
npm run check:craft
npm run check:budgets
npm run check:notices
npm run notices
npm run build
npm test -- bundle
npm run test:changed -- --base HEAD~1
npm run check:docs
node Obsidian/orbit/test/e2e/lifecycle.mjs
npm run test:apps
```

`npm run check:craft` 检查源代码的结构：产品和测试都用不到的文件和导出、两处相同的十二行代码、互相加载成环的文件、被丢弃了结束函数的订阅、计时器、监听器或进程、`any`、经由 `unknown` 的类型转换和 `@ts-` 注释，以及文件顶层的可变状态。现有问题按文件记在 [`scripts/craft.json`](scripts/craft.json) 中，这份清单只会变短：一旦增加就会报错，并指出位置和改法。清单缩短后，`npm run check:craft -- --renew` 会更新文件。请勿将这个文件放进自己的提交。`npm run check:craft -- --show copies` 会列出某一条规则的所有位置，`--show waiting` 列出只有测试用到的代码，它们在等待调用方，或者已经失去了调用方。

`npm run build` 会替换 `Obsidian/orbit/dist/`。如需指定其他输出目录，请运行 `npm run build -- --out <folder>`，指定新目录或空目录。只分发 `main.js`、`manifest.json` 和可选的 `styles.css`，不要提交构建目录中的这些文件。[构建脚本](scripts/build.ts)拒绝生成其他文件；`npm run check:budgets` 同时列出各部分的体积，并核对 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) 与实际打入包的依赖及允许许可证列表。可在 `src/ui/` 下添加样式表入口 `styles.css`，本地 `@import` 引用的样式会一同打包。

在 `npm test --` 后指定测试文件或文件名片段，不筛选时运行全部离线测试。测试程序支持 TypeScript 和 JavaScript 的 `*.test.*` 文件，包括 `.mjs` 与 `.cjs`。每个文件在独立的进程中运行，全部跑完后统一报告，并列出每个失败用例所在的文件和行号。每个用例限时 60 秒（可用 `--limit` 调整）。仅因超时而失败的用例会单独重跑一次：这次通过，就只列为“慢”，不算失败。再次卡住或阻塞进程的用例会按名称报告为失败，同一文件中的其他用例则会跳过它重新运行。始终不退出的文件会说明还有哪些资源没有关闭。`test:changed` 会沿导入关系（包括类型导入与动态导入）追踪本包及相邻包的辅助文件，并直接由 Node 解析相对 CommonJS `require()`（`createRequire(importer).resolve`）以及本地 `new URL(..., import.meta.url)` 文件或目录引用（`URL` 与 `fileURLToPath`）。已删除的文件和目录仍会匹配引用它们的调用方；修改 `.snapshot` 会同时选中所属测试和读取该目录的测试。用 `new URL("./note.md", import.meta.url)` 引用测试数据；拿不准时会退到上一级测试套件，并列出所有没有已知读取者的改动文件。

需要分开运行测试时，`npm test -- --share 2/4 --times last/round.json --out results` 会根据上一轮记录的耗时，把测试分成时长相当的四份，运行其中第二份，并将结果写入 `results/round.json`。对每一份各用一次 `--join`，即可合并成完整的一轮：不同提交的结果不能合并，没有任何一份运行过的文件会逐一列出。对每台机器各用一次 `--on '<command>'`，测试程序会自行分配任务，某台机器没有完成的文件会转交给另一台。`--at-once` 用来设置同时运行的文件数。

`lifecycle.mjs` 和 `npm run test:apps` 需要 Obsidian 桌面端。`lifecycle.mjs` 用[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)检查导入，并在反复重载后检查是否残留节点、监听器或全局变量。运行 `npm run test:apps`，只构建一次 Orbit，每项 `test/**/*.app.check.ts` 检查都使用独立的配置目录和模拟仓库。若有 `test/e2e/person.app.check.ts`，先按用户的操作顺序走一遍，再并行运行其余检查，每次两项。要调整并发数并保留结果，可用 `npm run test:apps -- --at-once 1 --json results/apps.json`。报告中的日志摘录和失败截图路径均相对于报告所在的目录。在没有 Git 的副本中，请将 `ORBIT_COMMIT` 设为完整的提交 ID。

检查打好的安装包时，请在仓库根目录运行 `node Obsidian/orbit/scripts/package-app.ts PACKAGE --previous BEFORE --commit SHA --base PREVIOUS_SHA --out NEW_FOLDER`。两个目录均指向解压后的插件，不要指向笔记库。两台 Mac 均需安装 Obsidian，并能在命令行找到 `gate`。手机和平板检查使用 Obsidian 移动模式，并非在 iPhone 或 iPad 真机上运行。Android 模拟测试暂缓。安装包检查会运行 `--set all` 中的双机场景。另行运行 `node Obsidian/orbit/test/kit/two-host/run.ts --adapter orbit --package PACKAGE --set full`，还可执行模拟一天工作的压力测试。程序直接检查给定的文件，优先检查有改动的部分，生成 `round.md` 和 `round.json`。设备不可用时不能判为通过。报告分别列出总耗时与实际检查耗时。

`node Obsidian/orbit/test/modules/export/settings.app.check.ts` 在 Obsidian 中以英文和中文检查导出设置：启动时沿用 Orbit 默认值，弹窗只读取 `orbit-pdf` 的上次选项，修改后“导出为 PDF”立即生效。`node Obsidian/orbit/test/modules/export/dialog.app.check.ts` 以真实点击完成导出：选定纸张和页面的 PDF、Word 文档、文件夹中的每篇笔记，以及手机上的 Word。

失败的检查在最后单独重试一次。重试通过记为 `moody`，不影响通过（退出码 0）。两次失败记为 `failed`（退出码 1）。检查缺失、中断或没有输出时，除非另有检查失败两次，否则整轮记为 `broken`（退出码 2）。新增检查时，请打印结果，失败时以非零状态退出。若有多个部分，用数组字面量声明，例如 `export const appParts = ["desk", "phone"]`，从 `process.argv[2]` 读取本次运行的名称。截图存到 `process.env.ORBIT_APP_PICTURES` 指定的目录。

`node Obsidian/orbit/test/modules/ui/look.app.check.ts` 在 Obsidian 中走一遍 Orbit 的外观与自己的主题之间的选择；加上 `appParts` 中的一个名称，只运行那一部分。`npm run check:look` 说明安装包里的外观是否就是映射生成的那一个；修改方法见[模块说明](src/modules/ui/README.zh-CN.md)。

`node Obsidian/orbit/test/modules/comment/passages.app.check.ts` 在 Obsidian 中走一遍对选中文字的评论：几处原文、之后补充一处、重新选择一处、阅读视图和重启。加上 `--recovery`，检查公式不会被选成单个数字、第二个窗格不会沿用第一个窗格的选区、未发送的草稿可以编辑并重新选择原文，以及私密笔记不提供更换原文的操作。设置 `ORBIT_SHOTS=<folder>` 后，会在浅色和深色下按 1100 和 360 像素截图。

`node Obsidian/orbit/test/modules/editor/reading-marks.app.check.ts` 检查各模块在阅读视图中设置的标记：不同格式下标记是否落在指定文字上、嵌入其他笔记的笔记、来自别处的修改（没有一帧缺少标记）、链接、复选框与复制、远在下方的一处原文，以及在 1 MB 的笔记和 100 kB 的列表中窗口停顿多久。还按手机宽度检查徽标不会撑高行，无法确定原文位置时整块显示点状轮廓。`node Obsidian/orbit/test/modules/comment/reading.app.check.ts` 用真实的评论、一次重命名和一次重启按用户的操作走一遍，并在浅色和深色下截图。

## 同步与备份

撤销修改或选择冲突版本时，Orbit 会核对你目前的权限。例如，如果你已不再是维护者，就不能撤销对团队启动列表的修改。[权限检查的范围](../../docs/guide/lead-rules.zh-CN.md)

[Git 同步](src/platform/desktop/git-carrier/README.zh-CN.md)使用私有 Git 引用。收到的文件全部落盘后，工作分支和索引在没有本地提交或暂存修改时跟进共享提交。[同步保护](src/modules/guard/README.zh-CN.md)介绍私有文件夹、团队设置、删除核对、排除的笔记和本机版本恢复。

两台设备改了同一段时，打开**同步**，点击“核对 1 处冲突”来[对比两个版本](../../docs/guide/two-versions.zh-CN.md)。

## 任务评论

在个人工作区打开已保存的任务，在**评论**下方写下内容，点击**评论**就能发起讨论。要请 AlphainO 回答，请先在 `@` 列表中选中它再发送。它的回复会出现在同一段讨论里。点击“全部讨论”可查看其他讨论或发起新讨论。未发送的草稿保存在当前设备上。已删除的任务和从旧版导入的任务只能查看已有讨论。团队工作区暂不支持发表任务评论。

[评论模块](src/contracts/comment.ts)通过[条目弹窗](src/modules/detail/README.zh-CN.md)的扩展点提供 `comments`。要直接打开某条回复，调用 `detail.open`，将任务编号传给 `item`，将 `comments/comment:…` 传给 `at`。其他任务的评论不会在这里打开。

## 测量安装后的插件

在仓库根目录运行 `npm run --silent measure` 可得到 JSON 结果。命令比较[团队版基线](scripts/measure/size.ts)、当前[正式构建](scripts/build.ts)和不装社区插件的 Obsidian。统计安装文件的未压缩字节数，包含清单；产品源码按 JS、TS 和 CSS 的实际行数统计，包括尚未启用的模块，不计测试、工具和打包生成的副本。若本地仓库缺少基线提交，先获取测量脚本指定的版本。也可用 `--legacy <folder>` 指定从旧提交提取的 `Obsidian` 目录；命令会用摘要核对安装文件。

实机模式需要空闲的 Mac、Clang、Git 和 Obsidian 桌面端。它们使用[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)，每次新建配置文件和本地 Git 远端，使用相同的 1,000 篇合成笔记。不接受已有知识库的路径。以下参数接在 `npm run --silent measure --` 后：

- `--mode verify` 检查样本、交互和计数器，不报告性能。
- `--mode start` 交替跑三轮，每次先首次启动再重启。从进程创建时开始计时。首次启动包括打开和信任知识库。Orbit 读出任务就算响应；未装插件时以布局可用为准。索引完成后，连续观察到应用和子进程的 CPU 用量低达三秒，才认定这段时间已开始空闲，不以定时器触发为准。
- `--mode exercise` 加入 1,000 项任务，测到画面可见的时间及这段时间内渲染主线程上最长的任务。打开再关闭看板、任务弹窗和设置，比较循环 20 次前后保留的内存。未装插件时只测设置；旧插件没有统一的设置搜索。
- `--mode closed --variant legacy` 测一次十分钟的空闲。依次换成 `candidate` 和 `bare`，再分别用 `--mode board` 测新旧插件。空闲时间之外要另留准备和清理的时间。`--minutes 5` 只测五分钟，不据此估算十分钟。CPU 和唤醒次数涵盖应用进程及其已退出的子进程。文件读取和程序启动只统计渲染进程调用的接口，不是全系统事件。

首次启动时，三个环境中的笔记相同，都没有任务。在 `exercise`、`board` 和 `closed` 模式下，第二次启动会读取按各自原生格式创建的一千项任务。未装插件的基线只有笔记。安装空闲计数器时可能需要重新加载窗口，不能用空闲测量的记录比较启动时间。

每轮依次单独收集 legacy、candidate、bare 的空闲记录，测三轮。`--mode combine file1.json file2.json …` 会检查记录能否放在一起比较，再报告范围和中位数。打开看板时，基线仍用未装插件且未打开看板的记录。JSON 中，`overBare` 比较新插件各次结果与同轮基线的差，`absolute` 直接检查实测值，`worst` 是这些差值或实测值中的最大值。使用 `--check` 时，只要有指标超限或样本不足以判断，命令就会以失败状态退出。正式构建仍会检查每个文件各自的上限。

每次实测都要独占机器。如果有其他任务干扰，命令会以失败状态退出，把此前未受干扰的结果和 `rejected` 写入 JSON，不保留受干扰的样本。缺样本不等于零。只比较模式、时长、机器和输入摘要均相同的中位数和范围。安装包变小或启动变快，也可能是因为有些功能还没接入。
[项目](../../docs/guide/projects.zh-CN.md)只能关联共享文件夹。在团队中，只有维护者可以修改关联的仓库。[项目负责人和维护者](../../docs/guide/share-tasks.zh-CN.md#了解项目的事该问谁)可以调整项目人员、删除项目或从回收站恢复项目。智能体需要先征得确认，发布位置有冲突时无法向该位置发布。

[项目中的 GitHub](src/modules/forge/README.zh-CN.md)介绍如何查看议题和拉取请求、使用本机副本并把条目与任务关联起来。

## 代码放在哪里

`src/main.ts` 负责组装插件。各目录可以导入自身文件。[导入规则](scripts/policy.ts)列出了 Obsidian 提供的 CodeMirror 和 Lezer 包。这些包的导入规则与 `obsidian` 相同，构建时不打入插件。禁止重新导出外部包。各目录还可导入以下依赖：

| `src/` 下的目录 | 还可以导入 |
| --- | --- |
| `main.ts` | `kernel`、`contracts`、`platform`、`ui`、`shared`、模块注册表和 Obsidian |
| `modules/index.ts` | `kernel`、`contracts` 和模块实现 |
| `contracts/` | `kernel`。仅含数据的模块声明。 |
| `shared/` | 仅限 `contracts` 中的类型。只用标准 ECMAScript，不使用 DOM、Obsidian、Node 全局对象或三斜线引用。 |
| `kernel/` | `shared` |
| `platform/` | `kernel`、`contracts`、`shared`、Obsidian 和静态导入的 `fflate`。只有 `platform/desktop/` 可导入 Node 或 Electron。仅在桌面端从平台代码用路径为字面量的 `import()` 加载该目录的代码。边界检查拦截误写的 `import`、`import()`、`require`、宿主 `window.require` 和 `getBuiltinModule`，不追踪宿主别名或嵌套解构；手机端运行时由[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)中的模拟手机运行（`node Obsidian/orbit/test/e2e/lifecycle.mjs`）把关。 |
| `ui/` | `kernel`、`contracts`、`shared`、Obsidian、`preact` 和 `@preact/signals` |
| `modules/<id>/` | `kernel`、`contracts`、`ui`、`shared`，以及通过 `import type` 从 `platform` 导入的类型。禁止导入其他模块。 |
| `workers/` | `kernel`、`shared` 及 `contracts` 中的类型 |

- 契约： 新建 `src/contracts/<id>.ts`，放置仅含数据的模块声明和服务令牌。
- 模块： 新建 `src/modules/<id>/`，在对应的 `test/modules/<id>/` 中添加 `*.test.ts` 文件。在 `src/modules/index.ts` 中为该模块登记一项 `{ of, load }`。使用 ES 模块，显式写出导入路径的 `.ts` 后缀，只用 Node 可直接剥离类型的语法。
- 界面： 在模块的契约中声明视图、弹窗、命令、功能区图标、菜单项和代码块。[界面外壳](src/ui/shell/shell.ts)负责把它们放进 Obsidian，并随模块一起移除。操作通过 [`ui.host`](src/ui/host.ts) 的 `context.use(screens).open(view, input)` 打开已声明的视图或弹窗；该服务还提供当前打开的笔记，以及自行打开弹窗时所需的窗口。只有当操作此时此地能由这个人用这份输入执行时，才会提供对应的功能区图标、命令或菜单项；按下时会再问一次，如果答案变了，会说明原因。缺少输入时，会打开以该操作为 `main` 的弹窗，前提是弹窗接受已有的输入。视图必须有输入而保存的输入已不适用时，不会调用该视图：界面会说明找不到之前的内容，如果模块恰好有一个只读操作的功能区图标，就以它作为返回的入口。不属于当前工作区的内容从不提及名称：沿着 `when`、`when.module` 和 `needs`，由 [`belongs`](src/ui/belongs.ts) 给出唯一的答案。这类代码块保持纯文本，命令、图标和菜单项不注册，已保存的视图只显示 Orbit 的标志和一句中性的话，在内核得知工作区之前也是如此；视图的输入仍保留在布局中。菜单打开期间被撤下的菜单项会被拒绝，且不提及名称。带有 `needs: "note"` 的命令只在打开笔记时提供；它始终留在 Obsidian 的快捷键列表中，没有打开笔记时按下快捷键会说明缺少什么。`hotkey` 是命令最初的快捷键，除非其他命令已经在用，包括默认占用的快捷键。注册命令前，检查笔记权限的规则会收到当前笔记的路径。组件和 `screens` 只从 [`src/ui/index.ts`](src/ui/index.ts) 导入。标为 `at: "file"` 或 `at: "editor"` 的菜单项出现在 Obsidian 的菜单中，并收到 `{ path }`。需要就地说明的拒绝请用 `await` 接住，其余拒绝由界面外壳用短提示说明。[样例](test/ui/shell/sample.ts)包含以上每一种用法。
- 链接： 为只读操作声明 `way("link", openBoard, { id: "board.link" })`。[界面外壳](src/ui/shell/links.ts) 通过 `linkAddress(boardLink, input, context.workspace.name)` 生成 `obsidian://orbit?open=board`，并附上输入和仓库名。`readLink(boardLink, address)` 检查后返回输入，不符合时返回 `null`。`view` 参数最多容纳 8,000 个字符的 JSON。在 `replaces` 中保留 `obsidian://orbit-board` 等旧地址，用 `readOld` 转换旧参数。
- 位置： 声明里带 `rank` 的视图就是一个位置，数字小的在前；`place: "side"` 的排在主页面之后，在笔记旁边打开。[标题菜单](src/ui/parts/page/page.ts)、状态栏菜单、命令和恢复的标签页对“它在不在”只问同一个问题，所以条件只需声明一次：在模块或视图上写 `when: { alone: { id: "…" } }`，表示独自工作的人只有在那个模块开启时才有它。标为 `at: "places"` 的菜单项排在各个位置下面。有筛选或布局的页面在出现时和每次改动后调用 `screen.keep(look)`，并从 `screen.look` 开始。样子属于那个标签页：两个标签页从不共用，复制出来的有自己的一份，“返回”会恢复它。Obsidian 的布局里只有一个键，样子本身留在这台设备上，保留最近用过的 200 份。页面调用 `keep` 之前，这一行会在新标签页里打开下一个位置，不动原来的页面。弹窗、代码块和设置没有 `look` 和 `keep`。
- 设置： 在模块的契约中声明设置，为每个值写一句话（`says`），并注明位置（`at`）。文字来自[设置登记表](scripts/settings/register.jsonl)，问题、以前的设置和命令登记在同一目录，都由 `npm run check:settings` 检查。带 `first` 的设置还会出现在新设备只显示一次的首页上，之后它的 ID 记在 [`config.start`](src/contracts/config.ts) 的 `told` 中；必须等用户看过说明才能开始的事可以据此判断。命令使用其操作的名称；`needs: "note"` 表示只在打开笔记时提供，`hotkey` 是初始快捷键。
- 工作线程： 新建 `src/workers/<id>.ts`。辅助文件放在子目录中，只有直接放在 `src/workers/` 下的文件才会成为工作线程入口。平台代码将线程 ID 传给[工作线程创建函数](src/platform/worker.ts)，释放资源时终止线程。构建时用 gzip 压缩线程代码，再以 base64 嵌入 `main.js`。首次请求每个线程时，`fflate` 负责解压，即使手机不支持 `DecompressionStream` 也能使用。后续请求复用 Blob，不复用运行中的线程。[构建脚本](scripts/build.ts)在工作线程打包时将 `@earendil-works/pi-ai` 的环境辅助模块及三家模型 SDK 传输层替换为精简浏览器垫片，确保工作线程绝不导入 `node:*`、不读取 `process.env`、不绕过宿主重试且不打包未使用的 SDK 接口，一旦锁定版本、导出项或导入方发生变化即中止构建。
- 依赖： 检查许可证、手机端兼容性和打包体积。在根目录运行 `npm install --save-exact --ignore-scripts <name>@<version>`。开发工具加上 `--save-dev`。每个运行时导入只在所属层通过 `npm:<specifier>` 放行，为该边界添加测试，打入包的依赖有变化时运行 `npm run notices`，并一同提交根目录的包清单、锁文件与 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。

## 在笔记中选取名字

从 @ 菜单中选取名字只会插入名字，不会发出提问。如果列表还没跟上输入，按回车只会选取当前文字能立即匹配到的第一项；否则保留输入的原文。点击时始终选取点中的那一项。要提问，请点击等待中的名字旁的操作，或将光标放在该段正文中，按下 Command+Enter（Mac）或 Ctrl+Enter（其他平台）。在其他段落、标题、属性和面板输入框中，这个快捷键仍由 Obsidian 处理。粘贴的名字不会进入等待状态。在同一次会话中移动或重新打开文件时，只要名字还在原处，所在 Markdown 块里的问题也没有变化，名字就会继续等待。如果重新打开时名字已经不在，之后再粘贴它也不会恢复等待状态。画布卡片和表格单元格中不提供这类名字。笔记开头的属性区不显示斜杠菜单。

模块可以通过[编辑器契约](src/contracts/editor.ts)在段落下方显示面板。编辑笔记时，面板按 `id` 保留输入内容；如需重新绘制，请更改 `key`。绘制失败时，原处会显示一句简短提示，笔记内容不变。在编辑器更新期间调用的 `set()` 会在本次更新后生效。

## 本机诊断

如果 Orbit 暂时读不了记录，手机和电脑的设置列表都会在维护页旁显示提示。打开后可以看到哪些内容可能暂时看不到，以及这台设备是否需要更新。记录恢复后，提示就会消失。展开高级设置可以按本地时间或事件搜索本机日志。复制的反馈报告包含 Orbit 版本和全部近期记录的精确 UTC 时间，不限于搜索结果。重建缓存只会重建本机索引，不会改动笔记、草稿或设置。

在团队空间中，已验证的维护者可以在启用 Git 同步的电脑上打开**维护 → 高级 → 过期共享文件**。迁移完成后，先查看旧索引快照和长期不用的设备标记的路径与大小。取消会保留所有文件；确认后，Orbit 会在一次 Git 提交中移除列出的文件。文件、设备活动、权限或分支发生变化时，需要重新预览。清理只针对共享副本。`Collaboration/` 中的本机副本会保留，Git 历史中也有副本。笔记、账号数据、设置和未同步的修改都不会被清理。

每件事由发起它的模块发送一次 [`diagnostic`](src/contracts/system.ts) 事件。日志只保留预先定义的步骤和类型、耗时、数量与本机时间。事件里不要放消息正文、路径、姓名或凭据。本机只保留最近 500 条记录，退出时会保存尚未写入的记录。`system.recent` 最多返回 500 条记录，最近的排在前面，可以按功能、步骤、类型和时间筛选。`system.stats` 统计保留、待保存和因写满而跳过的条数。`system.flush` 保存待写入的记录。只有本人点击或按键才能调用 `system.copy-report`。

## 更新与恢复

维护页显示这台设备正在运行的版本。Orbit 对照官方发布说明和校验值核对已安装的文件。只有能看到跳转目标，而且目标是本项目的发布页或 GitHub 发布附件的 HTTPS 地址，才会跟随跳转。已核实的预发布版如果没有更新的正式版，就显示为当前版本。网络关闭时，检查会显示离线。

只有你按下重启按钮，Orbit 才会准备重启。等待时会说明还有哪些工作没完成，你可以取消。等了一分钟后，重启会暂停。对于操作和调度任务以外的工作，模块调用 `context.work.hold(reason)`，并在工作结束时调用返回的函数。重启前，Orbit 会保存打开的笔记和标签页布局，写入待保存的内容，并再次核对已安装的文件。

正常运行 30 秒后，Orbit 会在本机保留启动时读取的文件，无需联网。两次启动失败后，你可以按一下恢复上次可用的版本。每个文件都先写入同目录的临时文件，再改名替换原件，最后替换 `main.js`。恢复中断不会阻止启动。如果插件完全无法运行，请使用官方安装程序。
## 使用数据

默认构建不含发送模块、设置或接收地址。在本机做集成测试时，从仓库根目录运行 `npm run build -- --usage --out <folder>/orbit`。只有这种构建包含[发送模块](src/modules/telemetry/index.ts)，只向 `127.0.0.1:8411` 发送，不跟随重定向。[服务器](#使用数据服务器)需要的是匹配的 `<folder>/usage/<version>.json` 和 `<folder>/usage/<version>.map`，不是插件文件夹。

首次启动页会说明这个默认开启的开关。只有页面显示过开关并且已关闭，数据才会离开设备。Orbit 每天汇总发送使用次数和出错记录，从不包含笔记内容、姓名、标题或路径。在“设置 → Orbit in Obsidian → 维护”中关闭发送，可立即中止正在发送的请求并清除待发统计。“看看发送过什么”保留最近 30 天的消息。打开某一天可查看操作和模块的名称，展开“查看原文”可复制原始字节。Orbit 最多重试 14 天。若请求中途中断但可能已到达服务器，关闭发送或超过期限后只保留一条“可能已送达”的记录，不再重发。

## 使用数据服务器

[`server/telemetry/`](server/telemetry/pulse.ts) 是在维护者的机器上单独运行的程序，从不属于插件。两者只共用 `src/shared/usage.ts`，即每条消息在两端都要通过的同一个检查。它需要 macOS、Node.js 26 和一块专门存放消息的磁盘，并且只监听 `127.0.0.1`。

```sh
node Obsidian/orbit/server/telemetry/pulse.ts init /Volumes/<disk>/orbit-pulse
node Obsidian/orbit/server/telemetry/pulse.ts password
node Obsidian/orbit/server/telemetry/pulse.ts build <version>.json <version>.map
node Obsidian/orbit/server/telemetry/pulse.ts serve
```

前两个命令只需运行一次：建立存储，并为维护者页面生成口令，口令只显示这一次。`build` 在版本发布之前登记它，`serve` 开始接收。不带命令运行时，程序会列出全部命令。

`npm test -- telemetry` 运行它的测试。耗时较长的检查用 `node --test` 按文件名运行：[`disk.load.check.ts`](test/server/telemetry/disk.load.check.ts) 会拔出、调换并写满一个磁盘映像，[`flood.load.check.ts`](test/server/telemetry/flood.load.check.ts) 用大量请求冲击服务器，[`day.load.check.ts`](test/server/telemetry/day.load.check.ts) 汇总数据最多的日子。

## 第三方许可声明

[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) 由 `npm run notices`（[scripts/notices.ts](scripts/notices.ts)）根据 `main.js` 与 `src/workers/` 内嵌工作线程的 esbuild 元数据文件，加上 [scripts/notices/static.json](scripts/notices/static.json) 中的静态数据条目生成，并使用 [scripts/licenses.ts](scripts/licenses.ts) 中的共享许可证白名单。当声明过时或打入包的依赖缺少允许的许可证时，`npm run check:notices` 和 `npm run check:budgets` 会报错。

`src/shared/match/` 中内置的语言数据表不引入任何 npm 依赖，数据来自以下项目，完整英文许可证原文见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)：

- `src/shared/match/pinyin-data.ts`：收录自 Unicode 18.0.0 Unihan（<https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip>）的通用规范汉字（kTGH）及普通话读音（kTGHZ2013 与 kXHC1983），采用 `Unicode-3.0` 许可证。
- `src/shared/match/t2s-data.ts`：收录自 `opencc-js` 1.4.2 TSCharacters（源自 `opencc-data`，<https://github.com/nk2028/opencc-data>）的繁简对照，采用 `Apache-2.0` 许可证。

`skills/obsidian-skills/` 中内置的 Obsidian 格式技能（Obsidian Markdown、Bases 和 JSON Canvas）来自 `obsidianmd/obsidian-skills`，采用 `MIT` 许可证，版权归 Steph Ango（@kepano）所有；许可证原文见 `skills/obsidian-skills/LICENSE`，声明见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。
