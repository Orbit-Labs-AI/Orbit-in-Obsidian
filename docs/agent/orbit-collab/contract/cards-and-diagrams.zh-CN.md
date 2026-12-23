---
added: 2026-12-23
---

# 卡片和图表

[English](cards-and-diagrams.md) | 简体中文

Orbit Cards 把单独成行的链接画成卡片，并从网络获取卡片要显示的内容。Diagrams 为 Obsidian 绘制的图表配色，并增加热力图和文件夹地图；它不使用网络，也从不改动笔记。两个插件都不写共享记录。成员请看[指南](../../../human/zh-CN/orbit-collab/cards-and-diagrams.md)。

源码：`Obsidian/tweet-card/src/`、`Obsidian/diagrams/src/`、`Obsidian/orbit-core/ui/image-clipboard.js`

## 记录

| 记录 | 位置 | 由谁写 | 何时消失 |
| --- | --- | --- | --- |
| 卡片缓存 | `<config>/plugins/orbit-tweet-card/cache.json` | Orbit Cards | 在设置里点**清除**，或随插件一起删除 |
| **离线模式** | Obsidian 的本地存储，`orbit-tweet-card-offline` | 成员，只对这台设备有效 | 关闭时 |

```json
{
  "v": 3,
  "entries": { "github:issue:acme/widgets#3": { "data": {}, "public": true, "fetched": 1766400000000, "used": 1766400000000 } },
  "heights": { "x:2061747648764530968|480": 312 }
}
```

- 缓存只留在这台设备上：插件文件夹里，Orbit Sync 只共享构建出来的 3 个文件。
- 缓存保留最近用过的卡片，最多 `cacheSize` 张（默认 300），总共约 2,000,000 个字符，另外保留 500 个高度。`v` 不同的文件按空文件处理。
- GitHub 的条目只有带 `public` 时才保留，表示这是不用账号就能得到的内容。Orbit Projects 给出的内容从不写进这里。
- 在团队的 `sync.json` 里，Orbit Cards 的设置写作 `settings.<name>`，Diagrams 的设置直接写名称。**离线模式**不能共享。

## 哪些链接是卡片

1. 链接单独占一行。前面只能有缩进、引用标记、列表标记或任务框。
2. X 帖子的网址直接写出来就是卡片。带文字的 `[text](address)`，只有开启 `namedLinks` 时才是卡片。
3. 其他链接都要有标题 `card`：`[text](address "card")`。
4. 标题为 `nocard` 的链接永远不是卡片。其他标题没有影响。
5. 代码、公式、注释和笔记属性里的链接都不是卡片。以 `---` 开头、后面没有结束行的笔记没有属性。开启 `skipArchive` 后，名为 `Archive` 的文件夹以下和 Obsidian 排除的文件里也没有卡片。

| 卡片 | 网址 | 多久后重新获取 |
| --- | --- | --- |
| X 帖子 | `x.com`、`twitter.com`、`fxtwitter.com`、`vxtwitter.com`、`fixupx.com`、`fixvx.com` 上的 `/status/<number>` | `refreshHours`，默认 12 小时 |
| GitHub | `github.com/<owner>/<repo>`，后面可以带 `/issues/<number>`、`/pull/<number>` 或 `/commit/<hash>` | 1 小时；仓库 24 小时，提交 365 天 |
| 网页 | 其他任何 `https` 网页 | 7 天 |

## 宽度

1. 卡片自己的宽度写在链接文字末尾：`|` 加 2 到 4 位数字，例如 `[text|480](address "card")`。前面有反斜杠时，`|` 只是普通文字；实时预览的标注框和嵌入里看不出这个区别，所以在那里也按宽度算，直到有人调整这张卡片的宽度。
2. 没有自己的宽度时，使用设置 `width`：320 到 800 px，默认 550。
3. 卡片不会超出正文宽度。保存的宽度小于 280 px（X 帖子）或 240 px（其他）时，按这个最小值显示。

## 笔记何时会被改动

1. 只有以下情况，Orbit Cards 才会改动笔记：成员粘贴网址，使用卡片菜单、拖动边缘或执行命令**切换卡片 / 链接**；或者 Agent 发出 `cards.switch`、`cards.resize`。卡片获取到的内容从不改动笔记。
2. 开启 `pasteLinks` 后，粘贴的网址会变成链接，条件是：剪贴板里没有别的内容，没有选中文字，光标不在链接里，也不在上面第 5 条不允许卡片的地方。在空行上，链接带标题 `card`；在一行文字中间则不带。
3. 每次改动前，Orbit Cards 都向 Orbit Identity 查询成员能否编辑这篇笔记；写入文件时，会在写入过程中再查一次。还没有答案，或者在团队知识库里得不到答案时，什么都不改。没有对应文件的文本框（例如正在写的新评论）不需要查询。各项权限见[权限](rights.zh-CN.md)页。
4. 切换为卡片时写入标题 `card`。切换为链接时去掉标题和宽度；如果 X 帖子去掉后仍然是卡片，就写入 `nocard`。
5. 链接已有自己的标题时，标题保持不变：可以设置宽度，但不能切换。
6. 在实时预览中，一次改动是编辑器里的 1 步。在其他地方，Orbit Cards 先保存已打开窗格里输入的内容，再改动文件中唯一符合的那一行：在卡片所在的部分里找；如果笔记已经不是绘制时的样子，则在整篇笔记里找。没有符合的行，或者多于 1 行时，什么都不改。
7. 卡片只改动它所在的那段文字。在评论、任务说明、投票或画布里，卡片没有可拖动的边缘；切换时什么都不改，并会说明。

## 卡片会向网络请求什么

1. 只有即将看到的卡片才发出请求：距离可见区域 600 px 以内；在实时预览中，编辑器绘制这一行时就发出，但光标在这一行上时要等 0.5 秒。
2. 粘贴时、链接不是卡片时，以及在**离线模式**下，都不发出请求。开启离线模式时，排队的请求和还在路上的回答也会丢弃。
3. 最多 4 张卡片同时请求。每张卡片最迟 20 秒后放弃，域名解析也算在内。
4. X 帖子向 `cdn.syndication.twimg.com` 请求；失败时，再向 `publish.x.com` 只请求文字。没有 Orbit Projects 时，GitHub 卡片向 `api.github.com` 请求，不带令牌。两者都通过 Obsidian 的 `requestUrl` 发出，所以电脑上的代理有效。
5. Orbit Projects 已连接时，由它提供 GitHub 的内容：先用设备上已有的，再用成员的账号请求；Orbit Cards 接触不到令牌。Orbit Projects 已启用但没有连接，或者连接的不是 `github.com` 时，改用公开地址请求。
6. 网页只读到 `</head>`，最多 512 KB。Orbit Cards 不发送 Cookie，不运行脚本，也不加载图片。
7. 网页只通过 `https` 和默认端口请求，网址里不能有用户名或密码，也从不请求私有或保留地址。链接本身、域名解析的结果和每次重定向（最多 5 次）都要符合这些条件；连接只使用检查过的地址。在移动端只检查链接本身。
8. X 帖子的图片来自 `pbs.twimg.com` 和 `abs.twimg.com`，播放的视频来自 `video.twimg.com`。它们由 Obsidian 的窗口直接加载。在**离线模式**下，已保存的帖子不显示图片和视频：头像换成作者名字的首字，媒体换成通往帖子的链接。

| 状态 | 卡片显示 | 最早何时再次请求 |
| --- | --- | --- |
| `error` | **暂时无法加载。** 或 **无法加载链接。** | 1 分钟后，之后依次为 2、4、5 分钟 |
| `refused` | **已拒绝：私有或保留地址（如 fake-IP DNS）。** | 同上 |
| `gone` | **帖子不可用。** 或 **页面不可用。** | 1 小时后 |
| `connect` | **连接 GitHub 查看详情** | 10 分钟后 |

- **重试**和**刷新当前笔记的卡片**会立即请求。
- 请求期间和请求失败时，屏幕上仍显示原来的内容。只有 `gone` 会替换它，并把它从缓存中删除。只有文字的 X 帖子不会替换完整的帖子。
- 达到 GitHub 的请求上限后，在 GitHub 给出的时间之前不再请求公开地址。
- GitHub 重新回应 Orbit Projects，而且剩余的请求次数足够时，没有得到回答的 GitHub 卡片会自动请求；Orbit Projects 的账号或连接改变时，所有 GitHub 卡片都会重新请求。前一个账号的内容不会留在屏幕上。

## 图表由谁绘制

1. 每个 `mermaid` 代码块都由 Obsidian 绘制：从 Obsidian 1.15 起用 Pele，在 1.14 中用 Mermaid。
2. 使用 Pele 时，Diagrams 用一个带有自己的 `mount` 和 `render` 的对象代替全局的 `pele`，其余内容仍从原对象读取。使用 Mermaid 时，它替换 `mermaid.render`，并设置 Mermaid 的颜色。
3. 停用 Diagrams 时会恢复原来的对象，除非后来又有别的插件替换了它。
4. Obsidian 启动时从不等待渲染器。遇到第一张图表或第一次检查时，才加载 Pele。
5. 在笔记窗格里，图表距离可见区域 300 px 以内时才绘制，由近到远。悬停预览、白板和打印时立即绘制。绘制失败的图表会显示错误，不影响其他图表。
6. **复制图片**把图表连同背景生成 PNG，尺寸是图表的 2 或 3 倍，每边最多 4,096 px。Obsidian 自己的菜单项也会把嵌入的 `svg`、`webp`、`gif`、`avif`、`bmp`、`tif` 或 `tiff` 转成 PNG。

## 热力图代码块

以 `heatmap` 开头的 `mermaid` 代码块；前面还可以有写明标题的 front matter。`%%` 之后是注释。

| 行 | 含义 | 不写时 |
| --- | --- | --- |
| `columns [Mon, "Tue, late"]` | 各列的名称。名称里有逗号时要加引号 | 报错 |
| `row Name [1, -]` | 一行数据，每列一个数字；`-` 或留空表示没有数据。名称里有方括号时要加引号 | 报错 |
| `title Text`、`unit h` | 标题；单位，显示在图例和单元格的详情里 | 没有 |
| `colors risk` | `sequential`、`diverging` 或 `risk` | `sequential` |
| `scale 0 --> 8` | 颜色两端对应的数值 | 最小值和最大值；全部大于 0 时从 0 开始，`diverging` 除外 |
| `center 2` | `diverging` 的中点 | 范围跨过 0 时就用它，否则用范围的中点 |
| `values off` | `on` 或 `off`：是否在单元格里写出数字 | 不超过 16 列，且单元格不小于 30 px 时写出 |
| `accTitle: Text`、`accDescr: Text` | 给读屏软件的标题和说明 | 用标题 |

错误会指出是哪一行，例如 `L4: colour red`。`Row Name` 表示这一行的数字太少或太多。

## 文件夹地图代码块

语言为 `orbit-folders` 的代码块，每行写一个 `key: value`。以 `#` 或 `%%` 开头的行是注释。

| 选项 | 值 | 不写时 |
| --- | --- | --- |
| `root` | 一个文件夹，不区分大小写 | 整个知识库 |
| `depth` | 1 到 20，或 `all` | `all` |
| `agent` | `top`：显示 Agent 文件夹，但不显示里面的内容；`all`；`none` | `top` |

1. 地图不显示文件，不显示名称以点开头的文件夹，也不显示知识库最上层的 `Archive` 和 `私有`。`root` 指向这些位置，或者指向不存在的文件夹时，只画出一个带问号的方框。
2. 哪些是 Agent 文件夹，由 Orbit Split View 判断；没有它时按名称判断（`AGENT_FOLDERS`）。`root` 本身是 Agent 文件夹时，`top` 会画出下面 1 层。
3. Orbit Split View 分栏显示时，整个知识库的地图按栏分组：**上层**、**中层**和**下层（智能体）**。日志和 Agent 文档的文件夹用虚线边框。
4. 新建、改名或删除文件夹 0.4 秒后，以及分栏或语言改变时，地图会重画。新图画好之前，旧图保持不变。
5. 笔记里的地图会跳过读不懂的行；检查时会报告这些行。

## 错误

| 成员看到的文字 | 何时出现 |
| --- | --- |
| **编辑权限尚未确认，笔记未改动。** 或 **Orbit Identity 尚未识别你的 GitHub 账号。** | 还不知道成员能否编辑 |
| “无编辑权限。”和负责人 | 成员不能编辑 |
| **这条链接已有标题，未改动笔记。** | 链接有自己的标题 |
| **无法确定要改的是哪条链接，未改动笔记。** | 没有符合的行，或者多于 1 行 |
| **这篇笔记刚刚有变化，请稍等片刻再试一次。** | 打开的窗格和文件里的文字不同 |
| **卡片改动未能保存，请先检查笔记再重试。** | 写入失败；笔记可能已经改动 |
| **文件夹地图绘制失败，笔记未改动。** | 绘制失败；下次文件夹有变化时会再试 |

诊断记录以 `tweet-card.` 或 `diagrams.` 开头，从不包含网址或标题。

## 接口

| 名称 | 给出什么 |
| --- | --- |
| Orbit Cards 的 `api.request` | `cards.switch`、`cards.resize` 和 `cards.refresh`，见[桥接参考](../agent-bridge-reference.zh-CN.md) |
| Diagrams 的 `api.check(pathOrText)` | 绘制一篇笔记里的图表和文件夹地图，或者一段图表文字。返回 `{ status, runId, path, engine, blocks, failed, results }`；每个结果有 `line`、`ok` 和 `type`，出错时有 `error`，使用 Pele 时还有 `errorLine` 和 `errorColumn` |
| `window.orbitDiagramsCheck` | 最近一次检查：`status` 先是 `running`，然后是 `done`；Diagrams 被停用时为 `cancelled` |
| `orbit-projects:changed` | Orbit Cards 根据 `reason` 重新请求全部 GitHub 卡片（`connection`）或 `keys` 里的卡片（`status`），或者重画有变化的卡片（`cards`、`items`、`lists`） |
| `orbit-access:changed`、`orbit-split-view:changed` | Orbit Cards 显示或隐藏可拖动的边缘；Diagrams 重画文件夹地图 |

## 旧版本

- 旧版本还会把 Orbit Projects 给出的内容写进 `cache.json`。当前版本第一次启动时会删除这些条目。
- 旧版本切换链接时，会删掉链接自己的标题。
