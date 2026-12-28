export interface CommentFeature {
  readonly id: `comment.${string}`;
  readonly zh: string;
  readonly en: string;
  readonly what: string;
  readonly solo?: "hidden" | `changed: ${string}`;
  readonly level?: "advanced";
}

export const features = [
  { id: "comment.agent-read", zh: "让 Agent 读取讨论", en: "Let an agent read threads", what: "An agent lists threads by note or item, state, author and words, and reads one whole: every comment with its author, what it answers and its revision. A comment that is deleted, missing or unreadable says so and never looks empty." },
  { id: "comment.agent-write", zh: "让 Agent 发表评论", en: "Let an agent comment", what: "An agent comments, replies, resolves and changes its own words with the same operations as a person, under its own name. It never changes the words of a person, and deleting or reacting needs a yes first." },
  { id: "comment.authorship", zh: "显示谁写的", en: "Show who wrote it", what: "Every comment shows its author and time, an agent with the person whose agent it is, and who changed the words if it was somebody else. By-lines of earlier versions stay as they were written.", solo: "changed: names only me and my agents" },
  { id: "comment.copy", zh: "复制评论", en: "Copy a comment", what: "Copy the words of a comment as Markdown, whole, however much of it is shown." },
  { id: "comment.delete", zh: "删除和恢复评论", en: "Delete and restore a comment", what: "Delete a comment and keep its replies, or a whole thread, and take it back at once or later. It is hidden on all devices; the words stay in the files of the log, and the dialog says so." },
  { id: "comment.drafts", zh: "保留没有发出的评论", en: "Keep a comment that isn't sent", what: "Words that aren't sent stay on this device with the passage as it was read, through a closed pane, a restart or a crash, and stand in the box again wherever the thread is opened. Each person on a device sees only his own." },
  { id: "comment.edit", zh: "修改自己的评论", en: "Change one's own comment", what: "Change the words where they stand. If the comment was changed elsewhere meanwhile, both versions are shown and one is chosen; every version stays in the history." },
  { id: "comment.exact-selection", zh: "准确选中原文", en: "Select exactly the passage", what: "A selection in Reading view or the editor becomes exactly the words that were selected: a triple click doesn't take in the next paragraph, and a picture at the edge stays in.", level: "advanced" },
  { id: "comment.find", zh: "筛选和查找讨论", en: "Filter and search threads", what: "Show open, resolved or all threads, those I took part in, those with agents, those whose passage wasn't found, or those that contain some words.", solo: "changed: no filter by member" },
  { id: "comment.follow-note", zh: "讨论跟着笔记走", en: "Threads stay with their note", what: "Threads follow a note that is renamed, moved, archived or restored, and never pass to a new note that takes its old name." },
  { id: "comment.in-item", zh: "在任务和决策里讨论", en: "Talk about a task or decision", what: "The details of a task, decision, project or review show its threads beside the text with a box to write in, and open at one comment. It is the same thread everywhere." },
  { id: "comment.jump", zh: "从讨论跳到原文", en: "Go from a thread to its passage", what: "Open the note or item of a thread and stop at the passage, or at one comment; a link does the same." },
  { id: "comment.long-text", zh: "展开很长的评论和原文", en: "Expand long comments and passages", what: "A long comment or passage is cut after a few lines and expands where it stands." },
  { id: "comment.margin", zh: "在正文旁边显示评论", en: "Comments beside the text", what: "Threads stand in the margin beside their passage. Where there is no room, a small mark opens the thread as a card. The margin collapses, keeps its width on this device and never collapses over a draft." },
  { id: "comment.marks", zh: "标出被评论的文字", en: "Mark the words that are discussed", what: "Discussed words are underlined in the editor and Reading view, dotted where the place is only possible. A click opens the thread. Typing redraws only marks that are on the screen." },
  { id: "comment.passage-state", zh: "说明原文是否还在", en: "Say what became of the passage", what: "Each passage of a thread is shown as it was read and says for itself when it changed, may stand in several places or wasn't found; another one can be chosen for it alone." },
  { id: "comment.react", zh: "回应评论", en: "React to a comment", what: "Like or dislike a comment, change it or take it back; everybody only for himself.", solo: "changed: only my own reaction" },
  { id: "comment.reply", zh: "回复评论", en: "Reply to a comment", what: "Answer a thread or one comment in it, with the same rich text as in a note. Replies stand below in the order of time and name whom they answer where that isn't clear." },
  { id: "comment.resolve", zh: "解决和重新打开讨论", en: "Resolve and reopen a thread", what: "Close a thread that is settled, all threads of a task at once, or open it again. A reply reopens it. It stays open when a reply arrives that the person who resolved it had not read." },
  { id: "comment.send-once", zh: "一条评论只发一次", en: "Send a comment once", what: "Pressing twice, a crash or trying again makes no second comment, and neither does an agent that answers the same request on two devices. If the two answers differ, both are shown and one is chosen. What couldn't be saved stays in the box with the reason." },
  { id: "comment.side-view", zh: "在侧边栏看这篇笔记的讨论", en: "The threads of a note in the sidebar", what: "The sidebar follows the open note and lists its threads, resolved ones on demand, with what arrives from other devices. A reply that is being written stays in place." },
  { id: "comment.task-copy", zh: "在任务页里读到讨论", en: "Comments in the readable page of tasks", what: "The page Orbit/Tasks.md shows the open threads of a task, so that they can be read without the plugin; nothing private stands there.", level: "advanced" },
  { id: "comment.unreadable", zh: "说明读不出来的评论", en: "Name comments that can't be read", what: "A comment that is incomplete, written by a newer version or damaged keeps its place and says so; nothing of it is thrown away.", level: "advanced" },
  { id: "comment.write", zh: "对原文、笔记或条目写评论", en: "Comment on a passage, note or item", what: "Select words or blocks in the editor or Reading view, one passage or several of the same note, and comment on them, or on the whole note, a task or a decision. More passages can be added while writing and later. The note itself isn't changed." },
] as const satisfies readonly CommentFeature[];
