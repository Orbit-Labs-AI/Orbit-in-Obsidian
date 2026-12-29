import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"project.binding","zh":"项目的文件夹与 Git 仓库","en":"Folders and repositories of a project","what":"A project may have up to 50 folders and several repositories. Only current maintainers in a team may change the destination. Check it again before publishing, even if a branch was cleared.","solo":"changed: the person can set the destination; an agent still asks"},
  {"id":"project.end","zh":"归档或删除项目","en":"Archive or delete a project","what":"Takes a project out of pickers and groups, or into the trash for 30 days; its tasks stay."},
  {"id":"project.follow-folder","zh":"项目跟随文件夹改名","en":"A project follows its folder","what":"When a folder of a project is renamed or moved by somebody who may change the project, the project keeps it."},
  {"id":"project.fresh-table","zh":"项目的修改互不覆盖","en":"Changes to a project keep those of others","what":"Folders, repositories, branches and target folders that others changed meanwhile stay, and nothing is written over a newer value.","solo":"changed: the other side is his second device or his agent"},
  {"id":"project.legacy-records","zh":"接管旧项目和任务中的项目名称","en":"Carry over projects named in old files, tasks and notes","what":"Keep project IDs, names and destinations. Never grant leadership or membership on repeat import. Reconcile names across both editions before linking tasks. A later file definition keeps the key used by earlier tasks. If an ID or name fits several projects, keep the words and ask instead of choosing.","solo":"changed: use personal bindings and task logs without adding people"},
  {"id":"project.of-file","zh":"笔记所属的项目","en":"Projects of a note","what":"Says which project a note belongs to by its folder and which others name it as well."},
  {"id":"project.open-from-folder","zh":"从文件夹打开和设置项目","en":"Project in the menu of a folder","what":"The menu of a folder opens the project that it belongs to and sets or changes its GitHub repository; in a team only maintainers get the second.","solo":"changed: nobody has to be asked"},
  {"id":"project.people","zh":"项目负责人与项目成员","en":"Lead and members of a project","what":"Says whom to ask about a project and who works on it, without giving anybody a right.","solo":"hidden"},
  {"id":"project.record","zh":"不必有 Git 仓库的项目","en":"A project without a repository","what":"A name is enough. The key stays through renames. Look up a key first, then a current name, then a former name. Equal names created offline remain separate until a person chooses."},
  {"id":"project.safe-folders","zh":"不能归入项目的文件夹","en":"Folders that no project can have","what":"Private folders, the archive, hidden folders and those of Orbit can neither be bound nor published."},
  {"id":"project.suggest","zh":"推荐 Git 仓库与文件夹","en":"Suggested folders and repositories","what":"Folders whose names fit a repository are offered with one click.","level":"advanced"},
] as const satisfies readonly Feature<"project">[];
