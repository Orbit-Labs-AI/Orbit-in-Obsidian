"use strict";

// Orbit Collab 0.0.6: Board's list rows with drag ordering, drag-to-subtask, mention links and discussion states.
module.exports = {
  // Discussions: every topic kind resolves when each of its conversations is resolved.
  "Resolve my comments": "解决我的评论",
  "Resolve your comments; the others' comments stay open until their authors resolve them.": "解决你发起的评论；其他人发起的评论在他们解决之前保持未解决。",
  // Drag a task onto another to make it a subtask.
  "Make subtask": "成为子任务",
  "Make subtask of…": "设为子任务…",
  "Make top-level task": "设为顶层任务",
  "This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.": "这条待办行的父任务由它在笔记中的列表缩进决定。请在笔记中调整缩进，或先把它转为任务。",
  "Only a formal task can hold subtasks.": "只有正式任务才能包含子任务。",
  "A task cannot become a subtask of itself or of one of its own subtasks.": "任务不能成为它自己或它的子任务的子任务。",
  // List rows with drag ordering.
  "Change order": "调整顺序",
  "Move up": "上移",
  "Move down": "下移",
  "Remove": "移除",
  "Unlink document": "取消关联文档",
  "Remove from parent": "移出父任务",
  "Remove prerequisite": "移除前置任务",
  // Linking a mention to an existing task.
  "Unlink mention": "取消关联提及",
  "Linked mentions": "关联提及",
  "Unavailable mention": "不可用的提及",
  "The mention was edited away or its note is gone.": "这条提及已被改掉，或所在笔记已不存在。",
  "Open the linked task": "打开关联的任务",
  "Link to task": "关联到任务",
  "Linked to task": "已关联到任务",
  "Only tasks in member task notes can link mentions.": "只有成员任务笔记中的任务才能关联提及。",
  "This mention changed. Refresh and review it before linking it.": "这条提及已更改。请刷新并查看后再关联。",
  "This mention was converted to a task already.": "这条提及已经转为任务。",
  "This mention is linked to another task already. Unlink it there first.": "这条提及已关联到另一个任务。请先在那里取消关联。",
  "Link up to 100 distinct mentions.": "最多关联 100 条不同的提及。",
  "Provide the mention id and the taskId.": "请提供提及的 id 和 taskId。",
  "Invalid personal task mentions.": "个人任务的关联提及无效。",
  // Orbit Collab 0.0.7: the person in charge resolves a whole discussion.
  "Resolve discussion": "解决讨论",
  "Marked this discussion as resolved.": "已将这段讨论标为已解决。",
  "You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it.": "你负责这一项：可以把整段讨论标为已解决，即使其他人的对话仍未解决。之后有任何新评论都会重新打开。",
};
