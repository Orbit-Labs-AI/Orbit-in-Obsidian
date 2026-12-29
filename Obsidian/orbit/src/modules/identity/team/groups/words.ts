import type { Words } from "../../../../ui/index.ts";

export const W = {
  title: ["小组", "Groups"],
  back: ["返回成员", "Back to members"],
  none: ["还没有小组。小组让你用一个 @ 提及几个人。", "No groups yet. A group lets one @ mention several people."],
  make: ["新建小组", "New group"],
  create: ["创建", "Create"],
  name: ["小组的名字", "Name of the group"],
  who: ["谁在小组里", "Who is in it"],
  count: ["人数", "People"],
  nobody: ["还没有人", "Nobody yet"],
  newName: ["“{name}”的新名字", "New name for {name}"],
  rename: ["改名", "Rename"],
  remove: ["删除小组", "Delete the group"],
  created: ["已创建小组“{name}”。", "Created the group {name}."],
  renamed: ["已改名为“{name}”。", "Renamed to {name}."],
  removed: ["已删除小组“{name}”。已经发出的提及不变。", "Deleted the group {name}. Mentions that were sent stay."],
} as const satisfies Record<string, Words>;
