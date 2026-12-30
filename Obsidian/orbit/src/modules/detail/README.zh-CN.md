# 模块 `detail`

[English](README.md) | 简体中文

不论从哪里点开，条目都在同一个弹窗里打开。新条目用的是同一页，只是空白。模块要给出什么，它的条目才能在这里打开，写在[契约](../../contracts/detail.ts)里；任务是[第一个例子](../../contracts/task.ts)（`taskItem`），代码在 [`task/page.ts`](../task/page.ts)。

## 它做什么

- `detail.open` 显示一个条目；给出某个部分时停在那里，并带上它在列表里的前后各条，供上一条、下一条使用。使用者正在看别的内容时，Agent 只能提示，不能替他打开。
- `detail.open-new` 显示某个操作的空白页，例如 `task.create`。它只接受空白页会显示、该操作也接受的内容，其余的会指名拒绝。每张空白页把自己的文字和发送用的键保存在这台设备上，归作者和工作区所有，直到条目建好。设置 `creates.stays` 后，弹窗会停在刚保存的条目上，新建提示里有**撤销**。不设置时，空白页会关闭。
- 两台设备互不知情时写下的两个版本会一起显示在页面上，并说明是谁、什么时候写的。选择通过 `ops.resolve-conflict` 提交，依据的是当时显示的版本。对于结构化字段，`ItemCode.version` 可以提供各个版本的文字。无法显示的值不能选择。
- 一直开着的小窗保留打开时的值和版本。中途有变化会说明，并重新询问。
- 每种条目的页面次序都一样：标题、一行信息、正文、一行标签，最后是操作；正文很长时，操作仍然留在视野里。
- 条目的主体直接显示在中间（`place: "centre"`），其余部分各是一个标签。写了同一个 `tab` 的部分共用一个标签：`tabs.relations` 放与它有关联的条目和提到它的笔记，`tabs.history` 放它经历过的一切。标签是否展开，会为这个人记住。
- 已经填写且可以修改的信息，是这一行里的一个控件；末尾的**添加**里是还空着的信息。换行时，**添加**也跟最后一项排在一起。只能查看的信息，以及输入后尚未保存的值，放在**更多信息**里。标签里能添加的内容只在那个标签里提供，不再出现在**添加**里。
- 在**子任务**中，拆分操作位于加号旁。任务通过 `PartCode.split` 提供清单步骤和相应操作。弹窗把尚未提交的标题与单个新增项的草稿存在同一处，只按显示的父任务版本提交选中的步骤。
- 能加进中心的内容（那里带 `add` 的部分），在没有下一步（`next`）时就是页面上唯一填色的操作。就地输入，一项接一项，按 Escape 结束。
- 部分用自己的话说明里面有什么（`says`）：折叠时是那一行里的一个词，在中心时是那句话里多出的一个分句。它给出几行时，还可以带上通向全部的入口（`whole`）；按下后离开弹窗，去到它们所在的地方。
- 一行提示可以打开能解决问题的字段（`mends`）。标了 `chosen` 的字段只接受列表里的选项；还没有编号的选项通过 `make` 得到编号。
- `creates.anyway` 写明空白页上哪一种拒绝可以由本人决定仍然继续，以及那时一起带上什么。
- 操作按下就做，连同 `along` 里的一切；`cameOf` 用一行话说出结果、一起变动的和留下的，“撤销”全部取回。只有话本身就是操作时才先问（`words.needed`，例如退回时写明还缺什么）；其余的话可以从“全部操作”里附上。会删除的操作（`destroys`）排在全部操作的最后，每个部分都可以在同一行里说明它有什么留下（`stays`）。
- 设备存不下刚写的内容时，弹窗在关闭前先问一次。
- `detail.copy-link`（当设备支持剪贴板时，在条目、任务行和条目评论菜单中提供**复制链接**）通过 `ui-links`（`link.ts`）返回包含 `obsidian://orbit?open=item&…` 地址的 `{ link }`，并可指向某个部分或评论（`at`）。仅本人调用时写入剪贴板并给出提示，Agent 调用只返回链接而绝不改动本地剪贴板。打开不存在、已删除或不可见的条目或评论时，只显示一句不透露任何信息的中性提示。
- `detail.showing` 告诉后面的列表正在显示哪一条；`open: false` 时说明焦点回到哪一行。

## 查看修改

打开历史，先看到最新的修改，向下滚动可继续查看更早的条目。采用这个值会按页面显示的版本，通过该字段平常的操作提交一次修改，不会撤销同一次编辑里的其他改动。导入的条目会标明来源；原作者或时间不详时不做推测。

`detail.list-changes` 接收 `item`，可选的 `limit` 为 1 至 100。把 `more` 作为 `after` 传回可继续查看，也可指定 `act` 只打开那一条。字段标有 `known: false` 时，原值无法核实。页面不完整时会有提示。批量操作若还改了读者无权查看的记录，只显示可见的修改，不显示整批的说明和输出。

## 模块怎样加入一种条目

1. 在模块的契约里用 `itemKind("lamp")` 描述页面：`field`、`part`、`item`。控件由记录的类型决定。用 `addLabel` 为补充信息的菜单命名。画不出来的页面在加载模块时就会被拒绝。
2. 把它交出去：`give(items, { id: "lamp.item", feature: "detail.item", data: lampItem })`。
3. 代码用 `ItemNow` 回答：字段的值、文字、路径、状态、提示，以及这个人现在能做的步骤。
4. 每一处修改都用 `act(operation, input, expect)` 完成。`expect` 是页面上显示过的版本。权限和状态仍由记录的所有者决定。
5. 在测试里把每个字段设一次、清一次，再读记录核对。

模块也可以通过 `detail.parts` 给别的条目加上一个部分。项目页面上的任务和决策就是这样来的：[`task/of-project.ts`](../task/of-project.ts)、[`decision/of-project.ts`](../decision/of-project.ts)。

## 测试

```sh
node --test Obsidian/orbit/test/modules/detail/rules.test.ts
node --test Obsidian/orbit/test/modules/detail/desk.test.ts
node --test Obsidian/orbit/test/modules/detail/link.test.ts
node --test Obsidian/orbit/test/modules/detail/page.test.ts
node Obsidian/orbit/test/modules/detail/detail.app.check.ts PICTURES
node Obsidian/orbit/test/modules/detail/detail.app.check.ts PICTURES judged
node Obsidian/orbit/test/modules/detail/detail.app.check.ts PICTURES phone
```

`page.test.ts` 在 Chrome 里打开页面，使用真实内核和普通输入框。`detail.app.check.ts` 的各个场景需要 Obsidian 桌面版和隔离的笔记库：真实的输入框，包括 Obsidian 被强行结束之后；交给 Agent、退回、验收和在两个版本之间选择；以及模拟手机上的页面。
