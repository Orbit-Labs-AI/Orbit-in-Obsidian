import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"history.comment-versions","zh":"在修改记录中标出评论对应版本","en":"Mark note versions where comments were written","what":"Group comments by their captured note version in edit history and open the comment thread directly from the version marker."},
  {"id":"history.git-source","zh":"读取 Git 历史来源","en":"Read note versions from Git","what":"Read historical note versions, diffs and renames from Git in read-only mode without modifying the repository.","level":"advanced"},
  {"id":"history.highlight-diff","zh":"在笔记原文中高亮历史差异","en":"Highlight a historical diff in the note","what":"Jump from a historical change to its current position in the note and highlight it, or explain why the passage is no longer present.","solo":"changed: draw diffs from whichever local history sources are enabled"},
  {"id":"history.note-timeline","zh":"查看笔记修改记录与对比","en":"Browse note edit history and diffs","what":"Open a note's unified edit timeline from the margin button, command palette or file menu with unified or side-by-side diffs and time or person filters.","solo":"changed: hide the filter by person"},
  {"id":"history.restore","zh":"恢复旧版本或其中一段","en":"Bring back an earlier version or a passage","what":"Put an earlier version in place of the whole note or of one passage, after keeping what stands there now, and refuse if the note changed since it was shown."},
  {"id":"history.since-last-look","zh":"离线迟到修改的未读提示","en":"Highlight late-arriving edits since last look","what":"Track the exact note version actually read rather than wall-clock time or background tabs so late-arriving offline edits appear under Since last look.","solo":"changed: use local history providers and device visit markers"},
  {"id":"history.sync-and-recovery-source","zh":"读取 Obsidian Sync 与文件恢复历史","en":"Read history from Obsidian Sync and File recovery","what":"Include Obsidian Sync versions (including under earlier note names) and Obsidian File recovery snapshots in the note timeline even when Git is off."},
  {"id":"history.task-changes","zh":"记录任务修改历史","en":"Record task change history","what":"Record before-and-after changes to tasks and note mentions, including hand-edited lines, as the source for the task timeline."},
] as const satisfies readonly Feature<"history">[];
