import type { ModuleTourDef } from "../../../contracts/system-guide.ts";

export const moduleTours: readonly ModuleTourDef[] = [
  {
    module: "board", badge: { zh: "看板与视图", en: "Board and views" }, viewIds: ["board.main"], guidePage: "board",
    steps: [
      {
        id: "board.layout", title: { zh: "换一种布局", en: "Switch the layout" },
        buttonHint: { zh: "在标题下的一排里按“今天”“列表”“表格”或“分列”", en: "Press Today, List, Table or Columns in the row under the title" }, featureIntro: { zh: "看板把任务按你选的方式排出来，布局可以随时换。", en: "The board lays tasks out the way you choose, and the layout can change at any time." }, body: { zh: "四种布局显示的是同一批任务，只换排列方式：今天只留下现在能动手的，列表和表格看全部，分列按状态或负责人排开。", en: "The four layouts show the same tasks in different shapes: Today keeps what you can start now, List and Table show everything, Columns spreads tasks by state or owner." },
        selectors: [".orbit-page-views .orbit-segmented", ".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"今天\"])", ".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"Today\"])", ".orbit-page-second"],
        fallbackAnchor: ".orbit-page .orbit-page-top", guidePage: "board", soloBody: { zh: "四种布局显示的是同一批任务，只换排列方式：今天只留下现在能动手的，列表和表格看全部，分列按状态或项目排开。", en: "The four layouts show the same tasks in different shapes: Today keeps what you can start now, List and Table show everything, Columns spreads tasks by status or project." },
      },
      {
        id: "board.search-filter", title: { zh: "搜索与筛选", en: "Search and filter" },
        buttonHint: { zh: "在搜索框里输入，或按“筛选”", en: "Type in the search box, or press Filter" }, featureIntro: { zh: "搜索和筛选只改变你看到的内容，不改动任务。", en: "Search and filter change what you see, never the tasks themselves." }, body: { zh: "搜索框按标题、标签和项目里的文字找任务；筛选按状态、负责人、日期等条件缩小范围，右上角的数字显示符合条件的任务有多少。", en: "The search box looks for words in titles, tags and projects; Filter narrows by state, owner, date and more, and the numbers at the right show how many tasks fit." },
        selectors: [".orbit-page-tool[data-tool=\"board.filter\"] > button.orbit-unfolding-action", ".orbit-page-find input.orbit-plain-field-input", ".orbit-page-counts .orbit-filter-chip"], label: { zh: "筛选", en: "Filter" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-page .orbit-page-actions", guidePage: "board", soloBody: { zh: "搜索框按标题、标签和项目里的文字找任务；筛选按状态、项目和日期等条件缩小范围，右上角的数字显示符合条件的任务有多少。", en: "The search box looks for words in titles, tags and projects; Filter narrows by status, project, date and more, and the numbers at the right show how many tasks fit." },
      },
      {
        id: "board.arrange", title: { zh: "显示、分组与排序", en: "Display, group and sort" },
        buttonHint: { zh: "按“显示”", en: "Press Display" }, featureIntro: { zh: "显示设置决定任务以什么样子出现，改了以后一直保留。", en: "Display settings decide how tasks appear and stay as you leave them." }, body: { zh: "在这里选择按哪个字段分组、按什么排序、显示哪些字段，以及是否显示已完成、已取消和已归档的任务。表格布局里拖动列的边缘可以改列宽。", en: "Here you choose the field to group by, the order, the fields shown, and whether finished, canceled and archived tasks appear. In the table layout, drag a column edge to change its width." },
        selectors: [".orbit-page-tool[data-tool=\"board.arrange\"] > button.orbit-unfolding-action", ".orbit-popover .orbit-property-list", ".orbit-table [data-column] .orbit-table-edge"], label: { zh: "显示", en: "Display" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-page .orbit-page-actions", guidePage: "board",
      },
      {
        id: "board.new-task", title: { zh: "新建任务", en: "New task" },
        buttonHint: { zh: "按右上角的“新建任务”", en: "Press New task at the top right" }, featureIntro: { zh: "任务从看板开始，写下标题就成立。", en: "Tasks start on the board, and a title is all it takes." }, body: { zh: "只需要写一个标题，日期、负责人和项目都可以以后再补。用键盘也能新建。", en: "A title is enough; date, owner and project can be added later. Pressing n on the keyboard does the same." },
        selectors: [".orbit-page-actions > button.orbit-button", ".orbit-board-first .orbit-plain-field-input"], label: { zh: "新建任务", en: "New task" }, labelSelector: ".orbit-button-words",
        fallbackAnchor: ".orbit-page .orbit-page-actions", guidePage: "tasks", soloBody: { zh: "只需要写一个标题，日期和项目都可以以后再补。用键盘也能新建。", en: "A title is enough; date and project can be added later. Pressing n on the keyboard does the same." },
      },
      {
        id: "board.saved-views", title: { zh: "保存常用的视图", en: "Keep the views you use" },
        buttonHint: { zh: "按标题，在菜单里选“存入这个视图”或“另存为…”", en: "Press the title, then choose Keep in this view or Save as…" }, featureIntro: { zh: "视图省去每次重新设置的麻烦。", en: "A view saves you from setting the same things again." }, body: { zh: "把当前的布局、筛选和排序存成一个视图，以后从标题菜单直接回到它。团队空间里可以勾选“让团队都看到”。", en: "Keep the current layout, filters and order as a view and return to it from the title menu. In a team workspace you can tick Show it to everybody in the team." },
        selectors: [".orbit-page-title button", ".orbit-menu-line[data-line=\"board.view.save\"]", ".orbit-page-news .orbit-alert-bar"],
        fallbackAnchor: ".orbit-page .orbit-page-bar", guidePage: "board", soloBody: { zh: "个人空间里视图只保存在这台设备上。", en: "In a personal workspace a view stays on this device." },
      },
    ],
  },
  {
    module: "detail", badge: { zh: "任务详情", en: "Task details" }, viewIds: [], places: [{ kind: "dialog", id: "detail.open" }], guidePage: "tasks",
    steps: [
      {
        id: "detail.title-state", title: { zh: "标题、状态与优先级", en: "Title, state and priority" },
        buttonHint: { zh: "点标题或“状态”一行直接改", en: "Press the title or the State row to change it" }, featureIntro: { zh: "详情弹窗是任务的全部内容所在的地方。", en: "The details dialog is where everything about a task lives." }, body: { zh: "点一下标题就能改写；状态和优先级从下拉里选，改完立即保存。右上角可以切换“固定在侧边”，把详情留在笔记旁边。", en: "Press the title to rewrite it; pick state and priority from the list, and the change is saved at once. Hold at the side keeps the details beside your note." },
        selectors: [".orbit-dialog .orbit-editable-word", ".orbit-dialog .orbit-plain-field-input", ".orbit-dialog .orbit-property-list", ".orbit-dialog .orbit-segmented"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "tasks",
      },
      {
        id: "detail.due-repeat", title: { zh: "截止日期与重复", en: "Due date and repeat" },
        buttonHint: { zh: "点日期一行，选一天；需要时再打开“重复”", en: "Press the date row and pick a day; open Repeat when you need it" }, featureIntro: { zh: "日期决定任务何时出现在“今天”和日历里。", en: "The date decides when the task shows up in Today and in the calendar." }, body: { zh: "日期可以直接写“明天”“下周五”这样的说法，也可以从日历里选。重复让任务按天、按周或按月再次出现。", en: "You can type a date in plain words such as tomorrow or next Friday, or pick it in the calendar. Repeat brings the task back daily, weekly or monthly." },
        selectors: [".orbit-dialog .orbit-date-field-trigger", ".orbit-date-field-slip", ".orbit-date-field-slip-cal"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "tasks",
      },
      {
        id: "detail.subtasks-relations", title: { zh: "子任务与前后关系", en: "Subtasks and relations" },
        buttonHint: { zh: "在“子任务”或“前置”一行按“添加”", en: "Press Add in the Subtask or Prerequisite row" }, featureIntro: { zh: "关系说明谁先做、谁等谁。", en: "Relations say what comes first and what waits." }, body: { zh: "把一项任务设为另一项的子任务或前置，依赖图和“今天”会据此排出先后。相关只是提醒，不影响顺序。", en: "Make one task the subtask or prerequisite of another, and the dependency graph and Today order the work accordingly. Related only reminds you and changes no order." },
        selectors: [".orbit-dialog .orbit-step-rows", ".orbit-dialog .orbit-property-list-line", ".orbit-dialog .orbit-item-link"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "plan",
      },
      {
        id: "detail.notes-links", title: { zh: "关联笔记与链接", en: "Linked notes and links" },
        buttonHint: { zh: "点一条笔记的链接，或按“复制链接”", en: "Press a note link, or press Copy link" }, featureIntro: { zh: "任务和笔记互相指得到，来源随时查得到。", en: "Tasks and notes point at each other, so the source is always one press away." }, body: { zh: "任务可以挂上笔记，点链接就回到原文；从任务菜单里可以复制链接，贴到别处还能打开同一项。", en: "A task can carry notes, and a link takes you back to the source; Copy link gives you an address that opens the same item elsewhere." },
        selectors: [".orbit-dialog .orbit-item-link", ".orbit-menu-line[data-line=\"detail.copy-link-menu\"]", ".orbit-dialog .orbit-notes"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "tasks",
      },
      {
        id: "detail.complete-archive", title: { zh: "完成与归档", en: "Finish and archive" },
        buttonHint: { zh: "在“可以做的事”里选“完成”或“归档”", en: "Choose Finish or Archive under What can be done" }, featureIntro: { zh: "任务的结局只有人点下才算数。", en: "A task's outcome counts only when a person presses it." }, body: { zh: "完成的任务按设置收起，需要时在“显示”里重新显示；归档把任务移出日常视野，记录仍然保留。", en: "Finished tasks fold away per your display settings and can be shown again; archiving takes a task out of daily view and keeps its record." },
        selectors: [".orbit-dialog .orbit-toolbar", ".orbit-dialog .orbit-action-row", ".orbit-dialog .orbit-unfolding-action"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-foot", guidePage: "tasks",
      },
    ],
  },
  {
    module: "graph", badge: { zh: "任务因果依赖图", en: "Dependency graph" }, viewIds: [], places: [{ kind: "layout", id: "graph", within: "board.main" }], guidePage: "plan",
    steps: [
      {
        id: "graph.open", title: { zh: "打开依赖图", en: "Open the dependency graph" },
        buttonHint: { zh: "在看板的布局一排里选“依赖图”", en: "Choose Dependency graph in the layout row of the board" }, featureIntro: { zh: "依赖图回答“先做什么，最后能完成什么”。", en: "The graph answers what comes first and what can be finished last." }, body: { zh: "依赖图是看板的一种布局：它把任务排成通向一个终点的路，从起点到终点一眼看清先后。", en: "The dependency graph is a layout of the board: it arranges tasks into the way to one goal, so the order from start to end is visible at a glance." },
        selectors: [".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"依赖图\"])", ".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"Dependency graph\"])", ".orbit-page-views .orbit-segmented", ".orbit-dependency-graph"],
        fallbackAnchor: ".orbit-page .orbit-page-body", guidePage: "plan",
      },
      {
        id: "graph.inspect", title: { zh: "查看一个节点", en: "Inspect one node" },
        buttonHint: { zh: "点图上的一个任务", en: "Press a task on the graph" }, featureIntro: { zh: "每个节点都写明自己为什么排在现在的位置。", en: "Every node says why it stands where it stands." }, body: { zh: "点一个任务会显示它的说明：现在能不能开始、在等谁、属于哪个父任务，以及它决定终点的时间。", en: "Pressing a task shows what it explains: whether it can start now, what it waits for, which parent it belongs to, and whether it decides when the goal finishes." },
        selectors: [".orbit-dependency-graph-item", ".orbit-dependency-graph-explains"],
        fallbackAnchor: ".orbit-dependency-graph", guidePage: "plan",
      },
      {
        id: "graph.link", title: { zh: "建立前置或子任务", en: "Link a prerequisite or subtask" },
        buttonHint: { zh: "在任务详情里按“前置”或“子任务”一行的“添加”", en: "Press Add in the Prerequisite or Subtask row of the task details" }, featureIntro: { zh: "关系从任务详情里建立，图只是把它画出来。", en: "Relations are made in the task details; the graph only draws them." }, body: { zh: "选另一项任务作为前置或子任务，图上立刻多出一条线。出现循环时图会说明哪几项在互相等待。", en: "Pick another task as prerequisite or subtask and a line appears at once. When tasks wait on each other, the graph names the loop." },
        selectors: [".orbit-dialog .orbit-property-list-line", ".orbit-picker-list", ".orbit-dependency-graph-lines"],
        fallbackAnchor: ".orbit-dependency-graph", guidePage: "plan",
      },
      {
        id: "graph.free-plane", title: { zh: "自由摆放与缩放", en: "Free arrangement and zoom" },
        buttonHint: { zh: "切到“自由摆放”，拖动卡片，用右下角的缩放", en: "Switch to Free arrangement, drag cards and use the zoom at the corner" }, featureIntro: { zh: "自由摆放适合边讨论边调整位置。", en: "Free arrangement suits talking through a layout together." }, body: { zh: "自由摆放让你在平面上拖动任务卡片，位置可以共享；缩放从 25% 到 200%，也可以一键让所有卡片回到画面内。", en: "Free arrangement lets you drag task cards on a plane and share their places; zoom runs from 25% to 200%, and one press fits all cards into view." },
        selectors: [".orbit-plane", ".orbit-plane-card", ".orbit-plane-zoom", ".orbit-plane-tools"],
        fallbackAnchor: ".orbit-page .orbit-page-body", guidePage: "plan", soloBody: { zh: "自由摆放让你在平面上拖动任务卡片并记住位置；缩放从 25% 到 200%，也可以一键让所有卡片回到画面内。", en: "Free arrangement lets you drag task cards on a plane and keep their places; zoom runs from 25% to 200%, and one press fits all cards into view." },
      },
    ],
  },
  {
    module: "comment", badge: { zh: "段落评论与锚点", en: "Comments and anchors" }, viewIds: ["comment.side"], guidePage: "comment",
    steps: [
      {
        id: "comment.anchor", title: { zh: "选中文字就能评论", en: "Select words to comment" },
        buttonHint: { zh: "在笔记里选中一段文字，然后选“评论”", en: "Select a passage in a note, then choose Comment" }, featureIntro: { zh: "评论说明某一段为什么这样写，而不改动笔记。", en: "A comment explains a passage without changing the note." }, body: { zh: "选中的文字会被标成一段锚点，评论挂在这一段上；原文被改动或移动时，评论跟着走。", en: "The selected words become the anchor, and the comment hangs on that passage; when the text is edited or moved, the comment follows." },
        selectors: [".orbit-note-mark", ".orbit-note-mark-badge", ".orbit-margin-card"],
        fallbackAnchor: ".orbit-margin", guidePage: "comment",
      },
      {
        id: "comment.write-mention", title: { zh: "写评论与 @ 提到别人", en: "Write and mention with @" },
        buttonHint: { zh: "在评论框里写文字，输入 @ 选择要提到的人", en: "Write in the comment box and type @ to pick somebody" }, featureIntro: { zh: "讨论留在原文旁边，谁说的、什么时候说的都留得住。", en: "The discussion stays beside the text, with who said what and when." }, body: { zh: "评论可以回复、补充原文，也可以转成任务。输入 @ 会列出可以提到的人或 Agent，被提到的人会在收件箱里看到。", en: "A comment can be answered, given another passage, or turned into a task. Typing @ lists the people and agents you can mention, and the person mentioned sees it in the inbox." },
        selectors: [".orbit-thread-composer", ".orbit-thread-writing", ".orbit-picker-mention", ".orbit-thread-entry"],
        fallbackAnchor: ".orbit-thread", guidePage: "comment", soloTitle: { zh: "写评论与 @ Agent", en: "Write and mention an agent with @" }, soloButtonHint: { zh: "在评论框里写文字，输入 @ 选择你的 Agent", en: "Write in the comment box and type @ to pick one of your agents" }, soloBody: { zh: "评论可以回复、补充原文，也可以转成任务。个人空间里输入 @ 只列出你自己的 Agent。", en: "A comment can be answered, given another passage, or turned into a task. In a personal workspace @ lists only your own agents." },
      },
      {
        id: "comment.margin-side", title: { zh: "页边与侧边栏", en: "Margin and sidebar" },
        buttonHint: { zh: "按页边顶部的“更多”，或打开侧边栏的“评论”", en: "Press More at the top of the margin, or open Comments in the sidebar" }, featureIntro: { zh: "同一批评论有两种看法，按需要切换。", en: "The same threads have two views; pick the one you need." }, body: { zh: "页边把评论贴在正文右侧，适合边读边看；侧边栏列出当前笔记或全部讨论，适合一次处理很多条。", en: "The margin keeps comments beside the text for reading; the sidebar lists the threads of this note or of everything, for working through many at once." },
        selectors: [".orbit-margin-head .orbit-unfolding-action", ".orbit-page-more > button.orbit-unfolding-action", ".orbit-margin-head"], label: { zh: "更多", en: "More" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view", guidePage: "comment",
      },
      {
        id: "comment.resolve", title: { zh: "解决讨论", en: "Resolve a thread" },
        buttonHint: { zh: "按讨论右上角的“解决”", en: "Press Resolve at the top right of the thread" }, featureIntro: { zh: "解决只改变讨论的状态，不改笔记。", en: "Resolving changes the state of the discussion, never the note." }, body: { zh: "解决后讨论收进“已解决”，笔记正文保持原样；有人回复时它会重新打开。想看回已解决的讨论，可以在页边菜单里选“也显示已解决的”。", en: "A resolved thread folds into the resolved ones and the note text stays as it is; a new reply reopens it. To see resolved threads again, choose Show resolved threads too in the margin menu." },
        selectors: [".orbit-thread .orbit-action-row .orbit-unfolding-action", ".orbit-thread-resolved", ".orbit-menu-line[data-line=\"resolved\"]"], label: { zh: "解决", en: "Resolve" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-thread", guidePage: "comment",
      },
    ],
  },
  {
    module: "review", badge: { zh: "笔记审阅与定稿", en: "Note review and sign-off" }, viewIds: [], places: [{ kind: "dialog", id: "review.open-list" }], guidePage: "review",
    steps: [
      {
        id: "review.status", title: { zh: "看审阅状态", en: "See the review state" },
        buttonHint: { zh: "打开笔记，在详情里看“审阅”一部分", en: "Open the note and read the Review part of its details" }, featureIntro: { zh: "审阅记录谁在什么时候同意了什么版本。", en: "A review records who agreed to which version, and when." }, body: { zh: "审阅状态写在笔记的详情里：等待谁处理、进行到第几轮、上次是谁给的结论。列表里能看到所有等你审阅的笔记。", en: "The review state stands in the note's details: who it waits for, which round it is in, and who last gave a verdict. The list shows every note waiting for you." },
        selectors: [".orbit-dialog .orbit-state-mark", ".orbit-dialog .orbit-list [data-id]", ".orbit-page-title"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "review", soloBody: { zh: "个人空间里没有别人审阅，状态显示为“等待你核对”。", en: "In a personal workspace nobody else reviews, and the state reads Waiting for your check." },
      },
      {
        id: "review.what-changed", title: { zh: "看改了什么", en: "See what changed" },
        buttonHint: { zh: "在审阅里按“改了什么”一行", en: "Press the row that shows what changed" }, featureIntro: { zh: "定稿之前先看清楚差异。", en: "Before you sign off, you see the difference." }, body: { zh: "改动对照把现在的版本和你上次审阅的版本并排放在一起，删掉的和新增的分别标出，属性变化单独列出。", en: "The comparison puts the version now beside the version you last reviewed, marks what was removed and what was added, and lists property changes on their own." },
        selectors: [".orbit-diff", ".orbit-diff-head", ".orbit-diff-line", ".orbit-property-list"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "agent-notes",
      },
      {
        id: "review.approve", title: { zh: "通过", en: "Approve" },
        buttonHint: { zh: "按“通过”", en: "Press Approve" }, featureIntro: { zh: "通过是人的决定，Agent 不能代替。", en: "Approval is a person's decision, and an agent cannot make it." }, body: { zh: "通过只针对当前版本；之后笔记再改，这一版就不再算通过，需要重新审阅。", en: "Approval applies to the version you see; if the note changes afterwards, that approval no longer counts and the note is reviewed again." },
        selectors: [".orbit-dialog .orbit-toolbar .orbit-unfolding-action", ".orbit-dialog .orbit-action-row .orbit-button"], label: { zh: "通过", en: "Approve" }, labelSelector: ".orbit-unfolding-action-words, .orbit-button-words",
        fallbackAnchor: ".orbit-dialog .orbit-dialog-foot", guidePage: "review",
      },
      {
        id: "review.send-back", title: { zh: "要求修改", en: "Request changes" },
        buttonHint: { zh: "按“要求修改”，并写下原因", en: "Press Request changes and write the reason" }, featureIntro: { zh: "退回带理由，改动有据可查。", en: "Sending back carries a reason, so the change can be traced." }, body: { zh: "要求修改会把笔记退回给写的人，原因会留在审阅记录里；对方改完后可以标为已修改，再次请你审阅。", en: "Requesting changes hands the note back with your reason in the record; once revised, it comes to you again." },
        selectors: [".orbit-dialog .orbit-toolbar .orbit-unfolding-action", ".orbit-thread-composer"], label: { zh: "要求修改", en: "Request changes" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-dialog .orbit-dialog-foot", guidePage: "review", soloBody: { zh: "要求修改会把原因记在审阅记录里，方便你或你的 Agent 按意见修订，修改后再重新核对。", en: "Requesting changes records your reason in the review so you or your agent can revise the note and check it again." },
      },
      {
        id: "review.ask", title: { zh: "请人审阅", en: "Ask for a review" },
        buttonHint: { zh: "按“请人审阅”，选审阅人", en: "Press Ask for a review and pick the reviewers" }, featureIntro: { zh: "审阅从一句请求开始。", en: "A review starts with one request." }, body: { zh: "选择审阅人后可以设定通过规则：一人通过即可，或者要求每个人都通过。审阅人会收到提醒。", en: "After picking reviewers you set the rule: one approval is enough, or everybody has to approve. The reviewers get a notice." },
        selectors: [".orbit-dialog .orbit-picker", ".orbit-dialog .orbit-segmented", ".orbit-dialog .orbit-dialog-foot .orbit-button"],
        fallbackAnchor: ".orbit-dialog", guidePage: "review", teamOnly: true,
      },
    ],
  },
  {
    module: "decision", badge: { zh: "决策与投票", en: "Decisions and votes" }, soloBadge: { zh: "决策", en: "Decisions" }, viewIds: ["decision.list"], guidePage: "decide",
    steps: [
      {
        id: "decision.create", title: { zh: "写下问题与选项", en: "Write the question and its options" },
        buttonHint: { zh: "按“记录问题”，再逐个写下选项", en: "Press Record a question, then write the options" }, featureIntro: { zh: "决策把问题和选项留在一处，以后查得到。", en: "A decision keeps the question and its options in one place for later." }, body: { zh: "一个决策先有问题和几个选项，每个选项可以带一句说明。写好以后先存成草稿，确认无误再开始。", en: "A decision starts with a question and a few options, each with a short note. It stays a draft until you start it." },
        selectors: [".orbit-page-actions > button.orbit-button", ".orbit-dialog .orbit-plain-field-input", ".orbit-dialog .orbit-step-rows"],
        fallbackAnchor: ".orbit-view .orbit-page", guidePage: "decide",
      },
      {
        id: "decision.rationale", title: { zh: "写下理由", en: "Write the reason" },
        buttonHint: { zh: "在决策里按“补充理由”", en: "Press Add the reason in the decision" }, featureIntro: { zh: "理由让决定经得起回看。", en: "The reason is what makes a decision readable later." }, body: { zh: "理由说明为什么选了这条路；结论和理由会一起留在记录里，半年后回看仍然知道当初怎么想。", en: "The reason says why this way was taken; the outcome and the reason stay together, so you can still tell later what you thought." },
        selectors: [".orbit-dialog .orbit-toolbar .orbit-unfolding-action", ".orbit-dialog .orbit-plain-field-input"], label: { zh: "补充理由", en: "Add the reason" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "decide",
      },
      {
        id: "decision.vote", title: { zh: "投票", en: "Vote" },
        buttonHint: { zh: "在选项旁按“投票”；需要时按“开始投票”", en: "Press Vote beside an option; press Start the vote when it is ready" }, featureIntro: { zh: "团队空间里用投票得出结论。", en: "In a team workspace a vote settles the question." }, body: { zh: "发起人开始投票后，每个人选一个选项，票数实时显示；投错可以撤回重投。平票时由事先指定的拍板人决定。", en: "Once the owner starts the vote, everybody picks one option and the count shows as it goes; a vote can be withdrawn and cast again. On a tie the named tie-breaker decides." },
        selectors: [".orbit-dialog .orbit-toolbar .orbit-unfolding-action", ".orbit-dialog .orbit-answers", ".orbit-dialog .orbit-list [data-id]"], label: { zh: "投票", en: "Vote" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "vote", teamOnly: true,
      },
      {
        id: "decision.conclude", title: { zh: "作出决定", en: "Decide" },
        buttonHint: { zh: "按“结束投票”或“作出决定”", en: "Press End the vote or Decide" }, featureIntro: { zh: "结论、理由和过程都留在同一个记录里。", en: "Outcome, reasons and process stay in one record." }, body: { zh: "结论写下后，决策进入“已决定”，可以继续落实结果；以后情况变了还能重新决定，旧结论留在历史里。", en: "Once the outcome is written the decision is settled and can be carried out; if things change later it can be decided again, and the earlier outcome stays in the history." },
        selectors: [".orbit-dialog .orbit-toolbar .orbit-unfolding-action", ".orbit-view .orbit-list [data-id]", ".orbit-page-title button"], label: { zh: "作出决定", en: "Decide" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view .orbit-page", guidePage: "decide", soloButtonHint: { zh: "按“作出决定”", en: "Press Decide" },
      },
    ],
  },
  {
    module: "calendar", badge: { zh: "日历与提醒", en: "Calendar and reminders" }, viewIds: ["calendar.main"], guidePage: "calendar",
    steps: [
      {
        id: "calendar.views", title: { zh: "月视图与周视图", en: "Month and week" },
        buttonHint: { zh: "在日程上方的切换里选“月”或“周”", en: "Choose Month or Week in the switch above the schedule" }, featureIntro: { zh: "日历把带日期的任务和笔记放在时间轴上。", en: "The calendar puts dated tasks and notes on a timeline." }, body: { zh: "月视图适合看整月的分布，周视图适合排这一周的安排；左右箭头翻到上一个月或下一周，按今天回到当天。", en: "Month shows how a whole month is spread, Week is for arranging the days ahead; the arrows move back and forth, and Today returns to the current day." },
        selectors: [".orbit-schedule-nav", ".orbit-schedule", ".orbit-schedule-grid"],
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "calendar",
      },
      {
        id: "calendar.due-items", title: { zh: "到期的事项", en: "What is due" },
        buttonHint: { zh: "点日历上的一项", en: "Press an item on the calendar" }, featureIntro: { zh: "日历上的每一项都来自任务或笔记里的日期。", en: "Every item on the calendar comes from a date in a task or a note." }, body: { zh: "每一项显示它的日期和状态，点开就是详情；空白的那天点一下就能新建任务，日期自动填好。", en: "Each item shows its date and state, and a press opens its details; pressing an empty day makes a new task with that date filled in." },
        selectors: [".orbit-schedule-chip", ".orbit-schedule-cell", ".orbit-page-actions > button.orbit-button"], label: { zh: "新建任务", en: "New task" }, labelSelector: ".orbit-button-words",
        fallbackAnchor: ".orbit-schedule", guidePage: "calendar",
      },
      {
        id: "calendar.reschedule", title: { zh: "改期", en: "Move it to another day" },
        buttonHint: { zh: "把一项拖到另一天", en: "Drag an item to another day" }, featureIntro: { zh: "改期只动日期，不动任务的其他内容。", en: "Moving an item changes its date and nothing else." }, body: { zh: "拖动一项到别的日期，任务里的日期随之更新；不能改的项会说明原因。也可以在详情里直接改日期。", en: "Dragging an item to another day updates the date in the task; an item that cannot move says why. You can also change the date in the details." },
        selectors: [".orbit-schedule-chip", ".orbit-schedule-cell", ".orbit-dialog .orbit-date-field-trigger"],
        fallbackAnchor: ".orbit-schedule", guidePage: "calendar",
      },
      {
        id: "calendar.reminders", title: { zh: "到期提醒", en: "Reminders" },
        buttonHint: { zh: "按状态栏里的铃铛，或打开“我的提醒”", en: "Press the bell in the status bar, or open My reminders" }, featureIntro: { zh: "提醒只提示你，不替你做任何事。", en: "A reminder only tells you; it does nothing on your behalf." }, body: { zh: "快到期的任务会在提醒里列出，读过的会标成已读；是否提醒、提醒多少条，可以在设置里调整。", en: "Tasks that are due soon appear in the reminders, and read ones are marked; whether to remind and how many to show is set in Settings." },
        selectors: [".orbit-status-bar .orbit-unfolding-action", ".orbit-dialog .orbit-list [data-id]", ".orbit-settings-row"],
        fallbackAnchor: ".orbit-status-bar", guidePage: "notices",
      },
    ],
  },
  {
    module: "export", badge: { zh: "多格式导出", en: "Export to PDF, Word and Markdown" }, viewIds: [], places: [{ kind: "dialog", id: "export.open" }], guidePage: "export",
    steps: [
      {
        id: "export.format", title: { zh: "选择格式", en: "Choose the format" },
        buttonHint: { zh: "在弹窗顶部选“PDF”“Word”或“Markdown”", en: "Choose PDF, Word or Markdown at the top of the dialog" }, featureIntro: { zh: "导出把笔记变成别人能直接打开的文件。", en: "Export turns a note into a file others can open directly." }, body: { zh: "三种格式用同一篇笔记：PDF 适合发给别人，Word 方便继续编辑，Markdown 保留原有的写法。", en: "The three formats come from the same note: PDF suits sending to others, Word suits further editing, Markdown keeps the original writing." },
        selectors: [".orbit-dialog .orbit-segmented", ".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"PDF\"])", ".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"Word\"])", ".orbit-segmented-option:has(.orbit-segmented-name[data-words=\"Markdown\"])"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-head", guidePage: "export",
      },
      {
        id: "export.preview", title: { zh: "先看预览", en: "Look at the preview" },
        buttonHint: { zh: "在“预览”和“选项”之间切换", en: "Switch between Preview and Options" }, featureIntro: { zh: "导出之前先看到结果。", en: "You see the result before anything is written." }, body: { zh: "预览显示导出后的样子，纸张大小、页边距和缩放都可以在选项里调；预览只显示开头，导出的文件包含全部内容。", en: "The preview shows what the file will look like, and paper size, margins and scale are set under Options; the preview stops early, the file holds everything." },
        selectors: [".orbit-export-look", ".orbit-export-page", ".orbit-dialog .orbit-segmented"],
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "export",
      },
      {
        id: "export.links", title: { zh: "链接的隐私", en: "Link privacy" },
        buttonHint: { zh: "在“链接和保存”里，把“指向其他笔记的链接”设为“仅保留文字”", en: "Under Links and saving, set Links to other notes to Text only" }, featureIntro: { zh: "导出前决定链接里留下多少信息。", en: "Before exporting you decide how much a link gives away." }, body: { zh: "默认的链接带着仓库名称和笔记路径，发给外面的人可能泄露结构；改成仅保留文字，链接就只剩标题，文件里不留下路径。", en: "Links carry the name of the vault and the paths of notes by default, which may tell outsiders too much; Text only keeps the title and leaves no path in the file." },
        selectors: [".orbit-dialog .orbit-segmented", ".orbit-export-link-previews", ".orbit-dialog .orbit-property-list"], label: { zh: "仅保留文字", en: "Text only" }, labelSelector: ".orbit-segmented-name",
        fallbackAnchor: ".orbit-dialog .orbit-dialog-body", guidePage: "publish",
      },
      {
        id: "export.save", title: { zh: "导出", en: "Export" },
        buttonHint: { zh: "按弹窗下方的“导出”", en: "Press Export at the bottom of the dialog" }, featureIntro: { zh: "导出只在按下按钮时写文件。", en: "Nothing is written until you press the button." }, body: { zh: "文件保存到你选的位置；勾选“保存后打开”可以在保存完成后直接用系统默认应用打开。Markdown 也可以直接复制到剪贴板。", en: "The file goes where you choose; Open when saved opens it with the default application once it is written. Markdown can also be copied to the clipboard." },
        selectors: [".orbit-dialog .orbit-dialog-foot button.orbit-button", ".orbit-dialog .orbit-action-row button.orbit-button"], label: { zh: "导出", en: "Export" }, labelSelector: ".orbit-button-words",
        fallbackAnchor: ".orbit-dialog .orbit-dialog-foot", guidePage: "export",
      },
    ],
  },
  {
    module: "alphaino", badge: { zh: "内置 Agent AlphainO", en: "AlphainO, the built-in agent" }, viewIds: ["alphaino.chat"], guidePage: "chat",
    steps: [
      {
        id: "alphaino.ask", title: { zh: "提问", en: "Ask" },
        buttonHint: { zh: "在输入框里写问题，按回车发送", en: "Write your question in the box and press Enter" }, featureIntro: { zh: "AlphainO 是内置的 Agent，在侧边栏里对话。", en: "AlphainO is the built-in agent, and you talk to it in the side column." }, body: { zh: "输入框里可以直接问任何事；按回车发送，也可以改成回车换行。团队空间里会先说明谁能读到这次问答。", en: "Ask anything in the box; Enter sends, and you can change it to make a new line instead. In a team workspace it says first who can read the exchange." },
        selectors: [".orbit-view .orbit-plain-field-input", ".orbit-view .orbit-page-title", ".orbit-alert-bar"],
        fallbackAnchor: ".orbit-view", guidePage: "chat", soloBody: { zh: "输入框里可以直接问任何事；按回车发送，也可以在设置里改成回车换行。", en: "Ask anything in the box; Enter sends, and you can change it in Settings to make a new line instead." },
      },
      {
        id: "alphaino.context", title: { zh: "用 @ 指明要读的内容", en: "Name what it should read with @" },
        buttonHint: { zh: "在输入框里输入 @，或按“添加文件”", en: "Type @ in the box, or press Attach" }, featureIntro: { zh: "带上什么由你决定，模型只读你给的内容。", en: "You decide what goes along; the model reads only what you give it." }, body: { zh: "输入 @ 会列出笔记、段落和任务，选中的内容会随问题一起交给模型；一次最多带上多少个文件有上限，超出时会提示。", en: "Typing @ lists notes, passages and tasks, and what you pick goes to the model with your question; there is a limit on how many files go along, and it says so when you reach it." },
        selectors: [".orbit-picker-mention", ".orbit-picker-list", ".orbit-view .orbit-unfolding-action"], label: { zh: "添加文件", en: "Attach" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view", guidePage: "chat",
      },
      {
        id: "alphaino.sources", title: { zh: "看回答的依据", en: "See what the answer rests on" },
        buttonHint: { zh: "在回答下方按“回答的依据”", en: "Press What was read under the answer" }, featureIntro: { zh: "回答可以核对，不只是一段文字。", en: "An answer can be checked, not just read." }, body: { zh: "每次回答都会列出它读过的来源，点一项可以回到原文；没有交给模型的较早对话也会说明。", en: "Every answer lists the sources it read, and a press takes you to the original; earlier turns that were not given to the model are named too." },
        selectors: [".orbit-view .orbit-unfolding-action", ".orbit-view .orbit-disclosure", ".orbit-view .orbit-item-link"], label: { zh: "回答的依据", en: "What was read" }, labelSelector: ".orbit-unfolding-action-words, .orbit-disclosure-word",
        fallbackAnchor: ".orbit-view", guidePage: "chat",
      },
      {
        id: "alphaino.model", title: { zh: "模型与回答详略", en: "Model and length of answers" },
        buttonHint: { zh: "在对话菜单里改模型；在设置里改“回答详略程度”", en: "Change the model in the chat menu; set Answer length in Settings" }, featureIntro: { zh: "模型和说明由你选，随时可以换。", en: "You choose the model and the instructions, and can change both at any time." }, body: { zh: "每个对话可以用不同的模型；回答要多详细、给 AlphainO 的固定说明，都写在设置的“Agent”页里。", en: "Each chat can use its own model; how long answers should be, and the standing instructions for AlphainO, are set on the Agents page of Settings." },
        selectors: [".orbit-view .orbit-page-title button", ".orbit-menu-line", ".orbit-settings-row"],
        fallbackAnchor: ".orbit-view", guidePage: "models",
      },
      {
        id: "alphaino.undo", title: { zh: "撤销一次回答的改动", en: "Take back what one answer changed" },
        buttonHint: { zh: "在回答上按“撤销”", en: "Press Undo on the answer" }, featureIntro: { zh: "Agent 的改动可以收回。", en: "What an agent changed can be taken back." }, body: { zh: "如果一次回答改了笔记或任务，可以整体撤回它带来的修改；之后又被你改过的内容会保留，并说明原因。", en: "If an answer changed notes or tasks, everything it wrote can be taken back; what you changed afterwards stays, and the reason is given." },
        selectors: [".orbit-view .orbit-unfolding-action", ".orbit-view .orbit-list [data-id]", ".orbit-toast"],
        fallbackAnchor: ".orbit-view", guidePage: "chat",
      },
    ],
  },
  {
    module: "search", badge: { zh: "全库语义与多模态检索", en: "Search across notes, tables, files and images" }, viewIds: ["search.main"], guidePage: "find",
    steps: [
      {
        id: "search.ask", title: { zh: "用自己的话搜索", en: "Search in your own words" },
        buttonHint: { zh: "在搜索框里写一句话，按回车", en: "Write a sentence in the search box and press Enter" }, featureIntro: { zh: "搜索找的是意思相近的内容，不只是相同的字。", en: "Search looks for meaning that is close, not only for the same words." }, body: { zh: "搜索框接受一整句话，也接受几个关键词；笔记、表格、附件里的文字和图片里的文字都会一起找。", en: "The box takes a whole sentence as well as a few keywords; notes, tables, the words inside attachments and the words in images are all searched." },
        selectors: [".orbit-page-find input.orbit-plain-field-input", ".orbit-page-tool[data-tool=\"search.filter\"] > button"],
        fallbackAnchor: ".orbit-view .orbit-page-top", guidePage: "find",
      },
      {
        id: "search.narrow", title: { zh: "缩小范围", en: "Narrow the results" },
        buttonHint: { zh: "按“筛选和排序”，或点右上角的类型和数量", en: "Press Filter and sort, or press the kinds and counts at the right" }, featureIntro: { zh: "筛选和保存让搜索结果可重复。", en: "Filters and saved searches make a search repeatable." }, body: { zh: "筛选和排序按类型和条件缩小结果，右上角的数量显示每类有多少条；常用的搜索可以保存下来，下次直接用。", en: "Filter and sort narrows by kind and condition, the counts at the right show how many of each kind there are, and a search you use often can be saved for next time." },
        selectors: [".orbit-page-tool[data-tool=\"search.filter\"] > button", ".orbit-page-counts .orbit-filter-chip", ".orbit-list [data-id]"],
        fallbackAnchor: ".orbit-view .orbit-page-second", guidePage: "find",
      },
      {
        id: "search.jump", title: { zh: "跳到匹配的位置", en: "Jump to the matching block" },
        buttonHint: { zh: "在一条结果上按“打开”，或选“在原处打开”", en: "Press Open on a result, or choose Open at its place" }, featureIntro: { zh: "搜索直接指到那句话。", en: "Search points at the sentence itself." }, body: { zh: "结果会定位到具体的段落或表格行，而不只是打开笔记；也可以在新标签页里打开，或把结果复制出来。", en: "A result takes you to the passage or table row itself, not just to the note; it can also open in a new tab, and the results can be copied." },
        selectors: [".orbit-list [data-id] .orbit-unfolding-action", ".orbit-page-tool[data-tool=\"search.open\"] > button", ".orbit-table [data-id]"], label: { zh: "打开", en: "Open" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "find",
      },
      {
        id: "search.index", title: { zh: "语义索引的状态", en: "How the meaning index is doing" },
        buttonHint: { zh: "看搜索页底部的进度，或按状态栏里的索引状态", en: "Read the progress at the bottom of the search page, or the index state in the status bar" }, featureIntro: { zh: "语义搜索需要索引，索引的状态随时可见。", en: "Meaning search needs an index, and the state of that index is always visible." }, body: { zh: "语义索引的进度显示在搜索页底部；向量由哪台设备、哪个模型生成可以在设置里看，模型换过时新旧向量不能混用，会提示重新生成。", en: "The progress of the meaning index shows at the bottom of the search page; which device and model make the vectors is shown in Settings, and when the model changes the old and new vectors cannot be mixed, so Orbit asks you to make them anew." },
        selectors: [".orbit-view .orbit-page-foot", ".orbit-status-bar .orbit-unfolding-action", ".orbit-settings-row"],
        fallbackAnchor: ".orbit-view .orbit-page-foot", guidePage: "find",
      },
    ],
  },
  {
    module: "memory", badge: { zh: "多维度记忆系统", en: "Memory across people, projects and time" }, viewIds: ["memory.page"], guidePage: "memory",
    steps: [
      {
        id: "memory.browse", title: { zh: "浏览记忆", en: "Browse what is remembered" },
        buttonHint: { zh: "在搜索框里找，或在列表里上下看", en: "Search in the box, or read down the list" }, featureIntro: { zh: "记忆让 Agent 记得你的项目和偏好。", en: "Memory lets the agent keep your projects and preferences in mind." }, body: { zh: "每条记忆写明关于谁、关于哪个项目、从什么时候开始；列表按维度分组，可以只看某一类。", en: "Each memory says whom it is about, which project it belongs to and when it began; the list groups by dimension, and you can look at one kind only." },
        selectors: [".orbit-page-find input.orbit-plain-field-input", ".orbit-view .orbit-list [data-id]", ".orbit-page-views .orbit-segmented"],
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "memory",
      },
      {
        id: "memory.dimension", title: { zh: "按维度筛选", en: "Filter by dimension" },
        buttonHint: { zh: "按“关于什么”选择维度", en: "Press the filter that says what it is about" }, featureIntro: { zh: "维度决定记忆怎么归类。", en: "Dimensions decide how memories are sorted." }, body: { zh: "记忆按人、项目、时间和自定义维度归类；维度可以改名，名字变了内容不变。", en: "Memories are sorted by person, project, time and dimensions you define; a dimension can be renamed without changing what it holds." },
        selectors: ["[data-tool=\"memory.subject\"]", ".orbit-menu-line", ".orbit-list [data-id]"],
        fallbackAnchor: ".orbit-view .orbit-page-actions", guidePage: "memory",
      },
      {
        id: "memory.correct", title: { zh: "更正与忘掉", en: "Correct or forget" },
        buttonHint: { zh: "在一条记忆上按“更正”，或选“忘掉”", en: "Press Correct on a memory, or choose Forget" }, featureIntro: { zh: "记忆由你掌握，随时可以改。", en: "Memory is yours, and you can change it at any time." }, body: { zh: "记错的内容可以直接改写，失效的可以记下现在的情况，重复的可以合并；忘掉的记忆不再参与回答。", en: "A wrong memory can be rewritten, one that no longer holds can be replaced by what holds now, and duplicates can be merged; a forgotten memory no longer takes part in answers." },
        selectors: [".orbit-list [data-id] .orbit-unfolding-action", ".orbit-dialog .orbit-plain-field-input", ".orbit-menu-line"], label: { zh: "更正", en: "Correct" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "memory",
      },
      {
        id: "memory.privacy", title: { zh: "记忆的边界", en: "Where a memory may go" },
        buttonHint: { zh: "在一条记忆上按“共享给团队空间”或“收回，只留给自己”", en: "Press Share with the team workspace or Keep to myself again on a memory" }, featureIntro: { zh: "记忆是否离开你，由你决定。", en: "Whether a memory leaves your hands is your decision." }, body: { zh: "记忆默认只属于你；共享给团队空间后同事的 Agent 也能用，收回后就不再参与别人的回答。是否让 Agent 自己记、提问时带上几条，也都在设置里。", en: "A memory is yours by default; shared with the team workspace, colleagues' agents may use it, and taking it back removes it from their answers. Whether agents remember on their own, and how many memories go with a question, are set in Settings." },
        selectors: [".orbit-list [data-id] .orbit-unfolding-action", ".orbit-menu-line", ".orbit-settings-row"],
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "memory", soloButtonHint: { zh: "在设置的“记忆”页里调整自动记录与条数", en: "Adjust automatic memory and count on the Memory page of Settings" }, soloBody: { zh: "个人空间里的记忆只属于你和你的 Agent，不会离开你的仓库。是否让 Agent 自己记、提问时带上几条，都可以在设置里调整。", en: "In a personal workspace, memories belong only to you and your agents. Whether agents remember on their own, and how many memories go with a question, are set in Settings." },
      },
    ],
  },
  {
    module: "inbox", badge: { zh: "收件箱、消息板与动态", en: "Inbox, message board and activity" }, viewIds: ["inbox.main", "message.board"], guidePage: "waiting",
    steps: [
      {
        id: "inbox.waiting", title: { zh: "等你处理的事", en: "What waits for you" },
        buttonHint: { zh: "打开“收件箱”，在“等你处理”里看", en: "Open Inbox and read what is Waiting" }, featureIntro: { zh: "收件箱把需要你动手的事收在一处。", en: "The inbox gathers everything that needs your hand in one place." }, body: { zh: "等你验收的任务、等你回复的评论和快到期的任务都会出现在这里；点一条就回到它原来的地方。", en: "Tasks to accept, comments to answer and tasks that are due soon appear here; pressing one takes you back to where it came from." },
        selectors: [".orbit-view .orbit-list [data-id]", ".orbit-page-views .orbit-segmented", ".orbit-page-title"],
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "waiting", soloBody: { zh: "需要你核对的笔记、待处理的评论和快到期的任务都会出现在这里；点一条就回到它原来的地方。", en: "Notes to check, comments to answer and tasks that are due soon appear here; pressing one takes you back to where it came from." },
      },
      {
        id: "inbox.act", title: { zh: "处理一条", en: "Deal with one item" },
        buttonHint: { zh: "在一条上按“回复”“标为已读”或“收起”", en: "Press Reply, Mark as read or Put away on an item" }, featureIntro: { zh: "每条都能直接处理，不必来回跳转。", en: "Every item can be handled on the spot." }, body: { zh: "回复直接在收件箱里写；标为已读只是提醒自己看过；收起把这条移出等待列表，需要时在“已收起”里还能放回。", en: "Reply is written right in the inbox; Mark as read only records that you saw it; Put away takes it out of the waiting list, and it can be put back from Put away." },
        selectors: [".orbit-list [data-id] .orbit-unfolding-action", ".orbit-view .orbit-page-foot", ".orbit-menu-line"], label: { zh: "回复", en: "Reply" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view .orbit-page-body", guidePage: "waiting",
      },
      {
        id: "inbox.snooze", title: { zh: "稍后提醒与筛选", en: "Snooze and filter" },
        buttonHint: { zh: "在一条上按“稍后提醒”，选“1 小时后”或“明天这个时候”", en: "Press Snooze on an item and choose In 1 hour or Tomorrow at this time" }, featureIntro: { zh: "现在不处理的，可以约定一个时间。", en: "What you cannot deal with now gets a time." }, body: { zh: "稍后提醒让这条在指定时间再出现；上方的搜索框和“显示哪些”可以只看未读、只看某类，或在“进度”和“已收起”之间切换。", en: "Snooze brings the item back at the time you pick; the search box and What is shown above let you look at unread items, one kind only, or switch to Progress and Put away." },
        selectors: [".orbit-list [data-id] .orbit-unfolding-action", ".orbit-menu-line", ".orbit-page-find input.orbit-plain-field-input"], label: { zh: "稍后提醒", en: "Snooze" }, labelSelector: ".orbit-unfolding-action-words",
        fallbackAnchor: ".orbit-view .orbit-page-top", guidePage: "waiting",
      },
      {
        id: "inbox.messages", title: { zh: "消息板", en: "Message board" },
        buttonHint: { zh: "打开“消息板”，按“写消息”", en: "Open Message board and press Write a message" }, featureIntro: { zh: "跨设备的话留在消息板上。", en: "Words that cross devices stay on the message board." }, body: { zh: "消息板是你和 Agent、以及团队成员之间的话：写给谁、什么时候写的、谁已经看过都留在板上，Agent 完成的报告也会送到这里。", en: "The message board holds what you, your agents and your team write to each other: who it was for, when it was written and who has read it stay on the board, and agent reports arrive here too." },
        selectors: [".orbit-view .orbit-page", ".orbit-dialog .orbit-picker", ".orbit-list [data-id]"],
        fallbackAnchor: ".orbit-view", guidePage: "messages", soloBody: { zh: "消息板是你和 Agent 之间的话：写给谁、什么时候写的、谁已经看过都留在板上，Agent 完成的报告也会送到这里。", en: "The message board holds what you and your agents write to each other: who it was for, when it was written and who has read it stay on the board, and agent reports arrive here too." },
      },
    ],
  },
  {
    module: "split", badge: { zh: "双栏文件浏览器与富内容编辑", en: "Split file explorer and rich editing" }, viewIds: [], places: [{ kind: "split", id: "split.explorer" }], guidePage: "panes",
    steps: [
      {
        id: "split.panes", title: { zh: "分栏与拖放", en: "Panes and drag and drop" },
        buttonHint: { zh: "打开文件列表，把文件从一栏拖到另一栏", en: "Open Files and drag a file from one pane to another" }, featureIntro: { zh: "分栏让两份目录同时可见。", en: "Panes keep two folders in view at once." }, body: { zh: "文件列表可以分成几栏，每栏有自己的根文件夹；拖动文件可以换栏或换文件夹，也可以在当前栏直接新建笔记和文件夹。", en: "The file list can be split into panes, each with its own root folder; drag a file to another pane or folder, or make a note or folder right in the pane you are in." },
        selectors: [".orbit-split-head", ".orbit-split-pane-head", ".orbit-split"],
        fallbackAnchor: ".orbit-view", guidePage: "panes",
      },
      {
        id: "split.agent-files", title: { zh: "显示或隐藏 Agent 的文件", en: "Show or hide the agents' files" },
        buttonHint: { zh: "在栏的菜单里选“显示 Agent 日志”或“显示 Agent 笔记”", en: "Choose Show Agent logs or Show Agent notes in the pane menu" }, featureIntro: { zh: "你的文件和 Agent 的文件可以分开看。", en: "Your files and the agents' files can be kept apart." }, body: { zh: "Agent 写的日志和笔记默认不占位置，需要时在菜单里打开；也可以把某个文件标记成 Agent 日志或 Agent 笔记，让它归到这一类。", en: "Logs and notes written by agents stay out of the way by default and are switched on in the menu; you can also mark a file as an agent log or note so that it belongs to that kind." },
        selectors: [".orbit-menu-line", ".orbit-split-pane-head .orbit-unfolding-action", ".orbit-split"], label: { zh: "显示 Agent 日志", en: "Show Agent logs" }, labelSelector: ".orbit-menu-words",
        fallbackAnchor: ".orbit-split", guidePage: "panes",
      },
      {
        id: "split.manage", title: { zh: "管理分栏", en: "Manage the panes" },
        buttonHint: { zh: "在栏的菜单里按“管理分栏”或“合为一个列表”", en: "Press Manage panes or Use one list in the pane menu" }, featureIntro: { zh: "分栏的形状按你的习惯调。", en: "The shape of the panes follows your habit." }, body: { zh: "分栏可以改名、调顺序、收起或展开；不想分栏时合成一个列表，文件位置不变。", en: "Panes can be renamed, reordered, collapsed and expanded; when you do not want panes, one list shows the same files." },
        selectors: [".orbit-menu-line", ".orbit-dialog .orbit-plain-field-input", ".orbit-split-head"], label: { zh: "管理分栏", en: "Manage panes" }, labelSelector: ".orbit-menu-words",
        fallbackAnchor: ".orbit-split", guidePage: "panes",
      },
      {
        id: "split.rich-blocks", title: { zh: "在笔记里插入内容块", en: "Insert blocks into a note" },
        buttonHint: { zh: "在笔记里输入 /，从菜单里选要插入的块", en: "Type / in a note and choose a block from the menu" }, featureIntro: { zh: "笔记不只是文字。", en: "A note is more than text." }, body: { zh: "笔记里可以放表格、图表、表单、按钮和图解：输入 / 打开插入菜单，选中的块直接落在光标处，内容和数据都留在笔记里。", en: "A note can hold tables, charts, forms, buttons and diagrams: type / to open the insert menu, and the block lands at the cursor with its data inside the note." },
        selectors: [".orbit-menu-line", ".orbit-interactive-block", ".orbit-diagram", ".orbit-table"],
        fallbackAnchor: ".cm-editor", guidePage: "write",
      },
    ],
  },
  {
    module: "settings", badge: { zh: "统一设置中心与混合同步", en: "Settings and hybrid sync" }, viewIds: [], places: [{ kind: "settings", id: "config.tab" }], guidePage: "settings",
    steps: [
      {
        id: "settings.find", title: { zh: "用自己的话找设置", en: "Find a setting in your own words" },
        buttonHint: { zh: "在设置顶部的搜索框里写一句话", en: "Write a sentence in the search box at the top of Settings" }, featureIntro: { zh: "设置不必先知道在哪一页。", en: "You need not know which page a setting is on." }, body: { zh: "可以说“字体太小”这样的话，也可以直接搜设置的名字；结果里有设置、页面、功能和命令，点一下就跳到对应位置。", en: "You can type something like the text is too small, or the name of a setting; the results hold settings, pages, features and commands, and one press takes you there." },
        selectors: [".orbit-setting-find input", ".orbit-setting-find", ".orbit-settings-row"],
        fallbackAnchor: ".modal.mod-settings .orbit-settings", guidePage: "settings",
      },
      {
        id: "settings.modules", title: { zh: "开关模块", en: "Switch modules on or off" },
        buttonHint: { zh: "打开“模块”页，在一行上拨开关", en: "Open the Modules page and flip the switch on a row" }, featureIntro: { zh: "Orbit 的功能按模块开关。", en: "Orbit's features are switched per module." }, body: { zh: "不用的模块可以关掉，它的界面和命令随之隐藏；已有的笔记和记录不会被删除，重新打开就能继续用。", en: "A module you do not use can be switched off, which hides its views and commands; existing notes and records stay, and switching it on again brings everything back." },
        selectors: [".orbit-settings-row .orbit-switch", ".orbit-settings-row", ".orbit-settings-heading-title"],
        fallbackAnchor: ".modal.mod-settings .orbit-settings", guidePage: "settings",
      },
      {
        id: "settings.advanced", title: { zh: "高级选项", en: "Advanced options" },
        buttonHint: { zh: "在页面底部按“高级”", en: "Press Advanced at the bottom of a page" }, featureIntro: { zh: "常用的在前，少用的收起来。", en: "What is used often comes first, the rest is folded away." }, body: { zh: "不常改的选项收在“高级”里，点开才显示；搜索到的设置如果收在里面，会自动展开。", en: "Options that are rarely changed sit under Advanced and show when you open it; a setting you searched for is unfolded for you." },
        selectors: [".orbit-advanced", ".orbit-settings-row", ".orbit-advanced-help"],
        fallbackAnchor: ".modal.mod-settings .orbit-settings", guidePage: "settings",
      },
      {
        id: "settings.sync", title: { zh: "选择同步方式", en: "Choose how devices stay in step" },
        buttonHint: { zh: "打开“同步”页，按“重新选择本机同步方式”", en: "Open the Sync page and press Choose sync again on this device" }, featureIntro: { zh: "多台设备怎么保持一致，由你选。", en: "How your devices stay in step is your choice." }, body: { zh: "同步可以选 Obsidian Sync、Git，或者两者都用：Obsidian Sync 负责仓库内容，Git 负责备份和历史；都不选也能继续用，修改留在本机。", en: "Sync can run on Obsidian Sync, on Git, or on both: Obsidian Sync carries the vault, Git serves as backup and history; you may also choose neither and keep working, with changes staying on this device." },
        selectors: [".orbit-settings-row", ".orbit-view .orbit-state-mark", ".orbit-status-bar .orbit-unfolding-action"],
        fallbackAnchor: ".modal.mod-settings .orbit-settings", guidePage: "devices",
      },
    ],
  },
];

export const tourOf = (module: string): ModuleTourDef | undefined => moduleTours.find(def => def.module === module);
