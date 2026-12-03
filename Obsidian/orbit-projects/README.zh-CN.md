# Orbit Projects

[English](README.md) | 简体中文 · [产品指南](../../docs/human/zh-CN/orbit-collab/projects-and-github.md) · [智能体规范（英文）](../../docs/agent/orbit-collab/README.md)

> **套件版本。** Orbit Projects 0.0.1 随 Orbit Collab 0.0.9 发布；面向 0.1.0 的开发版逐步扩展它，0.1.0-dev.12 重绘了项目视图并加入下文所列功能。端到端场景 `projects` 在真实的 Obsidian 中运行它，对接的是套件自带的本地 GitHub API 模拟服务，而不是 GitHub 本身。

把团队库中的项目文件夹绑定到 GitHub 仓库，让库像开发跟踪工具一样使用：成员在 Obsidian 的项目视图中查看仓库的议题和拉取请求（按 GitHub 自己的渲染结果显示），用自己的 GitHub 账号审阅拉取请求、一步完成常用操作，在 Orbit 通知中得知哪些拉取请求在等自己审阅，并把库中的最终页面以拉取请求的形式发布到仓库。工作文档和流程仍留在库中。

Orbit Projects 是套件中唯一以成员账号与 GitHub 通信的插件。**从 GitHub 读取的内容不会写入库**：列表、条目和审阅请求只保存在各设备上，因此没有权限的成员看不到私有仓库的标题，任何读取都不会变成提交。

- [要求与安装](#要求与安装)
- [绑定项目（维护者）](#绑定项目维护者)
- [连接 GitHub（每位成员）](#连接-github每位成员)
- [项目视图](#项目视图)
- [议题或拉取请求](#议题或拉取请求)
- [Orbit 通知中的审阅请求和动态](#orbit-通知中的审阅请求和动态)
- [发布页面](#发布页面)
- [命令与键盘](#命令与键盘)
- [供其他插件和智能体使用](#供其他插件和智能体使用)
- [设置与数据](#设置与数据)
- [开发与测试](#开发与测试)
- [限制](#限制)

## 要求与安装

- **Obsidian 桌面版 1.5.0+**（1.11+ 才能把粘贴的令牌保存在 Obsidian 的密钥存储中），以及配套的 [Orbit Identity](../orbit-identity/README.zh-CN.md)：它确定成员身份（`getActor`）和库的维护者（`isAdmin`）。不支持移动端。[Orbit Notify](../orbit-notify/README.zh-CN.md) 显示审阅请求和动态；[Orbit Board](../orbit-board/README.zh-CN.md) 接收你从条目创建的任务。
- 每位成员一个 GitHub 账号。成员连接之前不会读取或发送任何内容。
- 在仓库根目录运行 `node Obsidian/orbit-collab-core/build.mjs` 构建，然后运行 `bash Obsidian/orbit-projects/install.sh /库的绝对路径`。安装脚本把 `main.js`、`manifest.json` 和 `styles.css` 复制到 `.obsidian/plugins/orbit-projects/`，不会启用任何插件。
- Obsidian 启动时不等待 Orbit Projects：它一次读取设置、绑定和库中的团队文件，立即显示功能区按钮，其余部分在你第一次使用时才加载。

## 绑定项目（维护者）

绑定关系保存在团队文件 `Tools/obsidian/projects.json`（`Tools` 大小写不限），Orbit Sync 在成员设备上保护该文件：

```json
{ "schema": 1,
  "projects": { "orbit": { "name": "Orbit", "folder": "产品与研发/Orbit", "repo": "Orbit-Labs-AI/Orbit" } } }
```

- 项目标识为 1 到 40 个小写字母、数字或连字符；`name` 为 1 到 60 个字符；`folder` 是库中的文件夹，末尾不带斜杠，不能在 `Archive/`、隐藏文件夹或协作存储中；`repo` 为 `owner/name`；`docs`（可选）是发布页面所在的仓库文件夹。没有 `docs` 时，页面放到团队仓库存放给人看的页面的位置：正文以中文为主时放在 `docs/human/zh-CN/`，否则放在 `docs/human/en-US/`。最多 50 个项目、16 KiB。无效的文件不绑定任何项目，在设置页说明原因，并在诊断中记录一条 `projects.invalid` 警告。
- 维护者可在 **设置 → Orbit Projects → 项目** 中添加、编辑和移除绑定，也可在任意库内文件夹（包括 Orbit Split View 的文件夹切换图标）上右键选择 **绑定 GitHub 仓库…** / **编辑仓库绑定…**，或使用视图中的 **项目操作** 菜单，或由智能体发送 `projects.set`。移除绑定前会先确认；保存时会保留对话框打开期间其他维护者新增的绑定。已绑定的文件夹在右键菜单中还提供 **打开项目工作区**。文件按标识排序写入，两处修改可以按键合并。
- 在维护者的设备上，重命名或移动已绑定的文件夹会同步更新绑定。文件夹不存在的绑定在设置页和视图中显示为失效。
- **GitHub API 地址**（默认 `https://api.github.com`，或 GitHub Enterprise 地址）只保存在本设备的本地存储中（`orbit-projects:apiBase`），从不写入共享的 `data.json`，因此同步的文件无法把其他成员的令牌引向不受信任的主机。使用自定义主机前，须先在本设备上确认，之后才会发出请求。

## 连接 GitHub（每位成员）

默认（`source: "auto"`）情况下，Orbit Projects 使用与你在库中的身份（`getActor()`）相符的 GitHub 凭据连接，在几秒内依次尝试：

1. 本设备密钥存储中你的令牌（Obsidian 1.11+）。
2. 与 `@<actor>` 相符的 GitHub CLI 账号（`gh auth token --hostname github.com --user <actor>`，其次是当前登录的 `gh` 账号）。
3. 不弹出提示的 Git 凭据助手（`git credential fill`，`GIT_TERMINAL_PROMPT=0`）。

都不相符，或者你想在这台电脑上指定方式时，可通过 **连接 GitHub…**（设置页、项目视图或命令）为你的账号在本设备上保存选择（`orbit-projects:device:<actor>`）：

- **自动（推荐）**：按上面的顺序查找。
- **粘贴令牌**：按你的账号保存在本设备的 Obsidian 密钥存储中（`orbit-projects-github-<login>`），并与粘贴时的 API 地址绑定，重启后仍然有效。没有密钥存储时只在本次会话有效。
- **使用 GitHub CLI** 或 **使用 Git 凭据**：在本设备上固定使用 `gh` 或 `git credential fill`（仅支持 `https://api.github.com`；Enterprise 服务器请粘贴令牌）。

细粒度令牌需要 **Metadata**、**Issues** 和 **Pull requests**（读取；评论、审阅和使用一步操作需要写入）、**Contents**（读取；发布需要写入），以及 **Checks** 和 **Commit statuses**（读取，用于检查标记）。

“连接 GitHub”对话框的按钮在执行时显示忙碌状态，账号不一致时用提示条说明。GitHub 登录名与你在库中的身份不同时（例如使用个人 GitHub 账号），Orbit Projects 会询问是否允许在本设备上使用该账号，并在视图和设置页同时显示两个账号（`TeamHub @actor · GitHub @viewer`）。每个请求都带有 `User-Agent: Orbit-Projects/0.1.0`，遇到 `403` 时说明原因（请求次数上限、SAML SSO、令牌权限或资源限制、无权访问仓库）。网络短暂中断后，连接会在几秒到几十秒内自动恢复，其间仍显示为已连接；确定无法连接的回答（令牌无效、账号不符、没有凭据）则等待五分钟，除非你手动重试。刷新从不重新验证账号。令牌绝不会进入 `data.json`、日志、诊断记录或错误信息。

## 项目视图

用功能区按钮 **打开 Orbit 项目**（文件夹图标）、命令 **打开项目** 或已绑定文件夹的 **打开项目工作区** 打开。从功能区或命令打开时，你正在查看的条目保持打开。

- **第一行：** 项目切换、带数量的 **拉取请求**、**议题** 和 **已发布** 标签、筛选框、更新状态（点击即刷新）、**项目操作** 菜单（在 GitHub 上打开、项目文件夹、绑定）以及 **新建拉取请求** 或 **新建议题**。
- **第二行：** **与我相关** 或 **所有人**，**未关闭**、**已关闭** 或 **全部**，默认分支的检查状态，项目文件夹，以及（只在你的 GitHub 登录名与库中身份不同时）两个账号。
- **与我相关** 保留你创建的、分配给你的、请你审阅的条目，以及本设备所知你审阅过的拉取请求，因此你通过之后该行仍会保留。
- **先用本设备的数据。** 打开项目时立即显示这台设备上次保存的列表，再在后台更新；没有保存时先显示占位骨架，第一页一到就显示，后面的页面陆续补上。拉取请求行显示审阅标记和检查标记，检查标记随 CI 更新。
- **查看时保持最新。** 视图可见时每分钟在后台核对一次列表，回到窗口或网络恢复时也会核对；视图隐藏时不发请求。刷新时已显示的行留在原处，顶部显示一条细进度线。“5 分钟前”这类时间会自动更新。
- **失败与上限。** 刷新失败时，在原有的行上方说明原因并提供 **重试**；没有可显示的行时提供 **重试** 和 **连接 GitHub…**。离线或接近 GitHub 的请求上限时，后台更新暂停并用提示条说明，已保存的列表继续显示，你自己的操作仍会发送。
- **已发布** 列出项目中已发布的页面：依据团队存储中的发布记录；0.1.0 之前发布、还没有记录的页面，依据它的 `orbit_published` 属性。每行显示与发布一致还是发布后已修改（该行提供 **发布到仓库…**），以及拉取请求是否仍未关闭。

## 议题或拉取请求

条目在同一视图中打开。标题和状态立即显示；正文、对话、审阅和检查同时加载，拉取请求的改动文件在你展开时才加载，并以差异视图显示。

- **显示的内容。** 来自 GitHub 自己的 HTML，只保留文字元素（段落、标题、列表、不可勾选的任务框、代码、引用、表格、强调、`details`）。链接在浏览器中打开；图片变成带替代文字的链接；其他来自 GitHub 的内容一律丢弃。GitHub 文字从不交给 Obsidian 的 Markdown 渲染器，因此不会触发库内嵌入、插件代码块或远程图片。
- **侧栏** 显示状态、审阅者、负责人、标签、分支和改动，以及引用该条目的看板任务和项目文件夹中链接到它的笔记。
- **评论、通过和需修改。** 每次发布前确认一次：“以 @账号 的身份发布到 GitHub？”。确认后立即显示为待发送；GitHub 拒绝时，这条内容保留下来并提供 **重试** 和 **编辑**。未发出的草稿按条目保存在本设备上。没有合并按钮。
- **一步操作** 在条目菜单中：**分配给我**、**请求审阅**、**标为可审阅**、**关闭** 或 **重新打开**、**添加标签** 和 **移除标签**。每个操作发送前都会确认；完成后，条目和列表会像评论或审阅之后一样从 GitHub 重新获取。
- **创建任务** 会创建一个看板任务，标题为 `审阅 owner/repo#12`（议题为 `跟进 owner/repo#12`），描述中放一个指向该条目的实时卡片链接。GitHub 上的标题从不复制进库；已有任务的条目不会再创建第二个。
- 拉取请求的 **检查** 在运行中且条目可见时，每 30 秒刷新一次。

## Orbit 通知中的审阅请求和动态

- **审阅请求。** 已绑定仓库中请你审阅的拉取请求会出现在 Orbit 通知待办的 **审阅** 分组中，带有“请你审阅”标签和 **打开条目** 按钮，即使项目视图没有打开。Obsidian 在前台时，Orbit Projects 最多每五分钟询问一次 GitHub；连接时和运行 **刷新项目** 时也会询问。这些行只保存在本设备上，未连接时隐藏，不能延后提醒。
- **你的拉取请求动态。** 你的拉取请求通过审阅、被要求修改、检查未通过或被合并时，Orbit 通知的动态中会出现一条“拉取请求”记录。它只保存在本设备上（最多 50 条，保留 14 天）。

## 发布页面

**发布到仓库…**（命令，或已绑定文件夹中页面的文件菜单）。对话框立即打开，并在对话框中加载你尚未关闭的拉取请求；加载失败时显示 **重试**。同一页面同一时间只会发布一次。

1. 页面带有 `status: review`、不在已绑定的文件夹中，或尚未连接时，拒绝发布；团队启用负责人规则（Orbit Identity）后，你没有编辑权限的页面，或 Identity 的答复不完整时，也拒绝发布，因为只有可以编辑页面的成员才能发布它。拒绝提示中写明负责人。被拒绝的页面不会向 GitHub 发送任何请求。
2. 对话框显示仓库和目标路径（可修改）：正文以中文为主的页面为 `docs/human/zh-CN/<文件名>.md`，否则为 `docs/human/en-US/<文件名>.md`；绑定指定了文件夹时为 `<docs>/<文件名>.md`。可新建分支 `docs/<名称>-<YYYYMMDD>`（重名时加 `-2`、`-3`），或选择你尚未关闭、分支以 `docs/` 开头的拉取请求，让两种语言的页面进入同一个拉取请求。再次发布页面时从上次发布开始：同一路径，以及（仍未关闭时）同一个拉取请求。
3. 对话框列出会移除的内容：套件自己的属性；`%%…%%` 注释，包括一直到页面末尾都没有闭合的注释和包住代码块的注释；`"card"`/`"nocard"` 链接标题连同卡片宽度（`[文字|480](url "card")` 变为 `[文字](url)`；其他链接的文字不变）；指向库内文件的引用式链接定义、HTML 图片和 HTML 链接；`obsidian://` 和 `file://` 链接。双链和指向库内页面的相对链接改为文字；嵌入改为一行“(attachment: 名称)”，不随页面发布。
4. 发布时：新分支从默认分支创建，写入文件，新建时打开拉取请求，然后把这次发布记录到团队存储（`Collaboration/records/publications/`：页面、仓库路径、拉取请求和所发布文本的哈希），不写入页面本身。早期版本写入过 `orbit_published` 的页面，再次发布时才删除这个属性。对话框显示当前步骤。不会删除或合并任何内容；失败时说明停在哪一步、哪个分支。0.1.0-dev.12 之前发布、含有上述新移除内容的页面，在再次发布前会显示为“发布后已修改”。

## 命令与键盘

命令：**打开项目**、**刷新项目**、**连接 GitHub…**、**绑定 GitHub 仓库…**（维护者，在文件夹上使用）、**清除 GitHub 缓存** 和 **发布到仓库…**。

在列表中，方向键、Home 和 End 在行间移动，Enter 打开所在行，`/` 跳到筛选框，`r` 刷新。在条目中，Esc 或 Alt+← 返回列表。

## 供其他插件和智能体使用

`app.plugins.plugins["orbit-projects"].api`（`version: 1`）：

- `projects()`、`projectOf(path)`、`connected()`。
- `open({ project?, repo?, number? })` 显示视图；不带 `number` 时已打开的条目保持打开，`number: null` 关闭条目。
- `lookup(url)`（从本设备的存储返回一个 GitHub 地址的卡片，从不发请求）和 `fetchCard(url)`（卡片不到一小时时直接从存储返回，否则在已连接时发出一次带令牌的请求）。Orbit Cards 使用这两个接口，因此只有本插件持有令牌。地址可以是议题、拉取请求或它的子页面（如 `/pull/12/files`）、仓库和提交（完整或缩短的 SHA）。卡片为 `{ repo, number, kind: "issue" | "pull", title, state, draft, updated }`、`{ repo, kind: "repo", title, text, stars, language }` 和 `{ repo, kind: "commit", sha, title, author, updated }`。重启后，本设备一小时内取过的卡片直接从本设备读取、不再询问 GitHub，因此在这一小时内卡片可能显示稍早的状态，刷新卡片即可更新。
- `remoteHead({ repo, branch })`：用一次条件请求取得分支的最新提交，供 Orbit Sync 的团队设置 **检查前先询问 GitHub** 使用（[Orbit Sync](../orbit-sync/README.zh-CN.md)）。
- 工作区事件 `orbit-projects:changed` 带有 `{ reason, keys }`（`connection`、`lists`、`items`、`cards`、`inbox`、`status`、`bindings`、`settings`、`identity`、`published`、`repos`、`links`）。
- Orbit Projects 通过 `orbit-projects:reviews` 和 `orbit-projects:news` 向 Orbit 通知提供行。

智能体请求：`projects.list`、`projects.set`（`{ projects }`，仅维护者）和 `projects.status`（连接方式、登录名、存储所属账号、离线与请求上限状态、各项目的数量，从不包含令牌）。发布、评论、审阅和一步操作不向智能体开放。详见[套件契约](../orbit-collab-core/CONTRACT.md#orbit-projects-in-the-suite)（英文）。

## 设置与数据

- `data.json` 只保存安全默认项（`{ source, openIn, lastProject }`）。API 地址、你的连接方式、已允许的账号不一致以及视图上次显示的项目，都保存在本设备的本地存储中，因此成员的设备不会相互覆盖。TeamHub 的 `sync.json` 条目为 `"orbit-projects": { "policy": "shared", "local": ["source", "openIn", "lastProject"] }`。
- **本设备的 GitHub 存储** 位于 `.obsidian/plugins/orbit-projects/snapshots/`：每个已绑定仓库一个文件，卡片和审阅请求各一个文件，按账号和设备区分，随插件文件夹被 Git 忽略。它只保存精简的行（最多 2,000 个条目、20 个打开过的条目和 2,000 张卡片）；超过 200 KB 的文件差异不保存。同一设备上的另一个 GitHub 账号看不到为前一个账号保存的内容。
- 旧版本的 `cache.json` 在每台设备第一次验证连接后读取一次，之后保持原样。**清除 GitHub 缓存** 会把它和存储一起删除。
- 本地存储还保存你的拉取请求动态、已绑定仓库的状态，以及未发出的评论和审阅草稿。
- GitHub 的回答以压缩方式传输，列表带 ETag 询问，因此未变化的列表不消耗请求次数。
- 诊断：`projects.invalid`、`projects.fetch-failed`、`projects.post-failed` 等警告，只记录错误代码；从不包含令牌、标题或正文。

## 开发与测试

Orbit Projects 在 `orbit-collab` 分支上开发，随 Orbit in Obsidian 团队协作版发布，遵循套件的[开发规范（英文）](../orbit-collab-core/docs/development.md)。源码在 `src/` 中（数据层在 `src/data/`），由 `node Obsidian/orbit-collab-core/build.mjs` 打包成 `main.js`。需要 Node.js 22.19 或更新版本运行检查：

```sh
cd Obsidian/orbit-projects
npm run check
npm test
```

`npm run check` 检查每个源文件和安装脚本的语法。`npm test` 在 GitHub 和 Obsidian 的模拟环境中运行 Node 测试：数据层、按真实解析树重放的净化器攻击用例、连接、发布、插件外壳（功能区、启动、Orbit 通知提供者、一步操作、仓库状态）以及视图。端到端场景 `projects` 在真实的 Obsidian 中对接套件的 GitHub 模拟服务检查插件（[测试指南（英文）](../orbit-collab-core/docs/testing.md)）。

## 限制

- 没有合并按钮，一步操作只包括上面列出的几种。
- 只有在已连接 Orbit Projects 的设备上、并且 Obsidian 运行时，才能发现审阅请求和动态。
- 重启后，GitHub 卡片可能显示最多一小时前的状态，刷新后更新。
- 不支持移动端 Obsidian。
