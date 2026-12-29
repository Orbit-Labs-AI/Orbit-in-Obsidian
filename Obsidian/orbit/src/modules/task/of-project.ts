import { openBoard } from "../../contracts/board.ts";
import { act, type PartCode, type Whole } from "../../contracts/detail.ts";
import type { ProjectKey } from "../../contracts/project.ts";
import type { Task } from "../../contracts/task.ts";
import type { Key, Name, Stay } from "../../kernel/index.ts";
import { closed } from "../../shared/tasks.ts";
import { inOrder, type Source } from "./page.ts";

const SHOWN = 7;

function within({ index }: Source, project: ProjectKey) {
  const all = [...index.rows.values()].filter(row => !row.archived && row.status !== "canceled" && index.project(row.key) === project);
  return { open: all.filter(row => !closed(row)), all: all.length };
}
/** Under way, waits to be accepted, can begin, waits for something, not planned yet. Within each stands first what the graph would do first, then their own order. */
function ahead({ index }: Source, open: readonly Task[]): readonly Task[] {
  const first = new Map([...index.next].map((key, at) => [key, at])), place = new Map(inOrder(open).map((row, at) => [row.key, at]));
  const stage = ({ key, status }: Task) => status === "in-progress" ? 0 : status === "in-review" ? 1 : status === "backlog" ? 4 : index.waiting(key).length ? 3 : 2;
  return open.map(row => ({ row, at: [stage(row), first.get(row.key) ?? Infinity, place.get(row.key)!] as const }))
    .sort((a, b) => a.at[0] - b.at[0] || (a.at[1] === b.at[1] ? a.at[2] - b.at[2] : a.at[1] - b.at[1])).map(({ row }) => row);
}
function howFar(all: number, done: number): Name | null {
  if (!all) return null;
  if (all === 1) return done ? { zh: "唯一的任务已完成", en: "its one task done" } : { zh: "有 1 项任务要做", en: "1 task to do" };
  return done === all ? { zh: `${all} 项任务都完成了`, en: `all ${all} tasks done` } : { zh: `${all} 项任务完成了 ${done} 项`, en: `${done} of ${all} tasks done` };
}

export function ofProject(of: (stay: Stay) => Source): PartCode {
  const followed = (item: Key, stay: Stay, show: (source: Source, project: ProjectKey) => void) => { const source = of(stay); return source.follow(() => { show(source, item as ProjectKey); }); };
  return {
    rows(item, stay, show) {
      let last = "";
      return followed(item, stay, (source, project) => {
        const { open } = within(source, project), rows = ahead(source, open).slice(0, SHOWN).map(row => source.row(row.key));
        const whole: Whole | undefined = open.length && stay.may(openBoard).yes ? {
          name: open.length > SHOWN ? { zh: `在看板上看全部 ${open.length} 项`, en: `All ${open.length} on the board` } : { zh: "在看板上看", en: "All on the board" },
          act: act(openBoard, { view: { filters: { project: [project] } } }, []),
        } : undefined;
        const now = JSON.stringify([rows, whole?.name], (name, value) => name === "act" ? undefined : value);
        if (now === last) return;
        last = now;
        show(rows, whole);
      });
    },
    says: (item, stay, show) => followed(item, stay, (source, project) => { const { open, all } = within(source, project); show(howFar(all, all - open.length)); }),
    stays(item, stay) {
      const source = of(stay), n = source.once(() => within(source, item as ProjectKey).all);
      return !n ? null : n === 1 ? { words: { zh: "它的 1 项任务仍留有项目，恢复后重新归入", en: "its task keeps the project and is in it again when you restore it" } }
        : { words: { zh: "{n} 项任务仍留有项目，恢复后重新归入", en: "{n} tasks keep their project and are in it again when you restore it" }, with: { n } };
    },
  };
}
