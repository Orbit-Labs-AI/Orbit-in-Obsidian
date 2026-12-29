# Obsidian Sync (`obsidian-sync`)

[English](obsidian-sync.md) | 简体中文 | [参考索引](README.zh-CN.md)

查看这台设备的 Obsidian Sync 状态和记录同步限制。

| 属性 | 值 |
| --- | --- |
| 模块 | `obsidian-sync` |
| 依赖 | `host`、[`sync`](sync.zh-CN.md) |
| 适用范围 | 可开关；个人空间 |
| 平台 | 4 全平台 |

## 操作

### 冲突时另存一份 (`obsidian-sync.enable-conflict-copies`)

将本机 Obsidian Sync 的冲突处理从自动合并改为另存副本。已有笔记和副本不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `obsidianSync` |
| 所属功能 | `obsidian-sync.settings-status` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 开启“同步所有其他文件类型” (`obsidian-sync.enable-other-types`)

在当前设备的 Obsidian Sync 中开启“同步所有其他文件类型”，以允许同步 Orbit 记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `obsidianSync` |
| 所属功能 | `obsidian-sync.settings-status` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 打开 Obsidian Sync 设置 (`obsidian-sync.open-settings`)

打开 Obsidian Sync 设置页，方便查看或更改同步选项。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `obsidianSync` |
| 所属功能 | `obsidian-sync.settings-status` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```
