# 记忆（`memory`）

[English](README.md) | 简体中文

小林在评论里写道，她周一之前不在。Agent 把这件事记成一句话，注明是哪条评论、原话是什么，本人可以用“撤销”收回。

## 契约

[记忆契约](../../contracts/memory.ts)声明三个集合：`memory.entries` 保存记住的事，`memory.forgotten` 保存 Agent 不得再写的内容的摘要值。`memory.looks` 只留在本机，每段引文只存核对结果和文件时间戳，不存原文。同一文件里的 `toBuild` 列出本模块其他部分还要带来的内容：每一部分把自己的一块移入 `memoryModule`，并在 [index.ts](index.ts) 中加一行。

- 每条记忆都以私密记录写入，独自工作时也一样。只有 `memory.share` 会写下大家都能看到的记忆。
- 来源由位置和当时引用的原话共同组成，所以同一条评论可以在一条记忆里引用两次。
- 由另一条得出的记忆把那一条列为来源（`restsOn`）。合并之后，留下的一条在 `merged` 中列出其他几条；`keysOf` 给出代表它的全部键。
- `person:me` 是私密记忆的主人，`project:ID` 是项目，`people/NAME` 是没有账号的人，`time/2026-12`、`time/2026-W52` 或 `time/2026-12-29` 是一段时间。其他文字都是自己的维度。

## 行为

[entries.ts](entries.ts) 负责写入，[read.ts](read.ts) 负责查询，[about.ts](about.ts) 把输入的文字对应到已有的归类。

- 同一句话只要仍然成立，不论大小写和空格，`memory.create` 都回答 `already`，并且什么都不改。像密码或密钥的文字会被拒绝；这些形式写在 [secret.ts](../../shared/secret.ts) 中，错误日志也用它。
- Agent 必须照抄来源的原话。一次回答最多新写 5 条，一天最多 20 条。本人撤销或忘掉过的不会再写；以后的回答再次读到旧评论时，也不会带回已经更正、结束或合并的内容。
- `memory.list` 给出那句话，并用 `more` 说明还有详细说明。只有当前的 revision 还不能替换说明：`memory.update` 和 `memory.merge` 必须收到 `memory.get` 给出的 `detailsDigest`。其他字段不需要它就能修改，说明会留着。
- `memory.replace` 让原来的一条到前一天为止，新的一条从这一天开始。如果新的这句话已经记着，就由那一条接在原来的后面。
- `memory.merge` 留下第一条，归类、来源和说明全部保留。放不下时以 `too-much` 拒绝，不会截掉任何内容；一次“撤销”就能恢复每一条。
- 两台设备上写下的两个版本会同时保留，直到本人选定一个。在那之前，这个字段不能写，这条记忆也不能合并或替换。

## 核对来源

[places.ts](places.ts) 以调用者的身份读取来源。笔记移动或改名后，仍能用文件键找到它。引用某个块时，原话必须还在那个块里，只在笔记别处出现不算。评论、任务、决策、对话中的一条消息和其他记忆都从 Orbit 读取。网页链接视为未变，不会发出网络请求。来源模块不可用时，引文保持未核对状态。

[looks.ts](looks.ts) 核对正在读取的记忆的来源。统计和筛选来源有变化的记忆时，会核对所有候选条目。同一篇笔记里的引文只需读一次笔记。文件变化只会让核对结果失效，不会触发读取。编辑器中未保存的修改也算，但不会写入磁盘缓存。即使命中缓存，Orbit 也会检查读取权限。

`memory.confirm` 用来源现在的原话替换已变化的引文，最多 400 个字符。位置已不存在时，保留原引文并清除提示。笔记还没同步到本机时，不做更改。撤销会恢复先前的引文，无需重新打开来源。

## 测试

用例在 [test/modules/memory](../../../test/modules/memory) 和 [secret.test.ts](../../../test/shared/secret.test.ts) 中。[kernel.test.ts](../../../test/modules/memory/kernel.test.ts) 在同一个人的两台设备上随机执行 2,000 次操作，并在公共日志中查找记忆的每一个词。[read.test.ts](../../../test/modules/memory/read.test.ts) 检查时间上限：5,000 条记忆时，每次列出不超过 30 毫秒。[sources.test.ts](../../../test/modules/memory/sources.test.ts) 用来自 300 篇笔记的 1,000 条记忆统计读取笔记的次数，也检查重启后的读取次数。
