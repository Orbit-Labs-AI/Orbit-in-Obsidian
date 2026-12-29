import { openBoard } from "../../../contracts/board.ts";
import { openItem } from "../../../contracts/detail.ts";
import type { TaskKey } from "../../../contracts/task.ts";
import type { Draw, Key, Name, Stay } from "../../../kernel/index.ts";
import type { CausesMap, Tie } from "../../../shared/graph/map.ts";
import { wayOf } from "../../../shared/graph/way.ts";
import {
  component, dependencyGraph, derived, h, mount, s, state, StateMark, stepRows,
  type Beside, type Child, type Keep, type State,
} from "../../../ui/index.ts";
import { makeTies } from "../link.ts";
import { seatOf, type Seat } from "../seat.ts";
import { untied } from "../ties.ts";
import { arrangeMap, faultsOf, goalsOf } from "./arrange.ts";
import { TaskExplanation } from "./explain.ts";
import { looseCount, readKept, resolveOpen, stepBack, stepIntoGoal, writeKept, type OpenMap } from "./open.ts";
import { emptyGraph } from "./sentence.ts";

const EMPTY_SET: ReadonlySet<string> = new Set();

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

const GraphView = component({
  id: "graph-map-view",
  name: ["依赖图视图", "Dependency graph view"],
  purpose: ["把看板上的任务排成通向一个终点的因果图，在窄处切换为逐行步骤。", "Arranges board tasks into the way to one goal, switching to step rows in narrow spaces."],
  props: {
    seat: s.own<Seat>(),
    stay: s.own<Stay>(),
    keep: s.own<Keep>(),
  },
  words: {},
  role: "none",
  keys: [],
  states: { rest: ["依赖图", "Dependency graph"] },
}, ui => {
  const { seat, stay, keep } = ui.props.peek();
  const ties = makeTies(seat, stay);
  const initialPlace = seat.rows.peek().place;
  const initialKept = readKept(keep, initialPlace);

  const open = state<OpenMap>({ goal: initialKept.goal, trail: initialKept.trail });
  const chosen: State<string | null> = state(initialKept.chosen);
  let lastPlace = initialPlace;

  let prevShown: readonly string[] = [];
  const shown = derived(() => {
    const entries = seat.rows.value;
    const next = entries.rows.map(row => entries.id(row));
    if (sameList(next, prevShown)) return prevShown;
    prevShown = next;
    return next;
  });

  const shownSet = derived(() => new Set(shown.value));

  const goals = derived(() => {
    const read = seat.read.value;
    return goalsOf(read.graph, {
      shown: shown.value,
      project: id => read.project(id as TaskKey),
      due: id => read.rows.get(id as TaskKey)?.due ?? null,
    });
  });

  const resolved = derived(() => resolveOpen(open.value, goals.value, seat.read.value.graph));

  const loose = derived(() => looseCount(seat.read.value, shownSet.value));

  let prevMap: CausesMap | undefined;
  const map = derived<CausesMap | null>(() => {
    const current = resolved.value;
    if (current.goal === null) {
      prevMap = undefined;
      return null;
    }
    const read = seat.read.value;
    const before = prevMap && prevMap.goal.task === current.goal ? prevMap : undefined;
    const next = arrangeMap(read.graph, {
      goal: current.goal,
      shown: shown.value,
      project: id => read.project(id as TaskKey),
      due: id => read.rows.get(id as TaskKey)?.due ?? null,
      ...before && { before },
    });
    prevMap = next;
    return next;
  });

  const near = derived<ReadonlySet<string>>(() => {
    const id = chosen.value;
    if (!id) return EMPTY_SET;
    const graph = seat.read.value.graph;
    const rows = wayOf(graph, id);
    if (!rows.length) return EMPTY_SET;
    const set = new Set<string>();
    const { index, parents, tasks } = graph.relations;
    for (const row of rows) {
      for (const taskId of row.tasks) {
        set.add(taskId);
        let cur = index.get(taskId);
        while (cur !== undefined) {
          const p = parents[cur]!;
          if (p < 0) break;
          const pid = tasks[p]!.id;
          if (set.has(pid)) break;
          set.add(pid);
          cur = p;
        }
      }
    }
    return set;
  });

  ui.life.effect(() => {
    const place = seat.rows.value.place;
    if (place !== lastPlace) {
      lastPlace = place;
      const restored = readKept(keep, place);
      open.value = { goal: restored.goal, trail: restored.trail };
      chosen.value = restored.chosen;
    }
  });

  ui.life.effect(() => {
    const place = seat.rows.value.place;
    const desired = open.value;
    const current = resolved.value;
    const graph = seat.read.value.graph;
    const keepOpen = current.goal === desired.goal
      ? current
      : desired.goal !== null && graph.steps(desired.goal) !== undefined
        ? desired
        : current;
    if (keepOpen.goal !== null) {
      writeKept(keep, place, { goal: keepOpen.goal, trail: keepOpen.trail, chosen: chosen.value });
    }
  });

  const openTask = (key: string, beside: boolean) => {
    if (!key.includes(":")) return;
    const entries = seat.rows.peek();
    const row = entries.rows.find(one => entries.id(one) === key);
    if (row !== undefined && entries.onOpen) {
      entries.onOpen(row, beside);
      return;
    }
    void stay.call(openItem, { item: key as Key });
  };

  const openList = () => {
    void stay.call(openBoard, { view: { layout: "list" } });
  };

  const onGoal = (id: string) => {
    const next = stepIntoGoal(resolved.peek(), id, goals.peek());
    open.value = next;
    chosen.value = null;
  };

  const onBack = () => {
    const next = stepBack(resolved.peek(), goals.peek());
    open.value = next;
    chosen.value = null;
  };

  const other = (id: string): Beside => {
    const read = seat.read.peek();
    const row = read.rows.get(id as TaskKey);
    if (row) {
      return {
        name: row.title,
        sign: h(StateMark, { state: row.status, words: "none" }),
        onOpen: beside => openTask(row.key, beside),
      };
    }
    const title = read.title(id);
    return {
      name: title ?? id,
      ...title !== undefined && { onOpen: (beside: boolean) => openTask(id, beside) },
    };
  };

  const mayAct = (what: ReturnType<typeof untied>) => stay.may(what.by, what.input).yes;

  const mayCut = (tie: Tie) => {
    const read = seat.read.peek();
    return mayAct(untied(tie, read, mayAct));
  };

  const onCut = (tie: Tie, says: Name, event: Event) => {
    const read = seat.read.peek();
    const action = untied(tie, read, mayAct);
    const aboutKey = tie.to;
    const title = read.title(aboutKey) ?? aboutKey;
    void seat.does({ key: aboutKey, title }, action, says, event);
  };

  const explains = (id: string): Child => {
    const read = seat.read.value;
    const current = map.value;
    const item = current?.items.find(one => one.is === "parent" && one.task === id);
    return h(TaskExplanation, {
      id,
      read,
      ...current && { currentGoal: current.goal.task },
      canOpenParts: Boolean(item),
      onOpen: openTask,
      onInto: onGoal,
      onCut,
      mayCut,
      ties,
    });
  };

  const narrow = (): Child => {
    const entries = seat.rows.value;
    const read = seat.read.value;
    const current = map.value;
    const target = current?.goal.task ?? null;
    const steps = target ? wayOf(read.graph, target) : [];
    return stepRows({
      ...entries,
      steps,
      other,
      chosen,
      ties,
    });
  };

  return () => {
    const entries = seat.rows.value;
    const read = seat.read.value;
    const current = map.value;
    const currentOpen = resolved.value;
    const back = currentOpen.trail.at(-1);
    const looseTotal = loose.value;
    const allFaults = current ? current.faults : faultsOf(read.graph);
    return dependencyGraph({
      ...entries,
      day: "due",
      map: current,
      goals: goals.value,
      chosen,
      near,
      ...back !== undefined && { back },
      ...looseTotal > 0 && { loose: { count: looseTotal, onOpen: openList } },
      other,
      explains,
      narrow,
      ties,
      empty: emptyGraph({ loose: looseTotal, faults: allFaults, onList: openList }),
      onGoal,
      onBack,
    });
  };
});

export const mountMap: Draw = (screen, stay) => {
  const seat = seatOf(screen);
  mount(screen, stay, ({ ground }) => () => h(GraphView, { seat, stay, keep: ground.host.keep }));
};

export { arrangeMap, faultsOf, goalsOf };
