# 文献引用 (`cite`)

[English](cite.md) | 简体中文 | [参考索引](README.zh-CN.md)

文献只收录一次，输入几个字就能引用，笔记末尾自动写好参考文献，离开 Orbit 也能阅读。

| 属性 | 值 |
| --- | --- |
| 模块 | `cite` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 16 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `cite.open` | 打开文献 | — | `cite.open` | — |
| `cite.open-cite` | 插入文献引用… | — | `cite.open-cite` | 打开笔记时 |
| `cite.tidy` | 整理当前笔记的参考文献 | — | `cite.update-bibliography` | 打开笔记时 |

## 设置

### 联网查询文献 (`cite.ask-registers`)

开启后，仅在手动查询时向 Crossref、DataCite、Europe PMC 或 Open Library 发送文献编号或标题。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备允许联网查询文献。 |
| `false` | 这台设备仅离线查找文献。 |

### 仓库里的文献文件 (`cite.files`)

指定要搜索的 BibTeX 或 CSL JSON 文件，包括 Zotero 导出的文件，手机也可查找。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 20)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 查找时不搜索文献文件。 |
| 1 项 | 查找时也搜索A。 |
| 多项 | 查找时也搜索 3 个文献文件。 |

### 文件夹样式 (`cite.folder-styles`)

每行填写文件夹、等号和样式代码，优先使用最近一级的设置。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 100)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 所有文件夹沿用默认样式。 |
| 1 项 | 一个文件夹使用指定样式：A。 |
| 多项 | 已为 3 个文件夹指定样式。 |

### 参考文献小标题 (`cite.heading`)

留空时，根据笔记语言自动选择标题。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 100)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 标题随笔记语言变化。 |
| 文本 | 参考文献标题为…。 |

### 文献引用样式 (`cite.style`)

设置新增条目的样式，已有条目仅在整理参考文献时更新。

| 属性 | 值 |
| --- | --- |
| 默认值 | `plain` (Orbit 简明) |
| 类型与范围 | `plain` (Orbit 简明)、`gbt` (GB/T 7714—2025 顺序编码制)、`apa` (APA 第 7 版)、`ieee` (IEEE) |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `plain` (Orbit 简明) | 文献引用使用Orbit 简明。 |
| `gbt` (GB/T 7714—2025 顺序编码制) | 文献引用使用GB/T 7714—2025 顺序编码制。 |
| `apa` (APA 第 7 版) | 文献引用使用APA 第 7 版。 |
| `ieee` (IEEE) | 文献引用使用IEEE。 |

### 在 Zotero 里查找 (`cite.zotero`)

手动查询时搜索这台电脑上的 Zotero，不修改其中的文献。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备也查找 Zotero。 |
| `false` | 这台设备不查找 Zotero。 |

## 操作

### 插入文献引用 (`cite.add-citation`)

在一句话后面写上引用，并在笔记末尾的参考文献里写好条目，撤销一次即可一起撤回。已有的条目不会重复。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.set` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `offset` | `integer (0..5000000)` | 否 | 当前版本中光标的位置 |
| `at` | `string (<= 2000)` | 是 | 哪个块，照抄 docmodel.get 给出的位置 |
| `after` | `string (<= 5000)` | 否 | 写在块中的哪段文字之后，须恰好出现一次；不写就是块的末尾 |
| `instead` | `string (<= 5000)` | 否 | 换掉块中的哪段文字，例如刚粘贴的网址，须恰好出现一次 |
| `references` | `array<key(reference)> (<= 20)` | 是 | 引用哪些文献，按顺序 |
| `pages` | `string (<= 60)` | 否 | 页码或章节，写在引用后的括号里，如第 7 页 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `version` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `labels` | `array<string (<= 80)> (<= 20)` | 是 | — |
| `back` | `array<object> (<= 1000)` | 是 | 撤回所需的修改，交给 docmodel.patch |
| `saved` | `boolean` | 是 | 是否已存入文件；false 表示随打开的笔记一起保存 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 暂时无法修改这篇笔记。 |
| `changed` | 笔记在读取之后有修改，什么也没有写。 |
| `here` | 代码、公式和属性里不能插入引用。 |
| `no-note` | 没有这篇笔记。 |
| `no-reference` | 没有这条文献。 |
| `words` | 这段文字在块中没有恰好出现一次。 |

#### 示例

```json
{
  "input": {
    "file": "Whales/Dives.md",
    "since": "k3f9x2ab01",
    "at": "/7mq2c1xd",
    "after": "for more than two hours",
    "references": [
      "reference:9c1d4e7a"
    ]
  }
}
```

### 联网核实文献 (`cite.check-references`)

向登记机构核实文献是否存在、是否撤稿或更正、预印本是否已正式发表、网址能否打开，并把结果记在文献上。只发送编号或标题。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`web` |
| 所属功能 | `cite.check-online` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `references` | `array<key(reference)> (<= 100)` | 是 | 核实哪些 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `checked` | `array<object> (<= 100)` | 是 | — |
| `silent` | `array<object> (<= 10)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `off` | 设置里关闭了联网查询。 |

#### 示例

```json
{
  "input": {
    "references": [
      "reference:9c1d4e7a"
    ]
  }
}
```

### 检查 Zotero 连接 (`cite.check-zotero`)

看看这台电脑上的 Zotero 是否已打开并允许读取。只在这台电脑上询问，只读取。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；仅电脑；依赖服务 `net` |
| 所属功能 | `cite.zotero` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `enum: ready \| closed \| locked \| stranger` | 是 | — |
| `version` | `string (<= 40)` | 否 | — |

#### 示例

```json
{
  "input": {}
}
```

### 复制条目 (`cite.copy-reference`)

按指定样式将条目复制到剪贴板。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `clipboard` |
| 所属功能 | `cite.on-screen` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `style` | `enum: plain \| gbt \| apa \| ieee` | 否 | 引用样式 |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "reference": "reference:9c1d4e7a"
  }
}
```

### 收录文献 (`cite.create-reference`)

收录查到的文献，或手工填写的一条。同一文献只收录一次：已有时只补上缺少的信息，并更新核实时间。手工填写的标为待核实。Agent 应先查询再收录，不凭记忆填写。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.library` |

#### 输入

`object`

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `label` | `string (<= 80)` | 是 | 正文 [^…] 里的写法，小写英文、数字和连字符 |
| `was` | `boolean` | 是 | 是否早已收录 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `label` | 这个写法已属于另一条文献。 |
| `look-up` | 先用 cite.list-candidates 查询这个编号；查到的信息只保留到 Obsidian 关闭。 |
| `no-note` | 没有这篇笔记。 |
| `untitled` | 请写标题。 |

#### 示例

```json
{
  "input": {
    "id": "doi:10.1038/nature14539"
  }
}
```

### 删除文献 (`cite.delete-reference`)

不再收录这条文献。笔记里的引用和条目仍是普通脚注，不会修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `cite.library` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `cited` | `boolean` | 否 | 仍有笔记引用时也删除 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `cited` | 还有笔记引用它。 |
| `no-reference` | 没有这条文献。 |

#### 示例

```json
{
  "input": {
    "reference": "reference:9c1d4e7a"
  }
}
```

### 导出文献文件 (`cite.export-references`)

把文献写成仓库里的 .bib 或 CSL JSON 文件，供 Zotero、LaTeX 和 Pandoc 使用。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `files` |
| 所属功能 | `cite.files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 写到哪里，以 .bib 或 .json 结尾 |
| `of` | `object` | 否 | 只写这篇笔记引用的，或这些文献；不写就是全部 |
| `replace` | `boolean` | 否 | 已有同名文件时换掉 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | — |
| `count` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `ending` | 文件名须以 .bib 或 .json 结尾。 |
| `exists` | 已有同名文件。 |
| `no-note` | 没有这篇笔记。 |
| `none` | 没有可导出的文献。 |

#### 示例

```json
{
  "input": {
    "path": "References.bib"
  }
}
```

### 读取一条文献 (`cite.get-reference`)

给出一条文献的全部信息、排好的条目、核实情况，以及哪些笔记引用了它。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.library` |

#### 输入

`object`

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | `enum (15)` | 是 | 文献类型 |
| `title` | `string (<= 2000)` | 是 | 标题 |
| `authors` | `array<object> (<= 500)` | 是 | 作者，按原来的顺序 |
| `issued` | `string (<= 10)` | 否 | 出版日期：2025、2025-08 或 2025-08-05 |
| `container` | `string (<= 2000)` | 否 | 所在的期刊、图书、会议或网站 |
| `editors` | `array<object> (<= 500)` | 否 | 编者 |
| `publisher` | `string (<= 300)` | 否 | 出版者 |
| `place` | `string (<= 300)` | 否 | 出版地 |
| `volume` | `string (<= 300)` | 否 | 卷 |
| `issue` | `string (<= 300)` | 否 | 期 |
| `pages` | `string (<= 300)` | 否 | 页码 |
| `edition` | `string (<= 300)` | 否 | 版次 |
| `version` | `string (<= 300)` | 否 | 版本，如预印本的第 5 版 |
| `doi` | `string (<= 300)` | 否 | DOI |
| `arxiv` | `string (<= 300)` | 否 | arXiv 编号 |
| `pmid` | `string (<= 300)` | 否 | PubMed 编号 |
| `isbn` | `string (<= 300)` | 否 | ISBN |
| `url` | `string (<= 2000)` | 否 | 网址 |
| `language` | `string (<= 300)` | 否 | 文献的语言代码 |
| `seen` | `date` | 否 | 访问日期 |
| `abstract` | `string (<= 20000)` | 否 | 摘要 |
| `more` | `record<string, string (<= 5000)>` | 否 | 其他 CSL 字段，按原名保留 |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `label` | `string (<= 80)` | 是 | 正文 [^…] 里的写法，小写英文、数字和连字符 |
| `also` | `array<string (<= 80)> (<= 50)` | 是 | — |
| `origin` | `enum: register \| page \| zotero \| file \| person` | 是 | 这些信息从哪里来 |
| `register` | `string (<= 300)` | 否 | 哪家登记机构或哪个文件 |
| `state` | `enum: confirmed \| unconfirmed \| retracted \| doubted \| corrected \| unreachable` | 是 | 核实到什么程度 |
| `confirmed` | `date-time \| null` | 是 | — |
| `noticeLink` | `string (<= 2000)` | 否 | — |
| `published` | `string (<= 300)` | 否 | — |
| `files` | `array<key(file)> (<= 20)` | 是 | — |
| `entry` | `string (<= 8000)` | 是 | 按样式排好的条目 |
| `notes` | `array<object> (<= 200)` | 是 | 引用它的笔记 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-reference` | 没有这条文献。 |

#### 示例

```json
{
  "input": {
    "label": "tyack2024deep"
  }
}
```

### 查询文献信息 (`cite.list-candidates`)

按 DOI、arXiv 编号、ISBN、PubMed 编号或标题，向登记机构、这台电脑上的 Zotero 和仓库里的文献文件查询。只发出编号或这些文字，不写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `net`、`web`、`files` |
| 所属功能 | `cite.look-up` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string (<= 2000)` | 是 | 编号、网址，或标题和作者 |
| `from` | `array<enum: registers \| zotero \| files> (<= 3)` | 否 | 只问这些；不写就是全部 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `candidates` | `array<object> (<= 50)` | 是 | — |
| `silent` | `array<object> (<= 10)` | 是 | 没有回答的，以及原因 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `nothing` | 没有查到。请核对编号，或手工填写。 |
| `off` | 设置里关闭了联网查询。 |
| `wait` | 对方要求稍后再查。 |

#### 示例

```json
{
  "input": {
    "text": "10.1038/nature14539"
  }
}
```

### 列出笔记的文献引用 (`cite.list-citations`)

按首次出现的顺序列出一篇笔记引用的文献、编号、排好的条目和核实情况。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.in-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `style` | `enum: plain \| gbt \| apa \| ieee` | 否 | 引用样式 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `version` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `style` | `enum: plain \| gbt \| apa \| ieee` | 是 | 引用样式 |
| `citations` | `array<object> (<= 5000)` | 是 | — |
| `notes` | `integer (0..5000)` | 是 | 普通脚注有几条 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {
    "file": "Whales/Dives.md"
  }
}
```

### 查找文献 (`cite.list-references`)

在已收录的文献里按标题、作者、年份或引用写法查找，也可以只看待核实、没有笔记引用或疑似重复的。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.library` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 300)` | 否 | 要找的文字，支持拼音 |
| `only` | `enum: unconfirmed \| warned \| uncited \| double` | 否 | 只看哪一类 |
| `kind` | `enum (15)` | 否 | 文献类型 |
| `after` | `string (<= 200)` | 否 | 上一次回答中的 next |
| `limit` | `integer (1..200)` | 否 | 最多几条，默认 50 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `references` | `array<object> (<= 200)` | 是 | — |
| `all` | `integer (0..1000000)` | 是 | 一共几条 |
| `next` | `string (<= 200) \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "words": "whales 2024"
  }
}
```

### 合并重复的文献 (`cite.merge-references`)

两条其实是同一文献时并成一条，缺少的信息互相补上。两种写法在笔记里都继续有效。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `cite.same-work` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `keep` | `key(reference)` | 是 | 保留哪一条 |
| `drop` | `key(reference)` | 是 | 并入哪一条 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `label` | `string (<= 80)` | 是 | 正文 [^…] 里的写法，小写英文、数字和连字符 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-reference` | 没有这条文献。 |
| `same` | 请选两条不同的文献。 |

#### 示例

```json
{
  "input": {
    "keep": "reference:9c1d4e7a",
    "drop": "reference:b27f03aa"
  }
}
```

### 打开文献 (`cite.open`)

打开收录的文献，或其中的一条。使用者正在看别的内容时只给出提示。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.library` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 否 | 哪一条文献 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-reference` | 没有这条文献。 |

#### 示例

```json
{
  "input": {}
}
```

### 插入文献引用… (`cite.open-cite`)

打开弹窗，选择要在光标处引用的文献；可以粘贴编号或网址查询。此时还没有写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.find` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 否 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `from` | `integer (0..5000000)` | 否 | 粘贴的位置 |
| `text` | `string (<= 2000)` | 否 | 先查这段文字 |
| `instead` | `string (<= 5000)` | 否 | 引用写在哪段文字的位置，例如刚粘贴的网址 |
| `footnote` | `string (<= 5000)` | 否 | 笔记里的哪个脚注：[^…] 里的写法；行内脚注写它的全文 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {}
}
```

### 整理参考文献 (`cite.update-bibliography`)

按样式重写笔记末尾的参考文献：补上缺少的条目，按首次引用排序。条目后面自己写的话会保留；自己改过的条目不动，并列出来。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.bibliography` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 否 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `path` | `string (<= 1100)` | 否 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 读到的笔记版本 |
| `style` | `enum: plain \| gbt \| apa \| ieee` | 否 | 引用样式 |
| `anyway` | `array<string (<= 80)> (<= 1000)` | 否 | 这些改过的条目也重写 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `version` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `written` | `integer (0..5000)` | 是 | 写了几条 |
| `left` | `array<string (<= 80)> (<= 1000)` | 是 | 自己改过、没有动的条目 |
| `back` | `array<object> (<= 1000)` | 是 | 撤回所需的修改，交给 docmodel.patch |
| `saved` | `boolean` | 是 | 是否已存入文件；false 表示随打开的笔记一起保存 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 暂时无法修改这篇笔记。 |
| `changed` | 笔记在读取之后有修改，什么也没有写。 |
| `no-note` | 没有这篇笔记。 |
| `none` | 这篇笔记没有引用。 |

#### 示例

```json
{
  "input": {
    "file": "Whales/Dives.md",
    "style": "gbt"
  }
}
```

### 让脚注引用文献 (`cite.update-citation`)

让笔记里的一个脚注引用指定的文献：全文用到它的地方都换成这条文献的写法，条目按样式写好，撤销一次即可撤回。脚注原来的文字保留在条目后面，除非要求去掉。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `cite.adopt` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `footnote` | `string (<= 5000)` | 是 | 笔记里的哪个脚注：[^…] 里的写法；行内脚注写它的全文 |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `drop` | `boolean` | 否 | 去掉脚注原来的文字 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `version` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `label` | `string (<= 80)` | 是 | 正文 [^…] 里的写法，小写英文、数字和连字符 |
| `places` | `integer (0..5000)` | 是 | 换了几处 |
| `back` | `array<object> (<= 1000)` | 是 | 撤回所需的修改，交给 docmodel.patch |
| `saved` | `boolean` | 是 | 是否已存入文件；false 表示随打开的笔记一起保存 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 暂时无法修改这篇笔记。 |
| `changed` | 笔记在读取之后有修改，什么也没有写。 |
| `no-footnote` | 笔记里没有这个脚注。 |
| `no-note` | 没有这篇笔记。 |
| `no-reference` | 没有这条文献。 |

#### 示例

```json
{
  "input": {
    "file": "Whales/Dives.md",
    "since": "k3f9x2ab01",
    "footnote": "1",
    "reference": "reference:9c1d4e7a"
  }
}
```

### 修改文献 (`cite.update-reference`)

修改一条文献的信息。修改标题、作者、年份或编号后，它重新变为待核实。笔记里已写的条目不会自动修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `cite.correct` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `set` | `object` | 是 | 只写要改的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | 是 | 哪一条文献 |
| `label` | `string (<= 80)` | 是 | 正文 [^…] 里的写法，小写英文、数字和连字符 |
| `notes` | `integer (0..1000000)` | 是 | 有几篇笔记里的条目因此过时 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `label` | 这个写法已属于另一条文献。 |
| `no-reference` | 没有这条文献。 |
| `untitled` | 请写标题。 |

#### 示例

```json
{
  "input": {
    "reference": "reference:9c1d4e7a",
    "set": {
      "pages": "436-444"
    }
  }
}
```
