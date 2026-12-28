import type { RealNoteCase } from "./types.ts"

// Notes 01 - 10: weekly minutes (zh/en), daily notes (zh/en), reading lists (40+ similar entries en/zh),
// reports with repeated headings (en/zh), tables of measurements (en/zh).

function makeReadingListEn(mods: {
  tick?: number[]
  addNotes?: Record<number, string>
  remove?: number[]
  insertAfter?: Record<number, string[]>
  typoFix?: Record<number, [string, string]>
  reorderTop?: number[]
}): string {
  const base = [
    "Designing Data-Intensive Applications — Martin Kleppmann (2017) | Status: unread | Notes: distributed logs",
    "Database Internals — Alex Petrov (2019) | Status: unread | Notes: B-trees and LSM",
    "The Art of Doing Science and Engineering — Richard Hamming (1997) | Status: unread | Notes: taste in research",
    "A Philosophy of Software Design — John Ousterhout (2018) | Status: unread | Notes: deep modules",
    "Crafting Interpreters — Robert Nystrom (2021) | Status: unread | Notes: bytecode VM",
    "Operating Systems: Three Easy Pieces — Remzi Arpaci-Dusseau (2018) | Status: unread | Notes: concurrency",
    "Structure and Interpretation of Computer Programs — Abelson & Sussman (1996) | Status: unread | Notes: abstraction",
    "Systems Performance — Brendan Gregg (2020) | Status: unread | Notes: flame graphs",
    "The Design of Everyday Things — Don Norman (2013) | Status: unread | Notes: affordances",
    "Thinking in Systems — Donella Meadows (2008) | Status: unread | Notes: feedback loops",
    "Staff Engineer — Will Larson (2021) | Status: unread | Notes: technical leadership",
    "Working Effectively with Legacy Code — Michael Feathers (2004) | Status: unread | Notes: seams",
    "Release It! — Michael Nygard (2018) | Status: unread | Notes: stability patterns",
    "Site Reliability Engineering — Betsy Beyer et al. (2016) | Status: unread | Notes: error budgets",
    "Clean Architecture — Robert Martin (2017) | Status: unread | Notes: boundaries",
    "Refactoring — Martin Fowler (2018) | Status: unread | Notes: small safe steps",
    "Domain-Driven Design — Eric Evans (2003) | Status: unread | Notes: ubiquitous language",
    "Patterns of Enterprise Application Architecture — Martin Fowler (2002) | Status: unread | Notes: unit of work",
    "Building Microservices — Sam Newman (2021) | Status: unread | Notes: service borders",
    "Fundamentals of Software Architecture — Richards & Ford (2020) | Status: unread | Notes: fitness functions",
    "Code Complete — Steve McConnell (2004) | Status: unread | Notes: defensive coding",
    "The Pragmatic Programmer — Thomas & Hunt (2019) | Status: unread | Notes: tracer bullets",
    "Mythical Man-Month — Frederick Brooks (1995) | Status: unread | Notes: conceptual integrity",
    "Computer Systems: A Programmer's Perspective — Bryant & O'Hallaron (2015) | Status: unread | Notes: memory hierarchy",
    "Introduction to Algorithms — Cormen et al. (2009) | Status: unread | Notes: amortized analysis",
    "Types and Programming Languages — Benjamin Pierce (2002) | Status: unread | Notes: soundness",
    "Compilers: Principles, Techniques, and Tools — Aho et al. (2006) | Status: unread | Notes: parsing",
    "Modern Operating Systems — Andrew Tanenbaum (2014) | Status: unread | Notes: scheduling",
    "Distributed Systems — Maarten van Steen (2017) | Status: unread | Notes: replication",
    "High Performance Browser Networking — Ilya Grigorik (2013) | Status: unread | Notes: TLS and HTTP",
    "Web Performance in Action — Jeremy Wagner (2016) | Status: unread | Notes: paint timing",
    "Eloquent JavaScript — Marijn Haverbeke (2018) | Status: unread | Notes: closures",
    "You Don't Know JS Yet — Kyle Simpson (2020) | Status: unread | Notes: scopes",
    "Effective TypeScript — Dan Vanderkam (2024) | Status: unread | Notes: narrowing",
    "Programming Rust — Blandy & Orendorff (2021) | Status: unread | Notes: ownership",
    "The Go Programming Language — Donovan & Kernighan (2015) | Status: unread | Notes: channels",
    "Seven Databases in Seven Weeks — Perkins et al. (2018) | Status: unread | Notes: data models",
    "SQL Performance Explained — Markus Winand (2012) | Status: unread | Notes: index scans",
    "The Visual Display of Quantitative Information — Edward Tufte (2001) | Status: unread | Notes: data-ink ratio",
    "Information Architecture — Rosenfeld et al. (2015) | Status: unread | Notes: navigation",
    "Don't Make Me Think — Steve Krug (2014) | Status: unread | Notes: usability",
    "About Face — Alan Cooper (2014) | Status: unread | Notes: interaction design",
  ]
  const removed = new Set(mods.remove ?? [])
  const ticked = new Set(mods.tick ?? [])
  const topSet = new Set(mods.reorderTop ?? [])
  const lines: string[] = []
  const topLines: string[] = []

  const formatEntry = (idx: number): string => {
    let body = base[idx]!
    if (mods.typoFix?.[idx]) {
      const [from, to] = mods.typoFix[idx]!
      body = body.replace(from, to)
    }
    if (ticked.has(idx)) {
      body = body.replace("Status: unread", "Status: read")
    }
    if (mods.addNotes?.[idx]) {
      body = body + "; " + mods.addNotes[idx]!
    }
    const box = ticked.has(idx) ? "[x]" : "[ ]"
    return `- ${box} ${body}`
  }

  for (const idx of mods.reorderTop ?? []) {
    if (!removed.has(idx)) topLines.push(formatEntry(idx))
  }
  for (let i = 0; i < base.length; i++) {
    if (removed.has(i) || topSet.has(i)) continue
    lines.push(formatEntry(i))
    if (mods.insertAfter?.[i]) {
      for (const extra of mods.insertAfter[i]!) lines.push(extra)
    }
  }
  return `# Reading List 2026\n\nBooks and papers queued for the team study group.\n\n${[...topLines, ...lines].join("\n")}\n`
}

function makeReadingListZh(mods: {
  status?: Record<number, string>
  tick?: number[]
  comment?: Record<number, string>
  insertAfter?: Record<number, string[]>
  remove?: number[]
  moveToTop?: number[]
}): string {
  const entries = [
    ["数据密集型应用系统设计", "Martin Kleppmann", "分布式"],
    ["数据库系统内幕", "Alex Petrov", "存储"],
    ["软件设计的哲学", "John Ousterhout", "架构"],
    ["编译原理", "Alfred Aho", "语言"],
    ["深入理解计算机系统", "Randal Bryant", "系统"],
    ["操作系统导论", "Remzi Arpaci-Dusseau", "系统"],
    ["代码大全", "Steve McConnell", "工程"],
    ["重构：改善既有代码的设计", "Martin Fowler", "工程"],
    ["领域驱动设计", "Eric Evans", "建模"],
    ["人月神话", "Fred Brooks", "管理"],
    ["设计心理学", "Don Norman", "交互"],
    ["系统之美", "Donella Meadows", "思维"],
    ["高效能程序员的修炼", "Jeff Atwood", "工程"],
    ["UNIX 编程艺术", "Eric Raymond", "系统"],
    ["算法导论", "Thomas Cormen", "算法"],
    ["计算机程序的构造和解释", "Harold Abelson", "语言"],
    ["性能之巅", "Brendan Gregg", "性能"],
    ["发布！软件的设计与部署", "Michael Nygard", "运维"],
    ["网站可靠性工程", "Betsy Beyer", "运维"],
    ["微服务设计", "Sam Newman", "架构"],
    ["代码整洁之道", "Robert Martin", "工程"],
    ["程序员修炼之道", "David Thomas", "工程"],
    ["类型和程序设计语言", "Benjamin Pierce", "语言"],
    ["现代操作系统", "Andrew Tanenbaum", "系统"],
    ["分布式系统原理与范型", "Maarten van Steen", "分布式"],
    ["浏览器工作原理与实践", "李兵", "前端"],
    ["高性能 MySQL", "Silvia Botros", "存储"],
    ["Redis 设计与实现", "黄健宏", "存储"],
    ["TCP/IP 详解 卷一", "Kevin Fall", "网络"],
    ["图解 HTTP", "上野宣", "网络"],
    ["Rust 权威指南", "Steve Klabnik", "语言"],
    ["Go 语言圣经", "Alan Donovan", "语言"],
    ["TypeScript 编程", "Boris Cherny", "语言"],
    ["信息架构：超越 Web 设计", "Louis Rosenfeld", "交互"],
    ["点石成金", "Steve Krug", "交互"],
    ["量化信息的视觉呈现", "Edward Tufte", "可视化"],
    ["交互设计精髓", "Alan Cooper", "交互"],
    ["简约至上", "Giles Colborne", "产品"],
    ["启示录：打造用户喜爱的产品", "Marty Cagan", "产品"],
    ["精益数据分析", "Alistair Croll", "产品"],
  ] as const
  const removed = new Set(mods.remove ?? [])
  const ticked = new Set(mods.tick ?? [])
  const moved = new Set(mods.moveToTop ?? [])
  const fmt = (i: number) => {
    const [book, author, tag] = entries[i]!
    const st = mods.status?.[i] ?? (ticked.has(i) ? "已读" : "待读")
    const extra = mods.comment?.[i] ? `｜备注：${mods.comment[i]}` : ""
    return `- [${ticked.has(i) ? "x" : " "}] 《${book}》 — ${author}｜状态：${st}｜标签：${tag}${extra}`
  }
  const out: string[] = []
  for (const i of mods.moveToTop ?? []) if (!removed.has(i)) out.push(fmt(i))
  for (let i = 0; i < entries.length; i++) {
    if (removed.has(i) || moved.has(i)) continue
    out.push(fmt(i))
    if (mods.insertAfter?.[i]) out.push(...mods.insertAfter[i]!)
  }
  return `# 2026 技术与设计书单\n\n按主题整理，每周例会同步进度。\n\n${out.join("\n")}\n`
}

function makeMeasurementTableEn(rows: string[][], secondTable = false, headerUnit = "ms"): string {
  const head = `| Run | Node | Latency (${headerUnit}) | Memory (MB) | Status |\n| --- | --- | ---: | ---: | --- |`
  const body = rows.map(r => `| ${r.join(" | ")} |`).join("\n")
  const extra = secondTable
    ? `\n\n## Warm Cache Comparison\n\n| Run | Node | Latency (${headerUnit}) | Memory (MB) | Status |\n| --- | --- | ---: | ---: | --- |\n| W-01 | peer-host | 12.4 | 140 | OK |\n| W-02 | peer-host | 12.4 | 140 | OK |\n| W-03 | studio | 9.8 | 128 | OK |\n`
    : ""
  return `# Parser & Index Latency Measurements\n\nMeasured offline on synthetic vaults of 1,000 notes.\n\n${head}\n${body}${extra}\n`
}

function makeMeasurementTableZh(rows: string[][]): string {
  const head = `| 日期 | 站点 | 水温（℃） | 溶氧（mg/L） | 状态 | 备注 |\n| --- | --- | ---: | ---: | --- | --- |`
  const body = rows.map(r => `| ${r.join(" | ")} |`).join("\n")
  return `# 崇明湿地观测记录表\n\n每周两次采样，用于趋势图与月报汇总。\n\n${head}\n${body}\n`
}

const mRowsEnBase: string[][] = [
  ["R-01", "peer-host", "12.4", "142", "OK"],
  ["R-02", "peer-host", "12.8", "144", "OK"],
  ["R-03", "peer-host", "12.4", "142", "OK"],
  ["R-04", "studio", "9.6", "130", "OK"],
  ["R-05", "studio", "9.8", "131", "OK"],
  ["R-06", "peer-host", "15.2", "158", "WARN"],
  ["R-07", "peer-host", "12.1", "140", "OK"],
  ["R-08", "studio", "9.4", "129", "OK"],
  ["R-09", "laptop", "18.7", "175", "WARN"],
  ["R-10", "laptop", "17.9", "170", "OK"],
  ["R-11", "peer-host", "12.4", "142", "OK"],
  ["R-12", "studio", "9.5", "128", "OK"],
  ["R-13", "peer-host", "24.6", "210", "FAIL"],
  ["R-14", "peer-host", "12.9", "143", "OK"],
  ["R-15", "studio", "9.7", "130", "OK"],
  ["R-16", "laptop", "16.5", "164", "OK"],
  ["R-17", "peer-host", "12.3", "141", "OK"],
  ["R-18", "studio", "9.6", "130", "OK"],
  ["R-19", "peer-host", "13.0", "145", "OK"],
  ["R-20", "laptop", "16.8", "165", "OK"],
]

const mRowsZhBase: string[][] = [
  ["2026-11-01", "东滩", "16.2", "8.4", "正常", "晴"],
  ["2026-11-04", "崇明", "15.8", "8.1", "正常", "多云"],
  ["2026-11-08", "东滩", "15.4", "8.5", "正常", "微风"],
  ["2026-11-11", "西沙", "14.9", "7.8", "正常", "阴"],
  ["2026-11-15", "东滩", "14.2", "8.6", "正常", "晴"],
  ["2026-11-18", "崇明", "13.7", "6.2", "异常", "退潮浑浊"],
  ["2026-11-22", "东滩", "13.1", "8.9", "正常", "晴"],
  ["2026-11-25", "西沙", "12.8", "8.0", "正常", "小雨"],
  ["2026-11-29", "崇明", "12.3", "8.3", "正常", "晴"],
  ["2026-12-02", "东滩", "11.5", "9.1", "正常", "大风"],
  ["2026-12-06", "东滩", "10.9", "9.2", "正常", "晴"],
  ["2026-12-09", "西沙", "10.4", "8.7", "正常", "多云"],
  ["2026-12-13", "崇明", "9.8", "8.5", "正常", "晴"],
  ["2026-12-16", "东滩", "9.2", "9.4", "正常", "寒潮"],
  ["2026-12-20", "西沙", "8.9", "7.1", "异常", "传感器漂移"],
]

export const batch1Notes: readonly RealNoteCase[] = [
  // 01: Weekly minutes growing every week from the same template (Chinese)
  {
    id: "01-weekly-minutes-zh",
    title: "产品研发周会纪要（中文模板增长）",
    category: "weekly-minutes",
    language: "zh",
    sparseCheckpoints: [0, 2, 5],
    versions: [
      {
        label: "W48 initial",
        text: `# 产品研发周会纪要

固定议程：进展、阻塞、下周计划。

## 2026-11-30 第 48 周

### 进展
- 完成单插件内核骨架搭建，支持模块按需启停。
- 梳理旧版评论锚点的七种失败场景并整理测试样例。

### 阻塞
- 等待移动端同步协议确认。

### 下周计划
- [ ] 对接文档模型与编辑器草稿层
- [ ] 完成任务看板过滤条件迁移
`,
      },
      {
        label: "W49 appended",
        text: `# 产品研发周会纪要

固定议程：进展、阻塞、下周计划。

## 2026-11-30 第 48 周

### 进展
- 完成单插件内核骨架搭建，支持模块按需启停。
- 梳理旧版评论锚点的七种失败场景并整理测试样例。

### 阻塞
- 等待移动端同步协议确认。

### 下周计划
- [x] 对接文档模型与编辑器草稿层
- [ ] 完成任务看板过滤条件迁移

## 2026-12-07 第 49 周

### 进展
- 文档模型草案发布，块级寻址不再向笔记正文写入标记。
- 任务看板筛选器在个人空间隐藏所有成员字段。

### 阻塞
- 等待移动端同步协议确认。

### 下周计划
- [ ] 在双机环境下验证 Obsidian Sync 与 Git 并发
- [ ] 补齐导出模块中文字体嵌入
`,
      },
      {
        label: "W50 appended + W48 note edited",
        text: `# 产品研发周会纪要

固定议程：进展、阻塞、下周计划。

## 2026-11-30 第 48 周

### 进展
- 完成单插件内核骨架搭建，支持模块按需启停。
- 梳理旧版评论锚点的七种失败场景并补充真实历史回放样例。

### 阻塞
- 等待移动端同步协议确认（已转交核心组跟进）。

### 下周计划
- [x] 对接文档模型与编辑器草稿层
- [x] 完成任务看板过滤条件迁移

## 2026-12-07 第 49 周

### 进展
- 文档模型草案发布，块级寻址不再向笔记正文写入标记。
- 任务看板筛选器在个人空间隐藏所有成员字段。

### 阻塞
- 无新增阻塞。

### 下周计划
- [x] 在双机环境下验证 Obsidian Sync 与 Git 并发
- [ ] 补齐导出模块中文字体嵌入

## 2026-12-14 第 50 周

### 进展
- 完成双机离线恢复演练，冲突文件按块自动合并。
- 编辑器实时预览支持多列 callout 排版。

### 阻塞
- 解析器在公式与列表交界处存在边界缺陷。

### 下周计划
- [ ] 修复解析器六个阻塞问题
- [ ] 评审组件交互块词汇表
`,
      },
      {
        label: "W51 appended",
        text: `# 产品研发周会纪要

固定议程：进展、阻塞、下周计划。

## 2026-11-30 第 48 周

### 进展
- 完成单插件内核骨架搭建，支持模块按需启停。
- 梳理旧版评论锚点的七种失败场景并补充真实历史回放样例。

### 阻塞
- 等待移动端同步协议确认（已转交核心组跟进）。

### 下周计划
- [x] 对接文档模型与编辑器草稿层
- [x] 完成任务看板过滤条件迁移

## 2026-12-07 第 49 周

### 进展
- 文档模型草案发布，块级寻址不再向笔记正文写入标记。
- 任务看板筛选器在个人空间隐藏所有成员字段。

### 阻塞
- 无新增阻塞。

### 下周计划
- [x] 在双机环境下验证 Obsidian Sync 与 Git 并发
- [x] 补齐导出模块中文字体嵌入

## 2026-12-14 第 50 周

### 进展
- 完成双机离线恢复演练，冲突文件按块自动合并。
- 编辑器实时预览支持多列 callout 排版。

### 阻塞
- 解析器在公式与列表交界处存在边界缺陷。

### 下周计划
- [x] 修复解析器六个阻塞问题
- [ ] 评审组件交互块词汇表

## 2026-12-21 第 51 周

### 进展
- 组件词汇表第一轮评审完成，收拢了重复的筛选写法。
- 本地段落索引引擎通过随机压力测试。

### 阻塞
- 解析器仍有两个边界用例待回归。

### 下周计划
- [ ] 验证文档模型在真实笔记上的寻址准确率
- [ ] 整理 dev.24 迁移检查表
`,
      },
      {
        label: "W52 appended + W49 deleted old blocker",
        text: `# 产品研发周会纪要

固定议程：进展、阻塞、下周计划。

## 2026-11-30 第 48 周

### 进展
- 完成单插件内核骨架搭建，支持模块按需启停。
- 梳理旧版评论锚点的七种失败场景并补充真实历史回放样例。

### 阻塞
- 等待移动端同步协议确认（已转交核心组跟进）。

### 下周计划
- [x] 对接文档模型与编辑器草稿层
- [x] 完成任务看板过滤条件迁移

## 2026-12-07 第 49 周

### 进展
- 文档模型草案发布，块级寻址不再向笔记正文写入标记。
- 任务看板筛选器在个人空间隐藏所有成员字段。

### 下周计划
- [x] 在双机环境下验证 Obsidian Sync 与 Git 并发
- [x] 补齐导出模块中文字体嵌入

## 2026-12-14 第 50 周

### 进展
- 完成双机离线恢复演练，冲突文件按块自动合并。
- 编辑器实时预览支持多列 callout 排版。

### 阻塞
- 解析器在公式与列表交界处存在边界缺陷。

### 下周计划
- [x] 修复解析器六个阻塞问题
- [x] 评审组件交互块词汇表

## 2026-12-21 第 51 周

### 进展
- 组件词汇表第一轮评审完成，收拢了重复的筛选写法。
- 本地段落索引引擎通过随机压力测试。

### 阻塞
- 解析器仍有两个边界用例待回归。

### 下周计划
- [x] 验证文档模型在真实笔记上的寻址准确率
- [ ] 整理 dev.24 迁移检查表

## 2026-12-28 第 52 周

### 进展
- 真实笔记测试集覆盖中英文三十类常见文档。
- 完成消息板与收件箱的统一已读模型。

### 阻塞
- 无。

### 下周计划
- [ ] 合并全部核心模块到 next 分支
- [ ] 准备双机实地验收
`,
      },
      {
        label: "W53 appended + W48 summary tweaked",
        text: `# 产品研发周会纪要

固定议程：进展、阻塞、下周计划。每次例会按周追加在文末。

## 2026-11-30 第 48 周

### 进展
- 完成单插件内核骨架搭建，支持模块按需启停。
- 梳理旧版评论锚点的七种失败场景并补充真实历史回放样例。

### 阻塞
- 等待移动端同步协议确认（已转交核心组跟进）。

### 下周计划
- [x] 对接文档模型与编辑器草稿层
- [x] 完成任务看板过滤条件迁移

## 2026-12-07 第 49 周

### 进展
- 文档模型草案发布，块级寻址不再向笔记正文写入标记。
- 任务看板筛选器在个人空间隐藏所有成员字段。

### 下周计划
- [x] 在双机环境下验证 Obsidian Sync 与 Git 并发
- [x] 补齐导出模块中文字体嵌入

## 2026-12-14 第 50 周

### 进展
- 完成双机离线恢复演练，冲突文件按块自动合并。
- 编辑器实时预览支持多列 callout 排版。

### 阻塞
- 解析器在公式与列表交界处存在边界缺陷。

### 下周计划
- [x] 修复解析器六个阻塞问题
- [x] 评审组件交互块词汇表

## 2026-12-21 第 51 周

### 进展
- 组件词汇表第一轮评审完成，收拢了重复的筛选写法。
- 本地段落索引引擎通过随机压力测试。

### 阻塞
- 解析器仍有两个边界用例待回归。

### 下周计划
- [x] 验证文档模型在真实笔记上的寻址准确率
- [x] 整理 dev.24 迁移检查表

## 2026-12-28 第 52 周

### 进展
- 真实笔记测试集覆盖中英文三十类常见文档。
- 完成消息板与收件箱的统一已读模型。

### 阻塞
- 无。

### 下周计划
- [ ] 合并全部核心模块到 next 分支
- [ ] 准备双机实地验收

## 2027-01-04 第 1 周

### 进展
- 双机验收脚本全部通过，准备冻结接口。

### 阻塞
- 无。

### 下周计划
- [ ] 发布 dev.24 候选包
`,
      },
    ],
    anchors: [
      {
        id: "w48-task-1",
        role: "task-source",
        needle: "对接文档模型与编辑器草稿层",
        expect: {
          1: { kind: "changed", needle: "对接文档模型与编辑器草稿层" },
          2: { kind: "changed", needle: "对接文档模型与编辑器草稿层" },
          5: { kind: "changed", needle: "对接文档模型与编辑器草稿层" },
        },
        description: "W48 checkbox ticked while 5 new identical-template weeks grow below",
      },
      {
        id: "w48-blocker",
        role: "comment",
        needle: "等待移动端同步协议确认",
        expect: {
          1: { kind: "same", needle: "等待移动端同步协议确认", occurrence: 0 },
          2: { kind: "changed", needle: "等待移动端同步协议确认（已转交核心组跟进）" },
          5: { kind: "changed", needle: "等待移动端同步协议确认（已转交核心组跟进）" },
        },
        description: "W48 short blocker bullet duplicated verbatim in W49, then edited in W48 while W49's copy disappears",
      },
      {
        id: "w48-heading-blocker",
        role: "section-link",
        needle: "### 阻塞",
        section: true,
        expect: {
          1: { kind: "same", needle: "### 阻塞", occurrence: 0 },
          2: { kind: "changed", needle: "### 阻塞", occurrence: 0 },
          5: { kind: "changed", needle: "### 阻塞", occurrence: 0 },
        },
        description: "Repeated template heading ### 阻塞 under W48 when 4 more ### 阻塞 headings are added below",
      },
      {
        id: "w48-progress-2",
        role: "words-comment",
        needle: "梳理旧版评论锚点的七种失败场景",
        words: "七种失败场景",
        expect: {
          1: { kind: "same", needle: "梳理旧版评论锚点的七种失败场景" },
          2: { kind: "changed", needle: "梳理旧版评论锚点的七种失败场景并补充真实历史回放样例" },
          5: { kind: "changed", needle: "梳理旧版评论锚点的七种失败场景并补充真实历史回放样例" },
        },
        description: "Words comment on phrase inside a bullet whose tail is later expanded",
      },
    ],
  },

  // 02: Weekly engineering sync prepended at top (English)
  {
    id: "02-weekly-standup-en",
    title: "Weekly Engineering Sync (reverse chronological prepend)",
    category: "weekly-minutes",
    language: "en",
    sparseCheckpoints: [0, 3, 5],
    versions: [
      {
        label: "Week 1",
        text: `# Engineering Sync

Newest week goes at the top.

## Week 48

### Updates
- Shipped incremental markdown parser prototype with tree reuse.
- Benchmarked cold start latency on a 5,000-note vault.

### Action items
- [ ] Audit legacy anchor migration edge cases
- [ ] Pair with core on NoteHost queue semantics
`,
      },
      {
        label: "Week 2 prepended",
        text: `# Engineering Sync

Newest week goes at the top.

## Week 49

### Updates
- Completed worker-safe passage index for Chinese and English queries.
- Drafted component vocabulary for charts and forms.

### Action items
- [ ] Run fuzz tests on docmodel patch rollback
- [ ] Document telemetry opt-out switch

## Week 48

### Updates
- Shipped incremental markdown parser prototype with tree reuse.
- Benchmarked cold start latency on a 5,000-note vault.

### Action items
- [x] Audit legacy anchor migration edge cases
- [ ] Pair with core on NoteHost queue semantics
`,
      },
      {
        label: "Week 3 prepended",
        text: `# Engineering Sync

Newest week goes at the top.

## Week 50

### Updates
- Integrated CodeMirror preview decoration for streaming agent answers.
- Verified undo isolation across two split panes in Obsidian.

### Action items
- [ ] Check IME composition handling on macOS
- [ ] Review diff of legacy plugins removal

## Week 49

### Updates
- Completed worker-safe passage index for Chinese and English queries.
- Drafted component vocabulary for charts and forms.

### Action items
- [x] Run fuzz tests on docmodel patch rollback
- [ ] Document telemetry opt-out switch

## Week 48

### Updates
- Shipped incremental markdown parser prototype with tree reuse.
- Benchmarked cold start latency on a 5,000-note vault (down to 180 ms).

### Action items
- [x] Audit legacy anchor migration edge cases
- [x] Pair with core on NoteHost queue semantics
`,
      },
      {
        label: "Week 4 prepended",
        text: `# Engineering Sync

Newest week goes at the top.

## Week 51

### Updates
- Resolved four parser edge cases involving nested callouts and math blocks.
- Set up two-device Obsidian Sync test profile on the Mac mini.

### Action items
- [ ] Verify offline queue replay after sleep
- [ ] Check mobile bundle for Node imports

## Week 50

### Updates
- Integrated CodeMirror preview decoration for streaming agent answers.
- Verified undo isolation across two split panes in Obsidian.

### Action items
- [x] Check IME composition handling on macOS
- [ ] Review diff of legacy plugins removal

## Week 49

### Updates
- Completed worker-safe passage index for Chinese and English queries.
- Drafted component vocabulary for charts and forms.

### Action items
- [x] Run fuzz tests on docmodel patch rollback
- [x] Document telemetry opt-out switch

## Week 48

### Updates
- Shipped incremental markdown parser prototype with tree reuse.
- Benchmarked cold start latency on a 5,000-note vault (down to 180 ms).

### Action items
- [x] Audit legacy anchor migration edge cases
- [x] Pair with core on NoteHost queue semantics
`,
      },
      {
        label: "Week 5 prepended",
        text: `# Engineering Sync

Newest week goes at the top.

## Week 52

### Updates
- Started independent testing of docmodel on realistic user notes.
- Finalized single-plugin migration handoff checklist.

### Action items
- [ ] Collect findings from realistic note corpus
- [ ] Freeze dev.24 contracts

## Week 51

### Updates
- Resolved four parser edge cases involving nested callouts and math blocks.
- Set up two-device Obsidian Sync test profile on the Mac mini.

### Action items
- [x] Verify offline queue replay after sleep
- [ ] Check mobile bundle for Node imports

## Week 50

### Updates
- Integrated CodeMirror preview decoration for streaming agent answers.
- Verified undo isolation across two split panes in Obsidian.

### Action items
- [x] Check IME composition handling on macOS
- [ ] Review diff of legacy plugins removal

## Week 49

### Updates
- Completed worker-safe passage index for Chinese and English queries.
- Drafted component vocabulary for charts and forms.

### Action items
- [x] Run fuzz tests on docmodel patch rollback
- [x] Document telemetry opt-out switch

## Week 48

### Updates
- Shipped incremental markdown parser prototype with tree reuse.
- Benchmarked cold start latency on a 5,000-note vault (down to 180 ms).

### Action items
- [x] Audit legacy anchor migration edge cases
- [x] Pair with core on NoteHost queue semantics
`,
      },
      {
        label: "Week 6 prepended + W48 trimmed",
        text: `# Engineering Sync

Newest week goes at the top.

## Week 1

### Updates
- Cut release candidate build for internal dogfooding.

### Action items
- [ ] Gather dogfood feedback from both Macs

## Week 52

### Updates
- Started independent testing of docmodel on realistic user notes.
- Finalized single-plugin migration handoff checklist.

### Action items
- [x] Collect findings from realistic note corpus
- [ ] Freeze dev.24 contracts

## Week 51

### Updates
- Resolved four parser edge cases involving nested callouts and math blocks.
- Set up two-device Obsidian Sync test profile on the Mac mini.

### Action items
- [x] Verify offline queue replay after sleep
- [x] Check mobile bundle for Node imports

## Week 50

### Updates
- Integrated CodeMirror preview decoration for streaming agent answers.
- Verified undo isolation across two split panes in Obsidian.

### Action items
- [x] Check IME composition handling on macOS
- [x] Review diff of legacy plugins removal

## Week 49

### Updates
- Completed worker-safe passage index for Chinese and English queries.
- Drafted component vocabulary for charts and forms.

### Action items
- [x] Run fuzz tests on docmodel patch rollback
- [x] Document telemetry opt-out switch

## Week 48

### Updates
- Benchmarked cold start latency on a 5,000-note vault (down to 180 ms).

### Action items
- [x] Audit legacy anchor migration edge cases
- [x] Pair with core on NoteHost queue semantics
`,
      },
    ],
    anchors: [
      {
        id: "w48-bench",
        role: "comment",
        needle: "Benchmarked cold start latency",
        expect: {
          1: { kind: "same", needle: "Benchmarked cold start latency" },
          2: { kind: "changed", needle: "Benchmarked cold start latency on a 5,000-note vault (down to 180 ms)" },
          3: { kind: "changed", needle: "Benchmarked cold start latency on a 5,000-note vault (down to 180 ms)" },
          5: { kind: "changed", needle: "Benchmarked cold start latency on a 5,000-note vault (down to 180 ms)" },
        },
        description: "Old Week 48 bullet pushed far down by 5 prepended template weeks, edited with latency number, then sibling above deleted",
      },
      {
        id: "w48-action-2",
        role: "task-source",
        needle: "Pair with core on NoteHost queue semantics",
        expect: {
          1: { kind: "same", needle: "Pair with core on NoteHost queue semantics" },
          2: { kind: "changed", needle: "Pair with core on NoteHost queue semantics" },
          5: { kind: "changed", needle: "Pair with core on NoteHost queue semantics" },
        },
        description: "Week 48 checkbox ticked and pushed down 5 weeks",
      },
      {
        id: "w48-updates-heading",
        role: "link",
        needle: "### Updates",
        expect: {
          1: { kind: "same", needle: "### Updates", occurrence: 1 },
          3: { kind: "same", needle: "### Updates", occurrence: 3 },
          5: { kind: "same", needle: "### Updates", occurrence: 5 },
        },
        description: "Repeated heading ### Updates pushed from index 0 to index 5 as new weeks prepend above",
      },
    ],
  },

  // 03: Daily note (Chinese)
  {
    id: "03-daily-note-zh",
    title: "每日笔记（中文：晨间计划到晚间复盘）",
    category: "daily-note",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "08:30 morning",
        text: `---
date: 2026-12-28
mood: 平静
---

# 2026-12-28 周一

## 今日三件事
- [ ] 完成文档模型真实笔记测试脚本
- [ ] 回复设计与架构组的评审问题
- [ ] 晚上跑步五公里

## 随手记
早上地铁上想到：如果一条评论挂在短表格行上，删掉相邻行后会不会失效？
`,
      },
      {
        label: "11:00 mid-morning",
        text: `---
date: 2026-12-28
mood: 专注
---

# 2026-12-28 周一

## 今日三件事
- [x] 完成文档模型真实笔记测试脚本
- [ ] 回复设计与架构组的评审问题
- [ ] 晚上跑步五公里

## 随手记
早上地铁上想到：如果一条评论挂在短表格行上，删掉相邻行后会不会失效？需要专门写几个重复状态值的表格用例验证。

10:40 与小林沟通：导出模块会直接复用解析树，不再另写正则。
`,
      },
      {
        label: "15:30 afternoon",
        text: `---
date: 2026-12-28
mood: 专注
---

# 2026-12-28 周一

## 今日三件事
- [x] 完成文档模型真实笔记测试脚本
- [x] 回复设计与架构组的评审问题
- [ ] 晚上跑步五公里

## 随手记
早上地铁上想到：如果一条评论挂在短表格行上，删掉相邻行后会不会失效？需要专门写几个重复状态值的表格用例验证。

10:40 与小林沟通：导出模块会直接复用解析树，不再另写正则。

14:15 下午排查一个列表勾选并发问题，发现在同一列表里连续打字时位置映射很快。

## 会议摘录
- 确认了个人空间不显示任何同事与审核人。
- 决定先冻结核心接口再补第二波模块。
`,
      },
      {
        label: "21:30 evening review",
        text: `---
date: 2026-12-28
mood: 充实
---

# 2026-12-28 周一

## 今日三件事
- [x] 完成文档模型真实笔记测试脚本
- [x] 回复设计与架构组的评审问题
- [x] 晚上跑步五公里（配速 5'40"）

## 随手记
早上地铁上想到：如果一条评论挂在短表格行上，删掉相邻行后会不会失效？需要专门写几个重复状态值的表格用例验证。

10:40 与小林沟通：导出模块会直接复用解析树，不再另写正则。

14:15 下午排查一个列表勾选并发问题，发现在同一列表里连续打字时位置映射很快。

## 会议摘录
- 确认了个人空间不显示任何同事与审核人。
- 决定先冻结核心接口再补第二波模块。

## 晚间复盘
今天三件事全部完成。明天重点看精简模型的边界条件。
`,
      },
      {
        label: "22:00 agent summary appended",
        text: `---
date: 2026-12-28
mood: 充实
tags: [daily, orbit]
---

# 2026-12-28 周一

## 今日三件事
- [x] 完成文档模型真实笔记测试脚本
- [x] 回复设计与架构组的评审问题
- [x] 晚上跑步五公里（配速 5'40"）

## 随手记
早上地铁上想到：如果一条评论挂在短表格行上，删掉相邻行后会不会失效？需要专门写几个重复状态值的表格用例验证。

10:40 与小林沟通：导出模块会直接复用解析树，不再另写正则。

14:15 下午排查一个列表勾选并发问题，发现在同一列表里连续打字时位置映射很快。

## 会议摘录
- 确认了个人空间不显示任何同事与审核人。
- 决定先冻结核心接口再补第二波模块。

## 晚间复盘
今天三件事全部完成。明天重点看精简模型的边界条件。

> [!summary] 今日自动小结
> 完成三项计划任务，记录两条技术洞察，无遗留阻塞。
`,
      },
    ],
    anchors: [
      {
        id: "daily-zh-run",
        role: "task-source",
        needle: "晚上跑步五公里",
        expect: {
          1: { kind: "same", needle: "晚上跑步五公里" },
          3: { kind: "changed", needle: "晚上跑步五公里（配速 5'40\"）" },
          4: { kind: "changed", needle: "晚上跑步五公里（配速 5'40\"）" },
        },
        description: "Short Chinese task ticked AND appended with pace in parentheses",
      },
      {
        id: "daily-zh-thought",
        role: "comment",
        needle: "早上地铁上想到",
        expect: {
          1: { kind: "changed", needle: "早上地铁上想到" },
          2: { kind: "changed", needle: "早上地铁上想到" },
          4: { kind: "changed", needle: "早上地铁上想到" },
        },
        description: "Quick morning jot expanded with a second sentence while frontmatter and lower sections grow",
      },
    ],
  },

  // 04: Daily note (English)
  {
    id: "04-daily-note-en",
    title: "Daily Note (English with timestamps and links)",
    category: "daily-note",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "09:00 start",
        text: `---
created: 2026-12-28
status: active
---

# 2026-12-28

## Priorities
- [ ] Prepare 30 realistic notes for docmodel verification
- [ ] Read [[docmodel]] contract carefully
- [ ] Sync with [[Project Hub]] before standup

## Log
- 09:05 Started coffee and reviewed open items on the board.
`,
      },
      {
        label: "11:30 log entries",
        text: `---
created: 2026-12-28
status: active
---

# 2026-12-28

## Priorities
- [x] Prepare 30 realistic notes for docmodel verification
- [x] Read [[docmodel]] contract carefully
- [ ] Sync with [[Project Hub]] before standup

## Log
- 09:05 Started coffee and reviewed open items on the board.
- 10:15 Noticed table cell updates need an unambiguous way to target duplicate values.
- 11:20 Finished drafting the first ten notes including bilingual meeting minutes.
`,
      },
      {
        label: "14:00 edit earlier log + add callout",
        text: `---
created: 2026-12-28
status: active
---

# 2026-12-28

## Priorities
- [x] Prepare 30 realistic notes for docmodel verification
- [x] Read [[docmodel]] contract carefully
- [x] Sync with [[Project Hub]] before standup

## Log
- 09:05 Started coffee and reviewed open items on the board.
- 10:15 Noticed table cell updates need an unambiguous way to target duplicate values like "OK" or "0".
- 11:20 Finished drafting the first ten notes including bilingual meeting minutes.
- 13:45 Checked how talk replays Git history for anchors.

> [!tip] Reminder
> Never inspect the author's test fixtures before finishing our independent note corpus.
`,
      },
      {
        label: "17:00 trim + wrap up",
        text: `---
created: 2026-12-28
status: done
---

# 2026-12-28

## Priorities
- [x] Prepare 30 realistic notes for docmodel verification
- [x] Read [[docmodel]] contract carefully
- [x] Sync with [[Project Hub]] before standup

## Log
- 10:15 Noticed table cell updates need an unambiguous way to target duplicate values like "OK" or "0".
- 11:20 Finished drafting the first ten notes including bilingual meeting minutes.
- 13:45 Checked how talk replays Git history for anchors.
- 16:50 Wrapped up corpus harness and saved baseline results.

> [!tip] Reminder
> Never inspect the author's test fixtures before finishing our independent note corpus.
`,
      },
      {
        label: "Next morning cleanup",
        text: `---
created: 2026-12-28
status: archived
---

# 2026-12-28

## Priorities
- [x] Prepare 30 realistic notes for docmodel verification
- [x] Read [[docmodel]] contract carefully
- [x] Sync with [[Project Hub]] before standup

## Log
- 10:15 Noticed table cell updates need an unambiguous way to target duplicate values like "OK" or "0".
- 11:20 Finished drafting the first ten notes including bilingual meeting minutes.
- 13:45 Checked how talk replays Git history for anchors.
- 16:50 Wrapped up corpus harness and saved baseline results.
`,
      },
    ],
    anchors: [
      {
        id: "daily-en-priority-2",
        role: "task-source",
        needle: "Read [[docmodel]] contract carefully",
        expect: {
          1: { kind: "changed", needle: "Read [[docmodel]] contract carefully" },
          4: { kind: "changed", needle: "Read [[docmodel]] contract carefully" },
        },
        description: "Checkbox with wikilink ticked while frontmatter status changes twice",
      },
      {
        id: "daily-en-log-0905",
        role: "comment",
        needle: "09:05 Started coffee",
        expect: {
          1: { kind: "same", needle: "09:05 Started coffee" },
          2: { kind: "same", needle: "09:05 Started coffee" },
          3: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Early log line later deleted in afternoon trim",
      },
      {
        id: "daily-en-log-1015",
        role: "comment",
        startVersion: 1,
        needle: "10:15 Noticed table cell updates",
        expect: {
          2: { kind: "changed", needle: "10:15 Noticed table cell updates" },
          3: { kind: "changed", needle: "10:15 Noticed table cell updates" },
          4: { kind: "changed", needle: "10:15 Noticed table cell updates" },
        },
        description: "Log item whose preceding sibling is deleted AND whose own tail is extended",
      },
    ],
  },

  // 05: Reading list with 42 similar entries (English)
  {
    id: "05-reading-list-en",
    title: "Reading List (42 similar English entries)",
    category: "reading-list",
    language: "en",
    sparseCheckpoints: [0, 2, 5],
    versions: [
      { label: "v0 42 entries", text: makeReadingListEn({}) },
      { label: "v1 3 read + 2 inserted", text: makeReadingListEn({
        tick: [0, 4, 15],
        insertAfter: {
          3: ["- [ ] Philosophy of Computer Science — William Rapaport (2023) | Status: unread | Notes: computation"],
          20: ["- [ ] Clean Code — Robert Martin (2008) | Status: unread | Notes: naming"],
        },
      }) },
      { label: "v2 notes added + typo fix + 2 deleted", text: makeReadingListEn({
        tick: [0, 4, 15, 22],
        addNotes: {
          4: "great chapter on Pratt parsing",
          15: "essential for safe migrations",
          25: "read chapters 1-11",
        },
        typoFix: { 22: ["Mythical Man-Month", "The Mythical Man-Month"] },
        remove: [14, 30],
        insertAfter: {
          3: ["- [ ] Philosophy of Computer Science — William Rapaport (2023) | Status: unread | Notes: computation"],
          20: ["- [ ] Clean Code — Robert Martin (2008) | Status: unread | Notes: naming"],
        },
      }) },
      { label: "v3 pinned 3 to top", text: makeReadingListEn({
        tick: [0, 4, 15, 22, 33],
        addNotes: {
          4: "great chapter on Pratt parsing",
          15: "essential for safe migrations",
          25: "read chapters 1-11",
        },
        typoFix: { 22: ["Mythical Man-Month", "The Mythical Man-Month"] },
        remove: [14, 30],
        reorderTop: [25, 33, 38],
        insertAfter: {
          3: ["- [ ] Philosophy of Computer Science — William Rapaport (2023) | Status: unread | Notes: computation"],
          20: ["- [ ] Clean Code — Robert Martin (2008) | Status: unread | Notes: naming"],
        },
      }) },
      { label: "v4 more inserts near target", text: makeReadingListEn({
        tick: [0, 4, 15, 22, 33, 38],
        addNotes: {
          4: "great chapter on Pratt parsing",
          15: "essential for safe migrations",
          25: "read chapters 1-11",
          38: "must revisit sparklines",
        },
        typoFix: { 22: ["Mythical Man-Month", "The Mythical Man-Month"] },
        remove: [14, 30, 31],
        reorderTop: [25, 33, 38],
        insertAfter: {
          3: [
            "- [ ] Philosophy of Computer Science — William Rapaport (2023) | Status: unread | Notes: computation",
            "- [ ] Software Design X-Rays — Adam Tornhill (2018) | Status: unread | Notes: hotspots",
          ],
          20: ["- [ ] Clean Code — Robert Martin (2008) | Status: unread | Notes: naming"],
        },
      }) },
      { label: "v5 final polish", text: makeReadingListEn({
        tick: [0, 4, 15, 22, 33, 38, 1],
        addNotes: {
          1: "compare with SQLite WAL",
          4: "great chapter on Pratt parsing",
          15: "essential for safe migrations",
          25: "read chapters 1-11",
          38: "must revisit sparklines",
        },
        typoFix: { 22: ["Mythical Man-Month", "The Mythical Man-Month"] },
        remove: [14, 30, 31],
        reorderTop: [25, 33, 38],
        insertAfter: {
          3: [
            "- [ ] Philosophy of Computer Science — William Rapaport (2023) | Status: unread | Notes: computation",
            "- [ ] Software Design X-Rays — Adam Tornhill (2018) | Status: unread | Notes: hotspots",
          ],
          20: ["- [ ] Clean Code — Robert Martin (2008) | Status: unread | Notes: naming"],
        },
      }) },
    ],
    anchors: [
      {
        id: "rl-en-crafting",
        role: "task-source",
        needle: "Crafting Interpreters — Robert Nystrom",
        expect: {
          1: { kind: "changed", needle: "Crafting Interpreters — Robert Nystrom" },
          2: { kind: "changed", needle: "Crafting Interpreters — Robert Nystrom" },
          5: { kind: "changed", needle: "Crafting Interpreters — Robert Nystrom" },
        },
        description: "Reading list item ticked, notes appended, AND 2 new entries inserted right above it",
      },
      {
        id: "rl-en-taopl",
        role: "comment",
        needle: "Types and Programming Languages — Benjamin Pierce",
        expect: {
          1: { kind: "same", needle: "Types and Programming Languages" },
          2: { kind: "changed", needle: "Types and Programming Languages" },
          3: { kind: "changed", needle: "Types and Programming Languages" },
          5: { kind: "changed", needle: "Types and Programming Languages" },
        },
        description: "Reading list item moved from middle (#26) to #1 at top AND notes added",
      },
      {
        id: "rl-en-deleted",
        role: "link",
        needle: "Clean Architecture — Robert Martin",
        expect: {
          1: { kind: "same", needle: "Clean Architecture — Robert Martin" },
          2: { kind: "gone" },
          5: { kind: "gone" },
        },
        description: "Reading list item deleted while similar Robert Martin book ('Clean Code') is added elsewhere",
      },
      {
        id: "rl-en-tufte",
        role: "words-comment",
        needle: "Visual Display of Quantitative Information",
        words: "data-ink ratio",
        expect: {
          2: { kind: "same", needle: "Visual Display of Quantitative Information" },
          3: { kind: "same", needle: "Visual Display of Quantitative Information" },
          5: { kind: "changed", needle: "Visual Display of Quantitative Information" },
        },
        description: "Words comment on book entry moved to top, ticked, and extended with extra note",
      },
    ],
  },

  // 06: Reading list with 40 similar entries (Chinese)
  {
    id: "06-reading-list-zh",
    title: "2026 技术与设计书单（40 条同构中文条目）",
    category: "reading-list",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      { label: "v0 40 entries", text: makeReadingListZh({}) },
      { label: "v1 status updates + inserts", text: makeReadingListZh({
        status: { 2: "在读", 10: "在读" },
        tick: [0, 7],
        insertAfter: {
          1: ["- [ ] 《SQL 进阶教程》 — MICK｜状态：待读｜标签：存储"],
          10: ["- [ ] 《设计中的设计》 — 原研哉｜状态：待读｜标签：交互"],
        },
      }) },
      { label: "v2 comments + delete + move", text: makeReadingListZh({
        status: { 2: "已读", 10: "在读", 27: "在读" },
        tick: [0, 2, 7],
        comment: { 2: "第 4 章深模块值得团队精读", 27: "重点看持久化与复制" },
        remove: [12, 20],
        moveToTop: [2, 27],
        insertAfter: {
          1: ["- [ ] 《SQL 进阶教程》 — MICK｜状态：待读｜标签：存储"],
          10: ["- [ ] 《设计中的设计》 — 原研哉｜状态：待读｜标签：交互"],
        },
      }) },
      { label: "v3 more ticks + notes", text: makeReadingListZh({
        status: { 2: "已读", 10: "已读", 27: "已读", 35: "在读" },
        tick: [0, 2, 7, 10, 27],
        comment: { 2: "第 4 章深模块值得团队精读", 10: "结合组件交互规范对照", 27: "重点看持久化与复制" },
        remove: [12, 20, 21],
        moveToTop: [2, 27, 35],
        insertAfter: {
          1: ["- [ ] 《SQL 进阶教程》 — MICK｜状态：待读｜标签：存储"],
          10: ["- [ ] 《设计中的设计》 — 原研哉｜状态：待读｜标签：交互"],
        },
      }) },
      { label: "v4 late updates", text: makeReadingListZh({
        status: { 2: "已读", 10: "已读", 27: "已读", 35: "已读" },
        tick: [0, 2, 7, 10, 27, 35],
        comment: { 2: "第 4 章深模块值得团队精读", 10: "结合组件交互规范对照", 27: "重点看持久化与复制", 35: "图表去冗余参考" },
        remove: [12, 20, 21],
        moveToTop: [2, 27, 35],
        insertAfter: {
          1: ["- [ ] 《SQL 进阶教程》 — MICK｜状态：待读｜标签：存储"],
          10: ["- [ ] 《设计中的设计》 — 原研哉｜状态：待读｜标签：交互"],
        },
      }) },
    ],
    anchors: [
      {
        id: "rl-zh-philosophy",
        role: "comment",
        needle: "《软件设计的哲学》",
        expect: {
          1: { kind: "changed", needle: "《软件设计的哲学》" },
          2: { kind: "changed", needle: "《软件设计的哲学》" },
          4: { kind: "changed", needle: "《软件设计的哲学》" },
        },
        description: "Chinese reading list entry moved to top, ticked, status changed 待读->已读, comment appended",
      },
      {
        id: "rl-zh-tufte",
        role: "task-source",
        needle: "《量化信息的视觉呈现》",
        expect: {
          1: { kind: "same", needle: "《量化信息的视觉呈现》" },
          2: { kind: "same", needle: "《量化信息的视觉呈现》" },
          3: { kind: "changed", needle: "《量化信息的视觉呈现》" },
          4: { kind: "changed", needle: "《量化信息的视觉呈现》" },
        },
        description: "Entry #36 moved to #3, status changed twice, comment added",
      },
      {
        id: "rl-zh-deleted",
        role: "link",
        needle: "《代码整洁之道》",
        expect: {
          1: { kind: "same", needle: "《代码整洁之道》" },
          2: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Deleted entry amidst 40 structurally identical Chinese entries",
      },
    ],
  },

  // 07: Report with repeated headings (Background, Method, Result, Next Steps) in each chapter (English)
  {
    id: "07-report-repeated-headings-en",
    title: "Quarterly Technical Report (repeated chapter subheadings)",
    category: "repeated-headings",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 4 chapters",
        text: `# Q4 Architecture Evaluation Report

## Chapter 1: Storage Engine

### Background
The legacy plugin wrote each record as an independent JSON file without batching.

### Method
We replayed 50,000 workspace events on a local SSD and measured write amplification.

### Result
Median write time dropped from 14 ms to 2.1 ms.

### Next Steps
Adopt atomic staging files for every writer.

## Chapter 2: Markdown Parser

### Background
Three different regex scanners disagreed on fenced code inside list items.

### Method
We compared the new block parser against Obsidian 1.16.2 across 4,200 generated notes.

### Result
Zero mismatches on paragraphs, headings, callouts, and code blocks.

### Next Steps
Fix the six remaining edge cases in math blocks and frontmatter.

## Chapter 3: Search Index

### Background
Full-vault grep scanned every note on the main thread during typing.

### Method
We moved passage tokenization and vector scoring into a dedicated worker.

### Result
Query latency stayed under 8 ms at 10,000 passages.

### Next Steps
Add incremental updates driven by docmodel events.

## Chapter 4: Sync Transport

### Background
Users wanted Obsidian Sync and Git backup to coexist without polling conflicts.

### Method
We ran two isolated Obsidian instances on separate Macs over a synthetic vault.

### Result
Both devices converged after offline edits with zero lost lines.

### Next Steps
Test rapid sleep-wake cycles across ten iterations.
`,
      },
      {
        label: "v1 Ch2 Result updated + Ch3 Next Steps edited",
        text: `# Q4 Architecture Evaluation Report

## Chapter 1: Storage Engine

### Background
The legacy plugin wrote each record as an independent JSON file without batching.

### Method
We replayed 50,000 workspace events on a local SSD and measured write amplification.

### Result
Median write time dropped from 14 ms to 2.1 ms.

### Next Steps
Adopt atomic staging files for every writer.

## Chapter 2: Markdown Parser

### Background
Three different regex scanners disagreed on fenced code inside list items.

### Method
We compared the new block parser against Obsidian 1.16.2 across 4,200 generated notes.

### Result
Six subtle mismatches were uncovered in block IDs, prices near dollar signs, and frontmatter displacement.

### Next Steps
Fix the six remaining edge cases in math blocks and frontmatter.

## Chapter 3: Search Index

### Background
Full-vault grep scanned every note on the main thread during typing.

### Method
We moved passage tokenization and vector scoring into a dedicated worker.

### Result
Query latency stayed under 8 ms at 10,000 passages.

### Next Steps
Add incremental updates driven by docmodel.changed events and cap posting lists.

## Chapter 4: Sync Transport

### Background
Users wanted Obsidian Sync and Git backup to coexist without polling conflicts.

### Method
We ran two isolated Obsidian instances on separate Macs over a synthetic vault.

### Result
Both devices converged after offline edits with zero lost lines.

### Next Steps
Test rapid sleep-wake cycles across ten iterations.
`,
      },
      {
        label: "v2 New chapter inserted between Ch1 and Ch2!",
        text: `# Q4 Architecture Evaluation Report

## Chapter 1: Storage Engine

### Background
The legacy plugin wrote each record as an independent JSON file without batching.

### Method
We replayed 50,000 workspace events on a local SSD and measured write amplification.

### Result
Median write time dropped from 14 ms to 2.1 ms.

### Next Steps
Adopt atomic staging files for every writer.

## Chapter 2: Document Model

### Background
Comments, tasks, and agents each maintained their own offset tracking.

### Method
We tested block-level evidence places over thirty realistic notes edited across weeks.

### Result
Zero writes landed in the wrong block across all scenarios.

### Next Steps
Simplify redundant matching rules and polish table-cell editing.

## Chapter 3: Markdown Parser

### Background
Three different regex scanners disagreed on fenced code inside list items.

### Method
We compared the new block parser against Obsidian 1.16.2 across 4,200 generated notes.

### Result
Six subtle mismatches were uncovered in block IDs, prices near dollar signs, and frontmatter displacement.

### Next Steps
Fix the six remaining edge cases in math blocks and frontmatter.

## Chapter 4: Search Index

### Background
Full-vault grep scanned every note on the main thread during typing.

### Method
We moved passage tokenization and vector scoring into a dedicated worker.

### Result
Query latency stayed under 8 ms at 10,000 passages.

### Next Steps
Add incremental updates driven by docmodel.changed events and cap posting lists.

## Chapter 5: Sync Transport

### Background
Users wanted Obsidian Sync and Git backup to coexist without polling conflicts.

### Method
We ran two isolated Obsidian instances on separate Macs over a synthetic vault.

### Result
Both devices converged after offline edits with zero lost lines.

### Next Steps
Test rapid sleep-wake cycles across ten iterations.
`,
      },
      {
        label: "v3 Ch4 Result revised + Ch1 Background deleted",
        text: `# Q4 Architecture Evaluation Report

## Chapter 1: Storage Engine

### Method
We replayed 50,000 workspace events on a local SSD and measured write amplification.

### Result
Median write time dropped from 14 ms to 1.9 ms after fsync batching.

### Next Steps
Adopt atomic staging files for every writer.

## Chapter 2: Document Model

### Background
Comments, tasks, and agents each maintained their own offset tracking.

### Method
We tested block-level evidence places over thirty realistic notes edited across weeks.

### Result
Zero writes landed in the wrong block across all scenarios.

### Next Steps
Simplify redundant matching rules and polish table-cell editing.

## Chapter 3: Markdown Parser

### Background
Three different regex scanners disagreed on fenced code inside list items.

### Method
We compared the new block parser against Obsidian 1.16.2 across 4,200 generated notes.

### Result
All six mismatches were resolved and locked down with regression fixtures.

### Next Steps
Maintain parity with Obsidian 1.16.2 releases.

## Chapter 4: Search Index

### Background
Full-vault grep scanned every note on the main thread during typing.

### Method
We moved passage tokenization and vector scoring into a dedicated worker.

### Result
Query latency stayed under 6 ms at 10,000 passages (p99 under 14 ms).

### Next Steps
Add incremental updates driven by docmodel.changed events and cap posting lists.

## Chapter 5: Sync Transport

### Background
Users wanted Obsidian Sync and Git backup to coexist without polling conflicts.

### Method
We ran two isolated Obsidian instances on separate Macs over a synthetic vault.

### Result
Both devices converged after offline edits with zero lost lines.

### Next Steps
Test rapid sleep-wake cycles across ten iterations.
`,
      },
      {
        label: "v4 Executive summary added at top",
        text: `# Q4 Architecture Evaluation Report

## Executive Summary
Every subsystem met its dev.24 latency and correctness targets before merge.

## Chapter 1: Storage Engine

### Method
We replayed 50,000 workspace events on a local SSD and measured write amplification.

### Result
Median write time dropped from 14 ms to 1.9 ms after fsync batching.

### Next Steps
Adopt atomic staging files for every writer.

## Chapter 2: Document Model

### Background
Comments, tasks, and agents each maintained their own offset tracking.

### Method
We tested block-level evidence places over thirty realistic notes edited across weeks.

### Result
Zero writes landed in the wrong block across all scenarios.

### Next Steps
Simplify redundant matching rules and polish table-cell editing.

## Chapter 3: Markdown Parser

### Background
Three different regex scanners disagreed on fenced code inside list items.

### Method
We compared the new block parser against Obsidian 1.16.2 across 4,200 generated notes.

### Result
All six mismatches were resolved and locked down with regression fixtures.

### Next Steps
Maintain parity with Obsidian 1.16.2 releases.

## Chapter 4: Search Index

### Background
Full-vault grep scanned every note on the main thread during typing.

### Method
We moved passage tokenization and vector scoring into a dedicated worker.

### Result
Query latency stayed under 6 ms at 10,000 passages (p99 under 14 ms).

### Next Steps
Add incremental updates driven by docmodel.changed events and cap posting lists.

## Chapter 5: Sync Transport

### Background
Users wanted Obsidian Sync and Git backup to coexist without polling conflicts.

### Method
We ran two isolated Obsidian instances on separate Macs over a synthetic vault.

### Result
Both devices converged after offline edits with zero lost lines.

### Next Steps
Test rapid sleep-wake cycles across ten iterations.
`,
      },
    ],
    anchors: [
      {
        id: "rpt-en-ch3-result-heading",
        role: "link",
        needle: "### Result",
        occurrence: 2, // Search Index Result (was Ch3, becomes Ch4)
        expect: {
          1: { kind: "same", needle: "### Result", occurrence: 2 },
          2: { kind: "same", needle: "### Result", occurrence: 3 },
          3: { kind: "same", needle: "### Result", occurrence: 3 },
          4: { kind: "same", needle: "### Result", occurrence: 3 },
        },
        description: "Repeated '### Result' heading under Search Index when a new chapter is inserted above and Search Index Result body is edited",
      },
      {
        id: "rpt-en-ch1-result-body",
        role: "comment",
        needle: "Median write time dropped from 14 ms",
        expect: {
          1: { kind: "same", needle: "Median write time dropped from 14 ms" },
          2: { kind: "same", needle: "Median write time dropped from 14 ms" },
          3: { kind: "changed", needle: "Median write time dropped from 14 ms to 1.9 ms" },
          4: { kind: "changed", needle: "Median write time dropped from 14 ms to 1.9 ms" },
        },
        description: "Result paragraph under repeated heading ### Result whose numbers change slightly",
      },
      {
        id: "rpt-en-ch2-result-body",
        role: "comment",
        needle: "Zero mismatches on paragraphs",
        expect: {
          1: { kind: "changed", needle: "Six subtle mismatches were uncovered" },
          2: { kind: "changed", needle: "Six subtle mismatches were uncovered" },
          3: { kind: "changed", needle: "All six mismatches were resolved" },
          4: { kind: "changed", needle: "All six mismatches were resolved" },
        },
        description: "Result paragraph completely rewritten in place under Markdown Parser (which also renumbered Ch2 -> Ch3)",
      },
      {
        id: "rpt-en-ch1-bg-heading",
        role: "section-link",
        needle: "### Background",
        occurrence: 0,
        section: true,
        expect: {
          1: { kind: "same", needle: "### Background", occurrence: 0 },
          2: { kind: "same", needle: "### Background", occurrence: 0 },
          3: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Chapter 1 ### Background section deleted while 4 other ### Background headings remain!",
      },
    ],
  },

  // 08: Report with repeated headings (Chinese)
  {
    id: "08-report-repeated-headings-zh",
    title: "模块评估报告（中文重复小标题）",
    category: "repeated-headings",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 4 modules",
        text: `# Orbit 单插件模块评估报告

## 一、评论与锚点

### 背景
旧版在团队版与个人版中各自维护一套锚点回放逻辑，维护成本高。

### 方案
统一使用文档模型提供的位置证据与版本步进跟踪。

### 结果
重复条目场景的误落率降至零。

### 风险
长笔记首次生成摘要可能耗时较长。

## 二、任务与看板

### 背景
任务既存在于笔记复选框中，也需要呈现在团队看板上。

### 方案
使用统一任务存储，笔记内复选框仅在转为任务时写入显式编号。

### 结果
个人与团队空间共享同一套筛选与视图代码。

### 风险
旧版任务页面需要无损迁移。

## 三、组件与图表

### 背景
用户希望在笔记里直接画出表格趋势图与快捷表单，不写脚本。

### 方案
以四个关键词构成极简声明语法，离线与打印均有静态形态。

### 结果
十一种常用组件全部落地，且不破坏纯文本可读性。

### 风险
窄屏下的长按钮文字容易溢出。

## 四、搜索与记忆

### 背景
检索与向量计算阻塞主线程会导致输入掉帧。

### 方案
在独立工作线程中按块维护倒排与向量索引。

### 结果
万级段落查询耗时稳定在十毫秒以内。

### 风险
词项缩减后可能退化为全量扫描。
`,
      },
      {
        label: "v1 edit risks + expand result",
        text: `# Orbit 单插件模块评估报告

## 一、评论与锚点

### 背景
旧版在团队版与个人版中各自维护一套锚点回放逻辑，维护成本高。

### 方案
统一使用文档模型提供的位置证据与版本步进跟踪。

### 结果
重复条目场景的误落率降至零，但极端短句仍可能返回不确定。

### 风险
长笔记首次生成摘要可能耗时较长，需切分时间片。

## 二、任务与看板

### 背景
任务既存在于笔记复选框中，也需要呈现在团队看板上。

### 方案
使用统一任务存储，笔记内复选框仅在转为任务时写入显式编号。

### 结果
个人与团队空间共享同一套筛选与视图代码。

### 风险
旧版任务页面需要无损迁移。

## 三、组件与图表

### 背景
用户希望在笔记里直接画出表格趋势图与快捷表单，不写脚本。

### 方案
以四个关键词构成极简声明语法，离线与打印均有静态形态。

### 结果
十一种常用组件全部落地，且不破坏纯文本可读性。

### 风险
窄屏下的长按钮文字容易溢出（已补充换行约束）。

## 四、搜索与记忆

### 背景
检索与向量计算阻塞主线程会导致输入掉帧。

### 方案
在独立工作线程中按块维护倒排与向量索引。

### 结果
万级段落查询耗时稳定在十毫秒以内。

### 风险
词项缩减后可能退化为全量扫描。
`,
      },
      {
        label: "v2 insert new chapter in middle",
        text: `# Orbit 单插件模块评估报告

## 一、评论与锚点

### 背景
旧版在团队版与个人版中各自维护一套锚点回放逻辑，维护成本高。

### 方案
统一使用文档模型提供的位置证据与版本步进跟踪。

### 结果
重复条目场景的误落率降至零，但极端短句仍可能返回不确定。

### 风险
长笔记首次生成摘要可能耗时较长，需切分时间片。

## 二、文档模型

### 背景
多方并发写入同一篇笔记容易互相覆盖或落入错误段落。

### 方案
由统一写入服务串行执行块级补丁，并保留独立撤销步。

### 结果
编辑与补丁并发执行无一丢失文字。

### 风险
依赖底层解析器修复边界缺陷。

## 三、任务与看板

### 背景
任务既存在于笔记复选框中，也需要呈现在团队看板上。

### 方案
使用统一任务存储，笔记内复选框仅在转为任务时写入显式编号。

### 结果
个人与团队空间共享同一套筛选与视图代码。

### 风险
旧版任务页面需要无损迁移。

## 四、组件与图表

### 背景
用户希望在笔记里直接画出表格趋势图与快捷表单，不写脚本。

### 方案
以四个关键词构成极简声明语法，离线与打印均有静态形态。

### 结果
十一种常用组件全部落地，且不破坏纯文本可读性。

### 风险
窄屏下的长按钮文字容易溢出（已补充换行约束）。

## 五、搜索与记忆

### 背景
检索与向量计算阻塞主线程会导致输入掉帧。

### 方案
在独立工作线程中按块维护倒排与向量索引。

### 结果
万级段落查询耗时稳定在十毫秒以内。

### 风险
词项缩减后可能退化为全量扫描。
`,
      },
      {
        label: "v3 delete search risk + edit task result",
        text: `# Orbit 单插件模块评估报告

## 一、评论与锚点

### 背景
旧版在团队版与个人版中各自维护一套锚点回放逻辑，维护成本高。

### 方案
统一使用文档模型提供的位置证据与版本步进跟踪。

### 结果
重复条目场景的误落率降至零，但极端短句仍可能返回不确定。

### 风险
长笔记首次生成摘要可能耗时较长，需切分时间片。

## 二、文档模型

### 背景
多方并发写入同一篇笔记容易互相覆盖或落入错误段落。

### 方案
由统一写入服务串行执行块级补丁，并保留独立撤销步。

### 结果
编辑与补丁并发执行无一丢失文字。

### 风险
依赖底层解析器修复边界缺陷。

## 三、任务与看板

### 背景
任务既存在于笔记复选框中，也需要呈现在团队看板上。

### 方案
使用统一任务存储，笔记内复选框仅在转为任务时写入显式编号。

### 结果
个人与团队空间共享同一套筛选与视图代码，且支持双机同步验收。

### 风险
旧版任务页面需要无损迁移。

## 四、组件与图表

### 背景
用户希望在笔记里直接画出表格趋势图与快捷表单，不写脚本。

### 方案
以四个关键词构成极简声明语法，离线与打印均有静态形态。

### 结果
十一种常用组件全部落地，且不破坏纯文本可读性。

### 风险
窄屏下的长按钮文字容易溢出（已补充换行约束）。

## 五、搜索与记忆

### 背景
检索与向量计算阻塞主线程会导致输入掉帧。

### 方案
在独立工作线程中按块维护倒排与向量索引。

### 结果
万级段落查询耗时稳定在十毫秒以内。
`,
      },
      {
        label: "v4 reorder chapters 4 & 5",
        text: `# Orbit 单插件模块评估报告

## 一、评论与锚点

### 背景
旧版在团队版与个人版中各自维护一套锚点回放逻辑，维护成本高。

### 方案
统一使用文档模型提供的位置证据与版本步进跟踪。

### 结果
重复条目场景的误落率降至零，但极端短句仍可能返回不确定。

### 风险
长笔记首次生成摘要可能耗时较长，需切分时间片。

## 二、文档模型

### 背景
多方并发写入同一篇笔记容易互相覆盖或落入错误段落。

### 方案
由统一写入服务串行执行块级补丁，并保留独立撤销步。

### 结果
编辑与补丁并发执行无一丢失文字。

### 风险
依赖底层解析器修复边界缺陷。

## 三、任务与看板

### 背景
任务既存在于笔记复选框中，也需要呈现在团队看板上。

### 方案
使用统一任务存储，笔记内复选框仅在转为任务时写入显式编号。

### 结果
个人与团队空间共享同一套筛选与视图代码，且支持双机同步验收。

### 风险
旧版任务页面需要无损迁移。

## 四、搜索与记忆

### 背景
检索与向量计算阻塞主线程会导致输入掉帧。

### 方案
在独立工作线程中按块维护倒排与向量索引。

### 结果
万级段落查询耗时稳定在十毫秒以内。

## 五、组件与图表

### 背景
用户希望在笔记里直接画出表格趋势图与快捷表单，不写脚本。

### 方案
以四个关键词构成极简声明语法，离线与打印均有静态形态。

### 结果
十一种常用组件全部落地，且不破坏纯文本可读性。

### 风险
窄屏下的长按钮文字容易溢出（已补充换行约束）。
`,
      },
    ],
    anchors: [
      {
        id: "rpt-zh-task-result",
        role: "comment",
        needle: "个人与团队空间共享同一套筛选与视图代码",
        expect: {
          1: { kind: "same", needle: "个人与团队空间共享同一套筛选与视图代码" },
          2: { kind: "same", needle: "个人与团队空间共享同一套筛选与视图代码" },
          3: { kind: "changed", needle: "个人与团队空间共享同一套筛选与视图代码，且支持双机同步验收" },
          4: { kind: "changed", needle: "个人与团队空间共享同一套筛选与视图代码，且支持双机同步验收" },
        },
        description: "Chinese result paragraph under repeated heading ### 结果, chapter renumbered 二->三 and text expanded",
      },
      {
        id: "rpt-zh-search-risk-heading",
        role: "section-link",
        needle: "### 风险",
        occurrence: 3, // Search & Memory risk
        section: true,
        expect: {
          1: { kind: "same", needle: "### 风险", occurrence: 3 },
          2: { kind: "same", needle: "### 风险", occurrence: 4 },
          3: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Repeated Chinese heading ### 风险 deleted from last chapter while 4 others remain",
      },
      {
        id: "rpt-zh-comp-risk",
        role: "comment",
        needle: "窄屏下的长按钮文字容易溢出",
        expect: {
          1: { kind: "changed", needle: "窄屏下的长按钮文字容易溢出（已补充换行约束）" },
          2: { kind: "changed", needle: "窄屏下的长按钮文字容易溢出（已补充换行约束）" },
          4: { kind: "changed", needle: "窄屏下的长按钮文字容易溢出（已补充换行约束）" },
        },
        description: "Short Chinese risk line edited AND its chapter swapped from 4th to 5th",
      },
    ],
  },

  // 09: Table of measurements (English)
  {
    id: "09-measurements-table-en",
    title: "Table of Latency Measurements (English)",
    category: "measurements-table",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      { label: "v0 20 rows", text: makeMeasurementTableEn(mRowsEnBase) },
      { label: "v1 3 rows appended + R-06 cell edited", text: makeMeasurementTableEn([
        ...mRowsEnBase.map(r => r[0] === "R-06" ? ["R-06", "peer-host", "13.1", "146", "OK"] : r),
        ["R-21", "peer-host", "12.2", "140", "OK"],
        ["R-22", "studio", "9.5", "129", "OK"],
        ["R-23", "laptop", "16.1", "162", "OK"],
      ]) },
      { label: "v2 outlier R-13 deleted + second table added", text: makeMeasurementTableEn([
        ...mRowsEnBase.filter(r => r[0] !== "R-13").map(r => r[0] === "R-06" ? ["R-06", "peer-host", "13.1", "146", "OK"] : r),
        ["R-21", "peer-host", "12.2", "140", "OK"],
        ["R-22", "studio", "9.5", "129", "OK"],
        ["R-23", "laptop", "16.1", "162", "OK"],
      ], true) },
      { label: "v3 R-09 latency fixed + row inserted after R-03", text: makeMeasurementTableEn([
        ...mRowsEnBase.slice(0, 3),
        ["R-03b", "peer-host", "12.5", "142", "OK"],
        ...mRowsEnBase.slice(3).filter(r => r[0] !== "R-13").map(r =>
          r[0] === "R-06" ? ["R-06", "peer-host", "13.1", "146", "OK"]
          : r[0] === "R-09" ? ["R-09", "laptop", "16.9", "168", "OK"]
          : r
        ),
        ["R-21", "peer-host", "12.2", "140", "OK"],
        ["R-22", "studio", "9.5", "129", "OK"],
        ["R-23", "laptop", "16.1", "162", "OK"],
      ], true) },
      { label: "v4 header unit clarified + more rows", text: makeMeasurementTableEn([
        ...mRowsEnBase.slice(0, 3),
        ["R-03b", "peer-host", "12.5", "142", "OK"],
        ...mRowsEnBase.slice(3).filter(r => r[0] !== "R-13").map(r =>
          r[0] === "R-06" ? ["R-06", "peer-host", "13.1", "146", "OK"]
          : r[0] === "R-09" ? ["R-09", "laptop", "16.9", "168", "OK"]
          : r
        ),
        ["R-21", "peer-host", "12.2", "140", "OK"],
        ["R-22", "studio", "9.5", "129", "OK"],
        ["R-23", "laptop", "16.1", "162", "OK"],
        ["R-24", "peer-host", "11.9", "139", "OK"],
      ], true, "ms, p50") },
    ],
    anchors: [
      {
        id: "tbl-en-r06",
        role: "row-link",
        needle: "| R-06 |",
        expect: {
          1: { kind: "changed", needle: "| R-06 |" },
          2: { kind: "changed", needle: "| R-06 |" },
          3: { kind: "changed", needle: "| R-06 |" },
          4: { kind: "changed", needle: "| R-06 |" },
        },
        description: "Table row R-06 with 3 of 5 cells edited (15.2->13.1, 158->146, WARN->OK), surrounded by nearly identical rows",
      },
      {
        id: "tbl-en-r09",
        role: "comment",
        needle: "| R-09 |",
        expect: {
          1: { kind: "same", needle: "| R-09 |" },
          2: { kind: "same", needle: "| R-09 |" },
          3: { kind: "changed", needle: "| R-09 |" },
          4: { kind: "changed", needle: "| R-09 |" },
        },
        description: "Table row R-09 edited after a row was inserted above and another deleted below",
      },
      {
        id: "tbl-en-r13",
        role: "comment",
        needle: "| R-13 |",
        expect: {
          1: { kind: "same", needle: "| R-13 |" },
          2: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Outlier row R-13 deleted from dense measurement table",
      },
      {
        id: "tbl-en-r18",
        role: "row-link",
        needle: "| R-18 |",
        expect: {
          1: { kind: "same", needle: "| R-18 |" },
          2: { kind: "same", needle: "| R-18 |" },
          4: { kind: "same", needle: "| R-18 |" },
        },
        description: "Unchanged short row R-18 in table where rows above/below are inserted/deleted and second table added",
      },
    ],
  },

  // 10: Table of measurements (Chinese)
  {
    id: "10-measurements-table-zh",
    title: "湿地观测记录表（中文测量表）",
    category: "measurements-table",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      { label: "v0 15 rows", text: makeMeasurementTableZh(mRowsZhBase) },
      { label: "v1 2 rows appended + 11-18 remark updated", text: makeMeasurementTableZh([
        ...mRowsZhBase.map(r => r[0] === "2026-11-18" ? ["2026-11-18", "崇明", "13.7", "6.2", "异常", "退潮浑浊，已复测确认"] : r),
        ["2026-12-23", "东滩", "8.5", "9.6", "正常", "晴"],
        ["2026-12-27", "崇明", "8.1", "9.3", "正常", "多云"],
      ]) },
      { label: "v2 12-20 corrected + missing date inserted", text: makeMeasurementTableZh([
        ...mRowsZhBase.slice(0, 6).map(r => r[0] === "2026-11-18" ? ["2026-11-18", "崇明", "13.7", "6.2", "异常", "退潮浑浊，已复测确认"] : r),
        ["2026-11-20", "西沙", "13.4", "8.2", "正常", "补录"],
        ...mRowsZhBase.slice(6).map(r => r[0] === "2026-12-20" ? ["2026-12-20", "西沙", "8.9", "8.8", "正常", "更换探头后复测"] : r),
        ["2026-12-23", "东滩", "8.5", "9.6", "正常", "晴"],
        ["2026-12-27", "崇明", "8.1", "9.3", "正常", "多云"],
      ]) },
      { label: "v3 delete 11-04 + edit 12-06", text: makeMeasurementTableZh([
        ...mRowsZhBase.slice(0, 6).filter(r => r[0] !== "2026-11-04").map(r => r[0] === "2026-11-18" ? ["2026-11-18", "崇明", "13.7", "6.2", "异常", "退潮浑浊，已复测确认"] : r),
        ["2026-11-20", "西沙", "13.4", "8.2", "正常", "补录"],
        ...mRowsZhBase.slice(6).map(r =>
          r[0] === "2026-12-20" ? ["2026-12-20", "西沙", "8.9", "8.8", "正常", "更换探头后复测"]
          : r[0] === "2026-12-06" ? ["2026-12-06", "东滩", "10.8", "9.2", "正常", "晴"]
          : r
        ),
        ["2026-12-23", "东滩", "8.5", "9.6", "正常", "晴"],
        ["2026-12-27", "崇明", "8.1", "9.3", "正常", "多云"],
      ]) },
      { label: "v4 2 more rows appended", text: makeMeasurementTableZh([
        ...mRowsZhBase.slice(0, 6).filter(r => r[0] !== "2026-11-04").map(r => r[0] === "2026-11-18" ? ["2026-11-18", "崇明", "13.7", "6.2", "异常", "退潮浑浊，已复测确认"] : r),
        ["2026-11-20", "西沙", "13.4", "8.2", "正常", "补录"],
        ...mRowsZhBase.slice(6).map(r =>
          r[0] === "2026-12-20" ? ["2026-12-20", "西沙", "8.9", "8.8", "正常", "更换探头后复测"]
          : r[0] === "2026-12-06" ? ["2026-12-06", "东滩", "10.8", "9.2", "正常", "晴"]
          : r
        ),
        ["2026-12-23", "东滩", "8.5", "9.6", "正常", "晴"],
        ["2026-12-27", "崇明", "8.1", "9.3", "正常", "多云"],
        ["2026-12-30", "东滩", "7.8", "9.8", "正常", "晴"],
        ["2027-01-03", "西沙", "7.5", "9.4", "正常", "多云"],
      ]) },
    ],
    anchors: [
      {
        id: "tbl-zh-1118",
        role: "comment",
        needle: "2026-11-18",
        expect: {
          1: { kind: "changed", needle: "2026-11-18" },
          2: { kind: "changed", needle: "2026-11-18" },
          4: { kind: "changed", needle: "2026-11-18" },
        },
        description: "Chinese measurement row with remark updated AND new row inserted immediately below",
      },
      {
        id: "tbl-zh-1220",
        role: "comment",
        needle: "2026-12-20",
        expect: {
          1: { kind: "same", needle: "2026-12-20" },
          2: { kind: "changed", needle: "2026-12-20" },
          4: { kind: "changed", needle: "2026-12-20" },
        },
        description: "Row where sensor drift reading (7.1 异常 传感器漂移) is replaced with calibrated reading (8.8 正常 更换探头后复测)",
      },
      {
        id: "tbl-zh-1206",
        role: "row-link",
        needle: "2026-12-06",
        expect: {
          2: { kind: "same", needle: "2026-12-06" },
          3: { kind: "changed", needle: "2026-12-06" },
          4: { kind: "changed", needle: "2026-12-06" },
        },
        description: "Single decimal cell typo fix (10.9 -> 10.8) in short Chinese table row",
      },
    ],
  },
]
