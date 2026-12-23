---
added: 2026-12-23
---

# 团队文件

[English](team-files.md) | 简体中文

共享知识库里只有维护者能改的内容：团队的设置、插件、规则和侧边栏。在每台设备上，由 Orbit Sync 判断这类文件以谁的版本为准，以及不允许发出的改动怎样处理。所有插件里谁能做什么，见 `rights` 页。维护者的日常工作见[指南](../../../human/zh-CN/orbit-collab/maintainers.md)。

源码：`Obsidian/orbit-sync/src/config-policy.js`、`Obsidian/orbit-sync/src/config-sync.js`、`Obsidian/orbit-sync/src/config-publish.js`、`Obsidian/orbit-sync/src/held-files.js`、`Obsidian/orbit-sync/src/trust.js`、`Obsidian/orbit-sync/src/engine.js`、`Obsidian/orbit-sync/src/engine-access.js`、`Obsidian/orbit-sync/src/access-guard.js`、`Obsidian/orbit-sync/src/layout-sync.js`、`Obsidian/orbit-core/collab/team-rules.js`

## 记录

以下文件属于团队。`<config>` 是 Obsidian 的配置文件夹，通常是 `.obsidian`；`Tools` 的写法以[Agent 文件夹一表](store.zh-CN.md#agent-文件夹)为准。

| 文件 | 内容 | 由谁写 |
| --- | --- | --- |
| `Tools/obsidian/sync.json` | 维护者名单；每个插件共享什么；启动时打开的视图 | 维护者手工编辑 |
| `Tools/obsidian/plugins/<id>.json` | 一个插件的共享设置 | 维护者设备上的 Orbit Sync |
| `Tools/obsidian/layout.json` | 侧边栏和功能区 | 维护者设备上的 Orbit Sync |
| `Tools/obsidian/protection.json` | 受保护的路径；私有文件夹 | 维护者手工编辑 |
| `Tools/obsidian/access.json` | 文件夹的负责人和编辑规则，见 `rights` | Orbit Identity，由维护者操作 |
| `Tools/obsidian/projects.json` | Orbit Projects 的[绑定](projects.zh-CN.md#绑定) | Orbit Projects，由维护者操作 |
| `Tools/obsidian/registries.json` | 由 Orbit 保持最新的文件清单，见 `lifecycle` | 维护者手工编辑 |
| `Tools/obsidian/collaboration-plugins.json`、`Tools/obsidian/team-plugins.json` | 认可的构建版本 | 维护者手工编辑，或用脚本 |
| `Tools/obsidian/allowed_signers` | 维护者的 SSH 密钥 | 维护者手工编辑 |
| `<config>` 里的 `app.json`、`appearance.json`、`core-plugins.json`、`community-plugins.json` | Obsidian 的设置；启用的插件 | 维护者设备上的 Obsidian |
| `<config>` 里的 `plugins/<id>/`、`themes/<name>/`、`snippets/<name>.css` | 插件文件、主题、代码片段 | 维护者的设备 |
| 任何文件夹里的 `.gitattributes` | Git 怎样处理文件 | 维护者手工编辑 |

以下文件只留在设备上：

| 文件 | 内容 | 何时消失 |
| --- | --- | --- |
| Orbit Sync 插件文件夹里的 `config-state.json` | 这台设备认识的维护者；上次一致的共享设置；成员自己的外观 | 不会 |
| `.git/orbit-sync/trust-cache.json` | 这台设备检查过什么 | 不再适用时；会重新建立 |
| `.git/orbit-sync/signers-pin.json` | 这台设备信任哪个版本的 `allowed_signers` | 不会 |
| `.git/orbit-sync/held-config.json` | 这台设备[保留了自己版本](#设备保留的版本)的设置和插件文件 | 逐条消失 |
| `.git/orbit-sync/protection-last.json`、`.git/orbit-sync/access-last.json` | 上次读到的规则，只在成员的设备上 | 不会 |
| `.git/orbit-sync/kept/<UTC time>/<path>` | 另存的版本 | 清理时，满 30 天 |
| `.git/orbit-sync/held-merges.json`、`.git/orbit-sync/held-since.json` | [暂留的修改](#暂留的修改)：还有什么要合并；从何时开始 | 随暂留的修改一起 |
| `.git/orbit-sync/access-audit.json` | [审计](#审计)查到了哪里，发现了什么 | 不会 |
| `.git/orbit-sync/private-moves.jsonl` | 哪些文件移进了私有文件夹 | 超过 1 MiB 时，清理会删掉最早的行 |

## 以谁的版本为准

1. 维护者是 `sync.json` 中 `maintainers` 列出的 GitHub 登录名，其他人都是成员。这台设备的登录名由 Orbit Identity 给出；没有它时，取 Git 的 `user.email` 里的 GitHub noreply 地址。
2. 团队文件的某个版本，只有在作者当时是维护者时才算数。名单取自它之前的提交，从不取自工作区里的文件。维护者离开名单后，他以前写的内容仍然算数。
3. 第一份 `sync.json` 必须写有它自己的作者才算数。设备会记住这个起点。之后出现的另一个起点（例如合并进来的第二个知识库）在这台设备上不改变任何事。
4. 要增减维护者，由维护者提交 `sync.json`。算数的是这次提交加入或去掉了谁，而不是整份名单：成员之前写进文件的名字，不会因此得到认可。维护者自己写过、但因为没有签名或无法读取而没有生效的版本，比较时跳过。
5. 合并两个版本时，两边的增减都算数；一边移出某人，另一边在不知情时又加入他，以移出为准。被移出的人不会因此回来；他在得知之前加入的人算数。合并提交本身只有在某个名字与各边都不同时才增减他，而且必须由维护者作出。
6. 名单永远不会为空。会移出最后一位维护者的修改不算数；两位维护者互相移出时，两人都留任。
7. 因此，`sync.json` 里的名字可能和实际负责的人不一致。这时状态会写明目前由谁负责，并请其中一位先把名单改成这几位再保存，之后就可以照常增减。任何设备都不会自动恢复名单不符的版本。
8. 合并提交不会认可成员写的内容，维护者的设备自动合并时也一样。维护者合并成员的分支，并在这次合并中改写了该文件，就等于认可它；但两边都改过这个文件时除外。`.json` 文件的合并如果只是把维护者各自写的内容合在一起，无论由谁合并都算数。两位维护者改了同一处时，以维护者的合并所保留的版本为准。
9. 成员改了团队文件后，每台设备都继续使用最后一个算数的版本；对 `sync.json` 来说，是最后一个名单与实际负责的人一致的版本（如果有）。维护者的设备还会为全队恢复这个版本，每个文件每次会话最多 3 次。只有 `allowed_signers` 和认可的构建版本清单会保持成员写的样子，但不起作用。之后有维护者修改这样的文件，就等于认可其中的全部内容。
10. 在维护者自己的设备上，以磁盘上的文件为准，所以修改在提交之前就已在那里生效。
11. `sync.json` 无效，或者 `schema` 更新时，维护者名单保持不变。在它能读取之前，不应用任何共享设置。
12. 如果设备无法核实第一份名单（历史被替换，或者浅克隆没有包含它），它认识的维护者继续有效，上次读到的规则也继续有效。一个维护者都不认识的设备，不应用任何设置。对它来说，仓库里的规则和内置清单 `FALLBACK` 只能禁止：受限的改动和新建的一级文件夹先等待，其他笔记照常同步，状态只说一次该怎么处理。
13. 登录名未知时，团队文件和受保护路径的改动都先等待。最多 2 分钟后团队设置照常应用，这些改动仍然等待。
14. 没有 `sync.json` 就没有维护者。这时 `protection.json` 和 `access.json` 不起作用，也没有人检查是谁改了 `<config>`。

## 签名

1. `allowed_signers` 列有密钥时，维护者对团队文件的修改必须带有其中某个密钥的 SSH 签名才算数。该密钥所在的行要用邮箱地址、登录名或 GitHub noreply 地址写明作者。
2. 其他任何签名都等于没有签名，包括 GitHub 给网页上的提交加的签名。以维护者名义做的未签名修改不起作用，但也没有设备会为全队撤回它。提示会说明缺少签名。
3. 每台设备都会固定它信任的 `allowed_signers` 版本。之后的版本必须排在固定版本之后，并由当时有效版本中的密钥签名，才在这台设备上算数；固定点随之前移。被移除的密钥不能再签任何内容。
4. 维护者在第一个固定版本之前提交的内容不需要签名。
5. 维护者和团队同时改了 `allowed_signers` 时，只有另一边的每处修改都由本机版本所列的密钥签名，维护者的设备才会把两边合在一起。否则保留本机的版本，另一个版本留在[冲突记录](sync.zh-CN.md#冲突记录)里；设备自动签名的合并因此不会认可别人的密钥。

| `how` | 固定点从哪里来 |
| --- | --- |
| `first-use` | 设备还没有固定点，历史中又只有一个由维护者写的首个版本 |
| `activation` | 首个版本，由这台维护者设备自己签名 |
| `advance` | 成员事先输入的指纹 |
| `confirmed` | 成员选定的版本 |
| `advanced` | 对先前固定版本的一次带签名的修改 |

6. 设备无法选定时，在成员确认密钥之前，启用签名之后的维护者修改在这台设备上都不算数，笔记照常同步。出现这种情况的原因有三种：历史中有几个互不相关的首个版本（`ambiguous`）；没有任何版本列出固定的密钥（`unmatched`）；固定的版本或固定点本身读不到（`missing`）。
6. 在维护者的设备上，团队要求签名、无法判断是否要求，或者设置了 `commit.gpgsign` 时，Orbit Sync 会给自己的提交签名。Git 无法签名时，团队文件的修改留在设备上，笔记照常提交。`allowed_signers` 本身只有带签名才会提交。

## 共享设置

```json
{
  "schema": 1,
  "maintainers": ["alice", "bob"],
  "plugins": {
    "orbit-board": { "policy": "shared", "local": ["layout.width"] },
    "orbit-sync": { "policy": "keys", "keys": ["remoteHeadProbe"] },
    "obsidian-git": { "policy": "local", "defaults": { "autoPullOnBoot": false } }
  },
  "startup": [{ "view": "orbit-notify-inbox", "place": "right" }, { "file": "Home.md" }]
}
```

| `policy` | 团队共享什么 |
| --- | --- |
| `shared` | 除 `local` 列出的以外，所有设置 |
| `keys` | 只有 `keys` 列出的设置 |
| `local` | 什么都不共享，与没有列出的插件相同 |

1. `keys` 和 `local` 用带点的路径指明设置。`defaults` 补上设备还没有的设置，不论 `policy` 是哪一种。
2. 维护者在自己设备上改的设置，会写进 `plugins/<id>.json`，随下一次提交发出。两位维护者的修改按字段合并；列表算作一个整体。
3. 在成员的设备上，共享的值会写进该插件的 `data.json`，维护者删掉的也会去掉；不共享的设置保持不变。成员改了共享设置，会被改回，并有提示。`data.json` 本身从不提交。
4. 名称表示程序或密钥的设置，以及值是本机路径的设置，从不共享。状态里会列出像密钥和像路径的项。`sync.json` 如果在 `keys` 或 `defaults` 里写了表示程序的设置，就是无效的。
5. 带有 `onExternalSettingsChange()` 的插件立即接收设置。其他插件会重新加载，与[新的构建版本](#构建版本)相同。
6. 一个插件在一小时内把某个值改回 3 次后，Orbit Sync 不再动这项设置，并指出它的名称。
7. 不是有效 JSON 的设置文件保持原样，不论它在这台设备上还是在知识库里。
8. `startup` 里的视图和文件每次会话打开一次，已经打开的不再打开。`{login}` 和 `{alias}` 代表成员。

## Obsidian 自己的设置

| `<config>` 里的内容 | 在成员的设备上 |
| --- | --- |
| `app.json`、`core-plugins.json` | 团队的版本。改动会被撤销，不留副本；提示会写明是哪个文件 |
| `community-plugins.json` | 同上。Orbit Sync 启用清单里的插件，并关闭其他所有插件，它自己除外 |
| `appearance.json` | 团队的版本，加上成员自己的改动。**使用团队外观**会去掉这些改动 |
| `types.json` | 人人都可以修改 |
| 成员自己的主题或代码片段 | 留在设备上。团队共享的是当前主题和已开启的代码片段 |
| 其他所有内容，例如 `hotkeys.json` 和 `workspace.json` | 从不离开设备，维护者的设备也一样 |

1. 在维护者的设备上，Orbit Sync 在 `.gitignore` 里维护一段内容，只放行这些文件。这段之外的文字保持不变。
2. 同样的改动在 10 分钟内出现 3 次后，Orbit Sync 会暂停撤销它，最长 10 分钟。
3. 成员写的 `.gitattributes` 会移到保留文件夹，并恢复团队的版本。
4. 前三行的文件，Obsidian 都放在内存里，过一会儿才保存，每次启动后也会保存一次。Orbit Sync 改动知识库里的文件之前，先让 Obsidian 做完这次保存。因此，Obsidian 在拉取之前读到的内容，绝不会被当成这台设备的改动发出去。
5. 新的插件清单到达后，先更新 Obsidian 自己的清单，Orbit Sync 再检查构建版本、开启和关闭插件。这期间有人开启或关闭插件，改的就是新清单。

## 构建版本

一个构建版本就是插件的 `main.js`、`manifest.json` 和 `styles.css`。两份认可清单的格式相同；起作用的只有 `assets`，也就是每个文件的 SHA-256：

```json
{
  "schema": 1,
  "plugins": {
    "orbit-board": {
      "assets": { "main.js": "<sha256>", "manifest.json": "<sha256>", "styles.css": "<sha256>" }
    }
  }
}
```

1. 设备接受拉取来的构建版本，条件是它由维护者写入；如果清单列有这个插件，每个文件还必须与清单一致。
2. 从维护者的设备发出的，只有 `community-plugins.json` 里的插件，以及 Orbit Sync 自己。清单列有的插件，要等清单写的正是这些文件。在此期间，清单里对这一项的修改也一起等待，两者因此一起发出。
3. 清单列有的插件不会误发旧的构建版本：如果它的几个文件都来自同一次更早的提交，维护者的设备会换回认可的版本。要退回旧版，请同时改文件和清单。
4. 新的构建版本在不打扰人的时候加载：5 秒内没有按键或点击，没有打开的对话框和菜单，没有未发出的文字，没有正在进行的同步，也没有占用 Orbit Sync 的其他工作。插件的视图正在前台，或者有未保存的内容时，这个插件先等待。插件逐个加载，Orbit Identity 最先，Orbit Sync 最后。
5. 新的构建版本无法启动时，只在这台设备上换回之前运行的版本，直到下一次更新，或者 Obsidian 换了版本。
6. Orbit Sync 自己的更新先放在运行中的版本旁边，在它重新加载之前才写入，或者在下次启动时写入。团队退回的版本如果不知道[拉取的哪些文件](sync.zh-CN.md#拉取)还没到，也就是 0.1.0-dev.22 或更早的版本，会等这些文件到达后再换，状态会写明是哪些文件。更新的版本从不等待它们。
7. 30 秒内没有响应的插件会被指出名称，其他插件继续。

## 设备保留的版本

设备可以保留与团队不同的设置或构建版本。`held-config.json` 写明原因：

| 原因 | 何时出现 | 设备保留什么 | 何时结束 |
| --- | --- | --- | --- |
| `untrusted` | 新版本不是维护者写的 | 维护者的最后一个版本 | 维护者提交新版本 |
| `manifest` | 清单写的是别的文件 | 原来运行的版本；没有时用清单所列的版本 | 清单与文件一致 |
| `unverified` | Git 无法说明由谁写入 | 拉取之前的版本 | 检查成功 |
| `load-failed` | 这个构建版本在这台设备上无法启动 | 原来运行的版本 | 下一次更新到来，或者 Obsidian 换了版本 |
| `waiting` | 这是 Orbit Sync 自己的更新 | 正在运行的版本 | Orbit Sync 重新加载 |

1. 每一条都会在启动时、每次同步时和每次拉取后重新判断，所以会自己结束。
2. 保留的文件既不提交，也不撤销。状态把它列在**未同步的文件**下。
3. 从未有维护者提交过的插件文件，设备继续使用原来的版本，即使 Git 还不认识这个文件，Obsidian 在拉取中途退出也一样。如果设备上原来没有这个文件，就把它移到保留文件夹，使 Obsidian 无法加载它。在这台设备上提交的构建版本留在原处，执行 `git pull --rebase` 之后也一样。其他这类文件留在原处，既不应用，也不共享。
4. 检查失败不会删除文件，不会关闭正在运行的插件，也不会挡住笔记。
5. 维护者在自己的设备上修改保留的文件时，以他的修改为准：构建版本会发出，设置会与团队较新的版本合并。
6. `held-config.json` 无法读取或保存时，设置和构建版本的改动先等待，笔记照常提交。启动不会因此停下；对正在运行的插件的检查，会在第一次能读到这个文件的同步中补做，被收回的构建版本因此不会一直运行下去。损坏的文件会改名，设备再检查一遍团队文件。

## 受保护的路径

```json
{
  "schema": 1,
  "paths": ["AGENTS.md", "Guides/", "Memory/", "Tools/"],
  "allow": ["Memory/Members/{login}/"],
  "topLevel": true,
  "gitHook": false,
  "privateFolder": "私有"
}
```

`paths` 和 `allow` 各自最多 200 条，每条最多 200 个字符。以 `/` 结尾的条目表示一个文件夹及其下所有内容，其他条目表示一个文件。不区分大小写。`allow` 里的 `{login}` 代表成员的登录名；登录名未知时，这样的条目不放行任何内容。一个路径符合 `paths` 中的某一条，又不符合 `allow` 中的任何一条，就受保护。

1. 在维护者的设备上，没有路径受保护。
2. 在成员的设备上，受保护路径的改动从不提交。Orbit Sync 先把成员的版本复制到保留文件夹，再恢复已提交的版本。在受保护的位置新建的文件，会移到保留文件夹。
3. 复制失败，或者文件在此期间又被修改时，文件保持原样、不提交，等下一次同步。
4. Git 读不到规则时，沿用上次读到的规则，重启之后也一样。文件损坏或 `schema` 更新时，沿用维护者最近一个读得出来的版本。两者都没有时，使用内置清单 `FALLBACK`。在这些情况下，受保护路径的改动都留在原处等待：不提交，也不恢复。
5. 没有 `protection.json` 就没有保护。Git 读不到的规则，在 1 分钟后重读，再过 5 分钟重读，之后每 15 分钟一次。
6. 一个文件在 10 分钟内被恢复 3 次，或者再次变成这台设备恢复过的同一内容，就保持不提交，直到已提交的版本有变化。否则，反复写这个文件的工具会把保留文件夹塞满。
7. 开启 `topLevel` 后，成员在知识库最上层新建的文件或文件夹不会提交；成员删除或改名的一级文件夹会恢复。
8. 成员把文件移到不允许的位置时，原位置上的文件也会恢复。这一条和第 7 条都先在 [`pull.json`](sync.zh-CN.md#记录) 里记下文件：在它回来之前，删除从不发出，即使写入失败，或者 Obsidian 已经关闭。
9. 开启 `gitHook` 后，成员设备上的 `pre-commit` 钩子会拒绝涉及受保护路径的 `git commit`；如果还开启了 `topLevel`，也会拒绝在最上层新增内容的提交。合并、拣选和还原可以通过，因为它们带来的是别人的改动；以维护者的地址做的提交也可以通过。别人装的钩子保持不变，已设置的 `core.hooksPath` 也一样。

## 私有文件夹

1. 知识库最上层的 `私有` 从不离开设备，不论 `.gitignore` 怎么写；`privateFolder` 指定的文件夹也一样。规则的任何版本都读不到时，如果某个一级文件夹是团队没有的，其中的新文件先等待，因为它可能就是私有文件夹。
2. 设置了 `privateFolder` 后，Orbit Sync 会把 Git 忽略的文件移到 `<privateFolder>/<path>`，这样团队移动文件夹时，它们不会留在旧位置。它在启动时、在带有删除的拉取之后，以及点击**立即同步**时查找这些文件。它只改名，而且只移到 Git 会忽略的位置。
3. 密钥和 `.env` 文件、隐藏文件、`node_modules` 之类的文件夹，以及其他程序的临时文件都留在原处。正在打开的文件等 5 分钟。
4. 之后只剩系统文件的文件夹会被删除。
5. 只有 `private-moves.jsonl` 里有文件名；状态和诊断记录里只有数量。

## 暂留的修改

`access.json` 开启 `enforce` 时，成员的设备只提交该成员有权做的改动。谁能改什么，见 `rights` 页。其余的修改会暂留：

1. 文件保持成员写的样子，不进入提交。每次同步都会重新判断，所以成员得到权限或 `enforce` 关闭后，修改会自己发出。
2. 判断的依据是文件夹规则，以及已提交的记录里页面的编辑权限和编辑者。移动的两端作为一处修改一起暂留。
3. [协作存储](store.zh-CN.md)不在判断之列，但设备不能改其他成员的页面记录。附件索引 `Attachments/清单.json` 也不判断。
4. 如果每一处差异都属于下面几种，修改仍会发出：

| 修改 | 条件 |
| --- | --- |
| 插入或移除决策块 | 这项决策是该成员自己的。删除了决策的人也可以移除决策块 |
| 审阅的一步 | 审阅允许该成员走这一步 |
| 随改名更新的链接 | 该成员有权这样改名，而且是在最近一小时内改的 |
| `orbit_notify_round` 加 1 | 该成员有权重新发送提及 |
| 编辑成员的看板页面 | 这是由 Orbit Board 写的页面。只有页面所属的成员能新建它 |

5. 一处修改只要还包含别的内容，就整份暂留（`mixed`）。只改了换行符的修改也会暂留。
6. 登录名未知时，受限文件夹或页面的修改先等待（`account`）。读不到规则、以前也从未读到过的设备，会暂留协作存储以外的所有修改（`unread`）。
7. 规则读不到或已损坏时，按[受保护的路径](#受保护的路径)第 4 条的办法处理。规则损坏又没有更早的版本时，不暂留任何人的修改。
8. 拉取从不覆盖暂留的文件，团队的改动会合并进去。两边改了同样的文字时，保留成员的文字，冲突在修改发出时一并记录。团队删除或移走的文件，会作为新的暂留文件留下。
9. 成员可以申请权限（**申请编辑**会给负责人建一个任务），也可以放弃修改；放弃之前，他的版本会先存进保留文件夹。

## 审计

1. 运行旧版本的设备，以及手工使用 Git 的人，可能提交规则不允许的内容。每次拉取之后，维护者的设备按提交当时有效的规则，判断成员的新提交。
2. 越过规则的提交，最近的 50 处列在**越过编辑规则的提交**下。不会撤回任何内容。
3. 设备从它的第一次拉取开始，不追查更早的历史。

## 布局

1. 维护者设备上的侧边栏有变化时，4 秒后写进 `layout.json`：哪些视图在什么位置，功能区显示哪些按钮、按什么顺序。大小、是否收起、选中哪个标签页，由各台设备自己决定。
2. 在其他设备上，新的布局在 Obsidian 下次启动时生效，也可以用**立即应用**或**应用团队布局**马上生效。正在使用的窗口从不自动重排。
3. 应用时先等正在进行的同步结束。正在拖动，或者笔记之外有未发出的文字时，拒绝应用。
4. 维护者的设备如果还没有应用团队最新的布局，就不会把自己的旧布局写回去。
5. 打开的标签页属于账号，存放在[账户状态](store.zh-CN.md#账户状态)里。另一台电脑有更新的标签页时，状态里会出现**打开那些标签页**；它们从不自动打开。

## 错误

| 成员看到的文字 | 何时出现 | 文件怎样 |
| --- | --- | --- |
| **这些文件由维护者管理，你的修改已另存到 {folder}；如需修改请联系 {maintainers}** | 受保护的路径，第 2 条 | 已提交的版本 |
| **新的一级文件或文件夹不会同步（{paths}）。一级文件夹由维护者管理；如需添加请联系 {maintainers}** | 受保护的路径，第 7 条 | 留在原处，不提交 |
| **团队设置由 {maintainers} 维护；你对 {file} 的更改已撤销。** | 共享设置，第 3 条；Obsidian 自己的设置 | 团队的版本 |
| **{path} 被不负责团队设置的 @{login} 修改；已恢复维护者的版本。** | 设备保留的版本，`untrusted` | 维护者的版本 |
| **Orbit Sync 无法确认 {path} 由谁写入；在能确认之前，本设备保留拉取之前使用的版本。** | 设备保留的版本，`unverified` | 拉取之前的版本 |
| **{plugin} 已在本机更新，但与团队清单不符；请先更新清单，再共享这个版本。** | 构建版本，第 2 条 | 留在维护者的设备上 |
| **你有 {count} 处修改没有权限，未同步。可在同步状态中查看。** | 暂留的修改 | 留在原处，不提交 |
| **{path} 无效（{detail}）；修复前不会应用团队设置。** | 以谁的版本为准，第 8 条 | 不变 |
| **Orbit Sync 暂时无法验证团队设置，未做任何更改，请稍后重试。** | `NOT_READY`：检查完成之前有插件来读取 | 不变 |

诊断记录会写明原因，例如 `sync.config-held`、`protect.kept`、`protect.unreadable`、`access.unreadable` 和 `trust.signers-ignored`。

## 接口

| 名称 | 给出什么 |
| --- | --- |
| `teamSettings(id)` | 一个插件的 `managed`、`editable`、`maintainers`、`local`、`policy` 和 `keys`。有变化时，工作区收到事件 `orbit-sync:team-settings` |
| `readTeamFile(name)` | `projects.json` 或 `registries.json` 中算数的版本；没有时为 `null` |
| `wroteAsMaintainer(login, line)` | 某人写下页面记录的这一行时是不是维护者（见 `people-and-pages` 页）：`true`、`false`，无法确认时为 `null`。`line` 是这一行哈希的开头，和 `after` 里的一样 |
| `replaceTeamFile(adapter, path, expected, next, options)` | 一步写完团队文件，而且只在文件仍是读到的内容时才写；在 `Obsidian/orbit-collab-core/team-file.js` 里 |
| `onExternalSettingsChange()`、`hasUnsavedWork()` | 插件提供它们，就能不重新加载便接收设置，也不会在工作途中被重新加载 |
| `status()` | `kept`、`heldAccess`、`heldTotal`、`accessNotes`、`accessError`、`crossed`、`privateSort`、`teamLayoutPending`、`accountTabsPending` |
| `sync.access`、`sync.signers` | 暂留的修改和审计；固定点。见[桥接参考](../agent-bridge-reference.zh-CN.md) |

## 旧版本

- 0.0 的各个版本不认识 `protection.json` 和 `access.json`。
- 0.1.0-dev.18 之前的版本不会固定 `allowed_signers`。
- 0.1.0-dev.23 之前的版本也接受成员改的 `projects.json` 和 `registries.json`，而且重启后会忘记自己保留了什么。从这类版本升级的设备会接手它找到的内容，并把每个团队文件检查一遍。
