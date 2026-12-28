import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"project.end","zh":"归档或删除项目","en":"Archive or delete a project","what":"Takes a project out of pickers and groups, or into the trash for 30 days; its tasks stay."},
  {"id":"project.of-file","zh":"笔记所属的项目","en":"Projects of a note","what":"Says which project a note belongs to by its folder and which others name it as well."},
  {"id":"project.people","zh":"项目负责人与项目成员","en":"Lead and members of a project","what":"Says whom to ask about a project and who works on it, without giving anybody a right.","solo":"hidden"},
  {"id":"project.record","zh":"不必有 Git 仓库的项目","en":"A project without a repository","what":"A name is enough. The key stays through renames. Look up a key first, then a current name, then a former name. Equal names created offline remain separate until a person chooses."},
] as const satisfies readonly Feature<"project">[];
