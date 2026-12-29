# 归档与删除 (`lifecycle`)

[English](lifecycle.md) | 简体中文 | [参考索引](README.zh-CN.md)

归档、删除和恢复笔记，连同属于它的全部内容。

| 属性 | 值 |
| --- | --- |
| 模块 | `lifecycle` |
| 依赖 | [`document`](document.zh-CN.md)、`index`、[`store`](store.zh-CN.md) |
| 适用范围 | — |
| 平台 | 11 未声明 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `lifecycle.archive` | 归档这篇笔记 | — | — | — |
| `lifecycle.restore` | 恢复这篇归档的笔记 | — | — | — |

## 设置

### 归档文件夹 (`lifecycle.archive-folder`)

原来的子文件夹会保留，归档的笔记可以恢复。

| 属性 | 值 |
| --- | --- |
| 默认值 | `"Archive"` |
| 类型与范围 | `string (<= 200)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `"Archive"` | 归档的笔记移到Archive。 |
