# 项目 (`project`)

[English](project.md) | 简体中文 | [参考索引](README.zh-CN.md)

同一目标的任务和笔记。

| 属性 | 值 |
| --- | --- |
| 模块 | `project` |
| 依赖 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 11 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `project.create` | 新建项目 | — | `project.create` | — |
| `project.open` | 打开项目 | — | — | — |

## 操作

### 归档项目 (`project.archive`)

项目结束，不再出现在选择和分组里；任务不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.end` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | — |

### 新建项目 (`project.create`)

新建项目，不自动合并同名项目；所有更改均可撤销。团队空间中将使用者设为项目负责人，不授予额外权限。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.record` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string (<= 100)` | 是 | 怎么称呼它 |
| `about` | `string (<= 20000)` | 否 | 要做成什么，几句话就够 |
| `note` | `key(file)` | 否 | 说明目标的笔记 |
| `files` | `array<string> (<= 500)` | 否 | 别处也属于它的笔记和附件 |
| `repositories` | `array<string (<= 200)> (<= 50)` | 否 | 在 GitHub 上查看的仓库，格式为 owner/name |
| `again` | `boolean` | 否 | 这是某个项目以前的名称；仍要新建 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `former-name` | 有项目以前叫这个名称 |
| `name-taken` | 已有这个名称的项目 |

#### 示例

```json
{
  "input": {
    "name": "Spring guide"
  }
}
```

### 删除项目 (`project.delete`)

放进回收站，30 天内可以恢复；任务保留编号，恢复后重新归入。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.end` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | — |

### 查看项目 (`project.get`)

给出项目的全部字段。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.record` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string (<= 100)` | 是 | 怎么称呼它 |
| `formerNames` | `array<string (<= 100)> (<= 100)` | 是 | — |
| `about` | `string (<= 20000)` | 是 | — |
| `note` | `key(file) \| null` | 是 | — |
| `folders` | `array<string (<= 1000)> (<= 50)` | 是 | — |
| `files` | `array<key(file)> (<= 500)` | 是 | 别处也属于它的笔记和附件 |
| `repositories` | `array<string (<= 200)> (<= 50)` | 是 | 在 GitHub 上查看的仓库，格式为 owner/name |
| `lead` | `string (<= 80) \| null` | 是 | — |
| `members` | `array<string (<= 80)> (<= 100)` | 是 | 谁在做，分配时先列出 |
| `archived` | `boolean` | 是 | 已结束 |
| `branches` | `record<string, string (<= 250)>` | 是 | 发布到每个仓库的哪个分支 |
| `targets` | `record<string, string (<= 1000)>` | 是 | 发布到每个仓库的哪个文件夹 |
| `key` | `key(project)` | 是 | — |
| `revision` | `string (<= 1600)` | 是 | — |

### 从旧版存储接管：项目 (`project.import-projects`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `project.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：项目 (`project.import-projects-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `project.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 查询项目 (`project.list`)

列出项目，或一个编号、名称指的是哪个项目。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.of-file` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | 否 | 名称里的文字 |
| `called` | `string (<= 200)` | 否 | 编号或名称；有几个符合就都给出，由人选择 |
| `in` | `enum: open \| archive \| all` | 否 | 不写就是进行中的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `projects` | `array<object> (<= 500)` | 是 | — |

### 恢复项目 (`project.restore`)

从回收站取回；不在回收站的，从归档取回。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.end` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | — |

### 设置项目负责人与成员 (`project.set-people`)

说明找谁商量、谁在做；不给任何人权限。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `project.people` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `set` | `object` | 是 | 只写要改的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `unknown-person` | 找不到这个人，请选择一位成员 |

### 修改项目 (`project.update`)

修改名称、说明、说明笔记、其他笔记和供查看的 GitHub 仓库。改名后，以前的名称仍能找到它。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `project.record` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `set` | `object` | 是 | 只写要改的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `name-taken` | 已有这个名称的项目 |
