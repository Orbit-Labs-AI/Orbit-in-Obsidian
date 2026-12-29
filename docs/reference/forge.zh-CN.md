# GitHub (`forge`)

[English](forge.md) | 简体中文 | [参考索引](README.zh-CN.md)

在相关笔记旁显示 GitHub 的议题和拉取请求。

| 属性 | 值 |
| --- | --- |
| 模块 | `forge` |
| 依赖 | [`auth`](auth.zh-CN.md)、`host` |
| 适用范围 | — |
| 平台 | — |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `forge.publish-note` | 把这篇笔记发布到 GitHub | — | — | — |

## 设置

### GitHub API 地址 (`forge.api-address`)

只有自建或企业版 GitHub 才需要改。

| 属性 | 值 |
| --- | --- |
| 默认值 | `"https://api.github.com"` |
| 类型与范围 | `string (<= 200)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `"https://api.github.com"` | 这台设备连接的 GitHub 在 https://api.github.com。 |

### GitHub 连接方式 (`forge.auth-source`)

访问令牌只保存在系统的钥匙串里。

| 属性 | 值 |
| --- | --- |
| 默认值 | `auto` (自动识别) |
| 类型与范围 | `auto` (自动识别)、`token` (保存的访问令牌)、`gh` (GitHub 命令行 (gh))、`git` (Git 钥匙串) |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `auto` (自动识别) | 这台设备自动选择连接 GitHub 的方式。 |
| `token` (保存的访问令牌) | 这台设备用保存的访问令牌连接 GitHub。 |
| `gh` (GitHub 命令行 (gh)) | 这台设备用 GitHub 命令行工具连接 GitHub。 |
| `git` (Git 钥匙串) | 这台设备用 Git 保存的登录信息连接 GitHub。 |
