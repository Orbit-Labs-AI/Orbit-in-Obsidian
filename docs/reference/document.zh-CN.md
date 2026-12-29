# 文件登记 (`document`)

[English](document.md) | 简体中文 | [参考索引](README.zh-CN.md)

为共享范围已知的文件分配持久编号。私密路径不会写入共享编号。

| 属性 | 值 |
| --- | --- |
| 模块 | `document` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 10 未声明 |

## 设置

### 排除的文件夹 (`document.excluded-folders`)

Orbit 不在这些文件夹里创建或修改笔记。仍可阅读和评论。

| 属性 | 值 |
| --- | --- |
| 默认值 | `["Templates","Attachments","Tools","Memory","Guides","Collaboration"]` |
| 类型与范围 | `array<string> (<= 100)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | Orbit 不额外排除文件夹。 |
| 1 项 | Orbit 不写入A里的笔记。 |
| 多项 | Orbit 不写入… 等 … 个文件夹里的笔记。 |

### 扫描的文件夹 (`document.watched-folders`)

Orbit 只在这些文件夹里寻找任务、提及和审阅。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<text> (<= 100)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | Orbit 读取整个仓库里的笔记。 |
| 1 项 | Orbit 只读取A里的笔记。 |
| 多项 | Orbit 只读取… 等 … 个文件夹里的笔记。 |

### 在属性中写入文件编号 (`document.write-page-id`)

不写也能认出改了名的笔记，只有别的程序需要编号时才打开。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | Orbit 在每篇笔记的属性里写入文件编号。 |
| `false` | Orbit 不把文件编号写进笔记。 |

## 操作

### 获取或分配文件编号 (`document.ensure-key`)

返回仓库文件的持久编号；首次需要时在存储中分配，文件回到原处时恢复原编号。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或智能体 |
| 所属功能 | `document.move-tracking` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 以斜杠分隔的仓库内相对路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `created` | `boolean` | 是 | 新建编号时为真 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `private` | 无法安全登记此文件，请检查文件位置和共享范围。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 查询文件编号或路径 (`document.get-key`)

根据文件编号查询当前路径与状态，或按路径查找已有编号而不新建。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `document.move-tracking` |

#### 输入

`object`

#### 返回

`union (4)`

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 保存本机文件快照 (`document.save-snapshot`)

仅在本机保存已登记文件的大小与修改时间，以便下次启动时识别离线移动。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或智能体 |
| 所属功能 | `document.move-tracking` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `string (<= 5000000)` | 是 | — |

#### 返回

无返回值。

### 修改文件登记 (`document.update-register`)

在一次操作中记录文件改名、文件夹移动、删除、恢复或重复编号合并。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或智能体 |
| 所属功能 | `document.move-tracking` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `privateMoves` | `array<object> (<= 5000)` | 否 | — |
| `moved` | `array<object> (<= 5000)` | 否 | — |
| `deleted` | `array<string (<= 1000)> (<= 5000)` | 否 | — |
| `missing` | `array<string (<= 1000)> (<= 5000)` | 否 | — |
| `restored` | `array<string (<= 1000)> (<= 5000)` | 否 | — |
| `merged` | `array<object> (<= 5000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `moved` | `integer (0..5000)` | 是 | — |
| `deleted` | `integer (0..5000)` | 是 | — |
| `restored` | `integer (0..5000)` | 是 | — |
| `merged` | `integer (0..5000)` | 是 | — |
