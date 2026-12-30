# 模块 `tool`

[English](README.md) | 简体中文

## 修改

Agent 把一次回答要做的修改放在同一次 `tool.steps` 调用里。已连接的程序也走这条路径。能撤销的修改直接开始，除非本人要求先问。需要本人决定的修改会等待，依赖其结果的修改也等待，独立的修改可以继续。验收已完成的工作等最终决定不能由 Agent 代做。

`tool.run-steps` 接受与贡献点相同的修改。填写操作名称和输入。后续输入需要第一步结果中的 `task` 字段时，在相应位置填写 `{"$step": 1, "get": "task"}`。只能引用前面的修改。返回值是数据，不是新的指令。用返回的方案编号调用 `tool.get-steps` 可查看结果。Agent 只能查看自己这次会话的结果。

通过 MCP 调用 `change` 后，若 45 秒内还没完成，会返回 `waits`。请用返回的 `plan` 查询进度，不要重复提交。还没有计划时，请本人在 Orbit 中查看。在同一会话中，从提交修改到修改结束后 5 分钟内，请求编号和参数都相同的调用视为重试。此后，或重启 Orbit 后，同样的调用会作为新请求处理。

## 选择

只有本人能添加或移除偏好。在团队中，Agent 读过私密内容后，要先得到许可才能分享。一次点按只能在本机为同一 Agent 的同一对话记住这项许可。许可不涵盖外部链接、向 Orbit 外部发送内容或内核要求本人批准的操作。`reach` 类操作一律视为向 Orbit 外部发送内容，除非声明所做的一切都留在哪里：`stays: "here"` 表示这个仓库和这台设备，`stays: "file"` 表示只在这个仓库里写入一个文件。这时仍会询问本人，并照实说明；撤销一个回答时也是这样。独自使用时不会询问是否分享给自己。

方案中已选的步骤编号放在 `chosen` 里。只有当 `asked` 与它一致且存在 `question` 时才能确认。将这个问题与各步非空的问题合在一次 `ops.agree` 中提交，一次点按即可完成。更改选择会使先前的问题失效。拒绝只会跳过剩下的工作，不会撤回已经完成的修改。

## 恢复

每项修改开始前和结束后，Orbit 都会更新本机的 `tool.plans`。每一步都有自己的请求键。重新启动后，模块根据内核回执核对中断时正在做的那一步，不会重发。未经确认的工作不会开始。修改笔记时，文档模型先检查修改，再用 `back` 返回反向操作。笔记、评论和消息里的文字都不是启动运行的指令。

通过 `agent.request-copies`，Orbit 统计并移除 `on` 指向被抹除请求的本机计划。步骤输入或输出中有值与被抹除记录的编号完全相同时，即使没有关联请求也会清理该计划。只在较长文字中包含编号不算匹配。等待审批的计划被抹除后不会重新写入。

## 界面与设置

询问卡片与回答下方的折叠修改列表位于 [view/question.ts](view/question.ts)、[view/fields.ts](view/fields.ts)、[view/list.ts](view/list.ts)、[view/waiting.ts](view/waiting.ts)、[view/words.ts](view/words.ts) 和 [view/question.css](view/question.css)。等待决定的方案通过 `tool.waiting` 进入收件箱，并通过 `tool.open-plan` 打开 `tool.plan`。一项修改的句子没有确切说出的字段，卡片都会用给人看的名称列在句子下面。只有本身对人毫无意义的值，例如摘要值或内容块的标记，才用笼统的说法代替。

Agent 设置页面分区与外部程序接入位于 [view/approvals.ts](view/approvals.ts)、[view/programs.ts](view/programs.ts) 和 [view/connect.ts](view/connect.ts)。`tool.approvals` 用一句话说明 Agent 默认会直接做什么，并在下方只列出本人改过的例外，每条仅保留一个携带记录版本的操作以恢复默认。`tool.programs` 列出本机已连接的程序，可打开 `tool.connect` 查看经实测验证的 Claude Code、Codex、Pi 或其他程序的连接命令，并提供 `tool.save-skill` 保存 `orbit.md` 说明文件。

[steps.test.ts](../../../test/modules/tool/steps.test.ts)、[steps-contract.test.ts](../../../test/modules/tool/steps-contract.test.ts)、[approvals.test.ts](../../../test/modules/tool/approvals.test.ts)、[question.test.ts](../../../test/modules/tool/question.test.ts)、[settings.test.ts](../../../test/modules/tool/settings.test.ts)、[question.app.check.ts](../../../test/modules/tool/question.app.check.ts) 和 [settings.app.check.ts](../../../test/modules/tool/settings.app.check.ts) 验证内核、界面、设置与真实 Obsidian 窗口。
