# 模块 `detail`

[English](README.md) | 简体中文

不论从哪里点开，条目都在同一个弹窗里打开。新条目用的是同一页，只是空白。模块要给出什么，它的条目才能在这里打开，写在[契约](../../contracts/detail.ts)里；任务是[第一个例子](../../contracts/task.ts)（`taskItem`），代码在 [`task/page.ts`](../task/page.ts)。

## 它做什么

- `detail.open` 显示一个条目；给出某个部分时停在那里，并带上它在列表里的前后各条，供上一条、下一条使用。使用者正在看别的内容时，Agent 只能提示，不能替他打开。
- `detail.open-new` 显示某个操作的空白页，例如 `task.create`。每张空白页把自己的文字和发送用的键保存在这台设备上，直到条目建好。
- `detail.showing` 告诉后面的列表正在显示哪一条；`open: false` 时说明焦点回到哪一行。

## 模块怎样加入一种条目

1. 在模块的契约里用 `itemKind("lamp")` 描述页面：`field`、`part`、`item`。控件由记录的类型决定。画不出来的页面在加载模块时就会被拒绝。
2. 把它交出去：`give(items, { id: "lamp.item", feature: "detail.item", data: lampItem })`。
3. 代码用 `ItemNow` 回答：字段的值、文字、路径、状态、提示，以及这个人现在能做的步骤。
4. 每一处修改都用 `act(operation, input, expect)` 完成。`expect` 是页面上显示过的版本。权限和状态仍由记录的所有者决定。
5. 在测试里把每个字段设一次、清一次，再读记录核对。

模块也可以通过 `detail.parts` 给别的条目加上一个部分。

## 测试

```sh
node --test Obsidian/orbit/test/modules/detail/rules.test.ts
node --test Obsidian/orbit/test/modules/detail/desk.test.ts
node --test Obsidian/orbit/test/modules/detail/page.test.ts
node Obsidian/orbit/test/modules/detail/detail.app.check.ts <存放图片的文件夹>
```

第三个在 Chrome 里打开页面，用的是真实内核和普通输入框。最后一个需要 Obsidian 桌面版；它在隔离的库里检查真实的输入框，包括 Obsidian 被强行结束之后。
