# 异地请求 (`delivery`)

[English](delivery.md) | 简体中文 | [参考索引](README.zh-CN.md)

请指定设备上的 Agent 回答一条共享评论或消息，并查看回执。

| 属性 | 值 |
| --- | --- |
| 模块 | `delivery` |
| 依赖 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md)、[`sync`](sync.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 7 全平台 |

## 操作

### 决定是否接受异地请求 (`delivery.allow`)

允许或拒绝这台可信设备请求 Agent 回答共享评论或消息，或清除设备规则，改为下次再问。指定请求时，只能允许或拒绝这一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `delivery.check` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 60)` | 是 | — |
| `agent` | `string (<= 40)` | 是 | — |
| `allow` | `boolean \| null` | 是 | — |
| `request` | `key(request)` | 否 | — |

#### 返回

无返回值。

### 保存已签名的消息 (`delivery.publish`)

由发出消息的设备把签名记录写入仓库。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `delivery.once` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | 是 | — |

#### 返回

无返回值。

### 记录已核对的消息 (`delivery.remember`)

由 Orbit 记录刚核对或批准的请求或回执。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `delivery.proof` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | 是 | — |

#### 返回

无返回值。

### 请另一台设备上的 Agent 回答 (`delivery.send`)

确认接收设备和付费人后，发送一条共享评论或消息的请求，不附带笔记内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；需预演确认；依赖服务 `host.this-device` |
| 所属功能 | `delivery.send` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ask` | `object` | 是 | — |
| `until` | `date-time` | 是 | — |
| `to` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `device` | `string (<= 64)` | 是 | — |
| `key` | `string (<= 60)` | 是 | — |
| `on` | `string (<= 40)` | 是 | — |
| `name` | `string (<= 80)` | 是 | — |
| `payer` | `string (<= 80)` | 是 | — |
| `mine` | `boolean` | 是 | — |

### 查看异地请求的进度 (`delivery.status`)

只显示签名核对过的回执。没有回音时，不能判断是否已开始。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `delivery.reach` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `enum: unheard \| arrived \| stop-requested \| started \| refused \| answered` | 是 | — |
| `events` | `array<object> (<= 20)` | 是 | — |
| `aside` | `enum: waiting \| untrusted \| broken \| null` | 是 | — |

### 撤回异地请求 (`delivery.stop`)

还没收到开始回执时，向原设备发出撤回请求。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `delivery.send` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `to` | `object` | 是 | — |

#### 返回

无返回值。
