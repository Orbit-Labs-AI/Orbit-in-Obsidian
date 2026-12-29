import { moveCards, places, taskOf } from "../../../contracts/graph.ts";
import type { TaskKey } from "../../../contracts/task.ts";
import type { Draw, Stay } from "../../../kernel/index.ts";
import {
  component, derived, h, mount, plane, PLANE_CARD_HEIGHT, PLANE_CARD_WIDTH, s, snapToGrid, state,
  type Keep, type PlaneLine, type PlanePoint, type State, type Words,
} from "../../../ui/index.ts";
import { layoutGraph, type LayoutTask } from "../layout/index.ts";
import { makeTies } from "../link.ts";
import { seatOf, type Seat } from "../seat.ts";

const SAVE_DELAY_MS = 5000;
const DRAFT_KEY = "graph.plane.unsaved";
const CARD_GAP_X = 32;
const CARD_GAP_Y = 24;

const WORDS = {
  kept: ["部分卡片在保存前已被他人移动，已保留团队位置。", "Some cards were moved before this save, so they keep the team’s place."],
} as const satisfies Record<string, Words>;

interface PendingMove {
  readonly to: PlanePoint;
  readonly seen: PlanePoint | null;
}

function readDraft(keep: Keep): Record<string, PendingMove> {
  const raw = keep.read(DRAFT_KEY);
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, PendingMove> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const item = v as { to?: { x?: unknown; y?: unknown }; seen?: { x?: unknown; y?: unknown } | null };
    if (typeof item.to?.x === "number" && typeof item.to?.y === "number") {
      const seen = item.seen && typeof item.seen.x === "number" && typeof item.seen.y === "number"
        ? { x: item.seen.x, y: item.seen.y }
        : null;
      out[k] = { to: { x: item.to.x, y: item.to.y }, seen };
    }
  }
  return out;
}

function writeDraft(keep: Keep, pending: ReadonlyMap<string, PendingMove>) {
  const obj: Record<string, PendingMove> = {};
  for (const [k, v] of pending) obj[k] = v;
  keep.write(DRAFT_KEY, obj);
}

const GraphPlaneView = component({
  id: "graph-plane-view",
  name: ["自由摆放视图", "Free arrangement view"],
  purpose: ["在平面上自由摆放任务卡片，共享位置并支持自动整理。", "Arranges task cards freely on a shared plane with automatic tidy layout."],
  props: {
    seat: s.own<Seat>(),
    stay: s.own<Stay>(),
    keep: s.own<Keep>(),
    pressed: s.own<(event: unknown) => unknown>(),
  },
  words: WORDS,
  role: "none",
  keys: [],
  states: { rest: ["自由摆放", "Free arrangement"] },
}, ui => {
  const { seat, stay, keep, pressed } = ui.props.peek();
  const ties = makeTies(seat, stay);
  const chosen: State<string | null> = state(null);
  const notice = state<Words | null>(null);
  const stored = state<ReadonlyMap<string, PlanePoint>>(new Map());
  const pending = state<ReadonlyMap<string, PendingMove>>(new Map(Object.entries(readDraft(keep))));
  let saveLife: ReturnType<typeof ui.life.child> | null = null;

  ui.life.own(stay.live(places, {}, rows => {
    const next = new Map<string, PlanePoint>();
    for (const row of rows) next.set(taskOf(row.card), { x: row.at.x, y: row.at.y });
    stored.value = next;
  }));

  const flush = async (event?: Event) => {
    saveLife?.end();
    saveLife = null;
    const map = pending.peek();
    if (!map.size) return;
    const read = seat.read.peek();
    const sharedBatch: { task: TaskKey; to: PlanePoint; seen: PlanePoint | null }[] = [];
    const privateBatch: { task: TaskKey; to: PlanePoint; seen: PlanePoint | null }[] = [];
    for (const [id, move] of map) {
      const row = read.rows.get(id as TaskKey);
      const item = { task: id as TaskKey, to: move.to, seen: move.seen };
      if (row?.$.private) privateBatch.push(item);
      else sharedBatch.push(item);
    }
    const batches = [sharedBatch, privateBatch].filter(batch => batch.length > 0);
    const remaining = new Map(map);
    let anyKept = false;
    for (const batch of batches) {
      try {
        const res = await stay.call(moveCards, { cards: batch }, event ? { press: pressed(event) as never } : undefined);
        for (const item of batch) remaining.delete(item.task);
        if (res.out.kept.length > 0) anyKept = true;
      } catch {
        continue;
      }
    }
    pending.value = remaining;
    writeDraft(keep, remaining);
    if (anyKept) notice.value = WORDS.kept;
  };

  const scheduleSave = () => {
    saveLife?.end();
    saveLife = ui.life.child();
    saveLife.after(SAVE_DELAY_MS, () => { void flush(); });
  };

  ui.life.on(ui.ground.win.peek(), "pagehide", () => { void flush(); });
  ui.life.own(() => { void flush(); });

  const positions = derived(() => {
    const entries = seat.rows.value;
    const base = stored.value;
    const drafts = pending.value;
    const out = new Map<string, PlanePoint>();
    let maxX = 0;
    let minY = 24;
    let hasPlaced = false;
    for (const row of entries.rows) {
      const id = entries.id(row);
      const pt = drafts.get(id)?.to ?? base.get(id);
      if (pt) {
        out.set(id, pt);
        if (!hasPlaced || pt.x + PLANE_CARD_WIDTH > maxX) maxX = pt.x + PLANE_CARD_WIDTH;
        if (!hasPlaced || pt.y < minY) minY = pt.y;
        hasPlaced = true;
      }
    }
    const startX = hasPlaced ? snapToGrid(maxX + CARD_GAP_X) : 24;
    let col = 0;
    let rowIdx = 0;
    for (const row of entries.rows) {
      const id = entries.id(row);
      if (out.has(id)) continue;
      out.set(id, {
        x: snapToGrid(startX + col * (PLANE_CARD_WIDTH + CARD_GAP_X)),
        y: snapToGrid(minY + rowIdx * (PLANE_CARD_HEIGHT + CARD_GAP_Y)),
      });
      rowIdx += 1;
      if (rowIdx >= 6) { rowIdx = 0; col += 1; }
    }
    return out;
  });

  const lines = derived<readonly PlaneLine[]>(() => {
    const entries = seat.rows.value;
    const read = seat.read.value;
    const shown = new Set(entries.rows.map(row => entries.id(row)));
    const cycleTasks = new Set<string>();
    for (const circle of read.graph.relations.cycles) {
      for (const taskId of circle.members) cycleTasks.add(taskId);
    }
    const out: PlaneLine[] = [];
    const seenRelated = new Set<string>();
    for (const id of shown) {
      const task = read.rows.get(id as TaskKey);
      if (!task) continue;
      for (const pre of task.prerequisites) {
        if (shown.has(pre)) {
          out.push({ from: pre, to: id, kind: "blocks", cycle: cycleTasks.has(pre) && cycleTasks.has(id) });
        }
      }
      if (task.parent && shown.has(task.parent)) {
        out.push({ from: task.parent, to: id, kind: "parent" });
      }
      for (const rel of task.related) {
        if (!shown.has(rel)) continue;
        const a = id < rel ? id : rel;
        const b = id < rel ? rel : id;
        const pairKey = a + ":" + b;
        if (seenRelated.has(pairKey)) continue;
        seenRelated.add(pairKey);
        out.push({ from: a, to: b, kind: "related" });
      }
    }
    return out;
  });

  const onMove = (moves: readonly { readonly id: string; readonly x: number; readonly y: number }[]) => {
    notice.value = null;
    const next = new Map(pending.peek());
    const base = stored.peek();
    for (const move of moves) {
      const prior = next.get(move.id);
      const seen = prior ? prior.seen : (base.get(move.id) ?? null);
      next.set(move.id, { to: { x: snapToGrid(move.x), y: snapToGrid(move.y) }, seen });
    }
    pending.value = next;
    writeDraft(keep, next);
    scheduleSave();
  };

  const onTidyPreview = (): ReadonlyMap<string, PlanePoint> => {
    const entries = seat.rows.peek();
    const read = seat.read.peek();
    const shownIds = new Set(entries.rows.map(row => entries.id(row)));
    const layoutTasks: LayoutTask[] = [];
    for (const row of entries.rows) {
      const id = entries.id(row);
      const task = read.rows.get(id as TaskKey);
      layoutTasks.push({
        id,
        width: PLANE_CARD_WIDTH,
        height: PLANE_CARD_HEIGHT,
        ...(task?.parent && shownIds.has(task.parent) ? { parent: task.parent } : {}),
        ...(task?.prerequisites.length ? { prerequisites: task.prerequisites.filter(p => shownIds.has(p)) } : {}),
      });
    }
    const computed = layoutGraph(layoutTasks, { width: 1200, height: 800, direction: "right" });
    const out = new Map<string, PlanePoint>();
    for (const card of computed.cards) out.set(card.id, { x: snapToGrid(card.x + 24), y: snapToGrid(card.y + 24) });
    for (const frame of computed.frames) out.set(frame.id, { x: snapToGrid(frame.x + 24), y: snapToGrid(frame.y + 24) });
    return out;
  };

  const onTidyCommit = (nextPositions: ReadonlyMap<string, PlanePoint>, event: Event) => {
    const moves = [...nextPositions.entries()].map(([id, pt]) => ({ id, x: pt.x, y: pt.y }));
    onMove(moves);
    void flush(event);
  };

  return () => {
    const entries = seat.rows.value;
    return plane({
      ...entries,
      positions: positions.value,
      lines: lines.value,
      chosen,
      ties,
      notice: notice.value,
      onMove,
      onTidyPreview,
      onTidyCommit,
    });
  };
});

export const mountPlane: Draw = (screen, stay) => {
  const seat = seatOf(screen);
  mount(screen, stay, ({ ground }) => () => h(GraphPlaneView, { seat, stay, keep: ground.host.keep, pressed: event => screen.pressed(event) }));
};
