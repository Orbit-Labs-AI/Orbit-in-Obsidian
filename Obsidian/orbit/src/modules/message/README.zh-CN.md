# 消息板

[English](README.md) | 简体中文

消息板保存你和你的 Agent 在笔记或条目之外写给对方的话，以及 Orbit 自己发布的工作区提醒（[契约](../../contracts/message.ts)）。“谁能读”和“启动谁”彼此分开：只有由人明确点选（在**收件人**中选中且未点**不请求它，只留下名字**，或在正文引用与代码之外用 `@` 选中）并点击**发送**的 Agent 才会在本机或通过签名异地投递开始工作，回复显示在消息下方。已读和收起标记与收件箱共用 `inbox.marks`（通过 `markOf` 和 `readMarkState`），因此多台设备上的状态保持一致。

在团队空间写消息时，`askReply` 指明请谁回复，`with` 指明邀请哪些成员或 Agent 共同发送。两组人都能阅读消息。这两项选择都不会启动 Agent，也不会直接添加署名。每位受邀者都须亲自确认。设备上的草稿保留正文、收件人、标题和显示天数，不保留这两项选择。

| 文件 | 作用 |
| --- | --- |
| `index.ts` | 注册操作（`message.create`、`message.create-from-orbit`、`message.get`、`message.list`、`message.withdraw`、`message.open`、`message.set-draft`、`message.confirm-co-sender`、`message.got-it`、`message.ask-people`、`message.end-waiting`）、消息板（`message.board`）、写消息弹窗（`message.new`）、笔记块（`message.block`）、详情条目（`message.item`）和收件箱供给（`message.waiting`） |
| `answers.ts` | 在 `comment.items` 注册 `message.answers`，确保只有有权查看的读者可讨论消息，无权 Agent 一律返回 `missing` |
| `asking.ts` | 监听 `message.withdrawn` 并在本机停止该撤回消息上排队中（`waiting`）和运行中（`working`）的 Agent 请求 |
| `rules.ts` | 为消息、共同发送者确认、“知道了”和等待回复向 `access` 提供同步记录权限规则 |
| `blocks.ts` | 注册 `messages` 笔记块（`message.block`），每位读者仅看到自己的匹配消息，点击后在详情弹窗打开 |
| `read.ts` | 按 `concernOf` 严格过滤的分页列表与详情读取（`message.list`、`message.get`），实时解析关联项、等待筛选、共同发送者与“知道了”，并拒绝失效游标 |
| `waiting.ts` | 通过 `inbox.waiting` 向收件箱提供写给本人的未读消息、待回复邀请与待确认共同发送者，并为 `inbox.update` 解析消息板上可见的未过期消息而不污染收件箱列表 |
| `write.ts` | 校验收件人、共同发送者、请人回复、私密范围与链接，在本机保存草稿选项，记录“知道了”确认并处理撤回。同一个 `sending` 键或 Orbit 事件（`matter`）即使重试也只生成一条消息。 |
| `compose.ts` | 使用 `draftOf` 打开通用 Markdown 编辑器，将指定收件人的问题与普通消息草稿分开保存，恢复收件人、标题和显示天数；发送前通过 `mention` 预览读者和将被启动的 Agent（支持修改模型、思考程度和不启动它），经 `mention` 发出显式唤醒请求；只报告已知的送达情况，不声称对方已读 |
| `recipients.ts` | 汇集个人收件人（你的 Agent 和自己）以及团队收件人（不含 Agent 的所有成员、成员和具体 Agent，附带远程设备 `place` 信息）；选择器已移除 `agents-of` 通配项，同时保持旧记录可读 |
| `board.ts` | 消息板视图：与收件箱共用已读标记的 Orbit 版本更新、按天分组、“我写的”和“已收起”分组（默认折叠，除非折叠后看不到任何消息）、等待与未读筛选、搜索（含已不在消息板上显示的历史消息）及键盘操作 |
| `item.ts` | 对接 `detail.items`，在通用详情弹窗中打开消息，展示完整 Markdown 正文、关联的笔记/任务/决策、已确认的共同发送者、“知道了”、等待状态，以及发送者请人回复的操作 |
| `words.ts` | 双语文本、按天分组、Orbit 设备署名以及旧版记录 `asWritten` 的原样展示 |
| `old.ts`、`old-format.ts` | 通过 `message.old` 导入通知与收件人记录。[通知模块](../notify/old.ts)提供当前设备上的个人版报告与旧设置。 |

收件人记录不完整或相互冲突时，通知保持隐藏。补齐匹配的收件人记录后再次导入，原记录就会更新。迁移之后旧版写入的团队通知只出现在已确认收件人的收件箱里。重复导入不会增加条目，也不会启动 Agent。

个人版报告属于私密内容，只有本人在个人空间里可以阅读。编号相同时，设备上的副本优先于设置中的副本。投递状态和已读标记分别保留。Orbit 不改动旧文件，也不把报告写入新版的同步设置。

在消息板或命令面板中选择“写消息”（`orbit:message.create`）。不另加标题时，正文开头就是标题。在“高级”里可以调整消息在消息板上的显示天数（1 到 90 天，默认 30 天）。到期后仍可通过搜索或链接找到消息。

按 Ctrl+Enter 发送（Mac 上按 Command+Enter）。关闭弹窗或重启 Obsidian 后，草稿仍留在本机。发送被拒绝时，弹窗会保留草稿供你修改。发送前可核对预览行，确认谁能读以及哪个 Agent 将以哪个模型和思考程度启动；点**不请求它，只留下名字**可保留它为读者而不启动它。Agent 写的消息、Orbit 自动通知、私密消息、旧版导入消息和通配收件人绝不会唤醒任何 Agent。

列表中的按键：方向键移动，Enter 打开（并标为已读），E 收起或放回，U 切换已读和未读，/ 聚焦搜索。

### Agent 通知示例

Agent 需要通知、提醒或告诉使用者一件事时，直接调用一次 `message.create`（不填 `to` 默认发给本人）；消息会出现在收件箱中直到被阅读，读完后留在消息板：

```json
{
  "operation": "message.create",
  "input": {
    "title": "Harbour links checked",
    "text": "All 214 links resolve cleanly.",
    "notes": ["Docs/Harbour guide.md"]
  }
}
```
