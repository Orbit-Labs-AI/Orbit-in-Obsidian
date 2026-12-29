import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"graph.canvas-export","zh":"导出为白板","en":"Export tasks to a canvas","what":"Export 1–200 selected tasks or mention candidates to a new named Obsidian canvas with their notes, prerequisites, exporter and assigned people or Unassigned. Never overwrite an existing file.","solo":"changed: my own work only; omit logins, assignment captions and Unassigned","level":"advanced"},
  {"id":"graph.connect-by-line","zh":"拖线建立关联","en":"Draw a line to relate","what":"A line from one card to another makes it a subtask, a prerequisite or related."},
  {"id":"graph.cycle-mark","zh":"标出循环","en":"Circles are marked","what":"Relations that a merge has closed to a circle are red and say so."},
  {"id":"graph.engine","zh":"关联的统一计算","en":"One reading of all relations","what":"Tells every view and agent the same: what can start, what a task holds up, which chain decides and what contradicts itself."},
  {"id":"graph.positions","zh":"卡片位置共享","en":"Shared places of cards","what":"Keep card positions separately per person and device. Recheck the writer and save after five seconds without a move and on quit. Use the latest move and show conflicts.","solo":"changed: my own devices only","level":"advanced"},
  {"id":"graph.remove-line","zh":"移除关联连线","en":"Remove a relation from the picture","what":"A chosen line is removed by a button or the Delete key."},
  {"id":"graph.whiteboard","zh":"自由摆放的任务画面","en":"Free arrangement of task cards","what":"Pan, zoom from 25% to 200%, fit the cards and follow relation lines. Preview automatic arrangement; require a second press within four seconds before replacing shared positions.","solo":"changed: arrange my own layout across my devices","level":"advanced"},
] as const satisfies readonly Feature<"graph">[];
