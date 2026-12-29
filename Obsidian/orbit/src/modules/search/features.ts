import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"search.agent-find","zh":"Agent 用同一个操作查找","en":"Agents find through the same operation","what":"Gives an agent the same finds as a person, each with an address and version it can read again, only what it may read, and says what was not searched."},
  {"id":"search.closed-folders","zh":"不搜索的文件夹","en":"Folders left out of search","what":"Keeps chosen folders, and the files that Obsidian excludes, out of every search by people and agents, whatever the case or Unicode form of the folder's name."},
  {"id":"search.copy","zh":"复制搜索结果","en":"Copy what was found","what":"Puts the notes and items that were found into the clipboard as a list of links."},
  {"id":"search.excerpts","zh":"显示匹配处的片段","en":"Show each match in its surroundings","what":"Shows the words around each match with the match marked and the headings above it, more of them on request, folded or unfolded for each note."},
  {"id":"search.files","zh":"搜索附件里的文字","en":"Search the words in attachments","what":"Finds words inside PDF, Word, canvas and text files with their page, and gives an agent the words of one file; pictures are such a kind too as soon as something can read them."},
  {"id":"search.filters","zh":"按类型、文件夹和时间筛选","en":"Filter by kind, folder and time","what":"Narrows a search to kinds, a folder or a time with chips that can be taken away one by one."},
  {"id":"search.find","zh":"边输入边搜索","en":"Search while typing","what":"Finds notes, headings, paragraphs and table rows in Chinese and English while the person types, newest notes first, and stops at the next letter."},
  {"id":"search.items","zh":"搜索任务、评论、项目和决策","en":"Find tasks, comments, projects and decisions","what":"Finds the items of other modules beside the notes, each with the rights of its own module."},
  {"id":"search.keep-up","zh":"搜索随修改更新","en":"Search keeps up with changes","what":"Takes in every changed, moved and deleted note by event, also the text that is open and not saved yet, and compares the list of files at each opening, so that nothing missed stays wrong."},
  {"id":"search.left-out","zh":"说明没有搜索什么","en":"Say what was not searched","what":"Says below the results how many notes were looked through and what was not searched and why, never a bare zero."},
  {"id":"search.magnifier","zh":"放大镜打开 Orbit 的搜索","en":"The magnifier opens Orbit's search","what":"Puts Orbit's search in the place of the magnifier in the left sidebar, with a command, a link, a menu on folders and the selected words, and gives the place back when switched off."},
  {"id":"search.meaning","zh":"按意思查找","en":"Find by meaning","what":"Finds what means the same although the words differ, through vectors that are kept on the device and follow every change."},
  {"id":"search.names","zh":"按名称查找，容许小错和拼音","en":"Find by name despite small typos or in pinyin","what":"Finds notes, aliases, attachments and items by name, also with a small typo, by initials or in pinyin."},
  {"id":"search.obsidian","zh":"随时改用 Obsidian 自带的搜索","en":"Obsidian's own search stays one click away","what":"Opens Obsidian's own search with the same words, from the foot of the results and by a command."},
  {"id":"search.open-place","zh":"在原处打开","en":"Open at the place","what":"Opens a note, a page of a PDF or an item at the match with the words marked, here, in a new tab, side by side or in a window, and says so if the words have changed since."},
  {"id":"search.operators","zh":"沿用 Obsidian 的搜索写法","en":"Obsidian's search operators","what":"Reads every operator of Obsidian's search with the same meaning, adds heading:, links: and linked-from:, and says in words how a search was understood."},
  {"id":"search.order","zh":"排列搜索结果","en":"Order what was found","what":"Orders by best match, last change, creation or name, in both directions, the same on every device."},
  {"id":"search.recent","zh":"最近的搜索","en":"Recent searches","what":"Offers the last searches of this device while the field is empty, and forgets one or all of them."},
  {"id":"search.saved","zh":"已存搜索","en":"Saved searches","what":"Keeps a search under a name on all devices of the person; in a team only he sees it."},
  {"id":"search.status","zh":"查看和重建索引","en":"See and rebuild the index","what":"Says how far the index has come, what room it takes and what can't be searched, and builds it again.","level":"advanced"},
] as const satisfies readonly Feature<"search">[];
