import type { MapFault } from "../../../shared/graph/map.ts";
import { counted, EmptyState, fill, h, type Child, type Words } from "../../../ui/index.ts";

export const emptyWords = {
  noRelations: ["还没有关联或子任务", "No relations or subtasks yet"],
  noRelationsDetail: ["把一项任务设为另一项的前置或子任务，这里就会画出通向终点的路。", "Set one task as a prerequisite or subtask of another to see the way to a goal here."],
  noRelationsWithLooseOne: ["目前有 1 项任务没有关联，可以在列表中查看或为它建立前置关联。", "1 task has no relations yet; open the list to see it or link prerequisites."],
  noRelationsWithLoose: ["目前有 {count} 没有关联，可以在列表中查看或为它们建立前置关联。", "{count} have no relations yet; open the list to see them or link prerequisites."],
  onlyLoops: ["所有相关任务都在互相等待，暂时画不出起点到终点的路。", "All related tasks wait for each other, so no way can be drawn yet."],
  onlyLoopsDetail: ["先在列表中打开其中一项，去掉一条循环依赖后即可恢复。", "Open one of them in the list and remove a cycle relation to restore the way."],
  showList: ["改看列表", "Show the list"],
} as const satisfies Record<string, Words>;

export function emptyGraph(options: {
  readonly loose: number;
  readonly faults: readonly MapFault[];
  readonly onList: () => unknown;
}): Child {
  const hasLoop = options.faults.some(one => one.is === "loop");
  if (hasLoop) {
    return h(EmptyState, {
      reason: emptyWords.onlyLoops,
      detail: emptyWords.onlyLoopsDetail,
      primary: { label: emptyWords.showList, onPress: options.onList },
    });
  }
  const detail = options.loose === 1
    ? emptyWords.noRelationsWithLooseOne
    : options.loose > 1
      ? fill(emptyWords.noRelationsWithLoose, { count: counted(options.loose, "项任务", "task", "tasks") })
      : emptyWords.noRelationsDetail;
  return h(EmptyState, {
    reason: emptyWords.noRelations,
    detail,
    primary: { label: emptyWords.showList, onPress: options.onList },
  });
}
