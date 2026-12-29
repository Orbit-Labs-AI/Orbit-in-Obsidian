# 属性 (`property`)

[English](property.md) | 简体中文 | [参考索引](README.zh-CN.md)

按工作空间自己的方案读写和整理笔记属性，并记录作者。

| 属性 | 值 |
| --- | --- |
| 模块 | `property` |
| 依赖 | [`document`](document.zh-CN.md)、[`identity`](identity.zh-CN.md) |
| 适用范围 | — |
| 平台 | — |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `property.tidy` | 整理这篇笔记的属性 | — | — | — |

## 设置

### 自动记录笔记作者 (`property.auto-author`)

撤销编辑时，这些信息也一起撤销。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 新建或修改笔记时，Orbit 在属性里记下作者和日期。 |
| `false` | 新建或修改笔记时，Orbit 不记作者和日期。 |
