# 保护 (`guard`)

[English](guard.md) | 简体中文 | [参考索引](README.zh-CN.md)

保护私有文件，检查意外删除。

| 属性 | 值 |
| --- | --- |
| 模块 | `guard` |
| 依赖 | `host`、[`ops`](ops.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 8 全平台，10 有差异（[详情](platforms.zh-CN.md)） |

## 设置

### 批量删除限额 (`guard.deletion-limit`)

10 分钟内删除或回退的文件超过此数量时，同步会暂停并等待确认，范围为 0 至 100 个。多处规则同时存在时，以最低的限额为准。

| 属性 | 值 |
| --- | --- |
| 默认值 | `100` |
| 类型与范围 | `integer (0..100)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `100` | 十分钟内删除超过 100 个文件需要确认。 |

### 额外的私有文件夹 (`guard.private-folder`)

输入一个文件夹名，任何层级下的同名文件夹都不共享，内置私有文件夹和 Git 忽略文件仍保持私密。在维护者确认额外的私有文件夹（或选择没有额外的私有文件夹）之前，或选择存在冲突、旧保护清单无法读取时，发送会暂缓。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 201) \| null` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |
| 条件 | 团队空间；维护者 |

| 取值 | 说明句 |
| --- | --- |
| `null` | 额外的私有文件夹尚未确认，确认前暂缓发送。 |
| `""` | 没有额外的私有文件夹。 |
| 文本 | 名为 … 的文件夹也不共享。 |

### 整理 Git 忽略文件 (`guard.private-sort`)

同步时把留在外面的 Git 忽略文件按原路径移入私有文件夹，跳过打开中的文件、密钥文件和环境目录。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 团队空间；仅电脑；Git |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备同步时自动整理外部的 Git 忽略文件到私有文件夹。 |
| `false` | 这台设备同步时不自动移动外部的 Git 忽略文件。 |

## 操作

### 通过或移除团队插件构建校验值 (`guard.approve-build`)

维护者登记或移除团队第三方插件构建文件的校验值；未匹配批准列表的拉取构建会被隔离。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.unapproved-plugins` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pluginId` | `string (<= 100)` | 是 | — |
| `assets` | `record<string, string (<= 128)>` | 否 | — |
| `remove` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pluginId` | `string (<= 100)` | 是 | — |
| `approved` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `invalid-digest` | 构建校验值必须是 64 位小写十六进制摘要。 |
| `unverified` | 这台设备尚未验证维护者身份，无法批准插件构建。 |

### 开始团队设置 (`guard.begin-team`)

我将成为这支团队的首位超级管理员，可以任命多位维护者，并确认下面的额外私有文件夹。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；依赖服务 `host.team-origin` |
| 所属功能 | `guard.hand-over-maintainers` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 201)` | 是 | 额外的私有文件夹，留空表示没有 |
| `yieldTo` | `string (<= 120)` | 否 | 成员编号或已确认的 GitHub 登录名 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `existing` | 已有维护者名单或无法确认名单为空。请联系团队的超级管理员或原维护者核对名单和 Git 历史。 |

### 复制邀请链接 (`guard.copy-invite`)

生成团队邀请链接，本人操作时复制到剪贴板。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；团队空间；依赖服务 `clipboard` |
| 所属功能 | `guard.found-team` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `address` | `string (<= 4096)` | 是 | — |

### 确认删除或恢复文件 (`guard.deletions`)

只对刚核对过的文件版本生效。文件变化后要重新确认。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `guard.mass-deletion` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `batch` | `string (<= 160)` | 是 | 刚核对过的删除批次 |
| `action` | `enum: confirm \| restore` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `requested` | `integer (>= 0)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `stale` | 待确认的删除已变化，请重新核对。 |

#### 示例

```json
{
  "input": {
    "batch": "reviewed",
    "action": "restore"
  }
}
```

### 清除已核对的文件暂缓记录 (`guard.forget-held-config`)

核实或替换文件后移除这台设备的暂缓记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `guard.hold-unverified-config` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<key(held-config)> (<= 500)` | 是 | — |

#### 返回

无返回值。

### 建立团队空间 (`guard.found-team`)

把这个仓库变成团队空间，并以这个名字成为首位超级管理员。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；个人空间；仅电脑；依赖服务 `host.team-found` |
| 所属功能 | `guard.found-team` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string (<= 80)` | 是 | 团队名称 |
| `called` | `string (<= 80)` | 是 | 我的名字 |
| `folder` | `string (<= 201)` | 是 | 额外的私有文件夹，留空表示没有 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-team` | 这个 Git 仓库已经是团队空间。请克隆它，并在打开时选择“新使用者”加入。 |
| `no-git` | 团队空间需要 Git 远程仓库，这个仓库还没有。请先用 Git 建立仓库并连接远程仓库。 |
| `private-in-git` | Git 中已有私密文件，加入的人都会得到它们。请先将它们从 Git 及其历史中移除，或换用一个新的空仓库。 |
| `shallow` | 这台电脑只有部分 Git 历史，无法核对。请先拉取完整历史。 |
| `unchecked` | 无法核对 Git 历史，因此没有建立团队空间。请稍后重试。 |
| `unreachable` | 无法连接 Git 远程仓库。请检查网络和登录状态，然后重试。 |

### 查看能否建立团队空间 (`guard.found-team-status`)

核对 Git 远程仓库、历史和私有文件夹，不写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；个人空间；仅电脑；依赖服务 `host.team-found` |
| 所属功能 | `guard.found-team` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 201)` | 否 | 额外的私有文件夹，留空表示没有 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `why` | `enum: no-git \| unreachable \| shallow \| already-team \| private-in-git \| unchecked \| null` | 是 | — |
| `remote` | `string (<= 1000) \| null` | 是 | — |
| `syncOn` | `boolean` | 是 | — |
| `privateFiles` | `integer (>= 0)` | 是 | — |

### 转交或更新维护者名单 (`guard.hand-over-maintainers`)

只有超级管理员可以任免多位维护者，或将管理权转交给一位维护者。名单不能为空。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.hand-over-maintainers` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `add` | `array<string (<= 120)> (<= 100)` | 否 | — |
| `remove` | `array<string (<= 120)> (<= 100)` | 否 | — |
| `successor` | `string (<= 120)` | 否 | 接任的超级管理员 |
| `confirmDiverged` | `boolean` | 否 | 确认将当前有效维护者名单重新写齐 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `maintainers` | `array<string (<= 120)> (<= 100)` | 是 | — |
| `diverged` | `boolean` | 是 | — |
| `keptAdministrator` | `boolean` | 否 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `denied` | 只有已验证的超级管理员可以任免维护者。 |
| `empty` | 维护者名单不能为空，至少保留一位维护者。 |
| `successor` | 请从保留的维护者中指定一位超级管理员。 |
| `unknown-person` | 名单中包含未识别的成员，请先确认其身份。 |
| `unverified` | 这台设备尚未验证当前维护者名单，请先完成验证。 |

### 从旧版存储接管：批准的团队插件构建 (`guard.import-approved-builds`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.unapproved-plugins` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：批准的团队插件构建 (`guard.import-approved-builds-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `guard.unapproved-plugins` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 从旧版存储接管：团队维护者名单 (`guard.import-maintainers`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.hand-over-maintainers` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：团队维护者名单 (`guard.import-maintainers-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `guard.hand-over-maintainers` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 从旧版存储接管：受保护路径规则 (`guard.import-protected`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.protected-paths` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：受保护路径规则 (`guard.import-protected-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `guard.protected-paths` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 从旧版存储接管：维护者签名密钥 (`guard.import-signers`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.maintainer-signatures` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：维护者签名密钥 (`guard.import-signers-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `guard.maintainer-signatures` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 运行安装前仓库结构检查 (`guard.install-preflight`)

检查当前仓库的个人版/团队版标记、目录结构、设置和构建文件是否满足安全安装或卸载条件。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；仅电脑；依赖服务 `host.install-preflight` |
| 所属功能 | `guard.install-personal-preflight` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `enum: install \| uninstall` | 否 | — |
| `teamVaultOverride` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | — |
| `kind` | `enum: solo \| team` | 是 | — |
| `teamMarkers` | `array<string (<= 1000)> (<= 32)` | 是 | — |
| `issues` | `array<object> (<= 50)` | 是 | — |

#### 示例

```json
{
  "input": {
    "mode": "install"
  }
}
```

### 续签已接受的彻底抹除清单 (`guard.keep-erases`)

由 Orbit 自己调用：当某个签名密钥被移除后，由当前维护者重新签名确认此前已接受的共享抹除。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间；维护者 |
| 所属功能 | `guard.hand-over-maintainers` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `count` | `integer (>= 0)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `denied` | 只有已验证的维护者可以续签已接受的抹除清单。 |

### 列出保留版本 (`guard.list-versions`)

查看这台设备近 30 天保留的文件和已用空间，每次最多 100 个版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 仅限本人；依赖服务 `host.versions` |
| 所属功能 | `guard.kept-versions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `versions` | `array<object> (<= 100)` | 是 | — |
| `count` | `integer (>= 0)` | 是 | — |
| `used` | `integer (>= 0)` | 是 | — |
| `limit` | `integer (>= 0)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 信任或固定维护者签名密钥 (`guard.pin-signers`)

按团队自己的签名记录固定维护者密钥，或在出现多个候选初始版本时确认信任哪一版。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；团队空间；仅电脑；Git；依赖服务 `host.guard-git` |
| 所属功能 | `guard.maintainer-signatures` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `enum: trust \| pin \| clear` | 是 | — |
| `commit` | `string (<= 80)` | 否 | Git 对象编号 |
| `fingerprint` | `string (<= 120)` | 否 | SSH 密钥指纹（SHA256:...） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `enum: off \| pinned \| ambiguous \| unmatched \| missing \| untrusted` | 是 | — |
| `fingerprints` | `array<string (<= 120)> (<= 100)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `invalid-fingerprint` | 密钥指纹格式无效，必须以 SHA256: 开头。 |
| `missing-target` | 请指定要信任的候选密钥版本或团队记录中的密钥指纹。 |
| `unknown-candidate` | 找不到对应的密钥候选版本，请刷新后重试。 |

### 保存这台设备的保护结果 (`guard.remember-git`)

在这台设备上记录已验证的密钥或已完成的私有文件移动。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `guard.maintainer-signatures` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `receipt` | `string (<= 64)` | 是 | — |

#### 返回

无返回值。

### 恢复保留版本 (`guard.restore-version`)

先保留当前文件，再把所选版本放回原处。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `host.versions` |
| 所属功能 | `guard.kept-versions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | 是 | 保留版本的编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | 是 | 保留版本的编号 |
| `path` | `string (<= 4096)` | 是 | — |
| `bytes` | `integer (>= 0)` | 是 | — |
| `at` | `date-time` | 是 | — |
| `reason` | `enum: carrier \| takeover \| module \| merge \| restore \| deletion` | 是 | — |

### 查看保留版本 (`guard.show-version`)

从指定字节开始，最多读取 49152 个字节，返回原文预览和 Base64。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 仅限本人；依赖服务 `host.versions` |
| 所属功能 | `guard.kept-versions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | 是 | 保留版本的编号 |
| `offset` | `integer (>= 0)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `info` | `object` | 是 | — |
| `offset` | `integer (>= 0)` | 是 | — |
| `base64` | `string (<= 65536)` | 是 | — |
| `text` | `string (<= 49152) \| null` | 是 | — |

### 查看维护者签名密钥状态 (`guard.signer-status`)

查看这台设备固定的密钥指纹、待确认的候选版本、未受信任的新密钥以及 Git 签名是否可用。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；团队空间；仅电脑；Git；依赖服务 `host.guard-git` |
| 所属功能 | `guard.maintainer-signatures` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `enum: off \| pinned \| ambiguous \| unmatched \| missing \| untrusted` | 是 | — |
| `required` | `boolean \| null` | 是 | — |
| `pinned` | `object \| null` | 是 | — |
| `candidates` | `array<object> (<= 50)` | 是 | — |
| `untrustedKeys` | `array<object> (<= 50)` | 是 | — |
| `signing` | `object` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 整理 Git 忽略文件到私有文件夹 (`guard.sort-private`)

扫描外部的 Git 忽略文件并按原相对路径移入私有文件夹；dryRun 可先预览。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；团队空间；仅电脑；Git；依赖服务 `host.guard-git` |
| 所属功能 | `guard.private-sort` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | 否 | 仅预览不移动文件 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | 是 | — |
| `moved` | `array<object> (<= 200)` | 是 | — |
| `removed` | `array<string (<= 1000)> (<= 200)` | 是 | — |
| `secrets` | `integer (>= 0)` | 是 | — |
| `waiting` | `integer (>= 0)` | 是 | — |
| `failed` | `integer (>= 0)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `folder-unset` | 尚未确定团队的私有文件夹，请先在设置中确认。 |

### 查看同步保护和待确认的删除 (`guard.status`)

查看每种同步方式能拦截什么，以及待确认的文件、时间和来源。Agent 只能按原因查看数量。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `guard.private-folder` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | 否 | 每个方向跳过的文件数 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `limit` | `integer (>= 0)` | 是 | — |
| `git` | `object` | 是 | — |
| `obsidianSync` | `object` | 是 | — |
| `none` | `object` | 是 | — |
| `held` | `array<object> (<= 200)` | 是 | — |
| `counts` | `array<object> (<= 17)` | 是 | — |
| `founderDevice` | `object` | 否 | — |
| `setup` | `object \| null` | 是 | — |
| `waiting` | `array<object> (<= 2)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看保护规则与验证状态 (`guard.team-status`)

查看当前维护者、这台设备的验证状态、受保护路径、签名密钥固定情况以及暂缓的团队设置或插件构建。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `guard.hand-over-maintainers` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `verified` | `boolean \| null` | 是 | — |
| `administrator` | `string (<= 120) \| null` | 是 | 成员编号或已确认的 GitHub 登录名 |
| `canBegin` | `boolean` | 否 | — |
| `earlierMaintainers` | `array<string (<= 80)> (<= 100)` | 否 | — |
| `founderDevice` | `object` | 否 | — |
| `waitingForRoster` | `enum: team \| takeover` | 否 | — |
| `founders` | `array<string (<= 120)> (<= 100)` | 否 | — |
| `maintains` | `boolean \| null` | 是 | — |
| `maintainers` | `array<string (<= 120)> (<= 100)` | 是 | — |
| `diverged` | `boolean` | 是 | — |
| `fallbackActive` | `boolean` | 是 | — |
| `protection` | `object` | 是 | — |
| `signerState` | `enum: off \| pinned \| ambiguous \| unmatched \| missing \| untrusted` | 是 | — |
| `signingUnavailable` | `boolean` | 是 | — |
| `refusedWrites` | `array<object> (<= 20)` | 否 | — |
| `heldConfigCount` | `integer (>= 0)` | 是 | — |
| `heldConfig` | `array<object> (<= 100)` | 是 | — |
| `hookStatus` | `enum: installed \| removed \| skipped \| off \| unavailable` | 是 | — |
| `lastPrivateSort` | `object \| null` | 是 | — |
| `hasAcceptedErases` | `boolean` | 否 | — |

#### 示例

```json
{
  "input": {}
}
```

### 更新受保护路径与一级文件夹规则 (`guard.update-protection`)

设置仅维护者可改的路径、例外路径、一级文件夹限制以及可选的 Git 提交前钩子。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `guard.protected-paths` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 200)> (<= 200)` | 否 | — |
| `allow` | `array<string (<= 200)> (<= 200)` | 否 | — |
| `topLevel` | `boolean` | 否 | — |
| `gitHook` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 200)> (<= 200)` | 是 | — |
| `allow` | `array<string (<= 200)> (<= 200)` | 是 | — |
| `topLevel` | `boolean` | 是 | — |
| `gitHook` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `invalid-path` | 路径格式无效：请使用仓库内相对路径，不能包含反斜杠、控制字符或 ..。 |
| `unverified` | 这台设备尚未验证维护者身份，无法修改保护规则。 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `guard.protected-paths` | 保护特定路径不被修改 | `guard.import-protected`、`guard.import-protected-solo`、`guard.update-protection` | 保留旧记录的来源、作者和日期，不修改原文。 保留旧记录的来源、作者和日期，不修改原文。 设置仅维护者可改的路径、例外路径、一级文件夹限制以及可选的 Git 提交前钩子。 |
