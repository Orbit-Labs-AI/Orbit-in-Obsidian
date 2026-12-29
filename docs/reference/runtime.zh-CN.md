# 运行时 (`runtime`)

[English](runtime.md) | 简体中文 | [参考索引](README.zh-CN.md)

读取每个模块的声明，按依赖顺序、工作空间类型、平台和用户选择启动或停用模块。

| 属性 | 值 |
| --- | --- |
| 模块 | `runtime` |
| 依赖 | — |
| 适用范围 | — |
| 平台 | 9 全平台 |

## 操作

### 开启或关闭模块 (`runtime.switch-module`)

开启或关闭模块

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `runtime.switch-modules` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `module` | `string (<= 80)` | 是 | — |
| `on` | `boolean` | 是 | — |
| `for` | `enum: team \| person \| device` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `along` | `array<string (<= 80)> (<= 200)` | 是 | — |
| `says` | `object` | 是 | — |
