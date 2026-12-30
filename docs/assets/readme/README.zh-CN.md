# 图片说明

[English](README.md) | 简体中文

[英文首页](../../../README.md)、[简体中文首页](../../../README.zh-CN.md)、安装页和 Wiki 章节使用本目录中的图片。[MIT 许可证](../../../LICENSE)适用于项目中的代码和说明，不授予商标使用权。详见[商标使用规则](../../../TRADEMARKS.zh-CN.md)和[归属声明](../../../NOTICE.zh-CN.md)。

## 拼接图

一张拼接图把同一套演示中的几个界面放进一张 2400 px 宽的 PNG，外缘对齐，四角圆角、细边框、阴影和间距保持一致。每张拼接图有两个文件：文件名以 -en.png 结尾的显示英文界面，以 -zh.png 结尾的显示中文界面。窗口保持原始大小：在 1200 px 宽的页面上，文字和 Obsidian 里一样大。

| 拼接图 | 内容 |
| --- | --- |
| overview | 带标记原文的笔记、AlphainO 带出处的回答、任务列表和页边的评论 |
| tasks | 分栏看板、展开子任务的任务详情和目标的依赖图 |
| writing | 带统计图、数字、链接卡片和引用的笔记 |
| discuss | 页边讨论串、审阅栏和带选项的决策 |
| assistant | 带出处的回答、将要发送的内容、按含义搜索和记忆 |
| everywhere | 设置搜索、首次进入时的引导卡片和手机界面 |
| board-layouts | 同一批任务的今天、列表和表格视图 |
| decide-review | 写明理由的决策，以及审阅笔记与已通过文本的对照 |
| calendar-project | 月历、项目页面和统计 |
| blocks | 表单、按钮、热力图和 Mermaid 示意图 |
| references | 链接卡片、引用选择器、参考文献列表和笔记检查 |
| export | 导出 PDF 和 Markdown 的窗口，附有留在仓库中的内容清单 |
| inbox-messages | 收件箱、消息板和提及列表 |
| sync | 同步页面、冲突卡片和修改记录 |
| people-access | 成员和文件夹规则 |
| vault-care | 回收站、检查旧插件、维护页和归档前的预览 |
| models-tools | 账号与费用限额、已连接的程序和日志里的一次运行 |
| layout | 分栏文件列表、保存的窗口布局和外观 |
| first-steps | 指南页面和进行到一半的模块引导 |
| first-window | 第一次启动时出现一次的窗口，电脑和手机各一张 |

## 示意图

示意图是 1200 px 宽的 SVG。每张图有中英文、浅深色四个版本，文件名分别以 -en-light.svg、-en-dark.svg、-zh-light.svg 和 -zh-dark.svg 结尾。页面根据配色选择版本，无法判断时使用浅色版。每张图都自带不透明的背景，单独打开或放在黑色页面上也能读清文字和连线。

| 示意图 | 内容 |
| --- | --- |
| architecture-overview | 一次请求怎样到达存储：请求来源、同一条路和四道检查 |
| store-merge | 两台设备分开修改同一项任务，碰面后按字段合并 |
| sync-privacy-boundary | 笔记、共享记录、私密记录、搜索索引和密钥各能走多远 |
| task-lifecycle | 任务的状态以及谁可以推动状态变化；只有人能验收工作 |
| export-gate | 导出为 PDF、Word 或 Markdown 时什么离开仓库，什么留下 |
| anchor-follow | 原文经过四种修改后，评论怎样跟随 |
| agent-collaboration-flow | 从选中一句话提问到得到带出处的回答 |
| search-pipeline | 按词和按含义搜索，两者都在本机运行 |
| onboarding-trigger-flow | 首次进入某个位置时出现引导卡片 |

## 首页标志

首页将 Orbit、AlphainO 和 Obsidian 的标志并排放在标题上方。标题和简介都是页面文字，随页面配色显示，在窄屏上自动换行。

- `orbit-o.svg` 中的金色 O 取自 Orbit Brand 2026-10-31 品牌包中的 Orbit Labs 字标（`orbit-labs-wordmark-night.svg`）。首页和使用指南在浅色和深色背景上都使用同一个透明底的 O，保留了原来的轮廓和香槟金渐变。
- Orbit 创始成员 Alphainfix 为 [AlphainO](https://github.com/Alphainfix/AlphainO) 创作了小熊猫美美。标志 alphaino-mark.svg 取自 AlphainO 图标源码中的 alphaino-panda-color。公开再分发所需的书面授权仍在发布检查清单上。
- obsidian-logo-gradient.svg 取自 [Obsidian 原图](https://obsidian.md/images/obsidian-logo-gradient.svg)，仅统一了换行符。按照[品牌要求](https://obsidian.md/brand)，标志单独展示，链接到 [Obsidian](https://obsidian.md/)。Orbit 由 Orbit Labs 独立开发，Obsidian 没有参与，也未为其背书。

## 演示内容

截图和拼接图中的仓库、人物、笔记、任务、评论、回答和数据都是为演示编写的。它们围绕一次潮间带观测站的秋季调查展开；其中的笔记、样方计数、统计图、姓名和数字均为虚构，与真实观测站和真实人物无关。只有 references 的参考文献列表里那两篇论文是真实发表的，并按发表时的信息引用：Paine 和 Levin 1981，Guichard 等 2003。图中 AlphainO 的回答也是为同一演示准备的。中文图片显示中文 Obsidian，英文图片显示英文 Obsidian，两者使用同一个仓库、同一批人物和同一个故事。

## 重新制作图片

示意图由 Python 脚本生成，每张图的四个版本共用一套布局。先用对应配色的背景铺满画布，再绘制图形和文字。在黑、白两种底色上按 1200 px 宽检查重叠、裁切和对比度，也要在手机宽度下查看。

拼接图在隔离的 Obsidian 配置中用虚构仓库从开发版截取，再由 Headless Chrome 页面把窗口拼接为 2400 px 宽，不缩放，也不裁切。屏幕文字和图注来自同一套演示数据。一条命令就能在大约十分钟内重拍全部拼接图：`node Obsidian/orbit/test/pictures/take.ts`；只要其中几张时，在后面写上 `zh` 或 `en` 和图名。需要一台装有 Obsidian 和 Google Chrome 的 Mac，以及约 5 GB 空闲内存；做好的图放在 `pictures-taken/plates`。

需要修改图片时，在脚本中修改文字或布局，重新渲染中英文的浅色和深色文件，并在页面显示宽度下再次检查。
