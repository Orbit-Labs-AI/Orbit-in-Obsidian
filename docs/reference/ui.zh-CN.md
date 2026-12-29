# 界面基础 (`ui`)

[English](ui.md) | 简体中文 | [参考索引](README.zh-CN.md)

Orbit 的界面和窗口的外观。

| 属性 | 值 |
| --- | --- |
| 模块 | `ui` |
| 依赖 | [`runtime`](runtime.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 16 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `ui.newest-message` | 到最新一条消息 | — | `ui.newest-message` | — |
| `ui.use-orbit-look` | 使用 Orbit 的外观 | — | `ui.set-look` | — |
| `ui.use-own-theme` | 换回我自己的主题 | — | `ui.set-look` | — |

## 设置

### 界面语言 (`ui.language`)

设置 Orbit 的按钮、菜单和提示所使用的语言。

| 属性 | 值 |
| --- | --- |
| 默认值 | `obsidian` (与 Obsidian 相同) |
| 类型与范围 | `obsidian` (与 Obsidian 相同)、`zh-CN` (简体中文)、`en` (英文) |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `obsidian` (与 Obsidian 相同) | Orbit 的界面使用与 Obsidian 相同的语言，笔记内容不会被翻译。 |
| `zh-CN` (简体中文) | Orbit 的界面使用简体中文，笔记内容不会被翻译。 |
| `en` (英文) | Orbit 的界面使用英文，笔记内容不会被翻译。 |

## 操作

### 到最新一条消息 (`ui.newest-message`)

把键盘焦点移到窗口里最新的一条消息上，消息上的操作（例如撤销）于是用键盘也能按到，在笔记里也一样。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `ui.components` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `focused` | `boolean` | 是 | 是否有一条消息 |

#### 示例

```json
{
  "input": {}
}
```

### 更换窗口的外观 (`ui.set-look`)

让 Obsidian 的窗口使用 Orbit 自己的外观，或换回本人自己的主题。返回之前用的是哪一个；已经是它时什么也不改变。失败时一切保持原样。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `themes`、`surroundings` |
| 所属功能 | `ui.look` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `look` | `enum: orbit \| own` | 是 | 换成哪一个 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `before` | `enum: orbit \| own` | 是 | 之前用的是哪一个 |
| `theme` | `string (<= 300)` | 是 | 之前的主题在 Obsidian 里的名称；空着是 Obsidian 自带的外观 |
| `kept` | `array<enum: theme.css \| manifest.json> (<= 2)` | 是 | 主题文件夹 Orbit 里本人改动过的文件，没有替换 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `failed` | 文件写不进去，或 Obsidian 没有换上主题。什么都没有改变。 |
| `off` | 这个版本的 Obsidian 不让 Orbit 更换主题；要在它的设置里选。 |

#### 示例

```json
{
  "input": {
    "look": "orbit"
  }
}
```

### 记住自己的主题 (`ui.update-look`)

在这台设备上记下使用 Orbit 的外观之前的主题，以便换回。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `ui.look` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `own` | `string (<= 300)` | 否 | 使用 Orbit 的外观之前的主题；空着是 Obsidian 自带的外观 |
| `told` | `string (<= 40)` | 否 | — |

#### 返回

无返回值。
