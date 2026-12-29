# 模块 `ui`

[English](README.md) | 简体中文

> [!CAUTION]
> 这份开发者指南由 Agent 撰写，尚待人工审阅。

负责窗口的外观。所有模块共用的界面组件在 [`src/ui`](../../ui/index.ts)。契约见 [ui.ts](../../contracts/ui.ts)。

## Orbit 的外观或自己的主题

首次启动后的一次性轻提示、“通用”设置页和外观命令都通过 `ui.set-look { look: "orbit" | "own" }` 切换外观。新仓库首次启动且尚未启用 Orbit 外观时，Orbit 不会自行改变窗口，只在角落显示一条自动消失的轻提示并提供**试试看**（试用后提供**撤销**）；更新与之后的启动不再提示。Agent 调用前必须先征得同意。操作返回之前的外观；如果当前已使用所选的外观，就不做改动。

Orbit 的外观是 Obsidian 的一个主题，名称为 `Orbit`，而不是插件的样式。因此它在启动的第一刻就已生效，用户的 CSS 代码片段仍然优先，停用 Orbit 之后它也保留。

| 步骤 | 失败时 |
| --- | --- |
| 写入 `themes/Orbit/` 里缺少或较旧的文件：先 `theme.css`，后 `manifest.json` | 恢复原有内容 |
| 在这台设备上记下本人自己的主题 | 收回写入的文件 |
| 换上主题，并等到 Obsidian 加载完成，不论这台设备读取要多久 | 换回之前的主题，收回写入的文件 |

如果这个版本的 Obsidian 不允许插件更换主题，文件会保留，拒绝的说明会指出在哪里选择。`own` 换上记下的主题；那个主题已不存在时，换回 Obsidian 自带的外观。

当前使用哪种外观，只有 Obsidian 知道。设置页从那里读取，并跟随每一次改变，包括在 Obsidian 自己的设置里所做的改变。本人的主题在换上 Orbit 的外观时和每次启动时记下。

## 被改动过的文件

每个文件自己说明它是否仍是 Orbit 写入的样子（[files.ts](files.ts)）：`theme.css` 的第一行含有版本和其余内容的摘要，清单文件则等于其版本对应的原文。这在每台设备上都有效，不需要另外记录。改动过的文件从不覆盖；每个版本提示一次，“通用”设置页始终说明。另一台设备上较新的 Orbit 写入的文件也会保留。缺少和较旧的文件在启动时写入。

写入文件时，旁边会有一份 `.part` 副本。如果 Obsidian 在中途结束，下次启动时会发现文件只是副本的开头，并重新写入。

## 修改外观

[theme.ts](theme.ts) 由程序生成。请修改 [map.json](../../../scripts/look/map.json) 或从 Orbit Brand 复制来的[设计变量](../../../scripts/look/tokens/)，提高其中的 `theme.version`，然后在仓库根目录运行：

```sh
node Obsidian/orbit/scripts/look/build.ts
npm run check:look
node Obsidian/orbit/test/ui/look/record.ts
node Obsidian/orbit/test/ui/look/measure.ts --numbers
```

`record.ts` 和 `measure.ts` 需要 Chrome 和已安装的 Obsidian。`record.ts` 记下 Obsidian 在哪里设置我们的变量，以及组件验证时使用的外观。`measure.ts` 检查对比度、语法、代码片段和强调色，并确认有错误的映射会被拒绝；写出 `values`、`snippets`、`accents` 或 `faults` 时只运行对应的部分。

## 测试

`npm test -- modules/ui/look` 在模拟的 Obsidian 主题上运行这个操作，让每一步都失败一次，也让 Obsidian 在每一步之后结束一次。`node Obsidian/orbit/test/modules/ui/look.app.check.ts` 在隔离的 Obsidian 里分几部分走一遍，各部分列在 `appParts` 中；`updated` 显示从没有这个选择的旧版 Orbit 更新后看到的首页。

外观在 macOS、Windows、Linux、平板和手机上的做法相同。Windows、Linux 和真实手机尚未试过。
