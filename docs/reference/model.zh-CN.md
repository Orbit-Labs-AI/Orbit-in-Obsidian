# 模型 (`model`)

[English](model.md) | 简体中文 | [参考索引](README.zh-CN.md)

规定用哪个模型、哪个账号、多少限额。

| 属性 | 值 |
| --- | --- |
| 模块 | `model` |
| 依赖 | [`auth`](auth.zh-CN.md)、`host` |
| 适用范围 | 可开关 |
| 平台 | 8 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 设置

### 单次回答 Token 上限 (`model.longest-answer`)

限制单次回答（含思考过程）最多生成的 Token 数量，达到上限即截断并给出提示。若所选模型自身上限更低则以模型为准。若模型无法遵守上限，则不会发送问题，并会说明原因；设为 0 表示交由模型自行决定。

| 属性 | 值 |
| --- | --- |
| 默认值 | `16000` |
| 类型与范围 | `integer (0..1000000)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `0` | 一次回答最长多少，由模型决定。 |
| `16000` | 一次回答连同思考，最多 16000 个 Token。 |

### 每月费用限额（估算） (`model.month-limit`)

为这台设备设置每月模型调用的估算费用限额（美元），基于服务商公开单价计算，并非实际账单。发出后中断或缺少完整用量的请求会按最高估算计入；设为 0 表示不限制。

| 属性 | 值 |
| --- | --- |
| 默认值 | `20` |
| 类型与范围 | `integer (0..10000)` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `0` | 这台设备不限制模型每月的费用。 |
| `20` | 按 Orbit 的估算，这台设备每月最多在模型上花 20 美元。 |

## 操作

### 检查自己的模型服务 (`model.check-server`)

问这个服务有哪些模型并记下来，不发送任何笔记内容，也不产生费用。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net` |
| 所属功能 | `model.own-server` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `server` | `key(server)` | 是 | 哪个模型服务 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `models` | `integer (0..200)` | 是 | — |
| `trouble` | `enum: unreachable \| refused \| no-list \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 这台设备上没有这个模型服务了。 |
| `no-key` | 请先为这个服务填写密钥。 |

### 选择模型 (`model.choose`)

选择这台设备回答时用的模型。在电脑上还可选择语义检索或结果排序模型。更换或停用搜索模型会撤销该用途的授权。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；依赖服务 `workers`、`surroundings` |
| 所属功能 | `model.choose` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | 否 | 用来做什么，不写就是回答 |
| `model` | `string (<= 200) \| null` | 是 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | 否 | 思考档位，必须是这个模型提供的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `back` | `object` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 这个模型不在目录里。 |
| `level` | 请选择这个模型提供的思考档位。 |
| `unready` | 模型目录现在读不到。 |

### 选择付费的账号 (`model.choose-account`)

选定这台设备在一家服务商用哪个账号。别的账号不会自动顶替。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `model.account-in-use` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `key(account)` | 是 | 哪个账号 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 这台设备上没有这个账号了。 |

### 同意把内容发给服务商 (`model.create-consent`)

在这台设备上同意：为这项工作经这个账号把内容发给这个模型，去向和价格如所读。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；需预演确认；依赖服务 `workers`、`surroundings` |
| 所属功能 | `model.disclosure` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | 否 | 用来做什么，不写就是回答 |
| `account` | `key(account)` | 是 | 哪个账号 |
| `model` | `string (<= 200)` | 是 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `notice` | `string (<= 80)` | 是 | 所读说明的编号 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 去向、账号、密钥或价格刚刚变了，请再看一遍。 |
| `unready` | 模型目录现在读不到。 |

### 添加自己的模型服务 (`model.create-server`)

添加一个自己填写地址的模型服务，如这台电脑上的 Ollama。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；依赖服务 `surroundings` |
| 所属功能 | `model.own-server` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `address` | `string (<= 400)` | 是 | 地址，如 http://localhost:11434 或 https://models.example.org/v1 |
| `name` | `string (<= 60)` | 否 | 自己认得的名字，不写就按地址取 |
| `keyed` | `boolean` | 否 | 是否需要 API 密钥 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `server` | `key(server)` | 是 | 哪个模型服务 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `address` | 这不是一个能用的地址。请写成 http://localhost:11434 或 https://models.example.org/v1。 |
| `http` | 互联网上的地址必须以 https 开头；http 只能用于这台电脑或自己的网络。 |
| `not-on-phone` | 请在电脑上添加自己的模型服务。 |
| `too-many` | 模型服务太多了，请先移除不用的。 |

### 不再把内容发给服务商 (`model.delete-consent`)

收回这个账号在本机的授权。未指定用途时收回全部授权。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `model.disclosure` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `account` | `key(account)` | 是 | 哪个账号 |
| `work` | `enum: answers \| vectors \| ranking` | 否 | 用来做什么，不写就是回答 |

#### 返回

无返回值。

### 移除自己的模型服务 (`model.delete-server`)

只从 Orbit 移除，那个程序照常运行。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `model.own-server` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `server` | `key(server)` | 是 | 哪个模型服务 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 这台设备上没有这个模型服务了。 |
| `has-key` | 请先移除它的密钥，再移除这个服务。 |

### 列出模型 (`model.list`)

列出能做这项工作的模型、各自的思考档位和价格，以及用不了的原因。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `workers`、`surroundings` |
| 所属功能 | `model.choose` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | 否 | 用来做什么，不写就是回答 |
| `find` | `string (<= 80)` | 否 | 名字里的字 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `models` | `array<object> (<= 2000)` | 是 | — |
| `blocked` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "find": "opus"
  }
}
```

### 列出可付费的账号 (`model.list-accounts`)

列出这台设备上的模型账号，每家正在用哪一个，以及用不了的原因。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `model.account-in-use` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `provider` | `string (<= 80)` | 否 | 哪家模型服务商 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `accounts` | `array<object> (<= 100)` | 是 | — |
| `blocked` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "provider": "anthropic"
  }
}
```

### 查看本月的模型用量 (`model.list-usage`)

按模型和账号列出这台设备本月的用量，费用由 Orbit 按公开价格估算。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `workers`、`surroundings` |
| 所属功能 | `model.usage` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `month` | `string (<= 7)` | 是 | — |
| `limit` | `integer (0..10000)` | 是 | — |
| `cost` | `integer (>= 0)` | 是 | — |
| `lines` | `array<object> (<= 500)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看本地搜索模型 (`model.local-info`)

只查看本机的运行程序、模型大小和可用空间，以及是否有其他成员仍在使用它，不联网。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `localEmbeddings` |
| 所属功能 | `model.search-models` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `supported` | `boolean` | 是 | — |
| `storageBlocked` | `boolean` | 否 | 本机无法在库外安全存放模型文件 |
| `free` | `integer (>= 0)` | 是 | — |
| `bytes` | `integer (>= 0)` | 是 | — |
| `sha` | `string (<= 64)` | 是 | — |
| `usedByOthers` | `boolean` | 是 | 这台设备上还有其他成员仍在使用这个模型 |

#### 示例

```json
{
  "input": {}
}
```

### 管理本地搜索模型 (`model.manage-local`)

查看 EmbeddingGemma 2 的许可和大小，确认后下载并启用，或移除本机的模型文件；电脑上没有 llama.cpp 时会一并下载官方构建。其他成员仍在这台设备上使用时，移除只清除自己的选择。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `localEmbeddings` |
| 所属功能 | `model.search-models` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `enum: review \| install \| remove` | 是 | — |
| `ticket` | `string (<= 80)` | 否 | 下载确认编号，或要移除的文件的 SHA-256 |

#### 返回

`object | null`

#### 示例

```json
{
  "input": {
    "action": "review"
  }
}
```

### 保存模型服务检查结果 (`model.record-server-check`)

仅由 Orbit 在这台设备上保存刚刚查询到的模型列表或检查结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `model.own-server` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `server` | `key(server)` | 是 | 哪个模型服务 |
| `revision` | `integer (>= 1)` | 是 | — |
| `models` | `array<object> (<= 200)` | 否 | — |
| `trouble` | `enum: unreachable \| refused \| no-list` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `models` | `integer (0..200)` | 是 | — |
| `trouble` | `enum: unreachable \| refused \| no-list \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 这台设备上没有这个模型服务了。 |
| `not-allowed` | 只有 Orbit 能保存检查结果。 |

### 为一次请求预留额度 (`model.reserve-request`)

发送之前再核对一遍条件，并按最高可能的长度和费用记下这次请求。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent；依赖服务 `net`、`workers`、`surroundings` |
| 所属功能 | `model.cost-limit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `exchange` | `string (<= 200)` | 是 | 哪一次发送 |
| `work` | `enum: answers \| vectors \| ranking` | 否 | 用来做什么，不写就是回答 |
| `model` | `string (<= 200)` | 是 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | 否 | 思考档位，必须是这个模型提供的 |
| `seal` | `string (<= 80)` | 是 | — |
| `bytes` | `integer (>= 1)` | 是 | 请求有多少字节 |
| `asked` | `integer (>= 0)` | 是 | 请求最多想写多少 Token；0 表示不写文字 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `longest` | `integer (>= 0)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `answer-full` | 这个回答已经用完了一次回答的 Token 上限。 |
| `month-limit` | 这次请求可能超出每月费用上限，所以没有发送。 |
| `not-allowed` | 只有 Orbit 自己在发送请求时记录用量。 |
| `stopped` | 这次请求已经发送过，不会再发一次。 |

### 记下一次请求的实际用量 (`model.settle-request`)

把预留的最高用量换成服务商报告的用量；没有发出的请求记为零。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `model.usage` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 否 | — |
| `exchange` | `string (<= 200)` | 否 | 哪一次发送 |
| `row` | `key(exchange)` | 否 | — |
| `sending` | `boolean` | 否 | — |
| `used` | `object \| null` | 是 | — |
| `refused` | `enum: used-up` | 否 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 自己在发送请求时记录用量。 |

### 查看模型是否可用 (`model.status`)

说明现在会用哪个模型和账号，内容发到哪里、多少钱；用不了时说明原因。不联网。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `workers`、`surroundings` |
| 所属功能 | `model.why-not` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | 否 | 用来做什么，不写就是回答 |
| `model` | `string (<= 200)` | 否 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | 否 | 思考档位，必须是这个模型提供的 |
| `pictures` | `integer (0..100000)` | 否 | 一条消息带几张图片 |
| `bytes` | `integer (>= 0)` | 否 | 请求有多少字节 |
| `seal` | `string (<= 80)` | 否 | 之前看过的条件，任何一项变了就不能用 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `choice` | `object \| null` | 是 | — |
| `terms` | `object \| null` | 是 | — |
| `signIn` | `object` | 否 | — |
| `blocked` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 修改自己的模型服务 (`model.update-server`)

修改名字、地址、是否需要密钥或里面的模型。换了地址就要重新同意。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `model.own-server` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `server` | `key(server)` | 是 | 哪个模型服务 |
| `name` | `string (<= 60)` | 否 | 自己认得的名字，不写就按地址取 |
| `address` | `string (<= 400)` | 否 | 地址，如 http://localhost:11434 或 https://models.example.org/v1 |
| `keyed` | `boolean` | 否 | — |
| `models` | `array<object> (<= 200)` | 否 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `address` | 这不是一个能用的地址。请写成 http://localhost:11434 或 https://models.example.org/v1。 |
| `gone` | 这台设备上没有这个模型服务了。 |
| `http` | 互联网上的地址必须以 https 开头；http 只能用于这台电脑或自己的网络。 |
