# Tweet Card

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.5.0-7C3AED?logo=obsidian&logoColor=white)](#环境要求)

**把 X 帖子链接单独粘贴成一行，Obsidian 就把它显示成一张卡片。**

Tweet Card 是一个 Obsidian 插件。它把 X（Twitter）帖子链接显示为卡片，展示作者、正文、图片、视频、引用帖、链接预览和投票，实时预览与阅读视图都支持。插件没有依赖，也没有构建步骤：`main.js` 就是源码。

- [功能](#功能)
- [环境要求](#环境要求)
- [安装](#安装)
- [使用](#使用)
- [命令与设置](#命令与设置)
- [数据与隐私](#数据与隐私)
- [开发与测试](#开发与测试)
- [限制](#限制)
- [卸载](#卸载)

## 功能

- **只为单独成行的链接生成卡片。** 单独占一行的帖子链接会变成卡片，列表项、任务和引用里也可以。句中的链接、带自定义文字的 `[文字](链接)`，以及代码块、行内代码、公式和注释里的链接保持普通链接。
- **边写边显示。** 在实时预览中，链接一粘贴卡片就出现。光标在该行时会露出链接以便修改，离开后只显示卡片。点击卡片的空白处会把光标移到该行。
- **完整的帖子内容。** 作者、认证标志、带链接的正文、@提及、话题标签与股票代码、图片、视频和 GIF（视频在卡片内播放）、引用帖、链接预览、投票、“回复”对象，以及长帖的**显示更多**。
- **清楚的失败提示。** 已删除或不公开的帖子显示提示；加载失败的帖子提供**重试**。
- **融入你的库。** 颜色跟随 Obsidian 当前的明暗主题，卡片上的文字跟随 Obsidian 的语言（英文或简体中文）。

可识别的链接：`x.com`、`twitter.com` 及其 `www.`、`mobile.` 子域，以及 `fxtwitter.com`、`vxtwitter.com`、`fixupx.com` 和 `fixvx.com`。`?s=20` 等跟踪参数和 `/photo/1` 等后缀不影响识别。

## 环境要求

- Obsidian 1.5.0 或更高版本。插件没有限定只用于桌面端，但只在桌面端测试过。
- 卡片首次加载时需要能访问 X。

## 安装

把 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<库>/.obsidian/plugins/orbit-tweet-card/`，或者用脚本完成：

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Obsidian/tweet-card
./install.sh /path/to/vault
```

然后在 Obsidian 中打开 **设置 → 第三方插件**，刷新已安装插件列表（或重启 Obsidian），打开 **Tweet Card**。更新的方法相同；脚本不会改动库里的 `data.json`。

## 使用

把帖子链接单独粘贴成一行：

```markdown
- Release notes
	- https://x.com/sample/status/2106822318479839280
```

卡片会替代链接显示。把光标移到该行即可查看或修改链接。

## 命令与设置

| 名称 | 作用 | 默认值 |
|---|---|---|
| 命令：**刷新当前笔记的推文卡片** | 重新下载当前笔记中链接的帖子，例如更新点赞数 | — |
| 设置：**在实时预览中显示卡片** | 编辑时也显示卡片；阅读视图始终显示 | 开 |
| 设置：**本机缓存** → **清除** | 清空本设备的缓存 | — |

## 数据与隐私

- 帖子数据来自 `cdn.syndication.twimg.com`，即 X 官方嵌入所用的公开接口；失败时退回 X 的 oEmbed 接口 `publish.x.com`，它只提供文字。整个过程不需要账号、令牌或 API 密钥。
- 显示卡片会向 X 请求帖子及其图片，与在网页里嵌入帖子相同，不会发送到其他地方。
- 本机最多缓存 300 条帖子，与设置一起存在 `.obsidian/plugins/orbit-tweet-card/data.json`，离线时仍能显示文字。笔记里始终只保存链接本身。
- 读不到 X 的数据时，卡片会说明情况并链接到原帖，不会改动笔记。

## 开发与测试

Tweet Card 在 `tweet-card` 分支上开发，只通过发布 pull request 进入 `main`；详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。测试需要 Node.js 22.19 或更高版本，使用合成的 fixture，从不访问 X：

```sh
cd Obsidian/tweet-card
npm test
```

测试覆盖链接识别、正文实体、回复、投票、链接预览、引用帖、视频选择、回退链、缓存与请求队列，以及发布元数据。渲染、实时预览中的编辑和真实网络访问是在 macOS 上的 Obsidian 1.14 中手动检查的，覆盖明暗主题和窄窗口，尚未自动化。

## 限制

- 图片和视频会被裁成两种形状：单张横图和所有多图网格为 16:9，单张方图或竖图为 1:1。
- X 只返回长帖的开头；**显示更多**会在 X 上打开完整帖子。
- syndication 接口没有公开文档。如果 X 修改它，卡片会退回 oEmbed 的文字，或显示失败提示。
- 未在移动端 Obsidian 上测试。

## 卸载

在 **设置 → 第三方插件** 中关闭插件，然后删除 `<库>/.obsidian/plugins/orbit-tweet-card/`。该文件夹也包含缓存和设置（`data.json`）；笔记不会被改动。

## 许可证

[MIT](../../LICENSE)
