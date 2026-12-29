import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"graph.canvas-export","zh":"把任务导出为白板","en":"Export tasks to a canvas","what":"Up to 200 chosen tasks become a new canvas with their notes and prerequisites.","level":"advanced"},
  {"id":"graph.connect-by-line","zh":"拖线建立关联","en":"Draw a line to relate","what":"A line from one card to another makes it a subtask, a prerequisite or related."},
  {"id":"graph.cycle-mark","zh":"标出循环","en":"Circles are marked","what":"Relations that a merge has closed to a circle are red and say so."},
  {"id":"graph.engine","zh":"关联的统一计算","en":"One reading of all relations","what":"Tells every view and agent the same: what can start, what a task holds up, which chain decides and what contradicts itself."},
  {"id":"graph.positions","zh":"卡片位置共享","en":"Shared places of cards","what":"Each device keeps the places it moved, the newest move counts, and a clash is shown.","level":"advanced"},
  {"id":"graph.remove-line","zh":"移除关联连线","en":"Remove a relation from the picture","what":"A chosen line is removed by a button or the Delete key."},
  {"id":"graph.whiteboard","zh":"自由摆放的任务画面","en":"Free arrangement of task cards","what":"Cards on a plane with the places that people gave them, and one press to arrange them.","level":"advanced"},
] as const satisfies readonly Feature<"graph">[];
