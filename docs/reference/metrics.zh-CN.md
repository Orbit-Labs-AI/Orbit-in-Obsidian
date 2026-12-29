# 统计 (`metrics`)

[English](metrics.md) | 简体中文 | [参考索引](README.zh-CN.md)

统计写作、任务、评论、决策和审阅，每个数字都说明算法。

| 属性 | 值 |
| --- | --- |
| 模块 | `metrics` |
| 依赖 | `events`、[`store`](store.zh-CN.md)、[`ui`](ui.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 37 全平台，3 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `metrics.open` | 打开统计 | — | — | — |

## 操作

### 查看指标的算法 (`metrics.list-definitions`)

列出这里能统计的每个指标：编号、名称、单位和算法。引用数字前先看清它算了什么。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.agent-read` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metrics` | `array<object> (<= 200)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```
