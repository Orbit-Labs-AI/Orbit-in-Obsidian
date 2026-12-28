import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"detail.item","zh":"在同一个弹窗里打开任何条目","en":"Any item opens in one dialog","what":"Shows what an item is, where it belongs, its next step, text and relations, with every field that may be changed. Where two devices wrote different values, both stand there until one is chosen."},
  {"id":"detail.new","zh":"用同一页新建条目","en":"A new item on the same page","what":"Opens the empty page of an item. Only its title is needed, nothing is written before Create, and what was begun is kept on this device for its author."},
  {"id":"detail.next","zh":"上一条与下一条","en":"Previous and next","what":"Goes through the list that the item was opened from, in the order it had then, by button or Alt and an arrow; the list hears which one is shown."},
] as const satisfies readonly Feature<"detail">[];
