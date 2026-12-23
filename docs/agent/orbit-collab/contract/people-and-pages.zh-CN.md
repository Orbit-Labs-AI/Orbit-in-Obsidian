---
added: 2026-12-23
---

# 成员和页面

[English](people-and-pages.md) | 简体中文

Orbit 怎样知道成员是谁，成员的名片和文件夹是什么，页面有哪些属性、由谁写，以及团队在正文之外为页面记录了什么，例如编辑权限。这些由 Orbit Identity 负责，其他插件都向它查询。谁能做什么见[权限](rights.zh-CN.md)页。[成员指南](../../../human/zh-CN/orbit-collab/pages.md)介绍成员看到的样子。

源码：`Obsidian/orbit-identity/src` 中的 `plugin.js`、`dialogs.js`、`team-admin.js` 和 `guide.js`；`Obsidian/orbit-collab-core` 中的 `identity-extension.js`、`page-people.js`、`note-attribution.js`、`people-drawing.js` 和 `member-folders.js`；`Obsidian/orbit-core/collab` 中的 `people.js`、`properties.js`、`document-metadata.js`、`document-facts.js`、`document-store.js`、`document-records.js` 和 `document-owners.js`；`Obsidian/orbit-core/node/git-config-stamp.js`

## 记录

| 记录 | 位置 | 由谁写 | 何时消失 |
| --- | --- | --- | --- |
| 成员名片 | 协作日志：`member`，以登录名为 ID | 成员自己的设备 | 不会 |
| 成员的文件夹 | `memberFolders` 中的 `<login>.json`，以及每个文件夹里的 `orbit-member-folder.json` | Identity | 不会自己消失 |
| 名单页面上的登录名 | `members` | Identity | 不会 |
| 属性 | 页面开头的属性区 | 成员、Agent 和 Identity | 随页面 |
| 页面的共享记录 | `tasksDb` 中的 `<YYYY-MM>/<login>--<device>.jsonl` | 文件名里的那台设备 | 不会 |
| 新手指南的状态 | 账户状态 `onboarding.v1`；本地存储 `orbit-guide` 和 `orbit-guide-progress` | 看过指南的那台设备 | 不会 |

每个位置的路径见[协作存储](store.zh-CN.md)。

## 成员是谁

1. 成员就是 Git 为这个知识库给出的 `user.email` 里的登录名。它必须是 GitHub noreply 地址：`<number>+<login>@users.noreply.github.com`，没有数字也可以。登录名按小写算。其他地址不代表任何人，也没有别的地方可以填写登录名。
2. 知识库必须是它所在 Git 仓库的最上层文件夹。
3. 登录名说明内容是谁写的，但不能证明身份：能改 Git 配置的人，也能换成别的名字。
4. 这些时候会询问 Git：启动时，窗口获得焦点而配置有变化时，点击**刷新身份**时，以及对话框发布名片或新建笔记之前。配置有没有变化由 `identityStamp` 判断：它看仓库、工作树、用户和系统各级配置文件，以及它们引入的所有文件的大小和时间。
5. 启动时，如果这个标记没变，上次的登录名立即有效；启动结束后再问一次 Git。
6. 没有登录名时，不会以任何人的名义写入。团队知识库，也就是有 `sync.json`、`access.json` 或 `protection.json` 的知识库，此时页面是只读的。

### Git 答不上来时

1. Git 命令失败，或者超过 5 秒，都不能说明成员是谁。只要标记还和上次回答时一样，上次的回答就继续有效：登录名、权限和打开的编辑器都不变。
2. 配置文件变了，或者还从未得到过回答时，在 Git 回答之前没有登录名。
3. 两种情况下都会再问 Git：先隔 5 秒、30 秒和 2 分钟，之后每 5 分钟一次。只有既没有仓库、又从未找到过登录名的知识库，才等到下次获得焦点。
4. 询问前后各取一次标记。如果中间变了，可能是有人刚换了账号，于是重新询问，总共最多 3 次。等着这个回答的写入，例如新建笔记，会被拒绝，不会用旧名字写出去。
5. 回答里没有 GitHub noreply 地址时，登录名立即失效。
6. 每种原因在诊断记录里只写一次 `identity.read-failed`；`kept` 说明登录名是否保留。

## 成员

1. 知道登录名并读完协作日志后，如果成员还没有名片，Identity 就写一张。名片的 `label` 是别名，起初就是登录名。
2. 名片只由成员自己的设备修改。旧别名随后进入 `aliases`，永久保留，所以用旧别名的提及仍能找到这位成员。
3. 别名有 1 到 60 个字符，可以是文字、数字、空格、`_`、`-` 和 `.`；以文字或数字开头，不以空格或句点结尾。它不能和其他成员的登录名、别名或旧别名相同，大小写和全角半角的差别不算。`all`、`所有人` 和 `everyone` 代表所有人，不能用作别名。
4. 两台设备把名片改得不一样时，这张名片暂时不算数，文件夹也保持原样，直到成员选定一个别名。
5. `getMembers()` 列出所有有名片的人（`joined: true`），以及名单页面上还没有名片的登录名（`joined: false`）。名单页面是 `scope.json` 里 `rosterSource` 指定的 Markdown 页面，Identity 读取其中表格第一列里用反引号括起来的登录名。名单不会给任何人名片或权限。
6. 成员的颜色在所有地方都一样：登录名按字母排序，轮流使用 10 种颜色。
7. 管理员是 Orbit Sync 核实过的 `maintainers`；Orbit Sync 没有给出回答时，用 `sync.json` 里的名单（见[团队文件](team-files.zh-CN.md)页）。这个文件读不出来时，沿用上次的名单，Identity 每 5 秒重读一次。

### 成员文件夹

```json
{
  "schema": 1, "login": "alice", "token": "<uuid>",
  "folders": {
    "member": { "path": "团队/Alice (@alice)", "pending": null },
    "weekly": { "path": "团队/Alice (@alice)/周报", "pending": null }
  }
}
```

1. 每位成员有两个文件夹，一个放任务，一个放周报。新文件夹建在哪里由设置 `memberRoot` 和 `weeklyFolder` 决定，名称通常是 `<alias> (@<login>)`。改动设置不会移动已有的文件夹。
2. 成员自己的文件夹在启动时创建，并带有 `个人看板.md` 和 `任务与待办.md`；其他成员的文件夹，在有人第一次给他派任务时创建。
3. 文件夹里的 `orbit-member-folder.json` 写有成员的登录名，`token` 又和上面的记录一致，这个文件夹才属于这位成员。没有这个文件的文件夹，无论叫什么名字，Identity 都不会接管；不是它写的 `个人看板.md` 也一样。
4. 文件夹移动后，会凭这个文件找到并更正记录，移到隐藏、私有和归档文件夹里的除外。自己的文件夹由成员的设备更正，其他人的由维护者的设备更正。如果两个文件夹里的这个文件相同，Identity 就停下来，两个都不动。
5. 换了别名后，成员自己的设备会给名称以 `(@<login>)` 结尾的文件夹改名。改名用的是 Obsidian 自己的重命名，所以链接会跟着更新。如果新名称已被占用或被排除，或者上一次改名还没完成，这个别名会被拒绝。
6. 除此之外，别名立即生效，文件夹随后改名。如果 Obsidian 没有开启自动更新内部链接，或者还没读完所有笔记的链接，或者链接到这个文件夹的某个页面成员不能编辑，或位于被排除的文件夹里，改名就要等。打开的笔记会先保存。Identity 在 15 秒后重试，之后每次间隔加倍，最长 5 分钟。
7. `pending` 记下已经开始的创建或改名。中断之后，下一次尝试会把它做完。
8. 如果 `scope.json`、Identity 的设置或 Obsidian 的排除规则包括这些文件夹，就不在那里创建任何内容，状态里会写明是哪条规则。

## 七个属性

| 属性 | 内容 | Orbit 何时写 |
| --- | --- | --- |
| `added` | 页面创建的日期 | 新建页面时 |
| `updated` | 最近一次改动的日期 | 新建页面时，以及正文或人员变化时 |
| `Author` | 写过这个页面的所有人的登录名；`agent` 代表 Agent | 写入创建页面的人和编辑正文的人 |
| `Owner` | 负责这个页面的成员的登录名 | 写入创建页面的人；移交时更新 |
| `Agent` | 参与过这个页面的 Agent，例如 `Pi · Opus 5.5` | 写空列表；由 Agent 自己填 |
| `Reviewer` | 审阅这个页面的人的登录名 | 新建页面时写入创建的人 |
| `Types` | 这是什么页面，取自 `PAGE_TYPES`，例如 `Plan` 或 `Meeting` | 写空列表 |

1. 给人看的页面有全部七个属性才算完整，成员的任务页也一样（`human` 和 `member-board` 两类）。`agent-file` 是 Agent 文件夹或分栏视图智能体分区里的页面，只需要两个日期。
2. 空的 `Author` 也是一种回答：不知道作者是谁。Orbit 从不根据 `Author` 猜所有者，也不根据文件猜日期。
3. `Owner` 只写一位成员，不能是 `agent`。缺少它，或者它不是登录名时，页面没有所有者。
4. Orbit 不在页面里保存别的属性，其余内容在[共享记录](#页面的共享记录)或协作日志里。只有文档任务有更多属性（见[任务和提及](tasks.zh-CN.md)页）。
5. 成员和其他插件可以添加任何属性。`editor-width` 设置这个页面的正文宽度，从 0 到 100。

### 属性怎样写入

1. `plan` 算出新的属性。它只改两行 `---` 之间的内容，下面的正文一个字节也不变。结束行也可以是 `...`。结束行后面多出的空格和制表符不影响读取，与 Obsidian 1.16.2 起的读法一致；Orbit 写入属性时会去掉它们（`orbit-core/markdown/frontmatter.js` 的 `closesFrontmatter`）。Orbit 写的行，换行符和属性区的第一行相同。
2. Orbit 认识的属性排在前面，顺序见 `ORDER`。其他属性跟在后面，各行保持原样；Orbit 读不懂的排在最后。
3. 在 Orbit 认识的属性里，日期写成 `YYYY-MM-DD`，列表每行一项，登录名用小写、不带 `@`。空的属性会去掉，除非页面必须有它。
4. 不能确定含义的值，例如 `11/10/2026` 或不是登录名的名字，保持原来的写法。
5. 有这些情况时什么都不写：同一个属性出现两次；有一行不是属性；有注释，写在 Orbit 不认识的属性后面的除外；Excalidraw 绘图；属性超过 2,000 行。成员会看到是哪个页面、什么原因。
6. **规范文档属性**整理一个页面，并用 `added` 补上缺少的 `updated`。**规范全部文档属性**先列出会改什么，由维护者决定是否应用。其他缺少的内容只列出来。
7. 维护者的设备每次会话向 Obsidian 登记一次这些属性的类型，这样 Obsidian 会按这种写法提示。

### 新页面

1. Obsidian 或插件在这台设备上创建（`Vault.create`）、而 Git 还不认识这个名称的页面，算作成员创建的。拉取、导入或其他程序带来的页面不算。
2. 这样的页面会得到缺少的属性，`agent-file` 只得到日期。已经写明作者的页面，无论用哪种写法，都保持原样。
3. 正文里没有属性时，新属性通常从一开始就写在里面；否则 1.5 秒后补上。模板在 5 秒内又去掉的属性，会再补一次。
4. Identity 还没准备好时，例如协作日志或分栏视图还在加载，会再试 10 次，每次间隔 1.5 秒，期间页面改名也没关系。之后状态里会列出这个页面，直到有人补上属性。
5. 这些地方不写属性：隐藏、私有和归档文件夹，设置或 Obsidian 排除的文件夹，协作存储，任务页和绘图，以及成员无权创建页面的地方；`autoAttributeNewNotes` 关闭时也不写。
6. `document.create` 为 Agent 创建页面：`Author` 是 `agent`，`Owner` 是它所服务的成员。使用 `authorship: "operator"` 时，作者改为这位成员。内容里已经写明的保持不变；`agent-file` 不记录人员。

### 谁编辑了页面

1. 成员在获得焦点的编辑器里，在属性下面输入、粘贴、移动或删除文字，才算编辑。改动属性不算，Orbit Sync 或其他插件的改动也不算。
2. Identity 记住第一次编辑之前的正文，在最后一次编辑 1.5 秒后比较。正文不同，就把登录名加进 `Author`，并把 `updated` 改成今天。
3. 正文恢复原样时，例如撤销之后，这些改动也会撤回。期间没有人动过属性，属性就和原来完全一样；否则只撤回成员自己的名字和日期。
4. 这些情况下重新开始比较：页面关闭过，30 分钟没有编辑，换了账号，或者正文被外部改动，例如拉取。
5. 成员正在用输入法组字，或光标在属性里时，写入最多等 20 秒；焦点在属性面板里时，最多等 2 分钟。超过之后，到下一次编辑时再写。
6. 只更新日期的情况：有属性的 `agent-file`，被 `scope.json` 排除的页面，以及 `Author` 里有不是登录名的内容。最后一种情况，状态里会列出这个页面。
7. 完全不写的情况：[新页面](#新页面)第 5 条里的地方，模板，已启用的规则不让成员编辑的地方，以及自身权限不让成员编辑的页面，无论规则是否启用。

### 修改页面上的人员

1. 页面里的字段和 `document.author`、`document.authors`、`document.reviewers`、`document.owner` 这些请求，做的是同一件事。已输入的文字会先保存。如果某个窗格显示的还是拉取之前的正文，修改会被拒绝。
2. 写入的那一刻会再次检查账号、这个路径上的页面、它的所有者和权限。有一项变了，就什么都不写。
3. 在选择器里只应用成员自己添加或移除的人。同事在此期间添加的人保留。
4. 只能添加成员；`agent` 只能加进 `Author`。已离开团队的人会一直留着，直到有人移除。
5. 移交时先写共享记录，再写页面，所以受限的页面一刻也不会放开。

## 页面的共享记录

| 字段 | 内容 | 没有记录时 |
| --- | --- | --- |
| `permission` | `team`：所有人都能编辑；`participants`：所有者、编辑者和负责人；`owner`：只有所有者 | `team` |
| `editors` | 最多 100 个登录名 | 没有人 |
| `priority` | `none`、`low`、`medium`、`high` 或 `urgent` | `none` |
| `assignees` | 最多 100 个登录名 | 没有人 |
| `waiting` | 只由以前的所有者指派的人；页面受限时他们不能编辑 | 没有人 |
| `decisionId` | 属于这个页面的一项决策 | 无 |
| `documentId` | 整个页面的编号，第一次有内容引用它时写入 | 无 |

每次改动是一行。设备只往自己的文件里追加，每台设备都从所有人的行里算出记录。

```json
{
  "schema": 1, "eventId": "<uuid>", "kind": "doc-meta", "op": "update",
  "doc": "<uuid>", "path": "Notes/Plan.md",
  "at": "2026-12-23T08:00:00.000Z", "seq": 1, "actor": "alice", "device": "<device>",
  "after": "<32 digits>", "gone": "", "patch": { "permission": "owner" }
}
```

- `op` 是 `update`、`move`（`from` 是旧路径）、`owner`（移交，带有 `from` 和 `to`）、`delete` 或 `restore`。
- `doc` 是记录的 ID。`after` 是写的人最后看到的那一行的 SHA-256 的开头。`gone` 是上一个用这个名称的页面离开时的提交；没有过这样的页面时是 `""`。
- 只有 Git 在 `path` 上记着的页面和写的人那台设备上的不是同一页时，行里才有 `ahead`：`{ "head": "<commit>", "to": "<path>", "by": "<login>" }`。`head` 是那台设备读过的最后一次提交。`to` 是 Git 记着的那一页当时已经去了哪里，已删除时是 `""`。`by` 是这位成员。

### 读取

只用 `readDocument(app, path)` 读取。它给出上面的字段、来自页面 `Owner` 的 `owner`、随答案变化的 `revision`（没有记录时是 `""`），以及 `state`：

| `state` | 何时 |
| --- | --- |
| `loading` | Identity 正在启动，记录还没有全部读完，还不知道谁是管理员，或者 Obsidian 还没读到一个受限页面的属性 |
| `ready` | 此后 |
| `absent` | Identity 未启用；只看页面本身 |

1. `state` 是 `loading` 时，`permission` 是 `owner`。忘了看状态的调用方只会多拒绝，不会多放行。
2. 维护者文件读不出来时，没有限制的页面是 `ready`；其他页面仍是 `loading`，并带有 `waitingForAdmins`。
3. 第一次完整读取之后，读取失败不会收回任何内容：继续用上次的答案，2 秒后重读，再隔 10 秒，之后每 60 秒一次。一次拉取带来的内容要么全部算数，要么都不算。
4. 被截断或损坏的行会跳过，并报告一次（`documents.lines-skipped`）。这个构建版本不认识的 `permission` 按 `owner` 处理。
5. Obsidian 读不出页面的属性时，例如同一个属性出现两次，仍由上次知道的所有者负责；没有的话，由正文里写得明确的那位负责。都没有时，受限的页面只对管理员开放。

### 保存

1. `saveDocument(path, patch, { revision })` 重新读取记录，检查，并在这一行写到磁盘后才返回。
2. 这些情况会拒绝：账号变了；页面已不在 `path`；`revision` 不是最新的；没有权限做这项修改；字段或值无效。
3. 选择 `participants` 或改动它的编辑者时，也会记下当时显示的负责人。负责页面的人没见过的指派，不带来权限。写有 `assignees` 的每一行也写明还有谁在等确认。
4. 改名和删除在这台设备上立即算数。磁盘拒绝写入这一行时，2 秒后重试，再隔 10 秒，之后每 60 秒一次，Identity 卸载时再试一次。

### 谁的行算数

一行只有写在以它的 `actor` 命名的文件里才算数。一个人关于自己的说法不能作为证明：这些行有多种解释时，以放行最少的为准。

| 行 | 谁写的算数 |
| --- | --- |
| `permission`、`editors` | 页面的所有者和管理员；以前的所有者，限于移交之前 |
| `owner` | 移交页面的人，或管理员 |
| `assignees`、`waiting`、`move`、`delete` | 当时能编辑页面的人 |
| `priority`、`decisionId`、`documentId`、`restore` | 所有人 |

1. 以前的所有者只能收紧。页面到达现任所有者手里的每一种可能都单独计算，取最严的结果。所以没有人能靠声称页面曾经属于自己来放开它。
2. 因此，页面换了所有者，限制仍然保留。以前的所有者移除的编辑者仍然不能编辑；只有以前的所有者加入的编辑者，要等新所有者重新指定。管理员移交页面时，每个人的权限都不变。
   - 只由以前的所有者指派的负责人转到 `waiting`。判断权限的函数都不读这个列表。页面和其中的待办仍留在这位成员的列表里，在看板和页面的权限对话框里带有标记。
   - 所有者或管理员在对话框里确认他或把他设为编辑者，能编辑页面的人再次指派他，或者页面对团队开放，他就又是负责人。
3. 下一次改动 `permission` 或 `editors` 时，会按页面显示的样子把两项都记下来，此后就以它为准。管理员把别人的页面限制为仅参与者编辑时，总会一并记下当时显示的编辑者，所以页面移交后他们仍能编辑。
4. 手工填写的所有者从头开始：以前的所有者的设置不再算数。
5. 可能的情况超过 200 种时，页面按 `owner` 处理，直到所有者或管理员重新选择。
6. 一行总排在它的 `after` 所指的那一行之后，无论时钟怎么说。只有其他行之间才按时间排列。
7. 一行按作者写它时的身份算，不看现在的管理员名单。当时的身份无从得知时，这一行只能收紧页面，不能放开。

### 记录怎样跟着页面

1. 在 Obsidian 里改名时，那台设备写一行 `move`。由 Git、Agent 或在 Obsidian 之外改名的，从 Git 历史里找出（见[文档生命周期](lifecycle.zh-CN.md)页）。
2. 记录属于写这一行时用着这个名称的页面，不属于名称本身。使用旧名称的新页面从头开始，没有这份记录。
3. `gone` 不靠时钟就能分清两者；改名还没提交时，靠 `ahead` 分清（见[认出是哪一页](lifecycle.zh-CN.md#认出是哪一页)第 4 条）。没有 `gone` 时，按时间判断。
4. 改名后的页面还没到达一台设备时，原处的页面在那里保留这份记录，所以限制中途不会放开。
5. 通过 Orbit 删除时写一行 `delete`，下一个同名页面从头开始，没有这份记录。原来的页面回来时，`restore` 会把记录连同 `documentId` 一起带回来。
   - 如果同一时间有人给这个页面改了名，页面以新名称留了下来，这次删除就不算数，不管是在 Obsidian 里还是用 Git 改的名。等它在新名称下也被删除，这份记录才关闭。
   - 新页面与被删除的页面相似、Git 因此报告为改名时，新页面不会得到这份记录。
   - 在下一次提交之前删除又重新写的页面，在 Git 看来是同一个页面。以后在 Obsidian 之外改名时，它会重新带上这份记录。
6. 只凭这些行，分不清一个页面是删除后重新写的，还是有人手工改了它的 `Owner`。如果管理员限制过它，限制会保留，直到所有者或管理员修改。

Orbit Sync 提交时按同样的规则判断，依据是已提交的行（`foldDocuments`；见[团队文件](team-files.zh-CN.md)页）。

## 新手指南

1. 指南会自动打开：成员的名片不到 1 天时，以及团队文件没有写明维护者的知识库里。它会等 Orbit Sync 完成第一次同步。
2. 对其他人，`onboarding.v1` 直接记为 `existing`，不打开任何内容。
3. 指南打开时这个值是 `shown`，关闭后是 `done` 或 `dismissed`。没有关闭过的指南，下次启动时会再打开。这对账户的所有设备都有效。
4. 指南走哪条路线、导览看过哪些地方、是否选择先一个人使用，只保存在这台设备上。

## 错误

| 成员看到的文字 | 何时出现 |
| --- | --- |
| **Orbit 读取 Git 配置时，配置正好被修改。稍后会自动再读一次。** | Git 答不上来时，第 4 条 |
| **请先把 Git 邮箱设为 GitHub noreply 地址并刷新身份，再写入。** | 没有登录名时写入 |
| **此别名属于另一位成员，或与其用户名、历史别名相同。请选择唯一的别名。** | 成员，第 3 条 |
| **文件夹重命名待完成：{error} Orbit 会自动重试。** | 成员文件夹，第 6 条 |
| **无法确认文件夹归属。Orbit 不会接管手动创建的文件夹：{path}** | 成员文件夹，第 3 条 |
| **{path} 的属性保持原样，原因是{reason}。请手动修正。** | 属性怎样写入，第 5 条 |
| **Orbit 未能及时为 {path} 添加属性，笔记内容已保留，请手动补充属性。** | 新页面，第 4 条 |
| **保存前，这篇笔记被移动或替换，或者你的账号变了。没有修改任何内容，请重新打开笔记再试。** | 修改页面上的人员，第 2 条 |
| **文档权限还在加载，请稍等片刻再试。** | `state` 是 `loading` 时写入 |
| **此文档的优先级或权限刚刚被修改。请查看当前值后重新保存。** | 保存，第 2 条：`revision` |
| **只有所有者可以修改权限。** | 保存，第 2 条：权限 |

请求还会得到代码 `NOT_READY`、`FORBIDDEN`、`CONFLICT`、`NOT_FOUND` 或 `INVALID_ARGUMENT`。

## 接口

其他插件每次操作都重新取 `app.plugins.plugins["orbit-identity"]?.api`。`version` 是 1。卸载后 `api` 就没有了；有人留着的那一份不再给出成员，并以 `NOT_READY` 拒绝。

| 名称 | 给出什么 |
| --- | --- |
| `getActor()` | 成员的登录名，或 `null` |
| `getMembers()`、`membersReady()`、`membersRevision()` | 成员，带有 `id`、`label`、`aliases` 和 `joined`；名单是否完整；每次变化都会增大的数字 |
| `admins()`、`isAdmin(login)` | 管理员；这个登录名是否是管理员，不填则看成员自己 |
| `refresh({ identity: true })`、`currentRefresh()` | 重新询问 Git 并读取协作日志；正在进行的那次读取 |
| `problems()` | Identity 状态里列出的问题，以文字给出 |
| `deviceId()`、`build` | 这台设备的 ID，本地存储保存不了时只在本次会话有效；构建版本 |
| `preferences()`、`memberRoot()` | 整套插件的语言；新成员文件夹所在的位置 |
| `renderPerson()`、`personColor()`、`pickMember()`、`pickMembers()`、`openMember()` | 成员的圆形头像和颜色；选择器；在看板里显示这位成员 |
| `properties` | `properties.js` 的函数；`plan(text, { path })` 会自己找出分区 |
| `request()` | [Agent 的请求](../agent-bridge-reference.zh-CN.md) |
| `access`、`moves`、`documentLifecycle`、`references`、`reviews`、`comments`、`workspace` | 另有专页的部分：[权限](rights.zh-CN.md)、[文档生命周期](lifecycle.zh-CN.md)、[页面审阅](reviews.zh-CN.md)、[评论](comments.zh-CN.md)、[任务和提及](tasks.zh-CN.md) |

读写协作日志记录的函数见[协作日志](journal.zh-CN.md)。页面的共享记录用 `document-store.js` 里的 `readDocument(app, path)` 和 `taskStoreOf(app)`；后者给出 `saveDocument`、`ownerChanged`、`documentRemoved` 和 `documentReturned`。

| 事件 | 说明 |
| --- | --- |
| `orbit-identity:loaded` | `api` 已经可用，但协作日志还没读 |
| `orbit-identity:changed` | 登录名、问题、管理员、成员或某项设置变了，或者 Identity 已卸载。只是获得焦点不会发送 |
| `orbit-documents:changed` | `paths` 里的页面，共享记录给出了新的答案；`paths` 是 `null` 时，任何页面都可能变了 |
| `orbit-access:changed` | 规则、管理员、登录名或共享记录变了，请重新询问 `access` |
| `orbit-identity:preferences`、`orbit-language:changed` | 语言变了 |

`startupScheduler(app).when(step)` 等待启动到达某一步：`identity:actor`、`identity:journal`、`identity:workspace` 或 `identity:reminders`。这一步的工作失败了，也算到达。卸载会把四步都收回。

## 旧版本

- 0.1.0-dev.16 及之前，页面的所有者写在 `orbit_owner`，审阅人写在 `orbit_reviewers`，Agent 的页面带有 `origin: agent`。新属性缺少时，Orbit 仍读取它们。`document.normalizeAll` 加上 `final: true`，会为整个知识库一次性迁移；没有所有者的页面，这时以 `Author` 里的第一位成员为所有者。
- 更早的有 `orbit_author`、`author`、`authors`、`agent` 和 `agents`。Orbit 下次写属性时，会把它们并入 `Author` 和 `Agent`，除非其中有不是登录名的值。
- 0.1.0-dev.19 及之前，共享记录的字段写在页面里：`orbit_permission`、`orbit_editors`、`orbit_priority`、`orbit_assignees`、`orbit_decision` 和 `orbit_document_id`。记录里没有某个字段的值时，页面里的仍然算数。
- 0.1.0-dev.20 到 0.1.0-dev.22 写的行没有 `doc`、`after`、`gone` 和 `ahead`，仍然算数；这些版本能读所有的行，但不会据此阻止任何人编辑页面。
