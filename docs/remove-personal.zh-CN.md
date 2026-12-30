# 清理旧版个人插件，保留笔记和附件

[English](remove-personal.md) | 简体中文

> [!WARNING]
> 还想在新插件里使用原来的任务、评论或决策？ 请先在仓库副本上按[更新与迁移](update.zh-CN.md#从旧版多插件迁移)操作。旧版的 `Orbit/` 文件夹保存着实际记录。迁移前就把它移走，新插件可能找不到要导入的内容。

本页只适用于旧个人版仓库。请先确认装过 Orbit in Obsidian Personal，或有 `.obsidian/plugins/orbit-personal/` 文件夹。如果仓库曾由团队共用，请不要按本页操作，两个版本有些插件同名。统一插件使用的 `.obsidian/plugins/orbit/` 和 `Orbit-Ob/` 都要保留。

## 先备份整个仓库

1. 保存笔记。如果开了同步，等每台设备都完成同步，再暂停同步，并在其他设备上关闭仓库。删除操作可能传到其他设备，旧设备也可能把文件同步回来。
2. 退出 Obsidian。把整个仓库复制到所有同步目录之外，包括隐藏的 `.obsidian/` 文件夹和可能存在的 `.split-explorer` 文件。确认副本里有你的笔记、附件和 `Orbit/` 中的记录，再继续。

## 卸载插件

打开个人仓库，在“设置 → 第三方插件”中，先停用再卸载下表中已安装的插件。其他插件保持原样。最后两项是可选插件，没装就跳过。

| 插件 | 在 `.obsidian/plugins/` 下的文件夹 |
| --- | --- |
| Orbit in Obsidian Personal | `orbit-personal` |
| Orbit Board | `orbit-board` |
| Orbit Notify | `orbit-notify` |
| Orbit Split View | `orbit-split-explorer` |
| Orbit Diagrams | `orbit-diagrams` |
| Orbit PDF | `orbit-pdf` |
| Orbit Projects（可选） | `orbit-projects` |
| Orbit Cards（可选） | `orbit-tweet-card` |

退出 Obsidian。如果上表列出的文件夹仍有残留，只把对应文件夹移到备份里。不要删除整个插件目录或 `.obsidian/community-plugins.json`。如果只想卸载程序，到这里就可以了。 原有记录可以保留。

## 如果想从空白状态开始

1. 检查仓库根目录下的 `Orbit/`。旧插件使用 `store.json` 和 `data/`。里面可能还有你自己写的笔记、导出的白板和 `Orbit/任务.md` 等早期任务页。保留仍在用的内容，并检查指向它们的链接。分不清哪些文件属于插件时，先把文件夹留在原处。
2. 确认备份可用后，把剩下的旧版 `Orbit/` 文件夹和旧版分栏视图的规则文件 `.split-explorer` 移到仓库外。即使笔记属性、链接、决策代码块或附件由 Orbit 创建，也不要因此删掉它们。
3. 重新打开仓库，检查旧插件已不在列表中，并试着打开一篇笔记和一个附件。如果还显示插件不可用的面板，关闭它即可。检查其他设备后再恢复同步。所有设备核对完之前，保留备份。

如果发现内容缺失，再次暂停同步。离线打开另一份备份副本，从中找回缺少的文件。不要覆盖较新的笔记，也不要同时运行新旧插件。
