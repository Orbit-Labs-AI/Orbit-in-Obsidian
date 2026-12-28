import type { Feature } from "../../shared/registry.ts"

export const features = [
  {"id":"board.accepts","zh":"由谁验收","en":"Who accepts it","what":"Wherever a task awaits acceptance, row, card and Today name the person who has to accept it.","solo":"hidden"},
  {"id":"board.day-change","zh":"日期在午夜更新","en":"Dates turn at midnight","what":"Overdue, today and tomorrow are worked out again when the day changes and after sleep."},
  {"id":"board.device-view","zh":"这台设备记住看到哪里","en":"This device remembers the view","what":"The layout, the search and the filters that were open last, and what was collapsed, are kept for each person on this device."},
  {"id":"board.drag-groups","zh":"移到另一组","en":"Move to another group","what":"By pointer, finger, key or menu a card goes into another state; what will happen or why not is said before it is let go, and it is one act with one Undo.","solo":"changed: between his agents instead of people"},
  {"id":"board.filter","zh":"筛选","en":"Filter","what":"State, project, priority and assignee with their numbers, several at once; the line of counts and one click on a person or an agent narrow the view, and each filter stands there until it is taken away.","solo":"changed: agents instead of people"},
  {"id":"board.fold-groups","zh":"收起分组和子任务","en":"Collapse groups and subtasks","what":"What was collapsed stays so on this device, in every layout."},
  {"id":"board.hidden-said","zh":"说明没有显示的","en":"What is hidden is said","what":"One line at the foot names what the view leaves out, finished, canceled, archived or filtered, and a click brings it back."},
  {"id":"board.in-place","zh":"在行内修改","en":"Change it where it stands","what":"State, date, person, priority and project are changed in the row and on the card, with a pointer, a finger or the keyboard.","solo":"changed: agent instead of person"},
  {"id":"board.keyboard","zh":"键盘和读屏软件","en":"Keyboard and screen reader","what":"Everything that a pointer does is reached by key, and lists, moves and refusals are announced."},
  {"id":"board.layout-lanes","zh":"分列","en":"Columns","what":"Cards by state in columns that all fit into the window; each says how many tasks it has and where it ends, and empty and finished ones are strips. The line after a column sizes it, by pointer or key, and the width is there again next time."},
  {"id":"board.layout-list","zh":"列表","en":"List","what":"Rows with their levels, the project and the parents above them, facts lined up behind the title and below it where there is no room; it never scrolls sideways."},
  {"id":"board.long-lists","zh":"上千项也不停顿","en":"Thousands without a pause","what":"Only what is in sight is drawn, and one changed task changes one row."},
  {"id":"board.menu","zh":"条目菜单","en":"Menu of a row","what":"What can be done with a task, from a visible sign at its row or card."},
  {"id":"board.narrow","zh":"在窄处","en":"In a narrow place","what":"Below 510 px facts stand below the title, and one column at a time is shown with the others as tabs above it."},
  {"id":"board.open","zh":"打开看板","en":"Open the board","what":"A tab in the main area that opens as it was left, the first time with Today.","solo":"changed: his own tasks and those of his agents"},
  {"id":"board.progress","zh":"完成进度","en":"Progress","what":"The head of every project says how many of its tasks are done and overdue, also while these are not shown."},
  {"id":"board.search","zh":"在看板中搜索","en":"Search on the board","what":"Rows that carry all the words in title, tag or project, while one types."},
  {"id":"board.show-closed","zh":"显示已完成、已取消、已归档和已删除的","en":"Show done, canceled, archived and deleted","what":"Finished, canceled and archived tasks stay out of the list until one asks for them in its last line; an archived one says so and can't be moved. The count of deleted ones there opens the trash, the latest first, with day and author and Restore."},
  {"id":"board.today","zh":"今天","en":"Today","what":"One page of what concerns me: what waits for me, what is overdue, what to go on with, what can begin and what waits, each task once and with its place. It takes no filter.","solo":"changed: everything is his, and his agents stand in a line of their own"},
  {"id":"board.waiting","zh":"等我处理","en":"Waiting for you","what":"What only this person can accept, each with its reason, and the same number for the navigation while no board is open.","solo":"changed: his own tasks and those of his agents"},
] as const satisfies readonly Feature<"board">[]
