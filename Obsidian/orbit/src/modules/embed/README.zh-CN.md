# 嵌入条目（`embed`）

[English](README.md) | 简体中文

让任务、决策、审阅、项目、讨论和留言以实时行内链接、独立卡片或实时块的形式直接出现在笔记正文中，同时在不带 Orbit 时仍保持可读的普通 Markdown。

## 契约

声明于 `Obsidian/orbit/src/contracts/embed.ts`：

- `embed.list`：列出笔记中提到的全部条目，返回当前标题、状态、说明句以及笔记中的标题是否过时。
- `embed.get`：生成条目的 `link`、`card` 或 `block` Markdown 写法。
- `embed.update`：一步撤销地在 `link`、`card` 与 `block` 之间切换条目的显示形式。
- `embed.update-titles`：更新笔记中已改名条目的旧标题，同时保留作者自定义的说法。
- `embed.list-places`：列出提到某个条目的笔记及所在行。在条目详情中展开**提到它的笔记**，选择**查找提到它的笔记**后才会查找。仅打开详情不会读取笔记正文。
- `embed.open-here` 与 `embed.open-picker`：打开光标处条目或插入条目的命令。
- `embed.kinds`：供 `detail.items` 之外的条目类型注册的扩展点。

## 文件

| 文件 | 作用 |
| --- | --- |
| `known.ts` | 面向 `detail.items` 与 `embed.kinds` 的去重订阅中心 |
| `read.ts` | 实现 `embed.list`、`embed.get` 与导出纯文本格式 |
| `form.ts` | 实现 `embed.update` 与 `embed.open-here` |
| `titles.ts` | 实现 `embed.update-titles` 与 `embed.stale-title` 检查规则 |
| `places.ts` | 实现 `embed.list-places` 与 `embed.where` 详情折叠区 |
| `insert.ts` | 实现 `embed.open-picker`、受管光标插入与粘贴地址格式转换 |
| `picker.ts` | 实现基于 `search.items` 的 `embed.picker` 条目选择弹窗 |
| `paste.ts` | 注册条目地址的 `ui.pasting` 粘贴转换（链接、卡片、实时块、原地址） |
| `marks.ts` | 实时行内/卡片标记以及含下一步与切换形式的点击浮卡 |
| `index.ts` | 连接全部操作与扩展贡献 |
