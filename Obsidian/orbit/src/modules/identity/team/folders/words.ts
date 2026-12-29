import { fill, type Words } from "../../../../ui/index.ts";
import type { Waiting } from "./keep.ts";

export const W = {
  own: ["成员文件夹", "folder"],
  weekly: ["周报文件夹", "folder for weekly reports"],
  occupied: ["你的{which}还没有位置：“{path}”已经存在，里面有内容。它是你的吗？", "Your {which} has no place yet: {path} exists already and isn’t empty. Is it yours?"],
  taken: ["你的{which}还没有跟着改名：“{path}”已经存在。请先移走或改名那个文件夹。", "Your {which} hasn’t followed your new name: {path} exists already. Move or rename that folder first."],
  blocked: ["你的{which}还没有跟着改名：{why}", "Your {which} hasn’t followed your new name: {why}"],
  arriving: ["你的{which}还没有跟着改名：里面的页面还没有到这台设备。", "Your {which} hasn’t followed your new name: its pages haven’t arrived on this device yet."],
  mine: ["是我的文件夹", "It’s my folder"],
  used: ["现在用“{path}”作为你的文件夹。", "{path} is your folder now."],
} as const satisfies Record<string, Words>;

export const folderSays = ({ is, which, path, why }: Waiting): Words => fill(W[is], { which: W[which], path, why: why ?? "" });
