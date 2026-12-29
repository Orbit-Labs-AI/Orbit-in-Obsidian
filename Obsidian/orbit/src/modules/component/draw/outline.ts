import type { BlockFrame, OutlinePart } from "../../../contracts/component.ts";
import { list, type Child } from "../../../ui/index.ts";

export function drawOutline(part: OutlinePart, frame: BlockFrame, placeKey: string): Child {
  const parents: string[] = [];
  const rows = part.items.map(item => {
    while (parents.length > item.level) parents.pop();
    const parent = parents.at(-1) ?? null;
    parents[item.level] = item.id;
    return { ...item, parent };
  });
  return list<typeof rows[number]>({
    label: ["目录", "Contents"], place: `component:outline:${placeKey}`, rows, facts: [],
    id: item => item.id, name: item => item.text, parent: item => item.parent,
    onOpen: item => frame.jump(item.line),
    empty: ["这篇笔记还没有标题。", "This note has no headings yet."],
  });
}
