# Orbit Projects

[English](README.md) | 简体中文 · [产品指南](../../docs/human/zh-CN/orbit-collab/projects-and-github.md) · [智能体规范（英文）](../../docs/agent/orbit-collab/README.md)

> **套件版本。** Orbit Projects 0.0.1 随 Orbit Collab 0.0.9 发布（并在面向 0.1.0 的 0.1.0-dev.9 开发构建中全面升级）。端到端场景 `projects` 在真实的 Obsidian 中运行它，对接的是套件自带的本地 GitHub API 模拟服务，而不是 GitHub 本身。

把团队库中的项目文件夹绑定到 GitHub 仓库，让库像开发跟踪工具一样使用：成员在 Obsidian 的项目视图中查看仓库的议题和拉取请求（按 GitHub 自己的渲染结果显示），用自己的 GitHub 账号审阅拉取请求，并把库中的最终页面以拉取请求的形式发布到仓库。工作文档和流程仍留在库中。

Orbit Projects 是套件中唯一与 GitHub 通信的插件。**从 GitHub 读取的内容不会写入库**：列表和条目只保存在各设备的缓存中，因此没有权限的成员看不到私有仓库的标题，任何读取都不会变成提交。

## 要求与安装

- **Obsidian 桌面版 1.5.0+**（1.11+ 才能把粘贴的令牌保存在 Obsidian 的密钥存储中），以及配套的 [Orbit Identity](../orbit-identity/README.zh-CN.md)：它确定成员身份（`getActor`）和库的维护者（`isAdmin`）。不支持移动端。
- 每位成员一个 GitHub 账号。成员连接之前不会读取或发送任何内容。
- 在仓库根目录运行 `node Obsidian/orbit-collab-core/build.mjs` 构建，然后运行 `bash Obsidian/orbit-projects/install.sh /库的绝对路径`。安装脚本把 `main.js`、`manifest.json` 和 `styles.css` 复制到 `.obsidian/plugins/orbit-projects/`，不会启用任何插件。

## 绑定项目（维护者）

绑定关系保存在团队文件 `Tools/obsidian/projects.json`（`Tools` 大小写不限），Orbit Sync 在成员设备上保护该文件：

```json
{ "schema": 1,
  "projects": { "orbit": { "name": "Orbit", "folder": "产品与研发/Orbit", "repo": "Orbit-Labs-AI/Orbit" } } }
```

- 项目标识为 1 到 40 个小写字母、数字或连字符；`name` 为 1 到 60 个字符；`folder` 是库中的文件夹，末尾不带斜杠，不能在 `Archive/`、隐藏文件夹或协作存储中；`repo` 为 `owner/name`；`docs`（可选）是发布页面所在的仓库文件夹。没有 `docs` 时，页面放到团队仓库存放给人看的页面的位置：正文以中文为主时放在 `docs/human/zh-CN/`，否则放在 `docs/human/en-US/`。最多 50 个项目、16 KiB。无效的文件不绑定任何项目，在设置页说明原因，并在诊断中记录一条 `projects.invalid` 警告。
- 维护者可在 **设置 → Orbit Projects → 项目** 中添加、编辑和移除绑定，也可在任意库内文件夹（包括 Orbit Split View 的文件夹切换图标）上右键选择 **绑定 GitHub 仓库…** / **编辑仓库绑定…**，或由智能体发送 `projects.set`。已绑定的文件夹在右键菜单中还提供 **打开项目工作区**。文件按标识排序写入，两处修改可以按键合并。
- 在维护者的设备上，重命名或移动已绑定的文件夹会同步更新绑定。文件夹不存在的绑定在设置页和视图中显示为失效。
- **GitHub API 地址**（默认 `https://api.github.com`，或 GitHub Enterprise 地址）严格保存在**本机存储**（`orbit-projects:apiBase`）中，从不写入共享的 `data.json`，防止同步配置把成员令牌发往不受信任的主机；使用自定义主机前须在本机显式确认（`confirmApiHost`）。

## 连接 GitHub（每位成员）

默认模式（`source: "auto"`）下，Orbit Projects 自动匹配与你 Git 同步的 TeamHub 身份（`getActor()`）对应的 GitHub 凭据，在 3 秒超时内按顺序探测：

1. 本机按成员隔离的系统密钥存储（`orbit-projects-github:<actor>`，Obsidian 1.11+）。
2. 与 `@<actor>` 匹配的 GitHub CLI 登录账号（`gh auth token --hostname github.com --user <actor>`，未命中时回退当前激活的 `gh` 账号）。
3. 静默 Git 凭据助手（`git credential fill`，`GIT_TERMINAL_PROMPT=0` 不弹窗）。

若自动探测未找到可用令牌，或你想在这台电脑上指定方式，可通过 **连接 GitHub…**（设置页、项目视图或命令）保存**按成员隔离的本机配置**（`orbit-projects:device:<actor>`）：

- **自动连接（推荐）**：按上述 Git 同步身份顺序自动探测。
- **粘贴令牌**：按成员保存在本机 Obsidian 密钥存储中，并与粘贴时的 API 地址绑定（无密钥存储时仅本次会话有效）。细粒度令牌需要议题、拉取请求和内容的读取权限；如需发布，还需要拉取请求和内容的写入权限。
- **使用 GitHub CLI** 或 **使用 Git 凭据**：在本机固定使用 `gh` 或 `git credential fill`（仅支持 `https://api.github.com`；Enterprise 服务器请粘贴令牌）。

所有 API 请求均携带标准 `User-Agent: Orbit-Projects/0.1.0`，并将 HTTP `403` 细分为速率限制、需授权组织 SAML SSO、细粒度令牌权限不足或无仓库访问权限，遇到临时网络错误不会锁死重试。若当前 GitHub 登录名与你的 TeamHub `@账号` 不一致（例如使用个人 GitHub 账号审阅），插件会提示是否允许在本机跨账号连接（`allowAccountMismatch`），开启后在顶栏与设置页同时标明双身份（`TeamHub @actor · GitHub @viewer`）。共享 `data.json` 仅保留安全默认值（`source: "auto"`），绝不保存令牌、`apiBase` 或其他成员的本机覆盖；令牌也绝不进入日志、诊断记录或错误信息。

## 项目视图

命令 **打开项目**（图标 `git-pull-request`，「项目」）。顶部有项目切换、连接状态、刷新、**在 GitHub 上打开** 和项目文件夹。

- 标签 **拉取请求**、**议题** 和 **已发布**。列表默认显示 **与我相关**（你是作者、负责人或被请求的审阅者，或本设备已知你审阅过该拉取请求，因此通过之后该行仍会保留），可切换 **打开**、**已结束**、**全部** 并按文字筛选，每次显示 30 条。拉取请求行显示审阅状态（请你审阅、已通过、需修改）和检查结果，只为屏幕上的行加载。
- 行操作：**创建任务**（在该项目中创建 Board 任务，附上条目地址）和 **复制链接**。
- 条目在同一视图中打开：正文以及每条评论和审阅都来自 GitHub 自己的 HTML，只保留文字元素（段落、标题、列表、不可勾选的任务框、代码、引用、表格、强调、`details`）。链接在浏览器中打开；图片变成带替代文字的链接；其他来自 GitHub 的内容一律丢弃。GitHub 文字从不交给 Obsidian 的 Markdown 渲染器，因此不会触发库内嵌入、插件代码块或远程图片。拉取请求还显示检查和改动文件（默认折叠，每个文件最多 400 行差异）。
- 末尾：**评论**；对他人发起、尚未关闭的拉取请求还有 **通过** 和 **需修改**。每次发布前确认一次：“以 @账号 的身份发布到 GitHub？”。没有合并按钮。
- 列表只在视图打开且窗口可见时加载：打开时、离开五分钟后回到窗口时，以及点击刷新时。GitHub 的回答连同 ETag 一起缓存，未变化的列表不消耗请求次数；没有变化的刷新不会重绘。

## 发布页面

**发布到仓库…**（命令，或已绑定文件夹中页面的文件菜单）：

1. 页面带有 `status: review`、不在已绑定的文件夹中，或尚未连接时，拒绝发布；团队启用负责人规则（Orbit Identity）后，你没有编辑权限的页面也拒绝发布，因为发布会在页面上写入 `orbit_published`，提示中写明负责人。被拒绝的页面不会向 GitHub 发送任何请求。
2. 对话框显示仓库和目标路径（可修改）：正文以中文为主的页面为 `docs/human/zh-CN/<文件名>.md`，否则为 `docs/human/en-US/<文件名>.md`（团队把给人看的页面放在 `docs/human/<语言>/` 下）；绑定指定了文件夹时为 `<docs>/<文件名>.md`。可新建分支 `docs/<名称>-<YYYYMMDD>`（重名时加 `-2`、`-3`），或选择你尚未关闭、分支以 `docs/` 开头的拉取请求，让两种语言的页面进入同一个拉取请求。对话框列出会移除的内容：套件自己的属性、`%%…%%` 注释、`"card"`/`"nocard"` 链接标题连同卡片宽度（`[文字|480](url "card")` 变为 `[文字](url)`；其他链接的文字不变）；双链和指向库内页面的相对链接改为文字；嵌入改为一行“(attachment: 名称)”，不随页面发布。
3. 发布时：新分支从默认分支创建，写入文件，新建时打开拉取请求，然后在页面上写入 `orbit_published: "<owner>/<repo>:<路径>@<哈希>#<编号>"`。不会删除或合并任何内容；失败时说明停在哪一步、哪个分支。

**已发布** 标签列出项目中带有 `orbit_published` 的页面：与发布一致、发布后已修改，以及拉取请求是否仍未关闭。

## 供其他插件和智能体使用

`app.plugins.plugins["orbit-projects"].api`（`version: 1`）：`projects()`、`projectOf(path)`、`connected()`、`open({ project?, repo?, number? })`、`lookup(url)`（从本设备缓存返回一个 GitHub 地址的卡片，从不发请求）和 `fetchCard(url)`（已连接时每个地址每小时最多一次带令牌的请求；Orbit Cards 使用这两个接口，因此只有本插件持有令牌）。地址可以是议题、拉取请求或它的子页面（如 `/pull/12/files`）、仓库和提交（完整或缩短的 SHA）。卡片为 `{ repo, number, kind: "issue" | "pull", title, state, draft, updated }`、`{ repo, kind: "repo", title, text, stars, language }`（`text` 是仓库简介）和 `{ repo, kind: "commit", sha, title, author, updated }`（提交信息的第一行、作者的账号或姓名和日期）。智能体请求：`projects.list`、`projects.set`（`{ projects }`，仅维护者）和 `projects.status`（连接方式、缓存大小和时长、各项目的数量，从不包含令牌）。发布、评论和审阅不向智能体开放。工作区事件 `orbit-projects:changed` 在绑定、连接或缓存列表变化后触发。

## 设置与数据

`data.json` 仅保存安全默认项（`{ source: "auto", openIn, lastProject }`），而自定义 `apiBase`（`orbit-projects:apiBase`）以及按成员区分的连接偏好与跨账号授权（`orbit-projects:device:<actor>`）严格保存在 Obsidian 本机存储中，确保多人共用库时互不覆盖认证状态。TeamHub 的 `sync.json` 条目为 `"orbit-projects": { "policy": "shared", "local": ["source", "openIn", "lastProject"] }`。列表条目在入库时预计算标准化检索索引，**已发布** 标签按 `(path, mtime, size)` 缓存 SHA-256 哈希比对结果。插件文件夹中的缓存 `cache.json` 最多保存 300 条带 ETag 的回答、3 MiB（提交不含改动文件列表），最多每 30 秒写入一次并在卸载时落盘；**清除 GitHub 缓存** 会删除它。诊断：`projects.fetch`（耗时）、`projects.invalid` 和 `projects.fetch-failed`（只记录错误代码）。
